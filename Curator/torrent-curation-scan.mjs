import { isRelevantRelease, isUnwantedFor } from "../modules/acquisition/release-selection.ts";
import { matchesEpisodeFile, hasEpisodeLabel } from "../modules/acquisition/episode-scope.ts";
import { candidateScore } from "../modules/acquisition/playback-profile.ts";
import { hasUnsafePayloadMarker } from "../modules/acquisition/release-match.ts";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { PLAYBACK_QUALITY_PROFILES } from "../modules/profiles/playback-quality.ts";
import { acceptableSavedFile, savedFileLevel } from "../modules/profiles/streaming-profile.ts";
import { isUpcomingRelease } from "../modules/tvdb/release.ts";
import { coverageTier, notLowerResolution, rankPacks } from "../modules/acquisition/pack-coverage.ts";
import { mainVideoFiles, packEpisodeCoverage, picksFor } from "../modules/acquisition/pack-consolidation.ts";
import { coverageKey, matchingFiles, savedLevel } from "./torrent-curation-coverage.mjs";

const VIDEO = /\.(?:mkv|mp4|m4v|avi|mov|webm|ts|m2ts|mpg|mpeg)$/i;
const SAMPLE = /(?:^|[\\/ ._-])sample(?:[\\/ ._-]|$)/i;
const episodeKey = episode => episode.tvdbId;

/** @typedef {import("../modules/tvdb/client.ts").TitleDetail} TitleDetail */
/** @typedef {(title: TitleDetail) => Promise<Array<{ name: string; members: TitleDetail[] }>>} FindCollections */

export function targetQueue(items) {
  const targets = new Map();
  for (const item of items) {
    const tvdbId = Number(item.mediaId ?? item.tvdbId);
    const { mediaType } = item;
    if (!Number.isSafeInteger(tvdbId) || tvdbId < 1 || !["movie", "series"].includes(mediaType)) continue;
    const key = mediaType + ":" + tvdbId;
    if (!targets.has(key)) targets.set(key, { tvdbId, mediaType });
    const name = item.name || item.title;
    if (name && !targets.get(key).name) targets.get(key).name = name;
  }
  return [...targets.values()];
}

/**
 * "5/50" for the Activity header. With counts chosen, the total is those counts
 * and covered titles do not advance it, because the scan replaces them with the
 * next popular title. Otherwise the total is the whole queue. Titles queued for
 * a retry count again as they are redone.
 */
export function scanProgress({ statuses, quotas, retries = 0, maxTitles = Infinity }) {
  const sum = values => values.reduce((total, value) => total + value, 0);
  const { pending = 0, covered = 0, ...attempted } = statuses;
  let finished = sum(Object.values(attempted)) + (quotas ? 0 : covered) - retries;
  const total = Math.min(quotas ? sum(Object.values(quotas)) : finished + retries + pending, finished + maxTitles);
  return {
    label: () => `${Math.min(finished + 1, total)}/${total}`,
    advance: ({ skipped = false } = {}) => { if (!skipped || !quotas) finished++; },
  };
}

