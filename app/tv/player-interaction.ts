/** Remote aliases used by webOS and desktop keyboard testing. */
export function playerKey(key: string, code: number) {
  if (key === "Escape" || key === "GoBack" || key === "BrowserBack" || code === 461 || code === 27) return "back";
  if (key === "MediaPlayPause" || key === " " || code === 179 || code === 32) return "toggle";
  if (key === "MediaPlay" || code === 415) return "play";
  if (key === "MediaPause" || code === 19) return "pause";
  if (key === "MediaStop" || code === 413) return "stop";
  if (key === "MediaRewind" || code === 412) return "rewind";
  if (key === "MediaFastForward" || code === 417) return "forward";
  if (key === "Enter" || code === 13) return "ok";
  if (code >= 37 && code <= 40) return ["ArrowLeft","ArrowUp","ArrowRight","ArrowDown"][code - 37];
  return key;
}
export function remoteSeek(position: number, duration: number, direction: number, heldMs = 0) {
  if (!Number.isFinite(duration) || duration <= 0) return position;
  const step = heldMs >= 3000 ? 60 : heldMs >= 1000 ? 30 : 10;
  return Math.max(0, Math.min(duration, position + direction * step));
}
export function playerTime(value: number) {
  const total = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const seconds = String(total % 60).padStart(2, "0"), minutes = Math.floor(total / 60) % 60, hours = Math.floor(total / 3600);
  return hours ? `${hours}:${String(minutes).padStart(2,"0")}:${seconds}` : `${minutes}:${seconds}`;
}
