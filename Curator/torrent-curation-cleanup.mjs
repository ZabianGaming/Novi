import { setTimeout as delay } from "node:timers/promises";
import { englishTitleAliases } from "../modules/acquisition/title-aliases.ts";
import { acceptsPlaybackLanguage } from "../modules/acquisition/release-language.ts";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { mayDefaultToSpanish, unwantedRelease } from "../modules/acquisition/unwanted-release.ts";
import { titleCore } from "../modules/discovery/search-rank.ts";
import { publishRows } from "./torrent-curation-publish.mjs";
import { checkRows, writeChecks } from "./torrent-curation-recheck.mjs";
import { scanTitle } from "./torrent-curation-scan.mjs";
import { airedEpisodes, coverageKey, identifiedFiles, savedLevel, targetKey } from "./torrent-curation-coverage.mjs";

/**
 * Checks saved automatic links and finds new ones for chosen titles. Titles
 * with a version saved by hand, in any edition, are always left alone.
 */
export const PROBLEMS = {
  theater: "Theater recording or pre-release copy",
  "3d": "3D copy",
  rifftrax: "RiffTrax commentary version",
  language: "Not an English release, so Novi skips it",
  uncached: "No longer cached in TorBox",
  file: "No file in this release matches the title, so Novi skips it",
  spanish: "May start in Spanish",
  fallback: "Lower quality than the preset wants. Novi plays it until a better copy appears",
  over: "Over the size limit, so Novi searches first",
};
/** A replacement must be free of problems, or at least have a milder one. */
const severity = problem => ["fallback", "over", "spanish"].indexOf(problem) + 1 || (problem === null ? 0 : 4);

/** The most serious problem with a saved link, or null. `files` is undefined when the release is not cached. */
export function linkProblem(row, release, files, title) {
  const series = title.mediaType === "series";
  const episodes = series ? airedEpisodes(title, "9999-12-31").filter(episode => row.coverage.includes(coverageKey(episode.seasonNumber, episode.episodeNumber))) : [undefined];
  const names = [title.name, ...(title.titleAliases ?? []), ...episodes.map(episode => episode?.name)];
  const unwanted = unwantedRelease(release, names);
  if (unwanted) return unwanted;
  if (!acceptsPlaybackLanguage(release, false, "english", title.name, episodes.length === 1 ? episodes[0]?.name : undefined)) return "language";
  if (!files?.length) return "uncached";
  const identified = episodes.map(episode => identifiedFiles(files, title, episode));
  // Episodes TheTVDB no longer lists cannot be checked.
  if (identified.some(matches => !matches.length)) return "file";
  for (const matches of identified) {
    const reasons = matches.map(file => unwantedRelease(file.name, names));
    if (reasons.every(Boolean)) return reasons[0];
  }
  if (mayDefaultToSpanish(release)) return "spanish";
  const levels = episodes.map(episode => savedLevel(files, title, row.preset, episode, release));
  return levels.includes(null) ? "over" : levels.includes("fallback") ? "fallback" : null;
}

/** The episodes of a pack, as coverage keys, whose files playback can identify. */
export function identifiedCoverage(coverage, files, title) {
  const usable = new Set(airedEpisodes(title, "9999-12-31").filter(episode => identifiedFiles(files ?? [], title, episode).length)
    .map(episode => coverageKey(episode.seasonNumber, episode.episodeNumber)));
  return coverage.filter(key => usable.has(key));
}

export async function titleWithAliases(tvdb, mediaType, tvdbId) {
  const title = await tvdb.getTitle(mediaType, tvdbId);
  const translation = await tvdb.englishTranslation(mediaType, tvdbId).catch(() => null);
  return { ...title, titleAliases: englishTitleAliases(title.name, translation) };
}

async function readAll(build) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await build().range(offset, offset + 499).abortSignal(AbortSignal.timeout(15000));
    if (error) throw new Error(`Could not read saved links (${error.code ?? "unavailable"}).`);
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}
const PICK = "media_type,tvdb_id,scope,hash,coverage,preset,score,observed_at,novi_curated_torrents(title)";

/** Movies with a manual version, and episodes that have one, as "movie:1" and "series:1" -> Set of episode keys. */
async function readManual({ client, serverId, account }, target) {
  const rows = await readAll(() => {
    let query = client.from("novi_saved_media_versions").select("media_type,tvdb_id,season,episode").eq("server_id", serverId).eq("account_scope", account);
    if (target) query = query.eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId);
    return query.order("media_type").order("tvdb_id").order("id");
  });
  const manual = new Map();
  for (const row of rows) {
    const key = targetKey(row.media_type, row.tvdb_id);
    if (!manual.has(key)) manual.set(key, new Set());
    manual.get(key).add(coverageKey(row.season, row.episode));
  }
  return manual;
}
function chosenByHand(manual, row) {
  const keys = manual.get(targetKey(row.media_type, row.tvdb_id));
  return Boolean(keys) && (row.media_type === "movie" || row.coverage.some(key => keys.has(key)));
}

