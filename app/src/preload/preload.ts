// The app's pages' preload (sandboxed, in its own world: contextIsolation): it gives VS Code's pages, byte for byte
// VS Code's bundles, what VS Code gives them, and nothing more.
// - acquireVsCodeApi(): postMessage (to the main process, "talpy:post"), getState (the last setState of this page,
//   else what the window kept for it: VS Code's state across a reload), setState ("talpy:state").
// - window.TALPY_DEN (the dashboard: { editorTab: false, shell: "app" }) or window.CLAUDE_CHAT (a chat: its ChatPage
//   and shell "app"), from the window's config, asked once as the page begins ("talpy:config").
// - What the main process sends ("talpy:message") is posted to the page's window (window.postMessage), so the pages'
//   message listeners take it as they take VS Code's.
// - The theme as VS Code sets it: html[data-theme] (theme.css's palettes) and body.vscode-dark or body.vscode-light, at
//   DOMContentLoaded and on each change of the system's ("talpy:theme").
// Electron is the only module (the bundle's one external): a sandboxed preload can require nothing else.

import { contextBridge, ipcRenderer } from "electron";

interface PageStart { page: "dashboard" | "chat"; config: unknown; state: unknown; dark: boolean }

const start = ipcRenderer.sendSync("talpy:config") as PageStart | null;
let state: unknown = start?.state;
let dark = start?.dark === true;

contextBridge.exposeInMainWorld("acquireVsCodeApi", () => ({
  postMessage: (message: unknown) => ipcRenderer.send("talpy:post", message),
  getState: () => state,
  setState: (next: unknown) => {
    state = next;
    ipcRenderer.send("talpy:state", next);
  },
}));

const config = start?.config && typeof start.config === "object" ? start.config : {};
if (start?.page === "dashboard") contextBridge.exposeInMainWorld("TALPY_DEN", { ...config, editorTab: false, shell: "app" });
else if (start?.page === "chat") contextBridge.exposeInMainWorld("CLAUDE_CHAT", { ...config, shell: "app" });

ipcRenderer.on("talpy:message", (_event, message: unknown) => window.postMessage(message, "*"));

function theme(): void {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  if (!document.body) return;
  document.body.classList.toggle("vscode-dark", dark);
  document.body.classList.toggle("vscode-light", !dark);
}

// (html's at once where it's there: its palette before the first paint)
if (document.documentElement) document.documentElement.dataset.theme = dark ? "dark" : "light";
window.addEventListener("DOMContentLoaded", theme, { once: true });
ipcRenderer.on("talpy:theme", (_event, isDark: unknown) => {
  dark = isDark === true;
  theme();
});
