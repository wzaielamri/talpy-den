# Release 3 (the app): questions and my calls

For `2026-11-21-talpy-den-app-release-3-app.md`. Execution can go ahead on the defaults below. Each owner question names its default.

## Questions only the owner can answer

These would change what gets built.

**Q1. Release 3 in two parts, 3a and 3b?**
- **Default:** yes.
  - **3a, the app:** Electron with the dashboard and Talpy Chat windows, the tray, notifications, the settings page, dialogs and the command menu, the Markdown app, the first-start setup, the one-time import, and the rpm. It's planned in full (15 tasks).
  - **3b, what only Plasma has:** phone notifications through KDE Connect, the global shortcuts, the Accounts and Hosts settings pages, Talpy Chat's own font and the other Plasma-only settings, then the budgets measured on your laptop. It's outlined, and gets its own plan once 3a is done.
- **Why:** release 3 is about 21 tasks, nearly twice release 2's 12. Split this way, each part ends in a Talpy Den you can use every day.
  - After 3a, the rpm runs next to the old widget, and the widget still does what 3b ports.
  - After 3b, the app has everything the spec's release 3 promises.
- **The other way:** one plan of about 21 tasks.

**Q2. The old widget and the app both notify while both run. Is that all right until release 4?**
- **Answered (owner, 2026-11-25):** yes, both notify; you switch one of them off yourself. The default stands.
- **Default:** yes. Each notifies, as Plasma and VS Code each do today when both run. The app's settings page has the same switches (`notifyWaiting`, `notifyDone`), so you can turn one of them off.
- **Why:** the two use different elections:
  - Plasma's copies elect one notifier through `instances.json`;
  - VS Code's windows, and now the app, through `vscode-notify.json`.
  Joining the two means changing the old widget, which release 4 removes.
- **The other way:** the app's first start offers to turn off the old widget's notifications, through its settings in `plasma-org.kde.plasma.desktop-appletsrc`. That costs Plasma a restart.

**Q3. Does the core watch Claude Code once for every client, or once per client?**
- **Default:** once per client, still. The app is one client: all its windows (the dashboard, each Talpy Chat window, the tray) share one session in the core. Each VS Code window connected to the core keeps its own session, as in release 2.
- **Why:**
  - Release 2's Q1 deferred "watches Claude Code once" to release 3, "when the app's windows show what a shared core must hold". They show that one session per app is enough: the app's windows share it.
  - The case left is a VS Code window and the app at once, on the same build. Those two check twice, through one Python worker, as two VS Code windows do today.
  - Release 4's summary for the thin panel icon and GNOME needs one state in the core anyway, so that's where this lands.
- **The other way:** one state in the core shared by every session now. That is the dashboard and notifier rework release 2's Q1 described, and it would grow 3a by about three tasks.

**Q4. Does the app start at login, into the tray?**
- **Default:** yes. The first-start setup asks, and on yes writes `~/.config/autostart/org.wzaielamri.talpyden.app.desktop`, which starts it with `--hidden`.
  - Closing the dashboard window hides it.
  - Quit is in the tray menu.
  - The settings page has "Start at login".
- **Why:** with release 3 the core has a session only while a client is connected, so the app in the tray is what keeps notifications and queued tasks going. A core session with no client comes with release 4's summary (Q3).
- **The other way:** the app runs only while you have it open, and notifications stop when you quit it.

**Q5. In the one-time import, whose value wins when Plasma and VS Code both set a setting?**
- **Default:** Plasma's. Then VS Code's, for the settings Plasma doesn't have or left at their default.
- **Why:** the app takes the widget's place on your desktop. The spec's "imports the Plasma widget's settings (and VS Code's, where set)" reads Plasma first.
- **The other way:** VS Code's wins, since the app's UI is VS Code's.

**Q6. Should VS Code use the app's core even when the two come from different builds?**
- **Default:** no, not before release 4. Release 2 decided that a window connects only to a core of exactly its build, and refuses otherwise. So VS Code uses the rpm's core only when the extension is built from the same commit; otherwise it runs its own core, as today.
- **Why:** VS Code shows its own UI files until release 4 makes it load the app's. Until then, any change in the messages between two builds would break its view silently.
- **The other way:** relax it now, with a protocol check. That means release 4's version rule and UI files in release 3.

