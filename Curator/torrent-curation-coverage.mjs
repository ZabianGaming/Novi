import { evaluateReleaseIdentity } from "../modules/acquisition/release-identity.ts";
import { matchesEpisodeFile } from "../modules/acquisition/episode-scope.ts";
import { acceptsPlaybackLanguage } from "../modules/acquisition/release-language.ts";
import { unwantedRelease } from "../modules/acquisition/unwanted-release.ts";
import { PLAYBACK_QUALITY_PROFILES } from "../modules/profiles/playback-quality.ts";
import { playbackResolutionUtility, savedFileLevel } from "../modules/profiles/streaming-profile.ts";
import { notLowerResolution } from "../modules/acquisition/pack-coverage.ts";

const video = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|mpg|mpeg)$/i;
const extras = /(?:^|[/\\ ._-])(?:sample|trailer|featurette|extras?(?![ ._-]+(?:terrestrial|ordinary|man)(?:[^a-z]|$))|behind[ ._-]+the[ ._-]+scenes)(?:[/\\ ._-]|$)/i;
export const coverageKey = (season, episode) => season * 10000 + episode;
export const targetKey = (type, id) => `${type}:${id}`;

export function airedEpisodes(title, asOf) {
  return title.seasons.flatMap(season => season.seasonNumber > 0 ? season.episodes.filter(episode =>
    episode.aired && episode.aired <= asOf && episode.episodeNumber > 0) : []);
}

/** Files that belong to the title (or episode) by name, as playback identifies them. */
export function identifiedFiles(files, title, episode) {
  return files.filter(file => {
    if (!video.test(file.name) || extras.test(file.name)) return false;
    const name = file.name.split(/[\\/]/).at(-1).replace(video, "").replace(/^\d{1,3}[.)][ ._-]+/, "");
    return (episode ? matchesEpisodeFile(file.name, episode.seasonNumber, episode.episodeNumber, null, episode.name)
      : evaluateReleaseIdentity(name, { title: title.name, titleAliases: title.titleAliases, year: title.year, mediaType: "movie" }).accepted)
      && acceptsPlaybackLanguage(file.name, false, "english", title.name, episode?.name);
  });
}

/**
 * How well a release's file for the title (or episode) suits saving: "good",
 * "larger", "fallback", or null when Novi would not play it straight away.
 */
export function savedLevel(files, title, preset, episode, releaseTitle = "") {
  const levels = filesWithLevel(files, title, preset, episode, releaseTitle).map(entry => entry.level);
  return ["good", "larger", "fallback"].find(level => levels.includes(level)) ?? null;
}

/** Files good enough that no better copy is needed. */
export function matchingFiles(files, title, preset, episode, releaseTitle = "") {
  return filesWithLevel(files, title, preset, episode, releaseTitle).filter(entry => entry.level && entry.level !== "fallback").map(entry => entry.file);
}

function filesWithLevel(files, title, preset, episode, releaseTitle) {
  const names = [title.name, ...(title.titleAliases ?? []), episode?.name];
  if (unwantedRelease(releaseTitle, names)) return [];
  const profile = PLAYBACK_QUALITY_PROFILES.find(entry => entry.id === preset);
  const streaming = { preset, gbPerHour: profile.gbPerHour, releaseLanguage: "english" };
  return identifiedFiles(files, title, episode).filter(file => !unwantedRelease(file.name, names)).map(file => {
    const name = file.name.split(/[\\/]/).at(-1).replace(video, "").replace(/^\d{1,3}[.)][ ._-]+/, "");
    const format = playbackResolutionUtility(name) === 0.4 ? releaseTitle || name : name;
    return { file, level: savedFileLevel(format, file.size, streaming, { mediaType: title.mediaType, individualFile: true,
      runtimeMinutes: episode?.runtimeMinutes || title.runtime || (episode ? 45 : 120) }) };
  });
}

