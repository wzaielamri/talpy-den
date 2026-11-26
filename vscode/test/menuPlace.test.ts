// Where a context menu opens at a point, at a row or under a button (webview/util/menuPlace.ts), by VS Code 1.147's
// rule (contextview's `noe`, `U2e` and `kEt` in the installed workbench bundle): after the anchor (below, to the right)
// when it fits; else before it (above, to the left); else against the far edge of the window. A point is an anchor
// 1 px wide and 2 px high; under a button the menu's end is at the button's end where it fits.

import assert from "node:assert/strict";
import { test } from "node:test";
import { menuRoom, placeAtElement, placeAtPoint, placeUnder } from "../webview/util/menuPlace";

const win = { width: 1000, height: 800 };
const menu = { width: 200, height: 300 };

test("in the middle it opens below and to the right of the pointer, its top 2 px under it", () => {
  assert.deepEqual(placeAtPoint({ x: 300, y: 200 }, menu, win), { left: 300, top: 202 });
});

test("near the bottom it opens above the pointer, near the right to its left (after the anchor's 1 px), near both above and to the left", () => {
  assert.deepEqual(placeAtPoint({ x: 300, y: 700 }, menu, win), { left: 300, top: 400 });
  assert.deepEqual(placeAtPoint({ x: 900, y: 200 }, menu, win), { left: 701, top: 202 });
  assert.deepEqual(placeAtPoint({ x: 900, y: 700 }, menu, win), { left: 701, top: 400 });
});

test("it fits exactly at the edge, and overlaps when neither side has room", () => {
  assert.deepEqual(placeAtPoint({ x: 800, y: 498 }, menu, win), { left: 800, top: 500 });
  // (over the pointer, pushed in: beside the anchor instead, after its 1 px, else before it)
  assert.deepEqual(placeAtPoint({ x: 100, y: 100 }, menu, { width: 1000, height: 350 }), { left: 101, top: 50 });
  assert.deepEqual(placeAtPoint({ x: 100, y: 200 }, { width: 150, height: 300 }, { width: 200, height: 350 }), { left: 50, top: 50 });
  assert.deepEqual(placeAtPoint({ x: 100, y: 100 }, { width: 100, height: 500 }, { width: 1000, height: 400 }), { left: 101, top: 0 });
});

// Under a button (the toolbar's …, a row's ⋯): VS Code's anchorAlignment RIGHT, its end at the button's end, touching the
// button's bottom; above it where it doesn't fit below; where its end can't be at the button's, its start at the
// button's start when the room left of the button's end is under half the menu, else at the window's left
test("under a button it opens touching it, its end at the button's end; above it where it doesn't fit below", () => {
  const button = { left: 900, top: 100, width: 22, height: 22 };
  assert.deepEqual(placeUnder(button, menu, win), { left: 722, top: 122 });
  assert.deepEqual(placeUnder({ ...button, top: 600 }, menu, win), { left: 722, top: 300 });
  assert.deepEqual(placeUnder({ ...button, left: 50 }, menu, win), { left: 50, top: 122 }, "no room left of its end: from its start");
  assert.deepEqual(placeUnder({ ...button, left: 150 }, menu, win), { left: 0, top: 122 }, "room for half of it: at the window's left");
  // too tall for either side: pushed in from the window's bottom, beside the button (its end at the button's start) where
  // that fits
  assert.deepEqual(placeUnder({ ...button, top: 200 }, menu, { width: 1000, height: 350 }), { left: 700, top: 50 });
});

test("a menu is at most the window's height less 35 px (VS Code's Menu), at least 10", () => {
  assert.equal(menuRoom(800), 765);
  assert.equal(menuRoom(30), 10);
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
  // (a point is an element 1 x 2 px: as placeAtPoint)
  assert.deepEqual(placeAtElement({ left: 300, top: 700, width: 1, height: 2 }, menu, win), placeAtPoint({ x: 300, y: 700 }, menu, win));
});