**Q7. The dashboard's beat: 30 a second, or 15 to meet the 10% budget?**
- **Default:** 30 (`BEAT_MS` unchanged).
- **Context:** the spec left this to you. The app runs the same UI code, so Task 15 measures the dashboard with the pets moving in the app. If it's over 10% at 30 beats, as VS Code's webview was (31–36%), that number goes in the plan's notes for you to decide.

**Q8. VS Code was focused last and nothing is focused now: should the app take the notification lead, so a waiting chat shows on the desktop? (Ruling R3-P2)**
- **Default:** yes.
  - The lead file (`vscode-notify.json`) gains `client` and `focused`.
  - A session writes `focused: false` when its window loses the focus (it keeps the lead).
  - An app session takes the lead when the file's leader is a VS Code window that isn't focused.
  - Setups with only VS Code behave as today.
- **Why:** VS Code and the app share one lead file. Without this, if VS Code was focused last and you then look elsewhere, the next waiting chat notifies as VS Code's in-window toast, which nobody sees, and not on the desktop. That is the daily case when both run (Q6 makes VS Code connect when the builds match; in-process it also shares the file). Q2 covers only the old widget.
- **The other way:** the lead stays with the window focused last, whatever kind it is, and a waiting chat can be missed until you return to VS Code.

**Q9. Will you install `xorg-x11-server-Xvfb` on the laptop? (Task 7)**
- **Default:** not needed. Without it, the app's smoke tests run on Chromium's headless Ozone platform (`--ozone-platform=headless`, which Electron 45.4.1 has), never on your display.
- **Why:** installing `xorg-x11-server-Xvfb` lets the smoke tests run on a private X server here (`sudo dnf install xorg-x11-server-Xvfb`), as CI runs them (`--ozone-platform=x11`), so a local run tests what CI tests. The tests start their own Xvfb (`-displayfd`, no TCP port) whenever one is installed.
- **The other way:** keep headless Ozone locally; CI keeps Xvfb.

**Q10. Which VS Code colours should the app copy? (Task 11)**
- **Answered (owner, 2026-11-25):** follow my VS Code theme. The app takes the colours of the theme your VS Code uses when it's one of VS Code's own, and follows a change of it without a restart; another theme, or no VS Code, gives Dark Modern or Light Modern as now. New work: the chat-area plan's Task 23. Added the same day: the laptop's light or dark mode decides too. As built (Task 23): high contrast and Auto Detect Color Scheme as VS Code; otherwise the desktop's mode picks your `workbench.colorTheme` when its type matches, else its built-in partner (Dark+ and Light+, and so on), else your preferred theme of that type, else VS Code's own default (Dark 2026 or Light 2026, also with no settings file); a theme from an extension gives the preferred or default one.
  - **Added (owner, 2026-11-25):** the app also follows the laptop's light or dark mode. With VS Code's auto-detect off, your theme is used when it matches the laptop's mode; otherwise its light or dark partner is used (Dark+ ↔ Light+, Dark Modern ↔ Light Modern…), and for a theme with no partner, VS Code's preferred theme for that mode. So a dark laptop shows Dark+ and a light one Light+. This differs from VS Code, which keeps one theme while auto-detect is off.
- **Default:** VS Code's own default themes, Dark Modern and Light Modern, following the desktop's dark or light setting. Their values are read from VS Code 1.147's theme files.
- **Why:** your VS Code uses Dark+ (`workbench.colorTheme`), so the app's dark colours differ a little from what you see in VS Code: the background, the side bar and some borders.
- **The other way:** the app copies Dark+ (and Light+) instead, or follows whichever built-in VS Code theme your VS Code uses.

### The chat area, colours and the chat menu (`2026-11-24-talpy-den-app-release-3-chat-area.md`)

**Q11. A chat's colour: a palette inside its ⋯ menu, or VS Code's "Change Color..." picker? (Task 17b)**
- **Answered (owner, 2026-11-25):** the palette inside the ⋯ menu. The default stands.
- **Default:** the palette in the menu, as the spec draws it. The colours are VS Code's own for this: the eight its Sessions view offers for a group (Black, Red, Green, Yellow, Blue, Magenta, Cyan, White: the terminal's colours, theme-aware), with VS Code's "Reset to default" for none.
- **Why:**
  - VS Code 1.147 has the same feature: a session group's context menu has "Change Color...", which opens a picker ("Select a color for the group") with those eight and "Reset to default".
  - Your rule for release 3 says the app does what VS Code does where VS Code has the same thing. The spec says "the palette and none" in the menu, one click from the row.
  - The default keeps the spec's one click and VS Code's colours and words.
  - Black is VS Code's `#000000` in Dark Modern too: it barely shows on the dark side bar. VS Code ships it all the same.
