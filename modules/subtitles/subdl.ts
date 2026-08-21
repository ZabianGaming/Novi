import { getSubtitleConfiguration } from "./config";
import { assSubtitleToWebVtt, limitedSubtitleText, SubtitleProviderError, subtitleTextToWebVtt, type SubtitleSearchInput } from "./client";

const API = "https://api.subdl.com/api/v2";
const DOWNLOAD_ORIGIN = "https://dl.subdl.com";
interface SubDlFile { file_n_id?: string; name?: string; release_name?: string; season?: number | null; episode?: number | null; language?: string; hi?: boolean; format?: string; size?: number; url?: string; }
interface SubDlResult { release_name?: string; lang?: string; language?: string; hi?: boolean; season?: number | null; episode?: number | null; unpack_files?: SubDlFile[]; }
interface SubDlResponse { status?: boolean; subtitles?: SubDlResult[]; error?: { message?: string }; }
interface SubDlTitle { sd_id?: string; name?: string; original_name?: string; year?: number; imdb_id?: string; }
interface SubDlTitleResponse { results?: SubDlTitle[]; error?: { message?: string }; }

export class SubDlClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async englishTrack(input: SubtitleSearchInput): Promise<string | null> {
    const key = getSubtitleConfiguration().subDlApiKey;
    if (!key) return null;
    const parameters = new URLSearchParams({ languages: "en", unpack: "1", type: input.mediaType === "series" ? "tv" : "movie" });
    if (input.imdbId) parameters.set("imdb_id", input.imdbId);
    else parameters.set("film_name", input.title);
    if (input.mediaType === "series" && input.season !== null && input.episode !== null) { parameters.set("season", String(input.season)); parameters.set("episode", String(input.episode)); }
    let payload = await this.search<SubDlResponse>("subtitles/search", parameters, key);
    let candidate = bestCandidate(payload, input);
    if (!candidate) {
      const title = await this.resolveTitle(input, key);
      if (title?.sd_id) { const byTitle = new URLSearchParams(parameters); byTitle.delete("imdb_id"); byTitle.delete("film_name"); byTitle.set("sd_id", title.sd_id); payload = await this.search<SubDlResponse>("subtitles/search", byTitle, key); candidate = bestCandidate(payload, input); }
    }
    if (!candidate?.url) return null;
    let url: URL;
    try { url = new URL(candidate.url, DOWNLOAD_ORIGIN); } catch { throw new SubtitleProviderError("SubDL returned an invalid download link.", 502, "subdl_download_link_invalid"); }
    if (url.origin !== DOWNLOAD_ORIGIN || !url.pathname.startsWith("/subtitle/")) throw new SubtitleProviderError("SubDL returned an untrusted download destination.", 502, "subdl_download_policy_blocked");
    const download = await this.fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "Novi/0.11" } });
    if (download.status >= 300 && download.status < 400) throw new SubtitleProviderError("SubDL returned an unexpected download redirect.", 502, "subdl_download_redirect_blocked");
    if (!download.ok) throw new SubtitleProviderError(download.status === 429 ? "SubDL's daily download quota has been reached." : "SubDL could not provide the selected subtitle.", download.status === 429 ? 429 : 502, download.status === 429 ? "subdl_quota" : "subdl_download_failed");
    const text = await limitedSubtitleText(download);
    return /^(ass|ssa)$/i.test(candidate.format || candidate.name?.split(".").pop() || "") ? assSubtitleToWebVtt(text) : subtitleTextToWebVtt(text);
  }

  private async resolveTitle(input: SubtitleSearchInput, key: string) {
    const parameters = new URLSearchParams({ q: input.title, type: input.mediaType === "series" ? "tv" : "movie", limit: "10" });
    const payload = await this.search<SubDlTitleResponse>("movies/search", parameters, key);
    return (payload.results ?? []).map((title) => ({ title, score: titleScore(title, input) })).filter(({ score }) => score > 0).sort((left, right) => right.score - left.score)[0]?.title ?? null;
  }

  private async search<T extends { error?: { message?: string } }>(path: string, parameters: URLSearchParams, key: string): Promise<T> {
    let response: Response;
    try { response = await this.fetcher(`${API}/${path}?${parameters}`, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${key}`, accept: "application/json", "user-agent": "Novi/0.11" } }); }
    catch { throw new SubtitleProviderError("SubDL could not be reached.", 502, "subdl_unavailable"); }
    if (response.status >= 300 && response.status < 400) throw new SubtitleProviderError("SubDL returned an unexpected redirect.", 502, "subdl_redirect_blocked");
    const payload = await response.json() as T;
    if (!response.ok) throw new SubtitleProviderError(response.status === 401 || response.status === 403 ? "SubDL rejected the configured API key." : response.status === 429 ? "SubDL's daily quota has been reached." : payload.error?.message || "SubDL rejected the subtitle search.", response.status === 429 ? 429 : 502, response.status === 429 ? "subdl_quota" : "subdl_search_failed");
    return payload;
  }
}

function candidateScore(file: SubDlFile, result: SubDlResult, input: SubtitleSearchInput) {
  if (!/^(srt|vtt|ass|ssa)$/i.test(file.format || file.name?.split(".").pop() || "")) return 0;
  const english = /english|\beng?\b/i.test(`${file.language || ""} ${result.lang || ""} ${result.language || ""} ${file.name || ""}`) ? 1000 : 0;
  if (!english) return 0;
  if (input.mediaType === "movie") return english + (file.hi || result.hi ? 0 : 10);
  const season = input.season ?? -1; const episode = input.episode ?? -1;
  const exactFields = file.season === season && file.episode === episode;
  const exactName = new RegExp(`(?:s${String(season).padStart(2, "0")}e${String(episode).padStart(2, "0")}|(?:episode|ep)[ ._-]*0*${episode}\\b|(?:^|[ ._\\[-])0*${episode}(?:[ ._\\]-]|$))`, "i").test(file.name || "");
  return exactFields || exactName ? english + 500 + (file.hi || result.hi ? 0 : 10) : 0;
}
function bestCandidate(payload: SubDlResponse, input: SubtitleSearchInput) { return (payload.subtitles ?? []).flatMap((result) => (result.unpack_files ?? []).map((file) => ({ file, score: candidateScore(file, result, input) }))).filter(({ file, score }) => score > 0 && typeof file.url === "string").sort((left, right) => right.score - left.score)[0]?.file; }
function titleScore(title: SubDlTitle, input: SubtitleSearchInput) { const query = normalizedTitle(input.title); const names = [title.name, title.original_name].flatMap((name) => name ? [normalizedTitle(name)] : []); return (title.imdb_id && title.imdb_id === input.imdbId ? 10_000 : 0) + (names.includes(query) ? 1_000 : names.some((name) => name.includes(query) || query.includes(name)) ? 500 : 0) + (input.year && title.year === Number(input.year) ? 100 : 0); }
function normalizedTitle(value: string) { return value.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
