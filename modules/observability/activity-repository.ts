import { sanitizeActivityDetail, type ActivityRecord, type ActivitySeverity } from "./types.ts";
import { activityRpc, listCloudActivity } from "./cloud-store.ts";

interface ActivityFilters { severity?: ActivitySeverity; category?: string; sessionId?: string; userId?: string; limit?: number }

/** Activity and diagnostics in Supabase. The constructor argument is accepted for existing callers. */
export class D1ActivityRepository {
  constructor(_database?: D1Database) {}

  async append(record: ActivityRecord, ignoreDuplicate = false) {
    await activityRpc("novi_append_activity", { p_record: { ...record, message: record.message.slice(0, 500), detail: sanitizeActivityDetail(record.detail) }, p_ignore_duplicate: ignoreDuplicate });
  }

  async list(filters: ActivityFilters = {}) {
    const limit = Number.isFinite(filters.limit) ? Math.max(1, Math.min(200, Math.trunc(filters.limit!))) : 50;
    return listCloudActivity({ ...filters, limit });
  }

  async appendDiagnostics(records: ActivityRecord[]) {
    if (!records.length) return 0;
    return activityRpc<number>("novi_append_diagnostics", { p_records: records.map(record => ({ ...record, detail: sanitizeActivityDetail(record.detail) })) });
  }

  async prune(cutoff: string) {
    return activityRpc<number>("novi_prune_activity", { p_cutoff: cutoff });
  }
}
