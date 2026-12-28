import { acceptsHdrRelease, type HdrContext } from "../profiles/dynamic-range.ts";
import type { NormalizedIndexerResult } from "../indexers/types";
import type { SearchProfile } from "../profiles/search-profiles";
import type { TorBoxDownload } from "../torbox/client";
import { animeAudioTier } from "./anime.ts";
import { completeSeriesTitle, matchesEpisodeRelease } from "./episode-scope.ts";
import { rankBrowserCandidates } from "./playback-profile.ts";
import { evaluateIndexerRelease } from "./release-identity.ts";
import { acceptsPlaybackLanguage } from "./release-language.ts";
import { unwantedRelease } from "./unwanted-release.ts";
import { hasPlausibleMediaIntent, hasUnsafePayloadMarker } from "./release-match.ts";
import { magnetInfoHash } from "./torrent-hash.ts";

interface ReleaseSelectionInput extends HdrContext {
  title: string;
  titleAliases?: readonly string[];
  year: string | null;
  imdbId?: string | null;
  mediaType: "series" | "movie";
  query: string;
  season?: number | null;
  episode?: number | null;
  absoluteEpisode?: number | null;
  isAnime?: boolean;
  episodeName?: string | null;
  minimumAudioTier?: number;
  runtimeMinutes?: number | null;
  seasonEpisodeCount?: number | null;
  /** Extra title forms are permitted only when TorBox will verify the exact file. */
  cachedPackSearch?: boolean;
}

/** The production acquisition decision, kept pure so fixture tests exercise the exact same path. */
export function selectBestRelease(candidates: NormalizedIndexerResult[], input: ReleaseSelectionInput, profile: SearchProfile, rejectedDownloads: TorBoxDownload[] = []) {
  return rankEligibleReleases(candidates, input, profile, rejectedDownloads)[0] ?? null;
}

export function rankEligibleReleases(candidates: NormalizedIndexerResult[], input: ReleaseSelectionInput, profile: SearchProfile, rejectedDownloads: TorBoxDownload[] = []) {
  const unsafeIdentities = new Set(candidates.filter((item) => hasUnsafePayloadMarker(item.title)).map((item) => payloadStem(item.title)));
  const eligible = candidates.filter((item) => item.protocol !== "newznab"
    && Boolean(item.sourceUrl)
    && isRelevantRelease(item, input, profile.streaming?.releaseLanguage)
    && (!profile.streaming || !input.hdrCapabilities || acceptsHdrRelease(item.title, profile.streaming.hdrPreference, input.hdrCapabilities))
    && !unsafeIdentities.has(payloadStem(item.title))
    && !matchesRejectedDownload(item, rejectedDownloads)
    && (!input.minimumAudioTier || animeAudioTier(item.title) >= input.minimumAudioTier));
  // A theater recording, 3D or RiffTrax copy is better than an error, so it stays only when nothing else matches.
  const wanted = eligible.filter(item => !isUnwantedFor(item.title, input));
  return rankBrowserCandidates(wanted.length ? wanted : eligible, profile, input);
}

/** Whether automatic saved links must avoid a release (see unwanted-release.ts). */
export function isUnwantedFor(value: string, input: { title: string; titleAliases?: readonly string[]; episodeName?: string | null }) {
  return unwantedRelease(value, [input.title, ...(input.titleAliases ?? []), input.episodeName]) !== null;
}

export function isRelevantRelease(candidate: NormalizedIndexerResult, input: ReleaseSelectionInput, language?: NonNullable<SearchProfile["streaming"]>["releaseLanguage"]) {
  if (!acceptsPlaybackLanguage(candidate.title, input.isAnime, language, input.title, input.episodeName)) return false;
  if (language === "english" && candidate.languageTags?.some(tag => !acceptsPlaybackLanguage(`[${tag}]`, false, language))) return false;
  if (![input.title, ...(input.titleAliases ?? [])].some(title => hasPlausibleMediaIntent(candidate.title, title, input.mediaType, input.year, candidate.providerId))) return false;
  const complete = input.cachedPackSearch ? completeSeriesTitle(candidate.title) : null;
  const identity = evaluateIndexerRelease(complete ?? candidate.title, complete ? { ...input, season: null } : input, candidate.categories, candidate.providerId);
  if (!identity.accepted) return false;
  if (input.mediaType !== "series") return true;
  const scope = input.query.match(/\bS(\d{1,3})(?:E(\d{1,4}))?\b/i);
  const season = input.season ?? (scope ? Number(scope[1]) : null);
  const episode = input.episode ?? (scope?.[2] ? Number(scope[2]) : null);
  return season == null || matchesEpisodeRelease(candidate.title, season, episode, input.isAnime ? input.absoluteEpisode : null)
    || Boolean(complete && identity.identity.mediaType !== "series");
}

function matchesRejectedDownload(candidate: NormalizedIndexerResult, rejected: TorBoxDownload[]) {
  const candidateHash = infoHash(candidate.sourceUrl) ?? infoHash(candidate.resultId);
  const candidateName = releaseIdentity(candidate.title);
  return rejected.some((download) => Boolean(candidateHash && download.hash === candidateHash) || releaseIdentity(download.name) === candidateName);
}

function infoHash(value?: string) { return magnetInfoHash(value ?? "") ?? value?.match(/^([a-f0-9]{40})$/i)?.[1]?.toLowerCase() ?? null; }
function releaseIdentity(value: string) { return value.toLowerCase().replace(/&(?:#0*39|apos);/g, "'").replace(/[^a-z0-9]+/g, " ").trim(); }
function payloadStem(value: string) { return releaseIdentity(value).replace(/\s+(?:exe|scr|bat|cmd|com|msi|apk|dmg|pkg|vbs|ps1|jar|lnk)$/, ""); }
