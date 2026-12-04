import { serverStoreConfigured } from "../deployment/server-store.ts";
import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { introMatchesTimeline } from "./intro-markers.ts";
import type { PlaybackSession } from "./session-types.ts";

export async function fingerprintedIntro(session: PlaybackSession, durationMs: number) {
  const account = session.plan.sourcePreparation?.accountScope;
  if (!serverStoreConfigured() || !account || !session.plan.signature.startsWith("torbox-direct:") ||
      !/^source_torbox_\d+_\d+$/.test(session.sourceId)) return;
  const timeline = session.plan.protocol === "file" ? "original" : "torbox-provider";
  return readFingerprintedIntro(session.itemId, session.sourceId, account, durationMs, timeline);
}

/** Prep can check a file before the player has chosen its delivery timeline. */
export async function readFingerprintedIntro(itemId: string, sourceId: string, account: string, durationMs?: number,
    timeline?: "original" | "torbox-provider", fetcher?: typeof fetch) {
  try {
    const { client, serverId } = catalogConnection(fetcher);
    const query = client.from("novi_fingerprinted_intro_markers")
      .select("start_seconds,end_seconds,duration_seconds")
      .eq("server_id", serverId).eq("account_scope", account).eq("item_id", itemId).eq("source_id", sourceId);
    const matching = timeline ? query.eq("timeline", timeline) : query;
    const { data, error } = await matching.limit(2).abortSignal(AbortSignal.timeout(1000));
    if (error || !data) return;
    return data.map(row => ({ startSeconds: row.start_seconds, endSeconds: row.end_seconds, durationSeconds: row.duration_seconds }))
      .find(marker => introMatchesTimeline(marker, durationMs === undefined ? marker.durationSeconds : durationMs / 1000));
  } catch { /* Intro storage is optional. */ }
}
