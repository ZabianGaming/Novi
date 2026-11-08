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
import { scanTitle, targetQueue } from "./torrent-curation-scan.mjs";
import { publishRows, resolvePublishServer } from "./torrent-curation-publish.mjs";
import { CACHE_HOURLY_LIMIT, cachePicks, openCacheBudget } from "./torrent-curation-cache.mjs";
import { versionAccountScope } from "../modules/acquisition/version-store.ts";
import { syncFileReferences } from "./torrent-curation-references.mjs";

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
      help: { type: "boolean" }, db: { type: "string", default: ".novi/torrent-curation.sqlite" },
      preset: { type: "string" }, "per-type": { type: "string" }, "max-titles": { type: "string" },
      "top-movies": { type: "string" },
      movies: { type: "string" }, shows: { type: "string" }, "include-playlists": { type: "boolean" },
      "skip-user-playlists": { type: "boolean" }, retry: { type: "boolean" },
      upgrade: { type: "boolean" }, "replace-preset": { type: "boolean" },
      submit: { type: "boolean" }, limit: { type: "string" },
      target: { type: "string" },
      "add-cached": { type: "boolean" }, "queue-uncached": { type: "boolean" },
    },
  });
  const [command] = positionals;
  if (values.help || !command) {
    console.log("Usage: npm run curate:torrents -- <scan|report|publish|cache> [--db PATH]\n"
      + "Scan options: --preset compact|standard|cinema --per-type 500 --top-movies N --movies N --shows N --include-playlists --max-titles N --retry --upgrade --skip-user-playlists\n"
      + "Publish options: --target dev|production (required), --replace-preset, --add-cached, --queue-uncached\n"
      + "Cache options: --limit 5 --submit");
    return;
  }
  if (positionals.length !== 1 || !["scan", "report", "publish", "cache"].includes(command)) throw new Error("Choose scan, report, publish, or cache.");
  if (command !== "publish" && (values.target !== undefined || values["add-cached"] || values["queue-uncached"])) {
    throw new Error("--target, --add-cached and --queue-uncached apply to publish.");
  }
  if (command === "cache") {
    const accountScope = await versionAccountScope();
    if (!accountScope) throw new Error("Set TORBOX_API_KEY before checking the TorBox cache.");
    const limit = integer(values.limit ?? "5", 1, 25);
    const budget = values.submit ? await cacheBudget(accountScope) : null;
    try { await cachePicks(values.db, new TorBoxClient(), { submit: values.submit, limit, budget }); }
    finally { budget?.close(); }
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
      console.log(JSON.stringify({ ...run, targets }, null, 2));
    } finally { db.close(); }
    return;
  }

  const preset = playbackQualityId(values.preset === "standard" ? "balanced" : values.preset ?? "balanced");
  if (!preset) throw new Error("Choose compact, standard, or cinema.");
  const perType = integer(values["per-type"] ?? "500", 0, 5000);
  const topMovies = values["top-movies"] === undefined ? null : integer(values["top-movies"], 1, 5000);
  const customCounts = values.movies !== undefined || values.shows !== undefined;
  if (customCounts && (topMovies !== null || values["per-type"] !== undefined || values.upgrade)) throw new Error("Use --movies and --shows separately from other queue options.");
  const counts = customCounts ? { movies: integer(values.movies ?? "0", 0, 5000), shows: integer(values.shows ?? "0", 0, 5000) } : null;
  if (counts && !counts.movies && !counts.shows) throw new Error("Choose at least one movie or TV show.");
  if (topMovies !== null && (values["per-type"] !== undefined || values.upgrade)) throw new Error("--top-movies cannot be combined with --per-type or --upgrade.");
  const maxTitles = integer(values["max-titles"] ?? "1000000", 1, 1000000);
  const tvdb = new TvdbClient();
  const torbox = process.env.TORBOX_API_KEY?.trim() ? new TorBoxClient() : null;
  const { url, secretKey } = getSupabaseAuthConfiguration();
  const configured = getIndexerConfigurations().filter(provider => provider.protocol === "torznab");
  const native = nativeIndexerDefaults.filter(provider => provider.id !== "audiobookbay");
  await mkdir(dirname(values.db), { recursive: true });
  const db = new DatabaseSync(values.db);
  try {
    db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);"
      + "CREATE TABLE IF NOT EXISTS targets (position INTEGER PRIMARY KEY, media_type TEXT NOT NULL, tvdb_id INTEGER NOT NULL,"
      + " status TEXT NOT NULL DEFAULT 'pending', result TEXT);");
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
      ...(topMovies !== null ? { topMovies } : {}), ...(counts ? { counts, includePlaylists: Boolean(values["include-playlists"]) } : {}) };
    if (existing && values.preset && preset !== run.preset) throw new Error("Use a new database to change the preset.");
    if (!existing) {
      const includePlaylists = topMovies === null && (!counts || values["include-playlists"]);
      const playlists = !includePlaylists || values["skip-user-playlists"] ? [] : await playlistTitles(url, secretKey);
      const movieTitles = await popular(tvdb, "movie", topMovies ?? counts?.movies ?? perType, run.asOf);
      const seriesTitles = topMovies === null ? await popular(tvdb, "series", counts?.shows ?? perType, run.asOf) : [];
      const starterTitles = includePlaylists ? starters.flatMap(playlist => playlist.items) : [];
      const queue = targetQueue([...playlists, ...starterTitles, ...movieTitles, ...seriesTitles]);
      const insert = db.prepare("INSERT INTO targets(position, media_type, tvdb_id) VALUES (?, ?, ?)");
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("INSERT INTO settings VALUES ('run', ?)").run(JSON.stringify(run));
        queue.forEach(({ mediaType, tvdbId }, index) => insert.run(index, mediaType, tvdbId));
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
    const pending = db.prepare("SELECT * FROM targets WHERE status='pending' OR (? AND status IN ('partial','failed')) ORDER BY position LIMIT ?")
      .all(Number(Boolean(values.retry)), maxTitles);
    console.log("Scanning " + pending.length + " title" + (pending.length === 1 ? "" : "s") + ".");
    const save = db.prepare("UPDATE targets SET status=?, result=? WHERE position=?");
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
    for (const row of pending) {
      const label = row.media_type + ":" + row.tvdb_id;
      try {
        const title = await tvdb.getTitle(row.media_type, row.tvdb_id);
        const asOf = run.scanThrough ?? run.asOf;
        const result = { ...await scanTitle(title, { ...run, asOf, search, cachedFiles, findCollections }), asOf };
        const status = result.missing || result.providerFailures ? "partial" : "done";
        save.run(status, JSON.stringify(result), row.position);
        console.log(label + " " + status + " (" + result.selections.length + " picks, " + result.missing + " missing)");
      } catch (error) {
        save.run("failed", row.result, row.position);
        console.error(label + " failed (" + (error.code || error.name || "error") + ")");
      }
    }
  } finally { db.close(); }
}

