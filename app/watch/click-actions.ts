/** Resolve a surface click before changing playback, so a double click only
 * toggles fullscreen. Ordinary control buttons still respond immediately. */
export function createPlayerClickActions(single: () => void, double: () => void, delay = 300, touchSingle: () => void = single) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  return {
    click(detail: number, pointerType = "mouse") { cancel(); if (pointerType !== "mouse") { touchSingle(); return; } if (detail > 1) return; if (detail === 0) { single(); return; } timer = setTimeout(() => { timer = null; single(); }, delay); },
    doubleClick(pointerType = "mouse") { cancel(); if (pointerType === "mouse") double(); },
    cancel,
  };
}

export function skippedPosition(position: number, seconds: number, duration: number) {
  return Math.max(0, Math.min(Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER, position + seconds));
}

/**
 * Touch taps on the video surface: a single tap toggles the controls (after a
 * short wait), a double tap on the left or right half skips 15 seconds, and
 * further taps on the same side during the burst keep skipping.
 */
export function createTouchTapSeek(options: {
  toggle: () => void; skip: (seconds: number) => void; indicate: (side: -1 | 1, seconds: number) => void;
  step?: number; delay?: number; burstMs?: number; now?: () => number;
  schedule?: (callback: () => void, delay: number) => unknown; cancel?: (handle: unknown) => void;
}) {
  const step = options.step ?? 15, delay = options.delay ?? 280, burstMs = options.burstMs ?? 700;
  const now = options.now ?? (() => Date.now());
  const schedule = options.schedule ?? ((callback, wait) => setTimeout(callback, wait));
  const cancelTimer = options.cancel ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let pending: { at: number; side: -1 | 1; timer: unknown } | null = null;
  let burst: { at: number; side: -1 | 1; total: number } | null = null;
  const seek = (side: -1 | 1, at: number) => {
    const total = (burst && burst.side === side ? burst.total : 0) + step;
    burst = { at, side, total };
    options.skip(side * step);
    options.indicate(side, total);
  };
  return {
    tap(side: -1 | 1) {
      const at = now();
      if (burst && burst.side === side && at - burst.at <= burstMs) { seek(side, at); return; }
      burst = null;
      if (pending && pending.side === side && at - pending.at <= delay) { cancelTimer(pending.timer); pending = null; seek(side, at); return; }
      if (pending) cancelTimer(pending.timer);
      const entry = { at, side, timer: null as unknown };
      entry.timer = schedule(() => { if (pending === entry) { pending = null; options.toggle(); } }, delay);
      pending = entry;
    },
    cancel() { if (pending) cancelTimer(pending.timer); pending = null; burst = null; },
  };
}
