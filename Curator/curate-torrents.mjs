import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseAuthConfiguration } from "../modules/accounts/supabase-config.ts";
import { getIndexerConfigurations } from "../modules/indexers/config.ts";
import { nativeIndexerDefaults } from "../modules/indexers/native.ts";
import { searchConfiguredIndexers } from "../modules/indexers/search.ts";
import { playbackQualityId } from "../modules/profiles/playback-quality.ts";
import { TorBoxClient } from "../modules/torbox/client.ts";
import { TvdbClient } from "../modules/tvdb/client.ts";
import starters from "../modules/playlists/starter-collections.json" with { type: "json" };
import { scanProgress, scanTitle, targetQueue } from "./torrent-curation-scan.mjs";
import { publishRows, resolvePublishServer } from "./torrent-curation-publish.mjs";
import { CACHE_HOURLY_LIMIT, cachePicks, openCacheBudget } from "./torrent-curation-cache.mjs";
import { versionAccountScope } from "../modules/acquisition/version-store.ts";
import { syncFileReferences } from "./torrent-curation-references.mjs";
import { bulkRun } from "./torrent-curation-bulk.mjs";
import { auditLinks, cleanupDependencies, describeResult, PROBLEMS, resolveTitle, retryTitle, titleWithAliases } from "./torrent-curation-cleanup.mjs";
import { startCurationServer } from "./torrent-curation-server.mjs";
import { markSuperseded, recordCuratedAdds, replacedTorrents } from "./torrent-curation-torbox.mjs";
import { checkRows, movieDue, movieSkip, planShow, readChecks, RECHECK_DAYS, SAVED_MODES, settleMovie, trustedLinks, writeChecks } from "./torrent-curation-recheck.mjs";
import { finishPackMisses, readPackMisses } from "./torrent-curation-pack-requests.mjs";
import { airedEpisodes, cachedCoverage, coverageKey, existingCoverage, fillGaps, matchingFiles, readCoverage, targetKey } from "./torrent-curation-coverage.mjs";

