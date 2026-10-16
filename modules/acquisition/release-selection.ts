import { acceptsHdrRelease, type HdrContext } from "../profiles/dynamic-range.ts";
import type { NormalizedIndexerResult } from "../indexers/types";
import type { SearchProfile } from "../profiles/search-profiles";
import type { TorBoxDownload } from "../torbox/client";
import { animeAudioTier, matchesAbsoluteEpisode } from "./anime.ts";
import { rankBrowserCandidates } from "./playback-profile.ts";
import { evaluateIndexerRelease } from "./release-identity.ts";
import { acceptsPlaybackLanguage } from "./release-language.ts";
import { hasPlausibleMediaIntent, hasUnsafePayloadMarker } from "./release-match.ts";
import { magnetInfoHash } from "./torrent-hash.ts";

export interface ReleaseSelectionInput extends HdrContext {
  title: string;
  year: string | null;
  imdbId?: string | null;
  mediaType: "series" | "movie";
  query: string;
  season?: number | null;
  episode?: number | null;
  absoluteEpisode?: number | null;
  isAnime?: boolean;
  minimumAudioTier?: number;
  runtimeMinutes?: number | null;
  seasonEpisodeCount?: number | null;
}

/** The production acquisition decision, kept pure so fixture tests exercise the exact same path. */
export function selectBestRelease(candidates: NormalizedIndexerResult[], input: ReleaseSelectionInput, profile: SearchProfile, rejectedDownloads: TorBoxDownload[] = []) {
  return rankEligibleReleases(candidates, input, profile, rejectedDownloads)[0] ?? null;
}

export function rankEligibleReleases(candidates: NormalizedIndexerResult[], input: ReleaseSelectionInput, profile: SearchProfile, rejectedDownloads: TorBoxDownload[] = []) {
  const unsafeIdentities = new Set(candidates.filter((item) => hasUnsafePayloadMarker(item.title)).map((item) => payloadStem(item.title)));
  const eligible = candidates.filter((item) => item.protocol !== "newznab"
    && Boolean(item.sourceUrl)
    && (!profile.streaming || !input.hdrCapabilities || acceptsHdrRelease(item.title, profile.streaming.hdrPreference, input.hdrCapabilities))
    && isRelevantRelease(item, input)
    && !unsafeIdentities.has(payloadStem(item.title))
    && !matchesRejectedDownload(item, rejectedDownloads)
    && (!input.minimumAudioTier || animeAudioTier(item.title) >= input.minimumAudioTier));
  return rankBrowserCandidates(eligible, profile, input);
}

export function isRelevantRelease(candidate: NormalizedIndexerResult, input: ReleaseSelectionInput) {
  if (!hasPlausibleMediaIntent(candidate.title, input.title, input.mediaType, input.year, candidate.providerId)) return false;
  if (!acceptsPlaybackLanguage(candidate.title, input.isAnime)) return false;
  if (!evaluateIndexerRelease(candidate.title, input, candidate.categories, candidate.providerId).accepted) return false;
  const scope = input.query.match(/\bS\d{1,2}(?:E\d{1,3})?\b/i)?.[0].toLowerCase();
  if (!scope) return true;
  const normalized = candidate.title.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const seasonal = normalized.includes(scope);
  const seasonPack = Number.isInteger(input.season) && episodeScope(input.query) && matchesSeasonPack(candidate.title, input.season!);
  return seasonal || seasonPack || Boolean(input.isAnime && matchesAbsoluteEpisode(candidate.title, input.absoluteEpisode));
}

function episodeScope(value: string) { return /\bS\d{1,2}E\d{1,3}\b/i.test(value); }
function matchesSeasonPack(value: string, season: number) {
  if (/\bS\d{1,2}[ ._-]*E\d{1,3}\b/i.test(value)) return false;
  return new RegExp(`(?:^|[^a-z0-9])(?:s0?${season}|season[ ._-]*0?${season})(?:[^a-z0-9]|$)`, "i").test(value);
}

function matchesRejectedDownload(candidate: NormalizedIndexerResult, rejected: TorBoxDownload[]) {
  const candidateHash = infoHash(candidate.sourceUrl) ?? infoHash(candidate.resultId);
  const candidateName = releaseIdentity(candidate.title);
  return rejected.some((download) => Boolean(candidateHash && download.hash === candidateHash) || releaseIdentity(download.name) === candidateName);
}

function infoHash(value?: string) { return magnetInfoHash(value ?? "") ?? value?.match(/^([a-f0-9]{40})$/i)?.[1]?.toLowerCase() ?? null; }
function releaseIdentity(value: string) { return value.toLowerCase().replace(/&(?:#0*39|apos);/g, "'").replace(/[^a-z0-9]+/g, " ").trim(); }
function payloadStem(value: string) { return releaseIdentity(value).replace(/\s+(?:exe|scr|bat|cmd|com|msi|apk|dmg|pkg|vbs|ps1|jar|lnk)$/, ""); }
