interface SubtitleMatchInput {
  mediaType: "series" | "movie";
  title: string;
  year: string | null;
  imdbId: string | null;
  season: number | null;
  episode: number | null;
  releaseName?: string | null;
}

interface SubDlFile { file_n_id?: string; name?: string; release_name?: string; season?: number | string | null; episode?: number | string | null; language?: string; hi?: boolean; format?: string; size?: number; url?: string; }
export interface SubDlResult { release_name?: string; lang?: string; language?: string; hi?: boolean; season?: number | string | null; episode?: number | string | null; unpack_files?: SubDlFile[]; }
export interface SubDlResponse { status?: boolean; subtitles?: SubDlResult[]; error?: string | { message?: string }; }

export type RankedSubDlFile = { file: SubDlFile & { url: string }; release: string; score: number };

/** Every acceptable file, best first; ties keep provider order. */
export function rankSubDlFiles(payload: SubDlResponse, input: SubtitleMatchInput, resolvedIdentity = Boolean(input.imdbId)): RankedSubDlFile[] {
  return (payload.subtitles ?? []).flatMap((result) => (result.unpack_files ?? []).map((file) => ({ file, release: displayRelease(file, result, input), score: candidateScore(file, result, input, resolvedIdentity) })))
    .filter((entry): entry is RankedSubDlFile => entry.score > 0 && typeof entry.file.url === "string")
    .sort((left, right) => right.score - left.score);
}

/** The name shown in the player: a season pack's own file name names the episode; otherwise the release. */
function displayRelease(file: SubDlFile, result: SubDlResult, input: SubtitleMatchInput) {
  const episodeFile = input.season !== null && input.episode !== null && file.name && episodeMarkerMatch(file.name, input.season, input.episode) !== null ? file.name : null;
  return (file.release_name || episodeFile || result.release_name || file.name || "").replace(/\.(?:srt|vtt|ass|ssa)$/i, "");
}

export function selectBestSubDlFile(payload: SubDlResponse, input: SubtitleMatchInput, resolvedIdentity = Boolean(input.imdbId)) {
  return rankSubDlFiles(payload, input, resolvedIdentity)[0]?.file;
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
    return english + (file.hi || result.hi ? 0 : 10) + (input.year && years.includes(input.year) ? 100 : 0) + subtitleReleaseScore(input.releaseName, identity);
  }
  if (input.season === null || input.episode === null) return 0;
  const fields = fieldsMatch(file, result, input.season, input.episode);
  if (fields === false) return 0;
  // The first name that carries an episode marker decides; a contradicting marker rejects the file.
  const named = [file.name, file.release_name, result.release_name].map((name) => episodeMarkerMatch(name || "", input.season!, input.episode!)).find((verdict) => verdict !== null) ?? null;
  if (named === false || (named === null && fields !== true)) return 0;
  return english + 500 + (file.hi || result.hi ? 0 : 10) + subtitleReleaseScore(input.releaseName, `${result.release_name || ""} ${file.release_name || ""} ${file.name || ""}`);
}

/** True/false when the provider's numeric season/episode fields confirm or contradict the target; null when absent. */
function fieldsMatch(file: SubDlFile, result: SubDlResult, season: number, episode: number) {
  const fileSeason = numeric(file.season ?? result.season); const fileEpisode = numeric(file.episode ?? result.episode);
  if (fileSeason !== null && fileSeason !== season) return false;
  if (fileEpisode === null) return null;
  return fileEpisode === episode;
}
function numeric(value: unknown) { const parsed = typeof value === "string" && value.trim() ? Number(value) : value; return typeof parsed === "number" && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null; }

/**
 * Reads episode markers from a subtitle file or release name: S05E03, S5E3, S05E03E04, S05E03-04,
 * 5x03, "Season 5 Episode 3", and season-less "Episode 3", "Ep03", " - 03" or "[03]".
 * Returns true when a marker names the target, false when markers name other episodes only, and
 * null when the name has no marker. Bare numbers (such as the 1 in DDP5.1) never count.
 */
