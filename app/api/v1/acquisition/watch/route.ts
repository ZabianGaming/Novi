import { deploymentMode } from "@/modules/deployment/profile";
import { normalizeStreamingProfile } from "@/modules/profiles/streaming-profile";
import { loadPlaybackSettings } from "@/modules/playback/settings";
import { loadTorBoxPlaybackSettings } from "@/modules/torbox/playback-settings";
import { verifyWatchDynamicRange } from "@/modules/acquisition/hdr-verification";
import { getDevice } from "@/modules/devices/registration";
import { getRuntimeBindings } from "@/modules/runtime";
import { LocalLibraryError } from "@/modules/library/client";
import { AcquisitionError, inspectLocalWatch, inspectTorBoxWatch, inspectWatch, startWatch, prepareWatchBackups, rejectWatchVersion, type AcquisitionInput } from "@/modules/acquisition/service";
import { IndexerClientError } from "@/modules/indexers/client";
import { TorBoxClientError } from "@/modules/torbox/client";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { readAccountStreamingProfile, StreamingProfileError } from "@/modules/profiles/account-streaming-profile";
import { acquisitionTransientFailure } from "@/modules/acquisition/transient-errors";
import { WATCH_PROGRESS_TYPE, watchProgressResponse } from "@/modules/acquisition/watch-progress";
import { createWatchTrace } from "@/modules/acquisition/watch-trace";
import { problemFor, readJson, json } from "@/modules/http/problem";
const routeProblem = problemFor("Watch acquisition error");
const problem = (status: number, code: string, detail: string, retryAfter?: number) => routeProblem(status, code, detail, { retryAfter });

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const title = parameters.get("title")?.trim() || "";
  const tvdbId = parameters.has("tvdbId") ? Number(parameters.get("tvdbId")) : 0;
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 0) return problem(400, "invalid_title", "A valid title identity is required.");
  const jobId = parameters.get("jobId")?.trim() || null;
  const season = optionalNumber(parameters.get("season"));
  const episode = optionalNumber(parameters.get("episode"));
  const absoluteEpisode = optionalNumber(parameters.get("absoluteEpisode"));
  const year = parameters.get("year")?.trim() || null;
  const mediaType = parameters.get("mediaType");
  const edition = parameters.get("edition");
  if (edition !== null && (mediaType !== "movie" || !["theatrical", "extended", "directors-cut", "unrated"].includes(edition))) return problem(400, "invalid_edition", "Choose a supported movie edition.");
  const isAnime = parameters.get("isAnime") === "1";
  if (title.length < 2 || title.length > 240) return problem(400, "invalid_title", "A valid title is required.");
  if (jobId && !/^\d+$/.test(jobId)) return problem(400, "invalid_job_id", "A valid TorBox job ID is required.");
  if (season === false || episode === false || absoluteEpisode === false) return problem(400, "invalid_episode_scope", "Season, episode, and absolute episode must be non-negative integers.");
  if (year && !/^(?:19|20)\d{2}$/.test(year)) return problem(400, "invalid_year", "A valid release year is required.");
  if (mediaType && mediaType !== "series" && mediaType !== "movie") return problem(400, "invalid_media_type", "A valid media type is required.");
  if (parameters.has("preferSdr") && !["0", "1"].includes(parameters.get("preferSdr")!)) return problem(400, "invalid_selection", "The SDR playback preference is invalid.");
  if (parameters.has("download") && !["0", "1"].includes(parameters.get("download")!)) return problem(400, "invalid_selection", "The download preference is invalid.");
  if (parameters.has("directOnly") && !["0", "1"].includes(parameters.get("directOnly")!)) return problem(400, "invalid_selection", "The direct playback preference is invalid.");
  if (parameters.has("preferCompatible") && !["0", "1"].includes(parameters.get("preferCompatible")!)) return problem(400, "invalid_selection", "The compatibility preference is invalid.");
  const deviceId = parameters.get("deviceId") ?? undefined;
  const excludedSources = parseExclusions(parameters.get("excludedSources"));
  if (deviceId && !/^device_[a-f0-9]{32}$/.test(deviceId) || excludedSources === null) return problem(400, "invalid_selection", "The device or excluded sources are invalid.");
  const normalizedMediaType = mediaType === "series" || mediaType === "movie" ? mediaType : null;
  // 0 means "unknown" (TheTVDB has no runtime for many new movies).
  const runtimeMinutes = parameters.has("runtimeMinutes") && Number(parameters.get("runtimeMinutes")) !== 0 ? Number(parameters.get("runtimeMinutes")) : null;
  const seasonEpisodeCount = optionalNumber(parameters.get("seasonEpisodeCount"));
  if (runtimeMinutes !== null && (!Number.isFinite(runtimeMinutes) || runtimeMinutes <= 0 || runtimeMinutes > 1440)) return problem(400, "invalid_runtime", "A valid runtime is required.");
  if (seasonEpisodeCount === false || seasonEpisodeCount !== null && (seasonEpisodeCount < 1 || seasonEpisodeCount > 1000)) return problem(400, "invalid_episode_count", "A valid season episode count is required.");
  try {
    const actor = await getNoviUser();
    const selection: AcquisitionInput = { edition: edition as AcquisitionInput["edition"] ?? undefined, download: parameters.get("download") === "1", preferCompatible: parameters.get("preferCompatible") === "1", directOnly: parameters.get("directOnly") === "1", preferSdr: parameters.get("preferSdr") === "1", userId: actor?.id, deviceId, excludedSources, tvdbId, mediaType: normalizedMediaType ?? "series", title, year, season, episode, absoluteEpisode, episodeName: parameters.get("episodeName")?.slice(0,240), isAnime, scope: "poll", query: title, runtimeMinutes, seasonEpisodeCount, streamingProfile: actor ? await readAccountStreamingProfile(actor.id) : undefined };
    await applyDevice(selection, actor);
    return json(await verifyWatchDynamicRange(await inspectWatch(title, jobId, season, episode, year, normalizedMediaType, absoluteEpisode, isAnime, selection), selection));
  }
  catch (error) { return handled(error); }
}

