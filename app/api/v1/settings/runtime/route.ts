import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { listRuntimeConfiguration, RuntimeConfigurationError, saveRuntimeConfiguration } from "@/modules/settings/runtime-configuration";
import { ConfigurationStorageError } from "@/modules/settings/server-configuration";

export async function GET() {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  try { return Response.json({ settings: await listRuntimeConfiguration() }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) {
    if (error instanceof ConfigurationStorageError || error instanceof RuntimeConfigurationError) return problem(error.status, error.code, error.message);
    return problem(500, "settings_read_failed", "Novi could not read its application setup.");
  }
}

export async function PUT(request: Request) {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  let input: unknown;
  try { input = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  try { return Response.json({ saved: true, settings: await saveRuntimeConfiguration(input) }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) {
    if (error instanceof RuntimeConfigurationError || error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message);
    return problem(500, "settings_save_failed", "Novi could not save its application setup.");
  }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Application setup error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
