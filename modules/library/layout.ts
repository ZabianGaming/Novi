export type LibraryMediaType = "movie" | "series" | "audiobook";
export interface LayoutRule { base: string; folder: string; template: string }
export type LibraryLayout = Record<LibraryMediaType, LayoutRule>;

export interface LayoutRecord {
  mediaType: LibraryMediaType; title: string; year?: string | null; season?: number | null; episode?: number | null;
  episodeTitle?: string | null; tvdbId?: number | null; imdbId?: string | null; author?: string | null; sourceFileName: string;
  chapter?: number | null; chapterTitle?: string | null;
}

export class LayoutError extends Error {
  status: number; code: string;
  constructor(message: string, status = 422, code = "invalid_library_layout") { super(message); this.name = "LayoutError"; this.status = status; this.code = code; }
}

export const DEFAULT_LIBRARY_LAYOUT: LibraryLayout = {
  movie: { base: "", folder: "{Title} ({Year})", template: "{Title} ({Year}){ext}" },
  series: { base: "", folder: "{Title} ({Year})", template: "Season {Season:00}/{Title} - S{Season:00}E{Episode:00} - {EpisodeTitle}{ext}" },
  audiobook: { base: "", folder: "{Author} - {Title}", template: "{Chapter:000} - {ChapterTitle}{ext}" },
};

/** Fixed records that prove a layout renders before it is accepted, and that drive the Settings preview. */
export const SAMPLES: LayoutRecord[] = [
  { mediaType: "movie", title: "Dune", year: "2021", tvdbId: 370504, imdbId: "tt1160419", sourceFileName: "Dune.2021.2160p.mkv" },
  { mediaType: "series", title: "Severance", year: "2022", season: 2, episode: 7, episodeTitle: "Chikhai Bardo", tvdbId: 371980, sourceFileName: "severance.s02e07.mkv" },
  { mediaType: "audiobook", title: "Project Hail Mary", year: "2021", author: "Andy Weir", chapter: 1, chapterTitle: "Project Hail Mary", sourceFileName: "phm.m4b" },
];

const MEDIA_TYPES: LibraryMediaType[] = ["movie", "series", "audiobook"];
// Stripping control characters out of a filesystem path is exactly the point here.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f]/g;
const ILLEGAL = /[<>:"|?*]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_SEGMENT = 200;
const MAX_DEPTH = 8;

/** Render one library record into a relative POSIX path under its media-type folder. */
export function renderLibraryPath(layout: LibraryLayout, record: LayoutRecord) {
  const rule = layout?.[record.mediaType];
  if (!rule) throw new LayoutError(`No library layout is configured for ${record.mediaType}.`);
  const values = tokens(record);
  const renderedFolder = substitute(rule.folder, values);
  const renderedFile = substitute(rule.template, values);
  const segments = [...splitSegments(renderedFolder), ...splitSegments(renderedFile)].map(safeSegment).filter(Boolean);
  if (segments.length < 2) throw new LayoutError("The library layout must produce at least a folder and a file name.");
  if (segments.length > MAX_DEPTH) throw new LayoutError(`The library layout may not be deeper than ${MAX_DEPTH} segments.`);
  return segments.join("/");
}

/** Validate an admin-supplied layout document before it is ever stored or used. */
export function validateLayout(value: unknown): LibraryLayout {
  const document = value && typeof value === "object" ? value as Record<string, unknown> : null;
  if (!document) throw new LayoutError("A library layout document is required.");
  const layout = {} as LibraryLayout;
  for (const mediaType of MEDIA_TYPES) {
    const rule = document[mediaType] && typeof document[mediaType] === "object" ? document[mediaType] as Record<string, unknown> : null;
    if (!rule) throw new LayoutError(`A layout rule for ${mediaType} is required.`);
    // An absent base means "use the server default", which is how a layout saved
    // by an earlier release upgrades silently instead of being discarded.
    const base = typeof rule.base === "string" ? rule.base.trim() : "";
    const absoluteBase = base.startsWith("/") || /^[A-Za-z]:[\\/]/.test(base) || /^\\\\[^\\]+\\[^\\]+/.test(base);
    if (base && !absoluteBase) throw new LayoutError(`The ${mediaType} base path must be absolute, or empty to use the server default.`);
    const folder = typeof rule.folder === "string" ? rule.folder.trim() : "";
    const template = typeof rule.template === "string" ? rule.template.trim() : "";
    if (!folder || !template) throw new LayoutError(`The ${mediaType} layout needs both a folder and a file template.`);
    if (/^[/\\]/.test(folder)) throw new LayoutError(`The ${mediaType} folder must be relative to the library root.`);
    const segments = [...splitSegments(folder), ...splitSegments(template)];
    if (segments.some((segment) => segment === "." || segment === "..")) throw new LayoutError(`The ${mediaType} layout may not contain "." or ".." segments.`);
    if (segments.length > MAX_DEPTH) throw new LayoutError(`The ${mediaType} layout may not be deeper than ${MAX_DEPTH} segments.`);
    layout[mediaType] = { base, folder, template };
  }
  for (const sample of SAMPLES) renderLibraryPath(layout, sample);
  return layout;
}

function tokens(record: LayoutRecord): Record<string, string> {
  return {
    title: record.title || "", year: record.year || "", season: numeric(record.season), episode: numeric(record.episode),
    episodetitle: record.episodeTitle || "", tvdbid: numeric(record.tvdbId), imdbid: record.imdbId || "",
    author: record.author || "", chapter: numeric(record.chapter), chaptertitle: record.chapterTitle || record.title || "", ext: extensionOf(record.sourceFileName),
  };
}

/**
 * Substitute tokens, sanitizing each value as it lands rather than sanitizing
 * the finished string. A value can then never contribute path structure: the
 * template alone decides the shape of the path.
 */
function substitute(template: string, values: Record<string, string>) {
  return template.replace(/\{([A-Za-z]+)(?::(0+))?\}/g, (_match, name: string, pad: string | undefined) => {
    const key = name.toLowerCase();
    if (!(key in values)) return "";
    const raw = values[key];
    if (key === "ext") return raw;
    const padded = pad && /^\d+$/.test(raw) ? raw.padStart(pad.length, "0") : raw;
    return padded.replace(/[/\\]/g, "-").replace(CONTROL, "");
  });
}

function splitSegments(value: string) { return value.split(/[/\\]+/).map((segment) => segment.trim()).filter(Boolean); }

function safeSegment(segment: string) {
  const cleaned = segment.replace(CONTROL, "").replace(ILLEGAL, "-").replace(/\s+/g, " ").replace(/^[.\s]+/, "").replace(/[.\s]+$/, "").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return "";
  // Windows reserves CON, NUL and friends with any extension, so the guard suffix
  // goes on the stem. Appending it to the whole segment would eat the extension.
  const [stem, ...rest] = cleaned.split(".");
  const guarded = RESERVED.test(stem) ? [`${stem}_`, ...rest].join(".") : cleaned;
  return guarded.length > MAX_SEGMENT ? guarded.slice(0, MAX_SEGMENT).trim() : guarded;
}

function numeric(value: number | null | undefined) { return typeof value === "number" && Number.isFinite(value) ? String(value) : ""; }
function extensionOf(fileName: string) { const match = /\.([A-Za-z0-9]{1,8})$/.exec(fileName || ""); return match ? `.${match[1].toLowerCase()}` : ".bin"; }
