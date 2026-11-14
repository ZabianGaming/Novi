import { getNoviUser } from "@/modules/accounts/supabase-server";
import { noContent } from "@/modules/http/problem";

/** Legacy settings feed. Visible-pane REST refreshes replaced this subscription.
 * A 204 tells old EventSource clients to stop reconnecting, without a DB poll. */
export async function GET() {
  const user = await getNoviUser();
  if (!user) return new Response("Authentication required.", { status: 401 });
  return noContent();
}
