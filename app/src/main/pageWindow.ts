// What the app's windows have alike, the dashboard's (dashboard.ts AppPages) and each Talpy Chat window (chats.ts
// AppChats): a window (windows.ts makeWindow) with its page, one load at a time (PageWindow).
// - Its page, one per document (PageLoad): a page's document begins as its preload asks for its config
//   (talpy:config), which closes the one before (onDidClose: the dialogs drawn on it answer as Escape). A navigation
//   that starts (did-start-navigation) isn't one: a link the page follows comes first as that, then will-frame-navigate
//   cancels it (security.ts hands it to the browser) and the document stays. What's posted to a page before its script
//   said "ready" waits for it, in order (a thousand at most), as VS Code's webview holds what's posted before it loads.
// - What the page says: the app's (isAppPageMessage: its dialogs' answers, the app's own) goes to route (the AppHost),
//   with the page's target (AppPage), never to the session; the rest to the window's owner.
// - The renderer gone (it crashed or was killed): the page goes, and loads again, RELOADS_MAX times a minute at most.
//   Past that the window stays as Chromium leaves it, its background and nothing on it, and the log says so once; the
//   page loads again when the window is brought up (show), the count started over.
// - Its view as its events say: shown, minimized, focused (onDidChangeView on each of them); and as its page's document
//   says (the preload's talpy:visible, its visibilityState): on Wayland Electron isn't told a window was minimized (no
//   minimize event there: electron.d.ts), so a window shown whose document is hidden counts as unseen too (a new
//   document is seen till it says). In the smoke tests (OFFSCREEN) show() and hide() say what the window manager would:
//   shown and focused, the window that had the focus told it lost it; or neither (an offscreen document isn't asked).
// - And as KWin says (kwin.ts AppKWin, viewed's kwinSeen): a window KWin says nobody sees
//   (minimized by KWin, on another desktop, hidden by Show Desktop, covered all over by other windows) isn't visible,
//   so its page draws nothing and nothing's read for it, as when it's hidden; null, KWin said nothing (or its word was
//   lost): seen. A window shown is a new one for KWin (Chromium makes its toplevel anew as it shows it): seen till KWin
//   says otherwise. Each window shown is told (windowsShown: AppKWin finds which of KWin's windows it is by its title),
//   and the app's windows shown now are mappedWindows().
// - Its place (WindowPlace, given by its owner: the dashboard's, a chat window's by its chat), kept
//   across restarts in the app's state (core's placesKept.ts, one per state file: placesOf): on Wayland AppKWin answers
//   KWin's script with it as KWin gets the window, and keeps where KWin says it went (kwin.ts); a chat window with none
//   goes beside the dashboard (dashboardBounds: the dashboard's window while it's shown, not minimized, maximized or
//   full screen).
// - show() on Wayland maps anew (hides, then shows) a window that's mapped but not focused while no window of the app's
//   has the focus (a tray's click, a notification's, another app in front): focus() alone doesn't bring one up then (no
//   activation token: KWin's focus-stealing prevention flashes its task bar entry), and KWin focuses a window as it
//   maps, placing it anew (back where it was, on Plasma: the KWin script of core's windowPlaces.ts puts a window the
//   app hid and shows again where KWin had it, the dashboard brought back from the tray too). While one of the app's
//   windows has the focus (Open Side by Side from a chat's window, a
//   chat opened from the dashboard), focus() alone: Chromium asks the compositor by xdg-activation, with the token of
//   that focused window's last input, which KWin grants; and the window stays where it is.
//   Should it not be granted, the window stays where it is, unfocused, never moved
//   (remapsOnShow). A window minimized by its own title bar (GNOME: Electron knows it), restored and mapped anew: Wayland
//   has no request to unminimize. On X11, restore() and focus() do.
// - On GNOME with Wayland (useActivation), a show that comes from a click on the tray (its icon or a menu item:
//   activationGiven) neither: GNOME's AppIndicator extension gives the app an xdg-activation token with the click
//   (ProvideXdgActivationToken, as Plasma's tray does), Chromium activates the window with it (restore(), show()), and
//   Mutter brings it up where it is, unminimized. Mapped anew it would go where Mutter places a new window: Mutter 46
//   (Ubuntu 24.04) at the screen's top left, GNOME 48 and later in its middle (center-new-windows), not where it was. No
//   focus within ACTIVATION_MS (no token after all: Mutter only marks the window as wanting attention), it's mapped
//   anew. Every other show maps anew as above: without a token (a second start from a terminal, the global shortcut, a
//   notification) Mutter doesn't bring a window up. A window's first show there, its page still loading, asks for no
//   activation (showInactive) while none of the app's windows has the focus (the app's start), unless a tray's click
//   gave a token: Chromium asks Mutter for an activation token for it and drops each one that comes before the window's
//   first frame is drawn, asking again, and GNOME 48 and earlier (Ubuntu 24.04's 46) show their busy cursor for every
//   token never used, 15 s, over the desktop and the shell. Mutter focuses a new window as it maps all the same, unless
//   focus-new-windows is 'strict': so one opened from a focused window of the app is activated (its token is from
//   that window, and is used).
// - Made while the Title bar setting is the app's own (titleBar.ts titleBarStyle): no frame of the desktop's; its page
//   draws the bar, is told how the window is (focused as viewed() has it, maximized: WindowState, once each change), and
//   what it asks of the window (windowAct: its buttons and its menu) the window does; the desktop's right-click on the
//   bar's drag region (system-context-menu) opens the page's menu there instead of the desktop's (appWindowMenu).

