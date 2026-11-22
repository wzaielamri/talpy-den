// Which client shows the page: VS Code, or the app (Talpy Den's own window), as the page's config says (the
// dashboard's window.TALPY_DEN, Talpy Chat's window.CLAUDE_CHAT: shell "app"; VS Code sets none). Read once, with no
// other effect: Talpy Chat's page loads this, never env.ts (which calls acquireVsCodeApi() and reads
// window.TALPY_DEN.editorTab as it loads).

export type Shell = "vscode" | "app";

// (no window: a test's, outside a page)
const config = (typeof window === "undefined" ? {} : window) as { TALPY_DEN?: { shell?: unknown }; CLAUDE_CHAT?: { shell?: unknown } };

export const shell: Shell = (config.TALPY_DEN ?? config.CLAUDE_CHAT)?.shell === "app" ? "app" : "vscode";
