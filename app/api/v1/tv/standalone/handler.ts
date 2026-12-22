import { standalonePlayer } from "./player";
import { reportFailure } from "@/modules/observability/report-failure";
import { latestWebosRelease, ReleaseAccessError } from "./updates";
import { createSupabaseServerClient, withVerifiedNoviAccount } from "@/modules/accounts/supabase-server";
import { listRecentSearches, updateRecentSearch } from "@/modules/accounts/recent-searches";
import { isAdmin, roleForClaims } from "@/modules/accounts/roles";
import { grantsServerAccess } from "@/modules/accounts/server-access";
import { matchingPlaylists } from "@/app/catalog-search-view";
import { browsePublicPlaylists, readPublicPlaylist } from "@/modules/playlists/public";
import { cloudPublicPlaylist, cloudPublicPlaylists } from "@/modules/playlists/public-cloud";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { checked, PersonalDataError } from "@/modules/accounts/personal-data-cloud";
import { continueTitleKey, normalizeContinueDismissals, validContinueTarget } from "@/modules/playback/continue-dismissals";
import { trackablePlayback } from "@/modules/playback/progress-policy";
import { episodeSuccessor } from "@/modules/playback/episode-successor";
import { TvdbClient } from "@/modules/tvdb/client";
import { resolveContinueWatching } from "@/app/home-personal-rows";
import { tvTitleHref } from "@/app/tv/interface-model";
import { loadTvBrowseSection } from "@/app/tv/home-data";
import { validProgress } from "@/modules/playback/progress-record";
import { isUpcomingRelease } from "@/modules/tvdb/release";
import { CATALOG_GENRES, findGenre } from "@/modules/tvdb/genres";
import type { BrowseItem } from "@/app/tv/browse-model";
import { loadRelatedMovies, relatedMovieOptions } from "@/modules/discovery/load-related-movies";
import { loadMyContent, loadMyContentProgress } from "@/modules/my-content/library";
import { TorBoxClientError } from "@/modules/torbox/client";

