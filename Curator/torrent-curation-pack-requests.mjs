import { playbackQualityId } from "../modules/profiles/playback-quality.ts";

/**
 * Hosted pack misses (issue #38). The hosted pack finder records every season it
 * tried in novi_pack_requests. Seasons where it found nothing, or never finished,
 * can be searched from this computer, which avoids hosted search cooldowns and
 * can use local Torznab connectors. Outcomes are written back so the nightly
 * catch-up waits its usual interval before trying those seasons again.
 */

const MISSES = new Set(["no-pack", "not-ready"]);
const DAY_MS = 24 * 60 * 60 * 1000;

export function packMisses(rows, preset, now = Date.now()) {
  return rows.filter(row => playbackQualityId(row.profile?.preset) === preset
    && (MISSES.has(row.outcome) || (row.outcome === null && Date.parse(row.requested_at) < now - DAY_MS)))
    .map(row => ({ tvdb_id: row.tvdb_id, season: row.season, ended: row.ended ?? null }));
}

export async function readPackMisses(client, serverId, account, preset) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from("novi_pack_requests").select("tvdb_id,season,profile,requested_at,outcome,ended")
      .eq("server_id", serverId).eq("account_scope", account).order("finished_at", { ascending: false, nullsFirst: true })
      .order("tvdb_id").order("season").range(offset, offset + 499).abortSignal(AbortSignal.timeout(15000));
    if (error) throw new Error(`Could not read hosted pack requests (${error.code ?? "unavailable"}).`);
    rows.push(...data);
    if (data.length < 500) return packMisses(rows, preset);
  }
}

/**
 * The outcome to record for one requested season, from the published scan
 * result. Null leaves the hosted record unchanged (the title was not scanned).
 */
export function packMissOutcome(target, season) {
  if (!target?.result || !["done", "partial", "covered"].includes(target.status)) return null;
  const result = JSON.parse(target.result);
  const ended = typeof result.ended === "boolean" ? result.ended : null;
  if (result.skipReason === "not-found") return null;
  if (result.skipReason) return { outcome: result.skipReason === "no-aired-episodes" ? "too-few-episodes" : "already-covered", tier: null, ended };
  const pack = result.selections.find(pick => pick.tier && (pick.scope === "show" || pick.scope === `season:${season}`)
    && pick.coverage.filter(key => Math.floor(key / 10000) === season).length >= 2);
  return pack ? { outcome: "adopted", tier: pack.tier, ended } : { outcome: "no-pack", tier: null, ended };
}

export async function finishPackMisses(client, serverId, account, misses, targets) {
  let recorded = 0;
  for (const miss of misses) {
    const outcome = packMissOutcome(targets.get(miss.tvdb_id), miss.season);
    if (!outcome) continue;
    const { error } = await client.rpc("novi_finish_pack_request", { p_server: serverId, p_account: account, p_tvdb_id: miss.tvdb_id,
      p_season: miss.season, p_outcome: outcome.outcome, p_tier: outcome.tier, p_ended: outcome.ended ?? miss.ended });
    if (error) throw new Error(`Could not record hosted pack outcomes (${error.code ?? "unavailable"}).`);
    recorded++;
  }
  return recorded;
}
