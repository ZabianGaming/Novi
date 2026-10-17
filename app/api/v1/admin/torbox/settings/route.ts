import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { loadTorBoxPlaybackSettings, TORBOX_PLAYBACK_SETTINGS_KEY } from "@/modules/torbox/playback-settings";

export async function GET() {
  const access = await admin();
  if (access instanceof Response) return access;
  return Response.json({ settings: await loadTorBoxPlaybackSettings(access.database) }, { headers: { "cache-control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const access = await admin();
  if (access instanceof Response) return access;
  let value: unknown;
  try { value = await request.json(); } catch { return problem(400, "invalid_torbox_settings", "JSON settings are required."); }
  if (!value || typeof value !== "object" || Array.isArray(value) || !("directStreamingEnabled" in value) || typeof value.directStreamingEnabled !== "boolean") {
    return problem(400, "invalid_torbox_settings", "Direct streaming must be enabled or disabled.");
  }
  const settings = { directStreamingEnabled: value.directStreamingEnabled };
  await access.database.prepare("INSERT INTO server_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(TORBOX_PLAYBACK_SETTINGS_KEY, JSON.stringify(settings.directStreamingEnabled), new Date().toISOString()).run();
  return Response.json({ settings }, { headers: { "cache-control": "private, no-store" } });
}

async function admin() {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage TorBox settings.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage TorBox settings.");
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "settings_storage_unavailable", "Settings storage is unavailable.");
  await ensureNoviSchema(database);
  return { database };
}

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: `https://novi.local/problems/${code}`, title: "TorBox settings error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } });
}
