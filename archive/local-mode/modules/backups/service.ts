import { ensureNoviSchema } from "../persistence.ts";
import { backupConnection, backupRpc, cloudBackupList, cloudBackupsEnabled } from "./cloud-store.ts";
import { backupStorageIdentity, deleteBackupPayloads, readBackupPayload, saveBackupPayload } from "./payload-store.ts";

const FORMAT_VERSION = 1;
const TABLES = [
  "server_settings", "search_profiles", "user_search_profiles", "indexer_configurations", "native_indexer_settings", "retention_policies",
  "acquisitions", "media_assets", "library_items", "external_ids", "media_sources", "media_files", "media_streams", "metadata_values",
  "audiobook_follows", "user_watchlist", "audiobook_progress", "audiobook_bookmarks", "audiobook_acquisitions", "audiobook_assets", "devices", "user_playlists", "user_playlist_items",
] as const;
const CHILD_FIRST = [...TABLES].reverse();

interface BackupPayload { formatVersion: number; createdAt: string; schemaMigrations: string[]; mediaPolicy: "references-only"; tables: Record<string, Array<Record<string, unknown>>> }
function cloudStores() {
  return ["CONFIGURATION", "CATALOG", "SOURCE", "JOB", "PLAYBACK", "POLICY", "EVENT", "ACTIVITY", "BACKUP"].filter((store) => process.env[`NOVI_${store}_STORE`] === "supabase");
}
export interface BackupRow { id: string; formatVersion: number; state: string; checksum: string; sizeBytes: number; reason: string; verifiedAt: string | null; restoredAt: string | null; createdBy: string | null; createdAt: string; updatedAt: string; storageId?: string; storageScope?: string; excludedCloudStores?: string[] }

export class BackupService {
  private readonly database?: D1Database;
  constructor(database?: D1Database) { this.database = database; }
  private local() { if (!this.database) throw new BackupError("backup_payload_unavailable", "Backup contents are unavailable on this instance. Use the worker that created this backup."); return this.database; }

  async create(reason = "manual", createdBy: string | null = null) {
    const cloud = cloudBackupsEnabled();
    const serverId = cloud ? backupConnection().serverId : null;
    const database = this.local();
    await ensureNoviSchema(database); const createdAt = new Date().toISOString(); const tables: BackupPayload["tables"] = {};
    for (const table of TABLES) tables[table] = (await database.prepare(`SELECT * FROM ${table}`).all<Record<string, unknown>>()).results;
    const schemaMigrations = (await database.prepare("SELECT id FROM novi_schema_migrations ORDER BY id").all<{ id: string }>()).results.map((row) => row.id);
    const payload = { formatVersion: FORMAT_VERSION, createdAt, schemaMigrations, mediaPolicy: "references-only" as const, tables, storageScope: "local-worker-only", excludedCloudStores: cloudStores() };
    const payloadJson = JSON.stringify(payload); const checksum = await sha256(payloadJson); const id = `backup_${crypto.randomUUID().replaceAll("-", "")}`; const size = new TextEncoder().encode(payloadJson).byteLength;
    if (cloud) {
      const storageId = await saveBackupPayload(database, serverId!, id, payloadJson);
      // Publish metadata only after content is durable. Keep content if the
      // response is lost: the cloud transaction might already have committed.
      await backupRpc("novi_register_backup", { p_record: { id, storageId, formatVersion: FORMAT_VERSION, checksum, sizeBytes: size, reason: safeReason(reason), storageScope: "local-worker-only", excludedCloudStores: cloudStores(), createdBy, createdAt } });
      return this.get(id);
    }
    await database.prepare("INSERT INTO backups (id,format_version,state,checksum,size_bytes,reason,payload_json,verified_at,created_by,created_at,updated_at) VALUES (?,?, 'verified',?,?,?,?,?,?,?,?)")
      .bind(id, FORMAT_VERSION, checksum, size, safeReason(reason), payloadJson, createdAt, createdBy, createdAt, createdAt).run();
    return this.get(id);
  }

  async list() { if (cloudBackupsEnabled()) return cloudBackupList(); const database = this.local(); await ensureNoviSchema(database); const rows = await database.prepare(`${SELECT_BACKUP} ORDER BY created_at DESC LIMIT 100`).all<BackupRow>(); return rows.results; }
  async get(id: string) { backupId(id); if (cloudBackupsEnabled()) return (await cloudBackupList(id))[0] ?? null; const database = this.local(); await ensureNoviSchema(database); return database.prepare(`${SELECT_BACKUP} WHERE id = ?`).bind(id).first<BackupRow>(); }
  async download(id: string) {
    backupId(id);
    if (cloudBackupsEnabled()) {
      const metadata = await this.get(id); if (!metadata) return null;
      const payloadJson = await readBackupPayload(this.local(),backupConnection().serverId,metadata.storageId!,id);
      if (payloadJson === null) throw new BackupError("backup_payload_unavailable", "Backup contents are unavailable on this instance. Use the worker that created this backup.");
      return { payloadJson, checksum: metadata.checksum, verified: await sha256(payloadJson) === metadata.checksum };
    }
    const database = this.local(); await ensureNoviSchema(database); const row = await database.prepare("SELECT payload_json AS payloadJson, checksum FROM backups WHERE id = ?").bind(id).first<{ payloadJson: string; checksum: string }>(); if (!row) return null; return { ...row, verified: await sha256(row.payloadJson) === row.checksum };
  }

