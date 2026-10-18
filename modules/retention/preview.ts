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
  acquisitions: [approved("completed", 30, "terminal_at"), approved("terminal_failure_without_recovery", 90, "terminal_at")],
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

const assessedCategories = new Set<RetentionCategory>(["jobs", "job_history", "activity", "events", "event_receipts", "acquisitions"]);
const protectionCodes = new Set(["playback_hold", "nonterminal_job", "lease_or_claim", "invalid_completion_anchor",
  "attempt_evidence_incomplete", "retention_period", "idempotency_replay_unproven", "job_relationship",
  "activity_reference", "event_reference", "unknown_task_reference", "linked_job_not_safely_terminal",
  "linked_failure_evidence_period", "invalid_creation_anchor", "unknown_severity", "unknown_event_contract", "pending_event",
  "invalid_event_anchor", "catalog_bridge_reference", "event_replay_unproven", "consumer_dependency_unproven",
  "missing_consumer_ack", "linked_job_evidence_period", "job_event_reference", "active_queue_lease", "nonterminal_acquisition",
  "recoverable_acquisition", "missing_terminal_observation", "asset_dependency_unproven"]);
const safeCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Validate aggregate eligibility without exposing IDs, payloads or arbitrary reason text. */
export function buildEligibilityPreview(value: unknown, serverId: string) {
  if (!value || typeof value !== "object") throw new RetentionPreviewError();
  const raw = value as Record<string, unknown>;
  if (typeof raw.as_of !== "string" || !Number.isFinite(Date.parse(raw.as_of))) throw new RetentionPreviewError();
  const asOf = Date.parse(raw.as_of);
  const base = buildRetentionPreview(raw.categories, serverId, new Date(asOf));
  const entries = raw.categories as Array<Record<string, unknown>>;
  return {
    ...base, version: 3, mode: "partial_eligibility_preview" as const,
    notice: "Operational eligibility evaluated; acquisitions with unproven asset dependencies remain held. Playback sessions and catalog bridge records remain protected. This preview cannot delete; existing activity cleanup is unchanged.",
    categories: base.categories.map(category => {
      if (!assessedCategories.has(category.category)) return category;
      const row = entries.find(entry => entry.category === category.category)!;
      if (!safeCount(row.eligible_count) || !safeCount(row.protected_count)
        || row.eligible_count + row.protected_count !== category.totalCount || !Array.isArray(row.protection_reasons)) throw new RetentionPreviewError();
      const seen = new Set<string>();
      const reasons = row.protection_reasons.map((item: unknown) => {
        if (!item || typeof item !== "object") throw new RetentionPreviewError();
        const reason = item as Record<string, unknown>;
        if (typeof reason.code !== "string" || !protectionCodes.has(reason.code) || seen.has(reason.code)
          || !safeCount(reason.count) || reason.count === 0) throw new RetentionPreviewError();
        seen.add(reason.code); return { code: reason.code, count: reason.count };
      });
      if (reasons.reduce((sum, reason) => sum + reason.count, 0) !== row.protected_count) throw new RetentionPreviewError();
      const oldest = row.oldest_eligible_at, newest = row.newest_eligible_at;
      if (row.eligible_count === 0 ? oldest !== null || newest !== null
        : typeof oldest !== "string" || typeof newest !== "string" || !Number.isFinite(Date.parse(oldest))
          || !Number.isFinite(Date.parse(newest)) || Date.parse(oldest) > Date.parse(newest) || Date.parse(newest) > asOf) throw new RetentionPreviewError();
      return { ...category, status: "evaluated" as const, eligibleCount: row.eligible_count,
        protectedCount: row.protected_count, protectionReasons: reasons,
        eligibleAgeRange: { field: ({ activity: "created_at", job_history: "parent_job.completed_at", jobs: "completed_at",
          events: "published_at_or_dead_lettered_at", event_receipts: "parent_event.published_at_or_dead_lettered_at", acquisitions: "terminal_at" } as Record<string, string>)[category.category], oldest, newest } };
    }),
  };
}

/** Never scans or falls back to local SQLite, and never calls a mutation RPC. */
export async function previewRetention() {
  try {
    if (!cloudJobStoreEnabled() || !cloudActivityEnabled() || !cloudEventsEnabled()) throw new RetentionPreviewError();
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.rpc("novi_retention_preview", { p_server_id: serverId }).abortSignal(AbortSignal.timeout(10_000));
    if (error) throw new RetentionPreviewError();
    return buildEligibilityPreview(data, serverId);
  } catch { throw new RetentionPreviewError(); }
}
