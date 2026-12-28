import { withoutTitle } from "./release-language.ts";

/**
 * Releases that play badly for anyone pressing Play: recordings made in a
 * theater and other pre-release copies, side-by-side 3D, and RiffTrax commentary
 * versions. They are never saved as automatic links, and a live search uses one
 * only when nothing else matches. Manual saves in Saved versions do not use this
 * rule, so any of them can still be chosen on purpose.
 */
export type UnwantedRelease = "theater" | "3d" | "rifftrax";

const SEP = "[ ._\\-\\[\\]()]";
const tag = (body: string) => new RegExp(`(?:^|${SEP})(?:${body})(?=${SEP}|$)`, "i");
const THEATER = tag("(?:hd|hq)?[ ._-]?cam[ ._-]?rip|hd[ ._-]?cam|telesync|hd[ ._-]?ts|telecine|hd[ ._-]?tc|p(?:re)?-?dvd(?:rip)?|dvd[ ._-]?scr|screener|workprint");
// "CAM", "TS" and "TC" are also words, group names and a file extension, so they
// count only beside another release tag, and never as the final ".ts".
const SHORT_THEATER = new RegExp(`(?:(?:19|20)\\d{2}|\\d{3,4}p|hq|new|v\\d)${SEP}+(?:cam(?=${SEP}|$)|t[sc](?=${SEP}))|(?:^|${SEP})(?:cam|t[sc])${SEP}+(?:\\d{3,4}p|x26[45]|h[ ._]?26[45]|xvid)`, "i");
const STEREO_3D = tag("3d|bd3d|3d[ ._-]?bd|h[ ._-]?sbs|half[ ._-]?(?:sbs|ou|tab)|full[ ._-]?(?:sbs|ou)|h-ou");
const RIFFTRAX = tag("riff[ ._-]?trax");

/** Why a release is unsuitable, or null. `names` are the title's own words, such as "Step Up 3D", which never count. */
export function unwantedRelease(value: string, names: ReadonlyArray<string | null | undefined> = []): UnwantedRelease | null {
  // Longest first, so removing "Saw" never leaves the "3D" of "Saw 3D" behind.
  const text = [...names].filter((name): name is string => Boolean(name)).sort((a, b) => b.length - a.length)
    .reduce((rest, name) => withoutTitle(rest, name), value);
  if (THEATER.test(text) || SHORT_THEATER.test(text)) return "theater";
  if (STEREO_3D.test(text)) return "3d";
  return RIFFTRAX.test(text) ? "rifftrax" : null;
}

/** Latin American dual-audio releases usually start in Spanish. They rank last but stay usable. */
const LATIN_DUAL = tag("dual[ ._-]?lat(?:ino|in)?|cine[ ._-]?calidad");
export const LATIN_DUAL_PENALTY = 100;
export function mayDefaultToSpanish(value: string) { return LATIN_DUAL.test(value); }
