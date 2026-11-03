import { createClient } from "@supabase/supabase-js";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { checked } from "@/modules/accounts/personal-data-cloud";
import { normalizeContinueDismissals } from "@/modules/playback/continue-dismissals";
import { trackablePlayback } from "@/modules/playback/progress-policy";
import { TvdbClient } from "@/modules/tvdb/client";
import { loadTvBrowseSection } from "@/app/tv/home-data";
import type { BrowseItem } from "@/app/tv/browse-model";

// Packaged webOS pages have an opaque origin. This endpoint uses bearer auth
// and never accepts cookies or grants cross-origin access to the hosted APIs.
const headers = {
  "access-control-allow-origin": "null",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "Authorization",
  "cache-control": "private, no-store",
};
export function OPTIONS() {
  return new Response(null, { status: 204, headers });
}
function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}
function presentation(item: BrowseItem) {
  const { mediaType, tvdbId, name, year, imageUrl, overview, detail, progress } = item;
  return { mediaType, tvdbId, name, year, imageUrl, overview, detail, progress };
}
export async function GET(request: Request) {
  const config = getSupabaseAuthConfiguration();
  if (!config.configured || !config.url || !config.publishableKey) {
    return reply({ detail: "Novi sign-in is unavailable." }, 503);
  }
  const query = new URL(request.url).searchParams;
  if (query.get("section") === "config") return reply({ url: config.url, publishableKey: config.publishableKey });
  const token = /^Bearer ([\w.-]{1,8192})$/.exec(request.headers.get("authorization") || "")?.[1];
  if (!token) return reply({ detail: "Sign in to browse Novi." }, 401);

  try {
    const client = createClient(config.url, config.publishableKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await client.auth.getUser(token);
    const user = data?.user;
    if (error || !user) return reply({ detail: "Sign in to browse Novi." }, 401);
    const access = user.app_metadata;
    if (user.email?.toLowerCase() !== config.ownerEmail && !(access.novi_access === true && access.novi_server_id === config.serverId)) {
      return reply({ detail: "This account does not have access to Novi preview." }, 403);
    }
    const section = query.get("section");
    if (section === "title") {
      const type = query.get("mediaType");
      const id = query.get("tvdbId") || "";
      if ((type !== "movie" && type !== "series") || !/^[1-9]\d{0,11}$/.test(id)) return reply({ detail: "Invalid title." }, 400);
      const title = await new TvdbClient().getTitle(type, Number(id));
      return reply({ name: title.name, year: title.year, overview: title.overview });
    }
    if (section !== "continue" && section !== "watchlist" && section !== "discovery") return reply({ detail: "Unknown section." }, 400);
    const result = await loadTvBrowseSection(user.id, "home", section, {
      personal: {
        watchlist: async () => (checked(await client.from("novi_watchlist").select("record").eq("user_id", user.id).order("added_at", { ascending: false }).limit(12)) || []).map(row => row.record),
        progress: async () => (checked(await client.from("novi_playback_progress").select("record").eq("user_id", user.id).order("watched_at", { ascending: false }).limit(500)) || []).map(row => ({ ...row.record, accountId: user.id })).filter(trackablePlayback),
        dismissals: async () => normalizeContinueDismissals(user.user_metadata?.novi_continue_dismissals),
      },
    });
    return reply({ rails: (result.rails || []).map(rail => ({ ...rail, items: rail.items.map(presentation) })), notice: result.notice });
  } catch {
    return reply({ detail: "Novi could not load this section. Try refreshing." }, 503);
  }
}
