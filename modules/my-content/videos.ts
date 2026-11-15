import { connection, result } from "./collections.ts";

/**
 * One row per My Content video in Supabase: the name you gave it (shown everywhere)
 * and TorBox's own names, kept after the video leaves AirLock so it can be found again.
 * Errors surface as CollectionStorageError (missingTable when the migration has not run).
 */
export interface VideoRecord { key: string; displayName: string | null; fileName: string | null; downloadName: string | null; lastSeenAt: string | null }
export interface SeenVideo { key: string; fileName: string; downloadName: string }
export type VideoRecords = Map<string, VideoRecord>;

export class VideoNameInputError extends Error {
  readonly status = 400;
  readonly code = "invalid_video_name";
  constructor(message: string) { super(message); this.name = "VideoNameInputError"; }
}

const TABLE = "novi_custom_videos";
const WRITE_CHUNK = 200;
/** How often a video still in AirLock refreshes its last-seen time. */
const SEEN_REFRESH_MS = 24 * 60 * 60 * 1000;
const KEY = /^web:([1-9]\d{0,14}):(\d{1,15})$/;

/** "web:12:0" → "12:0"; null for anything else. */
export function videoKey(id: string): string | null {
  const match = KEY.exec(id);
  return match ? `${match[1]}:${match[2]}` : null;
}

/** A rename: 1–200 characters, or null/empty to go back to the file's name. */
export function parseVideoName(value: unknown): string | null {
  const input = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).name : undefined;
  if (input === null) return null;
  if (typeof input !== "string") throw new VideoNameInputError("Send the new name, or null to use the file name.");
  const name = input.replace(/\s+/g, " ").trim();
  if (name.length > 200) throw new VideoNameInputError("Keep video names to 200 characters.");
  return name || null;
}

/** Videos whose stored names are new, changed, or not seen for a day. */
export function videosToRecord(seen: SeenVideo[], records: VideoRecords, now = Date.now()): SeenVideo[] {
  return seen.filter((video) => {
    const record = records.get(video.key);
    if (!record || record.fileName !== video.fileName || record.downloadName !== video.downloadName || !record.lastSeenAt) return true;
    const last = Date.parse(record.lastSeenAt);
    return !Number.isFinite(last) || now - last >= SEEN_REFRESH_MS;
  });
}

export interface VideoStore {
  list(): Promise<VideoRecords>;
  /** Refreshes TorBox's names and the last-seen time; never touches the display name. */
  record(videos: SeenVideo[]): Promise<void>;
  rename(key: string, name: string | null): Promise<void>;
  displayName(key: string): Promise<string | null>;
}

type Row = { video_key: string; display_name: string | null; file_name: string | null; download_name: string | null; last_seen_at: string | null };
const mapRow = (row: Row): VideoRecord => ({ key: row.video_key, displayName: row.display_name, fileName: row.file_name, downloadName: row.download_name, lastSeenAt: row.last_seen_at });

export const supabaseVideoStore: VideoStore = {
  async list() {
    const { client, serverId } = connection();
    const rows = await result(() => client.from(TABLE).select("video_key, display_name, file_name, download_name, last_seen_at").eq("server_id", serverId).limit(10000)) as Row[] | null;
    return new Map((rows ?? []).map((row) => [row.video_key, mapRow(row)]));
  },
  async record(videos) {
    if (!videos.length) return;
    const { client, serverId } = connection();
    const now = new Date().toISOString();
    for (let start = 0; start < videos.length; start += WRITE_CHUNK) {
      const rows = videos.slice(start, start + WRITE_CHUNK).map((video) => ({
        server_id: serverId, video_key: video.key, file_name: video.fileName.slice(0, 1000), download_name: video.downloadName.slice(0, 1000), last_seen_at: now, updated_at: now,
      }));
      await result(() => client.from(TABLE).upsert(rows, { onConflict: "server_id,video_key" }));
    }
  },
  async rename(key, name) {
    const { client, serverId } = connection();
    await result(() => client.from(TABLE).upsert({ server_id: serverId, video_key: key, display_name: name, updated_at: new Date().toISOString() }, { onConflict: "server_id,video_key" }));
  },
  async displayName(key) {
    const { client, serverId } = connection();
    const rows = await result(() => client.from(TABLE).select("display_name").eq("server_id", serverId).eq("video_key", key).limit(1)) as Array<{ display_name: string | null }> | null;
    return rows?.[0]?.display_name ?? null;
  },
};
