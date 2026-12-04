# Talpy Den as an app (design)

Date: 2026-11-20. Size: a project (full design).

## Intent

Talpy Den today is three front ends over one Python backend: the Plasma widget
(about 36,000 lines of QML), the GNOME Shell extension (about 9,000 lines of
JavaScript, behind on features) and the VS Code extension (about 27,000 lines
of TypeScript and React, at parity with Plasma). Every feature is written two
or three times, and GNOME keeps falling behind.

The owner wants **one Talpy Den app that is the same for everyone**: the same
screens and behaviour on every system, so that **a change made once reaches
every platform**, and shipping it is "wrap the same app as a deb, an rpm, and
later an exe or a dmg". In the owner's words: "the same feeling for all users,
and when I change something it changes for all, so it's easy to maintain later
on all platforms."

It is also the base for what comes later (not built now): other agents next to
Claude Code, then Talpy Den's own agent harness (agentic coding, a companion
agent for the whole system), and maybe a phone app. For that, Talpy Den has to
be an app with its own background process, not a widget inside plasmashell.

Two measurements from 2026-11-20 on the owner's laptop back this up:
plasmashell used 66–92% of a core while Talpy Chat windows were open (each one
a plasmashell window), every reinstall of the widget restarts plasmashell and
closes every Talpy Chat window, and the status check starts Python every 2 s
(0.14 s each, about 5% of a core, in both Plasma and VS Code when both run).

## Who it's for

Mainly the owner today ("not many people use it, I think only me for now");
public users later, through packages. The owner uses the Plasma widget daily on
KDE (panel icon plus the full dashboard on the laptop's desktop) and Talpy Chat
windows spread over several screens.

## Goals

1. **One app** (the "Talpy Den app") with everything Talpy Den does today on
   Plasma and in VS Code: the dashboard (chats, accounts, plan usage, SSH hosts
   and containers, pets, games), Talpy Chat, Projects, Permissions, Recap,
   queued tasks, finding chats, notifications. The owner: "everything should be
   identical in both"; the first release is the **union** of the two (see
   "Parity on release day").
2. **One UI**: the app's screens are the VS Code extension's React UI
   (`vscode/webview`), so VS Code and the app show the same thing and a feature
   is written once.
