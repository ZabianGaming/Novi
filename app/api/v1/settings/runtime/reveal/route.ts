import { getNoviUser } from "@/modules/accounts/supabase-server";
import { revealRuntimeSetting, RuntimeConfigurationError } from "@/modules/settings/runtime-configuration";
import { ConfigurationStorageError } from "@/modules/settings/server-configuration";
import { problemFor, readJson, json } from "@/modules/http/problem";
const problem = problemFor("Application setup error");

/** Shows one saved credential in System Settings. Only the server owner can read them back. */
export async function POST(request: Request) {
  if ((await getNoviUser())?.role !== "owner") return problem(403, "owner_required", "Only the server owner can show saved credentials.");
  const input = await readJson<{ key?: unknown }>(request, () => problem(400, "invalid_request", "A JSON request body is required.")); if (input instanceof Response) return input;
  try { return json({ value: await revealRuntimeSetting(input?.key) }); }
  catch (error) {
    if (error instanceof RuntimeConfigurationError || error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message);
    return problem(500, "settings_read_failed", "Novi could not read that setting.");
  }
}
