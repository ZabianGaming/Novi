import { parsePlaybackTarget, type WatchPlaybackProps } from "@/app/watch/playback-target";
import { TorBoxClient } from "@/modules/torbox/client";
import { registerCustomPlaybackSource, registerTorboxPlaybackSource } from "@/modules/media-sources/transient-registration";
import { isImportedCollectionVideo, isMyContentVideo, myContentTitle, videoDisplayName } from "@/modules/my-content/library";
import { sourceByProviderKey } from "../media-sources/cloud-store.ts";
import { serverStoreConfigured } from "../deployment/server-store.ts";

/** The web download is unavailable or does not belong in My Content. */
export class WebContentNotFoundError extends Error { constructor() { super("This video is no longer available in My Content."); this.name = "WebContentNotFoundError"; } }

export async function resolveWatchPlayback(href: string): Promise<WatchPlaybackProps> {
  const props = parsePlaybackTarget(href); const { context, torrentId, fileId } = props;
  if (props.webId) return resolveWebPlayback(props);
  let canonicalItemId: string | null = null;  // Only tests run without a server store; they skip catalog registration.
  if (context && props.resumeSource && serverStoreConfigured()) {
    const expectedItemId = context.mediaType === "series" && context.seasonNumber !== null && context.episodeNumber !== null ? `item_series_tvdb_${context.tvdbId}_s${context.seasonNumber}_e${context.episodeNumber}` : `item_${context.mediaType}_tvdb_${context.tvdbId}`;
    const previous = await sourceByProviderKey("torbox", `${Number(torrentId)}:${Number(fileId)}`);
    if (previous?.item_id !== expectedItemId) throw new Error("The previously watched source is no longer available for this title.");
    return { ...props, canonicalItemId:expectedItemId, sourceId:previous.id };
  }
  if (context && serverStoreConfigured()) {
    const download = await new TorBoxClient().getDownload(Number(torrentId));
    const file = download?.files.find((item) => String(item.id) === fileId);
    canonicalItemId = await registerTorboxPlaybackSource({ tvdbId: context.tvdbId, mediaType: context.mediaType, title: context.name, seasonNumber: context.seasonNumber, episodeNumber: context.episodeNumber, torrentId: Number(torrentId), fileId: Number(fileId), fileName: file?.name });
  }
  return { ...props, canonicalItemId, sourceId: canonicalItemId ? `source_torbox_${Number(torrentId)}_${Number(fileId)}` : null };
}

async function resolveWebPlayback(props: WatchPlaybackProps): Promise<WatchPlaybackProps> {
  const webId = Number(props.webId); const fileId = Number(props.fileId);  const download = await new TorBoxClient().getWebDownload(webId);
  const file = download?.ready ? download.files.find((item) => item.id === fileId) : undefined;
  if (!file || !isMyContentVideo(file) || (!download?.airlocked && !await isImportedCollectionVideo(webId, fileId))) throw new WebContentNotFoundError();
  // A rename applies here too; the file name is the fallback.
  const title = (await videoDisplayName(webId, fileId)) ?? myContentTitle(file.name);
  const canonicalItemId = await registerCustomPlaybackSource({ webId, fileId, title, fileName: file.name });
  return { ...props, title, canonicalItemId, sourceId: `source_torbox_web_${webId}_${fileId}` };
}
