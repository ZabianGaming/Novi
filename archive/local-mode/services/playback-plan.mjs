/**
 * Shared playback planning for compatible (HLS) delivery.
 *
 * Novi serves a complete on-demand playlist for the whole runtime before the
 * encoder has produced it. A playlist that grows while the encoder runs has no
 * `#EXT-X-ENDLIST`, which every HLS player reads as a live stream: the player
 * then follows a moving live edge instead of the position the viewer left off
 * at. Declaring the full runtime up front keeps delivery on-demand, so resume
 * and seeking address real media time.
 */

export const SEGMENT_SECONDS = 6;
/** Segments the encoder may still owe the player before a seek counts as a jump. */
export const LOOKAHEAD_SEGMENTS = 3;

export function segmentCount(durationSeconds, segmentSeconds = SEGMENT_SECONDS) {
  return Math.max(1, Math.ceil(round(durationSeconds) / segmentSeconds));
}

export function segmentName(index) {
  return `segment-${String(index).padStart(5, "0")}.ts`;
}

export function segmentIndex(fileName) {
  const match = /^segment-(\d{5})\.ts$/.exec(fileName);
  return match ? Number(match[1]) : null;
}

export function vodPlaylist(durationSeconds, segmentSeconds = SEGMENT_SECONDS) {
  const duration = round(durationSeconds);
  const count = segmentCount(duration, segmentSeconds);
  const lines = ["#EXTM3U", "#EXT-X-VERSION:6", `#EXT-X-TARGETDURATION:${segmentSeconds}`, "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-PLAYLIST-TYPE:VOD", "#EXT-X-INDEPENDENT-SEGMENTS", "#EXT-X-START:TIME-OFFSET=0,PRECISE=YES"];
  for (let index = 0; index < count; index += 1) {
    const length = Math.min(segmentSeconds, round(duration - index * segmentSeconds));
    lines.push(`#EXTINF:${length.toFixed(6)},`, segmentName(index));
  }
  lines.push("#EXT-X-ENDLIST", "");
  return lines.join("\n");
}

/**
 * Decide whether the encoder already covers a requested segment or has to be
 * restarted at it, so a viewer who seeks past the encoder is not left waiting
 * for a window that will never arrive.
 */
export function transcodePlan({ requested, running, startIndex, readyIndex, lookahead = LOOKAHEAD_SEGMENTS }) {
  if (!running || startIndex === null || startIndex === undefined) return { action: "restart", startIndex: requested };
  if (requested < startIndex) return { action: "restart", startIndex: requested };
  const reached = readyIndex === null || readyIndex === undefined ? startIndex - 1 : readyIndex;
  if (requested <= reached + lookahead) return { action: "wait" };
  return { action: "restart", startIndex: requested };
}

function round(value) {
  return Math.round(Number(value) * 1e6) / 1e6;
}
