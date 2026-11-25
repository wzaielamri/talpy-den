// Where a context menu opens at a point (webview/util/menuPlace.ts), by VS Code 1.147's rule (contextview's `noe` and
// `U2e` in the installed workbench bundle): after the point (below, to the right) when it fits; else before it (above,
// to the left); else against the far edge of the window.

import assert from "node:assert/strict";
import { test } from "node:test";
import { placeAtElement, placeAtPoint } from "../webview/util/menuPlace";

const win = { width: 1000, height: 800 };
const menu = { width: 200, height: 300 };

test("in the middle it opens below and to the right of the pointer", () => {
  assert.deepEqual(placeAtPoint({ x: 300, y: 200 }, menu, win), { left: 300, top: 200 });
});

test("near the bottom it opens above the pointer, near the right to its left, near both above and to the left", () => {
  assert.deepEqual(placeAtPoint({ x: 300, y: 700 }, menu, win), { left: 300, top: 400 });
  assert.deepEqual(placeAtPoint({ x: 900, y: 200 }, menu, win), { left: 700, top: 200 });
  assert.deepEqual(placeAtPoint({ x: 900, y: 700 }, menu, win), { left: 700, top: 400 });
});

test("it fits exactly at the edge, and overlaps when neither side has room", () => {
  assert.deepEqual(placeAtPoint({ x: 800, y: 500 }, menu, win), { left: 800, top: 500 });
  assert.deepEqual(placeAtPoint({ x: 100, y: 100 }, menu, { width: 1000, height: 350 }), { left: 100, top: 50 });
  assert.deepEqual(placeAtPoint({ x: 100, y: 200 }, { width: 150, height: 300 }, { width: 200, height: 350 }), { left: 50, top: 50 });
  assert.deepEqual(placeAtPoint({ x: 100, y: 100 }, { width: 100, height: 500 }, { width: 1000, height: 400 }), { left: 100, top: 0 });
});

// At a row (Shift+F10, the ContextMenu key: VS Code's lists anchor at the focused row): below it, its left at the row's;
// with no room below, above the row (not over it); a menu wider than the room right of the row's left: its right at
// the row's right; pushed in over the row: after the row's right edge where that fits
test("at a row it opens below it at its left, else above it, else its right at the row's right", () => {
  const row = { left: 100, top: 200, width: 600, height: 40 };
  assert.deepEqual(placeAtElement(row, menu, win), { left: 100, top: 240 });
  assert.deepEqual(placeAtElement({ ...row, top: 600 }, menu, win), { left: 100, top: 300 });
  assert.deepEqual(placeAtElement({ ...row, left: 850, width: 120 }, menu, win), { left: 770, top: 240 });
  assert.deepEqual(placeAtElement({ left: 10, top: 100, width: 100, height: 200 }, menu, { width: 1000, height: 350 }), { left: 110, top: 50 });
  // (a point is an element of no size: as placeAtPoint)
  assert.deepEqual(placeAtElement({ left: 300, top: 700, width: 0, height: 0 }, menu, win), placeAtPoint({ x: 300, y: 700 }, menu, win));
});
