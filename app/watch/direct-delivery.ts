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
