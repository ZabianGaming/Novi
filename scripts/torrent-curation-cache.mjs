import { DatabaseSync } from "node:sqlite";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";

export async function cachePicks(path, client, { submit, limit, log = console.log }) {
  const picks = new Map();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    for (const { result } of db.prepare("SELECT result FROM targets WHERE status IN ('done','partial') AND result IS NOT NULL ORDER BY position").all()) {
      for (const pick of JSON.parse(result).selections) {
        const hash = magnetInfoHash(pick.magnet);
        if (!hash || hash !== pick.hash) throw new Error("Scan result has an invalid magnet.");
        if (!picks.has(hash)) picks.set(hash, pick);
      }
    }
  } finally { db.close(); }
  if (!picks.size) { log("No picks in this scan."); return; }

  const [cached, downloads, queued] = await Promise.all([
    client.cachedHashes([...picks.keys()]), client.listDownloads(), client.queuedTorrentHashes(),
  ]);
  const existing = new Set([...queued, ...downloads.flatMap(download => download.hash ? [download.hash.toLowerCase()] : [])]);
  const eligible = [...picks.values()].filter(pick => !cached.has(pick.hash) && !existing.has(pick.hash));
  const batch = eligible.slice(0, limit);
  log(picks.size + " unique picks, " + cached.size + " cached, " + (picks.size - cached.size - eligible.length)
    + " already in your account or queue, " + eligible.length + " eligible.");
  if (!submit) {
    for (const pick of batch) log("Would submit: " + JSON.stringify(pick.title));
    log("Preview only. Pass --submit to send up to " + limit + " picks to TorBox.");
    return;
  }
  let submitted = 0;
  for (const pick of batch) {
    let job;
    try { job = await client.createTorrent(pick.magnet, false); }
    catch (error) {
      const status = Number.isInteger(error?.status) ? " (HTTP " + error.status + ")" : "";
      throw new Error("TorBox submission stopped after " + submitted + " accepted" + status
        + ". Check the account queue before rerunning.");
    }
    submitted++;
    log("Accepted: " + JSON.stringify(pick.title) + (/^\d+$/.test(job.jobId ?? "") ? " (job " + job.jobId + ")" : ""));
  }
  log(submitted + " accepted by TorBox. Check the account for download progress.");
}
