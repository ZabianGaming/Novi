/**
 * Whether server-only Supabase `app_metadata` grants Novi access on `serverId`.
 * An account belongs to one server (`novi_server_id`) and may also be granted
 * others in `novi_additional_server_ids`, such as a production member testing
 * on preview (both share one Supabase project). `novi_access: true` is required
 * either way, so revoking access revokes it on every server. The role
 * (`novi_role`) is shared by all of them.
 */
export function grantsServerAccess(app: Record<string, unknown> | null | undefined, serverId: string) {
  if (!app || app.novi_access !== true || !serverId) return false;
  if (app.novi_server_id === serverId) return true;
  const additional = app.novi_additional_server_ids;
  return Array.isArray(additional) && additional.includes(serverId);
}

/** Whether the account also has access to a server other than `serverId`. */
export function belongsToAnotherServer(app: Record<string, unknown>, serverId: string) {
  if (app.novi_access !== true) return false;
  const additional = Array.isArray(app.novi_additional_server_ids) ? app.novi_additional_server_ids : [];
  return [app.novi_server_id, ...additional].some((id) => typeof id === "string" && id !== "" && id !== serverId);
}