- **The other way:**
  - a "Change Color..." item opening VS Code's picker (two clicks, VS Code's way exactly; in VS Code it would be VS Code's own picker); or
  - the palette without Black (seven colours that all read well in both themes).

**Q12. The three views (the dashboard, both, the chat area): one key going through them in turn, or VS Code's two toggles? (Task 19b)**
- **Answered (owner, 2026-11-25):** one key cycles all three. The default stands.
- **Default:** one button and one key, Ctrl+B (VS Code's Toggle Primary Side Bar key), each going dashboard → both → chat area → dashboard.
- **Why:** the spec asks for "a button and a shortcut" that switch between the three.
  - VS Code has two toggles instead: Ctrl+B hides the side bar (here: both → chat area), and Toggle Editor Area Visibility has no key (here: both → dashboard).
  - One key is listed as a difference from VS Code.
- **The other way:** VS Code's pair: Ctrl+B shows or hides the dashboard, and a second key (none by default, as VS Code's) shows or hides the chat area. Never both hidden.

**Q13. Should each view keep its own window size? (Task 19b)**
- **Default:** yes.
  - The dashboard alone stays the narrow window it is today (440 px wide the first time).
  - Showing the chat area beside it widens the window, the first time by a chat window's width (760 px), to 1200 × 860.
  - Each view then keeps the size you give it. The window stays where it is.
- **Why:** with one size for all, the chat area would open 440 px wide beside a dashboard in a narrow window: not even one tile (280 px) fits.
- **The other way:** the window keeps its size, as VS Code's does when its side bar toggles; you widen it yourself.

**Q14. The tray's menu lists no chats today. Should it list some, each with its colour? (Task 18b)**
- **Default:** yes.
  - After "Go to the Chat That Needs You", the chats that need you, then those at work, ten at most, each "name — waiting" or "name — working".
  - A click opens the chat, as a click on its row.
  - A coloured chat has a dot of its colour; where the panel draws no icons in menus, "● " before its name.
- **Why:** the spec puts a dot "in the tray menu" and says the tray "draws a small coloured dot icon per menu item". So the menu must list chats.
  - 3a's tray menu has none: Open Talpy Den, Go to the Chat That Needs You, New Chat…, Find a Chat…, Open Settings, Quit.
  - The default list is the one the spec gives GNOME's top-bar list: the chats that need you, a line per working chat.
- **The other way:** no chats in the tray's menu, so no colour there (the dot waits for 3b item 5, the menu at the widget's parity).

**Q15. What may ten tiles cost? (Task 22)**
- **Default:**
  - **CPU:** ten idle tiles with the dashboard hidden under 1% of a core, an idle chat window's budget. Beside the dashboard with its pets moving, at most one point more than the dashboard alone.
  - **Memory:** the dashboard and ten tiles under ~600 MB, no more than the dashboard and ten chat windows (588 MB, measured 2026-11-20).
- **Why:**
  - The spec says "with ten tiles open and idle, the window stays within the dashboard's budget". The dashboard's own CPU budget, 10%, isn't met at 30 beats (Q7: 31–36%), so the default reads it as "the tiles add nothing that shows".
  - Memory isn't in the spec. Tiles share one renderer, so they should cost no more than windows.
  - A number over its target goes in the plan's notes for you; it doesn't block.
- **The other way:** a stricter memory budget, e.g. the dashboard and one chat window's ~400 MB for any number of tiles. That may mean dropping an unseen tile's conversation and reading it again when it's seen.

**Q16. The old Plasma widget shows no colours and ignores Notify me until release 4. All right?**
- **Default:** yes.
  - The widget's list stays as it is.
  - A chat you turned Notify me off for still notifies from the widget while both run.
  - The app's notifications follow it at once, and VS Code's when its extension is of this build (Q6): a VS Code of another build runs its own core and still notifies.
- **Why:**
  - The spec has Plasma show colours in release 4, when its list becomes the thin one.
  - The marks are in the status from now on (beside the star), so release 4 reads them as they are.
  - Changing the widget's notifier is work on code release 4 removes (as Q2's).
