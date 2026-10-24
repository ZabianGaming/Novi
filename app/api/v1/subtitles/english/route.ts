import { deploymentMode } from "@/modules/deployment/profile";
import { unsupportedCloudResponse } from "@/modules/deployment/capabilities";
import { OpenSubtitlesClient, SubtitleProviderError, subtitleFromTorBox, type SubtitleSearchInput } from "@/modules/subtitles/client";
import { getSubtitleConfiguration } from "@/modules/subtitles/config";
import { SubDlClient } from "@/modules/subtitles/subdl";
import { TorBoxClient } from "@/modules/torbox/client";
import { getRuntimeBindings } from "@/modules/runtime";
import { LocalLibraryClient } from "@/modules/library/client";
import { getGuardedTorBoxSource } from "@/modules/torbox/stream-guard";

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const title = parameters.get("title")?.trim() || "";
  const mediaType = parameters.get("mediaType");
  const torrentId = integer(parameters.get("torrentId"), 1);
  const fileId = integer(parameters.get("fileId"), 0);
  const season = integer(parameters.get("season"), 0);
  const episode = integer(parameters.get("episode"), 0);
  const imdbId = parameters.get("imdbId");
  const tvdbId = integer(parameters.get("tvdbId"), 1);
  const assetId = parameters.get("assetId")?.trim() || null;
  if (!title || title.length > 240 || (mediaType !== "series" && mediaType !== "movie")) return problem(400, "invalid_subtitle_context", "Valid playback metadata is required for subtitle discovery.");
  const cloud = deploymentMode() === "cloud";
  if (cloud && assetId) return unsupportedCloudResponse();
  const direct = cloud || parameters.get("delivery") === "direct";
  const cacheKey = tvdbId ? subtitleCacheKey(mediaType, tvdbId, season, episode, torrentId, fileId, assetId) : null;
  const media = getRuntimeBindings().MEDIA;
  if (media && cacheKey) {
    try { const cached = await media.get(cacheKey); if (cached) return new Response(cached.body, { headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "private, max-age=86400", "x-novi-subtitle-source": cached.customMetadata?.source || "novi-cache", "x-novi-subtitle-cache": "hit", "x-content-type-options": "nosniff" } }); } catch { /* Resolve from providers. */ }
  }
  const worker = new LocalLibraryClient();
  let releaseName: string | null = null;
  if (assetId && /^[a-f0-9-]{36}$/i.test(assetId)) {
    try { const embedded = await worker.localEnglishSubtitle(assetId); if (embedded) { await cacheTrack(media, cacheKey, embedded, "embedded"); return track(embedded, "embedded", Boolean(media && cacheKey)); } } catch { /* Continue to sidecars and external providers. */ }
  } else if (torrentId !== null && fileId !== null && !direct) {
    try { const source = await getGuardedTorBoxSource(torrentId, fileId); releaseName = [source.releaseName, source.fileName].filter(Boolean).join(" ") || null; const embedded = await worker.remoteEnglishSubtitle({ torrentId, fileId, sourceUrl: source.url }); if (embedded) { await cacheTrack(media, cacheKey, embedded, "embedded"); return track(embedded, "embedded", Boolean(media && cacheKey)); } } catch { /* Continue to sidecars and external providers. */ }
  }
  if (torrentId !== null && direct) {
    // Direct playback must not start FFprobe/FFmpeg reads merely to discover CC.
    try { const download = await new TorBoxClient().getDownload(torrentId); releaseName = download?.name ?? null; } catch { /* Sidecars and external providers can still work. */ }
  }
  if (torrentId !== null && fileId !== null) {
    try {
      const sidecar = await new TorBoxClient().getEnglishSubtitleSource(torrentId, fileId);
      if (sidecar) return track(await subtitleFromTorBox(fetch, sidecar.url, sidecar.format), "torbox-sidecar");
    } catch { /* Continue to the external subtitle provider. */ }
  }
  const configuration = getSubtitleConfiguration();
  if (!configuration.configured) return problem(404, "english_subtitle_unavailable", "No included English subtitle was found. Configure SubDL or OpenSubtitles for external discovery.");
  const input: SubtitleSearchInput = { mediaType, title, year: parameters.get("year"), imdbId: imdbId && /^tt\d{7,10}$/.test(imdbId) ? imdbId : null, season, episode, releaseName };
  let providerError: SubtitleProviderError | null = null;
  if (configuration.subDlConfigured) {
    try { const value = await new SubDlClient().englishTrack(input); if (value) { await cacheTrack(media, cacheKey, value, "subdl"); return track(value, "subdl", Boolean(media && cacheKey)); } }
    catch (error) { if (error instanceof SubtitleProviderError) providerError = error; else providerError = new SubtitleProviderError("Novi could not resolve a SubDL subtitle.", 502, "subdl_resolution_failed"); }
  }
  if (!configuration.openSubtitlesConfigured) return providerError ? problem(providerError.status, providerError.code, providerError.message) : problem(404, "english_subtitle_not_found", "No matching English subtitle was found.");
  try {
    const value = await new OpenSubtitlesClient().englishTrack(input);
    if (value) { await cacheTrack(media, cacheKey, value, "opensubtitles"); return track(value, "opensubtitles", Boolean(media && cacheKey)); }
    return providerError ? problem(providerError.status, providerError.code, providerError.message) : problem(404, "english_subtitle_not_found", "No matching English subtitle was found.");
  } catch (error) {
    if (error instanceof SubtitleProviderError) return problem(error.status, error.code, error.message);
    return problem(502, "subtitle_resolution_failed", "Novi could not resolve an English subtitle.");
  }
}

function track(value: string, source: string, cached = false) { return new Response(value, { headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "private, max-age=3600", "x-novi-subtitle-source": source, ...(cached ? { "x-novi-subtitle-cache": "stored" } : {}), "x-content-type-options": "nosniff" } }); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Subtitle error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
function integer(value: string | null, minimum: number) { if (value === null || value === "") return null; const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : null; }
function subtitleCacheKey(mediaType: "series" | "movie", tvdbId: number, season: number | null, episode: number | null, torrentId: number | null, fileId: number | null, assetId: string | null) { return `subtitles/v3/en/${mediaType}/${tvdbId}/${season ?? "title"}-${episode ?? "title"}/${torrentId ?? assetId ?? "library"}-${fileId ?? "asset"}.vtt`; }
async function cacheTrack(media: R2Bucket | undefined, key: string | null, value: string, source: string) { if (!media || !key) return; try { await media.put(key, value, { httpMetadata: { contentType: "text/vtt; charset=utf-8" }, customMetadata: { source } }); } catch { /* Playback must not fail because the cache is unavailable. */ } }
