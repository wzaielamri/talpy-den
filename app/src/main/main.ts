// Talpy Den's app: Electron's main process. Here only what Electron does: its windows (the dashboard's, dashboard.ts),
// the talpy: protocol (pages.ts), the lockdown (security.ts) and what the app's host asks of the shell (shell.ts);
// every decision is the core's (core/src: the app's host, its settings and state files, the desktop's terminals,
// hand-offs and notifications), and the session is the core's process's when its socket is there, else run here
// (session.ts).
//
// In this order:
// 1. No menu (no menu bar, and none of Electron's keys: reload, devtools, zoom), the sandbox for every page, and talpy:
//    registered, before any window.
// 2. Electron's own data in $XDG_CACHE_HOME/talpy-den/electron (0700), before the single-instance lock: a second start
//    quits at once, and the first brings up its dashboard. --hidden (the autostart's, Task 10) shows nothing.
// 3. The console (the main process's, and Electron's) goes to the app's log, in memory only.
// 4. Once ready: the session's protocol and lockdown; the settings, the state, the screen's lock, the desktop's
//    notifications, the shell and the host; the ports; the session; the dashboard shown.
// Every web contents is locked down as it's made (security.ts hardenContents). No crash reporter is started and nothing
// checks for updates (the rpm updates through the system). Until the tray (Task 9), closing the dashboard quits.
// TALPY_DEN_APP_OFFSCREEN=1 (the smoke tests only): globalThis.talpyDenTest =
// { session, tray, pages, chats, cancelled }.

import * as fs from "node:fs";
import * as path from "node:path";
import { format } from "node:util";
import { app, Menu, session as sessions, shell } from "electron";
import { Backend } from "../../../core/src/agents/claudeCode/backend";
import { AppHost } from "../../../core/src/app/appHost";
import { SettingsFile, settingsPath } from "../../../core/src/app/settingsFile";
import { StateFile, statePath } from "../../../core/src/app/stateFile";
import { picturesDir } from "../../../core/src/chatPanes";
import { type Disposable, Emitter, type Event } from "../../../core/src/events";
import { DesktopEditor } from "../../../core/src/platform/linux/handoff";
import { LockWatch } from "../../../core/src/platform/linux/lock";
import { DesktopNotifications } from "../../../core/src/platform/linux/notifications";
import { DesktopTerminals } from "../../../core/src/platform/linux/terminals";
import type { ChatPage, PaneSurface, PaneSurfaces, WindowPort, WindowView } from "../../../core/src/ports";
import { cacheDir, settingsOf, type Settings } from "../../../core/src/settings";
import { setUpUsageBars } from "../../../core/src/usageBars";
import { AppPages } from "./dashboard";
import { Log, type LogLevel } from "./log";
import { registerScheme, SCHEME, servePages } from "./pages";
import { cancelledRequests, hardenContents, hardenSession } from "./security";
import { startAppSession } from "./session";
import { ElectronShell } from "./shell";
import { OFFSCREEN, useTheme } from "./windows";

const NEVER: Event<never> = () => ({ dispose: () => undefined });

// The window outside its pages (core/src/ports.ts WindowPort): its last view (the shell's, and Task 9's tray's), and
// Set Up Usage Bars with the snippet the app carries (dist/core/statusline-snippet.sh)
class AppWindow implements WindowPort, Disposable {
  view: WindowView | undefined;
  private readonly changed = new Emitter<void>();
  readonly onDidChangeView = this.changed.event;

  constructor(private readonly host: AppHost, private readonly settings: Settings, private readonly snippet: string) {}

  show(view: WindowView): void {
    this.view = view;
    this.changed.fire(undefined);
  }

  setUpUsageBars(): void {
    void setUpUsageBars(this.host, () => fs.readFileSync(this.snippet, "utf8"), this.settings);
  }

  dispose(): void {
    this.changed.dispose();
  }
}

