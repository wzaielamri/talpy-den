// The app's lockdown, for privacy: its pages are VS Code's, from its own talpy: protocol, and nothing on
// them reaches the network, Node or the system but through the preload's messages, which the main process checks.
// - Every response of the protocol carries CSP (pages.ts servePages): scripts, styles, pictures, videos and fonts only
//   from talpy: (inline styles too: the pets move by element styles, as in VS Code's webview; pictures also as data:), and
//   nothing else at all: no connection (connect-src 'none'), no frame, object or form. A worker only of a blob: a script
//   of the page's made: the one that draws a PDF, in a sealed frame (vscode/webview/sealed/make.ts); it has the policy of
//   what made it.
// - Every window has context isolation, the sandbox and web security on, Node off (in its workers and frames too), no
//   <webview>, no spellchecker, nothing navigated to by a drop, and devtools only out of the package (webPreferences).
// - Every web contents refuses to navigate, be redirected, attach a <webview> or open a window. A link clicked on a
//   page goes to the browser instead, as VS Code's webview hands a clicked link to its opener: one the page follows
//   (will-frame-navigate) or opens in a new window (Ctrl+click and Shift+click too), when it's one safeExternal passes
//   (http:, https:; VS Code also opens mailto: and vscode: links, the app's rule doesn't), else nowhere; a middle click
//   opens nothing, as VS Code's webview prevents it (the preload: preload/links.ts).
// - The session denies every permission a page asks for or checks (camera, microphone, notifications, the clipboard,
//   the screen, devices…) but full screen, for a video, has no spellchecker and no spellchecker language (so its dictionaries are never fetched:
//   Chromium's spellchecker service fetches the locale's from Google at a session's start whether it's off or not, outside
//   webRequest; no language is what stops it, Electron 45, a net log in a sandbox without network), and cancels every request
//   whose scheme isn't talpy:, data: or devtools: (a page's, or the main process's own), counting them
//   (hardenSession).

import { app, type Session, type WebContents, type WebPreferences } from "electron";
import { safeExternal } from "../../../core/src/app/links";

export const CSP = "default-src 'none'; script-src talpy:; style-src talpy: 'unsafe-inline'; img-src talpy: data:; font-src talpy:; "
  + "connect-src 'none'; media-src talpy:; object-src 'none'; frame-src 'none'; worker-src blob:; base-uri 'none'; form-action 'none'";

// The schemes a request may have; any other is cancelled
const ALLOWED = new Set(["talpy:", "data:", "devtools:"]);

// A request's scheme, lower case with its colon ("" when it has none)
function schemeOf(url: string): string {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url);
  return scheme ? `${scheme[1].toLowerCase()}:` : "";
}

export function webPreferences(preload: string, offscreen: boolean): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
    devTools: !app.isPackaged,
    offscreen,
  };
}

// The requests a session cancelled, by session
const cancelled = new WeakMap<Session, number>();

export function cancelledRequests(session: Session): number {
  return cancelled.get(session) ?? 0;
}

export function hardenSession(session: Session): void {
  // (the one a page of ours has: the whole screen, for a video its player shows, which Chromium gives a press alone)
  session.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === "fullscreen"));
  session.setPermissionCheckHandler((_contents, permission) => (permission as string) === "fullscreen");
  session.setDevicePermissionHandler(() => false);
  session.setSpellCheckerLanguages([]); // (no dictionary fetched: see above)
  session.setSpellCheckerEnabled(false);
  session.webRequest.onBeforeRequest((details, callback) => {
    const allowed = ALLOWED.has(schemeOf(details.url));
    if (!allowed) cancelled.set(session, cancelledRequests(session) + 1);
    callback({ cancel: !allowed });
  });
}

// openExternal: a link the page follows or opens in a new window, when safeExternal passes it (the browser's)
export function hardenContents(contents: WebContents, openExternal: (url: string) => void): void {
  const refuse = (event: { preventDefault(): void }) => event.preventDefault();
  // (every frame's, refused where Electron says it first: the main frame's handed to the browser here, so will-navigate,
  // which comes only after one that isn't prevented, never does; it refuses all the same)
  contents.on("will-frame-navigate", (event) => {
    event.preventDefault();
    if (!event.isMainFrame) return;
    const safe = safeExternal(event.url);
    if (safe !== null) openExternal(safe);
  });
  contents.on("will-navigate", refuse);
  contents.on("will-redirect", refuse);
  contents.on("will-attach-webview", refuse);
  // (a link opened with Ctrl, Shift or as target=_blank, as VS Code's webview opens any click on a link; a middle
  // click never comes here: the preload stops it, as VS Code's does)
  contents.setWindowOpenHandler(({ url }) => {
    const safe = safeExternal(url);
    if (safe !== null) openExternal(safe);
    return { action: "deny" };
  });
}
