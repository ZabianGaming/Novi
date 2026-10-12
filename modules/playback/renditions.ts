export interface PlaybackRendition { id: string; width: number; height: number; bitRate: number; source: boolean }

const LADDER = [
  { height: 2160, bitRate: 24_000_000 },
  { height: 1440, bitRate: 14_000_000 },
  { height: 1080, bitRate: 8_000_000 },
  { height: 720, bitRate: 4_000_000 },
  { height: 480, bitRate: 1_500_000 },
  { height: 360, bitRate: 800_000 },
];

export function playbackRenditions(source: { width: number | null; height: number | null; bitRate: number | null } | null, maximumHeight: number, maximumBitRate: number, adaptive: boolean): PlaybackRendition[] {
  const sourceHeight = Math.max(2, source?.height ?? maximumHeight); const sourceWidth = Math.max(2, source?.width ?? Math.round(sourceHeight * 16 / 9));
  const heightLimit = Math.max(2, Math.floor(Math.min(sourceHeight, maximumHeight) / 2) * 2);
  // Input bitrate is not an output budget: HEVC/AV1 can represent the same
  // detail with far fewer bits than the H.264 encoder used for compatibility.
  const bitRateLimit = Math.max(128_000, maximumBitRate);
  const target = [...LADDER].reverse().find((entry) => entry.height >= heightLimit) ?? LADDER[0];
  const candidates = [{ height: heightLimit, bitRate: Math.min(target.bitRate, bitRateLimit) }, ...LADDER.filter((entry) => entry.height < heightLimit && entry.bitRate < bitRateLimit)];
  const chosen = adaptive ? candidates : candidates.slice(0, 1);
  return [...new Map(chosen.map((entry) => [entry.height, entry])).values()].sort((left, right) => right.height - left.height).slice(0, 4).map((entry) => ({ id: `${entry.height}p`, width: Math.max(2, Math.round(entry.height * sourceWidth / sourceHeight / 2) * 2), height: entry.height, bitRate: entry.bitRate, source: false }));
}
