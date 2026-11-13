import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { json } from "@/modules/http/problem";

export function GET() {
  const configuration = getSupabaseAuthConfiguration();
  return json({ provider: "supabase", configured: configuration.configured, url: configuration.url, publishableKey: configuration.publishableKey });
}
