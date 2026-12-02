// Which client shows the page: VS Code, or the app (Talpy Den's own window), as the page's config says (the
// dashboard's window.TALPY_DEN, Talpy Chat's window.CLAUDE_CHAT: shell "app"; VS Code sets none). Read once, with no
// other effect: Talpy Chat's page loads this, never env.ts (which calls acquireVsCodeApi() and reads
// window.TALPY_DEN.editorTab as it loads).
// titleBar: the app's window has no frame of the desktop's, and its page draws the title bar
// (components/TitleBar.tsx), starting with how the window is (its config's titleBar: app/src/main/titleBar.ts); null
// in VS Code, and in a window of the app's with the desktop's title bar (the Title bar setting).

import type { TitleBarStart } from "../../../core/src/shared/app";

export type Shell = "vscode" | "app";

// (no window: a test's, outside a page)
const config = (typeof window === "undefined" ? {} : window) as {
  TALPY_DEN?: { shell?: unknown; titleBar?: unknown };
  CLAUDE_CHAT?: { shell?: unknown; titleBar?: unknown };
};
const given = config.TALPY_DEN ?? config.CLAUDE_CHAT;

export const shell: Shell = given?.shell === "app" ? "app" : "vscode";

const bar = given?.titleBar as Partial<TitleBarStart> | null | undefined;
export const titleBar: TitleBarStart | null = shell === "app" && bar && typeof bar === "object"
  ? { focused: bar.focused === true, maximized: bar.maximized === true } : null;
