import { getNoviUser } from "@/modules/accounts/supabase-server";
import { ensureNoviSchema } from "@/modules/persistence";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to load playback progress.");
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT progress_key AS key, tvdb_id AS tvdbId, media_type AS mediaType, name, year, imdb_id AS imdbId, season_number AS seasonNumber, episode_number AS episodeNumber, episode_tvdb_id AS episodeTvdbId, episode_name AS episodeName, image_url AS imageUrl, playback_href AS playbackHref, position_seconds AS positionSeconds, duration_seconds AS durationSeconds, completed, watched_at AS watchedAt FROM playback_progress WHERE user_id = ? ORDER BY watched_at DESC LIMIT 500").bind(user.id).all();
  return Response.json({ items: result.results.map((item) => ({ ...item, accountId: user.id, completed: item.completed === 1 })) }, { headers: { "cache-control": "private, no-store" } });
}

export async function PUT(request: Request) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to save playback progress.");
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_progress", "A JSON progress record is required."); }
  const item = validProgress(value);
  if (!item) return problem(400, "invalid_progress", "The playback progress record is invalid.");
  await ensureNoviSchema(database);
  await database.prepare("INSERT INTO playback_progress (user_id, progress_key, tvdb_id, media_type, name, year, imdb_id, season_number, episode_number, episode_tvdb_id, episode_name, image_url, playback_href, position_seconds, duration_seconds, completed, watched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, progress_key) DO UPDATE SET name = excluded.name, year = excluded.year, imdb_id = excluded.imdb_id, episode_tvdb_id = excluded.episode_tvdb_id, episode_name = excluded.episode_name, image_url = excluded.image_url, playback_href = excluded.playback_href, position_seconds = excluded.position_seconds, duration_seconds = excluded.duration_seconds, completed = excluded.completed, watched_at = excluded.watched_at WHERE excluded.watched_at >= playback_progress.watched_at")
    .bind(user.id, item.key, item.tvdbId, item.mediaType, item.name, item.year, item.imdbId, item.seasonNumber, item.episodeNumber, item.episodeTvdbId, item.episodeName, item.imageUrl, item.playbackHref, item.positionSeconds, item.durationSeconds, item.completed ? 1 : 0, item.watchedAt).run();
  return Response.json({ state: "saved", key: item.key }, { headers: { "cache-control": "private, no-store" } });
}

export async function DELETE(request: Request) {
  const user = await getNoviUser(); if (!user) return problem(401, "authentication_required", "Sign in to clear playback progress.");
  const database = getRuntimeBindings().DB; if (!database) return problem(503, "progress_storage_unavailable", "Playback progress storage is unavailable.");
  const key = new URL(request.url).searchParams.get("key") || ""; if (!/^(?:movie:\d+|series:\d+:s\d+:e\d+)$/.test(key)) return problem(400, "invalid_progress_key", "A valid progress key is required.");
  await ensureNoviSchema(database); await database.prepare("DELETE FROM playback_progress WHERE user_id = ? AND progress_key = ?").bind(user.id, key).run();
  return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}

function validProgress(value: unknown) {
  if (!value || typeof value !== "object") return null; const item = value as Record<string, unknown>;
  const tvdbId = integer(item.tvdbId, 1); const mediaType = item.mediaType === "series" || item.mediaType === "movie" ? item.mediaType : null; const name = text(item.name, 240); const watchedAt = typeof item.watchedAt === "string" && Number.isFinite(Date.parse(item.watchedAt)) ? new Date(item.watchedAt).toISOString() : null;
  const key = text(item.key, 100); const expectedKey = mediaType && tvdbId ? mediaType === "series" && integer(item.seasonNumber, 0) !== null && integer(item.episodeNumber, 0) !== null ? `series:${tvdbId}:s${integer(item.seasonNumber, 0)}:e${integer(item.episodeNumber, 0)}` : `${mediaType}:${tvdbId}` : null;
  const playbackHref = typeof item.playbackHref === "string" && item.playbackHref.startsWith("/") && !item.playbackHref.startsWith("//") && item.playbackHref.length <= 2000 ? item.playbackHref : null;
  const imageUrl = safeHttps(item.imageUrl); const positionSeconds = finite(item.positionSeconds); const durationSeconds = finite(item.durationSeconds);
  if (!key || key !== expectedKey || !name || !watchedAt || positionSeconds === null || durationSeconds === null) return null;
  return { key, tvdbId: tvdbId!, mediaType: mediaType!, name, year: text(item.year, 10), imdbId: typeof item.imdbId === "string" && /^tt\d{7,10}$/.test(item.imdbId) ? item.imdbId : null, seasonNumber: integer(item.seasonNumber, 0), episodeNumber: integer(item.episodeNumber, 0), episodeTvdbId: integer(item.episodeTvdbId, 1), episodeName: text(item.episodeName, 240), imageUrl, playbackHref, positionSeconds: Math.min(positionSeconds, durationSeconds || positionSeconds), durationSeconds, completed: item.completed === true, watchedAt };
}
function integer(value: unknown, minimum: number) { return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum ? value : null; }
function finite(value: unknown) { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null; }
function text(value: unknown, maximum: number) { return typeof value === "string" && value.trim() ? value.trim().slice(0, maximum) : null; }
function safeHttps(value: unknown) { if (typeof value !== "string") return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Playback progress error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } }); }
