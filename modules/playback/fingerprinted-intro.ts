import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { introMatchesTimeline } from "./intro-markers.ts";
import type { PlaybackSession } from "./session-types.ts";

export async function fingerprintedIntro(session: PlaybackSession, durationMs: number) {
  const account = session.plan.sourcePreparation?.accountScope;
  if (process.env.NOVI_CATALOG_STORE !== "supabase" || !account || !session.plan.signature.startsWith("torbox-direct:") ||
      !/^source_torbox_\d+_\d+$/.test(session.sourceId)) return;
  const timeline = session.plan.protocol === "file" ? "original" : "torbox-provider";
  try {
    const { client, serverId } = catalogConnection();
    const { data, error } = await client.from("novi_fingerprinted_intro_markers")
      .select("start_seconds,end_seconds,duration_seconds")
      .eq("server_id", serverId).eq("account_scope", account).eq("item_id", session.itemId).eq("source_id", session.sourceId)
      .eq("timeline", timeline).abortSignal(AbortSignal.timeout(1000)).maybeSingle();
    if (error || !data) return;
    const marker = { startSeconds: data.start_seconds, endSeconds: data.end_seconds, durationSeconds: data.duration_seconds };
    return introMatchesTimeline(marker, durationMs / 1000) ? marker : undefined;
  } catch { /* Intro storage is optional. */ }
}
