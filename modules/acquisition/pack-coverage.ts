import { acceptableSeasonPackFile, playbackResolutionUtility, streamingFit, type StreamingContext, type StreamingProfile } from "../profiles/streaming-profile.ts";
import { completeSeriesTitle, matchesEpisodeFile } from "./episode-scope.ts";

/**
 * Long-term pack selection (issue #38, docs/planning/magnet-link-priority.md).
 * Watch Now keeps choosing single episodes; these pure rules decide which pack a
 * background job may adopt as the primary link. A pack's title only steers the
 * search. Coverage is what its numbered files verifiably contain.
 */

/** What a release title claims to hold. */
export type PackScope =
  | { kind: "series" }
  | { kind: "seasons"; first: number; last: number }
  | { kind: "season"; season: number }
  | { kind: "episode" }
  | { kind: "unknown" };

const EPISODE_MARKER = /(?:^|[^a-z0-9])(?:s\d{1,3}[ ._-]*e\d{1,4}|\d{1,3}x\d{1,4})(?=$|[^a-z0-9])/i;
const SEASON_RANGE = /(?:^|[^a-z0-9])(?:s|seasons?)[ ._-]*(\d{1,3})[ ._]*(?:-|to|through)[ ._]*(?:(?:s|seasons?)[ ._-]*)?(\d{1,3})(?=$|[^a-z0-9])/i;
const SINGLE_SEASON = /(?:^|[^a-z0-9])(?:s|season[ ._-]*)(\d{1,3})(?=$|[^a-z0-9])/i;

export function packScope(title: string): PackScope {
  const value = title.replace(/[–—]/g, "-");
  if (EPISODE_MARKER.test(value)) return { kind: "episode" };
  const range = SEASON_RANGE.exec(value);
  if (range) {
    const first = Number(range[1]), last = Number(range[2]);
    if (first >= 1 && last > first) return { kind: "seasons", first, last };
  }
  // "Season 2 Complete" is one season; "Complete Series" without a season is the show.
  const season = SINGLE_SEASON.exec(value);
  if (season && Number(season[1]) >= 1) return { kind: "season", season: Number(season[1]) };
  return completeSeriesTitle(value) ? { kind: "series" } : { kind: "unknown" };
}

/** Whether a title could hold the season; an unlabelled title is left to file checks. */
export function scopeMayInclude(scope: PackScope, season: number) {
  if (scope.kind === "episode") return false;
  if (scope.kind === "season") return scope.season === season;
  if (scope.kind === "seasons") return scope.first <= season && season <= scope.last;
  return true;
}

export interface AiredEpisode { season: number; episode: number; runtimeMinutes?: number | null }
export interface PackFile { id: number; name: string; size: number | null }
export interface CoveredEpisode { season: number; episode: number; file: PackFile; fit: number }

/** 1080p is the standard for long-term links; unlabelled resolution is not proof. */
const MINIMUM_PACK_RESOLUTION = playbackResolutionUtility("1080p");

/**
 * Fit of one episode file for long-term use, or null when it must not be used.
 * Size is judged per episode against that episode's runtime, never as the
 * pack's total, so a 100 GB pack of 100 one-hour episodes is acceptable.
 */
export function packFileFit(releaseName: string, file: PackFile, profile: StreamingProfile, context: StreamingContext = {}, maximum = 2) {
  const title = `${releaseName} ${file.name}`;
  if (playbackResolutionUtility(title) < MINIMUM_PACK_RESOLUTION) return null;
  const fileContext = { ...context, mediaType: "series" as const, individualFile: true };
  if (!acceptableSeasonPackFile(title, file.size, profile, fileContext, maximum)) return null;
  return streamingFit(title, file.size, profile, fileContext);
}

/**
 * The aired episodes a pack verifiably holds: each needs its own explicitly
 * numbered file (matched by basename first, so multi-season folders work) that
 * `fit` accepts. A file never counts for two episodes.
 */
export function packCoverage(files: readonly PackFile[], aired: readonly AiredEpisode[],
  fit: (episode: AiredEpisode, file: PackFile) => number | null): CoveredEpisode[] {
  const used = new Set<number>();
  const covered: CoveredEpisode[] = [];
  for (const episode of aired) {
    let best: CoveredEpisode | null = null;
    for (const file of files) {
      if (used.has(file.id) || !matchesEpisodeFile(file.name, episode.season, episode.episode)) continue;
      const score = fit(episode, file);
      if (score !== null && (!best || score > best.fit)) best = { season: episode.season, episode: episode.episode, file, fit: score };
    }
    if (best) { used.add(best.file.id); covered.push(best); }
  }
  return covered;
}

/** Wider coverage always wins: a complete pack never loses to a partial one. */
export type CoverageTier = "series" | "seasons" | "season" | "partial";
const TIER_RANK: Record<CoverageTier, number> = { series: 3, seasons: 2, season: 1, partial: 0 };

/**
 * How much of the show a pack covers, judged against the aired episodes of
 * regular seasons. Null when it holds fewer than two episodes of the target
 * season, which makes it no better than a single.
 */
export function coverageTier(covered: readonly CoveredEpisode[], aired: readonly AiredEpisode[], season: number): CoverageTier | null {
  const has = new Set(covered.map(entry => `${entry.season}:${entry.episode}`));
  if (covered.filter(entry => entry.season === season).length < 2) return null;
  const seasons = [...new Set(aired.filter(entry => entry.season > 0).map(entry => entry.season))];
  const complete = (number: number) => aired.filter(entry => entry.season === number).every(entry => has.has(`${entry.season}:${entry.episode}`));
  if (!complete(season)) return "partial";
  const completeSeasons = seasons.filter(complete);
  if (seasons.length > 1 && completeSeasons.length === seasons.length) return "series";
  return completeSeasons.length > 1 ? "seasons" : "season";
}

export interface RankablePack { tier: CoverageTier; covered: readonly CoveredEpisode[]; index: number }

/** Tier first, then more episodes, then the average per-file fit, then search order. */
export function rankPacks<T extends RankablePack>(packs: readonly T[]): T[] {
  const average = (pack: T) => pack.covered.reduce((total, entry) => total + entry.fit, 0) / Math.max(1, pack.covered.length);
  return [...packs].sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || b.covered.length - a.covered.length
    || average(b) - average(a) || a.index - b.index);
}

/** A pack replaces an existing link only when its file is not lower resolution. */
export function notLowerResolution(next: string, current: string) {
  return playbackResolutionUtility(next) >= playbackResolutionUtility(current);
}

/**
 * Searches in tier order. An ended show tries the whole series first; a show
 * still airing tries its season first, where partial packs live, then the
 * plain title for packs of earlier seasons.
 */
export function packSearchQueries(title: string, season: number, ended: boolean) {
  const seasonQuery = `${title} S${String(season).padStart(2, "0")}`;
  return ended ? [`${title} complete`, title, seasonQuery] : [seasonQuery, title];
}
