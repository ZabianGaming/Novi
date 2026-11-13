import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { BackupError, BackupService } from "@/modules/backups/service";
import { getRuntimeBindings } from "@/modules/runtime";
import { problemFor } from "@/modules/http/problem";
const problem = problemFor("Backup error");
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) { const user = await getNoviUser(); if (!user) return problem(401,"authentication_required","Sign in to restore backups."); if(!isAdmin(user))return problem(403,"admin_required","Only administrators can restore backups."); if(request.headers.get("x-novi-confirm-restore")!=="restore")return problem(428,"restore_confirmation_required","Explicit restore confirmation is required."); const database=getRuntimeBindings().DB;if(!database)return problem(503,"backup_storage_unavailable","Backup storage is unavailable.");try{return Response.json({restore:await new BackupService(database).restore((await context.params).id,user.id)},{headers:{"cache-control":"private, no-store"}})}catch(error){return error instanceof BackupError?problem(409,error.code,error.message):problem(500,"backup_restore_failed","The backup could not be restored; the active database was retained.")}}
