/** Resolve a surface click before changing playback, so a double click only
 * toggles fullscreen. Ordinary control buttons still respond immediately. */
export function createPlayerClickActions(single: () => void, double: () => void, delay = 400, touchSingle: () => void = single) {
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
