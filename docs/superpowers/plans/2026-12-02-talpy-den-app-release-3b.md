# Talpy Den app, release 3b: what only Plasma has, and windows that hold still Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app does what the old Plasma widget still does alone, and its windows draw nothing nobody sees:
- phone notifications through KDE Connect;
- a global shortcut to the chat that needs you, and the keyboard answers' switch;
- Plasma's touches on desktop notifications: Talpy's poses, the inline reply, one notification per chat, a waiting one closed once answered;
- Talpy Chat in the desktop's fonts, and chat windows that come back where they were;
- the Accounts page, and the tray menu at the widget's right-click menu's parity;
- windows covered by others, or minimized by KDE, that draw nothing;
- a working chat that draws only what changed, and a status check that costs less;
- the budgets measured again, and the owner's side-by-side check with the widget.

When it's done, everything the spec's release 3 promises is in the app.

**Architecture:** the same layers as release 3.
- **The core decides** (`core/src`, never `electron` or `vscode`): the phone's texts and rules, what the shortcut does, the notifications' poses and replies, the settings page's live rows, the account operations.
- **The shell adapts** (`app/src/main`): the global shortcut, the app's windows and what KWin says of them.
- **One new channel:** the app owns a name on the session bus, `org.wzaielamri.talpyden.app.Windows`.
  - KWin's script calls it to say where the app's windows are, and whether anyone can see them.
  - It answers KWin's caller only.
  - It is a plain Unix-socket D-Bus connection written in the core, with no dependency and no network port. Release 4's D-Bus interface for the panel icon and GNOME can reuse it.
- **The pages:** the settings page gets rows the core fills in, and an Accounts section. The chat page draws only the rows that changed.

