import { handleTvPairing } from "@/modules/accounts/tv-pairing-http";
import { TvPairingService, TvPairingError } from "@/modules/accounts/tv-pairing";
import { cloudTvPairingStore } from "@/modules/accounts/tv-pairing-cloud";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { createSupabaseServerClient } from "@/modules/accounts/supabase-server";

const dependencies = {
  enabled: () => process.env.NOVI_TV_PAIRING_ENABLED === "true",
  service() {
    const config = getSupabaseAuthConfiguration();
    if (!config.configured || !config.secretKey) throw new TvPairingError(503, "pairing_unavailable", "TV sign-in is unavailable.");
    return new TvPairingService(config.serverId, config.secretKey, cloudTvPairingStore);
  },
  async user() {
    const client = await createSupabaseServerClient();
    if (!client) return null;
    const { data, error } = await client.auth.getUser();
    const user = data?.user, config = getSupabaseAuthConfiguration();
    if (error || !user || !config.configured) return null;
    const app = user.app_metadata || {};
    return user.email?.toLowerCase() === config.ownerEmail || (app.novi_access === true && app.novi_server_id === config.serverId) ? { id: user.id } : null;
  },
};
async function handle(request: Request, context: { params: Promise<{ operation: string }> }) {
  return handleTvPairing(request, (await context.params).operation, dependencies);
}
export { handle as POST, handle as GET, handle as OPTIONS };
