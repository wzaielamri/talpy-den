// The app's windows: each loads one of its pages (talpy://ui/<page>.html) with the preload, locked down
// (security.ts webPreferences), and answers its page's preload: its config (what the page starts with: the
// dashboard's window.TALPY_DEN, a chat's window.CLAUDE_CHAT), the state the page set last (VS Code's getState across a
// reload) and the theme; the theme again whenever the system's changes (nativeTheme). The window keeps its own title
// (not the page's). Every message from a page is taken only from the main frame of one of the app's pages
// (fromPage); one that isn't is dropped (a synchronous one answered null).
//
// TALPY_DEN_APP_OFFSCREEN=1 (the smoke tests only): every window is offscreen and never shown (its owner, AppPages,
// says whether it would be), so nothing shows on the tests' display.

import * as path from "node:path";
import { BrowserWindow, type IpcMainEvent, nativeTheme, type WebContents } from "electron";
import { SCHEME } from "./pages";
import { webPreferences } from "./security";

export const OFFSCREEN = process.env.TALPY_DEN_APP_OFFSCREEN === "1"; // tests only
export const PAGES = `${SCHEME}://ui/`;
const PRELOAD = path.join(__dirname, "preload.js"); // (dist/preload.js, beside dist/main.js)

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

export function makeWindow(o: { page: PageName; title: string; bounds: WindowBounds; config: unknown; state: unknown }): BrowserWindow {
  const win = new BrowserWindow({
    ...o.bounds,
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
    if (!contents.isDestroyed()) contents.send("talpy:theme", nativeTheme.shouldUseDarkColors);
  };
  nativeTheme.on("updated", theme);
  win.once("closed", () => nativeTheme.off("updated", theme));
  void win.loadURL(`${PAGES}${o.page}.html`).catch(() => undefined); // (a load that fails: did-fail-load; the window stays)
  return win;
}
