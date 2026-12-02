// The dashboard's window's layout (webview/area/layout.ts), and what the page keeps of the session for its chat area
// (webview/area/areaStore.ts), under node. Task 19b: the dashboard beside the area kept inside the window; a switch of
// view never changes the dashboard's width while the window's resize is on its way (the window takes the view's size
// after the page shows it); the newest state never held, a live message before the first state kept.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AreaState, EMPTY_AREA } from "../../core/src/shared/area";
import type { ViewState } from "../../core/src/shared/types";
import { gotNewestLive, gotNewestState, newestState } from "../webview/area/areaStore";
import { AREA_BAR, AREA_EDGE, areaSizeIn, dashMax, dashWidthIn, drawnWidth, switchLanded, viewLayout } from "../webview/area/layout";

const area = (view: AreaState["view"], dashWidth = 440): AreaState => ({ ...EMPTY_AREA, view, dashWidth });

test("at rest the dashboard beside the area is as wide as its sash left it, kept inside the window", () => {
  assert.equal(AREA_EDGE, 5, "VS Code 1.147's modern UI's 4 px gutter between its parts (--modern-ui-floating-card-margin: spacing-size40), and its card's 1 px border");
  assert.equal(dashWidthIn(area("both"), 1200), 440);
  assert.equal(dashWidthIn(area("both", 1000), 1200), 915, "the area a tile wide at least (280), beside the gutter and its card's edge");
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
// the "both" view's window, less the dashboard's width there, the gutter between them and the area card's edge
test("the area's size beside the dashboard, in a window of both's size", () => {
  assert.deepEqual(areaSizeIn({ width: 1200, height: 860 }, EMPTY_AREA), { width: 755, height: 860 - AREA_BAR });
  assert.deepEqual(areaSizeIn({ width: 1200, height: 860 }, { ...EMPTY_AREA, dashWidth: 700 }), { width: 495, height: 860 - AREA_BAR });
  assert.deepEqual(areaSizeIn({ width: 600, height: 400 }, { ...EMPTY_AREA, dashWidth: 500 }), { width: 280, height: 400 - AREA_BAR }, "the area a tile wide at least");
});

// Task 20: the dashboard beside the area gives way to the area's tiles at their least (a row of three: 840 px), as
// VS Code's side bar gives way to its editor part's minimum, its grid's; its sash stops there too
test("the dashboard's sash stops at the area's tiles at their least, not at one tile", () => {
  const tile = (id: string) => ({ tile: { key: `|${id}`, chat: { key: id, sessionId: id, profileDir: "", name: id }, card: false } });
  const three: AreaState = { ...area("both"), root: { split: "row", sizes: [1 / 3, 1 / 3, 1 / 3], children: [tile("a"), tile("b"), tile("c")] } };
  assert.equal(dashMax(area("both"), 1200), 915, "an empty area: a tile's 280, and the gutter and the card's edge");
  assert.equal(dashMax(three, 1200), 355, "three side by side: 840");
  assert.equal(dashMax(three, 900), 170, "never under VS Code's side bar's 170");
  assert.equal(dashWidthIn(three, 1200), 355, "the dashboard's 440 given way");
  assert.equal(dashWidthIn({ ...three, dashWidth: 300 }, 1200), 300);
  assert.deepEqual(areaSizeIn({ width: 1200, height: 860 }, three), { width: 840, height: 860 - AREA_BAR });
});

// Two quick switches whose resizes land out of order (the first one's while the second waits for its own): a resize
// ends a switch only once the window is at the new view's size, as the page last saw it at rest; else its timer does
test("a switch's resize ends it; a resize of the switch before it landing late doesn't", () => {
  const rest = { dashboard: 440, both: 1300, area: 1200 };
  // both → the area alone → the dashboard alone, quickly: the area's 1200 lands while the dashboard's switch waits
  const toDashboard = { from: "area" as const, drawn: 440 };
  assert.equal(switchLanded("dashboard", toDashboard, 1200, rest), false, "the area's resize, late: still held");
  assert.equal(switchLanded("dashboard", toDashboard, 440, rest), true, "its own");
  assert.equal(switchLanded("dashboard", toDashboard, 800, { ...rest, dashboard: 800 }), true, "a dashboard alone kept wider");
  // the dashboard alone → both → the dashboard alone → both: the dashboard's 440 lands while both waits
  const toBoth = { from: "dashboard" as const, drawn: 440 };
  assert.equal(switchLanded("both", toBoth, 440, rest), false, "the dashboard's resize, late: still held");
  assert.equal(switchLanded("both", toBoth, 1300, rest), true, "its own");
  assert.equal(switchLanded("both", toBoth, 440, {}), true, "never seen: any");
  // the area alone takes the window as it is
  assert.equal(switchLanded("area", { from: "both", drawn: 440 }, 900, rest), true);
});

// 4a Minor 8: the dashboard's sash dragged while the layout changes (a tile opens, a restore drops one): its width as
// the drag has it, not snapped back to the area's for a frame
test("the dashboard's width as its sash is dragged, whatever else changes meanwhile", () => {
  assert.deepEqual(viewLayout(area("both"), 1200, null, 600), { dashWidth: 600, held: false }, "the drag's");
  assert.deepEqual(viewLayout(area("both"), 1200, null, null), { dashWidth: 440, held: false }, "none: the area's");
});

// 19b/20's deferred item: the first switch to the dashboard alone after a start (its width never seen at rest yet) ends
// when the window shrinks from where it began, not after SWITCH_WAIT_MS; a switch begun while another waited still
// waits for its own (a late resize of the one before it)
test("the first switch to the dashboard alone ends when the window shrinks", () => {
  const first = { from: "both" as const, drawn: 440, width: 1200 };
  assert.equal(switchLanded("dashboard", first, 800, { both: 1200 }), true, "a dashboard alone wider than its column, never seen");
  assert.equal(switchLanded("dashboard", first, 1200, { both: 1200 }), false, "not resized yet");
  const afterAnother = { from: "area" as const, drawn: 440 };
  assert.equal(switchLanded("dashboard", afterAnother, 1200, { both: 1300 }), false, "the area's late resize: still held");
});

// 4a Minor 9: while a tile is maximized the others aren't shown, and the area's least width is that tile's, as VS
// Code's maximizeView hides the other views (their minimum then 0)
test("the dashboard's sash stops at the maximized tile's least width", () => {
  const tile = (id: string) => ({ tile: { key: `|${id}`, chat: { key: id, sessionId: id, profileDir: "", name: id }, card: false } });
  const three: AreaState = { ...area("both"), root: { split: "row", sizes: [1 / 3, 1 / 3, 1 / 3], children: [tile("a"), tile("b"), tile("c")] } };
  assert.equal(dashMax({ ...three, maximized: "|b" }, 1200), 915, "one tile's 280");
  assert.equal(dashMax(three, 1200), 355, "none maximized: the three's 840");
});
