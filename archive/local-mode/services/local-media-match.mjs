import { extname } from "node:path";

const VIDEO_EXTENSIONS = new Set([".mkv", ".mp4", ".m4v", ".webm", ".mov", ".avi", ".ts", ".m2ts"]);
const EPISODE = /(?:^|[^a-z0-9])s(\d{1,4})[ ._-]*e(\d{1,4})(?:[^a-z0-9]|$)|(?:^|[^0-9])(\d{1,3})x(\d{1,4})(?:[^0-9]|$)/i;
const RELEASE = /(?:^|[ ._\-[\]()])(?:2160p|1080p|720p|576p|540p|480p|4k|8k|uhd|hdr10?|dolby[ ._-]?vision|dv|remux|blu[ ._-]?ray|b[rd]rip|dvd(?:[ ._-]?rip)?|web[ ._-]?(?:dl|rip)|hdtv|pdtv|sdtv|cam|hdcam|xvid|x264|h[ ._-]?264|avc|x265|h[ ._-]?265|hevc|av1|aac|e[ ._-]?ac[ ._-]?3|ac[ ._-]?3|ddp?\d?|dts|true[ ._-]?hd|atmos)(?:[ ._\-[\]()]|$)/i;
const YEAR = /(?:^|[^0-9])((?:18|19|20)\d{2})(?![0-9pi])/i;
const AUXILIARY = /\b(?:sample|trailer|teaser|featurette|extras?|behind[ ._-]+the[ ._-]+scenes|learn[ ._-]+to[ ._-]+draw|soundtrack|audiobook|ebook)\b/i;
const SEASON_FOLDER = /^(?:season|series|s)[ ._-]*0*(\d{1,3})$/i;
const ABSOLUTE = /(?:^|[ ._-])(?:ep(?:isode)?[ ._-]*)?0*(\d{1,4})(?=[ ._-]*(?:v\d+)?(?:[ ._\-[\]()]*(?:1080p|720p|480p|2160p|web|blu|hdtv|x26[45]|hevc|av1|aac|flac|mkv|mp4)|$))/i;

export function normalizeLocalTitle(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/^(?:a|an|the) /, "").replace(/\s+/g, " ");
}

export function matchLocalMedia(relativePath, request) {
  if (!VIDEO_EXTENSIONS.has(extname(relativePath).toLowerCase()) || !request || (request.mediaType !== "movie" && request.mediaType !== "series")) return null;
  const segments = String(relativePath).replace(/\\/g, "/").split("/").filter(Boolean);
  const file = segments.at(-1) || "";
  const stem = file.slice(0, Math.max(0, file.length - extname(file).length));
  const nearby = [stem, ...segments.slice(-4, -1).reverse()];
  if (AUXILIARY.test(stem) && !AUXILIARY.test(request.title)) return null;
  return request.mediaType === "movie" ? movieMatch(nearby, request) : episodeMatch(nearby, request);
}

export function selectLocalMatches(files, request, limit = 500) {
  const candidates = files.flatMap((file) => {
    const decision = matchLocalMedia(file.relativePath, request);
    return decision ? [{ ...file, ...decision }] : [];
  }).sort((left, right) => right.score - left.score || right.size - left.size || right.modifiedMs - left.modifiedMs);
  const selected = [];
  const identities = new Set();
  for (const candidate of candidates) {
    const identity = request.mediaType === "movie" ? "movie" : `${candidate.seasonNumber ?? "a"}:${candidate.episodeNumber ?? candidate.absoluteEpisode}`;
    if (identities.has(identity)) continue;
    identities.add(identity); selected.push(candidate);
    if (selected.length >= limit) break;
  }
  return selected;
}

function movieMatch(parts, request) {
  if (parts.some((part) => EPISODE.test(part))) return null;
  const expected = normalizeLocalTitle(request.title); const squashed = squash(expected);
  let titleScore = 0;
  for (let index = 0; index < parts.length; index += 1) {
    const parsed = parsedTitle(parts[index]); const normalized = normalizeLocalTitle(parsed);
    if (normalized === expected) titleScore = Math.max(titleScore, index === 0 ? 120 : 95);
    else if (normalized && squash(normalized) === squashed) titleScore = Math.max(titleScore, index === 0 ? 112 : 88);
  }
  if (!titleScore) return null;
  const years = new Set(parts.slice(0, 2).flatMap((part) => [...part.matchAll(/\b(?:18|19|20)\d{2}\b/g)].map((match) => match[0])));
  if (request.year && years.size && !years.has(String(request.year))) return null;
  return { seasonNumber: null, episodeNumber: null, absoluteEpisode: null, score: titleScore + (request.year && years.has(String(request.year)) ? 25 : 0) };
}

function episodeMatch(parts, request) {
  const markerPart = parts.find((part) => EPISODE.test(part));
  const marker = markerPart ? EPISODE.exec(markerPart) : null;
  let seasonNumber = marker ? Number(marker[1] ?? marker[3]) : null;
  let episodeNumber = marker ? Number(marker[2] ?? marker[4]) : null;
  let absoluteEpisode = null;
  if (!marker) {
    const absolutePart = parts.find((part) => ABSOLUTE.test(part)); const absolute = absolutePart ? ABSOLUTE.exec(absolutePart) : null;
    absoluteEpisode = absolute ? Number(absolute[1]) : null;
    if (absoluteEpisode === null || absoluteEpisode > 5000) return null;
  }
  if (request.season !== null && request.season !== undefined && request.episode !== null && request.episode !== undefined) {
    const seasonal = seasonNumber === Number(request.season) && episodeNumber === Number(request.episode);
    const absolute = request.absoluteEpisode !== null && request.absoluteEpisode !== undefined && absoluteEpisode === Number(request.absoluteEpisode);
    if (!seasonal && !absolute) return null;
    if (absolute && !seasonal) { seasonNumber = Number(request.season); episodeNumber = Number(request.episode); }
  }
  const expected = normalizeLocalTitle(request.title); const squashed = squash(expected);
  let titleScore = 0;
  for (let index = 0; index < parts.length; index += 1) {
    let candidate = parts[index]; const episodeAt = candidate.search(EPISODE); if (episodeAt >= 0) candidate = candidate.slice(0, episodeAt);
    const absoluteAt = !marker ? candidate.search(ABSOLUTE) : -1; if (absoluteAt >= 0) candidate = candidate.slice(0, absoluteAt);
    if (SEASON_FOLDER.test(candidate)) continue;
    const normalized = normalizeLocalTitle(parsedTitle(candidate));
    if (normalized === expected) titleScore = Math.max(titleScore, index === 0 ? 120 : 95);
    else if (normalized && squash(normalized) === squashed) titleScore = Math.max(titleScore, index === 0 ? 112 : 88);
  }
  if (!titleScore || (seasonNumber === null || episodeNumber === null) && absoluteEpisode === null) return null;
  return { seasonNumber, episodeNumber, absoluteEpisode, score: titleScore + (marker ? 20 : 10) };
}

function parsedTitle(value) {
  const year = YEAR.exec(value); const release = RELEASE.exec(value);
  const boundary = [year?.index, release?.index].filter((index) => Number.isInteger(index) && index >= 0).sort((a, b) => a - b)[0] ?? value.length;
  return value.slice(0, boundary).replace(/[()[\]]/g, " ").replace(/[\s._-]+$/g, "").trim();
}
function squash(value) { return value.replace(/\s+/g, ""); }
