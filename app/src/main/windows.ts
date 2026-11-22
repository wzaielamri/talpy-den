// The app's windows: each loads one of its pages (talpy://ui/<page>.html) with the preload, locked down
// (security.ts webPreferences), and answers its page's preload: its config (what the page starts with: the
// dashboard's window.TALPY_DEN, a chat's window.CLAUDE_CHAT), the state the page set last (VS Code's getState across a
// reload) and the theme; the theme again whenever the system's changes (nativeTheme). The window keeps its own title
// (not the page's). Every message from a page is taken only from the main frame of one of the app's pages
// (fromPage); one that isn't is dropped (a synchronous one answered null). Its background is its page's, as theme.css
// has it for the system's theme (useTheme), from before the page paints and on each change of the theme.
//
// For a window's owner (AppPages; Talpy Chat's windows): a page's document begins as its preload asks for its config
// (talpy:config). A navigation that starts (did-start-navigation) isn't one: a link the page follows comes first as
// that, then will-navigate cancels it (security.ts hands it to the browser) and the document stays.
//
// TALPY_DEN_APP_OFFSCREEN=1 (the smoke tests only): every window is offscreen and never shown (its owner, AppPages,
// says whether it would be), so nothing shows on the tests' display.

import * as fs from "node:fs";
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
  nativeTheme.on("updated", theme);
  win.once("closed", () => nativeTheme.off("updated", theme));
  void win.loadURL(`${PAGES}${o.page}.html`).catch(() => undefined); // (a load that fails: did-fail-load; the window stays)
  return win;
}

// The background VS Code paints behind each page, by theme (theme.css: the side bar's behind the dashboard, an editor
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
