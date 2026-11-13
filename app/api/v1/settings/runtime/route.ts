import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { listRuntimeConfiguration, RuntimeConfigurationError, saveRuntimeConfiguration } from "@/modules/settings/runtime-configuration";
import { ConfigurationStorageError } from "@/modules/settings/server-configuration";
import { problemFor, readJson, json } from "@/modules/http/problem";
const problem = problemFor("Application setup error");

export async function GET() {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  try { return json({ settings: await listRuntimeConfiguration() }); }
  catch (error) {
    if (error instanceof ConfigurationStorageError || error instanceof RuntimeConfigurationError) return problem(error.status, error.code, error.message);
    return problem(500, "settings_read_failed", "Novi could not read its application setup.");
  }
}

export async function PUT(request: Request) {
  if (!isAdmin(await getNoviUser())) return problem(403, "admin_required", "Administrator access is required.");
  const input = await readJson(request, () => problem(400, "invalid_request", "A JSON request body is required.")); if (input instanceof Response) return input;
  try { return json({ saved: true, settings: await saveRuntimeConfiguration(input) }); }
  catch (error) {
    if (error instanceof RuntimeConfigurationError || error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message);
    return problem(500, "settings_save_failed", "Novi could not save its application setup.");
  }
}