/** Checks every saved automatic link. Reads only. */
export async function auditLinks(connection, { tvdb, torbox, signal, onProgress = () => {} }) {
  const { client, serverId } = connection;
  const [picks, manual] = await Promise.all([
    readAll(() => client.from("novi_curated_torrent_picks").select(PICK).eq("server_id", serverId).order("media_type").order("tvdb_id").order("scope")),
    readManual(connection),
  ]);
  const rows = picks.filter(row => !chosenByHand(manual, row));
  const flagged = [];
  let checked = 0, unchecked = 0;
  for (let start = 0; start < rows.length; start += 40) {
    signal?.throwIfAborted();
    const batch = rows.slice(start, start + 40);
    const cached = await torbox.cachedFiles([...new Set(batch.map(row => row.hash))], true);
    const queue = [...batch];
    await Promise.all(Array.from({ length: 5 }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        try {
          const title = await titleWithAliases(tvdb, row.media_type, row.tvdb_id);
          const release = row.novi_curated_torrents?.title ?? "";
          const problem = linkProblem(row, release, cached.get(row.hash), title);
          if (problem) flagged.push({ mediaType: row.media_type, tvdbId: row.tvdb_id, scope: row.scope, name: title.name, year: title.year, problem, release });
        } catch { unchecked++; }
        checked++;
      }
    }));
    onProgress({ checked, total: rows.length });
  }
  flagged.sort((a, b) => severity(b.problem) - severity(a.problem) || a.name.localeCompare(b.name) || a.scope - b.scope);
  return { flagged, checked, unchecked, manual: picks.length - rows.length };
}

/**
 * Finds a new link for one title and saves it. With `scope`, only that saved
 * link is retried. A title without any link gets its first one. Returns one
 * result per link: replaced, added, kept, busy, manual or changed.
 */
export async function retryTitle(connection, target, deps) {
  const { client, serverId, account } = connection;
  const { tvdb, preset = "balanced", dryRun = false } = deps;
  const { mediaType, tvdbId } = target;
  const [title, manual, allPicks, replaced] = await Promise.all([
    titleWithAliases(tvdb, mediaType, tvdbId), readManual(connection, target),
    readAll(() => client.from("novi_curated_torrent_picks").select(PICK).eq("server_id", serverId).eq("media_type", mediaType).eq("tvdb_id", tvdbId).order("scope")),
    readAll(() => client.from("novi_replaced_curated_torrents").select("hash,coverage").eq("server_id", serverId).eq("media_type", mediaType).eq("tvdb_id", tvdbId).order("hash")),
  ]);
  const base = { mediaType, tvdbId, name: title.name, year: title.year };
  const picks = allPicks.filter(row => target.scope == null || row.scope === target.scope);
  if (!picks.length) {
    if (target.scope != null) return [{ ...base, status: "changed" }];
    if (mediaType === "movie" && manual.size) return [{ ...base, status: "manual" }];
    return [await addFirstLink(connection, title, base, replaced, preset, deps)];
  }
  const results = [];
  for (const row of picks) {
    const release = row.novi_curated_torrents?.title ?? "";
    const result = { ...base, scope: row.scope, previous: release };
    if (chosenByHand(manual, row)) { results.push({ ...result, status: "manual" }); continue; }
    const excluded = new Set([row.hash, ...replaced.filter(item => mediaType === "movie" || item.coverage.some(key => row.coverage.includes(key))).map(item => item.hash)]);
    const files = (await deps.cachedFiles([row.hash], true)).get(row.hash);
    const before = linkProblem(row, release, files, title);
    const wanted = mediaType === "movie" ? title : { ...title, seasons: title.seasons.map(season => ({ ...season,
      episodes: season.episodes.filter(episode => row.coverage.includes(coverageKey(episode.seasonNumber, episode.episodeNumber))) })) };
    const scan = await scanTitle(wanted, { ...scanDeps(deps, excluded), preset: row.preset, ...(mediaType === "series" ? { onlyScope: row.scope } : {}) });
    const pick = scan.selections.find(selection => row.coverage.every(key => selection.coverage.includes(key)));
    const after = pick && linkProblem(row, pick.title, (await deps.cachedFiles([pick.hash], true)).get(pick.hash), title);
    if (!pick || after === "over" || after && severity(after) >= severity(before)) {
      results.push({ ...result, status: busy(scan) ? "busy" : "kept", ...(before ? { problem: before } : {}) });
      continue;
    }
    const size = Math.round(pick.size);
    if (!dryRun) {
      const { error } = await client.rpc("novi_retry_curated_link", {
        p_server: serverId, p_account: account, p_media_type: mediaType, p_tvdb_id: tvdbId, p_hash: row.hash,
        p_expected: { scope: row.scope, preset: row.preset, observed_at: row.observed_at, coverage: row.coverage },
        p_pick: { media_type: mediaType, tvdb_id: tvdbId, scope: row.scope, coverage: row.coverage, hash: pick.hash, magnet: pick.magnet,
          title: pick.title.slice(0, 500), size: Number.isSafeInteger(size) && size > 0 ? size : null, preset: row.preset, score: pick.score, observed_at: today() },
      });
      if (error?.code === "NV003") { results.push({ ...result, status: "manual" }); continue; }
      if (error?.code === "40001") { results.push({ ...result, status: "changed" }); continue; }
      if (error) throw new Error(`Could not save the new link (${error.code ?? "unavailable"}).`);
      await writeChecks(client, serverId, checkRows({ media_type: mediaType, tvdb_id: tvdbId }, row.preset, [{ scope: row.scope, outcome: "linked" }], new Date().toISOString()));
    }
    results.push({ ...result, status: "replaced", release: pick.title, ...(after ? { problem: after } : {}) });
  }
  return results;
}