const DEFAULT_DB = ".novi/torrent-curation.sqlite";
const skipMessages = {
  manual: "already covered by manually saved links",
  cached: "already covered by saved picks still cached in TorBox",
  mixed: "already covered by manual links and cached picks",
  saved: "already has a saved link",
  recent: "saved link checked recently",
  "not-found": "nothing found at the last check, retrying later",
  unreleased: "movie has not been released",
  "no-aired-episodes": "no aired episodes listed",
  "starter-not-aired": "S1E1 is not listed as aired",
};

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Curation failed.");
  process.exitCode = 1;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean" }, db: { type: "string", default: DEFAULT_DB },
      preset: { type: "string" }, "per-type": { type: "string" }, "max-titles": { type: "string" },
      "top-movies": { type: "string" },
      movies: { type: "string" }, shows: { type: "string" }, "include-playlists": { type: "boolean" }, "pack-misses": { type: "boolean" },
      "saved-titles": { type: "string" }, "recheck-days": { type: "string" },
      "skip-user-playlists": { type: "boolean" }, retry: { type: "boolean" },
      upgrade: { type: "boolean" }, "replace-preset": { type: "boolean" }, "starter-only": { type: "boolean" },
      submit: { type: "boolean" }, limit: { type: "string" },
      target: { type: "string" },
      title: { type: "string", multiple: true }, type: { type: "string" }, flagged: { type: "boolean" }, "dry-run": { type: "boolean" }, json: { type: "boolean" }, hold: { type: "boolean" },
      promote: { type: "string" }, keep: { type: "string" },
      "add-cached": { type: "boolean" }, "queue-uncached": { type: "boolean" },
    },
  });
  const [command] = positionals;
  // Every search leaves from this computer, so hosted cooldowns from Cloudflare's shared addresses do not apply.
  process.env.NOVI_LOCAL_INDEXER_SEARCH = "1";
  if (values.help || !command) {
    console.log("Usage: npm run curate:torrents -- <bulk|scan|report|publish|cache|review|audit|retry|serve> [--db PATH]\n"
      + "Scan options: --target dev|production --preset compact|standard|cinema --per-type 500 --top-movies N --movies N --shows N --starter-only --pack-misses --saved-titles skip|recheck|all --recheck-days 60 --include-playlists --max-titles N --retry --upgrade --skip-user-playlists\n"
      + "Publish options: --target dev|production (required), --replace-preset, --add-cached, --queue-uncached\n"
      + "Cache options: --limit 5 --submit [--target dev|production records added torrents for cleanup]\nReview options: --target dev|production [--promote ID | --keep ID]\n"
      + "Bulk options: --target dev|production (required), --movies N, --shows N, --preset, --saved-titles (default skip), --hold, --db PATH to continue. Scans, checks, publishes and retries, then prints a short summary.\n"
      + "Audit options: --target dev|production (required), --json. Lists saved links that will not play well. Changes nothing.\n"
      + "Retry options: --target dev|production (required), --flagged and/or --title NAME|ID|LINK (repeatable), --type movie|series, --dry-run. Titles with a manually saved version are skipped.\n"
      + "Serve options: --target dev|production (required). Runs the local Saved versions service for the desktop app.");
    return;
  }
  if (positionals.length !== 1 || !["bulk", "scan", "report", "publish", "cache", "review", "audit", "retry", "serve"].includes(command)) throw new Error("Choose bulk, scan, report, publish, cache, review, audit, retry, or serve.");
  if ((values.target !== undefined && !["bulk", "scan", "publish", "review", "serve", "cache", "audit", "retry"].includes(command)) || (command !== "publish" && (values["add-cached"] || values["queue-uncached"]))) {
    throw new Error("--target applies to bulk, scan, publish, review, audit, retry, serve and cache. TorBox transfer options apply to publish.");
  }
  if (command === "review") return reviewPacks(values);
  if (command === "bulk") return runBulk(values);
  if (values.hold) throw new Error("--hold applies to bulk.");
  if (command === "audit" || command === "retry") return cleanUp(command, values);
  if (values.title || values.type || values.flagged || values["dry-run"] || values.json) throw new Error("Cleanup options apply to audit and retry.");
  if (command === "serve") return serveSavedVersions(values.target);
  if (values.promote !== undefined || values.keep !== undefined) throw new Error("Pack decisions apply to review.");
  if (command === "cache") {
    const accountScope = await versionAccountScope();
    if (!accountScope) throw new Error("Set TORBOX_API_KEY before checking the TorBox cache.");
    const limit = integer(values.limit ?? "5", 1, 25);
    const connection = values.target ? await coverageConnection(values.target) : null;
    if (connection && connection.account !== accountScope) throw new Error("Use the TorBox account of the selected Novi target.");
    const budget = values.submit ? await cacheBudget(accountScope) : null;
    const accepted = [];
    try { await cachePicks(values.db, new TorBoxClient(), { submit: values.submit, limit, budget, onAccepted: receipt => accepted.push(receipt) }); }
    finally {
      budget?.close();
      if (connection && accepted.length) {
        const recorded = await recordCuratedAdds(connection.client, connection.serverId, connection.account, accepted);
        console.log(`Recorded ${countLabel(recorded, "added torrent")} for Novi's TorBox cleanup.`);
      } else if (accepted.length) console.log("Pass --target to record added torrents for Novi's TorBox cleanup.");
    }
    return;
  }
  if (command === "publish") {
    if (!["dev", "production"].includes(values.target)) throw new Error("Choose --target dev or --target production.");
    await publish(values.db, values.target, {
      replacePreset: Boolean(values["replace-preset"]), addCached: Boolean(values["add-cached"]), queueUncached: Boolean(values["queue-uncached"]),
    });
    return;
  }
  if (command === "report") {
    const db = new DatabaseSync(values.db, { readOnly: true });
    try {
      const run = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='run'").get().value);
      const targets = db.prepare("SELECT media_type AS mediaType, tvdb_id AS tvdbId, status, result FROM targets ORDER BY position").all()
        .map(({ result, ...row }) => ({ ...row, result: result ? JSON.parse(result) : null }));
      const summary = { ...run };
      delete summary.account;
      console.log(JSON.stringify({ ...summary, targets }, null, 2));
    } finally { db.close(); }
    return;
  }

  const preset = playbackQualityId(values.preset === "standard" ? "balanced" : values.preset ?? "balanced");
  if (!preset) throw new Error("Choose compact, standard, or cinema.");
  const perType = integer(values["per-type"] ?? "500", 0, 5000);
  const topMovies = values["top-movies"] === undefined ? null : integer(values["top-movies"], 1, 5000);
  const customCounts = values.movies !== undefined || values.shows !== undefined;
  if (values["pack-misses"] && (!values.target || values["starter-only"] || topMovies !== null)) {
    throw new Error("--pack-misses needs --target and cannot be combined with --starter-only or --top-movies.");
  }
  if (customCounts && (topMovies !== null || values["per-type"] !== undefined || values.upgrade)) throw new Error("Use --movies and --shows separately from other queue options.");
  const counts = customCounts ? { movies: integer(values.movies ?? "0", 0, 5000), shows: integer(values.shows ?? "0", 0, 5000) } : null;
  if (counts && !counts.movies && !counts.shows) throw new Error("Choose at least one movie or TV show.");
  if (topMovies !== null && (values["per-type"] !== undefined || values.upgrade)) throw new Error("--top-movies cannot be combined with --per-type or --upgrade.");
  if ((values["saved-titles"] !== undefined || values["recheck-days"] !== undefined) && !values.target) throw new Error("--saved-titles and --recheck-days need --target.");
  if (values["saved-titles"] !== undefined && !SAVED_MODES.includes(values["saved-titles"])) throw new Error("Choose --saved-titles skip, recheck or all.");
  const recheckDays = integer(values["recheck-days"] ?? String(RECHECK_DAYS), 1, 365);
  const maxTitles = integer(values["max-titles"] ?? "1000000", 1, 1000000);
  const tvdb = new TvdbClient();
  const torbox = process.env.TORBOX_API_KEY?.trim() ? new TorBoxClient() : null;
  const { url, secretKey } = getSupabaseAuthConfiguration();
  const connection = values.target ? await coverageConnection(values.target) : null;
  const configured = getIndexerConfigurations().filter(provider => provider.protocol === "torznab");
  const native = nativeIndexerDefaults.filter(provider => provider.id !== "audiobookbay");
  await mkdir(dirname(values.db), { recursive: true });
  const db = new DatabaseSync(values.db);
  try {
    db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
      + "CREATE TABLE IF NOT EXISTS targets (position INTEGER PRIMARY KEY, media_type TEXT NOT NULL, tvdb_id INTEGER NOT NULL,"
      + " status TEXT NOT NULL DEFAULT 'pending', result TEXT, title_name TEXT);");
    if (!db.prepare("PRAGMA table_info(targets)").all().some(column => column.name === "title_name")) {
      db.exec("ALTER TABLE targets ADD COLUMN title_name TEXT");
    }
    const existing = db.prepare("SELECT value FROM settings WHERE key='run'").get();
    if (existing && topMovies !== null && JSON.parse(existing.value).topMovies !== topMovies) {
      throw new Error("Use a new database to start a different top-movies scan.");
    }
    if (existing && counts) {
      const saved = JSON.parse(existing.value);
      if (saved.counts?.movies !== counts.movies || saved.counts?.shows !== counts.shows
        || Boolean(saved.includePlaylists) !== Boolean(values["include-playlists"])) throw new Error("Use a new database to change the scan queue.");
    }
    if (values.upgrade && !existing) throw new Error("Run an initial scan before upgrading.");
    const run = existing ? JSON.parse(existing.value) : { preset, asOf: new Date().toISOString().slice(0, 10),
      ...(connection ? { savedTitles: values["saved-titles"] ?? "recheck", recheckDays } : {}),
      ...(connection ? { serverId: connection.serverId, account: connection.account, quotas: {
        movie: topMovies ?? counts?.movies ?? perType, series: topMovies === null ? counts?.shows ?? perType : 0,
      } } : {}), ...(values["starter-only"] ? { starterOnly: true } : {}),
      ...(values["pack-misses"] ? { packMisses: true } : {}),
      ...(topMovies !== null ? { topMovies } : {}), ...(counts ? { counts, includePlaylists: Boolean(values["include-playlists"]) } : {}) };
    if (existing && values.preset && preset !== run.preset) throw new Error("Use a new database to change the preset.");
    if (run.serverId && (connection?.serverId !== run.serverId || connection.account !== run.account)) throw new Error("Resume using the original Novi target and TorBox account.");
    if (existing && values["starter-only"] && !run.starterOnly) throw new Error("Use a new database for a starter-only scan.");
    if (existing && values["saved-titles"] !== undefined && values["saved-titles"] !== (run.savedTitles ?? "recheck")) throw new Error("Use a new database to change how saved titles are handled.");
    if (existing && values["pack-misses"] && !run.packMisses) throw new Error("Use a new database to retry hosted pack misses.");
    if (!existing) {
      const includePlaylists = topMovies === null && (!counts || values["include-playlists"]);
      const playlists = !includePlaylists || values["skip-user-playlists"] ? [] : await playlistTitles(url, secretKey);
      const movieTitles = connection ? [] : await popular(tvdb, "movie", topMovies ?? counts?.movies ?? perType, run.asOf);
      const seriesTitles = connection || topMovies !== null ? [] : await popular(tvdb, "series", counts?.shows ?? perType, run.asOf);
      const starterTitles = includePlaylists ? starters.flatMap(playlist => playlist.items) : [];
      const premieres = run.starterOnly && run.quotas?.series ? await tvdb.recentSeriesTitles(0, run.asOf.slice(0, 4)) : [];
      // Seasons hosted Novi could not find a pack for go first.
      const misses = run.packMisses && run.quotas?.series ? await readPackMisses(connection.client, run.serverId, run.account, run.preset) : [];
      if (run.packMisses) logActivity(`Hosted pack misses: ${countLabel(new Set(misses.map(miss => miss.tvdb_id)).size, "show")}, ${countLabel(misses.length, "season")}.`);
      const queue = targetQueue([...misses.map(miss => ({ tvdbId: miss.tvdb_id, mediaType: "series" })), ...premieres.filter(title => !title.releaseDate || title.releaseDate <= run.asOf), ...playlists, ...starterTitles, ...movieTitles, ...seriesTitles])
        .filter(target => !run.quotas || run.quotas[target.mediaType] > 0);
      const insert = db.prepare("INSERT INTO targets(position, media_type, tvdb_id, title_name) VALUES (?, ?, ?, ?)");
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("INSERT INTO settings VALUES ('run', ?)").run(JSON.stringify(run));
        if (run.packMisses) db.prepare("INSERT INTO settings VALUES ('pack-misses', ?)").run(JSON.stringify(misses));
        queue.forEach(({ mediaType, tvdbId, name }, index) => insert.run(index, mediaType, tvdbId, name ?? null));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }

    if (values.upgrade) {
      run.scanThrough = new Date().toISOString().slice(0, 10);
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("UPDATE settings SET value=? WHERE key='run'").run(JSON.stringify(run));
        db.exec("UPDATE targets SET status='pending' WHERE media_type='series'; COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    const save = db.prepare("UPDATE targets SET status=?, result=? WHERE position=?");
    const rememberName = db.prepare("UPDATE targets SET title_name=? WHERE position=?");
    let lastSearch = 0;
    const search = async (query, context) => {
      await delay(Math.max(0, 1000 - (Date.now() - lastSearch)));
      lastSearch = Date.now();
      return searchConfiguredIndexers(query, context, [configured, native]);
    };
    const cachedFiles = async (hashes, files) => {
      if (!torbox || !hashes.length) return new Map();
      try { return await torbox.cachedFiles(hashes, files); }
      catch (error) {
        if (error.status !== 429) throw error;
        await delay(60_000);
        return torbox.cachedFiles(hashes, files);
      }
    };
    const collections = new Map();
    async function findCollections(title) {
      const lists = (await tvdb.movieCollections(title.tvdbId)).filter(list => list.isOfficial);
      const results = [];
      for (const { id, name } of lists) {
        if (!collections.has(id)) {
          const members = [];
          for (const memberId of await tvdb.movieCollectionIds(id)) members.push(await tvdb.getTitle("movie", memberId));
          collections.set(id, { name, members });
        }
        results.push(collections.get(id));
      }
      return results;
    }
    const rows = db.prepare("SELECT * FROM targets WHERE status='pending' OR (? AND status IN ('partial','failed')) ORDER BY position").all(Number(Boolean(values.retry)));
    const attempted = new Map(db.prepare("SELECT media_type, count(*) AS count FROM targets WHERE status IN ('done','partial','failed') GROUP BY media_type").all().map(row => [row.media_type, row.count]));
    const statuses = Object.fromEntries(db.prepare("SELECT status, count(*) AS count FROM targets GROUP BY status").all().map(row => [row.status, row.count]));
    const progress = scanProgress({ statuses, quotas: run.quotas, retries: rows.filter(row => row.status !== "pending").length, maxTitles });
    let processed = 0;
    let skipped = 0;
    let batch = [];
    let saved = new Map();
    let cached = new Map();
    let checks = new Map();
    const mode = run.savedTitles ?? "recheck";
    const days = run.recheckDays ?? RECHECK_DAYS;
    const missShows = new Set(run.packMisses ? JSON.parse(db.prepare("SELECT value FROM settings WHERE key='pack-misses'").get()?.value ?? "[]").map(miss => miss.tvdb_id) : []);
    for await (const row of scanQueue(db, tvdb, run, rows, attempted)) {
      if (processed >= maxTitles) break;
      if (row.status === "pending" && run.quotas && (attempted.get(row.media_type) ?? 0) >= run.quotas[row.media_type]) continue;
      const label = targetKey(row.media_type, row.tvdb_id);
      let name = activityName(row.title_name) || label;
      const started = performance.now();
      showCurrent(`${progress.label()} · Checking ${name}`);
      logActivity(`Started ${name}`);
      if (connection && !batch.includes(row.position)) {
        const targets = [row, ...db.prepare("SELECT * FROM targets WHERE position > ? AND status='pending' ORDER BY position LIMIT 24").all(row.position)];
        saved = await readCoverage(connection.client, connection.serverId, connection.account, targets);
        cached = await cachedCoverage(saved, run.preset, cachedFiles);
        checks = await readChecks(connection.client, connection.serverId, targets, run.preset);
        batch = targets.map(target => target.position);
      }
      try {
        const existing = saved.get(label);
        const movie = row.media_type === "movie";
        const recheck = { saved: existing, checks: checks.get(label), cached, preset: run.preset, mode, days, retry: row.status !== "pending" };
        const quickSkip = movie && existing ? movieSkip(recheck) : null;
        if (quickSkip) {
          save.run("covered", JSON.stringify({ selections: [], missing: 0, providerFailures: 0, skipReason: quickSkip }), row.position);
          logActivity(`${name} · Skipped (${skipMessages[quickSkip]})`);
          skipped++;
          progress.advance({ skipped: true });
          if (row.status !== "pending") attempted.set(row.media_type, attempted.get(row.media_type) - 1);
          continue;
        }
        const title = row.media_type === "movie" && existing?.manual.length
          ? { name, mediaType: "movie" } : await titleWithAliases(tvdb, row.media_type, row.tvdb_id);
        name = activityName(title.name) || name;
        if (name !== label && name !== row.title_name) rememberName.run(name, row.position);
        const asOf = run.scanThrough ?? run.asOf;
        let coverage = existing && { ...existingCoverage(title, asOf, run.preset, existing, cached, movie ? undefined : trustedLinks(recheck)), saved: existing };
        if (coverage && !movie) coverage = { ...planShow(title, asOf, coverage, { checks: recheck.checks, mode, days,
          force: recheck.retry || missShows.has(row.tvdb_id) || Boolean(run.scanThrough) }), saved: existing };
        const link = movie && !existing?.manual.length ? existing?.automatic.find(entry => entry.preset === run.preset && cached.has(entry.hash)) : undefined;
        const passing = Boolean(link && coverage.covered.has(0));
        if (passing && movieDue(recheck)) coverage.covered.delete(0);
        let searching = false;
        const markSearch = () => {
          if (searching) return;
          searching = true;
          showCurrent(`${progress.label()} · Searching ${name}`);
          if (!row.title_name) logActivity(`Searching ${name}`);
        };
        const scannedAt = new Date().toISOString();
        let result = { ...await scanTitle(title, {
          ...run, asOf, cachedFiles, savedCoverage: coverage,
          search: (...args) => { markSearch(); return search(...args); },
          findCollections: item => { markSearch(); return findCollections(item); },
        }), asOf, scannedAt };
        if (result.skipReason) {
          const reviews = row.result ? JSON.parse(row.result).reviews : undefined;
          save.run("covered", JSON.stringify({ ...result, reviews }), row.position);
          logActivity(`${name} · Skipped (${skipMessages[result.skipReason]})`);
          skipped++;
          progress.advance({ skipped: true });
          if (row.status !== "pending") attempted.set(row.media_type, attempted.get(row.media_type) - 1);
          continue;
        }
        if (link) result = settleMovie(result, link, passing);
        if (connection) {
          // A new link is dated when it is published, so an unpublished scan never hides a title.
          const packScopes = run.starterOnly ? [] : (coverage?.packScopes ?? []);
          const linked = movie ? result.kept : coverage.covered.size;
          const outcome = result.incomplete ? "incomplete" : result.selections.length || linked ? "linked" : "nothing";
          const searched = movie ? [{ scope: 0, outcome: result.selections.length ? "linked" : outcome }] : packScopes.map(scope => ({ scope, outcome }));
          const missed = (result.notFound ?? []).map(scope => ({ scope, outcome: result.incomplete ? "incomplete" : "nothing" }));
          if (result.selections.length) result.checks = searched;
          await writeChecks(connection.client, connection.serverId, checkRows(row, run.preset, [...(result.selections.length ? [] : searched), ...missed], scannedAt));
        }
        const status = result.missing || result.incomplete ? "partial" : "done";
        save.run(status, JSON.stringify(result), row.position);
        const picks = result.selections.length;
        const cachedPicks = result.selections.filter(pick => pick.cached).length;
        const detail = [
          picks && (cachedPicks === picks ? "cached in TorBox" : `${cachedPicks} cached in TorBox`),
          row.media_type === "series" && result.missing && countLabel(result.missing, "episode", " missing"),
          result.providerFailures && countLabel(result.providerFailures, "provider error"),
        ].filter(Boolean);
        const outcome = picks ? `Found ${countLabel(picks, "pick")}` : result.missing ? "No pick found" : "Kept the current link";
        logActivity(`${name} (${label}) · ${outcome} in ${elapsed(started)}${detail.length ? ` (${detail.join(", ")})` : ""}`);
      } catch (error) {
        save.run("failed", row.result ?? null, row.position);
        logActivity(`${name} (${label}) · Failed after ${elapsed(started)} (${error.code || error.name || "error"})`);
      }
      processed++;
      progress.advance();
      if (row.status === "pending") attempted.set(row.media_type, (attempted.get(row.media_type) ?? 0) + 1);
    }
    logActivity(`Searched or attempted ${countLabel(processed, "title")}. Skipped ${countLabel(skipped, "title")}.`);
  } finally { showCurrent(null); db.close(); }
}

