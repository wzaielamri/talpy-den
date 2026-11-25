// How the dashboard's window lays out its views (main.tsx draws it; pure, tested under node): the dashboard's width
// beside the chat area (--dash-w), and whether the dashboard is held as a column while a switch of view waits for the
// window's size.
// - At rest: beside the area the dashboard is as wide as its sash left it, kept inside the window (no narrower than
//   VS Code's side bar can be, the area a tile wide at least).
// - A switch: the page shows the new view at once, and the window takes the view's size after it (the app's
//   AppPages.setView), so the dashboard keeps its width meanwhile, as VS Code's toggle never shows a layout between:
//   - to "both": the dashboard as wide as it's to be (not squeezed into the window it had alone); the window growing
//     shows the area beside it;
//   - to "dashboard": the dashboard as wide as it was drawn (not stretched over the window that held the area); the
//     window shrinking ends at it;
//   - to "area": the area takes the window as it is.
//   The switch ends when the window's resize lands, or after SWITCH_WAIT_MS where none comes (a maximized window keeps
//   its size; a window manager may refuse it): then the layout is the window's as it is.

import { type AreaState, type AreaView, DASH_MIN, SIZE_MAX, TILE_MIN } from "../../../core/src/shared/area";

export const SWITCH_WAIT_MS = 500;

// The dashboard's width beside the area in a window this wide: its own, kept inside the window
export function dashWidthIn(area: AreaState, windowWidth: number): number {
  return Math.round(Math.max(DASH_MIN, Math.min(area.dashWidth, windowWidth - TILE_MIN.width)));
}

// A switch under way: the dashboard's width as it was drawn as it began (its column's, or the window's when it was
// alone)
export interface Switching { from: AreaView; drawn: number }

export interface ViewLayout {
  dashWidth: number; // --dash-w
  held: boolean; // the dashboard alone held as a column --dash-w wide (html.area-switching)
}

export function viewLayout(area: AreaState, windowWidth: number, switching: Switching | null): ViewLayout {
  if (switching && area.view === "both") return { dashWidth: Math.round(Math.max(DASH_MIN, Math.min(area.dashWidth, SIZE_MAX))), held: false };
  if (switching && area.view === "dashboard") return { dashWidth: switching.drawn, held: true };
  return { dashWidth: dashWidthIn(area, windowWidth), held: false };
}

// The dashboard's width as drawn now, in the view shown: alone, the window's; beside the area, its column's; the
// area alone, its own (as it'll be beside the area)
export function drawnWidth(area: AreaState, view: AreaView, windowWidth: number, column: number): number {
  return view === "dashboard" ? windowWidth : view === "both" ? column : Math.round(Math.max(DASH_MIN, Math.min(area.dashWidth, SIZE_MAX)));
}

// The area's size beside the dashboard in a window of the "both" view's size (the app keeps it: the page's config):
// what the area has when it's drawn there, for a tile added while it isn't (the dashboard alone becomes both)
export function areaSizeIn(both: { width: number; height: number }, area: AreaState): { width: number; height: number } {
  return { width: Math.max(0, Math.round(both.width) - dashWidthIn(area, both.width)), height: Math.max(0, Math.round(both.height)) };
}
