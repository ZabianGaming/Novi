import { connection, result } from "./collections.ts";

/**
 * Permanent record of My Content runtimes in Supabase, scoped to this server.
 * Errors surface as CollectionStorageError (missingTable when the migration has not run).
 */
const TABLE = "novi_custom_video_durations";
const READ_CHUNK = 200;

export interface DurationStore {
  read(keys: string[]): Promise<Map<string, number>>;
  write(key: string, seconds: number): Promise<void>;
  /** Removes runtimes for videos no longer listed; null when skipped (run within the last 30 days). */
  prune(keep: string[]): Promise<number | null>;
}

export const supabaseDurationStore: DurationStore = {
  async read(keys) {
    const found = new Map<string, number>();
    if (!keys.length) return found;
    const { client, serverId } = connection();
    for (let start = 0; start < keys.length; start += READ_CHUNK) {
      const rows = await result(() => client.from(TABLE).select("video_key, duration_seconds").eq("server_id", serverId).in("video_key", keys.slice(start, start + READ_CHUNK))) as Array<{ video_key: string; duration_seconds: number }> | null;
      for (const row of rows ?? []) if (row.duration_seconds > 0) found.set(row.video_key, row.duration_seconds);
    }
    return found;
  },
  async write(key, seconds) {
    const { client, serverId } = connection();
    await result(() => client.from(TABLE).upsert({ server_id: serverId, video_key: key, duration_seconds: seconds, recorded_at: new Date().toISOString() }, { onConflict: "server_id,video_key" }));
  },
  async prune(keep) {
    const { client, serverId } = connection();
    const removed = await result(() => client.rpc("novi_prune_custom_video_durations", { p_server_id: serverId, p_keep: keep })) as number | null;
    return typeof removed === "number" && removed >= 0 ? removed : null;
  },
};