async function page(build) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await build().range(offset, offset + 499).abortSignal(AbortSignal.timeout(15000));
    if (error) throw new Error(`Could not read saved coverage (${error.code ?? "unavailable"}).`);
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}

export async function readCoverage(client, serverId, account, targets) {
  const result = new Map();
  for (const { media_type, tvdb_id } of targets) result.set(targetKey(media_type, tvdb_id), { automatic: [], manual: [], preference: null });
  for (const type of ["movie", "series"]) {
    const ids = [...new Set(targets.filter(row => row.media_type === type).map(row => row.tvdb_id))];
    if (!ids.length) continue;
    const query = (table, fields) => client.from(table).select(fields).eq("server_id", serverId).eq("media_type", type).in("tvdb_id", ids);
    const [automatic, manual, preferences] = await Promise.all([
      page(() => query("novi_curated_torrent_picks", "tvdb_id,scope,hash,coverage,preset,score,observed_at,novi_curated_torrents(title)").order("tvdb_id").order("scope")),
      page(() => query("novi_saved_media_versions", "tvdb_id,id,season,episode,hash,edition,file_path,file_size,novi_saved_media_torrents(title)")
        .eq("account_scope", account).in("edition", ["theatrical", "unknown"]).order("tvdb_id").order("id")),
      page(() => query("novi_saved_media_preferences", "tvdb_id,edition,default_version_id,default_source_hash")
        .eq("account_scope", account).order("tvdb_id")),
    ]);
    for (const row of automatic) result.get(targetKey(type, row.tvdb_id)).automatic.push(row);
    for (const row of manual) result.get(targetKey(type, row.tvdb_id)).manual.push(row);
    for (const row of preferences) result.get(targetKey(type, row.tvdb_id)).preference = row;
  }
  return result;
}

/**
 * What saved picks already provide. `covered` is every episode with a usable
 * link. `settled` is what a pack scan leaves alone: manual links and packs that
 * hold every aired episode of each season they touch. Single episodes and
 * partial packs are `upgradable`, so a wider pack may replace them (issue #38).
 * `completePacks` lists the settled season packs of a multi-season show, which
 * only a whole-series pack may replace. A `trusted` cached link counts as
 * covering its episodes without checking its files again.
 */
export function existingCoverage(title, asOf, preset, saved, cached, trusted = /** @type {(row: any) => boolean} */ (() => false)) {
  const manual = new Set(saved.manual.map(row => coverageKey(row.season, row.episode)));
  const covered = new Set(manual);
  const settled = new Set(manual);
  const automatic = saved.automatic.filter(row => row.preset === preset);
  const episodes = title.mediaType === "series" ? airedEpisodes(title, asOf) : [];
  const seasonKeys = Map.groupBy(episodes.map(episode => coverageKey(episode.seasonNumber, episode.episodeNumber)), key => Math.floor(key / 10000));
  const stale = [];
  const upgradable = [];
  const completePacks = [];
  for (const row of automatic) {
    const files = cached.get(row.hash) ?? [];
    const release = row.novi_curated_torrents?.title;
    const verified = new Set();
    const trust = cached.has(row.hash) && trusted(row);
    if (title.mediaType === "movie" && (trust || matchingFiles(files, title, preset, undefined, release).length)) verified.add(0);
    for (const episode of episodes) {
      const key = coverageKey(episode.seasonNumber, episode.episodeNumber);
      if (row.coverage.includes(key) && (trust || matchingFiles(files, title, preset, episode, release).length)) verified.add(key);
    }
    for (const key of verified) covered.add(key);
    const coverage = (title.mediaType === "movie" ? [0] : row.coverage).filter(key => !verified.has(key));
    if (coverage.length) stale.push({ hash: row.hash, scope: row.scope, preset: row.preset, observed_at: row.observed_at, coverage });
    if (!verified.size) continue;
    const seasons = new Set([...verified].map(key => Math.floor(key / 10000)));
    const pack = title.mediaType === "movie" || ((row.scope === 0 || row.scope % 10000 === 0)
      && [...seasons].every(season => (seasonKeys.get(season) ?? []).every(key => verified.has(key))));
    const link = { hash: row.hash, scope: row.scope, preset: row.preset, observed_at: row.observed_at,
      coverage: row.coverage, verified: [...verified], title: release ?? "" };
    if (!pack) upgradable.push(link);
    else {
      for (const key of verified) settled.add(key);
      if (row.scope > 0 && seasonKeys.size > 1) completePacks.push({ ...link, complete: true });
    }
  }
  return { manual, covered, settled, stale, upgradable, completePacks };
}

