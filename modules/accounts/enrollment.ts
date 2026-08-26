import type { User } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "./supabase-server";
import { getSupabaseAuthConfiguration } from "./supabase-config";
import { getEnrollmentConfiguration } from "./enrollment-config";
import { roleForClaims } from "./roles";

export class EnrollmentError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status = 502, code = "enrollment_failed") { super(message); this.name = "EnrollmentError"; this.status = status; this.code = code; }
}

export async function provisionPasswordSetup(email: string, displayName = "", publicOrigin?: string) {
  const auth = getSupabaseAuthConfiguration(); const enrollment = getEnrollmentConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase account provisioning is unavailable.", 503, "supabase_unavailable");
  if (!enrollment.resendApiKey) throw new EnrollmentError("Resend email delivery is not configured.", 503, "resend_unavailable");
  let existing = await findUserByEmail(email); let created = false;
  if (existing && !existing.email_confirmed_at) { const removed = await admin.auth.admin.deleteUser(existing.id); if (removed.error) throw new EnrollmentError("The pending account could not be refreshed."); existing = null; }
  const redirect = new URL("/auth/callback", publicOrigin || process.env.NOVI_PUBLIC_URL || auth.url!); redirect.searchParams.set("next", "/account/setup");
  const generated = await admin.auth.admin.generateLink(existing ? { type: "recovery", email, options: { redirectTo: redirect.toString() } } : { type: "invite", email, options: { redirectTo: redirect.toString(), data: { display_name: displayName || email.split("@")[0] } } });
  if (generated.error || !generated.data.user || !generated.data.properties?.action_link) throw new EnrollmentError(generated.error ? `Supabase could not create the password setup link: ${generated.error.message}` : "Supabase could not create the password setup link.", 502, "supabase_link_failed");
  const generatedRedirect = actionRedirect(generated.data.properties.action_link);
  if (generatedRedirect !== redirect.origin) {
    if (!existing) await admin.auth.admin.deleteUser(generated.data.user.id);
    throw new EnrollmentError(`Supabase replaced Novi's public callback with ${generatedRedirect || "an invalid URL"}. Set the Supabase Site URL to ${redirect.origin} and allow ${redirect.origin}/auth/callback in Authentication URL Configuration.`, 503, "supabase_redirect_misconfigured");
  }
  const user = generated.data.user; created = !existing;
  const authorization = await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...user.app_metadata, novi_access: true, novi_server_id: auth.serverId, novi_role: email === auth.ownerEmail ? "owner" : "member" }, user_metadata: { ...user.user_metadata, display_name: displayName || user.user_metadata?.display_name || email.split("@")[0] } });
  if (authorization.error) { if (created) await admin.auth.admin.deleteUser(user.id); throw new EnrollmentError("Novi could not grant this account server access."); }
  try { await sendSetupEmail(email, displayName || email.split("@")[0], generated.data.properties.action_link); }
  catch (error) { if (created) await admin.auth.admin.deleteUser(user.id); throw error; }
  return { id: user.id, email, state: existing ? "recovery-sent" as const : "invited" as const };
}

export async function listServerUsers() {
  const auth = getSupabaseAuthConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase user administration is unavailable.", 503, "supabase_unavailable");
  const users: User[] = [];
  for (let page = 1; page <= 10; page += 1) { const result = await admin.auth.admin.listUsers({ page, perPage: 100 }); if (result.error) throw new EnrollmentError(result.error.message); users.push(...result.data.users); if (result.data.users.length < 100) break; }
  return users.filter((user) => user.email?.toLowerCase() === auth.ownerEmail || (user.app_metadata?.novi_access === true && user.app_metadata?.novi_server_id === auth.serverId)).map((user) => ({ id: user.id, email: user.email || "", displayName: cleanName(user.user_metadata?.display_name) || user.email?.split("@")[0] || "User", role: roleForClaims(user.email || "", user.app_metadata || {}, auth.ownerEmail), state: user.email_confirmed_at ? "active" as const : "pending" as const, createdAt: user.created_at, lastSignInAt: user.last_sign_in_at || null })).sort((left, right) => rank(left.role) - rank(right.role) || left.email.localeCompare(right.email));
}

