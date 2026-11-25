// The chat area as the app keeps it, in its own state file (app-state.json, never the core's shared state: the plan's
// "where per-chat state is kept"):
// - ui.area: the layout and the view (shared/area.ts AreaState), as the dashboard's page says it (appArea) or the
//   toolbar's Switch Dashboard and Chat Area moves it on. Only a whole layout is kept (validArea): one that isn't is
//   refused, with a line in the log. Written at most once a second (a sash dragged, tiles moved: the newest), and what
//   waits is written as the app quits (dispose). onDidChangeView tells the dashboard's window, which takes the view's
//   size (app/src/main/dashboard.ts setView).
// - ui.viewSizes: the window's size in "both" and in "area" (Q13: each view keeps its own window size); the "dashboard"
//   view's size stays ui.dashboardBounds' (with the window's place, whatever the view), as before the area. The window
//   writes them; viewSize says which size a view takes.

import { type Disposable, Emitter } from "../events";
import { areaProblem, type AreaState, type AreaView, EMPTY_AREA, SIZE_MAX, validArea } from "../shared/area";
import type { StateFile } from "./stateFile";

export const AREA_KEY = "ui.area";
export const VIEW_SIZES_KEY = "ui.viewSizes";

const WRITE_MS = 1000;

export interface ViewSize { width: number; height: number }

// The app's windows' first sizes (the dashboard alone: app/src/main/dashboard.ts DEFAULT_BOUNDS; a Talpy Chat window:
// chats.ts CHAT_SIZE)
export const DASHBOARD_SIZE: Readonly<ViewSize> = { width: 440, height: 780 };
export const CHAT_SIZE: Readonly<ViewSize> = { width: 760, height: 860 };

// A size a window can have, as kept (whole numbers, no smaller than a window of the app, app/src/main/windows.ts
// makeWindow's minimum, nor larger than a screen could be), else null
export function keptSize(s: unknown): ViewSize | null {
  if (!s || typeof s !== "object") return null;
  const { width, height } = s as Record<string, unknown>;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
  if (!whole(width) || !whole(height) || width < 280 || height < 240 || width > SIZE_MAX || height > SIZE_MAX) return null;
  return { width, height };
}

// The window's size in a view: its own, as kept; else, the first time, the dashboard alone as before (440 × 780),
// beside the chat area the dashboard's width and a chat window's (760) and a chat window's height (860: Q13's 1200 × 860
// with the dashboard at its first width), and the chat area alone as both's is (kept, else its first)
export function viewSize(view: AreaView, kept: Partial<Record<AreaView, ViewSize>>, dashWidth: number): ViewSize {
  const own = keptSize(kept[view]);
  if (own) return own;
  if (view === "dashboard") return { ...DASHBOARD_SIZE };
  return keptSize(kept.both) ?? { width: Math.round(dashWidth) + CHAT_SIZE.width, height: CHAT_SIZE.height };
}

export class AreaKeeper implements Disposable {
  private current: AreaState;
  private dirty = false;
  private lastWrite = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private readonly viewChanged = new Emitter<AreaView>();
  readonly onDidChangeView = this.viewChanged.event;

  constructor(private readonly state: StateFile, private readonly log: (m: string) => void) {
    const kept = state.get<unknown>(AREA_KEY, undefined);
    const valid = kept === undefined ? null : validArea(kept);
    if (kept !== undefined && !valid) log(`The chat area kept in the app's state isn't one (${areaProblem(kept)}): the dashboard alone, the area empty`);
    this.current = valid ?? EMPTY_AREA;
  }

  // As kept (or as last taken), else the dashboard alone
  get area(): AreaState {
    return this.current;
  }

  // A layout taken when it's a whole one (the same as before: nothing to do), its view told when that changed; false:
  // refused, as it was, said in the log
  update(a: unknown): boolean {
    if (this.disposed) return false;
    const valid = validArea(a);
    if (!valid) {
      this.log(`A chat area's layout was refused: ${areaProblem(a)}`);
      return false;
    }
    if (JSON.stringify(valid) === JSON.stringify(this.current)) return true;
    const view = this.current.view;
    this.current = valid;
    this.later();
    if (valid.view !== view) this.viewChanged.fire(valid.view);
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.write();
    this.disposed = true;
    this.viewChanged.dispose();
  }

  // Written at most once a second: the newest
  private later(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => this.write(), Math.max(0, this.lastWrite + WRITE_MS - Date.now()));
  }

  private write(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dirty || this.disposed) return;
    this.dirty = false;
    this.lastWrite = Date.now();
    void this.state.update(AREA_KEY, this.current).catch((error: unknown) =>
      this.log(`The chat area's layout wasn't kept: ${error instanceof Error ? error.message : String(error)}`));
  }
}
