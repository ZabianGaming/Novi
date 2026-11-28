import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";

export const CACHE_HOURLY_LIMIT = 50;
const HOUR_MS = 60 * 60 * 1000;

export function openCacheBudget(path, accountScope, now = Date.now) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS attempts (account_scope TEXT NOT NULL, hash TEXT NOT NULL, stamp INTEGER NOT NULL);"
      + "CREATE INDEX IF NOT EXISTS attempts_window ON attempts(account_scope, stamp);");
    const prune = db.prepare("DELETE FROM attempts WHERE stamp <= ?");
    const used = db.prepare("SELECT count(*) AS count, min(stamp) AS oldest FROM attempts WHERE account_scope=?");
    const recent = db.prepare("SELECT 1 FROM attempts WHERE account_scope=? AND hash=? LIMIT 1");
    const insert = db.prepare("INSERT INTO attempts VALUES (?, ?, ?)");
    return {
      reserve(hash) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const stamp = now();
          prune.run(stamp - HOUR_MS);
          const { count, oldest } = used.get(accountScope);
          const reservation = count >= CACHE_HOURLY_LIMIT ? { retryAt: oldest + HOUR_MS }
            : recent.get(accountScope, hash) ? { alreadyAttempted: true } : {};
          if (!reservation.retryAt && !reservation.alreadyAttempted) insert.run(accountScope, hash, stamp);
          db.exec("COMMIT");
          return reservation;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function cachePicks(path, client, {
  submit, limit, budget, addCached = false, queueUncached = true, allowedHashes, accountDownloads,
  onAccepted = () => {}, log = console.log,
}) {
  const picks = new Map();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    for (const { result } of db.prepare("SELECT result FROM targets WHERE status IN ('done','partial') AND result IS NOT NULL ORDER BY position").all()) {
      for (const pick of JSON.parse(result).selections) {
        const hash = magnetInfoHash(pick.magnet);
        if (!hash || hash !== pick.hash) throw new Error("Scan result has an invalid magnet.");
        if ((!allowedHashes || allowedHashes.has(hash)) && !picks.has(hash)) picks.set(hash, pick);
      }
    }
  } finally { db.close(); }
  if (!picks.size) { log("No picks in this scan."); return; }

  const [cached, downloads, queued] = await Promise.all([
    client.cachedHashes([...picks.keys()]), accountDownloads ?? client.listDownloads(), client.queuedTorrentHashes(),
  ]);
  const existing = new Set([...queued, ...downloads.flatMap(download => download.hash ? [download.hash.toLowerCase()] : [])]);
  const missing = [...picks.values()].filter(pick => !existing.has(pick.hash));
  const cachedPicks = missing.filter(pick => cached.has(pick.hash));
  const uncachedPicks = missing.filter(pick => !cached.has(pick.hash));
  const eligible = [...(addCached ? cachedPicks : []), ...(queueUncached ? uncachedPicks : [])];
  log(picks.size + " unique picks, " + cached.size + " cached, " + (picks.size - missing.length)
    + " already in your account or queue, " + eligible.length + " eligible.");
  if (!submit) {
    for (const pick of eligible.slice(0, limit)) log("Would submit: " + JSON.stringify(pick.title));
    log("Preview only. Pass --submit to send up to " + limit + " picks to TorBox.");
    return;
  }
  let submitted = 0, uncachedAttempts = 0, recentlyAttempted = 0;
  for (const pick of eligible) {
    const cachedOnly = cached.has(pick.hash);
    if (cachedOnly) {
      if (submitted) await delay(250);
    } else {
      if (uncachedAttempts >= limit) break;
      const reservation = budget.reserve(pick.hash);
      if (reservation.retryAt) {
        log("Hourly cache budget reached. Try again after " + new Date(reservation.retryAt).toISOString() + ".");
        break;
      }
      if (reservation.alreadyAttempted) { recentlyAttempted++; continue; }
      uncachedAttempts++;
    }
    let job;
    try { job = await client.createTorrent(pick.magnet, cachedOnly); }
    catch (error) {
      const status = Number.isInteger(error?.status) ? " (HTTP " + error.status + ")" : "";
      throw new Error("TorBox submission stopped after " + submitted + " accepted" + status
        + ". Check the account queue before rerunning.");
    }
    submitted++;
    const id = Number(job.jobId);
    if (Number.isSafeInteger(id) && id > 0) onAccepted({ hash: pick.hash, id });
    log("Accepted: " + JSON.stringify(pick.title) + (/^\d+$/.test(job.jobId ?? "") ? " (job " + job.jobId + ")" : ""));
  }
  if (recentlyAttempted) log(recentlyAttempted + " skipped because this tool already attempted them within the last hour.");
  log(submitted + " accepted by TorBox. Check the account for download progress.");
}
