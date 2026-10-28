import { normalizeQuery } from "../modules/discovery/search-query.ts";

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
