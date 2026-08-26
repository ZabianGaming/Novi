import { notFound } from "next/navigation";
import { localAssetPrefersCompatibleDelivery } from "@/modules/library/playback-compatibility";
import { NoviPlayer } from "../../player";
import type { PlaybackContext } from "../../../playback-history";

export default async function LocalWatchPage({ params, searchParams }: { params: Promise<{ assetId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { assetId } = await params;
  if (!/^[a-f0-9-]{36}$/i.test(assetId)) notFound();
  const query = await searchParams;
  const tvdbId = positiveInteger(query.tvdbId); const mediaType = scalar(query.mediaType); const name = scalar(query.name); const imdbId = scalar(query.imdbId);
  const context: PlaybackContext | null = tvdbId && (mediaType === "series" || mediaType === "movie") && name ? { tvdbId, mediaType, name: name.slice(0, 240), year: scalar(query.year), imdbId: imdbId && /^tt\d{7,10}$/.test(imdbId) ? imdbId : null, seasonNumber: nonNegativeInteger(query.season), episodeNumber: nonNegativeInteger(query.episode), episodeTvdbId: positiveInteger(query.episodeTvdbId), episodeName: scalar(query.episodeName)?.slice(0, 240) || null, imageUrl: safeImage(scalar(query.imageUrl)) } : null;
  const resumeFromStart = scalar(query.resume) === "0";
  const preferCompatibleDelivery = await localAssetPrefersCompatibleDelivery(assetId);
  const canonicalItemId = context ? context.mediaType === "series" && context.seasonNumber !== null && context.episodeNumber !== null ? `item_series_tvdb_${context.tvdbId}_s${context.seasonNumber}_e${context.episodeNumber}` : `item_${context.mediaType}_tvdb_${context.tvdbId}` : null;
  return <NoviPlayer assetId={assetId} canonicalItemId={canonicalItemId} sourceHref={`/api/v1/library/assets/${assetId}/stream`} fallbackHlsHref={`/api/v1/playback/assets/${assetId}/hls/index.m3u8`} preferCompatibleDelivery={preferCompatibleDelivery} resumeFromStart={resumeFromStart} context={context} />;
}

function scalar(value: string | string[] | undefined) { return typeof value === "string" ? value : null; }
function positiveInteger(value: string | string[] | undefined) { const parsed = Number(scalar(value)); return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null; }
function nonNegativeInteger(value: string | string[] | undefined) { const raw = scalar(value); if (raw === null) return null; const parsed = Number(raw); return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null; }
function safeImage(value: string | null) { if (!value) return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
