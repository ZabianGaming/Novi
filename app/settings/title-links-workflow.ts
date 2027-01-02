import type { LinkProblem } from "@/modules/acquisition/link-problems.ts";
import type { TitleView } from "@/modules/acquisition/link-review.ts";
import type { FindResult } from "@/modules/acquisition/link-actions.ts";
import type { ReleaseFit, ReleaseOption } from "@/modules/acquisition/release-picker.ts";
import type { Edition } from "@/modules/acquisition/saved-media-types.ts";

// Everything the Saved versions page decides without React, so it can be tested
// directly. The Curator bundles the same files; its local service answers the API.
export const titleLinksEndpoint = "/api/v1/admin/saved-titles";
export const savedVersionsEndpoint = "/api/v1/admin/saved-versions";
export interface AccountTorrent { id: number; name: string; size: number | null; ready: boolean; airlocked: boolean }
export async function mediaRequest<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}), cache: "no-store", signal });
  const result = await response.json().catch(() => ({})) as { detail?: string };
  if (!response.ok) throw new Error(result.detail || "This operation failed. Try again.");
  return result as T;
}
/** The Curator searches from the owner's computer, so it cannot suggest itself. */
export const busyAdvice = (local: boolean) => local ? "Try again in a few minutes." : "Try again later, or use the Curator, which searches from your computer.";
export interface LinkTarget { mediaType: "movie" | "series"; tvdbId: number; seasons?: number[]; episode?: number; version?: string }
export type Tone = "ok" | "warning" | "danger" | "muted";
export type Post = <T>(body: object) => Promise<T>;
export type Episode = TitleView["seasons"][number]["episodes"][number];
export type SavedLink = TitleView["links"][string];

const problemNames: Record<LinkProblem, string> = {
  theater: "Theater recording", "3d": "3D copy", rifftrax: "Commentary version", language: "Not in English", noaudio: "No English audio", uncached: "No longer cached",
  file: "Wrong file", none: "No link", mixed: "May not start in English", over: "Over the size limit", fallback: "Lower quality",
};
export const problemText = (problem: LinkProblem) => problemNames[problem];
export const problemTone = (problem: LinkProblem): Tone => problem === "fallback" || problem === "none" ? "warning" : "danger";
/** The same rule as the server's canKeep: these links still play. */
export const keepable = (problem: LinkProblem) => ["theater", "3d", "rifftrax", "mixed", "over", "fallback"].includes(problem);
export const editionNames: Record<Edition, string> = { unknown: "Unlabelled", theatrical: "Standard", extended: "Extended", "directors-cut": "Director's cut", unrated: "Unrated" };
export const reportReasons = (movie: boolean) => ["Wrong language", "Poor quality", movie ? "Wrong cut" : "Wrong episode", "Won't play"];
export const fitLabels: Record<ReleaseFit, readonly [string, Tone]> = {
  good: ["Good fit", "ok"], larger: ["Larger than target", "ok"], low: ["Lower quality", "warning"], over: ["Over the size limit", "danger"], mixed: ["May not start in English", "danger"],
  language: ["Not in English", "danger"], unwanted: ["3D, theater or commentary", "danger"], unknown: ["Size not stated", "muted"],
};

export function bytes(size: number | null) {
  if (size === null) return "Size unknown";
  return size >= 1e12 ? `${(size / 1e12).toFixed(2)} TB` : size >= 1e9 ? `${(size / 1e9).toFixed(1)} GB` : `${Math.round(size / 1e6)} MB`;
}
export const day = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const languageNames = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "language" }) : null;
/** "eng" becomes "English"; "und" means the file does not say. */
export function languageName(code: string) {
  if (code === "und") return "Unlabelled";
  try { return languageNames?.of(code) ?? code; } catch { return code; }
}
export function audioText(audio: { languages: string[]; english: boolean | null }) {
  const names = audio.languages.map(languageName);
  const list = names.map((name, index) => index === 0 && names.length > 1 ? `${name} (first)` : name).join(", ");
  if (audio.english === false) return `${list}. Novi skips this copy.`;
  return audio.english && audio.languages.length > 1 && !/^en/.test(audio.languages[0]) ? `${list}. Novi plays English.` : `${list}.`;
}

