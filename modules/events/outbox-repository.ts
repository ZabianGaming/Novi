import { ensureNoviSchema } from "../persistence.ts";
import { eventId } from "../domain/ids.ts";
import { assertRegisteredEvent, type RegisteredEventType } from "./registry.ts";
import type { DomainEvent, EventEnvelope } from "./types.ts";

interface OutboxRow { id: string; eventType: RegisteredEventType; eventVersion: number; aggregateType: string; aggregateId: string; actorUserId: string | null; correlationId: string; payloadJson: string; createdAt: string; attempts: number }

export class D1OutboxRepository {
  private readonly database: D1Database;
  constructor(database: D1Database) { this.database = database; }

  statement(event: DomainEvent) {
    assertRegisteredEvent(event);
    const version = Number(event.type.match(/\.v(\d+)$/)?.[1] ?? 0);
    return this.database.prepare(`INSERT INTO event_outbox (id, event_type, event_version, aggregate_type, aggregate_id, actor_user_id, correlation_id, payload_json, created_at, published_at, attempts, next_attempt_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`)
      .bind(event.id, event.type, version, event.aggregateType, event.aggregateId, event.actorUserId, event.correlationId, JSON.stringify(event.payload), event.occurredAt, event.occurredAt);
  }

  async enqueue(event: DomainEvent) { await ensureNoviSchema(this.database); await this.statement(event).run(); }

  async ready(limit = 50): Promise<Array<EventEnvelope & { attempts: number }>> {
    await ensureNoviSchema(this.database);
    const rows = await this.database.prepare(`SELECT id, event_type AS eventType, event_version AS eventVersion, aggregate_type AS aggregateType,
      aggregate_id AS aggregateId, actor_user_id AS actorUserId, correlation_id AS correlationId, payload_json AS payloadJson,
      created_at AS createdAt, attempts FROM event_outbox WHERE published_at IS NULL AND next_attempt_at <= ? ORDER BY created_at LIMIT ?`)
      .bind(new Date().toISOString(), Math.max(1, Math.min(200, limit))).all<OutboxRow>();
    return rows.results.map((row) => ({ id: eventId(row.id), type: row.eventType, version: row.eventVersion, occurredAt: row.createdAt, aggregateType: row.aggregateType, aggregateId: row.aggregateId, actorUserId: row.actorUserId, correlationId: row.correlationId, payload: JSON.parse(row.payloadJson), attempts: row.attempts }));
  }

  async claimConsumer(consumer: string, id: string) {
    const result = await this.database.prepare("INSERT OR IGNORE INTO event_consumers (consumer, event_id, processed_at) VALUES (?, ?, ?)").bind(consumer, id, new Date().toISOString()).run();
    return Number(result.meta.changes ?? 0) === 1;
  }

  async markPublished(id: string) { await this.database.prepare("UPDATE event_outbox SET published_at = ?, last_error = NULL WHERE id = ?").bind(new Date().toISOString(), id).run(); }
  async markFailed(id: string, attempts: number, error: unknown) {
    const delay = Math.min(60 * 60_000, 1_000 * 2 ** Math.min(10, attempts));
    const message = error instanceof Error ? error.message : "Event delivery failed.";
    await this.database.prepare("UPDATE event_outbox SET attempts = attempts + 1, next_attempt_at = ?, last_error = ? WHERE id = ?").bind(new Date(Date.now() + delay).toISOString(), message.slice(0, 500), id).run();
  }
}

export async function commitWithEvent(database: D1Database, statements: D1PreparedStatement[], event: DomainEvent) {
  await ensureNoviSchema(database);
  const outbox = new D1OutboxRepository(database);
  await database.batch([...statements, outbox.statement(event)]);
}
