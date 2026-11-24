# Talpy Den app, release 3: the chat area, colours and the chat menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two items of release 3b, built before the owner tests the app for some days:
- **the chat area** (3b item 6): the app's main window shows the dashboard, the chat area, or both; chats dragged in from the dashboard become tiles in a tree of splits, each the whole Talpy Chat or a card;
- **colours and the chat menu** (3b item 7): a colour and a Notify me switch per chat, kept with its star; one ⋯ menu per chat (and a right-click on its row) with everything you can do to it; the colours on every surface and a filter by colour.

**Where it runs:** on `worktree-app-r3`, after release 3a's Task 14 (the rpm) and before 3a's Task 15. Its tasks are numbered 16–22. **3a's Task 15 runs after Task 22, as written:** it covers end to end, the VS Code side-by-side, the budgets, docs and the owner's check, and it measures everything once, the chat area included (its Step 3 runs this plan's Task 22 scenarios on the owner's laptop; its Step 7 checks the area and the menu). This plan doesn't change Task 15. 3b's other items (1–5, 8) stay in 3a's outline.

**Architecture:** the same four layers as 3a, each task leaving a working Talpy Den.
- **Core decides** (`core/src`, never `electron` or `vscode`):
  - a chat's colour and Notify me in the backend's shared per-chat state, beside its star (`marks.json`, read into the status);
  - what the menu offers for a chat in each state (`shared/chatMenu.ts`) and what each act does (`chatActs.ts`);
  - the area's layout as a pure tree with its operations (`shared/area.ts`), kept in the app's window state (`app/areaState.ts`);
  - a chat's pane in a tile beside its pane in a window (`ChatPanes`).
- **The shared UI draws** (`vscode/webview`): the chat page becomes a component (`chat/ChatView.tsx`) that the chat page shows once and the dashboard's page shows once per tile; one renderer and one beat for everything; frames, drag and drop and overlays are plain DOM. VS Code's view gets the menu, the colours and the filter (same UI); the area shows only in the app.
- **The shell adapts** (`app/src/main`): a tile's `PaneSurface` lives in the dashboard's page (`tiles.ts`), the tray's chats get coloured dots.

**Tech Stack:** as 3a (TypeScript strict, esbuild, `node:test`, Preact, Electron 45.4.1, playwright-core 1.65.1, Python 3 with the SSH-host scripts on 3.7). No new dependency.

