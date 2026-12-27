import type { User } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "./supabase-server";
import { getSupabaseAuthConfiguration } from "./supabase-config";
import { roleForClaims, type AccountRole } from "./roles";
import { belongsToAnotherServer, grantsServerAccess } from "./server-access";
import { accessGrant, createSetupToken, parseSetupToken, pendingSetup, setupLifetime, setupLinkState, type SetupKind, type SetupLinkState } from "./setup-link";

export class EnrollmentError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status = 502, code = "enrollment_failed") { super(message); this.name = "EnrollmentError"; this.status = status; this.code = code; }
}

export type SetupLinkResult = { state: "added"; email: string } | { state: "invited" | "reset"; email: string; link: string; lifetime: string };

/**
 * Creates the link an administrator passes on so someone can choose a password.
 * Whoever holds the link controls the account, so only the owner may create one
 * for an admin or for an account that also belongs to another server. Someone
 * already active on another server is only given access here and keeps their password.
 */
export async function createSetupLink(email: string, displayName: string, origin: string, actorRole: AccountRole): Promise<SetupLinkResult> {
  const auth = getSupabaseAuthConfiguration(); const admin = createSupabaseAdminClient();
  if (!auth.configured || !admin) throw new EnrollmentError("Supabase account provisioning is unavailable.", 503, "supabase_unavailable");
  const existing = await findUserByEmail(email);
  const before: Record<string, unknown> = existing?.app_metadata || {};
  const active = Boolean(existing?.email_confirmed_at) && before.novi_access === true && pendingSetup(before)?.kind !== "invite";
  const grant = accessGrant(before, auth.serverId, email === auth.ownerEmail);
  if (existing && active && !grantsServerAccess(before, auth.serverId)) {
    const added = await admin.auth.admin.updateUserById(existing.id, { app_metadata: grant });
    if (added.error) throw new EnrollmentError("Novi could not grant this account server access.");
    return { state: "added", email };
  }
  if (actorRole !== "owner" && (roleForClaims(email, before.novi_access === true ? before : {}, auth.ownerEmail) !== "member" || belongsToAnotherServer(before, auth.serverId))) throw new EnrollmentError("Only the server owner can create a link for this account.", 403, "owner_required");
  let user = existing;
  if (!user) {
    const added = await admin.auth.admin.createUser({ email, email_confirm: false, user_metadata: { display_name: displayName || email.split("@")[0] } });
    if (added.error || !added.data.user) throw new EnrollmentError(added.error ? `Supabase could not create the account: ${added.error.message}` : "Supabase could not create the account.", 502, "supabase_account_failed");
    user = added.data.user;
  }
  const kind: SetupKind = active ? "reset" : "invite";
  const { token, pending } = createSetupToken(user.id, kind);
  const saved = await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...grant, novi_setup: pending }, ...(existing && displayName && kind === "invite" ? { user_metadata: { display_name: displayName } } : {}) });
  if (saved.error) { if (!existing) await admin.auth.admin.deleteUser(user.id); throw new EnrollmentError("Novi could not grant this account server access."); }
  const link = new URL("/join/setup", origin); link.searchParams.set("token", token);
  return { state: kind === "reset" ? "reset" : "invited", email, link: link.toString(), lifetime: setupLifetime(kind) };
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
  if (state === "expired") return "This link has expired. Ask the server owner for a new one.";
  if (state === "replaced") return "This link was replaced by a newer one. Use the latest link the server owner gave you.";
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

function cleanName(value: unknown) { return typeof value === "string" && value.trim() ? value.trim().slice(0, 60) : null; }
