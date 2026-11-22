// The app's windows: each loads one of its pages (talpy://ui/<page>.html) with the preload, locked down
// (security.ts webPreferences), and answers its page's preload: its config (what the page starts with: the
// dashboard's window.TALPY_DEN, a chat's window.CLAUDE_CHAT), the state the page set last (VS Code's getState across a
// reload) and the theme; the theme again whenever the system's changes (nativeTheme). The window keeps its own title
// (not the page's). Every message from a page is taken only from the main frame of one of the app's pages
// (fromPage); one that isn't is dropped (a synchronous one answered null). Its background is its page's, as theme.css
// has it for the system's theme (useTheme), from before the page paints and on each change of the theme.
//
// What the dashboard's window (dashboard.ts AppPages) and each Talpy Chat window (chats.ts AppChats) have alike
// (PageWindow):
// - Its page, one per document (PageLoad): a page's document begins as its preload asks for its config
//   (talpy:config), which closes the one before (onDidClose: the dialogs drawn on it answer as Escape). A navigation
//   that starts (did-start-navigation) isn't one: a link the page follows comes first as that, then will-navigate
//   cancels it (security.ts hands it to the browser) and the document stays. What's posted to a page before its script
//   said "ready" waits for it, in order (a thousand at most), as VS Code's webview holds what's posted before it loads.
// - What the page says: the app's (isAppPageMessage: its dialogs' answers, the app's own) goes to route (the AppHost),
//   with the page's target (AppPage), never to the session; the rest to the window's owner.
// - The renderer gone (it crashed or was killed): the page goes, and loads again, RELOADS_MAX times a minute at most.
//   Past that the window stays as Chromium leaves it, its background and nothing on it, and the log says so once; the
//   page loads again when the window is brought up (show), the count started over.
// - Its view as its events say: shown, minimized, focused (onDidChangeView on each of them).
// - Its bounds as kept: a window's size (and its place, when it's on a screen still) or the first time's (keptBounds).
//
// TALPY_DEN_APP_OFFSCREEN=1 (the smoke tests only): every window is offscreen and never shown, so nothing shows on the
// tests' display; show() and hide() say what the window manager would (shown and focused, the window that had the
// focus told it lost it; or neither).

import * as fs from "node:fs";
import * as path from "node:path";
import { BrowserWindow, type IpcMainEvent, nativeTheme, screen, type WebContents } from "electron";
import type { DialogTarget } from "../../../core/src/app/dialogs";
import { Emitter, type Event } from "../../../core/src/events";
import { type AppHostMessage, type AppPageMessage, isAppPageMessage } from "../../../core/src/shared/app";
import type { DialogHostMessage } from "../../../core/src/shared/dialogs";
import { SCHEME } from "./pages";
import { webPreferences } from "./security";

export const OFFSCREEN = process.env.TALPY_DEN_APP_OFFSCREEN === "1"; // tests only
export const PAGES = `${SCHEME}://ui/`;
const PRELOAD = path.join(__dirname, "preload.js"); // (dist/preload.js, beside dist/main.js)
export const WAITING_MAX = 1000; // (posts kept for a page that isn't ready yet)
const RELOADS_MAX = 3; // (the renderer gone: loaded again this many times a minute at most)
const RELOADS_MS = 60000;

const NEVER: Event<never> = () => ({ dispose: () => undefined });

export type PageName = "dashboard" | "chat";

// A window's size, and where it is when that's known (none: the window manager places it)
export interface WindowBounds { width: number; height: number; x?: number; y?: number }

// What a page's preload asks first (talpy:config), synchronously
export interface PageStart { page: PageName; config: unknown; state: unknown; dark: boolean }

// Whether an IPC message came from one of the app's pages: the main frame of a page at talpy://ui/
export function fromPage(event: IpcMainEvent): boolean {
  const frame = event.senderFrame;
  return !!frame && frame.parent === null && frame.url.startsWith(PAGES);
}

// listener for channel's messages from contents' page, checked (fromPage) first
export function onPage(contents: WebContents, channel: string, listener: (event: IpcMainEvent, ...args: unknown[]) => void): void {
  contents.ipc.on(channel, (event, ...args) => {
    if (fromPage(event)) listener(event, ...args);
    else event.returnValue = null;
  });
}

// The open windows, each told when the system's theme changes (one listener on nativeTheme for them all: ten chat
// windows and the dashboard are more than an emitter's listeners before Node warns of a leak)
const themed = new Set<() => void>();
const themeChanged = () => {
  for (const theme of [...themed]) theme();
};