import type { BrowserWindow, WebContents } from "electron";
import type { BesideWant, Rect } from "../../../core/src/app/beside";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import type { PlaceKey, PlacesKept } from "../../../core/src/app/placesKept";
import { Emitter, type Event } from "../../../core/src/events";
import { type AppHostMessage, type AppPageMessage, isAppPageMessage, isFramesPageMessage, isWindowPageMessage } from "../../../core/src/shared/app";
import { FrameMemory } from "./frameMemory";
import { titleBarStyle, WindowState } from "./titleBar";
import { makeWindow, OFFSCREEN, onPage, onWayland, type PageName, type WindowBounds } from "./windows";

export const WAITING_MAX = 1000; // (posts kept for a page that isn't ready yet)
const RELOADS_MAX = 3; // (the renderer gone: loaded again this many times a minute at most)
const RELOADS_MS = 60000;

const NEVER: Event<never> = () => ({ dispose: () => undefined });

// A page of the app's (the dashboard's, a Talpy Chat window's): the host's dialogs and the app's own messages go to it
export interface AppPage extends DialogTarget { post(m: AppHostMessage): void }

// Whether a page's message is its script saying it's "ready"
export const isReady = (m: unknown): boolean => !!m && typeof m === "object" && (m as { type?: unknown }).type === "ready";

// One load of a window's page (one document): ready once its script said "ready", what's posted before then waiting for
// it; its target, the page as the app's host sees it, closes with it
export class PageLoad {
  ready = false;
  readonly target: AppPage;
  protected closed = false;
  private waiting: unknown[] = []; // (posted before it's ready)
  private readonly gone = new Emitter<void>();
  readonly onDidClose = this.gone.event;

  constructor(private readonly contents: WebContents) {
    // (what the page says that's the host's comes to the host through route: onDidReceive never fires)
    this.target = { post: (m) => this.send(m), onDidReceive: NEVER, onDidClose: this.gone.event };
  }

  // Its script said "ready": what waited goes first, in order. True when it became ready now
  readied(): boolean {
    if (this.closed || this.ready) return false;
    this.ready = true;
    const waiting = this.waiting;
    this.waiting = [];
    for (const m of waiting) this.send(m);
    return true;
  }

