export type HomeArtwork = { imageUrl: string; includesTitle: boolean; logoUrl: string | null; fallbackImageUrl: string | null };
type Artwork = HomeArtwork | null;
const cache = new Map<string, { expires: number; result: Promise<Artwork> }>();
const waiting: (() => void)[] = [];
let active = 0;

/** Share artwork across home rows and limit work on slower TVs/connections. */
export function loadHomeArtwork(mediaType: "movie" | "series", tvdbId: number): Promise<Artwork> {
  const key = `${mediaType}:${tvdbId}`;
  const saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return saved.result;
  const result = new Promise<Artwork>(resolve => {
    const run = async () => {
      active++;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(`/api/v1/metadata/card-artwork?mediaType=${mediaType}&tvdbId=${tvdbId}`, { signal: controller.signal });
        const payload = response.ok ? await response.json() as { artwork?: Artwork } : null;
        resolve(payload?.artwork ?? null);
      } catch { resolve(null); }
      finally { clearTimeout(timeout); active--; waiting.shift()?.(); }
    };
    if (active < 4) void run(); else waiting.push(() => void run());
  });
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Date.now() + 5 * 60 * 1000, result });
  return result;
}
