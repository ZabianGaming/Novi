/** Read the elementary stream types from bounded MPEG-TS PAT/PMT sections. */
export function transportStreamCodecs(bytes: Uint8Array): { video: string; audio: string | null } | null {
  const sections = new Map<number, number[]>();
  let pmt: number | null = null;
  for (let at = 0; at + 188 <= bytes.length; at += 188) {
    if (bytes[at] !== 0x47 || bytes[at + 1] & 0x80 || bytes[at + 3] & 0xc0) return null;
    const pid = ((bytes[at + 1] & 31) << 8) | bytes[at + 2];
    if (pid !== 0 && pid !== pmt) continue;
    const control = (bytes[at + 3] >> 4) & 3;
    if (!(control & 1)) continue;
    let start = at + 4;
    if (control & 2) start += 1 + bytes[start];
    if (start >= at + 188) continue;
    if (bytes[at + 1] & 0x40) { start += 1 + bytes[start]; sections.set(pid, []); }
    const section = sections.get(pid); if (!section || start >= at + 188) continue;
    for (let pos = start; pos < at + 188 && section.length < 4096; pos++) section.push(bytes[pos]);
    if (section.length < 3) continue;
    const length = 3 + (((section[1] & 15) << 8) | section[2]);
    if (length > 1024 || section.length < length) continue;
    if (pid === 0 && section[0] === 0) {
      for (let pos = 8; pos + 4 <= length - 4; pos += 4) if (section[pos] || section[pos + 1]) { pmt = ((section[pos + 2] & 31) << 8) | section[pos + 3]; break; }
    } else if (pid === pmt && section[0] === 2) {
      let video: string | null = null, audio: string | null = null;
      for (let pos = 12 + (((section[10] & 15) << 8) | section[11]); pos + 5 <= length - 4;) {
        const type = section[pos];
        if ([0x1b, 0x24, 0x02].includes(type)) { if (video) return null; video = type === 0x1b ? 'h264' : type === 0x24 ? 'hevc' : 'mpeg2video'; }
        else if ([0x0f, 0x11].includes(type)) { if (audio) return null; audio = 'aac'; }
        else return null;
        pos += 5 + (((section[pos + 3] & 15) << 8) | section[pos + 4]);
      }
      return video ? { video, audio } : null;
    }
  }
  return null;
}

const domains = ['torbox.app', 'tb-cdn.io', 'tb-cdn.earth', 'tb-cdn.cx'];
function approved(url: URL) { return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.hostname !== 'api.torbox.app' && domains.some(domain => url.hostname.endsWith('.' + domain)); }
export class ProviderOutputError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;
  constructor(status: number, code: string, retryAfter?: number) {
    super('TorBox could not provide a verified H.264/AAC stream for this file.');
    this.status = status; this.code = code; this.retryAfter = retryAfter;
  }
}
/** Inspect bounded playlist/segment prefixes, then cancel; never relay the movie. */
export async function verifyProviderHlsOutput(url: URL, fetcher: typeof fetch) {
  const signal = AbortSignal.timeout(15_000);
  async function read(target: URL, limit: number) {
    if (!approved(target)) throw new ProviderOutputError(409, "torbox_output_unsupported");
    const response = await fetcher(target, { redirect: "manual", signal, headers: { range: `bytes=0-${limit - 1}` } });
    if (!response.ok) {
      await response.body?.cancel();
      const value = response.headers.get("retry-after");
      const seconds = value && /^\d+$/.test(value) ? Number(value) : value ? (Date.parse(value) - Date.now()) / 1000 : NaN;
      const retryAfter = Number.isFinite(seconds) ? Math.min(600, Math.max(1, Math.ceil(seconds))) : 30;
      throw new ProviderOutputError(response.status === 429 ? 429 : 503, "torbox_output_unavailable", response.status === 429 ? retryAfter : undefined);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new ProviderOutputError(503, "torbox_output_unavailable");
    const bytes = new Uint8Array(limit);
    let size = 0;
    try {
      while (size < limit) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const take = Math.min(chunk.value.length, limit - size);
        bytes.set(chunk.value.subarray(0, take), size);
        size += take;
      }
      return bytes.subarray(0, size);
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }
  const prefix = await read(url, 32 * 1024);
  const playlist = new TextDecoder().decode(prefix);
  if (!playlist.startsWith("#EXTM3U") || /#EXT-X-(?:KEY|MAP|STREAM-INF)/.test(playlist)) throw new ProviderOutputError(409, "torbox_output_unsupported");
  // Only complete lines from a truncated prefix can identify its first segment.
  const completeLines = prefix.length < 32 * 1024 ? playlist : playlist.slice(0, playlist.lastIndexOf("\n") + 1);
  const uri = completeLines.split(/\r?\n/).find(line => line.trim() && !line.startsWith("#"));
  if (!uri) throw new ProviderOutputError(503, "torbox_output_unavailable");
  let segment: URL;
  try { segment = new URL(uri.trim(), url); }
  catch { throw new ProviderOutputError(409, "torbox_output_unsupported"); }
  const output = transportStreamCodecs(await read(segment, 64 * 1024));
  if (!output || output.video !== "h264" || output.audio !== "aac") throw new ProviderOutputError(409, "torbox_output_unsupported");
  return { videoCodec: "h264" as const, audioCodec: "aac" as const };
}
