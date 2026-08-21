import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";

export function GET() {
  const configuration = getSupabaseAuthConfiguration();
  return Response.json({ provider: "supabase", configured: configuration.configured, url: configuration.url, publishableKey: configuration.publishableKey }, { headers: { "cache-control": "private, no-store" } });
}
