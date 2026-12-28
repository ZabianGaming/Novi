import { serverStoreConfigured } from "../deployment/server-store.ts";
import { policyConnection } from "../settings/cloud-policy-store.ts";
import { magnetInfoHash } from "./torrent-hash.ts";

export interface CuratedTorrent { hash: string; magnet: string; title: string; size: number | null; scope: number }
interface CuratedTarget { tvdbId: number; mediaType: "movie" | "series"; season?: number | null; episode?: number | null }

export async function replacedCuratedHashes(input: CuratedTarget): Promise<string[]> {
  const { season, episode } = input;
  if (input.mediaType === "series" && (season == null || episode == null)) return [];
  try {
    const { client, serverId } = policyConnection();
    let query = client.from("novi_replaced_curated_torrents").select("hash")
      .eq("server_id", serverId).eq("media_type", input.mediaType).eq("tvdb_id", input.tvdbId);
    if (season != null && episode != null && input.mediaType === "series") query = query.contains("coverage", [season * 10000 + episode]);
    const { data, error } = await query.abortSignal(AbortSignal.timeout(1500));
    return error ? [] : (data ?? []).map(row => row.hash);
  } catch { return []; }
}

export async function lookupCuratedTorrent(input: CuratedTarget, preset: string): Promise<CuratedTorrent | null> {
  if (!serverStoreConfigured() || !Number.isInteger(input.tvdbId) || input.tvdbId < 1) return null;
  const { season, episode } = input;
  let key = 0;
  if (input.mediaType === "series") {
    if (season == null || episode == null || !Number.isInteger(season) || !Number.isInteger(episode)
      || season < 1 || season > 999 || episode < 1 || episode > 9999) return null;
    key = season * 10000 + episode;
  }
  try {
    const { client, serverId } = policyConnection();
    const { data, error } = await client.rpc("novi_lookup_curated_torrent", {
      p_server_id: serverId, p_media_type: input.mediaType, p_tvdb_id: input.tvdbId, p_episode: key, p_preset: preset,
    }).abortSignal(AbortSignal.timeout(1500));
    const pick = data?.[0] as CuratedTorrent | undefined;
    return !error && pick && typeof pick.title === "string" && /^[0-9a-f]{40}$/.test(pick.hash)
      && magnetInfoHash(pick.magnet) === pick.hash ? pick : null;
  } catch { return null; }
}

/**
 * Indexers report sizes such as 104129966889.28 bytes; the curated size column is
 * a bigint, which rejects fractions and fails the whole publish.
 */
export function wholeBytes(size: number | null | undefined) {
  return typeof size === "number" && Number.isFinite(size) && size >= 1 ? Math.round(size) : null;
}

export async function promoteCuratedTorrent(input: CuratedTarget, scope: number, release: Omit<CuratedTorrent, "scope">, score: number) {
  try {
    const { client, serverId } = policyConnection();
    await client.rpc("novi_publish_curated_torrents", {
      p_server_id: serverId,
      p_picks: [{
        media_type: input.mediaType, tvdb_id: input.tvdbId, scope, coverage: scope ? [scope] : [],
        hash: release.hash, magnet: release.magnet, title: release.title.slice(0, 500), size: wholeBytes(release.size),
        preset: "balanced", score, observed_at: new Date().toISOString().slice(0, 10),
      }],
    }).abortSignal(AbortSignal.timeout(1500));
  } catch { /* A successful playback submission takes precedence over curation. */ }
}

/**
 * Notes that Novi just verified or confirmed a saved link, so the local Curator
 * does not search for it again soon. Scope is the movie (0), one episode, or a
 * season's pack search; one episode never marks the whole show. Best effort.
 */
export async function recordCurationCheck(input: { mediaType: "series" | "movie"; tvdbId?: number | null }, scope: number, preset: string, outcome: "linked" | "nothing" = "linked") {
  if (!serverStoreConfigured() || !input.tvdbId) return;
  try {
    const { client, serverId } = policyConnection();
    await client.rpc("novi_record_curation_checks", { p_server: serverId,
      p_checks: [{ media_type: input.mediaType, tvdb_id: input.tvdbId, preset, scope, outcome, source: "novi" }] }).abortSignal(AbortSignal.timeout(1500));
  } catch { /* A missing date only means the Curator checks this title sooner. */ }
}

