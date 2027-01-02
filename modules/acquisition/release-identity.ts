export interface ReleaseIdentity {
  title: string;
  normalizedTitle: string;
  year: string | null;
  mediaType: "movie" | "series" | "unknown";
}

export interface ReleaseMatchRequest {
  title: string;
  /** Other English names for the title (TheTVDB aliases); a release may use any of them. */
  titleAliases?: readonly string[];
  year?: string | null;
  mediaType: "movie" | "series";
  season?: number | null;
  episode?: number | null;
  absoluteEpisode?: number | null;
  isAnime?: boolean;
  imdbId?: string | null;
  /** Other text that may state the year, such as the torrent a file belongs to. */
  context?: string;
}

export interface ReleaseMatchDecision {
  accepted: boolean;
  reason: "matched" | "wrong_category" | "wrong_media_type" | "wrong_title" | "wrong_year";
  identity: ReleaseIdentity;
}

const EPISODE_MARKER = /(?:^|[^a-z0-9])s\d{1,4}[ ._-]*e\d{1,4}(?:[^a-z0-9]|$)|(?:^|[^0-9])\d{1,3}x\d{1,4}(?:[^0-9]|$)/i;
const SEASON_MARKER = /(?:^|[^a-z0-9])(?:seasons?[ ._-]*\d{1,3}|s\d{1,3}(?![a-z0-9]))/i;
const RELEASE_MARKER = /(?:^|[ ._\-[\]()])(?:2160p|1080p|720p|576p|540p|480p|4k|8k|uhd|hdr10?|dolby[ ._-]?vision|dv|remux|blu[ ._-]?ray|b[rd]rip|dvd(?:[ ._-]?rip)?|web[ ._-]?(?:dl|rip)|hdtv|pdtv|sdtv|cam|hdcam|telesync|telecine|xvid|x264|h[ ._-]?264|avc|x265|h[ ._-]?265|hevc|av1|aac|e[ ._-]?ac[ ._-]?3|ac[ ._-]?3|ddp?\d?(?:[ ._-]?\d)?|dts|true[ ._-]?hd|atmos|dual[ ._-]+audio|english[ ._-]+audio|japanese[ ._-]+audio|multi[ ._-]+audio)(?:[ ._\-[\]()]|$)/i;
const YEAR = /(?:^|[^0-9])((?:18|19|20)\d{2})(?![0-9pi])/i;

export function parseReleaseIdentity(value: string): ReleaseIdentity {
  const decoded = decodeEntities(value).replace(/^\s*(?:\[[^\]]+\][ ._-]*)+/, "").trim();
  const episode = firstMatch(decoded, EPISODE_MARKER);
  const season = firstMatch(decoded, SEASON_MARKER);
  const release = firstMatch(decoded, RELEASE_MARKER);
  const yearMatch = releaseYear(decoded);
  const yearIndex = yearMatch ? yearMatch.index + (yearMatch[0].length - yearMatch[1].length) : -1;
  const boundary = [episode?.index, season?.index, release?.index, yearIndex].filter((index): index is number => typeof index === "number" && index >= 0).sort((a, b) => a - b)[0] ?? decoded.length;
  const title = decoded.slice(0, boundary).replace(/[\s._-]+$/g, "").replace(/^[\s._-]+/g, "").replace(/[()[\]]/g, " ").replace(/\s+/g, " ").trim();
  return {
    title,
    normalizedTitle: normalizeReleaseTitle(title),
    year: yearMatch?.[1] ?? null,
    mediaType: episode || season ? "series" : title ? "movie" : "unknown",
  };
}

