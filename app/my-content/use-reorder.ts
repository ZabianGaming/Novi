"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { moveBy, moveTo } from "./my-content-model";

/** Touch drags start after a short press so a quick swipe still scrolls the page. */
const PRESS_MS = 300;
const MOUSE_SLOP = 4, TOUCH_SLOP = 8;

type Drag = { id: string; pointerId: number; x: number; y: number; touch: boolean; active: boolean; timer: ReturnType<typeof setTimeout> | null };

/**
 * Reordering a grid of cards by dragging (mouse, pen or touch) or with the keyboard.
 * `order` is null outside reorder mode. Cards carry `data-reorder-id`; the grid ref
 * stops the page scrolling under a touch drag.
 */
export function useReorder(grid: RefObject<HTMLElement | null>) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [grabbed, setGrabbed] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const drag = useRef<Drag | null>(null);

  const stop = useCallback(() => {
    const current = drag.current;
    if (current?.timer) clearTimeout(current.timer);
    drag.current = null; setDragging(null);
  }, []);

  useEffect(() => {
    if (!order) return;
    function move(event: globalThis.PointerEvent) {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const distance = Math.hypot(event.clientX - current.x, event.clientY - current.y);
      if (!current.active) {
        if (current.touch) { if (distance > TOUCH_SLOP) stop(); return; }
        if (distance <= MOUSE_SLOP) return;
        current.active = true; setDragging(current.id);
      }
      event.preventDefault();
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-reorder-id]")?.dataset.reorderId;
      if (target && target !== current.id) setOrder((list) => list ? moveTo(list, current.id, target) : list);
    }
    function touchMove(event: TouchEvent) { if (drag.current?.active) event.preventDefault(); }
    const element = grid.current;
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    element?.addEventListener("touchmove", touchMove, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      element?.removeEventListener("touchmove", touchMove);
    };
  }, [order, grid, stop]);

  const begin = useCallback((ids: string[]) => { setOrder(ids); setGrabbed(null); setAnnouncement("Reordering. Drag videos, or press Space on one and use the arrow keys."); }, []);
  const end = useCallback(() => { stop(); setOrder(null); setGrabbed(null); }, [stop]);
  const remove = useCallback((id: string) => setOrder((list) => list ? list.filter((entry) => entry !== id) : list), []);

  function pointerDown(id: string, event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    stop();
    const touch = event.pointerType !== "mouse";
    const current: Drag = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, touch, active: false, timer: null };
    if (touch) current.timer = setTimeout(() => { if (drag.current === current) { current.active = true; setDragging(id); navigator.vibrate?.(10); } }, PRESS_MS);
    drag.current = current;
  }

  function keyDown(id: string, title: string, event: KeyboardEvent<HTMLDivElement>) {
    if (!order) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      const next = grabbed === id ? null : id;
      setGrabbed(next);
      setAnnouncement(next ? `Picked up ${title}. Position ${order.indexOf(id) + 1} of ${order.length}.` : `Dropped ${title} at position ${order.indexOf(id) + 1} of ${order.length}.`);
      return;
    }
    if (event.key === "Escape" && grabbed) { event.preventDefault(); setGrabbed(null); return; }
    if (grabbed !== id) return;
    const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = moveBy(order, id, step);
    setOrder(next);
    setAnnouncement(`${title}: position ${next.indexOf(id) + 1} of ${next.length}.`);
    // The card re-renders in its new place; keep focus on it.
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-reorder-id="${CSS.escape(id)}"] [role="button"]`)?.focus());
  }

  return { order, dragging, grabbed, announcement, begin, end, remove, pointerDown, keyDown };
}
