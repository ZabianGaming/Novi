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

/**
 * Wires drag-to-dismiss onto a sheet element with native listeners.
 *
 * Touch uses touch events with a non-passive `touchmove`, so the drag can call
 * preventDefault: iOS Safari otherwise claims the gesture for scrolling and
 * cancels the pointer stream (React's touch handlers are passive and cannot).
 * A drag may start on the handle/header (`[data-sheet-drag]`) or, like native
 * sheets, anywhere while the sheet is scrolled to the top and moving down. A
 * mouse drags from the handle/header only. Returns a cleanup function.
 */
export function attachSheetDrag(sheet: HTMLElement, close: () => void) {
  type Drag = { x: number; y: number; lastY: number; lastTime: number; velocity: number; dragging: boolean; zone: boolean };
  let drag: Drag | null = null;
  let closing: ReturnType<typeof setTimeout> | null = null;
  const inZone = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.("[data-sheet-drag]"));
  const begin = (x: number, y: number, time: number, target: EventTarget | null) => {
    drag = { x, y, lastY: y, lastTime: time, velocity: 0, dragging: false, zone: inZone(target) };
  };
  /** Returns true while this gesture is a sheet drag (so the caller blocks scrolling). */
  const move = (x: number, y: number, time: number) => {
    if (!drag) return false;
    const dy = y - drag.y, dx = x - drag.x;
    if (!drag.dragging) {
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return false;
      if (Math.abs(dx) > Math.abs(dy) || (!drag.zone && (dy <= 0 || sheet.scrollTop > 0))) { drag = null; return false; }
      drag.dragging = true;
      sheet.style.transition = "none";
    }
    drag.velocity = (y - drag.lastY) / Math.max(1, time - drag.lastTime);
    drag.lastY = y; drag.lastTime = time;
    sheet.style.transform = `translateY(${sheetDragOffset(dy)}px)`;
    return true;
  };
  const end = (y: number) => {
    const current = drag;
    drag = null;
    if (!current?.dragging) return;
    sheet.style.transition = "";
    if (sheetDragDismisses(y - current.y, current.velocity, sheet.offsetHeight)) {
      sheet.style.transform = "translateY(100%)";
      closing = setTimeout(close, 160);
    } else sheet.style.transform = "";
  };
  const cancel = () => { if (drag?.dragging) { sheet.style.transition = ""; sheet.style.transform = ""; } drag = null; };

  const touchStart = (event: TouchEvent) => { if (event.touches.length === 1) begin(event.touches[0].clientX, event.touches[0].clientY, event.timeStamp, event.target); else cancel(); };
  const touchMove = (event: TouchEvent) => { const touch = event.touches[0]; if (touch && move(touch.clientX, touch.clientY, event.timeStamp) && event.cancelable) event.preventDefault(); };
  const touchEnd = (event: TouchEvent) => { const touch = event.changedTouches[0]; if (touch) end(touch.clientY); else cancel(); };
  const mouseMove = (event: PointerEvent) => { if (event.pointerType === "mouse") move(event.clientX, event.clientY, event.timeStamp); };
  const mouseUp = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    window.removeEventListener("pointermove", mouseMove); window.removeEventListener("pointerup", mouseUp);
    end(event.clientY);
  };
  const mouseDown = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || event.button !== 0 || !inZone(event.target) || (event.target as Element).closest("button")) return;
    begin(event.clientX, event.clientY, event.timeStamp, event.target);
    window.addEventListener("pointermove", mouseMove); window.addEventListener("pointerup", mouseUp);
  };
  sheet.addEventListener("touchstart", touchStart, { passive: true });
  sheet.addEventListener("touchmove", touchMove, { passive: false });
  sheet.addEventListener("touchend", touchEnd);
  sheet.addEventListener("touchcancel", cancel);
  sheet.addEventListener("pointerdown", mouseDown);
  return () => {
    if (closing) clearTimeout(closing);
    sheet.removeEventListener("touchstart", touchStart); sheet.removeEventListener("touchmove", touchMove);
    sheet.removeEventListener("touchend", touchEnd); sheet.removeEventListener("touchcancel", cancel);
    sheet.removeEventListener("pointerdown", mouseDown);
    window.removeEventListener("pointermove", mouseMove); window.removeEventListener("pointerup", mouseUp);
  };
}
