import { deploymentMode } from "../deployment/profile.ts";
import { playbackRpc, PlaybackStorageError } from "./cloud-session-store.ts";

const renewals = new Map<string, number>();
const INTERVAL_MS = 10_000;
type Renewal = { state: "allowed" | "limited" | "unavailable"; retryAfterSeconds: number };

/** Call after session/source ownership checks. Cloud admission is atomic across
 * isolates and stores no CDN URL, credential, or device IP. */
export async function claimDirectRenewal(userId: string, sessionId: string): Promise<Renewal> {
  if (deploymentMode() === "cloud") {
    const result = await playbackRpc<Renewal>("novi_claim_direct_renewal", { p_user_id: userId, p_session_id: sessionId });
    if (!result || !["allowed", "limited", "unavailable"].includes(result.state) || !Number.isSafeInteger(result.retryAfterSeconds) || result.retryAfterSeconds < 0 || result.retryAfterSeconds > 10) throw new PlaybackStorageError();
    return result;
  }
  const now = Date.now(), key = JSON.stringify([process.env.SUPABASE_URL, process.env.NOVI_SERVER_ID, userId, sessionId]);
  for (const [id, time] of renewals) if (now - time >= INTERVAL_MS) renewals.delete(id);
  const prior = renewals.get(key);
  if (prior !== undefined) return { state: "limited", retryAfterSeconds: Math.max(1, Math.ceil((prior + INTERVAL_MS - now) / 1000)) };
  if (renewals.size >= 4096) return { state: "limited", retryAfterSeconds: 10 };
  renewals.set(key, now);
  return { state: "allowed", retryAfterSeconds: 0 };
}
