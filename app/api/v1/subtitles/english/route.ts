import { deploymentMode } from "@/modules/deployment/profile";
import { unsupportedCloudResponse } from "@/modules/deployment/capabilities";
import { OpenSubtitlesClient, subtitleFromTorBox, type SubtitleSearchInput, type SubtitleTrace } from "@/modules/subtitles/client";
import { r2SubtitleCache, readSubtitleCache, saveSubtitleMiss, saveSubtitleTrack, supabaseSubtitleCache, type SubtitleCacheSource, type SubtitleCacheStore } from "@/modules/subtitles/cache-store";
import { getSubtitleConfiguration } from "@/modules/subtitles/config";
import { resolveProviderSubtitle } from "@/modules/subtitles/resolver";
import { reportFailure } from "@/modules/observability/report-failure";
import { SubDlClient } from "@/modules/subtitles/subdl";
import { TorBoxClient } from "@/modules/torbox/client";
import { getRuntimeBindings } from "@/modules/runtime";
import { LocalLibraryClient } from "@/modules/library/client";
import { getGuardedTorBoxSource } from "@/modules/torbox/stream-guard";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Subtitle error");

/** IDs a player has already been given for this file (`tried=a,b`), plus what the cache recorded. */
const CANDIDATE_ID = /^[a-z-]{2,20}:[A-Za-z0-9._/:-]{1,200}$/;
const MAX_TRIED = 50;

/** Finds the English subtitle for a file: saved choice, embedded, TorBox sidecar, then SubDL and OpenSubtitles. */
export async function GET(request: Request) { return await englishSubtitle(request, false); }

/**
 * "Try another subtitle": downloads the best provider subtitle not yet tried for this file and makes
 * it the saved choice for everyone who plays that file. 404 `english_subtitle_no_alternative` when
 * none is left; the current saved choice is then kept.
 */
export async function POST(request: Request) { return await englishSubtitle(request, true); }

