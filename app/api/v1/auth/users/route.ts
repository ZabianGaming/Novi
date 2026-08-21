import { EnrollmentError, listServerUsers } from "@/modules/accounts/enrollment";
import { getNoviUser } from "@/modules/accounts/supabase-server";

export async function GET() {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to view server users."); if (actor.role !== "owner") return problem(403, "owner_required", "Only the server owner can view user access.");
  try { return Response.json({ users: await listServerUsers() }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof EnrollmentError ? problem(error.status, error.code, error.message) : problem(502, "user_list_failed", "Novi could not load server users."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "User administration error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
