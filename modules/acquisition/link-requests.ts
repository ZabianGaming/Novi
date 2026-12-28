import { serverStoreConfigured } from "../deployment/server-store.ts";
import { policyConnection } from "../settings/cloud-policy-store.ts";
import { linkScope, type LinkJobParams, type LinkOutcome } from "./link-finder.ts";

/** Records background link searches (migration 202612270001) for the nightly task. */
export async function recordLinkRequest(params: LinkJobParams) {
  if (!serverStoreConfigured()) return;
  const { client, serverId } = policyConnection();
  const { error } = await client.rpc("novi_record_link_request", {
    p_server: serverId, p_account: params.account, p_media_type: params.mediaType, p_tvdb_id: params.tvdbId,
    p_season: params.season, p_episode: params.episode, p_profile: params.profile,
  }).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("Could not record the link request.");
}

export async function finishLinkRequest(params: LinkJobParams, outcome: LinkOutcome, ended: boolean | null) {
  if (!serverStoreConfigured()) return;
  const { client, serverId } = policyConnection();
  const { error } = await client.rpc("novi_finish_link_request", {
    p_server: serverId, p_account: params.account, p_media_type: params.mediaType, p_tvdb_id: params.tvdbId,
    p_scope: linkScope(params), p_outcome: outcome, p_ended: ended,
  }).abortSignal(AbortSignal.timeout(5000));
  if (error) throw new Error("Could not record the link outcome.");
}
