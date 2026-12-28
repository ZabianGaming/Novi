import { WHOLE_SHOW_MAXIMUM, type StreamingProfile } from "../profiles/streaming-profile.ts";
import { completeSeriesTitle, matchesEpisodeFile } from "./episode-scope.ts";
import { coverageTier, notLowerResolution, packCoverage, packFileFit, packScope, packSearchQueries, rankPacks, scopeMayInclude,
  type AiredEpisode, type CoverageTier, type CoveredEpisode, type PackFile } from "./pack-coverage.ts";
import { evaluateReleaseIdentity, parseReleaseIdentity } from "./release-identity.ts";

/**
 * The background pack finder (issue #38). Watch Now keeps its single episode;
 * after playback starts this finds a full-series, multi-season, season or
 * partial-season pack, adds it cached-only, makes it the primary link for the
 * episodes it covers and marks the singles it replaces for the overnight
 * cleanup. All I/O is injected so the decisions are tested without Cloudflare.
 */

export interface PackJobParams {
  account: string; tvdbId: number; season: number; profile: StreamingProfile;
  /** Save the cached pack as the link without adding it to TorBox (the link finder, for shows nobody has started). */
  linkOnly?: boolean;
}
export interface ShowFacts { title: string; year: string | null; imdbId: string | null; isAnime: boolean; ended: boolean; aired: AiredEpisode[] }
export interface PackRelease { hash: string; magnet: string; title: string; size: number | null }
export interface AccountFile { id: number; name: string; size: number | null; mediaType: string | null; streamable: boolean }
export interface AccountDownload { id: number; name: string; hash: string | null; ready: boolean; size: number | null; files: AccountFile[] }
export interface PickRow { scope: number; coverage: number[] }
export interface PublishedPick { scope: number; coverage: number[] }
export interface FileReference { season: number; episode: number; torrentId: number; fileId: number; hash: string }

export interface PackDependencies {
  show(tvdbId: number): Promise<ShowFacts>;
  account(): Promise<string | null>;
  picks(tvdbId: number, preset: string): Promise<PickRow[]>;
  downloads(): Promise<AccountDownload[]>;
  /** Eligible releases for the query, best first (title, language and safety filters applied). */
  search(show: ShowFacts, season: number, query: string, kind: "season" | "series"): Promise<PackRelease[]>;
  cachedFiles(hashes: string[]): Promise<Map<string, Array<{ name: string; size: number | null }>>>;
  add(release: PackRelease): Promise<number | null>;
  download(torrentId: number): Promise<AccountDownload | null>;
  adopt(adoption: { release: PackRelease; torrentId: number | null; tier: CoverageTier; picks: PublishedPick[]; references: FileReference[]; superseded: number[]; score: number }): Promise<void>;
  /** Attempts are recorded so the nightly catch-up can retry seasons later (step 3). */
  recordStart?(params: PackJobParams): Promise<void>;
  recordFinish?(params: PackJobParams, outcome: PackOutcome, ended: boolean | null): Promise<void>;
}

export interface StepRunner {
  run<T>(name: string, action: () => Promise<T>): Promise<T>;
  sleep(name: string, seconds: number): Promise<void>;
}

export type PackOutcome =
  | { state: "adopted"; tier: CoverageTier; hash: string; episodes: number; superseded: number }
  | { state: "skipped"; reason: "account-changed" | "too-few-episodes" | "already-covered" | "no-pack" | "not-ready" };

const key = (season: number, episode: number) => season * 10000 + episode;
const CANDIDATES_PER_SEARCH = 6;
const READY_CHECKS = 5;

/** Main video files only: samples, trailers and extras never cover an episode. */
export function mainVideoFiles<T extends { name: string; mediaType?: string | null; streamable?: boolean }>(files: readonly T[]) {
  return files.filter(file => file.streamable !== false && (file.mediaType?.startsWith("video/") || /\.(?:mkv|mp4|m4v|webm|avi|mov)$/i.test(file.name)))
    .filter(file => !/(?:^|[/\\ ._-])(?:sample|trailer|featurette|extras?(?![ ._-]+(?:terrestrial|ordinary|man)(?:[^a-z]|$))|behind[ ._-]+the[ ._-]+scenes)(?:[/\\ ._-]|$)/i.test(file.name));
}

