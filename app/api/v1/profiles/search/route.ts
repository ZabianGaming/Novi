import { getNoviUser } from "@/modules/accounts/supabase-server";
import { listServerUsers } from "@/modules/accounts/enrollment";
import { isAdmin } from "@/modules/accounts/roles";
import { getRuntimeBindings } from "@/modules/runtime";
import { assignSearchProfile, listProfileAssignments, listSearchProfiles, resolveSearchProfile, SearchProfileError, updateSearchProfile } from "@/modules/profiles/search-profiles";

export async function GET() {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to view search profiles.");
  const database = getRuntimeBindings().DB || null;
  try {
    const [profiles, assignments, current] = await Promise.all([listSearchProfiles(database), listProfileAssignments(database), resolveSearchProfile(database, actor.id)]);
    let users = [{ id: actor.id, displayName: actor.displayName, email: actor.email, role: actor.role }];
    if (actor.role === "owner") { try { users = (await listServerUsers()).map(({ id, displayName, email, role }) => ({ id, displayName, email, role })); } catch { /* A profile remains editable if Supabase user listing is temporarily unavailable. */ } }
    return Response.json({ profiles, assignments, currentProfileId: current.id, users: isAdmin(actor) ? users : [] }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) { return handled(error); }
}

export async function PUT(request: Request) {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to edit search profiles."); if (!isAdmin(actor)) return problem(403, "admin_required", "Only an administrator can edit search profiles.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "profile_storage_unavailable", "Search profile storage is unavailable.");
  const item = await input(request); if (item instanceof Response) return item;
  const profileId = typeof item.profileId === "string" ? item.profileId : ""; const quality = Number(item.quality); const efficientSize = Number(item.efficientSize);
  if (!/^[a-z0-9-]{1,40}$/.test(profileId) || !validSlider(quality) || !validSlider(efficientSize)) return problem(400, "invalid_search_profile", "Profile and slider values from 0 to 100 are required.");
  try { return Response.json({ profile: await updateSearchProfile(database, profileId, quality, efficientSize) }, { headers: { "cache-control": "no-store" } }); } catch (error) { return handled(error); }
}

export async function PATCH(request: Request) {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to assign search profiles."); if (!isAdmin(actor)) return problem(403, "admin_required", "Only an administrator can assign search profiles.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "profile_storage_unavailable", "Search profile storage is unavailable.");
  const item = await input(request); if (item instanceof Response) return item;
  const userId = typeof item.userId === "string" ? item.userId : ""; const profileId = typeof item.profileId === "string" ? item.profileId : "";
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(userId) || !/^[a-z0-9-]{1,40}$/.test(profileId)) return problem(400, "invalid_profile_assignment", "A valid user and search profile are required.");
  try { return Response.json({ assignment: await assignSearchProfile(database, userId, profileId) }, { headers: { "cache-control": "no-store" } }); } catch (error) { return handled(error); }
}

async function input(request: Request): Promise<Record<string, unknown> | Response> { let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); } return value && typeof value === "object" ? value as Record<string, unknown> : problem(400, "invalid_request", "A JSON object is required."); }
function validSlider(value: number) { return Number.isInteger(value) && value >= 0 && value <= 100; }
function handled(error: unknown) { return error instanceof SearchProfileError ? problem(error.status, error.code, error.message) : problem(502, "search_profile_failed", "Novi could not update search profiles."); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Search profile error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