export async function POST(request: Request) {
  const input = await acquisitionInput(request);
  if (input instanceof Response) return input;
  try {
    const actor = await getNoviUser(); input.userId = actor?.id ?? (!getSupabaseAuthConfiguration().configured ? input.userId : null);
    if ((input.savedVersionId || input.phase === "prepare" || input.phase === "reject") && !actor) return problem(401, "authentication_required", "Sign in to manage playback versions.");
    if (actor) input.streamingProfile = await readAccountStreamingProfile(actor.id);
    await applyDevice(input, actor);
    if (input.phase === "reject") {
      if (!input.rejectSource) return problem(400, "source_required", "A current source is required.");
      await rejectWatchVersion(input, input.rejectSource);
      return json({ state: "rejected" });
    }
    if (input.phase === "prepare") {
      if (!input.directOnly) return json({ state: "skipped" });
      if (input.mediaType === "series" && (input.season == null || input.episode == null)) return problem(400, "episode_required", "Select an episode to prepare playback.");
      await prepareWatchBackups(input);
      return json({ state: "prepared" });
    }
    if (input.phase === "acquire") {
      const { retryReason, previousJobId, ...selection } = input;
      const trace = createWatchTrace(selection, { database: getRuntimeBindings().DB, retryReason, previousJobId });
      const acquire = async (report: (stage: Parameters<typeof trace.report>[0]) => void = () => {}) => {
        try {
          const result = await verifyWatchDynamicRange(await startWatch(selection, stage => { trace.report(stage); report(stage); }), selection);
          await trace.finish(result);
          return result;
        } catch (error) { await trace.finish(undefined, error instanceof Error && error.name === "AbortError" ? "cancelled" : "failed"); throw error; }
      };
      if (request.headers.get("accept") === WATCH_PROGRESS_TYPE) {
        const response = watchProgressResponse(acquire, handled);
        response.headers.set("x-novi-request-id", trace.id);
        return response;
      }
      const result = await acquire();
      return json(result, { status: result.state === "ready" ? 200 : 202, headers: { "x-novi-request-id": trace.id } });
    }
    const selected = input.phase === "local" ? await inspectLocalWatch(input) : await inspectTorBoxWatch(input);
    const result = await verifyWatchDynamicRange(selected, input);
    return json(result, { status: result.state === "ready" ? 200 : 202 });
  }
  catch (error) { return handled(error); }
}

