import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { BackupError, BackupService } from "@/modules/backups/service";
import { backupStorageResponse, cloudBackupsEnabled } from "@/modules/backups/cloud-store";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() { try { const access = await authorized(); if (access instanceof Response) return access; return Response.json({ backups: await new BackupService(access.database).list() }, { headers: { "cache-control": "private, no-store" } }); } catch(error) { return failure(error); } }
export async function POST() { try { const access = await authorized(); if (access instanceof Response) return access; const backup = await new BackupService(access.database).create("manual", access.userId); return Response.json({ backup }, { status: 201, headers: { "cache-control": "private, no-store" } }); } catch(error) { return failure(error); } }
async function authorized() { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to manage backups."); if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage backups."); const database = getRuntimeBindings().DB; return database || cloudBackupsEnabled() ? { database, userId: user.id } : problem(503, "backup_storage_unavailable", "Backup storage is unavailable."); }
function failure(error: unknown) { return backupStorageResponse(error) ?? (error instanceof BackupError ? problem(error.code === "backup_payload_unavailable" ? 409 : 400,error.code,error.message) : problem(500,"backup_operation_failed","The backup operation could not be completed.")); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Backup error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
