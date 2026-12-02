// The dashboard's page's chat area (the app's only: VS Code's page never gets appArea, so it stays the dashboard alone):
// - areaLayout: the layout and view as the page has it. The app's (appArea: as the page opens) is taken as it is, then
//   only its view (after the toolbar's Switch Dashboard and Chat Area: areaTold); a change made here (Ctrl+B, the
//   dashboard's sash, Tasks 19c–21's tiles) is posted to the app as appArea, which keeps it
//   (core/src/app/areaState.ts): changeArea; a drag draws its frames without telling them (drawArea) and tells where it
//   ends. The page is the layout's only writer: a drop, a move, a sash, Maximize, Expand all go through changeArea.
// - newestState: every state and live message the page gets, set before the dashboard's HeldView takes them (main.tsx).
//   HeldView holds the dashboard's drawing while nobody sees it, and in the view "area" nobody sees the dashboard: what
//   the area reads (19c's tiles asked again after a lost session, 20's restore check, 21's cards) is never held. Its
//   live views too (newestLive: what a card's row says its chat does now).

import type { AppPageMessage } from "../../../core/src/shared/app";
import { type AreaState, type AreaView, EMPTY_AREA, withView } from "../../../core/src/shared/area";
import type { LiveView, ViewState } from "../../../core/src/shared/types";
import { createStore, type Store } from "../util/store";

export const areaLayout: Store<AreaState> = createStore<AreaState>(EMPTY_AREA);
// The view alone (the view switch's: area/ViewSwitch.tsx), set only as it changes: a layout drawn each frame (a sash
// dragged) draws no switch
export const areaView: Store<AreaView> = createStore<AreaView>(EMPTY_AREA.view);
areaLayout.subscribe(() => areaView.set(areaLayout.get().view));
export const newestState: Store<ViewState | null> = createStore<ViewState | null>(null);
export const newestLive: Store<Record<string, LiveView>> = createStore<Record<string, LiveView>>({});

// (the way to the app: main.tsx's postApp; none in a test)
let tell: (m: AppPageMessage) => void = () => undefined;
export function tellAreaTo(post: (m: AppPageMessage) => void): void {
  tell = post;
}

// The app's: as the page starts, its layout as the app keeps it (not told back). After that the page is the layout's
// only writer (Task 19c: its tiles change it as you work, and a layout the app told before a change the page made
// mustn't undo it): what the app says then is its view alone (the toolbar's Switch Dashboard and Chat Area, which the
// app keeps first, for the window's size), taken into the page's own layout and told back whole
let started = false;
let toldArea: AreaState | null = null; // (the layout the app has: as it told it, or as told to it last)
export function areaTold(area: AreaState): void {
  if (!started) {
    started = true;
    toldArea = area;
    areaLayout.set(area);
    return;
  }
  const now = areaLayout.get();
  if (area.view !== now.view) changeArea(withView(now, area.view));
}

// A change made on the page: drawn, and told to the app, which keeps it (a layout a drag drew frame by frame, drawArea,
// told once, as it ends)
export function changeArea(next: AreaState): void {
  if (next !== areaLayout.get()) areaLayout.set(next);
  if (next === toldArea) return;
  toldArea = next;
  tell({ type: "appArea", area: next });
}

// A drag's frame (a sash between tiles, Task 20): the layout drawn as the pointer has it, not told; changeArea tells
// where it ends
export function drawArea(next: AreaState): void {
  if (next !== areaLayout.get()) areaLayout.set(next);
}

// (live views that came before the first state)
let earlyLive: Record<string, LiveView> | undefined;

// A state message, as it comes (the first one with the live views that came before it, where it has none of its own)
export function gotNewestState(state: ViewState): void {
  const live = earlyLive;
  earlyLive = undefined;
  const now = live && state.live === undefined ? { ...state, live } : state;
  newestState.set(now);
  newestLive.set(now.live ?? {}); // (as the dashboard's are set from each state: main.tsx)
}

// A live message: the newest state's live views; before the first state, kept for it
export function gotNewestLive(live: Record<string, LiveView>): void {
  const state = newestState.get();
  newestLive.set(live);
  if (state) newestState.set({ ...state, live });
  else earlyLive = live;
}
