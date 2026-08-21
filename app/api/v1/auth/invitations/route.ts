import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { createSupabaseAdminClient, getNoviUser } from "@/modules/accounts/supabase-server";

export async function POST(request: Request) {
  const configuration = getSupabaseAuthConfiguration();
  if (!configuration.configured) return problem(503, "supabase_not_configured", "Supabase invite authentication is not configured.");
  const actor = await getNoviUser();
  if (!actor) return problem(401, "authentication_required", "Sign in to invite a Novi user.");
  if (actor.role !== "owner") return problem(403, "owner_required", "Only the Novi server owner can invite users.");
  let value: unknown;
  try { value = await request.json(); } catch { return problem(400, "invalid_invitation", "A JSON invitation is required."); }
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const displayName = typeof input.displayName === "string" ? input.displayName.trim().slice(0, 60) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return problem(400, "invalid_invitation_email", "Enter a valid email address.");
  if (email === configuration.ownerEmail) return problem(409, "owner_already_has_access", "The owner already has access to this Novi server.");
  const admin = createSupabaseAdminClient();
  if (!admin) return problem(503, "supabase_admin_unavailable", "Supabase administration is unavailable.");
  const callback = new URL("/auth/callback", configuredOrigin(request));
  callback.searchParams.set("next", "/account/setup");
  const invitation = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: callback.toString(), data: { display_name: displayName || email.split("@")[0] } });
  if (invitation.error || !invitation.data.user) return problem(invitation.error?.status || 502, "supabase_invitation_failed", invitation.error?.message || "Supabase could not send the invitation.");
  const user = invitation.data.user;
  const authorization = await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...user.app_metadata, novi_access: true, novi_server_id: configuration.serverId, novi_role: "member" } });
  if (authorization.error) return problem(502, "invitation_authorization_failed", "The invitation was created, but Novi could not grant server access. Review the user in Supabase before retrying.");
  return Response.json({ state: "invited", email, displayName: displayName || email.split("@")[0] }, { status: 201, headers: { "cache-control": "private, no-store" } });
}

function configuredOrigin(request: Request) {
  const configured = process.env.NOVI_PUBLIC_URL;
  if (configured) { try { const url = new URL(configured); if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return url.origin; } catch { /* Use request origin. */ } }
  return new URL(request.url).origin;
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Invitation error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
