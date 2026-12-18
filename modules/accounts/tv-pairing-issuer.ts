import type { SupabaseClient } from "@supabase/supabase-js";
import { TvPairingError } from "./tv-pairing.ts";
import { grantsServerAccess } from "./server-access.ts";
import type { SupabaseAuthConfiguration } from "./supabase-config";

export function pairingIssuer(admin: SupabaseClient, config: SupabaseAuthConfiguration) {
  async function account(id: string) {
    const { data, error } = await admin.auth.admin.getUserById(id);
    if (error) throw new TvPairingError(503, "pairing_account_unavailable", "Could not check your account. Try again.");
    const user = data.user, app = user?.app_metadata || {};
    if (!user || user.id !== id || !user.email || !user.email_confirmed_at ||
        (user.banned_until && Date.parse(user.banned_until) > Date.now()) ||
        !(user.email.toLowerCase() === config.ownerEmail || grantsServerAccess(app, config.serverId))) {
      throw new TvPairingError(403, "pairing_access_denied", "This account no longer has access to Novi.");
    }
    const factors = await admin.auth.admin.mfa.listFactors({ userId: id });
    if (factors.error) throw new TvPairingError(503, "pairing_account_unavailable", "Could not check account security. Try again.");
    if (factors.data.factors.some(factor => factor.status === "verified")) {
      throw new TvPairingError(403, "pairing_mfa_required", "Use password sign-in for accounts with two-step verification.");
    }
    return user;
  }
  return {
    authorize: async (id: string) => { await account(id); },
    issue: async (id: string) => {
      const user = await account(id);
      const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email! });
      if (error || data.user?.id !== id || !/^[a-zA-Z0-9_-]{32,2048}$/.test(data.properties?.hashed_token || "")) {
        throw new TvPairingError(503, "pairing_issue_failed", "Could not sign in this TV. Get a new code.");
      }
      return { userId: id, tokenHash: data.properties.hashed_token };
    },
  };
}
