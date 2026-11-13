import { PlaybackStorageError, cloudPlaybackEnabled } from "@/modules/playback/cloud-session-store";
import { ActivityStorageError, cloudActivityEnabled } from "@/modules/observability/cloud-store";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { D1ActivityRepository } from "@/modules/observability/activity-repository";
import { validatePlaybackDiagnostics } from "@/modules/playback/client-diagnostics";
import { recordSourceSuccess } from "@/modules/playback/source-success";
import { NO_STORE } from "@/modules/http/problem";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const headers = NO_STORE;
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to record playback diagnostics." }, { status: 401, headers });
  const database = getRuntimeBindings().DB; if (!database && !(cloudActivityEnabled() && cloudPlaybackEnabled())) return Response.json({ detail: "Diagnostic storage unavailable." }, { status: 503, headers });
  let session;
  try { session = await new D1PlaybackSessionRepository(database).get((await context.params).id, user.id); } catch (error) { if (error instanceof PlaybackStorageError) return Response.json({ type: `https://novi.local/problems/${error.code}`, status: 503, detail: "Playback storage is temporarily unavailable. Retry shortly." }, { status: 503, headers: { ...headers, "content-type": "application/problem+json" } }); /* Invalid session ID. */ }
  if (!session) return Response.json({ detail: "Playback session not found." }, { status: 404, headers });
  let events;
  try {
    const reader = request.body?.getReader(); if (!reader) throw new Error();
    const decoder = new TextDecoder(); let text = "", size = 0;
    try { for (;;) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength; if (size > 16_384) { await reader.cancel(); throw new Error(); } text += decoder.decode(chunk.value, { stream: true }); } text += decoder.decode(); }
    finally { reader.releaseLock(); }
    events = validatePlaybackDiagnostics(JSON.parse(text));
  } catch { return Response.json({ detail: "Invalid playback diagnostics." }, { status: 400, headers }); }
  const activity = new D1ActivityRepository(database);
  try {
    await activity.appendDiagnostics(events.map(({ event, detail }) => ({ id: crypto.randomUUID(), severity: ["error", "play-failed", "hls-error"].includes(event) ? "error" as const : ["waiting", "stalled", "no-progress", "play-blocked"].includes(event) ? "warning" as const : "info" as const,
      category: "playback-client", eventType: `playback.client.${event}`, userId: user.id, deviceId: session.deviceId, itemId: session.itemId, sessionId: session.id, taskRunId: null, message: `Player diagnostic: ${event}`, detail, createdAt: new Date().toISOString() })));
  } catch (error) {
    if (error instanceof ActivityStorageError) return Response.json({ detail: "Diagnostic storage is temporarily unavailable." }, { status: 503, headers });
    throw error;
  }
  // Optional evidence must not interfere with diagnostics or active playback.
  if (events.some(row => row.event === "source-success")) await recordSourceSuccess(database, session, events).catch(() => undefined);
  return new Response(null, { status: 204, headers });
}
