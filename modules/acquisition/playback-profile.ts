import type { TorBoxDownload } from "../torbox/client";
import type { NormalizedIndexerResult } from "../indexers/types";

const INCOMPATIBLE_VIDEO = /(?:^|[ ._-])(x265|h[ ._-]?265|hevc|av1|xvid)(?:[ ._-]|$)/i;
const INCOMPATIBLE_AUDIO = /(?:^|[ ._-])(e[ ._-]?ac[ ._-]?3|ac[ ._-]?3|ddp(?:2|5|7)?[ ._-]?\d|dd[ ._-]?[257][ ._-]?1|dd\+|true[ ._-]?hd|dts(?:[ ._-]?hd)?|atmos|flac|opus)(?:[ ._-]|$)/i;
const INCOMPATIBLE_CONTAINER = /\.(mkv|avi)(?:$|[?#])/i;
const MP4 = /(?:^|[ ._-])(?:mp4|m4v)(?:[ ._-]|$)/i;
const H264 = /(?:^|[ ._-])(?:x264|h[ ._-]?264|avc)(?:[ ._-]|$)/i;
const AAC = /(?:^|[ ._-])aac(?:[ ._-]|$)/i;

export function rankBrowserCandidates(candidates: NormalizedIndexerResult[]) {
  return candidates.filter((candidate) => isBrowserCompatibleName(candidate.title)).sort((left, right) => candidateScore(right) - candidateScore(left));
}

export function isBrowserCompatibleDownload(download: TorBoxDownload) {
  return download.files.some((file) => file.streamable && isBrowserCompatibleName(`${download.name} ${file.name}`));
}

export function isBrowserCompatibleName(value: string) {
  return !INCOMPATIBLE_VIDEO.test(value) && !INCOMPATIBLE_AUDIO.test(value) && !INCOMPATIBLE_CONTAINER.test(value);
}

function candidateScore(candidate: NormalizedIndexerResult) {
  const title = candidate.title;
  const directPlay = (MP4.test(title) ? 100_000 : 0) + (AAC.test(title) ? 50_000 : 0) + (H264.test(title) ? 10_000 : 0);
  const availability = Math.min(5_000, Math.max(0, candidate.seeders ?? 0) * 100);
  const sizePreference = candidate.size ? Math.max(0, 1_000 - Math.floor(candidate.size / 100_000_000)) : 0;
  return directPlay + availability + sizePreference;
}
