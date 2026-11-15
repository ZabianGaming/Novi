import { getSubtitleConfiguration } from "./config.ts";

const API = "https://api.opensubtitles.com/api/v1";
interface SubtitleFeatureDetails { feature_type?: string; title?: string; movie_name?: string; year?: number; imdb_id?: number | string; parent_title?: string; parent_imdb_id?: number | string; season_number?: number; episode_number?: number; }
interface SearchResponse { data?: Array<{ attributes?: { language?: string; download_count?: number; from_trusted?: boolean; machine_translated?: boolean; ai_translated?: boolean; hearing_impaired?: boolean; feature_details?: SubtitleFeatureDetails; files?: Array<{ file_id?: number; file_name?: string }> } }>; }
interface DownloadResponse { link?: string; file_name?: string; }
export interface SubtitleSearchInput { mediaType: "series" | "movie"; title: string; year: string | null; imdbId: string | null; season: number | null; episode: number | null; releaseName?: string | null; }

/** Step results such as `subdl-search:none`, reported to the player for diagnosis. */
export type SubtitleTrace = string[];

export class SubtitleProviderError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code: string) { super(message); this.name = "SubtitleProviderError"; this.status = status; this.code = code; }
}

export class OpenSubtitlesClient {
  private readonly fetcher: typeof fetch;
  constructor(fetcher: typeof fetch = fetch) { this.fetcher = fetcher; }

  async englishTrack(input: SubtitleSearchInput, trace: SubtitleTrace = []): Promise<string | null> {
    const configuration = getSubtitleConfiguration();
    if (!configuration.openSubtitlesApiKey) return null;
    const search = await this.json<SearchResponse>(`${API}/subtitles?${openSubtitlesSearchParameters(input)}`, { method: "GET" });
    const candidate = (search.data ?? []).flatMap((item) => {
      if (!matchesOpenSubtitlesIdentity(item.attributes?.feature_details, input)) return [];
      const file = item.attributes?.files?.find((entry) => Number.isSafeInteger(entry.file_id));
      return file ? [{ fileId: file.file_id!, score: score(item.attributes) }] : [];
    }).sort((left, right) => right.score - left.score)[0];
    trace.push(`opensubtitles:${candidate ? "found" : (search.data?.length ? "no-match" : "none")}`);
    if (!candidate) return null;
    const download = await this.json<DownloadResponse>(`${API}/download`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ file_id: candidate.fileId, sub_format: "srt" }) });
    if (!download.link) throw new SubtitleProviderError("OpenSubtitles did not return a download link.", 502, "subtitle_download_link_missing");
    let url: URL;
    try { url = new URL(download.link); } catch { throw new SubtitleProviderError("OpenSubtitles returned an invalid download link.", 502, "subtitle_download_link_invalid"); }
    if (url.protocol !== "https:" || !(url.hostname === "opensubtitles.com" || url.hostname.endsWith(".opensubtitles.com"))) throw new SubtitleProviderError("OpenSubtitles returned an untrusted download destination.", 502, "subtitle_download_policy_blocked");
    const response = await this.fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
    if (response.status >= 300 && response.status < 400) throw new SubtitleProviderError("OpenSubtitles returned an unexpected redirect.", 502, "subtitle_download_redirect_blocked");
    if (!response.ok) throw new SubtitleProviderError("OpenSubtitles could not provide the selected subtitle.", 502, "subtitle_download_failed");
    const text = await limitedSubtitleText(response);
    return subtitleTextToWebVtt(text);
  }

  private async json<T>(url: string, init: RequestInit): Promise<T> {
    const key = getSubtitleConfiguration().openSubtitlesApiKey;
    let response: Response;
    try { response = await this.fetcher(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "api-key": key!, "user-agent": "Novi v0.11", accept: "application/json", ...(init.headers ?? {}) } }); }
    catch { throw new SubtitleProviderError("OpenSubtitles could not be reached.", 502, "subtitle_provider_unavailable"); }
    if (response.status >= 300 && response.status < 400) throw new SubtitleProviderError("OpenSubtitles returned an unexpected redirect.", 502, "subtitle_provider_redirect_blocked");
    if (!response.ok) throw new SubtitleProviderError(response.status === 401 || response.status === 403 ? "OpenSubtitles rejected the configured API key." : "OpenSubtitles rejected the subtitle request.", response.status === 429 ? 429 : 502, response.status === 429 ? "subtitle_provider_quota" : "subtitle_provider_failed");
    return await response.json() as T;
  }
}

export async function subtitleFromTorBox(fetcher: typeof fetch, url: URL, format: "srt" | "vtt") {
  const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (response.status >= 300 && response.status < 400 || !response.ok) throw new SubtitleProviderError("TorBox could not provide the sidecar subtitle.", 502, "torbox_subtitle_unavailable");
  const text = await limitedSubtitleText(response);
  return format === "vtt" && /^WEBVTT/i.test(text.trimStart()) ? text : subtitleTextToWebVtt(text);
}

