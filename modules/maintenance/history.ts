import { MaintenanceStorageError, maintenanceConnection, maintenanceResult } from "./store.ts";
import { maintenanceTask } from "./tasks.ts";

export const MAINTENANCE_HISTORY_MIGRATION = "202612290001_maintenance_run_history.sql";

export interface MaintenanceRunRecord {
  taskKey: string; name: string; status: "succeeded" | "skipped" | "failed"; finishedAt: string;
  result: Record<string, unknown> | null; error: string | null;
}
interface Row { task_key: string; status: MaintenanceRunRecord["status"]; finished_at: string; result: Record<string, unknown> | null; error: string | null }

/** This server's finished runs, newest first. A database trigger records them (migration 202612290001). */
export async function maintenanceHistory(limit = 100): Promise<MaintenanceRunRecord[]> {
  const { client, serverId } = maintenanceConnection();
  let rows: Row[] | null;
  try {
    rows = await maintenanceResult(() => client.from("novi_maintenance_runs").select("task_key,status,finished_at,result,error").eq("server_id", serverId).order("finished_at", { ascending: false }).limit(limit)) as Row[] | null;
  } catch (error) {
    if (error instanceof MaintenanceStorageError && error.missingMigration) throw new MaintenanceStorageError(true, MAINTENANCE_HISTORY_MIGRATION);
    throw error;
  }
  return (rows ?? []).map(row => ({
    taskKey: row.task_key, name: maintenanceTask(row.task_key)?.name ?? row.task_key, status: row.status,
    finishedAt: row.finished_at, result: row.result ?? null, error: row.error,
  }));
}
