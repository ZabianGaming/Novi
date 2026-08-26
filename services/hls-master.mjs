const LADDER = [{ height: 1080, bitRate: 8_000_000 }, { height: 720, bitRate: 4_000_000 }, { height: 480, bitRate: 1_500_000 }];

export function renditionLadder(source, maximumHeight = 1080, maximumBitRate = 20_000_000) {
  const sourceHeight = Number(source.height) || maximumHeight; const sourceBitRate = Number(source.bitRate) || maximumBitRate;
  const renditions = LADDER.filter((item) => item.height <= sourceHeight && item.height <= maximumHeight && item.bitRate < sourceBitRate && item.bitRate <= maximumBitRate);
  if (sourceHeight <= maximumHeight && sourceBitRate <= maximumBitRate) renditions.unshift({ height: sourceHeight, bitRate: sourceBitRate, source: true });
  return [...new Map(renditions.map((item) => [item.height, item])).values()].sort((a, b) => b.height - a.height).slice(0, 4).map((item, index) => ({ id: item.source ? "source" : `${item.height}p`, width: Math.round(item.height * (Number(source.width) / sourceHeight || 16 / 9) / 2) * 2, height: item.height, bitRate: item.bitRate, source: item.source === true, index }));
}

export function masterPlaylist(renditions, { audioGroup = null, subtitlesGroup = null } = {}) {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS"];
  for (const rendition of renditions) { const attributes = [`BANDWIDTH=${rendition.bitRate}`, `AVERAGE-BANDWIDTH=${Math.round(rendition.bitRate * .9)}`, `RESOLUTION=${rendition.width}x${rendition.height}`, 'CODECS="avc1.640028,mp4a.40.2"']; if (audioGroup) attributes.push(`AUDIO="${audioGroup}"`); if (subtitlesGroup) attributes.push(`SUBTITLES="${subtitlesGroup}"`); lines.push(`#EXT-X-STREAM-INF:${attributes.join(",")}`, `${rendition.id}/index.m3u8`); }
  return `${lines.join("\n")}\n`;
}
