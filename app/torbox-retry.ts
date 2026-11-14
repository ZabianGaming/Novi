import { abortableDelay } from "./browser-timers.ts";

/** Retry only a structured temporary TorBox link error, never arbitrary mutations. */
export async function fetchWithTorBoxRetry(input: string, init: RequestInit, onRetry: (message: string) => void, options: { fetcher?: typeof fetch; wait?: (milliseconds: number, signal?: AbortSignal) => Promise<void> } = {}) {
  const fetcher = options.fetcher ?? fetch;
  const signal = init.signal ?? undefined;
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const response = await fetcher(input, init);
    if (response.status !== 503 || attempt >= 2) return response;
    const problem = await response.clone().json().catch(() => null) as { type?: string; retryAfterSeconds?: number } | null;
    if (problem?.type !== "https://novi.local/problems/torbox_stream_temporarily_unavailable") return response;
    const header = response.headers.get("retry-after");
    const seconds = header && /^\d+$/.test(header) ? Number(header) : header ? Math.ceil((Date.parse(header) - Date.now()) / 1000) : problem.retryAfterSeconds ?? 5;
    // Leave long provider cooldowns to the viewer rather than retrying early.
    if (!Number.isFinite(seconds) || seconds > 120) return response;
    const delay = Math.max(1, seconds);
    onRetry(`TorBox temporarily cannot create this file’s playback link. Retrying in ${delay} seconds (${attempt + 1}/2)…`);
    await response.body?.cancel();
    await (options.wait ?? abortableDelay)(delay * 1000, signal);
  }
}
