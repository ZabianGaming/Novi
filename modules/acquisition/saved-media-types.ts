/** Manual library entries have a separate lifecycle from replaceable search candidates. */
export const EDITIONS = ["unknown", "theatrical", "extended", "directors-cut", "unrated"] as const;
export type Edition = typeof EDITIONS[number];
export interface SavedMediaTarget { mediaType: "movie" | "series"; tvdbId: number; season?: number | null; episode?: number | null }
export interface SavedMediaVersion {
  id: string; media_type: "movie" | "series"; tvdb_id: number; season: number; episode: number;
  edition: Edition; label: string; hash: string; file_path: string; file_size: number | null;
  torrent_id: number; file_id: number; updated_at: string;
}
export interface SavedMediaSource { hash: string; magnet: string; title: string; size: number | null }
export interface SavedMediaLibrary {
  versions: SavedMediaVersion[]; defaultEdition: Edition | null; truncated: boolean;
  defaultVersionId?: string | null; defaultSourceHash?: string | null;
}
export const validVersionId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
export const validEdition = (edition: unknown): edition is Edition => EDITIONS.includes(edition as Edition);
export function parseMediaTarget(value: Record<string, unknown>): SavedMediaTarget {
  if (!["movie", "series"].includes(String(value.mediaType)) || !Number.isSafeInteger(value.tvdbId) || Number(value.tvdbId) < 1) throw new Error("Choose a catalog movie or show.");
  const target: SavedMediaTarget = { mediaType: value.mediaType as SavedMediaTarget["mediaType"], tvdbId: Number(value.tvdbId) };
  if (value.season != null || value.episode != null) {
    if (target.mediaType !== "series" || !Number.isInteger(value.season) || Number(value.season) < 0 || Number(value.season) > 999 || !Number.isInteger(value.episode) || Number(value.episode) < 1 || Number(value.episode) > 9999) throw new Error("Choose a valid episode.");
    target.season = Number(value.season); target.episode = Number(value.episode);
  }
  return target;
}
/** Labels are evidence, never proof. An unlabelled file remains unknown. */
export function detectEdition(name: string): Edition {
  if (/(?:^|[^a-z])director[’']?s?[ ._-]+cut(?:$|[^a-z])/i.test(name)) return "directors-cut";
  if (/(?:^|[^a-z])extended(?:$|[^a-z])/i.test(name)) return "extended";
  if (/(?:^|[^a-z])unrated(?:$|[^a-z])/i.test(name)) return "unrated";
  if (/(?:^|[^a-z])theatrical(?:$|[^a-z])/i.test(name)) return "theatrical";
  return "unknown";
}
export function editionMatches(name: string, edition?: Edition | null) {
  if (!edition || edition === "unknown") return true;
  const detected = detectEdition(name);
  // Conventional unlabelled releases remain eligible for the standard cut;
  // an explicitly requested alternate cut needs positive evidence.
  return detected === edition || edition === "theatrical" && detected === "unknown";
}
export function isMainVideo(file: { name: string; streamable: boolean }) {
  return file.streamable && /\.(?:mkv|mp4|m4v|webm|avi|mov|ts|m2ts|mpg|mpeg)$/i.test(file.name)
    && !/(?:^|[/\\ ._-])(?:sample|trailer|featurette|extras?(?![ ._-]+(?:terrestrial|ordinary|man)(?:[^a-z]|$))|behind[ ._-]+the[ ._-]+scenes)(?:[/\\ ._-]|$)/i.test(file.name);
}
/** IDs can change after reimport. Rematch only an unambiguous full path and size. */
export function mappedFile<T extends { id: number; name: string; size: number | null; streamable: boolean }>(version: SavedMediaVersion, download: { hash: string | null; files: T[] }) {
  if (version.hash !== download.hash) return null;
  const files = download.files.filter(file => isMainVideo(file) && file.name === version.file_path
    && (version.file_size === null || file.size === version.file_size));
  return files.length === 1 ? files[0] : null;
}

/** A named file's edition overrides its pack label; otherwise use the release hint. */
export function fileEditionMatches(fileName: string, releaseName: string, edition?: Edition | null) {
  return editionMatches(detectEdition(fileName) === "unknown" ? releaseName : fileName, edition);
}
