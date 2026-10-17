import { ensureNoviSchema } from "../persistence.ts";
import type { StreamingProfile } from "./streaming-profile.ts";
import { PLAYBACK_QUALITY_PROFILES } from "./playback-quality.ts";
import { cloudPolicyEnabled, policyRpc } from "../settings/cloud-policy-store.ts";

export interface SearchProfile {
  id: string;
  name: string;
  quality: number;
  efficientSize: number;
  version: number;
  builtIn: boolean;
  streaming?: StreamingProfile;
}

export interface ProfileAssignment { userId: string; profileId: string }

export const DEFAULT_SEARCH_PROFILE_ID = "balanced";
export const BUILT_IN_SEARCH_PROFILES: readonly SearchProfile[] = PLAYBACK_QUALITY_PROFILES.map(({id,name,quality,efficientSize})=>({id,name,quality,efficientSize,version:1,builtIn:true}));

interface ProfileRow { id: string; name: string; quality: number; efficient_size: number; version: number; built_in: number }

export async function listSearchProfiles(database: D1Database | null): Promise<SearchProfile[]> {
  if (cloudPolicyEnabled()) return policyRpc<SearchProfile[]>("novi_list_search_profiles");
  if (!database) return BUILT_IN_SEARCH_PROFILES.map((profile) => ({ ...profile }));
  await seedProfiles(database);
  const result = await database.prepare("SELECT id, name, quality, efficient_size, version, built_in FROM search_profiles ORDER BY CASE id WHEN 'compact' THEN 1 WHEN 'balanced' THEN 2 WHEN 'cinema' THEN 3 ELSE 4 END, name").all<ProfileRow>();
  return result.results.map(publicProfile);
}

export async function listProfileAssignments(database: D1Database | null): Promise<ProfileAssignment[]> {
  if (cloudPolicyEnabled()) return policyRpc<ProfileAssignment[]>("novi_list_search_assignments");
  if (!database) return [];
  await seedProfiles(database);
  const result = await database.prepare("SELECT user_id AS userId, profile_id AS profileId FROM user_search_profiles ORDER BY user_id").all<ProfileAssignment>();
  return result.results;
}

export async function resolveSearchProfile(database: D1Database | null, userId?: string | null): Promise<SearchProfile> {
  if (cloudPolicyEnabled()) return policyRpc<SearchProfile>("novi_resolve_search_profile", { p_user_id: userId ?? null });
  if (!database) return { ...BUILT_IN_SEARCH_PROFILES.find((profile) => profile.id === DEFAULT_SEARCH_PROFILE_ID)! };
  await seedProfiles(database);
  const assigned = userId ? await database.prepare("SELECT p.id, p.name, p.quality, p.efficient_size, p.version, p.built_in FROM user_search_profiles u INNER JOIN search_profiles p ON p.id = u.profile_id WHERE u.user_id = ? LIMIT 1").bind(userId).first<ProfileRow>() : null;
  if (assigned) return publicProfile(assigned);
  const fallback = await database.prepare("SELECT id, name, quality, efficient_size, version, built_in FROM search_profiles WHERE id = ? LIMIT 1").bind(DEFAULT_SEARCH_PROFILE_ID).first<ProfileRow>();
  return fallback ? publicProfile(fallback) : { ...BUILT_IN_SEARCH_PROFILES[1] };
}

export async function updateSearchProfile(database: D1Database | null, id: string, quality: number, efficientSize: number) {
  return (await updateSearchProfiles(database, [{ id, quality, efficientSize }])).find(profile => profile.id === id)!;
}

export async function updateSearchProfiles(database: D1Database | null, changes: Pick<SearchProfile, "id" | "quality" | "efficientSize">[]) {
  if (cloudPolicyEnabled()) {
    const result = await policyRpc<SearchProfile[] | { error: string }>("novi_update_search_profiles", { p_changes: changes });
    if (!Array.isArray(result)) throw profileFailure(result.error);
    return result;
  }
  if (!database) throw new SearchProfileError("Search profile storage is unavailable.", 503, "search_profile_storage_unavailable");
  const current = await listSearchProfiles(database);
  if (changes.some(change => !current.some(profile => profile.id === change.id))) throw new SearchProfileError("Search profile not found.", 404, "search_profile_not_found");
  const now = new Date().toISOString();
  await database.batch(changes.map(({ id, quality, efficientSize }) => database.prepare("UPDATE search_profiles SET quality = ?, efficient_size = ?, version = version + 1, updated_at = ? WHERE id = ?").bind(slider(quality), slider(efficientSize), now, id)));
  return listSearchProfiles(database);
}

export async function getPlaybackQuality(database:D1Database|null,id:string):Promise<SearchProfile> {
  const profiles=await listSearchProfiles(database);
  return profiles.find(profile=>profile.id===id) ?? profiles.find(profile=>profile.id===DEFAULT_SEARCH_PROFILE_ID)!;
}

export async function assignSearchProfile(database: D1Database | null, userId: string, profileId: string) {
  if (cloudPolicyEnabled()) {
    const result = await policyRpc<ProfileAssignment | { error: string }>("novi_assign_search_profile", { p_user_id: userId, p_profile_id: profileId });
    if ("error" in result) throw profileFailure(result.error);
    return result;
  }
  if (!database) throw new SearchProfileError("Search profile storage is unavailable.", 503, "search_profile_storage_unavailable");
  await seedProfiles(database);
  const profile = await database.prepare("SELECT id FROM search_profiles WHERE id = ?").bind(profileId).first<{ id: string }>();
  if (!profile) throw new SearchProfileError("Search profile not found.", 404, "search_profile_not_found");
  await database.prepare("INSERT INTO user_search_profiles (user_id, profile_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET profile_id = excluded.profile_id, updated_at = excluded.updated_at").bind(userId, profileId, new Date().toISOString()).run();
  return { userId, profileId };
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

async function seedProfiles(database: D1Database) {
  await ensureNoviSchema(database);
  const now = new Date().toISOString();
  await database.batch(BUILT_IN_SEARCH_PROFILES.map((profile) => database.prepare("INSERT OR IGNORE INTO search_profiles (id, name, quality, efficient_size, version, built_in, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)").bind(profile.id, profile.name, profile.quality, profile.efficientSize, profile.version, now, now)));
}
function publicProfile(row: ProfileRow): SearchProfile { return { id: row.id, name: row.name, quality: slider(row.quality), efficientSize: slider(row.efficient_size), version: row.version, builtIn: row.built_in === 1 }; }
function slider(value: number) { return Math.max(0, Math.min(100, Math.round(value))); }
