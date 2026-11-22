// The dashboard's window: VS Code's dashboard page in a window of its own (VS Code: its side bar's view, view.ts
// ViewHost), as the session's ViewSurfaces and, for the app's host, as a DialogTarget.
// - Made once (show: shown and focused, as VS Code's talpyDen.view.focus; ready: made but not shown, its page loaded:
//   where a toast waits for you); closed, it's made again next time.
// - Its page: one per document. The next document's (a reload) begins as its preload asks for its config
//   (talpy:config), which closes the one before (onDidClose: its dialogs answer as Escape, the core forgets the page);
//   the new one is the dialogs' target once its script said "ready". A navigation that starts isn't one: a link the
//   page follows comes as did-start-navigation before will-navigate cancels it (security.ts hands it to the browser),
//   and the page stays. What's posted to a page before it's ready waits for it, in order, as VS Code's webview holds
//   what's posted before it loads.
// - The renderer gone (it crashed or was killed): the page goes, and loads again, RELOADS_MAX times a minute at most.
//   Past that the window stays as Chromium leaves it, its background and nothing on it, and the log says so once; the
//   page loads again when you open the dashboard (show), the count started over.
// - What the page says: the app's (isAppPageMessage: its dialogs' answers, the app's own) goes to route (the
//   AppHost), never to the session, with the page's target; the rest is the session's, and while the app has no session
//   (holdMessages) it waits, in order, for the one that comes, but "ready" (VS Code's ViewHost.holdMessages).
// - The page's state (VS Code's setState) is kept in the app's state file (ui.dashboard), written at most once a
//   second; the window's bounds in ui.dashboardBounds (440×780 the first time; where it was when it's on a screen
//   still).
// - visible: shown and not minimized (show, hide, minimize, restore); focused: the window has the focus. In the smoke
//   tests (OFFSCREEN) the window is never shown: show() and hide() say what the window manager would (shown and
//   focused, or neither).

import { type BrowserWindow, screen, type WebContents } from "electron";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import type { StateFile } from "../../../core/src/app/stateFile";
import { type Disposable, Emitter, type Event } from "../../../core/src/events";
import type { ViewPage, ViewSurfaces } from "../../../core/src/ports";
import { type AppHostMessage, type AppPageMessage, isAppPageMessage } from "../../../core/src/shared/app";
import type { HostMessage } from "../../../core/src/shared/types";
import { makeWindow, OFFSCREEN, onPage, type WindowBounds } from "./windows";

export const DEFAULT_BOUNDS: WindowBounds = { width: 440, height: 780 };
const STATE_KEY = "ui.dashboard";
const BOUNDS_KEY = "ui.dashboardBounds";
const WRITE_MS = 1000; // (the page's state: written at most this often; the bounds, this long after the last move)
const WAITING_MAX = 1000; // (posts kept for a page that isn't ready yet)
const RELOADS_MAX = 3; // (the renderer gone: loaded again this many times a minute at most)
const RELOADS_MS = 60000;

const NEVER: Event<never> = () => ({ dispose: () => undefined });

// A page of the app's (the dashboard's, a Talpy Chat window's): the host's dialogs and the app's own messages go to it
export interface AppPage extends DialogTarget { post(m: AppHostMessage): void }

// One load of the dashboard's page, as the core's DashboardPages runs it (ViewPage) and as the host's dialogs see it
// (target)
class DashboardPage implements ViewPage {
  ready = false;
  readonly editorTab = false;
  readonly target: AppPage;
  private closed = false;
  private held: unknown[] | undefined; // (undefined: not held)
  private waiting: unknown[] = []; // (posted before it's ready)
  private readonly received = new Emitter<unknown>();
  private readonly visibility = new Emitter<boolean>();
  private readonly gone = new Emitter<void>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeVisible = this.visibility.event;
  readonly onDidClose = this.gone.event;

  constructor(readonly id: string, private readonly contents: WebContents, private readonly isVisible: () => boolean, held: boolean) {
    if (held) this.held = [];
    // (what the page posts that's the host's comes to the host through route: onDidReceive never fires)
    this.target = { post: (m) => this.send(m), onDidReceive: NEVER, onDidClose: (listener) => this.gone.event(listener) };
  }

  get visible(): boolean {
    return !this.closed && this.isVisible();
  }

  post(message: HostMessage): void {
    this.send(message);
  }

