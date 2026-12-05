import { D1ActivityRepository } from "../observability/activity-repository.ts";
import type { PlaybackSession } from "./session-types.ts";

/** Log initial, slow and failed responses, with a bounded per-session budget. */
export async function recordArtifactDiagnostic(database: D1Database, session: PlaybackSession, file: string, status: number, elapsedMs: number, responseBytes: number | null = null) {
  const initial = /^(?:index\.m3u8|init\.mp4|segment-00000\.(?:ts|m4s))$/.test(file);
  if (status < 400 && elapsedMs < 5_000 && !initial) return;
  try {
    const eventType = status >= 400 ? "playback.artifact.failed" : elapsedMs >= 5_000 ? "playback.artifact.slow" : `playback.artifact.initial.${file}`;
    await new D1ActivityRepository(database).appendDiagnostics([{ id: crypto.randomUUID(), severity: status >= 400 ? "error" : elapsedMs >= 5_000 ? "warning" : "info", category: "playback-delivery", eventType,
      userId: session.userId, deviceId: session.deviceId, itemId: session.itemId, sessionId: session.id, taskRunId: null,
      message: `Playback artifact response: ${file} (${status})`, detail: { file, status, elapsedMs: Math.round(elapsedMs), responseBytes }, createdAt: new Date().toISOString() }]);
  } catch { /* Diagnostics must never interrupt delivery. */ }
}
