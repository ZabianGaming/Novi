/** Provider credentials are opaque: never apply Novi's token rewriting to them. */
export async function refreshDirectDelivery(sessionId: string, signal: AbortSignal) {
  const response = await fetch(`/api/v1/playback/sessions/${encodeURIComponent(sessionId)}/direct-url`, { method: "POST", signal, cache: "no-store" });
  if (!response.ok) throw new Error("The direct playback link could not be refreshed.");
  const value = await response.json() as { streamUrl: string; refreshAfterSeconds: number };
  const url = new URL(value.streamUrl);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid direct playback link.");
  return { url: url.toString(), refreshAfterSeconds: Math.max(1, Math.min(7200, value.refreshAfterSeconds || 7200)) };
}

/** A failed direct connection gets one new URL, then requires explicit fallback. */
export class DirectDeliveryRecovery {
  private refreshed = false;
  retry() { if (this.refreshed) return false; this.refreshed = true; return true; }
}

/** Keep failed files excluded across at most three automatic source changes. */
export function isDirectFormatError(code: number | undefined) { return code === 3 || code === 4; }

export class DirectCopyRecovery {
  private readonly failed = new Set<string>();
  reject(sourceId: string | null | undefined) {
    const match = /^source_torbox_(\d+)_(\d+)$/.exec(sourceId ?? "");
    if (!match) return false;
    const href = `/watch/${match[1]}/${match[2]}`;
    if (this.failed.size >= 3 || this.failed.has(href)) return false;
    this.failed.add(href);
    return true;
  }
  exclusions() { return [...this.failed]; }
}
