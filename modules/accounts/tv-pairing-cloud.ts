import { createSupabaseAdminClient } from "./supabase-server";
import { TvPairingError, type PairingStore } from "./tv-pairing";

export const cloudTvPairingStore: PairingStore = async parameters => {
  const client = createSupabaseAdminClient();
  if (!client) throw new TvPairingError(503, "pairing_unavailable", "TV sign-in is unavailable.");
  const { data, error } = await client.rpc("novi_tv_pairing", parameters);
  if (error || !data || typeof data.state !== "string") {
    throw new TvPairingError(503, "pairing_storage_unavailable", "TV sign-in storage is not ready. Ask the server owner to check setup.");
  }
  return data;
};
