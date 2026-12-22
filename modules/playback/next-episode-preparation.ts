import { serverStoreConfigured } from "../deployment/server-store.ts";
import { startWatch, type AcquisitionInput } from "../acquisition/service.ts";
import { PreparationCache } from "../acquisition/preparation-cache.ts";
import { versionAccountScope } from "../acquisition/version-store.ts";
import { createWatchTrace, type NextEpisodeReason } from "../acquisition/watch-trace.ts";
import { getDevice } from "../devices/registration.ts";
import { currentRequestLifetime } from "../observability/request-lifetime.ts";
import type { StreamingProfile } from "../profiles/streaming-profile.ts";
import { policyConnection } from "../settings/cloud-policy-store.ts";
import { TvdbClient, type TitleDetail } from "../tvdb/client.ts";
import { isUpcomingRelease } from "../tvdb/release.ts";
import { loadPlaybackSettings } from "./settings.ts";
import { prepareEpisodeIntro } from "./prepared-episode-intro.ts";
import { requestPackConsolidation } from "../acquisition/pack-workflow-binding.ts";
import type { PlaybackSession } from "./session-types.ts";

const preparations = new PreparationCache<void>(10 * 60_000, 32, 2);
const seriesEpisode = /^item_series_tvdb_([1-9]\d{0,11})_s([1-9]\d{0,2})_e([1-9]\d{0,3})$/;

/** Use the immediate successor in TVDB order. An unaired successor ends the search. */
export function nextAiredEpisode(title: TitleDetail, season: number, episode: number, today = new Date().toISOString().slice(0, 10)) {
  const ordered = title.seasons.filter(entry => entry.seasonNumber > 0).flatMap(entry => entry.episodes)
    .filter(entry => entry.episodeNumber > 0)
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
  const current = ordered.findIndex(entry => entry.seasonNumber === season && entry.episodeNumber === episode);
  const next = current < 0 ? undefined : ordered[current + 1];
  if (!next?.aired || !/^\d{4}-\d{2}-\d{2}$/.test(next.aired) || next.aired > today) return undefined;
  return next.seasonNumber === season || next.seasonNumber === season + 1 && next.episodeNumber === 1 ? next : undefined;
}

/** Playback owns the authorization. This work uses the verified session identity
 * and server metadata, with no client-supplied episode, magnet or next title. */
