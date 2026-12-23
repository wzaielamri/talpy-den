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
//   still: X11's). On Wayland, where a window can't place itself, its place is KWin's word (the "dashboard"
//   WindowPlace, pageWindow.ts, kept in ui.places by kwin.ts as KWin says where it went): KWin's script
//   puts it back there as it first shows after a restart (and, as before, as it shows again from the tray).
// - Its view (the dashboard, both, the chat area; the app's AreaKeeper says which, setView): each view at its
//   own window size (core's viewSize), the window where it is, kept on its screen (fitScreen: at the screen's right
//   edge it grows leftwards); a maximized or full-screen window's size is the screen's, left as it is. The "dashboard"
//   view's size is ui.dashboardBounds' as before; "both"'s and "area"'s are ui.viewSizes', each written as that view's
//   is changed (a second after the last move, and as the view changes or the window closes); ui.dashboardBounds keeps
//   the window's place in every view. Its page starts with the area as it is (config.area: area(), asked as each page
//   begins), so its first frame is already its view's, and with the window's size in "both" (config.bothSize), the
//   area's place for a tile added before the area is drawn.
// - visible: shown and not minimized (show, hide, minimize, restore); focused: the window has the focus. Its page is
//   told when it isn't visible (and, by the session's DashboardPages, while the screen is locked): its beat stops and
//   what it's sent waits till it's seen (vscode/webview/util/heldView.ts), so it draws nothing. In the smoke tests
//   (OFFSCREEN) the window is never shown: show() and hide() say what the window manager would (shown and focused, or
//   neither).
// - Each page that loads is told (onDidLoadPage, with its target: the shell's onDidOpenPage, for the app's host).
// - Its title bar (titleBar.ts): the app's own or the desktop's, as the Title bar setting was when the window was made
//   (a window's frame is fixed). After a change (restyled), the window takes the new one the next time it opens: closed
//   for real (as closeWindow) as you close it, or at once while it's hidden in the tray, so it's made anew as it shows.
// - The chat area's tiles (tiles.ts AppTiles): what the page says of them (isTilePageMessage) goes to tileRoute,
//   before the session's (never held for it, never the session's); postTile sends the page what AppTiles tells it, and
//   onDidLoseSession that the app's session went (its messages held from then on: AppTiles tells the page).

import type { BrowserWindow, WebContents } from "electron";
import { DASHBOARD_SIZE, keptSize, VIEW_SIZES_KEY, type ViewSize, viewSize } from "../../../core/src/app/areaState";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import { placesOf } from "../../../core/src/app/placesKept";
import type { StateFile } from "../../../core/src/app/stateFile";
import { type Disposable, Emitter } from "../../../core/src/events";
import type { ViewPage, ViewSurfaces } from "../../../core/src/ports";
import type { AppHostMessage, AppPageMessage } from "../../../core/src/shared/app";
import { type AreaState, type AreaView, EMPTY_AREA, isTilePageMessage, type TileHostMessage, type TilePageMessage } from "../../../core/src/shared/area";
import type { HostMessage } from "../../../core/src/shared/types";
import { type AppPage, isReady, PageLoad, PageWindow } from "./pageWindow";
import { titleBarStyle } from "./titleBar";
import { fitAnyScreen, fitScreen, keptBounds, onPage, onWayland, type WindowBounds } from "./windows";

export const DEFAULT_BOUNDS: WindowBounds = { ...DASHBOARD_SIZE };
export const DASHBOARD_TITLE = "Talpy Den"; // (its window's: the KWin script that puts it back knows it by it, main.ts)
const STATE_KEY = "ui.dashboard";
const TILE_KINDS = new Set<unknown>(["tile", "tileView", "tileClose", "tileKey"]); // (what the page says of its tiles: TilePageMessage)
const BOUNDS_KEY = "ui.dashboardBounds";
const WRITE_MS = 1000; // (the page's state: written at most this often; the bounds, this long after the last move)
const SIZE_AFTER_SHOW_MS = 100; // (a size asked while hidden: asked again this long after the window shows, once mapped)

