import { EDITIONS, type Edition } from "./saved-media-types.ts";

/** Offer only manually saved editions, plus the standard Watch option. */
export function movieEditionChoices(savedEditions: readonly Edition[]): Exclude<Edition, "unknown">[] {
  return EDITIONS.filter((edition): edition is Exclude<Edition, "unknown"> => edition !== "unknown"
    && (edition === "theatrical" || savedEditions.includes(edition)));
}