export async function limitedSubtitleText(response: Response) { const length = Number(response.headers.get("content-length") || 0); if (length > 10_000_000) throw new SubtitleProviderError("The subtitle file is too large.", 502, "subtitle_too_large"); const text = await response.text(); if (text.length > 10_000_000) throw new SubtitleProviderError("The subtitle file is too large.", 502, "subtitle_too_large"); return text; }
export function subtitleTextToWebVtt(value: string) { const clean = value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/^(\d{1,2}:\d{2}:\d{2}),(\d{3})\s+-->\s+(\d{1,2}:\d{2}:\d{2}),(\d{3})/gm, "$1.$2 --> $3.$4"); return /^WEBVTT/i.test(clean.trimStart()) ? clean : `WEBVTT\n\n${clean}`; }
export function assSubtitleToWebVtt(value: string) {
  const lines = value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  let inEvents = false;
  let fields = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
  const cues: string[] = [];
  for (const line of lines) {
    const section = line.match(/^\s*\[([^\]]+)]\s*$/);
    if (section) { inEvents = section[1].toLowerCase() === "events"; continue; }
    if (!inEvents) continue;
    const format = line.match(/^\s*Format\s*:\s*(.+)$/i);
    if (format) { fields = format[1].split(",").map((field) => field.trim().toLowerCase()); continue; }
    const dialogue = line.match(/^\s*Dialogue\s*:\s*(.+)$/i);
    if (!dialogue) continue;
    const values = splitAssFields(dialogue[1], fields.length);
    const start = values[fields.indexOf("start")];
    const end = values[fields.indexOf("end")];
    const rawText = values[fields.indexOf("text")];
    if (!start || !end || rawText === undefined) continue;
    const text = rawText.replace(/\{[^}]*}/g, "").replace(/\\[Nn]/g, "\n").replace(/\\h/g, " ").trim();
    if (text) cues.push(`${assTime(start)} --> ${assTime(end)}\n${escapeWebVttText(text)}`);
  }
  return cues.length ? `WEBVTT\n\n${cues.join("\n\n")}\n` : subtitleTextToWebVtt(value);
}

function splitAssFields(value: string, count: number) { const result: string[] = []; let rest = value; for (let index = 1; index < count; index += 1) { const comma = rest.indexOf(","); if (comma === -1) break; result.push(rest.slice(0, comma).trim()); rest = rest.slice(comma + 1); } result.push(rest.trim()); return result; }
function assTime(value: string) { const match = value.trim().match(/^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/); if (!match) return value.trim(); const fraction = match[4].padEnd(3, "0").slice(0, 3); return `${match[1].padStart(2, "0")}:${match[2]}:${match[3]}.${fraction}`; }
function escapeWebVttText(value: string) { return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/-->/g, "--&gt;"); }
function score(attributes: NonNullable<SearchResponse["data"]>[number]["attributes"]) { if (!attributes) return 0; return (attributes.from_trusted ? 100_000 : 0) + (attributes.machine_translated ? -50_000 : 0) + (attributes.ai_translated ? -10_000 : 0) + (attributes.hearing_impaired ? -100 : 0) + (attributes.download_count ?? 0); }
/**
 * OpenSubtitles redirects requests whose parameters are unsorted, upper-case or carry IMDb leading
 * zeros, and Novi refuses redirects, so the query is built in its canonical form. With an IMDb ID
 * the free-text query is left out: it only narrows results by the episode's own title.
 */
export function openSubtitlesSearchParameters(input: SubtitleSearchInput) {
  const values: Record<string, string> = { languages: "en", order_by: "download_count", order_direction: "desc", type: input.mediaType === "series" ? "episode" : "movie" };
  const imdb = input.imdbId ? String(Number(input.imdbId.slice(2))) : null;
  if (imdb && imdb !== "NaN" && imdb !== "0") values[input.mediaType === "series" ? "parent_imdb_id" : "imdb_id"] = imdb;
  else values.query = input.title.toLowerCase();
  // An episode's year is when it aired, not the show's first year, so it is only a movie filter.
  if (input.mediaType === "movie" && input.year && /^\d{4}$/.test(input.year)) values.year = input.year;
  if (input.mediaType === "series" && input.season !== null && input.episode !== null) { values.season_number = String(input.season); values.episode_number = String(input.episode); }
  return new URLSearchParams(Object.keys(values).sort().map((key) => [key, values[key]]));
}

/** Episodes are checked against the parent show; the episode's own title, IMDb ID and air year differ by design. */
export function matchesOpenSubtitlesIdentity(details: SubtitleFeatureDetails | undefined, input: SubtitleSearchInput) {
  if (!details) return true;
  if (input.mediaType === "series") {
    if (input.season !== null && Number.isSafeInteger(details.season_number) && details.season_number !== input.season) return false;
    if (input.episode !== null && Number.isSafeInteger(details.episode_number) && details.episode_number !== input.episode) return false;
    const parentImdb = imdbNumber(details.parent_imdb_id);
    if (input.imdbId && parentImdb) return parentImdb === imdbNumber(input.imdbId);
    if (details.parent_title) return normalizeSubtitleTitle(details.parent_title) === normalizeSubtitleTitle(input.title);
    return !details.movie_name || normalizeSubtitleTitle(details.movie_name).startsWith(normalizeSubtitleTitle(input.title));
  }
  if (input.year && details.year && details.year !== Number(input.year)) return false;
  const returnedImdb = imdbNumber(details.imdb_id);
  if (input.imdbId && returnedImdb && returnedImdb !== imdbNumber(input.imdbId)) return false;
  const returnedTitle = details.title || details.movie_name;
  return !returnedTitle || normalizeSubtitleTitle(returnedTitle) === normalizeSubtitleTitle(input.title);
}
function imdbNumber(value: number | string | undefined | null) { if (value === undefined || value === null || value === "") return null; const parsed = Number(String(value).replace(/^tt/i, "")); return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null; }
function normalizeSubtitleTitle(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(?:18|19|20)\d{2}\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim(); }
