import { progressKey } from "./progress-record.ts";

interface BulkContext {
  tvdbId: number; mediaType: "series" | "movie"; name: string; year?: string | null; imdbId?: string | null;
  seasonNumber?: number | null; episodeNumber?: number | null; episodeTvdbId?: number | null; episodeName?: string | null; imageUrl?: string | null;
}
interface BulkExisting { key: string; durationSeconds?: number; positionSeconds?: number; playbackHref?: string | null }

function bulkKey(context: BulkContext) {
  return progressKey(context.mediaType, context.tvdbId, context.seasonNumber, context.episodeNumber);
}

/**
 * Build one payload for a whole season or series. Marking unwatched removes the
 * rows outright rather than writing zeroed progress, so "unwatched" and "never
 * started" stay the same state everywhere in the UI.
 */
export function bulkProgressPayload(contexts: BulkContext[], completed: boolean, existing: BulkExisting[], now: string) {
  const keys = contexts.map(bulkKey);
  if (!completed) return { items: [], removedKeys: keys };
  const items = contexts.map((context, index) => {
    const previous = existing.find((candidate) => candidate.key === keys[index]);
    const duration = previous?.durationSeconds ?? 0;
    return { ...context, key: keys[index], playbackHref: previous?.playbackHref ?? null, positionSeconds: duration, durationSeconds: duration, completed: true, watchedAt: now };
  });
  return { items, removedKeys: [] as string[] };
}
