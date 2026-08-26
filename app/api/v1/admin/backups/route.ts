import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { BackupService } from "@/modules/backups/service";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() { const access = await authorized(); if (access instanceof Response) return access; return Response.json({ backups: await new BackupService(access.database).list() }, { headers: { "cache-control": "private, no-store" } }); }
export async function POST() { const access = await authorized(); if (access instanceof Response) return access; const backup = await new BackupService(access.database).create("manual", access.userId); return Response.json({ backup }, { status: 201, headers: { "cache-control": "private, no-store" } }); }
async function authorized() { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to manage backups."); if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage backups."); const database = getRuntimeBindings().DB; return database ? { database, userId: user.id } : problem(503, "backup_storage_unavailable", "Backup storage is unavailable."); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Backup error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
