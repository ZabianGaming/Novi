import { loadTorBoxPlaybackSettings } from "../torbox/playback-settings";
import { parsePlaybackTarget, type WatchPlaybackProps } from "@/app/watch/playback-target";
import { getRuntimeBindings } from "@/modules/runtime";
import { TorBoxClient } from "@/modules/torbox/client";
import { registerTorboxPlaybackSource } from "@/modules/media-sources/transient-registration";
import { localAssetPrefersCompatibleDelivery } from "@/modules/library/playback-compatibility";

export async function resolveWatchPlayback(href: string): Promise<WatchPlaybackProps> {
  const props = parsePlaybackTarget(href); const { context, assetId, torrentId, fileId } = props;
  if (assetId) {
    const database = getRuntimeBindings().DB;
    const source = database ? await database.prepare("SELECT id FROM media_sources WHERE provider = 'local' AND provider_key = ? AND available = 1 LIMIT 1").bind(assetId).first<{ id: string }>() : null;
    return { ...props, sourceId: source?.id ?? null, sourceHref: `/api/v1/library/assets/${assetId}/stream`, fallbackHlsHref: `/api/v1/playback/assets/${assetId}/hls/index.m3u8`,
      preferCompatibleDelivery: await localAssetPrefersCompatibleDelivery(assetId),
      canonicalItemId: context ? context.mediaType === "series" && context.seasonNumber !== null && context.episodeNumber !== null ? `item_series_tvdb_${context.tvdbId}_s${context.seasonNumber}_e${context.episodeNumber}` : `item_${context.mediaType}_tvdb_${context.tvdbId}` : null };
  }
  let canonicalItemId: string | null = null; const database = getRuntimeBindings().DB;
  const {directStreamingEnabled} = database ? await loadTorBoxPlaybackSettings(database) : {directStreamingEnabled:true};
  props.torboxDirectStreamingEnabled = directStreamingEnabled;
  if (database && context && props.resumeSource) {
    const expectedItemId = context.mediaType === "series" && context.seasonNumber !== null && context.episodeNumber !== null ? `item_series_tvdb_${context.tvdbId}_s${context.seasonNumber}_e${context.episodeNumber}` : `item_${context.mediaType}_tvdb_${context.tvdbId}`;
    const previous = await database.prepare("SELECT id, item_id AS itemId FROM media_sources WHERE provider = 'torbox' AND provider_key = ? AND available = 1").bind(`${Number(torrentId)}:${Number(fileId)}`).first<{ id:string; itemId:string }>();
    if (previous?.itemId !== expectedItemId) throw new Error("The previously watched source is no longer available for this title.");
    return { ...props, canonicalItemId:expectedItemId, sourceId:previous.id, fallbackHlsHref:`/api/v1/playback/torbox/${torrentId}/${fileId}/hls/index.m3u8` };
  }
  if (database && context) {
    try {
      const download = (await new TorBoxClient().listDownloads()).find((item) => String(item.id) === torrentId);
      const file = download?.files.find((item) => String(item.id) === fileId);
      canonicalItemId = await registerTorboxPlaybackSource(database, { tvdbId: context.tvdbId, mediaType: context.mediaType, title: context.name, seasonNumber: context.seasonNumber, episodeNumber: context.episodeNumber, torrentId: Number(torrentId), fileId: Number(fileId), fileName: file?.name });
    } catch { /* Existing compatibility route remains available. */ }
  }
  return { ...props, canonicalItemId, sourceId: canonicalItemId ? `source_torbox_${Number(torrentId)}_${Number(fileId)}` : null, fallbackHlsHref: `/api/v1/playback/torbox/${torrentId}/${fileId}/hls/index.m3u8` };
}