3. **One core**: a background process per user that watches Claude Code once
   and pushes changes to everything connected (app windows, VS Code, the Plasma
   and GNOME parts, Talpy Den Display's `jobs.json`).
4. **VS Code keeps working on its own.** Without the app installed it runs its
   own copy of the core, as today; with the app installed it connects to the
   app's core. ("It is easier for VS Code users, or they would feel pushed.")
5. **KDE**: the panel icon shows Talpy's glyph, the badge and the usage %; a
   click opens the app (no popup). An optional desktop widget shows the full
   dashboard on the desktop, as today (the owner's screenshot of 2026-11-20);
   a chat clicked there opens its Talpy Chat window.
6. **GNOME**: the top-bar icon with the badge and a short list; a click opens
   the app.
7. **Talpy Chat**: each chat in a window of its own, from the app.
8. **Packages**: rpm (Fedora) and deb (Ubuntu) from repositories, so updates
   come with the system's updates; later exe (Windows) and dmg (macOS). In
   2.0 the rpm and deb are files on the GitHub release; the repositories come
   later (see "Releases, in order").
9. **Interfaces defined now, used later**: an agent adapter (Claude Code is the
   only one now), one client connection, and a platform layer (Linux now).

## Non-goals (for now)

- Talpy Den's own harness, agents other than Claude Code, the phone.
- macOS and Windows builds (designed for, not built; see "Later").
- Rust (see "Rust: what and when").
- New features: 2.0 is the app at parity (built in releases 3 and 3b), shipped
  to everyone; nothing new for it.

## Anti-goals

It would be a failure, even if it works, if:

- VS Code users have to install the app to keep using Talpy Den.
- Any promise in `docs/privacy.md` breaks: a network port, telemetry, data
  leaving the computer that doesn't leave today.
- The owner, or anyone, loses something they use: 2.0 removes nothing, and a
  widget's old popup goes only once the app has everything it had.
- It is heavier than today: CPU while idle or locked, a desktop widget that
  redraws the desktop for nothing, an app that draws while hidden.
- There are still two UIs to keep in step.

## Constraints

- **Targets**: Linux first. Full desktop integration on current Fedora (KDE
  Plasma 6, GNOME 51) and Ubuntu 26.04 LTS (GNOME 50); the GNOME extension
  supports 49, 50 and 51 (its 43/44 version kept as today if cheap). On Ubuntu
  24.04 LTS (GNOME 46) and Kubuntu 24.04 (Plasma 5): **the app and its tray
  icon only** (owner, 2026-11-20): no top-bar list, and on GNOME a chat's
  terminal can't be brought to the front there. Later macOS, Windows, the
  phone.
- **Privacy** (`docs/privacy.md`): nothing is sent anywhere; Talpy Den calls
  no Anthropic API itself; it reads Claude Code's files and runs `claude`,
  `ssh` and container tools as the user does; its files stay where they are and
  readable only by the user.
- **SSH hosts and containers** keep running the Python scripts (`remote.py`
  sends them compressed, as since 2026-11-20); Python 3.7 there.
- **Users keep their own Claude Code sign-in.** Talpy Den doesn't sign in to
  anything.
- `tools/check_public.py` (nothing private in commits), one shared version for
  every artifact (`docs/development.md`, Releases), the reliance list in
  `docs/claude-code-updates.md`.
- The owner is a single developer: the plan has to keep every step a working
  release.

## Approaches

Considered (2026-11-20, with the owner):

| | A. Electron + shared TypeScript core | B. Python core + Electron UI | C. Tauri (Rust) + Node sidecar | Native Qt app |
|---|---|---|---|---|
| UI | VS Code's React UI, as is | as is | as is | rewrite or Plasma QML |
| Core | VS Code's host code, moved into a shared package | host logic rewritten in Python | the TypeScript core run by a bundled Node | QML logic |
| VS Code without the app | runs the same core package | needs the Python service or its own copy | same as A | separate UI |
| Same look everywhere | yes: Chromium everywhere | yes | no: WebKitGTK on Linux, WebKit on macOS, Chromium on Windows | yes |
| Size | ~100 MB download, ~200–300 MB memory | same | ~10 MB, ~80–150 MB | lighter |
| Long term (harness, coding, companion) | Anthropic's official SDKs (Client SDK, Claude Agent SDK) and the MCP SDK are TypeScript and Python; VS Code's editor (Monaco) and terminals (xterm.js, node-pty) run on Node and Chromium | Python SDKs fine, UI as A | Rust has no official Anthropic SDK; the agent code would still run in the bundled Node | two UIs (app and VS Code) |

**Picked: A (owner, 2026-11-20).** It reuses the code VS Code users run today
for both the UI and the core, keeps one UI, looks the same on every system, and
is where the agent SDKs and coding components live. B rewrites working code;
C costs a second runtime and a weaker engine on Linux, the main platform, for a
smaller download; Qt keeps two UIs. Flutter was ruled out (a rewrite of
everything).

**Measured (2026-11-20, a throwaway test on the owner's laptop, Fedora KDE on
Wayland).** The UI's demo pages (`vscode/dev/harness.html` for the dashboard,
`vscode/dev/chat.html` for Talpy Chat), the same timeline in Electron 45.4.1
(Chromium 156) and in WebKitGTK 2.54.2, the engine Tauri uses on Linux (in a
small GTK window; Tauri's own shell would add little). Memory is PSS summed
over each app's processes:

| | Electron 45 | WebKitGTK (Tauri on Linux) |
|---|---|---|
| Dashboard, click to visible (first window) | 400 ms | 939 ms |
| A Talpy Chat window, click to visible | **~90–150 ms** | ~520–565 ms |
| Memory: the dashboard alone | 337 MB | **~190 MB** |
| Memory: each further chat window | **~20 MB** | ~55 MB |
| Memory: dashboard + 10 chat windows | **588 MB** | ~750 MB |
| CPU: dashboard (demo data, pets moving) | 50% of a core | 37% |
| CPU: dashboard + 10 chat windows | 110% | 95% |

What it means: WebKitGTK is lighter only for a single window; with many
chats open, which is how the owner works ("many agents in parallel, many chats
loaded at the same time… I click and I get directly the answer"), Electron
opens a chat about five times faster and needs less memory. Both engines draw
the UI the same way. And in both, **the UI's own animations cost the CPU**
(half a core for the dashboard's demo, ~5–6% for each idle chat window), so
the shared UI needs the treatment the Plasma widget got on 2026-11-20 (see
"Performance budgets"); VS Code's users gain from it too.

The owner's condition: **the shell stays replaceable.** The UI and the core
talk only through Talpy Den's own connection, never through Electron APIs, so
the shell could become Tauri later without touching either.

And **the UI stays replaceable too**: it holds no logic of its own. It draws
what the core sends and sends back what the user did; what a chat's state
means, what to notify, what an action does, all of it is decided in the core.
If Talpy Den later becomes an editor in Zed's league and the web UI isn't
enough (the owner asked, 2026-11-20), a native front end (GPUI, say) is one
more client of the same core: only the UI is written again, never the agents,
the harness, the adapters or the connection. GPUI was weighed now and left for
then: it would cost the whole UI before anything ships, give up the UI shared
with VS Code (which shows only web UIs) and the Plasma desktop widget, and it's
young outside Zed; an agentic coding app (editor, terminals, diffs, many
agents) is what VS Code and its forks already build on Electron (Monaco,
xterm.js). A shortcut to "Talpy Den in Zed": Talpy Den's harness can itself
speak ACP as an agent, and then runs inside Zed and the other ACP editors.

## The design

### Overview

```
   Claude Code (sessions, transcripts, hooks, service socket, CLI)
                 │                      ┌── SSH hosts / containers
                 ▼                      │   (Python scripts, as today)
   ┌──────────────────────────────────────────────┐
   │ core (TypeScript, a user background process) │
   │  agent adapter: Claude Code                  │
   │  platform layer: Linux                       │
   │  Python worker (talpy_den.py, week.py, …)    │
   └──────────────┬───────────────────────────────┘
                  │ one set of messages: a Unix socket only the user can open
                  │ (app, VS Code), and the session D-Bus (Linux desktop parts)
   ┌──────────┬───┴──────────┬──────────────┬───────────────┬──────────────┐
   app        VS Code         Plasma panel   Plasma desktop  GNOME          jobs.json
   (windows,  (same UI;       icon (glyph,   widget (the     extension      (Talpy Den
   tray)      own core if     badge, %)      dashboard)      (icon, list)   Display)
              no app)
```

### The core

**What it is.** The VS Code extension's host code (`vscode/src`: actions,
dashboard, chat pane, transitions, notifications, accounts, live watcher,
remote hosts…, with `vscode/src/shared`) moved into a package of its own
(`core/`), plus the Python backend as today. It runs in one of two places: as
the app's background process, or inside VS Code when the app isn't installed.

**Host services.** 21 of the 38 host files call VS Code's API today (mostly
`vscode.window` 156×, `vscode.commands` 67×, `vscode.workspace` 45×,
`vscode.Uri` 44×, `vscode.env` 24×). Those calls go behind one interface the
core asks for: notify, ask (quick pick, input, confirm), open a terminal or a
URL, read and write settings, the clipboard, the status bar text. VS Code
implements it with its API (behaviour unchanged); the app implements it with
its own windows and the platform layer.

**Agent adapters.** The owner wants other agents to be easy to add later:
Gemini CLI and the like, and the owner's own agent on a custom endpoint.
Everything that knows one agent sits behind one interface, and the rest of the
core, the connection and the UI speak only agent-neutral terms:

- **An agent-neutral model.** A chat (its agent, state, folder, host), its
  turns and messages, tool calls (kind, title, status, the diff they make),
  permission requests (with their options), questions, a plan (to-do list),
  subagents. Usage windows, accounts, background jobs, Remote Control and the
  like are **capabilities**: an adapter says which it has, and the UI shows
  only those (a Gemini chat shows no Claude plan bars). Each chat carries its
  agent's id, and the UI names the agent ("Claude", "Gemini") where today it
  says Claude.
- **Two kinds of adapter.**
  - *Watching*: the agent runs elsewhere (a terminal, an SSH host) and Talpy
    Den reads its files and drives it from outside: **Claude Code** today,
    shaped by the sections of `docs/claude-code-updates.md` (sessions,
    background jobs, the service socket, the CLI, transcripts, hooks, settings,
    the status line, wording, SSH hosts and containers).
  - *Running*: Talpy Den starts the agent and talks to it. The general route
    is the **Agent Client Protocol** (ACP: an open standard, JSON-RPC over the
    agent's stdio, the editor-to-agent counterpart of what LSP is for language
    servers). Its agent list (agentclientprotocol.com, 2026-11-20) names 51,
    among them Gemini CLI, Goose, OpenCode, Qwen Code, GitHub Copilot and
    Cline natively, and Codex CLI and Claude Agent through adapters. **One ACP
    adapter covers all of them**, and the owner's own agent plugs in by
    speaking ACP. Talpy Den's own harness is a running adapter too, on the
    Claude Agent SDK (TypeScript).
- **The model follows ACP's terms** where they fit (sessions, prompt turns,
  session updates, tool calls and their updates, permission requests, plans,
  the file system and terminal requests an agent makes of its client), so the
  ACP adapter maps one to one, and Claude Code's adapter translates its files
  into the same terms.

Now: only the Claude Code adapter, with the agent-neutral model and the
capabilities in place (release 1 makes the shared types agent-neutral where
it costs little, with no change users see). Later: the ACP adapter, with Gemini
CLI as its first test.

**Platform layer.** What differs per system, Linux only now: finding running
chats (`/proc`), bringing a chat's terminal to the front (Konsole, tmux, GNOME
Terminal, Ptyxis; KWin and the GNOME extension's raiser), notifications and
their sounds, phone notifications (KDE Connect), file locations (XDG folders,
`~/.claude*`), dictation's recorder.

**Python.** The scripts stay. The status check stops starting Python every
2 s: a **long-running Python worker** (one process, `poll.py`'s cached code)
answers the core's requests over its stdin and stdout. That removes the start
cost (about 5% of a core today) without a rewrite. Moving local logic from
Python into the TypeScript core is allowed step by step later (macOS and
Windows have no Python by default); the SSH-host scripts stay Python.

**One per user, started on demand.** With the app installed, a systemd user
socket unit owns the socket (`$XDG_RUNTIME_DIR/talpy-den/core.sock`, folder
mode 0700) and starts the core at the first connection (the panel icon at
login, the app, VS Code); the core keeps running (it notifies and starts queued
tasks even with no window). Without the app (VS Code alone), VS Code runs the
core inside itself, as today, and listens on no socket.

**Locked screen.** The core watches `org.freedesktop.ScreenSaver`
(`ActiveChanged`, as the Plasma widget does since 2026-11-20) and tells every
client; what moves holds still while locked, and a client covered by windows
says so to the core the same way. Checks and notifications go on.

### The connection

One set of messages, reached two ways, both only by the user's own processes:

- **The socket** (the app, VS Code; every platform later): a Unix socket,
  newline-delimited JSON. The messages start from the ones the VS Code UI and
  host exchange today (`WebviewMessage`, 62 kinds, and `HostMessage` in
  `vscode/src/shared/types.ts`), plus what thin clients need: a small
  "summary" (the badge count and colour, usage %, the glyph's mode, the short
  list) and "open this" requests (open the app, a chat, settings).
- **The session D-Bus** (Linux's desktop parts: the Plasma widgets and the
  GNOME extension): a small interface of the core with the summary (a property
  and a change signal), the "open this" methods, and a relay that carries the
  same messages for the desktop widget's page. Plasma's QML reaches it with
  `org.kde.plasma.workspace.dbus` (its `SignalWatcher` and `asyncCall`, used by
  the widget's lock watch since 2026-11-20) and passes messages to and from the
  page with QtWebChannel's `WebChannel`; GNOME uses Gio. So the Plasma parts
  stay plain QML: **no compiled code**, nothing to rebuild for each distro or Qt
  version, and the packages still come from one `electron-builder` setup.
- A hello first: protocol version, client kind, what it subscribes to. A client
  gets the full state, then changes.
- There is no TCP port, not even on localhost. The socket's folder is mode
  0700; the session bus is the user's own.
- Talpy Den Display's `$XDG_RUNTIME_DIR/talpy-den/jobs.json` is written by the
  core, as today.

### Parity on release day

The app carries what each front end has today (the reviewer counted 54 Plasma
settings, `package/contents/config/main.xml`, and 43 VS Code ones). Built in
releases 3 and 3b; the check is made again before an old popup is removed
(release 5):

- **From Plasma, into the core and the app**: phone notifications through KDE
  Connect (`phoneWhileAway`, `phoneFinished`, `phoneDevice`), the shortcuts
  (the chat that needs you, Talpy Chat: global shortcuts through the platform
  layer, KDE's KGlobalAccel and GNOME's as the extension does today), the app
  that shows Markdown (`markdownApp`: Okular or the browser), the side
  questions' model, Talpy Chat's terminal font, the Accounts and Hosts settings
  pages. The icon's blink stays with the panel icon.
- **The app's own, where VS Code gives its own today**: a **settings page** in
  the shared UI (`vscode/webview` has none: its gear opens VS Code's Settings)
  with the union of the settings; **pickers, inputs and confirmations** in the
  UI where VS Code uses quick picks and input boxes (35 calls); a **command
  menu** for the commands VS Code puts in its palette (about 35: Live Mode,
  Dictation Models, Old Chats, Show Hidden…).
- **Handed off, as Plasma does today**: a chat's changes open in VS Code's
  changes view through Talpy Den's `vscode://` links when VS Code is installed,
  else a diff per file (`code --diff`, `jump.py`); plans in Okular or the
  browser; plan line comments stay VS Code's. The app's own diff and review
  views come later (Monaco), with agentic coding.

### Notifications and questions

One place decides: the core. When a client window has focus (an app window or
a VS Code window connected to the core), the notification and its question
(Allow, Deny, Reply, an answer) show there, in the window, as VS Code shows them
today; otherwise as a desktop notification (KDE, GNOME), with actions where the
desktop has them. Clients tell the core when they gain and lose focus. A
notification shows once, where you're looking. The Monday Recap and the "while
you were away" summary follow the same rule.

### The app (Electron)

- **Main process**: windows, the tray icon (KDE; Ubuntu's GNOME has tray
  support, Fedora's GNOME gets the extension instead), single instance (a
  second start brings the open window to the front), the connection to the
  core. The app's windows talk to the main process through a preload bridge
  that offers exactly what `webview/env.ts` offers today (`post`, messages in,
  saved state), and the main process relays to the core.
- **Windows**: the dashboard (the VS Code view's UI) and one Talpy Chat window
  per chat (`chat.tsx`), as Plasma does today.
- **Security**: context isolation and the renderer sandbox on, no Node in the
  pages, a content security policy of local files only, no navigation away, no
  remote content; links open in the browser (http and https only).
- **The core** runs as a separate process with Electron's own Node
  (`ELECTRON_RUN_AS_NODE`), so no system Node is needed.

### The chat area, colours and the chat menu (owner, 2026-11-22)

**Why.** The owner runs many chats at once and wants to keep several in view
and work in them side by side, like Konsole's split view, without a window per
chat. They also want to spot the chats they care about at a glance.

**The chat area.**
- The app's main window has two parts: the dashboard and the chat area. Either
  can be hidden, never both. That gives three views: the dashboard alone
  (today's look), the dashboard with the chat area beside it, and the chat
  area alone. A button and a shortcut switch between them, and the choice is
  remembered.
- You drag a chat from the dashboard into the area:
  - into an empty area, it fills the area;
  - onto a tile's edge, it splits that side.
- Tiles are moved by dragging their frame. Closing a tile makes the others
  fill its space. The layout is remembered.
- A tile's frame shows the chat's name, its state (working, waiting for you,
  done), its host or container, and the time. A chat waiting for you gets a
  coloured frame, as its row does.
- Each frame has three buttons:
  - **full ↔ card**, per tile and remembered;
  - **maximize**, which keeps the tile inside the area;
  - **own window**, which opens the normal Talpy Chat window. A chat can be in
    a tile and in its own window at once.
- **Full** is the whole Talpy Chat: the conversation and the reply box.
- **Card** is the dashboard's own row for that chat, the last few lines of the
  chat (usually Claude's latest reply) and a small reply box.
- A newly dropped chat starts full. This is the builder's default, open to
  change.

**Colours.**
- A chat has a colour only when you give it one, from a palette of about 8
  colours that read well in light and dark themes. Chats you never colour look
  as they do today. This is option (a), the owner's choice: the colour stands
  out because only marked chats carry one.
- The colour shows everywhere the chat does:
  - a stripe on its dashboard row's left edge and a dot by its name;
  - its tile frame and its window header;
  - a dot in the tray menu;
  - Plasma's list and VS Code's list.

  It is kept with the chat's other per-chat settings (star, keep going), so
  every client shows the same colour.
- The dashboard can be filtered by colour ("only my red chats").

**The chat menu.**
- One ⋯ button per chat opens a menu with everything you can do to that chat.
  It opens from the dashboard row, the tile frame and the window header, and
  also on a right-click on the row. The menu holds:
  - colour (the palette and "none");
  - Star, Keep going after limits, and Notify me for this chat, as toggles that
    switch in place without closing the menu;
  - Add to the chat area and Open in its own window;
  - Rename, Share, Move to another account, and Hide.
- The row keeps only the one button its state calls for: "Keep going" at a
  limit, "Stop" while it works. Everything else moves into the menu.
- VS Code's view uses the same UI, so it gets the same menu.

**How it is built** (approach 2 of 3; the owner chose it):
- The tiles live in the dashboard's own page. The chat page becomes a
  component that one page can show several times, so there is one renderer
  process and one beat for everything, and the frames, drag and drop and
  overlays are plain DOM.
- The two alternatives were set aside:
  - a browser view per tile: a process and a beat per tile, and drag previews
    can't pass over the views;
  - an iframe per tile: a context and a beat per frame, messages routed
    between frames, and dragging over frames needs workarounds.

**Fast and smooth** (the owner: "make sure the app and those features are
really fast and smooth"). These are measured in the release's final check:
- scrolling, dragging and resizing tiles run at the screen's rate, with text
  that stays sharp while it moves;
- a chat opens in a tile or a window in under 150 ms;
- typing echoes at once;
- nothing runs while nothing changes;
- a tile or card nobody can see draws nothing, and cards don't animate;
- with ten tiles open and idle, the window stays within the dashboard's
  budget below.

**Release:** 3b. It needs 3a's chat windows and chat component.

**My calls** (settled after the builder check; for the owner to check):
- **Notify me for this chat** is new. It is a per-chat switch, on by default:
  - on, the chat follows the global notification rules as today;
  - off, it never notifies (waiting, done, limits), whatever the global
    rules say. It still counts in the badge.

  It is kept with the chat's colour and star.
- **Rename** sends `/rename <name>` to the chat by the same route as any
  message, once its turn is over. Claude Code keeps the name in the chat
  itself, so every client and Claude Code agree. Talpy Den keeps no names of
  its own.
  - A name is for display only, and it is checked by a test. Talpy Den finds,
    opens, resumes, queues for, colours, stars and tiles a chat by its session
    id, never by its name. A renamed chat therefore resumes exactly as before
    (`claude --resume <id>`), and two chats may share a name.
  - Where a chat's route can't take a slash command, Rename says so rather
    than writing a name of Talpy Den's own.
- **Move to another account** is the existing hand-over (`actions.handOver`).
  It only moves into the menu.
- **One chat, one tile:** dropping a chat that is already in the area moves
  its tile there. It may also be in its own window at the same time. The
  window and the tile share the chat's draft, but each keeps its own scroll
  and selection.
- **A tile's chat:**
  - it ends: the tile stays and shows it as done;
  - it is hidden on the dashboard: the tile stays;
  - it is gone (deleted): the tile says so, with a Close button;
  - its host or container can't be reached: the tile shows that, as the chat
    window does.

  On restart, tiles of chats that are gone are dropped.
- **Layout:** a tree of splits, like Konsole's, not a fixed grid.
  - Dropping on a tile's edge splits it; dropping on its centre swaps the two
    chats.
  - A tile is at least about 280×160 px. Below that the area won't split
    further, and a drop says so.
  - There is no hard cap on tiles; ten is the measured case.
- **Where things are kept:**
  - The colour and Notify me are per-chat settings in the core's shared state,
    like the star, so every client sees them.
  - The layout, which view is shown (dashboard, area, both) and each tile's
    full or card setting are the app's own window state.
- **Timing per client:** VS Code gets the colours and the menu in 3b with the
  app (same UI). Plasma shows the colours in release 5, when its list becomes
  the thin one.
- **The card:**
  - It is the real dashboard row component (its ⋯ menu and its one state
    button) plus the last lines and a reply box.
  - The card's reply box is the chat's own reply box in a smaller form, so
    switching between full and card keeps the draft and any attached
    pictures.
- **The tray** draws a small coloured dot icon per menu item. Where a tray
  menu shows no icons, the item falls back to a `●` glyph before the name.

### VS Code

On start it looks for the socket. If it's there, VS Code is a client, and its
view and Talpy Chat tabs **load the app's installed UI files** instead of its
own, so the UI always matches the core it talks to, whichever was updated last
(the Marketplace updates the extension on its own; the app comes with the
system's updates). The extension then keeps only what only VS Code can do (its
terminals and editor tabs, the changes view, plan comments, its settings
editor, mirrored to the core's settings), which the core asks for through the
connection. If the app is older than the extension needs (a minimum app
version in the extension), VS Code runs its own core, as when the app isn't
installed. The backend's `--instance` election stays for good, as a guard
against two cores notifying.

Loading the app's UI files comes in release 5. Until then (as built in
release 2) the core serves only a window of its own build: a VS Code of
another build than the app's (the Marketplace updates the extension before
the app is updated) runs its own core and its own UI files, as without the
app, and the backend's election keeps the two from notifying twice.

Without the app, nothing changes: VS Code runs the core inside itself and uses
its own UI files. Its settings editor stays its settings page.

### Plasma

- **Panel icon** (the widget in the panel): Talpy's glyph, the badge, the usage
  % (as in the owner's screenshot), from the core's summary; a click opens the
  app (or brings it to the front). No popup. The glyph keeps today's rules (it
  moves on the beat, one frame a picture, holds still under the locked screen).
- **Desktop widget** (optional, Add Widgets): the dashboard in a Qt web view
  (QtWebEngine, `qt6-qtwebengine` on Fedora), showing the app's UI files from
  the installed app. It keeps the cover watch (`CoverWatch.qml`) and tells the
  page when it's covered or the screen is locked (the `visible` message exists
  already), so the pets hold still for nobody.
- Both reach the core through its D-Bus interface, in plain QML (see "The
  connection"): the panel icon reads the summary; the desktop widget's page
  gets a bridge object through `WebChannel` in place of `acquireVsCodeApi`.
- The old popup and desktop dashboard (`package/contents/ui`) are removed in
  the thin widgets' release (release 5), not in 2.0. Until then the old widget
  is held: not published after 1.24.1 (its last) and no work goes into it
  (owner, 2026-12-04; it was "switch at once, on release day" before).

### GNOME

The extension keeps the top-bar icon, the badge and a short list (the chats
that need you, a line per working chat), opens the app on a click, and keeps
the window raiser that only the shell may do (bringing a chat's terminal to
the front). It reaches the core through its D-Bus interface (Gio). Its popup's
other parts are removed. On Fedora's GNOME, which shows no tray icons, it is
the app's top-bar icon. Release 5 (thin widgets); until then the old extension
is held like the Plasma widget (not published after 1.24.1, no work).

### Settings

One settings file owned by the core (`$XDG_CONFIG_HOME/talpy-den/settings.json`),
with today's settings (the same in Plasma, GNOME and VS Code, in the same
order). The app has a settings page (the UI's); VS Code keeps its settings
editor and mirrors it to the core's file while connected; the Plasma and GNOME
settings buttons open the app's page. On first start the app imports the
Plasma widget's settings (and VS Code's, where set) once.

Things `install.sh` does in the user's files today (the status-line snippet,
the permission and live hooks in Claude Code's settings) a package can't do:
the app does them on first start, after asking, as `install.sh` asks.

### Privacy and security rules

- No network port; the socket only the user can open, and the user's own
  session bus.
- No telemetry, no crash reports, no analytics. Electron's crash reporter off.
- No remote content in the UI; a content security policy of local files.
- Updates: packages outside a repository ask once, on first start, whether to
  look for new versions: that check reads the GitHub releases list and sends
  nothing about the user, and `docs/privacy.md` says so. Off means never. In
  2.0 that's the rpm and the deb (files on the GitHub release; no
  repositories yet), later the exe and dmg. Once the rpm and deb come from the
  repositories, they update through the system's updates and check nothing by
  themselves.
- Everything `docs/privacy.md` lists stays true; it gets a section for the app.

### Performance budgets

Checked the way they were measured on 2026-11-20 (per-thread CPU from `/proc`,
a KWin script counting each window's repaints):

- The core: under 1% of a core on average while chats work, near 0 when none
  does and while the screen is locked.
- The app: nothing drawn while its windows are hidden or minimized; a Talpy
  Chat window while a tool runs no worse than today's 32 repaints a second
  (Chromium repaints only the changed area).
- **The shared UI's animations** (measured above: half a core for the
  dashboard's demo, ~5–6% for each idle chat window, in both engines) follow
  the rules the Plasma widget got on 2026-11-20:
  - One clock, a beat at 30 a second in step with the screen, for everything
    that moves in a page. Effects that move together share its frames.
  - Effects move in steps, not smoothly at the screen's rate.
  - Nothing moves in a page nobody sees: hidden, minimized, covered, or with
    the screen locked.

  Targets: an idle chat window under 1% of a core, the dashboard with the pets
  moving under 10%.

  Measured on 2026-11-20 with GPU compositing on (Electron 45, ANGLE on
  OpenGL ES, radeonsi; VS Code reports the same):
  - A smooth CSS or Web Animation still costs about 15% of a core per effect,
    because the compositor draws every frame. So "let the compositor run it"
    is not cheap here.
  - Stepped CSS costs about the same as the beat for one effect alone. The
    beat wins once several effects move together, because they share frames.

  This landed in the VS Code webview first, merged into `main` on 2026-11-20:
  - the dashboard with its pets went from 51% to 31–36% of a core;
  - a working chat's Steps tab from 21% to 6.3%;
  - an idle chat is at 0.1%, so the idle target is met.

  The dashboard's 10% target isn't met at 30 beats a second; reaching it would
  take about 15 a second for the pets, a visible slowdown. That is the owner's
  call, and it is one constant, `BEAT_MS`. The app's UI is the same code, so it
  gets the same result in release 3.
- **Opening a chat**: visible within ~150 ms of the click (Electron measured
  ~90–150 ms), with ten or more chat windows open.
- The panel icon: at most today's ~14 repaints a second while chats work.
- The desktop widget: holds still covered, under windows or locked.
- Memory: the core under ~150 MB; the app with the dashboard and one Talpy Chat
  window under ~400 MB.

### Packaging, updates, releases

- `electron-builder` from one configuration: rpm and deb now; later exe and
  dmg, and an AppImage only if it's wanted (dropped for now, owner,
  2026-11-21). One version for the app, VS Code and the thin widgets.
- **Electron stays supported.** A new Electron major comes every 8 weeks and
  only the newest three get fixes (about 6 months each; 45 is the newest on
  2026-11-20, Chromium 156, supported until 2027-04-27). Each Talpy Den
  release moves to the newest stable Electron, and a security fix in a
  supported one is a release of its own. The app never ships an Electron past
  its end of life.
- **2.0**: the rpm (Fedora) and the deb (Ubuntu), the deb with an AppArmor
  profile so Electron's sandbox works on 24.04 and later (as Chrome and VS
  Code ship one), as files on the GitHub release. **Later**: the rpm in a COPR
  repository and the deb in Talpy Den's own apt repository (or a PPA), so
  they update through the system.
- **No AppImage** (owner, 2026-11-21; weighed again 2026-12-04): Talpy Den is
  several parts, not one program. An AppImage mounts itself at a new path each
  run, so the core's systemd units can't point at it; it can't bring the
  AppArmor profile Ubuntu 24.04 and later need for Electron's sandbox (it would
  run with `--no-sandbox`); it updates outside the system and needs FUSE,
  which current Ubuntu doesn't ship by default. Its one gain is reach (Arch,
  openSUSE, Debian…): an extra later if someone asks, never the main package.
- **Flathub: to look into after 2.0**, not instead of the rpm and deb. It
  reaches the most Linux users, but its sandbox stands in the way of what
  Talpy Den does: it runs `claude`, tmux, ssh and container tools, reads
  `~/.claude`, raises terminals, and writes Claude Code's hooks and status
  line, which run on the host and call Talpy Den's scripts. In a Flatpak
  nearly all of it goes through `flatpak-spawn --host`, a permission
  Flathub's reviewers question hard (granted to IDEs); and a Flatpak can't
  bring the core's systemd units or the widgets (they would come from the KDE
  Store and extensions.gnome.org).
- The packages carry the app, the core's systemd user units, the desktop
  file and the icons (the rpm today). With the thin widgets (release 5) they
  carry the core's D-Bus service file, the Plasma widgets (plain QML) and the
  GNOME extension too. The release workflow builds them with the VS Code
  extension; nothing in them is compiled per distro.

### Rust: what and when

Measured 2026-11-20 on the owner's laptop (1,177 transcripts, about 2 GB):
finding a chat across everything 0.35 s, the Recap over all of history
0.48 s, a status check 0.14 s (its cost is Python starting every 2 s, which the
worker removes). **Nothing is worth porting to Rust now.** Rust comes in piece
by piece where a measurement in the new core shows a hot spot that TypeScript
can't fix, as a native module of the core (for example: watching many files,
full-text search over a very large history, a sandbox for agent commands, a
small always-on companion process). The shell can become Tauri later because
of the connection rule above.

