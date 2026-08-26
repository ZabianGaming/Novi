import { ensureNoviSchema } from "../persistence.ts";

const CLIENT_TYPES = new Set(["library-item-added.v1", "library-item-updated.v1", "library-item-removed.v1", "media-source-changed.v1", "task-progressed.v1", "task-completed.v1", "playback-stopped.v1"]);
export async function clientEvents(database: D1Database, userId: string, isAdministrator: boolean, afterId: string | null, limit = 100) {
  await ensureNoviSchema(database); const bindings: unknown[] = []; let cursor = "";
  if (afterId) { const row = await database.prepare("SELECT created_at AS createdAt FROM event_outbox WHERE id = ?").bind(afterId).first<{ createdAt: string }>(); cursor = row?.createdAt ?? ""; }
  bindings.push(cursor, Math.max(1, Math.min(200, limit)));
  const rows = await database.prepare("SELECT id, event_type AS eventType, aggregate_type AS aggregateType, aggregate_id AS aggregateId, actor_user_id AS actorUserId, payload_json AS payloadJson, created_at AS createdAt FROM event_outbox WHERE created_at > ? ORDER BY created_at, id LIMIT ?").bind(...bindings).all<{ id: string; eventType: string; aggregateType: string; aggregateId: string; actorUserId: string | null; payloadJson: string; createdAt: string }>();
  return rows.results.filter((row) => CLIENT_TYPES.has(row.eventType) && (isAdministrator || !row.actorUserId || row.actorUserId === userId) && (!row.eventType.startsWith("task-") || isAdministrator)).map((row) => ({ id: row.id, type: row.eventType, occurredAt: row.createdAt, aggregateType: row.aggregateType, aggregateId: row.aggregateId, payload: redact(JSON.parse(row.payloadJson)) }));
}
function redact(value: unknown): unknown { if (Array.isArray(value)) return value.map(redact); if (!value || typeof value !== "object") return value; return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, /(?:path|url|token|secret|credential|password|magnet|authorization|cookie)/i.test(key) ? "[redacted]" : redact(child)])); }
