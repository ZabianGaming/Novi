import type { SupabaseClient } from "@supabase/supabase-js";

export type ResumeExpiryResult = { state: "disabled" | "busy" | "complete"; expired: number };
export const RESUME_EXPIRY_MAX_BATCH = 100;

/**
 * One bounded call to novi_expire_resume_positions (migration 202610180025).
 * The RPC only touches accounts whose owner chose a finite "Keep resume
 * positions" period; Never is the default and accounts without a saved
 * preference are never selected. The owner-only database control
 * (novi_resume_expiry_control) can turn it off, which returns "disabled".
 */
export async function expireResumePositions(client: SupabaseClient, limit: number, signal: AbortSignal): Promise<ResumeExpiryResult> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > RESUME_EXPIRY_MAX_BATCH) throw new TypeError("Invalid resume expiry limit.");
  const { data, error } = await client.rpc("novi_expire_resume_positions", { p_limit: limit }).abortSignal(signal);
  if (error || !validResult(data, limit)) throw new Error("Resume expiry is unavailable; no successful batch was confirmed.");
  return data;
}

function validResult(data: unknown, limit: number): data is ResumeExpiryResult {
  if (!data || typeof data !== "object") return false;
  const { state, expired } = data as Record<string, unknown>;
  return (state === "disabled" || state === "busy" || state === "complete") && typeof expired === "number"
    && Number.isSafeInteger(expired) && expired >= 0 && expired <= limit && (state === "complete" || expired === 0);
}
