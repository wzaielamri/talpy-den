// The app's pages' preload (sandboxed, in its own world: contextIsolation): it gives VS Code's pages, byte for byte
// VS Code's bundles, what VS Code gives them, and nothing more.
// - acquireVsCodeApi(): postMessage (to the main process, "talpy:post"), getState (the last setState of this page,
//   else what the window kept for it: VS Code's state across a reload), setState ("talpy:state").
// - window.TALPY_DEN (the dashboard: { editorTab: false, shell: "app" }) or window.CLAUDE_CHAT (a chat: its ChatPage
//   and shell "app"), from the window's config, asked once as the page begins ("talpy:config"); with titleBar where the
//   window draws its own title bar (how the window is as the page begins: main/titleBar.ts), none where it has the
//   desktop's.
// - window.TALPY_FILES.pathOf(file): where a file you dropped on a chat is, to name it there (Electron's
//   webUtils.getPathForFile: "" for one the page made itself). The page can ask it only of a file you gave it.
// - What the main process sends ("talpy:message") is posted to the page's window (window.postMessage), so the pages'
//   message listeners take it as they take VS Code's.
// - The app's theme (your VS Code theme): html[data-theme] its palette's key (theme.css), before the first
//   paint, and the body's classes and attributes as VS Code's webview sets them for the theme (VS Code's
//   src/vs/workbench/contrib/webview/browser/pre/index.html applyStyles: the four theme classes off, the theme's type's
//   on, vscode-high-contrast too for a light high-contrast theme; data-vscode-theme-kind, -name and -id), at
//   DOMContentLoaded and on each change ("talpy:theme"), with no reload.
// - Whether the page's document is seen (document.visibilityState, "talpy:visible": as it begins and on each change):
//   on Wayland, Electron isn't told a window was minimized (no minimize event there), and the document is how the app
//   knows (pageWindow.ts PageWindow).
// - A middle click on a link opens nothing, as VS Code's webview prevents it (links.ts middleClickOnLink); every other
//   click on a link goes to the browser (security.ts).
// Electron is the only module (the bundle's one external): a sandboxed preload can require nothing else (the theme's
// classes, core/src/shared/theme.ts, and links.ts are bundled in).

import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { TitleBarStart } from "../../../core/src/shared/app";
import { type PageTheme, THEME_CLASSES, themeClasses } from "../../../core/src/shared/theme";
import { middleClickOnLink } from "./links";

interface PageStart { page: "dashboard" | "chat"; config: unknown; state: unknown; theme: PageTheme; titleBar?: TitleBarStart | null }

const start = ipcRenderer.sendSync("talpy:config") as PageStart | null;
let state: unknown = start?.state;
// (no answer: Light Modern, as before the app had a theme of its own)
let theme: PageTheme = start?.theme ?? { key: "light", kind: "light", id: "Light Modern", name: "Light Modern" };

contextBridge.exposeInMainWorld("acquireVsCodeApi", () => ({
  postMessage: (message: unknown) => ipcRenderer.send("talpy:post", message),
  getState: () => state,
  setState: (next: unknown) => {
    state = next;
    ipcRenderer.send("talpy:state", next);
  },
}));

contextBridge.exposeInMainWorld("TALPY_FILES", { pathOf: (file: File) => webUtils.getPathForFile(file) });

const config = start?.config && typeof start.config === "object" ? start.config : {};
const titleBar = start?.titleBar ? { titleBar: { focused: start.titleBar.focused === true, maximized: start.titleBar.maximized === true } } : {};
if (start?.page === "dashboard") contextBridge.exposeInMainWorld("TALPY_DEN", { ...config, editorTab: false, shell: "app", ...titleBar });
else if (start?.page === "chat") contextBridge.exposeInMainWorld("CLAUDE_CHAT", { ...config, shell: "app", ...titleBar });

ipcRenderer.on("talpy:message", (_event, message: unknown) => window.postMessage(message, "*"));

function themed(): void {
  document.documentElement.dataset.theme = theme.key;
  const body = document.body;
  if (!body) return;
  const classes = themeClasses(theme.kind);
  body.classList.remove(...THEME_CLASSES);
  body.classList.add(...classes);
  body.dataset.vscodeThemeKind = classes[0];
  body.dataset.vscodeThemeName = theme.name;
  body.dataset.vscodeThemeId = theme.id;
}

// (html's at once where it's there: its palette before the first paint)
if (document.documentElement) document.documentElement.dataset.theme = theme.key;
window.addEventListener("DOMContentLoaded", themed, { once: true });
ipcRenderer.on("talpy:theme", (_event, next: unknown) => {
  const t = next as Partial<PageTheme> | null;
  if (!t || typeof t.key !== "string" || typeof t.id !== "string" || typeof t.name !== "string" || !["dark", "light", "hc-dark", "hc-light"].includes(t.kind as string)) return;
  theme = t as PageTheme;
  themed();
});

// (seen or not: now, and as it changes)
const seen = () => ipcRenderer.send("talpy:visible", document.visibilityState === "visible");
seen();
document.addEventListener("visibilitychange", seen);

window.addEventListener("auxclick", (event) => void middleClickOnLink(event), true);
