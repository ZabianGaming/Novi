import { enqueueRetention } from "@/modules/acquisition/service";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getLibrarySettings } from "@/modules/library/settings";
import { listRetentionPolicies, RetentionError, setRetentionPolicy, type RetentionInput } from "@/modules/library/retention";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { policyStorageResponse } from "@/modules/settings/cloud-policy-store";

export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to read retention policies.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can read retention policies.");
  const parameters = new URL(request.url).searchParams;
  const tvdbId = Number(parameters.get("tvdbId"));
  const mediaType = parameters.get("mediaType");
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 1 || (mediaType !== "series" && mediaType !== "movie")) return problem(400, "invalid_retention_query", "A valid TVDB ID and media type are required.");
  try {
  const { keepDefault } = await getLibrarySettings();
  const policies = await listRetentionPolicies(tvdbId, mediaType);
  const database = getRuntimeBindings().DB;
  let assets: Array<{ id: string; scope: string; state: string }> = [];
  if (database) {
    await ensureNoviSchema(database);
    const result = await database.prepare("SELECT id, scope, state FROM media_assets WHERE tvdb_id = ? AND media_type = ?").bind(tvdbId, mediaType).all<{ id: string; scope: string; state: string }>();
    assets = result.results;
  }
  return Response.json({ policies, keepDefault, assets }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) { return policyStorageResponse(error, "Retention error") ?? problem(502, "retention_load_failed", "Novi could not load retention policies."); }
}

export async function PUT(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to change retention policies.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can change retention policies.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON retention policy is required."); }
  const input = retentionInput(value);
  if (!input) return problem(400, "invalid_retention", "The retention policy is invalid.");
  try {
    const policy = await setRetentionPolicy(input, user.id);
    // Queue immediately so an admin can close the browser; a temporarily
    // unavailable queue must not lose the policy they just set.
    let enqueued = 0;
    if (policy.keep) { try { enqueued = (await enqueueRetention(policy)).enqueued; } catch { enqueued = 0; } }
    return Response.json({ policy, enqueued }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) { return policyStorageResponse(error, "Retention error") ?? (error instanceof RetentionError ? problem(error.status, error.code, error.message) : problem(502, "retention_save_failed", "Novi could not save the retention policy.")); }
}

function retentionInput(value: unknown): RetentionInput | null {
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const tvdbId = Number(item.tvdbId);
  const mediaType = item.mediaType === "series" || item.mediaType === "movie" ? item.mediaType : null;
  const scope = item.scope === "title" || item.scope === "season" ? item.scope : null;
  const seasonNumber = item.seasonNumber === null || item.seasonNumber === undefined ? null : Number(item.seasonNumber);
  const title = typeof item.title === "string" ? item.title.trim().slice(0, 240) : "";
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 1 || !mediaType || !scope || !title) return null;
  if (seasonNumber !== null && (!Number.isSafeInteger(seasonNumber) || seasonNumber < 0)) return null;
  return {
    tvdbId, mediaType, scope, seasonNumber, keep: item.keep === true, title,
    year: typeof item.year === "string" && /^(?:19|20)\d{2}$/.test(item.year) ? item.year : null,
    imdbId: typeof item.imdbId === "string" && /^tt\d{7,10}$/.test(item.imdbId) ? item.imdbId : null,
    isAnime: item.isAnime === true,
    episodeMap: Array.isArray(item.episodeMap) ? item.episodeMap.flatMap((value) => { const episode = value && typeof value === "object" ? value as Record<string, unknown> : {}; return Number.isSafeInteger(episode.episodeNumber) && Number.isSafeInteger(episode.absoluteNumber) ? [{ episodeNumber: Number(episode.episodeNumber), absoluteNumber: Number(episode.absoluteNumber) }] : []; }).slice(0, 1000) : [],
  };
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library retention error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