- **The other way:** the widget's notifier skips chats with Notify me off now: a small QML change in the widget, and a plasmashell restart for you.

**Q17. Should the tray's chat list also show chats that finished while you weren't looking? (Task 18b)**
- **Default:** no. The tray lists the chats that are waiting for you, then those at work ("name — waiting", "name — working"), ten at most.
- **Why:** "Go to the Chat That Needs You" shows in the tray only while a chat waits. The Focus view's "needs you" list is waiting chats only, with finished ones in a list of their own. The tray matches both.
- **The other way:** add unseen finished chats after the working ones, as "name — finished". Pressing "Go to the Chat That Needs You" already cycles through them.

## Design gaps I settled myself (my calls)

1. **Core code, and a thin shell.**
   - What I did: everything the app decides is core code under `core/src/app` and `core/src/platform/linux`: where a dialog or a notification goes, the settings file, the commands, first start, the import, the desktop's terminals and hand-offs. Electron's code in `app/` only adapts windows, the tray, IPC, the `talpy:` protocol, the file dialog and the clipboard.
   - Why: the spec's "the shell stays replaceable" and "the UI holds no logic". It is also testable without Electron.
2. **The app is one client of the core.**
   - What I did: like a VS Code window, it says hello with `client: "app"`, and serves its host and ports with release 2's `serveHost` and `servePorts`. The core keeps one `SharedState` per client kind, so the app's state never mixes with VS Code's `globalState`.
   - Why: it reuses release 2 whole. No new protocol, no `PROTOCOL` bump.
3. **The pages are VS Code's bundles, byte for byte.**
   - What I did: the preload gives them the `acquireVsCodeApi()` they already call, re-posts messages as window `message` events, and sets VS Code's theme classes. `vscode/webview/theme.css` (the dev pages' palettes) supplies the `--vscode-*` colours.
   - Why: release 4 wants VS Code to load the app's UI files. With one bundle for both, that is a copy, not a port.
4. **Away means the screen is locked, in the app.**
   - What I did: the app's `inUse` is "the screen isn't locked". Plasma has the same meaning, through the core's existing `AwayWatch`.
   - Why: the app sits in the tray. "No app window in use" would count you away all day, and would hold back every "finished" notification for the digest.
5. **Desktop notifications through `org.freedesktop.Notifications` and `gdbus`,** in the platform layer.
   - Why: Electron's `Notification` has no action buttons on Linux, and Allow, Deny and Reply need them. Plasma's pet icons, inline reply and one-notification-per-chat are 3b.
6. **Dialogs are drawn by the page.**
   - What I did: messages, picks, inputs and quick picks are drawn in the window you look at, else in the dashboard, brought up. Only the folder and file chooser is native (Electron's dialog).
   - Why: the spec's "pickers, inputs and confirmations in the UI". It also keeps the 35 quick-pick flows working unchanged on `HostServices`.
7. **No usable core: the app runs the session itself, as VS Code does.**
   - What I did: release 2's reconnect policy, now shared in `core/src/client`. After a miss, if the core unit is the app's own, the app restarts it once.
   - Why: an rpm upgrade leaves the old build running, and the core refuses a hello of another build.
8. **The settings file.**
   - What I did: `$XDG_CONFIG_HOME/talpy-den/settings.json` holds flat keys without the `talpyDen.` prefix, in the schema's order, with unknown keys kept. A file that isn't JSON is never overwritten: the app runs on the defaults and the page says why. The app's own state goes in `$XDG_STATE_HOME/talpy-den/app-state.json`.
   - Why: a hand edit must never be lost.
9. **The schema is the union.** It has VS Code's 47 settings, in VS Code's order and sections, plus the app's `markdownApp` and `startAtLogin`. Three of VS Code's don't show in the app, since it has no VS Code terminal, side bar or remote window: `openIn` (the app always opens chats in the desktop's terminal), `chatPlace` and `includeCurrentRemote`. A test checks it against `vscode/package.json`, and maps all 54 of Plasma's keys.
10. **The import's sources.**
    - What I did: it reads the widget's shared `$XDG_STATE_HOME/talpy-den/settings.json`, which every Plasma copy keeps with JSON types, not `plasma-org.kde.plasma.desktop-appletsrc`, which holds only changed values, as text. VS Code's user `settings.json` is read as JSONC.
    - It imports once per setting, so 3b's new settings come over when 3b adds them, and a value you've set since is never touched.