// One load of the dashboard's page, as the core's DashboardPages runs it (ViewPage) and as the host's dialogs see it
// (target)
class DashboardPage extends PageLoad implements ViewPage {
  readonly editorTab = false;
  private held: unknown[] | undefined; // (undefined: not held)
  private told = false; // (a session told it something: as VS Code's WebviewPage)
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
    this.told = true;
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
    const next = this.held !== undefined && this.told;
    this.held = undefined;
    for (const m of held) {
      if (this.closed) return;
      this.received.fire(m);
    }
    if (next) this.post({ type: "readAgain" });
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

// The place in kept bounds, when they have one
function keptPlace(saved: unknown): { x?: number; y?: number } {
  const { x, y } = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  return Number.isInteger(x) && Number.isInteger(y) ? { x: x as number, y: y as number } : {};
}

export class AppPages implements ViewSurfaces, Disposable {
  // What the page says of its tiles (AppTiles.receive), never the session's
  tileRoute: ((m: TilePageMessage) => void) | undefined;
  private open: PageWindow<DashboardPage> | undefined; // (the window, while it's open)
  private made = 0; // (the pages' ids)
  private holding = false;
  private ending = false; // (the app quits: closing the window closes it)
  private letGo = false; // (closeWindow: this window's close closes it)
  private stale = false; // (its title bar isn't the setting's now: its next close closes it)
  private wasVisible = false;
  private wasFocused = false;
  private saved: unknown; // (the page's state, as it set it last)
  private dirty = false;
  private lastWrite = 0;
  private stateTimer: ReturnType<typeof setTimeout> | undefined;
  private boundsTimer: ReturnType<typeof setTimeout> | undefined;
  private view: AreaView = "dashboard"; // (the area's view: setView)
  private movedIn: { from: { x: number; y: number }; to: { x: number; y: number } } | undefined; // (fitScreen moved it, X11)
  private sizeOnShow = false; // (its view's size was asked while it was hidden, on Wayland: asked again as it shows)
  private dashWidth = EMPTY_AREA.dashWidth; // (the dashboard's width beside the area: "both"'s first size)
  private sizes: Partial<Record<AreaView, ViewSize>>; // (each view's size, as kept: the dashboard's from ui.dashboardBounds)
  private disposed = false;
  private readonly opened = new Emitter<ViewPage>();
  private readonly focusChanged = new Emitter<void>();
  private readonly readied = new Emitter<AppPage>();
  private readonly closeAsked = new Emitter<void>();
  private readonly shown = new Emitter<void>();
  private readonly loadedPage = new Emitter<AppPage>();
  private readonly visibleChanged = new Emitter<void>();
  private readonly sessionLost = new Emitter<void>();
  readonly onDidOpen = this.opened.event;
  readonly onDidLoseSession = this.sessionLost.event; // (the app's session went: what the page says is held for the next)
  readonly onDidChangeVisible = this.visibleChanged.event; // (visible changed: shown, hidden, minimized, restored, closed)
  readonly onDidLoadPage = this.loadedPage.event; // (a page began loading: its target, what's posted to it waiting till it's ready)
  readonly onDidShow = this.shown.event; // (show was asked: by you, the tray, a second start or a dialog of the host's)
  readonly onDidAskClose = this.closeAsked.event; // (the window was closed, by you or the window manager: it's hidden)
  readonly onDidChangeFocus = this.focusChanged.event; // (focused changed)

