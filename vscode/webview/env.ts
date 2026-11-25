// What the extension hands the webview, and the way back to it.

import type { AppPageMessage } from "../../core/src/shared/app";
import type { TilePageMessage } from "../../core/src/shared/area";
import type { WebviewMessage } from "../../core/src/shared/types";

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare global {
  interface Window {
    TALPY_DEN: { editorTab: boolean };
  }
  function acquireVsCodeApi(): VsCodeApi;
}

const api = acquireVsCodeApi();

export function post(message: WebviewMessage): void {
  api.postMessage(message);
}

// What only the app's host takes (its settings page's values): the app routes these to it, never to the session
export function postApp(message: AppPageMessage): void {
  api.postMessage(message);
}

// What the app's chat area says of its tiles (area/tiles.ts): the app's AppTiles takes these, never the session
export function postTile(message: TilePageMessage): void {
  api.postMessage(message);
}

export const editorTab: boolean = window.TALPY_DEN.editorTab;

export function isDark(): boolean {
  return document.body.classList.contains("vscode-dark") || document.body.classList.contains("vscode-high-contrast")
    && !document.body.classList.contains("vscode-high-contrast-light");
}

// Remembered across reloads of the webview (expanded sections and the like)
export function savedState<T extends object>(): Partial<T> {
  return (api.getState() as Partial<T>) ?? {};
}

export function saveState<T extends object>(state: T): void {
  api.setState(state);
}
