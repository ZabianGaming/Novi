import { matchesEpisodeFile } from "../modules/acquisition/episode-scope.ts";
import { mainVideoFiles } from "../modules/acquisition/pack-consolidation.ts";

/**
 * TorBox bookkeeping shared with hosted Novi (issue #38). Torrents the Curator
 * adds are recorded as "curated", so the weekly Remove unused TorBox downloads
 * task can manage them. Torrents a published pack replaces are marked
 * superseded so that task removes them at its next run.
 */

/** Records accepted TorBox jobs. Best effort, like hosted recordAddedTorrent. */
export async function recordCuratedAdds(client, serverId, account, receipts) {
  let recorded = 0;
  for (const { id, hash } of receipts) {
    if (!Number.isSafeInteger(id) || id < 1) continue;
    const { error } = await client.rpc("novi_record_torbox_added_torrent", { p_server: serverId, p_account: account,
      p_torrent_id: id, p_hash: /^[0-9a-f]{40}$/.test(hash ?? "") ? hash : null, p_purpose: "curated" });
    if (!error) recorded++;
  }
  return recorded;
}

/**
 * Account torrents a published pack made redundant. A torrent qualifies only
 * when the pack is ready in the account, no saved pick uses the torrent any
 * more, and every episode file it holds is one the pack covers.
 */
export function replacedTorrents(replacements, downloads, activeHashes) {
  const ready = new Set(downloads.filter(download => download.ready && download.hash).map(download => download.hash.toLowerCase()));
  const ids = new Set();
  for (const { pack, replaced, coverage } of replacements) {
    if (!ready.has(pack)) continue;
    for (const download of downloads) {
      const hash = download.hash?.toLowerCase();
      if (!hash || hash === pack || !replaced.includes(hash) || activeHashes.has(hash)) continue;
      const videos = mainVideoFiles(download.files ?? []);
      if (videos.length && videos.every(file => coverage.some(key => matchesEpisodeFile(file.name, Math.floor(key / 10000), key % 10000))))
        ids.add(download.id);
    }
  }
  return [...ids];
}

export async function markSuperseded(client, serverId, account, torrentIds) {
  let marked = 0;
  for (let start = 0; start < torrentIds.length; start += 100) {
    const { data, error } = await client.rpc("novi_mark_torbox_torrents_superseded", { p_server: serverId, p_account: account,
      p_torrent_ids: torrentIds.slice(start, start + 100) });
    if (error) throw new Error(`Could not mark replaced TorBox downloads (${error.code ?? "unavailable"}).`);
    marked += data ?? 0;
  }
  return marked;
}
