import {getSupabaseAuthConfiguration} from "../accounts/supabase-config";
import {cloudListProgress} from "../accounts/personal-data-cloud";
import {getRuntimeBindings} from "../runtime";
import {ensureNoviSchema} from "../persistence";
import type {PlaybackHistoryItem} from "../../app/playback-history";
import {trackablePlayback} from "./progress-policy";
export async function listPlaybackProgress(userId:string):Promise<PlaybackHistoryItem[]> {
 if(!getSupabaseAuthConfiguration().testMode) return (await cloudListProgress(userId)).filter(trackablePlayback);
  const database = getRuntimeBindings().DB;
  if (!database) throw Object.assign(new Error("Playback progress storage is unavailable."), {status:503});
  await ensureNoviSchema(database);
  const result = await database.prepare("SELECT progress_key AS key, tvdb_id AS tvdbId, media_type AS mediaType, name, year, imdb_id AS imdbId, season_number AS seasonNumber, episode_number AS episodeNumber, episode_tvdb_id AS episodeTvdbId, episode_name AS episodeName, image_url AS imageUrl, playback_href AS playbackHref, position_seconds AS positionSeconds, duration_seconds AS durationSeconds, completed, watched_at AS watchedAt FROM playback_progress WHERE user_id = ? ORDER BY watched_at DESC LIMIT 500").bind(userId).all();
  // Explicit checkpoints are the only positive sub-minute writes accepted by the API.
  return (result.results.map((item) => ({
    ...item, accountId: userId, completed: item.completed === 1,
    explicitCheckpoint: Boolean(item.playbackHref) && Number(item.positionSeconds) > 0,
  })) as PlaybackHistoryItem[]).filter(trackablePlayback);
}
