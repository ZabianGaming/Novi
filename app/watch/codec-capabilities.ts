const samples: Record<string, string> = {
  hevc: 'video/mp4; codecs="hvc1.1.6.L120.B0"',
  av1: 'video/mp4; codecs="av01.0.08M.08"',
};
const caches = new WeakMap<Pick<MediaCapabilities, "decodingInfo">, Map<string, { expires: number; value: Promise<string[]> }>>();

/** Windows Chromium has repeatedly advertised smooth HEVC while dropping frames.
 * Keep that format out of browser playback; downloads use a separate codec gate. */
export function browserPlaybackCodecs(codecs: string[], userAgent: string) {
  return /Windows NT/i.test(userAgent) && /\b(?:Chrome|Chromium|Edg|OPR)\//i.test(userAgent)
    ? codecs.filter(codec => codec !== "hevc") : codecs;
}

/** A bounded capability estimate, not a probe of the selected media file. */
export function smoothPlaybackCodecs(codecs: string[], capabilities?: Pick<MediaCapabilities, "decodingInfo">, timeoutMs = 500) {
  if (!capabilities?.decodingInfo) return Promise.resolve(codecs);
  const cache = caches.get(capabilities) ?? new Map<string, { expires: number; value: Promise<string[]> }>();
  caches.set(capabilities, cache);
  const key = JSON.stringify(codecs), previous = cache.get(key);
  if (previous && previous.expires > Date.now()) return previous.value;
  const value = Promise.all(codecs.map(async codec => {
    if (!samples[codec]) return codec;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const info = await Promise.race([
        capabilities.decodingInfo({ type: "file", video: { contentType: samples[codec], width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30 } }),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); }),
      ]);
      return info && (!info.supported || !info.smooth) ? null : codec;
    } catch { return codec; /* API errors/absence are not evidence of incompatibility. */ }
    finally { if (timer) clearTimeout(timer); }
  })).then(values => values.filter((codec): codec is string => codec !== null));
  if (cache.size >= 8) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Date.now() + 5 * 60_000, value });
  return value;
}