export async function setUserRole(userId: string, role: "admin" | "member") {
  const auth = getSupabaseAuthConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase user administration is unavailable.", 503, "supabase_unavailable");
  const found = await admin.auth.admin.getUserById(userId);
  if (found.error || !found.data.user) throw new EnrollmentError("That user does not exist on this server.", 404, "user_not_found");
  const user = found.data.user;
  if ((user.email || "").toLowerCase() === auth.ownerEmail) throw new EnrollmentError("The server owner's role cannot be changed.", 409, "owner_role_immutable");
  if (user.app_metadata?.novi_server_id !== auth.serverId || user.app_metadata?.novi_access !== true) throw new EnrollmentError("That user does not have access to this server.", 404, "user_not_found");
  const updated = await admin.auth.admin.updateUserById(userId, { app_metadata: { ...user.app_metadata, novi_role: role } });
  if (updated.error) throw new EnrollmentError("Novi could not change this user's role.");
  return { id: userId, role };
}

function rank(role: "owner" | "admin" | "member") { return role === "owner" ? 0 : role === "admin" ? 1 : 2; }
async function findUserByEmail(email: string) { const users = await listAllUsers(); return users.find((user) => user.email?.toLowerCase() === email) || null; }
async function listAllUsers() { const admin = createSupabaseAdminClient(); if (!admin) return []; const users: User[] = []; for (let page = 1; page <= 10; page += 1) { const result = await admin.auth.admin.listUsers({ page, perPage: 100 }); if (result.error) throw new EnrollmentError(result.error.message); users.push(...result.data.users); if (result.data.users.length < 100) break; } return users; }

async function sendSetupEmail(email: string, displayName: string, actionLink: string) {
  const configuration = getEnrollmentConfiguration();
  const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${configuration.resendApiKey}`, "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ from: configuration.resendFrom, to: [email], subject: "Set up your Novi account", html: emailHtml(displayName, actionLink), text: `You have access to a Novi media server. Set your password using this secure link:\n\n${actionLink}\n\nThis link expires and can only be used once.` }), redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) { const payload = await response.json().catch(() => ({})) as { message?: string }; const domain = response.status === 403 ? " Verify RESEND_FROM_EMAIL uses a domain verified in Resend." : ""; throw new EnrollmentError(`${payload.message || "Resend could not deliver the password setup email."}${domain}`, response.status === 429 ? 429 : 502, "resend_delivery_failed"); }
}
function emailHtml(displayName: string, actionLink: string) { return `<!doctype html><html><body style="margin:0;background:#0b0b0b;color:#fff;font-family:Arial,sans-serif"><div style="max-width:560px;margin:auto;padding:48px 24px"><div style="color:#e50914;font-size:30px;font-weight:800;letter-spacing:4px">NOVI</div><h1 style="font-size:28px">Welcome, ${escape(displayName)}.</h1><p style="color:#c7c7c7;line-height:1.6">Your email has been approved for this Novi server. Create your password to finish setting up your account.</p><a href="${escape(actionLink)}" style="display:inline-block;margin:20px 0;padding:14px 22px;border-radius:6px;background:#e50914;color:#fff;text-decoration:none;font-weight:700">Create password</a><p style="color:#777;font-size:13px">This secure link expires and can only be used once. If you did not request access, ignore this email.</p></div></body></html>`; }
function escape(value: string) { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!)); }
function cleanName(value: unknown) { return typeof value === "string" && value.trim() ? value.trim().slice(0, 60) : null; }
function actionRedirect(actionLink: string) { try { const value = new URL(actionLink).searchParams.get("redirect_to"); return value ? new URL(value).origin : null; } catch { return null; } }
