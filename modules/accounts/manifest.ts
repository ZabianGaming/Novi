import type { ModuleManifest } from "../types";
import { getSupabaseAuthConfiguration } from "./supabase-config";

export const accountManifest: ModuleManifest = {
  moduleId: "accounts",
  name: "User accounts",
  version: "0.2.0",
  description: "Supabase-backed invite-only server access with a local-owner development fallback.",
  dependencies: ["core"],
  featureFlags: ["accounts.local-profile", "accounts.scoped-history", "accounts.active-profile", "accounts.supabase", "accounts.invite-only"],
  apiNamespaces: ["/api/v1/auth"],
  permissions: ["profile:read", "profile:manage-own", "users:invite"],
  commands: ["CreateProfile", "SelectProfile", "InviteUser", "SignIn", "SignOut"],
  events: { publishes: ["ActiveProfileChanged.v1", "UserInvited.v1"], consumes: [] },
  state: "enabled",
  health: () => getSupabaseAuthConfiguration().configured ? { healthy: true } : { healthy: true, reason: "Supabase is not configured; local-owner development access is active." },
};
