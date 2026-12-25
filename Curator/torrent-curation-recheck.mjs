import { coverageKey } from "./torrent-curation-coverage.mjs";

/**
 * Decides which saved titles a targeted scan skips. "skip" moves on when any
 * cached link exists, "recheck" (default) skips titles checked within `days`,
 * and "all" ignores the dates. Dates come from novi_curation_checks, which the
 * Curator and hosted Novi both write, and fall back to a pick's own date.
 */
export const SAVED_MODES = ["skip", "recheck", "all"];
export const RECHECK_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Nothing found: retry new episodes quickly and everything else monthly. */
const RECENT_EPISODE_DAYS = 14, SHORT_WAIT_DAYS = 2, LONG_WAIT_DAYS = 30;

const seasonOf = key => Math.floor(key / 10000);
const time = value => value ? Date.parse(value) : NaN;
const within = (at, days, now) => Number.isFinite(at) && now - at < days * DAY_MS;

/** A check counts as recent for `days`, or two days when most indexers were failing. */
function recent(check, days, now) {
  return Boolean(check) && within(time(check.checked_at), check.outcome === "incomplete" ? SHORT_WAIT_DAYS : days, now);
}

/** Whether a title or episode that had no result should wait before another search. */
function waiting(check, now, airedOn = null) {
  if (!check || check.outcome === "linked") return false;
  return recent(check, within(time(airedOn), RECENT_EPISODE_DAYS, now) ? SHORT_WAIT_DAYS : LONG_WAIT_DAYS, now);
}

export async function readChecks(client, serverId, targets, preset) {
  const result = new Map(targets.map(target => [`${target.media_type}:${target.tvdb_id}`, new Map()]));
  for (const type of ["movie", "series"]) {
    const ids = [...new Set(targets.filter(row => row.media_type === type).map(row => row.tvdb_id))];
    for (let offset = 0; ids.length; offset += 500) {
      const { data, error } = await client.from("novi_curation_checks").select("tvdb_id,scope,outcome,checked_at")
        .eq("server_id", serverId).eq("media_type", type).eq("preset", preset).in("tvdb_id", ids)
        .order("tvdb_id").order("scope").range(offset, offset + 499).abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error(`Could not read recent checks (${error.code ?? "unavailable"}).`);
      for (const row of data) result.get(`${type}:${row.tvdb_id}`).set(row.scope, row);
      if (data.length < 500) break;
    }
  }
  return result;
}

export async function writeChecks(client, serverId, checks) {
  for (let start = 0; start < checks.length; start += 500) {
    const { error } = await client.rpc("novi_record_curation_checks", { p_server: serverId, p_checks: checks.slice(start, start + 500) });
    if (error) throw new Error(`Could not record check dates (${error.code ?? "unavailable"}).`);
  }
}

/** Database rows for a scanned title's checks, dated when the search ran. */
export function checkRows(target, preset, checks, checkedAt) {
  return checks.map(({ scope, outcome }) => ({ media_type: target.media_type, tvdb_id: target.tvdb_id, preset, scope, outcome,
    source: "curator", checked_at: checkedAt }));
}

/** The skip reason for a movie that needs no metadata lookup, or null to continue. */
export function movieSkip({ saved, checks, cached, preset, mode, days = RECHECK_DAYS, retry = false, now = Date.now() }) {
  if (saved.manual.length || mode === "all") return null;
  const linked = saved.automatic.some(row => row.preset === preset && cached.has(row.hash));
  const check = checks?.get(0);
  if (linked) return mode === "skip" ? "saved" : recent(check, days, now) ? "recent" : null;
  return !retry && waiting(check, now) ? "not-found" : null;
}

/** True when a movie's passing link is old enough to look for a better one. */
export function movieDue({ saved, checks, preset, mode, days = RECHECK_DAYS, now = Date.now() }) {
  if (mode === "all") return true;
  if (mode === "skip") return false;
  const row = saved.automatic.find(entry => entry.preset === preset);
  return !recent(checks?.get(0), days, now) && !within(time(row?.observed_at), days, now);
}

/**
 * Keeps the current cached link unless the search found a better one. A link
 * that passes the file check is replaced only by a higher-scoring release for
 * this movie alone, so a collection pack never displaces it.
 */
export function settleMovie(result, row, passing) {
  const [pick] = result.selections;
  if (pick && pick.hash !== row.hash && !(passing && (pick.collectionMembers || pick.score <= row.score))) {
    return { ...result, ...(passing ? { recheck: true } : {}) };
  }
  return { ...result, selections: [], missing: 0, kept: true };
}

/** Whether a show's saved links count as covering their episodes without a file check. */
export function trustedLinks({ checks, mode, days = RECHECK_DAYS, now = Date.now() }) {
  if (mode === "all") return () => false;
  if (mode === "skip") return () => true;
  return row => recent(checks?.get(row.scope), days, now) || recent(checks?.get(0), days, now);
}

/**
 * Narrows a show's coverage to the work that is due:
 * - episodes with no link are searched unless they recently had no result;
 * - pack upgrades run per season when its last pack check is old, or when the
 *   season finished airing after that check;
 * - an ended show with complete season packs may still move to a whole-series pack.
 * `packScopes` lists the pack checks this scan will have completed.
 */
export function planShow(title, asOf, coverage, { checks, mode, days = RECHECK_DAYS, force = false, now = Date.now() }) {
  const all = title.seasons.flatMap(season => season.seasonNumber > 0 ? season.episodes.filter(episode => episode.episodeNumber > 0) : []);
  const airedOn = new Map(all.filter(episode => episode.aired && episode.aired <= asOf)
    .map(episode => [coverageKey(episode.seasonNumber, episode.episodeNumber), episode.aired]));
  const every = force || mode === "all";
  const deferred = new Set(every ? [] : [...airedOn.keys()].filter(key => !coverage.covered.has(key) && waiting(checks?.get(key), now, airedOn.get(key))));
  const showDue = every || !recent(checks?.get(0), days, now);
  if (mode === "skip" && !force) {
    const unlinked = !coverage.covered.size && showDue;
    return { ...coverage, settled: new Set(coverage.covered), upgradable: [], deferred, packs: unlinked, packScopes: unlinked ? [0] : [] };
  }
  const seasonDue = season => every || (showDue && !recent(checks?.get(season * 10000), days, now));
  const finished = season => {
    const episodes = all.filter(episode => episode.seasonNumber === season);
    if (episodes.some(episode => !episode.aired || episode.aired > asOf)) return false;
    const checked = [checks?.get(0), checks?.get(season * 10000)].map(check => time(check?.checked_at)).filter(Number.isFinite);
    // Air dates have no time of day, so allow for a check on the finale's own day.
    return time(episodes.map(episode => episode.aired).sort().at(-1)) + DAY_MS > Math.max(0, ...checked);
  };
  const upgradable = coverage.upgradable.filter(row => [...new Set(row.verified.map(seasonOf))].some(season => seasonDue(season) || finished(season)));
  if (showDue && /^ended$/i.test(title.status ?? "")) upgradable.push(...coverage.completePacks);
  const open = new Set(upgradable.flatMap(row => row.verified));
  const settled = new Set([...coverage.covered].filter(key => coverage.manual.has(key) || !open.has(key)));
  const seasons = [...new Set([...open].map(seasonOf))];
  const unlinked = !coverage.covered.size && showDue;
  return { ...coverage, settled, upgradable, deferred, packs: every || unlinked || upgradable.length > 0,
    packScopes: every || unlinked || seasons.some(seasonDue) ? [0] : seasons.map(season => season * 10000) };
}
