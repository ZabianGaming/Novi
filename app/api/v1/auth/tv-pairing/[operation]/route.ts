import { handleTvPairing } from "@/modules/accounts/tv-pairing-http";
import { TvPairingService, TvPairingError } from "@/modules/accounts/tv-pairing";
import { cloudTvPairingStore } from "@/modules/accounts/tv-pairing-cloud";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { createSupabaseServerClient, createSupabaseAdminClient } from "@/modules/accounts/supabase-server";
import { TvPairingExchange } from "@/modules/accounts/tv-pairing-exchange";
import { pairingIssuer } from "@/modules/accounts/tv-pairing-issuer";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { grantsServerAccess } from "@/modules/accounts/server-access";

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
    return user.email?.toLowerCase() === config.ownerEmail || grantsServerAccess(app, config.serverId) ? { id: user.id } : null;
  },
};
async function handle(request: Request, context: { params: Promise<{ operation: string }> }) {
  const bindingName = "__Host-novi-tv-pairing";
  function exchange() {
    const config = getSupabaseAuthConfiguration(), admin = createSupabaseAdminClient();
    if (!admin || !config.configured) throw new TvPairingError(503, "pairing_unavailable", "Phone sign-in is unavailable.");
    const issuer = pairingIssuer(admin, config);
    return new TvPairingExchange(config.serverId, dependencies.service(), process.env.NOVI_CONFIG_ENCRYPTION_KEY || "", async parameters => {
      const { data, error } = await admin.rpc("novi_tv_pairing_exchange", parameters);
      if (error || !data || typeof data.state !== "string") throw new TvPairingError(503, "pairing_storage_unavailable", "Phone sign-in storage is unavailable.");
      return data;
    }, issuer.authorize, issuer.issue);
  }
  return handleTvPairing(request, (await context.params).operation, {
    ...dependencies,
    async bindBrowser(pairing) {
      const secret = randomBytes(32).toString("base64url");
      await exchange().bind(pairing.id, pairing.deviceSecret, secret);
      (await cookies()).set(bindingName, pairing.id + "." + secret, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: 300 });
    },
    async exchange(body, ack) {
      const cookieStore = await cookies();
      const binding = cookieStore.get(bindingName)?.value.split(".");
      const secret = binding?.length === 2 && binding[0] === body.id ? binding[1] : undefined;
      const service = exchange();
      if (ack) return service.ack(body.id, body.deviceSecret, body.target, secret);
      const config = getSupabaseAuthConfiguration();
      return service.redeem(body.id, body.deviceSecret, body.target, secret, body.target === "browser" ? {
        async userId() {
          const client = await createSupabaseServerClient();
          if (!client) throw new Error("Auth unavailable");
          const { data, error } = await client.auth.getUser();
          if (error && error.name !== "AuthSessionMissingError") throw new TvPairingError(503, "pairing_account_unavailable", "Could not check this browser's account.");
          return data.user?.id || null;
        },
        async verify(grant) {
          const staged: { name: string; value: string; options: CookieOptions }[] = [];
          const client = createServerClient(config.url!, config.publishableKey!, {
            cookies: { getAll: () => cookieStore.getAll(), setAll: values => { staged.push(...values); } },
          });
          const { data, error } = await client.auth.verifyOtp({ token_hash: grant.tokenHash, type: "email" });
          if (error || !data.session || data.user?.id !== grant.userId || data.session.user.id !== grant.userId) throw new Error("TV session verification failed");
          for (const { name, value, options } of staged) cookieStore.set(name, value, options);
        },
      } : undefined);
    },
  });
}
export { handle as POST, handle as GET, handle as OPTIONS };
