import { notFound } from "next/navigation";
import { NoviPlayer } from "../../player";
import type { PlaybackContext } from "../../../playback-history";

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
  return <NoviPlayer torrentId={torrentId} fileId={fileId} fallbackHlsHref={`/api/v1/playback/torbox/${torrentId}/${fileId}/hls/index.m3u8`} preferCompatibleDelivery={compatibleDelivery} resumeFromStart={resumeFromStart} context={context} />;
}

function scalar(value: string | string[] | undefined) { return typeof value === "string" ? value : null; }
function positiveInteger(value: string | string[] | undefined) { const parsed = Number(scalar(value)); return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null; }
function nonNegativeInteger(value: string | string[] | undefined) { const raw = scalar(value); if (raw === null) return null; const parsed = Number(raw); return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null; }
function safeImage(value: string | null) { if (!value) return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