export function makeWindow(o: { page: PageName; title: string; bounds: WindowBounds; config: unknown; state: unknown }): BrowserWindow {
  const shade = background(o.page, nativeTheme.shouldUseDarkColors);
  const win = new BrowserWindow({
    ...o.bounds,
    ...(shade ? { backgroundColor: shade } : {}),
    title: o.title,
    show: false,
    minWidth: 280,
    minHeight: 240,
    autoHideMenuBar: true,
    webPreferences: webPreferences(PRELOAD, OFFSCREEN),
  });
  const contents = win.webContents;
  let state = o.state;
  onPage(contents, "talpy:config", (event) => {
    const start: PageStart = { page: o.page, config: o.config, state, dark: nativeTheme.shouldUseDarkColors };
    event.returnValue = start;
  });
  onPage(contents, "talpy:state", (_event, next) => {
    state = next;
  });
  win.on("page-title-updated", (event) => event.preventDefault());
  const theme = () => {
    const now = background(o.page, nativeTheme.shouldUseDarkColors);
    if (now && !win.isDestroyed()) win.setBackgroundColor(now);
    if (!contents.isDestroyed()) contents.send("talpy:theme", nativeTheme.shouldUseDarkColors);
  };
  themed.add(theme);
  if (themed.size === 1) nativeTheme.on("updated", themeChanged);
  win.once("closed", () => {
    themed.delete(theme);
    if (!themed.size) nativeTheme.off("updated", themeChanged);
  });
  void win.loadURL(`${PAGES}${o.page}.html`).catch(() => undefined); // (a load that fails: did-fail-load; the window stays)
  return win;
}

// The bounds kept for a window (saved: as the state file has them), when they're a window's size and, with place, where
// it is when that's on a screen still; else first's (the window manager places it)
export function keptBounds(saved: unknown, first: WindowBounds, place: boolean): WindowBounds {
  if (!saved || typeof saved !== "object") return { ...first };
  const { x, y, width, height } = saved as Record<string, unknown>;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
  if (!whole(width) || !whole(height) || width < 280 || height < 240 || width > 16384 || height > 16384) return { ...first };
  const onScreen = place && whole(x) && whole(y) && screen.getAllDisplays().some(({ workArea: a }) =>
    x < a.x + a.width && x + width > a.x && y < a.y + a.height && y + height > a.y);
  return onScreen ? { width, height, x: x as number, y: y as number } : { width, height };
}

// A page of the app's (the dashboard's, a Talpy Chat window's): the host's dialogs and the app's own messages go to it
export interface AppPage extends DialogTarget { post(m: AppHostMessage): void }

// Whether a page's message is its script saying it's "ready"
export const isReady = (m: unknown): boolean => !!m && typeof m === "object" && (m as { type?: unknown }).type === "ready";

// One load of a window's page (one document): ready once its script said "ready", what's posted before then waiting for
// it; its target, the page as the app's host sees it, closes with it. modal: a modal message box of the app's host is
// drawn on it (posted, and neither answered nor closed yet), which holds the window's keys, as VS Code's dialog does
export class PageLoad {
  ready = false;
  readonly target: AppPage;
  protected closed = false;
  private waiting: unknown[] = []; // (posted before it's ready)
  private readonly modals = new Set<number>(); // (the modal boxes' ids)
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
    for (const m of waiting) if (!this.contents.isDestroyed()) this.contents.send("talpy:message", m);
    return true;
  }

  get modal(): boolean {
    return this.modals.size > 0;
  }

  send(m: unknown): void {
    if (this.closed || this.contents.isDestroyed()) return;
    if (!this.ready && this.waiting.length >= WAITING_MAX) return;
    // (a message of the host's dialogs: a modal box drawn, or one closed)
    const told = m as DialogHostMessage;
    if (told.type === "dialog" && told.dialog.kind === "message" && told.dialog.modal) this.modals.add(told.dialog.id);
    else if (told.type === "dialogClose") this.modals.delete(told.id);
    if (this.ready) this.contents.send("talpy:message", m);
    else this.waiting.push(m);
  }

  // What the page said that's the app's host's: a box it answered is gone
  answered(m: AppPageMessage): void {
    if (m.type === "dialogAnswer") this.modals.delete(m.id);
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
  config: unknown;
  state: unknown;
  load(contents: WebContents): P; // the page of a document that began in the window
  // what its page says that's the session's; readied: it said "ready", the first time (what waited for it went first)
  receive(m: unknown, page: P, readied: boolean): void;
  route(m: AppPageMessage, from: AppPage): void; // what its page says that's the app's host's
  stopped: string; // its page, as the log names it once its renderer went too often ("The dashboard's page")
  again: string; // when it loads again then ("you open the dashboard")
  log(m: string): void;
}

