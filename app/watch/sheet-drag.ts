/**
 * Drag-to-dismiss for the player's bottom sheets. A downward drag closes the
 * sheet when it travels far enough (a quarter of the sheet, at most 120 px) or
 * is flicked down quickly; anything less springs back.
 */
export function sheetDragDismisses(distance: number, velocity: number, sheetHeight: number) {
  if (!Number.isFinite(distance) || distance <= 0) return false;
  const threshold = Math.min(120, Math.max(60, sheetHeight * 0.25));
  return distance >= threshold || (velocity >= 0.6 && distance >= 24);
}

/** Downward offset to apply while dragging; upward drags resist instead of lifting the sheet. */
export function sheetDragOffset(delta: number) {
  return delta >= 0 ? delta : -Math.min(12, Math.sqrt(-delta) * 2);
}