  send(m: unknown): void {
    if (this.closed || this.contents.isDestroyed()) return;
    if (this.ready) this.contents.send("talpy:message", m);
    else if (this.waiting.length < WAITING_MAX) this.waiting.push(m);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.waiting = [];
    this.gone.fire(undefined);
    this.gone.dispose();
  }
}

export interface PageWindowOptions<P extends PageLoad> {
  page: PageName;
  title: string;
  bounds: WindowBounds;
  config: unknown | (() => unknown); // (a function: asked as each page begins)
  state: unknown;
  load(contents: WebContents): P; // the page of a document that began in the window
  // what its page says that's the session's; readied: it said "ready", the first time (what waited for it went first)
  receive(m: unknown, page: P, readied: boolean): void;
  route(m: AppPageMessage, from: AppPage): void; // what its page says that's the app's host's
  stopped: string; // its page, as the log names it once its renderer went too often ("The dashboard's page")
  again: string; // when it loads again then ("you open the dashboard")
  log(m: string): void;
  place?: WindowPlace; // where it goes as it opens, kept across restarts (see above)
}

// A window's place, as its owner gives it: its key (read as it's needed: a chat that moved to a new id has its new
// one), the places kept (placesOf the app's state), and for a chat window with no kept place, what it wants beside the
// dashboard
export interface WindowPlace {
  readonly key: PlaceKey;
  readonly kept: PlacesKept;
  readonly beside?: BesideWant;
}

// GNOME with Wayland: a show brought up by the activation token a tray click gave (see above), while one may be there:
// Chromium uses it for the next activation of any window, so the next show takes it, TOKEN_MS after the click at most
let activates = false;
let tokenGivenAt = -Infinity;
const TOKEN_MS = 2000; // (a show from a tray's chat item comes through the core: well within this)
const ACTIVATION_MS = 400; // (a window activated is focused within a frame or two)

export function useActivation(on: boolean): void {
  activates = on;
}

// A click on the tray: its host gave the app an activation token with it (GNOME's AppIndicator extension, Plasma)
export function activationGiven(): void {
  tokenGivenAt = Date.now();
}

// (whether a token is likely there for this show, which takes it: every show activates)
function takeToken(): boolean {
  const given = activates && Date.now() - tokenGivenAt <= TOKEN_MS;
  tokenGivenAt = -Infinity;
  return given;
}

// A tray click that shows none of the app's windows (Quit Talpy Den, Refresh, Show Hidden … Again, a level, the usage
// page, the click on the icon that hides the dashboard; a Default Claude Account item, unless it asks), on GNOME with
// Wayland: its token is no show's, and GNOME shows its loading cursor for it, 15 s (after the app is gone, for Quit),
// unless a window takes it. The app's window that has the focus takes it (focus(): Chromium activates it with the
// token, nothing changes on screen), then what the click does goes on (then). The shell's menu took the focus as it
// opened, and gives it back as it closes, which can come just after the click: with none of the app's windows focused
// yet, one that gets the focus within TAKE_FOCUS_MS takes it; with none, the token stays (the next show takes it, as
// before, TOKEN_MS after the click at most).
const TAKE_FOCUS_MS = 150;

export function focusedTakesToken(then: () => void = () => undefined): void {
  const given = tokenGivenAt;
  const there = () => activates && tokenGivenAt === given && Date.now() - given <= TOKEN_MS; // (no show took it meanwhile)
  if (!there()) return then();
  const take = (win: BrowserWindow) => {
    tokenGivenAt = -Infinity;
    win.focus();
  };
  const open: BrowserWindow[] = [];
  for (const w of mapped) if (w instanceof PageWindow && !w.isClosed && !w.win.isDestroyed()) open.push(w.win);
  const focused = open.find((win) => win.isFocused());
  if (focused || !open.length) {
    if (focused) take(focused);
    return then();
  }
  const takes = open.map((win) => {
    const now = () => done(win);
    win.once("focus", now);
    return () => void (win.isDestroyed() || win.off("focus", now));
  });
  const timer = setTimeout(() => done(undefined), TAKE_FOCUS_MS);
  function done(win: BrowserWindow | undefined): void {
    clearTimeout(timer);
    for (const off of takes) off();
    if (win && !win.isDestroyed() && there()) take(win);
    then();
  }
}

