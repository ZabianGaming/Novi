import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const rate = 8000;
const hop = 500;
const windowSize = 1024;
const step = hop / rate;
export const introFramesPerSecond = rate / hop;
const coefficients = Array.from({ length: 24 }, (_, i) => 2 * Math.cos(2 * Math.PI * Math.round(8 * 1.17 ** i) / windowSize));
const taper = Float64Array.from({ length: windowSize }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / windowSize));

export async function introAudio(url, start, seconds) {
  const { stdout } = await exec(process.env.NOVI_FFMPEG_PATH || "ffmpeg",
    ["-nostdin", "-hide_banner", "-loglevel", "error", "-rw_timeout", "8000000", "-probesize", "2000000", "-analyzeduration", "2000000",
      "-i", url.href, "-ss", String(start), "-t", String(seconds), "-map", "0:a:0", "-vn", "-ac", "1", "-ar", String(rate), "-f", "s16le", "pipe:1"],
    { encoding: "buffer", timeout: 30_000, maxBuffer: 5_000_000, windowsHide: true });
  return fingerprintAudio(new Int16Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 2)));
}

export async function introRuntime(url) {
  const { stdout } = await exec(process.env.NOVI_FFPROBE_PATH || "ffprobe",
    ["-v", "error", "-rw_timeout", "8000000", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", url.href],
    { timeout: 12_000, maxBuffer: 4096, windowsHide: true });
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration < 300 || duration > 21600) throw Error("The source runtime is unavailable.");
  return duration;
}

/** Normalized spectral shape. Discard silent windows rather than matching silence. */
export function fingerprintAudio(samples) {
  const frames = [];
  const window = new Float64Array(windowSize);
  for (let offset = 0; offset + windowSize <= samples.length; offset += hop) {
    let rms = 0;
    for (let i = 0; i < windowSize; i++) {
      window[i] = samples[offset + i] / 32768 * taper[i];
      rms += window[i] ** 2;
    }
    if (rms < 0.0001) { frames.push(null); continue; }
    const bands = coefficients.map(coefficient => {
      let previous = 0, older = 0;
      for (const sample of window) {
        const next = sample + coefficient * previous - older;
        older = previous;
        previous = next;
      }
      return Math.log(1e-6 + previous ** 2 + older ** 2 - coefficient * previous * older);
    });
    const mean = bands.reduce((sum, band) => sum + band, 0) / bands.length;
    const norm = Math.hypot(...bands.map(band => band - mean));
    frames.push(norm > 0 ? bands.map(band => (band - mean) / norm) : null);
  }
  return frames;
}

/** Require a unique match across the whole reference, including the outro of the opening theme. */
export function matchIntroAudio(reference, target, minimumScore = 0.90) {
  if (reference.length < 10 * introFramesPerSecond || target.length < reference.length) return null;
  const matches = [];
  const blockSize = Math.floor(reference.length / 4);
  for (let offset = 0; offset <= target.length - reference.length; offset++) {
    const scores = [0, 0, 0, 0], counts = [0, 0, 0, 0];
    for (let i = 0; i < reference.length; i++) {
      const a = reference[i], b = target[offset + i];
      if (!a || !b) continue;
      const block = Math.min(3, Math.floor(i / blockSize));
      let similarity = 0;
      for (let j = 0; j < a.length; j++) similarity += a[j] * b[j];
      scores[block] += similarity;
      counts[block]++;
    }
    if (counts.some(count => count < blockSize * 0.8)) continue;
    const score = scores.reduce((total, value) => total + value, 0) / counts.reduce((total, count) => total + count, 0);
    if (scores.every((value, block) => value / counts[block] >= 0.82)) matches.push({ offset, score });
  }
  matches.sort((a, b) => b.score - a.score);
  const best = matches[0];
  if (!best || best.score < minimumScore || matches.some(match => Math.abs(match.offset - best.offset) * step > 0.5 && best.score - match.score < 0.04)) return null;
  return best.offset * step;
}
