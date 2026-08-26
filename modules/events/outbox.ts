import { D1OutboxRepository } from "./outbox-repository.ts";
import { EventRegistry, type RegisteredEventType } from "./registry.ts";

export async function dispatchOutbox(database: D1Database, registry: EventRegistry, limit = 50) {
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