11. **First start.**
    - What I did: the steps `install.sh` runs, each asked as it asks it, each undoable, each change shown before it's made.
      - The app's own core is enabled without a question of its own: the first message names it.
      - A core `install.sh` installed is replaced only on yes, as `install.sh --uninstall --core` removes it.
      - `install.sh --core` leaves the app's core alone.
    - Why: the spec's risk: "it must ask, be undoable, and match what install.sh does today".
12. **electron-builder for the rpm,** as the spec chose.
    - Why: one configuration later gives the deb, exe and dmg.
    - The cost: it fetches `fpm` at build time, and it installs under `/opt/talpy-den`. A plain rpm spec would be more Fedora-native, but a second packaging path.
13. **Names and places** (left to the builder):
    - package and executable `talpy-den`; `/opt/talpy-den`;
    - app id and desktop file `org.wzaielamri.talpyden.app` (the widget's is `org.wzaielamri.talpyden`);
    - Electron's own data in `$XDG_CACHE_HOME/talpy-den/electron`, so it is wipeable and nothing of it lands next to `settings.json`;
    - the core's units in `/usr/lib/systemd/user`, with `ELECTRON_RUN_AS_NODE=1` on the app's own Electron.
14. **The tray.**
    - What I did: KDE gets the app's tray icon too, next to the old widget's panel icon, since the app needs a place to live. The icons are PNGs of the status bar's Talpy glyphs, drawn once by a script and committed. Plasma's full right-click menu is 3b.
    - Why PNGs: Electron's `nativeImage` can't read SVG on Linux.
15. **Show Log** is an in-memory ring of the last 2000 lines, shown in the dashboard. The app writes no chat content to disk or to the journal.
16. **The network is shut at three levels:**
    - the CSP's `connect-src 'none'`;
    - the session cancels any request that isn't `talpy:`, `data:` or `devtools:`;
    - the spellchecker is off, so its dictionary download never happens.
17. **Talpy Chat's keys in the app** are Plasma's (a new `app` key in `keys.mjs` per row, equal to Plasma's), handled by the page itself. Ctrl+W and Ctrl+Tab are the main process's. The command menu is Ctrl+Shift+P, as in VS Code.
18. **Commands VS Code keeps to itself:**
    - Open in Editor Tab: the app's dashboard is its own window;
    - Send Feedback to Claude and the plan comments: the spec keeps plan comments VS Code's.
    A test lists them with why.
19. **Chats you click open in Talpy Chat windows the window manager places.** Plasma's placement through a KWin script is 3b.
20. **Tests run Electron with offscreen windows on X11** (`--ozone-platform=x11`, `WAYLAND_DISPLAY` unset), on a private Xvfb the tests start (`-displayfd`, no TCP; `xvfb-run -a` in CI), never on the owner's X server. With no Xvfb installed (this laptop: Q9), on Chromium's headless Ozone platform instead (`--ozone-platform=headless`). The app gets an environment built from nothing: no `DISPLAY` but the private Xvfb's, no `WAYLAND_DISPLAY` or `XAUTHORITY`, a temp `XDG_RUNTIME_DIR` with no Wayland socket, and the owner's session bus pointed nowhere.

## Where the spec and the code disagree

- The UI is **Preact**, not React (`vscode/package.json`), and it lives in **`vscode/webview/`**, not `vscode/src/webview`. Nothing to change: the plan uses what is there.
- The spec says the app's windows get "exactly what `webview/env.ts` offers". But `chat.tsx` and `doc.tsx` call `acquireVsCodeApi()` themselves, not through `env.ts`. So the preload provides `acquireVsCodeApi()` itself (call 3).
- The spec says the core "keeps running (it notifies and starts queued tasks even with no window)". Release 2's core does nothing with no client, so the app staying in the tray carries this until release 4 (Q3, Q4).
- **"Away" means two things today:**
  - Plasma: the screen locked for `awayMinutes`;
  - the core (VS Code): no VS Code window in use for `awayMinutes`.
  The settings `awayDigest` and `awayMinutes` have the same names in both. The app takes Plasma's meaning (call 4).
- **`install.sh --core`'s user units shadow the rpm's** (same names; `~/.config/systemd/user` wins). First start and `install.sh` settle it (call 11).
- **VS Code and the app's core.** The spec says VS Code "uses the app's core when it's there", but release 2's exact-build rule makes VS Code use it only from the same build until release 4 (Q6).
