import { serverStoreConfigured } from "../deployment/server-store.ts";
import { policyConnection } from "../settings/cloud-policy-store.ts";
import type { PackJobParams, PackOutcome } from "./pack-consolidation.ts";

/** Records each background pack attempt (migration 202612210001) for the nightly catch-up. */
export async function recordPackRequest(params: PackJobParams) {
  if (!serverStoreConfigured()) return;
  const { client, serverId } = policyConnection();
  const { error } = await client.rpc("novi_record_pack_request", {
    p_server: serverId, p_account: params.account, p_tvdb_id: params.tvdbId, p_season: params.season, p_profile: params.profile,
  }).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("Could not record the pack request.");
}

export async function finishPackRequest(params: PackJobParams, outcome: PackOutcome, ended: boolean | null) {
  if (!serverStoreConfigured()) return;
  const { client, serverId } = policyConnection();
  const { error } = await client.rpc("novi_finish_pack_request", {
    p_server: serverId, p_account: params.account, p_tvdb_id: params.tvdbId, p_season: params.season,
    p_outcome: outcome.state === "adopted" ? "adopted" : outcome.reason, p_tier: outcome.state === "adopted" ? outcome.tier : null, p_ended: ended,
  }).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("Could not record the pack outcome.");
}
