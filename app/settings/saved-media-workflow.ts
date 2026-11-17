import type { Edition, SavedMediaLibrary, SavedMediaVersion } from "@/modules/acquisition/saved-media-types";

export type SourceMethod = "search" | "magnet" | "account";
export type AddStage = "source" | "review";
export interface AccountTorrent { id: number; name: string; size: number | null; ready: boolean; airlocked: boolean }
export interface InspectedTorrent extends AccountTorrent { hash: string; files: Array<{ id: number; name: string; size: number | null; edition: Edition }> }
export interface EpisodeMapping { season: number; episode: number; name: string; fileId: number | null }
export interface ReleaseCandidate { hash: string; magnet: string; name: string; size: number | null; edition: Edition; cached: boolean }
export interface VersionDraft {
  stage: AddStage; method: SourceMethod; edition: Edition; label: string; labelEdited: boolean;
  torrent: InspectedTorrent | null; fileId: number | null; mappings: EpisodeMapping[]; episodeMatchesLoaded: boolean;
  mappingSaved: boolean;
}
export const editionNames: Record<Edition, string> = { unknown: "Edition unknown", theatrical: "Standard / theatrical", extended: "Extended", "directors-cut": "Director's cut", unrated: "Unrated" };
export const mediaBytes = (bytes: number | null) => bytes === null ? "Size unknown" : bytes >= 1e12 ? `${(bytes / 1e12).toFixed(2)} TB` : `${(bytes / 1e9).toFixed(2)} GB`;
export function emptyDraft(): VersionDraft { return { stage: "source", method: "search", edition: "unknown", label: "", labelEdited: false, torrent: null, fileId: null, mappings: [], episodeMatchesLoaded: false, mappingSaved: false }; }
export const defaultVersionKey = (version: SavedMediaVersion, movie: boolean) => movie ? version.id : `source:${version.hash}:${version.edition}`;
export function libraryDefaultKey(library: SavedMediaLibrary, movie: boolean) {
  if (!movie && library.defaultSourceHash) return `source:${library.defaultSourceHash}:${library.defaultEdition}`;
  return library.defaultVersionId ?? (library.defaultEdition ? `edition:${library.defaultEdition}` : "automatic");
}
export function suggestedLabel(edition: Edition, filename = "", includeEdition = true) {
  const resolution = filename.match(/(?:^|[^a-z0-9])(2160p|1080p|720p|480p|4k)(?:$|[^a-z0-9])/i)?.[1];
  return [(includeEdition ? editionNames[edition] : null), resolution?.toLowerCase() === "2160p" ? "4K" : resolution].filter(Boolean).join(" \u00b7 ") || "Saved episodes";
}
export function selectTorrent(draft: VersionDraft, torrent: InspectedTorrent, movie: boolean): VersionDraft {
  const same = draft.torrent?.hash === torrent.hash;
  const remap = (id: number | null) => {
    const previous = draft.torrent?.files.find(file => file.id === id);
    const matches = previous ? torrent.files.filter(file => file.name === previous.name && file.size === previous.size) : [];
    return matches.length === 1 ? matches[0].id : null;
  };
  const matchedId = same ? remap(draft.fileId) : null;
  const fileId = matchedId ?? (movie && torrent.files.length === 1 && (!same || draft.fileId === null) ? torrent.files[0].id : null);
  return { ...draft, torrent, fileId, mappings: same ? draft.mappings.map(row => ({ ...row, fileId: remap(row.fileId) })) : [], episodeMatchesLoaded: same && draft.episodeMatchesLoaded, stage: "review", mappingSaved: false,
    label: draft.labelEdited ? draft.label : suggestedLabel(draft.edition, torrent.files.find(file => file.id === fileId)?.name ?? torrent.name, movie) };
}
export function selectedMappings(draft: VersionDraft, movie: boolean) {
  return movie ? draft.fileId === null ? [] : [{ fileId: draft.fileId }] : draft.mappings.filter(row => row.fileId !== null).map(({ season, episode, fileId }) => ({ season, episode, fileId: fileId! }));
}
export function draftError(draft: VersionDraft, movie: boolean): string | null {
  if (!draft.torrent?.ready) return "Choose a ready torrent and inspect its files first.";
  if (!draft.label.trim() || draft.label.trim().length > 120) return "Enter a version label (up to 120 characters).";
  const mappings = selectedMappings(draft, movie);
  if (!mappings.length) return movie ? "Select the complete movie file." : "Select at least one episode file.";
  if (mappings.some(row => !draft.torrent!.files.some(file => file.id === row.fileId))) return "A selected file is no longer available. Review the files again.";
  if (new Set(mappings.map(row => row.fileId)).size !== mappings.length) return "Each episode needs a separate file. Combined-episode files are not supported here.";
  return null;
}
export const savedVersionsEndpoint = "/api/v1/admin/saved-versions";
export async function mediaRequest<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}), cache: "no-store", signal });
  const result = await response.json() as { detail?: string };
  if (!response.ok) throw new Error(result.detail || "This operation failed. Try again.");
  return result as T;
}
