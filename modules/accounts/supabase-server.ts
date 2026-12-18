import { AsyncLocalStorage } from "node:async_hooks";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseAuthConfiguration } from "./supabase-config";
import { roleForClaims, type AccountRole } from "./roles";
import { grantsServerAccess } from "./server-access";

interface NoviUser { id: string; email: string; displayName: string; role: AccountRole; }

const verifiedAccount = new AsyncLocalStorage<{ client: SupabaseClient; user: NoviUser; authUser?: User }>();

/** `authUser` is the account the caller just fetched with `auth.getUser()`, reused instead of fetching it again. */
export function withVerifiedNoviAccount<T>(client: SupabaseClient, user: NoviUser, run: () => T, authUser?: User): T {
  return verifiedAccount.run({ client, user, authUser }, run);
}

/** The current account as fetched for this request, when the caller verified it with `auth.getUser()`. */
export function verifiedAuthUser(client: SupabaseClient | null | undefined): User | null {
  const scoped = verifiedAccount.getStore();
  return scoped?.authUser && client === scoped.client ? scoped.authUser : null;
}

/** The account tests act as when sign-in is bypassed (`NOVI_AUTH_DISABLED_FOR_TESTS`). */
export const TEST_ACCOUNT: NoviUser = { id: "00000000-0000-4000-8000-000000000001", email: "owner@novi.invalid", displayName: "Owner", role: "owner" };

export async function createSupabaseServerClient() {
  const scoped = verifiedAccount.getStore();
  if (scoped) return scoped.client;
  const configuration = getSupabaseAuthConfiguration();
  if (!configuration.url || !configuration.publishableKey) return null;
  if (configuration.testMode) {
    // The test project accepts the suite's token for the test account; there are no cookies outside a request.
    const token = process.env.NOVI_TEST_SUPABASE_TOKEN;
    if (!token) return null;
    const client = createClient(configuration.url, configuration.publishableKey, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
    const { error } = await client.auth.setSession({ access_token: token, refresh_token: "test-mode" });
    return error ? null : client;
  }
  const cookieStore = await cookies();
  return createServerClient(configuration.url, configuration.publishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(values) { try { for (const { name, value, options } of values) cookieStore.set(name, value, options); } catch { /* Server Components cannot write refreshed cookies. */ } },
    },
  });
}

export function createSupabaseAdminClient() {
  const configuration = getSupabaseAuthConfiguration();
  if (!configuration.url || !configuration.secretKey) return null;
  return createClient(configuration.url, configuration.secretKey, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
}

export async function getNoviUser(client?: SupabaseClient | null): Promise<NoviUser | null> {
  const scoped = verifiedAccount.getStore();
  if (scoped && (!client || client === scoped.client)) return scoped.user;
  const configuration = getSupabaseAuthConfiguration();
  if (configuration.testMode) return TEST_ACCOUNT;
  if (!configuration.configured) return null;
  const supabase = client ?? await createSupabaseServerClient();
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims) return null;
  const claims = data.claims as Record<string, unknown>;
  const id = typeof claims.sub === "string" ? claims.sub : "";
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  if (!id || !email) return null;
  const owner = email === configuration.ownerEmail;
  const app = claims.app_metadata && typeof claims.app_metadata === "object" ? claims.app_metadata as Record<string, unknown> : {};
  const invited = grantsServerAccess(app, configuration.serverId);
  if (!owner && !invited) return null;
  const user = claims.user_metadata && typeof claims.user_metadata === "object" ? claims.user_metadata as Record<string, unknown> : {};
  const displayName = typeof user.display_name === "string" && user.display_name.trim() ? user.display_name.trim().slice(0, 60) : email.split("@")[0];
  return { id, email, displayName, role: roleForClaims(email, app, configuration.ownerEmail) };
}
