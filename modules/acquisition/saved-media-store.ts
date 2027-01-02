import { policyConnection } from "../settings/cloud-policy-store.ts";
import { versionAccountScope } from "./version-store.ts";
import type { Edition, SavedMediaLibrary, SavedMediaTarget, SavedMediaVersion } from "./saved-media-types.ts";

export class SavedMediaError extends Error {
  readonly status: number;
  readonly missingMigration: boolean;
  constructor(message: string, status = 503, missingMigration = false) { super(message); this.status = status; this.missingMigration = missingMigration; }
}
const columns = "id,media_type,tvdb_id,season,episode,edition,label,hash,file_path,file_size,torrent_id,file_id,updated_at";
export async function savedMediaConnection() {
  const account = await versionAccountScope();
  if (!account) throw new SavedMediaError("Configure TorBox before managing saved versions.");
  return { ...policyConnection(), account };
}
function storageError(error?: { code?: string } | null) {
  const missing = ["42P01", "PGRST205", "PGRST202"].includes(error?.code ?? "");
  return new SavedMediaError(missing ? "Saved versions need the database update. Ask the owner to review and apply migration 202611160002_saved_media_versions.sql." : "Saved versions are temporarily unavailable. Try again shortly.", 503, missing);
}

export async function listSavedMedia(target: SavedMediaTarget, id?: string): Promise<SavedMediaLibrary> {
  const { client, serverId, account } = await savedMediaConnection();
  let query = client.from("novi_saved_media_versions").select(columns).eq("server_id", serverId).eq("account_scope", account)
    .eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId);
  if (target.mediaType === "movie") query = query.eq("season", 0).eq("episode", 0);
  else if (target.season != null && target.episode != null) query = query.eq("season", target.season).eq("episode", target.episode);
  if (id) query = query.eq("id", id);
  const [versions, preference] = await Promise.all([
    query.order("season").order("episode").order("updated_at", { ascending: false }).limit(501).abortSignal(AbortSignal.timeout(2500)),
    client.from("novi_saved_media_preferences").select("*").eq("server_id", serverId).eq("account_scope", account)
      .eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId).abortSignal(AbortSignal.timeout(2500)).maybeSingle(),
  ]);
  if (versions.error || preference.error) throw storageError(versions.error ?? preference.error);
  return { versions: (versions.data ?? []).slice(0, 500) as SavedMediaVersion[], defaultEdition: (preference.data?.edition ?? null) as Edition | null,
    defaultVersionId: preference.data?.default_version_id ?? null, defaultSourceHash: preference.data?.default_source_hash ?? null, truncated: (versions.data?.length ?? 0) > 500 };
}

export async function setSavedMediaDefault(target: SavedMediaTarget, edition: Edition | null, versionId?: string | null) {
  const { client, serverId, account } = await savedMediaConnection();
  const { error } = await client.rpc("novi_set_saved_media_default", { p_server: serverId, p_account: account, p_media_type: target.mediaType,
    p_tvdb_id: target.tvdbId, p_version: versionId ?? null, p_edition: edition });
  if (error?.code === "PGRST202") throw new SavedMediaError("Default version needs the database update. Ask the owner to review and apply migration 202611160003_saved_media_default_sources.sql.", 503);
  if (error?.code === "P0001") throw new SavedMediaError("This saved version is no longer available for this title. Refresh the list and choose again.", 409);
  if (error) throw storageError(error);
}

export async function editSavedMedia(target: SavedMediaTarget, id: string, label: string, edition: Edition) {
  const { client, serverId, account } = await savedMediaConnection();
  const { data, error } = await client.from("novi_saved_media_versions").update({ label, edition, updated_at: new Date().toISOString() })
    .eq("server_id", serverId).eq("account_scope", account).eq("media_type", target.mediaType).eq("tvdb_id", target.tvdbId).eq("id", id)
    .select("id").maybeSingle();
  if (error) throw storageError(error);
  if (!data) throw new SavedMediaError("This saved version no longer exists. Refresh the list.", 404);
}