async function acquisitionInput(request: Request): Promise<(AcquisitionInput & { phase: "local" | "torbox" | "acquire" | "prepare" | "reject"; rejectSource?: string; retryReason?: unknown; previousJobId?: unknown }) | Response> {
  const value = await readJson(request, () => problem(400, "invalid_request", "A JSON request body is required.")); if (value instanceof Response) return value;
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const title = typeof item.title === "string" ? item.title.trim() : ""; const query = typeof item.query === "string" ? item.query.trim() : title;
  if (!Number.isSafeInteger(item.tvdbId) || (item.mediaType !== "series" && item.mediaType !== "movie") || title.length < 1 || title.length > 240 || query.length < 2 || query.length > 240) return problem(400, "invalid_acquisition", "The acquisition request is invalid.");
  if (item.savedVersionId !== undefined && (typeof item.savedVersionId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item.savedVersionId))) return problem(400, "invalid_saved_version", "Choose a valid saved version.");
  if (item.edition !== undefined && (item.mediaType !== "movie" || typeof item.edition !== "string" || !["theatrical", "extended", "directors-cut", "unrated"].includes(item.edition))) return problem(400, "invalid_edition", "Choose a supported movie edition.");
  if (item.edition !== undefined && item.savedVersionId !== undefined) return problem(400, "invalid_selection", "Choose an edition or an exact saved file.");
  const excludedSources = parseExclusions(item.excludedSources);
  if (item.deviceId !== undefined && (typeof item.deviceId !== "string" || !/^device_[a-f0-9]{32}$/.test(item.deviceId)) || excludedSources === null) return problem(400, "invalid_selection", "The device or excluded sources are invalid.");
  if (item.preferSdr !== undefined && typeof item.preferSdr !== "boolean") return problem(400, "invalid_selection", "The SDR playback preference is invalid.");
  if (item.download !== undefined && typeof item.download !== "boolean") return problem(400, "invalid_selection", "The download preference is invalid.");
  if (item.directOnly !== undefined && typeof item.directOnly !== "boolean") return problem(400, "invalid_selection", "The direct playback preference is invalid.");
  if (item.rejectSource !== undefined && (typeof item.rejectSource !== "string" || !/^source_torbox_\d+_\d+$/.test(item.rejectSource))) return problem(400, "invalid_source", "A valid TorBox source is required.");
  if (item.savedVersionId && item.mediaType === "series" && (!Number.isInteger(item.season) || Number(item.season) < 0 || !Number.isInteger(item.episode) || Number(item.episode) < 1)) return problem(400, "episode_required", "Choose an episode for this saved version.");
  const phase = item.phase === "local" || item.phase === "torbox" || item.phase === "acquire" || item.phase === "prepare" || item.phase === "reject" ? item.phase : "acquire";
  // 0 means "unknown" (TheTVDB has no runtime for many new movies), not an error.
  const runtime = item.runtimeMinutes === 0 ? null : item.runtimeMinutes;
  if (runtime != null && (typeof runtime !== "number" || !Number.isFinite(runtime) || runtime < 0 || runtime > 1440)) return problem(400, "invalid_runtime", "Runtime must be more than 0 and at most 1440 minutes.");
  if (item.seasonEpisodeCount != null && (!Number.isSafeInteger(item.seasonEpisodeCount) || Number(item.seasonEpisodeCount) < 1 || Number(item.seasonEpisodeCount) > 1000)) return problem(400, "invalid_episode_count", "A valid season episode count is required.");
  return { edition: item.edition as AcquisitionInput["edition"], savedVersionId: typeof item.savedVersionId === "string" ? item.savedVersionId : undefined, rejectSource: typeof item.rejectSource === "string" ? item.rejectSource : undefined, download: item.download === true, directOnly: item.directOnly === true, preferSdr: item.preferSdr === true, deviceId: typeof item.deviceId === "string" ? item.deviceId : undefined, excludedSources, runtimeMinutes: typeof runtime === "number" ? runtime : null, seasonEpisodeCount: typeof item.seasonEpisodeCount === "number" ? item.seasonEpisodeCount : null, tvdbId: item.tvdbId as number, mediaType: item.mediaType, title, year: typeof item.year === "string" ? item.year : null, imdbId: typeof item.imdbId === "string" && /^tt\d{7,10}$/.test(item.imdbId) ? item.imdbId : null, season: Number.isSafeInteger(item.season) ? item.season as number : null, episode: Number.isSafeInteger(item.episode) ? item.episode as number : null, episodeName: typeof item.episodeName === "string" ? item.episodeName.slice(0,240) : null, absoluteEpisode: Number.isSafeInteger(item.absoluteEpisode) ? item.absoluteEpisode as number : null, isAnime: item.isAnime === true, preferCompatible: item.preferCompatible === true, scope: typeof item.scope === "string" ? item.scope.slice(0, 80) : "title", query, userId: typeof item.userId === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(item.userId) ? item.userId : null, phase, retryReason: item.retryReason, previousJobId: item.previousJobId };
}

