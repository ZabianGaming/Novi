import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { readVersions, restoreVersions, versionAccountScope, versionItemKey, VersionStorageError } from "@/modules/acquisition/version-store";
import { NO_STORE } from "@/modules/http/problem";

const headers = NO_STORE;
function target(value: Record<string, unknown>) {
  const id = value.tvdbId, season = value.season, episode = value.episode;
  if (!Number.isSafeInteger(id) || (id as number) < 1 || (value.mediaType !== "movie" && value.mediaType !== "series")) return null;
  if (value.mediaType === "series" && (![season, episode].every(n => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= 10000))) return null;
  return versionItemKey({ tvdbId: id as number, mediaType: value.mediaType as string, season: season as number, episode: episode as number });
}
async function response(item: string, scope: string) {
  const rejected = (await readVersions(getRuntimeBindings().DB, scope, item)).filter(row => row.rejected).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  return Response.json({ count: rejected.length, versions: rejected.slice(0,100).map(row => ({ hash: row.hash, label: row.candidate.fileName || row.candidate.title || `Version ${row.hash.slice(0,12)}`, rejectedAt: row.updatedAt })) }, { headers });
}
export async function GET(request: Request) {
  if (!await getNoviUser()) return problem(401, "Sign in to manage playback versions.");
  const params = new URL(request.url).searchParams;
  const item = target({ tvdbId: Number(params.get("tvdbId")), mediaType: params.get("mediaType"), season: params.has("season") ? Number(params.get("season")) : undefined, episode: params.has("episode") ? Number(params.get("episode")) : undefined });
  if (!item) return problem(400, "Select a valid movie or episode.");
  try {
    const scope = await versionAccountScope(); if (!scope) return problem(409, "Configure TorBox before managing playback versions.");
    return await response(item, scope);
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  if (!await getNoviUser()) return problem(401, "Sign in to manage playback versions.");
  let body: Record<string, unknown>;
  try { const value: unknown = await request.json(); if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(); body = value as Record<string, unknown>; } catch { return problem(400, "A JSON request is required."); }
  const item = target(body);
  if (!item || (body.action !== "restore" && body.action !== "reset") || body.action === "restore" && (typeof body.hash !== "string" || !/^[a-f0-9]{40}$/.test(body.hash))) return problem(400, "Select a valid title, action and version.");
  try {
    const scope = await versionAccountScope(); if (!scope) return problem(409, "Configure TorBox before managing playback versions.");
    await restoreVersions(getRuntimeBindings().DB, scope, item, body.action === "restore" ? body.hash as string : null);
    return await response(item, scope);
  } catch (error) { return failure(error); }
}
function problem(status: number, detail: string) { return Response.json({ detail }, { status, headers }); }
function failure(error: unknown) { if (error instanceof VersionStorageError) return problem(503, "Playback version storage is temporarily unavailable. Try again."); throw error; }