  // What the page said that's the session's: "ready" marks it ready (what waited goes first) and is passed on at once
  receive(m: unknown): void {
    if (this.closed) return;
    const ready = !!m && typeof m === "object" && (m as { type?: unknown }).type === "ready";
    if (ready && !this.ready) {
      this.ready = true;
      const waiting = this.waiting;
      this.waiting = [];
      for (const w of waiting) this.send(w);
    }
    if (this.held && !ready) this.held.push(m);
    else this.received.fire(m);
  }

  hold(on: boolean): void {
    if (on) {
      this.held ??= [];
      return;
    }
    const held = this.held ?? [];
    this.held = undefined;
    for (const m of held) {
      if (this.closed) return;
      this.received.fire(m);
    }
  }

  viewChanged(visible: boolean): void {
    if (!this.closed) this.visibility.fire(visible);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.waiting = [];
    this.gone.fire(undefined);
    this.received.dispose();
    this.visibility.dispose();
    this.gone.dispose();
  }

  private send(m: unknown): void {
    if (this.closed || this.contents.isDestroyed()) return;
    if (!this.ready) {
      if (this.waiting.length < WAITING_MAX) this.waiting.push(m);
      return;
    }
    this.contents.send("talpy:message", m);
  }
}

export class AppPages implements ViewSurfaces, Disposable {
  private win: BrowserWindow | undefined;
  private current: DashboardPage | undefined;
  private made = 0; // (the pages' ids)
  private holding = false;
  private shown = false;
  private minimized = false;
  private hasFocus = false;
  private saved: unknown; // (the page's state, as it set it last)
  private dirty = false;
  private lastWrite = 0;
  private stateTimer: ReturnType<typeof setTimeout> | undefined;
  private boundsTimer: ReturnType<typeof setTimeout> | undefined;
  private gone: number[] = []; // (when the renderer went, the last minute's)
  private stopped = false; // (gone too often: not loaded again till it's shown)
  private disposed = false;
  private readonly opened = new Emitter<ViewPage>();
  private readonly focusChanged = new Emitter<void>();
  private readonly readied = new Emitter<AppPage>();
  readonly onDidOpen = this.opened.event;
  readonly onDidChangeFocus = this.focusChanged.event; // (focused changed)

  // route: what a page says that's the app's host's (AppHost.receive), with the page it came from; log: the app's
  constructor(private readonly state: StateFile, private readonly route: (m: AppPageMessage, from: DialogTarget) => void,
              private readonly log: (m: string) => void = () => undefined) {
    this.saved = state.get<unknown>(STATE_KEY, undefined);
  }

  get pages(): readonly ViewPage[] {
    return this.current ? [this.current] : [];
  }

  // Its page, once it's ready, while its window exists
  get target(): AppPage | undefined {
    return this.current?.ready ? this.current.target : undefined;
  }

  get window(): BrowserWindow | undefined {
    return this.win;
  }

  get visible(): boolean {
    return !!this.win && this.shown && !this.minimized;
  }

  get focused(): boolean {
    return !!this.win && this.hasFocus;
  }

