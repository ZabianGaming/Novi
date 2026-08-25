const AUXILIARY_PATTERNS = [
  /\blearn[ ._-]+to[ ._-]+draw\b/i,
  /\bhow[ ._-]+to[ ._-]+draw\b/i,
  /\b(?:coloring|activity)[ ._-]+book\b/i,
  /\b(?:audio|e)[ ._-]?book\b|\b(?:epub|pdf)\b/i,
  /\b(?:original[ ._-]+)?soundtrack\b|\bmotion[ ._-]+picture[ ._-]+score\b|\bost\b/i,
  /\b(?:read|sing)[ ._-]+along\b/i,
  /\b(?:official[ ._-]+)?(?:trailer|teaser)\b/i,
  /\bbehind[ ._-]+the[ ._-]+scenes\b|\bmaking[ ._-]+of\b|\bbonus[ ._-]+features?\b/i,
  /\b(?:game[ ._-]+)?walkthrough\b|\bstrategy[ ._-]+guide\b/i,
];
const MOVIE_RELEASE_MARKER = /(?:^|[ ._\-[\]()])(?:2160p|1080p|720p|576p|540p|480p|4k|uhd|remux|blu[ ._-]?ray|b[rd]rip|dvd[ ._-]?rip|web[ ._-]?(?:dl|rip)|hdtv|x264|h[ ._-]?264|avc|x265|h[ ._-]?265|hevc|av1|mp4|m4v|mkv)(?:[ ._\-[\]()]|$)/i;
const RELEASE_NOISE = new Set(["extended", "theatrical", "directors", "director", "cut", "proper", "repack", "internal", "multi", "dubbed", "subbed"]);
const UNSAFE_PAYLOAD_SUFFIX = /(?:^|[ ._\-[\]()])(?:exe|scr|bat|cmd|com|msi|apk|dmg|pkg|vbs|ps1|jar|lnk)[ ._\-[\]()]*(?:$|[?#])/i;

export function hasPlausibleMediaIntent(value: string, title: string, mediaType: "movie" | "series", year: string | null, providerId?: string | null) {
  const decoded = decodeEntities(value);
  if (hasUnsafePayloadMarker(decoded)) return false;
  if (AUXILIARY_PATTERNS.some((pattern) => pattern.test(decoded) && !pattern.test(title))) return false;
  if (mediaType !== "movie" || providerId === "torrentio") return true;
  if (MOVIE_RELEASE_MARKER.test(decoded)) return true;
  const releaseYears: string[] = decoded.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (year && releaseYears.includes(year)) return true;
  const required = identityTokens(title); const available = identityTokens(decoded).filter((token) => !RELEASE_NOISE.has(token));
  return required.length > 0 && available.length === required.length && required.every((token) => available.includes(token));
}

export function hasUnsafePayloadMarker(value: string) { return UNSAFE_PAYLOAD_SUFFIX.test(decodeEntities(value)); }

function identityTokens(value: string) { return decodeEntities(value).toLowerCase().replace(/\b(?:19|20)\d{2}\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean); }
function decodeEntities(value: string) { return value.replace(/&#0*39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&"); }