async function addFirstLink({ client, serverId, account }, title, base, replaced, preset, deps) {
  const excluded = new Set(replaced.map(item => item.hash));
  const scan = await scanTitle(title, { ...scanDeps(deps, excluded), preset });
  if (scan.skipReason === "unreleased") return { ...base, status: "unreleased" };
  const target = { media_type: base.mediaType, tvdb_id: base.tvdbId };
  const rows = publishRows(target, scan, { preset, asOf: today() });
  if (!rows.length) return { ...base, status: busy(scan) ? "busy" : "none" };
  let saved = 0;
  if (!deps.dryRun) {
    for (let start = 0; start < rows.length; start += 20) {
      const { data, error } = await client.rpc("novi_publish_curation_gaps", { p_server: serverId, p_account: account, p_replace_preset: false,
        p_picks: rows.slice(start, start + 20).map(row => ({ ...row, stale: [] })) });
      if (error) throw new Error(`Could not save the new link (${error.code ?? "unavailable"}).`);
      saved += data;
    }
    if (!saved) return { ...base, status: "changed" };
  }
  return { ...base, status: "added", release: rows[0].title, links: rows.length };
}

const today = () => new Date().toISOString().slice(0, 10);
/** With most sources failing, an empty search proves nothing. */
const busy = scan => Boolean(scan.incomplete || !scan.selections.length && scan.providerFailures > 2);
const scanDeps = (deps, excluded) => ({
  asOf: today(), cachedOnly: true, cachedFiles: deps.cachedFiles,
  search: async (query, context) => {
    const response = await deps.search(query, context);
    return { ...response, results: response.results.filter(item => !excluded.has(magnetInfoHash(item.sourceUrl ?? "") ?? "")) };
  },
});

/** Live search and cache checks, paced like a scan. */
export function cleanupDependencies({ tvdb, torbox }) {
  let last = 0;
  return {
    tvdb, torbox,
    search: async (query, context) => {
      await delay(Math.max(0, 1000 - (Date.now() - last)));
      last = Date.now();
      const { searchConfiguredIndexers } = await import("../modules/indexers/search.ts");
      return searchConfiguredIndexers(query, context);
    },
    cachedFiles: async (hashes, files) => {
      if (!hashes.length) return new Map();
      try { return await torbox.cachedFiles(hashes, files); }
      catch (error) {
        if (error.status !== 429) throw error;
        await delay(60_000);
        return torbox.cachedFiles(hashes, files);
      }
    },
  };
}

