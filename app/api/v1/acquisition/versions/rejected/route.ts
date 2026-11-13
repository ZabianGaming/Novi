import { getNoviUser } from "@/modules/accounts/supabase-server";
import { isAdmin } from "@/modules/accounts/roles";
import { getRuntimeBindings } from "@/modules/runtime";
import { TvdbClient } from "@/modules/tvdb/client";
import { parseVersionItemKey, readRejectedVersions, versionAccountScope, VersionStorageError } from "@/modules/acquisition/version-store";
import { NO_STORE } from "@/modules/http/problem";

const headers = NO_STORE;

/** Every rejected playback copy for the household, grouped by movie or episode for Settings. */
export async function GET() {
  if (!isAdmin(await getNoviUser())) return problem(403, "Administrator access is required.");
  try {
    const scope = await versionAccountScope(); if (!scope) return problem(409, "Configure TorBox before managing playback versions.");
    const rows = await readRejectedVersions(getRuntimeBindings().DB, scope);
    const groups = new Map<string, { item: string; tvdbId: number; mediaType: "movie" | "series"; season: number | null; episode: number | null; title: string; episodeName: string | null; versions: Array<{ hash: string; label: string; rejectedAt: string }> }>();
    for (const row of rows) {
      const target = parseVersionItemKey(row.item); if (!target) continue;
      const group = groups.get(row.item) ?? { item: row.item, tvdbId: target.tvdbId, mediaType: target.mediaType, season: target.season ?? null, episode: target.episode ?? null, title: `TVDB ${target.tvdbId}`, episodeName: null, versions: [] };
      group.versions.push({ hash: row.hash, label: row.candidate?.fileName || row.candidate?.title || `Version ${row.hash.slice(0, 12)}`, rejectedAt: row.updatedAt });
      groups.set(row.item, group);
    }
    const tvdb = new TvdbClient(), titles = new Map<string, Promise<Awaited<ReturnType<TvdbClient["getTitle"]>> | null>>();
    await Promise.all([...groups.values()].map(async group => {
      const key = `${group.mediaType}:${group.tvdbId}`;
      if (!titles.has(key)) titles.set(key, tvdb.getTitle(group.mediaType, group.tvdbId).catch(() => null));
      const detail = await titles.get(key)!;
      if (!detail) return; // The TVDB ID still identifies this item.
      group.title = detail.name;
      if (group.mediaType === "series") group.episodeName = detail.seasons.find(season => season.seasonNumber === group.season)?.episodes.find(episode => episode.episodeNumber === group.episode)?.name ?? null;
    }));
    const items = [...groups.values()].sort((a, b) => a.title.localeCompare(b.title) || (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0));
    return Response.json({ count: rows.length, items }, { headers });
  } catch (error) {
    if (error instanceof VersionStorageError) return problem(503, "Playback version storage is temporarily unavailable. Try again.");
    throw error;
  }
}
function problem(status: number, detail: string) { return Response.json({ detail }, { status, headers }); }
