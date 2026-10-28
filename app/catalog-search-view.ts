import { normalizeQuery } from "../modules/discovery/search-query.ts";
import type { PlaylistSummary } from "../modules/playlists/store.ts";

/** Whole phrases in public playlist names only; never descriptions or saved titles. */
export function matchingPlaylists(query: string, playlists: PlaylistSummary[]) {
  const needle = normalizeQuery(query);
  if (needle.length < 2) return [];
  return playlists.filter(playlist => playlist.isPublic && (` ${normalizeQuery(playlist.name)} `).includes(` ${needle} `))
    .sort((a, b) => Number(normalizeQuery(b.name) === needle) - Number(normalizeQuery(a.name) === needle) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, 2);
}

/** Query completions come only from this account's history or actual catalog names. */
export function catalogCompletions(query: string, names: string[]) {
  const needle = normalizeQuery(query);
  if (needle.length < 2) return [];
  const seen = new Set<string>();
  return [query.trim(), ...names].filter(name => {
    const key = normalizeQuery(name);
    if (!key.includes(needle) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 5);
}
