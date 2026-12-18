/**
 * Where an MP4 keeps its index (`moov`). Chrome and Edge fetch an index stored
 * after the media data (`mdat`) with one ranged request, but Firefox reads the
 * file from the start until it reaches it, which takes minutes for a large file.
 * Novi checks the layout only for Firefox sessions.
 */
export type Mp4Layout = "index-first" | "index-last" | "unknown";

const PROBE_BYTES = 65_536;

/** Reads top-level box headers from the start of a file; never needs the whole box. */
export function parseMp4Layout(bytes: Uint8Array): Mp4Layout {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset + 8 <= bytes.byteLength) {
    let size = view.getUint32(offset);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (offset === 0 && type !== "ftyp") return "unknown";
    if (type === "moov" || type === "moof") return "index-first";
    if (type === "mdat") return "index-last";
    if (size === 1) {
      if (offset + 16 > bytes.byteLength) return "unknown";
      const large = view.getBigUint64(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return "unknown";
      size = Number(large);
    }
    // Size 0 runs to the end of the file, and anything under a header is malformed.
    if (size < 8) return "unknown";
    offset += size;
  }
  return "unknown";
}

/** True for Gecko-based Firefox (desktop and Android); Firefox on iOS uses WebKit and is excluded. */
export function isFirefoxBrowser(userAgent: string | null | undefined, deviceName?: string | null) {
  if (userAgent) return /\bFirefox\/\d/.test(userAgent) && !/\bSeamonkey\//i.test(userAgent);
  return /^Firefox\b/.test(deviceName ?? "");
}

export function isMp4Name(name: string | null | undefined) {
  return /\.(?:mp4|m4v)$/i.test((name ?? "").trim());
}

const layouts = new Map<string, Mp4Layout>();
const LAYOUT_CACHE_LIMIT = 200;

/**
 * Fetches the first 64 KB of the file (one request) and reports its layout.
 * Results are kept in this isolate's memory, so replaying a file usually skips
 * the request. Never throws: any failure is "unknown", and playback proceeds as before.
 */
export async function probeMp4Layout(cacheKey: string, url: URL | string, options: { send?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Mp4Layout> {
  const known = layouts.get(cacheKey);
  if (known) return known;
  const { send = fetch, timeoutMs = 5_000 } = options;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout.signal]) : timeout.signal;
  const read = async (): Promise<Mp4Layout> => {
    const response = await send(url, { headers: { range: `bytes=0-${PROBE_BYTES - 1}` }, redirect: "error", signal });
    if (!response.ok || !response.body) { await response.body?.cancel().catch(() => undefined); return "unknown"; }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = []; let received = 0;
    // A server that ignores the range sends the whole file; stop after the prefix.
    while (received < PROBE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); received += value.byteLength;
    }
    await reader.cancel().catch(() => undefined);
    const bytes = new Uint8Array(Math.min(received, PROBE_BYTES)); let offset = 0;
    for (const chunk of chunks) { const part = chunk.subarray(0, bytes.byteLength - offset); bytes.set(part, offset); offset += part.byteLength; if (offset >= bytes.byteLength) break; }
    return parseMp4Layout(bytes);
  };
  // The timeout also bounds a reader that ignores the abort signal.
  const aborted = new Promise<Mp4Layout>(resolve => { if (signal.aborted) resolve("unknown"); else signal.addEventListener("abort", () => resolve("unknown"), { once: true }); });
  let layout: Mp4Layout;
  try { layout = await Promise.race([read(), aborted]); } catch { return "unknown"; } finally { clearTimeout(timer); timeout.abort(); }
  // Only definite answers are remembered; a failed probe is retried next time.
  if (layout !== "unknown") {
    if (layouts.size >= LAYOUT_CACHE_LIMIT) layouts.delete(layouts.keys().next().value!);
    layouts.set(cacheKey, layout);
  }
  return layout;
}

/** Tests only. */
export function clearMp4LayoutCache() { layouts.clear(); }
