import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { describeQuality, type QualityStream } from "@/modules/library/quality";
import { getLibrarySettings } from "@/modules/library/settings";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { LocalLibraryClient } from "@/modules/library/client";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";
import { discoverLocalAssets } from "@/modules/library/discovery";
import { TvdbClient } from "@/modules/tvdb/client";

export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to see library availability.");
  const parameters = new URL(request.url).searchParams;
  const tvdbId = Number(parameters.get("tvdbId"));
  const mediaType = parameters.get("mediaType");
  if (!Number.isSafeInteger(tvdbId) || tvdbId < 1 || (mediaType !== "series" && mediaType !== "movie")) return problem(400, "invalid_status_query", "A valid TVDB ID and media type are required.");
  const database = getRuntimeBindings().DB;
  if (!database) return Response.json({ entries: [] }, { headers: { "cache-control": "private, no-store" } });
  await ensureNoviSchema(database);
  // Files copied in by another manager have no Novi database row yet. Resolve
  // canonical metadata server-side, ask the isolated worker to scan safely, and
  // adopt verified matches before reporting availability.
  if (getLocalLibraryConfiguration().configured) {
    try {
      const title = await new TvdbClient().getTitle(mediaType, tvdbId);
      await discoverLocalAssets({
        tvdbId, mediaType, title: title.name, year: title.year,
        episodeMap: mediaType === "series" ? title.seasons.flatMap((season) => season.episodes.map((episode) => ({ seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber }))) : undefined,
      });
    } catch { /* Existing registered assets remain available if discovery or metadata is temporarily unavailable. */ }
  }
  const assets = await database.prepare("SELECT a.id, a.scope, a.season_number AS seasonNumber, a.episode_number AS episodeNumber, a.state, a.container, a.duration, f.size, f.storage_key AS relativePath FROM media_assets a LEFT JOIN media_files f ON f.asset_id = a.id WHERE a.tvdb_id = ? AND a.media_type = ? AND a.state != 'replaced' ORDER BY a.updated_at DESC").bind(tvdbId, mediaType).all<Record<string, unknown>>();
  if (!assets.results.length) return Response.json({ entries: [] }, { headers: { "cache-control": "private, no-store" } });
  const streams = await database.prepare("SELECT asset_id AS assetId, codec_type AS codecType, codec_name AS codecName, width, height, channels FROM media_streams WHERE asset_id IN (SELECT id FROM media_assets WHERE tvdb_id = ? AND media_type = ? AND state != 'replaced')").bind(tvdbId, mediaType).all<Record<string, unknown>>();

  // The database records what Novi believes; the worker reports what is on
  // disk. When they disagree, the disk wins.
  const stored = assets.results.filter((row) => row.state === "stored").map((row) => String(row.id));
  const present = new Map<string, boolean>();
  if (stored.length && getLocalLibraryConfiguration().configured) {
    try { for (const result of (await new LocalLibraryClient().verifyAssets(stored)).results) present.set(result.id, result.exists); }
    catch { /* Worker unreachable: fall back to the recorded state rather than claiming either way. */ }
  }

  const { layout } = await getLibrarySettings();
  const base = layout[mediaType === "series" ? "series" : "movie"].base;
  const entries = assets.results.map((row) => {
    const id = String(row.id);
    const exists = present.has(id) ? present.get(id) : row.state === "stored";
    const own: QualityStream[] = streams.results.filter((stream) => stream.assetId === id).map((stream) => ({
      codecType: String(stream.codecType), codecName: stream.codecName === null ? null : String(stream.codecName),
      width: stream.width === null ? null : Number(stream.width), height: stream.height === null ? null : Number(stream.height),
      channels: stream.channels === null ? null : Number(stream.channels),
    }));
    const entry: Record<string, unknown> = {
      scope: String(row.scope),
      seasonNumber: row.seasonNumber === null || row.seasonNumber === undefined ? null : Number(row.seasonNumber),
      episodeNumber: row.episodeNumber === null || row.episodeNumber === undefined ? null : Number(row.episodeNumber),
      state: exists ? row.state : "missing",
      quality: describeQuality(own, { size: row.size === null || row.size === undefined ? null : Number(row.size) }, { container: row.container === null || row.container === undefined ? null : String(row.container), duration: row.duration === null || row.duration === undefined ? null : Number(row.duration) }),
    };
    if (isAdmin(user) && row.relativePath) entry.path = `${base || "<server default>"}/${row.relativePath}`;
    return entry;
  });
  return Response.json({ entries }, { headers: { "cache-control": "private, no-store" } });
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Library status error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
