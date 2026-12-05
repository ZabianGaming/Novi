import { catalogConnection } from "../media-items/cloud-catalog.ts";
import type { BackupRow } from "./service.ts";

export class BackupStorageError extends Error {
  readonly status = 503;
  readonly code = "backup_storage_unavailable";
  constructor() { super("Supabase backup metadata is unavailable. Check the backup migration and deployment configuration."); }
}
export function cloudBackupsEnabled() {
  const mode = process.env.NOVI_BACKUP_STORE || "local";
  if (mode !== "local" && mode !== "supabase") throw new BackupStorageError();
  return mode === "supabase";
}
export function backupConnection() { try { return catalogConnection(); } catch { throw new BackupStorageError(); } }
export async function backupRpc<T>(name: string,args: Record<string,unknown>): Promise<T> {
  try { const { client,serverId }=backupConnection(); const {data,error}=await client.rpc(name,{...args,p_server_id:serverId}); if(error)throw error; return data as T; }
  catch { throw new BackupStorageError(); }
}
interface CloudBackupRow { id:string;storage_id:string;format_version:number;state:string;checksum:string;size_bytes:number;reason:string;verified_at:string|null;restored_at:string|null;created_by:string|null;created_at:string;updated_at:string;storage_scope:string;excluded_cloud_stores:string[] }
export async function cloudBackupList(id?: string): Promise<BackupRow[]> {
  const rows=await backupRpc<CloudBackupRow[]>("novi_list_backups",{p_id:id??null});
  return rows.map(r=>({id:r.id,storageId:r.storage_id,formatVersion:r.format_version,state:r.state,checksum:r.checksum,sizeBytes:Number(r.size_bytes),reason:r.reason,verifiedAt:r.verified_at?new Date(r.verified_at).toISOString():null,restoredAt:r.restored_at?new Date(r.restored_at).toISOString():null,createdBy:r.created_by,createdAt:new Date(r.created_at).toISOString(),updatedAt:new Date(r.updated_at).toISOString(),storageScope:r.storage_scope,excludedCloudStores:r.excluded_cloud_stores}));
}
export function backupStorageResponse(error: unknown) {
  if(!(error instanceof BackupStorageError))return null;
  return Response.json({type:`https://novi.local/problems/${error.code}`,status:503,detail:"Backup metadata is temporarily unavailable. Retry shortly."},{status:503,headers:{"content-type":"application/problem+json","cache-control":"private, no-store","retry-after":"5"}});
}
