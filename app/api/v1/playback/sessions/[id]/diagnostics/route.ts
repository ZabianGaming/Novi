import { PlaybackStorageError } from "@/modules/playback/cloud-session-store";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getRuntimeBindings } from "@/modules/runtime";
import { D1PlaybackSessionRepository } from "@/modules/playback/session-repository";
import { D1ActivityRepository } from "@/modules/observability/activity-repository";
import { validatePlaybackDiagnostics } from "@/modules/playback/client-diagnostics";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const headers = { "cache-control": "private, no-store" };
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Sign in to record playback diagnostics." }, { status: 401, headers });
  const database = getRuntimeBindings().DB; if (!database) return Response.json({ detail: "Diagnostic storage unavailable." }, { status: 503, headers });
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
  const recorded = await database.prepare("SELECT count(*) AS total FROM activity_log WHERE session_id = ? AND category = 'playback-client'").bind(session.id).first<{ total: number }>();
  const remaining = Math.max(0, 200 - Number(recorded?.total ?? 0));
  const activity = new D1ActivityRepository(database);
  for (const { event, detail } of events.slice(0, remaining)) await activity.append({ id: crypto.randomUUID(), severity: ["error", "play-failed", "hls-error"].includes(event) ? "error" : ["waiting", "stalled", "no-progress", "play-blocked"].includes(event) ? "warning" : "info",
    category: "playback-client", eventType: `playback.client.${event}`, userId: user.id, deviceId: session.deviceId, itemId: session.itemId, sessionId: session.id, taskRunId: null, message: `Player diagnostic: ${event}`, detail, createdAt: new Date().toISOString() });
  return new Response(null, { status: 204, headers });
}