  // route: what a page says that's the app's host's (AppHost.receive), with the page it came from; log: the app's;
  // area: the chat area as the app keeps it (its AreaKeeper's), which the page starts with
  constructor(private readonly state: StateFile, private readonly route: (m: AppPageMessage, from: DialogTarget) => void,
              private readonly log: (m: string) => void = () => undefined, private readonly area: () => AreaState = () => EMPTY_AREA) {
    this.saved = state.get<unknown>(STATE_KEY, undefined);
    const bounds = keptBounds(state.get<unknown>(BOUNDS_KEY, undefined), DEFAULT_BOUNDS, false);
    this.sizes = { dashboard: { width: bounds.width, height: bounds.height } };
    const kept = state.get<unknown>(VIEW_SIZES_KEY, undefined);
    for (const view of ["both", "area"] as const) {
      const size = keptSize(kept && typeof kept === "object" ? (kept as Record<string, unknown>)[view] : undefined);
      if (size) this.sizes[view] = size;
    }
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

  // Made once, then shown and focused (its page loaded again if the renderer went too often). Not while the app quits:
  // a window made then (a question of the first start's as the quit lands) would outlive Electron's quit
  async show(): Promise<void> {
    if (this.disposed || this.ending) return;
    this.make().show();
    this.shown.fire(undefined);
  }

  hide(): void {
    this.open?.hide();
  }

  // The window's view (the area's: the dashboard, both, the chat area), and the dashboard's width beside the area: the
  // window takes the view's own size (the one it had in the view before is kept first), where it is, on its screen
  // (moved in at an edge for a larger view, it goes back where it was for the next, unless it was moved meanwhile); made
  // later, it's made at that size. Maximized or full screen, its size is the screen's: left as it is, and it takes the
  // view's size once it's not (sized). On Wayland its place is the compositor's: the size alone. A switch the window
  // isn't resized for (maximized, full screen, its size the view's already) is told to the page (viewSwitchFixed),
  // which ends it at once, as no resize will
  setView(view: AreaView, dashWidth = EMPTY_AREA.dashWidth): void {
    this.dashWidth = dashWidth;
    if (view === this.view || this.disposed) return;
    const win = this.open?.win;
    if (win && !win.isDestroyed()) this.writeBounds();
    this.view = view;
    if (!win || win.isDestroyed()) return;
    if (win.isMaximized() || win.isFullScreen() || !this.sized(win)) this.switchFixed();
  }

  // The window at its view's size (from setView, and as it leaves maximized or full screen): whether that resizes it (a
  // window only moved has no resize for the page to wait for)
  private sized(win: BrowserWindow): boolean {
    const now = win.getNormalBounds();
    const size = viewSize(this.view, this.sizes, this.dashWidth);
    if (onWayland()) {
      const fit = fitAnyScreen(size);
      if (now.width === fit.width && now.height === fit.height) return false;
      win.setSize(fit.width, fit.height);
      // (a hidden window: GNOME's Mutter maps it at the size it had and drops this one, the chat area opened from the
      // tray at the dashboard's 440 px, and kept so: asked again as it shows, and no view's size kept till then)
      if (!win.isVisible()) this.sizeOnShow = true;
      return true;
    }
    // (back where it was before it was moved in, unless it was moved since)
    const moved = this.movedIn;
    const base = moved && now.x === moved.to.x && now.y === moved.to.y ? moved.from : { x: now.x, y: now.y };
    const next = fitScreen({ ...base, ...size });
    this.movedIn = next.x !== base.x || next.y !== base.y ? { from: base, to: { x: next.x, y: next.y } } : undefined;
    const resized = next.width !== now.width || next.height !== now.height;
    if (resized || next.x !== now.x || next.y !== now.y) win.setBounds(next);
    return resized;
  }

  // (to the page, ready: one still loading starts with the view it is, config.area)
  private switchFixed(): void {
    const page = this.open?.page;
    if (page?.ready) page.send({ type: "viewSwitchFixed" } satisfies AppHostMessage);
  }

  // Its page once it's ready, the window made if need be (not shown; not while the app quits, as show)
  ready(): Promise<AppPage> {
    if (!this.disposed && !this.ending) this.make();
    const target = this.target;
    if (target) return Promise.resolve(target);
    return new Promise((resolve) => {
      const once = this.readied.event((page) => {
        once.dispose();
        resolve(page);
      });
    });
  }

  // To the page, what AppTiles tells it of its tiles (waiting till it's ready; none while there's no page)
  postTile(m: TileHostMessage): void {
    this.open?.page?.send(m);
  }

  holdMessages(on: boolean): void {
    const lost = on && !this.holding;
    this.holding = on;
    this.open?.page?.hold(on);
    if (lost) this.sessionLost.fire(undefined);
  }

  // The app quits (before-quit): its window closes when it's closed, as every window of the app
  quitting(): void {
    this.ending = true;
  }

  // The Title bar setting changed (titleBar.ts): a window made with the other bar takes it the next time it opens, at
  // once while it's hidden (one minimized or behind others stays: you have it open)
  restyled(): void {
    if (!this.open) return;
    this.stale = this.open.bar ? titleBarStyle() !== "own" : titleBarStyle() === "own";
    if (this.stale) this.closeWindow();
  }

  // Its window closed for real (the desktop has no tray to bring it back from), unless it was shown again meanwhile:
  // made again when it's shown
  closeWindow(): void {
    if (!this.open?.hidden) return;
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
    this.sessionLost.dispose();
  }

  private make(): PageWindow<DashboardPage> {
    if (this.open) return this.open;
    // (where it was, at its view's size)
    const bounds = { ...keptBounds(this.state.get<unknown>(BOUNDS_KEY, undefined), DEFAULT_BOUNDS, true), ...fitAnyScreen(viewSize(this.view, this.sizes, this.dashWidth)) };
    const open = new PageWindow<DashboardPage>({
      page: "dashboard", title: DASHBOARD_TITLE, bounds,
      // (bothSize: the window's in the "both" view, for a tile added while the area isn't drawn)
      config: () => {
        const area = this.area();
        return { editorTab: false, shell: "app", area, bothSize: viewSize("both", this.sizes, area.dashWidth) };
      },
      state: this.saved,
      load: (contents) => new DashboardPage(`app-${++this.made}`, contents, () => this.visible, this.holding),
      receive: (m, page, readied) => {
        // (the tiles', never the session's: one of their kinds that isn't one of them, nobody's)
        if (TILE_KINDS.has((m as { type?: unknown } | null)?.type)) return void (isTilePageMessage(m) && this.tileRoute?.(m));
        page.receive(m, isReady(m));
        if (readied) this.readied.fire(page.target);
      },
      route: this.route,
      stopped: "The dashboard's page", again: "you open the dashboard", log: this.log,
      place: { key: "dashboard", kept: placesOf(this.state) },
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
    // (out of maximized or full screen: the view's own size, which a switch meanwhile didn't give it)
    const unfixed = () => {
      if (!win.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) this.sized(win);
    };
    win.on("unmaximize", unfixed);
    win.on("leave-full-screen", unfixed);
    // (a size asked while it was hidden: again once it's mapped, SIZE_AFTER_SHOW_MS after it shows)
    win.on("show", () => {
      if (!this.sizeOnShow) return;
      setTimeout(() => {
        this.sizeOnShow = false;
        unfixed();
      }, SIZE_AFTER_SHOW_MS);
    });
    win.on("close", (event) => {
      this.writeBounds();
      if (this.stale) this.letGo = true; // (made anew with the setting's title bar as it shows next)
      if (this.ending || this.disposed || this.letGo) return;
      event.preventDefault(); // (closed by you or the window manager: hidden, till the tray says)
      this.hide();
      this.closeAsked.fire(undefined);
    });
    open.onDidClose(() => {
      this.open = undefined;
      this.letGo = false;
      this.stale = false;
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

  // Where the window is (ui.dashboardBounds), and its size as its view's: the dashboard's there too, both's and the
  // area's in ui.viewSizes (written when it changed)
  private writeBounds(): void {
    clearTimeout(this.boundsTimer);
    this.boundsTimer = undefined;
    const win = this.open?.win;
    if (!win || win.isDestroyed() || this.disposed) return;
    const { x, y, width, height } = win.getNormalBounds();
    const before = this.sizes[this.view];
    // (not a size the window hasn't taken yet, one asked while it was hidden; nor one larger than every screen)
    const fit = fitAnyScreen({ width, height });
    const taken = !this.sizeOnShow && fit.width === width && fit.height === height;
    if (taken) this.sizes[this.view] = { width, height };
    const dashboard = this.sizes.dashboard ?? DEFAULT_BOUNDS;
    // (on Wayland, Electron's place is always 0,0: the one kept stays)
    const place = onWayland() ? keptPlace(this.state.get<unknown>(BOUNDS_KEY, undefined)) : { x, y };
    void this.state.update(BOUNDS_KEY, { ...place, width: dashboard.width, height: dashboard.height }).catch(() => undefined);
    if (!taken || this.view === "dashboard" || (before?.width === width && before.height === height)) return;
    const { both, area } = this.sizes;
    void this.state.update(VIEW_SIZES_KEY, { ...(both ? { both } : {}), ...(area ? { area } : {}) }).catch(() => undefined);
  }
}

// A second start of the app (Electron's second-instance, with that start's argv): the dashboard brought up, but with
// --hidden (the autostart entry's), which never shows anything; one before the app is ready waits for it
export class SecondStarts {
  private pending = false;
  private pages: { show(): Promise<void> } | undefined;

  started(argv: readonly string[]): void {
    if (argv.includes("--hidden")) return;
    if (this.pages) void this.pages.show();
    else this.pending = true;
  }

  // The app ready, its dashboard there: a second start that waited shows it now (whether one did)
  ready(pages: { show(): Promise<void> }): boolean {
    this.pages = pages;
    if (!this.pending) return false;
    this.pending = false;
    void pages.show();
    return true;
  }
}