/**
 * Makes a verified pack the primary link for the episodes it covers (issue #38).
 * The publish RPC keeps a wider existing pick, only replaces one it fully covers,
 * and removes the single-episode picks the new pack covers.
 */
export async function publishPackPicks(tvdbId: number, preset: string, release: Omit<CuratedTorrent, "scope">, picks: { scope: number; coverage: number[] }[], score: number) {
  if (!serverStoreConfigured() || !picks.length) return;
  const { client, serverId } = policyConnection();
  const observed = new Date().toISOString().slice(0, 10);
  const { error } = await client.rpc("novi_publish_curated_torrents", {
    p_server_id: serverId,
    p_picks: picks.map(pick => ({ ...release, title: release.title.slice(0, 500), size: wholeBytes(release.size), media_type: "series", tvdb_id: tvdbId,
      scope: pick.scope, coverage: pick.coverage, preset, score, observed_at: observed })),
  }).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("Could not publish the pack.");
}

export interface StalePick { scope: number; coverage: number[]; hash: string; preset: string; observed_at: string }

/**
 * Saved links for a movie (key 0) or episodes (season * 10000 + episode). An
 * automatic pick counts whatever preset saved it, because a title keeps only one;
 * manual versions always count. Callers check that the picks are still cached.
 */
export async function readSavedLinks(input: { mediaType: "movie" | "series"; tvdbId: number }, account: string, keys: number[]) {
  if (!serverStoreConfigured()) return { picks: [] as StalePick[], manual: [] as number[] };
  const { client, serverId } = policyConnection();
  const seasons = [...new Set(keys.map(key => Math.floor(key / 10000)))];
  const [picks, manual] = await Promise.all([
    client.from("novi_curated_torrent_picks").select("scope,coverage,hash,preset,observed_at")
      .eq("server_id", serverId).eq("media_type", input.mediaType).eq("tvdb_id", input.tvdbId).abortSignal(AbortSignal.timeout(5000)),
    client.from("novi_saved_media_versions").select("season,episode")
      .eq("server_id", serverId).eq("account_scope", account).eq("media_type", input.mediaType).eq("tvdb_id", input.tvdbId)
      .in("edition", ["theatrical", "unknown"]).in("season", seasons).abortSignal(AbortSignal.timeout(5000)),
  ]);
  if (picks.error || manual.error) throw new Error("Could not read the saved links.");
  return {
    // A movie pick stores no coverage; key 0 stands for the movie.
    picks: ((picks.data ?? []) as StalePick[]).map(pick => ({ ...pick, coverage: input.mediaType === "movie" ? [0] : pick.coverage })),
    manual: (manual.data ?? []).map(row => row.season * 10000 + row.episode),
  };
}

/**
 * Saves one verified link and drops the coverage of `stale` picks it replaces.
 * The RPC rechecks manual versions and newer picks under the curation lock.
 */
export async function publishLink(input: { mediaType: "movie" | "series"; tvdbId: number }, account: string, key: number, preset: string,
  release: Omit<CuratedTorrent, "scope">, score: number, stale: StalePick[]) {
  if (!serverStoreConfigured()) return;
  const { client, serverId } = policyConnection();
  const { error } = await client.rpc("novi_publish_curation_gaps", {
    p_server: serverId, p_account: account,
    // A dead link saved for another preset gives way too.
    p_replace_preset: stale.some(pick => pick.preset !== preset),
    p_picks: [{ media_type: input.mediaType, tvdb_id: input.tvdbId, scope: key, coverage: key ? [key] : [], hash: release.hash, magnet: release.magnet,
      title: release.title.slice(0, 500), size: wholeBytes(release.size), preset, score, observed_at: new Date().toISOString().slice(0, 10), stale }],
  }).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("Could not save the link.");
}

/** Pack picks (show-wide or season) for one show, to skip work already done. */
export async function readPackPicks(tvdbId: number, preset: string) {
  if (!serverStoreConfigured()) return [];
  const { client, serverId } = policyConnection();
  const { data, error } = await client.from("novi_curated_torrent_picks").select("scope,coverage")
    .eq("server_id", serverId).eq("media_type", "series").eq("tvdb_id", tvdbId).eq("preset", preset)
    .abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("Could not read the current picks.");
  return (data ?? []).filter(row => row.scope === 0 || row.scope % 10000 === 0) as { scope: number; coverage: number[] }[];
}
