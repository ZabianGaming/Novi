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
  if (process.env.NOVI_POLICY_STORE !== "supabase") return;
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
