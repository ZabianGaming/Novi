import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { BackupError, BackupService } from "@/modules/backups/service";
import { backupStorageResponse, cloudBackupsEnabled } from "@/modules/backups/cloud-store";
import { getRuntimeBindings } from "@/modules/runtime";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Backup error");
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to verify backups."); if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can verify backups."); const database = getRuntimeBindings().DB; if (!database && !cloudBackupsEnabled()) return problem(503, "backup_storage_unavailable", "Backup storage is unavailable."); try { const result = await new BackupService(database).verify((await context.params).id); return result ? Response.json(result, { headers: { "cache-control": "private, no-store" } }) : problem(404, "backup_not_found", "That backup does not exist."); } catch (error) { return backupStorageResponse(error) ?? (error instanceof BackupError ? problem(error.code === "backup_payload_unavailable" ? 409 : 400, error.code, error.message) : problem(500, "backup_verify_failed", "The backup could not be verified.")); } }
