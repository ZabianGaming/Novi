import { D1OutboxRepository } from "./outbox-repository.ts";
import { EventRegistry, type RegisteredEventType } from "./registry.ts";
import { claimCloudEvent, cloudEventsEnabled, eventRpc, mutateCloudEvent } from "./cloud-store.ts";

export async function dispatchOutbox(database: D1Database | undefined, registry: EventRegistry, limit = 50) {
  if (cloudEventsEnabled()) return dispatchCloudOutbox(registry, limit);
  if (!database) throw new Error("Local event storage is unavailable.");
  const repository = new D1OutboxRepository(database);
  const events = await repository.ready(limit);
  let published = 0; let failed = 0;
  for (const event of events) {
    try {
      for (const [consumer, handler] of registry.consumers(event.type as RegisteredEventType)) {
        if (!await repository.consumerProcessed(consumer, event.id)) { await handler(event); await repository.markConsumerProcessed(consumer, event.id); }
      }
      await repository.markPublished(event.id); published += 1;
    } catch (error) { await repository.markFailed(event.id, event.attempts, error); failed += 1; }
  }
  return { inspected: events.length, published, failed };
}

async function dispatchCloudOutbox(registry: EventRegistry, limit: number) {
  let inspected = 0; let published = 0; let failed = 0;
  for (let index = 0; index < Math.max(1, Math.min(200, limit)); index += 1) {
    // Claim one at a time; events waiting behind a slow handler hold no lease.
    const event = await claimCloudEvent();
    if (!event) break;
    inspected += 1;
    let lost = false; let renewing = false;
    const timer = setInterval(() => {
      if (renewing || lost) return;
      renewing = true;
      void mutateCloudEvent(event, "renew").then(ok => { if (!ok) lost = true; }).catch(() => { lost = true; }).finally(() => { renewing = false; });
    }, 30_000);
    try {
      for (const [consumer, handler] of registry.consumers(event.type as RegisteredEventType)) {
        if (lost || !await mutateCloudEvent(event, "renew")) { lost = true; break; }
        if (!await eventRpc<boolean>("novi_event_consumer_processed", { p_id: event.id, p_consumer: consumer })) {
          await handler(event);
          if (lost || !await mutateCloudEvent(event, "consumer", consumer)) { lost = true; break; }
        }
      }
      if (!lost && await mutateCloudEvent(event, "publish")) published += 1;
    } catch {
      if (!lost && await mutateCloudEvent(event, "fail")) failed += 1;
    } finally { clearInterval(timer); }
  }
  return { inspected, published, failed };
}
