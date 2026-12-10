// The app's windows: each loads one of its pages (talpy://ui/<page>.html) with the preload, locked down
// (security.ts webPreferences), and answers its page's preload: its config (what the page starts with: the
// dashboard's window.TALPY_DEN, a chat's window.CLAUDE_CHAT; a function's answer as each page asks, so a reload starts
// with what's so then), the state the page set last (VS Code's getState across a reload) and the app's theme; the
// theme again whenever it changes (setAppTheme: your VS Code theme, by the desktop's dark or light, as main.ts follows
// it with the core's ThemeFollower, Task 23), to every open window at once, with no reload. The window keeps its own
// title (not the page's). Every message from a page is taken only from the main frame of one of the app's pages
// (fromPage); one that isn't is dropped (a synchronous one answered null). Its background is its page's, as theme.css
// has it in the app's theme's palette (useTheme), from before the page paints and on each change of the theme.
//
// What the dashboard's window and each Talpy Chat window have alike, their page one load at a time, is pageWindow.ts's
// (PageWindow), on makeWindow. keptBounds: a window's bounds as kept (its size, and its place when it's on a screen
// still), else the first time's.
//
// fitScreen: bounds kept on the screen they're on as a window's size changes (the dashboard's, as its view changes).
//
// A window with the app's own title bar (titleBar.ts: the Title bar setting, as it is when the window is made) has no
// frame of the desktop's (frameOptions), and its page starts with how the window is (PageStart's titleBar); one with
// the desktop's starts with none.
//
// TALPY_DEN_APP_OFFSCREEN=1 (the smoke tests only): every window is offscreen and never shown, so nothing shows on the
// tests' display.

import * as fs from "node:fs";
import * as path from "node:path";
import { app, BrowserWindow, type IpcMainEvent, screen, type WebContents } from "electron";
import type { TitleBarStart } from "../../../core/src/shared/app";
import type { PageTheme } from "../../../core/src/shared/theme";
import { SCHEME } from "./pages";
import { webPreferences } from "./security";
import { frameOptions } from "./titleBar";

export const OFFSCREEN = process.env.TALPY_DEN_APP_OFFSCREEN === "1"; // tests only
export const PAGES = `${SCHEME}://ui/`;
const PRELOAD = path.join(__dirname, "preload.js"); // (dist/preload.js, beside dist/main.js)

export type PageName = "dashboard" | "chat";

// A window's size, and where it is when that's known (none: the window manager places it)
export interface WindowBounds { width: number; height: number; x?: number; y?: number }

export const MIN_SIZE = { width: 280, height: 240 }; // (every window of the app's at least)

// What a page's preload asks first (talpy:config), synchronously: titleBar, how the window is when it draws its own
// title bar (null: the desktop's)
export interface PageStart { page: PageName; config: unknown; state: unknown; theme: PageTheme; titleBar: TitleBarStart | null }

// Whether an IPC message came from one of the app's pages: the main frame of a page at talpy://ui/
export function fromPage(event: IpcMainEvent): boolean {
  const frame = event.senderFrame;
  return !!frame && frame.parent === null && frame.url.startsWith(PAGES);
}

// Whether the app runs as a Wayland client (Electron 45's Ozone on a Wayland session: its default, --ozone-platform=auto;
// or asked for), where a window's place is the compositor's and minimize isn't told (electron.d.ts); never on X11
// (--ozone-platform=x11: the tests' Electron) or headless
export function onWayland(env: Readonly<NodeJS.ProcessEnv> = process.env): boolean {
  if (process.platform !== "linux") return false;
  const ozone = app.commandLine.getSwitchValue("ozone-platform");
  if (ozone === "wayland") return true;
  return (ozone === "" || ozone === "auto") && !!env.WAYLAND_DISPLAY;
}

// listener for channel's messages from contents' page, checked (fromPage) first
export function onPage(contents: WebContents, channel: string, listener: (event: IpcMainEvent, ...args: unknown[]) => void): void {
  contents.ipc.on(channel, (event, ...args) => {
    if (fromPage(event)) listener(event, ...args);
    else event.returnValue = null;
  });
}

// The app's theme (Dark Modern until main.ts sets the one it follows), and the open windows, each told when it changes
let appTheme: PageTheme = { key: "dark", kind: "dark", id: "Dark Modern", name: "Dark Modern" };
const themed = new Set<() => void>();

// The app's theme, for every open window (its background, and its page's theme) and each one made after
export function setAppTheme(theme: PageTheme): void {
  const next: PageTheme = { key: theme.key, kind: theme.kind, id: theme.id, name: theme.name };
  if (JSON.stringify(next) === JSON.stringify(appTheme)) return;
  appTheme = next;
  for (const retheme of [...themed]) retheme();
}