/** How one episode stands. `flagged` is what Needs review counts. */
export function episodeState(view: TitleView, episode: Episode, today: string): { text: string; tone: Tone; flagged: LinkProblem | null } {
  const link = episode.link ? view.links[episode.link] : null;
  if (!link) {
    if (!episode.aired || episode.aired > today) return { text: episode.aired ? `Airs ${day(episode.aired)}` : "No air date yet", tone: "muted", flagged: null };
    if (episode.problem === "none") return { text: "No link", tone: "warning", flagged: "none" };
    return Date.parse(today) - Date.parse(episode.aired) < 2 * 86_400_000 ? { text: `Aired ${day(episode.aired)}, still looking`, tone: "muted", flagged: null } : { text: "No link", tone: "muted", flagged: null };
  }
  if (!episode.problem) return { text: "OK", tone: "ok", flagged: null };
  if (link.kept.includes(episode.problem)) return { text: "Kept by you", tone: "muted", flagged: null };
  return { text: problemText(episode.problem), tone: problemTone(episode.problem), flagged: episode.problem };
}

export const episodesOf = (view: TitleView, seasons: readonly number[]) => view.seasons.filter(season => seasons.includes(season.season)).flatMap(season => season.episodes.map(episode => ({ ...episode, season: season.season })));

export interface Summary { aired: number; linked: number; links: string[]; missing: number; flagged: number; tone: Tone; /** The one link every aired episode uses. */ link: string | null }
export function summarise(view: TitleView, seasons: readonly number[], today: string): Summary {
  const aired = episodesOf(view, seasons).filter(episode => episode.link || episode.aired && episode.aired <= today);
  const links = [...new Set(aired.flatMap(episode => episode.link ?? []))], states = aired.map(episode => episodeState(view, episode, today));
  const missing = states.filter(state => state.flagged === "none").length, flagged = states.filter(state => state.flagged && state.flagged !== "none").length;
  const linked = aired.filter(episode => episode.link).length;
  return { aired: aired.length, linked, links, missing, flagged, link: links.length === 1 && linked === aired.length ? links[0] : null,
    tone: states.some(state => state.tone === "danger") ? "danger" : missing || flagged ? "warning" : linked ? "ok" : "muted" };
}
export function summaryText(summary: Summary) {
  const parts = [summary.missing ? `${summary.missing} missing` : "", summary.flagged ? `${summary.flagged} ${summary.flagged === 1 ? "needs" : "need"} review` : ""].filter(Boolean);
  if (parts.length) return parts.join(", ");
  return !summary.aired ? "Not aired yet" : summary.linked === summary.aired ? "OK" : summary.linked ? `${summary.linked} of ${summary.aired} linked` : "No links";
}

/** Neighbouring seasons that one pack covers completely are shown as one row. */
export function seasonGroups(view: TitleView, today: string) {
  const groups: Array<{ seasons: number[]; link: string | null }> = [];
  for (const { season } of view.seasons) {
    const { link } = summarise(view, [season], today), previous = groups.at(-1);
    if (link && previous?.link === link) previous.seasons.push(season);
    else groups.push({ seasons: [season], link });
  }
  return groups;
}
export const reviewCount = (view: TitleView, today: string) => view.mediaType === "movie"
  ? Number(Boolean(view.movie?.problem) && !(view.movie!.plays && view.links[view.movie!.plays].kept.includes(view.movie!.problem!)))
  : episodesOf(view, view.seasons.map(season => season.season)).filter(episode => episodeState(view, episode, today).flagged).length;

