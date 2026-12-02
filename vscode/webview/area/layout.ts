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
//   The switch ends when the window's resize lands; at once when the app says the window won't resize for it
//   (the app's viewSwitchFixed: a maximized window keeps its size, its AppPages.setView knows; the final review's 4a Minor 6);
//   else after SWITCH_WAIT_MS where none comes (a window manager may refuse it): then the layout is the window's as it is.
// - The dashboard's sash dragged: its width as the drag has it, whatever else changes the layout meanwhile (a tile
//   opened, a restore dropping one; 4a Minor 8).

import { areaMinWidth, type AreaState, type AreaView, DASH_MIN, SIZE_MAX } from "../../../core/src/shared/area";

export const SWITCH_WAIT_MS = 500;

// Beside the dashboard the area is VS Code 1.147's editor part as its modern UI floats it: a card 4 px from the side bar's
// (.monaco-workbench.floating-panels: --modern-ui-floating-card-margin, spacing-size40, the editor part's margin-left),
// its edge a 1 px border (.modern-ui .monaco-grid-view .part.editor: strokeThickness): what the area's tiles have is the
// window less the dashboard and these 5 px (styles.css html.area-both)
export const AREA_EDGE = 5;

// The dashboard's width beside the area in a window this wide: its own, kept inside the window, the area at least its
// tiles' least width (areaMinWidth: its tree's, a tile's when empty), as VS Code's side bar gives way to its editor
// part's minimum, its grid's
export function dashWidthIn(area: AreaState, windowWidth: number): number {
  return Math.round(Math.max(DASH_MIN, Math.min(area.dashWidth, dashMax(area, windowWidth))));
}

// The widest the dashboard's sash takes it in a window this wide: the area left its tiles' least width beside the gutter
// and its card's edge (VS Code's side bar's sash stops at its editor part's minimum), the dashboard no narrower than VS
// Code's side bar can be
export function dashMax(area: AreaState, windowWidth: number): number {
  return Math.max(DASH_MIN, windowWidth - AREA_EDGE - areaMinWidth(area));
}

// A switch under way: the dashboard's width as it was drawn as it began (its column's, or the window's when it was
// alone); width, the window's as it began, when no switch was under way then (none of another's resizes can land late)
export interface Switching { from: AreaView; drawn: number; width?: number }

export interface ViewLayout {
  dashWidth: number; // --dash-w
  held: boolean; // the dashboard alone held as a column --dash-w wide (html.area-switching)
}

// Whether a resize ends the switch under way: the window at the new view's size, not a resize of a switch before it
// landing late (two quick switches: the first one's resize lands while the second waits for its own). rest: the
// window's width as the page last saw each view at rest (the app keeps each view's size).
// - to the dashboard alone: once the window is no wider than the dashboard's column was, or than the dashboard alone was;
//   the dashboard alone never seen at rest yet (the first such switch since the page began), once the window shrinks
//   from where it began, when no switch was under way then (19b/20's deferred item: else a window the dashboard alone
//   had wider than its column held the switch the whole SWITCH_WAIT_MS, then snapped);
// - to both: once the window is as wide as both was;
// - to the area alone: any (the area takes the window as it is).
// Else the switch's timer ends it (SWITCH_WAIT_MS: a maximized window keeps its size, a window manager may refuse it)
export function switchLanded(view: AreaView, switching: Switching, windowWidth: number, rest: Partial<Record<AreaView, number>>): boolean {
  if (view === "dashboard") {
    return windowWidth <= Math.max(switching.drawn, rest.dashboard ?? 0) || (rest.dashboard === undefined && switching.width !== undefined && windowWidth < switching.width);
  }
  if (view === "both") return windowWidth >= (rest.both ?? 0);
  return true;
}

// The layout now: dragged, the dashboard's width as its sash's drag has it (null: none under way)
export function viewLayout(area: AreaState, windowWidth: number, switching: Switching | null, dragged: number | null = null): ViewLayout {
  if (switching && area.view === "both") return { dashWidth: Math.round(Math.max(DASH_MIN, Math.min(area.dashWidth, SIZE_MAX))), held: false };
  if (switching && area.view === "dashboard") return { dashWidth: switching.drawn, held: true };
  if (dragged !== null && area.view === "both") return { dashWidth: dragged, held: false };
  return { dashWidth: dashWidthIn(area, windowWidth), held: false };
}

// The dashboard's width as drawn now, in the view shown: alone, the window's; beside the area, its column's; the
// area alone, its own (as it'll be beside the area)
export function drawnWidth(area: AreaState, view: AreaView, windowWidth: number, column: number): number {
  return view === "dashboard" ? windowWidth : view === "both" ? column : Math.round(Math.max(DASH_MIN, Math.min(area.dashWidth, SIZE_MAX)));
}

// The chat area's bar (its name, how many chats it holds, the view switch: ChatArea.tsx AreaBar), across its top, as
// high as the dashboard's title (styles.css .view-title): the tiles are under it. In a window that draws its own title
// bar (components/TitleBar.tsx) the area has none: the window's bar over it, TITLE_BAR high, says it all
export const AREA_BAR = 32;
export const TITLE_BAR = 35;

// The area's size beside the dashboard in a window of the "both" view's size (the app keeps it: the page's config):
// what the area's tiles have when it's drawn there (the window less the dashboard, the gutter and the card's edge, and
// the bar over the area: its own, or the window's title bar), for a tile added while it isn't (the dashboard alone
// becomes both)
export function areaSizeIn(both: { width: number; height: number }, area: AreaState, bar = AREA_BAR): { width: number; height: number } {
  return { width: Math.max(0, Math.round(both.width) - dashWidthIn(area, both.width) - AREA_EDGE), height: Math.max(0, Math.round(both.height) - bar) };
}
