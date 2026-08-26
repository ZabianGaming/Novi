import { notFound } from "next/navigation";
import { NoviPlayer } from "../../player";
import type { PlaybackContext } from "../../../playback-history";
import { getRuntimeBindings } from "@/modules/runtime";
import { TorBoxClient } from "@/modules/torbox/client";
import { registerTorboxPlaybackSource } from "@/modules/media-sources/transient-registration";

export default async function WatchPage({ params, searchParams }: { params: Promise<{ torrentId: string; fileId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { torrentId, fileId } = await params;
  if (!/^\d+$/.test(torrentId) || !/^\d+$/.test(fileId)) notFound();
  const query = await searchParams;
  const tvdbId = positiveInteger(query.tvdbId);
  const mediaType = scalar(query.mediaType);
  const name = scalar(query.name);
  const imdbId = scalar(query.imdbId);
  const compatibleDelivery = scalar(query.delivery) === "hls";
  const context: PlaybackContext | null = tvdbId && (mediaType === "series" || mediaType === "movie") && name ? { tvdbId, mediaType, name: name.slice(0, 240), year: scalar(query.year), imdbId: imdbId && /^tt\d{7,10}$/.test(imdbId) ? imdbId : null, seasonNumber: nonNegativeInteger(query.season), episodeNumber: nonNegativeInteger(query.episode), episodeTvdbId: positiveInteger(query.episodeTvdbId), episodeName: scalar(query.episodeName)?.slice(0, 240) || null, imageUrl: safeImage(scalar(query.imageUrl)) } : null;
  const resumeFromStart = scalar(query.resume) === "0";
  let canonicalItemId: string | null = null; const database = getRuntimeBindings().DB;
  if (database && context) { try { const download = (await new TorBoxClient().listDownloads()).find((item) => String(item.id) === torrentId); const file = download?.files.find((item) => String(item.id) === fileId); canonicalItemId = await registerTorboxPlaybackSource(database, { tvdbId: context.tvdbId, mediaType: context.mediaType, title: context.name, seasonNumber: context.seasonNumber, episodeNumber: context.episodeNumber, torrentId: Number(torrentId), fileId: Number(fileId), fileName: file?.name }); } catch { /* Compatibility playback remains available if transient registration fails. */ } }
  return <NoviPlayer torrentId={torrentId} fileId={fileId} canonicalItemId={canonicalItemId} fallbackHlsHref={`/api/v1/playback/torbox/${torrentId}/${fileId}/hls/index.m3u8`} preferCompatibleDelivery={compatibleDelivery} resumeFromStart={resumeFromStart} context={context} />;
}

function scalar(value: string | string[] | undefined) { return typeof value === "string" ? value : null; }
function positiveInteger(value: string | string[] | undefined) { const parsed = Number(scalar(value)); return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null; }
function nonNegativeInteger(value: string | string[] | undefined) { const raw = scalar(value); if (raw === null) return null; const parsed = Number(raw); return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null; }
function safeImage(value: string | null) { if (!value) return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
