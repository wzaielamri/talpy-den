// Talpy Den's app: Electron's main process. Here only what Electron does: its windows (the dashboard's, dashboard.ts;
// a Talpy Chat window for each chat, chats.ts), the talpy: protocol (pages.ts), the lockdown (security.ts) and what the
// app's host asks of the shell (shell.ts); every decision is the core's (core/src: the app's host, its settings and state
// files, the desktop's terminals, hand-offs and notifications), and the session is the core's process's when its socket
// is there, else run here (session.ts).
//
// In this order:
// 1. No menu (no menu bar, and none of Electron's keys: reload, devtools, zoom), the sandbox for every page, and talpy:
//    registered, before any window.
// 2. Electron's own data in $XDG_STATE_HOME/talpy-den/electron (0700; never ~/.cache, which other programs may write
//    in: Chromium's lock there says whom a start asks, and which hung program it ends), before the single-instance lock:
//    a second start quits at once, and the first brings up its dashboard. What a version before 2.0 kept in ~/.cache is
//    removed a while after the start (oldData.ts).
// 3. The console (the main process's, and Electron's) goes to the app's log, in memory only.
// 4. Once ready: the session's protocol and lockdown; the settings, the state, the screen's lock, the desktop's
//    notifications, the shell and the host; the ports; the session; the dashboard shown, but started with --hidden
//    (the autostart entry's) on a desktop with a tray (core's startsHidden: with none, an app with no window and no
//    icon would run unseen). Once the dashboard has first shown, the app's first start (core's firstStart: asked once,
//    the steps install.sh takes); its core turned on, the session tries it again. The setting Start at login is
//    followed (the autostart entry written or removed), and Check for new versions (core's updateCheck.ts: off, the
//    first start's question unanswered or No, nothing asks GitHub; on, once a day, through updates.ts's session).
// Every web contents is locked down as it's made (security.ts hardenContents). No crash reporter is started.
// The app lives in its tray (tray.ts): closing the dashboard hides it, and closing every window quits nothing. Quit
// (the tray's) ends the session first (its connection closed), then the app, its windows with it. On a desktop with no
// tray (core/src/app/trayHost.ts), closing the dashboard closes it, and the app quits so with its last window (asking
// first, as Quit does, while the app runs the core itself and its agents' chats are at work: they end with it).
// The pages' commands (their command menu, the dashboard's toolbar and … menu) run through the host's runCommand: each
// the session's call, or the app's action (core's commands.ts), the tray's own where the tray has it (Open Settings,
// Quit, Set Up Usage Bars).
// The global shortcut (shortcut.ts: Shortcut key, Ctrl+Alt+Shift+C unless set; on GNOME with Wayland none
// unless set, whose portal asks at each start till it's added) is taken once the session has started and the dashboard
// has first shown (a start in the tray: once you bring it up, so Plasma's question isn't
// asked at login), again as the setting changes, and let go first as the app quits; pressed, it goes to the chat that
// needs you through the tray's runner, or shows or hides the dashboard as a tray click (Shortcut goes to chat off).
// The app's colours follow your VS Code theme by the desktop's dark or light: the core's ThemeFollower reads
// VS Code's settings and is told each change of the desktop (nativeTheme's "updated", read as VS Code reads it on Linux:
// desktopOf) and of the Color theme setting (colorTheme: Default, Light or Dark); each change re-themes every
// open window (setAppTheme) and tells the pages (the host's appTheme). The tray's icon is in its state's colour (the
// Tray icon setting's Colored, the default: the Plasma style's), as the Plasma widget's, or with Plain the panel's
// colours' (the core's PanelWatch: the Plasma style's on KDE, tray.ts); Talpy glances there while a chat works, not
// while the screen is locked.
// The app's windows draw their own title bar, in the app's theme, unless the Title bar setting says the desktop's
// (titleBar.ts): read before any window, and each change taken by the windows made after it (the
// dashboard's, the next time it opens: AppPages.restyled).
// On KDE a KWin script (the core's windowPlaces.ts) tells the app which of its windows nobody sees, through the app's
// own name on the session bus (kwin.ts: minimized by KWin, on another desktop, Show Desktop, covered all
// over), and those draw nothing; on Plasma's Wayland it also puts the app's windows back where they were as they show
// again: the dashboard brought back from the tray, and a window show() maps anew. Loaded as the app starts
// (the bus name first: none on GNOME, nor on X11 without the bus), again when KWin comes back (the tray's watch of the
// bus says), unloaded as it quits.
// The chat area is kept by the core's AreaKeeper in the app's state; its view sets the dashboard's window's
// size (AppPages.setView), from the start and on each change. Its tiles are AppTiles' surfaces in the
// dashboard's page, made with AppChats, which hands them a chat's tile page and shares a chat's draft between its places.
// TALPY_DEN_APP_OFFSCREEN=1 (the smoke tests only): globalThis.talpyDenTest =
// { session, tray, pages, chats, tiles, cancelled }.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { format } from "node:util";
import { app, dialog, globalShortcut, Menu, nativeTheme, session as sessions, shell } from "electron";
import { Backend } from "../../../core/src/agents/claudeCode/backend";
import { showAbout } from "../../../core/src/app/about";
import { AppHost } from "../../../core/src/app/appHost";
import { AreaKeeper } from "../../../core/src/app/areaState";
import { colorModeOf, desktopOf, ThemeFollower } from "../../../core/src/app/followTheme";
import { appActions, runAppCommand } from "../../../core/src/app/commands";
import { APP_ID, APP_UNITS, appSetUp, firstStart, followStartAtLogin, installedApp, claudeHereIn, claudeSaid, planAccountIn, usageBarsWantedIn } from "../../../core/src/app/firstStart";
import { importCounts, importOnce } from "../../../core/src/app/importSettings";
import { dashboardCloses, lastWindowCloses, quitWithAgents, restartArgs, startsHidden } from "../../../core/src/app/trayHost";
import type { AppDesktop } from "../../../core/src/app/schema";
import { SettingsFile, settingsPath } from "../../../core/src/app/settingsFile";
import { StateFile, statePath } from "../../../core/src/app/stateFile";
import { UpdateCheck } from "../../../core/src/app/updateCheck";
import { picturesDir, videosDir } from "../../../core/src/chatPanes";
import type { KeptSession } from "../../../core/src/client/coreClient";
import { type Disposable, Emitter } from "../../../core/src/events";
import { isGnome } from "../../../core/src/platform/linux/desktop";
import { DesktopEditor } from "../../../core/src/platform/linux/handoff";
import { LockWatch } from "../../../core/src/platform/linux/lock";
import { DesktopNotifications } from "../../../core/src/platform/linux/notifications";
import { PanelWatch } from "../../../core/src/platform/linux/panelColors";
import { DesktopTerminals } from "../../../core/src/platform/linux/terminals";
import { TrayWatch } from "../../../core/src/platform/linux/trayWatch";
import type { SessionCall } from "../../../core/src/session";
import { cacheDir, settingsOf } from "../../../core/src/settings";
import { setUpUsageBars } from "../../../core/src/usageBars";
import { zoomOf } from "../../../core/src/shared/pane";
import { AppChats, CHAT_TITLE_END } from "./chats";
import { AppPages, DASHBOARD_TITLE, SecondStarts } from "./dashboard";
import { AppTiles } from "./tiles";
import { startKWin } from "./kwin";
import { updatesFetch } from "./updates";
import { Log, type LogLevel } from "./log";
import { removeOldData } from "./oldData";
import { registerScheme, servePages } from "./pages";
import { cancelledRequests, hardenContents, hardenSession } from "./security";
import { joinCoreWhenFree, startAppSession } from "./session";
import { useActivation } from "./pageWindow";
import { ElectronShell } from "./shell";
import { AppShortcut, gnomeShortcutKeys, keepGnomeShortcut, namedShortcuts, shortcutPress } from "./shortcut";
import { setTitleBarStyle, titleBarOf } from "./titleBar";
import { AppTray, quitApp, startOrExit, trayIconOf } from "./tray";
import { OFFSCREEN, onWayland, setAppTheme, setAppZoom, useTheme } from "./windows";

