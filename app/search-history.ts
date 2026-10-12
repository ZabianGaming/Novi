export function recentSearches(current: unknown, query?: string) {
  const entries = Array.isArray(current) ? current.filter((value): value is string => typeof value === "string" && value.trim().length >= 2 && value.length <= 120) : [];
  const next = query?.trim().slice(0, 120);
  return next && next.length >= 2 ? [next, ...entries.filter((value) => value.toLowerCase() !== next.toLowerCase())].slice(0, 8) : entries.slice(0, 8);
}
