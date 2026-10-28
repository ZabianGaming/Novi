export const TORBOX_SOURCE_TTL_MS = 150 * 60_000;

/** Refresh before this process's conservative cache deadline, not two hours
 * after every reuse of an already old URL. Never rewrite the signed URL. */
export function directLinkRefreshSeconds(expiresAt: number, now = Date.now()) {
  if (!Number.isFinite(expiresAt)) return 300;
  return Math.max(1, Math.min(7200, Math.floor((expiresAt - now) / 1000) - 300));
}