// Talpy Chat's windows come with Task 8: until then a chat opens nowhere (its surface closed at once), as the log says
function noChats(log: (m: string) => void): PaneSurfaces {
  return {
    openLater: () => false,
    opensLater: false,
    place: { sideBar: false, sideShown: true, sideMade: false },
    onDidChangePlace: NEVER,
    open(_key: string, title: string, _page: ChatPage): PaneSurface {
      log("Talpy Chat windows come with the next step");
      const closed = new Emitter<void>();
      setImmediate(() => {
        closed.fire(undefined);
        closed.dispose();
      });
      return {
        post: () => undefined, reveal: () => undefined, visible: false, active: false, title,
        resourceUri: (file: string) => `${SCHEME}://pictures/${encodeURIComponent(file)}`,
        onDidReceive: NEVER, onDidChangeView: NEVER, onDidDispose: closed.event, dispose: () => undefined,
      };
    },
  };
}

// ---------------------------------------------------------------- 1. before anything

Menu.setApplicationMenu(null);
app.enableSandbox();
registerScheme();

const env = process.env;
const hidden = process.argv.includes("--hidden");
const log = new Log();
const say = (level: LogLevel) => (m: string) => log.line(level, m);

// ---------------------------------------------------------------- 2. one app, its data in the cache

const userData = path.join(cacheDir(env), "electron");
fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
fs.chmodSync(userData, 0o700);
app.setPath("userData", userData);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // ---------------------------------------------------------------- 3. the console to the log
  for (const [name, level] of [["log", "info"], ["info", "info"], ["debug", "info"], ["warn", "warn"], ["error", "error"]] as const) {
    console[name] = (...args: unknown[]) => log.line(level, format(...args));
  }
  process.on("uncaughtException", (error) => log.line("error", `The app hit an error: ${error instanceof Error ? `${error.name}: ${error.message}` : typeof error}`));
  process.on("unhandledRejection", (error) => log.line("warn", `A promise failed with nothing waiting for it (${error instanceof Error ? error.name : typeof error})`));

  // ---------------------------------------------------------------- 5. every web contents locked down
  app.on("web-contents-created", (_event, contents) => hardenContents(contents, (url) => void shell.openExternal(url)));
  // (6. until the tray: closing the dashboard quits)
  app.on("window-all-closed", () => app.quit());

  let pages: AppPages | undefined;
  app.on("second-instance", () => void pages?.show());

  // ---------------------------------------------------------------- 4. once ready
  void app.whenReady().then(() => {
    const defaultSession = sessions.defaultSession;
    hardenSession(defaultSession);
    servePages(defaultSession, path.join(__dirname, "ui"), () => picturesDir(env));
    useTheme(path.join(__dirname, "ui", "theme.css")); // (the windows' backgrounds, as their pages have them)
    const codeDir = app.isPackaged ? path.join(process.resourcesPath, "core", "code") : path.join(__dirname, "core", "code");
    const settingsFile = new SettingsFile(settingsPath(env), "app", say("warn"));
    const stateFile = new StateFile(statePath(env), say("warn"));
    const lock = new LockWatch(say("info"));
    const notifications = new DesktopNotifications(env, say("info"));
    let host: AppHost | undefined;
    pages = new AppPages(stateFile, (m, from) => host?.receive(m, from), say("warn"));
    const shellPort = new ElectronShell(pages, () => [], log);
    host = new AppHost(shellPort, { settings: settingsFile, state: stateFile, notifications, lock, variables: env });
    const settings = settingsOf(host);
    const backend = new Backend(codeDir, () => settings.python(), env);
    const terminals = new DesktopTerminals(host, backend, codeDir);
    const editor = new DesktopEditor(host, backend);
    const window = new AppWindow(host, settings, path.join(codeDir, "..", "statusline-snippet.sh"));
    shellPort.followView(window);
    const chats = noChats(say("info"));
    const session = startAppSession({ env, host, ports: { terminals, editor, chats, pages, window }, codeDir, lock, log: say("info") });
    if (OFFSCREEN) {
      (globalThis as { talpyDenTest?: unknown }).talpyDenTest = { session, tray: undefined, pages, chats, cancelled: () => cancelledRequests(defaultSession) };
    }
    const made: Disposable[] = [session, pages, shellPort, window, host, terminals, notifications, lock, settingsFile];
    app.once("will-quit", () => {
      for (const part of made) {
        try {
          part.dispose();
        } catch (error) {
          log.line("warn", `Quitting: a part didn't stop cleanly (${error instanceof Error ? error.name : typeof error})`);
        }
      }
    });
    if (!hidden) void pages.show();
  });
}
