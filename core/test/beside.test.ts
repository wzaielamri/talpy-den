// A chat window beside the dashboard (core/src/app/beside.ts), as the Plasma widget puts its chat windows beside its
// popup (main.qml paneGeometry): the widget's cases, on BESIDE_JS, the text KWin's script runs too.

import assert from "node:assert/strict";
import { test } from "node:test";
import { BESIDE_GAP, BESIDE_JS, besideRect, type Rect } from "../src/app/beside";

const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const AREA = at(0, 0, 1920, 1036); // (a screen's work area, a panel at its bottom)
const WANT = { width: 760, minWidth: 280, minHeight: 240 };

test("beside the dashboard on the side with more room, as tall as it, kept on its screen", () => {
  assert.equal(BESIDE_GAP, 8);
  // room on the right
  assert.deepEqual(besideRect(at(100, 100, 440, 780), AREA, WANT), at(548, 100, 760, 780));
  // room on the left
  assert.deepEqual(besideRect(at(1400, 100, 440, 780), AREA, WANT), at(632, 100, 760, 780));
  // more room on the right, though not enough for the width wanted: as wide as there's room
  assert.deepEqual(besideRect(at(600, 50, 440, 780), at(0, 0, 1700, 900), WANT), at(1048, 50, 652, 780));
  // too narrow for the wanted width on either side: the wider side, as wide as it is
  assert.deepEqual(besideRect(at(600, 50, 440, 780), at(0, 0, 1600, 900), WANT), at(0, 50, 592, 780));
  // a wide dashboard, less than two thirds of the width wanted on either side: the width wanted, over its edge on the
  // side with more room (not a 352-px strip)
  assert.deepEqual(besideRect(at(360, 87, 1200, 860), AREA, WANT), at(1160, 87, 760, 860));
  assert.deepEqual(besideRect(at(300, 87, 1200, 860), AREA, WANT), at(1160, 87, 760, 860));
  assert.deepEqual(besideRect(at(420, 87, 1200, 860), AREA, WANT), at(0, 87, 760, 860));
  // two thirds of it or more: as wide as that side's room
  assert.deepEqual(besideRect(at(100, 87, 1300, 860), AREA, WANT), at(1408, 87, 512, 860));
  // too narrow even for its smallest width: kept on the screen, over the dashboard's edge
  assert.deepEqual(besideRect(at(600, 50, 440, 780), at(0, 0, 1600, 900), { ...WANT, minWidth: 600 }), at(0, 50, 600, 780));
  // a bottom panel (the dashboard in the lower half of its screen): the bottoms lined up
  assert.deepEqual(besideRect(at(1400, 600, 440, 420), AREA, { ...WANT, minHeight: 600 }), at(632, 420, 760, 600));
  // in the upper half: the tops lined up; never shorter than its smallest height, nor taller than the screen
  assert.deepEqual(besideRect(at(100, 100, 440, 200), AREA, WANT), at(548, 100, 760, 240));
  assert.deepEqual(besideRect(at(100, 0, 440, 1200), AREA, WANT), at(548, 0, 760, 1036));
  // a dashboard partly off its screen: the window on it
  assert.deepEqual(besideRect(at(100, -50, 440, 780), AREA, WANT), at(548, 0, 760, 780));
  // the second screen (its own coordinates)
  assert.deepEqual(besideRect(at(2000, 50, 440, 780), at(1920, 0, 2560, 1396), WANT), at(2448, 50, 760, 780));
  // whole pixels, from a fractional frame (KWin's, scaled)
  assert.deepEqual(besideRect(at(100.5, 100.25, 440.5, 780.6), AREA, WANT), at(549, 100, 760, 781));
});

test("BESIDE_JS is plain ES2017 with no import, for KWin's script", () => {
  assert.doesNotMatch(BESIDE_JS, /\bimport\b|\brequire\(|=>|`/);
  assert.match(BESIDE_JS, /^function beside\(anchor, area, want, gap\) \{/);
});
