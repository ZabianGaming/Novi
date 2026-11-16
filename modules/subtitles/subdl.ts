import { getSubtitleConfiguration } from "./config.ts";
import { assSubtitleToWebVtt, limitedSubtitleText, SubtitleProviderError, subtitleTextToWebVtt, type SubtitleCandidate, type SubtitleSearchInput, type SubtitleTrace } from "./client.ts";
import { rankSubDlFiles, type SubDlResponse } from "./selection.ts";

const API = "https://api.subdl.com/api/v2";
const DOWNLOAD_ORIGIN = "https://dl.subdl.com";
interface SubDlTitle { sd_id?: string; name?: string; original_name?: string; year?: number; imdb_id?: string; }
interface SubDlTitleResponse { results?: SubDlTitle[]; status?: boolean; error?: string | { message?: string }; }
type ProviderPayload = { status?: boolean; error?: string | { message?: string } };

export class SubDlClient {
  private readonly fetcher: typeof fetch;
  constructor(fetcher: typeof fetch = fetch) { this.fetcher = fetcher; }

  /**
   * Searches in widening steps: the IMDb ID (or name), then SubDL's own title ID, then (for
   * episodes) the whole season so a season pack can supply the episode. Normally it stops at the
   * first step with an acceptable file not in `exclude`; `exhaustive` runs every step (for "Try
   * another subtitle"). Each step is recorded in `trace` as `subdl-<step>:<result>`.
   * Returns candidates best first, without downloading any.
   */
  async candidates(input: SubtitleSearchInput, trace: SubtitleTrace = [], options: { exclude?: ReadonlySet<string>; exhaustive?: boolean } = {}): Promise<SubtitleCandidate[]> {
    const key = getSubtitleConfiguration().subDlApiKey;
    if (!key) return [];
    const exclude = options.exclude ?? new Set<string>();
    const series = input.mediaType === "series";
    const episodic = series && input.season !== null && input.episode !== null;
    const base = new URLSearchParams({ languages: "en", unpack: "1", type: series ? "tv" : "movie" });
    if (episodic) { base.set("season", String(input.season)); base.set("episode", String(input.episode)); }
    let title: SubDlTitle | null | undefined;
    const resolve = async () => { if (title === undefined) title = await this.resolveTitle(input, key); return title; };
    const identity = async (prefer: "direct" | "title") => {
      const parameters = new URLSearchParams(base);
      if (prefer === "direct" && input.imdbId) { parameters.set("imdb_id", input.imdbId); return { parameters, resolved: true }; }
      const found = await resolve();
      if (found?.sd_id) { parameters.set("sd_id", found.sd_id); return { parameters, resolved: true }; }
      if (prefer === "title") return null;
      parameters.set("film_name", input.title); return { parameters, resolved: false };
    };
    const found: SubtitleCandidate[] = []; const seen = new Set<string>();
    const attempt = async (step: string, search: { parameters: URLSearchParams; resolved: boolean } | null) => {
      if (!search) { trace.push(`subdl-${step}:skipped`); return false; }
      const payload = await this.search<SubDlResponse>("subtitles/search", search.parameters, key);
      const ranked = rankSubDlFiles(payload, input, search.resolved);
      let added = 0;
      for (const entry of ranked) {
        const id = subDlCandidateId(entry.file.url);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (exclude.has(id)) continue;
        found.push({ id, provider: "subdl", release: entry.release, score: entry.score, format: entry.file.format || entry.file.name?.split(".").pop() || "srt", url: entry.file.url });
        added += 1;
      }
      trace.push(`subdl-${step}:${added ? "found" : ranked.length ? "no-match" : (payload.subtitles?.length ? "no-match" : "none")}`);
      return added > 0 && !options.exhaustive;
    };

    // Movies without an IMDb ID resolve SubDL's title ID first to avoid same-name films.
    const first = await identity(input.mediaType === "movie" && !input.imdbId ? "title" : "direct") ?? await identity("direct");
    if (await attempt("search", first)) return found;
    let used = first;
    if (first?.parameters.has("imdb_id")) { used = await identity("title"); if (await attempt("title", used)) return found; }
    if (episodic) {
      const season = used ?? first;
      if (season) { const parameters = new URLSearchParams(season.parameters); parameters.delete("episode"); await attempt("season", { parameters, resolved: season.resolved }); }
    }
    return found;
  }