export async function scanTitle(title, { preset, search, cachedFiles, asOf,
  findCollections = /** @type {FindCollections} */ (async () => []),
  requireFullCollection = false, onlyScope = /** @type {number | null} */ (null),
  savedCoverage = /** @type {Partial<ReturnType<typeof import("./torrent-curation-recheck.mjs").planShow>> & { covered: Set<number>; manual: Set<number>; saved?: any } | null} */ (null),
  starterOnly = false, cachedOnly = false }) {
  const settings = PLAYBACK_QUALITY_PROFILES.find(entry => entry.id === preset);
  const profile = { ...settings, streaming: { preset, gbPerHour: settings.gbPerHour, releaseLanguage: "english" } };
  const input = { title: title.name, titleAliases: title.titleAliases, year: title.year, mediaType: title.mediaType, imdbId: title.imdbId };
  let providerFailures = 0;
  let providerChecks = 0;
  /** Most indexers failed, so finding nothing proves little. */
  const incomplete = () => providerFailures * 2 >= Math.max(1, providerChecks);
  const selections = [];
  const runtime = episodes => episodes.reduce((total, episode) => total + (episode.runtimeMinutes || title.runtime || 45), 0);

  async function candidates(query, scope, accepts, minutes) {
    const context = { ...input, ...scope, query };
    const response = await search(query, context);
    providerFailures += response.providers.filter(provider => provider.status === "failed").length;
    providerChecks += response.providers.length;
    const byHash = new Map();
    for (const release of response.results) {
      const hash = magnetInfoHash(release.sourceUrl ?? "");
      if (hash && release.protocol !== "newznab" && !hasUnsafePayloadMarker(release.title) && !isUnwantedFor(release.title, input) && accepts(release, context) && !byHash.has(hash)) {
        byHash.set(hash, release);
      }
    }
    const hashes = [...byHash.keys()];
    const cached = await cachedFiles(hashes, minutes > 0 && (scope.episode == null || starterOnly));
    return [...byHash].filter(([hash, release]) => cached.has(hash) || !cachedOnly && (release.seeders ?? 0) >= 3)
      .map(([hash, release]) => ({
        hash, magnet: release.sourceUrl, title: release.title, size: release.size, seeders: release.seeders,
        cached: cached.has(hash), files: cached.get(hash) ?? [],
        score: candidateScore(release, profile, null, { title: title.name, titleAliases: title.titleAliases, mediaType: title.mediaType, individualFile: true, runtimeMinutes: minutes })
          + (cached.has(hash) ? 60 : 0),
      })).sort((a, b) => b.score - a.score || a.hash.localeCompare(b.hash));
  }

  function choose(release, scope, episodes = []) {
    if (!release) return false;
    const { hash, magnet, title, size, seeders, cached, score } = release;
    selections.push({ hash, magnet, title, size, seeders, cached, score, scope, episodes: episodes.map(episodeKey),
      coverage: episodes.map(episode => episode.seasonNumber * 10000 + episode.episodeNumber) });
    return true;
  }

  const relevant = (release, context) => !isUnwantedFor(release.title, context) && isRelevantRelease(release, context, "english");
  const packRelevant = (release, context) => relevant(release, context) || relevant({
    ...release, title: release.title.replace(/(?:^|[ ._-])complete(?:[ ._-]+series)?(?=$|[ ._-])/gi, " "),
  }, context);
  const baseQuery = [title.name, title.year].filter(Boolean).join(" ");
  if (title.mediaType === "movie") {
    if (savedCoverage?.covered.has(0)) return { selections, missing: 0, providerFailures,
      skipReason: savedCoverage.manual.has(0) ? "manual" : "cached" };
    if (isUpcomingRelease(title, new Date(asOf))) return { selections, missing: 0, providerFailures, skipReason: "unreleased" };
    for (const collection of await findCollections(title)) {
      const members = collection.members.filter(member => !isUpcomingRelease(member, new Date(asOf)));
      if (members.length < 2) continue;
      const candidatesForPack = await candidates(collection.name, {}, (release, context) =>
        isRelevantRelease(release, { ...context, title: collection.name, year: null, imdbId: null }, "english")
        || relevant(release, context), members.reduce((total, member) => total + (member.runtime || 120), 0));
      const eligible = [];
      for (const pack of candidatesForPack) {
        const verified = new Map();
        for (const file of pack.files.filter(file => VIDEO.test(file.name) && !SAMPLE.test(file.name))) {
          const name = file.name.split(/[\\/]/).at(-1).replace(VIDEO, "");
          const matches = members.filter(member => relevant({ title: name, categories: [] },
            { title: member.name, year: member.year, query: member.name, mediaType: "movie" }));
          if (matches.length !== 1 || !Number.isSafeInteger(file.size) || file.size <= 0) continue;
          const member = matches[0];
          const context = { title: member.name, mediaType: "movie", individualFile: true, runtimeMinutes: member.runtime || 120 };
          if (!acceptableSavedFile(name, file.size, profile.streaming, context)) continue;
          const score = candidateScore({ ...pack, title: name, size: file.size }, profile, null, context);
          verified.set(member.tvdbId, Math.max(verified.get(member.tvdbId) ?? 0, score));
        }
        if (verified.size < 2 || !verified.has(title.tvdbId) || (requireFullCollection && verified.size !== members.length)) continue;
        const total = pack.files.every(file => Number.isSafeInteger(file.size) && file.size > 0)
          ? pack.files.reduce((sum, file) => sum + file.size, 0) : null;
        const score = [...verified.values()].reduce((sum, value) => sum + value, 0) / verified.size + 60;
        eligible.push({ ...pack, size: total, score, members: [...verified.keys()] });
      }
      const pack = eligible.sort((a, b) => b.members.length - a.members.length || b.score - a.score || a.hash.localeCompare(b.hash))[0];
      if (choose(pack, "movie")) {
        selections[0].collectionMembers = pack.members;
        return { selections, missing: 0, providerFailures };
      }
    }
    if (requireFullCollection) return { selections, missing: 1, providerFailures };
    const picks = await candidates(baseQuery, {}, relevant, title.runtime || 120);
    // Prefer a release whose listed file passes the same check saved links get.
    // Otherwise the best copy Novi will play. It ignores a cached release none of whose files name the
    // movie, and any copy over the size limit, so never fall back to one.
    choose(picks.find(release => matchingFiles(release.files, title, preset, undefined, release.title).length)
      ?? picks.find(release => release.files.length ? savedLevel(release.files, title, preset, undefined, release.title)
        : savedFileLevel(release.title, release.size, profile.streaming, { mediaType: "movie", runtimeMinutes: title.runtime || 120 })), "movie");
    return { selections, missing: selections.length ? 0 : 1, providerFailures, incomplete: incomplete() };
  }

  const seasons = title.seasons.map(season => ({
    ...season, episodes: season.episodes.filter(episode => episode.aired && episode.aired <= asOf && episode.episodeNumber > 0),
  })).filter(season => season.seasonNumber > 0 && season.episodes.length);
  const all = seasons.flatMap(season => season.episodes);
  if (!all.length) return { selections, missing: 0, providerFailures, skipReason: starterOnly ? "starter-not-aired" : "no-aired-episodes" };
  if (onlyScope === null) {
    const { missing, skipReason, ended, reviews, notFound } = await scanShowPacks(title, seasons, all, {
      candidates, relevant, packRelevant, runtime, preset, profile, savedCoverage, starterOnly, selections,
    });
    return { selections, missing, providerFailures, incomplete: incomplete(), ended, notFound: notFound ?? [], ...(skipReason ? { skipReason } : { reviews }) };
  }
  const covers = (release, episodes) => episodes.every(episode => release.files.some(file =>
    VIDEO.test(file.name) && !SAMPLE.test(file.name)
      && matchesEpisodeFile(file.name, episode.seasonNumber, episode.episodeNumber, null)));
  const searchShow = onlyScope === 0;
  const packs = searchShow ? await candidates(title.name + " Complete", {}, packRelevant, runtime(all)) : [];
  if (searchShow && choose(packs.find(release => covers(release, all)), "show", all)) {
    return { selections, missing: 0, providerFailures };
  }
  if (onlyScope === 0) return { selections, missing: all.length, providerFailures };
  let missing = 0;
  for (const season of seasons) {
    const seasonNumber = season.seasonNumber;
    const marker = "S" + String(seasonNumber).padStart(2, "0");
    const seasonPicks = onlyScope % 10000 === 0
      ? await candidates(title.name + " " + marker, { season: seasonNumber }, packRelevant, runtime(season.episodes)) : [];
    if (choose([...seasonPicks, ...packs].find(release => covers(release, season.episodes)), "season:" + seasonNumber, season.episodes)) continue;
    if (onlyScope % 10000 === 0) { missing += season.episodes.length; continue; }
    for (const episode of season.episodes) {
      const ep = episode.episodeNumber;
      const episodePicks = await candidates(title.name + " " + marker + "E" + String(ep).padStart(2, "0"),
        { season: seasonNumber, episode: ep }, (release, context) => relevant(release, context)
          && hasEpisodeLabel(release.title) && matchesEpisodeFile(release.title, seasonNumber, ep), runtime([episode]));
      if (!choose(singleEpisode(episodePicks, profile, runtime([episode])), "episode:" + episode.tvdbId, [episode])) missing++;
    }
  }
  return { selections, missing, providerFailures };
}

