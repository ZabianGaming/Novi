import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { cloudJobStoreEnabled } from "../jobs/cloud-store.ts";
import { cloudActivityEnabled } from "../observability/cloud-store.ts";
import { cloudEventsEnabled } from "../events/cloud-store.ts";

export const RETENTION_CATEGORIES = ["jobs", "job_history", "activity", "events", "event_receipts", "catalog_events", "playback_sessions", "acquisitions"] as const;
export type RetentionCategory = typeof RETENTION_CATEGORIES[number];
interface Policy { name: string; days: number; ageAnchor: string; status: "approved" | "proposed_deferred" }
const approved = (name: string, days: number, ageAnchor: string): Policy => ({ name, days, ageAnchor, status: "approved" });
const jobPolicies = [approved("successful_without_failures", 7, "completed_at"), approved("terminal_failure_cancellation_or_recovered_failure", 90, "completed_at")];
const eventPolicies = [approved("acknowledged_delivery", 7, "published_at"), approved("dead_letter", 90, "dead_lettered_at")];
const policies: Record<RetentionCategory, Policy[]> = {
  jobs: jobPolicies,
  job_history: jobPolicies.map(policy => ({ ...policy, ageAnchor: `parent_job.${policy.ageAnchor}` })),
  activity: [approved("info_debug", 7, "created_at"), approved("warning", 30, "created_at"), approved("error", 90, "created_at")],
  events: eventPolicies,
  event_receipts: eventPolicies.map(policy => ({ ...policy, ageAnchor: `parent_event.${policy.ageAnchor}` })),
  catalog_events: [],
  playback_sessions: [{ name: "normal_end", days: 14, ageAnchor: "ended_at", status: "proposed_deferred" }, { name: "failed_end", days: 90, ageAnchor: "ended_at", status: "proposed_deferred" }],
  acquisitions: [approved("completed", 30, "completion_timestamp_not_yet_available"), approved("terminal_failure_without_recovery", 90, "record.updated_at")],
};

interface InventoryRow {
  category: RetentionCategory; total_count: number; oldest_created_at: string | null;
  newest_created_at: string | null; invalid_created_at_count: number;
}
export class RetentionPreviewError extends Error {
  readonly status = 503;
  readonly code = "retention_preview_unavailable";
  constructor() { super("Supabase retention preview is unavailable. Check the inventory migration and cloud storage configuration."); }
}

function parseInventory(value: unknown): InventoryRow[] {
  if (!Array.isArray(value) || value.length !== RETENTION_CATEGORIES.length) throw new RetentionPreviewError();
  const seen = new Set<string>();
  return value.map(raw => {
    if (!raw || typeof raw !== "object") throw new RetentionPreviewError();
    const row = raw as InventoryRow;
    if (!RETENTION_CATEGORIES.includes(row.category) || seen.has(row.category)
      || !Number.isSafeInteger(row.total_count) || row.total_count < 0
      || !Number.isSafeInteger(row.invalid_created_at_count) || row.invalid_created_at_count < 0 || row.invalid_created_at_count > row.total_count) throw new RetentionPreviewError();
    seen.add(row.category);
    const validCount = row.total_count - row.invalid_created_at_count;
    if (validCount === 0) {
      if (row.oldest_created_at !== null || row.newest_created_at !== null) throw new RetentionPreviewError();
    } else if (typeof row.oldest_created_at !== "string" || typeof row.newest_created_at !== "string"
      || !Number.isFinite(Date.parse(row.oldest_created_at)) || !Number.isFinite(Date.parse(row.newest_created_at))
      || Date.parse(row.oldest_created_at) > Date.parse(row.newest_created_at)) throw new RetentionPreviewError();
    // Deliberately select fields: never forward unexpected RPC payloads.
    return { category: row.category, total_count: row.total_count, oldest_created_at: row.oldest_created_at,
      newest_created_at: row.newest_created_at, invalid_created_at_count: row.invalid_created_at_count };
  });
}

/** Shared report contract. R06-R09 add real eligibility; unknown is never zero. */
export function buildRetentionPreview(inventory: unknown, serverId: string, now = new Date()) {
  if (!Number.isFinite(now.getTime()) || !serverId) throw new RetentionPreviewError();
  const rows = parseInventory(inventory);
  return {
    version: 1, mode: "inventory_only" as const, canDelete: false as const,
    scope: { kind: "server" as const, serverId }, asOf: now.toISOString(),
    notice: "Eligibility is not implemented. No rows are approved for deletion. Existing activity cleanup is unchanged.",
    categories: RETENTION_CATEGORIES.map(category => {
      const row = rows.find(entry => entry.category === category)!;
      const reason = category === "playback_sessions" ? "viewing_data_preservation_required" : category === "catalog_events" ? "bridge_policy_unresolved" : "eligibility_not_implemented";
      return {
        category, countUnit: "rows" as const, status: "not_evaluated" as const,
        totalCount: row.total_count, eligibleCount: null, protectedCount: row.total_count,
        protectionReasons: [{ code: reason, count: row.total_count }],
        observedRange: { field: category === "event_receipts" ? "processed_at" : category === "acquisitions" ? "record.created_at" : "created_at", oldest: row.oldest_created_at, newest: row.newest_created_at,
          invalidTimestampCount: row.invalid_created_at_count, usage: "inventory_only_not_eligibility" },
        policyCutoffs: policies[category].map(policy => ({ ...policy, cutoff: new Date(now.getTime() - policy.days * 86_400_000).toISOString(), comparison: "strictly_older_than" })),
      };
    }),
  };
}

/** Never scans or falls back to local SQLite, and never calls a mutation RPC. */
export async function previewRetention() {
  try {
    if (!cloudJobStoreEnabled() || !cloudActivityEnabled() || !cloudEventsEnabled()) throw new RetentionPreviewError();
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.rpc("novi_retention_inventory", { p_server_id: serverId }).abortSignal(AbortSignal.timeout(10_000));
    if (error) throw new RetentionPreviewError();
    return buildRetentionPreview(data, serverId);
  } catch { throw new RetentionPreviewError(); }
}