// (where the window manager's focus would be in the smoke tests, where an offscreen window can't say it)
let offscreenFocus: { viewed(change: { focus: boolean }): void } | undefined;

// A window of the app's with its page (makeWindow), as its owner works it
export class PageWindow<P extends PageLoad> {
  readonly win: BrowserWindow;
  private current: P | undefined;
  private shown = false;
  private minimized = false;
  private hasFocus = false;
  private closed = false;
  private gone: number[] = []; // (when the renderer went, the last minute's)
  private stopped = false; // (gone too often: not loaded again till it's shown)
  private readonly changed = new Emitter<void>();
  private readonly loaded = new Emitter<P>();
  private readonly ended = new Emitter<void>();
  readonly onDidChangeView = this.changed.event; // shown, hidden, minimized, restored, focused or blurred (each one)
  readonly onDidLoad = this.loaded.event; // a document began in it: its page (the one before closed first)
  readonly onDidClose = this.ended.event; // the window closed (its page first)

  constructor(private readonly o: PageWindowOptions<P>) {
    const win = makeWindow(o);
    this.win = win;
    const contents = win.webContents;
    contents.on("render-process-gone", () => this.rendererGone(contents));
    onPage(contents, "talpy:config", () => this.load(contents));
    onPage(contents, "talpy:post", (_event, m) => this.said(m));
    win.on("show", () => this.viewed({ shown: true }));
    win.on("hide", () => this.viewed({ shown: false }));
    win.on("minimize", () => this.viewed({ minimized: true }));
    win.on("restore", () => this.viewed({ minimized: false }));
    win.on("focus", () => this.viewed({ focus: true }));
    win.on("blur", () => this.viewed({ focus: false }));
    win.on("closed", () => {
      this.unload();
      this.closed = true;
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

  // shown and not minimized
  get visible(): boolean {
    return !this.closed && this.shown && !this.minimized;
  }

  get focused(): boolean {
    return !this.closed && this.hasFocus;
  }

  // Shown and focused (restored first), its page loaded again if the renderer went too often (the count started over)
  show(): void {
    if (this.closed) return;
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
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }

  hide(): void {
    if (this.closed) return;
    if (!OFFSCREEN) return this.win.hide();
    if (offscreenFocus === this) offscreenFocus = undefined;
    this.viewed({ shown: false, focus: false });
  }

  close(): void {
    if (!this.closed && !this.win.isDestroyed()) this.win.close();
  }

  // (OFFSCREEN's focus moving to another window comes here too)
  viewed(change: { shown?: boolean; minimized?: boolean; focus?: boolean }): void {
    if (this.closed) return;
    if (change.shown !== undefined) this.shown = change.shown;
    if (change.minimized !== undefined) this.minimized = change.minimized;
    if (change.focus !== undefined) this.hasFocus = change.focus;
    this.changed.fire(undefined);
  }

  // A document began in the window (its preload asked for its config): a page of its own
  private load(contents: WebContents): void {
    this.unload();
    const page = this.o.load(contents);
    this.current = page;
    this.loaded.fire(page);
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
    if (isAppPageMessage(m)) {
      page.answered(m);
      return this.o.route(m, page.target);
    }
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

// The background VS Code paints behind each page (theme.css: the side bar's behind the dashboard, an editor
// tab's behind Talpy Chat's page), read once from the ui folder's theme.css (useTheme)
type Backgrounds = Record<"dark" | "light", { sideBar?: string; editor?: string }>;
let backgrounds: Backgrounds | undefined;

export function themeBackgrounds(css: string): Backgrounds {
  const of = (theme: "dark" | "light") => {
    const block = new RegExp(`html\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    const value = (name: string) => new RegExp(`--vscode-${name}:\\s*([^;]+);`).exec(block)?.[1].trim();
    return { sideBar: value("sideBar-background"), editor: value("editor-background") };
  };
  return { dark: of("dark"), light: of("light") };
}

// The pages' theme.css (main.ts: the ui folder's), whose backgrounds the windows take
export function useTheme(file: string): void {
  try {
    backgrounds = themeBackgrounds(fs.readFileSync(file, "utf8"));
  } catch {
    backgrounds = undefined; // (none: Electron's own background)
  }
}

function background(page: PageName, dark: boolean): string | undefined {
  const theme = backgrounds?.[dark ? "dark" : "light"];
  return page === "chat" ? theme?.editor : theme?.sideBar;
}
