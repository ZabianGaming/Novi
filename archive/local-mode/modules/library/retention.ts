import { getRuntimeBindings } from "../runtime.ts";
import { ensureNoviSchema } from "../persistence.ts";
import { cloudPolicyEnabled, policyRpc } from "../settings/cloud-policy-store.ts";
import { requestAcquisitionReconciliation } from "../tasks/wake.ts";

export interface RetentionPolicy {
  id: string; tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season";
  seasonNumber: number | null; keep: boolean; title: string; year: string | null; imdbId: string | null; isAnime: boolean; episodeMap: Array<{ episodeNumber: number; absoluteNumber: number }>;
}

/** The fields the acquisition queue needs to keep one retention target downloaded. */
export type RetentionTarget = Pick<RetentionPolicy, "tvdbId" | "mediaType" | "scope" | "seasonNumber" | "title" | "year" | "imdbId"> & Partial<Pick<RetentionPolicy, "isAnime" | "episodeMap">>;

export interface RetentionInput {
  tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season"; seasonNumber: number | null;
  keep: boolean; title: string; year: string | null; imdbId: string | null; isAnime: boolean; episodeMap: Array<{ episodeNumber: number; absoluteNumber: number }>;
}

export class RetentionError extends Error {
  status: number; code: string;
  constructor(message: string, status = 400, code = "invalid_retention") { super(message); this.name = "RetentionError"; this.status = status; this.code = code; }
}

/**
 * Decide whether one target should live on the server. Most specific wins:
 * a season policy beats a title policy, which beats the global default.
 */
export function resolveRetention(policies: RetentionPolicy[], target: { seasonNumber?: number | null }, keepDefault: "none" | "all") {
  const season = typeof target.seasonNumber === "number" ? target.seasonNumber : null;
  if (season !== null) {
    const seasonPolicy = policies.find((policy) => policy.scope === "season" && policy.seasonNumber === season);
    if (seasonPolicy) return seasonPolicy.keep;
  }
  const titlePolicy = policies.find((policy) => policy.scope === "title");
  if (titlePolicy) return titlePolicy.keep;
  return keepDefault === "all";
}

export async function listRetentionPolicies(tvdbId: number, mediaType: "movie" | "series"): Promise<RetentionPolicy[]> {
  if (cloudPolicyEnabled()) return policyRpc<RetentionPolicy[]>("novi_list_retention_policies", { p_tvdb_id: tvdbId, p_media_type: mediaType });
  const database = getRuntimeBindings().DB;
  if (!database) return [];
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT id, tvdb_id AS tvdbId, media_type AS mediaType, scope, season_number AS seasonNumber, keep, title, year, imdb_id AS imdbId, is_anime AS isAnime, episode_map AS episodeMap FROM retention_policies WHERE tvdb_id = ? AND media_type = ?").bind(tvdbId, mediaType).all<Record<string, unknown>>();
  return result.results.map(publicRetentionPolicy);
}

export async function listKeptRetentionPolicies(database: D1Database | null = getRuntimeBindings().DB ?? null): Promise<RetentionPolicy[]> {
  if (cloudPolicyEnabled()) return policyRpc<RetentionPolicy[]>("novi_list_retention_policies", { p_kept_only: true });
  if (!database) return [];
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT id, tvdb_id AS tvdbId, media_type AS mediaType, scope, season_number AS seasonNumber, keep, title, year, imdb_id AS imdbId, is_anime AS isAnime, episode_map AS episodeMap FROM retention_policies WHERE keep = 1").all<Record<string, unknown>>();
  return result.results.map(publicRetentionPolicy);
}

export async function setRetentionPolicy(input: RetentionInput, actorId: string): Promise<RetentionPolicy> {
  if (cloudPolicyEnabled()) {
    const result = await policyRpc<RetentionPolicy | { error: string }>("novi_set_retention_policy", { p_record: input, p_actor_id: actorId });
    if ("error" in result) throw new RetentionError("Invalid retention policy.");
    requestAcquisitionReconciliation();
    return result;
  }
  const database = getRuntimeBindings().DB;
  if (!database) throw new RetentionError("Retention storage is unavailable.", 503, "retention_storage_unavailable");
  if (input.scope === "season" && input.seasonNumber === null) throw new RetentionError("A season policy needs a season number.");
  if (input.scope === "title" && input.seasonNumber !== null) throw new RetentionError("A title policy may not carry a season number.");
  await ensureNoviSchema(database);
  const now = new Date().toISOString();
  await database.prepare("INSERT INTO retention_policies (id, tvdb_id, media_type, scope, season_number, keep, title, year, imdb_id, is_anime, episode_map, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tvdb_id, media_type, scope, ifnull(season_number, -1)) DO UPDATE SET keep = excluded.keep, title = excluded.title, year = excluded.year, imdb_id = excluded.imdb_id, is_anime = excluded.is_anime, episode_map = excluded.episode_map, created_by = excluded.created_by, updated_at = excluded.updated_at")
    .bind(crypto.randomUUID(), input.tvdbId, input.mediaType, input.scope, input.seasonNumber, input.keep ? 1 : 0, input.title, input.year, input.imdbId, input.isAnime ? 1 : 0, JSON.stringify(input.episodeMap), actorId, now, now).run();
  const stored = await listRetentionPolicies(input.tvdbId, input.mediaType);
  const match = stored.find((policy) => policy.scope === input.scope && policy.seasonNumber === input.seasonNumber);
  if (!match) throw new RetentionError("The retention policy could not be stored.", 502, "retention_write_failed");
  requestAcquisitionReconciliation();
  return match;
}

function publicRetentionPolicy(row: Record<string, unknown>): RetentionPolicy { return { ...row, keep: row.keep === 1, isAnime: row.isAnime === 1, episodeMap: parseEpisodeMap(row.episodeMap), seasonNumber: row.seasonNumber === null ? null : Number(row.seasonNumber) } as unknown as RetentionPolicy; }

function parseEpisodeMap(value: unknown) { try { const parsed = JSON.parse(typeof value === "string" ? value : "[]"); return Array.isArray(parsed) ? parsed.filter((item) => item && Number.isSafeInteger(item.episodeNumber) && Number.isSafeInteger(item.absoluteNumber)).map((item) => ({ episodeNumber: Number(item.episodeNumber), absoluteNumber: Number(item.absoluteNumber) })) : []; } catch { return []; } }
