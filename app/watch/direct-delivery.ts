/** Provider credentials are opaque: never apply Novi's token rewriting to them. */
export async function refreshDirectDelivery(sessionId: string, signal: AbortSignal) {
  const response = await fetch(`/api/v1/playback/sessions/${encodeURIComponent(sessionId)}/direct-url`, { method: "POST", signal, cache: "no-store" });
  if (!response.ok) throw new Error("The direct playback link could not be refreshed.");
  const value = await response.json() as { streamUrl: string; refreshAfterSeconds: number };
  const url = new URL(value.streamUrl);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid direct playback link.");
  return { url: url.toString(), refreshAfterSeconds: Math.max(1, Math.min(7200, value.refreshAfterSeconds || 7200)) };
}

/** One reconnect per failure episode; sustained playback earns another attempt. */
export class DirectDeliveryRecovery {
  private refreshed = false;
  private position: number | null = null;
  private advanced = 0;
  retry() {
    if (this.refreshed) return false;
    this.refreshed = true; this.position = null; this.advanced = 0;
    return true;
  }
  observe(position: number, playable: boolean, seeking: boolean) {
    if (!this.refreshed) return;
    const previous = this.position; this.position = position;
    if (!playable || seeking || previous === null || position < previous || position - previous > 2) { this.advanced = 0; return; }
    this.advanced += position - previous;
    if (this.advanced >= 3) { this.refreshed = false; this.position = null; this.advanced = 0; }
  }
}

/**
 * A newly added TorBox file can take minutes before its CDN sends the first byte.
 * Until then the browser reports no media error, only a network load that never
 * finishes. Keep waiting for the same session for up to `limitMs` from its first
 * attachment (link refreshes keep the clock) instead of blaming the file.
 */
export const SLOW_START_PATIENCE_MS = 180_000;
export class SlowStartPatience {
  private session: { id: string; since: number; started: boolean } | null = null;
  private readonly limitMs: number;
  constructor(limitMs = SLOW_START_PATIENCE_MS) { this.limitMs = limitMs; }
  /** Records the first attachment of a session; later calls for it keep the original start. */
  attach(sessionId: string | null | undefined, now = Date.now()) {
    if (sessionId && this.session?.id !== sessionId) this.session = { id: sessionId, since: now, started: false };
  }
  /** The session has shown media, so a later stall is no longer a slow first byte. */
  markStarted(sessionId: string | null | undefined) { if (sessionId && this.session && this.session.id === sessionId) this.session.started = true; }
  /** True when the session is attached but has never shown media. */
  neverStarted(sessionId: string | null | undefined) { return Boolean(sessionId) && this.session !== null && this.session.id === sessionId && !this.session.started; }
  /** True while a stalled load with no media error may keep waiting. */
  allows(sessionId: string | null | undefined, media: { error: { code: number } | null; networkState: number }, now = Date.now(), limitMs = this.limitMs) {
    if (!this.neverStarted(sessionId) || media.error || media.networkState === 3) return false;
    return now - this.session!.since < limitMs;
  }
}

export type DirectWarmup = { outcome: "ready" | "failed" | "timeout"; elapsedMs: number };
/**
 * Asks the TorBox CDN for the file and stops as soon as its response headers
 * arrive, so a slow first byte is spent behind the preparing spinner. The request
 * is opaque (`no-cors`): only arrival matters. Never throws; an abort from the
 * caller resolves as "failed".
 */
export async function warmDirectLink(url: string, signal: AbortSignal, options: { timeoutMs?: number; send?: typeof fetch; now?: () => number } = {}): Promise<DirectWarmup> {
  const { timeoutMs = SLOW_START_PATIENCE_MS, send = fetch, now = Date.now } = options;
  const started = now();
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">(resolve => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
  try {
    if (signal.aborted) return { outcome: "failed", elapsedMs: 0 };
    const outcome = await Promise.race([send(url, { mode: "no-cors", cache: "no-store", credentials: "omit", signal: controller.signal }).then(() => "ready" as const, () => "failed" as const), timeout]);
    return { outcome: signal.aborted ? "failed" : outcome, elapsedMs: now() - started };
  } finally {
    clearTimeout(timer); signal.removeEventListener("abort", stop);
    // Headers are enough; never download the file body here.
    controller.abort();
  }
}

/** Keep failed files excluded across at most three automatic source changes. */
export function isDirectFormatError(code: number | undefined) { return code === 3 || code === 4; }

export class DirectCopyRecovery {
  private readonly failed = new Set<string>();
  private lastSourceId?: string;
  reject(sourceId: string | null | undefined) {
    const match = /^source_torbox_(\d+)_(\d+)$/.exec(sourceId ?? "");
    if (!match) return false;
    const href = `/watch/${match[1]}/${match[2]}`;
    if (this.failed.size >= 3 || this.failed.has(href)) return false;
    this.failed.add(href);
    this.lastSourceId = sourceId ?? undefined;
    return true;
  }
  exclusions() { return [...this.failed]; }
  latestSourceId() { return this.lastSourceId; }
}


type PreparedLink = { url: string; refreshAfterSeconds: number };
/** In-memory standby only: preparing a URL must not touch the playing source. */
export class PreparedDirectLink {
  private entry: { sessionId: string; link: PreparedLink; deadline: number } | null = null;
  remember(sessionId: string, link: PreparedLink, now = Date.now()) {
    this.entry = { sessionId, link, deadline: now + link.refreshAfterSeconds * 1000 };
  }
  take(sessionId: string, now = Date.now()): PreparedLink | null {
    const entry = this.entry;
    this.entry = null;
    if (!entry || entry.sessionId !== sessionId || entry.deadline <= now) return null;
    return { ...entry.link, refreshAfterSeconds: Math.max(1, Math.ceil((entry.deadline - now) / 1000)) };
  }
  clear() { this.entry = null; }
}
