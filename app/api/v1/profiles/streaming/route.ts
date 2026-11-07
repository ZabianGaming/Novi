import { createSupabaseServerClient, getNoviUser } from "@/modules/accounts/supabase-server";
import { normalizeStreamingProfile, STREAMING_PRESETS, validStreamingProfile } from "@/modules/profiles/streaming-profile";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";
import { listSearchProfiles } from "@/modules/profiles/search-profiles";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET() {
  const user = await getNoviUser();
  if (!user) return reply({ detail: "Sign in to view your streaming profile." }, 401);
  try {
    const [profile,definitions]=await Promise.all([readAccountStreamingProfile(user.id),listSearchProfiles(getRuntimeBindings().DB??null)]);
    return reply({profile,presets:STREAMING_PRESETS.map(preset=>({...preset,...definitions.find(definition=>definition.id===preset.id)}))});
  }
  catch { return reply({ detail: "Your streaming preferences could not be loaded. Try again shortly." }, 503); }
}
export async function PUT(request: Request) {
  const client = await createSupabaseServerClient();
  if (!client || !await getNoviUser(client)) return reply({ detail: "Sign in to update your streaming profile." }, 401);
  let value: unknown; try { value = await request.json(); } catch { return reply({ detail: "A streaming profile is required." }, 400); }
  if (!validStreamingProfile(value)) return reply({ detail: "Choose a quality preset, dynamic range and language preference, and a size target between 0.25 and 10 GB/hour." }, 400);
  const saved = await client.auth.updateUser({ data: { novi_streaming_profile: normalizeStreamingProfile(value) } });
  if (saved.error) return reply({ detail: "Could not save your streaming profile. Try again." }, 503);
  const refreshed = await client.auth.refreshSession();
  if (refreshed.error) return reply({ detail: "Your profile was saved. Sign in again to use the updated preference." }, 503);
  return reply({ profile: normalizeStreamingProfile(value) });
}
function reply(value: unknown, status = 200) { return Response.json(value, { status, headers: { "cache-control": "private, no-store" } }); }
