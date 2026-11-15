/**
 * Remembers that every subtitle source came up empty for one file, so reopening it (or retrying
 * after a miss) does not spend SubDL/OpenSubtitles quota again for a while. Provider errors such as
 * quota or outages are never recorded: those should be retried.
 */
export const SUBTITLE_MISS_TTL_MS = 12 * 60 * 60_000;

type MissStore = Pick<R2Bucket, "head" | "put">;

export function subtitleMissKey(trackKey: string) { return trackKey.replace(/\.vtt$/, ".miss"); }

/** The recorded steps of a miss younger than the TTL, or null. Store failures read as "no miss". */
export async function recentSubtitleMiss(store: MissStore | undefined, trackKey: string | null, now = Date.now()) {
  if (!store || !trackKey) return null;
  try {
    const object = await store.head(subtitleMissKey(trackKey));
    const checkedAt = Number(object?.customMetadata?.checkedAt);
    if (!object || !Number.isFinite(checkedAt) || now - checkedAt < 0 || now - checkedAt >= SUBTITLE_MISS_TTL_MS) return null;
    return object.customMetadata?.attempts || "cached";
  } catch { return null; }
}

export async function recordSubtitleMiss(store: MissStore | undefined, trackKey: string | null, attempts: string, now = Date.now()) {
  if (!store || !trackKey) return;
  try { await store.put(subtitleMissKey(trackKey), "", { customMetadata: { checkedAt: String(now), attempts: attempts.slice(0, 512) } }); } catch { /* A missing cache only costs a repeat search. */ }
}
