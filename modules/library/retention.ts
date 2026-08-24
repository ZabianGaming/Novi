import { getRuntimeBindings } from "../runtime.ts";
import { ensureNoviSchema } from "../persistence.ts";

export interface RetentionPolicy {
  id: string; tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season";
  seasonNumber: number | null; keep: boolean; title: string; year: string | null; imdbId: string | null;
}

export interface RetentionInput {
  tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season"; seasonNumber: number | null;
  keep: boolean; title: string; year: string | null; imdbId: string | null;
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
  const database = getRuntimeBindings().DB;
  if (!database) return [];
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT id, tvdb_id AS tvdbId, media_type AS mediaType, scope, season_number AS seasonNumber, keep, title, year, imdb_id AS imdbId FROM retention_policies WHERE tvdb_id = ? AND media_type = ?").bind(tvdbId, mediaType).all<Record<string, unknown>>();
  return result.results.map((row) => ({ ...row, keep: row.keep === 1, seasonNumber: row.seasonNumber === null ? null : Number(row.seasonNumber) } as unknown as RetentionPolicy));
}

export async function setRetentionPolicy(input: RetentionInput, actorId: string): Promise<RetentionPolicy> {
  const database = getRuntimeBindings().DB;
  if (!database) throw new RetentionError("Retention storage is unavailable.", 503, "retention_storage_unavailable");
  if (input.scope === "season" && input.seasonNumber === null) throw new RetentionError("A season policy needs a season number.");
  if (input.scope === "title" && input.seasonNumber !== null) throw new RetentionError("A title policy may not carry a season number.");
  await ensureNoviSchema(database);
  const now = new Date().toISOString();
  await database.prepare("INSERT INTO retention_policies (id, tvdb_id, media_type, scope, season_number, keep, title, year, imdb_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tvdb_id, media_type, scope, ifnull(season_number, -1)) DO UPDATE SET keep = excluded.keep, title = excluded.title, year = excluded.year, imdb_id = excluded.imdb_id, created_by = excluded.created_by, updated_at = excluded.updated_at")
    .bind(crypto.randomUUID(), input.tvdbId, input.mediaType, input.scope, input.seasonNumber, input.keep ? 1 : 0, input.title, input.year, input.imdbId, actorId, now, now).run();
  const stored = await listRetentionPolicies(input.tvdbId, input.mediaType);
  const match = stored.find((policy) => policy.scope === input.scope && policy.seasonNumber === input.seasonNumber);
  if (!match) throw new RetentionError("The retention policy could not be stored.", 502, "retention_write_failed");
  return match;
}