  // Made once, then shown and focused (its page loaded again if the renderer went too often)
  async show(): Promise<void> {
    if (this.disposed) return;
    const win = this.make();
    if (this.stopped) {
      this.stopped = false;
      this.gone = [];
      if (!win.webContents.isDestroyed()) win.webContents.reload();
    }
    if (OFFSCREEN) return this.viewed({ shown: true, minimized: false, focus: true });
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  hide(): void {
    if (!this.win) return;
    if (OFFSCREEN) this.viewed({ shown: false, focus: false });
    else this.win.hide();
  }

  // Its page once it's ready, the window made if need be (not shown)
  ready(): Promise<AppPage> {
    if (!this.disposed) this.make();
    const target = this.target;
    if (target) return Promise.resolve(target);
    return new Promise((resolve) => {
      const once = this.readied.event((page) => {
        once.dispose();
        resolve(page);
      });
    });
  }

  holdMessages(on: boolean): void {
    this.holding = on;
    this.current?.hold(on);
  }

  dispose(): void {
    if (this.disposed) return;
    this.writeBounds();
    this.writeState();
    this.disposed = true;
    this.unload();
    this.opened.dispose();
    this.focusChanged.dispose();
    this.readied.dispose();
  }

  private make(): BrowserWindow {
    if (this.win) return this.win;
    const win = makeWindow({ page: "dashboard", title: "Talpy Den", bounds: this.bounds(), config: { editorTab: false, shell: "app" }, state: this.saved });
    this.win = win;
    const contents = win.webContents;
    contents.on("render-process-gone", () => this.rendererGone(contents));
    onPage(contents, "talpy:config", () => this.load(contents));
    onPage(contents, "talpy:post", (_event, m) => this.said(m));
    onPage(contents, "talpy:state", (_event, s) => this.keep(s));
    win.on("show", () => this.viewed({ shown: true }));
    win.on("hide", () => this.viewed({ shown: false }));
    win.on("minimize", () => this.viewed({ minimized: true }));
    win.on("restore", () => this.viewed({ minimized: false }));
    win.on("focus", () => this.viewed({ focus: true }));
    win.on("blur", () => this.viewed({ focus: false }));
    win.on("resize", () => this.boundsLater());
    win.on("move", () => this.boundsLater());
    win.on("close", () => this.writeBounds());
    win.on("closed", () => {
      this.unload();
      const focused = this.focused;
      this.win = undefined;
      this.shown = this.minimized = this.hasFocus = false;
      if (focused) this.focusChanged.fire(undefined);
    });
    return win;
  }

  // A document began in the window (its preload asked for its config): a page of its own
  private load(contents: WebContents): void {
    this.unload();
    const page = new DashboardPage(`app-${++this.made}`, contents, () => this.visible, this.holding);
    this.current = page;
    this.opened.fire(page);
  }

  // The renderer gone: its page with it; loaded again, RELOADS_MAX times a minute at most
  private rendererGone(contents: WebContents): void {
    this.unload();
    const now = Date.now();
    this.gone = [...this.gone.filter((at) => now - at < RELOADS_MS), now];
    if (!this.stopped && this.gone.length <= RELOADS_MAX) {
      if (!contents.isDestroyed()) contents.reload();
      return;
    }
    if (this.stopped) return;
    this.stopped = true;
    this.log(`The dashboard's page stopped ${this.gone.length} times within a minute; it isn't loaded again till you open the dashboard`);
  }

  // The page there is goes (the next document began, the renderer's gone, the window closed)
  private unload(): void {
    const page = this.current;
    this.current = undefined;
    page?.close();
  }

  private said(m: unknown): void {
    const page = this.current;
    if (!page) return;
    if (isAppPageMessage(m)) return this.route(m, page.target);
    const ready = page.ready;
    page.receive(m);
    if (!ready && page.ready) this.readied.fire(page.target);
  }

  private viewed(change: { shown?: boolean; minimized?: boolean; focus?: boolean }): void {
    const visible = this.visible;
    const focused = this.focused;
    if (change.shown !== undefined) this.shown = change.shown;
    if (change.minimized !== undefined) this.minimized = change.minimized;
    if (change.focus !== undefined) this.hasFocus = change.focus;
    if (this.visible !== visible) this.current?.viewChanged(this.visible);
    if (this.focused !== focused) this.focusChanged.fire(undefined);
  }

  // The page's state, written at most once a second
  private keep(s: unknown): void {
    this.saved = s;
    this.dirty = true;
    if (this.stateTimer || this.disposed) return;
    this.stateTimer = setTimeout(() => this.writeState(), Math.max(0, this.lastWrite + WRITE_MS - Date.now()));
  }

  private writeState(): void {
    clearTimeout(this.stateTimer);
    this.stateTimer = undefined;
    if (!this.dirty || this.disposed) return;
    this.dirty = false;
    this.lastWrite = Date.now();
    void this.state.update(STATE_KEY, this.saved).catch(() => undefined);
  }

  // The bounds kept, when they're a window's size and (for its place) on a screen still; else the first time's
  private bounds(): WindowBounds {
    const saved = this.state.get<unknown>(BOUNDS_KEY, undefined);
    if (!saved || typeof saved !== "object") return { ...DEFAULT_BOUNDS };
    const { x, y, width, height } = saved as Record<string, unknown>;
    const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
    if (!whole(width) || !whole(height) || width < 280 || height < 240 || width > 16384 || height > 16384) return { ...DEFAULT_BOUNDS };
    const onScreen = whole(x) && whole(y) && screen.getAllDisplays().some(({ workArea: a }) =>
      x < a.x + a.width && x + width > a.x && y < a.y + a.height && y + height > a.y);
    return onScreen ? { width, height, x, y } : { width, height };
  }

  private boundsLater(): void {
    clearTimeout(this.boundsTimer);
    this.boundsTimer = setTimeout(() => this.writeBounds(), WRITE_MS);
  }

  private writeBounds(): void {
    clearTimeout(this.boundsTimer);
    this.boundsTimer = undefined;
    const win = this.win;
    if (!win || win.isDestroyed() || this.disposed) return;
    const { x, y, width, height } = win.getNormalBounds();
    void this.state.update(BOUNDS_KEY, { x, y, width, height }).catch(() => undefined);
  }
}
