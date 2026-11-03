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
    if (section === "search") {
      const term = (query.get("q") || "").trim().slice(0, 120);
      if (term.length < 2) return reply({ rails: [] });
      const page = await new TvdbClient().findTitlesPage(term, "all", "relevance", 0);
      return reply({ rails: [{ id: "search", title: "Search results", items: page.data.slice(0, 36).map(item => presentation({ ...item, href: "" })) }] });
    }
    if (section === "title" || section === "artwork") {
      const type = query.get("mediaType");
      const id = query.get("tvdbId") || "";
      if ((type !== "movie" && type !== "series") || !/^[1-9]\d{0,11}$/.test(id)) return reply({ detail: "Invalid title." }, 400);
      const tvdb = new TvdbClient();
      if (section === "artwork") {
        const art = await tvdb.getBackdrop(type, Number(id));
        return reply({ imageUrl: art?.imageUrl ?? null });
      }
      const title = await tvdb.getTitle(type, Number(id));
      const seasons = title.seasons.map(season => season.seasonNumber);
      const season = title.seasons.find(entry => String(entry.seasonNumber) === query.get("season")) ?? title.seasons.find(entry => entry.seasonNumber > 0) ?? title.seasons[0];
      const page = Math.min(1000, Math.max(0, Number.parseInt(query.get("page") || "0", 10) || 0));
      return reply({
        name: title.name, year: title.year, overview: title.overview, runtime: title.runtime, genres: title.genres,
        seasons, season: season?.seasonNumber, page,
        episodes: season?.episodes.slice(page * 18, (page + 1) * 18),
        hasNext: (season?.episodes.length ?? 0) > (page + 1) * 18,
      });
    }
    if (section !== "continue" && section !== "watchlist" && section !== "discovery") return reply({ detail: "Unknown section." }, 400);
    const view = query.get("view") || "home";
    if (view !== "home" && view !== "movie" && view !== "series" && view !== "watchlist") return reply({ detail: "Unknown view." }, 400);
    const offset = Math.min(6000, Math.max(0, Number.parseInt(query.get("offset") || "0", 10) || 0));
    const result = await loadTvBrowseSection(user.id, view, section, {
      offset,
      personal: {
        watchlist: async () => (checked(await client.from("novi_watchlist").select("record").eq("user_id", user.id).order("added_at", { ascending: false }).limit(view === "watchlist" ? 500 : 60)) || []).map(row => row.record),
        progress: async () => (checked(await client.from("novi_playback_progress").select("record").eq("user_id", user.id).order("watched_at", { ascending: false }).limit(500)) || []).map(row => ({ ...row.record, accountId: user.id })).filter(trackablePlayback),
        dismissals: async () => normalizeContinueDismissals(user.user_metadata?.novi_continue_dismissals),
      },
    });
    return reply({ rails: (result.rails || []).map(rail => ({ ...rail, items: rail.items.map(presentation) })), featured: result.featured?.map(presentation), grid: result.grid && { ...result.grid, items: result.grid.items.map(presentation) }, notice: result.notice });
  } catch {
    return reply({ detail: "Novi could not load this section. Try refreshing." }, 503);
  }
}
