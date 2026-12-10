# Talpy Den app, release 3: the app Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A desktop app, Talpy Den on Electron, that the owner can use every day next to the old Plasma widget. It has:
- the dashboard and a Talpy Chat window for each chat;
- a tray icon;
- notifications in the focused window, or on the desktop with their buttons;
- a settings page, dialogs and a command menu in the shared UI;
- the Markdown app;
- a first-start setup, a one-time import of the widget's and VS Code's settings, and an rpm.

It is a client of release 2's core service, exactly as a VS Code window is.

**Release 3 in two parts (owner's question Q1; execution goes ahead on it).**
- **3a (Tasks 1–15, below)** is the app itself. It ends in an rpm the owner installs next to the old widget, which keeps doing what 3b ports.
- **3b (outlined at the end)** is what only Plasma has: phone notifications through KDE Connect, the global shortcuts and keyboard answers, Plasma's notification touches, Talpy Chat's own font and window placement, the Accounts and Hosts settings pages, and windows that hold still while covered. It also measures the budgets again.
- Each part ends in a working Talpy Den. By the end of 3b, everything the spec's release 3 promises is there.

**Architecture:** four layers, in this order, so each task leaves a working Talpy Den.
1. **Core first (Tasks 1–6).** Everything the app needs that isn't Electron is core code, under `core/src/app` and `core/src/platform/linux`, tested without Electron:
   - the app as a second client kind;
   - its settings and state files, and the settings' schema;
   - dialogs drawn by the page;
   - the app's `HostServices` (`AppHost`): a dialog goes to the focused window, a notification to the window or the desktop;
   - the desktop's terminals and the hand-offs to VS Code, Okular or the browser;
   - the words the core uses when the client isn't VS Code.
2. **The shell (Tasks 7–9).** `app/` is an Electron package, and it only adapts: windows, the tray, the preload bridge, a `talpy:` protocol for the UI's files, the clipboard and the file dialog. It runs the dashboard page, Talpy Chat windows and the tray as the session's ports (`ViewSurfaces`, `PaneSurfaces`, `WindowPort`), with `AppHost` as their host.
   - It connects to the core with `connectCore`, which is VS Code's code moved into core.
   - With no usable core, it runs the session in-process, as VS Code does.
   - The pages are VS Code's own bundles, unchanged. The preload gives them the `acquireVsCodeApi` they already call, and `vscode/webview/theme.css` gives them the `--vscode-*` colours.
3. **The app's own UI (Tasks 10–13):** the first-start setup, the settings page, the command menu (with the app's toolbar and its log), and the one-time import.
4. **Shipping (Tasks 14–15):** the rpm, end-to-end tests under Playwright, the budgets measured, and the owner's check.

**Tech Stack:**
- TypeScript (strict, ES2022, CommonJS) and esbuild. `node:test`.
- Electron 45.4.1, electron-builder 26.18.0 (rpm), playwright-core 1.65.1 (its `_electron`). `app/` builds and tests on Node 22 or newer; core keeps Node 18; the rpm needs no Node.
- Preact, as the UI already uses (`vscode/package.json`).
- Python 3: `jump.py` gains four flags. The SSH-host scripts stay on 3.7.
- systemd user units, gdbus (`org.freedesktop.Notifications`, `org.freedesktop.ScreenSaver`), bash (`install.sh`).

**Spec:** `docs/superpowers/specs/2026-11-20-talpy-den-app-design.md`. The sections this plan draws on:
- "The app (Electron)", "Parity on release day", "Notifications and questions", "Settings";
- "Privacy and security rules", "Performance budgets", "Packaging, updates, releases";
- "Releases, in order" item 3, "Testing";
- "Decided by the owner", "My calls", "Left to the builder", "Risks" (the first-start setup).

Release 2's plan (`2026-11-21-talpy-den-app-release-2-core-process.md`) says what the core and the connection give a client: `connectCore`, `CoreLink`, `RemoteSession`, `serveHost`, `servePorts`, the hello and its `buildId`, the socket path rules, `startSession`, and a session per window.

## Progress and handoff

Kept current after every task (the owner's rule: "always save and update the plan so new chats can follow up"). A new chat resumes from here: read this section, then the next open task.

**Where release 3 stands (2026-11-26): built, reviewed, waiting for the owner.**
- Every task of this plan and of the chat-area plan is done. The whole release's final review and its fix wave are done (the chat-area plan's Progress says how). The branch is `worktree-app-r3` at the commit after `058192ba`.
- **Counts:** core 726, VS Code 517, Python 1896 (9 real-time scroll tests run with `TALPY_DEN_REALTIME=1`), app 248 (+5 rpm-only). All green.
- **Built:**
  - `app/release/talpy-den-1.23.0.x86_64.rpm`: in the Fedora 45 container, 2026-11-26 07:34; its `rpm.test.ts` 11/11.
  - `vscode/talpy-den-1.23.0.vsix`.
- **Every ruling** made on the owner's behalf: `2026-11-26-talpy-den-app-release-3-rulings.md`.
- **Next:**
  1. **Task 15's Step 3:** the laptop's measurements, on the owner's session and display. It waits for the owner's go-ahead.
  2. **Step 7:** the owner's days of hands-on testing, with the checklist in the notes below.
  3. **Then:** merge releases 2 and 3 to main and push, after the owner's OK.
  4. **What the owner finds:** fixes on this branch first.
  5. **Afterwards:** the rest of 3b (items 1–5 and 8), then release 4.

- **Execution:** subagent-driven, as releases 1 and 2. The owner said to go on release after release without stopping (2026-11-21). Questions are collected, not asked.
- **Branch:** `worktree-app-r3`, stacked on release 2's final head: Task 12's commit on `worktree-app-core-r2`, after its owner's check. Make it a new worktree from that head with `superpowers:using-git-worktrees`. When release 2 merges into `main`, `main` is merged in here.
- **Execution ledger:** `.superpowers/sdd/2026-11-21-talpy-den-app-release-3-app/progress.md` in the worktree (git-ignored scratch), as for releases 1 and 2.
- **Before Task 1:** release 2 is done, Task 11 included, and its fix wave has landed. This plan assumes:
  - `connectCore` exists, in `vscode/src/coreClient.ts`;
  - the reconnect policy (one reconnect on a drop, else in-process; a second drop within 60 s means in-process for good) is `WindowSession` in `vscode/src/coreClient.ts` (Task 1 renames it `keepSession` and moves it with the file);
  - **C2-6 and C2-7 (`coreClient.ts`),** which Task 1 moves: the close handler is registered before `start()`; the folder check is on `coreFolderPrivate`; "for good" is decided on `said !== undefined`; one log line for a command cut off by a drop; the core's closing reason is cut with `shown()`. Task 1 starts only after those commits land;
  - **I2:** `startSession` returns `StartedSession` with `dispose(end?: SessionEnd): Promise<void>` (`"cut off"` sends held replies at once; Task 1's `retry()`);
  - **I3 and I4:** the core's service has `StartLimitIntervalSec=60`, `StartLimitBurst=5`, `RestartSec=1`, `RestartPreventExitStatus=78` and `KillMode=process`; permanent refusals exit 78; when the start limit hits, the socket fails and stops listening (Tasks 10 and 14);
  - **I5:** the worker's `python` is resolved on the run's `PATH`. That is consistent with the app's in-process `WorkerPool`: no change;
  - **B2:** the 1 s shared status answer is keyed on (request, environment). An app session and a VS Code session have different environments, so they still check twice, as Q3 says. Task 15 measures the core with both;
  - **B3:** pacing while locked reaches in-process sessions only through `SessionOptions.lock`, which Task 9 gives the app's session: consistent;
  - **C2-8:** `ChatPlace` may gain a "made" field: Tasks 7 and 8 follow `ChatPlace` as it lands;
  - **C2-3:** VS Code tests that activate get a temp `XDG_RUNTIME_DIR`: keep that in the tests Task 1 touches.
  If any of this is elsewhere, Task 1 moves it from where it is.
- **Owner's open questions:** see `2026-11-21-talpy-den-app-release-3-questions.md` next to this plan. Execution goes ahead on the defaults written there.
- Pre-flight (applied): 44 findings (16 blocking), all accepted (Ruling R3-P1, F14 as R3-P2/Q8); see `.superpowers/sdd/2026-11-21-talpy-den-app-release-3-app/preflight.md`.
- **After Task 14 come Tasks 16–23** (`2026-11-24-talpy-den-app-release-3-chat-area.md`: the chat area, colours and the chat menu), **then Task 15**:
  - read that plan's section "For 3a's Task 15";
  - Step 3 adds its Task 22 scenarios (`fake_chats.py --extra 10`, `TALPY_DEN_BUDGETS=1`);
  - Step 4's `docs/development.md` names `TALPY_DEN_BUDGETS`, and `vscode/CHANGELOG.md` gets the chat menu, the colours, the colour filter, Rename and Notify me (VS Code's view has them);
  - Step 7 adds that plan's owner's checks;
  - the side-by-side check holds the app to that plan's Differences too.