function basename(name: string) {
  return name.split(/[\\/]/).at(-1)!.replace(/\.(?:mkv|mp4|m4v|webm|avi|mov)$/i, "").replace(/^\d{1,3}[.)][ ._-]+/, "");
}

/** A file named for another show never counts, even inside a pack that matched. */
function fileBelongsToShow(show: Pick<ShowFacts, "title" | "isAnime">, file: PackFile, episode: AiredEpisode) {
  const name = basename(file.name);
  const identity = parseReleaseIdentity(name);
  return !(identity.mediaType === "series" && identity.normalizedTitle) || evaluateReleaseIdentity(name, {
    title: show.title, year: null, mediaType: "series", season: episode.season, episode: episode.episode, isAnime: show.isAnime,
  }).accepted;
}

/** The torrent itself must be named for the show; bare "S01E01.mkv" files prove nothing. */
function namedForShow(show: ShowFacts, name: string, episode?: AiredEpisode) {
  const request = { title: show.title, year: null, mediaType: "series" as const, season: episode?.season ?? null, episode: episode?.episode ?? null, isAnime: show.isAnime };
  return evaluateReleaseIdentity(completeSeriesTitle(name) ?? name, request).accepted;
}

/**
 * The aired episodes a pack verifiably holds for this show. Shared with the local
 * Curator. A multi-season pack holding every aired episode may be larger per
 * episode than other packs; anything less is held to the usual size range.
 */
export function packEpisodeCoverage(show: Pick<ShowFacts, "title" | "isAnime">, releaseName: string, files: readonly PackFile[], aired: readonly AiredEpisode[], profile: StreamingProfile) {
  const within = (maximum?: number) => packCoverage(files, aired, (episode, file) => fileBelongsToShow(show, file, episode)
    ? packFileFit(releaseName, file, profile, { runtimeMinutes: episode.runtimeMinutes ?? null }, maximum) : null);
  const covered = within();
  if (covered.length === aired.length || new Set(aired.map(entry => entry.season)).size < 2) return covered;
  const wholeShow = within(WHOLE_SHOW_MAXIMUM);
  return wholeShow.length === aired.length ? wholeShow : covered;
}

const TIER_ORDER: CoverageTier[] = ["partial", "season", "seasons", "series"];
const atLeast = (tier: CoverageTier, minimum: CoverageTier) => TIER_ORDER.indexOf(tier) >= TIER_ORDER.indexOf(minimum);

/**
 * Picks published per tier. A whole-series pack is one show-wide pick; other
 * packs get one season pick per season they hold at least two episodes of,
 * because a season pick may only cover its own season.
 */
export function picksFor(tier: CoverageTier, covered: readonly CoveredEpisode[]): PublishedPick[] {
  if (tier === "series") return [{ scope: 0, coverage: covered.map(entry => key(entry.season, entry.episode)).sort((a, b) => a - b) }];
  const bySeason = new Map<number, number[]>();
  for (const entry of covered) bySeason.set(entry.season, [...(bySeason.get(entry.season) ?? []), key(entry.season, entry.episode)]);
  return [...bySeason].filter(([, keys]) => keys.length >= 2).sort(([a], [b]) => a - b)
    .map(([season, keys]) => ({ scope: season * 10000, coverage: keys.sort((a, b) => a - b) }));
}

/**
 * Torrents the pack makes redundant: every episode file they hold is one the pack
 * covers. That is single episodes and smaller packs alike; a torrent holding any
 * episode the pack lacks is kept.
 */
function replacedBy(show: ShowFacts, downloads: readonly AccountDownload[], packHash: string, covered: readonly CoveredEpisode[], aired: readonly AiredEpisode[]) {
  const byKey = new Map(covered.map(entry => [key(entry.season, entry.episode), entry]));
  return downloads.flatMap(download => {
    const videos = mainVideoFiles(download.files);
    if (!download.hash || download.hash === packHash || !videos.length) return [];
    const files: Array<{ file: AccountFile; entry: CoveredEpisode }> = [];
    for (const file of videos) {
      const episode = aired.find(entry => matchesEpisodeFile(file.name, entry.season, entry.episode) && fileBelongsToShow(show, file, entry)
        && [download.name, basename(file.name)].some(name => namedForShow(show, name, videos.length === 1 ? entry : undefined)));
      const entry = episode && byKey.get(key(episode.season, episode.episode));
      // Any file the pack does not cover keeps the whole torrent.
      if (!entry) return [];
      files.push({ file, entry });
    }
    return [{ download, files }];
  });
}

