/* eslint-disable no-empty */
import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { clientEvents } from "@/modules/events/sse";
import { getRuntimeBindings } from "@/modules/runtime";
import { incrementMetric } from "@/modules/observability/metrics";

export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return new Response("Authentication required.", { status: 401 }); const database = getRuntimeBindings().DB; if (!database) return new Response("Event storage unavailable.", { status: 503 });
  const encoder = new TextEncoder(); let lastId = request.headers.get("last-event-id"); let timer: ReturnType<typeof setInterval> | null = null; let closed = false;
  const close = () => { if (closed) return; closed = true; incrementMetric("sse_connections_active", -1); if (timer) clearInterval(timer); };
  const stream = new ReadableStream<Uint8Array>({ start(controller) { incrementMetric("sse_connections_active"); let heartbeatAt = Date.now(); const poll = async () => { if (closed) return; try { const events = await clientEvents(database, user.id, isAdmin(user), lastId); for (const event of events) { lastId = event.id; controller.enqueue(encoder.encode(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)); } if (Date.now() - heartbeatAt >= 15_000) { controller.enqueue(encoder.encode(": heartbeat\n\n")); heartbeatAt = Date.now(); } } catch { controller.enqueue(encoder.encode("event: warning\ndata: {\"detail\":\"Event updates are temporarily unavailable.\"}\n\n")); } }; timer = setInterval(() => void poll(), 2_000); void poll(); request.signal.addEventListener("abort", () => { close(); try { controller.close(); } catch {} }, { once: true }); }, cancel() { close(); } });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "private, no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" } });
}
