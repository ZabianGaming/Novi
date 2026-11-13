import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { json } from "@/modules/http/problem";

export async function GET() {
  const configured = getSupabaseAuthConfiguration().configured;
  return json({ configured, user: await getNoviUser() });
}
