// The dashboard's window's layout (webview/area/layout.ts), and what the page keeps of the session for its chat area
// (webview/area/areaStore.ts), under node. Task 19b: the dashboard beside the area kept inside the window; a switch of
// view never changes the dashboard's width while the window's resize is on its way (the window takes the view's size
// after the page shows it); the newest state never held, a live message before the first state kept.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AreaState, EMPTY_AREA } from "../../core/src/shared/area";
import type { ViewState } from "../../core/src/shared/types";
import { gotNewestLive, gotNewestState, newestState } from "../webview/area/areaStore";
import { areaSizeIn, dashWidthIn, drawnWidth, viewLayout } from "../webview/area/layout";

const area = (view: AreaState["view"], dashWidth = 440): AreaState => ({ ...EMPTY_AREA, view, dashWidth });

test("at rest the dashboard beside the area is as wide as its sash left it, kept inside the window", () => {
  assert.equal(dashWidthIn(area("both"), 1200), 440);
  assert.equal(dashWidthIn(area("both", 1000), 1200), 920, "the area a tile wide at least (280)");
  assert.equal(dashWidthIn(area("both"), 300), 170, "the dashboard no narrower than VS Code's side bar can be (170)");
  assert.deepEqual(viewLayout(area("both"), 1200, null), { dashWidth: 440, held: false });
  assert.deepEqual(viewLayout(area("both"), 440, null), { dashWidth: 170, held: false }, "a window too small for both: as VS Code's grid, at rest");
  assert.deepEqual(viewLayout(area("dashboard"), 440, null), { dashWidth: 170, held: false }, "(alone, --dash-w isn't used)");
});

// The window's width frame by frame through a switch, the page laid out each time as main.tsx lays it out: the
// switch begins in the window the view had (its drawn width taken then), and ends once the window has the new size
function through(from: AreaState, to: AreaState, before: number, after: number, column: number): { width: number; dashWidth: number; held: boolean }[] {
  const switching = { from: from.view, drawn: drawnWidth(from, from.view, before, column) };
  const frames = [before, before, Math.round((before + after) / 2)].map((width) => ({ width, ...viewLayout(to, width, switching) }));
  return [...frames, { width: after, ...viewLayout(to, after, null) }];
}

// The dashboard's width as drawn in a frame: its column's beside the area or held, else the window's
const dashboardIn = (f: { width: number; dashWidth: number; held: boolean }, view: AreaState["view"]) =>
  view === "both" || f.held ? f.dashWidth : f.width;

test("a switch never changes the dashboard's width: the window's resize shows or hides the area", () => {
  // the dashboard alone (440) to both (1200 × 860 the first time): never squeezed into the 440 window beside the area
  // (170 and 270 before), the window growing shows the area
  const toBoth = through(area("dashboard"), area("both"), 440, 1200, 0);
  assert.deepEqual(toBoth.map((f) => dashboardIn(f, "both")), [440, 440, 440, 440]);
  // both (1200) to the area alone: the area takes the window as it is
  assert.deepEqual(through(area("both"), area("area"), 1200, 1200, 440).map((f) => f.held), [false, false, false, false]);
  // the area alone (1200) to the dashboard alone (440): never stretched over the 1200 window, held as wide as it is
  // beside the area till the window has shrunk to it
  const toDashboard = through(area("area"), area("dashboard"), 1200, 440, 0);
  assert.deepEqual(toDashboard.map((f) => dashboardIn(f, "dashboard")), [440, 440, 440, 440]);
  assert.deepEqual(toDashboard.map((f) => f.held), [true, true, true, false]);
  // from both, as it was drawn there (the window had squeezed it: 300), till the window takes the dashboard's size
  assert.deepEqual(through(area("both"), area("dashboard"), 600, 300, 300).map((f) => dashboardIn(f, "dashboard")), [300, 300, 300, 300]);
  // a dashboard made wider beside the area (600): beside it at once at that width, whatever the window then
  assert.deepEqual(through(area("dashboard", 600), area("both", 600), 440, 1360, 0).map((f) => dashboardIn(f, "both")), [600, 600, 600, 600]);
});

test("the area's newest state is every state's and live message's, a live one before the first state kept for it", () => {
  const state = (n: number) => ({ generatedAt: n } as unknown as ViewState);
  const live = { "s-1": { at: 1 } } as never;
  gotNewestLive(live);
  assert.equal(newestState.get(), null, "no state yet");
  gotNewestState(state(1));
  assert.deepEqual(newestState.get(), { generatedAt: 1, live }, "the first state with the live views that came before it");
  const own = { ...state(2), live: { "s-2": { at: 2 } } } as never as ViewState;
  gotNewestState(own);
  assert.equal(newestState.get(), own, "a state with its own: as it is");
  const later = { "s-3": { at: 3 } } as never;
  gotNewestLive(later);
  assert.deepEqual(newestState.get(), { ...own, live: later });
});

// A tile added while the area isn't drawn (the dashboard alone: it becomes both) is placed for the area it'll have:
// the "both" view's window, less the dashboard's width there
test("the area's size beside the dashboard, in a window of both's size", () => {
  assert.deepEqual(areaSizeIn({ width: 1200, height: 860 }, EMPTY_AREA), { width: 760, height: 860 });
  assert.deepEqual(areaSizeIn({ width: 1200, height: 860 }, { ...EMPTY_AREA, dashWidth: 700 }), { width: 500, height: 860 });
  assert.deepEqual(areaSizeIn({ width: 600, height: 400 }, { ...EMPTY_AREA, dashWidth: 500 }), { width: 280, height: 400 }, "the area a tile wide at least");
});
