export interface AudiobookFileLike { name: string }
export interface AudiobookDownloadLike { name: string; ready: boolean; state?: string; progress?: number; files: AudiobookFileLike[] }
export interface AudiobookReleaseLike { providerId: string; title: string; seeders: number | null }

export function supportedAudioFiles<T extends AudiobookFileLike>(files: T[]) { return files.filter((file) => /\.(m4b|m4a|mp3|aac|flac|ogg|opus)$/i.test(file.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })); }

export function audiobookDownloadMatchScore(download: AudiobookDownloadLike, title: string, author: string) {
  const files = supportedAudioFiles(download.files); if (!files.length) return -1;
  const identity = audiobookIdentityScore(`${download.name} ${files.map((file) => file.name).join(" ")}`, title, author);
  return identity < 0 ? -1 : identity + (download.ready ? 100 : 0) + files.length * 10;
}

export function audiobookCandidateScore(candidate: AudiobookReleaseLike, title: string, author: string) {
  const identity = audiobookIdentityScore(candidate.title, title, author);
  if (identity < 0) return -1;
  const availability = candidate.seeders === 0 ? -500 : candidate.seeders === null ? 0 : Math.min(120, Math.log2(candidate.seeders + 1) * 30);
  const dedicatedSource = candidate.providerId === "audiobookbay" ? 250 : 0;
  const audiobookTraits = /(m4b|chapter|unabridged|audiobook)/i.test(candidate.title) ? 100 : 0;
  const chapterContainer = /\bm4b\b/i.test(candidate.title) ? 50 : 0;
  return identity + availability + dedicatedSource + audiobookTraits + chapterContainer;
}

export function isStalledAudiobookDownload(download: AudiobookDownloadLike) {
  return !download.ready && (download.progress ?? 0) === 0 && /stalled|no\s*seeds?/i.test(download.state || "");
}

export function audiobookIdentityScore(value: string, title: string, author: string) {
  const haystack = new Set(tokens(value)); const titleTokens = tokens(title); const authorTokens = tokens(author);
  const titleHits = titleTokens.filter((token) => haystack.has(token)).length;
  if (!titleTokens.length || titleHits / titleTokens.length < .75) return -1;
  const authorHits = authorTokens.filter((token) => haystack.has(token)).length;
  return titleHits * 100 + authorHits * 30;
}

function tokens(value: string) { return value.toLowerCase().replace(/\b(a|an|the|by|audiobook|unabridged)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter((token) => token.length > 1); }
