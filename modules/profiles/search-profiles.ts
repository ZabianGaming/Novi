import type { StreamingProfile } from "./streaming-profile.ts";
import { PLAYBACK_QUALITY_PROFILES } from "./playback-quality.ts";
import { policyRpc } from "../settings/cloud-policy-store.ts";
import { serverStoreConfigured } from "../deployment/server-store.ts";

export interface SearchProfile {
  id: string;
  name: string;
  quality: number;
  efficientSize: number;
  version: number;
  builtIn: boolean;
  streaming?: StreamingProfile;
}

interface ProfileAssignment { userId: string; profileId: string }

const DEFAULT_SEARCH_PROFILE_ID = "balanced";
export const BUILT_IN_SEARCH_PROFILES: readonly SearchProfile[] = PLAYBACK_QUALITY_PROFILES.map(({id,name,quality,efficientSize})=>({id,name,quality,efficientSize,version:1,builtIn:true}));

const builtInProfiles = () => BUILT_IN_SEARCH_PROFILES.map((profile) => ({ ...profile }));
const storageUnavailable = () => new SearchProfileError("Search profile storage is unavailable.", 503, "search_profile_storage_unavailable");

// Without a server store (tests only) the built-in profiles apply and changes fail.
export async function listSearchProfiles(_database: D1Database | null): Promise<SearchProfile[]> {
  if (!serverStoreConfigured()) return builtInProfiles();
  return policyRpc<SearchProfile[]>("novi_list_search_profiles");
}

export async function listProfileAssignments(_database: D1Database | null): Promise<ProfileAssignment[]> {
  if (!serverStoreConfigured()) return [];
  return policyRpc<ProfileAssignment[]>("novi_list_search_assignments");
}

export async function resolveSearchProfile(_database: D1Database | null, userId?: string | null): Promise<SearchProfile> {
  if (!serverStoreConfigured()) return { ...BUILT_IN_SEARCH_PROFILES.find((profile) => profile.id === DEFAULT_SEARCH_PROFILE_ID)! };
  return policyRpc<SearchProfile>("novi_resolve_search_profile", { p_user_id: userId ?? null });
}

export async function updateSearchProfile(_database: D1Database | null, id: string, quality: number, efficientSize: number) {
  return (await updateSearchProfiles(_database, [{ id, quality, efficientSize }])).find(profile => profile.id === id)!;
}

export async function updateSearchProfiles(_database: D1Database | null, changes: Pick<SearchProfile, "id" | "quality" | "efficientSize">[]) {
  if (!serverStoreConfigured()) throw storageUnavailable();
  const result = await policyRpc<SearchProfile[] | { error: string }>("novi_update_search_profiles", { p_changes: changes });
  if (!Array.isArray(result)) throw profileFailure(result.error);
  return result;
}

export async function getPlaybackQuality(_database:D1Database|null,id:string):Promise<SearchProfile> {
  const profiles=await listSearchProfiles(_database);
  return profiles.find(profile=>profile.id===id) ?? profiles.find(profile=>profile.id===DEFAULT_SEARCH_PROFILE_ID)!;
}

export async function assignSearchProfile(_database: D1Database | null, userId: string, profileId: string) {
  if (!serverStoreConfigured()) throw storageUnavailable();
  const result = await policyRpc<ProfileAssignment | { error: string }>("novi_assign_search_profile", { p_user_id: userId, p_profile_id: profileId });
  if ("error" in result) throw profileFailure(result.error);
  return result;
}

export class SearchProfileError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code: string) { super(message); this.status = status; this.code = code; this.name = "SearchProfileError"; }
}

function profileFailure(code: string) {
  return code === "search_profile_not_found"
    ? new SearchProfileError("Search profile not found.", 404, code)
    : new SearchProfileError("Invalid search profile settings.", 400, "invalid_search_profile");
}
