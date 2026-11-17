/** HTTP Retry-After accepts either seconds or an HTTP date. */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const text = value.trim(), seconds = /^\d+$/.test(text) ? Number(text) : NaN;
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(text) - now;
  return Number.isFinite(delay) && delay > 0 ? Math.min(delay, 7 * 24 * 60 * 60_000) : undefined;
}