export function seasonsName(seasons: readonly number[]) {
  if (seasons.length === 1) return `Season ${seasons[0]}`;
  return seasons.every((season, index) => !index || season === seasons[index - 1] + 1) ? `Seasons ${seasons[0]}–${seasons.at(-1)}` : `Seasons ${seasons.join(", ")}`;
}
export function targetName(target: Pick<LinkTarget, "mediaType" | "seasons" | "episode">) {
  if (target.mediaType === "movie") return "this movie";
  if (target.episode != null) return `Season ${target.seasons![0]}, episode ${target.episode}`;
  return target.seasons?.length ? seasonsName(target.seasons) : "the whole show";
}
/** What a link is, in the words the page uses. */
export function linkKind(view: TitleView, name: string) {
  const link = view.links[name];
  if (view.mediaType === "movie") return editionNames[(link.edition ?? "unknown") as Edition];
  const seasons = view.seasons.filter(season => season.episodes.some(episode => episode.link === name)).length;
  return link.episodes === 1 ? "Single episode" : seasons > 1 ? "Multi-season pack" : "Season pack";
}
export function resolutionName(release: string) {
  const match = /\b(2160p|4k|1080p|720p|576p|540p|480p)\b/i.exec(release)?.[1].toLowerCase();
  return match === "2160p" ? "4K" : match === "4k" ? "4K" : match ?? "Resolution not stated";
}
export const linkDetails = (view: TitleView, name: string) => {
  const link = view.links[name];
  // Some sources report one file's size for a whole pack, so an automatic pack's size is not shown.
  const size = link.fileSize ?? (link.source === "automatic" && link.episodes > 1 ? null : link.size);
  return [linkKind(view, name), resolutionName(link.release), size === null ? "" : bytes(size)].filter(Boolean).join(" · ");
};

export interface PickerFilter { kind: "any" | "seasons" | "season" | "episode"; resolution: "any" | "2160p" | "1080p" | "720p"; edition: "any" | Edition; sort: "best" | "small" | "large"; cached: boolean; over: boolean }
export const emptyFilter: PickerFilter = { kind: "any", resolution: "any", edition: "any", sort: "best", cached: true, over: false };
const fitOrder: ReleaseFit[] = ["good", "larger", "unknown", "low", "mixed", "unwanted", "language", "over"];
/** Filters and sorts releases. `over` counts the ones hidden only for their size. */
export function pickReleases(releases: readonly ReleaseOption[], filter: PickerFilter, target: LinkTarget) {
  const wanted = target.seasons ?? [];
  const matching = releases.filter(item => (filter.kind === "any" || item.kind === filter.kind) && (filter.resolution === "any" || item.resolution === filter.resolution)
    && (filter.edition === "any" || item.edition === filter.edition) && (!filter.cached || item.cached));
  // A release covering everything asked for comes first among equals.
  const covers = (item: ReleaseOption) => item.wanted ?? Number(wanted.length > 0 && wanted.every(season => item.seasons.includes(season)));
  const best = (a: ReleaseOption, b: ReleaseOption) => Number(b.cached) - Number(a.cached) || Number(a.blocked) - Number(b.blocked) || fitOrder.indexOf(a.fit) - fitOrder.indexOf(b.fit)
    || (target.episode == null ? covers(b) - covers(a) : 0) || (b.seeders ?? 0) - (a.seeders ?? 0);
  const size = (item: ReleaseOption) => item.size ?? (filter.sort === "small" ? Infinity : 0);
  return { over: matching.filter(item => item.fit === "over").length,
    shown: matching.filter(item => filter.over || item.fit !== "over").sort(filter.sort === "best" ? best : filter.sort === "small" ? (a, b) => size(a) - size(b) : (a, b) => size(b) - size(a)) };
}
export function releaseScope(item: ReleaseOption) {
  if (item.kind === "movie") return editionNames[item.edition];
  if (item.kind === "unknown" || !item.seasons.length) return "Contents not stated";
  const held = item.episodes ? `, ${item.episodes} ${item.episodes === 1 ? "episode" : "episodes"}` : "";
  return item.kind === "episode" ? `Single episode, season ${item.seasons[0]}` : `${seasonsName(item.seasons)} pack${held}`;
}

