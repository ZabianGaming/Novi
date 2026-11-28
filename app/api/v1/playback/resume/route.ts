import { listSavedMedia, SavedMediaError } from "@/modules/acquisition/saved-media-store";
import { mappedFile } from "@/modules/acquisition/saved-media-types";
import { deploymentMode } from "@/modules/deployment/profile";
import { cloudPlaybackEnabled, PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getDevice } from "@/modules/devices/registration";
import { getRuntimeBindings } from "@/modules/runtime";
import { readPlaybackProgress } from "@/modules/playback/progress-store";
import { resumablePlayback } from "@/modules/playback/progress-policy";
import { playbackSearchParams } from "@/modules/playback/href";
import { parsePlaybackTarget } from "@/app/watch/playback-target";
import { TorBoxClient, TorBoxClientError } from "@/modules/torbox/client";
import { LocalLibraryClient, LocalLibraryError } from "@/modules/library/client";
import { sourceByProviderKey } from "@/modules/media-sources/cloud-store";
import { readVersions, versionAccountScope, VersionStorageError } from "@/modules/acquisition/version-store";
import { directFormatAllowed } from "@/modules/acquisition/direct-format";
import { loadTorBoxPlaybackSettings } from "@/modules/torbox/playback-settings";
import { preferredAirlockWatch } from "@/modules/acquisition/service";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";
import { acceptsPlaybackLanguage } from "@/modules/acquisition/release-language";
import { registerTorboxPlaybackSource } from "@/modules/media-sources/transient-registration";
import { createWatchTrace } from "@/modules/acquisition/watch-trace";
import { problemFor, NO_STORE } from "@/modules/http/problem";
const routeProblem = problemFor("Resume playback error");
const problem = (status: number, code: string, detail: string, retryAfter?: number) => routeProblem(status, code, detail, { retryAfter });

