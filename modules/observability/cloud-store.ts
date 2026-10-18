import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { cloudPlaybackEnabled } from "../playback/cloud-session-store.ts";
import { sanitizeActivityDetail, type ActivityRecord } from "./types.ts";

export class ActivityStorageError extends Error {
  readonly status = 503;
  readonly code = "activity_storage_unavailable";
  constructor() { super("Supabase activity storage is unavailable. Check the activity migration and deployment configuration."); }
}
export function cloudActivityEnabled() {
  try {
    const mode = process.env.NOVI_ACTIVITY_STORE || "local";
    if (mode !== "local" && mode !== "supabase") throw new ActivityStorageError();
    if (mode === "supabase" && !cloudPlaybackEnabled()) throw new ActivityStorageError();
    return mode === "supabase";
  } catch { throw new ActivityStorageError(); }
}
export async function activityRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  try {
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.rpc(name, { ...args, p_server_id: serverId });
    if (error) throw error;
    return data as T;
  } catch { throw new ActivityStorageError(); }
}
interface ActivityRow { id: string; severity: ActivityRecord["severity"]; category: string; event_type: string; user_id: string | null; device_id: string | null; item_id: string | null; session_id: string | null; task_run_id: string | null; message: string; detail: ActivityRecord["detail"]; created_at: string }
export async function listCloudActivity(filters: Record<string, unknown>): Promise<ActivityRecord[]> {
  const rows = await activityRpc<ActivityRow[]>("novi_list_activity", { p_filters: filters });
  return rows.map(row => ({ id: row.id, severity: row.severity, category: row.category, eventType: row.event_type, userId: row.user_id, deviceId: row.device_id, itemId: row.item_id, sessionId: row.session_id, taskRunId: row.task_run_id, message: row.message, detail: sanitizeActivityDetail(row.detail), createdAt: new Date(row.created_at).toISOString() }));
}
