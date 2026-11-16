import { SubtitleProviderError, type SubtitleCandidate, type SubtitleSearchInput, type SubtitleTrace } from "./client.ts";

export interface SubtitleProvider {
  candidates(input: SubtitleSearchInput, trace: SubtitleTrace, options: { exclude?: ReadonlySet<string>; exhaustive?: boolean }): Promise<SubtitleCandidate[]>;
  download(candidate: SubtitleCandidate): Promise<string>;
}
export interface ResolvedSubtitle { vtt: string; source: "subdl" | "opensubtitles"; id: string; release: string }
export interface SubtitleResolution { subtitle: ResolvedSubtitle | null; error: SubtitleProviderError | null }

/** A broken download moves on to the next candidate, at most this many per provider. */
const DOWNLOADS_PER_PROVIDER = 3;
const FALLBACK: Record<ResolvedSubtitle["source"], () => SubtitleProviderError> = {
  subdl: () => new SubtitleProviderError("Novi could not resolve a SubDL subtitle.", 502, "subdl_resolution_failed"),
  opensubtitles: () => new SubtitleProviderError("Novi could not resolve an English subtitle.", 502, "subtitle_resolution_failed"),
};

/**
 * Downloads the best candidate not in `exclude`, trying SubDL before OpenSubtitles. A provider
 * error is kept (and the next provider tried) so the caller can report it when nothing succeeds;
 * a quota error stops that provider's downloads straight away.
 */
export async function resolveProviderSubtitle(input: SubtitleSearchInput, providers: ReadonlyArray<readonly [ResolvedSubtitle["source"], SubtitleProvider | null]>, trace: SubtitleTrace, options: { exclude?: ReadonlySet<string>; exhaustive?: boolean } = {}): Promise<SubtitleResolution> {
  let error: SubtitleProviderError | null = null;
  const fail = (source: ResolvedSubtitle["source"], cause: unknown) => { error = cause instanceof SubtitleProviderError ? cause : FALLBACK[source](); trace.push(`${error.code}:error`); return error; };
  for (const [source, provider] of providers) {
    if (!provider) continue;
    let candidates: SubtitleCandidate[];
    try { candidates = await provider.candidates(input, trace, options); } catch (cause) { fail(source, cause); continue; }
    for (const candidate of candidates.filter((entry) => !options.exclude?.has(entry.id)).slice(0, DOWNLOADS_PER_PROVIDER)) {
      try { return { subtitle: { vtt: await provider.download(candidate), source, id: candidate.id, release: candidate.release }, error: null }; }
      catch (cause) { if (fail(source, cause).status === 429) break; }
    }
  }
  return { subtitle: null, error };
}
