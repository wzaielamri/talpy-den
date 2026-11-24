// The dashboard's window: VS Code's dashboard page in a window of its own (VS Code: its side bar's view, view.ts
// ViewHost), as the session's ViewSurfaces and, for the app's host, as a DialogTarget.
// - Made once (show: shown and focused, as VS Code's talpyDen.view.focus; ready: made but not shown, its page loaded:
//   where a toast waits for you; onDidShow: each show, the first one starting the app's first start, main.ts).
//   Closing it hides it, its page as it was, and says so (onDidAskClose): where the desktop has no tray, the app's tray
//   (tray.ts) then closes it for real (closeWindow), and it's made again when it's shown. It closes too as the app
//   quits (quitting), or once AppPages is disposed.
// - Its page: one per document, as every window of the app has it (pageWindow.ts PageWindow: a reload is a new page, the
//   one before closed; a link the page follows leaves it as it is; what's posted before it's ready waits for it; the
//   renderer gone, it loads again, three times a minute at most, then not till you open the dashboard (show)). The new
//   page is the dialogs' target once its script said "ready".
// - What the page says: the app's goes to route (the AppHost), never to the session, with the page's target; the rest
//   is the session's, and while the app has no session (holdMessages) it waits, in order, for the one that comes, but
//   "ready" (VS Code's ViewHost.holdMessages).
// - The page's state (VS Code's setState) is kept in the app's state file (ui.dashboard), written at most once a
//   second; the window's bounds in ui.dashboardBounds (440×780 the first time; where it was when it's on a screen
//   still).
// - visible: shown and not minimized (show, hide, minimize, restore); focused: the window has the focus. Its page is
//   told when it isn't visible (and, by the session's DashboardPages, while the screen is locked): its beat stops and
//   what it's sent waits till it's seen (vscode/webview/util/heldView.ts), so it draws nothing. In the smoke tests
//   (OFFSCREEN) the window is never shown: show() and hide() say what the window manager would (shown and focused, or
//   neither).
// - Each page that loads is told (onDidLoadPage, with its target: the shell's onDidOpenPage, for the app's host).

import type { BrowserWindow, WebContents } from "electron";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import type { StateFile } from "../../../core/src/app/stateFile";
import { type Disposable, Emitter } from "../../../core/src/events";
import type { ViewPage, ViewSurfaces } from "../../../core/src/ports";
import type { AppPageMessage } from "../../../core/src/shared/app";
import type { HostMessage } from "../../../core/src/shared/types";
import { type AppPage, isReady, PageLoad, PageWindow } from "./pageWindow";
import { keptBounds, onPage, type WindowBounds } from "./windows";

export const DEFAULT_BOUNDS: WindowBounds = { width: 440, height: 780 };
const STATE_KEY = "ui.dashboard";
const BOUNDS_KEY = "ui.dashboardBounds";
const WRITE_MS = 1000; // (the page's state: written at most this often; the bounds, this long after the last move)

// One load of the dashboard's page, as the core's DashboardPages runs it (ViewPage) and as the host's dialogs see it
// (target)
class DashboardPage extends PageLoad implements ViewPage {
  readonly editorTab = false;
  private held: unknown[] | undefined; // (undefined: not held)
  private readonly received = new Emitter<unknown>();
  private readonly visibility = new Emitter<boolean>();
  readonly onDidReceive = this.received.event;
  readonly onDidChangeVisible = this.visibility.event;

  constructor(readonly id: string, contents: WebContents, private readonly isVisible: () => boolean, held: boolean) {
    super(contents);
    if (held) this.held = [];
  }

  get visible(): boolean {
    return !this.closed && this.isVisible();
  }

  post(message: HostMessage): void {
    this.send(message);
  }

  // What the page said that's the session's: held while the app has no session, but "ready" (passed on at once)
  receive(m: unknown, ready: boolean): void {
    if (this.closed) return;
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
    super.close();
    this.received.dispose();
    this.visibility.dispose();
  }
}

export class AppPages implements ViewSurfaces, Disposable {
  private open: PageWindow<DashboardPage> | undefined; // (the window, while it's open)
  private made = 0; // (the pages' ids)
  private holding = false;
  private ending = false; // (the app quits: closing the window closes it)
  private letGo = false; // (closeWindow: this window's close closes it)
  private wasVisible = false;
  private wasFocused = false;
  private saved: unknown; // (the page's state, as it set it last)
  private dirty = false;
  private lastWrite = 0;
  private stateTimer: ReturnType<typeof setTimeout> | undefined;
  private boundsTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private readonly opened = new Emitter<ViewPage>();
  private readonly focusChanged = new Emitter<void>();
  private readonly readied = new Emitter<AppPage>();
  private readonly closeAsked = new Emitter<void>();
  private readonly shown = new Emitter<void>();
  private readonly loadedPage = new Emitter<AppPage>();
  private readonly visibleChanged = new Emitter<void>();
  readonly onDidOpen = this.opened.event;
  readonly onDidChangeVisible = this.visibleChanged.event; // (visible changed: shown, hidden, minimized, restored, closed)
  readonly onDidLoadPage = this.loadedPage.event; // (a page began loading: its target, what's posted to it waiting till it's ready)
  readonly onDidShow = this.shown.event; // (show was asked: by you, the tray, a second start or a dialog of the host's)
  readonly onDidAskClose = this.closeAsked.event; // (the window was closed, by you or the window manager: it's hidden)
  readonly onDidChangeFocus = this.focusChanged.event; // (focused changed)

