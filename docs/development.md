# Development

```bash
python3 -m unittest discover -s tests           # the test suite
TALPY_DEN_REALTIME=1 python3 -m unittest discover -s tests -p test_scroll_smooth.py   # Talpy Chat's scrolling measured in real time, on its own
tools/render_popup.sh /tmp/popup.png            # screenshot of the repo's popup (offscreen), QML messages in /tmp/popup.log
tools/bench/bench.py all                        # Talpy Chat's timings and idle CPU (offscreen, made-up chats); tools/bench/vscode_bench.py: VS Code's
tools/bench/bench.py wheel                      # what Talpy Chat shows frame by frame for a wheel notch, a spin, a touchpad, the scroll bar; tools/bench/wheel_vscode.py: VS Code's
kpackagetool6 -t Plasma/Applet -u package       # reinstall after changes
plasmawindowed org.wzaielamri.talpyden      # run the installed widget in a window
```

GNOME extension:

```bash
gjs -m gnome/tests/test_logic.js                # its logic (no GNOME Shell needed)
gnome/build.sh                                  # build it into gnome/build/ (zip for gnome-extensions install)
tools/gnome/shell.sh /tmp/gnome                 # run it in a headless GNOME Shell (Ubuntu 26.04, podman) with made-up data, screenshots in /tmp/gnome
tools/gnome/shell.sh /tmp/gnome tools/gnome/steps-actions.sh   # jumping, notifications, settings, turning it off and on
```

