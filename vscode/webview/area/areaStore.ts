// The dashboard's page's chat area (the app's only: VS Code's page never gets appArea, so it stays the dashboard alone):
// - areaLayout: the layout and view as the page has it. The app's (appArea: as the page opens, and after the toolbar's
//   Switch Dashboard and Chat Area) is taken as it is (areaTold); a change made here (Ctrl+B, the dashboard's sash,
//   Tasks 19c–21's tiles) is posted to the app as appArea, which keeps it (core/src/app/areaState.ts): changeArea.
// - newestState: every state and live message the page gets, set before the dashboard's HeldView takes them (main.tsx).
//   HeldView holds the dashboard's drawing while nobody sees it, and in the view "area" nobody sees the dashboard: what
//   the area reads (19c's tiles asked again after a lost session, 20's restore check, 21's cards) is never held.

import type { AppPageMessage } from "../../../core/src/shared/app";
import { type AreaState, EMPTY_AREA } from "../../../core/src/shared/area";
import type { LiveView, ViewState } from "../../../core/src/shared/types";
import { createStore, type Store } from "../util/store";

export const areaLayout: Store<AreaState> = createStore<AreaState>(EMPTY_AREA);
export const newestState: Store<ViewState | null> = createStore<ViewState | null>(null);

// (the way to the app: main.tsx's postApp; none in a test)
let tell: (m: AppPageMessage) => void = () => undefined;
export function tellAreaTo(post: (m: AppPageMessage) => void): void {
  tell = post;
}

// The app's: as it keeps it (not told back)
export function areaTold(area: AreaState): void {
  areaLayout.set(area);
}

// A change made on the page: drawn, and told to the app, which keeps it
export function changeArea(next: AreaState): void {
  if (next === areaLayout.get()) return;
  areaLayout.set(next);
  tell({ type: "appArea", area: next });
}

// (live views that came before the first state)
let earlyLive: Record<string, LiveView> | undefined;

// A state message, as it comes (the first one with the live views that came before it, where it has none of its own)
export function gotNewestState(state: ViewState): void {
  const live = earlyLive;
  earlyLive = undefined;
  newestState.set(live && state.live === undefined ? { ...state, live } : state);
}

// A live message: the newest state's live views; before the first state, kept for it
export function gotNewestLive(live: Record<string, LiveView>): void {
  const state = newestState.get();
  if (state) newestState.set({ ...state, live });
  else earlyLive = live;
}
