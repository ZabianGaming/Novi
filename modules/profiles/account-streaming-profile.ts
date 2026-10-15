import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "../accounts/supabase-server";
import { getSupabaseAuthConfiguration } from "../accounts/supabase-config";
import { normalizeStreamingProfile } from "./streaming-profile";

export class StreamingProfileError extends Error {}
export async function readAccountStreamingProfile(userId: string, suppliedClient?: SupabaseClient | null) {
  if (getSupabaseAuthConfiguration().testMode) return normalizeStreamingProfile(null);
  const client = suppliedClient ?? await createSupabaseServerClient();
  const identity = client && await client.auth.getUser();
  if (!identity || identity.error || identity.data.user?.id !== userId) throw new StreamingProfileError("Your streaming preferences could not be loaded. Try again shortly.");
  // Read current account metadata, rather than a JWT that may predate a change
  // made on another device. This also prevents an outage from resetting choices.
  return normalizeStreamingProfile(identity.data.user.user_metadata?.novi_streaming_profile);
}
