import { normalizeReleaseTitle } from "./release-identity.ts";

const MAX_ALIASES = 6;

/** English alternative titles worth matching: release groups often name a show
 * after a rename or marketing title (e.g. "Special Ops: Lioness" for "Lioness"). */
export function englishTitleAliases(title: string, translation: { name?: string; aliases?: readonly string[] } | null | undefined): string[] {
  const seen = new Set([normalizeReleaseTitle(title)]);
  const aliases: string[] = [];
  for (const value of [translation?.name, ...(translation?.aliases ?? [])]) {
    const alias = typeof value === "string" ? value.trim() : "";
    const normalized = alias.length <= 160 ? normalizeReleaseTitle(alias) : "";
    // Release names are ASCII after normalization; anything shorter than two
    // characters there cannot identify a title.
    if (normalized.length < 2 || seen.has(normalized)) continue;
    seen.add(normalized);
    aliases.push(alias);
    if (aliases.length === MAX_ALIASES) break;
  }
  return aliases;
}

/** One extra indexer query for the first alias a keyword search for the primary
 * title cannot return: indexers require every query word, so a release named
 * "Lioness" never answers "Special Ops Lioness", while the reverse already does. */
export function aliasSearchQuery(input: { title: string; query: string; titleAliases?: readonly string[] }): string | null {
  if (!input.titleAliases?.length || !input.query.startsWith(input.title)) return null;
  const words = normalizeReleaseTitle(input.title).split(" ");
  const alias = input.titleAliases.find(value => {
    const aliasWords = new Set(normalizeReleaseTitle(value).split(" "));
    return !words.every(word => aliasWords.has(word));
  });
  return alias ? `${alias}${input.query.slice(input.title.length)}` : null;
}
