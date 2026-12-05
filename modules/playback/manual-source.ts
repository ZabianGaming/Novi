import { serverStoreConfigured } from "../deployment/server-store.ts";
import type { SavedMediaLibrary, SavedMediaTarget } from "../acquisition/saved-media-types.ts";
import type { TorBoxSourceRef } from "../torbox/source-key.ts";

/** The saved-version target for a canonical item ID, or null for any other item. */
export function savedMediaTargetForItem(id: string): SavedMediaTarget | null {
  const movie = /^item_movie_tvdb_(\d{1,12})$/.exec(id);
  if (movie) return { mediaType: "movie", tvdbId: Number(movie[1]) };
  const episode = /^item_series_tvdb_(\d{1,12})_s(\d{1,4})_e(\d{1,5})$/.exec(id);
  if (episode) return { mediaType: "series", tvdbId: Number(episode[1]), season: Number(episode[2]), episode: Number(episode[3]) };
  return null;
}

/**
 * Manual playback relaxes the device-compatibility guards (HDR and provider-output
 * checks), because an administrator chose that exact file as a saved version. It is
 * honoured only when the file really is a saved version of this title. Otherwise the
 * request plays with the normal guards. A missing saved-versions migration counts as
 * "not saved". Other storage errors propagate so the caller can answer 503.
 */
export async function isSavedManualSource(itemId: string, source: TorBoxSourceRef,
  list: (target: SavedMediaTarget) => Promise<SavedMediaLibrary>, missingMigration: (error: unknown) => boolean): Promise<boolean> {
  const target = source.kind === "torrent" ? savedMediaTargetForItem(itemId) : null;
  if (!target) return false;
  try {
    const library = await list(target);
    return library.versions.some(version => version.torrent_id === source.id && version.file_id === source.fileId);
  } catch (error) {
    if (missingMigration(error)) return false;
    throw error;
  }
}

/** The route's check: saved versions live in Supabase, so without it nothing manual is honoured. */
export async function savedManualSourceAllowed(itemId: string, source: TorBoxSourceRef): Promise<boolean> {
  if (!serverStoreConfigured()) return false;
  const { listSavedMedia, SavedMediaError } = await import("../acquisition/saved-media-store.ts");
  return isSavedManualSource(itemId, source, target => listSavedMedia(target), error => error instanceof SavedMediaError && error.missingMigration);
}