export async function cachedCoverage(saved, preset, cachedFiles) {
  const hashes = [...saved.values()].flatMap(entry => entry.automatic.filter(row => (!preset || row.preset === preset)
    && !(entry.manual.some(row => row.season === 0) || (row.coverage.length && row.coverage.every(key =>
      entry.manual.some(manual => key === coverageKey(manual.season, manual.episode)))))).map(row => row.hash));
  return hashes.length ? cachedFiles(hashes, true) : new Map();
}

/**
 * Proposed picks for one scan row, limited to what is still missing. A pack row
 * (show or season scope) also takes over the single episodes and partial packs
 * it fully covers, unless its release is lower resolution; those picks travel as
 * `stale` so the publish RPC removes them, and are listed in `replaces`. Only a
 * whole-series pack replaces complete season packs. A movie row marked `recheck`
 * may replace a passing link when it scores higher.
 */
export function fillGaps(row, saved, { covered, settled = covered, stale, upgradable = [], completePacks = [], manual = new Set() }, replacePreset = false) {
  const movie = row.media_type === "movie";
  if (movie && covered.has(0)) {
    const previous = row.recheck && !manual.has(0) && saved.automatic.find(entry => entry.preset === row.preset);
    if (!previous || previous.hash === row.hash || row.score <= previous.score) return [];
    return [{ ...row, stale: [{ hash: previous.hash, scope: previous.scope, preset: previous.preset, observed_at: previous.observed_at, coverage: [0] }] }];
  }
  const pack = !movie && (row.scope === 0 || row.scope % 10000 === 0);
  const replaces = pack ? [...upgradable, ...(row.scope === 0 ? completePacks : [])].filter(previous => previous.hash !== row.hash && previous.preset === row.preset
    && previous.coverage.every(key => row.coverage.includes(key)) && notLowerResolution(row.title ?? "", previous.title ?? "")) : [];
  const replaced = new Set(replaces.flatMap(previous => previous.coverage));
  const done = pack ? new Set([...manual, ...[...settled, ...covered].filter(key => !replaced.has(key))]) : covered;
  const gaps = row.coverage.filter(key => !done.has(key));
  if (!movie && !gaps.length) return [];
  const removals = [...stale.filter(previous => !replaces.some(next => next.scope === previous.scope && next.hash === previous.hash)),
    ...replaces.map(({ hash, scope, preset, observed_at, coverage }) => ({ hash, scope, preset, observed_at, coverage }))];
  const result = [];
  const add = (scope, coverage) => result.push({ ...row, scope, coverage, stale: removals,
    ...(replaces.length ? { replaces: replaces.map(previous => previous.hash) } : {}) });
  const occupied = scope => saved.automatic.some(existing => existing.scope === scope && (existing.preset !== row.preset
    ? !replacePreset : !removals.some(previous => previous.scope === scope && existing.coverage.every(key => previous.coverage.includes(key) && gaps.includes(key)))));
  if (movie || !occupied(row.scope)) add(row.scope, gaps);
  else {
    const seasons = Map.groupBy(gaps, key => Math.floor(key / 10000) * 10000);
    for (const [season, episodes] of seasons) {
      if (row.scope !== season && !occupied(season)) add(season, episodes);
      else for (const episode of episodes) add(episode, [episode]);
    }
  }
  return result;
}
