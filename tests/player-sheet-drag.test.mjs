import assert from "node:assert/strict";
import test from "node:test";
import { sheetDragDismisses, sheetDragOffset } from "../app/watch/sheet-drag.ts";

test("dragging a player sheet down far enough or quickly closes it; small drags spring back", () => {
  assert.equal(sheetDragDismisses(30, 0.1, 400), false);
  assert.equal(sheetDragDismisses(100, 0.1, 400), true);   // a quarter of a 400 px sheet
  assert.equal(sheetDragDismisses(90, 0.1, 600), false);   // threshold caps at 120 px
  assert.equal(sheetDragDismisses(120, 0.1, 600), true);
  assert.equal(sheetDragDismisses(30, 0.9, 600), true);    // a quick flick
  assert.equal(sheetDragDismisses(10, 2, 600), false);     // too short to count as a flick
  assert.equal(sheetDragDismisses(-40, 1, 600), false);    // dragging up never closes
  assert.equal(sheetDragOffset(50), 50);
  assert.ok(sheetDragOffset(-100) >= -12 && sheetDragOffset(-100) < 0);
});
test("attachSheetDrag follows touch drags, blocks scrolling only while dragging, and closes past the threshold", async () => {
  const { attachSheetDrag } = await import("../app/watch/sheet-drag.ts");
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  const listeners = new Map();
  const sheet = { style: {}, offsetHeight: 400, scrollTop: 0, addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type) };
  const zone = { closest: selector => selector === "[data-sheet-drag]" ? zone : null };
  const body = { closest: () => null };
  let closed = 0, time = 0;
  const cleanup = attachSheetDrag(sheet, () => closed++);
  const fire = (type, target, y) => { const event = { target, timeStamp: (time += 40), cancelable: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, touches: type === "touchend" ? [] : [{ clientX: 100, clientY: y }], changedTouches: [{ clientX: 100, clientY: y }] }; listeners.get(type)(event); return event; };
  const drag = (target, from, to) => { fire("touchstart", target, from); const moves = []; for (let step = 1; step <= 5; step++) moves.push(fire("touchmove", target, from + (to - from) * step / 5).defaultPrevented); fire("touchend", target, to); return moves; };
  assert.deepEqual(drag(zone, 100, 130), [true, true, true, true, true]);
  assert.equal(sheet.style.transform, ""); // springs back
  drag(zone, 100, 260);
  assert.equal(sheet.style.transform, "translateY(100%)");
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(closed, 1);
  sheet.style.transform = ""; sheet.scrollTop = 40;
  assert.deepEqual(drag(body, 100, 260), [false, false, false, false, false]); // scrolled content keeps scrolling
  assert.equal(sheet.style.transform, "");
  cleanup();
  assert.equal(listeners.size, 0);
});
