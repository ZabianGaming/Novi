const MAX_SPLITS = 8;
const MIN_SPLIT_PART = 3;
const MAX_ACRONYM_LETTERS = 6;
const MAX_PHRASE_VARIANTS = 4;

/** Folds a raw query to the shape catalog titles are compared in: lowercase, unaccented, punctuation as word gaps. */
export function normalizeQuery(raw: string) {
  return raw
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Drops every separator so "Spider-Man", "spider man", and "spiderman" all compare equal. */
export function squash(raw: string) { return normalizeQuery(raw).replace(/\s+/g, ""); }

/** The handful of spellings worth asking the provider for, cheapest and most literal first. */
export function queryVariants(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const normalized = normalizeQuery(trimmed);
  if (!normalized) return [];
  const variants = [trimmed, normalized];
  if (hasInnerPunctuation(trimmed)) variants.push(squash(trimmed));
  return [...new Set(variants)];
}

/** Splits a run-together query such as "spiderman", longest leading word first, so "spider man" is tried before "spi derman". */
export function splitVariants(raw: string): string[] {
  const token = squash(raw);
  const normalized = normalizeQuery(raw);
  if (!token || normalized.includes(" ") || token.length < MIN_SPLIT_PART * 2) return [];
  const splits: string[] = [];
  for (let at = token.length - MIN_SPLIT_PART; at >= MIN_SPLIT_PART && splits.length < MAX_SPLITS; at -= 1) {
    splits.push(`${token.slice(0, at)} ${token.slice(at)}`);
  }
  return splits;
}

/** Tries the punctuation providers often require for a joined compound, such as `spider-man`. */
export function hyphenVariants(raw: string): string[] {
  const words = normalizeQuery(raw).split(" ").filter(Boolean);
  if (words.length !== 1) return [];
  const variants: string[] = [];
  for (let wordIndex = 0; wordIndex < words.length && variants.length < MAX_SPLITS; wordIndex += 1) {
    const word = words[wordIndex];
    if (/^x[a-z]{3,}$/i.test(word)) variants.push(words.map((part, index) => index === wordIndex ? `${word[0]}-${word.slice(1)}` : part).join(" "));
    if (word.length < MIN_SPLIT_PART * 2) continue;
    for (let at = word.length - MIN_SPLIT_PART; at >= MIN_SPLIT_PART && variants.length < MAX_SPLITS; at -= 1) {
      variants.push(words.map((part, index) => index === wordIndex ? `${word.slice(0, at)}-${word.slice(at)}` : part).join(" "));
    }
  }
  return variants;
}

/**
 * Providers sometimes reject a complete title but find it by a distinctive leading or trailing phrase.
 * Ranking still compares the returned title with the complete query, so broad provider hits cannot become noise.
 */
export function phraseVariants(raw: string): string[] {
  const words = normalizeQuery(raw).split(" ").filter(Boolean);
  if (words.length < 2) return [];
  if (words.length === 2) return [words[1], words[0]].filter((word) => word.length >= MIN_SPLIT_PART);
  const variants = [words.slice(1).join(" "), words.slice(0, -1).join(" ")];
  if (words.length > 3) variants.push(words.slice(2).join(" "), words.slice(0, -2).join(" "));
  return [...new Set(variants.filter((variant) => variant.split(" ").length >= 2))].slice(0, MAX_PHRASE_VARIANTS);
}

/** "swat" is very likely "S.W.A.T."; providers index the dotted spelling and not the squashed one. */
export function acronymVariant(raw: string): string | null {
  const token = squash(raw);
  if (token.length < 2 || token.length > MAX_ACRONYM_LETTERS || !/^[a-z]+$/.test(token)) return null;
  const dotted = `${token.split("").join(".")}.`;
  return dotted === raw.trim().toLowerCase() ? null : dotted;
}

/** The costlier spellings, only worth asking for once a plain search has found no exact title. */
export function fallbackVariants(raw: string): string[] {
  const acronym = acronymVariant(raw);
  const phrases = phraseVariants(raw);
  const expandedPhrases = phrases.flatMap((phrase) => [phrase, ...hyphenVariants(phrase).slice(0, 1)]);
  return [...new Set([...(acronym ? [acronym] : []), ...expandedPhrases, ...hyphenVariants(raw), ...splitVariants(raw)])];
}

function hasInnerPunctuation(value: string) {
  return /[a-z0-9][^a-z0-9\s][a-z0-9]/i.test(value.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
}
