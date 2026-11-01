export type Direction = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
export type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };

/** Do not let content hidden behind a fixed header compete with navigation. */
export function belowHeader(box: Box, headerBottom: number): Box {
  const top = Math.max(box.top, headerBottom);
  return { ...box, top, height: Math.max(0, box.bottom - top) };
}

/** Rank directional targets by edge distance, favoring the same row/column. */
export function nextSpatialTarget<T>(origin: Box, candidates: { target: T; box: Box }[], direction: Direction): T | null {
  const horizontal = direction === "ArrowLeft" || direction === "ArrowRight";
  const forward = direction === "ArrowRight" || direction === "ArrowDown" ? 1 : -1;
  const center = (box: Box, x: boolean) => x ? (box.left + box.right) / 2 : (box.top + box.bottom) / 2;
  let best: T | null = null, score = Infinity;
  for (const candidate of candidates) {
    const box = candidate.box;
    if ((center(box, horizontal) - center(origin, horizontal)) * forward <= 2) continue;
    const crossGap = horizontal ? Math.max(0, box.top - origin.bottom, origin.top - box.bottom) : Math.max(0, box.left - origin.right, origin.left - box.right);
    const gap = horizontal ? forward > 0 ? box.left - origin.right : origin.left - box.right : forward > 0 ? box.top - origin.bottom : origin.top - box.bottom;
    const value = Math.max(0, gap) + crossGap * 3 + Math.abs(center(box, !horizontal) - center(origin, !horizontal)) * .2 + (crossGap > 0 ? 200 : 0);
    if (value < score) { score = value; best = candidate.target; }
  }
  return best;
}

export type DisplayMode = "auto" | "tv" | "standard";
export const displayModeKey = "novi-display-mode-v1";
export const displayModeEvent = "novi-display-mode-change";
export const tvUserAgentPattern = /web[o0]s|netcast|smart[- ]?tv|hbbtv|tizen|viera|bravia/i;
export function displayMode(value: unknown): DisplayMode { return value === "tv" || value === "standard" ? value : "auto"; }
export function isTvBrowser(userAgent: string, mode: DisplayMode = "auto") {
  return mode === "tv" || mode === "auto" && tvUserAgentPattern.test(userAgent);
}
export function remoteKey(key: string, code: number) {
  const legacy = ({ Left: "ArrowLeft", Right: "ArrowRight", Up: "ArrowUp", Down: "ArrowDown", Return: "Enter", Select: "Enter", Back: "TVBack", BrowserBack: "TVBack", GoBack: "TVBack" } as Record<string, string>)[key];
  if (legacy) return legacy;
  if (key && key !== "Unidentified") return key;
  return ({ 13: "Enter", 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown", 461: "TVBack" } as Record<number, string>)[code] || key;
}
