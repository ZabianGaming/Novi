import { sourceRecord } from "../media-sources/cloud-store.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { versionAccountScope } from "../acquisition/version-store.ts";
import { saveVersionSuccess } from "../acquisition/version-success.ts";
import type { PlaybackSession } from "./session-types.ts";

/** Client observations influence ranking only; server derives every identity. */
export async function recordSourceSuccess(database: D1Database | undefined, session: PlaybackSession, events: Array<{event: string; detail: Record<string, unknown>}>) {
  const evidence = session.plan.sourcePreparation;
  if (!evidence || !session.plan.signature.startsWith("torbox-direct:") || !events.some(row => validSourceSuccess(row.event, row.detail))) return;
  if (!Number.isFinite(Date.parse(session.createdAt)) || Date.now() - Date.parse(session.createdAt) < 60_000) return;
  if (await versionAccountScope() !== evidence.accountScope) return;
  const source = await sourceRecord(database, session.sourceId);
  if (!source || source.provider !== "torbox" || source.item_id !== session.itemId) return;
  const identity = /^(\d+):(\d+)$/.exec(source.provider_key);
  if (!identity) return;
  const download = await new TorBoxClient().getDownload(Number(identity[1]));
  if (!download?.ready || !download.hash || !download.files.some(file => file.id === Number(identity[2]))) return;
  await saveVersionSuccess(database, evidence.accountScope, session.itemId, evidence.deviceKey, download.hash);
}
export function validSourceSuccess(event: string, detail: Record<string, unknown>) {
  const {playedSeconds, playedFrames, droppedFramesDelta, elapsedMs} = detail;
  return event === "source-success" && typeof playedSeconds === "number" && Number.isFinite(playedSeconds) && playedSeconds >= 60 && playedSeconds <= 86400 && typeof elapsedMs === "number" && elapsedMs >= playedSeconds * 1000 && typeof playedFrames === "number" && Number.isSafeInteger(playedFrames) && playedFrames >= 600 && typeof droppedFramesDelta === "number" && Number.isSafeInteger(droppedFramesDelta) && droppedFramesDelta >= 0 && droppedFramesDelta / playedFrames <= .01 && detail.visibility === "visible" && detail.paused === false && detail.seeking === false && detail.ended === false && typeof detail.readyState === "number" && detail.readyState >= 3;
}
