import { deploymentMode } from "@/modules/deployment/profile";
import { unsupportedCloudResponse } from "@/modules/deployment/capabilities";
import { OpenSubtitlesClient, SubtitleProviderError, subtitleFromTorBox, type SubtitleSearchInput, type SubtitleTrace } from "@/modules/subtitles/client";
import { r2SubtitleCache, readSubtitleCache, saveSubtitleMiss, saveSubtitleTrack, supabaseSubtitleCache, type SubtitleCacheSource } from "@/modules/subtitles/cache-store";
import { getSubtitleConfiguration } from "@/modules/subtitles/config";
import { SubDlClient } from "@/modules/subtitles/subdl";
import { TorBoxClient } from "@/modules/torbox/client";
import { getRuntimeBindings } from "@/modules/runtime";
import { LocalLibraryClient } from "@/modules/library/client";
import { getGuardedTorBoxSource } from "@/modules/torbox/stream-guard";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Subtitle error");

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
  // Hosted Workers save results in Supabase (shared by preview and production); local servers use R2 when bound.
  const media = cloud ? undefined : getRuntimeBindings().MEDIA;
  const cache = cloud ? supabaseSubtitleCache() : media ? r2SubtitleCache(media) : null;
  const cached = await readSubtitleCache(cache, cacheKey);
  if (cached?.vtt) return new Response(cached.vtt, { headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "private, max-age=86400", "x-novi-subtitle-source": cached.source || "novi-cache", "x-novi-subtitle-cache": "hit", "x-content-type-options": "nosniff" } });
  const stored = Boolean(cache && cacheKey);
  const remember = async (value: string, source: SubtitleCacheSource) => { await saveSubtitleTrack(cache, cacheKey, value, source); return track(value, source, stored, trace); };
  // Each step appends e.g. "sidecar:none" or "subdl-season:found"; the player gets them in x-novi-subtitle-attempts.
  const trace: SubtitleTrace = [];
  const worker = new LocalLibraryClient();
  const torbox = new TorBoxClient();
  let releaseName: string | null = null;
  if (assetId && /^[a-f0-9-]{36}$/i.test(assetId)) {
    try { const embedded = await worker.localEnglishSubtitle(assetId); if (embedded) return await remember(embedded, "embedded"); trace.push("embedded:none"); } catch { trace.push("embedded:error"); }
  } else if (torrentId !== null && fileId !== null && !direct) {
    try { const source = await getGuardedTorBoxSource(torrentId, fileId); releaseName = [source.releaseName, source.fileName].filter(Boolean).join(" ") || null; const embedded = await worker.remoteEnglishSubtitle({ torrentId, fileId, sourceUrl: source.url }); if (embedded) return await remember(embedded, "embedded"); trace.push("embedded:none"); } catch { trace.push("embedded:error"); }
  }
  if (torrentId !== null && direct) {
    trace.push("embedded:skipped");
    // Direct playback must not start FFprobe/FFmpeg reads merely to discover CC.
    try { const download = await torbox.getDownload(torrentId); releaseName = download?.name ?? null; } catch { /* Sidecars and external providers can still work. */ }
  }
  if (torrentId !== null && fileId !== null) {
    try {
      const sidecar = await torbox.getEnglishSubtitleSource(torrentId, fileId);
      if (sidecar) return track(await subtitleFromTorBox(fetch, sidecar.url, sidecar.format), "torbox-sidecar", false, trace);
      trace.push("sidecar:none");
    } catch { trace.push("sidecar:error"); }
  }
  const configuration = getSubtitleConfiguration();
  if (!configuration.configured) return problem(404, "english_subtitle_unavailable", "No included English subtitle was found. Configure SubDL or OpenSubtitles for external discovery.");
  const input: SubtitleSearchInput = { mediaType, title, year: parameters.get("year"), imdbId: imdbId && /^tt\d{7,10}$/.test(imdbId) ? imdbId : null, season, episode, releaseName };
  if (cached) return problem(404, "english_subtitle_not_found", "No matching English subtitle was found. Novi will search again later.", { headers: { "x-novi-subtitle-cache": "miss", "x-novi-subtitle-attempts": cached.attempts || "cached" } });
  let providerError: SubtitleProviderError | null = null;
  const fail = (error: unknown, fallback: SubtitleProviderError) => { const value = error instanceof SubtitleProviderError ? error : fallback; trace.push(`${value.code}:error`); return value; };
  if (configuration.subDlConfigured) {
    try { const value = await new SubDlClient().englishTrack(input, trace); if (value) return await remember(value, "subdl"); }
    catch (error) { providerError = fail(error, new SubtitleProviderError("Novi could not resolve a SubDL subtitle.", 502, "subdl_resolution_failed")); }
  }
  if (configuration.openSubtitlesConfigured) {
    try { const value = await new OpenSubtitlesClient().englishTrack(input, trace); if (value) return await remember(value, "opensubtitles"); }
    catch (error) { providerError = fail(error, new SubtitleProviderError("Novi could not resolve an English subtitle.", 502, "subtitle_resolution_failed")); }
  }
  const attempts = trace.join(",");
  if (providerError) return problem(providerError.status, providerError.code, providerError.message, { headers: { "x-novi-subtitle-attempts": attempts } });
  // Only a clean miss from every provider is remembered; errors (quota, outages) are retried next time.
  await saveSubtitleMiss(cache, cacheKey, attempts);
  return problem(404, "english_subtitle_not_found", "No matching English subtitle was found.", { headers: { "x-novi-subtitle-attempts": attempts } });
}

function track(value: string, source: string, cached = false, trace: SubtitleTrace = []) { return new Response(value, { headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "private, max-age=3600", "x-novi-subtitle-source": source, ...(cached ? { "x-novi-subtitle-cache": "stored" } : {}), ...(trace.length ? { "x-novi-subtitle-attempts": trace.join(",") } : {}), "x-content-type-options": "nosniff" } }); }
function integer(value: string | null, minimum: number) { if (value === null || value === "") return null; const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : null; }
function subtitleCacheKey(mediaType: "series" | "movie", tvdbId: number, season: number | null, episode: number | null, torrentId: number | null, fileId: number | null, assetId: string | null) { return `subtitles/v3/en/${mediaType}/${tvdbId}/${season ?? "title"}-${episode ?? "title"}/${torrentId ?? assetId ?? "library"}-${fileId ?? "asset"}.vtt`; }
