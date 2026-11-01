import type { Direction } from "./navigation.ts";

export type RegionItem<T> = { target: T; region: string | null; key: string };
export type RegionMemory = Map<string, { key: string; index: number }>;

/** Named horizontal rows have fixed neighbors, independent of enlarged artwork. */
export function nextRegionTarget<T>(origin: T, items: RegionItem<T>[], memory: RegionMemory, direction: Direction): T | null | undefined {
  const current = items.find(item => item.target === origin);
  if (!current?.region) return undefined; // Unconverted controls retain spatial navigation.
  const row = items.filter(item => item.region === current.region);
  const index = row.findIndex(item => item.target === origin);
  memory.set(current.region, { key: current.key, index });
  if (direction === "ArrowLeft" || direction === "ArrowRight") return row[index + (direction === "ArrowRight" ? 1 : -1)]?.target ?? null;
  const down = direction === "ArrowDown";
  const boundary = items.indexOf(down ? row[row.length - 1] : row[0]);
  const adjacent = items[boundary + (down ? 1 : -1)]?.region;
  if (!adjacent) return undefined; // Never skip an intervening unconverted form/grid.
  const next = items.filter(item => item.region === adjacent), saved = memory.get(adjacent);
  return (next.find(item => item.key === saved?.key) || next[Math.min(saved?.index ?? 0, next.length - 1)])?.target ?? null;
}