  async download(candidate: SubtitleCandidate): Promise<string> {
    let url: URL;
    try { url = new URL(candidate.url ?? "", DOWNLOAD_ORIGIN); } catch { throw new SubtitleProviderError("SubDL returned an invalid download link.", 502, "subdl_download_link_invalid"); }
    if (url.origin !== DOWNLOAD_ORIGIN || !url.pathname.startsWith("/subtitle/")) throw new SubtitleProviderError("SubDL returned an untrusted download destination.", 502, "subdl_download_policy_blocked");
    const download = await this.fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "Novi/0.11" } });
    if (download.status >= 300 && download.status < 400) throw new SubtitleProviderError("SubDL returned an unexpected download redirect.", 502, "subdl_download_redirect_blocked");
    if (!download.ok) throw new SubtitleProviderError(download.status === 429 ? "SubDL's daily download quota has been reached." : "SubDL could not provide the selected subtitle.", download.status === 429 ? 429 : 502, download.status === 429 ? "subdl_quota" : "subdl_download_failed");
    const text = await limitedSubtitleText(download);
    return /^(ass|ssa)$/i.test(candidate.format || "") ? assSubtitleToWebVtt(text) : subtitleTextToWebVtt(text);
  }

  /** The best subtitle, downloaded; null when none is acceptable. */
  async englishTrack(input: SubtitleSearchInput, trace: SubtitleTrace = []): Promise<string | null> {
    const [best] = await this.candidates(input, trace);
    return best ? await this.download(best) : null;
  }

  private async resolveTitle(input: SubtitleSearchInput, key: string) {
    const parameters = new URLSearchParams({ q: input.title, type: input.mediaType === "series" ? "tv" : "movie", limit: "10" });
    const payload = await this.search<SubDlTitleResponse>("movies/search", parameters, key);
    return (payload.results ?? []).map((title) => ({ title, score: titleScore(title, input) })).filter(({ score }) => score > 0).sort((left, right) => right.score - left.score)[0]?.title ?? null;
  }

  /** "Nothing found" is an empty result, not an error, so later steps and providers still run. */
  private async search<T extends ProviderPayload>(path: string, parameters: URLSearchParams, key: string): Promise<T> {
    let response: Response;
    try { response = await this.fetcher(`${API}/${path}?${parameters}`, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${key}`, accept: "application/json", "user-agent": "Novi/0.11" } }); }
    catch { throw new SubtitleProviderError("SubDL could not be reached.", 502, "subdl_unavailable"); }
    if (response.status >= 300 && response.status < 400) throw new SubtitleProviderError("SubDL returned an unexpected redirect.", 502, "subdl_redirect_blocked");
    let payload: T | null = null;
    try { payload = JSON.parse(await response.text()) as T; } catch { payload = null; }
    const message = providerMessage(payload);
    if (response.status === 401 || response.status === 403) throw new SubtitleProviderError("SubDL rejected the configured API key.", 502, "subdl_search_failed");
    if (response.status === 429) throw new SubtitleProviderError("SubDL's daily quota has been reached.", 429, "subdl_quota");
    if (response.status === 404 || isNotFound(message)) return {} as T;
    if (!response.ok || !payload) throw new SubtitleProviderError(message || "SubDL rejected the subtitle search.", 502, "subdl_search_failed");
    if (payload.status === false) throw new SubtitleProviderError(message || "SubDL rejected the subtitle search.", 502, "subdl_search_failed");
    return payload;
  }
}

function providerMessage(payload: ProviderPayload | null) { const error = payload?.error; return typeof error === "string" ? error.trim() : typeof error?.message === "string" ? error.message.trim() : ""; }
function isNotFound(message: string) { return /not\s*found|can'?t\s+find|cannot\s+find|could\s*n[o']t\s+find|no\s+(?:subtitles?|results?|data|matches?)/i.test(message); }
function titleScore(title: SubDlTitle, input: SubtitleSearchInput) { const query = normalizedTitle(input.title); const names = [title.name, title.original_name].flatMap((name) => name ? [normalizedTitle(name)] : []); if (input.year && title.year && title.year !== Number(input.year)) return 0; const id = title.imdb_id && title.imdb_id === input.imdbId ? 10_000 : 0; const name = names.includes(query) ? 1_000 : 0; return id + name + (input.year && title.year === Number(input.year) ? 100 : 0); }
function normalizedTitle(value: string) { return value.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
/** Stable per file: the download path, e.g. `subdl:/subtitle/123-456/file.zip`. Query strings never enter the ID. */
export function subDlCandidateId(url: string) { try { const parsed = new URL(url, DOWNLOAD_ORIGIN); return parsed.origin === DOWNLOAD_ORIGIN && /^\/subtitle\/[A-Za-z0-9._/-]{1,180}$/.test(parsed.pathname) ? `subdl:${parsed.pathname}` : null; } catch { return null; } }
