import { startWatch, type AcquisitionInput } from "../acquisition/service.ts";
import { PreparationCache } from "../acquisition/preparation-cache.ts";
import { versionAccountScope } from "../acquisition/version-store.ts";
import { createWatchTrace } from "../acquisition/watch-trace.ts";
import { getDevice } from "../devices/registration.ts";
import { currentRequestLifetime } from "../observability/request-lifetime.ts";
import { readAccountStreamingProfile } from "../profiles/account-streaming-profile.ts";
import { policyConnection } from "../settings/cloud-policy-store.ts";
import { TvdbClient, type TitleDetail } from "../tvdb/client.ts";
import { loadPlaybackSettings } from "./settings.ts";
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
export function prepareAfterPlaybackStarts(session: PlaybackSession, database?: D1Database) {
  const target = seriesEpisode.exec(session.itemId);
  if (!target) return;
  const deadline = Date.now() + 26_000;
  const run = prepare().catch(() => undefined);
  try { currentRequestLifetime()?.waitUntil(run); } catch { /* Playback can start if this request is closing. */ }

  async function prepare() {
    const account = await versionAccountScope();
    if (!account) return;
    const server = process.env.NOVI_SERVER_ID ?? "local";
    await preparations.run(`${server}:${account}:${session.itemId}`, async () => {
      if (process.env.NOVI_POLICY_STORE === "supabase") {
        const { client, serverId } = policyConnection();
        const { data, error } = await client.rpc("novi_claim_next_episode_preparation", {
          p_server: serverId, p_account: account, p_item: session.itemId,
        }).abortSignal(AbortSignal.timeout(1500));
        if (error || data !== true) return;
      }
      const [, seriesId, season, episode] = target!;
      const title = await new TvdbClient().getTitle("series", Number(seriesId));
      const next = nextAiredEpisode(title, Number(season), Number(episode));
      if (!next || Date.now() + 3000 >= deadline) return;
      const device = await getDevice(database, session.userId, session.deviceId);
      if (!device) return;
      const [settings, streamingProfile] = await Promise.all([loadPlaybackSettings(database), readAccountStreamingProfile(session.userId)]);
      if (Date.now() + 3000 >= deadline) return;
      const query = `${title.name} S${String(next.seasonNumber).padStart(2, "0")}E${String(next.episodeNumber).padStart(2, "0")}`;
      const input: AcquisitionInput = {
        mediaType: "series", tvdbId: title.tvdbId, title: title.name, year: title.year, imdbId: title.imdbId,
        isAnime: title.genres.some(genre => genre.toLowerCase() === "anime"),
        season: next.seasonNumber, episode: next.episodeNumber, absoluteEpisode: next.absoluteNumber, episodeName: next.name,
        runtimeMinutes: next.runtimeMinutes ?? title.runtime, seasonEpisodeCount: title.seasons.find(entry => entry.seasonNumber === next.seasonNumber)?.episodes.length,
        scope: "next episode", query, userId: session.userId, deviceId: session.deviceId, deviceProfile: device.profile, devicePlatform: device.platform,
        serverPlaybackSettings: settings, streamingProfile, directOnly: session.plan.method === "direct-play",
        hdrCapabilities: { ...device.profile, videoCodecs: device.profile.directPlayProfiles.flatMap(profile => profile.videoCodecs),
          maxBitRate: Math.min(settings.maximumBitRate, device.profile.maxStreamingBitRate) },
      };
      const trace = createWatchTrace(input, { database, mode: "next-episode" });
      const currentTorrentId = Number(/^source_torbox_(\d+)_\d+$/.exec(session.sourceId)?.[1]);
      try { await trace.finish(await startWatch(input, trace.report, {
        nextEpisode: true, deadline, currentTorrentId: Number.isSafeInteger(currentTorrentId) ? currentTorrentId : undefined,
      })); }
      catch { await trace.finish(undefined, "failed"); }
    }, true);
  }
}