| Task | Status | Commits | Review | Notes |
|---|---|---|---|---|
| 1 Clients of more than one kind | done | 142b56b0, eb341312 | clean after 1 fix round | `core/src/client/coreClient.ts` (moved by `git mv` from `vscode/src`): `connectCore` takes `environmentChanged` (VS Code passes its visible-editors event), and `keepSession` is `WindowSession` moved, with `waiting`, `run`, `retry()` (it disposes the in-process session "cut off"; a no-op under `TALPY_DEN_CORE=off`; a retry that connects starts a fresh 60 s window), `afterMiss` (never under off) and a `connect?` seam for tests. The hello carries a `ClientKind` (`"vscode"`, `"app"`); state is kept per kind. `environment.client`. Test helpers live in `core/test/support/coreProcess.ts`, and `testEnvironment()` sets `DBUS_SESSION_BUS_ADDRESS` to a missing bus. Core 384, VS Code 382, Python 1735 OK. Deferred to Task 7: the "Runs … in this window" log line before a later connect through `afterMiss`. |
| 2 The settings file, the state file and the schema | done | 2ca01019, 6795a923 | clean after 1 fix round | `core/src/app/`: `settingsFile.ts` (`$XDG_CONFIG_HOME/talpy-den/settings.json`), `stateFile.ts` (`$XDG_STATE_HOME/talpy-den/app-state.json`), both written through `updateObjectFile` (a temp file at 0600, a re-read and merge before the write and again before the rename, folders made 0700). A corrupt state file is kept as `.bad-<time>`. `schema.ts`: one entry per setting, with defaults equal to package.json's and main.xml's (tested). The descriptions are shared with VS Code in neutral words; `descriptionApp` exists only where the meaning differs (`awayMinutes`: the screen lock). A test checks that no app-shown setting says "VS Code". Core 412, VS Code 382, Python 1735 OK. |
| 3 Dialogs in the page | done | 36bb1b5c, 40a6a92d, 306cc060 | clean after 1 fix round | **What the page draws:** quick picks, input boxes, modal messages, toasts and progress, for a host that has none of its own. Core `Dialogs` sits in `core/src/app/dialogs.ts`; the page side is `DialogLayer.tsx`, `util/dialogs.ts` and `util/dialogState.ts`.<br>**VS Code's behaviour, ported:** its fuzzy match and sort; Linux button order; its words; its keys and focus return; toasts at 15/18/20 s, timed from when each came, with sticky ones never expiring.<br>**Listed differences from VS Code** are in the task report. One is difference 7: toasts with actions stay until answered, since there is no notification centre.<br>**Bundle rule:** `env.ts` is never in the chat bundle, checked by a metafile test.<br>**Pre-existing bug fixed (40a6a92d):** the notifier's lead file is now written aside and renamed over, so readers never see it torn. Also carried to release 2.<br>**Tests:** core 426, VS Code 396, Python 1735 OK. |
| 4 The app's host | done | 93e6a048, 48f97cd4, 0662669b | clean after 2 fix rounds | **What it adds:** `AppHost`, `DesktopNotifications` and the links, in `core/src/app/`. A dialog opens in the focused window; with none focused, it brings up the dashboard. Notifications go to the desktop, or become a toast in the dashboard when there is no notification server.<br>**Notifications:** normal urgency. Each expires at VS Code's times by level, and sticky ones never expire. An expired notification stays answerable in the app, and the request closes after 10 minutes. The default click is the Notifier's own Open (`lastIndexOf`).<br>**Who notifies:** the lead file carries `client` and `focused`, written atomically. The app writes a presence note (`app-notify.json`). An unfocused VS Code window yields to a live app, and notes its blur at once.<br>**Away:** in the app it means the screen is locked. The app never writes or reads VS Code's `vscode-active.json`.<br>**Keeper names:** `app:<sessionId>` and `vscode:<sessionId>`.<br>**Carried to Task 7:** the core pings the app and stops refreshing its presence when the app doesn't answer. A page reload must fire `onDidClose`.<br>**Tests:** core 468, VS Code 410, Python 1788 OK. |
| 5 The desktop's terminals, the hand-offs and the usage bars | done | 5101ecd2, e5321db1, c49b98c1 | clean (Approved), then a round of minors | `core/src/platform/linux/terminals.ts` (`DesktopTerminals` through `jump.py --open-terminal`; a second run of one key shares the first; an SSH chat's terminal kept until it's listed or `UNLISTED_MS`), `handoff.ts` (plans and changes to the desktop's apps; `--open-comparison` checks its manifest), `core/src/usageBars.ts` (VS Code's Set Up Usage Bars flow word for word, moved with `git mv`; `plan()` on the host's environment; the wrapper's label neutral and ignored by the up-to-date check). A failed run is said as an error, once. Terminals: the desktop's own, then xdg-terminal-exec, x-terminal-emulator, konsole, gnome-terminal, xterm. Core 494, VS Code 403 (7 moved to core), Python 1794 OK. |
| 6 Words and ways for a client that isn't VS Code | done | 990852bd, 16905482 | clean after 1 fix round | **Mechanism.** `core/src/clientWords.ts` (`wordsFor(client)`), `vscode/webview/util/shell.ts` (no side effects) and `words.ts` (`words(shell)`), and `keys.mjs` gains kind "app". In the app, `openIn()` returns "system".<br>**What the app does differently:**<ul><li>Account switch: Plasma's (`accounts.py --default`).</li><li>Host plans: edited through `jump.py --remote-edit`.</li><li>Reopen: in VS Code via `jump.py --vscode`.</li></ul>**What the app says differently:**<ul><li>Edits: "your text editor" (VS Code for a host's file).</li><li>Send and Interrupt: tmux only.</li><li>Hints: the app's own … menu and command menu (Task 12 must provide both, including two palette titles).</li><li>Status-bar words: gated by client.</li></ul>**Checks.** A TypeScript-parser scan flags "VS Code" and VS Code-only concepts in app-reachable strings, with an allowed list and its reasons. VS Code's words are pinned byte for byte.<br>**Counts.** Core 509, VS Code 407, Python 1794 OK. |
| 7 The app: Electron and the dashboard window | done | f8ae0d79, 473b7552, 47462fcb, 7d445a86, 934a1d48, 88df9dc4, 67c16dc8, 44371d6d, e6f4af8c, 02516501 | clean after 1 fix round | **What it adds:** `app/` (Electron `45.4.1`): the dashboard window, a client of the core like VS Code, locked down as the Global Constraints list (the `talpy:` protocol only, CSP, sandbox, no menu, IPC checked by frame).<br>**Parity:** `vscode/webview/theme.css` carries VS Code 1.147's palettes and its default webview stylesheet (scrollbars, links, code, kbd); VS Code's own pages never load it. A link opens in the browser (http and https only) and the page stays.<br>**Carried items, done:** the core pings the app and stops refreshing its presence when it doesn't answer; a reload fires `onDidClose`; a focused window with no page; `afterMiss` gets the miss and the app restarts its core only when a core of another build refused it.<br>**Robustness:** renderer reloads capped at 3 a minute; the window background from the theme (no white flash). The app builds VS Code's bundles into `app/out/vscode-ui`, never `vscode/dist`.<br>**Tests:** no test runs the real `podman`, `docker` or `nerdctl` (stubs in `core/test/support/engines.ts`, first on `PATH` everywhere). Smoke tests on headless Ozone, sandboxed (no Xvfb here; Q9). App 35, core 515, VS Code 407, Python 1794 OK.<br>**Differences from VS Code** are listed in the section of that name below. |
| 8 Talpy Chat windows | done | 95b3186c, 3703ccea, 25f8ea8b | clean after 1 fix round | **What it adds:** `app/src/main/chats.ts` (`AppChats`): each chat in a Talpy Chat window of its own, VS Code's chat page (`app/pages/chat.html`). The window model is shared: `pageWindow.ts` (`PageLoad`, `PageWindow`), and `dashboard.ts` is rebuilt on it.<br>**Keys:** `CHAT_KEYS` now lives in `core/src/shared/pane.ts`. In the app, bound keys reach the page as VS Code's webview hands them on: after the page's own handlers, the command run once the page has redrawn. Ctrl+W closes the window. Ctrl+Tab and Ctrl+Shift+Tab go through the chat windows in Plasma's order (`core/src/app/windowCycle.ts` `nextWindow`: the last one first, 1.5 s runs). The window keys come from `keys.mjs` (`bindingsOf`); Ctrl+=, Ctrl+- and Ctrl+0 set the text size, as in Plasma.<br>**Modals:** while a modal box is open on a chat's page (`Dialogs.modalOn`, `AppHost.modalOpen`), its window keys and the window manager's close wait, as VS Code blocks them. Quit and the session's end still close it.<br>**Tests:** the smoke world waits for its processes and ends any left by pid. Core 521, VS Code 412, Python 1794, app 59 OK. A chat window opened in 139 ms (headless, one window). |
| 9 The tray, and nothing drawn when nobody looks | done | 6807baed, 007f4b96, 49f808b6, a3ba4e1a | Approved, then a round of minors re-reviewed clean | **Tray:** `app/src/main/tray.ts` (`AppTray`): VS Code's status-bar glyphs as PNGs (`app/build/trayIcons.mjs`, `build/tray/<overall>-{light,dark}.png` and `-2x.png`; `OVERALLS` in `core/src/shared/types.ts`). The tooltip follows VS Code's hover: "Talpy Den", then the lines, then the account tip. The menu: Open Talpy Den, Go to the Chat That Needs You, New Chat…, Find a Chat…, Open Settings, Quit Talpy Den.<br>**Closing:** the core decides (`core/src/platform/linux/trayWatch.ts`, `core/src/app/trayHost.ts`). The icon is made only when the desktop has a tray (`org.kde.StatusNotifierWatcher` on the bus), even a late one. With a tray, closing the dashboard hides it. With none, it closes alone, and the app quits with its last window. Quit ends the session first.<br>**Nothing drawn:** the dashboard page holds state while unseen and draws the newest when shown (shared UI). A focused field is read-only while unseen, so no caret blinks. Paints in 2 s: dashboard 64 shown, 0 hidden, minimized or locked; a working chat 24 shown, 0 locked.<br>**Carried fix:** the status item's usage is the account it names (core; VS Code's words unchanged unless the Claude Code extension is absent).<br>**Tests:** core 527, VS Code 415, Python 1794, app 72 OK.<br>**Owner's check:** the tray on Plasma (one click shows, a second hides; multi-line tooltip), and GNOME without AppIndicator. |
| 10 First start | done | 66a3364f, e409a1e5, b98f9bec | Approved, then a round of minors re-reviewed clean | **What it adds:** `core/src/app/firstStart.ts` (`firstStart`, `autostartEntry`, `setStartAtLogin`, `APP_UNITS`). Once the dashboard has first shown, it asks step by step in `install.sh`'s words, each a modal: the app's core socket (a failed one reset and started; `install.sh`'s core replaced only on yes, as `--uninstall --core` removes it); the usage bars (Task 5's flow); the permission hooks; Live mode; start at login. The last message says how to undo each step.<br>**Rules:** Not Now changes nothing and asks again. A quit while it asks ends the flow, sets nothing, and it asks again. After the core step is `done`, the session reconnects. `--hidden` (the autostart's) is honoured only where the desktop has a tray.<br>**Start at login:** off by default. The first start's Yes turns it on and writes `~/.config/autostart/org.wzaielamri.talpyden.app.desktop`.<br>**`install.sh`:** `--core` leaves the app's core alone. `--uninstall` keeps the status-line snippet and hooks while the app's core unit is there.<br>**Shared UI:** a dialog posted at "ready" is no longer lost (`useLayoutEffect`). A modal's message scrolls in a short window, and its buttons stay inside it.<br>**Tests:** core 540, VS Code 416, Python 1796, app 74 OK.<br>**Task 14 to check:** `Icon=talpy-den`, the installed-app binary name, and a preset-enabled socket on real systemd. |
| 11 The settings page | done | 37c4ca72, 769aeff7, 6787dfe8, 8ee7db85 | clean after 1 fix round | **What it adds:** `vscode/webview/components/SettingsPage.tsx` and its pure logic in `util/settingsPage.ts`. The page follows VS Code 1.147's Settings editor: its row layout, styles, Tab order (the control, then the ⚙), "Reset Setting", the search box with its clear button and "N Settings Found", and the modified bar with its hover text. All of these were read from the installed VS Code.<br>**Editing:** changes apply at once. A refused value shows its problem and the file is unchanged. A broken file shows a banner and disables every control. Hand edits are followed (`SettingsFile.onDidChangeFile`). A link to one setting reveals its row.<br>**Opening:** the dashboard's gear and the tray's Open Settings both open it. VS Code's pages never get `appSettings`.<br>**Colours:** every colour in `theme.css` is read from VS Code 1.147's theme files or its registered defaults, with its source noted, and checked by `app/test/theme.test.ts`. This fixed 12 wrong values in Task 7's palette.<br>**Parity test:** fixed so it no longer depends on the clock (one clock, each leg's own steps).<br>**Tests:** core 545, VS Code 426, Python 1796, app 82 OK.<br>**Carried to Task 12:** the app's header gets a real gear (the smoke test's `gear()` becomes a click). |
| 12 The command menu, the app's toolbar and its log | done | 35d6bf14, 866881a9, e622d9fa | clean after 2 fix rounds | **What it adds:** `core/src/app/commands.ts` (`SESSION_COMMANDS`, `APP_COMMANDS` = package.json's commands less `VSCODE_ONLY` plus the app's three, `when()`, `shownCommands()`, `viewTitle()`, `runAppCommand`, the history), `appCommands.ts` and `appLog.ts` (split from `appHost.ts`). Pages: `CommandMenu.tsx` + `util/commandMenu.ts` (VS Code 1.147's palette: its filter, ranking, recently used first, similar commands, its words and key labels), `AppToolbar.tsx` (the view's title buttons and the … menu ending with Command Palette...), `LogPanel.tsx` (Show Log in the dashboard's place), `util/popupKeys.ts`.<br>**Keys:** Ctrl+Shift+P opens the menu and Ctrl+, opens the settings, in the dashboard and in chat windows. The open command menu takes every key before the page's own listeners (Escape closes only the menu, never the find bar or the game). The … menu takes only the keys it acts on.<br>**Failures:** said in VS Code's words: a modal "Command '<Category: Title>' resulted in an error" from the menu or the tray (on the focused window, else the dashboard), an error toast from the toolbar, and one `[error]` log line each. Set Up Talpy Den Again… runs one first start at a time.<br>**Log:** follows new lines only while it is shown and seen: it stops on Back and while the dashboard is hidden, minimized or locked, and catches up when seen again.<br>**Carried items done:** the header's real gear, Toggle Demo Data and Answer Permission Prompts… by their titles, Default Claude Account… in the … menu, the tray's Open Settings shares the menu's action. 10 Differences listed.<br>**Tests:** core 563, VS Code 435, Python 1796, app 91 OK.<br>**Deferred minor (final review):** a log batch queued in the same turn as a hide is still posted once. |
| 13 The one-time import | done | 559fc9d0, ed1ee69f, 798ff7fa | Approved, then a round of minors and one test, re-reviewed clean | **What it adds:** `core/src/app/importSettings.ts` (`plasmaFile`, `vscodeFiles`, `stripJsonc`, `importOnce`, `importCounts`), called in `app/src/main/main.ts` before the session starts; `PLASMA_DEFAULTS` in `plasmaKeys.ts`, checked against `main.xml` (typed as `talpy_den.py`'s `config_defaults()`).<br>**Rules:** each key once (`app.imported`); a key the app has been given a value for is never touched; Plasma's value where it isn't main.xml's default, else VS Code's where its settings.json sets it, else Plasma's — but a Plasma default that equals the app's own default writes nothing (so the settings page doesn't show ~45 untouched settings as modified, and later default changes still reach the user). A key is marked only after its write reads back; a refused value is skipped and marked. The log names keys, never values (errors included). Nothing it reads is written.<br>**First message:** the counts are kept in the state (`app.importCounts`) until the first start completes, so Not Now or a quit doesn't lose them.<br>**Tests:** core 581, VS Code 435, Python 1796, app 91 OK. Every test uses temporary HOME and XDG folders.<br>**Task 15 to check:** the import on the owner's real files (read-only).  |
| 14 The rpm | done | 4e20f116, 82c16446, 00d0c2fe | Approved, then two rounds (upgrade-safe remove script; minors), re-reviewed clean | **What it adds:** `app/electron-builder.yml` (electron-builder 26.18.0), `npm run rpm`, `app/test/rpm.test.ts` (no-build checks; built-rpm checks with `TALPY_DEN_RPM`). The units are generated from `core/systemd/` (only ExecStart's paths and `Environment=ELECTRON_RUN_AS_NODE=1` differ) and the icon copied from VS Code's.<br>**The rpm:** `/opt/talpy-den` (owned folders, 0755), `/usr/bin/talpy-den`, `org.wzaielamri.talpyden.app.desktop`, the hicolor icon `talpy-den`, `/usr/lib/systemd/user/talpy-den-core.{socket,service}`; nothing of the widget, nothing in a home. Its remove script acts only on a real erase, so a reinstall or upgrade keeps `/usr/bin/talpy-den`. Electron's fuses: RunAsNode on (the core needs it), inspect, NODE_OPTIONS and file-protocol privileges off, the app only from its asar.<br>**Built without sudo:** in a throwaway rootless podman Fedora 45 container (docs/development.md gives both ways); checked there on real systemd 262: socket activation right after install, a preset-enabled and a failed socket, no systemd → exit 78. The autostart entry gains `TryExec`; the docs give uninstall steps.<br>**Tests:** core 581, VS Code 435, Python 1797, app 99 (with the built rpm) OK.<br>**For the owner:** `sudo dnf install app/release/talpy-den-1.23.0.x86_64.rpm` (later builds: `dnf reinstall`); building on the host needs `sudo dnf install rpm-build libxcrypt-compat`. Listed for the owner's veto: `i@izs.me` (an npm notice in package-lock) allowed in `tools/public-identities.txt`; the rpm ships electron-builder's AppArmor profile and is unsigned (release 4).<br>**Task 15 to check:** start the installed app (its minified main/preload aren't run by tests); `StartupWMClass` against the window's app id; a debugger by hand in RunAsNode mode is the user's own (ruled). |
| 15 End to end, the budgets, docs, the owner's check | Steps 1, 2, 4–6 and the carried items done; Steps 3 and 7 wait for the owner | 7d81f3b6, ae1f15c6; fix round 40991f63, 69e6866b, 9ffd63a7, 0d117d61, dda7690f | Approved with minors; a side-by-side survey against a real VS Code 1.147 (offline, temp profile) found 25 unlisted differences — all fixed with the minors in one round, re-reviewed clean | Task 15's notes, below the table: the end-to-end test, the counts, the rpm and the installed app, the import on your files, and the lists for Steps 3 and 7. |

**Mechanical or judgment:**
- Mechanical (a cheap model can do them): Task 2, Task 13, and Task 14 (but for its Step 4, the units' paths in the built rpm).
- Judgment: Tasks 1, 3–12 and 15.
- Task 4 (where every dialog and notification goes) and Task 7 (the shell's security and the connection) carry the most risk; give them the strongest model.

**Task 15's notes** (the end-to-end test, the docs, the rpm and the carried items are done; Steps 3 and 7 wait for the owner's go-ahead, as releases 1 and 2's did: both run on your session, and Step 7 installs into your system):

- **End to end** (`app/test/smoke.test.ts`, "end to end": ten steps, one world; Chromium's headless platform here, no Xvfb): green in three runs alone and in the full suite, its ten steps in 10–12 s. What it showed: started with `--hidden` (a tray on the bus), no window and nothing asked; the tray's menu "Open Talpy Den, Bench turn chat — working, New Chat…, Find a Chat…, Open Settings, Quit Talpy Den"; the core's journal "Window #1 came: 1 open"; the dashboard from the tray's Open Talpy Den with the chat at work and "Recent chats (2)"; the first message "Set up Talpy Den", Not Now (nothing set up); Find a Chat… listing the three chats for "Bench"; Bench short chat's window ("Bench short chat — Talpy Chat") with its conversation; "hello" asking "Trust ~/repos/bench-app?", then the stand-in `claude` asked `claude --bg --resume <id> … hello` and the chat's line "claude --bg failed (exit code 97)", the message back in its box, no network tool; Notify when done off in `settings.json`; with no window focused, one desktop notification "Bench turn chat asks for a permission" / "npm test -- --grep live-1 · ~/repos/bench-app", its buttons Allow once, Deny, Deny with a note…, Open (a click on it: Open), and its Deny written as the hook's answer (`deny`); 0 paints in 2 s from either window with the dashboard hidden and the screen locked; the tray's Quit: the app's process gone, "Window #1 left: 0 open". No difference from VS Code's behaviour came up, so nothing was fixed.
- **The four checks** (each under the plan's `iso`, after the installs): core 687, VS Code 494, Python 1885 OK, app 199 pass + 4 rpm-only skips (203; BASE 189 + 4: the ten end-to-end steps are the new ones). `TALPY_DEN_RPM=release/talpy-den-1.23.0.x86_64.rpm`: `rpm.test.ts` 8/8 on the built rpm.
- **The builds:** `vscode/talpy-den-1.23.0.vsix` (1,069,566 bytes, 42 files); `app/release/talpy-den-1.23.0.x86_64.rpm` (91,090,637 bytes, sha256 `cff52734e627eb1618817ff09a16438d734dc543a75c45f707d3b33ba92c061a`), built in the throwaway rootless Fedora 45 container (docs/development.md's command).
- **The installed app, started** (Fedora 45 container with systemd as PID 1, a user whose manager runs by lingering, an Xvfb of its own, no TCP): `systemctl --user enable --now talpy-den-core.socket` (as the first start does), then `talpy-den` on the Xvfb. In 25 s the dashboard showed, 440×780, with the first start's message over it (a screenshot); the core's journal: "Started talpy-den-core.service", "Talpy Den's core started (build 1.23.0+7f725523f7c3, …)", "Window #1 came: 1 open", "The screen's lock isn't followed (org.freedesktop.ScreenSaver didn't answer): …" (the container has no screen saver). A SIGTERM to its pid: exit status 0 at once, none of its processes left (its two gdbus monitors too), and the core's "Connection #1: closed: the other end closed", "Window #1 left: 0 open", the core still running for the next client (NRestarts=0). The app printed nothing on stdout or stderr. The dashboard window's X11 class is `org.wzaielamri.talpyden.app` (the desktop file's name, from `desktopName`), and Chromium's hidden 10×10 leader window's is `talpy-den`: the desktop file's `StartupWMClass=talpy-den` names the hidden one (Step 7 checks the grouping on a real desktop).
- **The units on an older systemd:** Fedora 41's systemd 256.17, the rpm installed, `systemd-analyze --user --man=no --generators=no verify` of the socket and the service, as root and as a user: exit 0, no output.
- **The import on your own files** (read-only copies of `~/.config/Code/User/settings.json` and `~/.config/plasma-org.kde.plasma.desktop-appletsrc` in a temp home, the dead bus, no display, the 8G cap; counts and keys only; the copies deleted afterwards). The import reads the widget's shared settings file (`$XDG_STATE_HOME/talpy-den/settings.json`, which every Plasma copy writes: Task 13), not the appletsrc, so it ran twice:
  - the two copies as they are: from VS Code 9 (sshHosts, reopenIn, newChatModel, newChatEffort, recapCurrency, newChatMode, playfulTalpy, chatTextScale, oldChats), each written as VS Code has it; from the widget 0 (no shared file); a second start takes nothing;
  - with the shared file made from the appletsrc copy as the widget writes it (two Talpy Den applets there, 15 keys set in each; 13 of them shared ones): from the widget 9 (idlePollInterval, recentChats, sshHosts converted from commas, reopenIn from openChatsIn, recapCurrency, newChatMode, and into the app's state talpyDen.sideQuestions.pick, talpyDen.runBest, talpyDen.digBest), from VS Code 5 (playfulTalpy, chatTextScale, newChatModel, newChatEffort, oldChats); 46 keys marked done; phoneWhileAway, phoneFinished, phoneDevice and paneTerminalFont left for 3b, as the log says. Every key was written as its source says. No key was imported wrongly.
  - fix round 1, with a read-only copy of your real shared file (`~/.local/state/talpy-den/settings.json`, 51 keys in its values) beside the VS Code copy: from the widget 9 (idlePollInterval, recentChats, sshHosts, reopenIn, recapCurrency, newChatMode, talpyDen.sideQuestions.pick, talpyDen.runBest, talpyDen.digBest), from VS Code 5 (playfulTalpy, chatTextScale, newChatModel, newChatEffort, oldChats); 46 keys marked done; the four phone keys left for 3b; a second start takes nothing. The copies deleted.
- **Fix round 1** (the side-by-side's 25 differences, B1–B25, and the review's minors): done; what each became, VS Code 1.147's value and the test that pins it are in `task-15-report.md`'s "Fix round 1". The windows' class is now the desktop file's `StartupWMClass` (`org.wzaielamri.talpyden.app`).

**Step 3, for the owner's go-ahead: the numbers on the laptop's display.** Nothing here has run yet. **It uses your session bus and your display**, so you're told before it runs, and it runs only with your go-ahead: the app's tray icon is in your panel, its desktop notifications show on your desktop, and one scenario locks your screen (the screen-locked one: 120 s, your password to come back). Each runs the app on your session (your display, your session bus, KWin), in a made-up home (`fake_chats.py`), with a core of its own, so it never sees your chats or your settings. Per-thread CPU from `/proc` over 120 s, KWin's repaints over the same 120 s, PSS at the end. The checkout's build (`cd app && npm run build`) or the installed rpm (`/opt/talpy-den/talpy-den` and `/opt/talpy-den/resources/core/talpy-den-core.js` in place of the checkout's Electron and `app/dist/core/talpy-den-core.js`).

- **Setup**, once a scenario (`--extra 10` for the chat area's: ten more chats, "Bench tile chat 1" to 10):
  ```bash
  cd ~/repos/talpy-den && (cd app && npm run build)
  M=$(mktemp -d -p ~/.cache) && mkdir -m 0700 "$M/run" "$M/bin" && python3 -I tools/bench/fake_chats.py "$M/den"   # [--extra 10]
  printf '#!/bin/sh\nexit 97\n' > "$M/bin/claude" && chmod +x "$M/bin/claude"     # (nothing reaches Claude)
  mkdir -p -m 0700 "$M/den/.local/state/talpy-den" && echo '{"app.setUp":"measure"}' > "$M/den/.local/state/talpy-den/app-state.json"
  E=(env -u CLAUDE_CONFIG_DIR -u SSH_AUTH_SOCK PATH="$M/bin:$PATH" HOME="$M/den" XDG_CONFIG_HOME="$M/den/.config" XDG_CACHE_HOME="$M/den/.cache"
     XDG_DATA_HOME="$M/den/.local/share" XDG_STATE_HOME="$M/den/.local/state" XDG_RUNTIME_DIR="$M/run" WAYLAND_DISPLAY="$XDG_RUNTIME_DIR/${WAYLAND_DISPLAY:-wayland-0}")
  "${E[@]}" python3 -I core/test/support/activate.py "$M/run/talpy-den/core.sock" -- node app/dist/core/talpy-den-core.js &   # its core, as systemd starts it
  "${E[@]}" app/node_modules/electron/dist/electron app &        # the app on your display (--hidden: in the tray only)
  ```
  Afterwards: Quit Talpy Den from the tray, `kill <activate.py's pid>`, `rm -rf "$M"`.
- **The helpers** (each of the scenario's pids: `grep -lz "HOME=$M/den" /proc/[0-9]*/environ | cut -d/ -f3`; the core's is the one whose cmdline names `talpy-den-core.js`, the app's the rest):
  ```bash
  # per-thread CPU over 120 s, in % of one core, each thread above 0.05 % and the total
  threads() { python3 -c 'import glob, os, sys, time
  def snap():
      r = {}
      for p in sys.argv[1:]:
          for f in glob.glob("/proc/%s/task/*/stat" % p):
              try:
                  s = open(f).read()
              except OSError:
                  continue
              x = s[s.rindex(")") + 2:].split()
              r[(p, f.split("/")[4], s[s.index("(") + 1:s.rindex(")")])] = int(x[11]) + int(x[12])
      return r
  a = snap(); time.sleep(120); b = snap(); hz = os.sysconf("SC_CLK_TCK")
  d = {k: (b[k] - a.get(k, b[k])) * 100.0 / hz / 120 for k in b}
  for k in sorted(d, key=lambda k: -d[k]):
      if d[k] >= 0.05: print("%6.2f %%  %s %s" % (d[k], k[0], k[2]))
  print("total %.2f %%" % sum(d.values()))' "$@"; }
  # PSS, summed
  pss() { for p in "$@"; do awk '/^Pss:/ {s += $2} END {print s + 0}' "/proc/$p/smaps_rollup"; done | awk '{t += $1} END {printf "%.0f MB\n", t / 1024}'; }
  # KWin's repaints of each Talpy Den and Talpy Chat window (its damaged signal) while it runs: load, run, count, unload
  cat > "$M/repaints.js" <<'JS'
  function hook(w) { if (/Talpy (Den|Chat)/.test(w.caption)) w.damaged.connect(function () { console.warn("T15REPAINT " + w.internalId + " " + w.caption); }); }
  workspace.windowList().forEach(hook); workspace.windowAdded.connect(hook);
  JS
  repaints() { local id; id=$(busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting loadScript ss "$M/repaints.js" t15repaints | cut -d' ' -f2)
    busctl --user call org.kde.KWin "/Scripting/Script$id" org.kde.kwin.Script run; local since; since=$(date '+%F %T'); sleep "${1:-120}"
    busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting unloadScript s t15repaints >/dev/null
    journalctl --user --since "$since" -o cat | grep -o 'T15REPAINT .*' | sort | uniq -c; }
  ```
  `threads` and `repaints` run side by side over the same 120 s. Don't run `eu-stack` or a debugger on a live process (it hung plasmashell once).
- **What's measured** (targets from the Global Constraints, Q7 and the chat-area plan's Task 22):

  | scenario | how it's reached | measured | target |
  |---|---|---|---|
  | the app idle in the tray | started with `--hidden`, nothing opened, 30 s settled | the app's threads; repaints (no window: none) | ~0 % and no repaint |
  | the dashboard with the pets moving | Open Talpy Den from the tray, then the command menu's Toggle Demo Data (its pets move on the beat, `BEAT_MS` 30: Q7); the window in view, not covered | threads; the dashboard's repaints a second | under 10 % of a core |
  | an idle chat window | Bench short chat opened (Recent chats), the dashboard hidden from the tray | threads; its repaints | under 1 %, no repaint |
  | a chat window while a tool runs | Bench turn chat made live and at work with a tool call still going: `sleep 3600 & P=$!; "${E[@]}" python3 -I tools/bench/fake_chats.py --live "$M/den" b0000000-0000-4000-8000-000000000003 $P working`, then one more line in its transcript, a `tool_use` with no result (the last `tool_use` entry of `$M/den/.claude/projects/*bench-app/b0000000-0000-4000-8000-000000000003.jsonl` copied with a new `uuid`, message `id` and tool `id`, and a fresh `timestamp`); its window opened | its repaints a second; threads | at most 32 repaints a second (the beat) |
  | the screen locked, the chat at work and its window shown (Task 9's carried question: on X11 a focused reply box's caret could paint while locked; Wayland's frame callbacks stop) | the scenario above, then lock the screen for the 120 s | threads | ~0 %, no repaint |
  | a window minimized from the task manager (the final review: on Wayland Electron isn't told of it; the page's document is, `talpy:visible`) | the dashboard with the pets moving, and a chat window with a tool running, each minimized from Plasma's task manager | threads and each window's repaints over 120 s; then a tray click (the dashboard) and `talpy-den` again: each comes back, in front and focused | ~0 %, no repaint while minimized; back at once |
  | opening a chat with ten chat windows open | ten chat windows opened (`--extra 10`, each from Recent chats), then one more chat clicked | from the click to its window shown: a screen recording at 60 fps (Spectacle), frames from the click's to the window's first | at most ~150 ms |
  | the dashboard and one chat window's memory | the dashboard with Bench long chat's window open, 60 s settled | `pss` of the app's processes | under ~400 MB |
  | the core with the app connected | the app shown, idle, 120 s | `threads` and `pss` of the core's pid | under 1 % and ~150 MB |
  | the core with the app and a VS Code window connected | the same, and a VS Code window of this build in the same made-up home, so it connects to the same core: `"${E[@]}" code --user-data-dir "$M/code" --extensions-dir "$M/ext" --install-extension vscode/talpy-den-1.23.0.vsix`, then `"${E[@]}" code --user-data-dir "$M/code" --extensions-dir "$M/ext" "$M/den/repos/bench-app"` (the 1 s shared status answer is keyed on request and environment, so the two check twice: Q3) | the core's threads and PSS | under 1 % and ~150 MB |
  | the chat area: ten idle tiles, view "area" | `--extra 10`; the ten tile chats added to the area (each chat's menu, Add to the chat area), two rows of five; Ctrl+B to the area alone | the dashboard window's repaints over 120 s; threads | 0 repaints; under 1 % |
  | ten idle tiles beside the dashboard, view "both", the demo's pets moving | Ctrl+B to "both", Toggle Demo Data; then the same with the area empty (each tile closed) in the same window size | the CPU the ten tiles add (threads with them minus without) | **at most +1 point (Q15)**; offscreen it was +4.7 (Task 22: for the owner if over, with its levers) |
  | a chat dropped into a tile, ten open | Bench short chat dragged from Recent chats onto the area's centre | from the drop to its conversation drawn (a screen recording at 60 fps) | under 150 ms; **offscreen 233 ms** |
  | a chat's window, ten tiles open | Bench short chat clicked | from the click to its conversation drawn (a screen recording at 60 fps) | under 150 ms; **offscreen 247 ms** |
  | a tile's frame dragged | a tile moved by its frame 400 px, slowly | the dashboard window's repaints a second while it moves, and KWin's frame gaps | within 1.5 frames (25 ms at 60 Hz) |
  | the drag's start (Task 20) | a press on a row of Recent chats, moved 4 px | whether the drag begins at 4 px (VS Code's), not before, on your display's scale | as VS Code: 4 px |
  | a sash dragged | the sash between two tiles dragged 400 px | as above | within 1.5 frames; **offscreen 33 ms apart, a frame every other screen frame** |
  | the long chat scrolled in a tile | Bench long chat in a tile, scrolled end to top with the wheel | repaints a second; sharp text while it moves (by eye) | within 1.5 frames, sharp |
  | typing in a tile's box | text typed into a tile's reply box (not sent) | each key to its frame (a screen recording) | one frame |
  | PSS: the dashboard and ten idle tiles | `pss` of the app's processes, view "both" | | under ~600 MB (offscreen: 315 MB) |

  Each number goes in this plan's notes, and the chat area's in the chat-area plan's notes too (its "Task 22's numbers" table gets a "laptop" column).

- **Step 3's numbers (2026-12-10, 1.29.0, for 2.0's step 4.5).** Not on your session after all: your installed app
  was running, and a second copy on the same session bus would share its KWin script, its bus name and its
  shortcuts. So two kinds of run:
  - **your own app, as it runs** (1.29.0 from the rpm, your chats, the dashboard shown at 1920×1200, this chat
    working), read only from `/proc` (each process's and its reaped children's CPU over 120 s, PSS) and a KWin script
    counting its window's repaints (loaded, then unloaded);
  - **scripted scenarios**: the installed rpm's app and core (`/opt/talpy-den`) in `tools/kwin/nested.sh`'s KWin on
    the laptop's GPU, a made-up home (`fake_chats.py --extra 10`, twelve chats running, three of them at work and
    one writing a turn every 4 s), its core under `activate.py`, a stand-in tray watcher and screen saver on the
    private bus, the pages driven over `--remote-debugging-port` (the fuses leave it on; `--inspect` is off), each
    window's repaints and its added, opacity and first-frame times from a KWin script in that KWin. The machine was
    busy (load 5–20 from containers of the fresh-machine check): the CPU is each process's own, unaffected; the
    times are on the slow side.

  | scenario | measured | target | |
  |---|---|---|---|
  | the core, chats at work (your data) | 13–20 % (Python worker 5.5 %, `pane.py --conversation` reads of a working chat in view 3–7 %, other helpers 1–2 %, the core itself 0.7 %); PSS 127 MB | under 1 %, ~150 MB | **over** |
  | the core, chats at work (made-up) | 2.1 % (B), 2.4 % (C), 4.1 % (F) | under 1 % | over |
  | the core, none at work / every window hidden / locked | 0.6 % / 0.5 % / 0.46 % | near 0 | ok |
  | the app, every window hidden (tray only), chats at work | 0.31 %, no repaint | ~0 %, none | ok |
  | the app, locked (the dashboard shown before) | 0.08 %, no repaint | ~0 %, none | ok |
  | the dashboard with the pets moving | 39.7 % with no chat at work, 39.7 % with three (30 repaints a second; the GPU process ~22 %, the page ~14 %); your own app: 40.6 %, 34 a second | under 10 % | **over** (Q7's known miss) |
  | the same at each Talpy level (60 s, three at work) | Playful 34 %, Quiet 32 % (both 30 a second), Still 0.5 % (none), the pet hidden 3.6 % (4 a second: the stepped spinners) | | for the owner |
  | an idle chat window, the dashboard hidden | 1.46 % for the whole app; the window 1.7 repaints a second (its box's caret: a focused window's only) | under 1 % | just over |
  | a chat window while a tool runs | 5.6 repaints a second; the app 4.1 % | at most 32 a second | ok |
  | opening a chat, ten chat windows open | shown 157, 156, 170 ms after the click (KWin had the window 149–165 ms in); its content still drawing until ~0.8 s | ~150 ms | at the limit |
  | opening the first chat window of a run | shown 224–641 ms (a new renderer; the busiest moment of the machine), 255 ms on a quiet machine (added at 156, then the place's see-through hold) | ~150 ms | over |
  | the dashboard and one chat window's memory | 287 MB made-up; your own dashboard alone 400 MB | under ~400 MB | ok / at the limit |
  | the dashboard and ten chat windows' memory | 537 MB | under ~600 MB | ok |

  Not measured this round: the chat area's tiles (drag, sash, scroll, typing), a VS Code window on the same core,
  a window minimized from Plasma's task manager. **Where the core's CPU goes on real data:** a check costs about
  0.13 s of CPU, and runs at about every 2 s while a chat changes; it reads ~430 JSON files (memories through
  links ~276, parked background jobs 45, the token cache) and writes back the caches that changed, ~4 MB of JSON
  on your data (`tokens-<profile>.json` 2.7 MB, `agent-details.json`, `chats.json`, `agents.json`). Their writer
  used `json.dump` into the file, which runs the encoder in small chunks: `write_json_atomic` now makes the text in
  one pass (158 → 22 ms for the token cache, the same bytes). Further levers, for the owner: the worker keeping
  those caches in memory between checks (checked against the file's stat, as `_COMPACT_SETTINGS` is) and writing
  them at most every few seconds; a working chat in view re-read incrementally from its last offset instead of
  whole. **The dashboard's pets** are the app's cost whenever it shows (Still: 0.5 %): Q7's lever, `BEAT_MS` (15
  a second would about halve it), or the pets holding still while no chat works.

**Step 7, the owner's check: a checklist.** With your go-ahead: it installs into your system. Anything that differs from the Plasma widget or from VS Code is a bug of this release, unless it's listed as 3b or in either plan's Differences.

- [ ] `sudo dnf install ./app/release/talpy-den-1.23.0.x86_64.rpm` (it's unsigned: dnf says it skipped the OpenPGP checks; a later build installs over it with `sudo dnf reinstall`). Then Talpy Den from the menu.
- [ ] The app's windows group under Talpy Den's icon in the task manager, the dashboard's and a chat's alike, on Wayland and on X11. (In the container the windows' X11 class was `org.wzaielamri.talpyden.app`, the desktop file's own name, which Chromium also gives as the Wayland app id; the desktop file's `StartupWMClass` is that since fix round 1, where it named only Chromium's hidden leader window, `talpy-den`.)
- [ ] First start: the first message lists the settings the import brought over (the check on copies of your files, above: 9 from the Plasma widget and 5 from VS Code, if the widget's shared file says what its config does); the core is turned on (`systemctl --user is-enabled talpy-den-core.socket`: enabled; Show Log: *Connected to Talpy Den's core*); the status line's step shows its change and applies it; the hooks as before; Start at login asked (Yes writes `~/.config/autostart/org.wzaielamri.talpyden.app.desktop`).
- [ ] The dashboard shows your chats and usage. A chat opens in its own window, and a reply goes through.
- [ ] A chat that waits notifies once: on the desktop while you're in another app, in the window while you're in it. Allow and Deny work from both.
- [ ] The settings page: a change takes effect at once. The command menu (Ctrl+Shift+P) runs Live Mode… and Find a Chat….
- [ ] The tray on Plasma: a click shows the dashboard, a second hides it; its tooltip has a line per item; its menu lists the chats that need you and those at work.
- [ ] The old widget keeps working beside it, and both notify (Q2).
- [ ] `talpy-den` again brings the window up; the tray's Quit Talpy Den ends it.
- [ ] Minimize the dashboard from the task manager, then click the tray icon: it comes back in front, focused (on Wayland Electron isn't told of a minimize: the app knows it from the page, and maps the window anew to bring it up, the final review's fix). The same with `talpy-den` again, and with a chat window minimized, then its chat opened from the tray's menu.
- [ ] `sudo dnf reinstall` a later build while the app runs: the core restarts by itself as dnf ends (`systemctl --user status talpy-den-core.service`: started at the reinstall's time), so it runs the new build. If it didn't, Quit from the tray and start the app again.
- [ ] Log out and in: the app is in the tray (started `--hidden` by its autostart entry; its first start doesn't ask again).
- [ ] The chat area: drag three chats into the area, split, move a tile by its frame, maximize one, show one as a card.
- [ ] Colour two chats, and filter the dashboard by colour.
- [ ] Notify me off on one: the app and VS Code (of this build) say nothing of it; the old widget still does (Q16).
- [ ] Rename one (its name changes in every list once its turn is over).
- [ ] The app's colours are your VS Code theme's (the settings page names it); change the theme in VS Code, and the open windows follow without a restart (Task 23).
- [ ] If you have a GNOME session without the AppIndicator extension: the app starts, shows the dashboard, and closing it closes it (no tray); starting it again brings it back.

**Release 2's LATER list, carried:**
- Strings naming VS Code: Task 6.
- `chatFont()`'s `var(--vscode-…)` fallback: in the app, `theme.css` supplies those variables (Task 7). Talpy Chat's own terminal font is 3b.

Decisions taken during execution: none yet.

## Global Constraints

- **The app looks and behaves as VS Code's extension does** (owner, 2026-11-22: "make sure it looks consistent and behaves the same as VS Code"):
  - **The same parts.** The dashboard and Talpy Chat are VS Code's own pages and components: the same words, layout, icons, colours (from the same theme variables), keys, menus, dialogs and messages, in the same order of steps.
  - **No look of the app's own.** Nothing on a page is styled or worded for the app alone. A change any page needs goes into the shared UI, so VS Code gets it too.
  - **Differences only where the platform forces them.** Examples: the window frame, the tray, desktop notifications in place of VS Code's toasts, and a settings page in place of VS Code's settings editor.
    - Each difference is listed in the plan's notes as it is made, with its reason.
    - Each one follows VS Code's flow as closely as the platform allows. For example, a toast's buttons become the notification's actions, in the same order and with the same words.
  - **Checked, not assumed.** Task 15's end-to-end check compares the app with VS Code side by side:
    - the dashboard's and a chat's pages, at rest and in each tab, against the VS Code harness's pages with the same demo data, by screenshot;
    - the same scenario of clicks and keys in both, which must post the same messages and reach the same states (as release 2's parity test).

    Any difference that isn't in the listed ones is a bug of the task that made it.
- **Privacy** (spec, "Privacy and security rules"; `docs/privacy.md`):
  - No network port, not even on localhost: no TCP anywhere. The app reaches the core only through `$XDG_RUNTIME_DIR/talpy-den/core.sock`, under release 2's rules: the folder 0700 and the user's own, the socket the core's systemd unit made, never a fallback path.
  - Nothing is sent anywhere. No telemetry, no crash reports (Electron's `crashReporter` is never started), no update checks: the rpm updates through the system. The core and the app call no Anthropic API. Users keep their own Claude Code sign-in; the app signs in to nothing.
  - **Electron:**
    - Every window has `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, `spellcheck: false`. `app.enableSandbox()` is called before `ready`.
    - Pages load only from the app's `talpy:` protocol. The HTML has no inline script.
    - Every page has the content security policy `CSP` (Task 7), with `connect-src 'none'`.
    - No navigation, no new windows, no `<webview>`.
    - The default session cancels every request whose scheme isn't `talpy:`, `data:` or `devtools:`.
    - Every permission request is denied.
    - The spellchecker is off, and its dictionary URL is never fetched.
    - `Menu.setApplicationMenu(null)` before any window (no menu bar, and none of Electron's accelerators: reload, devtools, Chromium zoom); `webPreferences.devTools: !app.isPackaged`; every `ipcMain` handler checks that `event.senderFrame?.url` starts with `talpy://ui/`.
  - **Links:** `shell.openExternal` only on what `safeExternal` (Task 7) returns: `http:` and `https:` URLs. Never on a string from a page, a chat or a setting without that check. Files open through `shell.openPath` and `shell.showItemInFolder` on paths the core gave.
  - **Logs:**
    - The app writes no chat content to stdout, stderr or any file. Its log lines (the session's `host.log` and its own) go to an in-memory ring of the last 2000 lines, shown by Show Log (Task 12).
    - The main process's `console.*` goes there too.
    - The core service's journal lines stay as release 2 made them.
- **The shell stays replaceable, and the UI holds no logic** (spec, "The app (Electron)").
  - `app/src` only adapts: windows, the tray, IPC, the `talpy:` protocol, the file dialog, the clipboard, `shell`.
  - Every decision lives in `core/src`, testable without Electron: where a dialog or a notification goes, what a command or a setting does, what first start changes, what the import takes.
  - Nothing under `core/src` imports `electron` or `vscode` (`tsc -p core` and `core/test/noVscode.test.ts`, as before).
  - The pages talk only through the messages of `core/src/shared` (`HostMessage`, `WebviewMessage`, `PaneHostMessage`, `PaneMessage`, and this release's `shared/dialogs.ts` and `shared/app.ts`).
- **VS Code keeps working on its own, unchanged.** In-process and connected, VS Code users see exactly what release 2 shows. The app's message kinds never reach a VS Code page. Every VS Code test keeps passing.
- **Performance** (spec, "Performance budgets"):
  - the app draws nothing while its windows are hidden or minimized, or the screen is locked;
  - one beat (`vscode/webview/pets/beat.ts`, `BEAT_MS`) and stepped effects, as VS Code;
  - an idle Talpy Chat window under 1% of a core; the dashboard with the pets moving under 10% (Q7: `BEAT_MS` stays 30 unless the owner says);
  - a chat window visible within ~150 ms of the click, with ten open;
  - the dashboard and one Talpy Chat window under ~400 MB;
  - the core under 1% of a core on average and under ~150 MB.
- **Python:** `package/contents/code` changes only where a task says (Task 5's `jump.py` flags), Python 3.7 compatible.
- **Dependencies:**
  - No runtime `dependencies` in `core/`, `vscode/` or `app/`.
  - `app/package.json`'s `devDependencies` are exact versions: `electron` `45.4.1`, `electron-builder` `26.18.0` (from Task 14), `playwright-core` `1.65.1`. `esbuild` and `typescript` are at `vscode/package-lock.json`'s exact versions (0.25.12, 5.9.3); `@types/node` is at the major `electron@45.4.1`'s own `dependencies["@types/node"]` names (not VS Code's 20.x: a second copy would duplicate the globals).
  - The UI's Preact comes in through VS Code's build of the pages (Task 7).
  - `npm ci --ignore-scripts` skips Electron's download, so the app's setup runs `node node_modules/electron/install.js` after it.
  - `app/` builds and tests on Node 22 or newer (`target: node22`, the `node --test` glob, current Playwright). The tests' build keeps `electron` and `playwright-core` external in `smoke.test.ts`'s bundle: Playwright doesn't bundle, and `require("electron")` must stay the npm module that gives the binary's path.
  - Playwright's `_electron` needs Electron's `EnableNodeCliInspectArguments` fuse on. It is on in the npm binary: never flip it for the tests' Electron.
- **Packaging:** the rpm only. The deb, its AppArmor profile and the repositories are release 4. The rpm installs next to the old widget with no shared file: nothing under `~/.local`, `/usr/share/plasma` or `gnome-shell`, and an app id of its own, `org.wzaielamri.talpyden.app`.
- **Names (left to the builder; my calls):**
  - package `talpy-den`, executable `talpy-den`;
  - `productName` `talpy-den`, so electron-builder installs to `/opt/talpy-den`; the window titles say "Talpy Den";
  - desktop file `org.wzaielamri.talpyden.app.desktop`;
  - settings `$XDG_CONFIG_HOME/talpy-den/settings.json` (the spec's);
  - the app's state `$XDG_STATE_HOME/talpy-den/app-state.json`. The Plasma widget's shared `$XDG_STATE_HOME/talpy-den/settings.json` is another file, read only by the import;
  - Electron's own data `$XDG_CACHE_HOME/talpy-den/electron`.
- **Checks** (each task ends green on all four):
  - `cd core && npm ci --ignore-scripts && npm run check && npm test`;
  - `cd vscode && npm ci --ignore-scripts && npm run check && npm test`;
  - `python3 -m unittest discover -s tests` from the repository root;
  - from Task 7: `cd app && npm ci --ignore-scripts && node node_modules/electron/install.js && npm run check && npm test`.
  - `node --test` prints `ℹ tests N / ℹ pass N / ℹ fail N`. Every existing test keeps passing; a test moves rather than disappears.
- **Tests never touch the owner's session:**
  - **Every test that runs the backend, a worker, the core, `systemctl`, `gdbus` or Electron** runs with:
    - a temp `HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_DATA_HOME` and `XDG_STATE_HOME`;
    - a temp `XDG_RUNTIME_DIR` (mode 0700);
    - `CLAUDE_CONFIG_DIR` unset;
    - `DBUS_SESSION_BUS_ADDRESS=unix:path=<tmp>/no-bus`;
    - a `PATH` that starts with a stub folder holding a `claude` that fails, and stubs of `systemctl`, `gdbus`, `kdeconnect-cli`, `code`, `okular`, `xdg-open`, `konsole` as the test needs.
    It sets these in `process.env` and in the host's `variables`. Never the real `~/.claude*`, `~/.cache/talpy-den`, `~/.config/talpy-den`, systemd user manager or session bus.
  - **Electron in tests:**
    - every window has `show: false` and `webPreferences.offscreen: true`, through the test-only switch `TALPY_DEN_APP_OFFSCREEN=1` (a visible window was occluded and screenshotted blank);
    - Electron runs with `--ozone-platform=x11 --disable-gpu`, with `WAYLAND_DISPLAY` unset, on a private X server: `world.ts` starts `Xvfb -displayfd` (or the suite runs under `xvfb-run -a`, locally too), sets `DISPLAY` to it and unsets `XAUTHORITY`; no Xvfb: the test skips with that reason. (On the owner's X server a tray icon would show in the real panel through `xembedsniproxy`, and the clipboard would be the owner's.)
    - never `QT_QPA_PLATFORM=wayland`.
    - Playwright's `_electron` opens CDP and inspector ports on 127.0.0.1 for the test only; the app never does.
  - **A test that connects** uses a temp 0700 `XDG_RUNTIME_DIR` with release 2's `core/test/support/activate.py`, or sets `TALPY_DEN_CORE=off`. Kills go by pid.
- **Repository rules:**
  - one shared version for every artifact (`docs/development.md`, Releases): `app/package.json` joins `package/metadata.json`, `gnome/extension/metadata.json` and `vscode/package.json` (Task 14);
  - moves keep history: `git mv`, then edit;
  - commits in plain prose in the style of `git log`, with no Co-Authored-By and no line crediting Claude or Anthropic;
  - the pre-commit public check (`.githooks/check-public`, `tools/check_public.py`) must pass and is never bypassed (no `--no-verify`).

## Review Focus

Most likely to bite first. Each line names its pinning test and the task that owns it.

1. **The core missing, refused, or gone mid-session.**
   - The cases: the socket not enabled yet on first start; an rpm upgrade, so the running core is of another build; `install.sh --core`'s user unit shadowing the rpm's; the core killed.
   - Expected:
     - the app works within 3 s, in-process if it must;
     - it restarts its own unit once when refused;
     - it reconnects once after a drop;
     - the dashboard gets the whole state again.
   - Pinned by Task 7: `no core: in-process within 3 s, the reason logged`, `the app's own core refused it: restarted once, then connected`, `the core killed mid-session: reconnects and the dashboard gets the state again`.
2. **A notification with nobody looking.**
   - With no app window focused, it goes to the desktop with its buttons.
   - Reply… or Deny with a note… clicked there brings up the dashboard with the input.
   - The answer reaches that chat once.
   - A dashboard closed while the input is open cancels it.
   - Pinned by Task 4: `with none focused, it goes to the desktop and its action answers`, `Reply… from the desktop: the input shows in the dashboard, brought up`, and Task 3: `a page closed while a dialog is open: it resolves as dismissed`.
3. **A second start, or a test, beside the owner's running app.**
   - From the menu or the autostart, it brings the running app's dashboard to the front: never a second app, session or tray icon.
   - A test's app never takes the owner's single-instance lock, since userData is under the test's `XDG_CACHE_HOME`.
   - Pinned by Task 7: `a second start brings up the first one's dashboard` and `userData follows XDG_CACHE_HOME`.
4. **A link or a file name from a chat.**
   - `http:` and `https:` open in the browser.
   - `javascript:`, `file:`, `vscode:`, `data:`, a relative path or a malformed URL open nothing.
   - A page can't navigate or open a window.
   - A `talpy://pictures/…` address outside the pictures folder, or with `..`, serves nothing.
   - Pinned by Task 4: `safeExternal takes http and https only`, and Task 7: `navigation away and new windows are refused, an http link goes to the browser`, `a picture is served only from the pictures folder`.
5. **A hand-edited `settings.json` that isn't JSON.**
   - The app runs on the defaults.
   - The settings page says why, and nothing overwrites the file.
   - It recovers when the file is fixed.
   - Pinned by Task 2: `a file that isn't JSON: defaults read, broken is true, update rejects and the file is left as it was`, and Task 11: `a broken settings file: the page says so and changes nothing`.
6. **The owner's real Claude Code files at first start.**
   - Every change is shown before it is made.
   - Nothing is changed on No.
   - The status line is backed up.
   - Each step can be undone, as `install.sh` does it.
   - Pinned by Task 10: `the status line's change is shown before it's made, and nothing changes on no` and `a core install.sh installed is replaced only on yes, as install.sh --uninstall --core removes it`.
7. **Hidden, minimized or locked.**
   - With the pets moving, the dashboard's offscreen `paint` events drop to 0 within a beat.
   - Checks and notifications go on.
   - Pinned by Task 9: `nothing is drawn while the dashboard is hidden, minimized or the screen is locked`.
8. **Two dialogs at once:** a notification's question while a picker is open. Each answer reaches its own caller, and neither is lost. Pinned by Task 3: `two dialogs at once: each answer goes to its own caller`.
9. **Running next to the old widget.**
   - The rpm ships nothing of the widget's.
   - `install.sh --core` leaves the app's core alone.
   - The widget keeps working.
   - Pinned by Task 14: `the rpm carries the app, the core and its units, and nothing of the widget`, and Task 10: `test_core_leaves_the_apps_core_alone`.

---

## File Structure

```
core/src/
  client/coreClient.ts            connectCore and the reconnect policy (moved from vscode/src, Task 1)
  clientWords.ts                  the words for a client that isn't VS Code (Task 6)
  usageBars.ts, statusline.ts     the status-line snippet's plan and apply (moved), and Set Up Usage Bars on any host (Task 5)
  app/schema.ts, plasmaKeys.ts    the settings' schema (VS Code's 47 + the app's), Plasma's keys mapped (Task 2)
  app/settingsFile.ts, stateFile.ts  HostSettings on $XDG_CONFIG_HOME/talpy-den/settings.json; the app's state (Task 2)
  app/dialogs.ts                  dialogs as page messages (Task 3)
  app/appShell.ts, appHost.ts     what the shell does; AppHost implements HostServices (Task 4)
  app/commands.ts                 the command menu's table (Task 12)
  app/firstStart.ts               the setup steps (Task 10)
  app/importSettings.ts           the one-time import (Task 13)
  platform/linux/notifications.ts DesktopNotifications: org.freedesktop.Notifications through gdbus (Task 4)
  platform/linux/terminals.ts     DesktopTerminals implements TerminalPort (Task 5)
  platform/linux/handoff.ts       DesktopEditor implements EditorPort (Task 5)
  shared/dialogs.ts, shared/app.ts  the dialog and app message kinds (Tasks 3, 11, 12)
vscode/webview/
  theme.css                       the --vscode-* palettes, light and dark, from the dev pages (Task 7)
  components/DialogLayer.tsx, SettingsPage.tsx, CommandMenu.tsx, AppToolbar.tsx, LogPanel.tsx
  util/dialogs.ts, settingsPage.ts, commandMenu.ts, words.ts, shell.ts   their pure parts, tested under node (shell.ts has no side effects)
app/
  package.json, package-lock.json, tsconfig.json, esbuild.mjs, electron-builder.yml
  pages/dashboard.html, chat.html static pages: no inline script
  src/main/main.ts                the entry: single instance, security, wiring
  src/main/security.ts, pages.ts  CSP, safeExternal, web preferences; the talpy: protocol
  src/main/windows.ts             the window factory (offscreen in tests), bounds
  src/main/dashboard.ts           AppPages implements ViewSurfaces
  src/main/chats.ts               AppChats implements PaneSurfaces
  src/main/tray.ts                AppTray implements WindowPort
  src/main/shell.ts               ElectronShell implements AppShell
  src/main/session.ts             startAppSession: connected, or in-process
  src/main/log.ts                 the ring of log lines
  src/preload/preload.ts          acquireVsCodeApi, page config, theme
  build/systemd/, build/tray/, build/icons/   the rpm's units (generated from core/systemd/, Task 14), the tray's PNGs, the app's icons
  test/                           electron-stub.ts, support/world.ts, unit tests, smoke.test.ts (Playwright)
```

---

### Task 1: Clients of more than one kind

**Model:** judgment.

**Files:**
- Move: `vscode/src/coreClient.ts` → `core/src/client/coreClient.ts` (`git mv`, then edit). The reconnect policy is `WindowSession` in that file already: it becomes `keepSession` (below) and moves with it.
- Keep `vscode/test/coreClient.test.ts` where it is, its imports pointed at `core/src/client/coreClient`: it is the VS Code window's test of the moved code (all 22 tests build a VS Code window on the stub and use `./realCore.ts`). Create `core/test/coreClient.test.ts` for `connectCore` and `keepSession` on `FakeHost` and `core/test/support/fakePorts.ts`, against `out/test/talpy-den-core.js` under `core/test/support/activate.py` (core's tests build bundles it already). Also update `docs/development.md` (36, 45, 73), `docs/vscode.md` (276), and the comments at `vscode/src/view.ts:104` and `core/src/protocol/connection.ts:17`, which name `vscode/src/coreClient.ts`.
- Modify:
  - `core/src/protocol/hello.ts`: `ClientKind`; `CLIENTS` gains `"app"`.
  - `core/src/host.ts`: `environment.client`.
  - `core/src/remote/remoteHost.ts`: the client kind from the hello.
  - `core/src/service/core.ts`: one `SharedState` per client kind.
  - `vscode/src/vscodeHost.ts` (`client: "vscode"`), `core/test/fakeHost.ts` (an option, default `"vscode"`).
  - `vscode/src/extension.ts`: imports from `core/src/client`, and passes `environmentChanged: vscode.window.onDidChangeVisibleTextEditors` to `keepSession`.
  - `vscode/test/seam.test.ts`: allows `client/*`.
  - `core/test/connection.test.ts`, `core/test/hostConnection.test.ts`, `core/test/service.test.ts`.

**Interfaces:**
- Consumes: release 2's `Connection`, `clientHello`, `coreHello`, `RemoteHost`, `SharedState`, `CoreService`, `connectCore`, `CoreLink`.
- Produces:
  ```ts
  // core/src/protocol/hello.ts
  export type ClientKind = "vscode" | "app";
  export interface Hello { t: "hello"; protocol: number; build: string; client: ClientKind; subscribe: ["session"]; settingsQuery: string; window: WindowHello }
  // core/src/host.ts, in environment:
  readonly client: ClientKind; // which kind of window: the words the core uses for it, and whether it has a Claude Code panel
  // core/src/remote/remoteHost.ts
  new RemoteHost(conn: Connection, hello: WindowHello, shared: SharedState, client: ClientKind)
  // core/src/client/coreClient.ts: Task 11's, moved; options gain `client`
  export function connectCore(options: { env: NodeJS.ProcessEnv; build: string; client: ClientKind; host: HostServices; ports: SessionPorts;
    settingKeys: readonly string[]; settingsQuery: string; timeoutMs?: number; log: (m: string) => void;
    environmentChanged?: Event<void>; // the window's remote authority may have changed (VS Code: window.onDidChangeVisibleTextEditors); servedHost.refreshEnvironment() on each
  }): Promise<CoreLink | null>;
  // the window's session whatever happens: connected when it can, else in-process; one reconnect on a drop,
  // a second drop within 60 s means in-process for good (release 2's policy, now shared by VS Code and the app)
  export interface KeptSession extends Session {        // run(call): on the current session, waiting for one (WindowSession's)
    readonly connected: boolean;
    readonly onDidChange: Event<void>;
    retry(): Promise<void>;                             // in-process now: await own.dispose("cut off"), then connect once more
  }
  export function keepSession(options: Parameters<typeof connectCore>[0] & {
    inProcess: () => StartedSession;
    afterMiss?: () => Promise<boolean>;
    waiting?: (on: boolean) => void;                    // VS Code: viewHost.holdMessages; the app: AppPages' own
    now?: () => number;
  }): KeptSession;                                      // (WindowSession, renamed and moved; its tests keep passing)
  ```
- **The decisions:**
  - `PROTOCOL` stays 1. A core of another build refuses any hello anyway, and `"app"` was always meant to come in through `client` (release 2's hello comment).
  - `CoreService` keeps one `SharedState` per client kind. VS Code's windows share `globalState`; the app's state is its own and never mixes with theirs.
  - VS Code's behaviour is unchanged: `extension.ts` calls `keepSession` with `client: "vscode"` and the policy it had.

- [ ] **Step 1: Move** with `git mv` (the file; the VS Code test stays, its imports pointed at the new place). Fix imports, then replace the `vscode.window` line (`parts.unshift(session, vscode.window.onDidChangeVisibleTextEditors(() => servedHost.refreshEnvironment()))`) with that `environmentChanged` option (VS Code passes it from `extension.ts`), and only then run both suites. Expect green before any other edit. Commit nothing yet.
- [ ] **Step 2: Write the failing tests:**
  - `connection.test.ts`:
    - `hello: an app client is welcomed`;
    - `hello: an unknown client is still refused` (`"phone"`).
  - `hostConnection.test.ts`: `environment.client crosses from the hello` (`"app"` and `"vscode"`).
  - `service.test.ts`: `an app and a VS Code window keep their state apart`. The app's hello `state` has `k: 1`, the VS Code window's has none. The VS Code session's `host.state.get("k", 0)` is 0, and a write by one isn't read by the other.
  - `core/test/coreClient.test.ts`:
    - `connectCore says its client kind in the hello` (a raw core end records `client: "app"`);
    - `keepSession: in-process when no core, connected when one comes back on a drop`, release 2's policy, now as a unit;
    - `keepSession: afterMiss true tries once more; retry connects a session that was in-process` (the in-process session is disposed with `"cut off"`, so held replies go at once; pages open are adopted and get the whole state).
- [ ] **Step 3: Run** `cd core && npm test`. Expected: the new tests fail.
- [ ] **Step 4: Implement** the changes above.
- [ ] **Step 5: Run** the four checks (the app's from Task 7 on). Expected: `ℹ fail 0` in core and VS Code, the moved tests counted in core; Python `OK`.
- [ ] **Step 6: Commit:** "Core: a client says what kind it is, the app being the second; connecting moves into core".

### Task 2: The settings file, the state file and the schema

**Model:** mechanical.

**Files:**
- Create:
  - `core/src/app/schema.ts`, `core/src/app/plasmaKeys.ts`, `core/src/app/settingsFile.ts`, `core/src/app/stateFile.ts`;
  - `core/test/schema.test.ts`, `core/test/settingsFile.test.ts`, `core/test/stateFile.test.ts`.
- Modify:
  - `core/src/settings.ts`: `markdownApp()` and `startAtLogin()` (read through the host as every other);
  - `core/src/chatPanes.ts`, `core/src/dashboardPages.ts`: export `SIDE_OPEN_KEY`, `SIDE_PICK_KEY` and `RUN_BEST_KEY`, `DIG_BEST_KEY` (the state keys they use today), so the schema test checks against them.

**Interfaces:**
- Consumes: `HostSettings`, `SettingScope`, `Event`, `Emitter` (core); `cacheDir`'s way of reading XDG variables.
- Produces:
  ```ts
  // core/src/app/schema.ts
  export type SettingType = "boolean" | "integer" | "number" | "string" | "array";
  export type SettingClient = ClientKind;   // "vscode" | "app" (Task 1)
  export interface SettingSpec {
    key: string;                // as settings.get takes it: "reopenIn"
    section: string;            // VS Code's configuration title: General, Chats, Notifications, Usage & limits, Talpy, Recap, Hosts, Advanced; the app's own: App
    type: SettingType;
    default: unknown;           // VS Code's default; appDefault where the app's differs
    appDefault?: unknown;
    title: string;              // the page's label, sentence case ("Recent chats")
    description: string;        // plain text: VS Code's description or markdownDescription with links and `#…#` made plain
    enum?: readonly string[]; enumLabels?: readonly string[];  // enumLabels: the page's words for each (VS Code's enumDescriptions, shortened)
    minimum?: number; maximum?: number;
    clients?: readonly SettingClient[];   // where it shows; none: both
  }
  export const SETTINGS: readonly SettingSpec[];   // VS Code's 47 in package.json's order, then the app's
  export function specOf(key: string): SettingSpec | undefined;
  export function defaultFor(spec: SettingSpec, client: SettingClient): unknown;
  export function problemWith(spec: SettingSpec, value: unknown): string | null;   // why a value isn't one this setting takes, or null
  // core/src/app/plasmaKeys.ts: each of main.xml's 54 keys, and where the app keeps it
  export type PlasmaKey =
    | { setting: string; convert?: "percentToScale" | "commas" | "paneFont" | "openChatsIn" }   // into the settings file
    | { state: string }                     // into the app's state, under VS Code's key
    | { later: "3b"; why: string }          // a 3b feature's
    | { not: string };                      // not the app's, and why
  export const PLASMA_KEYS: Readonly<Record<string, PlasmaKey>>;
  // core/src/app/settingsFile.ts
  export function settingsPath(env: Readonly<NodeJS.ProcessEnv>): string;  // $XDG_CONFIG_HOME/talpy-den/settings.json, ~/.config when unset or relative
  export class SettingsFile implements HostSettings, Disposable {
    constructor(file: string, client: SettingClient, log: (m: string) => void);
    readonly broken: string | null;   // why the file can't be read (not JSON, not an object), or null
    // get: the value set when valid (problemWith null), else the schema's default for this client, else fallback
    // update: the file rewritten whole (a temp file renamed over it), 0600 in a 0700 folder, the schema's keys in its
    // order then any unknown ones as they were; undefined removes the key; rejects Error(broken) when broken
    // inspect: { global: value } when set, else undefined; scope is ignored (one file)
    // other: fallback; updateOther: resolves, doing nothing; watchOther: an event that never fires
    // onDidChange: the keys whose value changed, from update or from another program's edit (the folder watched,
    // 100 ms debounce); a file fixed after being broken fires for every key that differs from the defaults
  }
  // core/src/app/stateFile.ts
  export function statePath(env: Readonly<NodeJS.ProcessEnv>): string;     // $XDG_STATE_HOME/talpy-den/app-state.json, ~/.local/state when unset
  export class StateFile { constructor(file: string, log: (m: string) => void);
    get<T>(key: string, fallback: T): T; update(key: string, value: unknown): Promise<void>; keys(): readonly string[] }  // HostServices.state's shape
  // core/src/settings.ts
  markdownApp(): "auto" | "okular" | "browser" | "vscode" | "default";   // Plasma's, default "auto"
  startAtLogin(): boolean;                                                 // the app's, default false (Task 10)
  ```
- **The app's settings, after VS Code's 47** (section App unless said):
  - `markdownApp`: Plasma's enum `auto`, `okular`, `browser`, `vscode`, `default`; default `auto`; `clients: ["app"]`; section Advanced.
  - `startAtLogin`: boolean, default false, `clients: ["app"]` (Task 10: off until the first start's Yes writes the autostart entry, so the setting always says whether it's there).
- **VS Code's settings the app doesn't show** (`clients: ["vscode"]`):
  - `openIn`: the app always opens in the desktop's terminal (Task 6);
  - `chatPlace`: the app has a window per chat;
  - `includeCurrentRemote`: the app has no remote window.
- **`appDefault`** (Plasma's default where it differs from VS Code's): only where `plasmaKeys.ts` maps a key whose `main.xml` default isn't VS Code's. `reopenIn` stays `"terminal"`, as both have it.
- **`PLASMA_KEYS`:**
  - The 33 same keys map to themselves.
  - Renamed:
    - `extraConfigDirs` and `sshHosts` → the same keys with `convert: "commas"`. Plasma keeps a list as text, comma separated (`configChats.qml` 65 and 76, `configAccounts.qml` 19 and 25); the converter splits on `,`, trims each, and drops the empty ones, as `configChats.qml` does.
    - `showUsageInPanel` → `showUsageInStatusBar`;
    - `playful` → `playfulTalpy`;
    - `paneTextPercent` → `chatTextScale` (`percentToScale`: 115 → 1.15);
    - `paneFont` → `chatFont` (`paneFont`: `desktop` → `ui`, `terminal` → `terminal`);
    - `openChatsIn` → `reopenIn` (`openChatsIn`: `vscode` → `claudeCode`).
  - Into the app's state:
    - `sideQuestionModel` → `talpyDen.sideQuestions.pick`; `sideQuestionsOpen` → `talpyDen.sideQuestions.open`. The exact keys are `chatPanes.ts`' `SIDE_PICK_KEY`, `SIDE_OPEN_KEY` and `dashboardPages.ts`' `RUN_BEST_KEY`, `DIG_BEST_KEY`, exported for the test.
    - `runBest` → `talpyDen.runBest`; `digBest` → `talpyDen.digBest`.
  - `later: "3b"`: `phoneWhileAway`, `phoneFinished`, `phoneDevice`, `shortcutGoesToChat`, `shortcutTalpyChat`, `paneTerminalFont`.
  - `not`:
    - `iconBlink`: "the panel icon's, release 4";
    - `focusView`: "the page's own saved state, as in VS Code";
    - `newChatInVscode`: "folded into openChatsIn by the widget".
  - `markdownApp` maps to itself.

- [ ] **Step 1: Write the failing tests.**
  - `schema.test.ts` (reads `vscode/package.json` and `package/contents/config/main.xml` through `repoPath`):
    - `every VS Code setting is in the schema with its type, default, enum, bounds and order`;
    - `every Plasma setting is mapped, and a mapped key names a schema setting or a state key` (the state keys checked against `SIDE_OPEN_KEY`, `SIDE_PICK_KEY`, `RUN_BEST_KEY`, `DIG_BEST_KEY`);
    - `each default is valid for its own setting` (`problemWith(spec, defaultFor(spec, c))` is null for both clients);
    - `problemWith refuses a wrong type, an enum value not listed, and a number out of bounds, saying which`.
  - `settingsFile.test.ts` (temp `XDG_CONFIG_HOME`):
    - `a setting never set reads the schema's default for its client`;
    - `update writes the file 0600 in a 0700 folder, keys in the schema's order, unknown keys kept`;
    - `update with undefined removes the key`;
    - `a change made by another program fires onDidChange with the keys it changed`;
    - `a file that isn't JSON: defaults read, broken is true, update rejects and the file is left as it was`;
    - `a file fixed afterwards is read again and broken clears`;
    - `inspect names a value set as global, none otherwise`;
    - `other() gives the fallback and updateOther changes nothing`;
    - `an invalid value in the file reads as the default` (`recentChats: "five"`).
  - `stateFile.test.ts`:
    - `values survive a new StateFile on the same file`;
    - `keys lists what's kept`;
    - `a write is a temp file renamed over it`: with `fs.renameSync` made to throw (`t.mock.method`), `update` rejects, the file is as it was and no temp file is left.
- [ ] **Step 2: Run** `cd core && npm test`. Expected: fail.
- [ ] **Step 3: Implement** the four modules and the two `Settings` members. Write the schema's text from `vscode/package.json` (titles in sentence case; descriptions plain).
- [ ] **Step 4: Run** the checks. Expected: green.
- [ ] **Step 5: Commit:** "Core: the app's settings file, its state and one schema for every setting".

### Task 3: Dialogs in the page

**Model:** judgment.

**Files:**
- Create:
  - core: `core/src/shared/dialogs.ts`, `core/src/app/dialogs.ts`, `core/test/dialogs.test.ts`;
  - UI: `vscode/webview/components/DialogLayer.tsx`, `vscode/webview/util/dialogs.ts`, `vscode/test/dialogs.test.ts`.
- Modify:
  - `core/src/shared/types.ts`: `HostMessage` gains `DialogHostMessage`, `WebviewMessage` gains `DialogPageMessage`.
  - `core/src/shared/pane.ts`: `PaneHostMessage` and `PaneMessage` gain them too.
  - `vscode/dev/harness.tsx`, `vscode/dev/harness.html`: `?dialog=1` (Step 5).
  - `core/src/dashboardPages.ts`, `core/src/chatPanes.ts`: a `dialog*` message from a page is ignored (it is the host's; Task 4 keeps it from reaching them, and this guards the core).
  - `vscode/webview/main.tsx`, `vscode/webview/chat.tsx`: the layer drawn over the page, fed by the `dialog*` messages.
  - `vscode/webview/styles.css`: the layer's styles, in `--vscode-*` colours.

**Interfaces:**
- Consumes: `HostServices`'s dialog members and their types (`PickItem`, `PickOptions`, `InputOptions`, `QuickPick`, `QuickPickOptions`, `MessageLevel`, `MessageOptions`); `KEPT_VERSIONS` (`remote/methods.ts`).
- Produces:
  ```ts
  // core/src/shared/dialogs.ts (the UI imports it too)
  export interface DialogItem { label: string; description?: string; detail?: string; picked?: boolean; alwaysShow?: boolean; separator?: boolean; icon?: string }
  export type Dialog =
    | { kind: "message"; id: number; level: "info" | "warning" | "error"; text: string; detail?: string; modal: boolean; actions: string[] }
    | { kind: "pick"; id: number; many: boolean; live: boolean; version: number; items: DialogItem[]; title?: string; placeHolder?: string;
        matchOnDescription?: boolean; matchOnDetail?: boolean; sortByLabel?: boolean; active?: number[]; selected?: number[];
        buttons?: { icon: string; tooltip: string }[]; busy?: boolean }       // live: a quickPick (what's typed goes to the core)
    | { kind: "input"; id: number; title?: string; prompt?: string; placeHolder?: string; value?: string; password?: boolean; validates: boolean }
    | { kind: "status"; id: number; text: string; ms: number }             // statusMessage
    | { kind: "progress"; id: number; title: string };                     // until dialogClose
  export type DialogHostMessage =
    | { type: "dialog"; dialog: Dialog }
    | { type: "dialogUpdate"; id: number; version?: number; items?: DialogItem[]; active?: number[]; selected?: number[];
        buttons?: { icon: string; tooltip: string }[]; busy?: boolean; problem?: string | null }
    | { type: "dialogClose"; id: number };
  export type DialogPageMessage =
    | { type: "dialogAnswer"; id: number; index?: number | null; indices?: number[] | null; value?: string | null }  // null: dismissed
    | { type: "dialogValue"; id: number; value: string }                                  // typed: an input's (to validate) or a live pick's
    | { type: "dialogActive"; id: number; version: number; indices: number[] }
    | { type: "dialogSelection"; id: number; version: number; indices: number[] }
    | { type: "dialogButton"; id: number; index: number };
  export function isDialogPageMessage(m: unknown): m is DialogPageMessage;
  // core/src/app/dialogs.ts
  export interface DialogTarget {          // a page a dialog shows in: the dashboard's, or a Talpy Chat window's
    post(m: DialogHostMessage): void;
    readonly onDidReceive: Event<DialogPageMessage>;
    readonly onDidClose: Event<void>;
  }
  export class Dialogs implements Pick<HostServices, "message" | "pick" | "pickMany" | "input" | "quickPick" | "statusMessage" | "progress">, Disposable {
    constructor(target: (modal: boolean) => Promise<DialogTarget | undefined>);   // where each one shows, asked as it opens; none: dismissed at once
  }
  // vscode/webview/util/dialogs.ts (pure, tested under node)
  export function visibleRows(items: readonly DialogItem[], value: string, o: { matchOnDescription?: boolean; matchOnDetail?: boolean; sortByLabel?: boolean }): number[];
  export function nextActive(rows: readonly number[], items: readonly DialogItem[], from: number | undefined, step: 1 | -1): number | undefined;
  export function iconText(text: string, known: (name: string) => boolean): { icon?: string; text: string };   // "$(check) Use it"
  export const CODICONS: Readonly<Record<string, IconName>>;   // folder-opened→folder, star-full→starFull, person-add→user, eye-closed→eyeClosed, settings-gear→gear, sign-out→logout, …
  export const TOAST_MS = 8000;   // a toast with no action goes after this (counted only while its page is visible); one with actions stays until answered or closed
  export const TOASTS_SHOWN = 3;
  ```
- **Behaviour (the UI):**
  - A `message` that isn't modal is a toast in the bottom right, newest on top, at most `TOASTS_SHOWN` at once. More wait their turn.
  - A modal `message`, a `pick` and an `input` sit over the page with a backdrop, one at a time. Another waits until the one shown is answered.
  - Keys:
    - ↑ and ↓ move the active row, skipping headings and wrapping round;
    - Space ticks a row in a `many` pick;
    - Enter takes the active row (or what's ticked, in a `many` pick), or the input's value when it has no problem;
    - Escape dismisses;
    - the first action of a modal message has the focus.
  - `visibleRows`:
    - Case-insensitive substring match on the label, and on the description or detail when asked.
    - `alwaysShow` rows always show.
    - A heading shows only when a row under it shows.
    - With `sortByLabel !== false`: rows whose label starts with what's typed come first, then the rest, each in the order given, and headings dropped while something is typed (VS Code's way). With `sortByLabel: false`: the order given, headings kept.
  - `$(name)` codicon markup becomes the UI's icon through `CODICONS` (core uses `check`, `folder-opened`, `trash`, `star-full`, `person-add`, `info`, `warning`, `terminal`, `cloud-download`, `sparkle`, `sign-out`, `sign-in`, `settings-gear`, `note`, `link`, `folder`, `eye-closed`, `eye`, `edit`, `device-desktop`, `comment-discussion`, `clock`, `checklist` and `talpy-den-waiting`; `icons.tsx`' names are camelCase), and is dropped where `CODICONS` has none.
  - A toast's `TOAST_MS` counts only while its page is visible (`document.visibilityState`), so one posted to a hidden dashboard is there when it's opened.
  - `DialogLayer` takes `post` as a prop; it never imports `env.ts`.
- **Behaviour (core `Dialogs`):**
  - Each dialog gets a new id, from one counter for the whole process, so two `Dialogs` posting to one page never clash.
  - The caller's own items, actions and buttons come back, by index, as `RemoteHost` does.
  - A `quickPick`'s items carry a `version`. Indices name the version they index, and the last `KEPT_VERSIONS` are kept.
  - `input`'s `validateInput` answers each `dialogValue` with a `dialogUpdate` `problem`. A promise is awaited, and a stale answer (an older value) is dropped.
  - A target closed while its dialog is open resolves as dismissed (`undefined`; `progress` keeps running).
  - `statusMessage` and `progress` go to the target without waiting for an answer.

- [ ] **Step 1: Write the failing core tests** (`dialogs.test.ts`, a fake target that records posts and answers as a test drives it):
  - `message: the caller's own action comes back; dismissed: undefined`;
  - `two actions with one title stay apart`;
  - `pick and pickMany: the caller's items; dismissed: undefined`;
  - `input: validateInput answers each value typed, and a stale answer is dropped`;
  - `quickPick: a selection made just before the items changed comes back as the item clicked`;
  - `quickPick: buttons, accept and hide reach the caller as its own`;
  - `a page closed while a dialog is open: it resolves as dismissed`;
  - `two dialogs at once: each answer goes to its own caller`;
  - `nowhere to ask: dismissed at once`;
  - `a dialog message reaching the dashboard's pages or a chat's pane does nothing` (`DashboardPages` and `ChatPanes` on their fakes).
- [ ] **Step 2: Write the failing UI tests** (`vscode/test/dialogs.test.ts`, the pure helpers):
  - `visibleRows keeps a heading only above shown rows`;
  - `sortByLabel false keeps the order given and the headings`;
  - `a label that starts with what's typed comes first`;
  - `matchOnDescription finds by description, matchOnDetail by detail`;
  - `alwaysShow rows always show`;
  - `nextActive skips headings and wraps round`;
  - `iconText keeps a known codicon and drops an unknown one`;
  - `every $(…) in core/src is in CODICONS or listed as dropped`;
  - `a toast's time counts only while its page is visible`.
- [ ] **Step 3: Run** both suites. Expected: fail.
- [ ] **Step 4: Implement** the types, `Dialogs`, the helpers and `DialogLayer`. Wire the layer into `main.tsx` and `chat.tsx`. Neither page ever gets a `dialog*` message in VS Code, so nothing changes there.
- [ ] **Step 5: Run** the checks, `cd vscode && npm run build && node esbuild.mjs --harness`, and open `vscode/dev/harness.html?dialog=1`: the harness gains `?dialog=1`, which posts a pick, a modal message and two toasts. Check them by hand in light and dark; the result goes in the commit body. Expected: green.
- [ ] **Step 6: Commit:** "Shared UI: dialogs and messages drawn by the page, for a host that has none of its own".

### Task 4: The app's host

**Model:** judgment (strongest).

**Files:**
- Create:
  - core: `core/src/app/appShell.ts`, `core/src/app/appHost.ts`, `core/src/app/links.ts`, `core/src/shared/app.ts`, `core/src/platform/linux/notifications.ts`;
  - tests: `core/test/appHost.test.ts`, `core/test/links.test.ts`, `core/test/notifications.test.ts`, `core/test/support/fakeShell.ts`.
- Modify:
  - `core/src/platform/linux/lock.ts`, only if `LockWatch` needs exporting for the app's process (it runs there for in-process sessions and for `inUse`);
  - `core/src/notify.ts`, `core/test/notify.core.test.ts`: the lead file gains `client` and `focused` (Ruling R3-P2, Q8, below).

**Interfaces:**
- Consumes: `Dialogs`, `DialogTarget` (Task 3); `SettingsFile`, `StateFile`, `specOf`, `problemWith` (Task 2); `LockState` (release 2); `runProcess` (backend.ts); `HostServices` and its types.
- Produces:
  ```ts
  // core/src/shared/app.ts: what an app page and the app's host say to each other (never the session; never VS Code's pages)
  export type AppHostMessage = DialogHostMessage
    | { type: "appSettings"; settings: SettingSpec[]; values: Record<string, unknown>; set: string[] /* keys the file sets (inspect) */; broken: string | null; problems: Record<string, string> } // Task 11
    | { type: "appCommands"; items: { id: string; title: string; category: string; toolbar?: number }[] }                                   // Task 12
    | { type: "appShow"; what: "settings" | "commands" | "log"; key?: string }
    | { type: "appLog"; lines: string[] };                                                                                                  // Task 12
  export type AppPageMessage = DialogPageMessage
    | { type: "appSetting"; key: string; value: unknown }   // undefined: back to the default
    | { type: "appCommand"; id: string }
    | { type: "appShow"; what: "settings" | "commands" | "log" };  // the page asks for it (its gear, Ctrl+Shift+P)
  export function isAppPageMessage(m: unknown): m is AppPageMessage;
  // core/src/app/appShell.ts: what only the shell can do (Electron: app/src/main/shell.ts)
  export interface AppShell {
    readonly focused: boolean;              // one of the app's windows has the focus
    readonly onDidChangeFocus: Event<void>;
    focusedTarget(): DialogTarget | undefined;          // the page of the window with the focus
    dashboardTarget(bringUp: boolean): Promise<DialogTarget>;  // the dashboard's page (made if need be), its window shown and focused first when bringUp
    showDashboard(show?: { what: "settings" | "commands" | "log"; key?: string }): Promise<void>;
    choose(options: ChooseOptions): Promise<string[] | undefined>;
    clipboard: { read(): Promise<string>; write(text: string): Promise<void> };
    openUrl(url: string): Promise<boolean>;            // given only what safeExternal passed
    openPath(path: string): Promise<void>;
    showItemInFolder(path: string): Promise<void>;
    log(level: "info" | "warn" | "error", text: string): void;
    post(m: AppHostMessage): void;                     // to every open app page (settings and commands follow every page)
    logLines(): string[]; readonly onDidLog: Event<string>;          // the Log's (Task 7), for appLog (Task 12)
    readonly view: WindowView | undefined; readonly onDidChangeView: Event<void>;   // the tray's last view (Task 9), for appCommands' context (Task 12)
  }
  // core/src/app/appHost.ts
  export class AppHost implements HostServices, Disposable {
    constructor(shell: AppShell, o: { settings: SettingsFile; state: StateFile; notifications: Notices; lock: LockState;
                                      variables: NodeJS.ProcessEnv; runCommand?: (id: string) => void });
    runCommand?: (id: string) => void;                 // set by the app once its session is there (Task 12)
    receive(m: AppPageMessage, from: DialogTarget): void;   // a page's app message (the shell routes them here, never to the session)
  }
  // core/src/app/links.ts: the one rule for what may open in the browser (the app's shell uses it too, Task 7)
  export function safeExternal(url: string): string | null;   // an http: or https: URL with a host, as new URL gives it; else null
  // core/src/platform/linux/notifications.ts
  export interface Notice { summary: string; body: string; actions: string[]; urgent: boolean }
  export interface Notices extends Disposable { show(n: Notice): Promise<number | null | "unshown"> } // the action clicked; null: closed or expired; "unshown": no notification server, no gdbus, or the call failed
  export class DesktopNotifications implements Notices {
    constructor(env: Readonly<NodeJS.ProcessEnv>, log: (m: string) => void, gdbus?: string /* "gdbus" */);
  }
  export function gvariantString(s: string): string;   // a GVariant text-format string: quoted, \ and ' escaped
  ```
- **`AppHost`'s decisions:**
  - **Two `Dialogs`.** `here` targets the focused window's page, else the dashboard's brought up (`dashboardTarget(true)`). `quiet` targets the dashboard's page without bringing it up (`dashboardTarget(false)`). Dialog ids come from one counter in `dialogs.ts`, so the two never clash on a page.
  - **`message(level, text, options, …actions)`:**
    - modal → a `Dialogs` modal on the focused window's page, else the dashboard's (brought up);
    - not modal, with an app window focused → a toast in that window;
    - not modal, with none focused → `notifications.show`:
      - `summary` is the text before the first ` — ` (the chat's title, as the Notifier writes `${title} — ${body}`), else "Talpy Den";
      - `body` is the rest;
      - `urgent` is true for `warning` and `error`;
      - the answer's index picks the action; `null` (closed or expired) is no answer, and AppHost shows no toast for it.
    - `show` gives `"unshown"` with no notification server: a toast through `quiet` instead, so it is seen when the dashboard is opened. `null` (closed or expired) shows no toast.
  - **`pick`, `pickMany`, `input`, `quickPick`:** the focused window's page, else the dashboard's, brought up. This is how Reply… or Deny with a note… clicked on a desktop notification asks.
  - **`statusMessage`, `progress`:** the focused window's page. With none focused, `statusMessage` is only logged; `progress` runs its task and shows nothing.
  - **`choose`, `clipboard`, `openFile`, `revealFile`:** the shell.
  - **`openExternal(url)`:** the shell's `openUrl` only for what `safeExternal` passes. Anything else resolves `false` and is logged by its scheme only.
  - **`openSettings(query)`:** `showDashboard({ what: "settings", key: query })`.
  - **`showView`:** `showDashboard()`.
  - **`reloadWindow`:** resolves, and logs "nothing to reload in the app" (the app has no Claude Code panel).
  - **`settings`, `state`:** the `SettingsFile` and `StateFile` given.
  - **`workspaceFolders()`:** `[]`; its change event never fires.
  - **`environment`:** `{ client: "app", web: false, sessionId: randomUUID() made once, variables }`, with no remote.
  - **`focus`:**
    - `focused` is the shell's;
    - `inUse` is "the screen isn't locked" (`!lock.locked`). The app is in the tray most of the time, so window focus can't say you're there. This gives Plasma's meaning of away, locked for `awayMinutes`, through the core's `AwayWatch`.
    - `onDidChange` fires when `focused` changes. `onDidChangeUse` fires after it on every focus change and on every lock change (the order `host.ts` states).
  - **`log`:** the shell's.
  - **`receive`:**
    - `dialog*` → the `Dialogs`;
    - `appSetting` → `settings.update` after `problemWith`; a problem is posted back in `appSettings.problems`, and nothing is written;
    - `appCommand` → `runCommand`;
    - `appShow` → `showDashboard`.
- **The lead (Ruling R3-P2, Q8):** VS Code and the app share one lead file (`vscode-notify.json`), so the toast that nobody sees must not win.
  - The lead file gains `client` and `focused`. A session writes `focused: false` when its window loses the focus (it keeps the lead).
  - An app session's `isLeader()` takes the lead when the file's leader is a VS Code window that isn't focused. Setups with only VS Code behave as today.
- **`DesktopNotifications`:**
  - `gdbus call --session --dest org.freedesktop.Notifications --object-path /org/freedesktop/Notifications --method org.freedesktop.Notifications.Notify`, with:
    - app name "Talpy Den";
    - icon `org.wzaielamri.talpyden.app`;
    - summary and body: the body escaped for markup (`&`, `<`, `>`), both `gvariantString`;
    - actions `['0', '<first>', '1', '<second>', …]`, plus `'default', ''` when one is called "Open";
    - hints `{'desktop-entry': <'org.wzaielamri.talpyden.app'>, 'urgency': <byte 2 or 1>}`;
    - timeout -1.
  - The answer `(uint32 N,)` gives the id.
  - The monitor is started, and its first line read, before the `Notify` call (a click in the first instant isn't missed); `Notify`'s `replaces_id` is 0.
  - One `gdbus monitor --session --dest org.freedesktop.Notifications --object-path /org/freedesktop/Notifications` runs while any notification is open. `ActionInvoked (uint32 N, 'k')` resolves that notification with `k`'s index (`default`: Open's), and `NotificationClosed (uint32 N, uint32 r)` resolves it with `null`. The monitor ends 60 s after the last one closed.
  - No `gdbus`, or the call fails: `"unshown"`, said once in the log.
  - Plasma's pet icons, inline reply and one notification per chat are 3b.

- [ ] **Step 1: Write the failing tests.**
  - `links.test.ts`: `safeExternal takes http and https only`. Each of these gives null: `javascript:alert(1)`, `file:///etc/passwd`, `vscode://x`, `data:text/html,x`, `talpy://ui/x`, `/rel`, `http:/x`, `https://`. `HTTPS://Example.com/a` comes back as `https://example.com/a`.
  - `notifications.test.ts`: a stub `gdbus` first on `PATH` logs its argv and answers `call` with `(uint32 7,)`; its `monitor` prints the lines a test writes to a file it tails.
    - `a notification's action comes back as its index`;
    - `the default action is Open's`;
    - `the body is escaped and the strings quoted for gdbus` (a chat named `it's <b>\x`);
    - `closed or expired: null`;
    - `no gdbus: "unshown", said once`;
    - `the monitor ends when nothing is open, and dispose leaves no child` (`process.getActiveResourcesInfo()`, and no child pid alive).
  - `appHost.test.ts`, on `FakeShell` (`support/fakeShell.ts`: focus and pages a test drives, the dashboard's target, recorded calls) and a fake `Notices`:
    - `with a window focused, a notification shows in it and its button answers`;
    - `with none focused, it goes to the desktop and its action answers`;
    - `Reply… from the desktop: the input shows in the dashboard, brought up` (a Notifier's flow on `AppHost`: `message` answered "Reply…" by the fake notices, then `input` on the dashboard target);
    - `no notification server ("unshown"): a toast in the dashboard, which isn't brought up`;
    - `closed or expired: null, and AppHost shows no toast for it`;
    - `a modal message always shows in a window`;
    - `openExternal opens http and https only`;
    - `focus: onDidChange before onDidChangeUse, and the screen locked makes it not in use`;
    - `an app page's setting reaches the settings file; an invalid one is refused with why`;
    - `a dialog answer from a page never reaches the session` (`isAppPageMessage` on every `DialogPageMessage` kind and `appSetting`/`appCommand`/`appShow`; false on every other `WebviewMessage` and `PaneMessage` kind (all but the `dialog*` ones) of `shared/types.ts` and `shared/pane.ts`);
    - `environment says the app, with no folders and no remote`.
  - `notify.core.test.ts`: `VS Code focused last, then nothing focused: the app's desktop notification, not VS Code's toast`; `VS Code focused: VS Code's toast`.
- [ ] **Step 2: Run** `cd core && npm test`. Expected: fail.
- [ ] **Step 3: Implement** the five modules.
- [ ] **Step 4: Run** the checks. Expected: green.
- [ ] **Step 5: Commit:** "Core: the app's host: dialogs in the window you look at, notifications on the desktop when you look elsewhere".

### Task 5: The desktop's terminals, the hand-offs and the usage bars

**Model:** judgment.

**Files:**
- Create:
  - `core/src/platform/linux/terminals.ts`, `core/src/platform/linux/handoff.ts`, `core/src/usageBars.ts`;
  - `core/test/desktopPorts.test.ts`, `core/test/usageBars.test.ts`.
- Move:
  - `vscode/src/statusline.ts` → `core/src/statusline.ts` (`git mv`). Its VS Code parts (`registerPreview`, `Preview`, `showChanges` and VS Code's `setUpUsageBars`) then go to a new `vscode/src/statuslinePreview.ts`, which calls `core/src/usageBars.ts` with its preview.
  - `vscode/test/statusline.test.ts` → `core/test/statusline.test.ts` (`git mv`, whole): its 7 tests cover `plan`, `apply` and `patchScript`, so switch them from `useHost`'s `VsCodeHost` to `FakeHost`. (There are no VS Code command tests in it.)
- Modify:
  - `core/src/terminal.ts`: `sshCommand` and `posixCommand`, moved from `vscode/src/terminals.ts` (which imports them), and `terminalLine`, new: extracted from `vscode/src/terminals.ts` 161–163, not moved.
  - `vscode/src/extension.ts`: Set Up and Remove Usage Bars through `statuslinePreview.ts`.
  - `vscode/test/seam.test.ts`: allows `statusline`, `usageBars`.
  - `package/contents/code/jump.py`: four flags, below.
  - `tests/test_jump.py`.
  - `docs/claude-code-updates.md`: the status-line item names the new file.

**Interfaces:**
- Consumes: `Backend` (`action`, `runProcess`), `attachCommandLine`, `controlOptions`, `containerOf`, `shellQuote`, `Settings` (`markdownApp`, `python`), `HostServices`, `TerminalPort`, `EditorPort`, `Comparison`, `cacheDir`.
- Produces:
  ```ts
  // core/src/terminal.ts
  export function sshCommand(host: string, command: string, env: Readonly<NodeJS.ProcessEnv>): string;   // (moved as is)
  export function terminalLine(place: Place, command: string, python: string, codeDir: string, env: Readonly<NodeJS.ProcessEnv>): string;
    // what a terminal runs for place: the command (local, windowHost), attachCommandLine (a container), sshCommand (an SSH host)
  // core/src/platform/linux/terminals.ts: chats in your desktop's terminal app, as on Plasma
  export class DesktopTerminals implements TerminalPort, Disposable {
    constructor(host: HostServices, backend: Backend, codeDir: string);
    // find: always undefined (the app has no terminals of its own: the core then raises the chat's own, as with openIn "system")
    // run: jump.py --run-in-terminal <terminalLine(...)>; the handle's show() and sendText() do nothing (logged once per
    //   handle: the desktop's terminal takes no text from Talpy Den); a run that failed rejects with jump.py's message
    // onDidClose: never fires
  }
  // core/src/platform/linux/handoff.ts: what VS Code shows in its own UI, handed to the desktop's apps, as on Plasma
  export class DesktopEditor implements EditorPort {
    constructor(host: HostServices, backend: Backend);
    // openComparison(c): the manifest written as show_changes does, to Path(items[0].original).parent.parent / "changes.json", inside the
    //   comparison's own folder (still under changesRoot, so vscode/src/changes.ts accepts its link; nothing is left to clean),
    //   then jump.py --open-comparison <it>; jump.py's message when it fails, else ""
    // showDoc(path): jump.py --show-markdown <path> --markdown-app <settings.markdownApp()>; editFile: --edit-markdown, rejects on failure
    // saveEdits: resolves (no editor of the app holds unsaved text); planComments: []; clearPlanComments: nothing
    // claudePanelAvailable: false; claudeCodeInstalled: false; localPanelConfigDir, localPanelProfileKey: ""; onDidChangeClaudePanel: never
    // openPanelChat: resolves, logged (never asked: there's no panel)
  }
  // core/src/usageBars.ts: Set Up Plan Usage Bars on any host (VS Code's flow, its dialogs through HostServices)
  export async function setUpUsageBars(host: HostServices, snippet: string, settings: Settings,
    o?: { remove?: boolean; showChanges?: (changes: Change[]) => Promise<void> }): Promise<void>;
    // unless remove: jq --version, else the "needs jq" error; plan → none: "Plan usage bars are already set up." / "Nothing to remove."; else a modal message whose detail lists each file and why, with Apply and, when showChanges is given, Show Changes (it shows them, then asks again); Apply → plan again → apply (backups) → "Done. Usage bars fill in…" / "Removed…". Word for word VS Code's (statusline.ts 290–344).
  ```
- **`jump.py`, new flags** (3.7 compatible, each with its own `--help` line), over existing functions:
  - `--run-in-terminal LINE [--cwd DIR]` → `open_terminal(cwd or home, LINE)`. Answers `{ok, message}`; `ok` false when no terminal could be found.
  - `--show-markdown PATH [--markdown-app A]` → `open_markdown(PATH)` with `A` in place of `markdown_app()`'s read of the widget's settings.
  - `--edit-markdown PATH [--markdown-app A]` → `edit_markdown(PATH)`, likewise.
  - `--open-comparison MANIFEST` → the hand-off half of `--changes` (around `jump.py:2591-2626`): the `vscode://wzaielamri.talpy-den/changes?file=` link when the extension is 1.8 or newer, else `code --reuse-window --diff` per file, at most 25.
    - The manifest is what `DesktopEditor.openComparison` writes. Its shape must be the one `--changes` writes and `vscode/src/changes.ts` reads; check both, and have `DesktopEditor` write that shape from the `Comparison`.
    - No VS Code: `{ok: false, message: "VS Code isn't installed: a chat's changes open in VS Code's changes view"}`.

- [ ] **Step 1: Move** with `git mv` (statusline and its tests), split VS Code's part out, and run everything green before any new behaviour.
- [ ] **Step 2: Write the failing tests.**
  - `tests/test_jump.py`:
    - `test_run_in_terminal_opens_the_line_in_the_desktops_terminal`: a stub `konsole` records its argv, `XDG_CURRENT_DESKTOP=KDE`, and the trap and the shell come after the line;
    - `test_run_in_terminal_without_a_terminal_says_so`;
    - `test_show_markdown_follows_the_app_given`: `okular` → the stub `okular`; `browser` → the rendered page through the stub `xdg-open`; `default` → `xdg-open` of the file;
    - `test_edit_markdown_follows_the_app_given`;
    - `test_open_comparison_hands_the_files_to_vscode`: the extension present gives the link through `xdg-open`; absent, `code --diff` per file; no `code`, the message.
  - `core/test/desktopPorts.test.ts` (a stub `jump.py` code dir that records its argv, the test environment of Global Constraints):
    - `run opens the line for its place in the desktop's terminal` (local; an SSH host through `sshCommand`; a container through `attachCommandLine`);
    - `find never finds a terminal, and a handle takes no text`;
    - `showDoc and editFile open with the markdownApp setting`;
    - `openComparison writes its manifest in the comparison's own folder and hands it to jump.py`;
    - `editFile rejects when jump.py fails`;
    - `there is never a Claude Code panel`.
  - `core/test/usageBars.test.ts` (FakeHost, temp profiles):
    - `the changes are listed in the question, and applied only on Apply`;
    - `nothing to change: says so and changes nothing`;
    - `remove takes the snippet out, with a backup`;
    - `without jq: says so and changes nothing`.
- [ ] **Step 3: Run** the Python and core suites. Expected: the new tests fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the checks. Expected: green.
- [ ] **Step 6: Commit:** "Core: chats in the desktop's terminal, plans and changes handed to the desktop's apps, and the usage bars on any host".

### Task 6: Words and ways for a client that isn't VS Code

**Model:** judgment.

**Files:**
- Create: `core/src/clientWords.ts`, `core/test/clientWords.test.ts`, `vscode/webview/util/shell.ts`, `vscode/webview/util/words.ts`, `vscode/test/words.test.ts`.
- Modify:
  - core: `core/src/accountSwitch.ts`, `core/src/accounts.ts`, `core/src/actions.ts`, `core/src/chatPanes.ts`, `core/src/dictation.ts`, `core/src/settings.ts`, `core/src/shared/model.ts` and `core/src/shared/pane.ts` (UI text naming VS Code), `core/test/session.core.test.ts`;
  - UI: `vscode/webview/chat.tsx` and the components that name VS Code (`App`, `Header`, `GroupSection`, `HostSection`, `MemoryLine`, `PeekPanel`, `MadeLine`, `Tag`; `grep -n "VS Code" vscode/webview` lists them), `package/contents/ui/keys.mjs` and `keys.d.mts` (`withKey`'s kind `"app"`).

**Interfaces:**
- Consumes: `HostServices.environment.client` (Task 1).
- Produces:
  ```ts
  // core/src/clientWords.ts: the words that name the client, in one place
  export interface ClientWords {
    window: string;        // where the user is: "this VS Code window" | "Talpy Den"
    claude: string;        // the Claude the account switch moves: "VS Code's Claude" | "plain claude"
    terminalHere: string;  // "a terminal of this VS Code window" | "a terminal"
  }
  export function wordsFor(host: HostServices): ClientWords;
  // core/src/settings.ts: in the app, chats open in the desktop's terminal whatever the file says (there's no VS Code terminal)
  openIn(): "system" | "vscode";   // "system" when host.environment.client === "app"
  // vscode/webview/util/shell.ts (no side effects; never import env.ts from a module the chat page loads:
  //   env.ts calls acquireVsCodeApi() and reads window.TALPY_DEN.editorTab at load, which breaks Talpy Chat in VS Code)
  export const shell: "vscode" | "app"; // (window.TALPY_DEN ?? window.CLAUDE_CHAT)?.shell === "app" ? "app" : "vscode"
  // vscode/webview/util/words.ts: the UI's words by shell (the tips and hints that name VS Code)
  export type WordKey = "…";   // a typed union of every word, so a missing word fails tsc
  export function words(shell: "vscode" | "app"): Record<WordKey, string>;
  // keys.mjs
  withKey(title, id, kind: "plasma" | "vscode" | "app", mac): string   // "app": the key's app value, else Plasma's (Task 8 adds app values)
  ```
- **The rules:**
  - **Words that name VS Code as where you are**, in the core (≈25 sites, found by `grep -n "VS Code" core/src/*.ts core/src/shared/*.ts`, not by line number): `accountSwitch`, `accounts`, `actions`, `chatPanes`, `dictation`, and the UI text in `shared/model.ts` and `shared/pane.ts`. They read `wordsFor(host)`. VS Code's words stay exactly as they are (its tests pin them).
  - **Words that name VS Code as a program the app hands to** stay: "Open in VS Code", "In VS Code" (in `actions`), the changes view.
  - **The account switch with no panel** (`client === "app"`): Default Claude Account… makes the picked account the default for plain `claude` (`accounts.py --default`, the step `accounts.ts` Make Default runs; Plasma's Default Account radios). It never says "The Claude Code extension isn't installed" and never offers a reload.
  - **`reopenIn: "claudeCode"` in the app:** a chat that isn't running reopens in VS Code through `jump.py --resume <id> --profile <p> --vscode` (`actions.ts` 305–306's path), as Plasma's `openChatsIn: vscode` does. Never the panel. A new chat goes the same way: Plasma runs `jump.py --new-chat <profile> [--cwd F] --vscode [--prompt …]` here, and `--remote-new-vscode <host> …` on an SSH host (`main.qml` 5900–5904, 2450–2461).
  - **A plan or memory on an SSH host, edited from the app:** `jump.py --remote-edit <host> <path>`, as Plasma does, in place of `actions.ts` 666 and 737's "change it from a VS Code window connected to <host>".
  - **The UI:** each "VS Code" in `vscode/webview` either names the program the app hands to (kept), or is a word from `words(shell)`. `keys.mjs`'s `vscode` column is shown only when `shell === "vscode"`.

- [ ] **Step 1: Write the failing tests.**
  - `clientWords.test.ts`:
    - `VS Code's words are today's` (every pinned string);
    - `the app's words never say VS Code`.
  - `session.core.test.ts`, with `FakeHost` `client: "app"` and the made-up chats:
    - `an app session never says this VS Code window or VS Code's Claude`. It runs the account switch, opening a chat running elsewhere with no raiser (`XDG_CURRENT_DESKTOP` empty), opening a remote plan, Find a Chat's memories, and the scheduling prompt, then asserts every recorded message, pick, input and status text against `/VS Code('s)? Claude|VS Code window|Claude Code extension isn't installed|Reload Window/` (today's "no VS Code Claude to switch" is at `accountSwitch.ts`).
    - `in the app, chats open in the desktop's terminal whatever openIn says`;
    - `in the app, Default Claude Account makes the default for plain claude`;
    - `in the app, reopenIn claudeCode resumes the chat in VS Code through jump.py, and starts a new one there`;
    - `in the app, a host's plan opens for editing through jump.py --remote-edit`.
  - `vscode/test/words.test.ts`: `every "VS Code" in the UI and in core's shared text is a program's name or one of words()`. It scans `vscode/webview/**/*.ts{,x}`, `core/src/*.ts` and `core/src/shared/*.ts` for `VS Code` outside `util/words.ts` and `clientWords.ts`, and allows only an `ALLOWED` list of the hand-off phrases with their files.
    - `the chat page's bundle never includes env.ts` (esbuild's metafile for `dist/chat.js` lists no `webview/env.ts`).
- [ ] **Step 2: Run** core and VS Code. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the checks. Expected: green, and VS Code's tests unchanged.
- [ ] **Step 5: Commit:** "Core and UI: the words and ways of a client that isn't VS Code".

### Task 7: The app: Electron and the dashboard window

**Model:** judgment (strongest).

**Files:**
- Create:
  - the package: `app/package.json`, `app/package-lock.json`, `app/tsconfig.json`, `app/esbuild.mjs`;
  - the main process: `app/src/main/main.ts`, `app/src/main/security.ts`, `app/src/main/pages.ts`, `app/src/main/windows.ts`, `app/src/main/dashboard.ts`, `app/src/main/shell.ts`, `app/src/main/session.ts`, `app/src/main/log.ts`;
  - the preload and page: `app/src/preload/preload.ts`, `app/pages/dashboard.html`;
  - the palette: `vscode/webview/theme.css`;
  - tests: `app/test/electron-stub.ts`, `app/test/support/world.ts`, `app/test/security.test.ts`, `app/test/pages.test.ts`, `app/test/session.test.ts`, `app/test/smoke.test.ts`.
- Modify:
  - `vscode/esbuild.mjs`: `--webview` builds only the browser bundles and `vendor/`.
  - `vscode/dev/harness.html`, `vscode/dev/chat.html`: link `../webview/theme.css` in place of their copies of the palette.
  - `app/package.json`: `"desktopName": "org.wzaielamri.talpyden.app.desktop"` (Electron's app id; electron-builder names the desktop file after the executable otherwise, see Task 14).
  - `.gitignore`: `app/node_modules`, `app/dist`, `app/out`, `app/release`.
  - `.github/workflows/tests.yml`: an `app` job on Node 22. It runs `cd vscode && npm ci --ignore-scripts`, then `cd app && npm ci --ignore-scripts && node node_modules/electron/install.js`, then (CI only: the runner's AppArmor rule; the deb's AppArmor profile is release 4) `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` (`ubuntu-latest` restricts unprivileged user namespaces, so Electron's sandbox would abort with "No usable sandbox"), then `npm run check && xvfb-run -a npm test`.
  - `docs/development.md`: the app's commands.

**Interfaces:**
- Consumes:
  - `keepSession` and `ClientKind` (Task 1);
  - `SettingsFile`, `StateFile`, `settingsPath`, `statePath`, `SETTINGS` (Task 2);
  - `DialogTarget` (Task 3);
  - `AppShell`, `AppHost`, `DesktopNotifications`, `isAppPageMessage`, `safeExternal` (Task 4);
  - `DesktopTerminals`, `DesktopEditor`, `setUpUsageBars` (Task 5);
  - from release 2: `startSession`, `WorkerPool`, `LockWatch`, `BUILD`, `buildId`, `cacheDir`, `picturesDir`, `Backend`.
- Produces:
  ```ts
  // app/src/main/security.ts
  export const CSP = "default-src 'none'; script-src talpy:; style-src talpy: 'unsafe-inline'; img-src talpy: data:; font-src talpy:; "
    + "connect-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";
  // links: core's safeExternal (Task 4), the one check before shell.openExternal
  export function webPreferences(preload: string, offscreen: boolean): Electron.WebPreferences;
  export function hardenSession(session: Electron.Session): void;      // permissions denied, spellchecker off, requests not talpy:/data:/devtools: cancelled
  export function hardenContents(contents: Electron.WebContents, openExternal: (url: string) => void): void;
    // will-navigate, will-redirect and will-attach-webview prevented; setWindowOpenHandler denies, handing safeExternal's URL to openExternal
  // app/src/main/pages.ts
  export const SCHEME = "talpy";
  export function registerScheme(): void;   // before ready: standard, secure, no fetch/CORS
  export function uiFile(url: string, root: string): string | null;              // talpy://ui/<path> → that file under root (no "..", no link out), else null
  export function pictureFile(url: string, picturesDir: string): string | null;  // talpy://pictures/<encodeURIComponent(abs path)> → it, when inside picturesDir
  export function servePages(session: Electron.Session, root: string, picturesDir: () => string): void; // CSP header on every response; 404 otherwise
  // app/src/main/windows.ts
  export const OFFSCREEN = process.env.TALPY_DEN_APP_OFFSCREEN === "1";        // tests only
  export function makeWindow(o: { page: "dashboard" | "chat"; title: string; bounds: Electron.Rectangle; config: unknown; state: unknown }): Electron.BrowserWindow;
  // app/src/main/dashboard.ts: the dashboard window's page as the session's ViewSurfaces, and as a DialogTarget
  export class AppPages implements ViewSurfaces, Disposable {
    constructor(state: StateFile, route: (m: AppPageMessage, from: DialogTarget) => void);
    show(): Promise<void>;          // made once, then shown and focused (≈ VS Code's view.focus)
    hide(): void;
    readonly target: DialogTarget | undefined;   // its page, while its window exists
    holdMessages(on: boolean): void;  // keepSession's `waiting`: while on, the page's messages (but `ready`) wait, in order, for the session (VS Code's ViewHost.holdMessages)
  }
  // app/src/main/shell.ts
  export class ElectronShell implements AppShell { constructor(pages: AppPages, chats: () => DialogTarget[], log: Log) }
    // logLines/onDidLog from the Log; view/onDidChangeView from AppTray (Task 9 hands it the tray)
  // app/src/main/session.ts
  export function startAppSession(o: { env: NodeJS.ProcessEnv; host: AppHost; ports: SessionPorts; codeDir: string; lock: LockState;
                                       log: (m: string) => void }): KeptSession;
    // keepSession with client "app", settingKeys: every SETTINGS key, settingsQuery "", inProcess: startSession with a WorkerPool
    // and the lock, waiting: AppPages' own; afterMiss: when the app's own core unit is installed (`systemctl --user show -p
    // FragmentPath talpy-den-core.service` names /usr/lib/systemd/user/), `systemctl --user try-restart talpy-den-core.service`
    // once and afterMiss answers true (an rpm upgrade leaves the old core running); else false
  // app/src/main/log.ts
  export class Log { constructor(max?: number /* 2000 */); line(level, text): void; lines(): string[]; readonly onDidAdd: Event<string> }
  ```
- **The preload** (sandboxed, bundled as one CommonJS file with `electron` external):
  - Through `contextBridge.exposeInMainWorld` it gives:
    - `acquireVsCodeApi()`: `{ postMessage(m) → ipc "talpy:post"; getState() → the last setState of this page, else the config's; setState(s) → ipc "talpy:state" }`;
    - `TALPY_DEN` (the dashboard: `{ editorTab: false, shell: "app" }`) or `CLAUDE_CHAT` (a chat: its `ChatPage` and `shell: "app"`), from `ipcRenderer.sendSync("talpy:config")`.
  - What the main process sends on `"talpy:message"` is re-posted with `window.postMessage(m, "*")`, so the pages' `message` listeners take it as in VS Code.
  - It sets `html[data-theme]` and `body.vscode-dark` or `body.vscode-light` at `DOMContentLoaded`, and again on `"talpy:theme"` (`nativeTheme.updated`).
  - The bundles are VS Code's, byte for byte.
- **The page:** `app/pages/dashboard.html` links:
  - `talpy://ui/theme.css`;
  - the stylesheets `vscode/src/view.ts`'s `html()` links;
  - `talpy://ui/webview.js` as the only script, with no inline script.
- **The build** (`app/esbuild.mjs`, which `process.chdir`s to its folder first):
  - `dist/main.js` (node, cjs, target node22, `electron` external) and `dist/preload.js`;
  - `dist/core/talpy-den-core.js` (`../core/src/service/main.ts`) with `package/contents/code/*.py` in `dist/core/code/` (no `__pycache__`), and `../statusline-snippet.sh` as `dist/core/statusline-snippet.sh` (`main.ts` reads `path.join(codeDir, "..", "statusline-snippet.sh")`);
  - all three with `define: { TALPY_DEN_BUILD: JSON.stringify(buildId(repo)) }`, so the app and its core are one build;
  - `dist/ui/`: `node ../vscode/esbuild.mjs --webview --production`, then copies of `vscode/dist/{webview,chat}.js`, `webview-style.css`, `vscode/webview/theme.css` and `pages/*.html` (the pets are bundled into `webview.js`, and the glyph font is only VS Code's status bar's; Task 9's `trayIcons.mjs` reads the woff from `vscode/media`);
  - `--tests`: `test/*.test.ts` to `out/test` with `alias: { electron: "./test/electron-stub.ts" }`, except `smoke.test.ts`, which runs real Electron.
- **`main.ts`, in this order:**
  1. `Menu.setApplicationMenu(null)` before any window; `app.enableSandbox()` and `registerScheme()`. In the preload and `webPreferences`: `devTools: !app.isPackaged`; every `ipcMain` handler checks `event.senderFrame?.url` starts with `talpy://ui/`. With `TALPY_DEN_APP_OFFSCREEN=1`, `main.ts` sets `globalThis.talpyDenTest = { session, tray, pages, chats }` (tests only).
  2. `app.setPath("userData", <cacheDir(env)>/electron)`, made 0700, before `requestSingleInstanceLock()`. A second instance quits at once; the first gets `second-instance` and calls `pages.show()`. `--hidden` (the autostart, Task 10) never shows anything.
  3. Redirect `console.*` into the `Log`.
  4. On `ready`:
     - `hardenSession(session.defaultSession)` and `servePages`;
     - the `SettingsFile`, `StateFile`, a `LockWatch`, `DesktopNotifications`, `ElectronShell` and `AppHost`;
     - a `Backend(codeDir, () => settings.python(), env)` for `DesktopTerminals`/`DesktopEditor`;
     - the ports;
     - `startAppSession`;
     - `pages.show()` unless `--hidden`.
     - `codeDir` is `dist/core/code` in the app, `process.resourcesPath/core/code` packaged.
  5. Every web contents is hardened (`app.on("web-contents-created")`).
  6. Until Task 9's tray: closing the dashboard quits the app.
  7. The ports:
     - `pages` is `AppPages`;
     - `chats` is a placeholder until Task 8: an `openLater(run)` that answers false (`opensLater: false`; `place: { sideBar: false, sideShown: true }`; `onDidChangePlace: never`: follow `ChatPlace` as it lands), and an `open` that returns a closed surface and logs "Talpy Chat windows come with the next step";
     - `window` keeps the last `WindowView`, and its `setUpUsageBars` runs `setUpUsageBars(host, <the text of path.join(codeDir, "..", "statusline-snippet.sh")>, settings)`;
     - `terminals` is `DesktopTerminals`, `editor` is `DesktopEditor`.
- **`AppPages` and the dashboard's saved state:**
  - The page's state is kept in the `StateFile` under `ui.dashboard`, written at most once a second.
  - Window bounds go in `ui.dashboardBounds`; the default is 440×780.
  - The page's `visible` is "shown and not minimized" (`show`, `hide`, `minimize`, `restore`).
  - App messages from the page go to `route` (the `AppHost`), never to the session.

- [ ] **Step 1: Make the package.** `app/package.json`:
  - `"name": "talpy-den"`, private, `"version"` equal to `vscode/package.json`'s, `"main": "dist/main.js"`;
  - scripts `check` (`tsc -p .`), `build` (`node esbuild.mjs`), `test` (`node esbuild.mjs && node esbuild.mjs --tests && node --test "out/test/**/*.test.js"`), `start` (`node esbuild.mjs && electron .`);
  - `devDependencies` as Global Constraints say.
  
  Run `npm install` in `app/`, then `node node_modules/electron/install.js`.
- [ ] **Step 2: Write the failing unit tests** (on `electron-stub.ts`: `BrowserWindow`, `app`, `ipcMain`, `protocol`, `session`, `shell`, `nativeTheme`, `clipboard`, `dialog`, as the tests need):
  - `security.test.ts`:
    - `the content security policy allows only the app's own files` (`CSP` as above, and every page response carries it);
    - `webPreferences keep context isolation and the sandbox on and Node off`;
    - `navigation away and new windows are refused, an http link goes to the browser`;
    - `every permission is denied and other schemes are cancelled`.
  - `pages.test.ts`:
    - `a ui address names a file inside the ui folder only` (`..`, `%2e%2e`, an absolute path, a link pointing out);
    - `a picture is served only from the pictures folder`.
  - `session.test.ts` (no Electron; a real core: `dist/core/talpy-den-core.js` under `../core/test/support/activate.py`; stub `systemctl` logging argv; the test environment):
    - `with the core running, the app connects as an app client`;
    - `no core: in-process within 3 s, the reason logged`;
    - `the app's own core refused it: restarted once, then connected` (a core of another build first; the stub `systemctl` answers `FragmentPath=/usr/lib/systemd/user/talpy-den-core.service`. `activate.py`'s command is a wrapper, `sh -c 'exec node "$(cat <tmp>/core-path)"'`; the stub `systemctl`'s `try-restart` writes the right bundle's path there and SIGTERMs the running core by the pid from `activate.py`'s `started <pid>` line. Written against `activate.py` as release 2's fix wave leaves it);
    - `install.sh's core refused it: no restart, in-process` (FragmentPath under `~/.config`);
    - `TALPY_DEN_CORE=off: in-process without trying`;
    - `the core killed mid-session: reconnects and the dashboard gets the state again`.
- [ ] **Step 3: Write the failing smoke test** (`smoke.test.ts`; with `TALPY_DEN_APP_OFFSCREEN=1`, `main.ts` sets `globalThis.talpyDenTest = { session, tray, pages, chats }`: smoke tests drive the tray's menu items' `click`, the session, and minimize and restore through it, and assert focus and visibility through `AppPages`/`AppChats` state where an offscreen window can't report it. `support/world.ts` makes the test environment, starts a private `Xvfb -displayfd` (Global Constraints), starts the core under `activate.py`, and launches `_electron.launch({ executablePath: require("electron"), args: [".", "--ozone-platform=x11", "--disable-gpu"], env })` with `TALPY_DEN_APP_OFFSCREEN=1`):
  - `the dashboard window opens and draws the state` (its page has the dashboard's root, and the first `state` message came: an empty temp `HOME` shows the empty dashboard's words);
  - `a second start brings up the first one's dashboard` (a second launch with the same environment exits 0 within 5 s; the first's `AppPages` says its dashboard is shown and focused, read through `talpyDenTest`);
  - `userData follows XDG_CACHE_HOME` (`app.getPath("userData")` through `electronApp.evaluate`);
  - `no request leaves for the network` (a page's `fetch("https://example.com")` is refused by the CSP; the main process's `webContents.loadURL("https://example.com")`, through `electronApp.evaluate`, is cancelled by the session and its count goes up; nothing in the stub folder's `network.log`, since every network tool on the stub `PATH` logs);
  - `the theme follows the system` (`nativeTheme.themeSource = "dark"` → `body.vscode-dark`).
- [ ] **Step 4: Run** `cd app && npm run check && npm test`. Expected: fail.
- [ ] **Step 5: Implement** the modules, the preload, the page, `theme.css` (the dev pages' light and dark palettes and font variables, which those pages now link), and `vscode/esbuild.mjs --webview`.
- [ ] **Step 6: Run** the four checks. Expected: green. Then `npm start` once by hand: the dashboard shows your chats. Note it in the commit body; it runs on the owner's real files only with the owner's go-ahead, else on a temp `HOME` made by `tools/bench/fake_chats.py`.
- [ ] **Step 7: Commit:** "The app: Electron with the dashboard window, a client of the core like VS Code, locked down".

### Task 8: Talpy Chat windows

**Model:** judgment.

**Files:**
- Create: `app/src/main/chats.ts`, `app/pages/chat.html`, `app/test/chats.test.ts`, `vscode/test/keys.test.ts`.
- Modify:
  - `app/src/main/main.ts` (`ports.chats`), `app/src/main/shell.ts` (chat windows are dialog targets);
  - `vscode/webview/chat.tsx`: in the app, the page acts on its keys itself;
  - `core/src/shared/pane.ts`, `vscode/src/chatPane.ts`: `CHAT_KEYS` moves from `chatPane.ts` into `pane.ts`, and both `chatPane.ts` and the page import it from there;
  - `package/contents/ui/keys.mjs`, `keys.d.mts`: an `app` key per row;
  - `app/test/smoke.test.ts`.

**Interfaces:**
- Consumes: `PaneSurfaces`, `PaneSurface`, `ChatPage` (ports.ts); `makeWindow`, `pictureFile` (Task 7); `StateFile`; `LockState`; `isAppPageMessage`; `CHAT_KEYS`, which this task moves to `core/src/shared/pane.ts` (from `vscode/src/chatPane.ts`; `chatPane.ts` and the page import it from there; Task 12 consumes it).
- Produces:
  ```ts
  // app/src/main/chats.ts
  export class AppChats implements PaneSurfaces, Disposable {
    constructor(state: StateFile, route: (m: AppPageMessage, from: DialogTarget) => void, lock: LockState);
    readonly targets: DialogTarget[];     // the open chat windows' pages (ElectronShell's focusedTarget looks here too)
    // open(key, title, page): a window of its own, chat.html with CLAUDE_CHAT = { ...page, shell: "app" }, titled "<title> — Talpy Chat"
    // openLater(run): false; opensLater: false; place: { sideBar: false, sideShown: true }; onDidChangePlace: never   (follow ChatPlace as it lands)
  }
  // keys.mjs: each KEYS row gains app: Plasma's key ("chats": Ctrl+Tab / Ctrl+Shift+Tab; "close": Ctrl+W), with
  // "commands": "Ctrl+Shift+P" and "settings": "Ctrl+," added (app only; plasma and vscode "")
  ```
- **A chat's window:**
  - `visible` is "shown, not minimized, and the screen not locked"; `active` is "focused"; `onDidChangeView` fires on `show`, `hide`, `minimize`, `restore`, `focus` and `blur`, and on each lock change (a chat window's beat and BlinkDot then hold still).
  - `title = t` sets the window's title.
  - `reveal()` restores, shows and focuses it.
  - `dispose()` closes it, and the user closing it fires `onDidDispose`.
  - `resourceUri(path)` is `talpy://pictures/<encodeURIComponent(path)>`, served only inside `picturesDir` (Task 7).
  - The page's `focus` and `paste` are the surface's own, as `PaneSurface` says and VS Code's `ChatSurface` does them: `paste` → the window's `webContents.paste()`, as VS Code's paste action (`editor.action.clipboardPasteAction`, a native paste into the focused box, picture included). They never reach the core.
  - App messages go to `route`.
  - The size is the last chat window's, kept in `ui.chatSize` (default 760×860); the window manager places it (Plasma's placement is 3b).
  - The page's saved state (`setState`) is kept in memory by chat key while the app runs, as VS Code keeps a panel's. It is lost when the app quits; the dashboard's is kept on disk (Task 7).
- **Keys:**
  - `chat.tsx`, when `shell === "app"`, handles keydown only for the commands entries of KEYS rows (the ones VS Code binds through package.json): for each [command, binding], a keydown matching binding runs onKey(CHAT_KEYS[command]) — the function the {type:"key"} message runs. Rows without commands (`send`, `history`, `complete`, `offers`, `paste`, `page`, `copy`, `escape`, `help`) stay the page's own, as in VS Code: handling them again would send twice. `CHAT_KEYS` is importable by the page (Task 12 moves it to `core/src/shared/pane.ts`).
  - The main process (`before-input-event`) takes:
    - Ctrl+W: close the window;
    - Ctrl+Tab and Ctrl+Shift+Tab: the next or previous chat window, focused.
  - Escape and `?` stay the page's, as in VS Code.

- [ ] **Step 1: Write the failing tests.**
  - `chats.test.ts` (electron stub):
    - `a chat opens in a window of its own with its page`;
    - `visible and active follow the window`;
    - `the user closing it disposes the surface; dispose closes the window`;
    - `focus and paste are the surface's own, never the core's`;
    - `a picture's address names only the pictures folder`;
    - `Ctrl+Tab focuses the next chat window, Ctrl+W closes this one`;
    - `a chat window is not visible while the screen is locked` (`chats.test.ts`).
  - `vscode/test/keys.test.ts`:
    - `every Plasma key has an app key, equal to it`;
    - `the app's own keys are free in Plasma's and VS Code's tables`.
  - `smoke.test.ts`, with `HOME` made by `python3 tools/bench/fake_chats.py` (clicks do nothing in demo mode):
    - `a click on a chat opens its Talpy Chat window within 150 ms, with its conversation` (measured from the page's `open` message to the window's `ready-to-show`; assert under 500 ms in CI, and print the number for Task 15's budget);
    - `Ctrl+F in a chat window opens its find bar`.
- [ ] **Step 2: Run** `cd app && npm test` and VS Code's. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the four checks. Expected: green.
- [ ] **Step 5: Commit:** "The app: each chat in a Talpy Chat window of its own, with Talpy Chat's keys".

### Task 9: The tray, and nothing drawn when nobody looks

**Model:** judgment.

**Files:**
- Create:
  - `app/src/main/tray.ts`;
  - `app/build/trayIcons.mjs` (run by hand; draws the PNGs), and its output `app/build/tray/<overall>-{light,dark}.png` and `@2x`, committed;
  - `app/test/tray.test.ts`.
- Modify: `core/src/shared/types.ts` (`OVERALLS`), `app/src/main/main.ts` (closing the dashboard hides it; Quit), `app/src/main/dashboard.ts` (visibility), `app/esbuild.mjs` (copies `build/tray` to `dist/tray`), `app/test/smoke.test.ts`.

**Interfaces:**
- Consumes: `WindowPort`, `WindowView` (model.ts); `OVERALLS` (`shared/types.ts`, below); `setUpUsageBars` (Task 5); `AppPages` (Task 7); `LockState`.
- Produces:
  ```ts
  // app/src/main/tray.ts
  export class AppTray implements WindowPort, Disposable {
    constructor(o: { pages: AppPages; run: (call: SessionCall) => void; quit: () => void; setUpUsageBars: () => void; iconDir: string });
    // show(view): the icon for view.status.overall (light or dark by nativeTheme), the tooltip (status.label, then status.lines),
    //   the menu rebuilt only when its items change
    // setUpUsageBars(): the given one (Task 5's flow)
    readonly view: WindowView | undefined;    // the last shown (the command menu's `when` reads its context, Task 12, through AppShell.view)
  }
  // core/src/shared/types.ts (Overall is a type only today, so no test could read its values)
  export const OVERALLS = ["waiting", "working", "idle", "none"] as const;
  export type Overall = typeof OVERALLS[number];
  ```
- **The tray:**
  - Clicking it (`click`, KDE's activate) shows and focuses the dashboard, or hides it when it is focused.
  - The menu:
    - "Open Talpy Den";
    - "Go to the Chat That Needs You", only when `context["talpyDen.needsYou"]` (`{call: "nextChat"}`);
    - "New Chat…" and "Find a Chat…";
    - a separator, "Settings", "Quit Talpy Den".
  - Plasma's full right-click menu (Default Account radios, the games) is 3b.
- **The icons:**
  - `trayIcons.mjs` runs Electron offscreen once and draws each `Overall` glyph of `vscode/media/talpy-glyphs.woff` (the `talpy-den-<overall>` glyphs VS Code's status bar shows) at 22 and 44 px. It draws them in the panel's light and dark text colours and writes the PNGs. Run it again when the glyphs change.
  - Electron's `nativeImage` can't read SVG on Linux, hence PNGs.
- **Closing and quitting:**
  - Closing the dashboard hides it.
  - Quit (the tray, or the command in Task 12) disposes the session (the connection closes), then `app.quit()`.
  - `window-all-closed` does nothing.
- **Nothing drawn:**
  - Pages are told `visible: false` (`AppPages`' visibility, `DashboardPages`' lock; `AppChats`' lock, Task 8) when hidden, minimized or locked. The beat (`beatShown`) then stops, and nothing on the page changes.
  - `backgroundThrottling` stays on.
  - An in-process session gets the app's `LockWatch` as `SessionOptions.lock`; a connected one has the core's.

- [ ] **Step 1: Draw the icons** with `node build/trayIcons.mjs`, and look at them (light and dark, both sizes). Commit them with the task.
- [ ] **Step 2: Write the failing tests.**
  - `tray.test.ts` (electron stub):
    - `the icon follows the overall state, light or dark`;
    - `the tooltip has the status label and lines`;
    - `the menu offers the chat that needs you only when one does`;
    - `a click shows the dashboard, or hides it when it has the focus`;
    - `Quit ends the app and its session; closing the dashboard only hides it`;
    - `every Overall state has its icons` (reads `OVERALLS` against `build/tray`).
  - `smoke.test.ts`: `nothing is drawn while the dashboard is hidden, minimized or the screen is locked`.
    - Turn the demo on through `globalThis.talpyDenTest.session` (`run({call: "toggleDemo"})` from `electronApp.evaluate`), with the pets moving.
    - Count the dashboard's offscreen `paint` events over 2 s: shown, more than 20.
    - Then hidden, minimized, and locked: the stub `gdbus monitor` sends `ActiveChanged (true,)`. Each of the three is 0 after the first 100 ms (minimize and restore driven through `talpyDenTest`, visibility asserted through `AppPages` state where the window can't report it).
    - Then unlocked: more than 20 again.
    - And a chat window's paints are 0 while locked.
- [ ] **Step 3: Run** `cd app && npm test`. Expected: fail.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Commit:** "The app: its tray icon, and a dashboard that hides instead of closing and draws nothing nobody sees".

### Task 10: First start

**Model:** judgment.

**Files:**
- Create: `core/src/app/firstStart.ts`, `core/test/firstStart.test.ts`.
- Modify: `app/src/main/main.ts` (after the dashboard first shows), `install.sh` (`--core` with the app's core installed), `tests/test_install.py`.

**Interfaces:**
- Consumes: `HostServices` (on `AppHost`), `Settings`, `setUpUsageBars` (Task 5), `runProcess`, `StateFile`.
- Produces:
  ```ts
  // core/src/app/firstStart.ts
  export const APP_ID = "org.wzaielamri.talpyden.app";
  export interface SetupDeps {
    host: HostServices; settings: Settings; state: StateFile; env: Readonly<NodeJS.ProcessEnv>;
    python: string; codeDir: string; snippet: string;   // the status-line snippet's text (read from dist/core/statusline-snippet.sh, Task 7)
    appUnits: string;                                    // where the rpm puts the core's units: "/usr/lib/systemd/user"
    execPath: string;                                    // the app's binary, for the autostart entry
    imported?: { plasma: number; vscode: number };       // Task 13's count, said in the first message
  }
  export type StepResult = "done" | "already" | "skipped" | "unavailable" | "failed";
  export interface SetupReport { core: StepResult; statusLine: StepResult; relay: StepResult; live: StepResult; login: StepResult }
  export async function firstStart(deps: SetupDeps, again?: boolean): Promise<SetupReport | null>;  // null: not now (or done already, without again)
  export function autostartEntry(execPath: string): string;    // the .desktop text: Exec=<execPath> --hidden, X-GNOME-Autostart-enabled=true
  export async function setStartAtLogin(env: Readonly<NodeJS.ProcessEnv>, on: boolean, execPath: string): Promise<void>;
    // ${XDG_CONFIG_HOME:-~/.config}/autostart/org.wzaielamri.talpyden.app.desktop written (0644) or removed
  ```
- **The steps.** They mirror `install.sh`, each asked as it asks, and each undoable.
  0. **Once:** `state` key `app.setUp` (the version). `again` runs it whatever it says (the command Set Up Talpy Den Again…, Task 12).
  1. **First message** (modal): "Set up Talpy Den", with what follows listed in its detail, and the import's count when there was one. Buttons Set Up… / Not Now. Not Now changes nothing and leaves `app.setUp` unset, so it asks at the next start.
  2. **The core service.** Look at `systemctl --user show -p FragmentPath -p UnitFileState -p ActiveState talpy-den-core.socket`:
     - the app's own unit (under `appUnits`):
       - enabled and `ActiveState` not `failed` → `already`. When the start limit hits, the socket fails and stops listening (fix wave I3), and "enabled → already" would hide a dead core: on `failed`, run `systemctl --user reset-failed talpy-den-core.socket talpy-den-core.service` and `start` the socket (the command docs/install.md gets in the fix wave) → `done`;
       - else `systemctl --user enable --now talpy-den-core.socket` → `done`. Not asked: it is the app's own service, and the first message names it.
     - a unit from `install.sh` under `${XDG_CONFIG_HOME:-~/.config}/systemd/user`: asks "Use the app's core in place of the one install.sh installed?" On yes, it removes that one as `install.sh --uninstall --core` does: `disable --now` both units, delete the units and `${XDG_DATA_HOME:-~/.local/share}/talpy-den/core`, `daemon-reload`. Then `enable --now` the app's. On no → `skipped`.
     - no unit at all (the app run from a checkout) → `unavailable`, and the session stays in-process.
     - no `systemctl` → `unavailable`.
     
     After `done`, the app reconnects (`keepSession` tries again).
  3. **Plan usage bars:** `setUpUsageBars(host, snippet, settings)`. It shows the changes, asks, and backs up.
  4. **Answer permission prompts from Talpy Den:**
     - `python -I <codeDir>/pane.py --relay status`; on → `already`, after running `--relay on` again, as `install.sh` does ("its copy brought up to date").
     - Else ask with `install.sh`'s words; on yes, `--relay on`.
  5. **Live mode:** the same with `--live` (when on, `live on` runs again and it still reports `already`).
  6. **Start at login:** asks (Yes is the first button). On yes, `setStartAtLogin(env, true, execPath)` and the setting `startAtLogin` true (its default is false, so the setting always tells whether the entry is there). On already (the entry there and the setting on): `already`, its entry written again, not asked. Run from a checkout (`electron .`), `execPath` isn't the app, so this step is `unavailable` there.
  7. **Last message:** what was done, and how to undo each:
     - Remove the Plan Usage Status-Line Snippet;
     - the commands Answer Permission Prompts… and Live Mode…;
     - the setting Start at login;
     - `systemctl --user disable --now talpy-den-core.socket`.
- **The `startAtLogin` setting:** the app follows it with `setStartAtLogin` when it changes (`settings.onDidChange`).
- **`install.sh --core`:** when `${TALPY_DEN_SYSTEM_UNITS:-/usr/lib/systemd/user}/talpy-den-core.service` exists and names `ELECTRON_RUN_AS_NODE` (the app's), it says "Talpy Den's app carries the core (its package installed it); nothing installed", and exits 0. A plain install never upgrades a user core then.

- [ ] **Step 1: Write the failing tests.**
  - `firstStart.test.ts` (FakeHost answering in turn; stub `systemctl` answering `show` from the test's files and logging the rest; temp profiles; the test environment):
    - `the app's core socket is enabled and started`;
    - `a socket in ActiveState failed is reset and started again, not reported already`;
    - `a core install.sh installed is replaced only on yes, as install.sh --uninstall --core removes it`;
    - `the status line's change is shown before it's made, and nothing changes on no`;
    - `the hooks are asked as install.sh asks, skipped when already on`;
    - `start at login writes the autostart entry, and the setting off removes it`;
    - `Not Now changes nothing and asks again next time`;
    - `it runs once; again runs it again`;
    - `no systemctl: the core step says so and the rest goes on`.
  - `tests/test_install.py`: `test_core_leaves_the_apps_core_alone` (`TALPY_DEN_SYSTEM_UNITS` a temp folder holding the app's unit; nothing installed, exit 0, the message).
- [ ] **Step 2: Run** core and Python. Expected: fail.
- [ ] **Step 3: Implement**, and wire it in `main.ts`: once the dashboard has shown for the first time, `firstStart` runs. After `core: "done"`, the session tries to connect again.
- [ ] **Step 4: Run** the four checks. Expected: green.
- [ ] **Step 5: Commit:** "The app's first start: its core, the usage bars, the hooks and the login, each asked, each undoable".

### Task 11: The settings page

**Model:** judgment.

**Files:**
- Create: `vscode/webview/components/SettingsPage.tsx`, `vscode/webview/util/settingsPage.ts`, `vscode/test/settingsPage.test.ts`.
- Modify:
  - `vscode/webview/main.tsx`: the page shows on `appShow settings`, and its values follow `appSettings`;
  - `core/src/app/appHost.ts`: `appSettings` sent to every app page when one opens and after every change;
  - `app/test/smoke.test.ts`.

**Interfaces:**
- Consumes: `SettingSpec`, `problemWith` (Task 2); `AppHostMessage` `appSettings`/`appShow`; `AppPageMessage` `appSetting` (Task 4).
- Produces:
  ```ts
  // vscode/webview/util/settingsPage.ts (pure)
  export interface SettingRow { spec: SettingSpec; value: unknown; set: boolean; problem?: string }
  export function settingSections(settings: readonly SettingSpec[], values: Record<string, unknown>, set: readonly string[], shell: "vscode" | "app"): { title: string; rows: SettingRow[] }[];
  export function fieldValue(spec: SettingSpec, text: string): { value?: unknown; problem?: string };   // a number field's or a list's text
  export function matches(row: SettingRow, query: string): boolean;   // title, description or key, any word
  ```
- **The page:**
  - Sections in the schema's order. Only settings whose `clients` include the shell show.
  - Each row has its title, description, a control by type, and Reset (to the default) when set:
    - boolean: a checkbox;
    - an enum: a select with `enumLabels`;
    - a number: a field with its bounds;
    - a string: a field;
    - an array: a text area, one item a line.
  - A search box on top. A "Back" link returns to the dashboard.
  - Edits apply at once: `appSetting` → `AppHost` → the file → the session sees the change (as VS Code's settings editor).
  - A refused value shows its problem under the row, and the file is unchanged.
  - `appShow settings` with `key: "talpyDen.<k>"` scrolls to that row and highlights it (the dashboard's links to one setting).
  - A broken file: a banner says why ("settings.json can't be read: … Talpy Den uses the defaults and changes nothing until it's fixed"), and every control is disabled.
- VS Code's page never gets `appSettings` (its gear opens VS Code's Settings, as today). The app's gear already posts `openSettings` (`Header.tsx`), which goes through `DashboardPages` and `host.openSettings(settingsQuery)` to `AppHost.openSettings`, then `showDashboard({what: "settings"})`: no `Header.tsx` edit. Its tooltip "in VS Code's Settings editor" is a word for Task 6.

- [ ] **Step 1: Write the failing tests.**
  - `settingsPage.test.ts`:
    - `sections follow the schema's order, with the shell's settings only`;
    - `a number outside its range is refused with why`;
    - `a list is one item a line, blank lines dropped`;
    - `search finds by title, description or key`;
    - `a row set to its default shows as set, with Reset`.
  - `smoke.test.ts`:
    - `the gear opens the settings; a change is in settings.json and the dashboard follows it` (`showTokens` off → `settings.json` has `"showTokens": false`, and the next `state` has `settings.showTokens` false);
    - `a broken settings file: the page says so and changes nothing` (the file written as `{`, the banner shows, a click changes nothing, the file is still `{`).
- [ ] **Step 2: Run** VS Code and the app. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the four checks. Expected: green.
- [ ] **Step 5: Commit:** "The app's settings page, in the shared UI, on the core's settings file".

### Task 12: The command menu, the app's toolbar and its log

**Model:** judgment (the menu's UI); the table is mechanical.

**Files:**
- Create:
  - `core/src/app/commands.ts`, `core/test/commands.test.ts`;
  - `vscode/webview/components/CommandMenu.tsx`, `vscode/webview/components/AppToolbar.tsx`, `vscode/webview/components/LogPanel.tsx`;
  - `vscode/webview/util/commandMenu.ts`, `vscode/test/commandMenu.test.ts`.
- Modify:
  - `vscode/webview/main.tsx`, `vscode/webview/chat.tsx`: Ctrl+Shift+P and Ctrl+, in the app (`CommandMenu` takes `post` as a prop);
  - `CHAT_KEYS` is in `core/src/shared/pane.ts` since Task 8, which moved it;
  - `vscode/src/extension.ts`: registers its session commands from `SESSION_COMMANDS` (behaviour unchanged);
  - `vscode/webview/components/Header.tsx`: the toolbar in the app;
  - `core/src/app/appHost.ts`: `appCommands` follows the window's context and settings; `appShow log` and `appLog`;
  - `app/src/main/main.ts`: `host.runCommand`; Quit; Show Log;
  - `app/test/smoke.test.ts`.

**Interfaces:**
- Consumes: `SessionCall` (session.ts); `WindowView.context` (through `AppShell.view`, Task 4, from Task 9's `AppTray.view`); `HostSettings`; `setUpUsageBars` (Task 5); `firstStart` (Task 10); `AppShell.logLines`/`onDidLog` (Task 4, from Task 7's `Log`).
- Produces:
  ```ts
  // core/src/app/commands.ts
  export type AppAction = "openSettings" | "showLog" | "setUpUsageBars" | "removeUsageBars" | "openUsagePage" | "playfulOn" | "playfulOff"
                        | "setUpAgain" | "showDashboard" | "quit";
  export interface AppCommand {
    id: string;                          // VS Code's command id where VS Code has it ("talpyDen.findChat"); the app's own: "talpyDen.app.<name>"
    title: string; category: "Talpy Den" | "Talpy Chat";   // VS Code's, word for word
    run: SessionCall | { app: AppAction };
    when?: string;                       // VS Code's when clause, as package.json's commandPalette and view/title have it
    toolbar?: number;                    // its place in the dashboard's toolbar (VS Code's view/title "navigation@n")
    menu?: string;                       // its group in the toolbar's … menu (VS Code's view/title "1_view@n" and the like)
  }
  export const SESSION_COMMANDS: Record<string, SessionCall>;   // VS Code command id → its session call; extension.ts registers from it
  export const APP_COMMANDS: readonly AppCommand[];
  export const VSCODE_ONLY: Readonly<Record<string, string>>;   // VS Code command id → why the app hasn't it
  export function when(clause: string, context: Record<string, unknown>, settings: HostSettings): boolean;
    // the subset VS Code's clauses here use: a key, !key, config.talpyDen.<k>, &&, ||, == 'v'
  export function shownCommands(context: Record<string, unknown>, settings: HostSettings, chatInFront: boolean): AppCommand[];
  // vscode/webview/util/commandMenu.ts (pure)
  export function rankCommands(items: readonly { title: string; category: string }[], query: string): number[];   // each word in title or category; title start first
  ```
- **The table:**
  - Every command of `vscode/package.json` that its palette shows maps to:
    - its `SessionCall`, as `extension.ts` maps it; or
    - an `AppAction`: Open Settings, Show Log, Set Up and Remove Usage Bars, Open Usage Page, Playful On and Off.
  - `talpyDen.chat.*` → `{call: "chatKey", key}` (`CHAT_KEYS`'s ids). `CHAT_KEYS` comes from `core/src/shared/pane.ts` (Task 8 moved it). No matching test needed. Shown only with a chat window in front.
  - `when` is VS Code's clause without its `view == talpyDen.view &&` part (a VS Code view key); Talpy Chat's commands have none (`chatInFront` decides, since `activeWebviewPanelId == 'talpyDen.chat' || view.talpyDen.chatView.visible` isn't in the subset nor meaningful in the app).
  - The app's own: Set Up Talpy Den Again… (`setUpAgain`), Show Talpy Den (`showDashboard`), Quit Talpy Den (`quit`).
  - `VSCODE_ONLY`, with why:
    - `talpyDen.openInEditor`: "the app's dashboard is a window of its own";
    - `talpyDen.sendPlanFeedback`, `talpyDen.planComment.add`, `talpyDen.planComment.delete`: "plan comments stay VS Code's (spec)".
- **The menu:**
  - It opens on Ctrl+Shift+P in any app window, and from the toolbar's ….
  - It lists `shownCommands`, as "Category: Title" (VS Code's way), ranked by `rankCommands`.
  - Enter runs the command (`appCommand`); Escape closes it.
- **The toolbar** (the dashboard's header in the app): VS Code's view/title navigation buttons, in their order (Find a Chat, SSH hosts, Refresh, Settings), then … with the `menu` groups (VS Code's `1_view`, `2_usage`, `3_accounts`), each shown by its `when`.
- **The log:** Show Log opens the dashboard's log panel. It gets `appLog` with `AppShell.logLines()`, then each new line (`onDidLog`).

- [ ] **Step 1: Write the failing tests.**
  - `commands.test.ts`:
    - `every command VS Code's palette shows is in the app, with its title and category, or in VSCODE_ONLY with why` (reads `vscode/package.json`);
    - `package.json's palette matches SESSION_COMMANDS, APP_COMMANDS and VSCODE_ONLY` (`extension.ts` registers its session commands from `SESSION_COMMANDS`; alternatively, activate the extension on the stub and record `session.run` per command);
    - `every APP_COMMANDS when parses with when()'s subset`;
    - `when follows the context keys and settings as VS Code's menus do` (`talpyDen.needsYou`, `talpyDen.hidden.chats`, `config.talpyDen.showPet && config.talpyDen.playfulTalpy`, `!config…`);
    - `the toolbar has VS Code's view title buttons in their order`;
    - `Talpy Chat's commands show only with a chat window in front`.
  - `commandMenu.test.ts`:
    - `ranks by the words typed, in the title or the category`;
    - `a title that starts with what's typed comes first`.
  - `smoke.test.ts`:
    - `Ctrl+Shift+P opens the menu; Toggle Demo Data turns the demo on and says so in a toast`;
    - `Show Log shows the session's lines`;
    - `Quit Talpy Den ends the app and the core's session` (the core's `sessions` drops to 0, read through the activator's log).
- [ ] **Step 2: Run** core, VS Code and the app. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the four checks. Expected: green.
- [ ] **Step 5: Commit:** "The app: a command menu with VS Code's commands, the view's toolbar, and its log".

### Task 13: The one-time import

**Model:** mechanical.

**Files:**
- Create: `core/src/app/importSettings.ts`, `core/test/importSettings.test.ts`.
- Modify: `app/src/main/main.ts` (before the session starts, so it reads what was imported), `core/src/app/firstStart.ts` (the count in the first message, already a `SetupDeps` field).

**Interfaces:**
- Consumes: `PLASMA_KEYS`, `specOf`, `problemWith` (Task 2); `SettingsFile`, `StateFile`.
- Produces:
  ```ts
  // core/src/app/importSettings.ts
  export function plasmaFile(env: Readonly<NodeJS.ProcessEnv>): string;  // the widget's shared settings: $XDG_STATE_HOME/talpy-den/settings.json, else ~/.local/state/talpy-den/settings.json (talpy_den.py state_dir)
  export function vscodeFiles(env: Readonly<NodeJS.ProcessEnv>): string[];  // $XDG_CONFIG_HOME/{Code,Code - Insiders,Code - OSS,VSCodium}/User/settings.json
  export function stripJsonc(text: string): string;   // comments and trailing commas out, strings untouched
  export interface Imported { plasma: number; vscode: number; keys: string[] }
  export function importOnce(o: { settings: SettingsFile; state: StateFile; env: Readonly<NodeJS.ProcessEnv>; log: (m: string) => void }): Imported;
  ```
- **The import:**
  - **Sources:**
    - The widget's shared settings file: `{at, by, values}`, JSON-typed, which every Plasma copy writes (`talpy_den.py` `save_shared_settings`). It is easier and more exact than `plasma-org.kde.plasma.desktop-appletsrc`, which holds only the values changed from the defaults, as text.
    - Then VS Code's user `settings.json`, the first of `vscodeFiles` that has a `talpyDen.` key.
  - **Per key, once:** `state` key `app.imported` lists the keys already imported, so a key the schema gains later (3b's phone settings) is imported then. A key the app has since been given a value for is never overwritten.
  - **Precedence:** Plasma's value where it differs from main.xml's default; else VS Code's where its settings.json sets the key; else Plasma's (Q5's default). (The widget's shared file holds every shared key, defaults included.)
  - **Mapping:** through `PLASMA_KEYS`: renames, conversions, the state keys. `later` and `not` are skipped, the first noted for 3b. VS Code's keys drop their `talpyDen.` prefix.
  - **Validity:** a value `problemWith` refuses is skipped, and the log names the key, never the value.
  - **Files:** nothing it reads is ever written.
  - **Result:** the counts go to the app's log and into first start's first message.

- [ ] **Step 1: Write the failing tests** (temp `XDG_STATE_HOME`, `XDG_CONFIG_HOME`):
  - `Plasma's values come over under the app's names` (every conversion: `paneTextPercent` 120 → `chatTextScale` 1.2; `paneFont` `desktop` → `chatFont` `ui`; `openChatsIn` `vscode` → `reopenIn` `claudeCode`; `sshHosts` comma-separated text → an array; `playful` → `playfulTalpy`);
  - `the side questions' model and the games' bests go to the app's state`;
  - `VS Code's settings.json with comments and trailing commas is read`;
  - `Plasma's wins where both set a key and its value isn't main.xml's default`;
  - `a key Plasma left at its default takes VS Code's value`;
  - `each key is imported once: a key added later is imported then, one set since isn't touched`;
  - `a value the schema refuses is skipped, and the log has its key only`;
  - `no source: nothing, no error`;
  - `the files read are never written` (their mtimes and contents are unchanged).
- [ ] **Step 2: Run** `cd core && npm test`. Expected: fail.
- [ ] **Step 3: Implement**, and call it in `main.ts` before `startAppSession`.
- [ ] **Step 4: Run** the four checks. Expected: green.
- [ ] **Step 5: Commit:** "The app takes the Plasma widget's settings, and VS Code's where Plasma has none, once per setting".

### Task 14: The rpm

**Model:** mechanical, but Step 4 (the units' paths in the built rpm) is judgment.

**Files:**
- Create:
  - `app/electron-builder.yml`;
  - `app/test/rpm.test.ts`.
  - The units are generated, not committed: `app/esbuild.mjs --production` writes `app/build/systemd/` from `core/systemd/` (below), so a second copy can't drift.
  - The icon: `app/esbuild.mjs --production` copies `vscode/media/icon.png` (256×256) to `app/build/icons/256x256.png`, so it isn't committed twice. electron-builder installs it under `hicolor/256x256/apps`, and desktops scale it.
- Modify:
  - `app/esbuild.mjs`: `--production` also writes the units and copies the icon;
  - `app/package.json`: `electron-builder` `26.18.0`, the script `"rpm": "node esbuild.mjs --production && electron-builder --linux rpm"`;
  - `tests/test_release.py`: `app/package.json`'s version is the shared one;
  - `docs/development.md`: Releases names `app/package.json`, and the rpm's build, with `rpm-build` among its prerequisites (electron-builder 26 fetches `fpm` and Electron's zip at build time and needs `rpm-build` installed);
  - `.gitignore`: `app/build/icons`, `app/build/systemd` (Task 7 already ignores `app/release`).

**Interfaces:**
- Consumes: `app/dist` (Task 7's build, `--production` minified, no source maps).
- Produces:
  - `app/release/talpy-den-<version>.x86_64.rpm`, installing:
    - `/opt/talpy-den/` (the app; `resources/app.asar`, `resources/core/` unpacked);
    - `/usr/bin/talpy-den` (made by electron-builder's after-install script, so `rpm -qlp` won't list it: the built-rpm test reads `rpm -qp --scripts` for it);
    - `/usr/share/applications/org.wzaielamri.talpyden.app.desktop` (electron-builder names the desktop file and icon after the executable, `talpy-den.desktop` and `talpy-den.png`, unless `desktopName` in `app/package.json` says otherwise: Task 7 sets it, and Step 4 checks the names);
    - the icons under `/usr/share/icons/hicolor`;
    - `/usr/lib/systemd/user/talpy-den-core.{socket,service}`.
  - The units: `app/esbuild.mjs --production` writes `build/systemd/` from `core/systemd/`: the socket unit as is; the service with `@NODE@` → `/opt/talpy-den/talpy-den`, `@CORE@` → `/opt/talpy-den/resources/core` (whatever quoting release 2's template has after B9), and `Environment=ELECTRON_RUN_AS_NODE=1` added under `[Service]`. Nothing else differs from release 2's (`build/systemd` is git-ignored): it carries `StartLimitIntervalSec=60`, `StartLimitBurst=5` in `[Unit]` and `RestartSec=1`, `RestartPreventExitStatus=78`, `KillMode=process` (so a restart doesn't cut VS Code's SSH terminals) in `[Service]`.
- **`electron-builder.yml`:**
  - `appId: org.wzaielamri.talpyden.app`, `productName: talpy-den`;
  - `files: [dist/**, package.json, "!dist/core/**"]`;
  - `extraResources: [{from: dist/core, to: core}]` (the core runs from plain files, never from the asar, since `ELECTRON_RUN_AS_NODE` reads them with Node);
  - `linux`: `executableName: talpy-den`, `category: Utility`, `icon: build/icons`, `desktop` (check 26.x's `linux.desktop` schema; `desktop.entry` since 25) with `Name=Talpy Den`, `StartupWMClass=talpy-den`, `Comment` from `vscode/package.json`'s description;
  - `rpm`:
    - `depends: [python3, glib2, systemd, gtk3, libnotify, nss, libXScrnSaver, libXtst, xdg-utils, at-spi2-core, libuuid]` (listing electron-builder's own defaults too, since `depends` replaces them);
    - `fpm: ["build/systemd/talpy-den-core.socket=/usr/lib/systemd/user/talpy-den-core.socket", "build/systemd/talpy-den-core.service=/usr/lib/systemd/user/talpy-den-core.service"]`;
  - no `publish`.
  - Electron's `RunAsNode` fuse stays on (the core needs it).
- **Next to the old widget:** the rpm has nothing under `/usr/share/plasma`, `/usr/share/gnome-shell` or anyone's home. The widget, `install.sh` and VS Code's extension keep their own files. `install.sh --core` leaves the app's core alone (Task 10).
- **My call, electron-builder over a plain rpm spec:** it is the spec's call. One configuration later gives the deb, exe and dmg. The cost: it fetches its `fpm` at build time, and it installs under `/opt`. A plain spec would be Fedora-native (`%systemd_user_post`, `/usr/lib`) but a second packaging path for the deb.

- [ ] **Step 1: Write the failing tests.**
  - `rpm.test.ts`, on the files, with no build:
    - `the core's service runs the app's Electron as Node on the app's core` (`ExecStart`'s two paths are `/opt/<productName>/<executableName>` and `/opt/<productName>/resources/core/talpy-den-core.js`, read from `electron-builder.yml`);
    - `the units are release 2's but for ExecStart's paths and the Environment line` (line by line against `core/systemd/`, after `node esbuild.mjs --production`);
    - `the units pass systemd-analyze verify` (temp copies whose `ExecStart` names a real file; skipped where `systemd-analyze` can't run).
  - `rpm.test.ts`, on a built rpm (skipped unless `TALPY_DEN_RPM` names one):
    - `the rpm carries the app, the core and its units, and nothing of the widget` (`rpm -qlp`; `/opt/talpy-den/resources/core/statusline-snippet.sh` is in it);
    - `it needs python3, glib2 and systemd` (`rpm -qp --requires`);
    - `its version is the shared one`.
  - `tests/test_release.py`: `test_app_version_is_the_shared_version`.
- [ ] **Step 2: Run.** Expected: fail.
- [ ] **Step 3: Implement**, then `cd app && npm run rpm`.
- [ ] **Step 4: Check the built rpm** with `TALPY_DEN_RPM=release/talpy-den-<v>.x86_64.rpm npm test`, and `rpm -qlp` by eye.
  - `ExecStart`'s paths must be in the list. If electron-builder installs elsewhere, fix the units, not the test.
  - Install it in a throwaway Fedora container (`podman run --rm -v …:/r fedora:latest dnf install -y /r/…rpm`) and run `ELECTRON_RUN_AS_NODE=1 /opt/talpy-den/talpy-den /opt/talpy-den/resources/core/talpy-den-core.js`. It must print release 2's "runs under systemd socket activation" line and exit with the code `core/src/service/main.ts` gives a start outside systemd (78 after release 2's fix wave). `HOW_TO_START` says `node talpy-den-core.js`; for the rpm that's `ELECTRON_RUN_AS_NODE=1 /opt/talpy-den/talpy-den …`: note it in `docs/development.md`, not in the core.
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Commit:** "The app as an rpm, its core run by its own Electron, installed next to the Plasma widget".

### Task 15: End to end, the budgets, docs, the owner's check

**Model:** judgment for Steps 1–3; Step 4 is mechanical.

**Runs after Tasks 16–23** (`2026-11-24-talpy-den-app-release-3-chat-area.md`). Read that plan's section "For 3a's Task 15" first: it lists the scenarios, the variable and the owner's checks this task adds.

**Files:**
- Modify:
  - `app/test/smoke.test.ts`: the whole scenario, as `end to end`;
  - `docs/development.md`: the app (build, run, test, the rpm, `TALPY_DEN_APP_OFFSCREEN`, `TALPY_DEN_CORE=off`, `TALPY_DEN_BUDGETS=1` for the chat area's numbers, and that the rpm's core is started with `ELECTRON_RUN_AS_NODE=1 /opt/talpy-den/talpy-den …`, where the core's own hint says `node talpy-den-core.js`);
  - `vscode/CHANGELOG.md` and `CHANGELOG.md`:
    - the shared UI's dialogs, settings page and command menu, which VS Code's own pages never draw;
    - and what VS Code's view does get (the chat-area plan's Tasks 16–18): the ⋯ chat menu with the row's one button, a chat's colour and the colour filter, Rename, Move to another account, and Notify me.
    - The app isn't released before release 4, so no user-facing entry for it.
  - this plan's notes (the numbers).

- [ ] **Step 1: Write the end-to-end test.** `end to end` in `smoke.test.ts`:
  - **Setup:** `HOME` made by `tools/bench/fake_chats.py` (one account, three made-up chats); the core under `activate.py`; stub `gdbus` (lock, notifications) and `systemctl`.
  - **Scenario:**
    1. The app starts with `--hidden`: no window shown; the tray made; the core has one session.
    2. Show Talpy Den from the tray menu (the item's `click`, driven through `talpyDenTest`; Playwright can't click a native menu): the dashboard draws the three chats.
    3. First start's first message: Not Now.
    4. Ctrl+Shift+P, Find a Chat…, type "Bench", Escape.
    5. Click the short chat: its Talpy Chat window opens with its conversation.
    6. Send "hello" from its box: the stub `claude`'s refusal comes back as the chat's result line (nothing reaches the real Claude).
    7. Settings: `notifyDone` off; `settings.json` has it.
    8. With no window focused, a made-up chat turns waiting: the stub `gdbus` logs a `Notify` with Allow once and Deny. Its `ActionInvoked` for Deny reaches `pane.py`'s answer, read from the stub `claude`'s or the hook's request file (`pane.py` is real, so there is no stub backend log).
    9. Hide the dashboard, then lock: no paints.
    10. Quit: the app's process is gone, and the core's session closed.
  - Every step asserts what the owner would see, not internals, where the page shows it.
- [ ] **Step 2: Run** it, and fix what fails where it fails. A difference from VS Code's behaviour is a bug of this release; add a test in the owning task's suite that pins it.
- [ ] **Step 3: Measure on the owner's laptop** (with the owner's go-ahead: it runs the app on the owner's session; use a temp `HOME` made by `fake_chats.py` unless the owner says otherwise). Per-thread CPU from `/proc` over 120 s, KWin's repaint count, PSS. Measure:
  - the app idle in the tray;
  - the dashboard with the pets moving (at `BEAT_MS` 30: Q7);
  - an idle chat window; a chat window while a tool runs (repaints a second, at most 32);
  - opening a chat with ten chat windows open (at most ~150 ms);
  - the dashboard and one chat window's memory (under ~400 MB);
  - the core with the app connected (under 1% and ~150 MB), and with a VS Code window connected too (the 1 s shared status answer is keyed on request and environment, so the two check twice, as Q3 says);
  - the chat area: the chat-area plan's Task 22 scenarios, with a `HOME` made by `fake_chats.py --extra 10` (ten tiles idle, alone and beside the dashboard; a chat opened into a tile and into a window with ten tiles open; a frame, a sash and a long chat dragged and scrolled; typing in a tile). `app/test/budgets.test.ts` runs them offscreen under `TALPY_DEN_BUDGETS=1`; here they are measured on the laptop's display, with KWin's repaints, against that task's targets.
  
  Write every number in this plan's notes, and the chat area's in the chat-area plan's notes too.
- [ ] **Step 4: Docs and changelogs** as listed.
- [ ] **Step 5: Run** the four checks, `npm run package` in `vscode/`, and `npm run rpm` in `app/`. Expected: green, the vsix and the rpm built.
- [ ] **Step 6: Commit:** "App release 3a: Talpy Den as an app, end to end" (the final test counts in the body).
- [ ] **Step 7: The owner's check.** This waits for the owner's go-ahead, as releases 1 and 2's did: it installs into the owner's system.
  - `sudo dnf install ./app/release/talpy-den-<v>.x86_64.rpm`, then Talpy Den from the menu.
  - First start: the import's count, the core enabled, the status line's change shown and applied, the hooks as before, Start at login.
  - The dashboard shows the chats and usage. A chat opens in its own window, and a reply goes through.
  - A waiting chat notifies once, on the desktop when you're elsewhere and in the window when you're in it. Allow and Deny work.
  - The settings page changes take effect; the command menu runs Live Mode… and Find a Chat….
  - The old widget keeps working next to it (both notify: Q2).
  - `talpy-den` again brings the window up; the tray's Quit ends it.
  - Log out and in: the app is in the tray.
  - The chat area, colours and the menu (the chat-area plan's "For 3a's Task 15" has the list):
    - drag three chats into the area, split, move, maximize, show one as a card;
    - colour two chats and filter by colour;
    - turn Notify me off on one: the app and VS Code (of this build) say nothing of it, while the old widget still does (Q16);
    - rename one.
  - Anything different from the widget or VS Code is a bug of this release, unless it is listed as 3b or in either plan's Differences.

---

## Differences from VS Code (listed as made)

Each difference between the app and VS Code's extension, as its task made it: the task, the difference, and the reason the platform forces it (Global Constraints). Task 15's side-by-side check holds the app to this list and to `2026-11-24-talpy-den-app-release-3-chat-area.md`'s Differences. Details are in each task's report.

- Task 3: the modal message is VS Code's "custom" dialog look, drawn by the page (VS Code on Linux may use the system's): the page draws the dialogs; the app has no VS Code.
- Task 3: icons are the pages' line icons (`icons.tsx`), not the codicon font; six codicons with no shape are left out, and the error icon is a circle with "!": the pages load nothing from outside.
- Task 3: a status message and `where: "window"` progress are a strip at the page's bottom left, in the status bar's colours: the page has no VS Code status bar.
- Task 3: the spinner turns in 15 steps per 1.5 s, the progress bars step 10 times a second on the beat, and nothing slides or fades in or out: the performance rule (one beat, stepped effects).
- Task 3: info and warning toasts with actions stay until answered or closed (VS Code moves them into its notification centre); a toast's time counts while the page is visible: the app has no notification centre (the coordinator's ruling).
- Task 3: no notification centre, and no "configure notifications" gear on toasts: neither exists in the app.
- Task 3: the quick input sits at the very top of the page: the page has no VS Code title bar.
- Task 3: on a narrow page the quick input is at least `min(100vw − 16px, 360px)` wide and the modal at least `min(450px, 90vw)` (VS Code 1.147's 440 px and its padding and border, which in a narrower window run past it), its buttons wrapping below 560 px: a page can be as narrow as a side bar.
- Task 3: the quick input's list has Chromium's thin scrollbar in its right 6 px, always there while the list scrolls (VS Code 1.147's is an overlay slider over its rows, shown as you scroll or point at it); the rows are VS Code's 588 px either way: a page's scrollbar can't lie over its rows, and its `::-webkit-scrollbar` sizes don't reach Electron 45's (fix round 1 of Task 15).
- Task 3: an input's value is validated as each value is typed (VS Code waits 100 ms): the core drops stale answers.
- Task 3: Escape on a modal dialog acts on keydown (VS Code's on keyup): no one can tell.
- Task 3: a modal message over an open pick leaves the pick under the dim, and the keyboard returns to it: the core runs its flows one after another, so keeping the pick loses nothing.
- Task 4: a toast with no window of the app focused is a desktop notification (summary the chat's title, the buttons its actions, in order and words; gone after the toast's time, a sticky one stays): the app lives in the tray, where a toast would go unseen.
- Task 4 (the final review's fix wave): an expired desktop notification's buttons keep answering from the desktop's history while the app runs, for the last 50 that expired (an older one answers nothing; so does any one after 10 minutes while the notification server has never been heard sending its signals to every listener); VS Code's notification centre keeps every toast's buttons working: the app keeps answers open for what the desktop's history holds, which it can't see, so it bounds them.
- Task 4: no notification server: the toast waits in the dashboard, not brought up: there's nowhere else to show it.
- Task 4: a pick, input or modal message with no window of the app focused brings up the dashboard: the app may have no window open.
- Task 4: a status message with no window of the app focused is only logged, and progress shows nothing: the app has no status bar always in view.
- Task 4: away is the screen locked (`inUse` is "not locked"), not a window in use: the app sits in the tray, where window focus can't say you're there.
- Task 4: only http and https links open (VS Code's opener also takes `vscode:`, `file:` and `mailto:`): the links rule (Global Constraints).
- Task 4: Open Settings and Show View show the dashboard (its settings panel); Reload Window reloads nothing; no folders, no remote: the app has no settings editor, no Claude Code panel and no workspace. (Changed by Task 11: Open Settings shows the app's settings page in the dashboard's window; and by the chat-area plan's Task 19b: Show View shows the window in the view it has, see its Differences.)
- Task 4: the app's session takes the notification lead from an unfocused VS Code window (Ruling R3-P2): a toast in a VS Code window nobody looks at goes unseen.
- Task 5: a chat's terminal is a window of the desktop's terminal app (no "Claude: <name>" title, no icon): the app has no terminals of its own.
- Task 5: a terminal can't be found again, brought up or typed into; a chat in it is found by raising its window: the desktop's terminal isn't Talpy Den's (Konsole refuses typed text over D-Bus).
- Task 5: a second run after 10 s opens another terminal: the desktop's terminal gives no pid to check.
- Task 5: `private` and `chatOn` are ignored: the desktop keeps no terminal list, and the app has no window host.
- Task 5: plans, runs and memories open to read in the app `markdownApp` picks, and to edit in your editor: the app has no doc tab and no editor.
- Task 5: a chat's changes open in VS Code (its changes view, else a diff per file): the app has no diff view.
- Task 5: no plan comments, so Send Feedback sends only what changed in the file: the app has no plan review.
- Task 5: no Claude Code panel: it is VS Code's own extension.
- Task 5: Set Up Plan Usage Bars has no Show Changes: the app has no diff editor (yet).
- Task 6: "where you are" is "a terminal outside Talpy Den": the app isn't a VS Code window.
- Task 6: the Claude the account switch moves is "plain claude", with no "VS Code's Claude" tag: the app has no Claude Code panel.
- Task 6: the account switch has no "extension isn't installed" check and no reload offer; it runs `accounts.py --default`: there is no panel setting and no window to reload.
- Task 6: chats always open the desktop's way (`openIn` is VS Code's only): the app has no terminal of its own.
- Task 6: Reopen in a Claude Code panel means VS Code's panel through jump.py: the app has no panel of its own.
- Task 6: New Chat…'s Claude Code chat asks for a folder first: the app has no open folder.
- Task 6: an SSH host's plan or memory opens through `jump.py --remote-edit`: the app has no window connected to the host.
- Task 6: the scheduling prompt says "…as soon as Talpy Den runs again": in the app, Talpy Den starts it.
- Task 6: the page's words that name VS Code's own UI name the app's (its settings page, the system's apps, Plasma's keys); those that name a program the app hands to stay: the app has no Settings editor, no Explorer and no Keyboard Shortcuts editor.
- Task 7: the dashboard is a window of its own ("Talpy Den", 440×780 the first time, its place kept), not a side bar view: the platform has no VS Code side bar. (Changed by the chat-area plan's Task 19b: the window has three views, each keeping its own size; see its Differences.)
- Task 7: the theme follows the system's light or dark, as Dark Modern or Light Modern (never High Contrast): there's no VS Code theme to read; theme.css holds the palettes, VS Code's default webview stylesheet and the background VS Code paints behind a page. (Superseded by the chat-area plan's Task 23: the app follows the theme your VS Code uses, owner's answer to Q10; see its Differences.)
- Task 7: no menu bar and none of Electron's keys (reload, devtools, zoom): the security rules.
- Task 7: the page's state is kept in `app-state.json`, so it outlives the app's run: there's no VS Code webview state store.
- Task 7: the content security policy is the app's (`talpy:` only, `connect-src 'none'`, no nonce), not VS Code's: the security rules; nothing on the page shows it.
- Task 7: a link clicked on a page opens in the browser only when it's http or https (VS Code's webview also opens `mailto:` and `vscode:` links); a middle click opens nothing, as in VS Code: the links rule (Global Constraints).
- Task 7: closing the dashboard quits the app (from Task 8: the app quits with its last window, the dashboard's or a chat's; replaced by Task 9's line on closing: it hides while the desktop has a tray): there's no tray yet.
- Task 7: a chat clicked opens nowhere (the log says Talpy Chat windows come with the next step), until Task 8: there are no chat windows yet.
- Task 7: no Open in Editor Tab (`editorTab` is always false): the dashboard is its own window.
- Task 8: each chat opens in a window of its own ("<chat> — Talpy Chat", at the last chat window's size, 760×860 the first time, placed by the window manager), never an editor tab or the side bar's view, and never in another chat's place: the app has no editor area and no side bar.
- Task 8: the keys VS Code's `talpyDen.chat.*` commands bind are the chat page's own, on their default keys, and can't be changed: the app has no keybinding service and no Keyboard Shortcuts editor.
- Task 8: Ctrl+W closes the chat's window, and Ctrl+Tab brings up another chat window, the one in front before this one first (again within 1.5 s: on through the same list), Ctrl+Shift+Tab the other way (Plasma's keys and order; VS Code's Ctrl+W closes the editor tab and Ctrl+Tab goes through its editors); neither does anything, nor the window manager's close, while a modal message is open on the page, as in VS Code: the app's chats are windows, not tabs. (Changed by the chat-area plan's Task 19c: in the dashboard's window, Ctrl+W closes the tile with the keyboard and Ctrl+Tab goes through the tiles; see its Differences.)
- Task 8: the app's Quit closes a chat window with a modal message open on it (VS Code's modal holds its whole window): Quit is never held (the coordinator's ruling), so the app always ends from its tray or command.
- Task 8: Ctrl+= (or Ctrl++), Ctrl+- and Ctrl+0 change the chat's text size (Plasma's keys); in VS Code they zoom the whole window: the app has no window zoom (none of Electron's keys: the security rules).
- Task 8: the ? list in a chat window shows the app's keys: Plasma's (so Ctrl+= / Ctrl+- / Ctrl+0 for the text size where VS Code says Ctrl+wheel, and Ctrl+Tab and Ctrl+W, which VS Code's list leaves out) and the app's own Ctrl+Shift+P and Ctrl+, (they act from Task 12): those are the keys the app has. (Changed by the chat-area plan: Task 19b adds Ctrl+B, the area's key, to every chat window's ? list, and Task 19c words a tile's keys for a tile; see its Differences.)
- Task 8: a chat window counts as not visible while the screen is locked (its beat and blinking dot hold still; unlocked, it's as a tab shown again, with what happened meanwhile), where VS Code's tab counts as visible: the performance rule (nothing drawn while the screen is locked).
- Task 8: closing the dashboard leaves the chat windows open; the app quits with its last window (this replaces Task 7's line above; replaced in turn by Task 9's line on closing): there's no tray yet.
- Task 9: VS Code's status bar item is a tray icon: Talpy held still in the state's pose (the item's own glyph), in the panel's text colour for the system's light or dark theme, with no count, account or usage beside it and no warning or error colour: a panel's icon shows no text and no background of its own.
- Task 9: the item's hover is the icon's tooltip, in the hover's order and words as plain text, a line for each of its paragraphs: "Talpy Den" ("Talpy Den (demo data)"), the item's lines (the chats' summary; each account's usage, by name; a host not reachable), then the account Claude runs on (with two accounts or more); no bold title, no rule before the account, and no link to change the default account: a tooltip has no formatting and no link.
- Task 9: a click on the icon brings the dashboard up (VS Code's item opens the view), or hides it when it's shown and has the focus: the dashboard is a window that can be in the way, as Plasma's popup closes on a second click.
- Task 9: the icon has a menu (Linux's tray shows it on a right click): Open Talpy Den; Go to the Chat That Needs You, only while one does; New Chat… and Find a Chat…; Open Settings and Quit Talpy Den, each by VS Code's command's words where there's one and doing what it does (Open Settings: the app's, the dashboard with its settings; Task 11's page): VS Code's item has no menu, and an app in the tray needs a way to its commands and out. (Changed by the chat-area plan's Task 18b: the menu lists the chats that need you and those at work; see its Differences.)
- Task 9: while the desktop has a tray (a StatusNotifierItem host: Plasma's panel, GNOME's AppIndicator extension; the session bus asked as the dashboard is closed), closing the dashboard hides it, and closing every window quits nothing: the dashboard comes back from the icon (a click, or Open Talpy Den) or by starting the app again, and the app ends from the icon's Quit Talpy Den (the command menu's from Task 12), the session first. With no tray (GNOME without the extension, a desktop with only an XEmbed tray, or a bus that can't be asked), closing the dashboard closes it, as closing any window closes only that one (the chat windows stay; starting the app again brings the dashboard back), and the app quits when its last window closes, the session first, as before the tray (this replaces Task 7's and Task 8's lines on closing): the app lives in the tray, as Plasma's widget lives in the panel, and without one a hidden dashboard couldn't be brought back and nothing would quit the app.
- Task 9: the icon is made once the desktop has a tray, also one that comes after the app started (the app started before the panel), and stays as the panel restarts (Chromium registers it with the new watcher by itself; both checked on a private bus); a desktop with only an XEmbed tray gets no icon: Electron's fallback there, GTK's XEmbed icon, shows on no Wayland desktop and no GNOME since 3.26, and the app there quits with its last window.
- Task 10: the app's first start has no VS Code twin: it takes install.sh's steps in install.sh's order and with its words (the core, the status line, the permission hook, live mode; the status line's step is VS Code's Set Up Plan Usage Bars, word for word), and adds a first message ("Set up Talpy Den", Set Up… / Not Now, listing what follows and the settings the import brought over) and a last one ("Talpy Den is set up.", what each step did and how to undo it, or do it later): install.sh says these on its terminal, and the app has none. It runs once the dashboard has first shown (started hidden, once you first open it), once (the state's `app.setUp`; Not Now asks again at the next start).
- Task 10: install.sh's [y/N] questions are the app's modal messages with Yes and No (the modal's Cancel, or Escape, is No, install.sh's default); where install.sh says "Talpy Den's settings turn it off", the app names its commands, as VS Code has them (Answer Permission Prompts from Talpy Den…, Live Mode…): the app has these as commands, not settings. The last message's lines follow install.sh's ("Patched …", "Status line already up to date", "… (the hook is up to date)", "Skipped the permission hook: … can turn it on").
- Task 10: the permission hook and live mode are asked on any desktop (install.sh asks them only for Plasma): the app answers permission prompts and shows each step wherever it runs, as the Plasma widget does.
- Task 10: the core step builds and installs nothing (install.sh --core does): the app's core is its rpm's (its units in /usr/lib/systemd/user), turned on without a question, since the first message names it (`enable --now`; a socket the start limit failed is reset and started; "already" only while it listens). A core install.sh installed is replaced only on Yes, removed as `install.sh --uninstall --core` removes it, and the app then connects to the core again. `install.sh --core`, and a plain install's upgrade of a user core, install nothing where the app's package carries the core.
- Task 10: a step install.sh hasn't: "Start Talpy Den when you log in?" (Yes first; the installed app only, not `electron .` from a checkout), an autostart entry (`~/.config/autostart/org.wzaielamri.talpyden.app.desktop`, `Exec=… --hidden`) that the setting Start at login follows from then on (off by default, on with the first start's Yes: it says whether the entry is there; on already, not asked again): an app has to start itself, where the Plasma widget starts with the panel. Uninstalling the widget (`install.sh --uninstall`) keeps the status-line snippet and the hooks while the app is installed.
- Task 10: started with --hidden (the autostart entry's), the app shows no window only while the desktop has a tray (asked as it starts); with none, it shows the dashboard as a plain start does: an app with no window and no icon would run unseen.
- Task 11: Open Settings (the dashboard's gear, the tray's Open Settings, a link to one setting) shows the app's settings page in the dashboard's window, in the dashboard's place (its own scroll; the dashboard held as a hidden view meanwhile), where VS Code 1.147 opens its Settings editor as a modal over the window; it closes as that modal does (Escape wherever the keyboard is in it, its search box too, and a close button at its header's end, "Close (Escape)", VS Code's Close Modal Editor), and by a Back link beside its search box too: the app has no Settings editor, and the dashboard's window is narrow, so a modal over it would cover it anyway.
- Task 11: the page is VS Code's Settings editor narrowed to one scope, the user's file: no User | Workspace tabs, no "Modified in" scope notes, no @modified, @ext: or @id: filters, no table of contents (VS Code hides it in a window this narrow too), no "Edit in settings.json": the app has one settings file and no workspace or JSON editor.
- Task 11: a row's title is the schema's, in sentence case, after its section ("General: Show tokens"; VS Code makes "Show Tokens" from the key), and its description the schema's plain text (VS Code renders package.json's markdownDescription, a few words bold or as code; a choice's enumDescriptions show in its list): the schema keeps one plain text for every client (Task 2), which the descriptions' references to other settings follow.
- Task 11: a list setting (SSH hosts, Extra config dirs) is a text area, one item a line, blank lines dropped (VS Code's is a list with Add Item and an edit and a remove button on each item): the plan's choice for a page.
- Task 11: a choice is Chromium's drop-down (its list drawn by Chromium in the theme's colours), not VS Code's custom-drawn select list: a page has no VS Code select box.
- Task 11: the gear's menu (More Actions..., on the row's hover or focus) has only Reset Setting, greyed out unless the file sets the setting (VS Code's also copies the setting's id, JSON or URL, and syncs it or applies it to all profiles): a page's copy reaches the clipboard only for a tip's command (DashboardPages), and the app has no settings sync and no profiles.
- Task 11: the rows are gone through with Tab, not ↑ and ↓ (VS Code's settings tree moves its focused row with the arrows); the row the keyboard is in has VS Code's focused-row colours: a page's rows are its controls.
- Task 11: Open Settings on one setting (a dashboard link: talpyDen.<key>) puts its id in the search box as VS Code does, and also brings its row into view in the focused-row colours: the plan's (the link names that setting).
- Task 11: a settings.json that can't be read: a banner over the settings says why ("settings.json can't be read: … Talpy Den uses the defaults and changes nothing until it's fixed.") and every control is disabled, till the file is fixed (VS Code's editor stays editable and says it can't write the file when you change a setting): the app reads its settings from that file alone and never writes over one it can't read (Task 2). A value the host refuses (only when the file can't be written) says why under its row, in VS Code's validation box (VS Code: a notification).
- Task 12: the command menu is VS Code's command palette drawn by the page (DialogLayer's quick input: its look, keys and words), at the top of the window it's opened in, the dashboard's or a chat's, not over a whole VS Code window: the app has no workbench.
- Task 12: the menu's box holds no ">" (VS Code's quick open shows its commands under ">", and deleting it searches files); its placeholder is VS Code's for its commands, "Type the name of a command to run.": the app's menu has only commands.
- Task 12: it lists Talpy Den's commands and, in a chat window only, Talpy Chat's (VS Code: while a chat tab is in front or Talpy Chat's view shows), with the app's own three: Set Up Talpy Den Again…, Show Talpy Den and Quit Talpy Den. VS Code's palette lists VS Code's and every extension's too, and has a Configure Keybinding gear on each row, "commonly used", "Ask in Chat" and Clear Command History: the app has no other commands, no keybinding editor and no chat of VS Code's; it has to be set up again, brought up and quit from somewhere other than its tray.
- Task 12: "similar commands" (VS Code's TF-IDF, three characters typed or more) are scored among the app's commands alone (VS Code's among all of its), so a word they all share weighs little, and one that names it twice ("Set Up Talpy Den Again…") can show as similar: VS Code's algorithm, on the commands there are.
- Task 12: the key beside a command is the app's: Talpy Chat's in a chat window (its page takes them), Ctrl+, beside Open Settings (the app's key for it; VS Code's Ctrl+, opens VS Code's Settings editor, from a chat window too here: the dashboard with its settings, brought up), and none beside Go to the Chat That Needs You, Talpy Chat with the Chat That Needs You, Allow the Oldest Prompt and Deny the Oldest Prompt (VS Code's keys for them work in any of its windows): the app has no global keys yet (Plasma's, 3b).
- Task 12: the command history (recently used first, Remove from Recently Used, 50 at most) is the app's, in its state file, shared by its windows (VS Code's is its profile's storage): the app has no VS Code storage.
- Task 12: Ctrl+Shift+P does nothing while a modal box is open, or while the keyboard is in a pick or input box of the host's (VS Code's replaces a quick input with its palette): a box of the host's keeps its keys (DialogLayer, Task 3).
- Task 12: the toolbar (VS Code's view title buttons: Find a Chat…, Show Claude on SSH Hosts and Containers…, Refresh, Open Settings, by their icons, each its command's title as its tooltip and name, with the app's key for it after it as VS Code writes one, "Open Settings (Ctrl+,)", then More Actions...) is in a view title the page draws over the dashboard's header, as VS Code 1.147 draws its side bar's ("Talpy Den" and the actions, 32 px), always shown (VS Code's view title shows its actions on the view's hover or focus): the app's window has no VS Code view title of its own, and its toolbar is how a mouse reaches these commands. (Changed by the chat-area plan's Task 19b: Switch Dashboard and Chat Area comes first; see its Differences.)
- Task 12: the … menu (VS Code's view menu: its groups, a line between them, each command by its when) ends with Command Palette... (Ctrl+Shift+P), the words of VS Code's gear menu: the app has no gear menu, and a mouse needs a way to its command menu. It is drawn by the page in VS Code's menu colours, under the … and inside the window.
- Task 12: Show Log shows the app's log in the dashboard's place, under "Output" and its channel's name, Talpy Den, with a Back link (VS Code: its Output view in its panel, with a channel picker, a filter, Clear Output and a scroll lock); the date, time and level of each line are in the colours VS Code's log grammar gives them, the rest plain (VS Code also colours numbers, strings, ids and links); the last 2000 lines the app keeps in memory, then each new one: the app has no panel and no Output view, and its log stays in memory (the privacy rules).

## Release 3b: what only Plasma has, and the chat area (outline)

A plan of its own once 3a is done, in this file's shape. Its branch stacks on 3a's head. Each task leaves a working Talpy Den. The import (Task 13) brings each new setting over the first time the schema has it.

VS Code, connected, mirrors its `talpyDen.*` settings to `$XDG_CONFIG_HOME/talpy-den/settings.json` (spec, Settings): release 4, with VS Code loading the app's UI files. In 3a the app's process alone reads and writes that file.

1. **Phone notifications through KDE Connect** (`phoneWhileAway`, `phoneFinished`, `phoneDevice`; `jump.py --phone`, `--phone-devices`):
   - in the core's `Notifier`, with Plasma's texts and rules: sent only when the screen has been locked for `awayMinutes`; `phoneFinished` needs `phoneWhileAway`; a finished one only after `notifyDoneMinSeconds`;
   - the settings page's device list and Send a Test.
2. **Global shortcuts and keyboard answers:**
   - "the chat that needs you" (`shortcutGoesToChat`, `shortcutTalpyChat`; pressed again within 30 s, the next one), through Electron's `globalShortcut` with the GlobalShortcuts portal on Wayland (KDE 6, GNOME 48+);
   - the keyboard answers' toggle (`pane.py --shortcuts status|on|off`, Meta+Alt+Y/N through KGlobalAccel) on the settings page.
3. **Plasma's touches on desktop notifications:** the pet pose icons (`package/contents/pets/notify-*.svg` when `showPet`), KDE's inline reply (`x-kde-reply-placeholder-text` and `NotificationReplied`), one notification per chat replaced by the next, and a waiting one closed once answered.
4. **Talpy Chat's own font and window placement:**
   - `paneTerminalFont` from `pane.py --terminal-font`, and `chatFont` `terminal` and `ui` meaning Plasma's;
   - windows placed as Plasma places them (`jump.py --place-window`, a KWin script).
5. **The Accounts and Hosts settings pages** on the core's account operations (`accounts.py` through `accounts.ts`; an "On:" host picker), and the tray menu at the widget's right-click menu's parity (the Default Account radios, the games, Playful).
6. **The chat area** (spec, "The chat area, colours and the chat menu"; owner, 2026-11-22):
   - the chat page becomes a component one page can show several times (its keys, find bar, dialogs and message channel per instance; the draft shared with a chat's own window);
   - the dashboard window's area: the three views (dashboard, area, both) with a button and a shortcut; a tree of splits; drag a chat from the dashboard to fill, split an edge or swap; move tiles by their frame; close, maximize, own window; one tile per chat;
   - each tile full or card (the real row component, the last lines, the chat's reply box made small); the layout, the view and each tile's mode kept in the app's window state;
   - tiles nobody sees draw nothing; the budgets with ten tiles, and the smoothness targets (scroll, drag and resize at the screen's rate with sharp text, a chat opens in under 150 ms) measured.
7. **Colours and the chat menu** (the same spec section):
   - per-chat colour and Notify me in the core's shared per-chat state (as the star), through the connection; a stripe and dot on the row, the tile frame, the window header, the tray (a drawn dot, `●` where menus show no icons); the dashboard's colour filter;
   - the ⋯ menu on the row, the tile frame and the window header, and on a right-click: colour, Star / Keep going / Notify me toggled in place, Add to the chat area, Open in its own window, Rename (`/rename` sent once its turn is over), Share, Move to another account (`handOver`), Hide; the row keeps only the button its state calls for;
   - VS Code's view gets the same menu and colours (same UI); Plasma shows the colours in release 4.
8. **Covered windows hold still, the budgets again, the owner's check:**
   - a page covered by other windows told it isn't visible (KWin's window list, as `CoverWatch.qml`; GNOME through the extension in release 4);
   - the budgets measured again with everything on;
   - the owner's check of everything Plasma did, side by side with the widget.
