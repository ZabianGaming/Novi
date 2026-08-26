export function trickplayVtt({ durationSeconds, intervalSeconds = 10, tileWidth, tileHeight, columns, rows, imagePrefix = "tile" }) {
  const cues = ["WEBVTT", ""]; const count = Math.ceil(durationSeconds / intervalSeconds); const perImage = columns * rows;
  for (let index = 0; index < count; index += 1) { const start = index * intervalSeconds; const end = Math.min(durationSeconds, start + intervalSeconds); const tile = index % perImage; const x = tile % columns * tileWidth; const y = Math.floor(tile / columns) * tileHeight; cues.push(`${clock(start)} --> ${clock(end)}`, `${imagePrefix}-${String(Math.floor(index / perImage)).padStart(4, "0")}.jpg#xywh=${x},${y},${tileWidth},${tileHeight}`, ""); }
  return cues.join("\n");
}
function clock(seconds) { const milliseconds = Math.round(seconds * 1000); const hours = Math.floor(milliseconds / 3_600_000); const minutes = Math.floor(milliseconds % 3_600_000 / 60_000); const secs = Math.floor(milliseconds % 60_000 / 1000); const ms = milliseconds % 1000; return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`; }
