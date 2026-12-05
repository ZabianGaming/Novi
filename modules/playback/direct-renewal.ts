import { playbackRpc, PlaybackStorageError } from "./cloud-session-store.ts";

type Renewal = { state: "allowed" | "limited" | "unavailable"; retryAfterSeconds: number };

/** Call after session/source ownership checks. Cloud admission is atomic across
 * isolates and stores no CDN URL, credential, or device IP. */
export async function claimDirectRenewal(userId: string, sessionId: string): Promise<Renewal> {
  const result = await playbackRpc<Renewal>("novi_claim_direct_renewal", { p_user_id: userId, p_session_id: sessionId });
  if (!result || !["allowed", "limited", "unavailable"].includes(result.state) || !Number.isSafeInteger(result.retryAfterSeconds) || result.retryAfterSeconds < 0 || result.retryAfterSeconds > 10) throw new PlaybackStorageError();
  return result;
}
