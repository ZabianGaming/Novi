import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { createSupabaseAdminClient, createSupabaseServerClient, getNoviUser } from "@/modules/accounts/supabase-server";
import { AccountAccessError, ensureDashboardAccess } from "@/modules/accounts/dashboard-access";
import { fetchSupabaseAuthSettings } from "@/modules/accounts/supabase-auth-settings";

export async function POST() {
  const configuration = getSupabaseAuthConfiguration();
  if (!configuration.configured) return result(503, "Authentication setup is incomplete.");
  try {
    const client = await createSupabaseServerClient();
    if (!client) return result(503, "Authentication is unavailable.");
    if (await getNoviUser(client)) return Response.json({ refreshRequired: false }, { headers: { "cache-control": "private, no-store" } });
    const identity = await client.auth.getUser();
    if (identity.error || !identity.data.user) return result(401, "Your sign-in session could not be verified. Try signing in again.");
    const admin = createSupabaseAdminClient();
    if (!admin) return result(503, "Account administration is unavailable.");
    const current = await admin.auth.admin.getUserById(identity.data.user.id);
    if (current.error || !current.data.user) return result(503, "Novi could not verify account access. Try again.");
    await ensureDashboardAccess(current.data.user, configuration.serverId, {
      async settings() {
        try { return await fetchSupabaseAuthSettings(configuration.url!, configuration.publishableKey!); }
        catch { throw new AccountAccessError(503, "Novi could not read Supabase signup settings. Try again shortly."); }
      },
      async save(id, app_metadata) {
        const saved = await admin.auth.admin.updateUserById(id, { app_metadata });
        if (saved.error) throw new AccountAccessError(503, "Novi could not save account access. Ask the owner to check Supabase account administration.");
      },
    });
    return Response.json({ refreshRequired: true }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return error instanceof AccountAccessError ? result(error.status, error.message) : result(503, "Novi could not confirm account access. Try again shortly.");
  }
}

function result(status: number, detail: string) { return Response.json({ detail }, { status, headers: { "cache-control": "private, no-store" } }); }