export interface LinkChangeRow { id: string; title: string; where: string; from: string; to: string; undone?: boolean }
/** What these episodes used before a change, for the list of changes. */
function usedBefore(view: TitleView, keys: readonly number[]) {
  const episodes = view.seasons.flatMap(season => season.episodes).filter(episode => keys.includes(episode.key)), links = [...new Set(episodes.flatMap(episode => episode.link ?? []))];
  const missing = episodes.filter(episode => !episode.link).length;
  return [links.length === 1 ? view.links[links[0]].release : links.length ? `${links.length} separate links` : "No link", missing && links.length ? `${missing} missing` : ""].filter(Boolean).join(", ");
}
function keysName(keys: readonly number[]) {
  const seasons = [...new Set(keys.map(key => Math.floor(key / 10000)))];
  return keys.length === 1 ? `Season ${seasons[0]}, episode ${keys[0] % 10000}` : seasonsName(seasons);
}
/** Searches that met only busy sources in a row before a job gives up. */
const BUSY_LIMIT = 3;

/**
 * Fixes everything flagged in a title, one search per request: a pack for all
 * its problem seasons, then one per season, then single episodes. Links chosen
 * by hand are left alone by the server.
 */
export async function improveTitle(start: TitleView, post: Post, options: { today: string; signal: AbortSignal; onProgress?: (text: string) => void; onChange?: (change: LinkChangeRow) => void }): Promise<{ changes: LinkChangeRow[]; busy: boolean; view: TitleView }> {
  const { today, signal, onProgress = () => {}, onChange = () => {} } = options, changes: LinkChangeRow[] = [], base = { mediaType: start.mediaType, tvdbId: start.tvdbId };
  let view = start, busyInARow = 0;
  const flagged = (seasons: readonly number[]) => episodesOf(view, seasons).filter(episode => episodeState(view, episode, today).flagged);
  async function find(target: object, seasons: number[], text: string) {
    onProgress(text);
    const result = await post<FindResult>({ action: "find", ...base, ...target });
    busyInARow = result.status === "busy" ? busyInARow + 1 : 0;
    if (result.status !== "saved" || !result.changeId) return;
    const change = { id: result.changeId, title: start.name, where: start.mediaType === "movie" ? start.name : keysName(result.keys), to: result.release,
      from: start.mediaType === "movie" ? view.movie?.plays ? view.links[view.movie.plays].release : "No link" : usedBefore(view, result.keys) };
    changes.push(change); onChange(change);
    view = await post<TitleView>({ action: "check", ...base, ...(start.mediaType === "series" ? { seasons } : {}) });
  }
  const stopped = () => signal.aborted || busyInARow >= BUSY_LIMIT;
  if (start.mediaType === "movie") { if (reviewCount(view, today)) await find({}, [], `Searching for ${start.name}`); }
  else {
    const all = view.seasons.map(season => season.season).filter(season => flagged([season]).length);
    if (all.length > 1) await find({ seasons: all, wide: true }, all, "Looking for a pack of several seasons");
    for (const season of all) {
      if (stopped()) break;
      if (flagged([season]).length > 1) await find({ seasons: [season] }, [season], `Looking for a Season ${season} pack`);
      for (const episode of flagged([season])) {
        if (stopped()) break;
        // An earlier change may already have fixed it.
        if (flagged([season]).some(item => item.key === episode.key)) await find({ seasons: [season], episode: episode.episode }, [season], `Searching for Season ${season}, episode ${episode.episode}`);
      }
    }
  }
  return { changes, busy: busyInARow >= BUSY_LIMIT, view };
}

/** Checks titles a few at a time, until done or stopped. */
export async function checkTitles(titles: readonly LinkTarget[], post: Post, signal: AbortSignal, onProgress: (done: number, failed: number) => void) {
  let done = 0, failed = 0;
  const queue = [...titles];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let title = queue.shift(); title && !signal.aborted; title = queue.shift()) {
      try { await post({ action: "check", mediaType: title.mediaType, tvdbId: title.tvdbId }); } catch { failed++; }
      onProgress(++done, failed);
    }
  }));
  return { done, failed };
}