export function episodeMarkerMatch(name: string, season: number, episode: number): boolean | null {
  const qualified: Array<{ season: number; episodes: number[] }> = [];
  for (const match of name.matchAll(/(?:^|[^a-z0-9])s(\d{1,2})[ ._-]?e(\d{1,3})((?:[ ._-]?-?[ ._-]?e?\d{1,3}(?![0-9p]))*)/gi)) {
    const first = Number(match[2]); const rest = [...match[3].matchAll(/\d{1,3}/g)].map((value) => Number(value[0]));
    const range = /-/.test(match[3]) && rest.length === 1 && rest[0] > first ? Array.from({ length: rest[0] - first + 1 }, (_, index) => first + index) : [first, ...rest];
    qualified.push({ season: Number(match[1]), episodes: range });
  }
  for (const match of name.matchAll(/(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})(?![0-9a-z])/gi)) qualified.push({ season: Number(match[1]), episodes: [Number(match[2])] });
  for (const match of name.matchAll(/season[ ._-]*(\d{1,2})[ ._-]*(?:episode|ep)[ ._-]*(\d{1,3})(?!\d)/gi)) qualified.push({ season: Number(match[1]), episodes: [Number(match[2])] });
  if (qualified.length) return qualified.some((marker) => marker.season === season && marker.episodes.includes(episode));
  const bare: number[] = [];
  for (const match of name.matchAll(/(?:^|[^a-z0-9])(?:episode|ep)[ ._-]?0*(\d{1,3})(?!\d)/gi)) bare.push(Number(match[1]));
  for (const match of name.matchAll(/\s-\s0*(\d{1,3})(?:v\d)?(?=[\s.[(]|$)/g)) bare.push(Number(match[1]));
  for (const match of name.matchAll(/\[0*(\d{1,3})(?:v\d)?]/g)) bare.push(Number(match[1]));
  return bare.length ? bare.includes(episode) : null;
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
/**
 * How well a subtitle's release name fits the playing video. Shared name tokens (mostly the release
 * group) count, and so does the source: streaming, broadcast and disc copies of an episode place
 * ad-break gaps differently, so a subtitle for another source drifts after the first break.
 * Never pushes an acceptable subtitle to zero; it only reorders.
 */
export function subtitleReleaseScore(releaseName: string | null | undefined, subtitleName: string) {
  if (!releaseName) return 0;
  const release = releaseTokens(releaseName); const subtitle = releaseTokens(subtitleName);
  return releaseAffinity(releaseName, subtitleName) + sourceAffinity(release, subtitle);
}
const SOURCE_CLASSES: Array<[string, RegExp]> = [
  ["web", /^(?:web|webdl|webrip|amzn|nf|hulu|dsnp|atvp|hmax|pcok|pmtp|roku|tubi|crav|vudu)$/],
  ["broadcast", /^(?:hdtv|pdtv|sdtv|dsr|tvrip|dvb|ahdtv)$/],
  ["disc", /^(?:bluray|bdrip|brrip|bdremux|remux|dvdrip|dvd|bd)$/],
];
const SERVICES = /^(?:amzn|nf|hulu|dsnp|atvp|hmax|pcok|pmtp|roku|tubi|crav|vudu)$/;
function sourceClass(tokens: Set<string>) { for (const [name, pattern] of SOURCE_CLASSES) for (const token of tokens) if (pattern.test(token)) return name; return null; }
function sourceAffinity(release: Set<string>, subtitle: Set<string>) {
  let score = 0;
  const releaseSource = sourceClass(release); const subtitleSource = sourceClass(subtitle);
  if (releaseSource && subtitleSource) score += releaseSource === subtitleSource ? 150 : -300;
  const releaseService = [...release].find((token) => SERVICES.test(token)); const subtitleService = [...subtitle].find((token) => SERVICES.test(token));
  if (releaseService && subtitleService) score += releaseService === subtitleService ? 150 : -100;
  return score;
}
function releaseTokens(value: string) { return new Set(value.normalize("NFKD").toLowerCase().replace(/\b(?:en|eng|english)\d?\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean)); }
function releaseTokenWeight(token: string) { return /^(?:18|19|20)\d{2}$|^(?:2160p|1080p|720p|480p|4k|cam|rip|web|dl|webrip|bluray|x26[45]|h26[45]|hevc|av1|aac|ac3|mkv|mp4)$/.test(token) ? 1 : 6; }
