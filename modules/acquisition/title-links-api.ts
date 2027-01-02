import { searchConfiguredIndexers } from "../indexers/search.ts";
import type { PlaybackQualityId } from "../profiles/playback-quality.ts";
import { TorBoxClient, TorBoxClientError } from "../torbox/client.ts";
import { TvdbClient, TvdbError } from "../tvdb/client.ts";
import { NO_STORE } from "../http/problem.ts";
import { checkAudio, findBetterLink, keepProblem, letNoviManage, removeLinks, removeVersion, saveChosenFiles, setVersionEdition, unblockRelease, type ActionDependencies, type ActionTarget } from "./link-actions.ts";
import { PROBLEMS, type LinkProblem } from "./link-problems.ts";
import { reviewTitle, titleView } from "./link-review.ts";
import { checkFileAudio, prepareRelease, searchReleases } from "./release-picker.ts";
import { savedMediaConnection, SavedMediaError } from "./saved-media-store.ts";
import { validEdition, validVersionId } from "./saved-media-types.ts";
import { detailedTitle, listSavedTitles, readTitleLinks, titlesToCheck, undoLinkChange } from "./title-links.ts";

// Saved links by title, shared by the hosted admin route and the Curator's local
// service. Callers authorize the request before calling these.
type Body = Record<string, unknown>;
const bad = (message: string) => new SavedMediaError(message, 400);
const whole = (value: unknown, least: number, most: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= least && value <= most;
const validHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

export async function titleLinkDependencies(preset?: PlaybackQualityId): Promise<ActionDependencies> {
  return { connection: await savedMediaConnection(), tvdb: new TvdbClient(), torbox: new TorBoxClient(), search: searchConfiguredIndexers, preset };
}

function parseTarget(value: Body): ActionTarget {
  const { mediaType, tvdbId, seasons, episode, version } = value;
  if (mediaType !== "movie" && mediaType !== "series" || !whole(tvdbId, 1, 2_147_483_647)) throw bad("Choose a movie or show.");
  const target: ActionTarget = { mediaType, tvdbId };
  if (seasons !== undefined) {
    if (mediaType !== "series" || !Array.isArray(seasons) || !seasons.length || seasons.length > 100 || !seasons.every(season => whole(season, 1, 999))) throw bad("Choose valid seasons.");
    target.seasons = [...new Set(seasons as number[])];
  }
  if (episode !== undefined) {
    if (target.seasons?.length !== 1 || !whole(episode, 1, 9999)) throw bad("Choose a valid episode.");
    target.episode = episode;
  }
  if (version !== undefined) {
    if (mediaType !== "movie" || version !== "automatic" && !validVersionId(version)) throw bad("Choose a saved version.");
    target.version = version as string;
  }
  return target;
}

export async function titleLinksGet(url: URL, deps: ActionDependencies) {
  const params = url.searchParams;
  if (params.get("mode") === "title") {
    const target = parseTarget({ mediaType: params.get("mediaType"), tvdbId: Number(params.get("tvdbId")) });
    const [links, title] = await Promise.all([readTitleLinks(deps.connection, target), detailedTitle(deps.tvdb, target)]);
    return titleView(title, links);
  }
  // Every title, the one checked longest ago first, for Check all links.
  if (params.get("mode") === "due") return { titles: (await titlesToCheck(deps.connection, new Date(), 1000)).map(row => ({ mediaType: row.media_type, tvdbId: row.tvdb_id })) };
  const page = Number(params.get("page") ?? 0), type = params.get("type") ?? "all", query = (params.get("q") ?? "").trim();
  if (!whole(page, 0, 10000) || !["all", "movie", "series"].includes(type) || query.length > 120) throw bad("Invalid list filter.");
  return listSavedTitles(deps.connection, { query, type: type as "all" | "movie" | "series", review: params.get("review") === "1", page });
}

export async function titleLinksPost(body: Body, deps: ActionDependencies) {
  if (body.action === "undo") {
    if (!validVersionId(body.id)) throw bad("Choose a change to undo.");
    return undoLinkChange(deps.connection, body.id);
  }
  const target = parseTarget(body);
  switch (body.action) {
    case "check": {
      const { title, links } = await reviewTitle(target, deps);
      return titleView(title, links);
    }
    case "find":
      return findBetterLink(target, deps, { wide: body.wide === true });
    case "report":
      if (typeof body.reason !== "string" || !body.reason.trim() || body.reason.length > 80) throw bad("Choose what is wrong.");
      return findBetterLink(target, deps, { reason: body.reason.trim(), wide: body.wide === true });
    case "remove": return removeLinks(target, deps);
    case "remove-version":
      if (!validVersionId(body.id)) throw bad("Choose a saved version.");
      return removeVersion(target, deps, body.id);
    case "edition":
      if (target.mediaType !== "movie" || !validVersionId(target.version) || !validEdition(body.edition)) throw bad("Choose a saved version and edition.");
      return setVersionEdition(target, deps, target.version, body.edition);
    case "search":
      if (body.edition !== undefined && !validEdition(body.edition)) throw bad("Choose a valid edition.");
      return searchReleases(target, deps, { wide: body.wide === true, force: body.force === true, edition: body.edition });
    case "prepare":
      if (whole(body.torrentId, 1, Number.MAX_SAFE_INTEGER)) return prepareRelease(target, { torrentId: body.torrentId }, deps);
      if (typeof body.magnet !== "string" || body.magnet.length > 8192) throw bad("Enter a valid magnet link.");
      return prepareRelease(target, { magnet: body.magnet }, deps);
    case "file-audio":
      if (!whole(body.torrentId, 1, Number.MAX_SAFE_INTEGER) || !whole(body.fileId, 0, Number.MAX_SAFE_INTEGER)) throw bad("Choose a file to check.");
      return checkFileAudio(target, body.torrentId, body.fileId, deps);
    case "release": return letNoviManage(target, deps);
    case "audio": return checkAudio(target, deps);
    case "keep":
      if (!validHash(body.hash) || typeof body.problem !== "string" || !Object.hasOwn(PROBLEMS, body.problem) || typeof body.keep !== "boolean") throw bad("Choose a problem to keep.");
      await keepProblem(target, deps, body.hash, body.problem as LinkProblem, body.keep);
      return { kept: body.keep };
    case "unblock": {
      const keys = body.keys;
      if (!validHash(body.hash) || keys !== undefined && (!Array.isArray(keys) || !keys.length || keys.length > 10000 || !keys.every(key => whole(key, 10001, 9_999_999)))) throw bad("Choose a blocked release.");
      return unblockRelease(target, deps, body.hash, keys as number[] | undefined);
    }
    case "save": {
      const { torrentId, mappings, edition = "unknown", makeDefault = false, replace } = body;
      if (!whole(torrentId, 1, Number.MAX_SAFE_INTEGER) || !validEdition(edition) || typeof makeDefault !== "boolean" || !Array.isArray(mappings) || !mappings.length || mappings.length > 500
        || target.mediaType === "movie" && mappings.length !== 1 || replace !== undefined && replace !== "automatic" && !validVersionId(replace)
        || !mappings.every(item => item && typeof item === "object" && whole(item.fileId, 0, Number.MAX_SAFE_INTEGER) && (target.mediaType === "movie" || whole(item.season, 1, 999) && whole(item.episode, 1, 9999)))) {
        throw bad("Review the files before saving.");
      }
      return saveChosenFiles(target, { torrentId, edition, makeDefault, mappings, ...(replace ? { replace: replace as string } : {}) }, deps);
    }
    default: throw bad("Choose an action.");
  }
}

const MAX_BODY = 200_000;
export async function readTitleLinksBody(request: Request): Promise<Body> {
  const text = Number(request.headers.get("content-length") ?? 0) > MAX_BODY ? null : await request.text();
  if (text === null || text.length > MAX_BODY) throw new SavedMediaError("This request is too large.", 413);
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Body;
  } catch { /* Reported below. */ }
  throw bad("A JSON request is required.");
}

export async function titleLinksResponse(action: () => Promise<unknown>) {
  try { return Response.json(await action() ?? {}, { headers: NO_STORE }); }
  catch (error) {
    const known = error instanceof SavedMediaError || error instanceof TorBoxClientError || error instanceof TvdbError;
    return Response.json({ detail: known ? error.message : "Saved links are temporarily unavailable." }, { status: known ? error.status : 503, headers: NO_STORE });
  }
}
