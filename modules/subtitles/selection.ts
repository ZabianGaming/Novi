export interface SubtitleMatchInput {
  mediaType: "series" | "movie";
  title: string;
  year: string | null;
  imdbId: string | null;
  season: number | null;
  episode: number | null;
  releaseName?: string | null;
}

export interface SubDlFile { file_n_id?: string; name?: string; release_name?: string; season?: number | null; episode?: number | null; language?: string; hi?: boolean; format?: string; size?: number; url?: string; }
export interface SubDlResult { release_name?: string; lang?: string; language?: string; hi?: boolean; season?: number | null; episode?: number | null; unpack_files?: SubDlFile[]; }
export interface SubDlResponse { status?: boolean; subtitles?: SubDlResult[]; error?: { message?: string }; }

export function selectBestSubDlFile(payload: SubDlResponse, input: SubtitleMatchInput, resolvedIdentity = Boolean(input.imdbId)) {
  return (payload.subtitles ?? []).flatMap((result) => (result.unpack_files ?? []).map((file) => ({ file, score: candidateScore(file, result, input, resolvedIdentity) })))
    .filter(({ file, score }) => score > 0 && typeof file.url === "string")
    .sort((left, right) => right.score - left.score)[0]?.file;
}

function candidateScore(file: SubDlFile, result: SubDlResult, input: SubtitleMatchInput, resolvedIdentity: boolean) {
  if (!/^(srt|vtt|ass|ssa)$/i.test(file.format || file.name?.split(".").pop() || "")) return 0;
  const english = /english|\beng?\b/i.test(`${file.language || ""} ${result.lang || ""} ${result.language || ""} ${file.name || ""}`) ? 1000 : 0;
  if (!english) return 0;
  if (input.mediaType === "movie") {
    const identity = `${file.release_name || ""} ${result.release_name || ""} ${file.name || ""}`;
    const years: string[] = [...(identity.match(/\b(?:18|19|20)\d{2}\b/g) ?? [])];
    if (input.year && years.length && !years.includes(input.year)) return 0;
    if (!resolvedIdentity && input.year && !years.includes(input.year)) return 0;
    return english + (file.hi || result.hi ? 0 : 10) + (input.year && years.includes(input.year) ? 100 : 0) + releaseAffinity(input.releaseName, identity);
  }
  const season = input.season ?? -1; const episode = input.episode ?? -1;
  const exactFields = file.season === season && file.episode === episode;
  const exactName = new RegExp(`(?:s${String(season).padStart(2, "0")}e${String(episode).padStart(2, "0")}|(?:episode|ep)[ ._-]*0*${episode}\\b|(?:^|[ ._\\[-])0*${episode}(?:[ ._\\]-]|$))`, "i").test(file.name || "");
  return exactFields || exactName ? english + 500 + (file.hi || result.hi ? 0 : 10) + releaseAffinity(input.releaseName, `${result.release_name || ""} ${file.release_name || ""} ${file.name || ""}`) : 0;
}

function releaseAffinity(releaseName: string | null | undefined, subtitleName: string) {
  if (!releaseName) return 0;
  const release = releaseTokens(releaseName);
  const subtitle = releaseTokens(subtitleName);
  if (!release.size || !subtitle.size) return 0;
  const union = new Set([...release, ...subtitle]);
  let sharedWeight = 0; let unionWeight = 0;
  for (const token of union) { const weight = releaseTokenWeight(token); unionWeight += weight; if (release.has(token) && subtitle.has(token)) sharedWeight += weight; }
  return unionWeight ? Math.round(500 * sharedWeight / unionWeight) : 0;
}
function releaseTokens(value: string) { return new Set(value.normalize("NFKD").toLowerCase().replace(/\b(?:en|eng|english)\d?\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean)); }
function releaseTokenWeight(token: string) { return /^(?:18|19|20)\d{2}$|^(?:2160p|1080p|720p|480p|4k|cam|rip|web|dl|webrip|bluray|x26[45]|h26[45]|hevc|av1|aac|ac3|mkv|mp4)$/.test(token) ? 1 : 6; }
