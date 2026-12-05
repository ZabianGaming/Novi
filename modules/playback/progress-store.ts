import {cloudListProgress, cloudReadProgress} from "../accounts/personal-data-cloud";
import type {PlaybackHistoryItem} from "../../app/playback-history";
import {trackablePlayback} from "./progress-policy";

export async function listPlaybackProgress(userId: string): Promise<PlaybackHistoryItem[]> {
  return (await cloudListProgress(userId)).filter(trackablePlayback);
}

export async function readPlaybackProgress(userId: string, key: string): Promise<PlaybackHistoryItem | undefined> {
  const saved = await cloudReadProgress(userId, key);
  return saved && trackablePlayback(saved) ? saved : undefined;
}
