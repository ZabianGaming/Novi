import { EDITIONS, type Edition } from "./saved-media-types.ts";

/** Reviewed title facts, not torrent availability. Match identity, never title text. */
export const REVIEWED_MOVIE_EDITIONS: Readonly<Record<string, { title: string; editions: readonly Edition[] }>> = {
  tt0120737: { title: "The Lord of the Rings: The Fellowship of the Ring", editions: ["extended"] },
  tt0167261: { title: "The Lord of the Rings: The Two Towers", editions: ["extended"] },
  tt0167260: { title: "The Lord of the Rings: The Return of the King", editions: ["extended"] },
  tt0903624: { title: "The Hobbit: An Unexpected Journey", editions: ["extended"] },
  tt1170358: { title: "The Hobbit: The Desolation of Smaug", editions: ["extended"] },
  tt2310332: { title: "The Hobbit: The Battle of the Five Armies", editions: ["extended"] },
};

/** Saved mappings/preferences are household assertions; missing catalog facts mean unknown. */
export function movieEditionChoices(imdbId: string | null | undefined, savedEditions: readonly Edition[], preferred?: Edition | null): Exclude<Edition, "unknown">[] {
  const reviewed = imdbId && Object.hasOwn(REVIEWED_MOVIE_EDITIONS, imdbId) ? REVIEWED_MOVIE_EDITIONS[imdbId].editions : [];
  return EDITIONS.filter((edition): edition is Exclude<Edition, "unknown"> => edition !== "unknown"
    && (edition === "theatrical" || reviewed.includes(edition) || savedEditions.includes(edition) || edition === preferred));
}