/** The best-ranked single episode of suitable quality, else the best one Novi will still play. */
function singleEpisode(picks, profile, runtimeMinutes) {
  const level = release => savedFileLevel(release.title, release.size, profile.streaming, { mediaType: "series", individualFile: true, runtimeMinutes });
  return picks.find(release => ["good", "larger"].includes(level(release))) ?? picks.find(level);
}

const TIER_RANK = { partial: 0, season: 1, seasons: 2, series: 3 };
const entryKey = entry => coverageKey(entry.season, entry.episode);

/** The widest tier a pack reaches for any season it holds. */
function showTier(covered, aired) {
  let best = null;
  for (const season of new Set(covered.map(entry => entry.season))) {
    const tier = coverageTier(covered, aired, season);
    if (tier && (!best || TIER_RANK[tier] > TIER_RANK[best])) best = tier;
  }
  return best;
}

/**
 * A full-show TV scan with hosted Novi's pack rules (issue #38): packs are
 * verified file by file (1080p minimum, size judged per episode), ranked by
 * coverage first, and may take over single episodes and partial packs they
 * fully hold, but never a higher-resolution link. Manual links and complete
 * packs are left alone. Episodes nothing covers are searched one at a time.
 */
async function scanShowPacks(title, seasons, all, { candidates, relevant, packRelevant, runtime, preset, profile, savedCoverage, starterOnly, selections }) {
  const key = episode => coverageKey(episode.seasonNumber, episode.episodeNumber);
  const byKey = new Map(all.map(episode => [key(episode), episode]));
  const aired = all.map(episode => ({ season: episode.seasonNumber, episode: episode.episodeNumber,
    runtimeMinutes: episode.runtimeMinutes || title.runtime || 45 }));
  const show = { title: title.name, titleAliases: title.titleAliases, isAnime: (title.genres ?? []).some(genre => genre.toLowerCase() === "anime") };
  const ended = /^ended$/i.test(title.status ?? "");
  const manual = savedCoverage?.manual ?? new Set();
  const covered = new Set(savedCoverage?.covered ?? []);
  const settled = new Set(savedCoverage?.settled ?? covered);
  const upgradable = savedCoverage?.upgradable ?? [];
  const deferred = savedCoverage?.deferred ?? new Set();
  const packs = savedCoverage?.packs !== false;
  // Complete season packs give way only to a whole-series pack.
  const complete = new Set(upgradable.filter(row => row.complete).flatMap(row => row.coverage));
  const targets = all.map(key).filter(target => !starterOnly || target === 10001);
  if (!targets.length) return { selections, missing: 0, ended, skipReason: "starter-not-aired" };
  const done = starterOnly ? covered : settled;
  if (targets.every(target => done.has(target) || deferred.has(target))) {
    if (targets.some(target => !done.has(target))) return { selections, missing: 0, ended, skipReason: "not-found" };
    const manualCount = targets.filter(target => manual.has(target)).length;
    return { selections, missing: 0, ended, skipReason: manualCount === targets.length ? "manual" : manualCount ? "mixed" : "cached" };
  }
  const need = new Set(targets.filter(target => !done.has(target) && !deferred.has(target)));
  const claimed = new Set();
  const evaluated = [];
  const reviews = [];
  const notFound = [];
  let index = 0;

  function evaluate(releases) {
    for (const release of releases) {
      if (!release.cached || evaluated.some(entry => entry.release.hash === release.hash)) continue;
      const files = mainVideoFiles(release.files.map((file, id) => ({ id, name: file.name,
        size: Number.isSafeInteger(file.size) && file.size > 0 ? file.size : null })));
      const entries = packEpisodeCoverage(show, release.title, files, aired, profile);
      const tier = showTier(entries, aired);
      if (!tier) continue;
      const holds = new Map(entries.map(entry => [entryKey(entry), entry]));
      const replaces = upgradable.filter(row => row.hash !== release.hash && (!row.complete || tier === "series")
        && row.coverage.every(value => holds.has(value)));
      // A pack never replaces a better single (hosted notLowerResolution).
      if (replaces.some(row => row.coverage.some(value => !notLowerResolution(`${release.title} ${holds.get(value).file.name}`, row.title)))) continue;
      evaluated.push({ release, covered: entries, tier, index: index++, replaceable: new Set(replaces.flatMap(row => row.coverage)) });
    }
  }

  function plan(candidate) {
    const free = candidate.covered.filter(entry => !claimed.has(0) && !claimed.has(entry.season));
    const gains = value => need.has(value) && (!covered.has(value) || candidate.replaceable.has(value));
    const picks = picksFor(claimed.size ? "season" : candidate.tier, free)
      .map(pick => ({ ...pick, coverage: pick.coverage.filter(value => !settled.has(value) && (!covered.has(value) || gains(value))) }))
      .filter(pick => pick.coverage.some(gains));
    return picks.length ? { ...candidate, picks } : null;
  }

  function adopt() {
    for (;;) {
      const [best] = rankPacks(evaluated.map(plan).filter(Boolean));
      if (!best) return;
      evaluated.splice(evaluated.findIndex(entry => entry.release === best.release), 1);
      const { hash, magnet, title: name, size, seeders, cached, score } = best.release;
      for (const pick of best.picks) {
        selections.push({ hash, magnet, title: name, size, seeders, cached, score, tier: best.tier,
          scope: pick.scope === 0 ? "show" : `season:${pick.scope / 10000}`,
          episodes: pick.coverage.map(value => byKey.get(value).tvdbId), coverage: pick.coverage });
        claimed.add(pick.scope / 10000);
        for (const value of pick.coverage) { need.delete(value); covered.add(value); }
      }
      review(best);
    }
  }

  // A multi-season pack overlapping the manual default is offered for review, never applied over it.
  function review(pack) {
    const overlap = pack.covered.filter(entry => manual.has(entryKey(entry))).length;
    const defaultHash = savedCoverage?.saved?.preference?.default_source_hash;
    if (new Set(pack.covered.map(entry => entry.season)).size < 2 || !overlap || !defaultHash) return;
    const current = savedCoverage.saved.manual.filter(row => row.hash === defaultHash);
    const holds = new Set(pack.covered.map(entryKey));
    if (!current.length || !current.every(row => holds.has(coverageKey(row.season, row.episode)))) return;
    reviews.push({
      title: title.name, hash: pack.release.hash, magnet: pack.release.magnet, pack: pack.release.title, size: pack.release.size,
      defaultHash, currentPack: current[0].novi_saved_media_torrents?.title ?? "Manual pack", current: current.length,
      currentSeasons: [...Map.groupBy(current, row => row.season)].sort(([a], [b]) => a - b)
        .map(([season, rows]) => `S${season} (${new Set(rows.map(row => row.episode)).size})`).join(", "),
      currentExample: current[0].file_path?.split(/[\\/]/).at(-1),
      overlap, gaps: pack.picks.reduce((total, pick) => total + pick.coverage.length, 0), total: pack.covered.length, missing: all.length - pack.covered.length,
      coverage: pack.covered.map(entry => ({ season: entry.season, episode: entry.episode, file: entry.file.name, size: entry.file.size })),
    });
  }

  // A single new episode needs no show-wide search unless a pack check is due.
  if (seasons.length > 1 && (packs || new Set([...need].map(value => Math.floor(value / 10000))).size > 1)) {
    const accepts = (release, context) => packRelevant(release, context)
      || packRelevant({ ...release, title: release.title.replace(/(?:^|[ ._-])(?:seasons?|s)[ ._-]*\d.*$/i, "") }, context);
    for (const query of ended ? [`${title.name} complete`, title.name] : [title.name]) {
      evaluate(await candidates(query, {}, accepts, runtime(all)));
      adopt();
      if (!need.size || claimed.has(0)) break;
    }
  }
  for (const season of seasons) {
    const waiting = () => season.episodes.filter(episode => need.has(key(episode)));
    if (waiting().every(episode => complete.has(key(episode)))) continue;
    const marker = "S" + String(season.seasonNumber).padStart(2, "0");
    if (season.episodes.length > 1 && (packs || waiting().length > 1) && !claimed.has(0) && !claimed.has(season.seasonNumber)) {
      evaluate(await candidates(`${title.name} ${marker}`, { season: season.seasonNumber }, packRelevant, runtime(season.episodes)));
      adopt();
    }
    // Single episodes only fill gaps; an episode that already has a link keeps it.
    for (const episode of waiting().filter(episode => !covered.has(key(episode)))) {
      const query = `${title.name} ${marker}E${String(episode.episodeNumber).padStart(2, "0")}`;
      const picks = await candidates(query, { season: season.seasonNumber, episode: episode.episodeNumber }, (release, context) =>
        relevant(release, context) && hasEpisodeLabel(release.title) && matchesEpisodeFile(release.title, season.seasonNumber, episode.episodeNumber), runtime([episode]));
      const pick = picks.find(release => starterOnly ? matchingFiles(release.files, title, preset, episode, release.title).length === 1
        : false) ?? (starterOnly ? undefined : singleEpisode(picks, profile, runtime([episode])));
      if (!pick) { notFound.push(key(episode)); continue; }
      const { hash, magnet, title: name, size, seeders, cached, score } = pick;
      selections.push({ hash, magnet, title: name, size, seeders, cached, score, scope: `episode:${episode.tvdbId}`,
        episodes: [episode.tvdbId], coverage: [key(episode)] });
      need.delete(key(episode));
      covered.add(key(episode));
    }
  }
  return { selections, missing: targets.filter(target => !covered.has(target)).length, ended, reviews, notFound };
}
