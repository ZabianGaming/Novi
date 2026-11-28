import type { WatchState } from "./service.ts";

export const WATCH_STAGE_MESSAGES = {
  local: "Checking the Novi library for a local file…",
  account: "Checking your TorBox downloads for a playable copy…",
  versions: "Checking saved release options…",
  releases: "Checking available release options…",
  indexers: "Searching indexers for another copy…",
  cache: "Checking available releases against TorBox’s cache…",
  prepare: "Preparing the selected TorBox release…",
} as const;
export type WatchStage = keyof typeof WATCH_STAGE_MESSAGES;
export type WatchProgress = (stage: WatchStage) => void;
export const WATCH_PROGRESS_TYPE = "application/x-ndjson";
export const WATCH_RETRY_REASONS = ["incompatible-file", "missing-job", "torbox-temporary", "direct-recovery", "hdr-recovery", "version-switch", "resume-unavailable"] as const;
export type WatchRetryReason = typeof WATCH_RETRY_REASONS[number];

/** A request-local progress stream; no media or provider credentials enter it. */
export function watchProgressResponse(run: (report: WatchProgress) => Promise<WatchState>, failure: (error: unknown) => Response, trace: (stage: WatchStage | "finished" | "failed") => void = () => {}) {
  let active = true;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let previous: WatchStage | undefined;
      const send = (value: unknown) => { if (active) controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`)); };
      void run(stage => {
        if (!active) throw new DOMException("Playback request cancelled.", "AbortError");
        if (stage === previous) return;
        previous = stage; trace(stage); send({ type: "stage", stage });
      }).then(result => { if (active) { trace("finished"); send({ type: "result", result }); } })
        .catch(async error => {
          if (!active) return;
          trace("failed");
          const response = failure(error);
          send({ type: "error", status: response.status, problem: await response.json(), retryAfter: response.headers.get("retry-after") });
        }).finally(() => { if (active) { active = false; controller.close(); } });
    },
    cancel() { active = false; },
  });
  return new Response(stream, { headers: { "content-type": WATCH_PROGRESS_TYPE, "cache-control": "private, no-store, no-transform", "x-content-type-options": "nosniff" } });
}

/** Convert streamed results back to HTTP responses so existing bounded retries apply. */
export async function readWatchProgress(response: Response, update: (message: string) => void): Promise<Response> {
  if (!response.headers.get("content-type")?.startsWith(WATCH_PROGRESS_TYPE)) return response;
  if (!response.body) throw new Error("Playback progress was interrupted. Try again.");
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", bytes = 0, final: Response | undefined;
  const consume = (line: string) => {
    if (!line.trim()) return;
    if (final) throw new Error("Invalid playback progress response.");
    const event = JSON.parse(line);
    if (event?.type === "stage" && Object.hasOwn(WATCH_STAGE_MESSAGES, event.stage)) update(WATCH_STAGE_MESSAGES[event.stage as WatchStage]);
    else if (event?.type === "result" && event.result && ["ready", "missing", "preparing", "incompatible"].includes(event.result.state)) final = Response.json(event.result);
    else if (event?.type === "error" && Number.isInteger(event.status) && event.status >= 400 && event.status <= 599 && event.problem && typeof event.problem.detail === "string") final = Response.json(event.problem, { status: event.status, headers: event.retryAfter ? { "retry-after": String(event.retryAfter) } : undefined });
    else throw new Error("Invalid playback progress response.");
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 64 * 1024) throw new Error("Playback progress response was too large.");
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) { consume(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); }
    }
    buffer += decoder.decode();
    if (buffer.trim()) consume(buffer);
    if (!final) throw new Error("Playback progress was interrupted. Try again.");
    return final;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