export function prepareAfterPlaybackStarts(session: PlaybackSession, readStreamingProfile: () => Promise<StreamingProfile>) {
  const target = seriesEpisode.exec(session.itemId);
  if (!target) return;
  const [, seriesId, season, episode] = target;
  const startedAt = Date.now();
  const deadline = startedAt + 26_000;
  const identity = { mediaType: "series" as const, tvdbId: Number(seriesId), season: Number(season), episode: Number(episode),
    userId: session.userId, deviceId: session.deviceId };
  const traceOptions = { mode: "next-episode" as const, startedAt, sessionId: session.id, fromItemId: session.itemId };
  const stop = (reason: NextEpisodeReason, failed = false) =>
    createWatchTrace(identity, traceOptions).finish(undefined, failed ? "failed" : "skipped", reason);
  // One profile read serves both background jobs.
  let profileRead: Promise<StreamingProfile> | undefined;
  const accountProfile = () => profileRead ??= readStreamingProfile();
  const run = Promise.all([prepare().catch(() => undefined), requestPack().catch(() => undefined)]);
  try { currentRequestLifetime()?.waitUntil(run); } catch { /* Playback can start if this request is closing. */ }

  /** Watch Now kept a single episode; the pack finder looks for a long-term pack (issue #38). */
  async function requestPack() {
    const account = await versionAccountScope();
    if (!account) return;
    await requestPackConsolidation({ account, tvdbId: identity.tvdbId, season: identity.season, profile: await accountProfile() });
  }

  async function prepare() {
    const account = await versionAccountScope();
    if (!account) return stop("torbox-unconfigured");
    const server = process.env.NOVI_SERVER_ID ?? "local";
    const scheduled = await preparations.run(`${server}:${account}:${session.itemId}`, async () => {
      let phase: NextEpisodeReason = "claim-unavailable";
      try {
        if (serverStoreConfigured()) {
          const { client, serverId } = policyConnection();
          const { data, error } = await client.rpc("novi_claim_next_episode_preparation", {
            p_server: serverId, p_account: account, p_item: session.itemId,
          }).abortSignal(AbortSignal.timeout(1500));
          if (error) { await stop("claim-unavailable", true); return; }
          if (data !== true) { await stop("claim-denied"); return; }
        }
        phase = "metadata-unavailable";
        const title = await new TvdbClient().getTitle("series", identity.tvdbId);
        const next = nextAiredEpisode(title, identity.season, identity.episode);
        if (!next) { await stop("no-aired-successor"); return; }
        if (Date.now() + 3000 >= deadline) { await stop("deadline"); return; }
        phase = "device-unavailable";
        const device = await getDevice(session.userId, session.deviceId);
        if (!device) { await stop("device-unavailable"); return; }
        phase = "settings-unavailable";
        const settings = await loadPlaybackSettings();
        phase = "profile-unavailable";
        const streamingProfile = await accountProfile();
        if (Date.now() + 3000 >= deadline) { await stop("deadline"); return; }
        const query = `${title.name} S${String(next.seasonNumber).padStart(2, "0")}E${String(next.episodeNumber).padStart(2, "0")}`;
        const seasonEpisodes = title.seasons.find(entry => entry.seasonNumber === next.seasonNumber)?.episodes ?? [];
        // Only aired episodes count toward a pack's per-episode size.
        const numberedEpisodes = [...new Set(seasonEpisodes.filter(entry => entry.episodeNumber === next.episodeNumber || entry.aired && !isUpcomingRelease({ releaseDate: entry.aired }))
          .map(entry => entry.episodeNumber).filter(number => Number.isSafeInteger(number) && number > 0))];
        const input: AcquisitionInput = {
          mediaType: "series", tvdbId: title.tvdbId, title: title.name, year: title.year, imdbId: title.imdbId,
          isAnime: title.genres.some(genre => genre.toLowerCase() === "anime"),
          season: next.seasonNumber, episode: next.episodeNumber, absoluteEpisode: next.absoluteNumber, episodeName: next.name,
          runtimeMinutes: next.runtimeMinutes ?? title.runtime, seasonEpisodeCount: numberedEpisodes.length,
          scope: "next episode", query, userId: session.userId, deviceId: session.deviceId, deviceProfile: device.profile, devicePlatform: device.platform,
          serverPlaybackSettings: settings, streamingProfile, directOnly: session.plan.method === "direct-play",
          hdrCapabilities: { ...device.profile, videoCodecs: device.profile.directPlayProfiles.flatMap(profile => profile.videoCodecs),
            maxBitRate: Math.min(settings.maximumBitRate, device.profile.maxStreamingBitRate) },
        };
        phase = "acquisition-failed";
        const trace = createWatchTrace(input, traceOptions);
        const currentTorrentId = Number(/^source_torbox_(\d+)_\d+$/.exec(session.sourceId)?.[1]);
        try {
          const result = await startWatch(input, trace.report, {
            nextEpisode: true, deadline,
            currentTorrentId: Number.isSafeInteger(currentTorrentId) ? currentTorrentId : undefined,
          });
          if (result.state === "ready") {
            const sourceReadyMs = Date.now() - startedAt;
            const intro = await prepareEpisodeIntro(
              `item_series_tvdb_${title.tvdbId}_s${next.seasonNumber}_e${next.episodeNumber}`, account, result.streamHref, deadline, session, title.imdbId);
            await trace.finish(result, "finished", undefined, { sourceReadyMs, intro });
          } else if (result.state === "preparing") await trace.finish(result);
          else await trace.finish(result, "skipped", Date.now() + 3000 >= deadline ? "deadline" : "no-playable-source");
        } catch (error) {
          const code = error && typeof error === "object" && "code" in error ? error.code : null;
          if (Date.now() >= deadline || code === "preparation_deadline") await trace.finish(undefined, "skipped", "deadline");
          else if (code === "search_sources_busy") await trace.finish(undefined, "skipped", "sources-busy");
          else if (["no_acquisition_candidate", "no_compatible_candidate", "no_cached_candidate"].includes(String(code))) {
            await trace.finish(undefined, "skipped", "no-playable-source");
          } else await trace.finish(undefined, "failed", "acquisition-failed");
        }
      } catch { await stop(phase, true); }
    }, true);
    if (scheduled === null) await stop("preparation-busy");
  }
}
