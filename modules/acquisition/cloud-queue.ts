import { AsyncLocalStorage } from "node:async_hooks";
import { catalogConnection, catalogResult } from "../media-items/cloud-catalog.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";

export type QueueKind = "acquisitions" | "audiobook_acquisitions";
export type QueueRecord = Record<string, unknown> & { id: string; title?: string };
interface QueueSelection { states?: string[]; retryExdev?: boolean; newest?: boolean; limit?: number }
interface Lease { token: string; lost: boolean }
const leases = new AsyncLocalStorage<Lease>();
export class QueueLeaseError extends Error { readonly status = 409; readonly code = "acquisition_queue_busy"; constructor() { super("The acquisition queue is busy or its lease expired. Retry shortly."); } }

export function cloudQueueEnabled() {
  const mode = process.env.NOVI_JOB_STORE || "local";
  if (!["local", "supabase"].includes(mode)) throw new Error("NOVI_JOB_STORE must be local or supabase.");
  return mode === "supabase";
}

async function rpc<T>(name: string, values: Record<string, unknown>): Promise<T> {
  const { client, serverId } = catalogConnection();
  return await catalogResult(() => client.rpc(name, { p_server_id: serverId, ...values })) as T;
}

/** Separate server-scoped lease shared by HTTP progress and background ticks. */
export async function withQueueLease<T>(work: () => Promise<T>): Promise<T> {
  if (!cloudQueueEnabled()) return work();
  const current = leases.getStore();
  if (current) { await assertQueueLease(); return work(); }
  const lease: Lease = { token: crypto.randomUUID(), lost: false };
  if (!await rpc<boolean>("novi_queue_lease", { p_token: lease.token, p_action: "claim" })) throw new QueueLeaseError();
  let heartbeat: Promise<void> | null = null;
  const timer = setInterval(() => {
    if (heartbeat) return;
    heartbeat = rpc<boolean>("novi_queue_lease", { p_token: lease.token, p_action: "renew" }).then(ok => { if (!ok) lease.lost = true; }, () => { lease.lost = true; }).finally(() => { heartbeat = null; });
  }, 20_000);
  timer.unref?.();
  try { return await leases.run(lease, async () => { const result = await work(); await assertQueueLease(); return result; }); }
  finally {
    clearInterval(timer);
    if (heartbeat) await heartbeat;
    await rpc("novi_queue_lease", { p_token: lease.token, p_action: "release" }).catch(() => { /* Expiry permits recovery after a disconnected owner. */ });
  }
}

/** Check immediately before remote submissions/imports; signed URLs stay in memory. */
export async function assertQueueLease(required = true) {
  if (!cloudQueueEnabled()) return;
  const lease = leases.getStore();
  if (!required && !lease) return;
  if (!lease || lease.lost || !await rpc<boolean>("novi_queue_lease", { p_token: lease.token, p_action: "renew" })) { if (lease) lease.lost = true; throw new QueueLeaseError(); }
}

export async function queueRecords<T>(database: D1Database, kind: QueueKind, filter: Record<string, unknown> = {}, selection: QueueSelection = {}): Promise<T[]> {
  if (cloudQueueEnabled()) return rpc<T[]>("novi_queue_read", { p_kind: kind, p_filter: filter, p_states: selection.states ?? null, p_retry_exdev: selection.retryExdev ?? false, p_newest: selection.newest ?? false, p_limit: selection.limit ?? 50 });
  const clauses: string[] = []; const values: unknown[] = [];
  for (const [key, value] of Object.entries(filter)) { column(key); clauses.push(`${key} = ?`); values.push(value); }
  if (selection.states) {
    const state = `state IN (${selection.states.map(() => "?").join(",")})`;
    clauses.push(selection.retryExdev ? `(${state} OR (state='failed' AND detail LIKE 'EXDEV:%'))` : state);
    values.push(...selection.states);
  }
  const statement = database.prepare(`SELECT * FROM ${kind}${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY created_at ${selection.newest ? "DESC" : "ASC"} LIMIT ?`).bind(...values, selection.limit ?? 50);
  if (selection.limit === 1) { const row = await statement.first<T>(); return row ? [row] : []; }
  const result = await statement.all<T>();
  return result.results;
}

export async function queueInsert(database: D1Database, kind: QueueKind, record: QueueRecord) {
  if (cloudQueueEnabled()) { await mutate(kind, "insert", record); wakeBackgroundWork("acquisitions"); return; }
  const keys = Object.keys(record); keys.forEach(column);
  await database.prepare(`INSERT INTO ${kind} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).bind(...keys.map(key => record[key])).run();
  wakeBackgroundWork("acquisitions");
}

export async function queueUpdate(database: D1Database, kind: QueueKind, id: string, patch: Record<string, unknown>) {
  if (cloudQueueEnabled()) return mutate(kind, "update", { ...patch, id });
  const keys = Object.keys(patch); keys.forEach(column);
  await database.prepare(`UPDATE ${kind} SET ${keys.map(key => `${key}=?`).join(",")} WHERE id=?`).bind(...keys.map(key => patch[key]), id).run();
}

async function mutate(kind: QueueKind, action: string, record: QueueRecord) {
  const lease = leases.getStore();
  if (!lease || lease.lost) throw new QueueLeaseError();
  // Provider errors may contain an expiring signed download URL.
  if (typeof record.detail === "string") record.detail = record.detail.replace(/https?:\/\/[^\s]+/gi, "[provider URL]");
  const ok = await rpc<boolean>("novi_queue_write", { p_kind: kind, p_action: action, p_record: record, p_token: lease.token });
  if (!ok) { lease.lost = true; throw new QueueLeaseError(); }
}

export async function acquisitionRecord<T = QueueRecord>(database: D1Database, id: string): Promise<T | null> { return (await queueRecords<T>(database, "acquisitions", { id }, { limit: 1 }))[0] ?? null; }
export async function updateAcquisition(database: D1Database, id: string, patch: Record<string, unknown>) { return withQueueLease(() => queueUpdate(database, "acquisitions", id, patch)); }
export async function parkAcquisition(database: D1Database, id: string, detail: string) {
  if (!cloudQueueEnabled()) return queueUpdate(database, "acquisitions", id, { state: "failed", torbox_job_id: null, detail, updated_at: new Date().toISOString() });
  // Transactionally revoke the advancing worker before marking removal.
  await rpc("novi_queue_park", { p_id: id, p_detail: detail });
}
function column(value: string) { if (!/^[a-z_]+$/.test(value)) throw new Error("Invalid acquisition field."); }
