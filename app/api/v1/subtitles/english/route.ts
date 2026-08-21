import { OpenSubtitlesClient, SubtitleProviderError, subtitleFromTorBox } from "@/modules/subtitles/client";
import { getSubtitleConfiguration } from "@/modules/subtitles/config";
import { TorBoxClient } from "@/modules/torbox/client";

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const title = parameters.get("title")?.trim() || "";
  const mediaType = parameters.get("mediaType");
  const torrentId = integer(parameters.get("torrentId"), 1);
  const fileId = integer(parameters.get("fileId"), 0);
  const season = integer(parameters.get("season"), 0);
  const episode = integer(parameters.get("episode"), 0);
  const imdbId = parameters.get("imdbId");
  if (!title || title.length > 240 || (mediaType !== "series" && mediaType !== "movie")) return problem(400, "invalid_subtitle_context", "Valid playback metadata is required for subtitle discovery.");
  if (torrentId !== null && fileId !== null) {
    try {
      const sidecar = await new TorBoxClient().getEnglishSubtitleSource(torrentId, fileId);
      if (sidecar) return track(await subtitleFromTorBox(fetch, sidecar.url, sidecar.format), "torbox-sidecar");
    } catch { /* Continue to the external subtitle provider. */ }
  }
  if (!getSubtitleConfiguration().configured) return problem(404, "english_subtitle_unavailable", "No English sidecar was found. Configure OpenSubtitles to guarantee external subtitle discovery.");
  try {
    const value = await new OpenSubtitlesClient().englishTrack({ mediaType, title, year: parameters.get("year"), imdbId: imdbId && /^tt\d{7,10}$/.test(imdbId) ? imdbId : null, season, episode });
    return value ? track(value, "opensubtitles") : problem(404, "english_subtitle_not_found", "No matching English subtitle was found.");
  } catch (error) {
    if (error instanceof SubtitleProviderError) return problem(error.status, error.code, error.message);
    return problem(502, "subtitle_resolution_failed", "Novi could not resolve an English subtitle.");
  }
}

function track(value: string, source: string) { return new Response(value, { headers: { "content-type": "text/vtt; charset=utf-8", "cache-control": "private, max-age=3600", "x-novi-subtitle-source": source, "x-content-type-options": "nosniff" } }); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Subtitle error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
function integer(value: string | null, minimum: number) { if (value === null || value === "") return null; const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : null; }