// (where the window manager's focus would be in the smoke tests, where an offscreen window can't say it)
let offscreenFocus: { viewed(change: { focus: boolean }): void } | undefined;

// The app's windows that have the focus, as their focus and blur say (one at most, but a blur may come after the next
// one's focus)
const focusedWindows = new Set<object>();
export function appFocused(): boolean {
  return focusedWindows.size > 0;
}

// One of the app's windows, as KWin's word reaches it (kwin.ts AppKWin): a PageWindow
export interface ShownWindow {
  readonly title: string;
  readonly isClosed: boolean;
  readonly kwinSeen: boolean | null;
  readonly onDidClose: Event<void>;
  readonly place: WindowPlace | undefined;
  viewed(change: { kwinSeen: boolean | null }): void;
}

// The app's windows shown now (their show event; not hidden or closed since), and each one as it's shown
const mapped = new Set<ShownWindow>();
const shownNow = new Emitter<ShownWindow>();
export const windowsShown: Event<ShownWindow> = shownNow.event;
export function mappedWindows(): ShownWindow[] {
  return [...mapped];
}

// The dashboard's window, for a chat window that opens beside it: its bounds (Electron's: on Wayland its size, its place
// being 0,0), while it's shown and not minimized, maximized or full screen; else undefined
export function dashboardBounds(): Rect | undefined {
  for (const w of mapped) {
    if (!(w instanceof PageWindow) || w.place?.key !== "dashboard") continue;
    const win: BrowserWindow = w.win;
    if (w.isClosed || win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return undefined;
    return win.getNormalBounds();
  }
  return undefined;
}

// Whether show() maps a window anew (see above): on Wayland, mapped and not focused, and no window of the app's has the
// focus to ask for it
export function remapsOnShow(o: { wayland: boolean; mapped: boolean; focused: boolean; appFocused: boolean }): boolean {
  return o.wayland && o.mapped && !o.focused && !o.appFocused;
}

// A window of the app's with its page (makeWindow), as its owner works it
export class PageWindow<P extends PageLoad> implements ShownWindow {
  readonly win: BrowserWindow;
  // (its own title bar's: how the window is, told to its page; none with the desktop's frame)
  readonly bar: WindowState | undefined;
  private readonly frames: FrameMemory;
  private current: P | undefined;
  private shown = false;
  private everShown = false; // (shown before: its first show on GNOME with Wayland is inactive, see above)
  private minimized = false;
  private documentSeen = true; // (its page's document says it's seen: talpy:visible)
  private kwinSays: boolean | null = null; // (whether KWin says anyone sees it; null: KWin said nothing)
  private hasFocus = false;
  private closed = false;
  private activating: { timer: NodeJS.Timeout; focused: () => void } | undefined; // (a show by activation, till it's focused)
  private gone: number[] = []; // (when the renderer went, the last minute's)
  private stopped = false; // (gone too often: not loaded again till it's shown)
  private readonly changed = new Emitter<void>();
  private readonly loaded = new Emitter<P>();
  private readonly ended = new Emitter<void>();
  readonly onDidChangeView = this.changed.event; // shown, hidden, minimized, restored, focused or blurred (each one)
  readonly onDidLoad = this.loaded.event; // a document began in it: its page (the one before closed first)
  readonly onDidClose = this.ended.event; // the window closed (its page first)

  constructor(private readonly o: PageWindowOptions<P>) {
    // (its frame as the setting is now: fixed for the window's life)
    const own = titleBarStyle() === "own";
    let bar: WindowState | undefined;
    const win = makeWindow({ ...o, ...(own ? { titleBar: () => bar!.started() } : {}) });
    this.win = win;
    if (own) {
      bar = new WindowState(win, () => this.focused, (m) => this.current?.send(m),
        { offscreen: OFFSCREEN, minimized: () => this.viewed({ minimized: true, focus: false }), seen: () => this.visible });
      this.bar = bar;
      // (the desktop's right-click on the bar's drag region: the page's menu, not the desktop's window menu)
      win.on("system-context-menu", (event) => {
        event.preventDefault();
        this.current?.send({ type: "appWindowMenu", ...bar!.menuAt() } satisfies AppHostMessage);
      });
    }
    const contents = win.webContents;
    this.frames = new FrameMemory(contents, () => this.current?.send({ type: "framesEnded" } satisfies AppHostMessage), o.log);
    contents.on("render-process-gone", () => this.rendererGone(contents));
    onPage(contents, "talpy:config", () => this.load(contents));
    onPage(contents, "talpy:post", (_event, m) => this.said(m));
    onPage(contents, "talpy:visible", (_event, seen) => {
      if (typeof seen === "boolean" && !OFFSCREEN) this.viewed({ documentSeen: seen });
    });
    win.on("show", () => {
      this.everShown = true;
      mapped.add(this);
      this.viewed({ shown: true, kwinSeen: null }); // (a new window for KWin)
      shownNow.fire(this);
    });
    win.on("hide", () => {
      mapped.delete(this);
      this.viewed({ shown: false });
    });
    win.on("minimize", () => this.viewed({ minimized: true }));
    win.on("restore", () => this.viewed({ minimized: false }));
    win.on("focus", () => this.viewed({ focus: true }));
    win.on("blur", () => this.viewed({ focus: false }));
    win.on("closed", () => {
      this.settled();
      this.unload();
      this.closed = true;
      focusedWindows.delete(this);
      mapped.delete(this);
      if (offscreenFocus === this) offscreenFocus = undefined;
      this.ended.fire(undefined);
      this.changed.dispose();
      this.loaded.dispose();
      this.ended.dispose();
    });
  }

  // Its page, while a document is there
  get page(): P | undefined {
    return this.current;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  // shown and not minimized, its document seen, and KWin doesn't say nobody sees it
  get visible(): boolean {
    return !this.closed && this.shown && !this.minimized && this.documentSeen && this.kwinSays !== false;
  }

  // Hidden or never shown: in the tray (one minimized or covered isn't: you have it open)
  get hidden(): boolean {
    return !this.shown;
  }

  // What KWin says of it (viewed's kwinSeen): null when it said nothing
  get kwinSeen(): boolean | null {
    return this.kwinSays;
  }

  // Its place, as its owner gave it (none: KWin's own, always)
  get place(): WindowPlace | undefined {
    return this.o.place;
  }

  // Its title, as KWin has it
  get title(): string {
    return this.closed || this.win.isDestroyed() ? "" : this.win.getTitle();
  }

  get focused(): boolean {
    return !this.closed && this.hasFocus;
  }

  // Shown and focused (restored first), its page loaded again if the renderer went too often (the count started over)
  show(): void {
    if (this.closed) return;
    this.settled();
    if (this.stopped) {
      this.stopped = false;
      this.gone = [];
      if (!this.win.webContents.isDestroyed()) this.win.webContents.reload();
    }
    if (OFFSCREEN) {
      const before = offscreenFocus;
      offscreenFocus = this;
      if (before && before !== this) before.viewed({ focus: false });
      return this.viewed({ shown: true, minimized: false, focus: true });
    }
    const token = takeToken();
    const minimized = this.win.isMinimized();
    // (on Wayland a window minimized by its own title bar, which Chromium draws on GNOME: Electron knows it's minimized,
    // and Wayland has no request to bring it back, so restore() alone brings it back only by an activation Mutter
    // grants; mapped anew, it's back, as the remap below: GNOME 46 to 51)
    if (minimized) this.win.restore();
    const remap = minimized ? onWayland()
      : remapsOnShow({ wayland: onWayland(), mapped: this.win.isVisible(), focused: this.win.isFocused(), appFocused: focusedWindows.size > 0 });
    if (remap && token) {
      // (GNOME, a tray's click: activated with its token, where it is; restore() activated a minimized one already)
      if (!minimized) this.win.show();
      return this.awaitActivation();
    }
    if (remap) this.win.hide(); // (mapped anew: see above)
    // (its first show on GNOME while none of the app's windows has the focus: see above)
    if (activates && !token && !this.everShown && focusedWindows.size === 0) return this.win.showInactive();
    this.win.show();
    this.win.focus();
  }

  hide(): void {
    if (this.closed) return;
    this.settled();
    if (!OFFSCREEN) return this.win.hide();
    if (offscreenFocus === this) offscreenFocus = undefined;
    this.viewed({ shown: false, focus: false });
  }

  close(): void {
    if (!this.closed && !this.win.isDestroyed()) this.win.close();
  }

  // (OFFSCREEN's focus moving to another window comes here too)
  viewed(change: { shown?: boolean; minimized?: boolean; focus?: boolean; documentSeen?: boolean; kwinSeen?: boolean | null }): void {
    if (this.closed) return;
    if (change.shown !== undefined) this.shown = change.shown;
    if (change.minimized !== undefined) this.minimized = change.minimized;
    if (change.documentSeen !== undefined) this.documentSeen = change.documentSeen;
    if (change.kwinSeen !== undefined) this.kwinSays = change.kwinSeen;
    if (change.focus !== undefined) this.hasFocus = change.focus;
    if (this.hasFocus) focusedWindows.add(this);
    else focusedWindows.delete(this);
    this.bar?.changed(); // (its bar told when the focus came or went)
    this.changed.fire(undefined);
  }

  // Brought up by an activation (show, above): focused soon, where it is; not within ACTIVATION_MS, the token wasn't
  // there after all, and it's mapped anew, as without one (unless it was hidden, shown again or closed meanwhile)
  private awaitActivation(): void {
    const focused = () => this.settled();
    const timer = setTimeout(() => {
      this.settled();
      if (this.closed || this.win.isDestroyed() || this.hasFocus || !this.win.isVisible()) return;
      this.win.hide();
      this.win.show();
      this.win.focus();
    }, ACTIVATION_MS);
    this.win.once("focus", focused);
    this.activating = { timer, focused };
  }

  // (a show by activation no longer waited for)
  private settled(): void {
    const a = this.activating;
    if (!a) return;
    this.activating = undefined;
    clearTimeout(a.timer);
    if (!this.win.isDestroyed()) this.win.off("focus", a.focused);
  }

  // A document began in the window (its preload asked for its config): a page of its own
  private load(contents: WebContents): void {
    this.unload();
    this.frames.draws(false);
    if (!this.documentSeen) this.viewed({ documentSeen: true }); // (a new document: seen till it says)
    const page = this.o.load(contents);
    this.current = page;
    this.loaded.fire(page);
  }

  // The page there is goes (the next document began, the renderer's gone, the window closed; its owner's gone)
  unload(): void {
    const page = this.current;
    this.current = undefined;
    page?.close();
  }

  private said(m: unknown): void {
    const page = this.current;
    if (!page) return;
    if (isWindowPageMessage(m)) return this.bar?.act(m.act); // (its own bar's: the window's, nobody else's)
    if (isFramesPageMessage(m)) return this.frames.draws(m.on);
    if (isAppPageMessage(m)) return this.o.route(m, page.target);
    const readied = isReady(m) && page.readied();
    this.o.receive(m, page, readied);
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
    this.o.log(`${this.o.stopped} stopped ${this.gone.length} times within a minute; it isn't loaded again till ${this.o.again}`);
  }
}
