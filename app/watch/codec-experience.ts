const key = "novi-playback-codec-experience-v1";
const codecs = ["hevc", "av1", "vp9"];
const lifetime = 7 * 24 * 60 * 60_000;
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

/** Short-lived, browser-local evidence; never changes household quality settings. */
export function avoidJitteryCodec(codec: string | null | undefined, storage?: Storage, now = Date.now()) {
  if (!codec || !codecs.includes(codec)) return;
  try {
    storage ??= localStorage;
    const entries = read(storage, now);
    storage.setItem(key, JSON.stringify({ ...entries, [codec]: now + lifetime }));
  } catch { /* Private browsing/storage restrictions must not block replacement. */ }
}

export function experiencedPlaybackCodecs(available: string[], storage?: Storage, now = Date.now()) {
  try {
    const entries = read(storage ?? localStorage, now);
    return available.filter(codec => !entries[codec]);
  } catch { return available; }
}

function read(storage: Storage, now: number): Record<string, number> {
  try {
    const value = JSON.parse(storage.getItem(key) ?? "{}");
    return Object.fromEntries(codecs.filter(codec => Number.isFinite(value?.[codec]) && value[codec] > now && value[codec] <= now + lifetime).map(codec => [codec, value[codec]]));
  } catch { return {}; }
}

export type FrameSample = { position: number; decodedFrames?: number; droppedFrames?: number };
/** Compare a continuous, settled interval, excluding startup/seek frame discards. */
export function heavyFrameDrops(start: FrameSample | null, end: FrameSample) {
  if (!start || end.position - start.position < 8 || start.decodedFrames == null || start.droppedFrames == null || end.decodedFrames == null || end.droppedFrames == null) return false;
  const total = end.decodedFrames - start.decodedFrames, dropped = end.droppedFrames - start.droppedFrames;
  return total >= 120 && dropped >= 12 && dropped <= total && dropped / total >= .1;
}
