import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection } from "../settings/server-configuration.ts";
import { maintenanceFetchOptions } from "../tasks/cloud-context.ts";

/**
 * Durable schedule state for scheduled maintenance, one row per server and task
 * in Supabase (migration 202611170002). Survives deployments and restarts, and
 * its lease keeps two workers from running the same task at once.
 */
export const MAINTENANCE_MIGRATION = "202611170002_scheduled_maintenance.sql";

export class MaintenanceStorageError extends Error {
  readonly status = 503;
  readonly code: string;
  readonly missingMigration: boolean;
  constructor(missingMigration = false, migration = MAINTENANCE_MIGRATION) {
    super(missingMigration ? `Scheduled maintenance needs migration ${migration}.` : "Scheduled maintenance storage is unavailable.");
    this.name = "MaintenanceStorageError"; this.missingMigration = missingMigration;
    this.code = missingMigration ? "maintenance_migration_required" : "maintenance_storage_unavailable";
  }
}

export type MaintenanceStatus = "idle" | "running" | "succeeded" | "partial" | "skipped" | "failed";
export interface MaintenanceState {
  taskKey: string; status: MaintenanceStatus;
  lastStartedAt: string | null; lastFinishedAt: string | null; lastSuccessAt: string | null; nextDueAt: string | null;
  consecutiveFailures: number; lastResult: Record<string, unknown> | null; lastError: string | null;
  cursor: unknown; runRequestedAt: string | null; leaseExpiresAt: string | null;
}
export interface MaintenanceFinish {
  status: Exclude<MaintenanceStatus, "idle" | "running">; result: Record<string, unknown>; error: string | null;
  cursor: unknown; nextDueAt: Date; succeeded: boolean; runComplete: boolean;
}

export interface MaintenanceStore {
  list(): Promise<Map<string, MaintenanceState>>;
  seed(taskKey: string, lastSuccessAt: Date | null, nextDueAt: Date | null): Promise<void>;
  claim(taskKey: string, token: string, leaseSeconds: number): Promise<MaintenanceState | null>;
  finish(taskKey: string, token: string, outcome: MaintenanceFinish): Promise<boolean>;
  requestRun(taskKey: string): Promise<void>;
}

interface Row {
  task_key: string; status: MaintenanceStatus; last_started_at: string | null; last_finished_at: string | null; last_success_at: string | null;
  next_due_at: string | null; consecutive_failures: number; last_result: Record<string, unknown> | null; last_error: string | null;
  cursor: unknown; run_requested_at: string | null; lease_expires_at: string | null;
}
const COLUMNS = "task_key,status,last_started_at,last_finished_at,last_success_at,next_due_at,consecutive_failures,last_result,last_error,cursor,run_requested_at,lease_expires_at";
const mapRow = (row: Row): MaintenanceState => ({
  taskKey: row.task_key, status: row.status, lastStartedAt: row.last_started_at, lastFinishedAt: row.last_finished_at, lastSuccessAt: row.last_success_at,
  nextDueAt: row.next_due_at, consecutiveFailures: row.consecutive_failures ?? 0, lastResult: row.last_result ?? null, lastError: row.last_error,
  cursor: row.cursor ?? null, runRequestedAt: row.run_requested_at, leaseExpiresAt: row.lease_expires_at,
});

/** Service-role access for this server; inside a cloud sweep it shares the sweep's request budget. */
export function maintenanceConnection() {
  try {
    const { url, secret, serverId } = cloudConfigurationConnection();
    return { serverId, client: createClient(url, secret, { ...maintenanceFetchOptions(serverId), auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) };
  } catch { throw new MaintenanceStorageError(); }
}

/** 42P01 undefined table; 42883 undefined function; PGRST202/205 absent from the API schema. */
export async function maintenanceResult<T>(operation: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  let failure: unknown;
  try { const { data, error } = await operation(); if (!error) return data; failure = error; }
  catch (error) { failure = error; }
  throw new MaintenanceStorageError(["42P01", "42883", "PGRST202", "PGRST205"].includes(String((failure as { code?: unknown })?.code)));
}

export const supabaseMaintenanceStore: MaintenanceStore = {
  async list() {
    const { client, serverId } = maintenanceConnection();
    const rows = await maintenanceResult(() => client.from("novi_maintenance_tasks").select(COLUMNS).eq("server_id", serverId).limit(100)) as Row[] | null;
    return new Map((rows ?? []).map(row => [row.task_key, mapRow(row)]));
  },
  async seed(taskKey, lastSuccessAt, nextDueAt) {
    const { client, serverId } = maintenanceConnection();
    await maintenanceResult(() => client.rpc("novi_seed_maintenance_task", { p_server_id: serverId, p_task_key: taskKey, p_last_success_at: lastSuccessAt?.toISOString() ?? null, p_next_due_at: nextDueAt?.toISOString() ?? null }));
  },
  async claim(taskKey, token, leaseSeconds) {
    const { client, serverId } = maintenanceConnection();
    const rows = await maintenanceResult(() => client.rpc("novi_claim_maintenance_task", { p_server_id: serverId, p_task_key: taskKey, p_token: token, p_lease_seconds: leaseSeconds })) as Row[] | Row | null;
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row ? mapRow(row) : null;
  },
  async finish(taskKey, token, outcome) {
    const { client, serverId } = maintenanceConnection();
    return await maintenanceResult(() => client.rpc("novi_finish_maintenance_task", {
      p_server_id: serverId, p_task_key: taskKey, p_token: token, p_status: outcome.status, p_result: outcome.result, p_error: outcome.error?.slice(0, 2000) ?? null,
      p_cursor: outcome.cursor ?? null, p_next_due_at: outcome.nextDueAt.toISOString(), p_succeeded: outcome.succeeded, p_run_complete: outcome.runComplete,
    })) === true;
  },
  async requestRun(taskKey) {
    const { client, serverId } = maintenanceConnection();
    await maintenanceResult(() => client.rpc("novi_request_maintenance_run", { p_server_id: serverId, p_task_key: taskKey }));
  },
};