  async verify(id: string) {
    const backup = await this.download(id); if (!backup) return null; const stamp = new Date().toISOString(); const state = backup.verified ? "verified" : "corrupt";
    if (cloudBackupsEnabled()) {
      const serverId = backupConnection().serverId; const storageId = await backupStorageIdentity(this.local(),serverId);
      if (!await backupRpc<boolean>("novi_verify_backup",{p_id:id,p_storage_id:storageId,p_checksum:backup.checksum,p_verified:backup.verified})) throw new BackupError("backup_not_found","That backup no longer exists.");
    } else await this.local().prepare("UPDATE backups SET state = ?, verified_at = ?, updated_at = ? WHERE id = ?").bind(state, backup.verified ? stamp : null, stamp, backupId(id)).run();
    return { id, state, verified: backup.verified };
  }

  async restore(id: string, actor: string | null = null) {
    if (cloudStores().length) throw new BackupError("cloud_restore_requires_reconciliation", "This backup covers local worker data only. Restore Supabase separately and reconcile source identities before restoring local data.");
    const database = this.local(); await ensureNoviSchema(database); const source = await this.download(id); if (!source) throw new BackupError("backup_not_found", "That backup does not exist."); if (!source.verified) throw new BackupError("backup_corrupt", "The backup checksum does not match its contents.");
    const payload = parsePayload(source.payloadJson); await this.create(`pre-restore:${id}`, actor); const statements: D1PreparedStatement[] = [];
    for (const table of CHILD_FIRST) statements.push(database.prepare(`DELETE FROM ${table}`));
    for (const table of TABLES) {
      const allowed = new Set((await database.prepare(`PRAGMA table_info('${table}')`).all<{ name: string }>()).results.map((column) => column.name));
      for (const row of payload.tables[table] ?? []) { const columns = Object.keys(row); if (!columns.length || columns.some((column) => !allowed.has(column) || !/^[a-z_]+$/.test(column))) throw new BackupError("backup_schema_invalid", `Backup table ${table} has incompatible columns.`); statements.push(database.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`).bind(...columns.map((column) => row[column] ?? null))); }
    }
    await database.batch(statements); const stamp = new Date().toISOString(); await database.prepare("UPDATE backups SET restored_at = ?, updated_at = ? WHERE id = ?").bind(stamp, stamp, backupId(id)).run(); return { id, restoredAt: stamp, tables: TABLES.length };
  }

  async prune(keep = 10) {
    const cloud = cloudBackupsEnabled(); const retained = Number.isFinite(keep) ? Math.max(2, Math.min(100, Math.floor(keep))) : 10;
    const database = this.local(); await ensureNoviSchema(database);
    if (cloud) {
      const serverId = backupConnection().serverId; const storageId = await backupStorageIdentity(database,serverId); if (!storageId) return 0;
      const removed = await backupRpc<string[]>("novi_prune_backups",{p_storage_id:storageId,p_keep:retained});
      await deleteBackupPayloads(database,serverId,storageId,removed); return removed.length;
    }
    const result = await database.prepare("DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY created_at DESC LIMIT ?)").bind(retained).run(); return Number(result.meta.changes ?? 0);
  }
}

export class BackupError extends Error { readonly code: string; constructor(code: string, message: string) { super(message); this.name = "BackupError"; this.code = code; } }
const SELECT_BACKUP = "SELECT id, format_version AS formatVersion, state, checksum, size_bytes AS sizeBytes, reason, verified_at AS verifiedAt, restored_at AS restoredAt, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt FROM backups";
function backupId(value: string) { if (!/^backup_[a-f0-9]{32}$/.test(value)) throw new BackupError("invalid_backup_id", "A valid backup ID is required."); return value; }
function safeReason(value: string) { return value.replace(/[\r\n]/g, " ").trim().slice(0, 160) || "manual"; }
function parsePayload(value: string): BackupPayload {
  let payload: BackupPayload;
  try { payload = JSON.parse(value) as BackupPayload; } catch { throw new BackupError("backup_invalid", "The backup manifest is not valid JSON."); }
  if (payload?.formatVersion !== FORMAT_VERSION || payload.mediaPolicy !== "references-only" || !payload.tables || typeof payload.tables !== "object") throw new BackupError("backup_version_unsupported", "The backup manifest is incomplete or unsupported.");
  // Backups made before playlists existed remain valid. They restore the
  // original snapshot with empty playlist tables, after taking a safety backup.
  for (const table of ["user_playlists", "user_playlist_items"]) if (!(table in payload.tables)) payload.tables[table] = [];
  if (TABLES.some((table) => !Array.isArray(payload.tables[table]))) throw new BackupError("backup_version_unsupported", "The backup manifest is incomplete or unsupported.");
  return payload;
}
async function sha256(value: string) { const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)); return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