**Tech Stack:**
- TypeScript (strict, ES2022, CommonJS), esbuild, `node:test`, and Preact (the UI's).
- Electron 45.4.1 (its `globalShortcut`), playwright-core 1.65.1.
- KWin 6 scripting: its `callDBus` with a reply callback, `workspace.stackingOrder` and the window signals.
- The session bus's wire protocol (SASL EXTERNAL, little-endian messages).
- Python 3.7 for `package/contents/code` (`talpy_den.py`, `jump.py`, `pane.py`).

**Spec:** `docs/superpowers/specs/2026-11-20-talpy-den-app-design.md`. Its sections this plan draws on:
- "Parity on release day": phone, shortcuts, the terminal font, the Accounts and Hosts pages;
- "Platform layer";
- "Locked screen": a client covered by windows says so;
- "Notifications and questions";
- "Privacy and security rules";
- "Performance budgets";
- "Releases, in order" item 3;
- "Testing".

Release 3's plans give the shape and the habits:
- `2026-11-21-talpy-den-app-release-3-app.md`: Tasks 1–15, and its "Release 3b (outline)";
- `2026-11-24-talpy-den-app-release-3-chat-area.md`: Tasks 16–23;
- `2026-11-21-talpy-den-app-release-3-questions.md` and `2026-11-26-talpy-den-app-release-3-rulings.md`.

The week of use that came after them: `2026-12-02-talpy-den-app-r4-week-of-use.md`.

Questions for the owner: `2026-12-02-talpy-den-app-release-3b-questions.md`, with the owner's answers (2026-12-03) at its end. Q1–Q3 are the defaults, Q4's default stands (not asked); Q5 went the other way (a "More" submenu in the tray menu, Task 26).

## Progress and handoff

Kept current after every task (the owner's rule: "always save and update the plan so new chats can follow up"). A new chat resumes from here: read this section, then the next open task.

- **Branch:** `worktree-app-r3b`, made from `worktree-app-r4` at `18daaee0`. That is release 3 plus the week-of-use round. The base counts are the four checks' counts at that commit, taken once before Task 24.
- **Execution:** subagent-driven, in waves. The controller runs a wave's tasks side by side, each in a scratch copy of the branch (its own git worktree; never two writers in one worktree).
  - At the wave's end it merges them in task order, runs the four checks on the merged tree, and starts the next wave.
  - Questions are collected, not asked.
- **Docs and changelogs:** a task never edits `CHANGELOG.md`, `vscode/CHANGELOG.md` or `docs/*.md`. Its report has a "Docs" section with its lines, and the controller writes them as it merges the wave, in one commit. That keeps a wave's files disjoint.
- **Execution ledger:** `.superpowers/sdd/2026-12-02-talpy-den-app-release-3b/progress.md` (git-ignored scratch). Every `Ruling:` line made on the owner's behalf is copied into a rulings file at the end, as for release 3.
- **Pre-flight (applied, 2026-12-03):** 53 findings (18 blocking), written into the tasks; see "Pre-flight (2026-12-03)" at the end.

| Wave | Task | Status | Commits | Review | Notes |
|---|---|---|---|---|---|
| 1 | 24 The settings page's live rows | done | eb0ccff0, c087e087; fix 92d270de | 1 important, 5 minor | A row's choices are asked for only as it comes into view (the fix), so opening Settings starts nothing. |
| 1 | 25 The app's own name on the session bus | done | 2a02369f; fix 3552a0c5 | 2 minor + 1 of the controller's | No dependency; a message over 1 MiB is skipped and the connection stays up (the fix). |
| 1 | 27 A working chat draws only what changed | done | 146e16c8, 740c0645; fix 04a05e0a | 2 minor | A step's render: 28.3 → 2.4 ms at 120 items, 103 → 4.9 ms at 500. |
| 1 | 28 The status check's cost, measured and cut | done | 747ee61a, d2936a5f; fix dcd140c0 | 4 minor | A check where nothing changed: 47 → 17 ms of CPU with 1,200 transcripts (16.2 ms after the fix). |
| 1 | 29 The app's tests in one run | done | 7d65160c; fix 94c70530 | 1 important, 1 minor | `--test-concurrency=1`; expired notifications keep their order (the fix). |
| 2 | 26 The tray menu at the widget's parity | done | eaecd68a, b9ed2f68; fix 3b928d1a | 3 minor | A click on the default account's radio does nothing (the fix). |
| 2 | 30 Phone notifications | done | 280f37a9, cdf3a554; fix 2a623c7b | 4 minor + the controller's R5 | R5: the phone no longer waits for the app to lead the notifications. |
| 2 | 31 Talpy Chat in the desktop's fonts | done | cc7d4943, bd448f41; fix bd78f38c | 5 minor | A terminal that names no font gives the desktop's fixed-width one (the fix). |
| 2 | 32 The Accounts page | done | d80c34bb, a84d9c35; fix d3d71a73 | 3 minor | A search keeps the section as it was (the fix). |
| 2 | 33 Windows nobody sees draw nothing | done | 13421e0b, 9e0730c8; fix ebd9421c | 1 important, 5 minor | Nested KWin: 18–19 frames in 3 s seen, 0 unseen; the renderer 1–1.3 % → 0; KWin +0.4–0.7 points in a drag. |
| 3 | 34 The global shortcut | done | 819fcd94, b14fd9e1; fix f151932d | rulings C1, C2; 3 minor | C1: a start in the tray binds once the dashboard first shows. |
| 3 | 35 Plasma's touches on desktop notifications | done | 71b6be06, 87053cf6; fix 49792ff9 | rulings C1, C2; 1 important, 2 minor | C1: Snooze and Mark as done close the waiting notification; C2: `install.sh --core` copies the poses. |
| 3 | 36 Chat windows come back where they were | done | 13ca5d43, 1af81639; fix 620dbd21 | 3 important, 2 minor | A window shown anew keeps its place; one with the desktop's title bar no longer grows each time. |
| 4 | 37 The budgets again, the docs, the owner's side-by-side check | Steps 1 and 4 done | 30f77400 (changelogs), 118ad16c (docs), 935946a7 (the agent panel's lines), and this plan's notes | | Steps 2–3 open: the owner's measurements and side-by-side check on the installed rpm. |

**Progress notes.** The history is linear on `worktree-app-r3b` (each task's commits taken onto it as they came green, then the review's fixes on top).

- **Wave 1** (24, 25, 27, 28, 29), taken in task order: `eb0ccff0` + `c087e087` (24), `2a02369f` (25), `146e16c8` + `740c0645` (27), `747ee61a` + `d2936a5f` (28), `7d65160c` (29). One review of the wave (findings: 2 important, 14 minor, 1 of the controller's); fixes `04a05e0a` (27), `3552a0c5` (25), `94c70530` (29), `dcd140c0` (28), `92d270de` (24).
- **Wave 2** (26, 30, 31, 32, 33), taken as each came green: `cc7d4943` + `bd448f41` (31), `280f37a9` + `cdf3a554` (30), `eaecd68a` + `b9ed2f68` (26), `d80c34bb` + `a84d9c35` (32), `13421e0b` + `9e0730c8` (33). Findings: 1 important, 20 minor, and the controller's R5 for the phone; fixes `3b928d1a` (26), `d3d71a73` (32), `2a623c7b` (30), `bd78f38c` (31), `ebd9421c` (33).
- **Wave 3** (34, 35, 36), taken as each came green: `819fcd94` + `b14fd9e1` (34), `13ca5d43` + `1af81639` (36), `71b6be06` + `87053cf6` (35). The controller ruled on the builders' questions (34-C1, C2; 35-C1, C2; replace while showing kept as built), then the review's findings (4 important, 7 minor); fixes `f151932d` (34), `49792ff9` (35), `620dbd21` (36).
- **Security review** of the branch at `49792ff9`: 9 findings (5 important, 4 minor; most older than 3b, in the shared Python and core, so the widget and VS Code have them fixed too). Fixed on `620dbd21`, each with a test that failed before: `08358b83` (SEC-5), `f41d65b9` (SEC-2), `28cd74f2` (SEC-1), `f4c48dad` (SEC-3), `ee892e38` (SEC-4), `8df15a0b` (SEC-6), `0e0dd4ad` (SEC-7), `cd5eb641` (SEC-8), `281940fd` (SEC-9). The four checks then, isolated: core 905, VS Code 544, the app 337 (332 pass, 5 skipped by design), Python 1932 OK (10 skipped).
- **The owner's report** after it: `12991b7c`, *Compact now* while only what a chat left running works, and what the menus type for you never answers a permission prompt.
- **Task 37 Step 1:** the docs and changelogs read as one (`30f77400`, `118ad16c`), and this plan's notes (Differences confirmed, Step 3's list, the open questions below).
- **The owner's reports while testing, taken into 3b** (one build to test): the working line says what a chat's agents do once its turn is over (`42dd001e`); a message's hover bar stays sharp while the list scrolls (`aa27763e`, found by the budgets); a chat's subagents get a line of their own after its tasks and workflows, every agents list newest and running first with 5 shown and *Show N earlier agents* (10 at first; 5 at the owner's ask after testing) (`36c1555d`, `fc7b2aba`, `4696f7dc`); an agent's own chat in the side questions' place, live, with a box that asks the main chat to pass your words on (`1e385c4e`, `d96ffd10`, `eb9867b8`; review: 4 important, 7 minor, fixed in `0cc060c6`..`4467d309`); their docs (`ad81be98`, `935946a7`). Step 3 has their checks.
- **The headless budgets again** (`TALPY_DEN_BUDGETS=1`: ten tiles, a private Xvfb, software compositing; not Step 2's desktop measurements), on `935946a7`: ten idle tiles 0 paints in 2 s and 1.5 % of a core; 398 MB PSS; a dropped chat's view mounted in 65 ms; a frame dragged p95 16.7 ms, a sash p95 33.4 ms; the long chat scrolled p95 16.7 ms; typing p95 16.8 ms; sharp text passes; the pets add 11 points (bound 15). The first conversation drawn went over its 500 ms bound (dropped into a tile 521 ms, a chat's window 605 ms) with the computer at load 6–9 from other work. Alternated three times each against `42dd001e` (before the subagents' line and the agent panel) at that load: dropped 534 vs 561 ms on average, a window 619 vs 702 ms, each run spread ±150 ms, and the older build failed the window row in all three too: the load, not the new code (the chat page's bundle grew 10 KB, 3 %). On `12991b7c` with the computer quieter they were 359 and 256 ms. Step 2 measures them again on the installed rpm.
- **Task 37 Step 4:** the four checks green on `4467d309` (core 908, vscode 549, app 340 + 5 skipped, Python 1940 + 10 skipped); `935946a7` adds docs only, and the tests that read them pass; `check_public` clean, the unpacked `.vsix` too. The rpm built from a `git archive` of `935946a7` in a Fedora 45 container (`npm run rpm`) and the `.vsix` (`npm run package`) from the same commit, so their cores' build ids match. Its own test on it (`TALPY_DEN_RPM=… node --test out/test/rpm.test.js`): 13 of 13.

**The order, and what runs side by side.** Tasks within a wave touch disjoint files and don't wait on each other. A wave starts once the one before it is merged and green.

| Wave | Tasks, side by side | Waits for |
|---|---|---|
| 1 | 24, 25, 27, 28, 29 | nothing |
| 2 | 26, 30, 31, 32, 33 | 24 (for 26, 30, 31, 32: `session.ts`, `settings.ts`, the schema, the settings page) and 25 (for 33) |
| 3 | 34, 35, 36 | 24 (34), 24, 30 and 31 (35: `appHost.ts`, `dashboard.ts`, `host.ts`), 33 (36; and 34 waits for 33's `main.ts`) |
| 4 | 37 | everything; the owner's go-ahead for its laptop steps |

Files shared across waves, never within one: `core/src/session.ts` (24, then 26), `core/src/settings.ts` and `core/src/app/settingsFile.ts` (24, then 31), `core/src/app/schema.ts` (24, then 34), `core/src/dashboard.ts` and `core/test/dashboard.core.test.ts` (30, then 35), `core/src/app/appHost.ts` (24, then 35), `core/test/appHost.test.ts` (24, then 26, then 35), `core/src/shared/types.ts`, `core/src/dashboardPages.ts`, `vscode/webview/components/SettingsPage.tsx` and `vscode/webview/main.tsx` (24, then 32), `core/src/host.ts` and `core/test/remoteHost.test.ts` (31, then 35), `core/test/notifications.test.ts` (29, then 35), `app/src/main/main.ts` (33, then 34), `core/src/platform/linux/windowPlaces.ts`, `app/src/main/kwin.ts`, `app/src/main/pageWindow.ts`, `core/test/windowPlaces.test.ts` and `app/test/kwin.test.ts` (33, then 36).

**Mechanical or judgment:**
- Mechanical (a cheap model can do them): 29, and 26 but for its radio items' check.
- Judgment: 24, 27, 28, 30, 31, 32, 34, 37.
- The most risk, so the strongest model: 25 (a wire protocol by hand), 33 (KWin's script, and a window you look at must never stay unseen), 35 (notifications across the connection, and replaced ones' answers), 36 (places by chat).

## What exists already (no task rebuilds it)

Read in the code at `18daaee0` and in the widget (`package/contents`).

- **Phone:**
  - `jump.py --phone MESSAGE [--device ID]` and `--phone-devices` are there and tested. They return `{ok, message}` and `{ok, message, devices: [{id, name, reachable}]}`; "KDE Connect isn't installed (kdeconnect-cli)" comes when `kdeconnect-cli` is missing.
  - The widget's rules are in `main.qml`: `toPhone`, `alertWaiting`, `turnEnded`. Its settings page is `configNotifications.qml`.
  - The core has none of it. `plasmaKeys.ts` marks `phoneWhileAway`, `phoneFinished` and `phoneDevice` `later: "3b"`.
- **Away:**
  - `AwayWatch` (`core/src/away.ts`): for the app, away is the screen locked. `holding(now, minMs)` says it has lasted long enough.
  - `Dashboard.react` (`core/src/dashboard.ts`) hands `Changes` to `Notifier.handle`.
  - `TransitionTracker` (`core/src/transitions.ts`) makes `Changes`: `notices`, `finished` (with `took`, `stop`, `quiet`), and `waited`, which holds ids only.
- **The chat that needs you:**
  - `Actions.nextChat(inTalpyChat)` (`core/src/actions.ts`) has the 30 s "next one" rule. With no such chat, it shows the view.
  - Its commands are `talpyDen.nextChat` and `talpyDen.talpyChatNeedsYou`, and the SessionCall is `{ call: "nextChat"; needsYou? }`.
  - There is no global key: Task 12's Difference says "the app has no global keys yet (Plasma's, 3b)". The widget's single key and its two booleans are in `main.qml`'s `onActivated`, `goToNextChat` and `configNotifications.qml`.
- **Keyboard answers:**
  - `pane.py --shortcuts status|on|off` (a KGlobalAccel component with Meta+Alt+Y and Meta+Alt+N) and `pane.py --oldest allow|deny --osd` are there and tested.
  - The widget's switch is in `configChats.qml`. The app has none.
- **Notifications:**
  - `Notifier` (`core/src/notify.ts`) turns each `Notice` (`key`, `kind`, `title`, `body`) into `host.message(level, text, {title}, ...buttons)`.
  - `AppHost.message` sends it to the focused page, or to `DesktopNotifications.show` (`core/src/platform/linux/notifications.ts`, through gdbus). That has actions, the default action, expiry, and the app's own icon (`talpy-den`, today's fix).
  - It has no `replaces_id`, no close, no inline reply and no pose.
  - The widget's `notify()`, `closeNotification()` and its `replyAction` are in `main.qml`. The pose pictures are `package/contents/pets/notify-{oncall,trophy,sad,limit,error}.svg`. The core's build copies only `code/*.py`.
- **Fonts:**
  - `Settings.chatFont()` reads `other("terminal.integrated", "fontFamily")` and `other("editor", "fontFamily")`. "ui" means "" (the page's own).
  - In the app, `SettingsFile.other()` returns the fallback. So "terminal" gives `var(--vscode-editor-font-family, monospace)` (theme.css's) and "ui" gives VS Code's UI font stack.
  - `pane.py --terminal-font` (Konsole, Yakuake, kitty, alacritty, foot, ghostty, wezterm, xfce4-terminal) is there and tested. `OTHER_SETTINGS` (`core/src/host.ts`) is what crosses the connection.
- **Window places:**
  - `core/src/platform/linux/windowPlaces.ts` (week of use): a KWin script on Wayland and KDE only. It puts the dashboard back where it was when it's hidden and shown again, maximized and tiled too. A chat window is put back only when it's shown again within 2 s under the same title.
  - Its memory is per run. It has no way to talk to the app.
  - `KWinPlaces` loads it through gdbus and loads it again when `org.kde.KWin` gets a new owner (`TrayWatch.onDidChangeOwner`).
  - Chat windows share one size (`ui.chatSize`, `app/src/main/chats.ts`). `DASHBOARD_TITLE` and `CHAT_TITLE_END` name them.
  - The widget puts a chat window beside its popup, on the side with more room and as tall as it: `main.qml` `paneGeometry`, and `jump.py --place-window`.
- **Seen:**
  - `PageWindow` (`app/src/main/pageWindow.ts`) counts a window seen when it's shown, not minimized, and its document is seen (`talpy:visible`). Today's tests cover hidden, minimized-by-the-app and locked.
  - KWin's own minimize (task bar, shortcut, Show Desktop, another desktop) and being covered reach no one. Chromium 156 reads `suspended` but doesn't make it `visibilityState`.
  - The widget's `CoverWatch.qml` uses `cover.mjs`'s `covers(rects, r, slack = 4)`.
- **Accounts:**
  - `Accounts` (`core/src/accounts.ts`) does it all through quick picks: `manage`, `add`, and the private `login`, `logout`, `remove`, `hide`, `command`, `makeDefault`.
  - `AccountSwitch` (`core/src/accountSwitch.ts`) also exists. In the app, they're the command menu's Claude Accounts…, Add Claude Account… and Default Claude Account….
  - The widget's page is `configAccounts.qml`: an "On:" host picker, account cards and an Add form.
- **Hosts:** the app's settings page already has the Hosts section (`sshHosts`, `remotePollSeconds`, `sshUsage`, `showContainers`, `containerDays`), as the widget's `configHosts.qml`. Only the widget's "pick them with the hosts button" is missing; the command `talpyDen.pickHosts` and the SessionCall `pickHosts` exist.
- **Tray menu:**
  - `AppTray.menuTemplate` (`app/src/main/tray.ts`) has Open Talpy Den, Go to the Chat That Needs You, the chats, New Chat…, Find a Chat…, Open Settings and Quit Talpy Den.
  - The widget's right-click menu (`main.qml` `contextualActions`) also has Refresh, Show Hidden … Again (n), the three games, Playful Talpy and Open Usage Page on claude.ai. It also has the Default Account radios (`defaultChoices`: `status.canDefault`, more than one group, not logged out, with a `chatProfile`).
  - SessionCalls `refresh`, `showHidden`, `play` (it shows the view first) exist; making an account the default, setting Playful and opening the usage page don't.
- **The page's drawing:**
  - `ChatView` skips a `chat` message equal to the last one (week of use).
  - Each new step re-renders the whole conversation: about 12 ms with 120 items.
  - The area's `TileMemo` and `AreaBarMemo` (`class … extends Component` with `shouldComponentUpdate`) are the memo pattern in use.
- **The status check:**
  - `WorkerPool` (`core/src/agents/claudeCode/worker.ts`, `worker.py`) answers checks in one Python.
  - In a made-up home of 44 transcripts, one check costs about 9 ms of CPU (measured for this plan).
  - `all_transcripts` globs and stats every transcript at every check. The owner's home has about 1,200 transcripts, which fits the ~7% seen (≈140 ms each 2 s).
- **The import:** `importOnce` takes each key once, also a key the schema gains later. A key the app holds already is never overwritten.

## Electron 45 and global shortcuts on Wayland (found for this plan)

- **X11:** `globalShortcut.register` grabs the key from the X server.
- **Wayland:** it goes through the `org.freedesktop.portal.GlobalShortcuts` portal.
  - The features `GlobalShortcutsPortal` and `GlobalShortcutsPortalPreferredTrigger` are on by default; both names are in the 45.4.1 binary.
  - The accelerator given is only the preferred trigger.
  - **Plasma 6** (KDE's portal 6.8.3, seen in a nested KWin with Task 34) asks first: a *Global Shortcuts Requested* window at the first bind, and till it's allowed the key is only the shortcut's default (none taken). Allowed, it's listed in System Settings → Shortcuts → Talpy Den (*talpy-den shortcut: Ctrl+Alt+Shift+C*, after `productName`), where you change it; the next starts ask nothing (Electron finds it listed and binds nothing anew).
  - A key changed in the app's settings is a new shortcut for Plasma: asked for anew, with an entry of its own, and the old entry stays in System Settings beside it. So the app binds only when the key really changes, never while it's typed (Task 34's review: the settings page writes *Shortcut key* as its field is left), and a start in the tray (the autostart entry's, at login) binds nothing till the dashboard first shows, so the question doesn't come at login.
  - **GNOME 48+** asks once for consent.
- **The portal needs the app's identity:** a valid reverse-DNS `desktopName` matching an installed desktop file. The rpm's `org.wzaielamri.talpyden.app` is one.
  - The app run from a checkout (`npm start`) has no installed desktop file there. xdg-desktop-portal 1.21 and later refuses it, so no shortcut, and no error comes back. A key already taken fails silently too.
- So the app can't tell for sure that a key works. The settings page says where it's set; Task 37's owner check confirms the bind on Plasma 6 Wayland.

## Global Constraints

Release 3's Global Constraints all bind (3a's list, and the chat-area plan's additions):
- the app looks and behaves as VS Code's extension does;
- privacy and Electron's lockdown;
- the shell only adapts, and the UI holds no logic;
- VS Code unchanged on its own;
- dependencies, names and the repository rules.

What this release adds or sharpens:

- **Privacy:**
  - No network port, not even on localhost.
  - The app's bus name is on the user's own session bus, reached through its Unix socket only. A `tcp:`, `nonce-tcp:` or `unixexec:` bus address is refused.
  - It answers only the connection that owns `org.kde.KWin`. Everyone else gets `org.freedesktop.DBus.Error.AccessDenied`.
  - Nothing it hears is logged (window titles are chat names).
  - The phone gets what the widget sends it today, through KDE Connect. Nothing else leaves the computer.
- **Speed (the owner's rules):**
  - hidden, minimized or covered draws nothing;
  - no polling: KWin's signals, the bus's messages, a page's own ask when it shows;
  - every fix stays as fast as before or faster, and each task measures the hot path it touches;
  - the KWin script's work per signal stays a loop over the windows, with no timer.
- **Tests never touch the owner's session.** Every check and test run goes through `iso`, which is release 3's, now with `env -i`. Every Electron or browser run is isolated:
  - `env -i`;
  - stand-ins for `xdg-open`, `kde-open`, `gio` and `kioclient` first on `PATH`;
  - a dead session bus;
  - a temp `HOME` and runtime folder;
  - no display;
  - core dumps off.
  ```bash
  # installs, once a task (they fetch packages; no test runs here)
  (cd core && npm ci --ignore-scripts) && (cd vscode && npm ci --ignore-scripts) \
    && (cd app && npm ci --ignore-scripts && node node_modules/electron/install.js)
  # every check and test run, from the worktree's root
  iso() {
    local T N rc; T=$(mktemp -d /tmp/td3b.XXXXXX) && N=$(dirname "$(command -v node)") &&
    mkdir -m 0700 "$T/run" "$T/home" "$T/stubs" &&
    for c in xdg-open kde-open kde-open5 gio kioclient kioclient5 notify-send; do
      printf '#!/bin/sh\necho "$(basename "$0") $*" >> %s/stubs.log\n' "$T" > "$T/stubs/$c" && chmod +x "$T/stubs/$c"; done &&
    systemd-run --user --scope --quiet -p MemoryMax=8G -p MemorySwapMax=0 -- \
      prlimit --core=1:1 env -i PATH="$T/stubs:$N:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 TERM=dumb \
        HOME="$T/home" XDG_CONFIG_HOME="$T/config" XDG_CACHE_HOME="$T/cache" XDG_DATA_HOME="$T/data" \
        XDG_STATE_HOME="$T/state" XDG_RUNTIME_DIR="$T/run" TMPDIR="$T" \
        DBUS_SESSION_BUS_ADDRESS=unix:path=/nonexistent/bus "$@"
    rc=$?; if [ -s "$T/stubs.log" ]; then echo "a stand-in was called:"; cat "$T/stubs.log"; rc=1; fi; rm -rf "$T"; return $rc
  }
  ```
  Notes on `iso`:
  - `--core=1:1`, not 0. With the kernel piping crashes to systemd-coredump, a limit of 1 is the value that keeps a crash from reaching it (and DrKonqi); 0 still pipes.
  - `TMPDIR` is short: a Unix socket's path holds 108 bytes, and a long `TMPDIR` broke the core's socket tests once.
  - A test that wants a stand-in of its own puts it first on `PATH` itself.
  - `systemd-run --user` is the only use of the owner's user manager, to cap the memory.
- **A private bus, where a test needs one** (Tasks 25 and 33):
  - It is its own `dbus-daemon` with a config written into the test's folder: `<type>session</type>`, `<listen>unix:dir=…</listen>`, `<auth>EXTERNAL</auth>`, the session bus's policy (`<policy context="default">` with `<allow send_destination="*" eavesdrop="true"/>`, `<allow eavesdrop="true"/>`, `<allow own="*"/>`: with no policy, dbus-daemon 1.16 rejects every message, checked for this plan), and no `<servicedir>` or `<standard_session_servicedirs/>`, so nothing can be activated (no portal, no kdeconnect).
  - Started inside `iso`, so the environment is set on its command.
  - Never the owner's bus.
- **KWin, by hand only, never on the owner's session:** `tools/kwin/nested.sh` (Task 33) runs a nested `kwin_wayland --virtual` on a private bus, under `iso`'s rules.
  - Never `eu-stack`, gdb or a debugger on a live process of the owner's.
  - No other crash-prone probe on the owner's desktop.
  - The owner's desktop is used only in Task 37, with their go-ahead.
- **`titleBarOverlay` is never used on headless Ozone:** Electron 45 segfaults there. The app's own title bar is drawn by the page.
- **The checks** (each task ends green on all four, run under `iso`):
  ```bash
  iso bash -c 'cd core && npm run check && npm test'
  iso bash -c 'cd vscode && npm run check && npm test'
  iso python3 -m unittest discover -s tests
  iso bash -c 'cd app && npm run check && npm test'
  ```
  - Every existing test keeps passing; a test moves rather than disappears.
  - VS Code's own tests stay green: the extension's `npm test` and its parity test.
  - Each report gives the four counts.
  - Until Task 29 is merged, the app's check runs its files one at a time: `iso bash -c 'cd app && npm run check && node esbuild.mjs && node esbuild.mjs --tests && node --test --test-concurrency=1 "out/test/**/*.test.js"'`.
- **Lean tests:** a test per behaviour a reviewer could reject, not per line. A small fix gets the suite, not new tests. Checks run once per stage.
- **Clients:**
  - **VS Code** shares the core and the pages. Each task says what VS Code shares and keeps unchanged.
  - **GNOME** is not at parity, only kept from breaking: its extension runs `talpy_den.py` (Task 28).
  - **Plasma:** the widget stays as it is. Release 4 replaces it. No task changes `package/contents/ui`. `talpy_den.py`'s output stays the same for it (Task 28).
- **Python:** `package/contents/code` changes only in Task 28 (`talpy_den.py`, and `worker.py`'s docstring) and Task 28's tools. Python 3.7 compatible.

## Review Focus

Most likely to bite first. Each line names its pinning test and the task that owns it.

1. **The word from KWin lost, late or wrong.**
   - The cases: the script unloaded, KWin restarting, the bus closing, a window shown again under a new KWin id, a window with a sliver showing.
   - Expected: a window you look at never stays "unseen". Every window counts as seen until KWin says otherwise. A window counts as covered only when windows above it hide all of it, as `cover.mjs` says with its 4 px slack.
   - Pinned by Task 33: `the word from KWin lost: every window counts as seen again`, `a window with a strip showing is seen` and `the script's covers agrees with cover.mjs on random windows`.
2. **The app's bus name called by someone who isn't KWin, or sent garbage.**
   - Expected: refused with AccessDenied, nothing changes, no throw. A malformed or oversized message closes the connection, said once, and the app runs on without the word from KWin.
   - Pinned by Task 25: `a call from a connection that doesn't own org.kde.KWin is refused and tells nothing` and `a malformed message ends the connection, said once`.
3. **The phone pinged twice, or by the wrong session.**
   - Expected: once per chat that begins to need you (the minute's quiet as the notification's), by the app's leading session only. Never by VS Code's session, never for a chat with Notify me off, never in the demo.
   - Pinned by Task 30: `VS Code's session never pings the phone` and `one ping per chat that begins to wait; within the minute's quiet, none again`.
4. **Two chats with one name, a renamed chat, a screen that went away.**
   - Expected: a chat window comes back where that chat's window was, keyed by its id. A kept place on a missing screen is left to KWin.
   - Pinned by Task 36: `two chats with one name: each window comes back at its own place` and `the app's place on a screen that's gone: KWin places it` (windowPlaces.test.ts: the script decides it).
5. **A notification replaced or closed while it's being answered.**
   - Expected: a chat's next notification replaces its last on the desktop, and the last one's buttons answer nothing. An inline reply reaches the chat once. A waiting one closes when the chat stops waiting.
   - Pinned by Task 35: `a chat's next notification replaces its last: the last answers null`, `an inline reply is sent to the chat once` and `a waiting notification is closed once its chat stops waiting`.

---

## File Structure

```
core/src/
  settingRows.ts                    the settings page's rows the core fills in: the phones, Send a Test, keyboard answers, pick hosts (24)
  phone.ts                          what goes to the phone, and when (30)
  app/schema.ts                     phone, shortcut, keyboard answers rows; SettingSpec.choicesFrom/actions/system/kdeOnly (24)
  app/plasmaKeys.ts                 the 3b keys become settings (24)
  app/shortcut.ts                   what the global shortcut does (34)
  app/beside.ts                     a chat window beside the dashboard, as Plasma's beside its popup: BESIDE_JS (36)
  app/placesKept.ts                 the windows' places kept in app-state.json, per chat (36)
  platform/linux/dbus.ts            the session bus's wire: address, marshal, unmarshal, SessionBus (25)
  platform/linux/appBus.ts          the app's name: Tell and Ask, KWin's caller only (25)
  platform/linux/windowPlaces.ts    the KWin script: seen and gone told, a place asked (33, 36)
  platform/linux/fonts.ts           the desktop's fonts: the terminal's (pane.py) and the interface's (31)
  platform/linux/notifications.ts   replaces, closes, the inline reply, a pose's picture (35)
  accounts.ts                       the operations made public for the page (32)
  notify.ts, host.ts, remote/*      notice() and withdraw() (35)
vscode/webview/
  components/SettingsPage.tsx       live rows (24), the Accounts section (32)
  components/AccountsPage.tsx       the account cards and the Add form (32)
  util/accountsPage.ts              their words and buttons (32)
  chat/sameItems.ts, chat/ItemRow.tsx   a conversation's rows drawn only when changed (27)
app/src/main/
  kwin.ts                           AppKWin: KWin's word to the app's windows (33), their places (36)
  shortcut.ts                       AppShortcut: Electron's globalShortcut (34)
  tray.ts                           the widget's menu items (26)
tools/
  kwin/nested.sh                    a nested KWin on a private bus, for the KWin checks by hand (33)
  bench/status_cost.py              a status check's cost, many in one Python (28)
```

---

### Task 24: The settings page's live rows

**Model:** judgment.

**What it adds:**
- The settings of the phone, the shortcut and keyboard answers.
- Rows whose choices, buttons or value come from the core:
  - the phone list and Send a Test;
  - keyboard answers (`pane.py --shortcuts`), on KDE only;
  - a "Pick SSH Hosts and Containers…" button on the SSH hosts row.
- The import takes the widget's five 3b keys at the next start.

**Files:**
- Modify:
  - `core/src/app/schema.ts`: the seven rows below, and `SettingSpec`'s new fields. `problemWith` refuses a `system` row's key (AppHost's `setting` checks it before it writes).
  - `core/src/app/settingsFile.ts`: `update` refuses a `system` key (problemWith's words) and `get` never reads one from the file. Today `update` writes whatever it's given; the schema test below calls it directly.
  - `core/src/app/plasmaKeys.ts`: phone and shortcut keys → `setting`; `paneTerminalFont` → `not`; the `later` kind goes.
  - `core/src/app/importSettings.ts`: its `later` branch and its "come with the phone settings (3b)" log line go (`importSettings.test.ts`'s "the later (3b) keys are named in the log…" test moves to the new one below).
  - `core/src/settings.ts`: six getters.
  - `core/src/agents/claudeCode/backend.ts`: `action` passes `devices` through (see Consumes).
  - `core/src/shared/types.ts`: the `settingRow` kinds.
  - `core/src/dashboardPages.ts`: routes `settingRow` to `SettingRows`, only in the app's session (`host.environment.client === "app"`; one from VS Code's page is ignored).
  - `core/src/session.ts`: makes `SettingRows` and hands `DashboardPages` an `extras` object with `rows` and the existing `accounts`, for Task 32 (a last, optional constructor argument: the tests' `new DashboardPages(…)` stay as they are).
  - `core/src/app/appHost.ts`: `shownInApp` leaves `kdeOnly` rows out off KDE; a `system` row's value in `appSettings` is left out (the page asks the core for it).
  - `vscode/webview/components/SettingsPage.tsx`, `vscode/webview/util/settingsPage.ts`.
  - `vscode/webview/main.tsx`: its message switch hands `settingRow` to the settings page (a store, as `appSettings`), and `showPanel` gives `SettingsPage` the core's `post` beside `postApp` (today it gets `postApp` only, and `settingRow` is a `WebviewMessage`).
- Create: `core/src/settingRows.ts`, `core/test/settingRows.test.ts`.
- Test: `core/test/schema.test.ts`, `core/test/importSettings.test.ts`, `vscode/test/settingsPage.test.ts`, `core/test/dashboardPages.core.test.ts`, `core/test/appHost.test.ts`, `core/test/backend.test.ts`.

**Interfaces:**
- Produces (schema rows, appended after `trayIcon`, all `clients: ["app"]`; the words are the widget's, in the schema's plain style):

  | key | section | type | default | extra |
  |---|---|---|---|---|
  | `phoneWhileAway` | Notifications | boolean | false | |
  | `phoneFinished` | Notifications | boolean | false | |
  | `phoneDevice` | Notifications | string | "" | `choicesFrom: "phones"`, `actions: [{ id: "phoneTest", label: "Send a Test" }]` |
  | `shortcutGoesToChat` | Notifications | boolean | true | |
  | `shortcutTalpyChat` | Notifications | boolean | false | |
  | `shortcutKey` | Notifications | string | "Ctrl+Alt+Shift+C" | description says Plasma's Wayland keeps the key in System Settings → Shortcuts → Talpy Den |
  | `keyboardAnswers` | Chats | boolean | false | `system: true`, `kdeOnly: true`; the widget's words: "Meta+Alt+Y allows the oldest prompt, Meta+Alt+N denies it…" |

  `sshHosts` gains `actions: [{ id: "pickHosts", label: "Pick SSH Hosts and Containers…" }]`.
  ```ts
  // core/src/app/schema.ts
  export interface SettingAction { id: "phoneTest" | "pickHosts"; label: string }
  // SettingSpec gains:
  //   choicesFrom?: "phones"
  //   actions?: readonly SettingAction[]
  //   system?: true      (the value is the system's, never the file's)
  //   kdeOnly?: true
  // core/src/settings.ts
  phoneWhileAway(): boolean; phoneFinished(): boolean; phoneDevice(): string;
  shortcutGoesToChat(): boolean; shortcutTalpyChat(): boolean; shortcutKey(): string;
  // core/src/shared/types.ts
  export interface SettingChoice { value: string; label: string }
  // WebviewMessage +=
  //   { type: "settingRow"; key: string; act: "load" }
  //   | { type: "settingRow"; key: string; act: "run"; id: SettingAction["id"] }
  //   | { type: "settingRow"; key: string; act: "set"; value: boolean }
  // HostMessage +=
  //   { type: "settingRow"; key: string; choices?: SettingChoice[]; value?: boolean; said?: string; busy?: boolean }
  // core/src/settingRows.ts
  export const PHONE_TEST_TEXT = "Talpy Den: this is how chats that need you will show up here.";
  export class SettingRows {
    constructor(host: HostServices, backend: Backend, post: (m: HostMessage) => void, run: (call: SessionCall) => Promise<void>);
    hear(m: Extract<WebviewMessage, { type: "settingRow" }>): Promise<void>;
  }
  ```
  - **Phones** (`jump.py --phone-devices`): the choices are "Every paired phone that's reachable" (`""`), then each device by name, with " (not reachable now)" where it isn't. A set id no longer paired is "A phone no longer paired". With `ok: false`, `said` is its message.
  - **phoneTest:** `jump.py --phone PHONE_TEST_TEXT [--device ID]`. `said` is "Sent" or why not.
  - **keyboardAnswers:** `load` runs `pane.py --shortcuts status`, giving `{on}`. `set` runs `--shortcuts on|off`; `said` is its message, then status again.
  - **pickHosts:** `run({ call: "pickHosts" })`.
  - The page asks `load` when the row's section shows. Nothing is asked again unless the page asks.
- Consumes: `Backend.action`, `Backend.pane`, `isKde` (`core/src/platform/linux/desktop.ts`). `Backend.action` keeps only the keys it lists and drops `devices` today, so it gains `devices` (each `{ id, name, reachable }`, checked); `core/src/agents/claudeCode/backend.ts` is Task 24's to change, and `backend.test.ts` gets the case.

- [x] **Step 1: Write the failing tests.**
  - `schema.test.ts`:
    - `the 3b rows: app only, in their sections, with the widget's defaults` (each table row's key, section, type and default; `PLASMA_DEFAULTS` agrees for the five Plasma keys);
    - `a system row is never read from the settings file nor written to it` (`SettingsFile.update("keyboardAnswers", true)` is refused, and the file is unchanged).
  - `importSettings.test.ts`: `the widget's phone and shortcut settings are taken once the schema has them` (a widget file with `phoneWhileAway: true` and `phoneDevice: "abc"` is taken at the next start and marked; a second start takes nothing). `paneTerminalFont` is never taken.
  - `settingRows.test.ts`, with a stub `kdeconnect-cli` and `gdbus` first on PATH, and `pane.py`'s KGlobalAccel calls stubbed:
    - `the phone list: every reachable one first, each paired one, one no longer paired`;
    - `Send a Test pings the phone picked, or says why not`;
    - `no kdeconnect-cli: the list says KDE Connect isn't installed`;
    - `keyboard answers: status, on, then status again`;
    - `Pick SSH Hosts and Containers… runs pickHosts`.
  - `settingsPage.test.ts`:
    - `a row with choices from the core shows them once told, the saved value kept while they come`;
    - `an action's button posts run and shows what the core said under the row`;
    - `a system row has no Reset Setting and no modified bar`.
  - `appHost.test.ts`: `a kdeOnly row isn't listed off KDE, and a system row's value isn't sent` (`appSettings` with `XDG_CURRENT_DESKTOP=KDE` and `GNOME`; the page only shows the rows it's told, so this is the host's test).
- [x] **Step 2: Run them:** `iso bash -c 'cd core && npm test'` and the same in `vscode/`. Expected: they fail.
- [x] **Step 3: Implement the schema rows, the getters, `plasmaKeys`, `SettingRows`, the routing and the page.**
  - The page draws:
    - a choices row as VS Code's drop-down, its saved value selected;
    - an action as a secondary button under the row's control, with `said` in the row's description colour;
    - a system boolean as the same checkbox, its value the core's.
  - The page keeps no logic: what a choice means, what a button does and what a system row is are the core's.
- [x] **Step 4: Render:** an offscreen Electron screenshot of the settings page's Notifications, Chats and Hosts sections, light and dark, 440 px and 1000 px wide, with the made-up phone list. Look at it next to the widget's `configNotifications.qml` order and words.
- [x] **Step 5:** the four checks. Then commit: "The app's settings page has the phone, the global shortcut and keyboard answers rows; the core fills in the phone list, Send a Test, keyboard answers' state and the hosts picker's button…"

**What only the owner's desktop shows:** Send a Test reaching the phone; the phone list with the owner's own phones; keyboard answers turning Meta+Alt+Y and N on in System Settings → Shortcuts (the same component the widget's switch turns on: one switch for both).

**Clients:**
- VS Code: shares `schema.ts` (the first 48 rows unchanged, checked), `settings.ts` and `dashboardPages.ts`. VS Code never posts `settingRow`, and its settings editor is unchanged.
- GNOME: nothing.
- Plasma: nothing. The widget keeps its own pages.

---

### Task 25: The app's own name on the session bus

**Model:** judgment, the strongest. A wire protocol by hand.

**What it adds:** a dependency-free connection to the session bus, and the app's name `org.wzaielamri.talpyden.app.Windows` with two methods, Tell and Ask. Only the owner of `org.kde.KWin` may call them. Nothing in the app uses it yet (Task 33 does).

**Files:**
- Create: `core/src/platform/linux/dbus.ts`, `core/src/platform/linux/appBus.ts`, `core/test/dbus.test.ts`, `core/test/appBus.test.ts`, `core/test/support/privateBus.ts`.

**Interfaces:**
- Produces:
  ```ts
  // core/src/platform/linux/dbus.ts
  export type BusAddress = { path: string } | { abstract: string };
  export function busAddress(env: Readonly<NodeJS.ProcessEnv>): BusAddress | null;   // the first unix:path= or unix:abstract= of the ;-list (guid= and other keys ignored, %XX undone); anything else: null
  export type BusValue = string | number;   // s o g as strings; u i as numbers (the only types it carries)
  export interface BusMessage {
    type: "call" | "return" | "error" | "signal"; serial: number; replySerial?: number;
    path?: string; iface?: string; member?: string; errorName?: string;
    destination?: string; sender?: string; signature: string; body: BusValue[];
  }
  export function marshal(m: Omit<BusMessage, "serial">, serial: number): Buffer;
  // null: more bytes needed; throws BusError on a malformed one or one over MAX_MESSAGE (1 MiB)
  export function unmarshal(b: Buffer): { message: BusMessage; size: number } | null;
  export class SessionBus implements Disposable {
    static connect(env: Readonly<NodeJS.ProcessEnv>, log: (m: string) => void): Promise<SessionBus | null>;   // null: no bus, said once
    readonly uniqueName: string;
    readonly onDidClose: Event<void>;
    call(dest: string, path: string, iface: string, member: string, signature: string, body: BusValue[], timeoutMs?: number): Promise<BusMessage>;
    requestName(name: string): Promise<"owner" | "taken">;   // DO_NOT_QUEUE
    nameOwner(name: string): Promise<string | null>;
    serve(path: string, iface: string, handler: (m: BusMessage) => Promise<{ signature: string; body: BusValue[] } | { error: string; text: string }>): Disposable;
    onSignal(match: { sender: string; iface: string; member: string; arg0?: string }, fn: (m: BusMessage) => void): Disposable;   // AddMatch
  }
  // core/src/platform/linux/appBus.ts
  export const APP_BUS = { name: "org.wzaielamri.talpyden.app.Windows", path: "/org/wzaielamri/talpyden/app/Windows", iface: "org.wzaielamri.talpyden.app.Windows1" } as const;
  export class AppBus implements Disposable {
    // null: no bus, or the name is someone else's (said once)
    static start(env: Readonly<NodeJS.ProcessEnv>, log: (m: string) => void, connect?: typeof SessionBus.connect): Promise<AppBus | null>;
    readonly onTell: Event<unknown>;                  // Tell(s): the JSON parsed
    answer(fn: (word: unknown) => Promise<unknown>): Disposable;   // Ask(s) → s: the answer as JSON ("{}" with none)
    readonly onDidLose: Event<void>;                  // the connection closed: the app goes on without KWin's word
  }
  ```
  - The handshake: `\0AUTH EXTERNAL <the uid's decimal digits, hex-encoded: 1000 → 31303030>\r\n`, its `OK <guid>`, then `BEGIN`, `Hello`, `RequestName`, and `AddMatch` for `NameOwnerChanged` with arg0 `org.kde.KWin`.
  - Each Tell or Ask is checked against KWin's owner, which is asked once and then followed by that signal.
  - A `Peer.Ping` is answered. Any other member gets `UnknownMethod`.
  - Reads and writes are on the socket's own events, with no timer but a call's timeout.
  - The log says that it started, that the name was taken or the bus refused, or that the connection closed. It never logs a body.

- [x] **Step 1: Write the failing tests.**
  - `dbus.test.ts`, pure:
    - `marshal and unmarshal agree, and match gdbus's bytes` (a Hello, a RequestName, a method return with `u`, a call with `s` whose string holds non-ASCII; the fixtures are captured from a real `gdbus` on a private bus, written into the test);
    - `a message cut anywhere asks for more bytes`;
    - `a malformed one or one over 1 MiB throws BusError`;
    - `busAddress takes unix:path and unix:abstract (with dbus-daemon's ,guid=…), refuses tcp, nonce-tcp, unixexec and garbage`.
  - `appBus.test.ts`, on `privateBus.ts` (a `dbus-daemon` of the test's own, as the Global Constraints say; skipped with that reason where `dbus-daemon` is missing):
    - `the name is the app's; a second app finds it taken`;
    - `Tell from KWin's owner reaches onTell` (a second SessionBus in the test owns `org.kde.KWin` and calls);
    - `Ask from KWin's owner gets the answer as JSON`;
    - `a call from a connection that doesn't own org.kde.KWin is refused and tells nothing` (AccessDenied, onTell silent);
    - `KWin's owner changes: the new owner is heard, the old refused`;
    - `a malformed message ends the connection, said once` (a Unix socket of the test's own as DBUS_SESSION_BUS_ADDRESS, through `start`'s `connect`: it answers the handshake, then writes bytes that aren't a message, since dbus-daemon never passes one on; onDidLose fires once, no throw);
    - `a real gdbus client is refused` (`gdbus call --address <private> --dest … --method …Windows1.Tell '"{}"'`: gdbus isn't KWin's owner, so AccessDenied; the guard holds against a client the core didn't write);
    - `no bus: start says so once and gives null`, under `iso`'s dead bus.
- [x] **Step 2:** run them: `iso bash -c 'cd core && npm test'`. Expected: they fail.
- [x] **Step 3: Implement `dbus.ts`** (D-Bus 1.0, little-endian, header fields 1–8, the body types `s o g u i` only), then `appBus.ts`. A message with another type in its body gets an `InvalidArgs` error, not a throw.
- [x] **Step 4:** the four checks. Measure a Tell's cost (`process.cpuUsage()` over 10,000 Tells on the private bus) and put it in the report; it's expected to be well under a millisecond each. Commit: "The core can own a name on the session bus, with no dependency: the app's, Windows, answering KWin's caller only…"

**What only the owner's desktop shows:** nothing yet. Task 37 checks the name with `busctl --user status org.wzaielamri.talpyden.app.Windows` while the app runs.

**Clients:** VS Code, GNOME and Plasma: nothing (new files only). It's the basis for release 4's core D-Bus interface.

---

### Task 26: The tray menu at the widget's parity

**Model:** mechanical, but for the radio items, which need the owner's check.

**What it adds:** the widget's right-click menu items in the tray's menu. The order (the owner's answer to Q5: the games, Playful Talpy and the usage page in a "More" submenu; the rest flat):
- Open Talpy Den, Go to the Chat That Needs You, the chats, New Chat…, Find a Chat…;
- separator; Refresh, Show Hidden Chats/Plans/Memories/Projects Again (n) (each only when some are hidden);
- separator; **More**, a submenu:
  - Play Peekaboo with Talpy, Run with Talpy, Dig with Talpy (with `showPet` and `playfulTalpy`), and Playful Talpy (a check item, with `showPet`);
  - Open Usage Page on claude.ai (always, so More is never empty);
- separator; Default Account as radio items (each account the widget's `defaultChoices` rule allows, when more than one);
- separator; Open Settings, Quit Talpy Den.

**Files:**
- Modify: `core/src/ports.ts` (`TrayMenuView`, `WindowView.menu`), `core/src/windowView.ts` (`trayMenu`), `core/src/session.ts` (three calls), `app/src/main/tray.ts`.
- Modify too, for `WindowView.menu` (a required field): the `WindowView` literals in `core/test/portsContract.ts`, `core/test/appHost.test.ts`, `vscode/test/made.test.ts`, `vscode/test/chatSurface.test.ts` and `vscode/test/pane.test.ts` gain an empty menu, or their type-check fails.
- Test: `core/test/windowView.core.test.ts`, `core/test/session.core.test.ts`, `app/test/tray.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // core/src/ports.ts
  export interface TrayMenuView {
    hidden: { kind: HiddenKind; count: number }[];   // those with some hidden, in HIDDEN_KINDS' order
    games: GameName[];                                // ["peekaboo", "run", "dig"] with showPet and playful, else []
    playful: boolean | null;                          // null: no pets (the item isn't shown)
    accounts: { profile: string; title: string; isDefault: boolean }[];   // [] unless more than one can be the default
  }
  // WindowView gains: menu: TrayMenuView
  // core/src/windowView.ts
  export function trayMenu(state: ViewState, settings: Settings): TrayMenuView;
  // core/src/session.ts SessionCall +=
  //   { call: "makeDefault"; profile: string }   (AccountSwitch's switchTo for that group: accounts.py --default, as the widget)
  //   | { call: "setPlayful"; on: boolean }      (talpyDen.playfulTalpy, as the app's playfulOn/Off)
  //   | { call: "openUsagePage" }                (https://claude.ai/settings/usage, through the host's openExternal)
  ```
  The items' words are the widget's and VS Code's command titles: "Show Hidden Chats Again (3)" as the widget's `showHiddenText` (the core's words: `actions.ts` `HIDDEN_NOUNS`); Playful Talpy as a check item; the radios under a "Default Account" heading as the widget's. `setPlayful` and `openUsagePage` do what the app's commands `talpyDen.playfulOn`/`Off` and `talpyDen.openUsagePage` do (`core/src/app/commands.ts`, `USAGE_PAGE`); they're SessionCalls because the tray reaches only the session's `run`, and wiring the app's actions into the tray would touch `main.ts` (Task 33's in this wave).

- [x] **Step 1: Write the failing tests.**
  - `windowView.core.test.ts`: `the tray's menu: hidden counts, games with pets and playful, accounts only when more than one can be the default` (the demo state and a two-account state).
  - `session.core.test.ts`: `makeDefault switches to that account as the widget does` (the backend's `accounts.py --default <profile>` call), `setPlayful sets playfulTalpy`, `openUsagePage opens claude.ai's usage page`.
  - `tray.test.ts`:
    - `the menu has the widget's items in its order, each running its call; the games, Playful Talpy and the usage page under More`;
    - `the default account is the checked radio, a click on another switches`;
    - `with no pets: More holds only the usage page`.
- [x] **Step 2:** run them. Expected: they fail.
- [x] **Step 3: Implement.** `setMenu`'s "made" key gains the menu view, so an unchanged menu isn't rebuilt. The games run `{ call: "play", game }`, which shows the dashboard first.
- [x] **Step 4:** the four checks. Commit: "The app's tray menu has the widget's right-click menu: Refresh, Show Hidden… Again, the games, Playful Talpy and the usage page under More, and the default account's radios…"

**What only the owner's desktop shows:** the radios as Plasma's tray draws Electron's `type: "radio"` items through dbusmenu (a filled circle on the default); More as Plasma's tray draws a submenu; the menu's length with chats listed. If the radios don't read, the fallback is the widget's own radio pictures (`package/contents/icons/radio-on.svg`, `radio-off.svg`) as item icons.

**Clients:**
- VS Code: `WindowView.menu` is ignored by VS Code's window. Its ⋯ menu is unchanged.
- GNOME: the tray with AppIndicator shows the same menu.
- Plasma: nothing.

---

### Task 27: A working chat draws only what changed

**Model:** judgment.

**What it adds:** a conversation's rows are drawn again only when their item changed. A new step draws its own row and the working line, not the other 120. Where the same item comes back from the core with the same content, the page keeps the old object.

**Files:**
- Create: `vscode/webview/chat/sameItems.ts`, `vscode/webview/chat/ItemRow.tsx`, `vscode/test/sameItems.test.ts`.
- Modify: `vscode/webview/chat/ChatView.tsx` (the conversation's list maps items to `ItemRow`).
- Test: `app/test/chatPage.test.ts`, with `vscode/dev/chatHarness.tsx` (a new step on request, and the item rows Preact diffs counted by key through preact's `options.diffed`: one bundle with the page).

**Interfaces:**
- Produces:
  ```ts
  // vscode/webview/chat/sameItems.ts
  // next, with each item equal to prev's of the same key (every field the same) replaced by prev's object
  export function reuseItems(prev: readonly PaneItem[], next: readonly PaneItem[]): PaneItem[];
  // vscode/webview/chat/ItemRow.tsx
  export interface ItemRowProps { item: PaneItem; view: RowView; act: RowActs }   // view: what the row shows of the page's state (open, fold, its gap, asking, going, a queued one's countdown…; find's marks and the selection aren't drawn by rows: the Highlight API and the DOM's); act: stable callbacks
  export class ItemRow extends Component<ItemRowProps> { shouldComponentUpdate(next: ItemRowProps): boolean }   // item and act by identity, view field by field
  ```
  - `RowView` holds only what differs per row, made per row, so one row's change doesn't draw another.
  - `RowActs` is made once per view (`useMemo` on the view's scope). A callback made in each render would defeat the memo; the test below catches that.
- Consumes: `PaneItem` (`core/src/shared/pane.ts`).

- [x] **Step 1: Write the failing tests.**
  - `sameItems.test.ts`:
    - `an item with the same content keeps its object, a changed one doesn't`;
    - `a key that's new, gone or moved: the result is next's order`.
  - `chatPage.test.ts`, under the Electron isolation (its harness's Electron `PATH` begins with `process.env.PATH`, so `iso`'s stand-ins come first there too; today it is `/usr/local/bin:/usr/bin:/bin`):
    - `a new step in a 100-item chat diffs only its own row` (the harness counts, by key, the row elements under `ItemRow` that Preact diffs: a component that bails out is still reported, its children aren't. A MutationObserver can't tell, since Preact already leaves an unchanged row's elements alone and the cost is the diff. At the pane's 120 items, the row that leaves the top is diffed too);
    - `find, fold and a selection still work` (a fold toggled on item 3 diffs item 3 alone; find's marks, drawn with the Highlight API, and a selection across items 3–5 are still there after a new step).
- [x] **Step 2:** run them. Expected: the rows-diffed test fails (every row is diffed again).
- [x] **Step 3: Implement.**
- [x] **Step 4: Measure:** the "a new step 2/s" and "stream" scenarios (120 items, and 500) of the week of use's perf script (`measure.mjs`, outside the repository: the controller hands it over, its `REPO` set to the task's worktree). Give the main thread's task ms per step before and after in the report: about 12 ms before; aim for under 3 ms with 120. The timing goes in the report, not into a test.
- [x] **Step 5: Render:** before and after screenshots of the chat harness's conversation are identical (a pixel diff of 0).
- [x] **Step 6:** the four checks. Commit: "A working chat draws only the rows that changed: a new step draws its own row and the working line, not the whole conversation (… ms → … ms a step with 120 messages)"

**What only the owner's desktop shows:** the renderer's CPU with a long working chat (Task 37).

**Clients:**
- VS Code: the same page. Its chat tab gets the same saving, and its tests (`pane.test.ts` and the rest) stay green.
- GNOME and Plasma: nothing.

---

### Task 28: The status check's cost, measured and cut

**Model:** judgment.

**What it adds:**
- A bench at the owner's scale, made up: about 1,200 transcripts over three accounts.
- The check's hot spots found with cProfile, and cut, so a check where nothing changed costs at most 20 ms of CPU. That is 1% of a core at the 2 s pace, the spec's budget for the core while chats work.
- The status stays byte for byte what it is, for the app, VS Code, the widget and GNOME.

**Files:**
- Create: `tools/bench/status_cost.py`, `tests/test_status_cost.py`.
- Modify: `tools/bench/fake_chats.py` (`--many N`), `package/contents/code/talpy_den.py` (the hot spots found; the first candidate is `all_transcripts`), `package/contents/code/worker.py` (its docstring's list of caches).

**Interfaces:**
- Produces:
  - `python3 -I tools/bench/fake_chats.py HOME --many N`: N made-up transcripts (seeded, sizes 20–400 KB) over `~/.claude`, `~/.claude-work` and `~/.claude-home`, in 40 project folders, older than the bench chats.
  - `python3 -I tools/bench/status_cost.py HOME [--checks N] [--profile]`: N checks in one Python, as the worker runs them. It prints each check's CPU ms, the median after the first five, and with `--profile`, cProfile's top 25 by cumulative time.
  - In `talpy_den.py`: any cache between checks is kept as the worker's other caches are (module level, keyed by the environment it was worked out in and by each file's or folder's stat), as `worker.py`'s docstring lists them. Add the new one to that list.
- [x] **Step 1: Measure.** Under `iso`, in one run (each `iso` has its own temp home, gone after it; `$HOME` inside the single quotes is that home, never the owner's): `iso bash -c 'python3 -I tools/bench/fake_chats.py "$HOME/den" --many 1200 && python3 -I tools/bench/status_cost.py "$HOME/den" --checks 40 --profile'`. Record the median and the top functions in the report. If `all_transcripts` (a glob and a stat of every transcript at each check) leads, the expected fix is `os.scandir` with a per-folder list kept by the folder's `st_mtime_ns`, listing a folder again only when its `st_mtime_ns` changed (a transcript added or removed; an append changes only the file, so each file is still statted). The fix follows the profile, not this guess.
- [x] **Step 2: Write the tests** (`test_status_cost.py`; the first three guard the cut and pass before it; the cost test fails before it, under `TALPY_DEN_REALTIME=1`):
  - `a check with nothing changed answers what a fresh Python answers` (the same JSON, for a `--many 60` home, twice in one process, then a fresh `talpy_den.py`; the 1,200-transcript home only for the cost test, run on request);
  - `a transcript appended between two checks is seen by the second` (one that isn't its folder's newest, its folder's mtime unchanged);
  - `a new transcript file and a removed one are seen by the next check`;
  - `a check where nothing changed costs at most 20 ms of CPU with 1,200 transcripts` (median of 20 after 5, `time.process_time`; skipped unless `TALPY_DEN_REALTIME=1`, as the scroll tests).
- [x] **Step 3: Implement the cut.** Python 3.7.
- [x] **Step 4: Measure again**, as Step 1. The report gives before and after.
- [x] **Step 5:** the four checks, and `iso env TALPY_DEN_REALTIME=1 python3 -m unittest discover -s tests -p test_status_cost.py` (inside `iso`, whose `env -i` drops a variable set before it; `-m unittest tests.…` can't import the tests' `claude_guard`). Commit: "A status check where nothing changed costs … ms, not …, with 1,200 transcripts: …"

**What only the owner's desktop shows:**
- The worker's CPU on the owner's own files (Task 37).
- With the owner's go-ahead, `status_cost.py ~ --checks 20` on their own home. It reads what the widget reads every 2 s and writes the same caches, it sends nothing anywhere, and it prints only times and function names.

**Clients:**
- VS Code and the app: the same checks, cheaper.
- GNOME and Plasma: they run `talpy_den.py` too. Their output is unchanged (the first test). They start a Python for each check (`poll.py`), so a cache kept between checks is the worker's alone; they gain what the cut saves within one check.

---

### Task 29: The app's tests in one run

**Model:** mechanical.

**What it adds:** `npm test` in `app/` passes in one run. Today a different timing test fails each time the files run at once: real Electron windows count paints while they starve each other. The core's one timing test that "needs the CPU to itself" gets a bound that holds under the other suites' load.

**Files:**
- Modify: `app/package.json` (`test`'s last command becomes `node --test --test-concurrency=1 "out/test/**/*.test.js"`; the two builds before it stay), and the core's test that fails under load (found by running the core's suite while the app's runs).

- [x] **Step 1:** find the core's timing test. Run `iso bash -c 'cd core && npm test'` five times while `iso bash -c 'cd app && npm test'` runs; the one that fails is it (likely `notifications.test.ts`'s "expired, with the server heard…", a timing test with sleeps that the week of use saw fail under load).
- [x] **Step 2:** change the two. The core's test measures its own baseline first and bounds against it, or checks an order rather than a time, never a longer fixed sleep. If it's in a test file Task 24 also changes (its Test list), say so in the report: the controller merges 24 first, then 29 on top.
- [x] **Step 3:** the app's suite three times in a row, and the core's five times under load: green. Then the four checks. Commit: "The app's tests run one file at a time, so their paint counts don't starve each other; the core's … test bounds against its own baseline"

**Clients:** tests only.

---

### Task 30: Phone notifications

**Model:** judgment.

**What it adds:** the widget's phone notifications, in the core, with the widget's texts and rules:
- once the screen has been locked for "Away minutes", a chat that begins to need you goes to the phone;
- with `phoneFinished`, a chat whose turn ends after at least "Notify done min seconds" goes too, and so does one a usage limit or an expired login stops;
- through `jump.py --phone TEXT [--device ID]`;
- only the app's leading session sends, never for a chat with Notify me off, never in the demo.

**Files:**
- Create: `core/src/phone.ts`, `core/test/phone.test.ts`.
- Modify: `core/src/transitions.ts` (`Changes.alerts`, carried by `mergeChanges` as `waited` is: `dashboard.ts` merges `track`'s changes with `limitResets`' and `overlaps`' before `react`), `core/src/dashboard.ts` (`react` tells the phone).
- Test: `core/test/transitions.test.ts`, `core/test/dashboard.core.test.ts`.

**Interfaces:**
- Consumes: Task 24's getters; `AwayWatch.holding`; `Notifier.isLeader()`; `Backend.action("jump.py", …)`.
- Produces:
  ```ts
  // core/src/transitions.ts
  // Changes gains: the chats that began to need you this poll, past the minute's quiet,
  // not put aside, not quiet (the points where the waiting pet event is made)
  alerts?: { id: string; session: Session; host?: string }[];
  // core/src/phone.ts
  export function phoneWaitingText(s: Session, host?: string): string;
  //   "Claude: <name>[ · <host>] needs you[ (<detail>)] · <cwdShort>"
  export function phoneFinishedText(f: Finished): string;
  //   "Claude: <name>[ · <host>] finished | failed | was stopped | hit the usage limit
  //    | stopped, the login expired[ (<stop text or detail>)] · took <duration>"
  export interface PhoneRules { on: boolean; finished: boolean; away: boolean; minMs: number }
  export function phoneTexts(changes: Changes, r: PhoneRules): string[];   // [] unless on && away; finished ones only with r.finished and took >= minMs; none quiet
  export class Phone implements Disposable {
    constructor(send: (text: string, device: string) => Promise<{ ok: boolean; message: string }>, log: (m: string) => void);
    tell(texts: string[], device: string): void;   // one jump.py at a time, in order; a failure logged once per message kind, never the text
  }
  ```
  - `Dashboard.react` computes `phoneTexts`. Only when there are some does it ask `notifier.isLeader()`, and it sends only from a session whose client is `"app"`. VS Code's settings have no phone keys, so they're off there anyway.
  - The words are the widget's (`main.qml` `alertWaiting` and `turnEnded`), with `duration` from `shared/model.ts`.

- [x] **Step 1: Write the failing tests.**
  - `phone.test.ts`:
    - `the texts are the widget's` (waiting with and without a detail, on a host; finished, failed, stopped, limit, login);
    - `nothing while not away, or with the setting off`;
    - `a finished turn only with phoneFinished and long enough`;
    - `a chat with Notify me off: nothing`;
    - `sends go one at a time, in order; a failure is logged once, never the text`.
  - `transitions.test.ts`: `alerts: a chat that begins to wait, once within the minute's quiet; one put aside or quiet isn't listed`.
  - `dashboard.core.test.ts`, the Dashboard on a FakeHost with the stub notifier its tests use, and a backend whose `action` notes each `jump.py --phone` (no Python, no `kdeconnect-cli`). The phone is told in `Dashboard.react`, which `notify.core.test.ts` (the Notifier alone) never runs:
    - `one ping per chat that begins to wait; within the minute's quiet, none again`;
    - `VS Code's session never pings the phone`;
    - `only the leader pings` (the notifier's `isLeader` false: none);
    - `the demo pings nothing`.
    (The last three are guards: green before the change too, as nothing pings before it; the demo never reaches `react` at all.)
- [x] **Step 2:** run them. Expected: they fail, but the three guards.
- [x] **Step 3: Implement.**
- [x] **Step 4:** the four checks. Commit: "Phone notifications in the app, as the widget sends them: …"

**What only the owner's desktop shows:** a waiting chat reaching the phone after the screen has been locked for five minutes, and a finished one with `phoneFinished`. While both run, the widget pings too (question Q4).

**Clients:**
- VS Code: shares `transitions.ts` (`alerts` added; its notices unchanged) and `dashboard.ts`. It never sends: no phone settings, and the client check.
- GNOME: nothing.
- Plasma: the widget keeps sending its own.

---

### Task 31: Talpy Chat in the desktop's fonts

**Model:** judgment.

**What it adds:** in the app, "Chat font: Terminal font" means the desktop terminal's font (`pane.py --terminal-font`: Konsole's profile, or the terminal the desktop names), and "Interface font" means the desktop's (Plasma's `kdeglobals` `[General] font`, GNOME's `org.gnome.desktop.interface font-name`), as the widget's "terminal" and "desktop". Each is given as a CSS family with its generic fallback (`"Hack", monospace`, `"Noto Sans", sans-serif`). The terminal's font is found again when an app window gains the focus, at most once a minute, so a font changed in Konsole reaches open chats.

**Files:**
- Create: `core/src/platform/linux/fonts.ts`, `core/test/fonts.test.ts`.
- Modify:
  - `core/src/app/settingsFile.ts`: `other()` and `watchOther()` answer the two keys from a `DesktopFonts`.
  - `core/src/settings.ts`: `chatFont()`'s "ui" reads `other("talpyDen.app", "uiFontFamily", "")`, and `CHAT_FONT_KEYS` gains `"talpyDen.app.uiFontFamily"` (`ChatPanes` posts `font` only on a change of those keys: `chatPanes.ts`'s `watchOther(CHAT_FONT_KEYS)`).
  - `core/src/host.ts`: `OTHER_SETTINGS` gains `"talpyDen.app.uiFontFamily"`.
  - `app/src/main/session.ts`: attaches `DesktopFonts` to the settings file, and refreshes on focus (`host.focus.onDidChange`). It's given `host: HostServices`, so it attaches where `host.settings instanceof SettingsFile`; `main.ts` stays Task 33's in this wave.
- Test: `core/test/settings.test.ts`, `core/test/settingsFile.test.ts`, `core/test/remoteHost.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // core/src/platform/linux/fonts.ts
  export interface DesktopFontsOptions { env: Readonly<NodeJS.ProcessEnv>; python: () => string; codeDir: string; log: (m: string) => void }
  export class DesktopFonts implements Disposable {
    constructor(o: DesktopFontsOptions);
    terminal(): string;              // CSS family, "" while unknown
    ui(): string;
    refresh(): Promise<void>;        // at most one at a time; a change fires onDidChange
    refreshIfOlder(ms: number): void;
    readonly onDidChange: Event<("terminal.integrated.fontFamily" | "talpyDen.app.uiFontFamily")[]>;
  }
  export function cssFamily(family: string, generic: "monospace" | "sans-serif"): string;   // quoted, escaped, then the generic
  // core/src/app/settingsFile.ts
  useDesktopFonts(fonts: DesktopFonts): Disposable;
  ```
  The flow, in process and across the connection:
  - `SettingsFile.other("terminal.integrated", "fontFamily", f)` gives `fonts.terminal() || f`.
  - The existing `watchOther(OTHER_SETTINGS)` in `serveHost` carries a change to the core.
  - `ChatPanes` posts `font` to open chats, as it does today.

- [x] **Step 1: Write the failing tests.**
  - `fonts.test.ts`: `the terminal's from pane.py, the interface's from kdeglobals or gsettings, each with its generic` (a made-up `konsolerc` and profile, a `kdeglobals`, and a stub `gsettings`); `a family with a quote is escaped`; `refresh runs one pane.py at a time and fires only on a change`.
  - `settings.test.ts`: `chatFont "ui" is the desktop's in the app and "" in VS Code` (FakeHost with and without the other key).
  - `remoteHost.test.ts`: `a found font reaches the core and the open chats` (the core's ChatPanes posts `font` after the app's SettingsFile fires).
- [x] **Step 2:** run them. Expected: they fail.
- [x] **Step 3: Implement.**
- [x] **Step 4: Render:** a chat in the app's chat page with each Chat font choice, in a made-up home whose Konsole profile names "DejaVu Sans Mono". Screenshots side by side; the conversation is in that font with "Terminal font".
- [x] **Step 5:** the four checks. Commit: "Talpy Chat in the app speaks in the desktop's fonts, as the widget's: …"

**What only the owner's desktop shows:** the chat in the owner's Konsole font; a change of it in Konsole reaching an open chat once its window is focused again.

**Clients:**
- VS Code: `chatFont()`'s "ui" reads a key VS Code doesn't have, so "" as before; its "terminal" and "editor" are unchanged. `OTHER_SETTINGS` gains a key VS Code's window answers with its fallback.
- GNOME: the app on GNOME reads gsettings.
- Plasma: nothing.

---

### Task 32: The Accounts page

**Model:** judgment.

**What it adds:** the widget's Accounts settings page as the last section of the app's settings page:
- "On:" This computer and each SSH host and container shown;
- a card per account:
  - its Default tag, "plain claude", and its login (as `accountDetail` says it);
  - Make Default, Log in…, Log out…, Hide/Show, Remove…;
  - the claude-NAME command switch;
- the Add an account form: a name with its problem as you type, the Settings choice "Shared with X" or "Claude's defaults, nothing shared", the claude-NAME command switch, and Add and Log In….

All of it is the core's `Accounts` operations, made public. Log out and Remove ask with the core's modal messages, as today. The page asks again after each act and when the window gets the focus back (a login done in the browser): no polling.

**Files:**
- Create: `vscode/webview/components/AccountsPage.tsx`, `vscode/webview/util/accountsPage.ts`, `vscode/test/accountsPage.test.ts`.
- Modify:
  - `core/src/accounts.ts`: the operations made public; `AccountInfo` moves to `shared/types.ts`, and `accountDetail` to `shared/model.ts` (its one `CLIENT_WORDS` word written there), both re-exported here. The page can't import `accounts.ts` or `clientWords.ts`: the webview's type-check has no Node types and takes only `core/src/shared` (`vscode/webview/tsconfig.json`).
  - `core/src/shared/types.ts`: `accountsPage` kinds.
  - `core/src/dashboardPages.ts`: routes them to `extras.accounts` (Task 24 handed it over).
  - `vscode/webview/components/SettingsPage.tsx`: the Accounts section, last, in the section list.
  - `vscode/webview/main.tsx`: its message switch hands `accountsPage` to the page (as Task 24's `settingRow`).
- Test: `core/test/accounts.core.test.ts`.

**Interfaces:**
- Consumes: Task 24's `extras` in `DashboardPages`.
- Produces:
  ```ts
  // core/src/shared/types.ts
  export interface AccountInfo { /* as accounts.ts has it today */ }
  export type AccountAct = "default" | "login" | "logout" | "remove" | "hide" | "show" | "command" | "noCommand";
  // WebviewMessage +=
  //   { type: "accountsPage"; act: "load"; host: string | null }
  //   | { type: "accountsPage"; act: AccountAct; host: string | null; key: string }
  //   | { type: "accountsPage"; act: "add"; host: string | null; add: { name: string; shareFrom: string; command: boolean } }
  // HostMessage +=
  //   { type: "accountsPage"; host: string | null;
  //     on: { host: string | null; label: string; container: boolean }[];
  //     accounts: AccountInfo[] | null; linked: boolean; canDefault: boolean; busy: boolean; problem?: string }
  // core/src/accounts.ts
  listOn(host?: string): Promise<{ accounts: AccountInfo[]; linked: boolean; canDefault: boolean } | { problem: string }>;
  act(act: AccountAct, key: string, host?: string): Promise<void>;   // the existing flows: logout and remove ask first
  addNamed(add: { name: string; shareFrom: string; command: boolean }, host?: string): Promise<void>;   // add()'s last two steps
  // vscode/webview/util/accountsPage.ts
  export function cardLines(a: AccountInfo, shell: Shell): { title: string; tags: string[]; detail: string };
  export function cardButtons(a: AccountInfo, ctx: { canDefault: boolean; shownCount: number }): { id: AccountAct; label: string; enabled: boolean; tip: string }[];
  ```
  The words and enabled rules are the widget's `configAccounts.qml`, in the app's words (`accountDetail(a, "app")` and the page's `util/words.ts` for the `app` shell: no "VS Code's Claude"). Each tooltip is the widget's.

- [x] **Step 1: Write the failing tests.**
  - `accounts.core.test.ts`:
    - `listOn gives the accounts of this computer or a host`;
    - `act runs accounts.py's flag for each act; logout and remove ask first and do nothing on Cancel`;
    - `addNamed adds, then opens the login's terminal`;
    - `VS Code's quick-pick flows are unchanged` (the existing tests stay as they are).
  - `accountsPage.test.ts`:
    - `the card's lines and tags as the widget's`;
    - `Make Default is off on the default, and while canDefault is false`;
    - `Log out… is off while chats run on it, with the widget's tip`;
    - `Hide is off on the default and on the last one shown`;
    - `the name's problem as you type` (`accountNameProblem`).
- [x] **Step 2:** run them. Expected: they fail.
- [x] **Step 3: Implement.** The page draws in VS Code's settings look (the settings page's row styles, its buttons and checkboxes); nothing styled for the app alone.
- [x] **Step 4: Render:** the Accounts section with the demo's two accounts and a host, light and dark, 440 px and 1000 px.
- [x] **Step 5:** the four checks. Commit: "The app's settings page has the Accounts page, as the widget's: …"

**What only the owner's desktop shows:** Log in… opening the desktop terminal with Claude's login; Make Default switching plain claude; an SSH host's accounts.

**Clients:**
- VS Code: `accounts.ts`'s quick-pick flows are unchanged (the same tests). `AccountInfo` only moves. VS Code never posts `accountsPage`.
- GNOME and Plasma: nothing.

---

### Task 33: Windows nobody sees draw nothing

**Model:** judgment, the strongest.

**What it adds:** on KDE (Wayland and X11), the KWin script tells the app, through its bus name (Task 25), when one of its windows can't be seen. Each such window draws nothing, and the core reads nothing for it, as when hidden. A window can't be seen when it is:
- minimized (by the task bar, a shortcut, the desktop's title bar);
- on another virtual desktop or activity;
- hidden by Show Desktop;
- covered entirely by windows above it.

Seen again, the window draws the newest at once.

**Files:**
- Create: `app/src/main/kwin.ts`, `app/test/kwin.test.ts`, `tools/kwin/nested.sh`.
- Modify:
  - `core/src/platform/linux/windowPlaces.ts`: the script tells, `SEEN_JS`, `placesWanted` becomes KDE with `place` only on Wayland, and `KWinPlaces` gains `onDidLoad` (fired after each load and reload; it has none today), which `AppKWin` takes as `loaded`.
  - `app/src/main/pageWindow.ts`: `kwinSeen`, and `windowsShown`.
  - `app/src/main/main.ts`: starts `AppBus` on KDE, then `AppKWin`, then `startPlaces` with the bus (the bus connects asynchronously: windows shown meanwhile are mapped as the script starts).
- Test: `core/test/windowPlaces.test.ts`, `app/test/windows.test.ts`.

**Interfaces:**
- Consumes: `AppBus` and `APP_BUS` (Task 25); `cover.mjs`'s `covers` (as the reference for the test only).
- Produces:
  ```ts
  // core/src/platform/linux/windowPlaces.ts
  export type KWinWord =
    | { kind: "added"; id: string; caption: string; existing?: true }   // Ask: answered {} here; Task 36 answers a place. existing: told for each of the app's windows already there as the script starts
    | { kind: "seen"; id: string; seen: boolean }      // Tell, only on a change
    | { kind: "gone"; id: string };                    // Tell; Task 36 adds its place
  export const SEEN_JS: string;   // the script's seenOf(w, windows, now) and covers(rects, r, slack): plain ES2017 text, the same text the tests run
  // PlacesWant gains: bus: typeof APP_BUS | null; place: boolean
  // app/src/main/pageWindow.ts
  export const windowsShown: Event<PageWindow>;   // fired as a PageWindow is shown (Task 36 keys places by it too)
  // viewed() takes kwinSeen?: boolean | null; visible is false while kwinSeen === false
  // app/src/main/kwin.ts
  export class AppKWin implements Disposable {
    constructor(o: { bus: AppBus; loaded: Event<void>; log: (m: string) => void });   // loaded: KWinPlaces' onDidLoad, each (re)load
    // added: the window shown most recently (within 2 s) whose title is the caption and has no KWin id is it
    // seen: that window's viewed({ kwinSeen }); gone: forgotten, and that window's viewed({ kwinSeen: null }) (a new KWin window starts seen: the script tells only changes)
    // the bus lost, or the script loaded again: every window viewed({ kwinSeen: null }); an existing added is mapped by title among the windows with no KWin id (two of one title: neither, both stay seen)
  }
  ```
  - **The script's rules:**
    - a window of the app is unseen when it is minimized, not on the current desktop (and not on all), not in the current activity, or `hiddenByShowDesktop`;
    - or when the frames of the windows above it in `workspace.stackingOrder` cover it with 4 px of slack. Those windows are normal or dialog windows that are themselves not minimized, on the current desktop and activity, and opaque (`opacity` 1: one KWin makes see-through leaves what's under it in sight).
  - **Recomputed on KWin's signals only:**
    - `workspace.stackingOrderChanged`, `windowAdded` and `windowRemoved`;
    - `currentDesktopChanged`, `currentActivityChanged` and `showingDesktopChanged`;
    - each window's `frameGeometryChanged`, `minimizedChanged`, `desktopsChanged` and `activitiesChanged` (all in libkwin.so.6 6.8.3), the windows already there as the script starts included.

    Only the app's windows are tested, and only a change is told.
  - **KWin 6.8.3's API names**, found in `libkwin.so.6` for this plan: `callDBus`, `stackingOrder`, `stackingOrderChanged`, `showingDesktopChanged`, `hiddenByShowDesktop`. Step 1 confirms them at run time.

- [x] **Step 1: Write `tools/kwin/nested.sh` and the spike.** The script, in order:
  - takes `iso`'s environment (`env -i`, stand-ins, `--core=1:1`);
  - starts a private bus with `dbus-run-session --config-file` (no service folders; the environment set on that command);
  - inside it, runs `kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --no-kactivities --output-count 2 --socket wayland-td3b`, with `KDE_DEBUG=1` and `QT_FORCE_STDERR_LOGGING=1`;
  - runs the app from the checkout on that socket (`WAYLAND_DISPLAY=wayland-td3b`, `--ozone-platform=wayland`, `XDG_CURRENT_DESKTOP=KDE`: `env -i` dropped it, and `isKde` reads it) with `TALPY_DEN_CORE=off`, a made-up home and a failing `claude`.

  A probe script loaded first prints which API names exist, and whether `callDBus`'s last-argument callback gets the reply; a test connection on the private bus checks that the script's call comes from `org.kde.KWin`'s owner. Write all three in the report. If the callback isn't there, or the sender isn't KWin's owner, stop and say so: Task 36's design and Task 25's guard need them.
- [x] **Step 2: Write the failing tests.**
  - `windowPlaces.test.ts`:
    - `the script's covers agrees with cover.mjs on random windows` (1,000 seeded cases);
    - `seenOf: minimized, another desktop, Show Desktop, covered by two windows together: unseen`;
    - `a window with a strip showing is seen` (5 px of it, past the 4 px slack);
    - `the script is told only changes`;
    - `placesWanted: KDE on X11 and Wayland, places on Wayland only` (the existing `none on X11, GNOME or another desktop: nothing asked` becomes: on KDE's X11, loaded with no place; GNOME or another desktop, nothing asked).
  - `kwin.test.ts`, a fake `AppBus`:
    - `added maps KWin's id to the window shown under that title`;
    - `two windows of one title shown one after the other each get their own id`;
    - `seen false makes the window unseen; true seen again`;
    - `the word from KWin lost: every window counts as seen again`;
    - `a window shown again under a new KWin id is mapped anew`;
    - `a window hidden while unseen and shown again is seen till KWin says otherwise`;
    - `windows up before the script loaded are mapped as it starts`.
  - `windows.test.ts`, on the Electron stub (AppKWin on a fake `AppBus`): `a window KWin says nobody sees is told it's hidden and isn't read for, and is told it's seen again once KWin says so` (the dashboard's page told `visible: false`, a chat's surface not visible). That a page told hidden draws nothing is `chatPage.test.ts`'s; the real paints are Step 5's, in the nested KWin.
- [x] **Step 3:** run them. Expected: they fail.
- [x] **Step 4: Implement.** The script stays a loop over windows per signal, with no timer and no polling.
- [x] **Step 5: In the nested KWin** (Step 1's harness), with a working chat window open: minimize it from KWin (`workspace.activeWindow.minimized = true` from a test script), cover it with a second window, switch desktops, Show Desktop. Each time:
  - the page is told unseen within a frame;
  - its paints drop to 0;
  - it comes back.

  Write the log lines in the report. Also measure KWin's own CPU during a 10 s scripted drag of another window over the app's windows, with the script and without it: the report gives both.
- [x] **Step 6:** the four checks. Commit: "The app's windows draw nothing while KDE minimizes them, another desktop shows, or windows cover them all: KWin's script tells the app through its bus name…"

**What only the owner's desktop shows:**
- A working chat window behind another window: 0 repaints (Task 37's table).
- Minimized from the task bar: 0; back at once.
- KWin's CPU while dragging windows around: no visible change.

**Clients:**
- VS Code: nothing; VS Code's windows are its own.
- GNOME: no KWin, so nothing changes; release 4's extension may tell it.
- Plasma: the widget's `CoverWatch` stays.

---

### Task 34: The global shortcut

**Model:** judgment.

**What it adds:** the widget's keyboard shortcut in the app, through Electron's `globalShortcut` (X11: a key grab; Wayland: the GlobalShortcuts portal, see "Electron 45 and global shortcuts on Wayland"). The key is `shortcutKey`, Ctrl+Alt+Shift+C by default (VS Code's key for Go to the Chat That Needs You; question Q2). Pressed:
- with `shortcutGoesToChat` it goes to the chat that needs you (`nextChat`; pressed again within 30 s, the next one), in Talpy Chat with `shortcutTalpyChat`, else in its own window. With none, it shows the dashboard.
- without, it shows the dashboard, or hides it when it's shown and focused (as a tray click).

A key that can't be taken is said once in the log.

**Files:**
- Create: `core/src/app/shortcut.ts`, `core/test/shortcut.test.ts`, `app/src/main/shortcut.ts`, `app/test/shortcut.test.ts`.
- Modify: `app/src/main/main.ts` (makes `AppShortcut` once the app is ready, and disposes it at quit), `core/src/app/schema.ts` (`problemWith` refuses a `shortcutKey` that `acceleratorProblem` refuses).

**Interfaces:**
- Consumes: Task 24's getters; the tray's session runner and `pages`.
- Produces:
  ```ts
  // core/src/app/shortcut.ts
  export type ShortcutAct = { call: "nextChat"; needsYou: boolean } | { show: "dashboard" };
  export function shortcutAct(goesToChat: boolean, inTalpyChat: boolean): ShortcutAct;
  export function acceleratorProblem(key: string): string | null;   // Electron's accelerator grammar; "" is none, no problem
  // app/src/main/shortcut.ts
  export interface GlobalShortcutLike { register(key: string, fn: () => void): boolean; unregisterAll(): void }
  export class AppShortcut implements Disposable {
    constructor(o: { gs: GlobalShortcutLike; key: () => string; onDidChange: Event<void>; press: () => void; log: (m: string) => void });
    // registers key() at once and again on a change (unregisterAll first); "" registers nothing
  }
  ```
  - `acceleratorProblem` also checks the settings value: `schema.ts`'s `problemWith` (which AppHost's `setting` and `SettingsFile`'s reading use) calls it for `shortcutKey`. `core/src/app/shortcut.ts` has no import, as `schema.ts` has none: the pages read `schema.ts`, and their type-check has no Node.
  - The settings page's row says, in its description, that on Plasma's Wayland the key is kept in System Settings.

- [x] **Step 1: Write the failing tests.**
  - `shortcut.test.ts` (core):
    - `the act: to the chat in its window, in Talpy Chat, or the dashboard`;
    - `accelerators: Ctrl+Alt+Shift+C and Super+F12 are fine; "Ctrl+", "Foo+X" and "Ctrl+Alt+Shift+C+D" aren't; "" is none`.
  - `shortcut.test.ts` (app, a fake `GlobalShortcutLike`):
    - `registers the setting's key, and again when it changes`;
    - `a key taken by another app is said once`;
    - `"" registers nothing; quit unregisters all`;
    - `a press runs nextChat with needsYou from the setting`.
- [x] **Step 2:** run them. Expected: they fail.
- [x] **Step 3: Implement.** The press goes through the tray's session runner (the same `run(call, label)`), so a failure is said as the tray's are.
- [x] **Step 4:** the four checks. Commit: "The app's global shortcut goes to the chat that needs you, as the widget's: …"

**What only the owner's desktop shows:**
- On Plasma 6 Wayland: the installed app's shortcut is in System Settings → Shortcuts → Talpy Den with Ctrl+Alt+Shift+C (or none where that's taken), and pressing it goes to the waiting chat, then the next.
- The widget's own key keeps working beside it.
- `npm start` from a checkout gets no shortcut (no installed desktop file), as expected.

**Clients:**
- VS Code: nothing. Its own keys work in its own windows. While the app runs, its global Ctrl+Alt+Shift+C takes the key everywhere, VS Code included; both do the same.
- GNOME 48+: asks once for consent.
- Plasma: the widget's own shortcut stays.

---

### Task 35: Plasma's touches on desktop notifications

**Model:** judgment, the strongest.

**What it adds:** for a chat's desktop notification (the app, no window of it focused), as the widget's:
- **a pose:** with `showPet`, Talpy in a pose for the kind (`oncall`, `trophy`, `sad`, `limit`, `error`) in place of the app's icon. Without it, and for every notification that isn't a chat's (the Monday recap, an error), the app's icon stays, as today.
- **the inline reply:** KDE's reply field where the server's capabilities have `inline-reply`: an action keyed `inline-reply` (labelled "Reply") with the hints `x-kde-reply-placeholder-text` and `x-kde-reply-submit-button-text`, answered by `NotificationReplied`, in place of the "Reply…" button that brings up the dashboard's input. The reply's text is never logged.
- **one notification per chat:** the next one replaces the last (`replaces_id`), and the last's buttons answer nothing.
- **a waiting one closed** once its chat stops waiting (`CloseNotification`).

In-window toasts stay as VS Code's.

**Files:**
- Modify:
  - `core/src/host.ts`: `notice?`, `withdraw?`, and their types.
  - `core/src/notify.ts`: `poseOf`, the `notice` path, `settle`.
  - `core/src/dashboard.ts`: calls `settle` with the rows waiting now (every source's, keyed by `petKeyOf` as the notices are, inside `react`'s try); `dashboard.core.test.ts`'s stub notifiers gain `settle() {}`.
  - `core/src/app/appHost.ts`: `notice` and `withdraw`.
  - `core/src/platform/linux/notifications.ts`.
  - `core/src/remote/methods.ts`, `remoteHost.ts`, `serveHost.ts`: `host.notice` and `host.withdraw`, for an app window only.
  - `core/esbuild.mjs` and `app/esbuild.mjs` (its `backend()`, which makes the app's `dist/core`, the rpm's `resources/core`): each copies `package/contents/pets/notify-*.svg` into `pets/` beside `code/`. With `core/esbuild.mjs` alone, the app's `codeDir/../pets` isn't there and every notification quietly keeps the app's icon.
  - `core/test/fakeHost.ts`: `notice` and `withdraw` only on a FakeHost made with `{ notices: true }` (recorded as `notices` and `withdrawn`), so every existing test's FakeHost, VS Code's and the app's, keeps `message` and its `recorded.messages`.
  - `core/test/support/fakeShell.ts`: `FakeNotices` takes the new `Notices` (`close`, `inlineReply`, and a `Notice`'s `key`, `icon` and `reply`).
- Test: `core/test/notifications.test.ts`, `core/test/notify.core.test.ts`, `core/test/appHost.test.ts`, `core/test/remoteHost.test.ts`, `app/test/rpm.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // core/src/host.ts
  export type NoticeKind = "waiting" | "done" | "stopped" | "overlap" | "reset" | "digest";
  export type NoticePose = "oncall" | "trophy" | "sad" | "limit" | "error";
  export interface NoticeRequest {
    key: string; kind: NoticeKind; level: MessageLevel; title: string; text: string; actions: string[];
    icon: string | null;                                 // a pose's picture, an absolute path; null: the app's icon
    reply?: { placeholder: string; submit: string };     // "Reply to <name>…", "Send": where the buttons have "Reply…"
  }
  export type NoticeAnswer = { action: number } | { reply: string } | null;
  // HostServices gains:
  //   notice?(n: NoticeRequest): Promise<NoticeAnswer>;   (the app's; VS Code's host has none)
  //   withdraw?(key: string): void;
  // core/src/notify.ts
  export function poseOf(kind: NoticeKind, s: Session | null): NoticePose;
  //   waiting, overlap → oncall; done → failed ? sad : trophy; stopped → limit ? limit : error;
  //   reset → trophy; digest → someone waits ? oncall : trophy
  // Notifier.settle(waiting: ReadonlySet<string>): void
  //   a waiting notice's key no longer in the set: withdraw(key)
  // core/src/platform/linux/notifications.ts
  // Notice gains: key?: string; icon?: string; reply?: { placeholder: string; submit: string }
  // show(): number | null | "unshown" | { reply: string }
  // close(key: string): void
  // inlineReply(): Promise<boolean>   (GetCapabilities, asked once)
  ```
  - **The Notifier:** where `host.notice` exists, it shows a chat's notice through it, keyed by `Notice.key`. The icon is the pose's file, `path.join(codeDir, "..", "pets", "notify-<pose>.svg")` when `showPet` is on and the file is there. The `Reply…` button carries `reply`. The answer is mapped back to the same flows (Allow, Deny, Reply, Open). An inline `{reply}` goes straight to `panes.reply`.
  - **AppHost.notice:**
    - a focused page: the in-window toast, through `message` as now (no replace, no reply field);
    - else the desktop: `show` with `key`, `icon` and `reply`. Where the server has no inline reply, the buttons stay as they are.
  - **DesktopNotifications:**
    - a new notification with the key of one still open: `replaces_id` that id, and the old one's answer resolves `null`;
    - `close(key)`: `CloseNotification`, resolving `null`;
    - the pose as `app_icon` in a `file://` URI, the desktop entry hint kept, so Plasma shows Talpy as the widget's notifications do;
    - `NotificationReplied (uint32 N, 'text')` parsed with GVariant's escapes.
  - **Across the connection:** `RemoteHost.notice` and `withdraw` exist only when the hello's client is `"app"`, so VS Code's connected window keeps `message`.

- [x] **Step 1: Write the failing tests.**
  - `notifications.test.ts`, with the stub `gdbus` of release 3, which also answers `GetCapabilities` (with `inline-reply` and without) and logs `CloseNotification`:
    - `a chat's next notification replaces its last: the last answers null`;
    - `close(key) closes it, and it answers null`;
    - `an inline reply comes back as its text, escapes undone` (`it's "fine" \ ok`);
    - `no inline-reply capability: no reply field, the buttons as given`;
    - `a pose's picture is the notification's icon; with none, the app's`.
  - `notify.core.test.ts`:
    - `an inline reply is sent to the chat once`;
    - `a waiting notification is closed once its chat stops waiting`;
    - `the pose follows the kind, and showPet off gives the app's icon`;
    - `VS Code's host: toasts as before` (the parity scenario's messages unchanged; a guard, green before the change too).
  - `appHost.test.ts`: `a focused page gets the toast; no focused window, the desktop with key, icon and reply`.
  - `remoteHost.test.ts`: `notice and withdraw cross the connection for the app's window only`.
  - `rpm.test.ts`: `the build puts the poses beside the core's code` (`dist/core/pets/notify-oncall.svg`, beside its existing `dist/core/talpy-den-core.js` check, so it runs in every `npm test`); the rpm-gated list gains `/opt/talpy-den/resources/core/pets/notify-oncall.svg`.
- [x] **Step 2:** run them. Expected: they fail.
- [x] **Step 3: Implement.**
- [x] **Step 4:** the four checks. Commit: "The app's desktop notifications are the widget's: Talpy in a pose, KDE's reply field, one per chat, and a waiting one closed once answered…"

**What only the owner's desktop shows:**
- the pose in Plasma's notification;
- the reply field and Send reaching the chat;
- a waiting chat's notification replaced by its next one, and gone once answered in the chat or the app;
- the Monday recap still with the app's icon.

**Clients:**
- VS Code: shares `notify.ts`, `host.ts`, `dashboard.ts` and the remote files. VS Code's host has no `notice`, so its toasts are unchanged (its parity test). `settle` does nothing without `withdraw`.
- GNOME: the app's notifications on GNOME: no inline reply (no capability); replace and close work (the spec's).
- Plasma: nothing.

---

### Task 36: Chat windows come back where they were

**Model:** judgment, the strongest.

**What it adds:**
- **Kept places:** a chat's window reopened later, also after the app restarts, comes back where that chat's window was: its screen, its place and its size, maximized or not, on all desktops or not. It's keyed by the chat's id (and host), never its title. The dashboard's place is kept across restarts too.
- **Beside the dashboard:** a chat with no kept place opens beside the dashboard, on the side with more room and as tall as it, as the widget puts its chat windows beside its popup. That holds while the dashboard is shown and not maximized.
- **Otherwise KWin's own place.**

How:
- **On Wayland:** KWin's script asks the app (`added`, answered with the place or `beside`) and tells it where a window was as it goes (`gone`).
- **On X11:** the app sets the bounds itself, and keeps them as the window moves or resizes (written a second after the last, as the dashboard's `ui.dashboardBounds` is today: that one stays the dashboard's on X11).
- **The places:** kept in `app-state.json` (`ui.places`). At most 50 chats, the one used longest ago dropped first (Q3: the 50 used last). Nothing drops a chat's place for being gone: the app's main process has no list of chats to tell it by (and a gone tile isn't dropped either: it says "This chat is gone.").

**Files:**
- Create: `core/src/app/beside.ts`, `core/src/app/placesKept.ts`, `core/test/beside.test.ts`, `core/test/placesKept.test.ts`.
- Modify:
  - `core/src/platform/linux/windowPlaces.ts`: `added` answered, `gone` with the place, `BESIDE_JS`.
  - `app/src/main/kwin.ts`: answers places.
  - `app/src/main/chats.ts`: a window's place key (a chat that moves to a new id, `rekeyed`, takes its place along); the X11 bounds.
  - `app/src/main/pageWindow.ts`: a window's place (its key and its owner's `placesOf(state)`, given by chats.ts and dashboard.ts), so AppKWin answers and keeps through the window it mapped, and `main.ts` (Task 34's, this wave) isn't touched.
  - `app/src/main/dashboard.ts`: its place key; restore at start.
  - `app/test/electron-stub.ts`: it has `screen.getDisplayMatching` already; only what more the X11 tests need.
- Test: `core/test/windowPlaces.test.ts`, `app/test/kwin.test.ts`, `app/test/chats.test.ts`.

**Interfaces:**
- Consumes: `KWinWord`, `AppKWin` and `windowsShown` (Task 33).
- Produces:
  ```ts
  // core/src/app/beside.ts
  export interface Rect { x: number; y: number; width: number; height: number }
  export const BESIDE_JS: string;   // function beside(anchor, area, want, gap): the widget's paneGeometry, plain ES2017; the script and the tests run this text
  export function besideRect(anchor: Rect, area: Rect, want: { width: number; minWidth: number; minHeight: number }, gap: number): Rect;   // BESIDE_JS, evaluated
  // core/src/app/placesKept.ts
  export interface KeptPlace {
    frame: Rect; screen: string; maximize: number; fullScreen: boolean;
    onAllDesktops: boolean; allActivities: boolean; keepAbove: boolean; keepBelow: boolean; at: number;
  }
  export type PlaceKey = "dashboard" | `chat:${string}`;   // chat:<host>|<chatId or sessionId>
  export class PlacesKept {
    constructor(state: StateFile);   // made through placesOf(state): one per state file (AppChats', AppPages' and AppKWin's the same), as settingsOf(host)
    get(key: PlaceKey): KeptPlace | undefined;
    set(key: PlaceKey, p: KeptPlace): void;
    prune(): void;   // at most 50 chats, the one used longest ago first; the dashboard's is never dropped
  }
  // KWinWord's "added" is answered { place?: KeptPlace; beside?: { width: number; minWidth: number; minHeight: number } }
  // "gone" gains place: KeptPlace; a new Tell, { kind: "moved"; id; place }, as a move or resize ends (interactiveMoveResizeFinished) and as the window is maximized or tiled (maximizedChanged, tileChanged): a window still open as the app quits or the session ends keeps its last place
  ```
  - A tile is never kept: it isn't a window.
  - A place whose screen is gone, or no longer holds it, is left to KWin, as today's script does.
  - The script's own memory places a window at once, as today (the dashboard, and a chat shown again at once); only a window it doesn't place waits for the app's answer, and it is moved as the answer comes (`callDBus`'s reply callback: a plain KWin script has no timer, nor may it). An error (the app gone) calls no callback: KWin's own place stays. Step 4 says whether the answer's move lands before the window's first frame.

- [x] **Step 1: Write the failing tests.**
  - `beside.test.ts`: `beside the dashboard on the side with more room, as tall as it, kept on its screen` (the widget's cases: room on the right, on the left, too narrow for the wanted width, a bottom panel).
  - `placesKept.test.ts`:
    - `kept per chat, at most 50, the oldest dropped`;
    - `the dashboard's place is never dropped`.
  - `windowPlaces.test.ts`:
    - `the script moves a window to the place the app answered`;
    - `beside: the script computes it from the dashboard's frame and the screen's area`;
    - `the script's own memory places a window at once; the app is asked only for one it doesn't place; no answer: KWin's place`;
    - `the app's place on a screen that's gone: KWin places it`.
  - `kwin.test.ts`:
    - `two chats with one name: each window comes back at its own place`;
    - `a renamed chat's window comes back at its place`;
    - `the dashboard comes back where it was after a restart`;
    - `a chat window open as the app quits comes back where it was after a restart`.
  - `chats.test.ts`: `on X11 a chat's window opens at its kept bounds, or beside the dashboard`.
- [x] **Step 2:** run them. Expected: they fail.
- [x] **Step 3: Implement.**
- [x] **Step 4: In the nested KWin** (Task 33's harness), on two screens:
  - open chat A, move it to screen 2, close it, reopen it: same place;
  - quit the app and start it again, reopen A: same place;
  - two chats with one name, each moved, each reopened: each at its own place;
  - a chat never opened, with the dashboard shown: beside it.

  Log the geometry at the window's first frame (the move lands before it's drawn).
- [x] **Step 5:** the four checks. Commit: "A chat's window comes back where that chat's window was, after the app restarts too, and a new one opens beside the dashboard, as the widget's beside its popup…"

**What only the owner's desktop shows:**
- Places on the owner's screens with panels and scaling.
- Maximized ones: a known limit from today's round, a restore going to the screen's corner.
- The first frame not jumping.

**Clients:**
- VS Code: nothing.
- GNOME: Electron's own placement (no KWin); the X11 bounds path applies to GNOME on X11 only.
- Plasma: the widget keeps its own.

---

### Task 37: The budgets again, the docs, the owner's side-by-side check

**Model:** judgment.

**What it adds:** release 3a's Task 15 Step 3 measurements again, with everything on, on the owner's laptop and with their go-ahead. Then the docs, and the owner's side-by-side check against the widget.

**Files:**
- Modify: this plan (its numbers), `docs/features.md`, `docs/how-it-works.md`, `docs/usage.md`, `docs/development.md` (`iso` with `env -i`, `tools/kwin/nested.sh`, the private bus in tests), `docs/privacy.md` (the app's bus name: who may call it, what it hears, nothing kept or sent), `CHANGELOG.md` (`### Highlights` first), `vscode/CHANGELOG.md` (the chat's rows, Task 27).

- [x] **Step 1: Docs.** The waves' lines (the controller wrote them at each merge) read as one. Highlights are for the owner's eye. `tools/check_public.py` stays clean.
- [ ] **Step 2: The measurements**, with the owner's go-ahead.
  - **Method:** 3a Task 15 Step 3's setup and helpers: `fake_chats.py` with `--many 1200`, `threads`, `pss`, KWin's `repaints`.
    - It runs on the owner's session and display, in a made-up home, with a core of its own.
    - It uses the installed rpm built from this branch.
    - It never runs a debugger or `eu-stack`.
  - **The new rows**, besides 3a's table:

    | scenario | measured | target |
    |---|---|---|
    | a working chat window under another window, all of it covered | its repaints and the renderer's CPU over 120 s | 0 repaints, ~0 % |
    | a working chat window minimized from the task bar | the same | 0 repaints; back at once |
    | a working chat of 500 messages, a step every 2 s | the renderer's CPU | under 3 % |
    | the core with one chat working, 1,200 transcripts | the worker's CPU (its pid in the core's tree) over 120 s | under 1 % |
    | KWin while a window is dragged over the app's windows, 20 s | KWin's CPU with the app running and without | within 1 point |
    | the tray glancing while a chat works (week of use) | the app's main process CPU | under 0.5 % |
    | everything on: the dashboard with pets, three chat windows (one working), two tiles, the tray | threads and PSS | the spec's budgets |
  - Each number goes in this plan's notes.
- [ ] **Step 3: The owner's side-by-side check.** With the old widget and the installed rpm running side by side, the owner ticks each (grouped by area; the items after each area's first came from the tasks' and the security fixes' "owner's desktop only" lists):
  - **Phone:**
    - [ ] Settings → Notifications: Phone while away on; Send a Test reaches the phone. Lock the screen 5 minutes, make a chat wait: the phone gets it, from the app and from the widget (Q4).
    - [ ] The phone list shows your own phones, and opening Settings doesn't start KDE Connect (it's asked only as the row comes into view).
    - [ ] Phone finished on: a turn that ends while the screen is locked reaches the phone.
  - **The global shortcut:**
    - [ ] The global shortcut: in System Settings → Shortcuts → Talpy Den. It goes to the waiting chat, then the next; with none, the dashboard.
    - [ ] The first start asks once (Plasma's *Global Shortcuts Requested*): allow it. No question after a restart, nor at login from the autostart entry.
    - [ ] *Shortcut goes to chat* off: the key shows the dashboard, and hides it when it's in front.
    - [ ] On Wayland, what the key brings up comes to the front with the focus.
    - [ ] The widget's own key still works beside it.
    - [ ] The same in KDE's X11 session.
    - [ ] The app run from a checkout (`npm start`) gets no shortcut (a known limit: no installed desktop file for the portal).
  - **Keyboard answers:**
    - [ ] Keyboard answers: switched on in the app's settings; Meta+Alt+Y allows the oldest prompt; the widget's switch shows it on too.
    - [ ] Meta+Alt+N denies it; neither takes a prompt that came up less than 2 s before, nor one whose chat no longer waits.
  - **Desktop notifications:**
    - [ ] A desktop notification shows Talpy in his pose; the reply field sends; a chat's next one replaces its last; a waiting one goes once answered.
    - [ ] After a chat's notification expired, its next one pops up again.
    - [ ] Snooze or Mark as done on a waiting chat closes its notification.
    - [ ] On GNOME: no reply field; its Reply brings up the dashboard's box.
  - **Fonts:**
    - [ ] Talpy Chat in the Konsole font (Chat font: Terminal font); Interface font in Plasma's.
    - [ ] A font changed in Konsole's profile reaches an open chat as you come back to one of the app's windows.
  - **Windows' places:**
    - [ ] A chat's window reopened: where it was, after a restart too; a new one beside the dashboard.
    - [ ] With panels and display scaling (fractional too), a window comes back at its place and size.
    - [ ] Two chats of one name each come back at their own place.
    - [ ] A window whose place comes late: does its first frame show at KWin's place before it moves, or does KWin's open animation hide it? (Open questions.)
    - [ ] Known limits, to see once: a maximized window restored goes to the screen's corner; the dashboard at start is placed only if KWin's script loaded before it showed.
  - **Windows nobody sees:**
    - [ ] A working chat window behind another one, and minimized from the task bar: Talpy holds still, and the renderer's CPU drops (System Monitor).
    - [ ] The same with Show Desktop, and on another desktop; a tray click after Show Desktop brings up a window that draws.
    - [ ] While the app runs, `busctl --user status org.wzaielamri.talpyden.app.Windows` names the app.
    - [ ] Known limit, to see once: an unseen window's thumbnail (Overview, Alt+Tab, the task bar) is stale till it's seen.
  - **Accounts:**
    - [ ] Settings → Accounts: the cards as the widget's page; Make Default, Log in….
    - [ ] Log in… opens a terminal, and the list updates when you come back.
    - [ ] Make Default asks first; Log out and Remove do what they say.
    - [ ] An SSH host's accounts, through On.
    - [ ] A button that can't act says why on hover.
  - **The tray menu:**
    - [ ] The tray menu: the widget's items, the games, Playful Talpy and the usage page under More; the default account's radio.
    - [ ] Plasma draws the radios and the Default Account heading (through its menu protocol; if not, the widget's radio pictures as icons).
    - [ ] More opens as a submenu, and the menu's length is all right.
    - [ ] A radio click asks on the dashboard; Cancel leaves the old default checked.
    - [ ] On GNOME, with the AppIndicator extension.
  - **Speed:**
    - [ ] The renderer's CPU with a long working chat (System Monitor), and a chat-area card's spacing after its last reply.
    - [ ] With your go-ahead: `python3 -I tools/bench/status_cost.py ~ --checks 20`, the worker's cost on your own chats.
  - **Security fixes, on a real desktop:**
    - [ ] SEC-1: in a real tmux chat with the hook on, a prompt is answered from the panel (the hook's call and the transcript's match; if they didn't, the answer would be refused and notified twice, which is safe).
    - [ ] SEC-3: a reply typed into a chat's terminal while a real Claude dialog comes up is held, never Enter on the dialog.
    - [ ] SEC-4: plasmashell restarted while the app has a notification open: its buttons answer nothing afterwards.
  - **Agent panel (a subagent's own chat, Open its chat):**
    - [ ] Open its chat from Talpy Chat's Agents, from a workflow's agent, from a dashboard row and from an app card (a card turns full with the panel); new steps come in live.
    - [ ] In VS Code: Open its chat in a Talpy Chat tab, and from an agent under a chat's row in the side bar.
    - [ ] Close the panel, hide the window, or turn its tile into a card: no `pane.py --agent` keeps running.
    - [ ] Send from the box while a background agent runs: the main chat uses SendMessage, and "From the main chat" shows in the panel.
    - [ ] While the main chat asks for a permission, the box's words wait for its turn's end, never the answer; with a reply of yours already queued, they're refused with a note.
    - [ ] A finished agent: no box, the line about a new run. One whose chat ended mid-run says Stopped, with no box.
    - [ ] An SSH host's or a container's chat: about every 10 s, and no sooner than 5 s after the last look when its watcher says the chat changed.
    - [ ] Open as Markdown opens the run.
    - [ ] The speech bubble at the end of each agent's line (under its fold arrow) opens its chat without unfolding it; the agents lists show 5 before *Show N earlier agents*.
    - [ ] Plasma is unchanged.
- [x] **Step 4:** the four checks, the rpm built (`npm run rpm` in the throwaway container) and `TALPY_DEN_RPM=… npm test`. Commit: "Release 3b: the budgets measured again with everything on, the docs…"

**Clients:**
- VS Code: its changelog, for Task 27.
- The widget stays installed beside the app until release 4.

---

## Differences (listed as made)

Each task added its lines here as it made them, with the reason the platform forces. Confirmed against what was built (Task 37).

- Task 24: the phone, the shortcut and keyboard answers are settings of the app's page only. VS Code has no such settings (VS Code has its own keys and no phone), and these are what the widget has. The widget's three-way choice for its key (the popup, the chat's window, Talpy Chat) is two switches in the app: *Shortcut goes to chat* and *Shortcut opens Talpy Chat*.
- Task 26: the tray's menu has the widget's right-click items. VS Code's status bar item has no menu. The games, Playful Talpy and the usage page are under More, where the widget lists them flat (the owner's answer to Q5: a shorter menu). A Default Account radio asks on the dashboard first, where the widget's switches at once (open question). The menu lists every account that may be the default, where the widget's has four slots, and Show Hidden … Again counts the SSH hosts' hidden ones too, as VS Code's ⋯ menu does.
- Task 30: phone notifications are the app's and the widget's; VS Code sends none (it has no phone settings). Both send while both run (Q4). The app sends whether or not its session leads the desktop notifications (the controller's R5: with a VS Code window in front as the screen locked, nothing went).
- Task 31: "Terminal font" is the desktop terminal's font, and "Interface font" is the desktop's. In VS Code, they're its integrated terminal's and its own: the app has no terminal and no font setting of its own. A terminal that names no font (Konsole's built-in profile, kitty and others at their defaults) gives the desktop's fixed-width font, as that terminal shows.
- Task 32: the Accounts page is a section of the settings page, as the widget's settings page. VS Code keeps Claude Accounts… as a quick pick, which the app's command menu also has. A button that can't act is shown off with a tooltip saying why, where the widget hides it (open question).
- Task 33: windows nobody sees draw nothing on KDE only (Wayland and X11), as KWin's script tells the app. On GNOME and other desktops a window draws as Chromium's own events say (minimized or hidden). VS Code's panels are VS Code's.
- Task 34: the global shortcut is the app's, everywhere on the desktop. VS Code's keys act in its own windows. This replaces Task 12's line "the app has no global keys yet (Plasma's, 3b)". On Plasma's Wayland it goes through the desktop's portal: Plasma asks once, and a key changed in the app's settings is a new entry beside the old one in System Settings (open question).
- Task 35: a chat's desktop notification is replaced by its next one and closed once answered, with Talpy's pose and KDE's reply field. VS Code's toasts can't be replaced or closed by an extension, and the in-window toasts stay VS Code's. A notification is replaced only while it still shows; one that expired is closed and shown anew, so it pops up again. The reply field answers through the app's own connection to the session bus, since Plasma sends a reply only to the program that showed the notification. GNOME's notifications have no reply field: their Reply brings up the dashboard's box.
- Task 36: chat windows are placed as the widget's: kept per chat, else beside the dashboard. VS Code's chats are editor tabs. Beside the dashboard is 8 px from it, where the widget's chat window is 4 px from its popup (open question). On Plasma's Wayland KWin's script places the windows as the app asks; on X11 the app places them itself; on GNOME's Wayland the desktop places them.

## Open questions for the owner

Still open after release 3b's build, each with the ruling taken meanwhile. The answered ones (the questions file's Q1–Q5, and those the controller settled in the findings: the shortcut's first bind at login, the poses with `install.sh --core`, Snooze closing a notification, replace while showing, the message after an account's add, the places' fallback match) aren't here.

- **Tray, the account radio (Task 26):** should a click on a Default Account radio switch at once, as the widget's? Meanwhile: it asks on the dashboard first, and Cancel keeps the old default.
- **Tray, its heading (Task 26):** keep "Default Account" as a greyed heading over the radios? Meanwhile: kept, the widget's words.
- **Accounts, greyed-out buttons (Task 32):** hide the buttons that can't act, as the widget does? Meanwhile: shown off, with a tooltip saying why.
- **Accounts, the command menu (Task 32):** should Claude Accounts… open the settings page's Accounts section? Meanwhile: it stays a quick pick, as VS Code's.
- **Places, the gap (Task 36):** a chat window beside the dashboard 8 px from it, or 4 px as the widget's beside its popup? Meanwhile: 8 px.
- **Places, a late answer (Task 36):** a window whose place the app gives after KWin mapped it may show its first frame at KWin's place, then move. Meanwhile: kept; to be seen on your desktop (Step 3).
- **Places, another desktop (Task 36):** open a new chat beside the dashboard also when the dashboard is on another desktop? Meanwhile: no, KWin places it.
- **Fonts, Editor font (Task 31):** should *Editor font* in the app be the desktop's fixed-width font? Meanwhile: unchanged, a plain fixed-width font (the app has no editor of its own).
- **Fonts, naming the font (Task 31):** should the settings page say which font it found? Meanwhile: not shown.
- **Fonts, GNOME's terminals (Task 31):** GNOME Terminal's and Ptyxis's profile fonts aren't read. Meanwhile: the desktop's fixed-width font for them.
- **Shortcut, its name in Plasma (Task 34):** Plasma lists it as "talpy-den shortcut: Ctrl+Alt+Shift+C" (the app's package name), and with a Super key the description loses the key's name (the key itself works). Meanwhile: left as is.
- **Shortcut, a changed key (Task 34):** a key changed in the app's settings leaves the old entry in System Settings beside the new one. Meanwhile: the key is taken only as you leave the field, and the setting's description sends you to System Settings → Shortcuts to change it there.
- **Status check, the 2 s window (Task 28):** a file written less than 2 s before a check is read again at the next one; on a network folder that caches file details a new chat could show a little later. Meanwhile: kept.
- **Status check in the widget (Task 28):** Plasma and GNOME start a fresh Python per check, so they gain only the savings within a check (119 → 100 ms under load). Meanwhile: as planned; the widget stays as it is until release 4.
- **Windows nobody sees, thumbnails (Task 33):** an unseen window's thumbnail (Overview, Alt+Tab, the task bar) is stale till it's seen. Meanwhile: accepted as a known limit.
- **Windows nobody sees, see-through windows (Task 33):** a window see-through by its own pixels (a translucent terminal) counts as covering what's under it; KWin's opacity setting is heeded. Meanwhile: accepted.
- **SEC-9 in Plasma:** the widget still puts your messages, notes and answers on its shell command lines (Plasma's command engine has no input), which any user of the computer can read while they run. Worth another way there? Meanwhile: left; the app and VS Code send them on the helper's input, and release 4 removes the widget.

## Self-review

- **Spec coverage:** every item of the brief has a task.
  - Outline 1, the phone: Tasks 24 and 30.
  - Outline 2, the shortcut and keyboard answers: 34 and 24.
  - Outline 3, the notification touches: 35.
  - Outline 4, the font and placement: 31 and 36.
  - Outline 5, Accounts and Hosts and the tray: 32, 24 and 26.
  - Outline 8, now item 6, covered windows and the budgets: 33 and 37.
  - The small items: 27, 28, 29.
  - The spec's "a client covered by windows says so to the core" is Task 33: an unseen surface isn't read for.
- **Types across tasks:**
  - `SettingRows`, `settingRow` and `extras` (24) are used by 32.
  - `APP_BUS` and `AppBus` (25) are used by 33.
  - `KWinWord`, `AppKWin` and `windowsShown` (33) are used by 36.
  - `Changes.alerts` (30) is used only there.
  - `notice`, `withdraw` and `NoticeRequest` (35) are used only there.
  - `shortcutKey` (24) is used by 34.
- **Proportion:** bodies are left to the implementer. Code blocks are signatures, and the algorithms the plan fixes are named (`beside` is the widget's `paneGeometry`, `covers` is `cover.mjs`'s).

## Pre-flight (2026-12-03)

Every task checked against the code at `1713cffb`, with the owner's answers. Each finding is applied in its task above; (B) marks the blocking ones: an implementer following the plan would have failed, or shipped something wrong.

- F1 (B) Private bus: with no `<policy>`, dbus-daemon 1.16 rejects every message (tried for this plan), so every private-bus test and `nested.sh` would hang. The config gains `<type>session</type>` and the session bus's policy.
- F2 Until Task 29 merges, the app's check runs its files one at a time (Global Constraints, the checks).
- F3 (B) Q5 went the other way: Task 26's games, Playful Talpy and usage page are under "More". Applied in Task 26's order, tests and owner's check, the Differences, Task 37's tick list and the header's questions line.
- F4 (B) Task 24: `SettingsFile.update` writes any key, but the schema test calls it directly for a `system` row. `settingsFile.ts` is added: `update` refuses a system key, and `get` never reads one.
- F5 (B) Task 24: `Backend.action` drops `devices`, so the phone list could never come through. `backend.ts` passes it, with a `backend.test.ts` case.
- F6 Task 24: `importSettings.ts`'s `later` branch and log line go; their test moves.
- F7 (B) Tasks 24 and 32: `vscode/webview/main.tsx` must hand `settingRow` and `accountsPage` to the page, and `SettingsPage` gets the core's `post` beside `postApp`. Added to both tasks' files.
- F8 Task 24: "a kdeOnly row isn't listed off KDE" moves to `appHost.test.ts`; on the page it couldn't fail.
- F9 Task 24: `settingRow` is taken only in the app's session, and `extras` is DashboardPages' last, optional argument.
- F10 Task 25: `busAddress` takes the first unix entry of a `;` list, ignoring `guid=` and undoing `%XX`.
- F11 Task 25: AUTH EXTERNAL sends the uid's decimal digits hex-encoded (1000 → 31303030).
- F12 Task 25: the malformed-message test uses a socket of its own, since dbus-daemon never passes a bad message on.
- F13 Task 26: `setPlayful` and `openUsagePage` stay SessionCalls, with why: the tray reaches only the session, and the app's commands would need `main.ts` (Task 33's).
- F14 (B) Task 26: `WindowView.menu` is required, so the `WindowView` literals in five test files are added to the task (their type-check would fail).
- F15 (B) Task 27: the MutationObserver test passes before the change (Preact leaves unchanged rows' DOM alone, and find marks are the Highlight API). It now counts the rows Preact diffs, by key, through `options.diffed` in the chat harness.
- F16 Task 27: `RowView` holds no find marks and no selection (rows don't draw them).
- F17 Task 27: the perf script is outside the repository; the controller hands it over, and its path isn't written here.
- F18 Task 27: the chat page harness's Electron `PATH` starts with `iso`'s, so the stand-ins come first there too.
- F19 (B) Task 28: `TALPY_DEN_REALTIME` moves inside `iso` (`env -i` dropped it, so the cost test skipped green), and the run uses `discover -p` (`-m unittest tests.…` can't import `claude_guard`).
- F20 (B) Task 28: Step 1 runs as one `iso` with `$HOME` inside the quotes. Two runs can't share a temp home, and an outer `$HOME` would put 250 MB in the owner's.
- F21 Task 28: the suggested cut lists a folder again by its mtime but still stats each file, since an append changes only the file. The append test names that case.
- F22 Task 28: `worker.py` (its docstring) is in the files, and the Python constraint says so.
- F23 Task 28: the widget and GNOME run a fresh `poll.py` per check, so a kept cache is the worker's alone.
- F24 Task 28: the default tests use a `--many 60` home. 1,200 transcripts only for the cost test.
- F25 Task 28: only the cost test fails first; the other three are guards.
- F26 Task 29: `test` keeps its two builds; only its last command gains `--test-concurrency=1`.
- F27 Task 29: the likely flaky test is named (`notifications.test.ts`'s "expired, with the server heard…"), with the merge order if it's a file of Task 24's.
- F28 Task 30: `alerts` is carried by `mergeChanges`; `dashboard.ts` merges before `react`.
- F29 Task 30: the phone's session tests move to `dashboard.core.test.ts`, since the phone is told in `react`. The three guard tests are marked.
- F30 (B) Task 31: `CHAT_FONT_KEYS` gains `talpyDen.app.uiFontFamily`; without it, open chats never get the desktop's interface font.
- F31 Task 31: `app/src/main/session.ts` attaches the fonts through `host.settings instanceof SettingsFile`, so `main.ts` (Task 33's) stays untouched.
- F32 (B) Task 32: the page can't import `accounts.ts` or `clientWords.ts` (no Node types, `shared/` only). `accountDetail` moves to `shared/model.ts`, and the words come from the page's `util/words.ts`.
- F33 (B) Task 33: `gone` also resets that window's `kwinSeen`. Otherwise a window hidden while unseen comes back unseen for good.
- F34 (B) Task 33: windows already up when the script loads are told as `existing` added. `AppKWin` hears each (re)load through `KWinPlaces.onDidLoad`, which is new.
- F35 (B) Task 33: `windows.test.ts` runs on the Electron stub and can't count paints, and the world has no KWin. It now checks what the page is told; Step 5 measures the paints.
- F36 Task 33: the per-window `activitiesChanged` signal is added.
- F37 Task 33: the existing "none on X11, GNOME or another desktop" test moves to KDE's X11 rule.
- F38 Task 33: the nested harness sets `XDG_CURRENT_DESKTOP=KDE` and the Wayland socket. The spike also checks that the script's call comes from `org.kde.KWin`'s owner.
- F39 Task 33: a see-through window above another doesn't cover it.
- F40 Task 34: `problemWith` is `schema.ts`'s, not `SettingsFile`'s. `schema.ts` is added, and `core/src/app/shortcut.ts` stays import-free.
- F41 (B) Task 35: the app's build is `app/esbuild.mjs`, so the poses are copied there too. The test checks `dist/core/pets` in every `npm test`.
- F42 Task 35: `FakeHost.notice` is opt-in, so existing tests keep `message`; `FakeNotices` follows the new `Notices`.
- F43 Task 35: `dashboard.core.test.ts`'s stub notifiers gain `settle`, and `settle` runs inside `react`'s try.
- F44 Task 35: the inline reply's wire details are added (the `inline-reply` action and the submit hint). The reply's text is never logged, and the stub gdbus answers `GetCapabilities`.
- F45 Task 35: "VS Code's host: toasts as before" is marked a guard.
- F46 (B) Task 36: a plain KWin script has no timer, so "within 50 ms" can't be. The script's memory places at once; the app's answer moves a window as it comes; no answer leaves KWin's place.
- F47 (B) Task 36: the app's main process has no chat list (and gone tiles aren't dropped), so places are pruned by age only.
- F48 (B) Task 36: one `PlacesKept` per state file (`placesOf`), reached through `pageWindow.ts`. Otherwise Task 36 would edit `main.ts`, which Task 34 edits in the same wave.
- F49 Task 36: a window open at quit keeps its place. A `moved` Tell comes as a move or resize ends; on X11, bounds are kept as the window moves.
- F50 Task 36: "a screen that's gone" is the script's to decide, so its test moves to `windowPlaces.test.ts`. Review Focus 4 follows.
- F51 Task 36: the stub already has `getDisplayMatching`, and a `rekeyed` chat takes its place along.
- F52 Waves: Task 35 waits for 24, 30 and 31 (`appHost.ts`, `dashboard.ts`, `host.ts`), not 32. No task changes wave.
- F53 Waves: the shared-files line now also lists `settingsFile.ts`, `schema.ts`, `main.tsx`, `pageWindow.ts` and the shared test files. Within a wave, the files stay disjoint.

Not applied:
- The widget's menu lists at most four accounts in Default Account. The tray lists every one that the `defaultChoices` rule allows, since Electron's menu has no fixed slots.
- The widget's Show Hidden counts in its menu are this computer's alone. The tray keeps `windowView`'s counts, which include the hosts shown, as VS Code's ⋯ menu does.
- `WindowView.menu` stays required rather than optional (F14). The core always sends it, and an optional field would hide a menu that's missing.
