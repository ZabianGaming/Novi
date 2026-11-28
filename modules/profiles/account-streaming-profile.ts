import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient, verifiedAuthUser } from "../accounts/supabase-server";
import { getSupabaseAuthConfiguration } from "../accounts/supabase-config";
import { normalizeStreamingProfile, STREAMING_PRESETS } from "./streaming-profile";
import { resolveSearchProfile } from "./search-profiles";
import { getRuntimeBindings } from "../runtime";

export class StreamingProfileError extends Error {}
export async function readAccountStreamingProfile(userId: string, suppliedClient?: SupabaseClient | null) {
  if (getSupabaseAuthConfiguration().testMode) return normalizeStreamingProfile(null);
  const client = suppliedClient === undefined ? await createSupabaseServerClient() : suppliedClient;
  // The TV entry point has already fetched this account for the request.
  const verified = verifiedAuthUser(client);
  const identity = verified ? { data: { user: verified }, error: null } : client && await client.auth.getUser();
  if (!identity || identity.error || identity.data.user?.id !== userId) throw new StreamingProfileError("Your streaming preferences could not be loaded. Try again shortly.");
  // Read current account metadata, rather than a JWT that may predate a change
  // made on another device. This also prevents an outage from resetting choices.
  const stored=identity.data.user.user_metadata?.novi_streaming_profile;
  if (stored===undefined || stored===null) {
    // Keep an old assigned default until the account explicitly chooses a profile.
    const assigned=await resolveSearchProfile(getRuntimeBindings().DB??null,userId);
    const preset=STREAMING_PRESETS.find(preset=>preset.id===assigned.id)??STREAMING_PRESETS[1];
    return normalizeStreamingProfile({preset:preset.id,gbPerHour:preset.gbPerHour});
  }
  return normalizeStreamingProfile(stored);
}
