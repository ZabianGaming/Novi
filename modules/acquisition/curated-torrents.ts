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

export async function promoteCuratedTorrent(input: CuratedTarget, scope: number, release: Omit<CuratedTorrent, "scope">, score: number) {
  try {
    const { client, serverId } = policyConnection();
    await client.rpc("novi_publish_curated_torrents", {
      p_server_id: serverId,
      p_picks: [{
        media_type: input.mediaType, tvdb_id: input.tvdbId, scope, coverage: scope ? [scope] : [],
        hash: release.hash, magnet: release.magnet, title: release.title.slice(0, 500), size: release.size,
        preset: "balanced", score, observed_at: new Date().toISOString().slice(0, 10),
      }],
    }).abortSignal(AbortSignal.timeout(1500));
  } catch { /* A successful playback submission takes precedence over curation. */ }
}

export async function publishPreparedSeasonPack(input: CuratedTarget, preset: string, coverage: number[], release: Omit<CuratedTorrent, "scope">, score: number) {
  if (!serverStoreConfigured() || input.mediaType !== "series" || !input.season || coverage.length < 2) return;
  try {
    const { client, serverId } = policyConnection();
    await client.rpc("novi_publish_curated_torrents", {
      p_server_id: serverId,
      p_picks: [{ ...release, title: release.title.slice(0, 500), media_type: "series", tvdb_id: input.tvdbId,
        scope: input.season * 10000, coverage, preset, score, observed_at: new Date().toISOString().slice(0, 10) }],
    }).abortSignal(AbortSignal.timeout(1500));
  } catch { /* The verified download remains available to playback. */ }
}
