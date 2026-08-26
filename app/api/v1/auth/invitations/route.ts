import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { EnrollmentError, provisionPasswordSetup } from "@/modules/accounts/enrollment";
import { isAdmin } from "@/modules/accounts/roles";
import { publicRequestOrigin } from "@/modules/accounts/request-origin";

export async function POST(request: Request) {
  const configuration = getSupabaseAuthConfiguration();
  if (!configuration.configured) return problem(503, "supabase_not_configured", "Supabase invite authentication is not configured.");
  const actor = await getNoviUser();
  if (!actor) return problem(401, "authentication_required", "Sign in to invite a Novi user.");
  if (!isAdmin(actor)) return problem(403, "admin_required", "Only Novi server administrators can invite users.");
  let value: unknown;
  try { value = await request.json(); } catch { return problem(400, "invalid_invitation", "A JSON invitation is required."); }
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const displayName = typeof input.displayName === "string" ? input.displayName.trim().slice(0, 60) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return problem(400, "invalid_invitation_email", "Enter a valid email address.");
  if (email === configuration.ownerEmail) return problem(409, "owner_already_has_access", "The owner already has access to this Novi server.");
  try { const result = await provisionPasswordSetup(email, displayName, publicRequestOrigin(request)); return Response.json({ state: result.state, email, displayName: displayName || email.split("@")[0] }, { status: 201, headers: { "cache-control": "private, no-store" } }); }
  catch (error) { return error instanceof EnrollmentError ? problem(error.status === 502 ? 424 : error.status, error.code, error.message) : problem(424, "invitation_failed", "Novi could not send the account setup email."); }
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Invitation error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
