import { AcquisitionError, inspectLocalWatch, inspectTorBoxWatch, inspectWatch, startWatch, type AcquisitionInput } from "@/modules/acquisition/service";
import { IndexerClientError } from "@/modules/indexers/client";
import { TorBoxClientError } from "@/modules/torbox/client";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { readAccountStreamingProfile, StreamingProfileError } from "@/modules/profiles/account-streaming-profile";

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const title = parameters.get("title")?.trim() || "";
  const jobId = parameters.get("jobId")?.trim() || null;
  const season = optionalNumber(parameters.get("season"));
  const episode = optionalNumber(parameters.get("episode"));
  const absoluteEpisode = optionalNumber(parameters.get("absoluteEpisode"));
  const year = parameters.get("year")?.trim() || null;
  const mediaType = parameters.get("mediaType");
  const isAnime = parameters.get("isAnime") === "1";
  if (title.length < 2 || title.length > 240) return problem(400, "invalid_title", "A valid title is required.");
  if (jobId && !/^\d+$/.test(jobId)) return problem(400, "invalid_job_id", "A valid TorBox job ID is required.");
  if (season === false || episode === false || absoluteEpisode === false) return problem(400, "invalid_episode_scope", "Season, episode, and absolute episode must be non-negative integers.");
  if (year && !/^(?:19|20)\d{2}$/.test(year)) return problem(400, "invalid_year", "A valid release year is required.");
  if (mediaType && mediaType !== "series" && mediaType !== "movie") return problem(400, "invalid_media_type", "A valid media type is required.");
  const normalizedMediaType = mediaType === "series" || mediaType === "movie" ? mediaType : null;
  const runtimeMinutes = parameters.has("runtimeMinutes") ? Number(parameters.get("runtimeMinutes")) : null;
  const seasonEpisodeCount = optionalNumber(parameters.get("seasonEpisodeCount"));
  if (runtimeMinutes !== null && (!Number.isFinite(runtimeMinutes) || runtimeMinutes <= 0 || runtimeMinutes > 1440)) return problem(400, "invalid_runtime", "A valid runtime is required.");
  if (seasonEpisodeCount === false || seasonEpisodeCount !== null && (seasonEpisodeCount < 1 || seasonEpisodeCount > 1000)) return problem(400, "invalid_episode_count", "A valid season episode count is required.");
  try {
    const actor = await getNoviUser();
    const selection: AcquisitionInput = { tvdbId: 0, mediaType: normalizedMediaType ?? "series", title, year, season, episode, absoluteEpisode, isAnime, scope: "poll", query: title, runtimeMinutes, seasonEpisodeCount, streamingProfile: actor ? await readAccountStreamingProfile(actor.id) : undefined };
    return Response.json(await inspectWatch(title, jobId, season, episode, year, normalizedMediaType, absoluteEpisode, isAnime, selection), { headers: { "cache-control": "no-store" } });
  }
  catch (error) { return handled(error); }
}

export async function POST(request: Request) {
  const input = await acquisitionInput(request);
  if (input instanceof Response) return input;
  const actor = await getNoviUser(); input.userId = actor?.id ?? (!getSupabaseAuthConfiguration().configured ? input.userId : null);
  try {
    if (actor && input.phase !== "local") input.streamingProfile = await readAccountStreamingProfile(actor.id);
    const result = input.phase === "local" ? await inspectLocalWatch(input) : input.phase === "torbox" ? await inspectTorBoxWatch(input) : await startWatch(input);
    return Response.json(result, { status: result.state === "ready" ? 200 : 202, headers: { "cache-control": "no-store" } });
  }
  catch (error) { return handled(error); }
}

async function acquisitionInput(request: Request): Promise<(AcquisitionInput & { phase: "local" | "torbox" | "acquire" }) | Response> {
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const title = typeof item.title === "string" ? item.title.trim() : ""; const query = typeof item.query === "string" ? item.query.trim() : title;
  if (!Number.isSafeInteger(item.tvdbId) || (item.mediaType !== "series" && item.mediaType !== "movie") || title.length < 1 || title.length > 240 || query.length < 2 || query.length > 240) return problem(400, "invalid_acquisition", "The acquisition request is invalid.");
  const phase = item.phase === "local" || item.phase === "torbox" || item.phase === "acquire" ? item.phase : "acquire";
  if (item.runtimeMinutes != null && (typeof item.runtimeMinutes !== "number" || !Number.isFinite(item.runtimeMinutes) || item.runtimeMinutes <= 0 || item.runtimeMinutes > 1440)) return problem(400, "invalid_runtime", "Runtime must be between 0 and 1440 minutes.");
  if (item.seasonEpisodeCount != null && (!Number.isSafeInteger(item.seasonEpisodeCount) || Number(item.seasonEpisodeCount) < 1 || Number(item.seasonEpisodeCount) > 1000)) return problem(400, "invalid_episode_count", "A valid season episode count is required.");
  return { runtimeMinutes: typeof item.runtimeMinutes === "number" ? item.runtimeMinutes : null, seasonEpisodeCount: typeof item.seasonEpisodeCount === "number" ? item.seasonEpisodeCount : null, tvdbId: item.tvdbId as number, mediaType: item.mediaType, title, year: typeof item.year === "string" ? item.year : null, imdbId: typeof item.imdbId === "string" && /^tt\d{7,10}$/.test(item.imdbId) ? item.imdbId : null, season: Number.isSafeInteger(item.season) ? item.season as number : null, episode: Number.isSafeInteger(item.episode) ? item.episode as number : null, absoluteEpisode: Number.isSafeInteger(item.absoluteEpisode) ? item.absoluteEpisode as number : null, isAnime: item.isAnime === true, preferCompatible: item.preferCompatible === true, scope: typeof item.scope === "string" ? item.scope.slice(0, 80) : "title", query, userId: typeof item.userId === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(item.userId) ? item.userId : null, phase };
}

function handled(error: unknown) { if (error instanceof StreamingProfileError) return problem(503, "streaming_profile_unavailable", error.message); if (error instanceof AcquisitionError || error instanceof IndexerClientError || error instanceof TorBoxClientError) return problem(error.status, error.code, error.message); return problem(502, "watch_acquisition_failed", "Novi could not start playback acquisition."); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Watch acquisition error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
function optionalNumber(value: string | null): number | null | false { if (value === null || value === "") return null; const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : false; }
