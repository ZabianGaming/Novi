import { ensureNoviSchema } from "../persistence.ts";

/** This identity describes the database holding the actual snapshot contents.
 * It is not cloud metadata and must travel with these contents when moving hosts. */
export async function backupStorageIdentity(database: D1Database,serverId: string,create=false) {
  await ensureNoviSchema(database);
  if(create)await database.prepare("INSERT OR IGNORE INTO backup_storage_identity(server_id,storage_id) VALUES (?,?)").bind(serverId,crypto.randomUUID()).run();
  return (await database.prepare("SELECT storage_id AS id FROM backup_storage_identity WHERE server_id=?").bind(serverId).first<{id:string}>())?.id??null;
}
export async function saveBackupPayload(database: D1Database,serverId: string,id: string,payload: string) {
  const storageId=await backupStorageIdentity(database,serverId,true);
  await database.prepare("INSERT INTO backup_payloads(server_id,id,storage_id,payload_json) VALUES (?,?,?,?)").bind(serverId,id,storageId,payload).run();
  return storageId!;
}
export async function readBackupPayload(database: D1Database,serverId: string,storageId: string,id: string) {
  if(await backupStorageIdentity(database,serverId)!==storageId)return null;
  return (await database.prepare("SELECT payload_json AS payload FROM backup_payloads WHERE server_id=? AND storage_id=? AND id=?").bind(serverId,storageId,id).first<{payload:string}>())?.payload??null;
}
export async function deleteBackupPayloads(database: D1Database,serverId: string,storageId: string,ids: string[]) {
  if(!ids.length)return;
  await database.batch(ids.map(id=>database.prepare("DELETE FROM backup_payloads WHERE server_id=? AND storage_id=? AND id=?").bind(serverId,storageId,id)));
}
