import { serverStoreConfigured } from "../deployment/server-store.ts";
import { connection, result } from "./collections.ts";
import { importProviderScope } from "./import-input.ts";

export async function importedCollectionVideos(target?: { webId: number; fileId: number }): Promise<Map<string, string>> {
  if (!serverStoreConfigured()) return new Map();
  const scope = await importProviderScope();
  if (!scope) return new Map();
  try {
    const { client, serverId } = connection();
    const eligible = new Map<string, string>();
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const rows = await result(() => client.rpc("novi_imported_collection_videos", {
        p_server_id: serverId, p_provider_scope: scope,
        ...(target ? { p_web_id: target.webId, p_file_id: target.fileId } : {}),
      }).order("web_id").order("file_id").range(offset, offset + pageSize - 1)) as { web_id: number; file_id: number; video_id: string }[];
      for (const row of rows) eligible.set(`${row.web_id}:${row.file_id}`, row.video_id);
      if (rows.length < pageSize || target) return eligible;
    }
  } catch {
    // If import storage is unavailable, existing AirLock playback still works.
    return new Map();
  }
}