// The app's zoom (talpyDen.zoom, main.ts follows it), for every open window and each one made after
let appZoom = 1;
const zoomed = new Set<() => void>();
export function setAppZoom(zoom: number): void {
  if (zoom === appZoom) return;
  appZoom = zoom;
  for (const rezoom of [...zoomed]) rezoom();
}

// titleBar: the window draws its own title bar (no frame of the desktop's), its page started with how it is then
export function makeWindow(o: { page: PageName; title: string; bounds: WindowBounds; config: unknown | (() => unknown); state: unknown;
                                 titleBar?: () => TitleBarStart }): BrowserWindow {
  const shade = background(o.page, appTheme.key);
  const win = new BrowserWindow({
    ...o.bounds,
    ...(shade ? { backgroundColor: shade } : {}),
    ...(o.titleBar ? frameOptions("own") : {}),
    title: o.title,
    show: false,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    autoHideMenuBar: true,
    webPreferences: webPreferences(PRELOAD, OFFSCREEN),
  });
  const contents = win.webContents;
  let state = o.state;
  onPage(contents, "talpy:config", (event) => {
    const config = typeof o.config === "function" ? (o.config as () => unknown)() : o.config;
    const start: PageStart = { page: o.page, config, state, theme: appTheme, titleBar: o.titleBar?.() ?? null };
    event.returnValue = start;
  });
  onPage(contents, "talpy:state", (_event, next) => {
    state = next;
  });
  win.on("page-title-updated", (event) => event.preventDefault());
  const theme = () => {
    const now = background(o.page, appTheme.key);
    if (now && !win.isDestroyed()) win.setBackgroundColor(now);
    if (!contents.isDestroyed()) contents.send("talpy:theme", appTheme);
  };
  themed.add(theme);
  win.once("closed", () => themed.delete(theme));
  // (as each page loads, and as the setting changes)
  const zoom = () => {
    if (!contents.isDestroyed()) contents.setZoomFactor(appZoom);
  };
  contents.on("did-finish-load", zoom);
  zoomed.add(zoom);
  win.once("closed", () => zoomed.delete(zoom));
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

// Bounds (a place and a size) kept on the display they're mostly on, its work area: no larger than it, and moved in
// where they'd go past its edges (a window at the screen's right edge that grows grows leftwards). A display too small
// for a window of the app (Chromium's headless platform says 1 × 1) leaves them as they are
export function fitScreen(b: Required<WindowBounds>): Required<WindowBounds> {
  const a = screen.getDisplayMatching(b).workArea;
  if (a.width < 280 || a.height < 240) return { ...b };
  const width = Math.min(b.width, a.width);
  const height = Math.min(b.height, a.height);
  const x = Math.max(a.x, Math.min(b.x, a.x + a.width - width));
  const y = Math.max(a.y, Math.min(b.y, a.y + a.height - height));
  return { x, y, width, height };
}

// A size no larger than the largest display's work area: on Wayland a window's place, so its display, isn't known
// (a size larger than every screen is never kept: the fresh-machine check saw a dashboard grow past a 1080-px screen
// on Ubuntu 24.04, and keep that size)
export function fitAnyScreen(s: { width: number; height: number }): { width: number; height: number } {
  const areas = screen.getAllDisplays().map((d) => d.workArea);
  const width = Math.max(0, ...areas.map((a) => a.width));
  const height = Math.max(0, ...areas.map((a) => a.height));
  if (width < 280 || height < 240) return { ...s };
  return { width: Math.min(s.width, width), height: Math.min(s.height, height) };
}

// The work area of the display a rect is mostly on (the panels left out)
export function workAreaOf(r: Required<WindowBounds>): Required<WindowBounds> {
  return { ...screen.getDisplayMatching(r).workArea };
}

// The background VS Code paints behind each page (theme.css: the side bar's behind the dashboard, an editor
// tab's behind Talpy Chat's page), in each theme's palette, by its key: read once from the ui folder's theme.css
// (useTheme)
type Backgrounds = Partial<Record<string, { sideBar?: string; editor?: string }>>;
let backgrounds: Backgrounds | undefined;

export function themeBackgrounds(css: string): Backgrounds {
  const out: Backgrounds = {};
  for (const [, key, block] of css.matchAll(/html\[data-theme="([\w-]+)"\]\s*\{([^}]*)\}/g)) {
    const value = (name: string) => new RegExp(`--vscode-${name}:\\s*([^;]+);`).exec(block)?.[1].trim();
    out[key] = { sideBar: value("sideBar-background"), editor: value("editor-background") };
  }
  return out;
}

// The pages' theme.css (main.ts: the ui folder's), whose backgrounds the windows take
export function useTheme(file: string): void {
  try {
    backgrounds = themeBackgrounds(fs.readFileSync(file, "utf8"));
  } catch {
    backgrounds = undefined; // (none: Electron's own background)
  }
}

function background(page: PageName, key: string): string | undefined {
  const theme = backgrounds?.[key];
  return page === "chat" ? theme?.editor : theme?.sideBar;
}
