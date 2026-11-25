// Where a context menu opens at a point (webview/util/menuPlace.ts), by VS Code 1.147's rule (contextview's `noe` and
// `U2e` in the installed workbench bundle): after the point (below, to the right) when it fits; else before it (above,
// to the left); else against the far edge of the window.

import assert from "node:assert/strict";
import { test } from "node:test";
import { placeAtPoint } from "../webview/util/menuPlace";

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
