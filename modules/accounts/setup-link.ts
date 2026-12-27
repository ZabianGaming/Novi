import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { grantsServerAccess } from "./server-access.ts";

/** `invite` finishes a new account; `reset` replaces the password of one already in use. */
export type SetupKind = "invite" | "reset";
export interface PendingSetup { kind: SetupKind; hash: string; expiresAt: string }
export type SetupLinkState = "valid" | "used" | "expired" | "replaced" | "invalid";

interface SetupAccount { id: string; email_confirmed_at?: string | null; app_metadata?: Record<string, unknown> }

const HOUR = 60 * 60_000;
const LIFETIME: Record<SetupKind, { milliseconds: number; label: string }> = {
  invite: { milliseconds: 7 * 24 * HOUR, label: "7 days" },
  reset: { milliseconds: 24 * HOUR, label: "24 hours" },
};

export function setupLifetime(kind: SetupKind) { return LIFETIME[kind].label; }

/**
 * A link token bound to one account. Only its hash is stored, in the server-only
 * `novi_setup` metadata, so opening the link consumes nothing: it works until a
 * password is saved, a newer link replaces it, or it expires.
 */
export function createSetupToken(userId: string, kind: SetupKind, now = Date.now()): { token: string; pending: PendingSetup } {
  const secret = randomBytes(32).toString("base64url");
  return { token: `${userId}.${secret}`, pending: { kind, hash: hash(secret), expiresAt: new Date(now + LIFETIME[kind].milliseconds).toISOString() } };
}

export function parseSetupToken(value: unknown) {
  const match = typeof value === "string" ? /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i.exec(value) : null;
  return match ? { userId: match[1], secret: match[2] } : null;
}

export function pendingSetup(app: Record<string, unknown> | null | undefined): PendingSetup | null {
  const value = app?.novi_setup as Partial<PendingSetup> | null | undefined;
  return value && typeof value === "object" && (value.kind === "invite" || value.kind === "reset") && typeof value.hash === "string" && typeof value.expiresAt === "string" ? value as PendingSetup : null;
}

export function setupLinkState(account: SetupAccount, secret: string, serverId: string, now = Date.now()): SetupLinkState {
  if (!grantsServerAccess(account.app_metadata, serverId)) return "invalid";
  const pending = pendingSetup(account.app_metadata);
  if (!pending) return account.email_confirmed_at ? "used" : "invalid";
  const expected = Buffer.from(pending.hash), actual = Buffer.from(hash(secret));
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return "replaced";
  return Date.parse(pending.expiresAt) > now ? "valid" : "expired";
}

/**
 * Metadata changes that give an account access to `serverId`. Accounts that
 * already have access keep it unchanged, and a member of another server gains
 * this one as an additional server. Neither their role nor their home server moves.
 */
export function accessGrant(app: Record<string, unknown>, serverId: string, owner = false): Record<string, unknown> {
  if (grantsServerAccess(app, serverId)) return {};
  if (app.novi_access === true && typeof app.novi_server_id === "string" && app.novi_server_id) {
    const additional = Array.isArray(app.novi_additional_server_ids) ? app.novi_additional_server_ids : [];
    return { novi_additional_server_ids: [...additional, serverId] };
  }
  return { novi_access: true, novi_server_id: serverId, novi_role: owner ? "owner" : "member", novi_additional_server_ids: null };
}

function hash(secret: string) { return createHash("sha256").update(secret).digest("hex"); }