// Bearer-only: any TV runtime may call it whatever origin it reports (LG "null", Samsung "file://").
export const packagedHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type",
  "cache-control": "private, no-store",
};
export const browserHeaders = { "cache-control": "private, no-store" };
function responder(headers: Record<string, string>) {
  return (value: unknown, status = 200) => Response.json(value, { status, headers });
}
function savedWatchPath(value: string | null | undefined) {
  if (!value?.startsWith("/watch/")) return undefined;
  try {
    const base = "https://novi.invalid";
    const url = new URL(value, base);
    if (url.origin !== base || !url.pathname.startsWith("/watch/")) return undefined;
    url.searchParams.delete("resume");
    return url.pathname + url.search;
  } catch {
    return undefined;
  }
}
function presentation(item: BrowseItem) {
  const { mediaType, tvdbId, name, year, imageUrl, thumbnailUrl, overview, detail, progress, positionSeconds } = item;
  return { mediaType, tvdbId, name, year, imageUrl, thumbnailUrl: thumbnailUrl || undefined, overview, detail, progress, positionSeconds };
}
// Separate entry points select authentication; request headers never select it.
export async function handleTvRequest(request: Request, write: boolean, browser = false) {
  const headers = browser ? browserHeaders : packagedHeaders;
  const reply = responder(headers);
  if (browser && (request.headers.get("sec-fetch-site") === "cross-site" ||
      (write && request.headers.get("origin") !== new URL(request.url).origin))) {
    return reply({ detail: "Use Novi on this website to make changes." }, 403);
  }
  const config = getSupabaseAuthConfiguration();
  if (!config.configured || !config.url || !config.publishableKey) {
    return reply({ detail: "Novi sign-in is unavailable." }, 503);
  }
  const query = new URL(request.url).searchParams;
  if (!browser && !write && query.get("section") === "config") return reply({ url: config.url, publishableKey: config.publishableKey });
  const token = /^Bearer ([\w.-]{1,8192})$/.exec(request.headers.get("authorization") || "")?.[1];
  if (!browser && !token) return reply({ detail: "Sign in to browse Novi." }, 401);

  let userId: string | null = null;
  try {
    const client = browser ? await createSupabaseServerClient() : createClient(config.url, config.publishableKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    if (!client) return reply({ detail: "Sign in to browse Novi." }, 401);
    const { data, error } = await client.auth.getUser(browser ? undefined : token);
    const user = data?.user;
    if (error && ![400, 401, 403].includes(error.status ?? 0)) {
      await reportFailure({ code: "auth.unavailable", category: "accounts", severity: "warning", message: "Supabase sign-in could not check a TV session.", detail: { status: error.status ?? null } });
      return reply({ detail: "Novi sign-in is temporarily unavailable. Try again." }, 503);
    }
    if (error || !user) return reply({ detail: "Sign in to browse Novi." }, 401);
    const access = user.app_metadata;
    if (user.email?.toLowerCase() !== config.ownerEmail && !grantsServerAccess(access, config.serverId)) {
      return reply({ detail: "This account does not have access to Novi preview." }, 403);
    }
    if (browser && request.headers.get("x-novi-tv-account") !== user.id) {
      return reply({ code: "tv_account_changed", detail: "Your account changed. Reload Novi." }, 409);
    }
    userId = user.id;
    const section = query.get("section");
    if (!write && section === "identity") return reply({ userId: user.id });
    if (browser && section === "logout" && write) {
      const { error: logoutError } = await client.auth.signOut({ scope: "local" });
      return logoutError ? reply({ detail: "Could not sign out. Try again." }, 503) : reply({ signedOut: true });
    }
    if (browser && (section === "config" || section === "updates" || section === "logout")) {
      return reply({ detail: "This operation is only available in the installed TV app." }, 400);
    }
    if (!write && section === "updates") return reply({ release: await latestWebosRelease() });
    if (section === "episode-autoplay") {
      if (!write) return reply({ enabled: user.user_metadata?.novi_episode_autoplay !== false });
      const input = await request.json().catch(() => null) as { enabled?: unknown } | null;
      if (typeof input?.enabled !== "boolean") return reply({ detail: "Choose whether to autoplay episodes." }, 400);
      const { error: saveError } = await client.auth.updateUser({ data: { novi_episode_autoplay: input.enabled } });
      return saveError ? reply({ detail: "Could not save autoplay. Try again." }, 503) : reply({ enabled: input.enabled });
    }
    if (section === "continue-dismiss" && write) {
      // Remove from Continue Watching on the TV title page (issue #36); the same
      // account dismissal the web card menu and title page write.
      const input = await request.json().catch(() => null) as unknown;
      const target = { ...(input && typeof input === "object" ? input : {}), expectedUserId: user.id };
      if (!validContinueTarget(target)) return reply({ detail: "A valid movie or series is required." }, 400);
      const dismissals = normalizeContinueDismissals({ ...normalizeContinueDismissals(user.user_metadata?.novi_continue_dismissals), [continueTitleKey(target)]: new Date().toISOString() });
      const { error: saveError } = await client.auth.updateUser({ data: { novi_continue_dismissals: dismissals } });
      return saveError ? reply({ detail: "Could not update Continue Watching. Try again." }, 503) : reply({ dismissed: true });
    }
    if (section === "player" || section === "search-history") {
      const email = user.email?.toLowerCase() || "";
      if (!email) return reply({ detail: "Sign in to play this title." }, 401);
      return await withVerifiedNoviAccount(client, {
        id: user.id, email, displayName: email.split("@")[0], role: roleForClaims(email, access, config.ownerEmail),
      }, async () => {
        if (section === "player") return standalonePlayer(request, query, headers);
        if (!write) return reply({ queries: await listRecentSearches(user.id) });
        const input = await request.json().catch(() => null) as { query?: unknown } | null;
        const term = typeof input?.query === "string" ? input.query.trim() : "";
        if (term.length < 2 || term.length > 120) return reply({ detail: "Enter a search of 2–120 characters." }, 400);
        return reply({ queries: await updateRecentSearch(user.id, term, false) });
      }, user);
    }
    if (write) return await updateLibrary(request, client, user.id, headers);
    if (section === "my-content") {
      try {
        const [content, progress] = await Promise.all([loadMyContent(isAdmin({ role: roleForClaims(user.email?.toLowerCase() || "", access, config.ownerEmail) })), loadMyContentProgress(user.id)]);
        return reply({ ...content, ...progress });
      }
      catch (error) { return error instanceof TorBoxClientError ? reply({ detail: error.message }, error.status) : reply({ detail: "TorBox is temporarily unavailable. Try again shortly." }, 502); }
    }
    if (section === "playlists") {
      const playlists = checked(await client.from("novi_playlists").select("id,name").eq("user_id", user.id).order("name").limit(100));
      return reply({ playlists });
    }
    if (section === "public-playlists") {
      const kind = query.get("kind");
      if (kind !== null && kind !== "movie" && kind !== "series" && kind !== "community") return reply({ detail: "Invalid playlist kind." }, 400);
      const playlists = await browsePublicPlaylists(user.id, owner => cloudPublicPlaylists(owner, client), kind ?? undefined);
      return reply({ playlists: playlists.map(({ id, name, publicKind }) => ({ id, name, publicKind })) });
    }
    if (section === "public-playlist") {
      const id = query.get("id") || "";
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return reply({ detail: "Invalid playlist." }, 400);
      const result = await readPublicPlaylist(user.id, id, (owner, playlistId) => cloudPublicPlaylist(owner, playlistId, client));
      const page = Math.max(0, Math.min(Math.ceil(result.items.length / 36) - 1, Number.parseInt(query.get("page") || "0", 10) || 0));
      const items = result.items.slice(page * 36, (page + 1) * 36).map(item => ({
        mediaType: item.mediaType, tvdbId: Number(item.mediaId), name: item.title,
        imageUrl: item.imageUrl, overview: item.overview, year: item.year,
      }));
      return reply({ rails: [{ id: "search", title: result.playlist.name, items }], page, hasNext: (page + 1) * 36 < result.items.length });
    }
    if (section === "playlist") {
      const id = query.get("id") || "";
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return reply({ detail: "Invalid playlist." }, 400);
      const playlist = checked(await client.from("novi_playlists").select("name,novi_playlist_items(record)").eq("user_id", user.id).eq("id", id)
        .order("added_at", { referencedTable: "novi_playlist_items", ascending: false })
        .order("media_type", { referencedTable: "novi_playlist_items" })
        .order("media_id", { referencedTable: "novi_playlist_items" }).maybeSingle());
      if (!playlist) return reply({ detail: "Playlist not found." }, 404);
      const entries = playlist.novi_playlist_items;
      const page = Math.max(0, Math.min(Math.ceil(entries.length / 36) - 1, Number.parseInt(query.get("page") || "0", 10) || 0));
      const items = entries.slice(page * 36, (page + 1) * 36).map(({ record }) => ({
        mediaType: record.mediaType, tvdbId: Number(record.mediaId), name: record.title,
        imageUrl: record.imageUrl, overview: record.overview, year: record.year,
      }));
      return reply({ rails: [{ id: "search", title: playlist.name, items }], page, hasNext: (page + 1) * 36 < entries.length });
    }
    if (section === "discovery-page") {
      const rail = query.get("rail");
      const cursor = /^(\d|1[01]):(\d{1,4})$/.exec(query.get("cursor") ?? "0:0");
      if (!cursor || (rail !== "movies" && rail !== "shows" && rail !== "releases")) return reply({ detail: "Invalid discovery page." }, 400);
      const { items, nextCursor } = await new TvdbClient().browseTvDiscoveryPage(rail, Number(cursor[1]), Number(cursor[2]));
      return reply({ nextCursor, rails: [{ id: rail, items: items.map(item => presentation({ ...item, href: "" })) }] });
    }
    if (section === "genre") {
      const combined = query.get("genre") === "action-adventure";
      const genre = findGenre(combined ? "action" : query.get("genre"));
      if (!genre) return reply({ detail: "Unknown genre." }, 400);
      const view = query.get("view");
      const cursor = /^(\d|1[01]):(\d{1,4})$/.exec(query.get("cursor") ?? "0:0");
      if (!cursor) return reply({ detail: "Invalid genre page." }, 400);
      const type = view === "movie" || view === "series" ? view : "all";
      const { items, nextCursor } = await new TvdbClient().browseTvGenrePage(
        combined ? ["action", "adventure"] : [genre.slug], type, Number(cursor[1]), Number(cursor[2]), type === "all" ? 36 : 12,
      );
      return reply({ nextCursor, rails: [{ id: "search", title: combined ? "Action & Adventure" : genre.name, items: items.map(item => presentation({ ...item, href: "" })) }] });
    }
    if (section === "search") {
      const term = (query.get("q") || "").trim().slice(0, 120);
      if (term.length < 2) return reply({ rails: [] });
      const offset = Math.min(420, Math.max(0, Number.parseInt(query.get("offset") || "0", 10) || 0));
      const [page, playlists] = await Promise.all([
        new TvdbClient().findTitlesPage(term, "all", "relevance", offset),
        offset === 0 ? browsePublicPlaylists(user.id, owner => cloudPublicPlaylists(owner, client)).catch(() => []) : [],
      ]);
      return reply({
        rails: [{ id: "search", title: "Search results", items: page.data.map(item => presentation({ ...item, href: "" })) }],
        playlists: matchingPlaylists(term, playlists).map(({ id, name, publicKind }) => ({ id, name, publicKind })),
        nextOffset: page.nextOffset,
      });
    }
    if (section === "related-movies") {
      const id = query.get("tvdbId") || "";
      if (!/^[1-9]\d{0,11}$/.test(id)) return reply({ detail: "Invalid movie." }, 400);
      const options = relatedMovieOptions(query);
      if (!options) return reply({ detail: "Invalid related movies request." }, 400);
      return reply(await loadRelatedMovies(new TvdbClient(), Number(id), options));
    }
    if (section === "title" || section === "artwork" || section === "summary" || section === "next-episode") {
      const type = query.get("mediaType");
      const id = query.get("tvdbId") || "";
      if ((type !== "movie" && type !== "series") || !/^[1-9]\d{0,11}$/.test(id)) return reply({ detail: "Invalid title." }, 400);
      const tvdb = new TvdbClient();
      if (section === "artwork") {
        const art = await tvdb.getBackdrop(type, Number(id));
        return reply({ imageUrl: art?.imageUrl ?? null });
      }
      const title = await tvdb.getTitle(type, Number(id));
      if (section === "summary") return reply({ overview: title.overview });
      const orderedSeasons = [...title.seasons].sort((a, b) => (a.seasonNumber || Infinity) - (b.seasonNumber || Infinity));
      const orderedEpisodes = orderedSeasons.flatMap(entry => [...entry.episodes].sort((a, b) => a.episodeNumber - b.episodeNumber));
      const playable = orderedEpisodes.filter(episode => !isUpcomingRelease({ releaseDate: episode.aired }));
      const nextEpisode = new Map(orderedEpisodes.map((episode, index) => [episode.tvdbId, episodeSuccessor(orderedEpisodes, index)] as const));
      const describeEpisode = (episode: typeof playable[number] | undefined) => episode && ({
        tvdbId: episode.tvdbId, seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber,
        name: episode.name, absoluteNumber: episode.absoluteNumber, runtimeMinutes: episode.runtimeMinutes,
      });
      if (section === "next-episode") {
        const episodeId = Number(query.get("episodeId"));
        return reply({ next: describeEpisode(nextEpisode.get(episodeId)) });
      }
      const firstEpisode = playable.find(episode => episode.seasonNumber > 0) || playable[0];
      const seasons = orderedSeasons.map(season => season.seasonNumber);
      const [saved, progress] = await Promise.all([
        client.from("novi_watchlist").select("media_id").eq("user_id", user.id).eq("media_type", type).eq("media_id", id).maybeSingle(),
        client.from("novi_playback_progress").select("progress_key,record").eq("user_id", user.id)
          .eq("record->>mediaType", type).eq("record->>tvdbId", id).limit(1000),
      ]);
      const progressRows = checked(progress) || [];
      const records = new Map(progressRows.map(row => [row.progress_key, row.record]));
      const allEpisodes = orderedSeasons.flatMap(season => season.episodes);
      const watched = type === "movie" ? records.get("movie:" + id)?.completed === true :
        allEpisodes.length > 0 && allEpisodes.every(episode => records.get(`series:${id}:s${episode.seasonNumber}:e${episode.episodeNumber}`)?.completed === true);
      const history = progressRows.map(row => ({ ...row.record, accountId: user.id })).filter(trackablePlayback);
      const [continuing] = await resolveContinueWatching(history, [], async () => title,
        normalizeContinueDismissals(user.user_metadata?.novi_continue_dismissals));
      const target = continuing?.target.kind === "episode" ? continuing.target : undefined;
      const resumeEpisode = target && allEpisodes.find(episode =>
        episode.seasonNumber === target.seasonNumber && episode.episodeNumber === target.episodeNumber);
      const resumeRecord = continuing && records.get(continuing.id);
      const continueHref = continuing && (type === "movie" || resumeEpisode) ?
        savedWatchPath(resumeRecord?.playbackHref) ?? (tvTitleHref(title, resumeEpisode) + (resumeEpisode ? "#episodes" : "")) : undefined;
      const requestedSeason = query.get("season");
      const requestedEpisode = query.get("episode");
      const initialEpisode = requestedEpisode ? allEpisodes.find(episode =>
        String(episode.seasonNumber) === requestedSeason && String(episode.episodeNumber) === requestedEpisode) :
        query.get("resume") === "1" && !requestedSeason ? resumeEpisode : undefined;
      const season = orderedSeasons.find(entry => String(entry.seasonNumber) === requestedSeason) ??
        orderedSeasons.find(entry => entry.seasonNumber === initialEpisode?.seasonNumber) ?? orderedSeasons[0];
      const episodes = [...(season?.episodes || [])].sort((a, b) => a.episodeNumber - b.episodeNumber);
      const selectedIndex = initialEpisode ? episodes.findIndex(episode => episode.tvdbId === initialEpisode.tvdbId) : -1;
      const page = selectedIndex >= 0 ? Math.floor(selectedIndex / 18) :
        Math.min(Math.max(0, Math.ceil(episodes.length / 18) - 1), Math.max(0, Number.parseInt(query.get("page") || "0", 10) || 0));
      const fullSeason = query.get("fullSeason") === "1";
      return reply({
        name: title.name, imageUrl: title.imageUrl, year: title.year, overview: title.overview, runtime: title.runtime, genres: title.genres,
        episodeAutoplay: user.user_metadata?.novi_episode_autoplay !== false,
        seasons, season: season?.seasonNumber, page, canMarkSeason: episodes.length > 0 && episodes.length <= 500,
        seasonWatched: episodes.length > 0 && episodes.every(episode => records.get(`series:${id}:s${episode.seasonNumber}:e${episode.episodeNumber}`)?.completed === true),
        selectedEpisode: initialEpisode?.tvdbId, continueHref, resumeEpisode: describeEpisode(resumeEpisode),
        canStartOver: Boolean(resumeRecord && !resumeRecord.completed && resumeRecord.positionSeconds > 0),
        resumePositionSeconds: resumeRecord && !resumeRecord.completed ? resumeRecord.positionSeconds : null,
        canSaveInCloud: isAdmin({ role: roleForClaims(user.email?.toLowerCase() || "", access, config.ownerEmail) }),
        firstEpisode: describeEpisode(firstEpisode),
        firstNext: describeEpisode(firstEpisode && nextEpisode.get(firstEpisode.tvdbId)),
        resumeNext: describeEpisode(resumeEpisode && nextEpisode.get(resumeEpisode.tvdbId)),
        playback: { imdbId: title.imdbId, isAnime: title.genres.some(genre => genre.toLowerCase() === "anime") }, saved: Boolean(checked(saved)), watched,
        canMark: type === "movie" || (allEpisodes.length > 0 && allEpisodes.length <= 500),
        episodes: (fullSeason ? episodes : episodes.slice(page * 18, (page + 1) * 18)).map(episode => {
          const progress = records.get(`series:${id}:s${episode.seasonNumber}:e${episode.episodeNumber}`);
          return { ...episode, next: describeEpisode(nextEpisode.get(episode.tvdbId)), watched: progress?.completed === true, available: !isUpcomingRelease({ releaseDate: episode.aired }),
            progress: progress?.durationSeconds > 0 ? Math.min(100, Math.round(100 * progress.positionSeconds / progress.durationSeconds)) : null };
        }),
        hasNext: !fullSeason && episodes.length > (page + 1) * 18,
      });
    }
    if (section !== "continue" && section !== "watchlist" && section !== "discovery") return reply({ detail: "Unknown section." }, 400);
    const view = query.get("view") || "home";
    if (view !== "home" && view !== "movie" && view !== "series" && view !== "watchlist") return reply({ detail: "Unknown view." }, 400);
    const offset = Math.min(6000, Math.max(0, Number.parseInt(query.get("offset") || "0", 10) || 0));
    const result = await loadTvBrowseSection(user.id, view, section, {
      offset,
      splitDiscovery: query.get("layout") === "sidebar",
      personal: {
        watchlist: async () => (checked(await client.from("novi_watchlist").select("record").eq("user_id", user.id).order("added_at", { ascending: false }).limit(view === "watchlist" ? 500 : 60)) || []).map(row => row.record),
        progress: async () => (checked(await client.from("novi_playback_progress").select("record").eq("user_id", user.id).order("watched_at", { ascending: false }).limit(500)) || []).map(row => ({ ...row.record, accountId: user.id })).filter(trackablePlayback),
        dismissals: async () => normalizeContinueDismissals(user.user_metadata?.novi_continue_dismissals),
      },
    });
    return reply({ genres: view !== "watchlist" && section === "discovery" && query.get("layout") === "sidebar" ? CATALOG_GENRES.filter(genre => genre.slug !== "adventure").map(({slug, name}) => slug === "action" ? { slug: "action-adventure", name: "Action & Adventure" } : { slug, name }) : undefined, rails: (result.rails || []).map(rail => ({ ...rail, items: rail.items.map(presentation) })), featured: result.featured?.map(presentation), grid: result.grid && { ...result.grid, items: result.grid.items.map(presentation) }, notice: result.notice });
  } catch (error) {
    if (error instanceof PersonalDataError && error.status === 404) return reply({ detail: error.message }, 404);
    // Media details, rails, related movies and library actions (watchlist, playlists, watched) end here.
    const section = query.get("section") || "unknown";
    const subject = [section, query.get("mediaType") || query.get("view"), query.get("tvdbId")].filter(Boolean).join(":").slice(0, 200);
    await reportFailure(write
      ? { code: "library.action_failed", category: "library", severity: "error", message: "A TV library change (watchlist, playlist or watched) failed.", subject, userId, detail: failureDetail(error) }
      : { code: "section.load_failed", category: "catalog", severity: "error", message: `The TV could not load the ${section} section.`, subject, userId, detail: failureDetail(error) });
    if (error instanceof ReleaseAccessError) return reply({ code: error.code, detail: error.message }, 503);
    return reply({ detail: "Novi could not load this section. Try refreshing." }, 503);
  }
}


async function updateLibrary(request: Request, client: SupabaseClient, owner: string, headers: Record<string, string>) {
  const reply = responder(headers);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const type = body?.mediaType;
  const id = body?.tvdbId;
  const action = body?.action;
  if ((type !== "movie" && type !== "series") || typeof id !== "number" || !Number.isSafeInteger(id) || id < 1 || id > 999999999999 ||
      (action !== "watchlist" && action !== "playlist" && action !== "create-playlist" && action !== "watched") || typeof body?.value !== "boolean") {
    return reply({ detail: "Invalid library action." }, 400);
  }
  const mediaId = String(id);
  const playlistName = typeof body.playlistName === "string" ? body.playlistName.trim() : "";
  if (action === "create-playlist" && (!body.value || !playlistName || playlistName.length > 120)) return reply({ detail: "Enter a playlist name of 1–120 characters." }, 400);
  const tvdb = new TvdbClient();
  const title = await tvdb.getTitle(type, id);
  const stamp = new Date().toISOString();
  const item = { mediaType: type, mediaId, title: title.name.slice(0, 240), imageUrl: title.imageUrl, year: title.year, overview: title.overview?.slice(0, 4000) ?? null };
  if (action === "watchlist") {
    if (body.value) {
      const record = { ...item, metadata: { overview: item.overview, releaseDate: title.releaseDate }, addedAt: stamp };
      checked(await client.from("novi_watchlist").upsert({ user_id: owner, media_type: type, media_id: mediaId, record, added_at: stamp }, { onConflict: "user_id,media_type,media_id" }));
    } else {
      checked(await client.from("novi_watchlist").delete().eq("user_id", owner).eq("media_type", type).eq("media_id", mediaId));
    }
  } else if (action === "create-playlist") {
    checked(await client.rpc("novi_import_playlist", { p_items: [item], p_target_id: null, p_name: playlistName }));
  } else if (action === "playlist") {
    if (typeof body.playlistId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(body.playlistId)) return reply({ detail: "Invalid playlist." }, 400);
    const found = checked(await client.rpc("novi_set_playlist_item", { p_playlist_id: body.playlistId, p_item: item, p_remove: !body.value }));
    if (!found) return reply({ detail: "Playlist not found." }, 404);
  } else {
    const all = title.seasons.flatMap(season => season.episodes);
    const targets = type === "movie" ? [null] : body.season === undefined && body.episode === undefined ? all :
      all.filter(episode => episode.seasonNumber === body.season && (body.episode === undefined || episode.episodeNumber === body.episode));
    if (!targets.length || targets.length > 500) return reply({ detail: "Choose an episode to update." }, 400);
    const keys = targets.map(episode => episode ? `series:${id}:s${episode.seasonNumber}:e${episode.episodeNumber}` : `movie:${id}`);
    const fences = body.value ? checked(await client.rpc("novi_resume_fences")) || [] : [];
    const generations = new Map<string, number>(fences.map((fence: { key: string; generation: number }) => [fence.key, fence.generation]));
    const records = body.value ? targets.map((episode, index) => validProgress({
      key: keys[index], tvdbId: id, mediaType: type, name: item.title, year: item.year, imageUrl: item.imageUrl,
      seasonNumber: episode?.seasonNumber, episodeNumber: episode?.episodeNumber, episodeTvdbId: episode?.tvdbId,
      episodeName: episode?.name, completed: true, positionSeconds: 0, durationSeconds: 0, watchedAt: stamp,
      resumeGeneration: generations.get(keys[index]) ?? 0,
    })) : [];
    if (records.some(record => !record)) return reply({ detail: "Invalid progress record." }, 400);
    checked(await client.rpc("novi_save_progress", { items: records, removed_keys: body.value ? [] : keys }));
  }
  return reply({ saved: true });
}

/** The error's type and code only: messages can carry provider text or addresses. */
function failureDetail(error: unknown) {
  const value = error as { name?: unknown; code?: unknown; status?: unknown } | null;
  return { error: typeof value?.name === "string" ? value.name.slice(0, 80) : typeof error, ...(typeof value?.code === "string" ? { errorCode: value.code.slice(0, 80) } : {}), ...(typeof value?.status === "number" ? { status: value.status } : {}) };
}