  // route: what a page says that's the app's host's (AppHost.receive), with the page it came from; log: the app's
  constructor(private readonly state: StateFile, private readonly route: (m: AppPageMessage, from: DialogTarget) => void,
              private readonly log: (m: string) => void = () => undefined) {
    this.saved = state.get<unknown>(STATE_KEY, undefined);
  }

  get pages(): readonly ViewPage[] {
    const page = this.open?.page;
    return page ? [page] : [];
  }

  // Its page, once it's ready, while its window exists
  get target(): AppPage | undefined {
    const page = this.open?.page;
    return page?.ready ? page.target : undefined;
  }

  get window(): BrowserWindow | undefined {
    return this.open?.win;
  }

  get visible(): boolean {
    return !!this.open?.visible;
  }

  get focused(): boolean {
    return !!this.open?.focused;
  }

  // Made once, then shown and focused (its page loaded again if the renderer went too often)
  async show(): Promise<void> {
    if (this.disposed) return;
    this.make().show();
    this.shown.fire(undefined);
  }

  hide(): void {
    this.open?.hide();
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
    this.open?.page?.hold(on);
  }

  // The app quits (before-quit): its window closes when it's closed, as every window of the app
  quitting(): void {
    this.ending = true;
  }

  // Its window closed for real (the desktop has no tray to bring it back from), unless it was shown again meanwhile:
  // made again when it's shown
  closeWindow(): void {
    if (!this.open || this.visible) return;
    this.letGo = true;
    this.open.close();
  }

  dispose(): void {
    if (this.disposed) return;
    this.writeBounds();
    this.writeState();
    this.disposed = true;
    this.open?.unload(); // (its page closed and gone: nothing reaches it through pages or target)
    this.opened.dispose();
    this.focusChanged.dispose();
    this.readied.dispose();
    this.closeAsked.dispose();
    this.shown.dispose();
    this.loadedPage.dispose();
  }

  private make(): PageWindow<DashboardPage> {
    if (this.open) return this.open;
    const open = new PageWindow<DashboardPage>({
      page: "dashboard", title: "Talpy Den", bounds: keptBounds(this.state.get<unknown>(BOUNDS_KEY, undefined), DEFAULT_BOUNDS, true),
      config: { editorTab: false, shell: "app" }, state: this.saved,
      load: (contents) => new DashboardPage(`app-${++this.made}`, contents, () => this.visible, this.holding),
      receive: (m, page, readied) => {
        page.receive(m, isReady(m));
        if (readied) this.readied.fire(page.target);
      },
      route: this.route,
      stopped: "The dashboard's page", again: "you open the dashboard", log: this.log,
    });
    this.open = open;
    const win = open.win;
    open.onDidLoad((page) => {
      this.opened.fire(page);
      this.loadedPage.fire(page.target);
    });
    open.onDidChangeView(() => this.viewed());
    onPage(win.webContents, "talpy:state", (_event, s) => this.keep(s));
    win.on("resize", () => this.boundsLater());
    win.on("move", () => this.boundsLater());
    win.on("close", (event) => {
      this.writeBounds();
      if (this.ending || this.disposed || this.letGo) return;
      event.preventDefault(); // (closed by you or the window manager: hidden, till the tray says)
      this.hide();
      this.closeAsked.fire(undefined);
    });
    open.onDidClose(() => {
      this.open = undefined;
      this.letGo = false;
      this.viewed();
    });
    return open;
  }

  // The window's view changed: its page told when it's shown or not, the host when the focus came or went
  private viewed(): void {
    const visible = this.visible;
    const focused = this.focused;
    const changed = { visible: visible !== this.wasVisible, focused: focused !== this.wasFocused };
    this.wasVisible = visible;
    this.wasFocused = focused;
    if (changed.visible) this.open?.page?.viewChanged(visible);
    if (changed.visible) this.visibleChanged.fire(undefined);
    if (changed.focused) this.focusChanged.fire(undefined);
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

  private boundsLater(): void {
    clearTimeout(this.boundsTimer);
    this.boundsTimer = setTimeout(() => this.writeBounds(), WRITE_MS);
  }

  private writeBounds(): void {
    clearTimeout(this.boundsTimer);
    this.boundsTimer = undefined;
    const win = this.open?.win;
    if (!win || win.isDestroyed() || this.disposed) return;
    const { x, y, width, height } = win.getNormalBounds();
    void this.state.update(BOUNDS_KEY, { x, y, width, height }).catch(() => undefined);
  }
}
