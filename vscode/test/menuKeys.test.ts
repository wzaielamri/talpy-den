// The keys of VS Code's context menu (webview/util/menuKeys.ts), as its ActionBar takes them (read from the installed
// VS Code 1.147 workbench bundle): ↑ ↓ move round the items and wrap, Home and End (and on Linux PageUp and PageDown) go to
// the ends, Enter and Space run the one that has the keyboard, Escape closes, Tab does nothing (held); along a palette
// row ← → move and wrap.

import assert from "node:assert/strict";
import { test } from "node:test";
import { menuHolds, menuStep, paletteStep } from "../webview/util/menuKeys";

test("↑ ↓ wrap, Home End PageUp PageDown go to the ends, Enter and Space run, Escape closes, Tab does nothing", () => {
  assert.equal(menuStep(4, 0, "ArrowDown"), 1);
  assert.equal(menuStep(4, 3, "ArrowDown"), 0);
  assert.equal(menuStep(4, 0, "ArrowUp"), 3);
  assert.equal(menuStep(4, 2, "ArrowUp"), 1);
  assert.equal(menuStep(4, -1, "ArrowDown"), 0, "nothing has the keyboard: ↓ goes to the first");
  assert.equal(menuStep(4, -1, "ArrowUp"), 3, "…and ↑ to the last");
  assert.equal(menuStep(4, 2, "Home"), 0);
  assert.equal(menuStep(4, 1, "End"), 3);
  assert.equal(menuStep(4, 1, "Enter"), "run");
  assert.equal(menuStep(4, 1, " "), "run");
  assert.equal(menuStep(4, -1, "Enter"), null, "nothing to run");
  assert.equal(menuStep(4, 1, "Escape"), "close");
  assert.equal(menuStep(4, 1, "Tab"), null, "Tab: held, nothing changes (VS Code's Menu stops it)");
  assert.equal(menuStep(4, 1, "PageDown"), 3);
  assert.equal(menuStep(4, 2, "PageUp"), 0);
  assert.equal(menuStep(4, -1, "PageDown"), 3);
  assert.equal(menuStep(0, -1, "Escape"), "close");
  assert.equal(menuStep(0, -1, "ArrowDown"), null, "no items: nowhere to go");
  assert.equal(menuStep(4, 1, "a"), null);
});

test("← → move along a palette row and wrap", () => {
  assert.equal(paletteStep(5, 0, "ArrowRight"), 1);
  assert.equal(paletteStep(5, 4, "ArrowRight"), 0);
  assert.equal(paletteStep(5, 0, "ArrowLeft"), 4);
  assert.equal(paletteStep(5, 3, "ArrowLeft"), 2);
  assert.equal(paletteStep(5, 3, "Home"), 0);
  assert.equal(paletteStep(5, 1, "End"), 4);
  assert.equal(paletteStep(5, 1, "ArrowDown"), null);
  assert.equal(paletteStep(0, -1, "ArrowRight"), null);
});

test("a menu holds ↑ ↓ Home End PageUp PageDown Enter Space Escape Tab, though no item has the keyboard", () => {
  for (const k of ["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Enter", " ", "Escape", "Tab"]) assert.equal(menuHolds(k), true, k);
  for (const k of ["a", "ArrowLeft", "F5", "p"]) assert.equal(menuHolds(k), false, k);
  assert.equal(menuStep(4, -1, "Enter"), null);
});