export function evaluateReleaseIdentity(value: string, request: ReleaseMatchRequest, categories: number[] = [], correlated = false): ReleaseMatchDecision {
  const identity = parseReleaseIdentity(value);
  if (!categoryMatches(categories, request.mediaType, request.isAnime === true)) return { accepted: false, reason: "wrong_category", identity };
  if (request.mediaType === "movie" && identity.mediaType === "series") return { accepted: false, reason: "wrong_media_type", identity };
  if (request.mediaType === "series" && (request.season !== null && request.season !== undefined) && identity.mediaType !== "series" && !(request.isAnime && Number.isInteger(request.absoluteEpisode))) return { accepted: false, reason: "wrong_media_type", identity };
  if (!correlated) {
    const absoluteSuffix = request.isAnime && Number.isInteger(request.absoluteEpisode) ? new RegExp(`(?:^| )0*${request.absoluteEpisode}$`) : null;
    const names = (titles: readonly string[]) => titles.flatMap(title => [normalizeReleaseTitle(title), normalizeReleaseTitle(omitReleaseTitleApostrophes(title))]);
    // TheTVDB adds a year when shows share a name, as in "The Flash (2014)".
    const shared = /^(.+?)\s*\(((?:19|20)\d{2})\)\s*$/.exec(request.title);
    const sharedNames = shared ? names([shared[1]]) : [];
    const requestedTitles = names([request.title, ...(request.titleAliases ?? [])]).filter(title => !sharedNames.includes(title));
    const releaseTitles = [identity.normalizedTitle, normalizeReleaseTitle(omitReleaseTitleApostrophes(identity.title))];
    const matches = (wanted: string[]) => releaseTitles.some(title => {
      const parsed = absoluteSuffix ? title.replace(absoluteSuffix, "").trim() : title;
      return parsed && wanted.includes(parsed);
    });
    if (!matches(requestedTitles)) {
      if (!shared || !matches(sharedNames)) return { accepted: false, reason: "wrong_title", identity };
      const stated = identity.year ? identity.year === shared[2] : new RegExp(`(?<!\\d)${shared[2]}(?!\\d)`).test(request.context ?? "");
      if (!stated) return { accepted: false, reason: "wrong_year", identity };
    }
  }
  if (request.year && identity.year && request.year !== identity.year) return { accepted: false, reason: "wrong_year", identity };
  return { accepted: true, reason: "matched", identity };
}

export function evaluateIndexerRelease(value: string, request: ReleaseMatchRequest, categories: number[], providerId: string): ReleaseMatchDecision {
  if (providerId === "torrentio" && request.imdbId) {
    const identity = parseReleaseIdentity(value);
    if (request.mediaType === "movie" && identity.mediaType === "series") return { accepted: false, reason: "wrong_media_type", identity };
    return { accepted: true, reason: "matched", identity };
  }
  return evaluateReleaseIdentity(value, request, categories);
}

export function normalizeReleaseTitle(value: string) {
  return decodeEntities(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/^(?:a|an|the) /, "").replace(/\s+/g, " ");
}

/** Indexers commonly omit apostrophes inside words in release names. */
export function omitReleaseTitleApostrophes(value: string) {
  return decodeEntities(value).replace(/(?<=[\p{L}\p{N}])['’‘ʼ](?=[\p{L}\p{N}])/gu, "");
}

function categoryMatches(categories: number[], mediaType: "movie" | "series", isAnime: boolean) {
  const movie = categories.some((category) => category === 200 || category === 201 || category === 207 || category === 212 || category >= 2000 && category < 3000);
  const series = categories.some((category) => category === 205 || category === 208 || category === 211 || category >= 5000 && category < 6000 && category !== 5070);
  const anime = categories.includes(5070);
  if (mediaType === "movie") return !series && (!anime || isAnime);
  return !movie && (!anime || isAnime);
}

/** The first year, unless it belongs to the title: "2012 2009", "2001 A Space Odyssey 1968" or "Blade Runner 2049 2017". */
function releaseYear(value: string) {
  const years = [...value.matchAll(new RegExp(YEAR.source, "gi"))];
  const [first, second, third] = years;
  if (!first || !second) return first ?? null;
  const start = (match: RegExpMatchArray) => match.index! + match[0].length - match[1].length;
  const follows = (left: RegExpMatchArray, right: RegExpMatchArray) => /^[ ._([]+$/.test(value.slice(start(left) + 4, start(right)));
  if (start(first) === 0) return second;
  return follows(first, second) && !(third && follows(second, third)) ? second : first;
}

function firstMatch(value: string, pattern: RegExp) { const match = pattern.exec(value); return match ? { index: match.index, value: match[0] } : null; }
function decodeEntities(value: string) { return value.replace(/&#0*39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&"); }
