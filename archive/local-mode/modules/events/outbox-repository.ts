import { ensureNoviSchema } from "../persistence.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";
import { eventId } from "../domain/ids.ts";
import { assertRegisteredEvent, type RegisteredEventType } from "./registry.ts";
import type { DomainEvent, EventEnvelope } from "./types.ts";
import { cloudEventsEnabled, enqueueCloudEvent, EventStorageError } from "./cloud-store.ts";

interface OutboxRow { id: string; eventType: RegisteredEventType; eventVersion: number; aggregateType: string; aggregateId: string; actorUserId: string | null; audience: "system" | "admins" | "user"; audienceUserId: string | null; correlationId: string; payloadJson: string; createdAt: string; attempts: number }

export class D1OutboxRepository {
  private readonly database: D1Database;
  constructor(database: D1Database) { this.database = database; }

  statement(event: DomainEvent) {
    if (cloudEventsEnabled()) throw new EventStorageError(); // No cross-store transaction.
    assertRegisteredEvent(event);
    const version = Number(event.type.match(/\.v(\d+)$/)?.[1] ?? 0);
    const audience = event.audience ?? (event.type.startsWith("task-") ? "admins" : event.type.startsWith("playback-") && event.actorUserId ? "user" : "system");
    return this.database.prepare(`INSERT INTO event_outbox (id, event_type, event_version, aggregate_type, aggregate_id, actor_user_id, audience, audience_user_id, correlation_id, payload_json, created_at, published_at, attempts, next_attempt_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`)
      .bind(event.id, event.type, version, event.aggregateType, event.aggregateId, event.actorUserId, audience, event.audienceUserId ?? (audience === "user" ? event.actorUserId : null), event.correlationId, JSON.stringify(event.payload), event.occurredAt, event.occurredAt);
  }

  async enqueue(event: DomainEvent) { if (cloudEventsEnabled()) return enqueueCloudEvent(event); await ensureNoviSchema(this.database); await this.statement(event).run(); wakeBackgroundWork("tasks"); }

  async ready(limit = 50): Promise<Array<EventEnvelope & { attempts: number }>> {
    if (cloudEventsEnabled()) throw new EventStorageError(); // Cloud dispatch must claim a lease.
    await ensureNoviSchema(this.database);
    const rows = await this.database.prepare(`SELECT id, event_type AS eventType, event_version AS eventVersion, aggregate_type AS aggregateType,
      aggregate_id AS aggregateId, actor_user_id AS actorUserId, audience, audience_user_id AS audienceUserId, correlation_id AS correlationId, payload_json AS payloadJson,
      created_at AS createdAt, attempts FROM event_outbox WHERE published_at IS NULL AND dead_lettered_at IS NULL AND next_attempt_at <= ? ORDER BY created_at, id LIMIT ?`)
      .bind(new Date().toISOString(), Math.max(1, Math.min(200, limit))).all<OutboxRow>();
    return rows.results.map((row) => ({ id: eventId(row.id), type: row.eventType, version: row.eventVersion, occurredAt: row.createdAt, aggregateType: row.aggregateType, aggregateId: row.aggregateId, actorUserId: row.actorUserId, correlationId: row.correlationId, payload: JSON.parse(row.payloadJson), attempts: row.attempts }));
  }

  async consumerProcessed(consumer: string, id: string) { if (cloudEventsEnabled()) throw new EventStorageError(); return Boolean(await this.database.prepare("SELECT 1 AS processed FROM event_consumers WHERE consumer = ? AND event_id = ?").bind(consumer, id).first()); }
  async markConsumerProcessed(consumer: string, id: string) { if (cloudEventsEnabled()) throw new EventStorageError(); await this.database.prepare("INSERT OR IGNORE INTO event_consumers (consumer, event_id, processed_at) VALUES (?, ?, ?)").bind(consumer, id, new Date().toISOString()).run(); }

  async markPublished(id: string) { if (cloudEventsEnabled()) throw new EventStorageError(); await this.database.prepare("UPDATE event_outbox SET published_at = ?, last_error = NULL WHERE id = ?").bind(new Date().toISOString(), id).run(); }
  async markFailed(id: string, attempts: number, error: unknown) {
    if (cloudEventsEnabled()) throw new EventStorageError();
    const delay = Math.min(60 * 60_000, 1_000 * 2 ** Math.min(10, attempts));
    const message = error instanceof Error ? error.message : "Event delivery failed.";
    const terminal = attempts + 1 >= 10;
    await this.database.prepare("UPDATE event_outbox SET attempts = attempts + 1, next_attempt_at = ?, last_error = ?, dead_lettered_at = ? WHERE id = ?").bind(new Date(Date.now() + delay).toISOString(), message.slice(0, 500), terminal ? new Date().toISOString() : null, id).run();
  }
}

export async function commitWithEvent(database: D1Database, statements: D1PreparedStatement[], event: DomainEvent) {
  if (cloudEventsEnabled()) throw new EventStorageError();
  await ensureNoviSchema(database);
  const outbox = new D1OutboxRepository(database);
  await database.batch([...statements, outbox.statement(event)]);
  wakeBackgroundWork("tasks");
}
