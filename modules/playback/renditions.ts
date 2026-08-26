export interface PlaybackRendition { id: string; width: number; height: number; bitRate: number; source: boolean }

const LADDER = [
  { height: 1080, bitRate: 8_000_000 },
  { height: 720, bitRate: 4_000_000 },
  { height: 480, bitRate: 1_500_000 },
  { height: 360, bitRate: 800_000 },
];

export function playbackRenditions(source: { width: number | null; height: number | null; bitRate: number | null } | null, maximumHeight: number, maximumBitRate: number, adaptive: boolean): PlaybackRendition[] {
  const sourceHeight = Math.max(1, source?.height ?? maximumHeight); const sourceWidth = Math.max(2, source?.width ?? Math.round(sourceHeight * 16 / 9)); const sourceBitRate = Math.max(250_000, source?.bitRate ?? maximumBitRate);
  const heightLimit = Math.min(sourceHeight, maximumHeight); const bitRateLimit = Math.min(sourceBitRate, maximumBitRate);
  const candidates = LADDER.filter((entry) => entry.height <= heightLimit && entry.bitRate <= bitRateLimit);
  if (!candidates.some((entry) => entry.height === heightLimit)) candidates.unshift({ height: heightLimit, bitRate: bitRateLimit });
  const chosen = adaptive ? candidates : candidates.slice(0, 1);
  return [...new Map(chosen.map((entry) => [entry.height, entry])).values()].sort((left, right) => right.height - left.height).slice(0, 4).map((entry, index) => ({ id: index === 0 && entry.height === sourceHeight && entry.bitRate === sourceBitRate ? "source" : `${entry.height}p`, width: Math.max(2, Math.round(entry.height * sourceWidth / sourceHeight / 2) * 2), height: entry.height, bitRate: entry.bitRate, source: entry.height === sourceHeight && entry.bitRate === sourceBitRate }));
}