const averageFit = (covered: readonly CoveredEpisode[]) => Math.max(0, covered.reduce((total, entry) => total + entry.fit, 0) / covered.length);

interface Evaluated { release: PackRelease; tier: CoverageTier; covered: CoveredEpisode[]; index: number; torrentId?: number }

export async function consolidatePacks(params: PackJobParams, deps: PackDependencies, steps: StepRunner): Promise<PackOutcome> {
  if (deps.recordStart) await steps.run("Record request", () => deps.recordStart!(params));
  const facts: { ended: boolean | null } = { ended: null };
  const outcome = await findPack(params, deps, steps, facts);
  if (deps.recordFinish) await steps.run("Record outcome", () => deps.recordFinish!(params, outcome, facts.ended));
  return outcome;
}

async function findPack(params: PackJobParams, deps: PackDependencies, steps: StepRunner, facts: { ended: boolean | null }): Promise<PackOutcome> {
  const { show, accountOk } = await steps.run("Load show", async () => ({
    accountOk: await deps.account() === params.account, show: await deps.show(params.tvdbId),
  }));
  facts.ended = show.ended;
  if (!accountOk) return { state: "skipped", reason: "account-changed" };
  const aired = show.aired.filter(entry => entry.season > 0 && entry.episode > 0);
  const seasonKeys = aired.filter(entry => entry.season === params.season).map(entry => key(entry.season, entry.episode));
  if (seasonKeys.length < 2) return { state: "skipped", reason: "too-few-episodes" };

  // Current primary links decide what is still worth finding.
  const picks = await steps.run("Read current picks", () => deps.picks(params.tvdbId, params.profile.preset));
  const showKeys = aired.map(entry => key(entry.season, entry.episode));
  const coveredBy = (rows: PickRow[]) => new Set(rows.flatMap(row => row.coverage));
  const seriesPick = coveredBy(picks.filter(row => row.scope === 0));
  const seasonPick = coveredBy(picks.filter(row => row.scope === params.season * 10000));
  const covers = (set: Set<number>, keys: number[]) => keys.every(value => set.has(value));
  if (covers(seriesPick, showKeys)) return { state: "skipped", reason: "already-covered" };
  const seasonComplete = covers(seriesPick, seasonKeys) || covers(seasonPick, seasonKeys);
  // A complete season pick still leaves room for a whole-series pack once the show has ended.
  if (seasonComplete && !show.ended) return { state: "skipped", reason: "already-covered" };
  const minimum: CoverageTier = seasonComplete ? "series" : "partial";
  const held = seasonKeys.filter(value => seasonPick.has(value) || seriesPick.has(value));
  const improves = (candidate: Evaluated) => {
    if (!atLeast(candidate.tier, minimum)) return false;
    const keys = new Set(candidate.covered.map(entry => key(entry.season, entry.episode)));
    // A pick is only replaced by one covering everything it already covers, and more.
    return held.every(value => keys.has(value)) && seasonKeys.filter(value => keys.has(value)).length > held.length || minimum === "series";
  };

  // Step results are stored, so keep only this show's downloads and their video files.
  const downloads = await steps.run("Read TorBox account", async () => (await deps.downloads()).flatMap(download => {
    const files = mainVideoFiles(download.files);
    const named = namedForShow(show, download.name) || files.some(file => namedForShow(show, basename(file.name)));
    return named && files.some(file => aired.some(entry => matchesEpisodeFile(file.name, entry.season, entry.episode) && fileBelongsToShow(show, file, entry)))
      ? [{ ...download, files }] : [];
  }));
  const noDowngrade = (candidate: Evaluated) => replacedBy(show, downloads, candidate.release.hash, candidate.covered, aired).every(({ download, files }) =>
    files.every(({ file, entry }) => notLowerResolution(`${candidate.release.title} ${entry.file.name}`, `${download.name} ${file.name}`)));

  const evaluated: Evaluated[] = [];
  // A pack already in the account costs no search or add.
  for (const download of downloads) {
    if (!download.ready || !download.hash || mainVideoFiles(download.files).length < 2 || !scopeMayInclude(packScope(download.name), params.season)) continue;
    const covered = packEpisodeCoverage(show, download.name, mainVideoFiles(download.files), aired, params.profile);
    const tier = coverageTier(covered, aired, params.season);
    if (tier) evaluated.push({ release: { hash: download.hash, magnet: `magnet:?xt=urn:btih:${download.hash}`, title: download.name, size: download.size },
      tier, covered, index: -1, torrentId: download.id });
  }

  const queries = packSearchQueries(show.title, params.season, show.ended);
  const planned = minimum === "series" ? queries.slice(0, 2) : queries;
  const seasonQuery = queries.at(show.ended ? -1 : 0);
  let index = 0;
  for (const query of planned) {
    if (rankPacks(evaluated.filter(improves)).find(noDowngrade)?.tier === "series") break;
    const kind = query === seasonQuery ? "season" : "series";
    const releases = await steps.run(`Search ${query}`, async () => {
      const seen = new Set(evaluated.map(entry => entry.release.hash));
      return (await deps.search(show, params.season, query, kind))
        .filter(release => !seen.has(release.hash) && scopeMayInclude(packScope(release.title), params.season))
        .slice(0, CANDIDATES_PER_SEARCH);
    });
    if (!releases.length) continue;
    const files = await steps.run(`Check cache for ${query}`, async () => Object.fromEntries(await deps.cachedFiles(releases.map(release => release.hash))));
    for (const release of releases) {
      const listed = files[release.hash];
      if (!listed) continue;
      const packFiles = mainVideoFiles(listed.map((file, position) => ({ id: position, name: file.name, size: file.size, mediaType: null })));
      const covered = packEpisodeCoverage(show, release.title, packFiles, aired, params.profile);
      const tier = coverageTier(covered, aired, params.season);
      if (tier) evaluated.push({ release, tier, covered, index: index++ });
    }
  }

  const best = rankPacks(evaluated.filter(improves)).find(noDowngrade);
  if (!best) return { state: "skipped", reason: "no-pack" };

  let torrentId = best.torrentId ?? null;
  if (params.linkOnly && torrentId === null) {
    const { release, tier, covered } = best;
    return steps.run("Save pack link", async () => {
      await deps.adopt({ release, torrentId: null, tier, picks: picksFor(tier, covered), references: [], superseded: [], score: averageFit(covered) });
      return { state: "adopted", tier, hash: release.hash, episodes: covered.length, superseded: 0 } satisfies PackOutcome;
    });
  }
  if (torrentId === null) {
    const added = await steps.run("Add pack", () => deps.add(best.release));
    if (added === null) return { state: "skipped", reason: "not-ready" };
    torrentId = added;
  }
  let ready: AccountDownload | null = null;
  for (let check = 1; check <= READY_CHECKS; check++) {
    ready = await steps.run(`Check pack ${check}`, () => deps.download(torrentId!));
    if (ready?.ready && ready.hash === best.release.hash) break;
    ready = null;
    if (check < READY_CHECKS) await steps.sleep(`Wait for pack ${check}`, check * 10);
  }
  if (!ready) return { state: "skipped", reason: "not-ready" };

  // Re-verify against the real files, whose IDs the references need.
  const final = ready;
  return steps.run("Adopt pack", async () => {
    const covered = packEpisodeCoverage(show, final.name, mainVideoFiles(final.files), aired, params.profile);
    const tier = coverageTier(covered, aired, params.season);
    if (!tier) return { state: "skipped", reason: "no-pack" } satisfies PackOutcome;
    const replaced = [...new Set(replacedBy(show, downloads, best.release.hash, covered, aired).map(item => item.download.id))];
    await deps.adopt({
      release: best.release, torrentId: final.id, tier, picks: picksFor(tier, covered),
      references: covered.map(entry => ({ season: entry.season, episode: entry.episode, torrentId: final.id, fileId: entry.file.id, hash: best.release.hash })),
      superseded: replaced, score: averageFit(covered),
    });
    return { state: "adopted", tier, hash: best.release.hash, episodes: covered.length, superseded: replaced.length } satisfies PackOutcome;
  });
}
