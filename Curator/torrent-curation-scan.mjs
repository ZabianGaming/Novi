import { isRelevantRelease } from "../modules/acquisition/release-selection.ts";
import { matchesEpisodeFile, hasEpisodeLabel } from "../modules/acquisition/episode-scope.ts";
import { candidateScore } from "../modules/acquisition/playback-profile.ts";
import { hasUnsafePayloadMarker } from "../modules/acquisition/release-match.ts";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { PLAYBACK_QUALITY_PROFILES } from "../modules/profiles/playback-quality.ts";
import { nearStreamingTarget } from "../modules/profiles/streaming-profile.ts";
import { isUpcomingRelease } from "../modules/tvdb/release.ts";
import { coverageKey, matchingFiles } from "./torrent-curation-coverage.mjs";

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

export async function scanTitle(title, { preset, search, cachedFiles, asOf,
  findCollections = /** @type {FindCollections} */ (async () => []),
  requireFullCollection = false, onlyScope = /** @type {number | null} */ (null),
  savedCoverage = /** @type {ReturnType<typeof import("./torrent-curation-coverage.mjs").existingCoverage> & { saved?: any } | null} */ (null),
  starterOnly = false }) {
  const settings = PLAYBACK_QUALITY_PROFILES.find(entry => entry.id === preset);
  const profile = { ...settings, streaming: { preset, gbPerHour: settings.gbPerHour, releaseLanguage: "english" } };
  const input = { title: title.name, year: title.year, mediaType: title.mediaType, imdbId: title.imdbId };
  let providerFailures = 0;
  const selections = [];
  const runtime = episodes => episodes.reduce((total, episode) => total + (episode.runtimeMinutes || title.runtime || 45), 0);

  async function candidates(query, scope, accepts, minutes) {
    const context = { ...input, ...scope, query };
    const response = await search(query, context);
    providerFailures += response.providers.filter(provider => provider.status === "failed").length;
    const byHash = new Map();
    for (const release of response.results) {
      const hash = magnetInfoHash(release.sourceUrl ?? "");
      if (hash && release.protocol !== "newznab" && !hasUnsafePayloadMarker(release.title) && accepts(release, context) && !byHash.has(hash)) {
        byHash.set(hash, release);
      }
    }
    const hashes = [...byHash.keys()];
    const cached = await cachedFiles(hashes, minutes > 0 && (scope.episode == null || starterOnly));
    return [...byHash].filter(([hash, release]) => cached.has(hash) || (release.seeders ?? 0) >= 3)
      .map(([hash, release]) => ({
        hash, magnet: release.sourceUrl, title: release.title, size: release.size, seeders: release.seeders,
        cached: cached.has(hash), files: cached.get(hash) ?? [],
        score: candidateScore(release, profile, null, { mediaType: title.mediaType, individualFile: true, runtimeMinutes: minutes })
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

  const relevant = (release, context) => isRelevantRelease(release, context, "english");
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
          const context = { mediaType: "movie", individualFile: true, runtimeMinutes: member.runtime || 120 };
          if (!nearStreamingTarget(name, file.size, profile.streaming, context)) continue;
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
    choose(picks[0], "movie");
    return { selections, missing: selections.length ? 0 : 1, providerFailures };
  }

  const seasons = title.seasons.map(season => ({
    ...season, episodes: season.episodes.filter(episode => episode.aired && episode.aired <= asOf && episode.episodeNumber > 0),
  })).filter(season => season.seasonNumber > 0 && season.episodes.length);
  const all = seasons.flatMap(season => season.episodes);
  if (!all.length) return { selections, missing: 0, providerFailures, skipReason: starterOnly ? "starter-not-aired" : "no-aired-episodes" };
  if (savedCoverage || starterOnly) {
    const key = episode => coverageKey(episode.seasonNumber, episode.episodeNumber);
    const targets = all.filter(episode => !starterOnly || key(episode) === 10001).map(key);
    if (!targets.length) return { selections, missing: 0, providerFailures, skipReason: "starter-not-aired" };
    const covered = savedCoverage?.covered ?? new Set();
    const manual = savedCoverage?.manual ?? new Set();
    const remaining = new Set(targets.filter(target => !covered.has(target)));
    if (!remaining.size) {
      const manualCount = targets.filter(target => manual.has(target)).length;
      return { selections, missing: 0, providerFailures,
        skipReason: manualCount === targets.length ? "manual" : manualCount ? "mixed" : "cached" };
    }
    const reviews = [];
    const verified = (release, episodes) => episodes.flatMap(episode => {
      const files = matchingFiles(release.files, title, preset, episode, release.title);
      return files.length === 1 ? [{ episode, file: files[0] }] : [];
    });
    function choosePack(releases, scope, episodes) {
      const packs = releases.map(release => {
        const matches = verified(release, episodes);
        return { release, matches, needed: matches.filter(({ episode }) => remaining.has(key(episode))).length };
      }).filter(pack => pack.needed && (scope === "show"
        ? new Set(pack.matches.map(({ episode }) => episode.seasonNumber)).size > 1
        : pack.matches.length > 1 || (episodes.length === 1 && !hasEpisodeLabel(pack.release.title))))
        .sort((a, b) => b.matches.length - a.matches.length || b.needed - a.needed || b.release.score - a.release.score);
      const pack = packs[0];
      if (!pack) return;
      const gaps = pack.matches.map(({ episode }) => episode).filter(episode => !covered.has(key(episode)));
      choose(pack.release, scope, gaps);
      for (const episode of gaps) { remaining.delete(key(episode)); covered.add(key(episode)); }
      const overlap = pack.matches.filter(({ episode }) => manual.has(key(episode))).length;
      if (scope === "show" && overlap && savedCoverage?.saved?.preference?.default_source_hash) {
        const defaultHash = savedCoverage.saved.preference.default_source_hash;
        const current = savedCoverage.saved.manual.filter(row => row.hash === defaultHash);
        const matches = new Set(pack.matches.map(({ episode }) => key(episode)));
        if (current.length && current.every(row => matches.has(coverageKey(row.season, row.episode)))) reviews.push({
          title: title.name, hash: pack.release.hash, magnet: pack.release.magnet, pack: pack.release.title, size: pack.release.size,
          defaultHash, currentPack: current[0].novi_saved_media_torrents?.title ?? "Manual pack", current: current.length,
          currentSeasons: [...Map.groupBy(current, row => row.season)].sort(([a], [b]) => a - b)
            .map(([season, rows]) => `S${season} (${new Set(rows.map(row => row.episode)).size})`).join(", "),
          currentExample: current[0].file_path?.split(/[\\/]/).at(-1),
          overlap, gaps: gaps.length, total: pack.matches.length, missing: all.length - pack.matches.length,
          coverage: pack.matches.map(({ episode, file }) => ({ season: episode.seasonNumber, episode: episode.episodeNumber, file: file.name, size: file.size })),
        });
      }
    }
    if (seasons.length > 1) {
      const accepts = (release, context) => packRelevant(release, context)
        || packRelevant({ ...release, title: release.title.replace(/(?:^|[ ._-])(?:seasons?|s)[ ._-]*\d.*$/i, "") }, context);
      const packs = await candidates(title.name, {}, accepts, runtime(all));
      choosePack(packs, "show", all);
    }
    for (const season of seasons) {
      const episodes = season.episodes.filter(episode => remaining.has(key(episode)));
      if (!episodes.length) continue;
      const marker = "S" + String(season.seasonNumber).padStart(2, "0");
      const packs = await candidates(`${title.name} ${marker}`, { season: season.seasonNumber }, packRelevant, runtime(season.episodes));
      choosePack(packs, `season:${season.seasonNumber}`, season.episodes);
      for (const episode of episodes.filter(episode => remaining.has(key(episode)))) {
        const query = `${title.name} ${marker}E${String(episode.episodeNumber).padStart(2, "0")}`;
        const picks = await candidates(query, { season: season.seasonNumber, episode: episode.episodeNumber }, (release, context) =>
          relevant(release, context) && hasEpisodeLabel(release.title) && matchesEpisodeFile(release.title, season.seasonNumber, episode.episodeNumber), runtime([episode]));
        if (choose(picks.find(release => !starterOnly || matchingFiles(release.files, title, preset, episode, release.title).length === 1), `episode:${episode.tvdbId}`, [episode])) remaining.delete(key(episode));
      }
    }
    return { selections, missing: remaining.size, providerFailures, reviews };
  }
  const covers = (release, episodes) => episodes.every(episode => release.files.some(file =>
    VIDEO.test(file.name) && !SAMPLE.test(file.name)
      && matchesEpisodeFile(file.name, episode.seasonNumber, episode.episodeNumber, null)));
  const searchShow = onlyScope === 0 || (onlyScope === null && seasons.length > 1);
  const packs = searchShow ? await candidates(title.name + " Complete", {}, packRelevant, runtime(all)) : [];
  if (searchShow && choose(packs.find(release => covers(release, all)), "show", all)) {
    return { selections, missing: 0, providerFailures };
  }
  if (onlyScope === 0) return { selections, missing: all.length, providerFailures };
  let missing = 0;
  for (const season of seasons) {
    const seasonNumber = season.seasonNumber;
    const marker = "S" + String(seasonNumber).padStart(2, "0");
    const seasonPicks = onlyScope === null || onlyScope % 10000 === 0
      ? await candidates(title.name + " " + marker, { season: seasonNumber }, packRelevant, runtime(season.episodes)) : [];
    if (choose([...seasonPicks, ...packs].find(release => covers(release, season.episodes)), "season:" + seasonNumber, season.episodes)) continue;
    if (onlyScope !== null && onlyScope % 10000 === 0) { missing += season.episodes.length; continue; }
    for (const episode of season.episodes) {
      const ep = episode.episodeNumber;
      const episodePicks = await candidates(title.name + " " + marker + "E" + String(ep).padStart(2, "0"),
        { season: seasonNumber, episode: ep }, (release, context) => relevant(release, context)
          && hasEpisodeLabel(release.title) && matchesEpisodeFile(release.title, seasonNumber, ep), runtime([episode]));
      if (!choose(episodePicks[0], "episode:" + episode.tvdbId, [episode])) missing++;
    }
  }
  return { selections, missing, providerFailures };
}