function handled(error: unknown) { const transient = acquisitionTransientFailure(error); if (transient) return problem(transient.status, transient.code, transient.detail, transient.retryAfter); if (error instanceof TorBoxClientError) return problem(error.status, error.code, error.message, error.retryAfter); if (error instanceof StreamingProfileError) return problem(503, "streaming_profile_unavailable", error.message); if (error instanceof LocalLibraryError || error instanceof AcquisitionError || error instanceof IndexerClientError) return problem(error.status, error.code, error.message); return problem(502, "watch_acquisition_failed", "Novi could not start playback acquisition."); }
function optionalNumber(value: string | null): number | null | false { if (value === null || value === "") return null; const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : false; }

function parseExclusions(value: unknown): string[] | null {
  if (value == null) return [];
  try { const list = typeof value === "string" ? JSON.parse(value) : value; return Array.isArray(list) && list.length <= 8 && list.every(item => typeof item === "string" && /^\/watch\/(?:local\/[a-zA-Z0-9_-]{1,120}|[0-9]+\/[0-9]+)$/.test(item)) ? list : null; } catch { return null; }
}
async function applyDevice(input: AcquisitionInput, actor: Awaited<ReturnType<typeof getNoviUser>>) {
  const database = getRuntimeBindings().DB;
  if (input.download || deploymentMode() === "cloud") input.directOnly = true;
  if (deploymentMode() !== "cloud" && !input.download && input.directOnly && !(await loadTorBoxPlaybackSettings(database)).directStreamingEnabled) input.directOnly = false;
  // Recovery can narrow this attempt to SDR without changing account metadata.
  if (input.preferSdr) input.streamingProfile = normalizeStreamingProfile({ ...input.streamingProfile, hdrPreference: "sdr" });
  input.hdrCapabilities = {};
  if (!input.deviceId) {
    if (input.directOnly) throw new AcquisitionError("Register this playback device before selecting a direct release.", 400, "device_required");
    return;
  }
  const device = actor ? await getDevice(database, actor.id, input.deviceId) : null;
  if (!device) throw new AcquisitionError("Register this playback device before selecting a release.", 403, "device_not_registered");
  input.deviceProfile = device.profile;
  input.devicePlatform = device.platform;
  const settings = await loadPlaybackSettings(database);
  // Selection reuses this instead of reading the same setting again.
  input.serverPlaybackSettings = { preferConservativeFormats: settings.preferConservativeFormats };
  input.hdrCapabilities = { ...device.profile, videoCodecs: device.profile.directPlayProfiles.flatMap(profile => profile.videoCodecs), maxBitRate: Math.min(settings.maximumBitRate, device.profile.maxStreamingBitRate) };
}
