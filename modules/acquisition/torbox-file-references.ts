import { serverStoreConfigured } from "../deployment/server-store.ts";
import { policyConnection } from "../settings/cloud-policy-store.ts";
import { versionAccountScope, versionItemKey } from "./version-store.ts";

type Target = Parameters<typeof versionItemKey>[0];
interface TorBoxFileReference { hash: string; torrent_id: number; file_id: number }
interface TorBoxFileReferenceRow extends TorBoxFileReference { item_key: string }

export async function readTorBoxFileReference(input: Target): Promise<TorBoxFileReference | null> {
  if (!serverStoreConfigured()) return null;
  const item = versionItemKey(input);
  if (!item) return null;
  try {
    const account = await versionAccountScope();
    if (!account) return null;
    const { client, serverId } = policyConnection();
    const { data, error } = await client.from("novi_torbox_file_references").select("hash,torrent_id,file_id")
      .eq("server_id", serverId).eq("account_scope", account).eq("item_key", item)
      .abortSignal(AbortSignal.timeout(1500)).maybeSingle();
    return !error && data && /^[0-9a-f]{40}$/.test(data.hash) && Number.isSafeInteger(data.torrent_id)
      && data.torrent_id > 0 && Number.isSafeInteger(data.file_id) && data.file_id >= 0 ? data : null;
  } catch { return null; }
}

export async function writeTorBoxFileReferences(rows: TorBoxFileReferenceRow[],
  { preserveExisting = false, connection }: { preserveExisting?: boolean; connection?: ReturnType<typeof policyConnection> } = {}) {
  if (!rows.length) return;
  const account = await versionAccountScope();
  if (!account) throw new Error("Set TORBOX_API_KEY before saving file references.");
  const { client, serverId } = connection ?? policyConnection();
  for (let offset = 0; offset < rows.length; offset += 100) {
    const batch = rows.slice(offset, offset + 100).map(row => ({ ...row, server_id: serverId, account_scope: account }));
    const { error } = await client.from("novi_torbox_file_references").upsert(batch, {
      onConflict: "server_id,account_scope,item_key", ignoreDuplicates: preserveExisting,
    }).abortSignal(AbortSignal.timeout(preserveExisting ? 15_000 : 1500));
    if (error) throw new Error("Could not save TorBox file references (" + error.code + ").");
  }
}

export async function rememberTorBoxFile(input: Target, reference: TorBoxFileReference) {
  if (!serverStoreConfigured()) return;
  const item = versionItemKey(input);
  if (!item || !/^[0-9a-f]{40}$/.test(reference.hash)) return;
  try { await writeTorBoxFileReferences([{ ...reference, item_key: item }]); }
  catch { /* Playback remains available without a stored reference. */ }
}
