import type { PlayCounts } from "./trending.ts";
import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection, cloudConfigurationEnabled } from "../settings/server-configuration.ts";

const DAY_MS = 86400000;
const FORTNIGHT_DAYS = 14;

interface PlayRow { mediaType?: unknown; tvdbId?: unknown; watchedAt?: unknown }
export interface HouseholdPlays { current: PlayCounts; previous: PlayCounts }

const PLAYS_SQL = "SELECT media_type AS mediaType, tvdb_id AS tvdbId, watched_at AS watchedAt FROM playback_progress WHERE watched_at >= ?";

/** The oldest moment the chart cares about: two fortnights, so this one has a predecessor to move against. */
export function windowStart(now: Date) { return new Date(now.getTime() - 2 * FORTNIGHT_DAYS * DAY_MS).toISOString(); }

/** Splits raw progress rows into this fortnight's plays and the fortnight before it. */
export function tallyPlays(rows: PlayRow[], now: Date): HouseholdPlays {
  const current: PlayCounts = {};
  const previous: PlayCounts = {};
  for (const row of rows) {
    const mediaType = row.mediaType === "series" || row.mediaType === "movie" ? row.mediaType : null;
    const tvdbId = Number(row.tvdbId);
    const watchedAt = Date.parse(String(row.watchedAt));
    if (!mediaType || !Number.isSafeInteger(tvdbId) || tvdbId <= 0 || !Number.isFinite(watchedAt)) continue;
    const days = (now.getTime() - watchedAt) / DAY_MS;
    const bucket = days < 0 || days < FORTNIGHT_DAYS ? current : days < 2 * FORTNIGHT_DAYS ? previous : null;
    if (!bucket) continue;
    const key = `${mediaType}:${tvdbId}`;
    bucket[key] = (bucket[key] ?? 0) + 1;
  }
  return { current, previous };
}

/** Optional household signal. Cloud errors never fall back to old local progress. */
export async function householdPlays(database: D1Database | null | undefined, now = new Date()): Promise<HouseholdPlays> {
  try {
    if (cloudConfigurationEnabled()) {
      const { url, secret, serverId } = cloudConfigurationConnection();
      const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      const { data, error } = await client.rpc("novi_household_plays", { p_server_id: serverId, p_owner_email: process.env.NOVI_OWNER_EMAIL?.trim().toLowerCase() || null, p_now: now.toISOString() });
      if (error || !validCounts(data?.current) || !validCounts(data?.previous)) throw new Error("Household statistics unavailable.");
      return { current: data.current, previous: data.previous };
    }
    if (!database) return { current: {}, previous: {} };
    const result = await database.prepare(PLAYS_SQL).bind(windowStart(now)).all<PlayRow>();
    return tallyPlays(result.results ?? [], now);
  } catch { return { current: {}, previous: {} }; }
}

function validCounts(value: unknown): value is PlayCounts {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([key, count]) => /^(movie|series):[1-9][0-9]*$/.test(key) && typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
}
