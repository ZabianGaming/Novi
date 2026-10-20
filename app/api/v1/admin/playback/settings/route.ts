import { cloudConfigurationEnabled, ConfigurationStorageError, writeServerConfiguration } from "@/modules/settings/server-configuration";
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { loadPlaybackSettings, normalizePlaybackSettings, PLAYBACK_SETTINGS_KEY } from "@/modules/playback/settings";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() {
  const access = await admin(); if (access instanceof Response) return access;
  try { return Response.json({ settings: await loadPlaybackSettings(access.database) }, { headers: { "cache-control": "private, no-store" } }); }
  catch (error) { if (error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message); throw error; }
}
export async function PUT(request: Request) {
  const access = await admin(); if (access instanceof Response) return access;
  let value: unknown;
  try { value = await request.json(); } catch { return problem(400, "invalid_playback_settings", "JSON settings are required."); }
  if (!value || typeof value !== "object") return problem(400, "invalid_playback_settings", "Playback settings are invalid.");
  if ("preferConservativeFormats" in value && typeof value.preferConservativeFormats !== "boolean") return problem(400, "invalid_playback_settings", "The conservative format preference must be enabled or disabled.");
  let settings;
  try {
    const current = await loadPlaybackSettings(access.database);
    settings = normalizePlaybackSettings({ ...current, ...value });
    await writeServerConfiguration(access.database, { [PLAYBACK_SETTINGS_KEY]: JSON.stringify(settings) });
  }
  catch (error) { if (error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message); throw error; }
  return Response.json({ settings }, { headers: { "cache-control": "private, no-store" } });
}
/** Change only the format preference; preserve independent encoder settings. */
export async function PATCH(request: Request) {
  const access = await admin(); if (access instanceof Response) return access;
  let value: unknown;
  try { value = await request.json(); } catch { return problem(400, "invalid_playback_settings", "JSON settings are required."); }
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 1 || !("preferConservativeFormats" in value) || typeof value.preferConservativeFormats !== "boolean") return problem(400, "invalid_playback_settings", "The conservative format preference must be enabled or disabled.");
  try {
    const settings = { ...await loadPlaybackSettings(access.database), preferConservativeFormats: value.preferConservativeFormats };
    await writeServerConfiguration(access.database, { [PLAYBACK_SETTINGS_KEY]: JSON.stringify(settings) });
    return Response.json({ settings }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) { if (error instanceof ConfigurationStorageError) return problem(error.status, error.code, error.message); throw error; }
}
async function admin() {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage playback settings.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage playback settings.");
  const database = getRuntimeBindings().DB;
  if (!database && !cloudConfigurationEnabled()) return problem(503, "settings_storage_unavailable", "Settings storage is unavailable.");
  return { database };
}
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback settings error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