/** A TheTVDB ID or link written as "367283", "movie:367283" or a thetvdb.com address, or null for a name. */
export function parseTitleReference(value, mediaType = "movie") {
  const text = value.trim();
  const id = /^(?:(movie|series):)?([1-9]\d{0,8})$/i.exec(text);
  if (id) return { mediaType: id[1]?.toLowerCase() ?? mediaType, tvdbId: Number(id[2]), explicit: Boolean(id[1]) };
  const link = /^(?:https?:\/\/)?(?:www\.)?thetvdb\.com\/(?:dereferrer\/)?(movies?|series)\/([a-z0-9-]+)\/?(?:[?#].*)?$/i.exec(text);
  if (!link) return null;
  const type = link[1].toLowerCase() === "series" ? "series" : "movie";
  return /dereferrer/i.test(text) && /^\d+$/.test(link[2]) ? { mediaType: type, tvdbId: Number(link[2]), explicit: true } : { mediaType: type, slug: link[2], explicit: true };
}

/**
 * Turns what someone typed into one catalog title. A name must match exactly one
 * title, or carry a year such as "Smile (2022)", so a retry never guesses.
 */
export async function resolveTitle(tvdb, value, mediaType = "movie") {
  const reference = parseTitleReference(value, mediaType);
  const found = title => ({ mediaType: title.mediaType, tvdbId: title.tvdbId, name: title.name, year: title.year });
  if (reference) {
    // A bare number can also be a film, such as "1917" or "300".
    if (!reference.explicit) {
      const named = (await tvdb.findTitles(value.trim(), 24, mediaType)).filter(item => item.name.trim() === value.trim());
      if (named.length) return { error: `"${value.trim()}" is also a title. Use ${mediaType}:${named[0].tvdbId} for that title, or ${mediaType}:${value.trim()} for the TheTVDB ID.` };
    }
    try {
      const tvdbId = reference.tvdbId ?? await tvdb.titleIdBySlug(reference.mediaType, reference.slug);
      return found(await tvdb.getTitle(reference.mediaType, tvdbId));
    } catch (error) {
      if (error?.status === 404) return { error: `TheTVDB has no ${reference.mediaType === "movie" ? "movie" : "show"} for "${value.trim()}".` };
      throw error;
    }
  }
  const year = /\((\d{4})\)\s*$/.exec(value)?.[1];
  const name = value.replace(/\s*\(\d{4}\)\s*$/, "").trim();
  if (name.length < 2) return { error: "Enter a title, a TheTVDB ID or a TheTVDB link." };
  const core = titleCore(name).join(" ");
  const matches = (await tvdb.findTitles(name, 24, mediaType)).filter(item => titleCore(item.name).join(" ") === core && (!year || item.year === year));
  if (matches.length === 1) return found(matches[0]);
  const choices = matches.slice(0, 4).map(item => `${item.name} (${item.year ?? "year unknown"}) is ${item.mediaType}:${item.tvdbId}`).join(", ");
  return { error: matches.length ? `Several titles match "${value.trim()}". ${choices}.` : `No exact match for "${value.trim()}". Try its TheTVDB ID or link.` };
}

/** One cleanup job at a time, polled by the desktop app. */
export function createCleanupJobs(open, log = () => {}) {
  let job = { kind: null, running: false, done: 0, total: 0, current: null, results: [], error: null };
  let controller = null;
  function start(kind, total, work) {
    if (job.running) return false;
    controller = new AbortController();
    const mine = job = { kind, running: true, done: 0, total, current: null, results: [], summary: null, error: null };
    const { signal } = controller;
    void work(mine, signal).catch(error => { if (!signal.aborted) mine.error = error instanceof Error ? error.message : "The cleanup failed."; })
      .finally(() => { mine.running = false; mine.current = null; });
    return true;
  }
  return {
    state: () => job,
    stop() { controller?.abort(); },
    audit: () => start("audit", 0, async (mine, signal) => {
      const { connection, deps } = await open();
      const { flagged, ...summary } = await auditLinks(connection, { ...deps, signal, onProgress: ({ checked, total }) => Object.assign(mine, { done: checked, total }) });
      Object.assign(mine, { results: flagged, summary });
      log(`Checked ${summary.checked} saved links. ${flagged.length} need attention.`);
    }),
    retry: targets => start("retry", targets.length, async (mine, signal) => {
      const { connection, deps } = await open();
      for (const target of targets) {
        if (signal.aborted) return;
        mine.current = target.name ?? targetKey(target.mediaType, target.tvdbId);
        try { mine.results.push(...await retryTitle(connection, target, deps)); }
        catch (error) { mine.results.push({ ...target, status: "failed", detail: error instanceof Error ? error.message : undefined }); }
        const last = mine.results.at(-1);
        log(describeResult(last));
        mine.done++;
      }
    }),
  };
}

const outcomes = {
  replaced: "New link saved", added: "First link saved", kept: "Nothing better found, current link kept", none: "No cached release found",
  busy: "Search sources were busy, try again later", manual: "Skipped, you saved a version by hand", changed: "The saved link changed, nothing replaced",
  unreleased: "Not released yet", failed: "Failed",
};
export function describeResult(result) {
  const scope = result.mediaType === "series" && result.scope ? ` S${Math.floor(result.scope / 10000)}${result.scope % 10000 ? `E${result.scope % 10000}` : ""}` : "";
  return `${result.name ?? targetKey(result.mediaType, result.tvdbId)}${result.year ? ` (${result.year})` : ""}${scope} · ${outcomes[result.status]}`
    + (result.release ? `: ${result.release}` : "") + (result.problem ? ` [${PROBLEMS[result.problem]}]` : "") + (result.detail ? ` (${result.detail})` : "");
}
