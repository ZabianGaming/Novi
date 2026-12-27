import type { User } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "./supabase-server";
import { getSupabaseAuthConfiguration } from "./supabase-config";
import { getEnrollmentConfiguration } from "./enrollment-config";
import { roleForClaims } from "./roles";
import { grantsServerAccess } from "./server-access";
import { accessGrant, createSetupToken, parseSetupToken, pendingSetup, setupLifetime, setupLinkState, type SetupKind, type SetupLinkState } from "./setup-link";

export class EnrollmentError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status = 502, code = "enrollment_failed") { super(message); this.name = "EnrollmentError"; this.status = status; this.code = code; }
}

/** Emails a link for choosing a password. The account, its access and any earlier link stay as they were if that fails. */
export async function provisionPasswordSetup(email: string, displayName = "", publicOrigin?: string) {
  const auth = getSupabaseAuthConfiguration(); const enrollment = getEnrollmentConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase account provisioning is unavailable.", 503, "supabase_unavailable");
  if (!enrollment.resendApiKey) throw new EnrollmentError("Resend email delivery is not configured.", 503, "resend_unavailable");
  const origin = publicOrigin || process.env.NOVI_PUBLIC_URL;
  if (!origin) throw new EnrollmentError("Novi's public URL is not configured.", 503, "public_url_unavailable");
  const existing = await findUserByEmail(email);
  let user = existing;
  if (!user) {
    const added = await admin.auth.admin.createUser({ email, email_confirm: false, user_metadata: { display_name: displayName || email.split("@")[0] } });
    if (added.error || !added.data.user) throw new EnrollmentError(added.error ? `Supabase could not create the account: ${added.error.message}` : "Supabase could not create the account.", 502, "supabase_account_failed");
    user = added.data.user;
  }
  const before: Record<string, unknown> = user.app_metadata || {};
  // An account in use elsewhere, or already here, gets a password reset; anyone else is still being invited.
  const kind: SetupKind = user.email_confirmed_at && before.novi_access === true && pendingSetup(before)?.kind !== "invite" ? "reset" : "invite";
  const { token, pending } = createSetupToken(user.id, kind);
  const changes: Record<string, unknown> = { ...accessGrant(before, auth.serverId, email === auth.ownerEmail), novi_setup: pending };
  const undo = async () => {
    if (!existing) await admin.auth.admin.deleteUser(user.id);
    // Supabase merges app_metadata and removes keys set to null.
    else await admin.auth.admin.updateUserById(user.id, { app_metadata: Object.fromEntries(Object.keys(changes).map((key) => [key, before[key] ?? null])) });
  };
  const saved = await admin.auth.admin.updateUserById(user.id, { app_metadata: changes, ...(existing && displayName && kind === "invite" ? { user_metadata: { display_name: displayName } } : {}) });
  if (saved.error) { if (!existing) await undo(); throw new EnrollmentError("Novi could not grant this account server access."); }
  const link = new URL("/join/setup", origin); link.searchParams.set("token", token);
  try { await sendSetupEmail(email, displayName || cleanName(user.user_metadata?.display_name) || email.split("@")[0], link.toString(), kind); }
  catch (error) { await undo(); throw error; }
  return { id: user.id, email, state: kind === "reset" ? "recovery-sent" as const : "invited" as const };
}

/** The account a setup link belongs to, and whether the link can still set its password. */
export async function readSetupLink(token: unknown): Promise<{ state: SetupLinkState; user: User | null }> {
  const auth = getSupabaseAuthConfiguration(); const admin = createSupabaseAdminClient(); const parsed = parseSetupToken(token);
  if (!parsed) return { state: "invalid", user: null };
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase account provisioning is unavailable.", 503, "supabase_unavailable");
  const found = await admin.auth.admin.getUserById(parsed.userId);
  if (found.error && found.error.status !== 404) throw new EnrollmentError("Novi could not check this link. Try again shortly.", 503, "supabase_unavailable");
  const user = found.data?.user;
  if (!user?.email) return { state: "invalid", user: null };
  const state = setupLinkState(user, parsed.secret, auth.serverId);
  return { state, user: state === "valid" ? user : null };
}

/** Saves the chosen password, activates the account and retires the link in one update. */
export async function completePasswordSetup(token: unknown, password: string, displayName: string) {
  const { state, user } = await readSetupLink(token);
  if (!user) throw new EnrollmentError(setupLinkMessage(state), 410, `setup_link_${state}`);
  const saved = await createSupabaseAdminClient()!.auth.admin.updateUserById(user.id, { password, email_confirm: true, user_metadata: { display_name: displayName }, app_metadata: { novi_setup: null } });
  if (saved.error) throw new EnrollmentError(saved.error.code === "weak_password" ? saved.error.message : "Novi could not save your password. Try again shortly.", saved.error.code === "weak_password" ? 400 : 503, "setup_failed");
  return { email: user.email! };
}

export function setupLinkMessage(state: SetupLinkState) {
  if (state === "used") return "Your account is already set up. Sign in with your email and password.";
  if (state === "expired") return "This link has expired. Ask the server owner for a new invitation.";
  if (state === "replaced") return "A newer link has been sent. Use the link in your most recent Novi email.";
  return "This link is not valid. Ask the server owner for a new invitation.";
}

