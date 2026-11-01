export type HomeArtwork = { imageUrl: string; thumbnailUrl?: string | null; includesTitle: boolean; logoUrl: string | null; fallbackImageUrl: string | null };
type Artwork = HomeArtwork | null;
type StoredEntry = { key: string; value: Artwork; freshUntil: number; staleUntil: number; retryAt: number; touchedAt: number };
type Entry = StoredEntry & { result: Promise<Artwork> };
const storageKey = "novi-home-artwork-v1";
const day = 24 * 60 * 60 * 1000;
const retryDelay = 5 * 60 * 1000;
const missingLifetime = 6 * 60 * 60 * 1000;
const maxEntries = 256;
const maxStorageLength = 250000;
const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<Artwork>>();
const listeners = new Map<string, Set<(value: Artwork) => void>>();
type Priority = "visible" | "prefetch";
type Job = { key: string; priority: Priority; run: () => void };
const waiting: Job[] = [];
let active = 0, hydrated = false;

function artwork(value: unknown): Artwork | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  const validUrl = (url: unknown) => {
    if (typeof url !== "string" || url.length > 2048) return false;
    try { const parsed = new URL(url); return parsed.protocol === "https:" && !parsed.username && !parsed.password; } catch { return false; }
  };
  if (!validUrl(item.imageUrl) || typeof item.includesTitle !== "boolean" ||
    !(item.logoUrl === null || validUrl(item.logoUrl)) || !(item.fallbackImageUrl === null || validUrl(item.fallbackImageUrl))) return undefined;
  if (!(item.thumbnailUrl === undefined || item.thumbnailUrl === null || validUrl(item.thumbnailUrl))) return undefined;
  return { imageUrl: item.imageUrl as string, ...(item.thumbnailUrl !== undefined ? { thumbnailUrl: item.thumbnailUrl as string | null } : {}), includesTitle: item.includesTitle, logoUrl: item.logoUrl as string | null, fallbackImageUrl: item.fallbackImageUrl as string | null };
}

function hydrate() {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw || raw.length > maxStorageLength) return;
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return;
    const now = Date.now();
    for (const entry of entries.slice(-maxEntries)) {
      if (!entry || typeof entry !== "object" || typeof entry.key !== "string" || !/^(series|movie):[1-9]\d{0,14}$/.test(entry.key)) continue;
      const value = artwork(entry.value);
      if (value === undefined || ![entry.freshUntil, entry.staleUntil, entry.retryAt, entry.touchedAt].every(Number.isFinite) ||
        entry.staleUntil <= now || entry.staleUntil > now + 30 * day || entry.freshUntil > now + 7 * day ||
        entry.freshUntil > entry.staleUntil || entry.retryAt > now + retryDelay || entry.touchedAt > now) continue;
      cache.set(entry.key, { key: entry.key, value, freshUntil: value && value.thumbnailUrl === undefined ? Math.min(entry.freshUntil, now) : entry.freshUntil, staleUntil: entry.staleUntil,
        retryAt: entry.retryAt, touchedAt: entry.touchedAt, result: Promise.resolve(value) });
    }
  } catch { /* Private mode, blocked storage and corrupt data never block cards. */ }
}

function persist() {
  const now = Date.now();
  for (const [key, entry] of cache) if (entry.staleUntil <= now) cache.delete(key);
  const entries = [...cache.values()].sort((a, b) => a.touchedAt - b.touchedAt);
  while (entries.length > maxEntries) cache.delete(entries.shift()!.key);
  const stored = entries.map(({ key, value, freshUntil, staleUntil, retryAt, touchedAt }) => ({ key, value, freshUntil, staleUntil, retryAt, touchedAt }));
  // Bound bytes as well as count; store only public artwork references, never image data.
  let json = JSON.stringify(stored);
  while (json.length > maxStorageLength && stored.length) {
    cache.delete(stored.shift()!.key);
    json = JSON.stringify(stored);
  }
  try { localStorage.setItem(storageKey, json); } catch { /* Keep the memory cache when storage is full/unavailable. */ }
}

/** Allow visible cards to receive a background refresh without another lookup. */
export function subscribeHomeArtwork(mediaType: "movie" | "series", tvdbId: number, listener: (value: Artwork) => void) {
  const key = `${mediaType}:${tvdbId}`;
  const group = listeners.get(key) || new Set<(value: Artwork) => void>();
  group.add(listener); listeners.set(key, group);
  return () => { group.delete(listener); if (!group.size) listeners.delete(key); };
}

// Keep two slots available for visible cards while nearby rows prefetch.
function drain() {
  while (active < 4 && waiting.length) {
    const visible = waiting.findIndex(job => job.priority === "visible");
    if (visible < 0 && active >= 2) break;
    waiting.splice(visible < 0 ? 0 : visible, 1)[0].run();
  }
}

function refresh(mediaType: "movie" | "series", tvdbId: number, key: string, priority: Priority): Promise<Artwork> {
  const existing = pending.get(key);
  if (existing) {
    const job = waiting.find(job => job.key === key);
    if (job && priority === "visible") { job.priority = priority; drain(); }
    return existing;
  }
  let resolve!: (value: Artwork) => void;
  const result = new Promise<Artwork>(complete => { resolve = complete; });
  pending.set(key, result);
  const run = async () => {
    active++;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`/api/v1/metadata/card-artwork?mediaType=${mediaType}&tvdbId=${tvdbId}&v=2`, { signal: controller.signal });
      if (!response.ok) throw new Error("Artwork unavailable");
      const payload = await response.json() as { artwork?: unknown };
      const value = artwork(payload.artwork);
      if (value === undefined) throw new Error("Invalid artwork");
      const now = Date.now();
      cache.set(key, { key, value, freshUntil: now + (value ? 7 * day : missingLifetime),
        staleUntil: now + (value ? 30 * day : missingLifetime), retryAt: 0, touchedAt: now, result });
      persist();
      resolve(value);
      listeners.get(key)?.forEach(listener => listener(value));
    } catch {
      const now = Date.now();
      const saved = cache.get(key);
      if (saved && saved.staleUntil > now) { saved.retryAt = now + retryDelay; resolve(saved.value); }
      else { cache.set(key, { key, value: null, freshUntil: now + retryDelay, staleUntil: now + retryDelay,
        retryAt: now + retryDelay, touchedAt: now, result }); resolve(null); }
      persist();
    } finally { clearTimeout(timeout); pending.delete(key); active--; drain(); }
  };
  waiting.push({ key, priority, run: () => void run() });
  drain();
  return result;
}

/** Reuse device results immediately and refresh stale references in the background. */
export function readHomeArtwork(mediaType: "movie" | "series", tvdbId: number): Artwork {
  hydrate();
  const entry = cache.get(`${mediaType}:${tvdbId}`);
  return entry && entry.staleUntil > Date.now() ? entry.value : null;
}

export function loadHomeArtwork(mediaType: "movie" | "series", tvdbId: number, priority: Priority = "visible"): Promise<Artwork> {
  hydrate();
  const key = `${mediaType}:${tvdbId}`;
  const now = Date.now();
  const saved = cache.get(key);
  if (saved && saved.staleUntil > now) {
    saved.touchedAt = now;
    if (saved.freshUntil <= now && saved.retryAt <= now) void refresh(mediaType, tvdbId, key, priority);
    return saved.result;
  }
  return refresh(mediaType, tvdbId, key, priority);
}
