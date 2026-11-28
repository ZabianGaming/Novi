import {getSupabaseAuthConfiguration} from "../accounts/supabase-config";
import {cloudListProgress, cloudReadProgress} from "../accounts/personal-data-cloud";
import {getRuntimeBindings} from "../runtime";
import {ensureNoviSchema} from "../persistence";
import type {PlaybackHistoryItem} from "../../app/playback-history";
import {trackablePlayback} from "./progress-policy";
const progressColumns = "progress_key AS key, tvdb_id AS tvdbId, media_type AS mediaType, name, year, imdb_id AS imdbId, season_number AS seasonNumber, episode_number AS episodeNumber, episode_tvdb_id AS episodeTvdbId, episode_name AS episodeName, image_url AS imageUrl, playback_href AS playbackHref, position_seconds AS positionSeconds, duration_seconds AS durationSeconds, completed, watched_at AS watchedAt";
type StoredProgress = Omit<PlaybackHistoryItem, "accountId" | "completed"> & { completed: number };

async function localProgressDatabase() {
  const database = getRuntimeBindings().DB;
  if (!database) throw Object.assign(new Error("Playback progress storage is unavailable."), {status:503});
  await ensureNoviSchema(database);
  return database;
}

function trackedRecord(item: StoredProgress, userId: string): PlaybackHistoryItem {
  // Explicit checkpoints are the only positive sub-minute writes accepted by the API.
  return {
    ...item, accountId: userId, completed: item.completed === 1,
    explicitCheckpoint: Boolean(item.playbackHref) && Number(item.positionSeconds) > 0,
  };
}

export async function listPlaybackProgress(userId: string): Promise<PlaybackHistoryItem[]> {
  if (!getSupabaseAuthConfiguration().testMode) return (await cloudListProgress(userId)).filter(trackablePlayback);
  const database = await localProgressDatabase();
  const result = await database.prepare(`SELECT ${progressColumns} FROM playback_progress WHERE user_id = ? ORDER BY watched_at DESC LIMIT 500`).bind(userId).all<StoredProgress>();
  return result.results.map(item => trackedRecord(item, userId)).filter(trackablePlayback);
}

export async function readPlaybackProgress(userId: string, key: string): Promise<PlaybackHistoryItem | undefined> {
  if (!getSupabaseAuthConfiguration().testMode) {
    const saved = await cloudReadProgress(userId, key);
    return saved && trackablePlayback(saved) ? saved : undefined;
  }
  const database = await localProgressDatabase();
  const row = await database.prepare(`SELECT ${progressColumns} FROM playback_progress WHERE user_id = ? AND progress_key = ?`).bind(userId, key).first<StoredProgress>();
  const saved = row ? trackedRecord(row, userId) : undefined;
  return saved && trackablePlayback(saved) ? saved : undefined;
}
