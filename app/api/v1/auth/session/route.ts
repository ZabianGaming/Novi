import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { getNoviUser } from "@/modules/accounts/supabase-server";

export async function GET() {
  const configured = getSupabaseAuthConfiguration().configured;
  return Response.json({ configured, user: await getNoviUser() }, { headers: { "cache-control": "private, no-store" } });
}
