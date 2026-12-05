import { serverStoreConfigured } from "../deployment/server-store.ts";
import { catalogConnection } from "../media-items/cloud-catalog.ts";
import { introMatchesTimeline } from "./intro-markers.ts";

type Range = { startSeconds: number; endSeconds: number };
const cache = new Map<number, { range: Range | undefined; expiresAt: number }>();

export async function readSeriesIntroDefault(seriesId: number, fetcher?: typeof fetch): Promise<Range | undefined> {
  if (!serverStoreConfigured()) return;
  const cached = cache.get(seriesId);
  if (cached && cached.expiresAt > Date.now()) return cached.range;
  try {
    const { client } = catalogConnection(fetcher);
    const { data, error } = await client.from("novi_series_intro_defaults").select("start_seconds,end_seconds")
      .eq("series_tvdb_id", seriesId).abortSignal(AbortSignal.timeout(750)).maybeSingle();
    if (error) return;
    const range = data ? { startSeconds: data.start_seconds, endSeconds: data.end_seconds } : undefined;
    cache.delete(seriesId);
    if (cache.size >= 256) cache.delete(cache.keys().next().value!);
    cache.set(seriesId, { range, expiresAt: Date.now() + 5 * 60_000 });
    return range;
  } catch { /* A series default is optional. */ }
}

export function seriesIntroForRuntime(range: Range | undefined, durationMs: number) {
  if (!range) return;
  const durationSeconds = durationMs / 1000;
  const marker = { ...range, durationSeconds };
  return range.endSeconds <= durationSeconds / 2 && introMatchesTimeline(marker, durationSeconds) ? marker : undefined;
}