const headers = NO_STORE;
const missing = () => Response.json({ state: "missing" }, { headers });
const integer = (value: unknown, minimum: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= minimum;

/** Resume only the authenticated viewer's saved source; never accept a caller-supplied media URL. */
export async function POST(request: Request) {
  const startedAt = Date.now();
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to resume playback.");
  let input: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    input = value as Record<string, unknown>;
  } catch { return problem(400, "invalid_resume_request", "A JSON resume request is required."); }
  if (!integer(input.tvdbId, 1) || !["movie", "series"].includes(String(input.mediaType)) ||
      typeof input.deviceId !== "string" || !input.deviceId ||
      input.mediaType === "series" && (!integer(input.season, 0) || !integer(input.episode, 0))) {
    return problem(400, "invalid_resume_request", "A title, episode when applicable, and registered device are required.");
  }
  const database = getRuntimeBindings().DB;
  if (!database && !cloudPlaybackEnabled()) return problem(503, "playback_storage_unavailable", "Playback storage is unavailable.");
  try {
    const device = await getDevice(database, user.id, input.deviceId);
    if (!device) return problem(403, "device_not_registered", "Register this playback device first.");
    const key = input.mediaType === "series" ? `series:${input.tvdbId}:s${input.season}:e${input.episode}` : `movie:${input.tvdbId}`;
    const saved = await readPlaybackProgress(user.id, key);
    if (!saved || !resumablePlayback(saved) || saved.tvdbId !== input.tvdbId || saved.mediaType !== input.mediaType ||
        input.mediaType === "series" && (saved.seasonNumber !== input.season || saved.episodeNumber !== input.episode)) return missing();
    let target: ReturnType<typeof parsePlaybackTarget>;
    try { target = parsePlaybackTarget(saved.playbackHref!); } catch { return missing(); }
    const context = target.context;
    if (!context || context.tvdbId !== saved.tvdbId || context.mediaType !== saved.mediaType ||
        saved.mediaType === "series" && (context.seasonNumber !== saved.seasonNumber || context.episodeNumber !== saved.episodeNumber)) return missing();
    const expectedItem = saved.mediaType === "series" ? `item_series_tvdb_${saved.tvdbId}_s${saved.seasonNumber}_e${saved.episodeNumber}` : `item_movie_tvdb_${saved.tvdbId}`;
    const provider = target.torrentId ? "torbox" : "local";
    const providerKey = target.torrentId ? `${Number(target.torrentId)}:${Number(target.fileId)}` : target.assetId;
    const registered = providerKey ? await sourceByProviderKey(database, provider, providerKey) : null;
    if (registered?.item_id !== expectedItem) return missing();
    const streamingProfile = await readAccountStreamingProfile(user.id);
    let manualVersion = null;
    let manualAttempt = false;
    let managedTitle = false;
    if (typeof process !== "undefined" && process.env.NOVI_POLICY_STORE === "supabase" && target.torrentId) {
      try {
        const library = await listSavedMedia({ mediaType: saved.mediaType, tvdbId: saved.tvdbId, season: saved.seasonNumber, episode: saved.episodeNumber });
        managedTitle = library.versions.length > 0 || library.defaultEdition !== null;
        manualVersion = library.versions.find(version => version.torrent_id === Number(target.torrentId) && version.file_id === Number(target.fileId)) ?? null;
        manualAttempt = Boolean(manualVersion && (target.manualPlayback || manualVersion.edition === library.defaultEdition
          && (saved.mediaType === "movie" ? manualVersion.id === library.defaultVersionId : manualVersion.hash === library.defaultSourceHash)));
      } catch (error) { if (!(error instanceof SavedMediaError && error.missingMigration)) return problem(503, "saved_version_unavailable", "Saved version preferences could not be checked. Try again shortly."); }
    }
    let playbackSettings: ReturnType<typeof loadTorBoxPlaybackSettings> | undefined;
    const directStreamingEnabled = async () => (await (playbackSettings ??= loadTorBoxPlaybackSettings(database))).directStreamingEnabled;
    const protectedCopy = !managedTitle ? await preferredAirlockWatch({
      tvdbId: saved.tvdbId, mediaType: saved.mediaType, title: saved.name, year: saved.year,
      season: saved.seasonNumber, episode: saved.episodeNumber,
      absoluteEpisode: context.absoluteEpisode, episodeName: context.episodeName, isAnime: context.isAnime,
      scope: "resume", query: saved.name, userId: user.id, deviceId: device.id, deviceProfile: device.profile,
      directOnly: await directStreamingEnabled(),
      streamingProfile,
      hdrCapabilities: { ...device.profile, videoCodecs: device.profile.directPlayProfiles.flatMap(profile => profile.videoCodecs) },
    }) : null;
    const protectedTarget = protectedCopy?.streamHref?.match(/^\/watch\/(\d+)\/(\d+)(?:\?|$)/);
    if (protectedTarget) target = { ...target, torrentId: protectedTarget[1], fileId: protectedTarget[2], assetId: undefined };
    const unavailable = () => manualVersion ? problem(409, "saved_version_unavailable", "Your saved version cannot resume on this device. Choose another version or Start over; Novi has kept your place.") : missing();
    let pathname: string;
    if (target.torrentId && target.fileId) {
      const torrentId = Number(target.torrentId); const fileId = Number(target.fileId);
      if (!integer(torrentId, 1) || !integer(fileId, 0)) return missing();
      const torbox = new TorBoxClient();
      const download = await torbox.getDownload(torrentId);
      if (manualVersion && (!download?.ready || mappedFile(manualVersion, download)?.id !== fileId)) return problem(409, "saved_version_unavailable", "Your previously watched saved version is unavailable. Choose another version or Start over; Novi has kept your place.");
      if (!download) return missing();
      const acceptsLanguage = (name: string) => acceptsPlaybackLanguage(name, context.isAnime, streamingProfile.releaseLanguage, saved.name, context.episodeName);
      if (!acceptsLanguage(download.name)) return unavailable();
      const scope = await versionAccountScope();
      if (scope && download.hash && (await readVersions(database, scope, expectedItem)).some(row => row.rejected && row.hash === download.hash)) return unavailable();
      if (!download.ready) return Response.json({ state: "preparing", jobId: String(download.id), detail: "TorBox is still preparing your previously watched file." }, { headers });
      if (!download.files.some((file) => file.id === fileId && file.streamable)) return unavailable();
      const file = download.files.find(file => file.id === fileId)!;
      if (!acceptsLanguage(file.name)) return unavailable();
      if (!manualAttempt && await directStreamingEnabled()) {
        const format = { directOnly: true, deviceProfile: device.profile };
        if (!directFormatAllowed(file.name, format, download.name)
          && (!directFormatAllowed(file.name, { ...format, providerStreaming: true }, download.name)
            || !await torbox.supportsWebStreaming())) return unavailable();
      }
      if (protectedTarget && (provider !== "torbox" || providerKey !== `${torrentId}:${fileId}`)) {
        await registerTorboxPlaybackSource(database, { tvdbId: saved.tvdbId, mediaType: saved.mediaType, title: saved.name, seasonNumber: saved.seasonNumber, episodeNumber: saved.episodeNumber, torrentId, fileId, fileName: file.name });
      }
      pathname = `/watch/${torrentId}/${fileId}`;
    } else if (target.assetId) {
      if (deploymentMode() === "cloud") return missing();
      const worker = new LocalLibraryClient();
      const asset = await worker.importStatus(target.assetId);
      if (["missing", "deleted", "failed"].includes(asset.state)) return missing();
      if (asset.state !== "stored") return Response.json({ state: "preparing", detail: "Novi is still preparing your previously watched file." }, { headers });
      const verification = await worker.verifyAssets([target.assetId]);
      if (!verification.results.some((result) => result.id === target.assetId && result.exists)) return missing();
      pathname = `/watch/local/${target.assetId}`;
    } else return missing();
    // Rebuild from saved metadata, discarding stale delivery flags and any arbitrary query fields.
    const query = playbackSearchParams(saved, { resume: true });
    query.set("resumeSource", "1");
    if (manualAttempt) query.set("manual", "1");
    query.set("resumePosition", String(Math.max(0, Math.min(Number.isFinite(saved.positionSeconds) ? saved.positionSeconds : 0, saved.durationSeconds > 0 ? saved.durationSeconds : Number.MAX_SAFE_INTEGER))));
    const streamHref = `${pathname}?${query}`;
    const trace = createWatchTrace({ tvdbId: saved.tvdbId, mediaType: saved.mediaType, season: saved.seasonNumber, episode: saved.episodeNumber, userId: user.id, deviceId: device.id }, { database, mode: "resume", startedAt });
    await trace.finish({ state: "ready", streamHref, detail: "Previously watched source verified." });
    return Response.json({ state: "ready", streamHref, positionSeconds: saved.positionSeconds }, { headers: { ...headers, "x-novi-request-id": trace.id } });
  } catch (error) {
    if (error instanceof PlaybackStorageError || error instanceof VersionStorageError) return problem(503, error.code, "Playback storage is temporarily unavailable. Retry shortly.");
    if (error instanceof TorBoxClientError || error instanceof LocalLibraryError) {
      if (error.status === 404) return missing();
      return problem(error.status, error.code, error.message, error instanceof TorBoxClientError ? error.retryAfter : undefined);
    }
    return problem(503, "resume_source_unavailable", "Novi could not verify your previous playback source. Try again shortly.");
  }
}

