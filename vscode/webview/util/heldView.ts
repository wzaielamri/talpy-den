// What the dashboard's page is sent while nobody sees it: its host says it isn't visible (VS Code: another view in
// front, the sidebar closed; the app: its window hidden or minimized, or the screen locked). The state and the live
// views that come meanwhile are kept, not drawn, so nothing on the page changes (each change drawn is a frame, as each
// beat was before the beat stopped); once it's seen again the newest state is drawn, then the live views that came
// after it, as Kept (App.tsx) draws a tab shown again with the newest state. Pure: main.tsx draws what it's handed.

import type { LiveView, ViewState } from "../../../core/src/shared/types";

export interface ViewDrawing {
  state(state: ViewState): void;
  live(live: Record<string, LiveView>): void;
}

export class HeldView {
  private seen = true;
  private state: ViewState | undefined; // (the newest kept)
  private live: Record<string, LiveView> | undefined; // (the newest kept, since the state kept)

  constructor(private readonly draw: ViewDrawing) {}

  gotState(state: ViewState): void {
    if (this.seen) return this.draw.state(state);
    this.state = state;
    this.live = undefined; // (the state has its own)
  }

  gotLive(live: Record<string, LiveView>): void {
    if (this.seen) return this.draw.live(live);
    this.live = live;
  }

  // Whether anyone sees the page now; seen again, what was kept is drawn
  visible(seen: boolean): void {
    this.seen = seen;
    if (!seen) return;
    const { state, live } = this;
    this.state = this.live = undefined;
    if (state) this.draw.state(state);
    if (live) this.draw.live(live);
  }
}
