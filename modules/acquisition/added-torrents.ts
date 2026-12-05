import { serverStoreConfigured } from "../deployment/server-store.ts";
import { policyConnection } from "../settings/cloud-policy-store.ts";
import { versionAccountScope } from "./version-store.ts";
import { magnetInfoHash } from "./torrent-hash.ts";

export type AddedTorrentPurpose = "playback" | "curated";

/**
 * Records a torrent Novi added to TorBox while choosing playback, so the weekly
 * "Remove unused TorBox downloads" task may later remove it. Only Novi's own
 * automatic adds are recorded; torrents added in TorBox, through Novi's manual
 * TorBox page, for saved versions or for audiobooks are never recorded and so
 * never removed. Best effort: playback never fails because this write did.
 */
export async function recordAddedTorrent(job: { jobId: string | null }, source: { magnet?: string | null; hash?: string | null }, purpose: AddedTorrentPurpose) {
  if (!serverStoreConfigured()) return;
  const torrentId = Number(job.jobId);
  if (!Number.isSafeInteger(torrentId) || torrentId < 1) return;
  const hash = (source.hash ?? (source.magnet ? magnetInfoHash(source.magnet) : null))?.toLowerCase() ?? null;
  try {
    const account = await versionAccountScope();
    if (!account) return;
    const { client, serverId } = policyConnection();
    await client.rpc("novi_record_torbox_added_torrent", { p_server: serverId, p_account: account, p_torrent_id: torrentId,
      p_hash: hash && /^[0-9a-f]{40}$/.test(hash) ? hash : null, p_purpose: purpose }).abortSignal(AbortSignal.timeout(1500));
  } catch { /* A missing record only means the torrent is never cleaned up automatically. */ }
}

/**
 * Marks single-episode torrents a verified season pack now covers, so the weekly
 * cleanup removes them without waiting out the usual age. Only torrents Novi
 * recorded adding can be marked. Best effort, like recording the add.
 */
export async function markSupersededTorrents(torrentIds: number[]) {
  if (!serverStoreConfigured()) return;
  const ids = [...new Set(torrentIds.filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 100);
  if (!ids.length) return;
  try {
    const account = await versionAccountScope();
    if (!account) return;
    const { client, serverId } = policyConnection();
    await client.rpc("novi_mark_torbox_torrents_superseded", { p_server: serverId, p_account: account, p_torrent_ids: ids }).abortSignal(AbortSignal.timeout(1500));
  } catch { /* Unmarked singles are still removed after the normal age and watch limits. */ }
}