function activityName(name) {
  return String(name ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim();
}

function countLabel(count, noun, suffix = "") {
  return `${count} ${noun}${count === 1 ? "" : "s"}${suffix}`;
}

function logActivity(message) {
  const time = new Date().toLocaleTimeString("en-GB", { hour12: false });
  console.log(`[${time}] ${message}`);
}

function showCurrent(message) {
  if (process.env.NOVI_CURATION_DESKTOP === "1") console.log(`NOVI_SCAN ${JSON.stringify(message)}`);
}

function elapsed(started) {
  const seconds = Math.round((performance.now() - started) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

async function* scanQueue(db, tvdb, run, rows, attempted) {
  yield* rows;
  if (!run.quotas) return;
  const existing = new Set(db.prepare("SELECT media_type,tvdb_id FROM targets").all().map(row => targetKey(row.media_type, row.tvdb_id)));
  let position = db.prepare("SELECT coalesce(max(position), -1) + 1 AS next FROM targets").get().next;
  const insert = db.prepare("INSERT INTO targets(position, media_type, tvdb_id, title_name) VALUES (?, ?, ?, ?)");
  const save = db.prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  for (const media_type of ["movie", "series"]) {
    const pageKey = `page:${media_type}`;
    const first = Number(db.prepare("SELECT value FROM settings WHERE key=?").get(pageKey)?.value ?? 0);
    for (let page = first; page < 100 && (attempted.get(media_type) ?? 0) < run.quotas[media_type]; page++) {
      const catalog = await tvdb.popularTitles(media_type, page);
      if (!catalog.length) { save.run(pageKey, "100"); break; }
      const pending = [];
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const title of catalog) {
          const key = targetKey(media_type, title.tvdbId);
          if (existing.has(key) || (title.releaseDate && title.releaseDate > run.asOf)) continue;
          existing.add(key);
          insert.run(position, media_type, title.tvdbId, title.name ?? null);
          pending.push({ position: position++, media_type, tvdb_id: title.tvdbId, title_name: title.name, status: "pending" });
        }
        save.run(pageKey, String(page + 1));
        db.exec("COMMIT");
      } catch (error) { db.exec("ROLLBACK"); throw error; }
      yield* pending;
    }
  }
}

async function cacheBudget(accountScope) {
  const path = process.env.NOVI_CURATION_CACHE_BUDGET_PATH || fileURLToPath(new URL("../.novi/torbox-cache-budget.sqlite", import.meta.url));
  await mkdir(dirname(path), { recursive: true });
  return openCacheBudget(path, accountScope);
}

async function coverageConnection(target) {
  const { url, secretKey } = getSupabaseAuthConfiguration();
  if (!url || !secretKey) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY to check saved coverage.");
  const account = await versionAccountScope();
  if (!account) throw new Error("Set TORBOX_API_KEY to check saved coverage for the target account.");
  let previewProfile;
  const profilePath = process.env.NOVI_CURATION_PROFILE_PATH || new URL("../.novi/cloud-shared-preview-secrets.json", import.meta.url);
  try { previewProfile = JSON.parse(await readFile(profilePath, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw new Error("The local preview profile could not be read."); }
  const serverId = resolvePublishServer(target, url, process.env, previewProfile);
  const client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { client, serverId, account };
}

/** Scan, check, publish and tidy up in one go. See torrent-curation-bulk.mjs. */
async function runBulk(values) {
  if (!["dev", "production"].includes(values.target)) throw new Error("Choose --target dev or --target production.");
  if (values.movies === undefined && values.shows === undefined) throw new Error("Choose --movies and/or --shows.");
  const allowed = new Set(["db", "target", "movies", "shows", "preset", "saved-titles", "recheck-days", "hold"]);
  const extra = Object.keys(values).find(name => !allowed.has(name));
  if (extra) throw new Error(`--${extra} does not apply to bulk.`);
  const connection = await coverageConnection(values.target);
  process.env.NOVI_SERVER_ID = connection.serverId;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  const path = values.db === DEFAULT_DB ? fileURLToPath(new URL(`../.novi/bulk/${values.target}-${stamp}.sqlite`, import.meta.url)) : values.db;
  const scanArgs = ["--movies", values.movies ?? "0", "--shows", values.shows ?? "0", "--saved-titles", values["saved-titles"] ?? "skip",
    ...(values.preset ? ["--preset", values.preset] : []), ...(values["recheck-days"] ? ["--recheck-days", values["recheck-days"]] : [])];
  await bulkRun({ connection, target: values.target, path, scanArgs, hold: Boolean(values.hold), deps: cleanupDependencies({ tvdb: new TvdbClient(), torbox: new TorBoxClient() }) });
}

/** Checks saved links, or replaces the flagged and named ones. Clear replacements are saved straight away. */
async function cleanUp(command, values) {
  if (!["dev", "production"].includes(values.target)) throw new Error("Choose --target dev or --target production.");
  if (values.type && !["movie", "series"].includes(values.type)) throw new Error("Choose --type movie or --type series.");
  if (command === "audit" && (values.title || values.flagged || values["dry-run"] || values.type)) throw new Error("audit takes only --target and --json.");
  if (command === "retry" && !values.title && !values.flagged) throw new Error("Choose titles with --title, or use --flagged.");
  const connection = await coverageConnection(values.target);
  process.env.NOVI_SERVER_ID = connection.serverId;
  const deps = cleanupDependencies({ tvdb: new TvdbClient(), torbox: new TorBoxClient() });
  const targets = [];
  for (const value of values.title ?? []) {
    const title = await resolveTitle(deps.tvdb, value, values.type ?? "movie");
    if (title.error) throw new Error(title.error);
    targets.push(title);
  }
  if (command === "audit" || values.flagged) {
    const { flagged, checked, unchecked, manual } = await auditLinks(connection, { ...deps, onProgress: ({ checked, total }) => showCurrent(`Checking saved links ${checked}/${total}`) });
    showCurrent(null);
    if (command === "audit" && values.json) return console.log(JSON.stringify({ flagged, checked, unchecked, manual }, null, 2));
    for (const link of flagged) console.log(`${link.name} (${link.year ?? "year unknown"}) ${link.mediaType}:${link.tvdbId} · ${PROBLEMS[link.problem]} · ${link.release}`);
    console.log(`Checked ${countLabel(checked, "saved link")}. ${flagged.length} flagged, ${unchecked} could not be checked, ${manual} skipped because you saved a version by hand.`);
    if (command === "audit") return;
    const named = new Set(targets.map(target => targetKey(target.mediaType, target.tvdbId)));
    targets.push(...flagged.filter(link => !named.has(targetKey(link.mediaType, link.tvdbId))));
  }
  const totals = {};
  for (const [index, target] of targets.entries()) {
    showCurrent(`${index + 1}/${targets.length} · Searching ${target.name}`);
    let results;
    try { results = await retryTitle(connection, target, { ...deps, dryRun: Boolean(values["dry-run"]) }); }
    catch (error) { results = [{ ...target, status: "failed", detail: error instanceof Error ? error.message : undefined }]; process.exitCode = 1; }
    for (const result of results) {
      totals[result.status] = (totals[result.status] ?? 0) + 1;
      logActivity(describeResult(result));
    }
  }
  showCurrent(null);
  console.log(`${values["dry-run"] ? "Dry run, nothing saved. " : ""}${Object.entries(totals).map(([status, count]) => `${count} ${status}`).join(", ") || "Nothing to retry"}.`);
}

async function serveSavedVersions(target) {
  if (!["dev", "production"].includes(target)) throw new Error("Choose --target dev or --target production.");
  if (!process.env.TVDB_API_KEY?.trim()) throw new Error("Set TVDB_API_KEY to find titles for Saved versions.");
  const connection = await coverageConnection(target);
  const { serverId } = connection;
  // Saved versions read and write the selected Novi target. Searches use this
  // computer's indexer configuration and connection, not the hosted cooldowns.
  process.env.NOVI_SERVER_ID = serverId;
  const { server, port, token } = await startCurationServer({ connection });
  console.log("NOVI_SERVE " + JSON.stringify({ port, token }));
  console.error(`Saved versions are connected to ${target} (${serverId}). Searches run from this computer.`);
  // The desktop app closes standard input when it stops this service.
  await new Promise(resolve => { process.stdin.once("end", resolve).once("close", resolve).resume(); });
  server.closeAllConnections();
  server.close();
}

function assertRunTarget(run, { serverId, account }) {
  if (run.serverId && (run.serverId !== serverId || run.account !== account)) throw new Error("Use the original Novi target and TorBox account for this scan.");
}

async function reviewPacks(values) {
  if (values.promote !== undefined && values.keep !== undefined) throw new Error("Choose one pack decision.");
  const { target } = values;
  const connection = await coverageConnection(target);
  const { client, serverId, account } = connection;
  const db = new DatabaseSync(values.db);
  try {
    const run = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='run'").get().value);
    assertRunTarget(run, connection);
    const rows = db.prepare("SELECT tvdb_id, result FROM targets WHERE media_type='series' AND status IN ('done','partial','covered') AND result IS NOT NULL ORDER BY position").all();
    const decisions = db.prepare("SELECT value FROM settings WHERE key=?");
    const packs = rows.flatMap(row => (JSON.parse(row.result).reviews ?? []).map(pack => ({ ...pack, id: row.tvdb_id })))
      .filter(pack => !decisions.get(`review:${target}:${pack.id}:${pack.hash}`));
    if (values.promote !== undefined || values.keep !== undefined) {
      const id = integer(values.promote ?? values.keep, 1, 2147483647);
      const pack = packs.find(row => row.id === id);
      if (!pack) throw new Error("That pack is no longer awaiting review.");
      if (values.promote !== undefined) {
        const saved = (await readCoverage(client, serverId, account, [{ media_type: "series", tvdb_id: id }])).get(targetKey("series", id));
        if (saved.preference?.default_source_hash !== pack.defaultHash) throw new Error("The manual default changed. Run a fresh scan before promoting this pack.");
        const torbox = new TorBoxClient();
        const title = await new TvdbClient().getTitle("series", id);
        const expected = new Map(pack.coverage.map(row => [coverageKey(row.season, row.episode), row]));
        if (saved.manual.some(row => row.hash === pack.defaultHash && row.edition === saved.preference.edition
          && !expected.has(coverageKey(row.season, row.episode)))) throw new Error("The manual coverage changed. Run a fresh scan before promoting this pack.");
        const episodes = airedEpisodes(title, new Date().toISOString().slice(0, 10)).filter(episode => expected.has(coverageKey(episode.seasonNumber, episode.episodeNumber)));
        const verify = files => episodes.length === expected.size && episodes.every(episode => {
          const matches = matchingFiles(files, title, run.preset, episode, pack.pack, true);
          const file = expected.get(coverageKey(episode.seasonNumber, episode.episodeNumber));
          return matches.length === 1 && matches[0].name === file.file && matches[0].size === file.size;
        });
        let download = (await torbox.listDownloads()).find(row => row.hash === pack.hash && row.ready);
        if (!download) {
          if (!verify((await torbox.cachedFiles([pack.hash])).get(pack.hash) ?? [])) throw new Error("The reviewed files are no longer verifiably cached. Run a fresh scan.");
          const job = await torbox.createTorrent(pack.magnet, true);
          await recordCuratedAdds(client, serverId, account, [{ id: Number(job.jobId), hash: pack.hash }]);
          download = await torbox.getDownload(Number(job.jobId));
        }
        if (!download?.ready || download.hash !== pack.hash) throw new Error("TorBox is preparing the cached pack. Retry promotion when it is ready.");
        const files = download.files.filter(file => file.streamable);
        if (!verify(files)) throw new Error("The reviewed TorBox files changed. Run a fresh scan.");
        const versions = episodes.map(episode => {
          const [file] = matchingFiles(files, title, run.preset, episode, pack.pack, true);
          return { media_type: "series", tvdb_id: id, season: episode.seasonNumber, episode: episode.episodeNumber,
            edition: saved.preference.edition, label: `${episode.name || "Episode"}`.slice(0, 120), file_path: file.name,
            file_size: file.size, torrent_id: download.id, file_id: file.id };
        });
        const { data, error } = await client.rpc("novi_promote_curation_pack", { p_server: serverId, p_account: account,
          p_tvdb_id: id, p_previous: pack.defaultHash, p_source: { hash: pack.hash, magnet: pack.magnet, title: pack.pack.slice(0, 500),
            size: Number.isSafeInteger(pack.size) && pack.size > 0 ? pack.size : null }, p_versions: versions });
        if (error?.code === "40001") throw new Error("The manual coverage changed. Run a fresh scan before promoting this pack.");
        if (error) throw new Error(`Could not promote this pack (${error.code ?? "unavailable"}).`);
        console.log(`Promoted ${pack.title} with ${data} verified episodes. The previous pack is still saved.`);
      } else console.log(`Kept the existing manual default for ${pack.title}.`);
      db.prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .run(`review:${target}:${id}:${pack.hash}`, values.promote !== undefined ? "promoted" : "kept");
    }
    const items = packs.filter(pack => !decisions.get(`review:${target}:${pack.id}:${pack.hash}`)).map(pack => ({ id: pack.id, title: pack.title,
      pack: pack.pack, currentPack: pack.currentPack, current: pack.current, gaps: pack.gaps, total: pack.total, missing: pack.missing,
      seasons: seasonCounts(pack.coverage), currentSeasons: pack.currentSeasons,
      example: pack.coverage[0]?.file?.split(/[\\/]/).at(-1), currentExample: pack.currentExample }));
    console.log(`NOVI_REVIEW ${JSON.stringify({ target, items })}`);
  } finally { db.close(); }
}

function seasonCounts(episodes) {
  const counts = Map.groupBy(episodes, episode => episode.season);
  return [...counts].sort(([a], [b]) => a - b).map(([season, entries]) => `S${season} (${entries.length})`).join(", ");
}

async function publish(path, target, { replacePreset, addCached, queueUncached }) {
  const connection = await coverageConnection(target);
  const { client, serverId, account: accountScope } = connection;
  console.log("Publishing to " + target + " (" + serverId + ").");
  const db = new DatabaseSync(path, { readOnly: true });
  let rows, skipped, starterOnly, checked = [], misses = [], scanned = new Map();
  try {
    db.exec("BEGIN");
    const run = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='run'").get().value);
    assertRunTarget(run, connection);
    if (run.packMisses) {
      misses = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='pack-misses'").get()?.value ?? "[]");
      scanned = new Map(db.prepare("SELECT tvdb_id, status, result FROM targets WHERE media_type='series'").all().map(row => [row.tvdb_id, row]));
    }
    const targets = db.prepare("SELECT * FROM targets WHERE status IN ('done','partial') AND result IS NOT NULL ORDER BY position").all();
    starterOnly = run.starterOnly;
    skipped = 0;
    checked = targets.flatMap(target => {
      const { checks = [], scannedAt } = JSON.parse(target.result);
      return checkRows(target, run.preset, checks, scannedAt);
    });
    rows = targets.flatMap(target => {
      const result = JSON.parse(target.result);
      skipped += target.media_type === "series" ? result.selections.filter(pick => !pick.coverage?.length).length : 0;
      return publishRows(target, result, run);
    });
  } finally { db.close(); }
  const torbox = new TorBoxClient();
  const tvdb = new TvdbClient();
  let changed = 0;
  const proposedHashes = new Set();
  const replacements = [];
  for (let offset = 0; offset < rows.length; offset += 50) {
    const batch = rows.slice(offset, offset + 50);
    const saved = await readCoverage(client, serverId, accountScope, batch);
    const cached = await cachedCoverage(saved, batch[0].preset, (hashes, files) => torbox.cachedFiles(hashes, files));
    const starterHashes = starterOnly ? batch.filter(row => row.media_type === "series").map(row => row.hash) : [];
    const starterFiles = starterHashes.length ? await torbox.cachedFiles(starterHashes) : new Map();
    const proposals = [];
    for (const row of batch) {
      const current = saved.get(targetKey(row.media_type, row.tvdb_id));
      if (row.media_type === "movie" && current.manual.length) continue;
      const verifyStarter = starterOnly && row.media_type === "series";
      if (!verifyStarter && !current.automatic.length && !current.manual.length) { proposals.push(row); continue; }
      const title = await titleWithAliases(tvdb, row.media_type, row.tvdb_id);
      const today = new Date().toISOString().slice(0, 10);
      const coverage = verifyStarter ? airedEpisodes(title, today).filter(episode => row.coverage.includes(coverageKey(episode.seasonNumber, episode.episodeNumber))
        && matchingFiles(starterFiles.get(row.hash) ?? [], title, row.preset, episode, row.title, row.scope === 0).length === 1)
        .map(episode => coverageKey(episode.seasonNumber, episode.episodeNumber)) : row.coverage;
      if (verifyStarter && !coverage.includes(10001)) continue;
      proposals.push(...fillGaps({ ...row, coverage }, current, existingCoverage(title, today, row.preset, current, cached), replacePreset));
    }
    for (let start = 0; start < proposals.length; start += 20) {
      const picks = proposals.slice(start, start + 20).map(({ replaces, recheck, ...pick }) => {
        void recheck; // Only steers fillGaps.
        if (replaces) replacements.push({ pack: pick.hash, replaced: replaces, coverage: pick.coverage, tvdb_id: pick.tvdb_id });
        return pick;
      });
      const { data, error } = await client.rpc("novi_publish_curation_gaps", {
        p_server: serverId, p_account: accountScope, p_picks: picks, p_replace_preset: replacePreset,
      });
      if (error) throw new Error("Publish stopped after " + offset + " rows (" + error.code + "). Re-run to resume safely.");
      changed += data;
      for (const pick of picks) proposedHashes.add(pick.hash);
    }
  }
  await writeChecks(client, serverId, checked);
  console.log("Server " + serverId + ": " + changed + " changes across " + rows.length + " proposed picks.");
  if (skipped) console.log("Skipped " + skipped + " legacy TV picks. Run scan --upgrade to record their episode coverage.");
  if (accountScope) {
    const accepted = [];
    const transfer = addCached || queueUncached ? async (activePicks, accountDownloads, onAccepted) => {
      const allowedHashes = new Set(activePicks.map(row => row.hash).filter(hash => proposedHashes.has(hash)));
      const budget = queueUncached ? await cacheBudget(accountScope) : null;
      try {
        await cachePicks(path, torbox, { submit: true, limit: CACHE_HOURLY_LIMIT, budget,
          addCached, queueUncached, allowedHashes, accountDownloads, onAccepted: receipt => { accepted.push(receipt); onAccepted(receipt); } });
      } finally { budget?.close(); }
    } : undefined;
    const count = await syncFileReferences(client, serverId, torbox, tvdb, transfer);
    console.log(count + " verified TorBox file references eligible for backfill.");
    if (accepted.length) {
      const recorded = await recordCuratedAdds(client, serverId, accountScope, accepted);
      console.log(`Recorded ${countLabel(recorded, "added torrent")} for Novi's TorBox cleanup.`);
    }
    if (replacements.length) {
      const ids = [...new Set(replacements.map(item => item.tvdb_id))];
      const active = new Set();
      for (let start = 0; start < ids.length; start += 200) {
        const { data, error } = await client.from("novi_curated_torrent_picks").select("hash").eq("server_id", serverId)
          .eq("media_type", "series").in("tvdb_id", ids.slice(start, start + 200));
        if (error) throw new Error(`Could not read published picks (${error.code ?? "unavailable"}).`);
        for (const row of data) active.add(row.hash.toLowerCase());
      }
      // Only packs that were actually published replace anything.
      const published = replacements.filter(item => active.has(item.pack));
      const superseded = replacedTorrents(published, await torbox.listDownloads(), active);
      const marked = superseded.length ? await markSuperseded(client, serverId, accountScope, superseded) : 0;
      console.log(`${countLabel(published.length, "pack")} replaced single-episode or partial links. `
        + `${countLabel(marked, "TorBox download")} marked for the next Remove unused TorBox downloads run.`);
    }
  }
  if (misses.length) {
    const recorded = await finishPackMisses(client, serverId, accountScope, misses, scanned);
    console.log(`Recorded ${countLabel(recorded, "hosted pack request")} as searched from this computer.`);
  }
}

async function popular(tvdb, mediaType, count, asOf) {
  const results = new Map();
  for (let page = 0; page < 100 && results.size < count; page++) {
    const titles = await tvdb.popularTitles(mediaType, page);
    if (!titles.length) break;
    for (const title of titles) {
      if (!title.releaseDate || title.releaseDate <= asOf) results.set(title.tvdbId, title);
    }
  }
  return [...results.values()].slice(0, count);
}

async function playlistTitles(url, secretKey) {
  if (!url || !secretKey) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY for user playlists, or pass --skip-user-playlists.");
  const supabase = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const items = [];
  const pageSize = 250;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from("novi_playlist_items").select("media_type,media_id")
      .in("media_type", ["movie", "series"]).order("playlist_id").order("media_type").order("media_id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error("Could not read Supabase playlist titles (" + error.code + ").");
    items.push(...data.map(({ media_type, media_id }) => ({ mediaType: media_type, mediaId: media_id })));
    if (data.length < pageSize) return items;
  }
}

function integer(value, min, max) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error("Expected an integer between " + min + " and " + max + ".");
  }
  return number;
}
