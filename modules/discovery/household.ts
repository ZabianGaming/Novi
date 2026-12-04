import type { PlayCounts } from "./trending.ts";
import { createClient } from "@supabase/supabase-js";
import { cloudConfigurationConnection, configurationStoreConfigured } from "../settings/server-configuration.ts";

const DAY_MS = 86400000;
const FORTNIGHT_DAYS = 14;

interface PlayRow { mediaType?: unknown; tvdbId?: unknown; watchedAt?: unknown }
interface HouseholdPlays { current: PlayCounts; previous: PlayCounts }

/** The oldest moment the chart cares about: two fortnights, so this one has a predecessor to move against. */
export function windowStart(now: Date) { return new Date(now.getTime() - 2 * FORTNIGHT_DAYS * DAY_MS).toISOString(); }

/** Splits raw progress rows into this fortnight's plays and the fortnight before it (the rule `novi_household_plays` implements). */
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

/** Optional household signal: an outage or missing store means no signal, never an error. */
export async function householdPlays(_database: D1Database | null | undefined, now = new Date()): Promise<HouseholdPlays> {
  try {
    if (!configurationStoreConfigured()) return { current: {}, previous: {} };
    const { url, secret, serverId } = cloudConfigurationConnection();
    const client = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await client.rpc("novi_household_plays", { p_server_id: serverId, p_owner_email: process.env.NOVI_OWNER_EMAIL?.trim().toLowerCase() || null, p_now: now.toISOString() });
    if (error || !validCounts(data?.current) || !validCounts(data?.previous)) throw new Error("Household statistics unavailable.");
    return { current: data.current, previous: data.previous };
  } catch { return { current: {}, previous: {} }; }
}

function validCounts(value: unknown): value is PlayCounts {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.entries(value).every(([key, count]) => /^(movie|series):[1-9][0-9]*$/.test(key) && typeof count === "number" && Number.isSafeInteger(count) && count >= 0);
}