### Later (designed for, not built)

- **macOS, Windows**: the same app and UI; the platform layer gets their
  versions (process list, terminals: Terminal.app/iTerm2, Windows Terminal);
  the core starts with the app or as a login item instead of systemd; Python on
  this computer replaced by core code or bundled; signing (an Apple developer
  account, a Windows code-signing certificate).
- **Other agents**: the ACP adapter (Gemini CLI first; then any agent on
  ACP's list, and the owner's custom-endpoint agent once it speaks ACP).
  Agents that don't speak ACP but keep session files can get a watching
  adapter of their own, as Claude Code has.
- **Harness**: an adapter that runs agents itself, on the Claude Agent SDK
  (TypeScript), with an API key (Anthropic doesn't allow third-party products
  to offer claude.ai login unless approved); coding views from VS Code's
  components (Monaco, xterm.js).
- **Phone**: the same UI in a mobile shell, connected to the core over a
  private network (authentication required; not a public port).

## Releases, in order

Each one is a working Talpy Den. Releases 1 to 3 (and 3b) are shipped (in
1.24.x). **The order after them changed on 2026-12-04 (owner):** the app is
shipped first, as rpm and deb with VS Code, and promoted as Talpy Den's main
product; the Plasma and GNOME widgets come later, as thin, lightweight add-ons.
So the old release 4 ("the switch") is split: 2.0 removes nothing. (The
code's comments say "release 4" for the week-of-use fix round of 2026-12-02,
shipped in 1.24.0, not for this list's 4.)

1. **Core package**: the host code moves from `vscode/src` into `core/` behind
   the host services interface; VS Code runs it in-process. Nothing changes for
   users. VS Code's tests pass unchanged.
2. **Core process and connection**: the socket, the protocol, the systemd user
   units, the Python worker; VS Code connects when the socket is there.
3. **The app**: Electron with the dashboard and Talpy Chat windows, the tray,
   notifications, the settings page, pickers and command menu, the Plasma-only
   features (phone, shortcuts, Markdown app…), the one-time import, the
   first-start setup (status line, hooks); rpm for the owner's daily use, next
   to the old widget while it's being built.
4. **The app for everyone (2.0)**: the app as rpm and deb on the GitHub
   release, with the VS Code extension (Marketplace and `.vsix`) as today. The
   old Plasma widget and GNOME extension are **held until release 5** (owner,
   2026-12-04), from the first release after 1.24.1 on: not published (1.24.1
   is their last, and keeps working where it's installed: it carries its own
   copy of the backend), no CI job (`tests.yml`'s Plasma widget and GNOME
   extension jobs and `release.yml`'s build of them were removed on
   2026-12-04), and no work goes into them. A change for the app that breaks
   a test only the old widgets need drops or skips that test; the backend's
   output only grows (no field the old widgets read is renamed or removed).
   In order:
   1. **Fresh-machine check**: the app on a new user with no widget, no
      `install.sh` and no VS Code: the first-start setup (status line, hooks)
      asks, and everything runs from the app's own files. On Fedora KDE,
      Fedora GNOME (no tray: the app must work from its launcher alone),
      Ubuntu 26.04 and Ubuntu 24.04.
   2. **The deb** with its AppArmor profile (`electron-builder`'s deb target,
      Ubuntu's dependency list).
   3. **The release workflow** builds the rpm and the deb next to the
      `.vsix`, with their checksums; CI's Ubuntu runner installs the deb with
      AppArmor's user-namespace restriction left on and starts the app.
   4. **An update check**, since there are no repositories yet: asked once on
      first start, off means never; it reads GitHub's releases list and sends
      nothing about the user (see "Privacy and security rules").
   5. **Before the release**: the newest stable Electron; the performance
      budgets measured on the owner's laptop.
   6. **Docs**: the README leads with the app (rpm or deb, then VS Code); the
      widgets: coming back thin in 2.x, the app's tray icon in their place
      until then, and where 1.24.1's widget is for anyone who wants it;
      `docs/privacy.md` gets the app's section; the release page's install
      text names the rpm and the deb.
   7. The owner's test round, then the tag.
5. **Thin widgets (2.x)**, when the owner wants them; Plasma and GNOME may ship
   in separate minor releases, Plasma first (the owner's daily desktop). They
   are thin views of the **app's** core and come in its packages: installing
   the app makes them there to add, and widget and core are always the same
   build. No widget for VS Code alone (owner's question, 2026-12-04): VS
   Code's core runs only while a window is open, one per window, so a widget
   on it would go blank whenever VS Code closes; VS Code has its own status
   bar item and view. Kept small so both desktops are cheap to keep up: the
   core works out the summary once, the D-Bus interface is the one contract,
   and the desktop widget shows the app's own UI files.
   - the core's D-Bus interface (both widgets need it);
   - **Plasma**: the thin panel icon and the optional desktop widget; the
     shared modules `vscode/esbuild.mjs` and `gnome/build.sh` copy from
     `package/contents/ui` (`talpy/*.mjs`, `icons`, `sides`, `codeview`,
     `ansi`, `keys`, `find`, `bookmarks`, `newsince`, `quote`) move to a
     shared place first; a parity check (anything only the old popup has
     goes into the app first); then the old popup and desktop dashboard
     removed, their code deleted and their tests moved or dropped in the same
     release;
   - **GNOME**: the thin extension (on Fedora's GNOME it's the app's top-bar
     icon, as that GNOME shows no tray icons); the old popup removed the same
     way;
   - **VS Code loading the app's UI files** when connected. Not urgent: until
     then a VS Code of another build than the app's core runs its own core
     (`coreClient.ts`: the core serves only its own build), as without the
     app;
   - the packages then carry the thin widgets too (see "Packaging").
6. **Later**: the COPR and apt repositories (they need the owner's accounts;
   from then on the rpm and deb update through the system, and the update
   check only matters for the downloaded files); Flathub looked into (see
   "Packaging"); an AppImage only if someone asks.

## Testing

- The Python suite (`python3 -m unittest discover -s tests`) and VS Code's
  (`npm test`) keep passing through every release.
- The core: unit tests under Node, and contract tests for every message of the
  connection (both ends agree on the shapes).
- The app: an end-to-end smoke test (Electron under Playwright) with the demo
  data VS Code's harness already has (`vscode/dev/harness.html`).
- The thin parts: an offscreen render of the Plasma widgets
  (`tools/render_popup.sh`'s way) and the headless GNOME Shell run
  (`tools/gnome/shell.sh`, GNOME 50 and 51).
- The app on each target: current Fedora (KDE, GNOME), Ubuntu 26.04, and
  Ubuntu 24.04 (the app and its tray icon, the deb's AppArmor profile), on a
  fresh user with no widget, no `install.sh` and no VS Code (before 2.0).
- The deb in CI: installed on the Ubuntu runner with AppArmor's
  user-namespace restriction on, and the app started.
- The performance budgets, measured on the owner's laptop before 2.0.

## Decided by the owner (2026-11-20)

- One app, the same for all users; a change made once reaches every platform.
- VS Code keeps working without the app, and uses the app's core when it's
  there.
- Switch at once: the old popup goes on release day. *(Changed 2026-12-04: see
  below.)*
- KDE panel icon: glyph, badge, usage %; a click opens the app; no popup.
- The desktop dashboard stays as an optional widget.
- Parity: everything identical to today's VS Code version.
- Secure and private, as promised; updates when a new version is released.
- Linux first (Fedora and Ubuntu, KDE and GNOME); macOS, Windows, phone later.
- Ubuntu 24.04 and Kubuntu 24.04: the app and its tray icon only, no port of
  the GNOME extension to 46–48.
- Electron, the React UI and a TypeScript core; the shell kept replaceable;
  Rust later, piece by piece; nothing to Rust now.
- Harness and other agents later; the agent adapter now, made so that Gemini
  CLI and the owner's own custom-endpoint agent are easy to add.

## Decided by the owner (2026-12-04)

- **The app first.** 2.0 ships the app as rpm and deb on the GitHub release,
  and VS Code as today. The app is Talpy Den's main product and is promoted
  over the widgets.
- **The widgets later, thin.** The Plasma widget and the GNOME extension stay,
  as lightweight add-ons of the app (release 5), carried by its packages; no
  widget for VS Code alone. Until then they're held: not published after
  1.24.1 (their last), no CI job, and no work goes into them, to save the effort for
  code release 5 deletes.
- No switch on 2.0's release day: nothing is removed in 2.0.
- The COPR and apt repositories after 2.0; until then the app's update check
  (asked once). Flathub to look into after 2.0. No AppImage.

## My calls (for the owner to check)

- Each chat in a window of its own (as on Plasma today).
- The core started by a systemd user socket unit; VS Code alone runs its own.
- The connection: a Unix socket, newline-delimited JSON, a version in the
  hello; no TCP port at all.
- The Plasma widgets and the GNOME extension reach the core through a small
  D-Bus interface, in plain QML and Gio: no compiled code to rebuild per
  distro (the reviewer's point: a compiled QML module is tied to the Qt it was
  built with).
- VS Code, connected, loads the app's installed UI files, so UI and core
  always match; an app older than the extension's minimum means VS Code runs
  its own core; the `--instance` election stays as a guard.
- Release-day parity is the union of Plasma's and VS Code's features and
  settings; what VS Code itself provides (changes view, plan comments) is
  handed off to VS Code as Plasma does today.
- Notifications show once: in the focused window (app or VS Code), else on the
  desktop.
- Other agents through the Agent Client Protocol (one adapter for many
  agents); the core's agent-neutral model follows ACP's terms; agent features
  such as usage windows are capabilities the UI shows only where an agent has
  them.
- A long-running Python worker instead of rewriting the backend.
- One settings file owned by the core; a one-time import.
- rpm first (the owner's Fedora), then the deb with an AppArmor profile; no
  AppImage for now (owner, 2026-11-21).
- `electron-builder`; Electron's crash reporter off.
- The performance budgets' numbers.
- The order of the releases (after release 3: the owner's, 2026-12-04).

## Left to the builder

Names (packages, the D-Bus interface, the app's id and desktop file), the
protocol's exact message shapes beyond today's, the repository layout for
`core/` and `app/`, how the UI's saved state is kept per window, icons, the
app's colours (the UI uses VS Code's `--vscode-*` colour variables: the app
supplies its own, light and dark), whether KDE also gets the app's tray icon
next to the panel icon, how release 2 is shipped before the app exists, the
COPR and apt repository setup, and how VS Code's settings mirror to the core's
file.

## Risks

- **Two cores at once** while VS Code runs its own and the app is installed
  later, or the app is older than VS Code needs: VS Code must notice the
  socket and switch, or both notify (the backend's `--instance` election stays
  as a guard).
- **A web view inside plasmashell** (the desktop widget): its memory, and
  repaints of the desktop window while the pets move; the budgets must hold.
- **Ubuntu's sandbox rule** for Electron: the deb's AppArmor profile must be
  right, or the app runs unsandboxed or not at all.
- **The first-start setup** edits Claude Code's settings (hooks, status line):
  it must ask, be undoable, and match what `install.sh` does today.
- **GNOME's extension review** (extensions.gnome.org) for an extension that
  needs the app: it may have to ship only in the packages.
- **Widget users held on 1.24.1 until release 5**: an installed old widget
  keeps working (its own copy of the backend; only one of it and the app
  notifies, the backend's election) until a Claude Code change breaks that
  copy, and it gets no fixes. The release notes point to the app; release 5
  shouldn't wait long. The old widgets' code stays in the repository (release
  5's parity check reads it, and VS Code's and GNOME's builds copy shared
  modules from it) but isn't kept up: 19 Python test files read its files,
  and the ones a change breaks are dropped or skipped.
- **Updates without repositories**: an rpm or deb installed from the GitHub
  release learns of a new version only through the app's update check, which
  a user may turn off.
