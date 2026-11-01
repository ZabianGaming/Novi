import type { Box, Direction } from "./navigation.ts";
export function nextGridTarget<T>(origin: T, items: Array<{target:T;box:Box}>, direction: Direction): T | null | undefined {
  const current = items.find(item => item.target === origin); if (!current) return undefined;
  const rows: typeof items[] = [];
  for (const item of items) {
    const row = rows.find(row => Math.abs(row[0].box.top - item.box.top) < 4);
    if (row) row.push(item); else rows.push([item]);
  }
  const rowIndex = rows.findIndex(row => row.includes(current)), row = rows[rowIndex], column = row.indexOf(current);
  if (direction === 'ArrowLeft' || direction === 'ArrowRight') return row[column + (direction === 'ArrowRight' ? 1 : -1)]?.target ?? null;
  const next = rows[rowIndex + (direction === 'ArrowDown' ? 1 : -1)];
  return next ? next[Math.min(column,next.length - 1)].target : undefined;
}
