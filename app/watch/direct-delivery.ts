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
