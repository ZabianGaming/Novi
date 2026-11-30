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