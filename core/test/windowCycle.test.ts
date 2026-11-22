// Ctrl+Tab in a Talpy Chat window (core/src/app/windowCycle.ts nextWindow), as Plasma's main.qml nextPaneWindow has
// it: the other chat windows, the one in front before this one first, as Alt+Tab goes; pressed again within 1.5 s, on
// through the same list, round; Ctrl+Shift+Tab the other way. The app's chat windows (app/src/main/chats.ts) bring up
// the one it names.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CYCLE_MS, nextWindow, type WindowCycle } from "../src/app/windowCycle";

// Chat windows by name, each with when it last came in front (the order they did: a larger one later)
function windows(inFront: Record<string, number>) {
  const open = Object.keys(inFront);
  let cycle: WindowCycle<string> | undefined;
  // a press in from at now: the window brought up (undefined: none), the list kept for the next press
  const press = (from: string, now: number, back = false) => {
    const next = nextWindow(open, from, back, now, (w) => inFront[w], cycle);
    cycle = next.cycle;
    if (next.to) inFront[next.to] = Math.max(...Object.values(inFront)) + 1; // (it comes in front)
    return next.to;
  };
  return { open, press };
}

test("Ctrl+Tab: the one in front before this one, and on through the same list while it's pressed again", () => {
  const w = windows({ one: 1, two: 2, three: 3 });
  assert.equal(w.press("three", 10_000), "two", "the one in front before this one");
  assert.equal(w.press("two", 10_500), "one", "again within 1.5 s: on through the same list");
  assert.equal(w.press("one", 11_000), "three", "round");
  assert.equal(w.press("three", 11_000 + CYCLE_MS + 1), "one", "a while later, a list anew: the one in front before this one");
});

test("Ctrl+Shift+Tab: the other way, the one in front longest ago first", () => {
  const w = windows({ one: 1, two: 2, three: 3 });
  assert.equal(w.press("three", 10_000, true), "one");
  assert.equal(w.press("one", 10_500, true), "two", "on through the same list, the other way");
});

test("a closed window is out of the list; fewer than two: nothing to bring up", () => {
  const w = windows({ one: 1, two: 2, three: 3 });
  assert.equal(w.press("three", 10_000), "two");
  w.open.splice(w.open.indexOf("one"), 1); // (closed meanwhile)
  assert.equal(w.press("two", 10_500), "three", "on through the same list, without it");
  w.open.splice(w.open.indexOf("three"), 1);
  assert.equal(w.press("two", 11_000), undefined);
  assert.equal(windows({ lone: 1 }).press("lone", 10_000), undefined);
});

test("a press from a window the list doesn't have starts a list anew", () => {
  const inFront: Record<string, number> = { one: 1, two: 2 };
  const w = windows(inFront);
  assert.equal(w.press("two", 10_000), "one");
  w.open.push("three"); // (opened since, and in front now: not in the list)
  inFront.three = 4;
  assert.equal(w.press("three", 10_200), "one", "this one first, then the one in front last before it");
});
