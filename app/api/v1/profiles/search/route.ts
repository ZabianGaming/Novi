import { getNoviUser } from "@/modules/accounts/supabase-server";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";
import { isAdmin } from "@/modules/accounts/roles";
import { getRuntimeBindings } from "@/modules/runtime";
import { listSearchProfiles, SearchProfileError, updateSearchProfile, updateSearchProfiles } from "@/modules/profiles/search-profiles";
import { cloudPolicyEnabled, policyStorageResponse } from "@/modules/settings/cloud-policy-store";

export async function GET() {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to view playback quality profiles.");
  const database = getRuntimeBindings().DB || null;
  try {
    const [profiles,current]=await Promise.all([listSearchProfiles(database),readAccountStreamingProfile(actor.id)]);
    return Response.json({profiles,currentProfileId:current.preset},{headers:{"cache-control":"private, no-store"}});
  } catch (error) { return handled(error); }
}

export async function PUT(request: Request) {
  const actor = await getNoviUser(); if (!actor) return problem(401, "authentication_required", "Sign in to edit playback quality profiles."); if (!isAdmin(actor)) return problem(403, "admin_required", "Only an administrator can edit playback quality profiles.");
  const database = getRuntimeBindings().DB ?? null; if (!database && !cloudPolicyEnabled()) return problem(503, "profile_storage_unavailable", "Playback quality storage is unavailable.");
  const item = await input(request); if (item instanceof Response) return item;
  if ("profiles" in item) {
    if (!Array.isArray(item.profiles) || item.profiles.length < 1 || item.profiles.length > 40) return problem(400, "invalid_search_profile", "Provide the profiles to save.");
    const changes: { id: string; quality: number; efficientSize: number }[] = [];
    for (const value of item.profiles) {
      if (!value || typeof value !== "object" || typeof value.profileId !== "string" || !/^[a-z0-9-]{1,40}$/.test(value.profileId) || !validSlider(value.quality) || !validSlider(value.efficientSize) || changes.some(change => change.id === value.profileId)) return problem(400, "invalid_search_profile", "Unique profiles and slider values from 0 to 100 are required.");
      changes.push({ id: value.profileId, quality: value.quality, efficientSize: value.efficientSize });
    }
    try { return Response.json({ profiles: await updateSearchProfiles(database, changes) }, { headers: { "cache-control": "no-store" } }); } catch (error) { return handled(error); }
  }
  const profileId = typeof item.profileId === "string" ? item.profileId : ""; const quality = Number(item.quality); const efficientSize = Number(item.efficientSize);
  if (!/^[a-z0-9-]{1,40}$/.test(profileId) || !validSlider(quality) || !validSlider(efficientSize)) return problem(400, "invalid_search_profile", "Profile and slider values from 0 to 100 are required.");
  try { return Response.json({ profile: await updateSearchProfile(database, profileId, quality, efficientSize) }, { headers: { "cache-control": "no-store" } }); } catch (error) { return handled(error); }
}

// Old per-user local assignments are read only as a fallback for accounts that
// have never saved a preference. New choices live in the user's Supabase metadata.
export async function PATCH() {
  const actor=await getNoviUser();if (!actor) return problem(401,"authentication_required","Sign in to choose playback quality.");
  return problem(410,"profile_assignment_moved","Choose your playback quality in User Settings.");
}

async function input(request: Request): Promise<Record<string, unknown> | Response> { let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); } return value && typeof value === "object" ? value as Record<string, unknown> : problem(400, "invalid_request", "A JSON object is required."); }
function validSlider(value: number) { return Number.isInteger(value) && value >= 0 && value <= 100; }
function handled(error: unknown) { return policyStorageResponse(error, "Playback quality error") ?? (error instanceof SearchProfileError ? problem(error.status, error.code, error.message) : problem(502, "search_profile_failed", "Novi could not update playback quality profiles.")); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback quality error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