async function englishSubtitle(request: Request, another: boolean) {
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
  const cache: SubtitleCacheStore | null = cloud ? supabaseSubtitleCache() : media ? r2SubtitleCache(media) : null;
  const cached = await readSubtitleCache(cache, cacheKey);
  if (cached?.vtt && !another) return track(cached.vtt, { source: cached.source || "novi-cache", id: cached.subtitleId, release: cached.release, cache: "hit", maxAge: 86400 });
  // Each step appends e.g. "sidecar:none" or "subdl-season:found"; the player gets them in x-novi-subtitle-attempts.
  const trace: SubtitleTrace = [];
  const stored = Boolean(cache && cacheKey);
  const worker = new LocalLibraryClient();
  const torbox = new TorBoxClient();
  let releaseName: string | null = null;
  const remember = async (vtt: string, source: SubtitleCacheSource, id: string, release: string, tried: string[]) => {
    await saveSubtitleTrack(cache, cacheKey, vtt, source, { subtitleId: id, release, tried });
    return track(vtt, { source, id, release, cache: stored ? "stored" : null, trace });
  };

  if (!another) {
    if (assetId && /^[a-f0-9-]{36}$/i.test(assetId)) {
      try { const embedded = await worker.localEnglishSubtitle(assetId); if (embedded) return await remember(embedded, "embedded", "embedded:track", "", ["embedded:track"]); trace.push("embedded:none"); } catch { trace.push("embedded:error"); }
    } else if (torrentId !== null && fileId !== null && !direct) {
      try { const source = await getGuardedTorBoxSource(torrentId, fileId); releaseName = [source.releaseName, source.fileName].filter(Boolean).join(" ") || null; const embedded = await worker.remoteEnglishSubtitle({ torrentId, fileId, sourceUrl: source.url }); if (embedded) return await remember(embedded, "embedded", "embedded:track", "", ["embedded:track"]); trace.push("embedded:none"); } catch { trace.push("embedded:error"); }
    }
  }
  if (torrentId !== null && (direct || another) && !releaseName) {
    if (!another) trace.push("embedded:skipped");
    // Direct playback must not start FFprobe/FFmpeg reads merely to discover CC.
    try { const download = await torbox.getDownload(torrentId); releaseName = [download?.name, download?.files.find((file) => file.id === fileId)?.name].filter(Boolean).join(" ") || null; } catch { /* Providers can still work without it. */ }
  }
  if (!another && torrentId !== null && fileId !== null) {
    try {
      const sidecar = await torbox.getEnglishSubtitleSource(torrentId, fileId);
      if (sidecar) return track(await subtitleFromTorBox(fetch, sidecar.url, sidecar.format), { source: "torbox-sidecar", id: "torbox:sidecar", release: sidecar.name, cache: null, trace });
      trace.push("sidecar:none");
    } catch { trace.push("sidecar:error"); }
  }
  const configuration = getSubtitleConfiguration();
  if (!configuration.configured) return problem(404, "english_subtitle_unavailable", "No included English subtitle was found. Configure SubDL or OpenSubtitles for external discovery.");
  if (cached && !another) return problem(404, "english_subtitle_not_found", "No matching English subtitle was found. Novi will search again later.", { headers: { "x-novi-subtitle-cache": "miss", "x-novi-subtitle-attempts": cached.attempts || "cached" } });

  const input: SubtitleSearchInput = { mediaType, title, year: parameters.get("year"), imdbId: imdbId && /^tt\d{7,10}$/.test(imdbId) ? imdbId : null, season, episode, releaseName };
  const exclude = new Set<string>();
  if (another) {
    for (const id of [...(cached?.tried ?? []), cached?.subtitleId ?? "", ...(parameters.get("tried") ?? "").split(",")]) if (CANDIDATE_ID.test(id.trim())) exclude.add(id.trim());
  }
  const providers = [
    ["subdl", configuration.subDlConfigured ? new SubDlClient() : null],
    ["opensubtitles", configuration.openSubtitlesConfigured ? new OpenSubtitlesClient() : null],
  ] as const;
  const { subtitle, error } = await resolveProviderSubtitle(input, providers, trace, { exclude, exhaustive: another });
  if (subtitle) return await remember(subtitle.vtt, subtitle.source, subtitle.id, subtitle.release, [...Array.from(exclude), subtitle.id].slice(-MAX_TRIED));
  const attempts = trace.join(",");
  const subject = `${mediaType}:${tvdbId ?? title}${mediaType === "series" ? `:s${season}:e${episode}` : ""}`;
  if (error) {
    const quota = error.status === 429 || /quota/.test(error.code), rejectedKey = /rejected the configured API key/.test(error.message);
    await reportFailure({ code: quota ? "subtitles.quota" : rejectedKey ? "subtitles.auth_rejected" : "subtitles.provider_failed", category: "subtitles",
      severity: rejectedKey ? "error" : "warning", message: error.message, subject: rejectedKey || quota ? null : subject, detail: { providerCode: error.code, attempts } });
    return problem(error.status, error.code, error.message, { headers: { "x-novi-subtitle-attempts": attempts } });
  }
  if (another) return problem(404, "english_subtitle_no_alternative", "No other English subtitles were found for this file.", { headers: { "x-novi-subtitle-attempts": attempts } });
  // Only a clean miss from every provider is remembered; errors (quota, outages) are retried next time.
  await saveSubtitleMiss(cache, cacheKey, attempts);
  // A warning: some titles genuinely have no English subtitle anywhere.
  await reportFailure({ code: "subtitles.not_found", category: "subtitles", severity: "warning", message: "No English subtitle was found for this file.", subject, detail: { attempts } });
  return problem(404, "english_subtitle_not_found", "No matching English subtitle was found.", { headers: { "x-novi-subtitle-attempts": attempts } });
}

function track(value: string, options: { source: string; id: string | null; release: string; cache: "hit" | "stored" | null; trace?: SubtitleTrace; maxAge?: number }) {
  return new Response(value, { headers: {
    "content-type": "text/vtt; charset=utf-8", "cache-control": `private, max-age=${options.maxAge ?? 3600}`, "x-novi-subtitle-source": options.source,
    ...(options.id ? { "x-novi-subtitle-id": options.id } : {}), ...(options.release ? { "x-novi-subtitle-release": headerText(options.release) } : {}),
    ...(options.cache ? { "x-novi-subtitle-cache": options.cache } : {}), ...(options.trace?.length ? { "x-novi-subtitle-attempts": options.trace.join(",") } : {}),
    "x-content-type-options": "nosniff",
  } });
}
/** Release names come from providers; headers carry only printable ASCII. */
function headerText(value: string) { return value.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 200); }
function integer(value: string | null, minimum: number) { if (value === null || value === "") return null; const parsed = Number(value); return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : null; }
function subtitleCacheKey(mediaType: "series" | "movie", tvdbId: number, season: number | null, episode: number | null, torrentId: number | null, fileId: number | null, assetId: string | null) { return `subtitles/v3/en/${mediaType}/${tvdbId}/${season ?? "title"}-${episode ?? "title"}/${torrentId ?? assetId ?? "library"}-${fileId ?? "asset"}.vtt`; }
