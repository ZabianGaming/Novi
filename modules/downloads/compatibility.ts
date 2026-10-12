/** Release names are only hints; FFprobe still validates the selected file. */
export function downloadCompatibilityHint(name: string) {
  if (/\b(?:hevc|[xh][ ._-]?265|av1|xvid|hdr|hdr10|dv|dolby[ ._-]?vision|2160p|4k)\b/i.test(name)) return 0;
  return /\b(?:[xh][ ._-]?264|avc)\b/i.test(name) ? 2 : 1;
}
export function preferDownloadCandidates<T extends { title: string }>(items: T[]) { return [...items].sort((a, b) => downloadCompatibilityHint(b.title) - downloadCompatibilityHint(a.title)); }
