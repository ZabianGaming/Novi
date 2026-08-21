import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { AuthCallbackClient } from "./auth-callback-client";

export const dynamic = "force-dynamic";

export default function AuthCallbackPage() {
  const configuration = getSupabaseAuthConfiguration();
  return <AuthCallbackClient configured={configuration.configured} url={configuration.url} publishableKey={configuration.publishableKey} />;
}
