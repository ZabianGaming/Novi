import { EnrollmentError, listServerUsers, setUserRole } from "@/modules/accounts/enrollment";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";

export async function GET() {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to view server users."); if (!isAdmin(actor)) return problem(403, "admin_required", "Only server administrators can view user access.");
  try { return Response.json({ users: await listServerUsers() }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof EnrollmentError ? problem(error.status, error.code, error.message) : problem(502, "user_list_failed", "Novi could not load server users."); }
}
export async function PATCH(request: Request) {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to change user roles."); if (actor.role !== "owner") return problem(403, "owner_required", "Only the server owner can change user roles.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const userId = typeof item.userId === "string" ? item.userId : "";
  const role = item.role === "admin" || item.role === "member" ? item.role : null;
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !role) return problem(400, "invalid_role_change", "A valid user ID and role are required.");
  if (userId === actor.id) return problem(409, "owner_role_immutable", "You cannot change your own role.");
  try { return Response.json(await setUserRole(userId, role), { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof EnrollmentError ? problem(error.status, error.code, error.message) : problem(502, "role_change_failed", "Novi could not change this user's role."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "User administration error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