**Spec:** `docs/superpowers/specs/2026-11-20-talpy-den-app-design.md`, binding. The sections this plan draws on:
- "The chat area, colours and the chat menu (owner, 2026-11-22)" (every line of it);
- "VS Code", "Performance budgets", "Privacy and security rules";
- "The app (Electron)" (security), "Settings" (the app's state).

The 3a plan, `2026-11-21-talpy-den-app-release-3-app.md`, binds too: its Global Constraints, its "Differences from VS Code" rule, its 3b outline items 6 and 7 (word for word the scope here).

## Progress and handoff

Kept current after every task (the owner's rule: "always save and update the plan so new chats can follow up"). A new chat resumes from here: read this section, then the next open task.

- **Execution:** subagent-driven, as 3a. Questions are collected, not asked: Q11–Q16 in `2026-11-21-talpy-den-app-release-3-questions.md`, each with the default this plan follows.
- **Branch:** `worktree-app-r3`, after 3a Task 14's commits. 3a's Task 15 follows this plan's Task 22.
- **Execution ledger:** `.superpowers/sdd/2026-11-24-talpy-den-app-release-3-chat-area/progress.md` (git-ignored scratch).
- **Before Task 16:** 3a's Tasks 1–14 are done (3a's Progress table: core 581, VS Code 435, Python 1796, app 91 OK at Task 13, plus Task 14's `rpm.test.ts`). Another agent may still be finishing Task 14 in this worktree: start only once its commit is in `git log`.
- **Pre-flight:** not run yet.

| Task | Status | Commits | Review | Notes |
|---|---|---|---|---|
| 16 A chat's colour and Notify me, kept with its star | not started | | | |
| 17 The chat menu | not started | | | |
| 18 The colours everywhere, the filter, the tray's chats | not started | | | |
| 19 Talpy Chat as a component, and tiles in the dashboard's window | not started | | | |
| 20 The tree of splits: drag, drop, move, resize, maximize, restore | not started | | | |
| 21 The tile's frame, and the card | not started | | | |
| 22 Tiles nobody sees draw nothing, and the area's numbers | not started | | | |

**Mechanical or judgment:**
- Mechanical: Task 16 (but its notifications step), Task 18's tray icons.
- Judgment: Tasks 17–22. Task 19 (the component: a 3,300-line page made re-entrant, and keys that must reach only the tile with the keyboard) and Task 20 (the tree and its gestures) carry the most risk; give them the strongest model.

**For 3a's Task 15 (not a rewrite: what it finds from this plan):**
- `app/test/area.test.ts` and `app/test/budgets.test.ts` join the app's suite; `TALPY_DEN_BUDGETS=1` runs the numbers.
- Its Step 3 adds this plan's scenarios to the laptop's measurements (Task 22 lists them), with KWin's repaints and per-thread CPU as 3a measures the rest.
- Its Step 7's owner's check adds: drag three chats in, split, move, maximize, card; colour two chats and filter; Notify me off on one; Rename one.

Decisions taken during execution: none yet.

## Global Constraints

**3a's Global Constraints all bind** (its lines 102–185): VS Code's parts and looks, privacy and Electron's lockdown, the shell only adapts, the UI holds no logic, VS Code unchanged on its own, the performance rules, dependencies, names, the four checks, tests never touch the owner's session, the repository rules. What this plan adds or sharpens:

- **Consistency with VS Code 1.147** (the owner's rule for release 3):
  - **The chat area behaves as VS Code's editor grid:** split, sash, drag to an edge or onto a group, maximize, move. **The ⋯ and right-click menus are VS Code's context menu:** its look and its keys.
  - **Read, never remembered.** Words, colours, sizes and behaviour come from the installed VS Code: `/usr/share/code/resources/app/out` (`nls.messages.json` with `nls.keys.json`, aligned by index; `vs/workbench/workbench.desktop.main.js` and `.css`) and `/usr/share/code/resources/app/extensions/theme-defaults/themes/*.json`. Each task names what to read; the value read goes into the code with a comment naming where it came from, as 3a's `theme.css` does.
  - **Where the design asks for what VS Code hasn't,** the spec's words decide, and the task adds its line to this plan's "Differences from VS Code" section (the lines foreseen are there already; a task confirms or rewords its own).
- **A chat is its session id, never its name** (spec, Rename): finding, opening, resuming, queueing for, colouring, starring and tiling a chat go by `chatId || sessionId` (and its host). Two chats may share a name. A test pins it (Task 17).
- **Where per-chat state is kept:**
  - colour and Notify me: the backend's `~/.cache/talpy-den/marks.json`, beside `stars.json`, reaching every client through the status, as the star does;
  - the layout, the view (dashboard, both, area) and each tile's full or card: the app's `app-state.json` (`ui.area`), never the core's shared state.
- **Clients:**
  - VS Code gets the menu, the colours and the filter with the same page code;
  - the area, its drag sources and its keys exist only where `shell === "app"`;
  - the old Plasma widget shows no colours and ignores Notify me until release 4 (Q16).
- **Bundles:**
  - `env.ts` is never in Talpy Chat's bundle (3a Task 3's metafile test);
  - `chat/ChatView.tsx` calls `acquireVsCodeApi` nowhere: the chat page's entry calls it once, and the dashboard's tiles get their channel from `area/tiles.ts`.
  - One dashboard bundle (`webview.js`) for both clients; its size before and after goes in Task 19's report.
- **Performance** (spec, "Fast and smooth"):
  - one beat per page (`pets/beat.ts`), shared by the dashboard and every tile; a tile never calls `beatShown`;
  - a tile or card nobody sees draws nothing and asks for no beat; cards don't animate;
  - nothing moves a tile's text with `transform` or `will-change` (text stays sharp): sashes and drops change the layout, and only the drag label is translated, by whole pixels;
  - every scroll container a tile has keeps an opaque background (as `.pane-list` has, styles.css 3932).
- **Python:** `package/contents/code/talpy_den.py` and `jump.py` change only in Task 16, Python 3.7 compatible. `tools/bench/fake_chats.py` gains `--extra N` in Task 22.
- **Test isolation, every run** (installs excepted, which run first and outside it):
  ```bash
  # installs, once a task (they fetch packages; no test runs here)
  (cd core && npm ci --ignore-scripts) && (cd vscode && npm ci --ignore-scripts) \
    && (cd app && npm ci --ignore-scripts && node node_modules/electron/install.js)
  # every check and test run, from the worktree's root: capped at 8 GB, a temp home, no session bus, no display
  iso() { local T; T=$(mktemp -d) && mkdir -m 0700 "$T/run" "$T/home" && \
    systemd-run --user --scope --quiet -p MemoryMax=8G -p MemorySwapMax=0 -- \
    env -u DISPLAY -u WAYLAND_DISPLAY -u XAUTHORITY -u CLAUDE_CONFIG_DIR -u SSH_AUTH_SOCK \
      HOME="$T/home" XDG_CONFIG_HOME="$T/config" XDG_CACHE_HOME="$T/cache" XDG_DATA_HOME="$T/data" \
      XDG_STATE_HOME="$T/state" XDG_RUNTIME_DIR="$T/run" DBUS_SESSION_BUS_ADDRESS=unix:path=/nonexistent/bus "$@"; }
  ```
  - `systemd-run --user` is the only use of the owner's user manager: it caps memory. Nothing inside the run reaches the manager: the tests' stub `systemctl` comes first on `PATH`, as 3a's do.
  - Electron gets a display only from the tests' own Xvfb (`world.ts`: `-displayfd`, no TCP), or runs on headless Ozone where there's no Xvfb (3a's Q9).
  - Never the owner's real `~/.claude*`, `~/.cache/talpy-den`, `~/.config/talpy-den`, session bus or display.
- **The four checks** (each task ends green on all four), each under `iso`:
  ```bash
  iso bash -c 'cd core && npm run check && npm test'
  iso bash -c 'cd vscode && npm run check && npm test'
  iso python3 -m unittest discover -s tests
  iso bash -c 'cd app && npm run check && npm test'
  ```
  `node --test` prints `ℹ tests N / ℹ pass N / ℹ fail N`: every existing test keeps passing; a test moves rather than disappears. Each task's report gives the four counts.

## Review Focus

Most likely to bite first. Each line names its pinning test and the task that owns it.

1. **A key in a page with many chats.**
   - The case: two tiles, the keyboard in the second. Alt+Y, Ctrl+F, Escape, Ctrl+D, Ctrl+W, or Enter in the reply box.
   - Expected: the key acts on the tile with the keyboard and no other. Alt+Y allows only that tile's chat's prompt. A key in the dashboard's part reaches no tile.
   - Pinned by Task 19: `two tiles: Ctrl+F opens the find bar in the tile with the keyboard only; Alt+Y answers only that tile's chat`, and `a key in the dashboard reaches no tile`.
2. **One chat in a tile and in its own window.**
   - Expected: the draft is shared and the scroll is each one's own. An answer given in one shows in both, sent once. Closing one leaves the other open.
   - Pinned by Task 19: `a chat opens in a tile beside its window: two panes, one surface each, both told of an answer` (core) and `a tile and its window share the draft but not their scroll` (smoke).
3. **A chat whose id changes, or two chats with one name.**
   - The cases: Claude moves a background chat to a new id; you give two chats the same name.
   - Expected: its colour, Notify me, star and tile follow its id. The two same-named chats keep their own.
   - Pinned by Task 16: `test_marks_follow_a_moved_chat`; by Task 17: `two chats with one name keep their own colour, star, menu and tile`.
4. **A tile's chat that ends, is hidden, deleted, or out of reach, and a restart.**
   - Expected:
     - it ends: the tile stays and shows it done;
     - hidden on the dashboard: the tile stays;
     - deleted: the tile says so, with Close;
     - out of reach: the tile shows it as the window does;
     - after a restart, tiles of chats that are gone are dropped.
   - Pinned by Task 21: `a tile of a chat that ends stays and shows it done; one deleted says so with Close`; by Task 20: `the layout comes back after a restart, without the tiles of chats that are gone`.
5. **The core lost and found again with tiles open** (3a's Review Focus 1, now with tiles).
   - Expected: the tiles stay in the layout, come back with their chats once the session is back, and keep their places and drafts.
   - Pinned by Task 20: `the core killed mid-session: the tiles come back in their places`.

---

## File Structure

```
package/contents/code/
  talpy_den.py                    marks.json: load_marks, change_mark, marked_chats; the status's "marks" (Task 16)
  jump.py                         --mark CHAT_ID [--color C|none] [--notify on|off] [--host H] (Task 16)
core/src/
  shared/types.ts                 CHAT_COLORS, ChatColor, ChatMark, Status.marks; messages chatMark, chatAct, openPane.tile (16, 17, 19)
  shared/model.ts                 chatMark, colorName, colorVar, colorShown; canShare…openHint moved in from the page (16–18)
  shared/chatMenu.ts              ChatAct, ChatMenuFacts, chatMenuFacts, chatMenu (17)
  shared/area.ts                  the area's tree, its operations, the tile messages (19–21)
  shared/pane.ts                  PaneChat.menu; PaneMessage chatAct, draftChanged; PaneHostMessage draftChanged (17, 19)
  shared/app.ts                   appArea, both ways (19)
  chatActs.ts                     runChatAct: what each act of the menu does (17)
  chatPanes.ts                    a pane per place (window, tile); rename (17, 19)
  actions.ts                      mark, moveAccount (16, 17)
  transitions.ts, away.ts, dashboard.ts   Notify me: quiet chats notify nothing (16)
  windowView.ts, session.ts       the tray's chats; the openChat call (18)
  app/areaState.ts                AreaKeeper: ui.area in app-state.json; viewSize (19)
  app/commands.ts                 Switch Dashboard and Chat Area (19)
vscode/webview/
  chat.tsx                        the chat page's entry: one ChatView on the page's channel (19)
  chat/ChatView.tsx               Talpy Chat, git-moved from chat.tsx, one instance per channel (19)
  chat/scope.ts                   ChatChannel, the view with the keyboard, the find marks of every view (19)
  area/ChatArea.tsx, area/Frame.tsx, area/tiles.ts, area/drag.ts, area/areaStore.ts   the area (19–21)
  components/ContextMenu.tsx      VS Code's context menu, drawn (17; AppToolbar moves onto it)
  components/ChatMenu.tsx         the ⋯ button, the right-click, the menu's items (17)
  components/SessionRow.tsx, RecentLine.tsx, Header.tsx, FocusView.tsx   the one state button, ⋯, colours, the filter (17, 18)
  util/menuKeys.ts                VS Code's menu keys, pure (17)
  theme.css, styles.css           terminal colours (18); .chat-view container units; the area (19–21)
app/
  src/main/tiles.ts               AppTiles: tiles' PaneSurfaces in the dashboard's page (19)
  src/main/chats.ts, dashboard.ts the tiles routed, the draft shared; the view's window size (19)
  src/main/tray.ts, build/trayIcons.mjs   the tray's chats, their dots (18)
  test/area.test.ts, budgets.test.ts, tiles.test.ts   (19–22)
tools/bench/fake_chats.py         --extra N (22)
```

---

### Task 16: A chat's colour and Notify me, kept with its star

**Model:** mechanical (Python and the message); judgment for Step 5 (notifications).

**Files:**
- Modify:
  - `package/contents/code/talpy_den.py`:
    - `MARK_COLORS`, `load_marks`, `change_mark` and `marked_chats`, next to the stars (11346–11390);
    - `"marks": []` in the empty status (12573), filled where `result["keep"]` is (13811);
    - `follow_host_moves` (5501) moves marks as it moves stars.
  - `package/contents/code/jump.py`: `--mark` in the usage (3222), its parsing (3324) and its action (3546).
  - `core/src/shared/types.ts`, `core/src/shared/model.ts`, `core/src/shared/demo.ts` (two demo chats coloured, one quiet).
  - `core/src/actions.ts` (`mark`), `core/src/dashboardPages.ts` (`chatMark`).
  - `core/src/transitions.ts` (`quiet`), `core/src/away.ts` (`Finished.quiet` skipped; `digestOf`'s `quiet`), `core/src/dashboard.ts` (636, 791: `quiet` beside `kept`).
- Test:
  - `tests/test_talpy_den.py`, `tests/test_jump.py`;
  - `core/test/model.test.ts`, `core/test/transitions.test.ts`, `core/test/dashboardPages.core.test.ts`, `core/test/dashboard.core.test.ts`;
  - `vscode/test/away.test.ts`.

**Interfaces:**
- Consumes: `td.cache_dir`, `td.valid_id`, `HOST_IDENT`, `moved_chat`, `write_json_atomic`, `private_dir` (as `change_stars`); `Actions.report`, `Backend.action`; `TransitionTracker.track`, `NotifyOptions`; `AwayTracker.note`.
- Produces:
  ```ts
  // core/src/shared/types.ts
  // VS Code's own colours for marking one item among many (its Sessions view's group colour picker, "Change Color...":
  // the terminal's eight ANSI colours, theme-aware), in its picker's order
  export const CHAT_COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
  export type ChatColor = typeof CHAT_COLORS[number];
  // marks.json's entries as this computer's status lists them (a host's chat with its host), each under the id it goes on
  // under now; notify false: Notify me is off (missing: on)
  export interface ChatMark { chat: string; host?: string; color?: ChatColor; notify?: false }
  // Status gains: marks?: ChatMark[]; // this computer's status only (an SSH host's chats are kept here too, as keep)
  // WebviewMessage gains:
  | { type: "chatMark"; chat: ChatRef; color?: ChatColor | null; notify?: boolean } // null: no colour; only what's given changes
  // core/src/shared/model.ts
  export function chatMark(status: Pick<Status, "marks"> | null | undefined, chatId: string, host?: string): { color: ChatColor | null; notify: boolean };
  export function colorName(c: ChatColor): string;  // "Red": VS Code's word (nls key red, vs/workbench/contrib/sessions/browser/views/sessionGroupAppearancePicker)
  export function colorVar(c: ChatColor): string;   // "var(--vscode-terminal-ansiRed)"
  // core/src/actions.ts
  mark(chat: ChatRef, change: { color?: ChatColor | null; notify?: boolean }): Promise<void>; // jump.py --mark; refresh
  // core/src/transitions.ts
  // NotifyOptions gains: quiet?: (chatId: string) => boolean; // Notify me is off for it: no notice, no sound
  // Finished gains: quiet?: true;                              // its turn ended, quiet: the away digest leaves it out
  // core/src/away.ts
  export function digestOf(away: number, happened: Happened[], resets: string[], groups: Group[], now: number,
                           quiet?: (chatId: string, host?: string) => boolean): Digest | null;
  ```
  ```python
  # talpy_den.py
  MARK_COLORS = ("black", "red", "green", "yellow", "blue", "magenta", "cyan", "white")
  KEEP = object()  # (change_mark: leave this part as it is)
  def load_marks(cache_root): ...   # {"chats": [{"id", "host", "color"?, "notify"?}]}: valid entries only
  def change_mark(cache_root, chat_id, host="", color=KEEP, notify=KEEP): ...  # under marks.lock; an entry with no colour and notify on is removed
  def marked_chats(cache_root, moves=None): ...  # [{"chat", "host", "color"?, "notify"?}]: this computer's under moved_chat(id, moves)
  ```
  `jump.py --mark CHAT_ID [--color COLOR|none] [--notify on|off] [--host HOST]`: `{"ok": true, "message": ""}`, or not ok with why (not a chat, not a colour, not a host, nothing to change).
- **The decisions:**
  - Kept as the star is: a file of the backend's, written under a lock, read into the status. So every client of the core, VS Code in-process or connected and the app, shows the same marks, and the old widget's status carries them for release 4.
  - Notify me off filters only notifications: waiting, done and stopped notices, and their sound. The chat's pet still reacts, it still counts in the badge, and its `finished` entry stays for "the chat that needs you", marked `quiet` so the away digest leaves it out. An overlap of two chats and an account's reset still notify.

- [ ] **Step 1: Write the failing Python tests.**
  - `test_talpy_den.py`:
    - `test_mark_round_trip`: `change_mark(root, ID, color="red")` then `notify=False`, so `load_marks` is `[{"id": ID, "host": "", "color": "red", "notify": False}]`; then `color=None, notify=True` leaves `[]` and the file holds `{"chats": []}`.
    - `test_marks_refuse_what_isnt_one`: a colour not in `MARK_COLORS`, a bad id and a bad host each raise `ValueError`, and the file is unchanged.
    - `test_marks_follow_a_moved_chat`: with `moves {ID: NEW}`, `marked_chats` lists `NEW`; a host's entry is moved by `follow_host_moves(root, "box", {ID: NEW}, …)`.
    - `test_status_lists_marks`: this computer's status has `"marks"`, an SSH host's has none.
  - `test_jump.py`: `test_mark_flags` (`--mark ID --color blue --host box`, then `--notify off`, read back with `load_marks`) and `test_mark_needs_a_change` (`--mark ID` alone is not ok).
- [ ] **Step 2: Write the failing core tests.**
  - `model.test.ts`: `chatMark: a host's chat is looked up with its host; none means no colour and Notify me on`.
  - `transitions.test.ts`:
    - `a quiet chat gives no notice and no sound, waiting, done or stopped; its finished entry says quiet`;
    - `an overlap and an account's reset still notify with a quiet chat in them`.
  - `away.test.ts`: `the away digest leaves a quiet chat out, finished or waiting`.
  - `dashboardPages.core.test.ts`: `chatMark: jump.py --mark with the chat's id from the dashboard's own state, its host, and only what changed` (args `["--mark", ID, "--color", "none", "--host", "box"]` for `{color: null}`).
  - `dashboard.core.test.ts`: `a chat with Notify me off notifies nothing; the badge still counts it`.
- [ ] **Step 3: Run** `iso python3 -m unittest tests.test_talpy_den tests.test_jump` and `iso bash -c 'cd core && npm test'`. Expected: the new tests fail.
- [ ] **Step 4: Implement the backend and the message:** the Python functions and flag, the types, `chatMark`/`colorName`/`colorVar`, `Actions.mark`, the `chatMark` case (the chat from `chatOf(m)`, as `star`).
- [ ] **Step 5: Implement Notify me in notifications:** `quiet` read from `chatMark(status, id, host).notify === false`, passed where `kept` is (`dashboard.ts` 636 and 791); `track` drops a quiet chat's notices and sound; `AwayTracker.note` skips `quiet`; `digestOf` leaves quiet chats out.
- [ ] **Step 6: Run** the four checks. Expected: green.
- [ ] **Step 7: Commit:** "A chat's colour and Notify me, kept with its star; a chat with Notify me off notifies nothing".

### Task 17: The chat menu

**Model:** judgment.

**Files:**
- Create:
  - `core/src/shared/chatMenu.ts`, `core/src/chatActs.ts`;
  - `vscode/webview/components/ContextMenu.tsx`, `vscode/webview/components/ChatMenu.tsx`, `vscode/webview/util/menuKeys.ts`;
  - `core/test/chatMenu.test.ts`, `core/test/chatActs.test.ts`, `vscode/test/menuKeys.test.ts`.
- Move, with `git mv`-free edits (cut and paste, then re-export so the page's imports stay): `canShare`, `canRemove`, `canHide`, `canStop`, `isBackground`, `openHint`, `shareTitle` from `vscode/webview/util/chat.ts` into `core/src/shared/model.ts`; `util/chat.ts` re-exports them.
- Modify:
  - `core/src/shared/types.ts` (WebviewMessage `chatAct`), `core/src/shared/pane.ts` (PaneMessage `chatAct`, `PaneChat.menu`);
  - `core/src/dashboardPages.ts`: `chatAct`. The `queueContinue` case is factored into `queueContinueOf(state, chat, keep)`, which `runChatAct` takes too;
  - `core/src/chatPanes.ts` (`rename`; `Pane.pushChat` fills `menu`; the pane's `chatAct`), `core/src/actions.ts` (`moveAccount`);
  - `vscode/webview/components/SessionRow.tsx`, `RecentLine.tsx`, `AppToolbar.tsx` (onto `ContextMenu`, unchanged in behaviour), `vscode/webview/chat.tsx` (the header's ⋯), `vscode/webview/styles.css`;
  - `docs/claude-code-updates.md`: a reliance entry for Rename, in the file's shape (what's relied on, how to check it, what breaks):
    - relied on: Claude Code's `/rename <name>`, which writes the chat's `custom-title` line that `talpy_den.py`'s `TITLE_KINDS` reads;
    - what breaks: a rename that doesn't show in the lists;
  - `app/test/smoke.test.ts`.

**Interfaces:**
- Consumes: `chatMark`, `colorName`, `colorVar`, `Actions.mark` (Task 16); `chatRefOf`, `recentRef`, `shareAccounts`, `machineStatus`, `keptChat`, `goOnAt`, `queuedChat`, `handoverTarget`, `canEndChat`, `hasTurn`, `startText` (model.ts); `commandRun`, `commandHint` (pane.ts); `ChatPanes.send(chat, text, how, afterTurn)`; `Actions.queueContinue(chat, at, account, keep)`; `ClientKind` (protocol/hello.ts); `holdKeys` (popupKeys.ts).
- Produces:
  ```ts
  // core/src/shared/chatMenu.ts
  export type ChatAct =
    | { act: "color"; color: ChatColor | null } | { act: "star"; on: boolean } | { act: "keepGoing"; on: boolean } | { act: "notify"; on: boolean }
    | { act: "window" }        // Open in its own window (the app) / Open in Talpy Chat (VS Code): openPane
    | { act: "place" }         // where it runs: openWindow (its terminal, its Claude Code panel)
    | { act: "goOn" } | { act: "rename" } | { act: "share" } | { act: "moveAccount" } | { act: "moveToClaudeCode" }
    | { act: "remoteControl"; on: boolean } | { act: "stop" } | { act: "hide" };
  export function isChatAct(v: unknown): v is ChatAct;
  export type ChatMenuWhere = "row" | "card" | "tile" | "header";
  export interface ChatMenuFacts {
    ref: ChatRef; fresh: boolean;                       // fresh: a new chat not started (its menu is empty)
    color: ChatColor | null; notify: boolean; starred: boolean;
    keep: "on" | "off" | "none";                        // on: it keeps going; off: it can (working, or at a limit with nothing queued); none: not offered
    goOnAt: number | null;                              // Go on at …: a limit's reset with nothing queued
    place: string;                                      // openHint(…): the words of the item that opens it where it runs
    rename: boolean; share: boolean; moveAccount: boolean; moveToClaudeCode: boolean;
    remote: "on" | "off" | null; stop: string | null;   // stop: its label (the row's words), null: none
    working: boolean; hide: boolean; remove: boolean;   // remove: Delete this chat… (the row's DeleteAsk)
  }
  export type ChatMenuView = Pick<ViewState, "status" | "hosts" | "settings" | "claudeCode" | "now">;
  export function chatMenuFacts(row: { session: Session } | { recent: RecentChat }, group: Group, host: string | undefined, view: ChatMenuView): ChatMenuFacts;
  export function bareMenuFacts(ref: ChatRef, status: Status | null): ChatMenuFacts;  // a chat no list shows: colour, star, Notify me, open
  export interface ChatMenuItem { id: ChatAct["act"] | "delete"; label: string; title?: string; toggle?: boolean; on?: boolean; act?: ChatAct }
  export function chatMenu(f: ChatMenuFacts, where: ChatMenuWhere, client: ClientKind): ChatMenuItem[][]; // its groups, in order; the colour palette is CHAT_COLORS (group 0)
  // core/src/shared/types.ts, WebviewMessage gains:
  | { type: "chatAct"; chat: ChatRef; act: ChatAct }
  // core/src/shared/pane.ts: PaneMessage gains { type: "chatAct"; act: ChatAct }; PaneChat gains menu: ChatMenuFacts
  // core/src/chatActs.ts
  export interface ChatActDeps { actions: Actions; panes: ChatPanes | undefined; dash: Dashboard; queueContinue(chat: ChatRef, keep: boolean): void }
  export function runChatAct(o: ChatActDeps, chat: ChatRef, act: ChatAct): Promise<void>;
  // core/src/dashboardPages.ts: the "queueContinue" case's reckoning, factored out (DashboardPages and the pane's deps call it,
  // then actions.queueContinue(chat, at, account, keep) when it isn't null)
  export function queueContinueOf(state: ViewState, chat: ChatRef, keep: boolean): { at: number; account: string } | null;
  // core/src/actions.ts
  moveAccount(chat: ChatRef): Promise<void>;   // a pick of the machine's other accounts, then handOver to the one picked
  // core/src/chatPanes.ts
  rename(chat: ChatRef): Promise<void>;        // the name asked, then /rename <name> by the chat's route, once its turn is over
  // vscode/webview/components/ContextMenu.tsx
  export interface MenuEntry { id: string; label: string; key?: string; checked?: boolean; keepOpen?: boolean; disabled?: boolean; title?: string; run(): void }
  export interface MenuPalette { palette: { id: string; label: string; color: string | null; checked: boolean; run(): void }[] }
  export type MenuAt = { x: number; y: number } | { under: HTMLElement };   // at the pointer; or under its button, its end at the button's
  export function ContextMenu(p: { label: string; groups: (MenuEntry | MenuPalette)[][]; at: MenuAt; onClose(): void }): JSX.Element;
  // vscode/webview/components/ChatMenu.tsx
  export function ChatMenuButton(p: { facts: ChatMenuFacts; where: ChatMenuWhere; post(act: ChatAct): void; onDelete?(): void }): JSX.Element | null;
  export function openChatMenuAt(at: MenuAt, p: Parameters<typeof ChatMenuButton>[0]): void;  // the right-click's and Shift+F10's
  // vscode/webview/util/menuKeys.ts
  export function menuStep(count: number, at: number, key: string): number | "close" | "run" | null;
  ```
- **The items, in order** (`chatMenu`; a line between groups; a group with nothing in it isn't drawn):
  | group | label | shown | act |
  |---|---|---|---|
  | 0 | the palette: Black … White, then "Reset to default" | not `fresh` | `color` (Q11) |
  | 1 | "Star" ✓ | not `fresh` | `star` (toggle) |
  | 1 | "Keep going after limits" ✓ | `keep !== "none"` | `keepGoing` (toggle: on at a limit queues the go-on with keep, as the row's Keep going) |
  | 1 | "Notify me for this chat" ✓ | not `fresh` | `notify` (toggle) |
  | 2 | "Open in its own window" (app) / "Open in Talpy Chat" (VS Code) | always | `window` |
  | 2 | `place` (openHint's words, e.g. "Switch to the terminal running this chat") | not `fresh` | `place` |
  | 3 | "Go on at {startText(goOnAt)}" | `goOnAt` | `goOn` |
  | 3 | "Rename…", "Share…", "Move to another account…", "Move to a Claude Code panel…" | `rename`, `share`, `moveAccount`, `moveToClaudeCode` | as named |
  | 3 | "Turn on Remote Control" / "Turn off Remote Control" | `remote` | `remoteControl` |
  | 4 | `stop` (the row's words: "Interrupt or stop this chat…", "Stop this chat…", "…background chat…") | `stop` | `stop` |
  | 4 | "Hide this chat" | `hide` | `hide` |
  | 4 | "Delete this chat…" | `remove`, and `where` is `row` or `card` | the row's `askDelete`, page-side |
  - `rename`: a chat with an id, not fresh, not a background job without a chat. `moveAccount`: not working, two accounts or more on its machine (`shareAccounts`). `share`: `canShare`. The rest as the row's buttons decide today.
  - Each item's `title` is the row button's tooltip it replaces, where there was one.
- **The row** (`SessionRow`): its `row-actions` keep only the button its state calls for, then the ⋯.
  - **While it works:** the Stop button, as today.
  - **At a limit with nothing queued:** the "Keep going" text button, as today in its handover line.
  - **The handover line keeps what shows its state:** "Goes on at …", "Waits to go on" and the "Keeps going" tag. Its "Continue on …" button becomes the menu's "Move to another account…", and its "Go on at …" button becomes the menu's "Go on at …".
  - `RecentLine`'s hover buttons (Reopen, Star, Continue on another account…, Delete) move into its ⋯ the same way.
  - The ★ next to a starred name stays, as a mark.
- **Opening the menu:**
  - From the ⋯: under the button, its end at the button's.
  - On a right-click anywhere on a row: at the pointer. But not in a text field, nor over a selection: those keep the page's own menu.
  - Shift+F10 or the ContextMenu key on a focused row: at the row.
  - In Talpy Chat's header: a ⋯ after its buttons (`chat.menu`, `where: "header"`).
- **The menu's keys and look** are VS Code's context menu, read from the workbench bundle and CSS:
  - keys: `.monaco-menu`'s ActionBar keys (↑ ↓ Home End, Enter and Space run, Escape and Tab close, the focus back where it was);
  - CSS: the item height, the paddings, the check (`codicon-menu-selection`), the separator and the keybinding label;
  - colours: `menu.background`, `menu.foreground`, `menu.selectionBackground`, `menu.selectionForeground`, `menu.separatorBackground` and `menu.border` from the theme files.
  - AppToolbar's … menu (Task 12) already has these: `ContextMenu` is that menu, factored out, and AppToolbar keeps passing its tests.
  - **The palette row:** ← and → move along it, Enter or Space picks. Each swatch is a VS Code `circle-filled` in `colorVar(c)`, its name as its tooltip and accessible name, the chat's own colour with VS Code's check.
  - **Toggles switch in place:** the menu stays open, the ✓ flips at once, and the row follows when the status comes. A toggle the status hasn't confirmed within 10 s flips back, and the dashboard's error line says why (the action's own failure).
- **What each act does** (`runChatAct`, the same for the row's message and the pane's):
  - `color`, `notify`: `actions.mark`. `star`: `actions.star("chats", id, host, on)`. `keepGoing`: `actions.keepGoing`, or at a limit `queueContinue(chat, true)`.
  - `window`: `panes.open(chat, "chat")`. `place`: `actions.open(chat)`. `goOn`: `queueContinue(chat, false)`.
  - `share`, `moveToClaudeCode`, `remoteControl`, `stop`, `hide` (`dismiss`): the actions the row's buttons ran.
  - `moveAccount`:
    - a pick (`host.pick`), placeholder `Move “{name}” to which account?`;
    - its items are the machine's accounts but the chat's own, `handoverTarget`'s first, each with its 5-hour use as its description ("42% used");
    - then `actions.handOver(chat, picked.shareProfile)`.
  - `rename`:
    - an input (`host.input`): title `Rename “{name}”`, value the name, prompt "Claude Code keeps the name (/rename): every list shows it";
    - the chat's commands read as Talpy Chat's `complete` reads them (`pane.py --complete`), then `commandRun("/rename " + name, offers, chat)`:
      - `here`: `send(chat, text, "auto", true)`, after the turn, by its route;
      - `terminal`: as Talpy Chat sends such a command (`commandHint`'s words);
      - `off` or none: an error message with its `why` (else "This chat can't take /rename where it runs"), and nothing sent.
    - Talpy Den writes no name of its own.

- [ ] **Step 1: Write the failing tests.**
  - `chatMenu.test.ts`:
    - `a working chat: Stop and Keep going after limits in the menu`;
    - `at a limit with nothing queued: Go on at …, and Keep going after limits off`;
    - `a finished chat with two accounts: Share… and Move to another account…`;
    - `VS Code: Open in Talpy Chat in place of Open in its own window`;
    - `only the row's and the card's menus have Delete this chat…`;
    - `every action the row had is in its menu` (the ids of the old row's buttons, listed in the test, each found);
    - `a fresh chat's menu is empty`;
    - `two chats with one name keep their own colour, star, menu and tile` (by `ref`, ids differing).
  - `chatActs.test.ts` (FakeHost, a recording `Actions` and backend):
    - `each act runs its action once, with the chat's id and host`;
    - `color and notify are one jump.py --mark each`;
    - `rename asks the name, then /rename goes after the turn; a route that can't take it says why and sends nothing`;
    - `move to another account picks among the machine's other accounts, then hands over to the one picked`;
    - `a renamed chat (its name changed in the state) opens, resumes, queues and stars by its id, as before` (the spec's "a name is for display only, checked by a test").
  - `dashboardPages.core.test.ts`: `chatAct is taken only for a chat the dashboard knows`.
  - `chatPanes.core.test.ts`: `a pane's chatAct runs for its own chat` and `PaneChat carries its row's menu facts, bare where no list shows it`.
  - `menuKeys.test.ts`: `↑ ↓ wrap, Home and End go to the ends, Enter and Space run, Escape and Tab close`.
  - `smoke.test.ts`:
    - `the ⋯ on a row opens the chat menu; Star switches in place and the menu stays open`;
    - `a right-click on a row opens it at the pointer; Shift+F10 on its name opens it at the row; Escape gives the keyboard back`;
    - `the row keeps only Stop while the chat works`;
    - `a chat window's header has the same menu`.
- [ ] **Step 2: Run** core, VS Code and the app (under `iso`). Expected: fail.
- [ ] **Step 3: Read VS Code** for the menu (above) and write what's read into `ContextMenu.tsx` and `styles.css`, each value with its source.
- [ ] **Step 4: Implement:** the moves into `model.ts`, then the shared menu, the acts, the components, the rows, the header.
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Differences:** confirm Task 17's lines in "Differences from VS Code" below.
- [ ] **Step 7: Commit:** "A ⋯ menu per chat, and a right-click on its row: its colour, Star, Keep going and Notify me in place, Rename, Share, Move to another account; the row keeps one button".

### Task 18: The colours everywhere, the filter, the tray's chats

**Model:** judgment; the tray's icons mechanical.

**Files:**
- Modify:
  - `vscode/webview/theme.css`: `--vscode-terminal-ansi{Black,Red,Green,Yellow,Blue,Magenta,Cyan,White}`, light and dark, each with its source;
  - `vscode/webview/components/SessionRow.tsx`, `RecentLine.tsx`, `FocusView.tsx`, `GroupSection.tsx`, `HostSection.tsx` (the filter on their lists), `Header.tsx` (the filter's button), `vscode/webview/chat.tsx` (the header's dot), `vscode/webview/util/ui.ts` (`colors` kept), `styles.css`;
  - `core/src/shared/model.ts` (`colorShown`), `core/src/windowView.ts` and `core/src/ports.ts` (`WindowView.chats`), `core/src/session.ts` (`openChat`), `core/src/platform/linux/trayWatch.ts` (`trayMenuIcons`);
  - `app/src/main/tray.ts`, `app/build/trayIcons.mjs`.
- Test:
  - `app/test/theme.test.ts`, `app/test/tray.test.ts`, `app/test/smoke.test.ts`;
  - `core/test/windowView.core.test.ts`, `core/test/model.test.ts`, `core/test/trayWatch.test.ts`, `core/test/session.core.test.ts`.

**Interfaces:**
- Consumes: `chatMark`, `colorVar`, `colorName`, `CHAT_COLORS` (Task 16); `ContextMenu` (Task 17); `WindowView`, `AppTray.menuTemplate`.
- Produces:
  ```ts
  // core/src/shared/model.ts
  export function colorShown(status: Pick<Status, "marks"> | null | undefined, chatId: string, host: string | undefined,
                             filter: readonly ChatColor[]): boolean;   // an empty filter shows every chat
  // core/src/ports.ts
  export interface TrayChat { ref: ChatRef; name: string; state: "waiting" | "working"; color: ChatColor | null }
  // WindowView gains: chats: TrayChat[];  // the tray's chats: those that need you, then those at work, ten at most
  // core/src/windowView.ts
  export function trayChats(state: ViewState, max?: number): TrayChat[];   // max 10
  // core/src/session.ts: SessionCall gains { call: "openChat"; chat: ChatRef } // as a click on its row's name (DashboardPages "open")
  // core/src/platform/linux/trayWatch.ts
  export function trayMenuIcons(env: Readonly<NodeJS.ProcessEnv>): boolean; // the panel draws a menu item's icon: KDE Plasma
  // vscode/webview/util/ui.ts: UiState gains colors: ChatColor[]; export function setColorFilter(colors: ChatColor[]): void
  ```
- **On each surface:**
  - **The row** (`SessionRow`, `RecentLine`, FocusView's line): the colour as a 3 px stripe on the row's very left edge (`box-shadow: inset 3px 0 0 colorVar`), left of the pet bar, which stays. A dot by the name (VS Code's `circle-filled`, 8 px, `colorVar`), after the name and before the ★, titled `{colorName}: the colour you gave this chat`.
  - **Talpy Chat's header:** the same dot after `.pane-name`. In the app, the system draws the window's frame, so this header is "the window header".
  - **The tray:**
    - a section after "Go to the Chat That Needs You": one item per `trayChat` (`{name}`, then " — waiting" or " — working", as the summary's words);
    - a click runs `{ call: "openChat", chat: ref }`;
    - where `trayMenuIcons(env)`, an icon `dot-<color>-<light|dark>.png` (and `-2x`) from `build/tray/`; elsewhere "● " before the name;
    - no colour: no icon and no glyph.
  - **The tile's frame:** Task 21.
- **The filter** (spec: "only my red chats"):
  - **The button:** VS Code's `filter` codicon in the Chats tab's header, beside Focus. It's VS Code's `filter-filled` while a filter is on, pressed. Its title is "Filter by Color".
  - **Its menu** (`ContextMenu`): the eight colours as check items (`colorName`, more than one at once), a line, then "Clear Filter" (disabled with none).
  - **The lists:** a session row, a recent or starred line and a Focus line show only when `colorShown`. An account or host section with none left shows one line, "No {names} chats here"; the account's usage bar stays.
  - Kept in the page's saved state (`ui.colors`), as Focus is.
  - VS Code's view has the same.
- **Read from VS Code:**
  - the eight colours: the registry `HSi` in the workbench bundle (`terminal.ansi<Name>: {defaults: {light, dark}}`), then any override in `dark_modern.json`/`light_modern.json` and what they include (none at 1.147);
  - the filter's words and icons: the Problems view's filter action and `codicon-filter`/`filter-filled`, in nls and the bundle.

- [ ] **Step 1: Write the failing tests.**
  - `theme.test.ts`: `theme.css has VS Code's eight terminal colours a chat can have, light and dark, as VS Code registers them`.
  - `windowView.core.test.ts`: `the tray's chats: the ones that need you, then those at work, ten at most, each with its colour`.
  - `model.test.ts`: `colorShown: an empty filter shows all; red shows only red chats, a host's too`.
  - `trayWatch.test.ts`: `trayMenuIcons: KDE draws them, GNOME and others don't` (`XDG_CURRENT_DESKTOP` `KDE`, `GNOME`, `ubuntu:GNOME`, unset).
  - `session.core.test.ts`: `openChat opens the chat as a click on its row`.
  - `tray.test.ts`:
    - `a coloured chat in the tray menu has its dot icon on KDE, and ● before its name elsewhere`;
    - `a chat item opens its chat`;
    - `every colour has its dot icons, light and dark, and their 2x`.
  - `smoke.test.ts`:
    - `a coloured chat shows its stripe and dot on its row, and its dot in its window's header`;
    - `the colour filter shows only red chats, and Clear Filter shows them all`.
- [ ] **Step 2: Run** core's, VS Code's and the app's suites under `iso` (Global Constraints). Expected: the new tests fail.
- [ ] **Step 3: Read VS Code** as above. Write the eight colours into `theme.css`, the dot PNGs (`trayIcons.mjs`, the dark theme's value for `-dark`, the light theme's for `-light`) and the filter's words.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Commit:** "A chat's colour on its row, in Talpy Chat's header and in the tray; the dashboard filtered by colour".

### Task 19: Talpy Chat as a component, and tiles in the dashboard's window

**Model:** judgment (the strongest).

**Files:**
- Move: `vscode/webview/chat.tsx` → `vscode/webview/chat/ChatView.tsx` (`git mv`, then edit); a new `vscode/webview/chat.tsx` is the page's entry.
- Create:
  - `vscode/webview/chat/scope.ts`;
  - `vscode/webview/area/ChatArea.tsx`, `area/tiles.ts`, `area/areaStore.ts`;
  - `core/src/shared/area.ts`, `core/src/app/areaState.ts`, `app/src/main/tiles.ts`;
  - tests: `vscode/test/chatScope.test.ts`, `core/test/area.test.ts`, `core/test/areaState.test.ts`, `app/test/tiles.test.ts`, `app/test/area.test.ts` (Playwright, the smoke world's way).
- Modify:
  - `core/src/ports.ts` (`ChatPage.tile`), `core/src/chatPanes.ts` (a pane per place), `core/src/dashboardPages.ts` (`openPane.tile`);
  - `core/src/shared/types.ts`, `shared/pane.ts`, `shared/app.ts`, `shared/chatMenu.ts` (`{ act: "tile" }`, "Add to the chat area"), `core/src/chatActs.ts`;
  - `core/src/app/appHost.ts` (the area kept, told to the page), `core/src/app/commands.ts`;
  - `package/contents/ui/keys.mjs`, `keys.d.mts` (`area`: app "Ctrl+B");
  - `vscode/webview/main.tsx`, `vscode/webview/styles.css`, `vscode/test/dialogs.test.ts` (the bundle rules), `vscode/test/keys.test.ts`;
  - `app/src/main/chats.ts`, `app/src/main/dashboard.ts`, `app/src/main/main.ts` (an `AreaKeeper` for `AppHost`; `AppTiles` made with `AppChats`; `keeper.onDidChangeView` → `pages.setView`), `app/test/chats.test.ts`, `app/test/dashboard.test.ts`.

**Interfaces:**
- Consumes: `PaneSurface`, `PaneSurfaces`, `ChatPage` (ports.ts); `PageLoad`, `PageWindow`, `AppPage` (pageWindow.ts); `AppPages`; `StateFile`; `LockState`; `ChatMenuFacts`, `ChatAct`, `runChatAct` (Task 17); `beatShown`, `nextBeat`, `cancelBeat` (beat.ts); `FieldHold`; `holdKeys`.
- Produces:
  ```ts
  // core/src/shared/area.ts
  export type AreaView = "dashboard" | "both" | "area";
  export const AREA_VIEWS: readonly AreaView[];            // ["dashboard", "both", "area"]: the button's and Ctrl+B's order
  export interface AreaTile { key: string; chat: ChatRef; card: boolean }
  export type AreaNode = { tile: AreaTile } | { split: "row" | "column"; sizes: number[]; children: AreaNode[] };  // sizes: shares summing to 1, two children or more
  export interface AreaState { v: 1; view: AreaView; dashWidth: number; root: AreaNode | null; maximized: string | null; active: string | null }
  export const EMPTY_AREA: AreaState;                      // { v: 1, view: "dashboard", dashWidth: 440, root: null, maximized: null, active: null }
  export const TILE_MIN = { width: 280, height: 160 };     // spec: "a tile is at least about 280×160 px"
  export const AREA_FULL = "There's no room for another tile here: a tile is at least 280 × 160.";
  export interface AreaSize { width: number; height: number }
  export interface Rect { x: number; y: number; width: number; height: number }
  export function tileKey(chat: ChatRef): string;          // `${host ?? ""}|${chatId || sessionId}`: never its name
  export function tilesOf(a: AreaState): AreaTile[];       // in reading order
  export function nextView(v: AreaView): AreaView;
  export function withView(a: AreaState, view: AreaView): AreaState;
  export function addTile(a: AreaState, chat: ChatRef, size: AreaSize): { area: AreaState; refused?: string };
  export function closeTile(a: AreaState, key: string): AreaState;
  export function rects(a: AreaState, size: AreaSize): Map<string, Rect>;   // each tile's place, maximized taken into account
  export function validArea(v: unknown): AreaState | null;
  export function withoutTiles(a: AreaState, keys: ReadonlySet<string>): AreaState;
  export type TileHostMessage =                            // the app's main process (AppTiles) -> the dashboard's page
    | { type: "tileOpen"; key: string; title: string; page: ChatPage } | { type: "tile"; key: string; m: PaneHostMessage }
    | { type: "tileReveal"; key: string } | { type: "tileClose"; key: string };
  export type TilePageMessage =                            // the dashboard's page -> AppTiles, never the session
    | { type: "tile"; key: string; m: PaneMessage } | { type: "tileView"; seen: string[]; focused: string | null }
    | { type: "tileClose"; key: string };
  export function isTilePageMessage(m: unknown): m is TilePageMessage;
  // core/src/ports.ts: ChatPage gains tile?: boolean   // the app's chat area (the page in a tile), not a window
  // core/src/chatPanes.ts
  open(chat: ChatRef, tab?: "chat" | "review", tile?: boolean): void; // ChatPanesPort.open's third parameter too
  // core/src/shared/types.ts: WebviewMessage openPane gains tile?: boolean
  // core/src/shared/pane.ts: PaneMessage and PaneHostMessage gain { type: "draftChanged"; text: string }
  // core/src/shared/app.ts: AppPageMessage and AppHostMessage gain { type: "appArea"; area: AreaState }
  // core/src/shared/chatMenu.ts: ChatAct gains { act: "tile" }: "Add to the chat area", group 2, first; the app only
  // core/src/app/areaState.ts
  export const AREA_KEY = "ui.area";
  export class AreaKeeper implements Disposable {
    constructor(state: StateFile, log: (m: string) => void);
    get area(): AreaState;                 // as kept (validArea), else EMPTY_AREA
    update(a: unknown): boolean;           // kept when validArea passes, written at most once a second; false: refused, one log line
    readonly onDidChangeView: Event<AreaView>;
  }
  export function viewSize(view: AreaView, kept: Partial<Record<AreaView, { width: number; height: number }>>, dashWidth: number): { width: number; height: number };
  // core/src/app/appHost.ts: AppHostOptions gains area: AreaKeeper (an appArea from a page goes to update; the dashboard's
  // page gets { type: "appArea", area } as it opens)
  // core/src/app/commands.ts: AppAction gains "switchView"; APP_COMMANDS gains
  //   app("talpyDen.app.switchView", "Switch Dashboard and Chat Area", "switchView") with toolbar: 0 (first) and the icon "layout-sidebar-left"
  // vscode/webview/chat/scope.ts
  export interface ChatChannel { post(m: PaneMessage): void; listen(fn: (m: PaneHostMessage) => void): () => void }
  export function pageChannel(api: { postMessage(m: unknown): void }): ChatChannel;  // the chat page's: window messages
  export const activeView: Store<number | null>;          // the view with the keyboard (a tile's id; the page's view is always 1)
  export function useViewScope(root: { current: HTMLElement | null }, place: "page" | "tile"): {
    id: number; isActive(): boolean; width(): number; point(x: number, y: number): { x: number; y: number } };
  export function setFindMarks(owner: number, all: Range[], now: Range | null): void;  // every view's, merged into talpy-find(-now)
  export function clearFindMarks(owner: number): void;
  // vscode/webview/chat/ChatView.tsx
  export type ChatConfig = Window["CLAUDE_CHAT"];
  export function ChatView(p: { channel: ChatChannel; config: ChatConfig; place: "page" | "tile" }): JSX.Element;
  // app/src/main/tiles.ts
  export class AppTiles implements Disposable {
    constructor(pages: AppPages, lock: LockState, log: (m: string) => void);
    open(key: string, title: string, page: ChatPage): PaneSurface;   // a tile's surface in the dashboard's page
    receive(m: TilePageMessage): void;                               // what the page says of its tiles (AppPages routes it here)
    surfaceOf(key: string): PaneSurface | undefined;
  }
  // app/src/main/dashboard.ts: AppPages gains tileRoute: ((m: TilePageMessage) => void) | undefined, setView(view: AreaView): void
  ```
- **The component** (`ChatView`, the page made re-entrant). Everything that was the page's becomes the view's:
  - `api`, `post`, `config` and `fields` (`FieldHold`) become props and instance state.
  - Window listeners (message, focus and blur, keydown capture and bubble, resize, selectionchange) become the channel. A tile listens on `focusin`/`focusout` of its root; a key acts only when `scope.isActive()`.
  - `window.innerWidth` and `innerHeight` become `scope.width()`, `point()` and the root's rect.
  - Find's highlights go through `setFindMarks`, one highlight for every view's marks: each tile can have its find bar open.
  - `beatShown` is called only by `place: "page"`; a tile's `visible` sets its own `shown`.
  - The chat page's entry (`chat.tsx`) calls `acquireVsCodeApi()` once and renders `<ChatView place="page">` with `DialogLayer` and, in the app, `CommandMenu`, as before. VS Code's Talpy Chat and the app's chat windows are unchanged: their tests pass untouched.
- **The CSS:**
  - `.chat-view` is the root, with `container-type: size`. Its layout containment makes it the containing block for the page's fixed panels (the side questions, bookmarks, the big picture), which then sit in their tile.
  - `body.chat-page` rules become `.chat-view` rules.
  - The page's `vh` and `vw` (styles.css 3577, 3585, 3656, 3674, 3702, 3710, 4606, 4675, 6732: check each is the chat page's) become `cqh` and `cqw`. The dialogs' (6584, 6922, 7044) stay the viewport's.
  - In the page: `body.chat-page > .chat-view { width: 100vw; height: 100vh }`.
- **The dashboard's page, in the app** (`shell === "app"`; VS Code's view draws none of it):
  - **The views:** `<html>` gets `area-dashboard`, `area-both` or `area-area`. In "both", `#root`, `#settings` and `#log` are `var(--dash-w)` wide and `#area` is `position: fixed` from `--dash-w` to the window's right. In "area", the dashboard and its panels are hidden: "seen" in `main.tsx`'s `dashboardSeen()` is false, so it's held as a panel holds it. "dashboard" hides `#area`.
  - **Width classes:** the dashboard's two `@media (max-width)` rules (styles.css 2384, 6057: the Recap's) become `html.dash-max-640` and `html.dash-max-480`, set from `#root`'s width by one `ResizeObserver`, in both clients alike.
  - **The sash** between the dashboard and the area: VS Code's side bar sash (Task 20 reads its numbers), dragging `dashWidth`.
  - **The button and the key:**
    - The toolbar's first button is "Switch Dashboard and Chat Area (Ctrl+B)", with VS Code's `layout-sidebar-left` codicon in the pages' icon style.
    - Ctrl+B (`keys.mjs` row `area`) switches the views anywhere in the dashboard's window, in `AREA_VIEWS` order; both go through `nextView`.
    - The view is kept (`appArea`). Each view keeps its own window size (`viewSize`, `ui.viewSizes`; Q13), and the window's place stays.
  - **The area:**
    - The tiles in `rects()`. This task's frame is the chat's name, its ⋯ (`where: "tile"`) and "Close (Ctrl+W)"; Task 21 completes it.
    - An empty area shows "Drag a chat here, or choose Add to the chat area in its ⋯ menu."
    - Ctrl+W closes the tile with the keyboard. Ctrl+Tab and Ctrl+Shift+Tab move the keyboard through the tiles, in reading order.
- **The plumbing:**
  - **Add to the chat area** (any menu, and Task 20's drops after their own placing) becomes `openPane { tile: true }`:
    - `ChatPanes.open(chat, "chat", true)` makes a second `Pane`, kept apart from the window's (`tiles` beside `panes`), whose page is `{ ...page, tile: true }`;
    - `AppChats.open` hands a `tile` page to `AppTiles`, which posts `tileOpen`;
    - the page adds a tile it hasn't (`addTile`) and mounts a `ChatView` on `area/tiles.ts`' channel for that key;
    - a chat already tiled is revealed: `tileReveal` shows the area (the view "both" if it was "dashboard"), unmaximizes another, and focuses the tile.
  - **The page's channel:** a tile's messages go both ways as `{ type: "tile", key, m }`. `AppPages` hands `isTilePageMessage` messages to `tileRoute` before the session's.
  - **The tile's `PaneSurface`:**
    - `visible`: the dashboard's window shown, the screen not locked, and the key in the last `tileView.seen`; `active`: the window focused and `tileView.focused === key`;
    - `paste()`: the dashboard's `webContents.paste()`; `reveal()`: the window shown, then `tileReveal`;
    - `dispose()`: `tileClose`. The page then unmounts the view, keeps the tile in its layout, and asks for it again (`openPane { tile: true }`) at its next `state` message: the session went and came back.
    - You closing it: the page's `tileClose`, so the surface's `onDidDispose` fires and its `Pane` closes.
    - A page loaded again closes every tile's surface; the new page asks for its tiles from the kept layout.
  - **The page tells `tileView`** (seen, focused) on every change of the view, the maximized tile or the focus.
  - **Kept:** the page posts `appArea` on each change. `AreaKeeper` validates and keeps it, and `AppHost` posts it to the dashboard's page as the page opens. On "ready" the page restores and asks for its tiles.
  - **One draft:** a page in the app posts `draftChanged` (150 ms after the last keystroke, and at once on a send or a clear). `AppChats` passes it to the chat's other surfaces (its window, its tile), never to the session. A view sets its box from it and leaves its own scroll and selection as they are.
- **Read from VS Code:** "Toggle Primary Side Bar Visibility"'s key (Ctrl+B) and its `layout-sidebar-left` codicon; `editor.contribution`'s "Close Group" and its tab close's tooltip "Close" with its key.

- [ ] **Step 1: Move** `chat.tsx` with `git mv`. Make the new entry render the moved `ChatView` on `pageChannel`, then run VS Code's and the app's suites before any other edit. Expected: green (nothing changed yet). Commit nothing yet.
- [ ] **Step 2: Write the failing tests.**
  - `chatScope.test.ts`:
    - `find marks of two views make one highlight; clearing one keeps the other's`;
    - `the active view is the one the focus or the last press went into; the page's view is always active`;
    - `a point in a tile is its root's`.
  - `dialogs.test.ts`:
    - `ChatView.tsx calls acquireVsCodeApi nowhere; the chat page's entry once`;
    - `the dashboard's bundle takes in ChatView once, and Talpy Chat's still no env.ts`.
  - `area.test.ts`:
    - `addTile: an empty area takes it whole; then the active tile splits to the right; no room: refused with AREA_FULL`;
    - `closeTile: the others fill its space; the last one leaves an empty area`;
    - `nextView: dashboard, both, area, dashboard`;
    - `validArea refuses a split with one child, sizes not summing to 1, two tiles of one chat, an unknown view`;
    - `tileKey is the chat's host and id, never its name`.
  - `areaState.test.ts`:
    - `AreaKeeper keeps what validArea takes, written at most once a second; a bad one is refused and logged once`;
    - `viewSize: each view's own; both's first is the dashboard's width and 760, and 860 high`.
  - `chatPanes.core.test.ts`:
    - `a chat opens in a tile beside its window: two panes, one surface each, both told of an answer`;
    - `open with tile again reveals its tile`;
    - `closing the tile leaves the window`.
  - `remotePorts.test.ts`: `a tile's page config crosses the connection`.
  - `appHost.test.ts`: `appArea from the page is kept; the dashboard's page gets it as it opens`.
  - `tiles.test.ts` (electron stub):
    - `a tile's surface posts to the dashboard's page under its key`;
    - `what the page says of a tile goes to its surface, never the session`;
    - `visible: the window shown, not locked, and the page sees it; active: the window focused and the tile has the keyboard`;
    - `a page loaded again closes its tiles' surfaces`;
    - `paste in a tile pastes in the dashboard's window`.
  - `chats.test.ts`: `a draft typed in a tile reaches the chat's window, and back; never the session`.
  - `keys.test.ts`: the `area` row is free in Plasma's and VS Code's tables (3a's test, now with it).
  - `area.test.ts` (Playwright, `fake_chats.py` home):
    - `Add to the chat area shows the chat beside the dashboard, its conversation in the tile`;
    - `Ctrl+B and the button go through dashboard, both and the chat area, and the view is kept after a restart`;
    - `two tiles: Ctrl+F opens the find bar in the tile with the keyboard only; Alt+Y answers only that tile's chat` (a made-up waiting chat in each; the stub hook's request file shows one answer);
    - `a key in the dashboard reaches no tile`;
    - `a tile and its window share the draft but not their scroll`;
    - `Ctrl+W closes the tile with the keyboard, and the others fill its space`.
- [ ] **Step 3: Run** all four (under `iso`). Expected: the new tests fail; the old pass.
- [ ] **Step 4: Implement** the component, then the shared area and keeper, then the core's panes, then the shell's tiles and the page's area.
- [ ] **Step 5: Run** the four checks. Expected: green. Note `webview.js`'s size before and after in the report.
- [ ] **Step 6: Differences:** confirm Task 19's lines.
- [ ] **Step 7: Commit:** "Talpy Chat as a component, shown in tiles in the dashboard's window: three views, Ctrl+B, one draft for a chat's tile and window".

### Task 20: The tree of splits: drag, drop, move, resize, maximize, restore

**Model:** judgment (the strongest).

**Files:**
- Create: `vscode/webview/area/drag.ts`.
- Modify:
  - `core/src/shared/area.ts` (the operations below);
  - `vscode/webview/area/ChatArea.tsx`, `area/tiles.ts`, `area/areaStore.ts`;
  - `vscode/webview/components/SessionRow.tsx`, `RecentLine.tsx` (drag sources, the app only), `styles.css`;
  - `core/test/area.test.ts`, `app/test/area.test.ts`.

**Interfaces:**
- Consumes: Task 19's `AreaState`, `AreaNode`, `tileKey`, `rects`, `addTile`, `closeTile`, `TilePageMessage`, `ChatArea`; the rows' `chatRefOf`/`recentRef`.
- Produces:
  ```ts
  // core/src/shared/area.ts
  export type DropEdge = "left" | "right" | "top" | "bottom" | "center";
  export type DropAt = { empty: true } | { tile: string; edge: DropEdge };
  export function dropEdgeAt(r: Rect, x: number, y: number): DropEdge;          // VS Code's editor DropOverlay, as read
  export function dropChat(a: AreaState, chat: ChatRef, at: DropAt, size: AreaSize): { area: AreaState; refused?: string };
  export function moveTile(a: AreaState, key: string, at: DropAt, size: AreaSize): { area: AreaState; refused?: string };
  export function resizeSplit(a: AreaState, path: number[], sizes: number[], size: AreaSize): AreaState; // path: child indexes from the root
  export function maximize(a: AreaState, key: string | null): AreaState;
  export interface Sash { path: number[]; at: number; along: "row" | "column"; rect: Rect }
  export function sashes(a: AreaState, size: AreaSize): Sash[];
  // vscode/webview/area/drag.ts
  export function dragSource(el: HTMLElement | null, chat: ChatRef): void;    // a row as a drag source (a ref callback; nothing in VS Code)
  ```
- **The rules** (spec, "Layout"; VS Code's grid where it has the same):
  - **Dropping on a tile's edge splits that side.** The new tile and the old one share its place half and half. When the parent split runs the same way, the new tile goes in beside it there; else the tile becomes a split of the two.
  - **Dropping on a tile's centre swaps the two chats** (their tiles, full or card, go with them).
  - **Dropping into an empty area fills it.**
  - **One tile per chat:** dropping a chat that's in the area moves its tile there (`moveTile`).
  - **Moving:** a tile out, a split left with one child folded into its parent, then the drop.
  - **Closing:** the closed tile's share goes to its siblings, each in proportion.
  - **The minimum:** nothing makes a tile under `TILE_MIN` at the area's size now. Such a drop is refused with `AREA_FULL`: while you're over it, the overlay shows the line, and a drop changes nothing. Sashes stop at the minimum. A window made smaller shrinks every tile in proportion: none is hidden, and a tile under its minimum scrolls.
  - **Maximize** shows one tile over the whole area. The rest stay in the layout, unseen (`tileView`). Maximize again, or closing it, unmaximizes. Kept with the layout.
  - **Restore:** on the dashboard's "ready", the page asks for each kept tile. A tile whose first conversation answer is `missing`, and whose chat is in none of the state's lists, is dropped (`withoutTiles`), silently.
- **The gestures,** with pointer events so the overlay follows at the screen's rate (Chromium's HTML drag and drop fires `dragover` every 50 ms):
  - **What drags:** a row of the dashboard (`SessionRow`, `RecentLine`), pressed anywhere but a button, link or field; or a tile's frame, but its buttons.
  - **The start:** past VS Code's drag threshold, read from the bundle. A label of the chat's name follows the pointer, translated by whole pixels.
  - **The overlay:** VS Code's editor drop overlay (`.editor-group-overlay-indicator`): its colour `editorGroup.dropBackground`, its half-tile places by `dropEdgeAt`, and its edge thresholds from its `positionOverlay`.
  - **Escape cancels.**
- **The sashes:** VS Code's.
  - from the settings' defaults in the bundle: `workbench.sash.size` (the hit area) and `workbench.sash.hoverDelay`;
  - colours: `sash.hoverBorder`, and `sashActiveBorder` while dragged;
  - a double-click shares the split evenly, as VS Code's sash's double-click resets.
  - Applied as the pointer moves, one layout a frame (`requestAnimationFrame`); `appArea` is posted once, when the drag ends.
- **The frame's buttons this task adds:**
  - "Maximize Tile" / "Unmaximize Tile": VS Code's "Maximize Group" / "Unmaximize Group", with Tile;
  - "Open in its own window": `chatAct window`, the tile stays.
  - A double-click on the frame maximizes or unmaximizes, as VS Code's `workbench.editor.doubleClickTabToToggleEditorGroupSizes` default does (read it).

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts`:
    - `dropChat on an edge splits that side, half and half`;
    - `beside a tile in a split of the same way, it joins that split`;
    - `on the centre swaps the two chats, each keeping its card`;
    - `a chat already in the area moves there`;
    - `a split under 280 × 160 is refused with AREA_FULL, and the area is as it was`;
    - `moveTile folds a split left with one child`;
    - `resizeSplit stops at the minimum`;
    - `maximize keeps the tile in the area; closing it unmaximizes`;
    - `dropEdgeAt: the thresholds read from VS Code`;
    - `sashes: one between each two neighbours`.
  - `area.test.ts` (Playwright):
    - `dragging a row into an empty area fills it; onto a tile's right edge splits it`;
    - `dragging a tile by its frame onto another's top edge moves it there`;
    - `the sash between two tiles resizes them and stops at the minimum`;
    - `a drop that would make a tile too small says so and changes nothing`;
    - `maximize fills the area with one tile; its own window button opens its Talpy Chat window and the tile stays`;
    - `the layout comes back after a restart, without the tiles of chats that are gone` (a transcript deleted between the two runs);
    - `the core killed mid-session: the tiles come back in their places` (3a's kill, by pid, under `activate.py`).
- [ ] **Step 2: Run** `iso bash -c 'cd core && npm test'` and `iso bash -c 'cd app && npm test'`. Expected: the new tests fail.
- [ ] **Step 3: Read VS Code** (the overlay, the sash, the drag threshold, the double-click setting) and write each value with its source.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Differences:** confirm Task 20's lines.
- [ ] **Step 7: Commit:** "The chat area as a tree of splits: drag a chat in, split, swap, move, resize, maximize; the layout kept".

### Task 21: The tile's frame, and the card

**Model:** judgment.

**Files:**
- Create: `vscode/webview/area/Frame.tsx`.
- Modify:
  - `vscode/webview/chat/ChatView.tsx` (the `card` form; in a tile, its own name and state left to the frame; a gone chat's Close);
  - `vscode/webview/area/ChatArea.tsx`, `core/src/shared/area.ts` (`setCard`, `rowOf`), `styles.css`;
  - `core/test/area.test.ts`, `app/test/area.test.ts`.

**Interfaces:**
- Consumes: `ChatView`, `ChatChannel` (Task 19); `SessionRow`, `RecentLine` (the rows, with Task 17's ⋯ and one button, Task 18's colour); `chatMark`, `colorVar`, `hostLabel`, `stateClass`; `PaneChat`.
- Produces:
  ```ts
  // core/src/shared/area.ts
  export function setCard(a: AreaState, key: string, card: boolean): AreaState;
  export function rowOf(state: ViewState, key: string): { session: Session; group: Group; host?: string } | { recent: RecentChat; group: Group; host?: string } | null;
  // vscode/webview/chat/ChatView.tsx: props gain form?: "full" | "card" (default "full") and row?: ComponentChildren (the card's row)
  // vscode/webview/area/Frame.tsx
  export function Frame(p: { tile: AreaTile; chat: PaneChat | null; maximized: boolean; onCard(card: boolean): void; onMaximize(): void;
                            onClose(): void; post(act: ChatAct): void }): JSX.Element;
  ```
- **The frame** (spec: "name, state, host or container, time"; "a chat waiting for you gets a coloured frame, as its row does"):
  - **What it shows:** the chat's name; its state in the row's words and colour (`stateClass`); its host or container (`hostLabel`); the time its state gives (`PaneChat.stateText`'s, as the row shows it).
  - **Its colour:** a 2 px top border in `colorVar`, as VS Code's `tab.activeBorderTop` sits. While it waits, the whole frame has a 2 px outline in the waiting colour (`--td-waiting`). Both can show at once.
  - **Its buttons**, in order:
    - "Show as a Card" / "Show in Full";
    - "Maximize Tile" (Task 20) and "Open in its own window";
    - the ⋯ (`where: "tile"`);
    - "Close (Ctrl+W)".
  - Each is VS Code's editor-title action button (size, hover, focus), read from the workbench CSS.
  - In a full tile, Talpy Chat's own header shows no name, state dot or state (the frame has them), and no ⋯.
- **The card** (spec, "The card"):
  - **What it holds:** the real dashboard row for its chat (`rowOf`: `SessionRow`, else `RecentLine`, else a line from `PaneChat`), with its ⋯ and its one state button. Then the chat's last lines: `lastReply(items)`, the last 4 lines of it as text, cut with "…". Then the reply box.
  - **One instance:** the same `ChatView` instance in `form: "card"`, so switching between full and card keeps the draft and its attached pictures. The box is the chat's own, two lines high, with its send and attach buttons.
  - **Nothing moves:** in a card, the row's Talpy and dots hold still and no `BlinkDot` blinks.
  - **The default:** a dropped chat starts full (`card: false`); the frame's button and `setCard` keep a tile's choice.
- **A tile's chat** (spec, "A tile's chat"):
  - it ends: the tile stays, the frame and the view show it done;
  - hidden on the dashboard: nothing changes in the area;
  - gone (`conversation` `missing` while the area runs): the view's note says so, with a "Close" button closing the tile;
  - its host out of reach: the view's `watchTrouble` tag, as in its window.

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts`:
    - `setCard keeps the tile's place; a dropped chat starts full`;
    - `rowOf finds the chat's row, else its recent line, else none`.
  - `area.test.ts` (Playwright):
    - `a tile's frame shows the chat's name, state, host and time, its colour on top, and an outline while it waits`;
    - `full and card keep the draft and its pictures; the card shows the row, the last lines and a small reply box`;
    - `a card's row has its ⋯ menu and its one state button`;
    - `a tile of a chat that ends stays and shows it done; one deleted says so with Close`.
- [ ] **Step 2: Run** `iso bash -c 'cd core && npm test'` and `iso bash -c 'cd app && npm test'`. Expected: the new tests fail.
- [ ] **Step 3: Read VS Code**: the editor title's action buttons and `tab.activeBorderTop`, from the CSS and the theme files.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Differences:** confirm Task 21's lines.
- [ ] **Step 7: Commit:** "The tile's frame (name, state, host, time, colour, waiting), and the card: the chat's row, its last lines and its reply box".

### Task 22: Tiles nobody sees draw nothing, and the area's numbers

**Model:** judgment.

**Files:**
- Create: `app/test/budgets.test.ts`.
- Modify:
  - `tools/bench/fake_chats.py` (`--extra N`: N more short made-up chats, "Bench tile chat 1" …, fixed ids `b0000000-0000-4000-8000-0000000001NN`);
  - `vscode/webview/chat/ChatView.tsx`, `area/ChatArea.tsx`, `area/tiles.ts` (what the tests find);
  - `app/test/area.test.ts`, `app/test/support/world.ts` (`extra` chats), this plan's notes (the numbers).

**Interfaces:**
- Consumes: Tasks 19–21; 3a's smoke world (`makeWorld`, the paint counting of `smoke.test.ts` 835–850).
- Produces:
  - `makeWorld(kind, { chats: true, extra: 10 })`;
  - the numbers, for 3a's Task 15.
- **Nobody sees a tile when:**
  - the view is "dashboard";
  - another tile is maximized;
  - the window is hidden or minimized, or the screen is locked;
  - covered windows are 3b item 8, not here.
- **What an unseen tile does:**
  - its element is `hidden`: it paints nothing;
  - its view keeps what comes, drawing it when seen again, as `heldView.ts` holds the dashboard;
  - its focused box goes read-only (`FieldHold`), and it asks for no beat;
  - its surface's `visible` is false, so the core reads no conversation for it.
- **A card** draws once, then nothing until its chat changes.
- **The measurements** (`budgets.test.ts`):
  - **How:** offscreen Electron, as 3a's tests: a world with ten extra chats. Paints are counted from the windows' offscreen `paint` events. CPU comes from `/proc/<pid>/stat` (utime and stime) of every app process (`app.getAppMetrics()`'s pids), over 60 s. Memory is the PSS of `/proc/<pid>/smaps_rollup`, summed.
  - **What runs:** every scenario runs under `TALPY_DEN_BUDGETS=1` only, and prints its numbers as test diagnostics. The asserts are the bounds CI can hold. The targets are the laptop's, measured again in 3a's Task 15 with GPU compositing.

  | scenario | how | asserted (CI) | target (Task 15, the laptop) |
  |---|---|---|---|
  | ten idle tiles, view "area" | paints over 2 s; CPU over 60 s | 0 paints | under 1% of a core (an idle chat window's budget) |
  | ten idle tiles, view "both", the demo's pets moving | CPU over 60 s, against the dashboard alone | printed | the dashboard alone's, plus at most 1 point (Q15) |
  | the dashboard and ten idle tiles | PSS | printed | under ~600 MB: the dashboard and ten chat windows measured 588 MB (Q15) |
  | a chat into a tile, ten open | the page's drop to the tile's view mounted, and to its first conversation drawn (a `MutationObserver` through `page.evaluate`) | under 500 ms | under 150 ms (spec) |
  | a chat's window, ten tiles open | the click's open message to `ready-to-show` (3a's way) | under 500 ms | under 150 ms |
  | a tile's frame dragged, and a sash, 400 px in 40 moves, ten tiles | `requestAnimationFrame` gaps recorded in the page | p95 under 50 ms | every frame within 1.5 screen frames (KWin's count, Task 15) |
  | the long chat scrolled end to top in a tile, ten open | the same | p95 under 50 ms | the same |
  | typing in a tile's box, ten open | keydown, then the box's input, then the next frame | under 50 ms | one frame |
  | sharp text while dragging, resizing and scrolling | computed styles in `#area` | no `transform` but the drag label's (whole pixels); no `will-change`; every scroll container's background opaque | the same |

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts`:
    - `nothing is drawn by a tile nobody sees: the dashboard's view, another tile maximized, the window hidden or locked`: a working made-up chat in the unseen tile, 0 paints in 2 s with the dashboard's pets still;
    - `a card of a working chat draws once, then nothing`;
    - `a tile shown again draws what came meanwhile`.
  - `tiles.test.ts`: `a tile nobody sees isn't visible to the core; seen again, it is`.
  - `budgets.test.ts`: the table's rows, each a `test` that skips without `TALPY_DEN_BUDGETS=1`.
- [ ] **Step 2: Run** `iso bash -c 'cd app && npm test'` and `iso env TALPY_DEN_BUDGETS=1 bash -c 'cd app && npm test -- --test-name-pattern=budget'`. Expected: the area tests fail; the budgets print.
- [ ] **Step 3: Implement** what fails, then run again until the asserts hold.
- [ ] **Step 4: Write the numbers** in this plan's Progress notes for 3a's Task 15.
  - A number over its target goes there for the owner, as Q7's beat does. It isn't asserted here: CI runs on software rendering.
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Commit:** "Tiles nobody sees draw nothing; the chat area's numbers with ten tiles".

---

## Differences from VS Code (listed as made)

Each difference between the app (or the shared UI in VS Code) and VS Code 1.147, as its task made it: the task, the difference, and why. 3a's Task 15 holds the app to this list and to 3a's. The lines below are foreseen; each task confirms or rewords its own as it makes it.

- Task 17: a chat's colour is a row of swatches inside its menu (VS Code: "Change Color..." opens a picker, "Select a color for the group"): the spec puts the palette in the menu, one click from the row (Q11). The colours, their names and "Reset to default" are VS Code's.
- Task 17: Star, Keep going after limits and Notify me for this chat switch in place and leave the menu open (VS Code's menus close on any click): the spec's.
- Task 17: the row's buttons are in its ⋯ menu, and the row keeps the one its state calls for: Stop while it works, Keep going at a limit. The same in VS Code's view (shared UI): the spec's.
- Task 17: the menu is drawn by the page in VS Code's context menu's look, at the pointer or under the ⋯, kept inside the page (VS Code draws its own menus over its window): a page draws its own.
- Task 17: Rename sends `/rename` by the chat's route, after its turn; where the route can't take it, it says why (VS Code's sessions rename in place): Claude Code keeps the name, and Talpy Den keeps none of its own (spec).
- Task 18: the tray's menu lists the chats that need you and those at work, each with a coloured dot (● before the name where the panel draws no icon); VS Code's status item has no menu: the spec's dot per menu item (Q14).
- Task 18: the colour filter is a check menu under a filter button in the Chats tab: VS Code's view filters are a text box with a filter menu, and this filter has no text.
- Task 19: the dashboard's window has three views (the dashboard, both, the chat area), switched by one button and Ctrl+B in turn. VS Code's Ctrl+B toggles its side bar alone, and Toggle Editor Area Visibility has no key: the spec's "a button and a shortcut" (Q12).
- Task 19: each view keeps its own window size, the window's place kept (VS Code's window keeps its size): the dashboard alone is a narrow window (Q13).
- Task 19: Ctrl+W closes the tile with the keyboard, and Ctrl+Tab and Ctrl+Shift+Tab move through the tiles in reading order (VS Code: through the editors of a group, most recent first): one chat per tile, no tabs.
- Task 20: one chat per tile; dropping on a tile's centre swaps the two chats (VS Code adds the editor to that group's tabs): the spec's.
- Task 20: a drop that would make a tile under 280 × 160 is refused, and the overlay says so (VS Code's grid clamps silently): the spec's "a drop says so".
- Task 20: dragging follows the pointer by pointer events, with a label of the chat's name (VS Code: HTML drag and drop with the tab's image): the overlay at the screen's rate (Chromium's `dragover` comes every 50 ms).
- Task 20: "Open in its own window" opens Talpy Chat's window and the tile stays (VS Code's Copy into New Window opens a VS Code window): the spec's.
- Task 21: a tile can be a card, the chat's row, its last lines and a small reply box (VS Code's editors have no such form): the spec's.

---

## Self-review

- **Spec coverage:**
  - The chat area:
    - three views, a button and a key, the choice kept: Task 19;
    - drag into an empty area or onto an edge, move by the frame, close, the layout kept: Tasks 19–20;
    - the frame's contents, waiting colour and three buttons: Task 21 (maximize and own window from Task 20);
    - full and card, a dropped chat full: Task 21;
    - one tile per chat, tile and window at once, one draft: Tasks 19–20;
    - a tile's chat that ends, is hidden, is gone or is out of reach, and restart: Tasks 20–21;
    - the tree, the swap, the minimum, no cap: Task 20;
    - where things are kept: Tasks 16 and 19;
    - fast and smooth: Tasks 20 and 22, measured again in 3a's Task 15.
  - Colours:
    - given, never default, about 8: Tasks 16–17;
    - the stripe, the dot, the window header and the tray: Task 18; the tile frame: Task 21;
    - Plasma's list: release 4 (Q16); VS Code's list: Tasks 17–18;
    - kept with the star: Task 16; the filter: Task 18.
  - The menu: everything in it, toggles in place, the row's one button, VS Code's view: Task 17; Add to the chat area: Task 19.
  - "My calls":
    - Notify me: Task 16;
    - Rename by `/rename`, never by name: Task 17;
    - Move to another account as the hand-over: Task 17;
    - the tray's dots, `●`: Task 18.
- **Gaps ruled on:** the tray listed no chats (Q14); the row's left edge already has the pet bar (the stripe sits outside it); the waiting frame and the colour on one frame (outline and top border); "Keep going at a limit" (the handover line keeps its state); "the window header" in the app is Talpy Chat's page header.