export async function listServerUsers() {
  const auth = getSupabaseAuthConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase user administration is unavailable.", 503, "supabase_unavailable");
  const users: User[] = [];
  for (let page = 1; page <= 10; page += 1) { const result = await admin.auth.admin.listUsers({ page, perPage: 100 }); if (result.error) throw new EnrollmentError(result.error.message); users.push(...result.data.users); if (result.data.users.length < 100) break; }
  return users.filter((user) => user.email?.toLowerCase() === auth.ownerEmail || grantsServerAccess(user.app_metadata, auth.serverId)).map((user) => ({ id: user.id, email: user.email || "", displayName: cleanName(user.user_metadata?.display_name) || user.email?.split("@")[0] || "User", role: roleForClaims(user.email || "", user.app_metadata || {}, auth.ownerEmail), state: user.email_confirmed_at && pendingSetup(user.app_metadata)?.kind !== "invite" ? "active" as const : "pending" as const, createdAt: user.created_at, lastSignInAt: user.last_sign_in_at || null })).sort((left, right) => rank(left.role) - rank(right.role) || left.email.localeCompare(right.email));
}

export async function setUserRole(userId: string, role: "admin" | "member") {
  const auth = getSupabaseAuthConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase user administration is unavailable.", 503, "supabase_unavailable");
  const found = await admin.auth.admin.getUserById(userId);
  if (found.error || !found.data.user) throw new EnrollmentError("That user does not exist on this server.", 404, "user_not_found");
  const user = found.data.user;
  if ((user.email || "").toLowerCase() === auth.ownerEmail) throw new EnrollmentError("The server owner's role cannot be changed.", 409, "owner_role_immutable");
  if (!grantsServerAccess(user.app_metadata, auth.serverId)) throw new EnrollmentError("That user does not have access to this server.", 404, "user_not_found");
  const updated = await admin.auth.admin.updateUserById(userId, { app_metadata: { ...user.app_metadata, novi_role: role } });
  if (updated.error) throw new EnrollmentError("Novi could not change this user's role.");
  return { id: userId, role };
}

function rank(role: "owner" | "admin" | "member") { return role === "owner" ? 0 : role === "admin" ? 1 : 2; }
async function findUserByEmail(email: string) { const users = await listAllUsers(); return users.find((user) => user.email?.toLowerCase() === email) || null; }
async function listAllUsers() { const admin = createSupabaseAdminClient(); if (!admin) return []; const users: User[] = []; for (let page = 1; page <= 10; page += 1) { const result = await admin.auth.admin.listUsers({ page, perPage: 100 }); if (result.error) throw new EnrollmentError(result.error.message); users.push(...result.data.users); if (result.data.users.length < 100) break; } return users; }

async function sendSetupEmail(email: string, displayName: string, link: string, kind: SetupKind) {
  const configuration = getEnrollmentConfiguration(); const copy = setupCopy(displayName, kind);
  const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${configuration.resendApiKey}`, "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ from: configuration.resendFrom, to: [email], subject: copy.subject, html: emailHtml(copy, link), text: `${copy.body}\n\n${link}\n\n${copy.note}` }), redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) { const payload = await response.json().catch(() => ({})) as { message?: string }; const domain = response.status === 403 ? " Verify RESEND_FROM_EMAIL uses a domain verified in Resend." : ""; throw new EnrollmentError(`${payload.message || "Resend could not deliver the password setup email."}${domain}`, response.status === 429 ? 429 : 502, "resend_delivery_failed"); }
}
function setupCopy(displayName: string, kind: SetupKind) {
  const lifetime = setupLifetime(kind);
  return kind === "invite"
    ? { subject: "Set up your Novi account", title: `Welcome, ${displayName}.`, body: "Your email has been approved for this Novi server. Create your password to finish setting up your account.", button: "Create password", note: `This link works for ${lifetime}, until you create your password. If you did not request access, ignore this email.` }
    : { subject: "Choose a new Novi password", title: `Hello, ${displayName}.`, body: "You already have a Novi account. Use this link to choose a new password for it.", button: "Choose password", note: `This link works for ${lifetime}, until you choose a new password. To keep your current password, ignore this email.` };
}
function emailHtml(copy: ReturnType<typeof setupCopy>, link: string) { return `<!doctype html><html><body style="margin:0;background:#0b0b0b;color:#fff;font-family:Arial,sans-serif"><div style="max-width:560px;margin:auto;padding:48px 24px"><div style="color:#e50914;font-size:30px;font-weight:800;letter-spacing:4px">NOVI</div><h1 style="font-size:28px">${escape(copy.title)}</h1><p style="color:#c7c7c7;line-height:1.6">${escape(copy.body)}</p><a href="${escape(link)}" style="display:inline-block;margin:20px 0;padding:14px 22px;border-radius:6px;background:#e50914;color:#fff;text-decoration:none;font-weight:700">${escape(copy.button)}</a><p style="color:#777;font-size:13px">${escape(copy.note)}</p></div></body></html>`; }
function escape(value: string) { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!)); }
function cleanName(value: unknown) { return typeof value === "string" && value.trim() ? value.trim().slice(0, 60) : null; }
