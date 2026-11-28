import { isUpcomingRelease } from "../tvdb/release.ts";

type Episode = { seasonNumber: number; episodeNumber: number; aired: string | null };

/** Use aired order and never jump a missing season or into specials. */
export function episodeSuccessor<E extends Episode>(episodes: readonly E[], index: number): E | undefined {
  const current = episodes[index];
  const next = episodes[index + 1];
  if (!current || !next || !next.aired || !/^\d{4}-\d{2}-\d{2}$/.test(next.aired) || isUpcomingRelease({ releaseDate: next.aired })) return;
  if (next.seasonNumber === current.seasonNumber || next.seasonNumber === current.seasonNumber + 1 && next.episodeNumber === 1) return next;
}
