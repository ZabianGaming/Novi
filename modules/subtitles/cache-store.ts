import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection } from "../settings/server-configuration.ts";

/**
 * Saved subtitle results, one per playable file (see the route's cache key). A found subtitle is
 * served again on every later play; "nothing found" is remembered for SUBTITLE_MISS_TTL_MS so
 * retries do not spend provider quota. Provider errors are never saved.
 *
 * Hosted Workers use Supabase (`novi_subtitle_cache`, shared by preview and production because
 * subtitles are not personal data). Local servers keep using the R2 `MEDIA` binding when present.
 * Every store failure reads as "not cached": playback must not depend on the cache.
 */
export const SUBTITLE_MISS_TTL_MS = 12 * 60 * 60_000;
/** Larger subtitles are served but not saved. */
export const SUBTITLE_CACHE_MAX_BYTES = 2 * 1024 * 1024;
export type SubtitleCacheSource = "embedded" | "subdl" | "opensubtitles";
export interface SubtitleCacheEntry { vtt: string | null; source: string; attempts: string; checkedAt: number }

export interface SubtitleCacheStore {
  read(key: string): Promise<SubtitleCacheEntry | null>;
  saveTrack(key: string, vtt: string, source: SubtitleCacheSource): Promise<void>;
  saveMiss(key: string, attempts: string): Promise<void>;
}

/** A saved subtitle, or a "nothing found" younger than the TTL; anything else is null. */
export async function readSubtitleCache(store: SubtitleCacheStore | null, key: string | null, now = Date.now()) {
  if (!store || !key) return null;
  try {
    const entry = await store.read(key);
    if (!entry) return null;
    if (entry.vtt) return entry;
    const age = now - entry.checkedAt;
    return Number.isFinite(age) && age >= 0 && age < SUBTITLE_MISS_TTL_MS ? entry : null;
  } catch { return null; }
}
export async function saveSubtitleTrack(store: SubtitleCacheStore | null, key: string | null, vtt: string, source: SubtitleCacheSource) {
  if (!store || !key || new TextEncoder().encode(vtt).length > SUBTITLE_CACHE_MAX_BYTES) return;
  try { await store.saveTrack(key, vtt, source); } catch { /* A missing cache only costs a repeat search. */ }
}
export async function saveSubtitleMiss(store: SubtitleCacheStore | null, key: string | null, attempts: string) {
  if (!store || !key) return;
  try { await store.saveMiss(key, attempts.slice(0, 512)); } catch { /* A missing cache only costs a repeat search. */ }
}

export function r2SubtitleCache(bucket: Pick<R2Bucket, "get" | "head" | "put">): SubtitleCacheStore {
  const missKey = (key: string) => key.replace(/\.vtt$/, ".miss");
  return {
    async read(key) {
      const track = await bucket.get(key);
      if (track) return { vtt: await new Response(track.body).text(), source: track.customMetadata?.source || "novi-cache", attempts: "", checkedAt: track.uploaded?.getTime?.() ?? 0 };
      const miss = await bucket.head(missKey(key));
      return miss ? { vtt: null, source: "none", attempts: miss.customMetadata?.attempts || "", checkedAt: Number(miss.customMetadata?.checkedAt) } : null;
    },
    async saveTrack(key, vtt, source) { await bucket.put(key, vtt, { httpMetadata: { contentType: "text/vtt; charset=utf-8" }, customMetadata: { source } }); },
    async saveMiss(key, attempts) { await bucket.put(missKey(key), "", { customMetadata: { checkedAt: String(Date.now()), attempts } }); },
  };
}

const TABLE = "novi_subtitle_cache";
/** Saved subtitles record when they were last played at most this often, to keep reads cheap. */
const TOUCH_AFTER_MS = 24 * 60 * 60_000;
/** One isolate asks the database to prune at most this often; the database itself prunes at most daily. */
const PRUNE_ATTEMPT_MS = 6 * 60 * 60_000;
let lastPruneAttempt = 0;
type Result = PromiseLike<{ data?: unknown; error: unknown }>;
/** The slice of the Supabase client this store uses (an interface so tests can supply a fake). */
interface Client {
  from(table: string): {
    select(columns: string): { eq(column: string, value: string): { maybeSingle(): Result } };
    upsert(row: Record<string, unknown>, options: { onConflict: string }): Result;
    update(values: Record<string, unknown>): { eq(column: string, value: string): Result };
  };
  rpc(name: string): Result;
}
interface Row { vtt: string | null; source: string; attempts: string; checked_at: string; last_used_at: string }

/**
 * Prunes only on production (`prune` defaults from NOVI_DEPLOYMENT_ENVIRONMENT): preview shares the database and keeps cleanup disabled.
 * Pruning removes subtitles unplayed for 90 days and misses older than 7 days.
 */
export function supabaseSubtitleCache(options: { prune?: boolean; client?: Client; now?: () => number } = {}): SubtitleCacheStore {
  const prune = options.prune ?? process.env.NOVI_DEPLOYMENT_ENVIRONMENT === "production";
  const now = options.now ?? Date.now;
  const client = () => options.client ?? connect();
  const ok = async (operation: PromiseLike<{ error: unknown }>) => { const { error } = await operation; if (error) throw error; };
  const maybePrune = async (database: Client) => {
    if (!prune || now() - lastPruneAttempt < PRUNE_ATTEMPT_MS) return;
    lastPruneAttempt = now();
    try { await ok(database.rpc("novi_prune_subtitle_cache")); } catch { /* Retried by a later write. */ }
  };
  const upsert = async (row: { cache_key: string; vtt: string | null; source: string; attempts: string }) => {
    const database = client(); const at = new Date(now()).toISOString();
    await ok(database.from(TABLE).upsert({ ...row, checked_at: at, last_used_at: at }, { onConflict: "cache_key" }));
    await maybePrune(database);
  };
  return {
    async read(key) {
      const database = client();
      const { data, error } = await database.from(TABLE).select("vtt, source, attempts, checked_at, last_used_at").eq("cache_key", key).maybeSingle();
      if (error) throw error;
      const row = data as Row | null;
      if (!row) return null;
      if (row.vtt && now() - Date.parse(row.last_used_at) >= TOUCH_AFTER_MS) { try { await ok(database.from(TABLE).update({ last_used_at: new Date(now()).toISOString() }).eq("cache_key", key)); } catch { /* Only affects pruning. */ } }
      return { vtt: row.vtt, source: row.source, attempts: row.attempts, checkedAt: Date.parse(row.checked_at) };
    },
    async saveTrack(key, vtt, source) { await upsert({ cache_key: key, vtt, source, attempts: "" }); },
    async saveMiss(key, attempts) { await upsert({ cache_key: key, vtt: null, source: "none", attempts }); },
  };
}

function connect(): Client {
  const { url, secret } = cloudConfigurationConnection();
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) as unknown as Client;
}
