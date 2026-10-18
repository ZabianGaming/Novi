import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { BackupError, BackupService } from "@/modules/backups/service";
import { backupStorageResponse, cloudBackupsEnabled } from "@/modules/backups/cloud-store";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to download backups."); if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can download backups."); const database = getRuntimeBindings().DB; if (!database && !cloudBackupsEnabled()) return problem(503, "backup_storage_unavailable", "Backup storage is unavailable.");
  try { const id = (await context.params).id; const backup = await new BackupService(database).download(id); if (!backup) return problem(404, "backup_not_found", "That backup does not exist."); if (!backup.verified) return problem(409, "backup_corrupt", "The backup failed checksum verification."); return new Response(backup.payloadJson, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="novi-${id}.json"`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } }); }
  catch (error) { return backupStorageResponse(error) ?? (error instanceof BackupError ? problem(error.code === "backup_payload_unavailable" ? 409 : 400, error.code, error.message) : problem(500, "backup_download_failed", "The backup could not be downloaded.")); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Backup error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