// ---------------------------------------------------------------- 1. before anything

Menu.setApplicationMenu(null);
app.enableSandbox();
registerScheme();

const OLD_DATA_MS = 30_000;
const env = process.env;
const log = new Log();
const say = (level: LogLevel) => (m: string) => log.line(level, m);

// ---------------------------------------------------------------- 2. one app, its data with its state

const userData = path.join(path.dirname(statePath(env)), "electron");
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
  // (6. no window left: the tray says whether the app quits, tray.ts; never Electron's own quit)
  app.on("window-all-closed", () => undefined);

  // (a second start brings the dashboard up, but with --hidden; one before the app is ready, once it is)
  const secondStarts = new SecondStarts();
  app.on("second-instance", (_event, argv) => secondStarts.started(argv));

  // ---------------------------------------------------------------- 4. once ready
  // (a start that throws: said, shown in an error box, and the app exits, its single-instance lock with it)
  void app.whenReady().then(() => startOrExit(() => {
    const defaultSession = sessions.defaultSession;
    hardenSession(defaultSession);
    servePages(defaultSession, path.join(__dirname, "ui"), () => [picturesDir(env), videosDir(env)]);
    useTheme(path.join(__dirname, "ui", "theme.css")); // (the windows' backgrounds, as their pages have them)
    // (where the app runs, for its settings' defaults: on GNOME with Wayland, Shortcut key is none unless set, schema.ts
    // specIn; the settings file and the settings page go by it)
    const desktop: AppDesktop = { gnomeWayland: onWayland() && isGnome(env) };
    const settingsFile = new SettingsFile(settingsPath(env), "app", say("warn"), desktop);
    // (and its windows: on GNOME with Wayland, one a tray's click brings up comes up where it is, by the activation token
    // the click gave: pageWindow.ts)
    useActivation(desktop.gnomeWayland);
    // (the app's colours: your VS Code theme, by the desktop's dark or light or the Color theme setting's Light or Dark,
    // before any window; then each change of any of them)
    const colorMode = () => colorModeOf(settingsFile.get<unknown>("colorTheme", "default"));
    const themes = new ThemeFollower(env, desktopOf(nativeTheme), say("info"), colorMode());
    setAppTheme(themes.theme);
    const desktopChanged = () => themes.desktopChanged(desktopOf(nativeTheme));
    nativeTheme.on("updated", desktopChanged);
    const modeChanged = settingsFile.onDidChange((keys) => {
      if (keys.includes("colorTheme")) themes.modeChanged(colorMode());
    });
    // (the windows' title bar: the app's own or the desktop's, as each window is made; before any window)
    const titleBar = () => titleBarOf(settingsFile.get<unknown>("titleBar", "own"));
    setTitleBarStyle(titleBar());
    const themeChanged = themes.onDidChange((theme) => setAppTheme(theme));
    // (every window's zoom, as the Zoom setting says, before any window; then each change of it)
    const zoom = () => setAppZoom(zoomOf(settingsFile.get<unknown>("zoom", undefined)));
    zoom();
    const zoomChanged = settingsFile.onDidChange((keys) => {
      if (keys.includes("zoom")) zoom();
    });
    app.once("will-quit", () => {
      nativeTheme.off("updated", desktopChanged);
      modeChanged.dispose();
      zoomChanged.dispose();
      themeChanged.dispose();
      themes.dispose();
    });
    const codeDir = app.isPackaged ? path.join(process.resourcesPath, "core", "code") : path.join(__dirname, "core", "code");
    const stateFile = new StateFile(statePath(env), say("warn"));
    // (once, before the session starts, so it reads what's taken; nothing the import reads is written)
    importOnce({ settings: settingsFile, state: stateFile, env, log: say("info") });
    const lock = new LockWatch(say("info"));
    const trayWatch = new TrayWatch(say("info"), env); // (whether the desktop has a tray for the app's icon)
    // (on KDE: the app's name on the session bus, then KWin's script, which tells it which of its windows nobody sees,
    // and on Wayland puts them back where they were as they show again)
    const kwin = startKWin({
      env, wayland: onWayland(), want: { pid: process.pid, id: APP_ID, dashboard: DASHBOARD_TITLE, chat: CHAT_TITLE_END },
      owners: trayWatch.onDidChangeOwner, log: say("info"),
    });
    const panel = new PanelWatch(env, say("info")); // (the panel's colours, the icon's)
    const notifications = new DesktopNotifications(env, say("info"));
    let route: AppHost | undefined; // (the host, once it's made: what the pages say that's the app's)
    // (the chat area as kept: the dashboard's page starts with it, its window made at its view's size and resized as
    // the view changes)
    const area = new AreaKeeper(stateFile, say("warn"));
    const dashboard = new AppPages(stateFile, (m, from) => route?.receive(m, from), say("warn"), () => area.area);
    const restyled = settingsFile.onDidChange((keys) => {
      if (!keys.includes("titleBar")) return;
      setTitleBarStyle(titleBar());
      dashboard.restyled();
    });
    dashboard.setView(area.area.view, area.area.dashWidth);
    const viewChanged = area.onDidChangeView((view) => dashboard.setView(view, area.area.dashWidth));
    // (the chat area's tiles: in the dashboard's page; a chat's tile page goes there, its draft shared with its window)
    const tiles = new AppTiles(dashboard, lock, say("warn"));
    const chats = new AppChats(stateFile, (m, from) => route?.receive(m, from), lock,
      { modal: (page) => route?.modalOpen(page) ?? false, log: say("warn"), tiles });
    // (the app quits: the first start ends where it is, before its windows close, the dashboard's, and a chat's with a
    // modal box open, as any: what they dismiss is no answer)
    const quitting = new AbortController();
    app.once("before-quit", () => {
      quitting.abort();
      dashboard.quitting();
      chats.quitting();
    });
    const shellPort = new ElectronShell(dashboard, chats, log);
    const host = new AppHost(shellPort, { settings: settingsFile, state: stateFile, notifications, lock, variables: env, area, theme: themes, desktop });
    route = host;
    const settings = settingsOf(host);
    const backend = new Backend(codeDir, () => settings.python(), env);
    const terminals = new DesktopTerminals(host, backend, codeDir);
    const editor = new DesktopEditor(host, backend);
    const snippet = path.join(codeDir, "..", "statusline-snippet.sh");
    let session: KeptSession | undefined; // (the tray's commands: once it's started)
    // (what the tray and the pages' commands share: Open Settings, the app's; Quit, the session first, asking first
    // while coding agents' chats work or wait for you (only then is the core asked how many: a Claude-only Quit asks it
    // nothing), Keep Running offered only where they outlive the app (the core service's session); Set Up Usage Bars
    // on the snippet the app carries)
    const quit = () => quitApp(session ?? { dispose: () => undefined });
    const quitAsking = quitWithAgents({
      host,
      atWork: () => !!shellPort.view?.agentsAtWork,
      busy: () => session?.agentsBusy(),
      kept: () => !!session?.connected,
      stop: () => session?.run({ call: "stopAgents" }),
      quit,
    });
    // (the core service turned on by the first start: the app joins it, which ends its own session and that session's
    // agents; while one of them works or waits for you, once none does)
    const joinCore = joinCoreWhenFree({ view: shellPort, retry: () => session?.retry(), log: say("info") });
    const openSettings = () => host.openSettings("");
    const usageBars = (remove: boolean) => setUpUsageBars(host, () => fs.readFileSync(snippet, "utf8"), settings, { remove });
    // (the first start: once the dashboard has first shown, or again from Set Up Talpy Den Again…, one at a time; its
    // core turned on, the session tries it again)
    // (a failure said in the log: "First start stopped: …")
    let summary: Promise<unknown> | undefined; // (the first start's summary, till it's closed)
    const setUp = appSetUp(async (again: boolean) => {
      const report = await firstStart({
        host, settings, state: stateFile, env, python: settings.python(), codeDir, snippet: () => fs.readFileSync(snippet, "utf8"),
        appUnits: APP_UNITS, execPath: process.execPath, quitting: quitting.signal, imported: importCounts(stateFile),
        usageBarsWanted: () => usageBarsWantedIn(shellPort.view),
        planAccount: () => planAccountIn(shellPort.view),
        claudeHere: () => claudeHereIn(shellPort.view),
        checked: () => claudeSaid(shellPort),
        onSummary: (closed) => void (summary = closed),
      }, again);
      if (report?.core === "done") await joinCore.join();
    }, (level, m) => log.line(level, m));
    // (the window outside its pages: the tray, its items' failures said as the command menu's: host.fromTray; the global
    // shortcut's press too)
    const fromTray = (call: SessionCall, label: string) => void host.fromTray({ call, label }, () => session?.run(call));
    const tray = new AppTray({
      pages: dashboard,
      run: fromTray,
      quit: () => void quitAsking(),
      // (the last window closed with no tray: the core service's agents keep running there, so nothing asked; the app's
      // own core's end with it, so asked as Quit asks)
      lastQuit: () => (session?.connected ? quit() : void quitAsking()),
      setUpUsageBars: () => void usageBars(false),
      openSettings: () => void host.fromTray({ id: "talpyDen.openSettings", label: "Open Settings" }, openSettings),
      watcher: trayWatch,
      closing: () => dashboardCloses(env),
      lastClosing: () => lastWindowCloses(env),
      iconDir: path.join(__dirname, "tray"),
      panel,
      style: () => trayIconOf(settingsFile.get<unknown>("trayIcon", "colored")),
      lock,
      env,
      log: say("warn"),
    });
    const trayRestyled = settingsFile.onDidChange((keys) => {
      if (keys.includes("trayIcon")) tray.restyle();
    });
    shellPort.followView(tray);
    // (an upgrade while the installed app ran: the package restarted the core, which refuses the old app; it runs the core
    // itself meanwhile, and offers to restart, as VS Code's Restart to Update; its agents' chats end with it, so it asks
    // first while they're at work, as Quit does)
    const RESTART = "Restart Talpy Den";
    const updated = async () => {
      if ((await host.message("info", "Talpy Den was updated. Restart it to use the new version.", undefined, RESTART)) !== RESTART) return;
      await quitAsking(() => {
        app.relaunch({ args: restartArgs(process.argv) });
        quit();
      });
    };
    session = startAppSession({
      env, host, ports: { terminals, editor, chats, pages: dashboard, window: tray }, codeDir, lock, log: say("info"),
      ...(installedApp(process.execPath) ? { updated: () => void updated() } : {}),
    });
    // (the global shortcut: Shortcut key's, taken once the first start is over as the dashboard first shows, and again as
    // it changes; a press goes to the chat that needs you through the tray's runner, or shows or hides the dashboard as
    // a tray click, as the settings say)
    const setUpOver = new Emitter<void>();
    const shortcut = new AppShortcut({
      gs: namedShortcuts(globalShortcut, app, "Talpy Den"), // (its name in the desktop's list: shortcut.ts)
      key: () => settings.shortcutKey(),
      onDidChange: (listener) => settingsFile.onDidChange((keys) => {
        if (keys.includes("shortcutKey")) listener();
      }),
      press: shortcutPress({ settings, run: fromTray, pages: dashboard }),
      log: say("warn"),
      after: setUpOver.event,
    });
    // (the pages' commands: the session's call, or the app's action, each failing as it fails, for the host to say)
    const actions = appActions({
      openSettings,
      showLog: () => host.showLog(),
      openExternal: (url) => host.openExternal(url),
      setUpUsageBars: usageBars,
      setUpAgain: () => setUp(true),
      showDashboard: () => dashboard.show(),
      quit: () => quitAsking(),
      switchView: () => host.switchView(),
      about: () => showAbout(host, {
        electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node,
        os: `${os.type()} ${os.arch()} ${os.release()}`,
      }),
    });
    host.runCommand = (id) => runAppCommand(id, (call) => session?.run(call), actions);
    // (first start, once the dashboard has first shown: at once, or once you open it from the tray; the shortcut taken
    // once it's over, its summary closed: the desktop's question for it (Plasma's Global Shortcuts Requested, GNOME's
    // Add Keyboard Shortcuts) would come up over setup's questions. On GNOME with Wayland, a shortcut GNOME keeps
    // already is set first: keepGnomeShortcut)
    const firstShown = dashboard.onDidShow(() => {
      firstShown.dispose();
      void setUp(false).catch(() => undefined) // (said in the log: appSetUp)
        .then(() => summary).catch(() => undefined)
        .then(() => desktop.gnomeWayland ? keepGnomeShortcut({ settings: settingsFile, state: stateFile, kept: () => gnomeShortcutKeys(env), log: (level, m) => log.line(level, m) }) : undefined)
        .finally(() => setUpOver.fire());
    });
    const startAtLogin = followStartAtLogin(host.settings, env, process.execPath, say("info"));
    // (the update check, while the setting updateCheck is on, which the first start asks; the installed app's alone)
    const updates = new UpdateCheck({
      settings: host.settings, state: stateFile, host, fetch: updatesFetch(), installed: installedApp(process.execPath),
      log: (level, m) => log.line(level, m),
    });
    if (OFFSCREEN) {
      (globalThis as { talpyDenTest?: unknown }).talpyDenTest = { session, tray, pages: dashboard, chats, tiles, cancelled: () => cancelledRequests(defaultSession) };
    }
    // (a while after the start, out of its way)
    const oldData = setTimeout(() => void removeOldData(cacheDir(env)).then((gone) => {
      if (gone) log.line("info", "Removed the app's old data in ~/.cache/talpy-den/electron: it's in ~/.local/state now");
    }), OLD_DATA_MS);
    const made: Disposable[] = [{ dispose: () => clearTimeout(oldData) }, joinCore, shortcut, firstShown, startAtLogin, updates, session, trayRestyled, tray, viewChanged, restyled, dashboard, chats, tiles, shellPort, host, area, terminals, notifications, lock,
      kwin, trayWatch, panel, settingsFile];
    app.once("will-quit", () => {
      for (const part of made) {
        try {
          part.dispose();
        } catch (error) {
          log.line("warn", `Quitting: a part didn't stop cleanly (${error instanceof Error ? error.name : typeof error})`);
        }
      }
    });
    // (a second start that came before the app was ready shows it, as a start that isn't hidden)
    const shownBySecond = secondStarts.ready(dashboard);
    void startsHidden(process.argv, env).then((hidden) => {
      if (hidden) log.line("info", "Started hidden (--hidden): in the tray");
      else if (!shownBySecond) void dashboard.show();
    });
  }, { log: (m) => log.line("error", m), errorBox: (title, text) => dialog.showErrorBox(title, text), exit: (code) => app.exit(code) }));
}