VS Code extension (in `vscode/`; [In VS Code](vscode.md#development) says more):

```bash
cd vscode && npm ci                             # once
npm run check && npm test                       # type check (the extension and its webview), the extension's tests
npm run package                                 # build talpy-den-<version>.vsix
```

The core (in `core/`, a package of its own; it needs no VS Code and no `vscode/vendor`):

```bash
cd core && npm ci                               # once
npm run check && npm test                       # type check (it fails on any vscode or electron import), the core's tests
npm run build                                   # dist/talpy-den-core.js (the core as a process) and dist/code/ (its Python backend)
```

The app (in `app/`, Electron; it builds VS Code's pages from `vscode/`, so that one needs `npm ci` too; Node 22 or newer):

```bash
cd vscode && npm ci && cd ../app && npm ci      # once
node node_modules/electron/install.js           # once, and after an Electron update: Electron's own binary (npm ci --ignore-scripts skips it)
npm run check && npm test                       # type check, the app's tests (session.test.ts runs the real core; smoke.test.ts, area.test.ts, contextMenu.test.ts, newChat.test.ts and chatPage.test.ts real Electron)
TALPY_DEN_BUDGETS=1 node --test --test-concurrency=1 out/test/budgets.test.js   # the chat area's numbers, alone, after npm test's build
npm start                                       # build it and run it (on your own files: your chats, your settings)
TALPY_DEN_CORE=off npm start                    # the same, its core run in the app's own process (no socket looked for)
npm run rpm                                     # the rpm (below)
```

`npm run build` makes `app/dist/`: `main.js` (the main process), `preload.js` (the pages' preload), `core/` (the core as a process, `talpy-den-core.js`, with `code/`, the Python backend, and `statusline-snippet.sh`) and `ui/` (VS Code's page bundles byte for byte, built with `vscode/esbuild.mjs --webview --production`, `vscode/webview/theme.css` and `app/pages/*.html`), all of one build id, so the app and its core always match. The pages load from the app's own `talpy:` protocol only, under a content security policy with `connect-src 'none'`; every window has context isolation and the sandbox on and Node off; a page can't navigate, open a window or get a permission, and the session cancels every request that isn't `talpy:`, `data:` or `devtools:` (`app/src/main/security.ts`). The app's log is in memory only (the last 2000 lines). Its Electron data goes in `$XDG_CACHE_HOME/talpy-den/electron`, its settings in `$XDG_CONFIG_HOME/talpy-den/settings.json` and its own state in `$XDG_STATE_HOME/talpy-den/app-state.json`. Like VS Code it uses Talpy Den's core when its socket is there, else runs the core in its own process; when the core of the app's own unit (`/usr/lib/systemd/user/talpy-den-core.service`, the rpm's) refuses it, it restarts that core once first (`systemctl --user try-restart`): an upgrade can leave the old one running. A second start brings up the first one's dashboard. On Plasma's Wayland the app loads a small KWin script as it starts (`core/src/platform/linux/windowPlaces.ts`; a window can't place itself there), which puts its dashboard back where it was each time it shows again, and unloads it as it quits; never on X11 or GNOME. Each chat opens in a Talpy Chat window of its own, VS Code's chat page with Talpy Chat's keys, which the page takes itself (`app/src/main/chats.ts`; Ctrl+W closes the window, Ctrl+Tab and Ctrl+Shift+Tab go through the chat windows). The tests that drive real Electron (`smoke.test.ts`, `area.test.ts`, `contextMenu.test.ts`, `newChat.test.ts`, `chatPage.test.ts`, Talpy Chat's page on its own with made-up data, `vscode/dev/chat.html`, `trayBadge.test.ts`, the tray's badge for a chat that finishes while you don't look at the dashboard, and `budgets.test.ts`, listed in `app/esbuild.mjs`'s `ELECTRON_TESTS`; the others get a stand-in for Electron) run the app offscreen (`TALPY_DEN_APP_OFFSCREEN=1`, for the tests only: every window is never shown and draws offscreen, and `globalThis.talpyDenTest` lets a test read what an offscreen window can't say, its focus and whether it's shown, and click the tray's menu items, which Playwright can't reach) on a display of their own: a private Xvfb when one is installed, else Chromium's headless Ozone platform, never your own display; and in an environment of their own (`app/test/support/world.ts`: a made-up empty home, or one of made-up chats, `tools/bench/fake_chats.py`, some of them running if a test asks; a runtime folder and a core under `activate.py` of their own, no session bus, stand-ins for `claude`, `gdbus`, `systemctl`, every network tool, the desktop's openers (`xdg-open`, `kde-open`, `gio`, `kioclient`) and the container engines first on PATH; the `gdbus` stand-in says whether the screen is locked, and, if a test asks, that the desktop has a tray or a notification server, noting each notification and saying which of its buttons was clicked). `smoke.test.ts`'s "end to end" runs the app as you would, in one such world, from its start at login to its Quit: started with `--hidden` into the tray, the dashboard opened from the tray's menu, the first start's message, the command menu's Find a Chat…, a chat's window and a message sent (the stand-in `claude` refuses it, and the chat says so), a setting changed, a desktop notification for a chat that waits, answered with its Deny, nothing drawn while the dashboard is hidden and the screen locked, and the tray's Quit. The chat area's numbers (`budgets.test.ts`: ten tiles of `fake_chats.py --extra 10`, idle and at work, CPU, memory, frames, typing) run only with `TALPY_DEN_BUDGETS=1`, and alone (no other Electron test beside them): each asserts a bound a CI machine can hold and prints its number, offscreen in software; the laptop's targets are measured on its own display. The engines' stand-ins (`podman`, `docker`, `nerdctl`: `core/test/support/engines.ts`, which list no container) are first on PATH in every test environment, the core's and VS Code's too: every session's dashboard lists containers as it starts, and the real rootless podman, given a test's runtime folder, takes it for a reboot. A link clicked on a page goes to your browser when it's http or https, as VS Code's webview opens it; the page itself never navigates.

**The app's colours** follow your VS Code theme: any of VS Code's own ten, by the desktop's dark or light (or always Light or Dark: the app's Color theme setting, the first on its settings page), live (`core/src/app/followTheme.ts` reads VS Code's `settings.json`, never writing it, and notices a VS Code installed while the app runs); a theme from an extension gives your preferred theme of the desktop's type, and no VS Code, or no theme set, VS Code's default theme for it (Dark 2026 or Light 2026), as a fresh VS Code shows. The theme comes from the default profile's `settings.json` (`~/.config/Code/User/settings.json`, or another edition's): a VS Code profile's own settings, which apply to its windows alone, aren't followed. `vscode/webview/theme.css` has a palette for each of the ten, and VS Code's sizes (`--vscode-cornerRadius-large` and the rest), written by `app/build/themes.ts` from the VS Code installed here (where `app/build/vscodeTheme.ts` looks for it: `/usr/share/code` and the other places VS Code's packages put it), never by hand. Write them again with `cd app && node esbuild.mjs --themes`: after a VS Code update (`app/test/theme.test.ts` fails then, naming each colour that differs; the palettes' first line names the version they're from), and after a page uses a colour of VS Code's that no palette has (the test fails, naming it: add it to one palette, Dark Modern's say, and run the generator, which takes its ids from all of them and writes each one in all ten, where VS Code sets it).

**The rpm.** `npm run rpm` in `app/` builds the app with `--production` (its own bundles minified too) and packs it with electron-builder (`app/electron-builder.yml`) into `app/release/talpy-den-<version>.x86_64.rpm`. Besides Node it needs `rpm-build`, and `libxcrypt-compat` for the Ruby of the `fpm` that electron-builder fetches as it builds, with Electron's zip (`sudo dnf install rpm-build libxcrypt-compat`). The rpm installs the app in `/opt/talpy-den` (`/usr/bin/talpy-den` is a link its after-install script makes, which only an erase removes: `app/build/rpm-after-remove.tpl`, electron-builder's after-remove behind a guard, as rpm runs the old package's after an upgrade's install), its desktop file `org.wzaielamri.talpyden.app.desktop`, VS Code's icon in hicolor as `talpy-den` (256, 128, 64 and 48 px: the name the app's notifications give), and the core's units in `/usr/lib/systemd/user`: the core's own units (`core/systemd`; every build of the app writes them into `app/build/systemd`), whose service runs the app's own Electron as Node (`Environment=ELECTRON_RUN_AS_NODE=1`) on `/opt/talpy-den/resources/core/talpy-den-core.js`, plain files beside the asar. Nothing of the Plasma widget's, the GNOME extension's or a home, so it installs next to them; it needs `python3`, `glib2` (`gdbus`) and `systemd`. Without `rpm-build` on your system, build it in a throwaway Fedora container, from the repository's root (it replaces `vscode/node_modules` and `app/node_modules` with its own `npm ci`'s: run `node node_modules/electron/install.js` in `app/` again before the app's tests):

```bash
podman run --rm --memory 8g --security-opt label=disable -v "$PWD":/r -w /r registry.fedoraproject.org/fedora:45 \
  bash -euc 'dnf -y -q install nodejs npm rpm-build libxcrypt-compat && (cd vscode && npm ci --ignore-scripts) && cd app && npm ci --ignore-scripts && npm run rpm'
```

`TALPY_DEN_RPM=release/talpy-den-<version>.x86_64.rpm npm test` in `app/` checks the built rpm too (what it installs, its Electron's fuses, what it needs and its version; it reads it with `rpm`, `rpm2cpio` and `cpio`), and `sudo dnf install ./release/talpy-den-<version>.x86_64.rpm` installs it. A user manager that runs sees its units at once (systemd 262 loads a unit it hasn't seen when it's asked for it, and Fedora's systemd re-executes running user managers after the install), so the app's first start turns its socket on (`systemctl --user enable --now talpy-den-core.socket`). An upgrade or a `dnf reinstall` while the core runs marks its service for a restart in every running user manager, as Fedora's `%systemd_user_postun_with_restart` does (the after-install script, `app/build/rpm-after-install.tpl`: `systemd-update-helper mark-restart-user-units`), and systemd restarts it as the transaction ends, so the old core never runs the new build's Python; where that can't happen (no user manager running, or a systemd without `systemd-update-helper`), quit the app from the tray and start it again after the upgrade. The rpm carries Talpy Den's licence and a notice for each package bundled into its files, with its licence's text, in `/opt/talpy-den/resources/licenses` (`app/esbuild.mjs` writes them from the bundles' metafiles). Where the core's message says to run `node talpy-den-core.js`, the rpm's core is run with the app's Electron: `ELECTRON_RUN_AS_NODE=1 /opt/talpy-den/talpy-den /opt/talpy-den/resources/core/talpy-den-core.js` (by hand: `systemd-socket-activate -E ELECTRON_RUN_AS_NODE=1 -l "$XDG_RUNTIME_DIR/talpy-den/core.sock" /opt/talpy-den/talpy-den /opt/talpy-den/resources/core/talpy-den-core.js`, the service stopped first, as below). The packaged Electron's fuses (`electronFuses`) keep `RunAsNode` on for the core and turn off `--inspect`, `NODE_OPTIONS` and `file:`'s extra privileges, and it loads the app from its `app.asar` alone; the npm Electron the tests run keeps its own.

To uninstall the rpm, in this order:

1. `systemctl --user disable --now talpy-den-core.socket talpy-den-core.service`, as each user who turned its core on, before `sudo dnf remove talpy-den`: the units go with the package, and a running core or a link in `~/.config/systemd/user` to a unit that's gone would stay.
2. Turn off Start at login in the app, or remove `~/.config/autostart/org.wzaielamri.talpyden.app.desktop` (`$XDG_CONFIG_HOME`); an entry left behind is passed over, as its `TryExec` names the app's binary. While the app is there, its commands undo what its first start turned on, as its last message says: Remove the Plan Usage Status-Line Snippet…, Answer Permission Prompts from Talpy Den…, Live Mode….
3. `sudo dnf remove talpy-den`: it takes away `/opt/talpy-den`, `/usr/bin/talpy-den`, its desktop file, its icon and its units.

The rpm itself writes nothing in a home. What the app wrote there stays: its settings, state and cache (`talpy-den` in `$XDG_CONFIG_HOME`, `$XDG_STATE_HOME` and `$XDG_CACHE_HOME`), and what step 2 names.

**The core as a background process.** `./install.sh --core` builds it (Node 18 or newer; `npm ci` first when `core/` has no `node_modules`) and installs it as a systemd user service that its socket starts: `dist/talpy-den-core.js` and `dist/code/` go to `~/.local/share/talpy-den/core` (`$XDG_DATA_HOME`), and the two units of `core/systemd/` to `~/.config/systemd/user` (`$XDG_CONFIG_HOME`), with node's path and that folder filled in; then it enables `talpy-den-core.socket`. The socket unit listens on `$XDG_RUNTIME_DIR/talpy-den/core.sock` (the folder 0700, the socket 0600), and the first window that connects starts `talpy-den-core.service`, one core for every window, with a session of its own for each (`core/src/service/`). systemd starts a core that crashed (exit 1) again 1 s on, never one that refused to start (exit 78: its folder isn't private, no `$XDG_RUNTIME_DIR`, not systemd's socket), and at most 5 times within 60 s of the first start (`StartLimitIntervalSec`, `StartLimitBurst`): past that the socket fails too and stops listening, so every window runs the core itself, until `systemctl --user reset-failed talpy-den-core.socket talpy-den-core.service` and `systemctl --user start talpy-den-core.socket` (the tests' stand-in for systemd, `core/test/support/activate.py`, reads those settings from the unit and does the same). Two variables are for the tests: `TALPY_DEN_CORE_IDLE_GRACE_MS` in the core's environment shortens how long it keeps its Python worker and its lock watch after the last window left (30 s), and `TALPY_DEN_DEMO_STEP_MS` in a window's environment sets demo mode's pace (8 s), read from any window's, the core's sessions too, so the tests hold the story still. While the screen is locked (the core follows `org.freedesktop.ScreenSaver` through `gdbus`), its windows' pages are told they're hidden and this computer is checked at the hidden pace (10 s); checks and notifications go on. A stop or restart ends the core's own process alone (`KillMode=process`): it ends its Python worker and gdbus itself (gdbus runs under util-linux's `setpriv --pdeathsig TERM` where there is one that takes it, 2.33 or newer, else gdbus itself, and the worker ends at the end of its input, so both end with a core that's killed too), and the ssh connections its helpers opened (`ControlMaster`, kept a while by `ControlPersist`), which VS Code's terminals of SSH chats share, stay up. A plain `./install.sh` upgrades the core when it's installed (and restarts it: connected windows connect again; a reply a Talpy Chat tab held a moment, to be taken back, is sent at once as the core stops, which waits 2 s for that at most, except one to a chat that may run in the window's own terminal, which the journal says it couldn't send), and `./install.sh --uninstall --core` removes only the core (`--uninstall` removes it too). VS Code looks for the socket as a window starts: there, the window uses that core (`core/src/client/coreClient.ts`: `connectCore` joins it, its hello naming the kind of client, `vscode` or the app's `app`; `keepSession` keeps the window's session, the core's or its own), else it runs the core itself, as it always did; the Talpy Den log says which (*Connected to Talpy Den's core (build …)*, or *Runs Talpy Den's core in this window:* and why). A window connects only to a core of its own build (`<version>+<hash>` of `core/src`, the backend and the shared `.mjs`: `core/build/buildId.mjs`); a core of another build refuses it, and the window runs its own. So install the core and the `.vsix` from one checkout: after a `git pull`, `./install.sh` upgrades the core and `npm run package` in `vscode/` makes the matching `.vsix`.

To run the core by hand instead (the service stopped first: `systemctl --user stop talpy-den-core.socket talpy-den-core.service`), give it its socket as systemd would; it refuses a folder that isn't yours and private, and its journal's lines go to the terminal (the service's: `journalctl --user -u talpy-den-core.service`):

```bash
mkdir -p -m 700 "$XDG_RUNTIME_DIR/talpy-den"
systemd-socket-activate -l "$XDG_RUNTIME_DIR/talpy-den/core.sock" node core/dist/talpy-den-core.js
```

`TALPY_DEN_CORE=off` in VS Code's environment (`TALPY_DEN_CORE=off code`) makes its windows run the core themselves without looking for the socket, and in the app's (`TALPY_DEN_CORE=off talpy-den`, or `npm start` in `app/`) the app's session. The core's tests run it as a process under `core/test/support/activate.py`, a stand-in for systemd's socket activation (`core/test/service.test.ts`); `core/test/coreClient.test.ts` joins it as a client of either kind, VS Code's connect a window to it (`vscode/test/coreClient.test.ts`), and `vscode/test/parity.test.ts` runs one scenario twice, in the window and connected, and compares what a user would see. They never reach your systemd, your runtime folder or your `~/.claude*`: each has a runtime folder of its own and a made-up home (`tools/bench/fake_chats.py`), with a `claude` that fails and stand-ins for `gdbus` and `ssh` first on PATH.

```
package/                  the Plasma widget (what install.sh installs)
├── metadata.json
└── contents/
    ├── ui/               QML: main.qml (data, actions), FullRepresentation.qml (popup), GroupSection.qml (account),
    │                     SessionRow.qml, PetStrip.qml + Pet.qml (pets), hub/Hub.qml (checks shared by all copies), …
    ├── code/             Python: talpy_den.py (status; poll.py runs it for each check, compiled code kept in ~/.local/share/talpy-den),
    │                     jump.py (actions), sharing.py (shared chats), accounts.py (accounts), remote.py (SSH),
    │                     markdown_page.py (plans and runs as a web page), notify_sound.py
    ├── config/           settings schema and pages
    ├── ui/talpy/         Talpy, the pet: its parts, moods and actions (shared with GNOME and VS Code)
    ├── ui/icons.mjs      the icon table: one icon per meaning for Plasma, VS Code and GNOME (tests/test_icons.py)
    └── pets/             Talpy's notification icons (made by tools/talpy_icons.mjs)
gnome/                    the GNOME Shell extension: extension/ (GJS: indicator.js, logic.js, ui/, prefs.js), build.sh, tests/
core/                     what runs Talpy Den, with no `vscode` import (TypeScript), so an app can run it too; the extension bundles it:
│                         src/: host.ts (HostServices: what the host provides), ports.ts (terminals, editor, Talpy Chat's pages,
│                         the dashboard's pages, the window's status bar, badge and context keys), session.ts (a window's session:
│                         startSession builds the rest for one window, every command a SessionCall), settings.ts, and the modules
│                         by area (dashboard, dashboardPages, windowView, actions, accounts, notify, chatPanes, relay, dictation,
│                         settingRows: the app's settings page's rows the core fills in, …);
│                         src/agents/claudeCode/ (Claude Code's files, the backend and its Python worker, SSH), src/platform/linux/
│                         (desktop, the core's socket folder), src/shared/ (the model and types shared with the view); the core as a
│                         process: src/service/ (main.ts under systemd's socket, core.ts a session per window), src/protocol/ (the
│                         connection: frames, requests, events, the hello), src/remote/ (a window's host, ports and session across
│                         it, both ends), src/client/ (a window joining the core, VS Code's or the app's: coreClient.ts, connectCore
│                         and keepSession, the window's session, the core's when its socket is there, else its own); systemd/ (its
│                         user units); test/: its tests, with FakeHost (a host for tests),
│                         support/fakePorts.ts (its ports), support/modes.ts (a session's test worlds, in a made-up home: in-process
│                         and connected) and support/activate.py (systemd's socket activation, for the tests)
vscode/                   the VS Code extension (TypeScript: src/ the host's side: VsCodeHost, the ports, the view, and extension.ts,
                          which starts the window's session (core/src/client's keepSession) and registers the commands; webview/
                          its view, which the app shows too, with theme.css: VS Code's theme for a page VS Code doesn't show);
                          each build copies the backend, Talpy and the snippet into vscode/vendor/
app/                      the app (Electron, TypeScript): src/main/ (main.ts, its windows and the dashboard's, the talpy: protocol,
                          the lockdown, the shell the core's app host works through, the session: keepSession as an "app"
                          client), src/preload/ (what VS Code's pages get from VS Code), pages/ (the pages' HTML), test/
statusline-snippet.sh     the snippet install.sh adds to your status line
tests/                    unit tests: they build Claude Code's files in temporary folders
tools/                    render_popup.sh (offscreen screenshots), talpy_icons.mjs (Talpy's still pictures), talpy_font.py (VS Code's
                          status bar icon font of them: needs potrace and python3-fontforge), gnome/ (headless GNOME Shell test),
                          check_public.py (nothing private gets committed), bench/ (Talpy Chat's timings, before and after a change)
```

`npm test` builds the tests and runs `node --test "out/test/**/*.test.js"`: the extension's tests are in `vscode/test`; the core's, in `core/test`, run with `npm test` in `core/`; the app's, in `app/test`, with `npm test` in `app/` (each builds to its own `out/test`). The quoted glob is expanded by Node's test runner, which needs Node 21 or newer (CI uses 22).

The tests build Claude Code's files (sessions, background jobs, transcripts, shared-chat links, a switched `~/.claude` link) in temporary folders. `tests/test_remote.py` drives the SSH code through a stand-in `ssh` that runs the command locally.

**Releases:** the Plasma widget, the GNOME extension, the VS Code extension and the app (its rpm) share one version (`tests/test_release.py` checks the app's). Raise it in `package/metadata.json`, `gnome/extension/metadata.json`, `vscode/package.json` and `app/package.json`, add a `## <version>` entry to `CHANGELOG.md` and `vscode/CHANGELOG.md` (the first starting with a short `### Highlights` list, then `### Every change`: the release page shows only the highlights, with links to both changelogs), commit, then push a tag (`git tag v<version> && git push origin main v<version>`). The release workflow checks, tests and builds the widget's `.plasmoid`, the GNOME extension's zip and the `.vsix`, and publishes them with those entries as the notes; it doesn't build the app's rpm yet (`npm run rpm`, above).

**When Claude Code updates:** Talpy Den reads Claude Code's files, talks to its background service and matches its wording, most of it not a documented interface. [claude-code-updates.md](claude-code-updates.md) lists each of these reliances, where the code uses it, how to check it on a new version and which test covers it; go through it after a Claude Code update, and add an item when new code relies on something new.

**Nothing private:** `tools/check_public.py` refuses commits with tokens, keys, IP addresses, emails, home folders or anything naming the machine it runs on or its SSH hosts (CI runs it on every file and the whole history). Turn it on once per clone with `git config core.hooksPath .githooks`. The hooks run it as `main` has it committed, so a branch you commit or merge on (a pull request's) can't run its own copy; a change to it checks commits once it is on `main`.

**Contributing:** issues and pull requests are welcome. Please run the tests, and check QML changes with `tools/render_popup.sh`. Keep `talpy_den.py` and `sharing.py` compatible with Python 3.7, because they also run on SSH hosts (a test checks this).
