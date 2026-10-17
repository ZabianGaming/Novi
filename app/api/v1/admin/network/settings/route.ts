import { cloudConfigurationEnabled, ConfigurationStorageError } from "@/modules/settings/server-configuration";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { loadConnectionSettings, saveConnectionSettings } from "@/modules/network/connections";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() {
  const access = await owner(); if (access instanceof Response) return access;
  try { return Response.json({ settings: await loadConnectionSettings(access.database) }, { headers: { "cache-control": "private, no-store" } }); } catch (error) { if (error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message); throw error; }
}
export async function PUT(request: Request) {
  const access = await owner(); if (access instanceof Response) return access;
  let input: unknown; try { input = await request.json(); } catch { return problem(400, "invalid_network_settings", "A JSON settings document is required."); }
  try { return Response.json({ settings: await saveConnectionSettings(access.database, input) }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { if (error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message); return problem(400, "invalid_network_settings", error instanceof Error ? error.message : "Network settings are invalid."); }
}
async function owner() { const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to manage connections."); if (user.role !== "owner") return problem(403, "owner_required", "Only the server owner can manage connections."); const database = getRuntimeBindings().DB; if (!database && !cloudConfigurationEnabled()) return problem(503, "settings_storage_unavailable", "Settings storage is unavailable."); return { user, database }; }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Network settings error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
