import { ensureNoviSchema } from "../persistence.ts";
import { cloudEventsEnabled, eventRpc } from "./cloud-store.ts";
import type { DomainEvent } from "./types.ts";

const CLIENT_TYPES = new Set(["library-item-added.v1", "library-item-updated.v1", "library-item-removed.v1", "media-source-changed.v1", "task-progressed.v1", "task-completed.v1", "playback-stopped.v1"]);
export async function clientEvents(database: D1Database | undefined, userId: string, isAdministrator: boolean, afterId: string | null, limit = 100) {
  if (cloudEventsEnabled()) {
    const events = await eventRpc<DomainEvent[]>("novi_client_events", { p_user_id: userId, p_admin: isAdministrator, p_after_id: afterId, p_limit: Math.max(1, Math.min(200, limit)) });
    return events.map(event => ({ id: event.id, type: event.type, occurredAt: new Date(event.occurredAt).toISOString(), aggregateType: event.aggregateType, aggregateId: event.aggregateId, payload: redact(event.payload) }));
  }
  if (!database) throw new Error("Event storage unavailable.");
  await ensureNoviSchema(database); let cursorAt = ""; let cursorId = "";
  if (afterId) { const row = await database.prepare("SELECT created_at AS createdAt, id FROM event_outbox WHERE id = ?").bind(afterId).first<{ createdAt: string; id: string }>(); cursorAt = row?.createdAt ?? ""; cursorId = row?.id ?? ""; }
  const rows = await database.prepare("SELECT id, event_type AS eventType, aggregate_type AS aggregateType, aggregate_id AS aggregateId, actor_user_id AS actorUserId, audience, audience_user_id AS audienceUserId, payload_json AS payloadJson, created_at AS createdAt FROM event_outbox WHERE created_at > ? OR (created_at = ? AND id > ?) ORDER BY created_at, id LIMIT ?").bind(cursorAt, cursorAt, cursorId, Math.max(1, Math.min(200, limit))).all<{ id: string; eventType: string; aggregateType: string; aggregateId: string; actorUserId: string | null; audience: string; audienceUserId: string | null; payloadJson: string; createdAt: string }>();
  return rows.results.filter((row) => CLIENT_TYPES.has(row.eventType) && (row.audience === "system" || row.audience === "admins" && isAdministrator || row.audience === "user" && row.audienceUserId === userId)).map((row) => ({ id: row.id, type: row.eventType, occurredAt: row.createdAt, aggregateType: row.aggregateType, aggregateId: row.aggregateId, payload: redact(JSON.parse(row.payloadJson)) }));
}
function redact(value: unknown): unknown { if (Array.isArray(value)) return value.map(redact); if (!value || typeof value !== "object") return value; return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, /(?:path|url|token|secret|credential|password|magnet|authorization|cookie)/i.test(key) ? "[redacted]" : redact(child)])); }