async function cacheBudget(accountScope) {
  const path = process.env.NOVI_CURATION_CACHE_BUDGET_PATH || fileURLToPath(new URL("../.novi/torbox-cache-budget.sqlite", import.meta.url));
  await mkdir(dirname(path), { recursive: true });
  return openCacheBudget(path, accountScope);
}

async function publish(path, target, { replacePreset, addCached, queueUncached }) {
  const { url, secretKey } = getSupabaseAuthConfiguration();
  if (!url || !secretKey) throw new Error("Set SUPABASE_URL and SUPABASE_SECRET_KEY before publishing.");
  const accountScope = await versionAccountScope();
  if ((addCached || queueUncached) && !accountScope) throw new Error("Set TORBOX_API_KEY before submitting picks.");
  let previewProfile;
  const profilePath = process.env.NOVI_CURATION_PROFILE_PATH || new URL("../.novi/cloud-shared-preview-secrets.json", import.meta.url);
  try { previewProfile = JSON.parse(await readFile(profilePath, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw new Error("The local preview profile could not be read."); }
  const serverId = resolvePublishServer(target, url, process.env, previewProfile);
  const client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  console.log("Publishing to " + target + " (" + serverId + ").");
  const db = new DatabaseSync(path, { readOnly: true });
  let rows, skipped;
  try {
    db.exec("BEGIN");
    const run = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='run'").get().value);
    const targets = db.prepare("SELECT * FROM targets WHERE status IN ('done','partial') AND result IS NOT NULL ORDER BY position").all();
    skipped = 0;
    rows = targets.flatMap(target => {
      const result = JSON.parse(target.result);
      skipped += target.media_type === "series" ? result.selections.filter(pick => !pick.coverage?.length).length : 0;
      return publishRows(target, result, run);
    });
  } finally { db.close(); }
  let changed = 0;
  for (let offset = 0; offset < rows.length; offset += 50) {
    const { data, error } = await client.rpc("novi_publish_curated_torrents", {
      p_server_id: serverId, p_picks: rows.slice(offset, offset + 50), p_replace_preset: replacePreset,
    });
    if (error) throw new Error("Publish stopped after " + offset + " rows (" + error.code + "). Re-run to resume safely.");
    changed += data;
  }
  console.log("Server " + serverId + ": " + changed + " changes across " + rows.length + " proposed picks.");
  if (skipped) console.log("Skipped " + skipped + " legacy TV picks. Run scan --upgrade to record their episode coverage.");
  if (accountScope) {
    const torbox = new TorBoxClient();
    const transfer = addCached || queueUncached ? async (activePicks, accountDownloads, onAccepted) => {
      const proposedHashes = new Set(rows.map(row => row.hash));
      const allowedHashes = new Set(activePicks.map(row => row.hash).filter(hash => proposedHashes.has(hash)));
      const budget = queueUncached ? await cacheBudget(accountScope) : null;
      try {
        await cachePicks(path, torbox, { submit: true, limit: CACHE_HOURLY_LIMIT, budget,
          addCached, queueUncached, allowedHashes, accountDownloads, onAccepted });
      } finally { budget?.close(); }
    } : undefined;
    const count = await syncFileReferences(client, serverId, torbox, new TvdbClient(), transfer);
    console.log(count + " verified TorBox file references eligible for backfill.");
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
