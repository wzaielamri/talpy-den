# Talpy Den app, release 3: the chat area, colours and the chat menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two items of release 3b, built before the owner tests the app for some days:
- **the chat area** (3b item 6): the app's main window shows the dashboard, the chat area, or both; chats dragged in from the dashboard become tiles in a tree of splits, each the whole Talpy Chat or a card;
- **colours and the chat menu** (3b item 7): a colour and a Notify me switch per chat, kept with its star; one ⋯ menu per chat (and a right-click on its row) with everything you can do to it; the colours on every surface and a filter by colour.

**Where it runs:** on `worktree-app-r3`, after release 3a's Task 14 (the rpm) and before 3a's Task 15.
- Its tasks are 16, 17a, 17b, 18a, 18b, 19a, 19b, 19c, 20, 21 and 22 (the letters kept from the pre-flight's split), then 23: the app's colours follow your VS Code theme (the owner's answer to Q10, 2026-11-25).
- **3a's Task 15 runs after Task 23.** It covers end to end, the VS Code side-by-side, the budgets, docs and the owner's check, and it measures everything once, the chat area included. 3a's plan points here (its Progress and its Task 15): its Step 3 runs this plan's Task 22 scenarios on the owner's laptop, and its Step 7 checks the area, colours and menu ("For 3a's Task 15" below).
- 3b's other items (1–5, 8) stay in 3a's outline.

**Architecture:** the same four layers as 3a, each task leaving a working Talpy Den.
- **Core decides** (`core/src`, never `electron` or `vscode`):
  - a chat's colour and Notify me in the backend's shared per-chat state, as its star and keep going are (`marks.json`, read into the status);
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
- **Branch:** `worktree-app-r3`, after 3a Task 14's commit (`4e20f116`). 3a's Task 15 follows this plan's Task 23.
- **Execution ledger:** `.superpowers/sdd/2026-11-24-talpy-den-app-release-3-chat-area/progress.md` (git-ignored scratch).
- **Before Task 16:** 3a's Tasks 1–14 are done (3a's Progress table: core 581, VS Code 435, Python 1796, app 91 OK at Task 13, plus Task 14's `rpm.test.ts`).

| Task | Status | Commits | Review | Notes |
|---|---|---|---|---|
| 16 A chat's colour and Notify me, kept with its star | done | be2d32e5, dc03d76d | Approved, then a round of minors re-reviewed clean | **What it adds:** `marks.json` in the state folder (`STATE_FILES`), written under `marks.lock` atomically and privately: `load_marks`, `change_mark(s)`, `marked_chats`, `marks_moved` (a mark follows a chat Claude moves to a new id, as stars do), `forget_mark` (a deleted chat's mark goes with its star); `jump.py --mark --color --notify --host`; `Status.marks`. Core: `CHAT_COLORS` (VS Code 1.147's eight group colours, `terminal.ansi*`), `ChatColor`, `ChatMark`, `chatMark`, `colorName`, `colorVar`, `Actions.mark`.<br>**Notify me off:** no notice and no sound for that chat on any path (waiting, done, failed, stopped, the away digest, `startQueued`'s info and warnings; a reset names only loud chats and none when all are quiet; an overlap unless both are quiet), in-process and connected alike; an action's error still shows. It still counts in the badge and in "the chat that needs you". A failing mark move can't make quiet chats loud.<br>**Tests:** core 591, VS Code 437, Python 1806, app 95 (+4 rpm-only skips) OK.<br>**Carried:** to 17b/18a: black needs an outline on dark themes (white on light). To the final review: `cleanup.py`'s removed chats keep their marks (one `forget_mark` call there); the Python suite's pre-existing noise. |
| 17a VS Code's context menu, drawn | done | 495ba038, f2d3fc3e | Approved, then a round of minors re-reviewed clean | **What it adds:** `vscode/webview/components/ContextMenu.tsx` (`MenuEntry`, `MenuPalette`, `MenuAt`: rows, `checked` as menuitemcheckbox, `keepOpen`, `disabled`, a palette row, separators), `util/menuKeys.ts` (`menuStep`, `paletteStep`, `menuHolds`), `util/menuPlace.ts` (`placeAtPoint`: below, else above, else overlap, and left/right likewise, as VS Code 1.147's context view `noe`/`U2e`). Styles from VS Code's `.monaco-menu` CSS, each source noted; a disabled row dims as `.action-item.disabled`.<br>**The toolbar's … menu** is on it, its behaviour unchanged (keys held only while it acts on them, Ctrl+Shift+P and Ctrl+, through, focus back to the …, the `toolbar-menu*` classes).<br>**Tests:** `menuKeys`/`menuPlace` unit tests; `app/test/contextMenu.test.ts` drives every row kind in real headless Electron (`vscode/dev/menuHarness.tsx`). VS Code 443, app 99 (+4 rpm-only skips), core 591, the webview-scanning Python tests OK. |
| 17b The chat menu | done | 6637571c, a9f848c9 | clean after 1 fix round | **What it adds:** the decisions in core: `core/src/shared/chatMenu.ts` (`chatMenuFacts`, `chatMenu`: the palette of VS Code's eight colours with "Reset to default", Star / Keep going after limits / Notify me toggled in place, Open in its own window (VS Code: Open in Talpy Chat), Go on at, Rename…, Share…, Move to another account…, Remote Control, Stop, Hide, Delete) and `core/src/chatActs.ts` (`runChatAct` → `ActResult`, `queueContinueOf`/`queueGoOn` keeping the `moreRecentChat` fallback, Rename's `/rename` once the turn is over through `ChatPanes.offersOf`). The page only draws (`ChatMenu.tsx` on 17a's `ContextMenu`) and posts `chatAct`; the core answers `chatActDone` to that page alone, and a switch flips back only on its own act's failure.<br>**Where:** ⋯ on every chat row and line, right-click, Shift+F10/ContextMenu at the row (VS Code's placement at an element), and ⋯ in Talpy Chat's header; the row keeps only the button its state calls for. VS Code's view gets the same menu. Black and white swatches carry an outline. A Star refreshes the Projects tab; nothing redraws while a menu is open.<br>**Tests:** core 618, VS Code 444, Python 1806, app 106 (+4 rpm-only skips) OK; `vscode/dev/chatMenuHarness.tsx` in real headless Electron.<br>**Deferred to the final review:** see the ledger (a connected-mode `chatActDone` test, a Remote Control prefix, docs/features.md:11, a 2 px placement offset, and three nits). |
| 18a The colours on the pages, and the filter | done | 5b51b363, 95a2120a | clean after 1 fix round | **What it adds:** a chat's colour as a 3 px stripe on the row's very edge (the pet bar kept) and an 8 px `circle-filled` dot after its name, on session rows, Recent and Focus lines, and Talpy Chat's header (VS Code's tab too); black and white edged on the theme where they'd vanish; every colour from `colorVar`. The dashboard's colour filter: VS Code's funnel (`filter`/`filter-filled`), a menu of the eight colours as check items and "Clear Filters", kept per view (VS Code's webview state; the app's `app-state.json`). Core decides: `colorShown`, `colorLeft`, `noColorText` ("No red chats among the recent and starred ones"), `focusNeedsText` ("No red chat needs you · 1 other does": a filter never hides that something needs you).<br>**Focus's icon** in VS Code and the app is now `target` (VS Code's Zen Mode glyph) and Show everything `list-flat`, so only the colour filter is a funnel; Plasma's icons are unchanged.<br>**Tests:** core 621, VS Code 444, Python 1806, app 109 (+4 rpm-only skips) OK.<br>**Release 4 follow-up:** the backend lists coloured chats as it lists starred ones, so the filter reaches an older, unstarred coloured chat. |
| 18b The tray's chats and their dots | done | 19492ae8, 0415ac13 | Approved, then a round of minors re-reviewed clean | **What it adds:** after "Go to the Chat That Needs You", the tray lists the chats waiting for you, then those at work (the Focus view's own `focusLists` order), ten at most: "name — waiting" / "name — working", a click opening the chat (`openChat`, failures said as 3a's Task 12 does). A coloured chat has a dot icon where the desktop's tray menu shows icons (`trayMenuIcons`), else "● " in its label; the dots follow the desktop's dark/light, edged where they'd read under 3:1 on Breeze's panel. Names: `&` escaped, whitespace collapsed, at most 60 characters. The menu is rebuilt only when its chats change (the key includes each chat's ids), never on a timer.<br>**Tests:** core 625, app 114 (+4 rpm-only skips), VS Code 444, Python 1806 OK.<br>**Owner question:** Q17 (unseen finished chats in the tray too? default no, as Focus's "needs you"). |
| 19a Talpy Chat as a component | done | 1d57a784, dfda9afe, f9b42ae6 | clean after 1 fix round | **What it adds:** `vscode/webview/chat.tsx` moved by `git mv` to `chat/ChatView.tsx` (a commit of its own; `git log --follow` keeps the history, `blame -C` too) and made a component: `ChatView({channel, config, place})` with `ChatChannel`/`pageChannel`, a per-view scope (`chat/scope.ts`: `useViewScope`, `activeView`, `useResized`, `point()`), keys acting only in the view with the keyboard, each view's own find bar with the highlights merged (`setFindMarks`/`clearFindMarks`), its own menus, side panels, bookmarks and channel (MadeLine, ChatMenu and the ribbons per view). The page's entry (`chat.tsx`) is one view filling the window, so VS Code's Talpy Chat tab and the app's chat windows behave exactly as before. CSS: `.chat-view` is `container-type: size` + `contain: layout`, its vh/vw now cqh/cqw; a guard derived from what the view draws keeps viewport units out.<br>**Tests:** VS Code 452, app 114 (+4 rpm-only skips), core 625, Python 1806 OK; two views on one page in real Electron share nothing; the beat test reads every webview folder again.<br>**Carried to 19c/21/22:** see the ledger (menus in a page-level layer since `.chat-view` contains fixed elements; stable channels; no border on `.chat-view`; a page-wide selection for Copy; BlinkDot not gated by shown). |
| 19b The dashboard's three views | done | 036e5b7b, 15148438 | clean after 1 fix round | **What it adds:** the app's dashboard window shows the dashboard, both, or the chat area: one toolbar button and Ctrl+B (VS Code's Toggle Primary Side Bar key) cycle dashboard → both → chat area (Q12); in the area alone the area shows the same button with VS Code's `layout-sidebar-left-off`. Each view keeps its window size (Q13: 440 px wide the first time alone, 1200×860 the first "both"), kept in `app-state.json` (`ui.area`, `ui.viewSizes`), within the screen's work area, a maximized window left alone. The page starts in its view (the area comes in the page's config), and a switch keeps the dashboard's width until the window's resize lands (bounded wait), so no wrong frame. A VS Code sash between dashboard and area (`workbench.sash.size` 4, hover delay 300 ms, `sash.hoverBorder`, double-click resets). The area reads `newestState`, never held state; in "both" the dashboard scrolls in its own column, opaque.<br>**Tests:** core 632, VS Code 455, Python 1806, app 121 (+4 rpm-only skips) OK; `app/test/area.test.ts` in real headless Electron (first frame, the cycle, restart, the sash, no squeezed frame).<br>**Carried to 19c/20:** see the ledger (page is the layout's only writer; minimal chat refs in `ui.area`; `#area` stays mounted in "dashboard" so tiles must not draw there; Talpy Chat's fixed overlays; a horizontal sash for 20; the `Sash` name clash). |
| 19c Tiles | done | beddb92a, 699576f8 | clean after 1 fix round | **What it adds:** Talpy Chat in the dashboard window's area: "Add to the chat area" (the chat menu's app-only item) opens a tile, beside the chat's own window if it has one. Core keeps a pane per place (`ChatPanes` tiles beside windows: an answer shows in both and is sent once, closing one leaves the other); the app's `AppTiles` (`app/src/main/tiles.ts`) carries tile messages, made even when the dashboard window has no page yet. One draft for a chat's window and its tiles (through AppChats, each place keeping its own caret and scroll); a tile's draft outlives a lost core. Tiles come back in their places after a lost core or a restart (`ui.area` keeps only what reopens a chat; a chat Claude moved to a new id follows). Keys reach only the tile with the keyboard; the tile you're in becomes the active one, and Add splits it; Ctrl+Shift+P in a tile lists the chat's commands. Menus draw in a page-level layer over the tiles; a tile's Copy takes only its own selection; tiles in the "dashboard" view draw nothing. Theme ids `editorGroup.border` and `editorGroupHeader.tabsBackground` added.<br>**Tests:** core 645, VS Code 457, Python 1806, app 137 (+4 rpm-only skips) OK; live made-up chats in the test world (`fake_chats.py --live`, `world.answers/end/work`).<br>**Carried:** to 20 (restore every kept tile, open a chat no list shows, the active write-back), 21 (remove the header name and ⋯ in a full tile, the tab height), 22 (memoized tiles, two reads for a chat in a window and a tile, BlinkDot). |
| 20 The tree of splits: drag, drop, move, resize, maximize, restore | done | bcb5fb44, 6b929ff2 | clean after 1 fix round | **What it adds:** the area as VS Code's editor grid, its logic in core (`core/src/shared/area.ts`): drag a chat in from the dashboard (onto an empty area, an edge to split, the centre to swap; VS Code's edge thresholds, drop overlay `editorGroup.dropBackground` and drag image), move a tile by its frame, resize by horizontal and vertical sashes (VS Code's `.monaco-sash`), maximize and unmaximize ("Maximize Group"), expand on a tab double-click and even the whole grid again (`distributeViewSizes`), a tile you go into restored as `doRestoreGroup` does. The 280×160 minimum with its refusal line; the dashboard's sash stops at the area's least width. A press on a frame moves the keyboard into that tile, a press on a row takes it out. The layout is kept and restored (every kept tile asked for again, a gone chat or a gone host's tile dropped, else a missing line with Close). Drag, drop and resize draw once per animation frame and tell the app once; nothing runs idle. The view switch no longer flashes when resizes land late.<br>**Tests:** core 660, VS Code 461, Python 1806, app 147 (+4 rpm-only skips) OK.<br>**For Task 15:** re-measure the 4 px drag start on a real display; the drop overlay side by side with VS Code. |
| 21 The tile's frame, and the card | done | f0ab80e6, acc6784c | clean after 1 fix round | **What it adds:** each tile gets a frame as VS Code's connected editor tab row (32 px: 1.147's modern-UI CSS forces a 24 px tab, 24 + 2×4 − 1, plus the 1 px stroke under the tabs; the JS's 28 + 1 is not what it draws): the chat's name, state, host, time (a chat not running shows its row's last activity), its colour as a line on the tab's top, the waiting state as an outline, and VS Code's editor-title actions (Maximize/Restore, Own window, Close; hover, focus, checked, the action bar's keys: one Tab stop, arrows with wrap, Home/End). A full tile no longer shows Talpy Chat's own name and ⋯; the frame's ⋯ is the chat menu. The card: the chat's dashboard row, its last lines and its reply box, one ChatView in both forms (draft, caret, selection and focus carry over; native undo doesn't), a picture's offer and saving hint shown; in a card a key acts only on what it draws (Ctrl+F turns it full and opens find). A gone chat or gone host (an open tile too) shows one shared note with Close. `area/CardRow.tsx`, `components/GoneNote.tsx`; `vscode/dev/tileHarness.tsx` drives the real area with made-up SSH chats, prompts, hiding, a leaving host, the least size.<br>**Tests:** core 662, VS Code 464, Python 1806, app 161 (+4 rpm-only skips) OK.<br>**Carried to 22:** card rows nobody sees redraw on state messages; 19b's switch button covers the top-right tile's Close in view "area" (see the ledger and `task-22-carried.md`). |
| 22 Tiles nobody sees draw nothing, and the area's numbers | done | 77a9d779, 722f9796 | clean after 1 fix round | **What it adds:** a tile or card nobody sees (the view "dashboard", another tile maximized, the window hidden, minimized or locked) is `hidden`, keeps what comes (the newest kept when its queue fills) and draws it when seen again, holds its focused box, asks for no beat, and its surface isn't visible, so the core doesn't read for it; a card draws once, then only when its chat changes; tiles are memoized, a drag or sash frame re-renders only what moves. The core reads a chat once for every place showing it (`core/src/chatRead.ts`): Show earlier shared, Latest and a bookmark's reach each place's own, "what it did meanwhile" only for a place that shows it; a chat's own window is read from its creation. After a lost core the page's re-asks are restores, never brought up. In the chat area alone, Switch Dashboard and Chat Area is the top-right tile's first frame action, covering no control. Every scroller of a tile scrolls on an opaque ground (the ask box, tables, made text, bookmarks). `fake_chats.py --extra N`, `makeWorld(…, {extra})`, `app/test/budgets.test.ts` (11 rows under `TALPY_DEN_BUDGETS=1`, run alone; the numbers in the notes above).<br>**Tests:** core 671, VS Code 491, Python 1885, app 175 (+4 rpm-only skips) OK; budgets 11/11.<br>**Over the laptop's targets, for Task 15:** a chat's first conversation drawn 233 ms in a tile, 247 ms in its window (150); sash-drag frames 33 ms apart (25); ten idle tiles beside moving pets +4.7 CPU points offscreen (≤ +1 with GPU compositing, else to the owner with the levers in the notes). |
| 23 The app's colours follow your VS Code theme | done, merged after 22 (98936535 on worktree-r3-merge23, then f8d14964) | ad2654af, 68c9c4c2, d7bef198 | clean after 1 fix round | **What it adds:** VS Code's theme reader moved to `app/build/vscodeTheme.ts`; `cd app && node esbuild.mjs --themes` generates all ten built-in palettes into theme.css from the ids theme.css and the pages use (a completeness test fails if a `var(--vscode-*)` a page uses lacks a value VS Code gives), plus VS Code's 60 size variables (menus 8 px). The core chooses (`core/src/app/followTheme.ts`): high contrast and autoDetect as VS Code; otherwise the desktop's light/dark decides — `workbench.colorTheme` if its type matches, else its built-in partner, else the preferred theme of that type, else VS Code's default (Dark 2026 / Light 2026, also with no settings file). Live: a theme change or a VS Code installed while the app runs is followed, by watching, no polling; the settings page names the theme and why. The default profile's settings.json is read; profiles aren't followed.<br>**Tests:** core 661, VS Code 460, Python 1806, app 151 (+4 rpm-only skips) OK on its branch.<br>**At merge:** keep 23's markers and its ten palettes, re-run the generator, keep the high-contrast palettes' contrastBorder lines; theme.test.ts imports from ../build/vscodeTheme; windows.ts PageStart.dark → theme. |

**Mechanical or judgment:**
- Mechanical: Task 16 (but its notifications step), 17a, 18b.
- Judgment: 17b, 18a, 19a, 19b, 19c, 20, 21, 22, 23 (its palettes are generated).
- 19a (a 3,300-line page made re-entrant), 19c (keys that must reach only the tile with the keyboard; the core's second pane per chat) and 20 (the tree and its gestures) carry the most risk; give them the strongest model.

**For 3a's Task 15** (3a's Progress and its Task 15 point here):
- **The suite:**
  - `app/test/area.test.ts` and `app/test/budgets.test.ts` join the app's suite;
  - both drive real Electron, so `app/esbuild.mjs`'s `ELECTRON_TESTS` lists them (Task 19b);
  - `TALPY_DEN_BUDGETS=1` runs the numbers.
- **Step 3** adds Task 22's scenarios, with a `HOME` made by `fake_chats.py --extra 10`, measured on the laptop's display with KWin's repaints and per-thread CPU, against Task 22's targets.
- **Step 4:**
  - `docs/development.md` names `TALPY_DEN_BUDGETS`;
  - `vscode/CHANGELOG.md` gets what VS Code's view has from Tasks 16–18 (Tasks 17b and 18a write the entries; Task 15 checks them): the chat menu, the row's one button, the colours, the filter, Rename, Move to another account, Notify me.
- **Step 7, the owner's check, adds:**
  - drag three chats into the area, split, move, maximize, show one as a card;
  - colour two chats and filter by colour;
  - turn Notify me off on one: the app and VS Code (of this build) say nothing of it; the old widget still does (Q16);
  - rename one;
  - the app's colours are your VS Code theme's (the settings page names it); change the theme in VS Code, and the open windows follow without a restart (Task 23).
- **Task 22's numbers** (`app/test/budgets.test.ts` under `TALPY_DEN_BUDGETS=1`, run alone, 2026-11-25, after Task 22's fix round): the real app offscreen with software compositing (`--disable-gpu`, Chromium's headless platform: no Xvfb here), ten tiles of `fake_chats.py --extra 10` (two rows of five, 400 × 500 each; 2440 × 1000 beside the dashboard). The fix round's run; the round before's three runs in brackets. Step 3 measures them again on the laptop, GPU compositing, against the targets:

  | scenario | here | CI bound | laptop target | |
  |---|---|---|---|---|
  | ten idle tiles, view "area": paints over 2 s | 0 (0, 0, 0) | 0 | 0 | |
  | the same: CPU over 60 s, every app process | 0.47% of a core (0.48, 0.67, 0.68) | under 5% | under 1% | |
  | ten idle tiles, view "both", the demo's pets moving: the pixels drawn again | the same with the tiles and without: 504,371,611 and 504,361,652 over a minute (1856 and 1855 paints, 31 a second, ~272,000 px each) | within 2% | — | |
  | the same: the CPU ten idle tiles add, against the dashboard with the area empty in the same 2440 × 1000 window (the tiles' own cost) | **+4.7 points** (64.69% against 59.98%; the round before +10.6, +8.7, +8.0: the number swings by a few points run to run) | at most +15 (a sanity bound) | **at most +1 (Q15): the binding check** | **for the owner if over** |
  | for the record: the dashboard alone in its own 440 × 780 window (the brief's words), pets moving | 35.59% (38.1, 46.1, 47.7): its difference from the above is mostly the window's size, not the tiles | — | — | |
  | the dashboard and ten idle tiles: PSS | 315 MB (319, 406; 834 once, measured after the demo's pets ran at 2440 × 1000) | under 900 MB | under ~600 MB | |
  | a chat dropped into a tile, ten open: its view mounted / its first conversation drawn | 27 / 233 ms (34 / 252, 35 / 303, 38 / 334) | under 500 ms | under 150 ms | **drawn: over the target** (the long chat's first read, pane.py's) |
  | a chat's window, ten tiles open: open message to ready-to-show | 106 ms (104, 355, 137) | under 500 ms | under 150 ms | |
  | a chat's window, ten tiles open: open message to its first conversation drawn (new in the fix round: a window opened to be shown is read as its page is ready) | 247 ms | under 500 ms | under 150 ms | **over the target** |
  | a tile's frame dragged, 400 px in 40 moves: frame gaps | p95 16.8, max 16.8 ms; no tile changed | p95 under 50 ms | within 1.5 frames (25 ms) | |
  | a sash dragged, 400 px in 40 moves: frame gaps | p95 33.4, max 33.4 ms (the same in every run); only its split's five tiles changed | p95 under 50 ms | within 1.5 frames | **over the target: a frame every other screen frame** |
  | the long chat scrolled end to top in a tile | p95 16.8, max 33.3 ms (max 33.3, 66.6, 183.3) | p95 under 50 ms | within 1.5 frames | the max over it, the p95 not |
  | typing in a tile's box: keydown to the next frame | p95 16.1, max 17.5 ms | under 50 ms | one frame | |
  | sharp text while dragging, resizing, scrolling: every scroller on an opaque ground (any colour form), no transform but the drag label's, no will-change | nothing breaks it (the drag label `translate(138px, 56px)`) | none | none | |

  - **The pets row, for the owner:** the tiles draw nothing while the pets move (the same pixels drawn again with them and without), but each frame of the window costs a little more with ten tiles of laid-out text in it (by process the round before: the renderer +6.6 points, the GPU process +2.4, the main process +1.5; in the renderer's main thread, paint and compositing updates, not script, style or layout). CI's offscreen software compositing makes and copies the whole frame each frame, so it overstates it; Step 3's laptop number is the binding one. **If the laptop shows more than +1 point, it goes to the owner with these levers** (Task 22's review): the pets' frames off the main thread (an OffscreenCanvas in a worker), or a slower pet beat while tiles show (a visible cost: choppier pets); fewer composited layers and paint chunks per tile; the area in its own WebContents.
  - **The cheap lever, tried:** the pets already ask for a frame only for a change (a pet's sheet is drawn and its styles set only when they change: `pets/pet.ts` `put`, `draw`), and the demo's pets move on every beat: 31 frames a second, each drawing ~272,000 px of them again. No frame of theirs is one for nothing, and Chromium draws any frame for the whole window, so there's no way to serve the beat without a frame for the window per beat. The only cut is a slower beat, which shows: not taken.
  - **Fixes the measurements found:** the "N new ↓" pill moved its text by `translateX(-50%)`, half pixels (now centred by its anchor); the reply box, a reply's table, what it asks (its ask box), a made file's text and the bookmarks list scrolled on see-through grounds (now each on the ground it sits on, opaque: `--pane-ground`, the ask box's tint laid over the view's ground).
- **Step 3's list** (3a's plan, Task 15's notes): the laptop's numbers for Task 22's scenarios, the 4 px drag start and the three over the targets (233 / 247 ms, sash frames 33 ms, ten idle tiles +4.7 points), each with how it's reached and measured. They come into the table above (a laptop column) once the owner says go.
- **The side-by-side check** holds the app to this plan's Differences as well as 3a's. It compares the app with VS Code in the same theme: since Task 23 that is your VS Code's own (Dark+ today), not only Dark Modern.

**The whole release's final review (2026-11-26).** Seven area reviews on the strongest model (the core's host side, the core's chat side, the Electron app, the chat area's pages, the shared pages, Talpy Chat with the stylesheet, Python with tests and docs) found no Critical issue and six Important ones: split sizing not VS Code's `splitSizing: "auto"`; a hidden tile keeping the keyboard; a press that keeps the focus moving the active tile; the reply box's corners and plan tables' grounds in VS Code's own tab (Task 22's CSS); a host's dialog under a still-open command menu; Wayland giving no minimize events. Those and about 70 minors (every deferred item still real) were fixed in one wave run as two parallel halves on disjoint files (`worktree-r3-fixA`: core, app, Python, tests, docs; `worktree-r3-fixB`: pages, the stylesheet, `area.ts`), merged as `165d7392`, re-reviewed per half; the one regression that re-review found and three small items followed in `73929f30`. Splitting `chat/ChatView.tsx` (about 3,500 lines) is left as advice for the next release. Final counts: core 726, VS Code 517, Python 1896 (9 real-time scroll tests run with `TALPY_DEN_REALTIME=1`), app 248 (+5 rpm-only). Every ruling made on the owner's behalf is in `2026-11-26-talpy-den-app-release-3-rulings.md`.

Decisions taken during execution: every one is in `2026-11-26-talpy-den-app-release-3-rulings.md`.

Pre-flight applied: 33 findings (8 blocking), all accepted; see the workspace's preflight.md.

## Global Constraints

**3a's Global Constraints all bind** (its lines 102–185): VS Code's parts and looks, privacy and Electron's lockdown, the shell only adapts, the UI holds no logic, VS Code unchanged on its own, the performance rules, dependencies, names, the four checks, tests never touch the owner's session, the repository rules. What this plan adds or sharpens:

- **Consistency with VS Code 1.147** (the owner's rule for release 3):
  - **The chat area behaves as VS Code's editor grid:** split, sash, drag to an edge or onto a group, maximize, move. **The ⋯ and right-click menus are VS Code's context menu:** its look and its keys.
  - **Read, never remembered.** Words, colours, sizes and behaviour come from the installed VS Code: `/usr/share/code/resources/app/out` (`nls.messages.json` with `nls.keys.json`, aligned by index; `vs/workbench/workbench.desktop.main.js` and `.css`) and `/usr/share/code/resources/app/extensions/theme-defaults/themes/*.json`. Each task names what to read; the value read goes into the code with a comment naming where it came from, as 3a's `theme.css` does.
  - **Where the design asks for what VS Code hasn't,** the spec's words decide, and the task adds its line to this plan's "Differences from VS Code" section (the lines foreseen are there already; a task confirms or rewords its own).
- **A chat is its session id, never its name** (spec, Rename): finding, opening, resuming, queueing for, colouring, starring and tiling a chat go by `chatId || sessionId` (and its host). Two chats may share a name. Tests pin it (Tasks 17b and 19c).
- **Where per-chat state is kept:**
  - colour and Notify me: the backend's `marks.json` in its state folder, beside `keep.json`, reaching every client through the status, as the star does (Task 16 says why it's not the cache);
  - the layout, the view (dashboard, both, area) and each tile's full or card: the app's `app-state.json` (`ui.area`, `ui.viewSizes`), never the core's shared state.
- **Clients:**
  - VS Code gets the menu, the colours and the filter with the same page code;
  - the area, its drag sources and its keys exist only where `shell === "app"`;
  - the old Plasma widget shows no colours and ignores Notify me until release 4 (Q16).
- **Bundles:**
  - `env.ts` is never in Talpy Chat's bundle (3a Task 3's metafile test);
  - `chat/ChatView.tsx` calls `acquireVsCodeApi` nowhere: the chat page's entry calls it once, and the dashboard's tiles get their channel from `area/tiles.ts`.
  - One dashboard bundle (`webview.js`) for both clients. Task 19c reports its size and the dashboard's first paint, before and after.
  - **The app's tests that drive real Electron** are listed once in `app/esbuild.mjs` (`ELECTRON_TESTS = ["smoke.test.ts", "area.test.ts", "budgets.test.ts", "contextMenu.test.ts"]`: Task 17a's context menu page drives it too): they keep `electron` and `playwright-core` external; every other test gets the Electron stub (Task 19b).
- **Performance** (spec, "Fast and smooth"):
  - one beat per page (`pets/beat.ts`), shared by the dashboard and every tile; a tile never calls `beatShown`;
  - a tile or card nobody sees draws nothing and asks for no beat; cards don't animate;
  - nothing moves a tile's text with `transform` or `will-change` (text stays sharp): sashes and drops change the layout, and only the drag label is translated, by whole pixels;
  - every scroll container a tile has keeps an opaque background (as `.pane-list` has, styles.css 3932).
- **Python:** `package/contents/code/talpy_den.py` and `jump.py` change only in Task 16, Python 3.7 compatible. `tools/bench/fake_chats.py` gains `--live` (Task 19c) and `--extra N` (Task 22).
- **Docs:** each task updates the user docs its change touches, as its Files list them (`docs/features.md`, `docs/how-it-works.md`, `docs/usage.md`, `vscode/CHANGELOG.md`'s "Unreleased", `docs/claude-code-updates.md`).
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
  - Never the owner's real `~/.claude*`, `~/.cache/talpy-den`, `~/.local/state/talpy-den`, `~/.config/talpy-den`, session bus or display.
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
   - Pinned by Task 19c: `two tiles: Ctrl+F opens the find bar in the tile with the keyboard only; Alt+Y answers only that tile's chat`, and `a key in the dashboard reaches no tile`.
2. **One chat in a tile and in its own window.**
   - Expected: the draft is shared and the scroll is each one's own. An answer given in one shows in both, sent once. Closing one leaves the other open.
   - Pinned by Task 19c: `a chat opens in a tile beside its window: two panes, one surface each, both told of an answer` (core) and `a tile and its window share the draft but not their scroll` (Playwright).
3. **A chat whose id changes, or two chats with one name.**
   - The cases: Claude moves a background chat to a new id; you give two chats the same name.
   - Expected: its colour, Notify me, star and tile follow its id. The two same-named chats keep their own.
   - Pinned by Task 16: `test_marks_follow_a_moved_chat`; by Task 17b: `two chats with one name keep their own colour, star and menu`; by Task 19c: `two chats with one name get two tiles`.
4. **A tile's chat that ends, is hidden, deleted, or out of reach, and a restart.**
   - Expected:
     - it ends: the tile stays and shows it done;
     - hidden on the dashboard: the tile stays;
     - deleted: the tile says so, with Close;
     - out of reach: the tile shows it as the window does;
     - after a restart, tiles of chats that are gone are dropped.
   - Pinned by Task 21: `a tile of a chat that ends stays and shows it done; one deleted says so with Close`; by Task 20: `the layout comes back after a restart, without the tiles of chats that are gone`.
5. **The core lost and found again with tiles open** (3a's Review Focus 1, now with tiles), the area alone in view.
   - Expected: the tiles stay in the layout, come back with their chats once the session is back, and keep their places and drafts.
   - Pinned by Task 19c: `the core killed mid-session, the view "area": the tiles come back in their places`.

---

## File Structure

```
package/contents/code/
  talpy_den.py                    marks.json (a STATE_FILE): load_marks, change_mark, marked_chats; the status's "marks" (16)
  jump.py                         --mark CHAT_ID [--color C|none] [--notify on|off] [--host H] (16)
core/src/
  shared/types.ts                 CHAT_COLORS, ChatColor, ChatMark, Status.marks (16); chatAct (17b); openPane.tile (19c)
  shared/model.ts                 chatMark, colorName, colorVar (16); canShare…openHint moved in from the page (17b); colorShown (18a)
  shared/chatMenu.ts              ChatAct, ChatMenuFacts, chatMenuFacts, chatMenu (17b; the tile act 19c)
  shared/area.ts                  the area's tree and views (19b), tiles and their messages (19c), drops (20), cards (21)
  shared/pane.ts                  PaneChat.menu, PaneMessage chatAct (17b); draftChanged (19c)
  shared/app.ts                   appArea, both ways (19b)
  chatActs.ts                     runChatAct: what each act of the menu does (17b)
  chatPanes.ts                    rename, offersOf (17b); a pane per place, window or tile (19c)
  actions.ts                      mark (16), moveAccount (17b)
  dashboardPages.ts               chatAct, queueContinueOf (17b); openPane.tile (19c)
  transitions.ts, away.ts, dashboard.ts   Notify me: quiet chats notify nothing (16)
  windowView.ts, ports.ts, session.ts     the tray's chats; the openChat call (18b); ChatPage.tile (19c)
  app/areaState.ts                AreaKeeper: ui.area and ui.viewSizes in app-state.json; viewSize (19b)
  app/followTheme.ts              which VS Code theme the app's colours follow, live (23)
  app/appHost.ts, app/commands.ts the area kept and told; Switch Dashboard and Chat Area (19b)
vscode/webview/
  chat.tsx                        the chat page's entry (19a)
  chat/ChatView.tsx               Talpy Chat, git-moved from chat.tsx, one instance per channel (19a)
  chat/scope.ts                   ChatChannel, the view with the keyboard, the find marks of every view (19a)
  area/areaStore.ts               the layout as the page has it; the newest state, never held (19b)
  area/ChatArea.tsx               the area: empty (19b), tiles (19c), drops and sashes (20)
  area/tiles.ts, area/drag.ts, area/Frame.tsx   the tiles' channel (19c), drag sources (20), the frame (21)
  components/ContextMenu.tsx      VS Code's context menu, drawn; AppToolbar onto it (17a)
  components/ChatMenu.tsx         the ⋯ button, the right-click, the menu's items (17b)
  components/SessionRow.tsx, RecentLine.tsx, Header.tsx, FocusView.tsx   the one state button and ⋯ (17b); colours, the filter (18a)
  util/menuKeys.ts                VS Code's menu keys, pure (17a)
  theme.css                       terminal colours (17b); the sash (19b); the drop overlay (20); every built-in theme's palette, generated (23)
  styles.css                      the menu (17a); .chat-view and container units (19a); the views (19b); the area (19c–21)
app/
  esbuild.mjs                     ELECTRON_TESTS (19b); --themes (23)
  build/themes.ts, build/vscodeTheme.ts   the palettes' generator, and VS Code's theme reader git-moved from test/support (23)
  src/main/windows.ts, src/preload/preload.ts   the theme's key and VS Code's body classes, switched live (23)
  src/main/tiles.ts               AppTiles: tiles' PaneSurfaces in the dashboard's page (19c)
  src/main/dashboard.ts           setView (19b); tileRoute (19c)
  src/main/chats.ts               tiles routed, the draft shared (19c)
  src/main/tray.ts, build/trayIcons.mjs   the tray's chats, their dots (18b)
  test/area.test.ts               Playwright: the area (19b–22); test/budgets.test.ts (22); test/tiles.test.ts (19c)
  test/support/world.ts           live made-up chats (19c), extra chats (22)
tools/bench/fake_chats.py         --live (19c), --extra N (22)
```

---

### Task 16: A chat's colour and Notify me, kept with its star

**Model:** mechanical (Python and the action); judgment for Step 5 (notifications).

**Files:**
- Modify:
  - `package/contents/code/talpy_den.py`:
    - `"marks.json"` joins `STATE_FILES` (11254), so it lives in `state_dir(cache_root)` as `keep.json` does;
    - `MARK_COLORS`, `KEEP`, `load_marks`, `change_mark` and `marked_chats`, next to the stars (11346–11390);
    - `"marks": []` in the empty status (12573), filled where `result["keep"]` is (13811);
    - `follow_host_moves` (5496) reads `load_marks` itself and moves a host's marks as it moves its stars. `remote.py` is unchanged.
  - `package/contents/code/jump.py`: `--mark` in the usage (3222), its parsing (3324) and its action (3546).
  - `core/src/shared/types.ts`, `core/src/shared/model.ts`, `core/src/shared/demo.ts` (two demo chats coloured, one quiet).
  - `core/src/actions.ts` (`mark`).
  - `core/src/transitions.ts` (`quiet` in `track`, `limitResets` 250–279 and `overlaps` 284–309), `core/src/away.ts` (`Finished.quiet` skipped in `note`; `back` and `digestOf` take `quiet`).
  - `core/src/dashboard.ts`:
    - 636 and 791: `quiet` beside `kept`;
    - 1069 (`cameBack`): `quiet` passed to `back`;
    - `startQueued` (899–944): its info and warning messages skipped for a task whose chat is quiet; its errors still show.
  - `docs/how-it-works.md`: `marks.json` beside `keep.json` (34).
- Test:
  - `tests/test_talpy_den.py`, `tests/test_jump.py`;
  - `core/test/model.test.ts`, `core/test/transitions.test.ts`, `core/test/actions.core.test.ts`, `core/test/dashboard.core.test.ts`;
  - `vscode/test/away.test.ts`.

**Interfaces:**
- Consumes: `td.state_dir`, `td.valid_id`, `HOST_IDENT`, `moved_chat`, `write_json_atomic`, `private_dir` (as `change_keep`); `Actions.report`, `Backend.action`, `Dashboard.refresh`; `TransitionTracker.track`, `NotifyOptions`; `AwayTracker`.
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
  // core/src/shared/model.ts
  export function chatMark(status: Pick<Status, "marks"> | null | undefined, chatId: string, host?: string): { color: ChatColor | null; notify: boolean };
  export function colorName(c: ChatColor): string;  // "Red": VS Code's word (nls key red, vs/workbench/contrib/sessions/browser/views/sessionGroupAppearancePicker)
  export function colorVar(c: ChatColor): string;   // "var(--vscode-terminal-ansiRed)"
  // core/src/actions.ts
  mark(chat: ChatRef, change: { color?: ChatColor | null; notify?: boolean }): Promise<void>;
    // jump.py --mark with only what's given; then this computer's status refreshed (dash.refresh(true)) whatever the
    // chat's host, since marks are in this computer's status
  // core/src/transitions.ts
  // NotifyOptions gains: quiet?: (chatId: string) => boolean; // Notify me is off for it
  // Finished gains: quiet?: true;                              // its turn ended, quiet: the away digest leaves it out
  // core/src/away.ts
  export function digestOf(away: number, happened: Happened[], resets: string[], groups: Group[], now: number,
                           quiet?: (chatId: string, host?: string) => boolean): Digest | null;
  // AwayTracker: back(now: number, lastUse: number, groups: Group[], minMs: number, quiet?: (chatId: string, host?: string) => boolean): Digest | null
  ```
  ```python
  # talpy_den.py
  MARK_COLORS = ("black", "red", "green", "yellow", "blue", "magenta", "cyan", "white")
  KEEP = object()  # (change_mark: leave this part as it is)
  def load_marks(cache_root): ...   # {"chats": [{"id", "host", "color"?, "notify"?}]}: valid entries only
  def change_mark(cache_root, chat_id, host="", color=KEEP, notify=KEEP): ...  # under marks.lock in state_dir; an entry with no colour and notify on is removed
  def marked_chats(cache_root, moves=None): ...  # [{"chat", "host", "color"?, "notify"?}]: this computer's under moved_chat(id, moves)
  ```
  `jump.py --mark CHAT_ID [--color COLOR|none] [--notify on|off] [--host HOST]`: `{"ok": true, "message": ""}`, or not ok with why (not a chat, not a colour, not a host, nothing to change).
- There is no page message for marks in this task: Task 17b's `chatAct` is the pages' only way to `Actions.mark`.
- **The decisions:**
  - **Kept as the star and keep going are:** a file of the backend's, written under a lock, read into the status. Every client of the core (VS Code in-process or connected, and the app) shows the same marks, and the old widget's status carries them for release 4.
  - **In the state folder, not the cache:** `talpy_den.py` keeps "what Talpy Den acts on" out of `~/.cache` (11248–11254), because other programs are sometimes given `~/.cache`. Notify me changes what Talpy Den does: a program given the cache must not be able to silence a chat's notifications. Stars stay where they are.
  - **Notify me off never notifies** (spec: "waiting, done, limits, whatever the global rules say"):
    - no waiting, done or stopped notice for the chat, and no sound;
    - an account's reset names only the freed chats that aren't quiet, and none comes when all of them are quiet;
    - an overlap notifies unless both of its chats are quiet;
    - `startQueued`'s info and warning for the chat's task (a reply sent at its turn's end, a go-on that waits, a limit's go-on) say nothing; its errors still show;
    - the away digest leaves it out, finished or waiting.
  - **What still happens for a quiet chat:** its pet reacts, it counts in the badge, and its `finished` entry stays for "the chat that needs you", marked `quiet`.

- [ ] **Step 1: Write the failing Python tests.**
  - `test_talpy_den.py`:
    - `test_mark_round_trip`:
      - `change_mark(root, ID, color="red")`, then `notify=False`: `load_marks(root)["chats"]` is `[{"id": ID, "host": "", "color": "red", "notify": False}]`;
      - then `color=None, notify=True`: `load_marks(root)["chats"]` is `[]`, and the file holds `{"chats": []}`.
    - `test_marks_kept_with_the_state_files`: the file is `state_dir(root) / "marks.json"`, and nothing named `marks.json` is in the cache folder.
    - `test_marks_refuse_what_isnt_one`: a colour not in `MARK_COLORS`, a bad id and a bad host each raise `ValueError`, and the file is unchanged.
    - `test_marks_follow_a_moved_chat`:
      - with `moves {ID: NEW}`, `marked_chats` lists `NEW`;
      - a host's entry is moved by `follow_host_moves(root, "box", {ID: NEW}, stars, kept)`, with marks read inside.
    - `test_status_lists_marks`: this computer's status has `"marks"`, an SSH host's has none.
  - `test_jump.py`:
    - `test_mark_flags`: `--mark ID --color blue --host box`, then `--notify off`, read back with `load_marks`;
    - `test_mark_needs_a_change`: `--mark ID` alone is not ok.
- [ ] **Step 2: Write the failing core and VS Code tests.**
  - `model.test.ts`: `chatMark: a host's chat is looked up with its host; none means no colour and Notify me on`.
  - `transitions.test.ts`:
    - `a quiet chat gives no notice and no sound, waiting, done or stopped; its finished entry says quiet`;
    - `a reset names only chats that aren't quiet, and none comes when all are`;
    - `an overlap notifies unless both chats are quiet`.
  - `away.test.ts`:
    - `the away digest leaves a quiet chat out, finished or waiting`;
    - `back passes quiet to the digest`.
  - `actions.core.test.ts`: `mark: jump.py --mark with the chat's id, its host, and only what changed; this computer's status refreshed`. The args for `{color: null}` on host `box`: `["--mark", ID, "--color", "none", "--host", "box"]`.
  - `dashboard.core.test.ts`:
    - `a chat with Notify me off notifies nothing; the badge still counts it`;
    - `a quiet chat's go-on starts without a notification`.
- [ ] **Step 3: Run** `iso python3 -m unittest tests.test_talpy_den tests.test_jump`, `iso bash -c 'cd core && npm test'` and `iso bash -c 'cd vscode && npm test'`. Expected: the new tests fail.
- [ ] **Step 4: Implement the backend and the action:** the Python functions and flag, the types, `chatMark`/`colorName`/`colorVar`, `Actions.mark`, the demo's marks.
- [ ] **Step 5: Implement Notify me in notifications:**
  - `quiet` is read from `chatMark(status, id, host).notify === false`, passed where `kept` is (`dashboard.ts` 636 and 791) and to `back` (1069);
  - `track`, `limitResets` and `overlaps` follow the decisions above;
  - `AwayTracker.note` skips `quiet`, and `back` hands `quiet` to `digestOf`;
  - `startQueued` skips the quiet chat's info and warning.
- [ ] **Step 6: Docs:** `docs/how-it-works.md` names `marks.json` beside `keep.json`: what it holds, who writes it (`jump.py --mark`).
- [ ] **Step 7: Run** the four checks. Expected: green.
- [ ] **Step 8: Commit:** "A chat's colour and Notify me, kept with its star; a chat with Notify me off notifies nothing".

### Task 17a: VS Code's context menu, drawn

**Model:** mechanical. No behaviour changes: the toolbar's … menu becomes the shared `ContextMenu`, which Task 17b's chat menu uses.

**Files:**
- Create: `vscode/webview/components/ContextMenu.tsx`, `vscode/webview/util/menuKeys.ts`, `vscode/test/menuKeys.test.ts`.
- Modify: `vscode/webview/components/AppToolbar.tsx` (its menu drawn by `ContextMenu`), `vscode/webview/styles.css` (the menu's rules, VS Code's).

**Interfaces:**
- Consumes: `holdKeys` (`util/popupKeys.ts`); AppToolbar's menu (3a Task 12).
- Produces:
  ```ts
  // vscode/webview/components/ContextMenu.tsx
  export interface MenuEntry { id: string; label: string; key?: string; checked?: boolean; keepOpen?: boolean; disabled?: boolean; title?: string; run(): void }
  export interface MenuPalette { palette: { id: string; label: string; color: string | null; checked: boolean; run(): void }[] }
  export type MenuAt = { x: number; y: number } | { under: HTMLElement };   // at the pointer; or under its button, its end at the button's
  export function ContextMenu(p: { label: string; groups: (MenuEntry | MenuPalette)[][]; at: MenuAt; onClose(): void }): JSX.Element;
  // vscode/webview/util/menuKeys.ts (pure)
  export function menuStep(count: number, at: number, key: string): number | "close" | "run" | null;   // ↑ ↓ Home End; Enter/Space run; Escape/Tab close
  export function paletteStep(count: number, at: number, key: string): number | null;               // ← → along a palette row, wrapping; Home End
  ```
- **What it is:** AppToolbar's … menu (3a Task 12), factored out.
  - **Its look:** VS Code's context menu. The item height, paddings, check (`codicon-menu-selection`), separator and keybinding label come from `.monaco-menu` in `workbench.desktop.main.css`. The colours are `menu.background`, `menu.foreground`, `menu.selectionBackground`, `menu.selectionForeground`, `menu.separatorBackground` and `menu.border`, which `theme.css` has already (132–137, 242–247).
  - **Its keys:** VS Code's menu keys (the ActionBar in the bundle). It holds its keys through `holdKeys`, and gives the focus back where it was.
  - **A press elsewhere closes it.**
  - **Where it opens:** inside the page, as the toolbar's menu is placed today.
  - **The classes stay:** `ContextMenu` keeps the `toolbar-menu`, `toolbar-menu-label`, `toolbar-menu-keybinding` and `[role=separator]` classes beside VS Code's (`monaco-menu`, `action-item`, `keybinding`), so 3a's smoke test (`smoke.test.ts:374–397`) passes untouched.
  - **Two kinds of row** (none drawn by a caller yet; 17b's chat menu draws both):
    - a `MenuEntry` with `checked` draws VS Code's check, and with `keepOpen` it runs without closing the menu;
    - a `MenuPalette` row draws a VS Code `circle-filled` per swatch, in its colour, its label as its tooltip and accessible name, with the checked one marked.

- [ ] **Step 1: Write the failing tests.** `menuKeys.test.ts`:
  - `↑ ↓ wrap, Home and End go to the ends, Enter and Space run, Escape and Tab close`;
  - `← → move along a palette row and wrap`.
- [ ] **Step 2: Run** `iso bash -c 'cd vscode && npm test'`. Expected: fail.
- [ ] **Step 3: Read VS Code** (the `.monaco-menu` CSS and the menu's keys) and write each value with its source.
- [ ] **Step 4: Implement**, AppToolbar moved onto `ContextMenu`.
- [ ] **Step 5: Run** the four checks. Expected: green, 3a's toolbar smoke test untouched.
- [ ] **Step 6: Commit:** "VS Code's context menu, drawn once for the pages: the toolbar's … menu on it".

### Task 17b: The chat menu

**Model:** judgment.

**Files:**
- Create:
  - `core/src/shared/chatMenu.ts`, `core/src/chatActs.ts`, `vscode/webview/components/ChatMenu.tsx`;
  - `core/test/chatMenu.test.ts`, `core/test/chatActs.test.ts`.
- Move, by cut and paste with re-exports so the page's imports stay: `canShare`, `canRemove`, `canHide`, `canStop`, `isBackground`, `openHint`, `shareTitle` from `vscode/webview/util/chat.ts` (56–114) into `core/src/shared/model.ts`; `util/chat.ts` re-exports them.
- Modify:
  - `vscode/test/words.test.ts`: the three `util/chat.ts` phrases move under `core/src/shared/model.ts` in `ALLOWED`;
  - `core/src/shared/types.ts` (WebviewMessage `chatAct`), `core/src/shared/pane.ts` (PaneMessage `chatAct`, `PaneChat.menu`);
  - `core/src/dashboardPages.ts`:
    - the `chatAct` case;
    - the `queueContinue` case's reckoning (457–475) factored into `queueContinueOf`, which DashboardPages and the pane's acts both call;
  - `core/src/chatPanes.ts`:
    - `offersOf`, factored out of `Pane`'s `complete` (1315–1325), which `Pane` and `rename` both call;
    - `rename`;
    - `Pane.pushChat` fills `menu`;
    - the pane's `chatAct`;
  - `core/src/actions.ts` (`moveAccount`);
  - `vscode/webview/components/SessionRow.tsx`, `RecentLine.tsx` (`where`, the one state button, ⋯, the right-click), `vscode/webview/chat.tsx` (the header's ⋯), `vscode/webview/util/icons.tsx` and `util/dialogs.ts` `CODICONS` (`circle-filled`), `styles.css`;
  - `vscode/webview/theme.css`: `--vscode-terminal-ansi{Black,Red,Green,Yellow,Blue,Magenta,Cyan,White}`, light and dark, each with its source, so the app's swatches have their colours (VS Code gives its own). Task 23 later generates every built-in theme's palette from one list of ids, these included, so a chat's colour follows the theme the app follows;
  - `app/test/theme.test.ts`, `app/test/smoke.test.ts`;
  - docs:
    - `docs/features.md`: the ⋯ menu and the row's one button;
    - `vscode/CHANGELOG.md` "Unreleased": the chat menu, Rename, Move to another account, Notify me;
    - `docs/claude-code-updates.md`: a reliance item in the file's four parts (Used in / Check / Breaks / Test). It covers `/rename <name>` as a command that runs "here" (`commands.py:66`). The "Chat names" item (1415–1424) already covers the `custom-title` line it writes.

**Interfaces:**
- Consumes:
  - from Task 16: `chatMark`, `colorName`, `colorVar`, `CHAT_COLORS`, `Actions.mark`;
  - from Task 17a: `ContextMenu`, `MenuEntry`, `MenuPalette`, `MenuAt`;
  - from `model.ts`: `chatRefOf`, `recentRef`, `shareAccounts`, `machineStatus`, `keptChat`, `goOnAt`, `queuedChat`, `handoverTarget`, `canEndChat`, `hasTurn`, `startText`, `remoteSwitchCan`, `remoteSwitchTitle`;
  - from `pane.ts`: `commandRun`, `commandHint`;
  - `ChatPanes.send(chat, text, how, afterTurn)`, `Actions.queueContinue(chat, at, account, keep)`, `Dashboard.moreRecentChat(host, key)`, `ClientKind` (`protocol/hello.ts`).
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
    remote: "on" | "off" | null; remoteCan: boolean;    // remoteCan false: shown disabled, remoteSwitchTitle's why as its title
    stop: string | null;                                // its label (the row's words), null: none
    working: boolean; hide: boolean; remove: boolean;   // remove: Delete this chat… (the row's DeleteAsk)
  }
  export type ChatMenuView = Pick<ViewState, "status" | "hosts" | "settings" | "claudeCode" | "now">;
  export function chatMenuFacts(row: { session: Session } | { recent: RecentChat }, group: Group, host: string | undefined, view: ChatMenuView): ChatMenuFacts;
  export function bareMenuFacts(ref: ChatRef, status: Status | null): ChatMenuFacts;  // a chat no list shows: colour, star, Notify me, open
  export interface ChatMenuItem { id: ChatAct["act"] | "delete"; label: string; title?: string; toggle?: boolean; on?: boolean; disabled?: boolean; act?: ChatAct }
  export function chatMenu(f: ChatMenuFacts, where: ChatMenuWhere, client: ClientKind): ChatMenuItem[][]; // its groups, in order; the palette is CHAT_COLORS (group 0)
  // core/src/shared/types.ts, WebviewMessage gains:
  | { type: "chatAct"; chat: ChatRef; act: ChatAct }
  // core/src/shared/pane.ts: PaneMessage gains { type: "chatAct"; act: ChatAct }; PaneChat gains menu: ChatMenuFacts
  // core/src/dashboardPages.ts
  export function queueContinueOf(state: ViewState, chat: ChatRef,
    more: (host: string | undefined, key: string) => { chat: RecentChat; groupId: string } | null): { at: number; account: string } | null;
    // DashboardPages and the pane's acts pass dash.moreRecentChat; null keeps today's error line
  // core/src/chatActs.ts
  export interface ChatActDeps { actions: Actions; panes: ChatPanes | undefined; dash: Dashboard; queueContinue(chat: ChatRef, keep: boolean): void }
  export function runChatAct(o: ChatActDeps, chat: ChatRef, act: ChatAct): Promise<void>;
  // core/src/actions.ts
  moveAccount(chat: ChatRef): Promise<void>;   // a pick of the machine's other accounts, then handOver to the one picked
  // core/src/chatPanes.ts
  offersOf(chat: ChatRef): Promise<Offers | null>; // pane.py --complete, as Talpy Chat reads it (null: couldn't be read)
  rename(chat: ChatRef): Promise<void>;            // the name asked, then /rename <name> by the chat's route, once its turn is over
  // vscode/webview/components/ChatMenu.tsx
  export function ChatMenuButton(p: { facts: ChatMenuFacts; where: ChatMenuWhere; post(act: ChatAct): void; onDelete?(): void }): JSX.Element | null;
  export function openChatMenuAt(at: MenuAt, p: Parameters<typeof ChatMenuButton>[0]): void;  // the right-click's and Shift+F10's
  // SessionRow and RecentLine gain where?: "row" | "card" (default "row"), passed to their menu
  ```
- **The items, in order** (`chatMenu`; a line between groups; a group with nothing in it isn't drawn):
  | group | label | shown | act |
  |---|---|---|---|
  | 0 | the palette: Black … White, then "Reset to default" | not `fresh` | `color` (Q11) |
  | 1 | "Star" ✓ | not `fresh` | `star` (toggle) |
  | 1 | "Keep going after limits" ✓ | `keep !== "none"` | `keepGoing` (toggle: on at a limit queues the go-on with keep, as the row's Keep going) |
  | 1 | "Notify me for this chat" ✓ | not `fresh` | `notify` (toggle) |
  | 2 | "Open in its own window" (app) / "Open in Talpy Chat" (VS Code) | not `fresh`, and `where !== "header"` | `window` |
  | 2 | `place` (openHint's words, e.g. "Switch to the terminal running this chat") | not `fresh` | `place` |
  | 3 | "Go on at {startText(goOnAt)}" | `goOnAt` | `goOn` |
  | 3 | "Rename…", "Share…", "Move to another account…", "Move to a Claude Code panel…" | `rename`, `share`, `moveAccount`, `moveToClaudeCode` | as named |
  | 3 | "Turn on Remote Control" / "Turn off Remote Control" | `remote`; disabled while not `remoteCan` | `remoteControl` |
  | 4 | `stop` (the row's words: "Interrupt or stop this chat…", "Stop this chat…", "…background chat…") | `stop` | `stop` |
  | 4 | "Hide this chat" | `hide` | `hide` |
  | 4 | "Delete this chat…" | `remove`, and `where` is `row` or `card` | the row's `askDelete`, page-side |
  - `rename`: a chat with an id, not fresh, not a background job without a chat.
  - `moveAccount`: a chat id; no process, or one that's idle, not in a Claude Code panel, and whose session is the chat's own (`handoverTarget`'s rule without the limit); two accounts or more on its machine.
  - `share`: `canShare`. The rest as the row's buttons decide today.
  - Each item's `title` is the row button's tooltip it replaces, where there was one.
- **The row** (`SessionRow`): its `row-actions` keep only the button its state calls for, then the ⋯.
  - **While it works:** the Stop button, as today.
  - **At a limit with nothing queued:** the "Keep going" text button, as today in its handover line.
  - **The handover line keeps what shows its state:** "Goes on at …", "Waits to go on" and the "Keeps going" tag. Its "Continue on …" button becomes the menu's "Move to another account…", and its "Go on at …" button becomes the menu's "Go on at …".
  - **`RecentLine`:** its hover buttons move into its ⋯ the same way (Reopen, Star, Continue on another account…, Delete). Its go-on and Keep going buttons follow the row's rule.
  - The ★ next to a starred name stays, as a mark.
- **Opening the menu:**
  - From the ⋯: under the button, its end at the button's.
  - On a right-click anywhere on a row: at the pointer. But not in a text field, nor over a selection: those keep the page's own menu.
  - Shift+F10 or the ContextMenu key on a focused row: at the row.
  - In Talpy Chat's header: a ⋯ after its buttons (`chat.menu`, `where: "header"`).
- **Toggles switch in place:** the menu stays open, and the ✓ flips at once. The row follows when the status comes. A toggle flips back only when its action failed, and the dashboard's error line says why (the action's own report). It never flips back on time alone.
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
    - then `commandRun("/rename " + name, await panes.offersOf(chat), chat)`:
      - `here`: `send(chat, text, "auto", true)`, after the turn, by its route;
      - `terminal`: as Talpy Chat sends such a command (`commandHint`'s words);
      - `off` or none: an error message with its `why` (else "This chat can't take /rename where it runs"), and nothing sent.
    - Talpy Den writes no name of its own.

- [ ] **Step 1: Write the failing tests.**
  - `chatMenu.test.ts`:
    - `a working chat: Stop and Keep going after limits in the menu`;
    - `at a limit with nothing queued: Go on at …, and Keep going after limits off`;
    - `a finished chat with two accounts: Share… and Move to another account…`;
    - `Move to another account isn't offered for a waiting chat, nor one in a Claude Code panel`;
    - `Remote Control is shown disabled with why while it can't switch`;
    - `VS Code: Open in Talpy Chat in place of Open in its own window`;
    - `the header's menu has no Open in its own window; only the row's and the card's have Delete this chat…`;
    - `every action the row had is in its menu` (the ids of the old row's buttons, listed in the test, each found);
    - `a fresh chat's menu is empty`;
    - `two chats with one name keep their own colour, star and menu` (by `ref`, ids differing).
  - `chatActs.test.ts` (FakeHost, a recording `Actions` and backend):
    - `each act runs its action once, with the chat's id and host`;
    - `color and notify are one jump.py --mark each`;
    - `rename asks the name, then /rename goes after the turn; a route that can't take it says why and sends nothing`;
    - `move to another account picks among the machine's other accounts, then hands over to the one picked`;
    - `a renamed chat (its name changed in the state) opens, resumes, queues and stars by its id, as before` (the spec's "a name is for display only, checked by a test").
  - `dashboardPages.core.test.ts`:
    - `chatAct is taken only for a chat the dashboard knows`;
    - 321–331's go-on test passes unchanged through `queueContinueOf`.
  - `chatPanes.core.test.ts`:
    - `a pane's chatAct runs for its own chat`;
    - `PaneChat carries its row's menu facts, bare where no list shows it`;
    - `rename and the pane's completions read the commands the same way`.
  - `theme.test.ts`: `theme.css has VS Code's eight terminal colours a chat can have, light and dark, as VS Code registers them`.
  - `smoke.test.ts`:
    - `the ⋯ on a row opens the chat menu; Star switches in place and the menu stays open`;
    - `a right-click on a row opens it at the pointer; Shift+F10 on its name opens it at the row; Escape gives the keyboard back`;
    - `the row keeps only Stop while the chat works`;
    - `a chat window's header has the same menu`.
- [ ] **Step 2: Run** core's, VS Code's and the app's suites under `iso`. Expected: the new tests fail.
- [ ] **Step 3: Read VS Code:** the eight colours from the registry `HSi` in the workbench bundle (`terminal.ansi<Name>: {defaults: {light, dark}}`), and any override in `dark_modern.json`/`light_modern.json` and what they include (none at 1.147). Write them into `theme.css` with their sources.
- [ ] **Step 4: Implement:**
  - the moves into `model.ts`, with `words.test.ts`'s entries;
  - then the shared menu, the acts, `offersOf` and `rename`;
  - then the component, the rows and the header.
- [ ] **Step 5: Docs** as listed.
- [ ] **Step 6: Run** the four checks. Expected: green.
- [ ] **Step 7: Differences:** confirm Task 17b's lines in "Differences from VS Code" below.
- [ ] **Step 8: Commit:** "A ⋯ menu per chat, and a right-click on its row: its colour, Star, Keep going and Notify me in place, Rename, Share, Move to another account; the row keeps one button".

### Task 18a: The colours on the pages, and the filter

**Model:** judgment.

**Files:**
- Modify:
  - `vscode/webview/components/SessionRow.tsx`, `RecentLine.tsx`, `FocusView.tsx` (the stripe and the dot);
  - `GroupSection.tsx`, `HostSection.tsx` (the filter on their lists), `Header.tsx` (the filter's button);
  - `vscode/webview/chat.tsx` (the header's dot), `vscode/webview/util/ui.ts` (`colors` kept);
  - `vscode/webview/util/icons.tsx` and `util/dialogs.ts` `CODICONS` (`filter-filled`; `filter` is there), `styles.css`;
  - `core/src/shared/model.ts` (`colorShown`);
  - docs: `docs/features.md` and `vscode/CHANGELOG.md` "Unreleased": a chat's colour and the colour filter.
- Test: `core/test/model.test.ts`, `app/test/smoke.test.ts`.

**Interfaces:**
- Consumes: `chatMark`, `colorVar`, `colorName`, `CHAT_COLORS` (Task 16); `ContextMenu` (Task 17a); the terminal colours in `theme.css` (Task 17b).
- Produces:
  ```ts
  // core/src/shared/model.ts
  export function colorShown(status: Pick<Status, "marks"> | null | undefined, chatId: string, host: string | undefined,
                             filter: readonly ChatColor[]): boolean;   // an empty filter shows every chat
  // vscode/webview/util/ui.ts: UiState gains colors: ChatColor[]; export function setColorFilter(colors: ChatColor[]): void
  ```
- **On each surface:**
  - **The row** (`SessionRow`, `RecentLine`, FocusView's line):
    - the colour as a 3 px stripe on the row's very left edge (`box-shadow: inset 3px 0 0 colorVar`), left of the pet bar, which stays;
    - a dot by the name: VS Code's `circle-filled`, 8 px, `colorVar`, after the name and before the ★, titled `{colorName}: the colour you gave this chat`.
  - **Talpy Chat's header:** the same dot after `.pane-name`. In the app, the system draws the window's frame, so this header is "the window header".
  - **The tray:** Task 18b. **The tile's frame:** Task 21.
- **The filter** (spec: "only my red chats"):
  - **The button:** VS Code's `filter` codicon in the Chats tab's header, beside Focus, titled "Filter by Color". It's VS Code's `filter-filled` while a filter is on, pressed. VS Code's view filter button is "More Filters..." beside a text box: listed in Differences.
  - **Its menu** (`ContextMenu`): the eight colours as check items (`colorName`, more than one at once), a line, then "Clear Filters" (VS Code's words, `markers/browser/markersView`), disabled with none.
  - **The lists:** a session row, a recent or starred line and a Focus line show only when `colorShown`. An account or host section with none left shows one line, "No {names} chats here"; the account's usage bar stays.
  - Kept in the page's saved state (`ui.colors`), as Focus is.
  - VS Code's view has the same.
- **Read from VS Code:** the filter's words and icons: `codicon-filter`/`filter-filled` in the bundle, "Clear Filters" and "More Filters..." in nls.

- [ ] **Step 1: Write the failing tests.**
  - `model.test.ts`: `colorShown: an empty filter shows all; red shows only red chats, a host's too`.
  - `smoke.test.ts`:
    - `a coloured chat shows its stripe and dot on its row, and its dot in its window's header`;
    - `the colour filter shows only red chats, and Clear Filters shows them all`.
- [ ] **Step 2: Run** core's and the app's suites under `iso`. Expected: the new tests fail.
- [ ] **Step 3: Read VS Code** as above.
- [ ] **Step 4: Implement**, with the docs.
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Differences:** confirm Task 18a's line.
- [ ] **Step 7: Commit:** "A chat's colour on its row and in Talpy Chat's header; the dashboard filtered by colour".

### Task 18b: The tray's chats and their dots

**Model:** mechanical (the icons); judgment for the menu's list.

**Files:**
- Modify:
  - `core/src/windowView.ts` and `core/src/ports.ts` (`WindowView.chats`), `core/src/session.ts` (`openChat`), `core/src/platform/linux/trayWatch.ts` (`trayMenuIcons`);
  - `app/src/main/tray.ts` (the chats; the menu made again when they change), `app/build/trayIcons.mjs` (the dots).
- Test: `core/test/windowView.core.test.ts`, `core/test/trayWatch.test.ts`, `core/test/session.core.test.ts`, `app/test/tray.test.ts`.

**Interfaces:**
- Consumes: `chatMark`, `CHAT_COLORS` (Task 16); the terminal colours in `theme.css` (Task 17b); `WindowView`, `AppTray`'s `setMenu`/`menuTemplate` (`tray.ts:181–200`); `DashboardPages`' "open" case.
- Produces:
  ```ts
  // core/src/ports.ts
  export interface TrayChat { ref: ChatRef; name: string; state: "waiting" | "working"; color: ChatColor | null }
  // WindowView gains: chats: TrayChat[];  // the tray's chats: those that need you, then those at work, ten at most
  // core/src/windowView.ts
  export function trayChats(state: ViewState, max?: number): TrayChat[];   // max 10
  // core/src/session.ts: SessionCall gains { call: "openChat"; chat: ChatRef } // as a click on its row's name (DashboardPages "open")
  // core/src/platform/linux/trayWatch.ts
  export function trayMenuIcons(env: Readonly<NodeJS.ProcessEnv>): boolean; // the panel draws a menu item's icon: KDE Plasma
  ```
- **The menu** (Q14): a section after "Go to the Chat That Needs You".
  - **Its items:** one per `trayChat`: `{name}`, then " — waiting" or " — working", as the summary's words. A click runs `{ call: "openChat", chat: ref }`.
  - **The colour:** where `trayMenuIcons(env)`, an icon `dot-<color>-<light|dark>.png` (and `-2x`) from `build/tray/`. Elsewhere, "● " before the name. No colour: no icon and no glyph.
  - **Made again:** when `needsYou` changes, or the chats do (their ids, names, states or colours). Today's cache key is `needsYou` alone.
- **The icons:** `trayIcons.mjs` draws a filled circle per colour: Dark Modern's value for `-dark`, Light Modern's for `-light`, as `theme.css` has them (Task 17b). They sit in the desktop's panel, so they follow the desktop's dark or light, never VS Code's theme (Task 23 keeps it so).

- [ ] **Step 1: Write the failing tests.**
  - `windowView.core.test.ts`: `the tray's chats: the ones that need you, then those at work, ten at most, each with its colour`.
  - `trayWatch.test.ts`: `trayMenuIcons: KDE draws them, GNOME and others don't` (`XDG_CURRENT_DESKTOP` `KDE`, `GNOME`, `ubuntu:GNOME`, unset).
  - `session.core.test.ts`: `openChat opens the chat as a click on its row`.
  - `tray.test.ts`:
    - `a coloured chat in the tray menu has its dot icon on KDE, and ● before its name elsewhere`;
    - `a chat item opens its chat`;
    - `the menu is made again when a chat's name, state or colour changes`;
    - `every colour has its dot icons, light and dark, and their 2x`.
- [ ] **Step 2: Run** core's and the app's suites under `iso`. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the four checks. Expected: green.
- [ ] **Step 5: Differences:** confirm Task 18b's line.
- [ ] **Step 6: Commit:** "The tray lists the chats that need you and those at work, each with its colour".

### Task 19a: Talpy Chat as a component

**Model:** judgment (the strongest). No visible change: VS Code's Talpy Chat and the app's chat windows are as before, and their tests pass untouched.

**Files:**
- Move: `vscode/webview/chat.tsx` → `vscode/webview/chat/ChatView.tsx` (`git mv`, committed alone first: Step 1); a new `vscode/webview/chat.tsx` is the page's entry.
- Create: `vscode/webview/chat/scope.ts`, `vscode/test/chatScope.test.ts`.
- Modify:
  - `vscode/webview/components/SidePanel.tsx` (80: `resize`) and `components/BookmarkList.tsx` (50, 57, 64: the window's size), onto the scope;
  - `vscode/webview/styles.css` (`.chat-view`, container units);
  - `vscode/test/dialogs.test.ts` (the bundle rules).

**Interfaces:**
- Consumes: `beatShown`, `nextBeat`, `cancelBeat` (`pets/beat.ts`); `FieldHold`; `holdKeys`; Task 17b's header ⋯ and Task 18a's dot (they move with the file).
- Produces:
  ```ts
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
  ```
- **The component** (the page made re-entrant). Everything that was the page's becomes the view's:
  - **Module state:** `api`, `post`, `config`, `fields` (`FieldHold`) and `APP_BINDINGS` (48–61) become props and instance state.
  - **Window listeners** (798, 1042–1044, 1356–1362, 2372–2373, 2498, 2520, 3288) become the channel and the scope:
    - a tile listens on `focusin`/`focusout` of its root;
    - a key acts only when `scope.isActive()`.
  - **Window sizes:** `window.innerWidth` and `innerHeight` (117, 756–813, 1452, 2031, and `SidePanel`'s and `BookmarkList`'s) become `scope.width()`, `point()` and the root's rect.
  - **Find:** its highlights (401–409) go through `setFindMarks`, one highlight for every view's marks, so each tile can have its find bar open.
  - **The beat:** `beatShown` is called only by `place: "page"`; a tile's `visible` sets its own `shown`.
  - **The entry:** `chat.tsx` calls `acquireVsCodeApi()` once and renders `<ChatView place="page">`, with `DialogLayer` and, in the app, `CommandMenu`, as before.
- **The CSS:**
  - `.chat-view` is the root, with `container-type: size`. Its layout containment makes it the containing block for the page's fixed panels (the side questions, bookmarks, the big picture), which then sit in their tile.
  - `body.chat-page` rules (3655, 3672) become `.chat-view` rules.
  - The page's `vh` and `vw` become `cqh` and `cqw`. The lines: styles.css 1121 (`.pane-tasks-list`), 3577, 3585, 3656, 3674, 3702, 3710, 4606, 4675 and 6732 (check each is the chat page's). The dialogs' (6584, 6922, 7044) stay the viewport's.
  - In the page: `body.chat-page > .chat-view { width: 100vw; height: 100vh }`.

- [ ] **Step 1: Move alone.**
  - `git mv vscode/webview/chat.tsx vscode/webview/chat/ChatView.tsx`, then fix its relative imports;
  - a new `vscode/webview/chat.tsx` of one line: `import "./chat/ChatView";`;
  - run VS Code's and the app's suites under `iso`: green;
  - commit the move alone: "Talpy Chat's page moved to chat/ChatView.tsx".
- [ ] **Step 2: Write the failing tests.**
  - `chatScope.test.ts`:
    - `find marks of two views make one highlight; clearing one keeps the other's`;
    - `the active view is the one the focus or the last press went into; the page's view is always active`;
    - `a point in a tile is its root's`.
  - `dialogs.test.ts`:
    - `ChatView.tsx calls acquireVsCodeApi nowhere; the chat page's entry once`;
    - `Talpy Chat's bundle still takes in no env.ts`.
- [ ] **Step 3: Run** `iso bash -c 'cd vscode && npm test'`. Expected: the new tests fail.
- [ ] **Step 4: Implement** the component, the entry and the CSS.
- [ ] **Step 5: Run** the four checks. Expected: green, VS Code's and the chat windows' tests untouched.
- [ ] **Step 6: Commit:** "Talpy Chat as a component one page can show several times, each with its own keys, find bar and size".

### Task 19b: The dashboard's three views

**Model:** judgment.

**Files:**
- Create:
  - `core/src/shared/area.ts`, `core/src/app/areaState.ts`;
  - `vscode/webview/area/areaStore.ts`, `vscode/webview/area/ChatArea.tsx` (the empty area and the dashboard's sash);
  - tests: `core/test/area.test.ts`, `core/test/areaState.test.ts`, `app/test/area.test.ts` (Playwright, the smoke world's way).
- Modify:
  - `core/src/shared/app.ts` (`appArea`), `core/src/app/appHost.ts` (the area kept, told to the page; `switchView`), `core/src/app/commands.ts`;
  - `core/test/commands.test.ts` (the own commands, 63–68; the toolbar, 174–181), `core/test/appHost.test.ts`;
  - `package/contents/ui/keys.mjs`, `keys.d.mts` (row `area`), `vscode/test/keys.test.ts`;
  - `vscode/webview/main.tsx`, `vscode/webview/util/icons.tsx` and `util/dialogs.ts` `CODICONS` (`layout-sidebar-left`), `styles.css`;
  - `vscode/webview/theme.css`: `--vscode-sash-hoverBorder`, light and dark, with its source;
  - `app/src/main/dashboard.ts` (`setView`), `app/src/main/main.ts` (an `AreaKeeper` for `AppHost`; `keeper.onDidChangeView` → `pages.setView`), `app/esbuild.mjs` (`ELECTRON_TESTS`);
  - `app/test/dashboard.test.ts`, `app/test/theme.test.ts`, `app/test/smoke.test.ts` (the toolbar's buttons, 374–380);
  - docs: `docs/features.md` (the three views), `docs/usage.md` (Ctrl+B, 71).

**Interfaces:**
- Consumes: `StateFile`; `AppHost`, `AppShell.dashboardTarget`; `AppPages`; `APP_COMMANDS`, `app()`; `HeldView`; `ChatRef`.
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
  export function nextView(v: AreaView): AreaView;
  export function withView(a: AreaState, view: AreaView): AreaState;
  export function validArea(v: unknown): AreaState | null;
  // core/src/shared/app.ts: AppPageMessage and AppHostMessage gain { type: "appArea"; area: AreaState }
  // core/src/app/areaState.ts
  export const AREA_KEY = "ui.area";
  export const VIEW_SIZES_KEY = "ui.viewSizes";            // "both" and "area"; the "dashboard" view's size stays ui.dashboardBounds'
  export class AreaKeeper implements Disposable {
    constructor(state: StateFile, log: (m: string) => void);
    get area(): AreaState;                 // as kept (validArea), else EMPTY_AREA
    update(a: unknown): boolean;           // kept when validArea passes, written at most once a second; false: refused, one log line
    readonly onDidChangeView: Event<AreaView>;
  }
  export function viewSize(view: AreaView, kept: Partial<Record<AreaView, { width: number; height: number }>>, dashWidth: number): { width: number; height: number };
  // core/src/app/appHost.ts: AppHostOptions gains area: AreaKeeper. An appArea from a page goes to update; the dashboard's page
  // gets { type: "appArea", area } as it opens. The switchView action: update(withView(area, nextView(area.view))), then
  // appArea posted to the dashboard's page, which applies it as Ctrl+B does.
  // core/src/app/commands.ts: AppAction gains "switchView"; APP_COMMANDS gains
  //   app("talpyDen.app.switchView", "Switch Dashboard and Chat Area", "switchView") with toolbar: 0 (first) and the icon "layout-sidebar-left"
  // vscode/webview/area/areaStore.ts
  export const areaLayout: Store<AreaState>;               // the layout as the page has it; each change posted as appArea
  export const newestState: Store<ViewState | null>;       // every state and live message, set before HeldView takes it: never held
  // app/src/main/dashboard.ts: AppPages gains setView(view: AreaView): void   // the window's size for the view (viewSize), its place kept
  // app/esbuild.mjs: const ELECTRON_TESTS = ["smoke.test.ts", "area.test.ts", "budgets.test.ts"]
  ```
- **The views,** in the app (`shell === "app"`; VS Code's view draws none of it):
  - **The classes:** `<html>` gets `area-dashboard`, `area-both` or `area-area`.
    - "both": `#root`, `#settings` and `#log` are `var(--dash-w)` wide, and `#area` is `position: fixed` from `--dash-w` to the window's right;
    - "area": the dashboard and its panels are hidden; "seen" in `main.tsx`'s `dashboardSeen()` is false, so it's held as a panel holds it;
    - "dashboard": hides `#area`.
  - **"Either can be hidden, never both":** there are three views, so a fourth state can't happen. An empty area shows "Drag a chat here, or choose Add to the chat area in its ⋯ menu."
  - **The area reads the newest state, never the held one.** `main.tsx`'s message listener sets `newestState` on every `state` and `live` message before `held` takes them. `HeldView` holds only the dashboard's drawing (`viewState`). Task 19c's re-ask after a lost surface, Task 20's restore check and Task 21's cards read `newestState`.
  - **Width classes:** the dashboard's two `@media (max-width)` rules (styles.css 2384, 6057: the Recap's) become `html.dash-max-640` and `html.dash-max-480`. They're set once in `start()` before the first `render`, from `#root`'s width then, so VS Code's first frame is as today's; after that, one `ResizeObserver` on `#root` keeps them. Both clients alike.
  - **The dashboard's sash** (between the dashboard and the area): VS Code's side bar sash, dragging `dashWidth`, its value kept in `AreaState.dashWidth`. It is the area's first sash, so its VS Code values are read here and Task 20's sashes reuse them:
    - `workbench.sash.size` (4) and `workbench.sash.hoverDelay` (300), from the settings' defaults in the bundle;
    - its colour `sash.hoverBorder`, hovered and while dragged, as VS Code paints `.monaco-sash.hover` and `.monaco-sash.active` (VS Code has no other sash colour), added to `theme.css` with its source;
    - a double-click goes back to the dashboard's first width, as VS Code's sash's double-click resets.
  - **The button and the key:**
    - the toolbar's first button is "Switch Dashboard and Chat Area (Ctrl+B)", with VS Code's `layout-sidebar-left` codicon in the pages' icon style;
    - Ctrl+B (`keys.mjs` row `area`: app "Ctrl+B", plasma and vscode "", `what` "Dashboard, both, chat area (the dashboard's window)") switches the views anywhere in the dashboard's window;
    - both go through `nextView`, in `AREA_VIEWS` order.
  - **Kept:** the view in `appArea`. Each view keeps its own window size (Q13): `ui.dashboardBounds` stays the window's place and the "dashboard" view's size, and `ui.viewSizes` holds "both" and "area". The window's place stays.
- **Read from VS Code:** "Toggle Primary Side Bar Visibility"'s key (Ctrl+B) and its `layout-sidebar-left` codicon; the sash, as above.

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts` (core):
    - `nextView: dashboard, both, area, dashboard`;
    - `validArea refuses a split with one child, sizes not summing to 1, two tiles of one chat, an unknown view`;
    - `tileKey is the chat's host and id, never its name`.
  - `areaState.test.ts`:
    - `AreaKeeper keeps what validArea takes, written at most once a second; a bad one is refused and logged once`;
    - `viewSize: each view's own; both's first is the dashboard's width and 760, and 860 high`.
  - `appHost.test.ts`:
    - `appArea from the page is kept; the dashboard's page gets it as it opens`;
    - `Switch Dashboard and Chat Area moves the view on and tells the page`.
  - `commands.test.ts`: the own commands' list and the toolbar's list with `talpyDen.app.switchView` first.
  - `keys.test.ts`: the `area` row is free in Plasma's and VS Code's tables (3a's test, now with it).
  - `dashboard.test.ts`: `setView: each view's own size, the window's place kept`.
  - `theme.test.ts`: `theme.css has VS Code's sash.hoverBorder, light and dark`.
  - `area.test.ts` (Playwright, a `fake_chats.py` home):
    - `this file drives the real Electron` (`require("electron")` is the npm module's path, not the stub);
    - `Ctrl+B and the button go through dashboard, both and the chat area, and the view is kept after a restart`;
    - `beside the chat area, the dashboard's narrow rules follow its own width`.
  - `smoke.test.ts`: the toolbar's buttons, Switch first.
- [ ] **Step 2: Run** core's, VS Code's and the app's suites under `iso`. Expected: the new tests fail.
- [ ] **Step 3: Implement**, with `ELECTRON_TESTS` first.
- [ ] **Step 4: Docs** as listed.
- [ ] **Step 5: Run** the four checks. Expected: green. Report the dashboard window's first paint in the app (offscreen, from `loadURL` to the first `paint` event), before and after: a proxy for VS Code's view, which has the same bundle.
- [ ] **Step 6: Differences:** confirm Task 19b's lines.
- [ ] **Step 7: Commit:** "The dashboard's window shows the dashboard, the chat area or both: one button, Ctrl+B, each view's size kept".

### Task 19c: Tiles

**Model:** judgment (the strongest).

**Files:**
- Create: `app/src/main/tiles.ts`, `vscode/webview/area/tiles.ts`, `app/test/tiles.test.ts`.
- Modify:
  - `core/src/shared/area.ts` (tiles and their messages), `core/src/ports.ts` (`ChatPage.tile`), `core/src/chatPanes.ts` (a pane per place), `core/src/dashboardPages.ts` (`openPane.tile`);
  - `core/src/shared/types.ts` (`openPane.tile`), `shared/pane.ts` (`draftChanged`), `shared/chatMenu.ts` (`{ act: "tile" }`), `core/src/chatActs.ts`;
  - `vscode/webview/chat/ChatView.tsx` (`place: "tile"`, `draftChanged`), `vscode/webview/area/ChatArea.tsx` (the tiles, a first frame), `vscode/webview/main.tsx` (the tile messages), `styles.css`;
  - `app/src/main/chats.ts` (tile pages to `AppTiles`; one draft), `app/src/main/dashboard.ts` (`tileRoute`), `app/src/main/main.ts` (`AppTiles` made with `AppChats`);
  - `app/test/support/world.ts` (live made-up chats), `tools/bench/fake_chats.py` (`--live`);
  - tests: `core/test/area.test.ts`, `core/test/chatPanes.core.test.ts`, `core/test/remotePorts.test.ts`, `app/test/chats.test.ts`, `app/test/area.test.ts`, `vscode/test/dialogs.test.ts`;
  - docs: `docs/features.md` (the chat area's tiles).

**Interfaces:**
- Consumes:
  - from Task 19a: `ChatView`, `ChatChannel`, `activeView`;
  - from Task 19b: `AreaState`, `AreaNode`, `AreaTile`, `AreaSize`, `Rect`, `TILE_MIN`, `AREA_FULL`, `tileKey`, `withView`, `areaLayout`, `newestState`, `AppPages.setView`, `ChatArea`;
  - from Task 17b: `ChatMenuFacts`, `ChatAct`, `runChatAct`, `ChatMenuButton`;
  - `PaneSurface`, `PaneSurfaces`, `ChatPage` (ports.ts); `PageLoad`, `PageWindow`, `AppPage`; `AppPages`; `LockState`.
- Produces:
  ```ts
  // core/src/shared/area.ts
  export function tilesOf(a: AreaState): AreaTile[];       // in reading order
  export function addTile(a: AreaState, chat: ChatRef, size: AreaSize): { area: AreaState; refused?: string };  // empty: whole; else the active tile split to the right
  export function closeTile(a: AreaState, key: string): AreaState;   // its share to its siblings, each in proportion
  export function rects(a: AreaState, size: AreaSize): Map<string, Rect>;   // each tile's place, maximized taken into account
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
  // core/src/shared/chatMenu.ts: ChatAct gains { act: "tile" }: "Add to the chat area", group 2, first; the app only, not where === "tile"
  // app/src/main/tiles.ts
  export class AppTiles implements Disposable {
    constructor(pages: AppPages, lock: LockState, log: (m: string) => void);
    open(key: string, title: string, page: ChatPage): PaneSurface;   // a tile's surface in the dashboard's page
    receive(m: TilePageMessage): void;                               // what the page says of its tiles (AppPages routes it here)
    surfaceOf(key: string): PaneSurface | undefined;
  }
  // app/src/main/dashboard.ts: AppPages gains tileRoute: ((m: TilePageMessage) => void) | undefined
  // app/test/support/world.ts
  //   makeWorld(kind, { chats: true, live: [{ id: string; state: "working" | "waiting"; ask?: boolean }] })
  //   world.answers(): the answer files pane.py wrote; world.end(id): the chat idle; world.work(id): working again
  // tools/bench/fake_chats.py: --live HOME ID PID STATE: a sessions/<pid>.json for one of its chats, as tests/test_chats.py writes them
  ```
- **The plumbing:**
  - **Add to the chat area** (any menu; Task 20's drops after their own placing) becomes `openPane { tile: true }`:
    - `ChatPanes.open(chat, "chat", true)` makes a second `Pane`, kept apart from the window's (`tiles` beside `panes`), whose page is `{ ...page, tile: true }`;
    - `AppChats.open` hands a `tile` page to `AppTiles`, which posts `tileOpen`;
    - the page adds a tile it hasn't (`addTile`; the view becomes "both" if it was "dashboard") and mounts a `ChatView` on `area/tiles.ts`' channel for that key;
    - a chat already tiled is revealed: `tileReveal` shows the area, unmaximizes another, and focuses the tile.
  - **The page's channel:** a tile's messages go both ways as `{ type: "tile", key, m }`. `AppPages` hands `isTilePageMessage` messages to `tileRoute` before the session's.
  - **The tile's `PaneSurface`:**
    - `visible`: the dashboard's window shown, the screen not locked, and the key in the last `tileView.seen`;
    - `active`: the window focused and `tileView.focused === key`;
    - `paste()`: the dashboard's `webContents.paste()`; `reveal()`: the window shown, then `tileReveal`;
    - `dispose()`: `tileClose`. The page then unmounts the view, keeps the tile in its layout, and asks for it again (`openPane { tile: true }`) at the next `state` message it gets: the session went and came back. It reads `newestState`, so this works in the view "area" too.
    - You closing it: the page's `tileClose`, so the surface's `onDidDispose` fires and its `Pane` closes.
    - A page loaded again closes every tile's surface; the new page asks for its tiles from the kept layout (`tilesOf`).
  - **The page tells `tileView`** (seen, focused) on every change of the view or the focus.
  - **One draft:** a page in the app posts `draftChanged`, 150 ms after the last keystroke and at once on a send or a clear. `AppChats` passes it to the chat's other surfaces (its window, its tile), never to the session. A view sets its box from it, and leaves its own scroll and selection as they are.
- **The area:**
  - the tiles in `rects()`;
  - this task's frame is the chat's name, its ⋯ (`where: "tile"`) and "Close (Ctrl+W)"; Task 21 completes it;
  - Ctrl+W closes the tile with the keyboard;
  - Ctrl+Tab and Ctrl+Shift+Tab move the keyboard through the tiles, in reading order.
- **Live made-up chats for the tests:**
  - **Each live chat:** a `sessions/<pid>.json` in the made-up account (`fake_chats.py --live`). Its pid is a `sleep` the world starts and ends.
  - **A waiting one with `ask`:** the permission hook's request in `$XDG_STATE_HOME/talpy-den/permissions`, as `permission_hook.py` writes it.
  - `world.answers()` reads the answer files `pane.py` writes there. 3a's Task 15 step 8 can use the same.
- **Read from VS Code:** `editor.contribution`'s "Close Group", and its tab close's tooltip "Close" with its key.

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts` (core):
    - `addTile: an empty area takes it whole; then the active tile splits to the right; no room: refused with AREA_FULL`;
    - `two chats with one name get two tiles`;
    - `closeTile: the others fill its space; the last one leaves an empty area`;
    - `rects: every tile's place, inside the area`.
  - `chatPanes.core.test.ts`:
    - `a chat opens in a tile beside its window: two panes, one surface each, both told of an answer`;
    - `open with tile again reveals its tile`;
    - `closing the tile leaves the window`.
  - `remotePorts.test.ts`: `a tile's page config crosses the connection`.
  - `tiles.test.ts` (electron stub):
    - `a tile's surface posts to the dashboard's page under its key`;
    - `what the page says of a tile goes to its surface, never the session`;
    - `visible: the window shown, not locked, and the page sees it; active: the window focused and the tile has the keyboard`;
    - `a page loaded again closes its tiles' surfaces`;
    - `paste in a tile pastes in the dashboard's window`.
  - `chats.test.ts`: `a draft typed in a tile reaches the chat's window, and back; never the session`.
  - `dialogs.test.ts`: `the dashboard's bundle takes in ChatView once`.
  - `area.test.ts` (Playwright):
    - `Add to the chat area shows the chat beside the dashboard, its conversation in the tile`;
    - `two tiles: Ctrl+F opens the find bar in the tile with the keyboard only; Alt+Y answers only that tile's chat`: two live waiting chats with `ask`, and `world.answers()` shows one answer, for the second;
    - `a key in the dashboard reaches no tile`;
    - `a tile and its window share the draft but not their scroll`;
    - `Ctrl+W closes the tile with the keyboard, and the others fill its space`;
    - `the core killed mid-session, the view "area": the tiles come back in their places` (3a's kill, by pid, under `activate.py`).
- [ ] **Step 2: Run** core's, VS Code's and the app's suites under `iso`. Expected: the new tests fail.
- [ ] **Step 3: Implement:** the world's live chats first, then the shared tiles, the core's panes, the shell's tiles and the page's area.
- [ ] **Step 4: Docs** as listed.
- [ ] **Step 5: Run** the four checks. Expected: green. Report `webview.js`'s size, and the dashboard's first paint (as Task 19b measured it), before and after.
- [ ] **Step 6: Differences:** confirm Task 19c's lines.
- [ ] **Step 7: Commit:** "Tiles: Talpy Chat in the dashboard's window, beside its own window if you like, one draft for both".

### Task 20: The tree of splits: drag, drop, move, resize, maximize, restore

**Model:** judgment (the strongest).

**Files:**
- Create: `vscode/webview/area/drag.ts`.
- Modify:
  - `core/src/shared/area.ts` (the operations below);
  - `vscode/webview/area/ChatArea.tsx`, `area/tiles.ts`, `area/areaStore.ts`;
  - `vscode/webview/components/SessionRow.tsx`, `RecentLine.tsx` (drag sources, the app only), `styles.css`;
  - `vscode/webview/theme.css`: `--vscode-editorGroup-dropBackground` (dark `#53595D` at 0.5, light `#2677CB` at 0.18, as read), with its source (`sash.hoverBorder` is there from Task 19b);
  - tests: `core/test/area.test.ts`, `app/test/area.test.ts`, `app/test/theme.test.ts`.

**Interfaces:**
- Consumes:
  - from Task 19b: `AreaState`, `AreaNode`, `Rect`, `AreaSize`, `TILE_MIN`, `AREA_FULL`, `tileKey`, `areaLayout`, `newestState`;
  - from Task 19c: `tilesOf`, `rects`, `addTile`, `closeTile`, `TilePageMessage`, `ChatArea`'s tiles and first frame;
  - the rows' `chatRefOf`/`recentRef`.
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
  export function expandTile(a: AreaState, key: string, size: AreaSize): AreaState;  // as large as it can be, its neighbours at their minimum
  export function isExpanded(a: AreaState, key: string, size: AreaSize): boolean;
  export function evenSplits(a: AreaState, key: string): AreaState;                   // the splits on its path shared evenly
  export function withoutTiles(a: AreaState, keys: ReadonlySet<string>): AreaState;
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
  - **The minimum:**
    - nothing makes a tile under `TILE_MIN` at the area's size now;
    - such a drop is refused with `AREA_FULL`: while you're over it, the overlay shows the line, and a drop changes nothing;
    - sashes stop at the minimum;
    - a window made smaller shrinks every tile in proportion: none is hidden, and a tile under its minimum scrolls.
  - **Maximize** shows one tile over the whole area. The rest stay in the layout, unseen (`tileView`). Maximize again, or closing it, unmaximizes. Kept with the layout.
  - **Restore:** on the dashboard's "ready", the page asks for each kept tile. A tile is dropped silently (`withoutTiles`) when both hold:
    - its first conversation answer is `missing`;
    - its chat is in none of `newestState`'s lists.
- **The gestures,** with pointer events so the overlay follows at the screen's rate (Chromium's HTML drag and drop fires `dragover` every 50 ms):
  - **What drags:** a row of the dashboard (`SessionRow`, `RecentLine`), pressed anywhere but a button, link or field; or a tile's frame, but its buttons.
  - **The start:** past the distance at which Chromium starts the HTML drag that VS Code's editor uses. Measure it in the page and write it down with how, unless the bundle has a pointer-drag threshold of its own to read. A label of the chat's name follows the pointer, translated by whole pixels.
  - **The overlay:** VS Code's editor drop overlay (`.editor-group-overlay-indicator`): its colour `editorGroup.dropBackground`, its half-tile places by `dropEdgeAt`, and its edge thresholds from its `positionOverlay`.
  - **Escape cancels.**
- **The sashes** between tiles: VS Code's, as Task 19b read them for the dashboard's sash (`workbench.sash.size` 4, `hoverDelay` 300, `sash.hoverBorder` hovered and while dragged). A double-click shares the split evenly, as VS Code's sash's double-click resets.
  - Applied as the pointer moves, one layout a frame (`requestAnimationFrame`); `appArea` is posted once, when the drag ends.
- **The frame's buttons this task adds:**
  - "Maximize Tile" / "Unmaximize Tile": VS Code's "Maximize Group" / "Unmaximize Group", with Tile;
  - "Open in its own window": `chatAct window`, the tile stays.
- **A double-click on the frame** does what VS Code 1.147's double-click on a tab does by default: `workbench.editor.doubleClickTabToToggleEditorGroupSizes` is `"expand"` ("The editor group takes as much space as possible by making all other editor groups as small as possible"). So `expandTile`, and a double-click on an expanded tile (`isExpanded`) gives `evenSplits` back.

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts` (core):
    - `dropChat on an edge splits that side, half and half`;
    - `beside a tile in a split of the same way, it joins that split`;
    - `on the centre swaps the two chats, each keeping its card`;
    - `a chat already in the area moves there`;
    - `a split under 280 × 160 is refused with AREA_FULL, and the area is as it was`;
    - `moveTile folds a split left with one child`;
    - `resizeSplit stops at the minimum`;
    - `maximize keeps the tile in the area; closing it unmaximizes`;
    - `expandTile leaves its neighbours at their minimum; evenSplits shares its path evenly again`;
    - `dropEdgeAt: the thresholds read from VS Code`;
    - `sashes: one between each two neighbours`.
  - `theme.test.ts`: `theme.css has VS Code's editorGroup.dropBackground, light and dark`.
  - `area.test.ts` (Playwright):
    - `dragging a row into an empty area fills it; onto a tile's right edge splits it`;
    - `dragging a tile by its frame onto another's top edge moves it there`;
    - `the sash between two tiles resizes them and stops at the minimum`;
    - `a drop that would make a tile too small says so and changes nothing`;
    - `maximize fills the area with one tile; its own window button opens its Talpy Chat window and the tile stays`;
    - `a double-click on a frame expands the tile, and again shares the area evenly`;
    - `the layout comes back after a restart, without the tiles of chats that are gone` (a transcript deleted between the two runs).
- [ ] **Step 2: Run** `iso bash -c 'cd core && npm test'` and `iso bash -c 'cd app && npm test'`. Expected: the new tests fail.
- [ ] **Step 3: Read VS Code:**
  - the overlay (`positionOverlay`, `editorGroup.dropBackground`);
  - the drag start;
  - the double-click setting and its "expand".
  
  Write each value with its source.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Differences:** confirm Task 20's lines.
- [ ] **Step 7: Commit:** "The chat area as a tree of splits: drag a chat in, split, swap, move, resize, maximize, expand; the layout kept".

### Task 21: The tile's frame, and the card

**Model:** judgment.

**Files:**
- Create: `vscode/webview/area/Frame.tsx`.
- Modify:
  - `vscode/webview/chat/ChatView.tsx` (the `card` form; in a tile, its own name and state left to the frame; a gone chat's Close);
  - `vscode/webview/area/ChatArea.tsx`, `core/src/shared/area.ts` (`setCard`, `rowOf`), `styles.css`;
  - tests: `core/test/area.test.ts`, `app/test/area.test.ts`.

**Interfaces:**
- Consumes:
  - from Task 19a: `ChatView`, `ChatChannel`;
  - from Task 19b: `newestState`; from Task 20: the frame's buttons;
  - the rows, with Task 17b's ⋯, one button and `where`, and Task 18a's colour: `SessionRow`, `RecentLine`;
  - `chatMark`, `colorVar`, `hostLabel`, `stateClass`, `lastReply`; `PaneChat`.
- Produces:
  ```ts
  // core/src/shared/area.ts
  export function setCard(a: AreaState, key: string, card: boolean): AreaState;
  export function rowOf(state: ViewState, key: string): { session: Session; group: Group; host?: string } | { recent: RecentChat; group: Group; host?: string } | null;
    // read on newestState, so a card's row is current in every view
  // vscode/webview/chat/ChatView.tsx: props gain form?: "full" | "card" (default "full") and row?: ComponentChildren (the card's row)
  // vscode/webview/area/Frame.tsx
  export function Frame(p: { tile: AreaTile; chat: PaneChat | null; maximized: boolean; onCard(card: boolean): void; onMaximize(): void;
                            onExpand(): void; onClose(): void; post(act: ChatAct): void }): JSX.Element;
  ```
- **The frame** (spec: "name, state, host or container, time"; "a chat waiting for you gets a coloured frame, as its row does"):
  - **What it shows:** the chat's name; its state in the row's words and colour (`stateClass`); its host or container (`hostLabel`); the time its state gives (`PaneChat.stateText`'s, as the row shows it).
  - **Its colour:** a 2 px top border in `colorVar`, as VS Code's `tab.activeBorderTop` sits. While it waits, the whole frame has a 2 px outline in the waiting colour (`--td-waiting`). Both can show at once.
  - **Its buttons**, in order:
    - "Show as a Card" / "Show in Full";
    - "Maximize Tile" and "Open in its own window" (Task 20);
    - the ⋯ (`where: "tile"`);
    - "Close (Ctrl+W)".
  - Each is VS Code's editor-title action button (size, hover, focus), read from the workbench CSS.
  - In a full tile, Talpy Chat's own header shows no name, state dot or state (the frame has them), and no ⋯.
- **The card** (spec, "The card"):
  - **What it holds:**
    - the real dashboard row for its chat (`rowOf(newestState)`): `SessionRow where="card"`, else `RecentLine where="card"`, else a line from `PaneChat`, each with its ⋯ and its one state button;
    - then the chat's last lines: `lastReply(items)`, its last 4 lines as text, cut with "…";
    - then the reply box.
  - **One instance:** the same `ChatView` instance in `form: "card"`, so switching between full and card keeps the draft and its attached pictures. The box is the chat's own, two lines high, with its send and attach buttons.
  - **Nothing moves:** in a card, the row's Talpy and dots hold still and no `BlinkDot` blinks.
  - **The default:** a dropped chat starts full (`card: false`); the frame's button and `setCard` keep a tile's choice.
- **A tile's chat** (spec, "A tile's chat"):
  - it ends: the tile stays, the frame and the view show it done;
  - hidden on the dashboard: nothing changes in the area;
  - gone (`conversation` `missing` while the area runs): the view's note says so, with a "Close" button closing the tile;
  - its host out of reach: the view's `watchTrouble` tag, as in its window.

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts` (core):
    - `setCard keeps the tile's place; a dropped chat starts full`;
    - `rowOf finds the chat's row, else its recent line, else none`.
  - `area.test.ts` (Playwright, live made-up chats):
    - `a tile's frame shows the chat's name, state, host and time, its colour on top, and an outline while it waits`;
    - `full and card keep the draft and its pictures; the card shows the row, the last lines and a small reply box`;
    - `a card's row has its ⋯ menu and its one state button`;
    - `in view "area", a card's row shows the chat's new state` (`world.work(id)`);
    - `a tile of a chat that ends stays and shows it done; one deleted says so with Close` (`world.end(id)`; a transcript deleted).
- [ ] **Step 2: Run** `iso bash -c 'cd core && npm test'` and `iso bash -c 'cd app && npm test'`. Expected: the new tests fail.
- [ ] **Step 3: Read VS Code:** the editor title's action buttons and `tab.activeBorderTop`, from the CSS and the theme files.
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
  - `app/test/support/world.ts` (`extra`);
  - `vscode/webview/chat/ChatView.tsx`, `area/ChatArea.tsx`, `area/tiles.ts`: whatever the new tests show still drawing or asking for beats;
  - tests: `app/test/area.test.ts`, `app/test/tiles.test.ts`;
  - this plan's notes (the numbers).

**Interfaces:**
- Consumes: Tasks 19a–21; 3a's smoke world (`makeWorld`; the paint counting of `smoke.test.ts` 835–850); Task 19c's live chats (`world.work`).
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
- **Counting a tile's paints:**
  - **Where:** the tiles live in the dashboard's window, whose header Talpy moves while a chat works (`Header.tsx:46`). So paints are counted from the offscreen `paint` event's `dirty` rectangle: only those meeting `#area`'s rectangle (or the unseen tile's place) count.
  - **The cases:**
    - the view "dashboard" (the area hidden);
    - another tile maximized in view "area";
    - the window hidden or locked: all paints.
  - **The world's settings:** `showPet: false`, so the dashboard's pets don't move.
- **The measurements** (`budgets.test.ts`):
  - **How:**
    - offscreen Electron, as 3a's tests, in a world with ten extra chats;
    - paints from the windows' offscreen `paint` events;
    - CPU from `/proc/<pid>/stat` (utime and stime) of every app process (`app.getAppMetrics()`'s pids), over 60 s;
    - memory: the PSS of `/proc/<pid>/smaps_rollup`, summed.
  - **What runs:** every row runs only under `TALPY_DEN_BUDGETS=1`. Each asserts a bound CI can hold and prints its number (`t.diagnostic`). The targets are the laptop's, measured again in 3a's Task 15 with GPU compositing.

  | scenario | how | asserted (CI) | target (Task 15, the laptop) |
  |---|---|---|---|
  | ten idle tiles, view "area" | paints over 2 s; CPU over 60 s | 0 paints; CPU under 5% | under 1% of a core (an idle chat window's budget) |
  | ten idle tiles, view "both", the demo's pets moving | CPU over 60 s, against the dashboard alone | at most 5 points over the dashboard alone | the dashboard alone's, plus at most 1 point (Q15) |
  | the dashboard and ten idle tiles | PSS | under 900 MB | under ~600 MB: the dashboard and ten chat windows measured 588 MB (Q15) |
  | a chat into a tile, ten open | the page's drop to the tile's view mounted, and to its first conversation drawn (a `MutationObserver` through `page.evaluate`) | under 500 ms | under 150 ms (spec) |
  | a chat's window, ten tiles open | the click's open message to `ready-to-show` (3a's way) | under 500 ms | under 150 ms |
  | a tile's frame dragged, and a sash, 400 px in 40 moves, ten tiles | `requestAnimationFrame` gaps recorded in the page | p95 under 50 ms | every frame within 1.5 screen frames (KWin's count, Task 15) |
  | the long chat scrolled end to top in a tile, ten open | the same | p95 under 50 ms | the same |
  | typing in a tile's box, ten open | keydown, then the box's input, then the next frame | under 50 ms | one frame |
  | sharp text while dragging, resizing and scrolling | computed styles in `#area` | no `transform` but the drag label's (whole pixels); no `will-change`; every scroll container's background opaque | the same |

- [ ] **Step 1: Write the failing tests.**
  - `area.test.ts`:
    - `nothing is drawn by a tile nobody sees: the dashboard's view, another tile maximized, the window hidden or locked`: a live working chat in the unseen tile, 0 paints meeting the area in 2 s, the pets off;
    - `a card of a working chat draws once, then nothing`;
    - `a tile shown again draws what came meanwhile`.
  - `tiles.test.ts`: `a tile nobody sees isn't visible to the core; seen again, it is`.
  - `budgets.test.ts`: the table's rows, each a `test` that skips without `TALPY_DEN_BUDGETS=1`.
- [ ] **Step 2: Run:**
  - `iso bash -c 'cd app && npm test'`;
  - `iso env TALPY_DEN_BUDGETS=1 bash -c 'cd app && node esbuild.mjs && node esbuild.mjs --tests && node --test --test-concurrency=1 out/test/budgets.test.js'`, alone, so no other world runs beside it.

  Expected: the area tests fail; the budgets print.
- [ ] **Step 3: Implement** what fails, then run again until the asserts hold.
- [ ] **Step 4: Write the numbers** in this plan's Progress notes for 3a's Task 15. A number over its laptop target goes there for the owner, as Q7's beat does.
- [ ] **Step 5: Run** the four checks. Expected: green.
- [ ] **Step 6: Commit:** "Tiles nobody sees draw nothing; the chat area's numbers with ten tiles".

### Task 23: the app's colours follow your VS Code theme

**Model:** judgment (the choice and the live switch); the palettes are generated (mechanical).

The owner's answer to Q10 (2026-11-25): "follow my VS Code theme". Runs after Task 22 and before 3a's Task 15.

**Files:**
- Create:
  - `core/src/app/followTheme.ts`, `core/test/followTheme.test.ts`;
  - `app/build/themes.ts` (the palettes' generator), `app/test/windows.test.ts`.
- Move: `app/test/support/vscodeTheme.ts` → `app/build/vscodeTheme.ts` (`git mv`, then edit). It becomes build tooling as well as the tests' reference: `THEME_FILES` and `vscodeColor(kind, id)` take any of VS Code's theme files, not only the two Modern ones.
- Modify:
  - `vscode/webview/theme.css`:
    - the palettes, generated between the markers `/* palettes: written by app/build/themes.ts from VS Code <version>: don't edit by hand */` and `/* end of palettes */`, one `html[data-theme="<key>"]` block per built-in theme;
    - the header's comment says so;
    - the rest of the file (fonts, VS Code's webview stylesheet, the backgrounds) stays as it is.
  - `app/esbuild.mjs`: `--themes`, which bundles `build/themes.ts` with `build/vscodeTheme.ts`, runs it, and writes `theme.css`'s palettes.
  - `app/src/main/windows.ts`:
    - `PageStart` carries `theme: { key: ThemeKey; kind: ThemeKind }` in place of `dark`;
    - `themeBackgrounds` and `background` read each key's block;
    - one `setAppTheme(theme)` re-themes every open window (its background, its page's `talpy:theme`).
  - `app/src/preload/preload.ts`: `html[data-theme]` is the key, and the body classes are VS Code's for the kind (`vscode-dark`, `vscode-light`, `vscode-high-contrast`, and `vscode-high-contrast-light` too for a light high-contrast theme), as VS Code's webview sets them.
  - `app/src/main/main.ts`: a `ThemeFollower`; `nativeTheme`'s `updated` calls its `desktopChanged`; its `onDidChange` reaches `setAppTheme` and `AppHost`.
  - `core/src/shared/app.ts` (`appTheme`), `core/src/app/appHost.ts` (posts it to each page as it opens, and to every page on each change), `vscode/webview/components/SettingsPage.tsx` (the line), `vscode/webview/main.tsx` (the store).
  - Tests: `app/test/theme.test.ts`, `app/test/tray.test.ts`, `app/test/smoke.test.ts`.
  - Docs: `docs/development.md`: how the palettes are made again (`cd app && node esbuild.mjs --themes`, with VS Code installed), and when (a new VS Code).

**Interfaces:**
- Consumes: `vscodeFiles`, `stripJsonc` (`core/src/app/importSettings.ts`); `Emitter`, `Event`; `nativeTheme` (the shell's: `shouldUseDarkColors`, `shouldUseHighContrastColors`); `makeWindow`, `useTheme` (`windows.ts`); the `--vscode-*` ids of today's palettes, with Tasks 17b, 19b and 20's added (the terminal colours, `sash.hoverBorder`, `editorGroup.dropBackground`).
- Produces:
  ```ts
  // core/src/app/followTheme.ts
  // VS Code 1.147's built-in colour themes (extensions/theme-defaults/package.json: each theme's id, as workbench.colorTheme
  // names it) and the key of its palette in theme.css. "dark" and "light" stay Dark Modern's and Light Modern's keys: the
  // dev pages and the fallback use them as today.
  export const BUILT_IN_THEMES: Readonly<Record<string, ThemeKey>> = {
    "Dark 2026": "dark-2026", "Light 2026": "light-2026", "Dark+": "dark-plus", "Light+": "light-plus",
    "Dark Modern": "dark", "Light Modern": "light", "Visual Studio Dark": "dark-vs", "Visual Studio Light": "light-vs",
    "Default High Contrast": "hc-black", "Default High Contrast Light": "hc-light",
  };
  export type ThemeKey = "dark-2026" | "light-2026" | "dark-plus" | "light-plus" | "dark" | "light" | "dark-vs" | "light-vs" | "hc-black" | "hc-light";
  export type ThemeKind = "dark" | "light" | "hc-dark" | "hc-light";      // the theme's uiTheme: vs-dark, vs, hc-black, hc-light
  export interface AppTheme {
    key: ThemeKey; kind: ThemeKind;
    name: string;                     // the theme's label, as VS Code shows it ("Dark+", "Dark High Contrast")
    follows: "vscode" | "fallback";   // VS Code's theme, or Dark/Light Modern by the desktop's setting
    why?: string;                     // a fallback's reason: "Monokai isn't one of VS Code's own themes", "no VS Code settings found"
    file?: string;                    // the settings.json read
  }
  export interface Desktop { dark: boolean; highContrast: boolean }
  export function migrateThemeId(id: string): string;   // VS Code's own renames of old ids, as its bundle maps them ("Default Dark Modern" → "Dark Modern", …)
  export function chooseTheme(settings: Record<string, unknown> | null, desktop: Desktop): AppTheme;
  export class ThemeFollower implements Disposable {
    constructor(env: Readonly<NodeJS.ProcessEnv>, desktop: Desktop, log: (m: string) => void);
    get theme(): AppTheme;
    desktopChanged(desktop: Desktop): void;            // the desktop's dark, light or high contrast changed (nativeTheme "updated")
    readonly onDidChange: Event<AppTheme>;             // only when the theme chosen changes
  }
  // core/src/shared/app.ts: AppHostMessage gains { type: "appTheme"; theme: AppTheme }
  // app/src/main/windows.ts
  export function setAppTheme(theme: Pick<AppTheme, "key" | "kind">): void;   // every open window, and each made after
  ```
- **Reading VS Code's theme** (read only, never written):
  - **Which file:** the first of `vscodeFiles(env)` that exists (Code, then Code - Insiders, Code - OSS, VSCodium), read with `stripJsonc`.
  - **Following it:** the file's folder is watched, as `SettingsFile` watches its own (100 ms after the last change); each change reads it again.
- **The choice** (`chooseTheme`), in the order VS Code's theme service decides it. The implementer reads that order in the bundle, beside the settings `workbench.colorTheme`, `workbench.preferred*ColorTheme` and `window.autoDetect*`, and writes it here before the code. As this plan reads it:
  1. **High contrast:** `window.autoDetectHighContrast` (its registered default, read) and the desktop asks for high contrast (`nativeTheme.shouldUseHighContrastColors`, the same Electron call VS Code makes). Then `workbench.preferredHighContrastColorTheme` on a dark desktop, else `workbench.preferredHighContrastLightColorTheme`.
  2. **Auto detect:** `window.autoDetectColorScheme` is on. Then `workbench.preferredDarkColorTheme` or `workbench.preferredLightColorTheme`, by the desktop's dark or light.
  3. **Else** `workbench.colorTheme`.
  - **A setting left out** takes VS Code's registered default for it, read from the bundle. At 1.147 the light and dark ones are "Light 2026" and "Dark 2026", and the high-contrast ones "Default High Contrast" and "Default High Contrast Light". `workbench.colorTheme`'s default depends on a platform flag, which the implementer reads.
  - **Old ids:** an id goes through `migrateThemeId` first.
  - **Fallbacks** (Dark Modern on a dark desktop, Light Modern on a light one, as today), each with its `why`:
    - an id not in `BUILT_IN_THEMES` (a theme from an extension);
    - no settings file at all.
  - **A broken file** (not JSON after `stripJsonc`): the theme last read this run stays, else the fallback. The log says so once.
- **The palettes** (`app/build/themes.ts`, run by `node esbuild.mjs --themes`):
  - **The ids:** today's palettes' ids, with Tasks 17b, 19b and 20's, as one list in the generator.
  - **The values:** each built-in theme's value for each id, resolved by `build/vscodeTheme.ts` as today: the theme's own, after the files it includes, else VS Code's registered default for that theme kind. Each line notes where it comes from, as today's lines do.
  - **Unset ids:** an id VS Code leaves unset in a theme (null in a high-contrast theme, say) is left out of that palette, as VS Code leaves it out of its webviews.
  - **No colour is written by hand.**
  - **The chat colours follow too:** the terminal colours a chat can have (Task 17b) are in every palette, so a chat's colour, its stripe, dot and tile frame are the chosen theme's (Tasks 18a, 21).
  - **The tray's icons stay the desktop's:** they sit in the desktop's panel, so its icon and its menu's dots (Task 18b) follow the desktop's dark or light (`nativeTheme`), as now, whatever VS Code's theme.
- **The switch, live:**
  - **The pages:** a change of the theme (the file, or the desktop with auto detect or high contrast) reaches every open window at once through `setAppTheme`: its background, and its page's `data-theme` and body classes. Nothing reloads, no page state is lost, and a window made after starts in it.
  - **The settings page** shows one line under its search box: "Colors follow your VS Code theme: {name}." For a fallback: "Colors: {Dark Modern | Light Modern}, by the desktop's setting ({why})."
  - **Your customizations aren't followed:** `workbench.colorCustomizations`, and a theme's colours from an extension, aren't applied. Listed in Differences.
- **Read from VS Code:**
  - the ten themes and their labels: `extensions/theme-defaults/package.json` and `package.nls.json`;
  - the settings' defaults and the choice's order: the bundle (`workbench.colorTheme`, `workbench.preferred*ColorTheme`, `window.autoDetectColorScheme`, `window.autoDetectHighContrast`);
  - the old ids' renames: the bundle's mapping beside `COLOR_THEME_DARK`;
  - the body classes and attributes a webview gets for each kind: `src/vs/workbench/contrib/webview/browser/pre/index.html` in the installed `out`.

- [ ] **Step 1: Move** `app/test/support/vscodeTheme.ts` to `app/build/vscodeTheme.ts` with `git mv`, fix the test's import, run the app's suite under `iso`: green. Commit the move alone: "VS Code's theme reader moved to app/build, for the palettes' generator".
- [ ] **Step 2: Write the failing tests.**
  - `followTheme.test.ts` (temporary HOME and XDG folders only, a `settings.json` written there; never the owner's):
    - `workbench.colorTheme "Dark+": Dark+'s palette, following VS Code`;
    - `an old id is renamed as VS Code renames it`;
    - `autoDetectColorScheme on: the preferred dark theme on a dark desktop, the light one on a light desktop`;
    - `autoDetectHighContrast with a desktop asking for high contrast: the preferred high-contrast theme`;
    - `no colorTheme in the file: VS Code's own default theme`;
    - `a theme from an extension: Dark Modern or Light Modern by the desktop, and why`;
    - `no VS Code settings file: Dark Modern or Light Modern, and why`;
    - `a broken file: the last theme read stays, else the fallback; one log line`;
    - `the first of the editions' files is read: Code before VSCodium`;
    - `ThemeFollower: a change of the file reaches onDidChange once, and only when the theme changes; the file is never written` (its bytes and mtime unchanged).
  - `theme.test.ts`:
    - `every built-in theme's palette is VS Code's, each colour where its note says` (all ten, against the installed files);
    - `each palette has the generator's ids, but those VS Code leaves unset in that theme`;
    - `the palettes are as the generator writes them` (running it into a temp copy gives the same text).
  - `windows.test.ts` (electron stub): `setAppTheme re-themes every open window, its background and its page; a window made after starts in it`.
  - `tray.test.ts`: `the tray's icons follow the desktop's dark or light, not VS Code's theme`.
  - `smoke.test.ts` (the world's temporary `XDG_CONFIG_HOME/Code/User/settings.json`):
    - `the app takes VS Code's Dark+ colours, and a change to Light Modern in VS Code's settings re-colours the open windows without a reload`;
    - `the settings page says which theme the colours follow`.
- [ ] **Step 3: Run** core's and the app's suites under `iso`. Expected: the new tests fail.
- [ ] **Step 4: Read VS Code** as listed, and write the choice's order and the defaults into `followTheme.ts` with their sources.
- [ ] **Step 5: Generate** the palettes: `iso bash -c 'cd app && node esbuild.mjs --themes'`. Check the Dark Modern and Light Modern blocks come out as today's, with no colour changed.
- [ ] **Step 6: Implement** the follower, the shell's theming, the preload's classes and the settings page's line.
- [ ] **Step 7: Docs** as listed.
- [ ] **Step 8: Run** the four checks. Expected: green.
- [ ] **Step 9: Differences:** confirm Task 23's lines.
- [ ] **Step 10: Commit:** "The app's colours follow your VS Code theme, any of VS Code's own, live; others fall back to Dark Modern or Light Modern".

---

## Differences from VS Code (listed as made)

Each difference between the app (or the shared UI in VS Code) and VS Code 1.147, as its task made it: the task, the difference, and why. 3a's Task 15 holds the app to this list and to 3a's (which points here where these change its lines). The lines below are foreseen; each task confirms or rewords its own as it makes it.

- Task 17b: a chat's colour is a row of swatches inside its menu, "Reset to default" the item under them (VS Code: "Change Color..." opens a picker, "Select a color for the group"): the spec puts the palette in the menu, one click from the row (Q11). The colours, their names and "Reset to default" are VS Code's. Black's swatch on a dark theme and White's on a light one get an edge in the text's colour (VS Code draws its group colours as they are): Task 16's review, so every colour reads in both.
- Task 17b: Star, Keep going after limits and Notify me for this chat switch in place and leave the menu open (VS Code's menus close on any click): the spec's.
- Task 17b: the row's buttons are in its ⋯ menu, and the row keeps the one its state calls for: Stop while it works, Keep going at a limit. The same in VS Code's view (shared UI): the spec's.
- Task 17b: the menu is drawn by the page in VS Code's context menu's look, at the pointer (a right-click), at the row (Shift+F10, the menu key) or under the ⋯, kept inside the page (VS Code draws its own menus over its window): a page draws its own. A right-click in a text box or over a selection keeps the page's own menu.
- Task 17b: Rename sends `/rename` by the chat's route, after its turn; where the route can't take it, it says why (VS Code's sessions rename in place): Claude Code keeps the name, and Talpy Den keeps none of its own (spec).
- Task 18a: the colour filter is a check menu under a button titled "Filter by Color" in the Chats tab, beside Focus (VS Code's `filter` codicon, `filter-filled` and pressed while a filter is on), ending with VS Code's "Clear Filters"; a check item closes the menu, as VS Code's do. VS Code's view filter is "More Filters..." beside a text box: this one filters by colour alone and has no text, so its title names what it filters by, as VS Code 1.147's own "Filter by Workspace" and "Filter by Inactivity" (its worktree cleanup) do. An account with no chat left, an SSH host's too, says "No red chats among the recent and starred ones" under its usage bars, naming what it looked at (VS Code's Problems view: "No results found with provided filter criteria." and a Clear Filters link): the spec's one line per account. Under a filter the Focus view's heading names it and the other chats that need you ("No red chat needs you · 1 other does").
- Task 18a: a chat's colour is a 3 px stripe on its row's very left edge (left of the pet's bar) and a dot after its name, on a dashboard row, a recent chat's line, a Focus line and Talpy Chat's header (VS Code's Sessions view colours a group's name itself, made to contrast 4.5:1 with its background): the spec's stripe and dot. The dot is VS Code's `circle-filled` drawn 8 px across, smaller than the glyph's own 12 px at VS Code's 16 px icon size (`codicon.ttf`), so it sits by a name as the rows' state dots do. Black's on a dark theme and White's on a light one get an edge in the text's colour, as the menu's swatches (Task 17b), so every colour reads.
- Task 18a: Focus (only what needs you; VS Code has no such toggle in a view) has VS Code's `target` codicon, its Zen Mode icon, and Show everything its `list-flat` (View as List): the funnel was both Focus's and VS Code's view filter's, which the colour filter takes, and VS Code never shows two identical funnels in one toolbar. Plasma and GNOME keep their filter icon.
- Task 18b: the tray's menu lists the chats that need you and those at work, each with a coloured dot (● before the name where the panel draws no icon); VS Code's status item has no menu: the spec's dot per menu item (Q14).
- Task 19b: the dashboard's window has three views (the dashboard, both, the chat area), switched by one button and Ctrl+B in turn. VS Code's Ctrl+B toggles its side bar alone, and Toggle Editor Area Visibility has no key: the spec's "a button and a shortcut" (Q12).
- Task 19b: each view keeps its own window size, the window's place kept (VS Code's window keeps its size): the dashboard alone is a narrow window (Q13).
- Task 19b: the toolbar's first button is Switch Dashboard and Chat Area (VS Code's view title has no such button; its layout controls sit in its title bar): the app's window has no VS Code title bar. Its icon is VS Code's `layout-sidebar-left`, the one VS Code's layout controls show for its side bar, drawn in the pages' line style.
- Task 19b: beside the area, the dashboard and the area are VS Code 1.147's side bar and editor part as its modern UI floats them, cards on a 4 px gutter of `modernUI.shellBackground` (inactive: `modernUI.inactiveShellBackground`), their corners round where they meet it, each with its edge; at the window's edges they meet the window (VS Code's parts have the gutter there too, and its title bar, activity bar and status bar around them), and the area alone is no card: the app's window has no title bar, activity bar or status bar of VS Code's (fix round 1 of Task 15).
- Task 19b: an empty chat area says "Drag a chat here, or choose Add to the chat area in its ⋯ menu." in the middle, at most 320 px wide (VS Code's empty editor area shows its letterpress and a list of keys there, in the same place): the spec's way into the area is a drag or the chat's menu, which the line names.
- Task 19b: in the chat area alone the area has its own Switch Dashboard and Chat Area in its top right corner, with VS Code's `layout-sidebar-left-off` (VS Code's title bar shows its layout controls there, that icon while the side bar is hidden): the dashboard's toolbar is hidden with the dashboard, and the button goes through all three views (Q12).
- Task 19b: Open Talpy Den (the tray's) and Show Talpy Den (the command menu's) show the window in the view it has, the chat area alone too (VS Code's view focus commands show its side bar): it's the window's command; what opens a part of the dashboard (Open Settings, Show Log, a tab the app shows, as the Recap's notification) brings the dashboard back beside the area, as VS Code's focus commands reveal the side bar.
- Task 19b: the dashboard beside the area keeps the width you gave it; a window made too narrow for it and the area's tiles at their least (a tile 280 px wide, the spec's, where VS Code's editor part stops at 220; side by side, theirs added up, as VS Code's grid's minimum: Task 20) narrows it while it is, down to VS Code's side bar's 170, and it comes back as the window widens (VS Code's grid leaves the side bar at the width the shrink left it): one width, the one you set, kept with the area.
- Task 19b (the final review's fix wave): a dashboard-alone window wider than the dashboard's column beside the area narrows to that column's width as the switch to both starts, a moment before the window grows to both's size; each view keeps its own window size (Q13) and the column keeps the width its sash gave it, so the page lays the column out at that width before the window's resize lands (VS Code has no such views: its side bar keeps its width as the window resizes). In a maximized or full-screen window the switch ends at once, with no resize (the app tells the page: `viewSwitchFixed`), and the window takes the view's own size once it's restored.
- Task 19c: Ctrl+W closes the tile with the keyboard, and Ctrl+Tab and Ctrl+Shift+Tab move from it through the tiles in reading order (VS Code: through the editors of a group, most recent first): one chat per tile, no tabs. In the dashboard's part neither does anything to a tile.
- Task 19c: Add to the chat area splits the tile used last, on its right, sized as VS Code 1.147's `workbench.editor.splitSizing` "auto" sizes a group added (a split whose tiles are within 2 px of each other shared evenly again, else the tile halved; a tile closed gives its room the same way, evenly again, else to the one before it), or says there's no room (a tile is at least 280 × 160) in a line at the area's foot (VS Code's Split Editor Right always splits, its grid clamping): the spec's minimum, said rather than clamped (the final review's fix wave).
- Task 20: one chat per tile; dropping on a tile's centre swaps the two chats: a tile dropped there and that tile change places, each with its full or card, and a chat from the dashboard takes the tile's place, its chat leaving the area (VS Code adds the editor to that group's tabs). A tile's frame counts as its centre, as VS Code's tabs take an editor into their group: the spec's.
- Task 20: a drop that would make a tile under 280 × 160 is refused: while you're over it, the overlay shows "There's no room for another tile here: a tile is at least 280 × 160." in the colours of VS Code's drop overlay's prompt (`editorGroup.dropIntoPromptBackground`/`Foreground`), and the drop changes nothing (VS Code's grid clamps silently): the spec's "a drop says so".
- Task 20: dragging follows the pointer by pointer events, with a label of the chat's name drawn as VS Code's drag image (`.monaco-drag-image`, 10 px off the pointer) (VS Code: HTML drag and drop with that image): the overlay at the screen's rate (Chromium's `dragover` comes every 50 ms). It starts where Chromium starts VS Code's HTML drag, past 4 px (Blink's threshold: no display here starts an HTML drag to measure, see `area/drag.ts`). A row's panels (its peek, its question, its subagents) start no drag, so their text stays selectable (VS Code's list rows have no such panels).
- Task 20: "Open in its own window" opens Talpy Chat's window and the tile stays (VS Code's Copy into New Window opens a VS Code window): the spec's.
- Task 20: a tile dragged out of the window and let go there closes and opens its chat in its Talpy Chat window, where that window opens (VS Code 1.147's `workbench.editor.dragToOpenWindow` moves the group into a new VS Code window placed at the pointer): a chat's own window is Talpy Chat's, and the app keeps its place (the final review's fix wave).
- Task 20: every tile's frame has Maximize Tile (Unmaximize Tile while it's maximized, pressed), off while it's the only tile (VS Code shows Maximize Group in the editor title's ⋯ menu, and its toggle among the title's buttons only while a group is maximized): the spec's three buttons on each frame.
- Task 20: a window made smaller than its tiles' minimum shrinks every tile in proportion, none hidden, and a tile under 280 × 160 scrolls (VS Code's grid keeps its groups at their minimum size): this plan's rule for Task 20 ("a window made smaller shrinks every tile in proportion: none is hidden, and a tile under its minimum scrolls").
- Task 20: after a restart, the tile of a chat that's gone (its conversation missing and no list showing it) is dropped without a word: the spec's "On restart, tiles of chats that are gone are dropped".
- Task 21: a tile can be a card, the chat's row, its last lines and a small reply box (VS Code's editors have no such form): the spec's. The frame's first button, Show as a Card (Show in Full while it is one), switches it, with VS Code's `fold` and `unfold` icons; the card's row is the dashboard's own (its ⋯ and its one state button), its menu without Add to the chat area (it's there), as the tile's frame's; its last lines are Claude's last reply's last four as plain text, cut with "…"; its reply box is the chat's own, two lines high, with its send and attach buttons.
- Task 21: a tile's frame is VS Code 1.147's editor group title as a fresh VS Code draws it (its modern UI's connected tabs: 32 px, its strip in `editorGroupHeader.connectedTabsBackground`, the active tab on the editor's ground, its top right corner round, its name in `modernEditorTab.activeForeground` in every tile, the one with the keyboard or not, Talpy Chat's icon before it as VS Code's Talpy Chat tab shows the extension's), the chat its one tab; the tab says more than an editor's name: its state in its row's words and colour with the time its state gives, and the SSH host or container it runs on (VS Code's tab shows the editor's name and a description): the spec's "name, state, host or container, time".
- Task 21: a chat's colour is a 2 px line on its tab's top, where `tab.activeBorderTop` sits (VS Code 1.147's connected tabs draw only their border colour there unless the theme is customized; their 2 px top accent is a dirty editor's): the spec's "its tile frame" in the chat's colour. Black on a dark theme and White on a light one are edged in the text's colour, as the row's stripe.
- Task 21: a tile whose chat waits for you is outlined, 2 px, in the waiting colour, under its colour's line (VS Code marks no group so): the spec's "A chat waiting for you gets a coloured frame, as its row does".
- Task 21: the frame's buttons are Show as a Card, Maximize Tile, Open in its own window, the chat's ⋯ and Close (Ctrl+W), as VS Code's editor title actions (its 22 px action items, `toolbar.hoverBackground`, a checked one on `actionBar.toggledBackground`, a press taking no focus) (VS Code's title has Split Editor Right and More Actions…, and its Close on the tab): the spec's three buttons, the chat's menu from its tile (Task 17b), and one chat per tile, no tab of its own to close.
- Task 21: in a full tile, Talpy Chat's own header has no name, state dot, state or ⋯ (the frame has them); its chat window's header is as it was: one name and one menu per tile.
- Task 21: a tile whose chat is gone (deleted while the area shows it, or its SSH host off the list) says "This chat is gone." with a Close button (VS Code keeps a deleted file's editor open: `workbench.editor.closeOnFileDelete` is off by default): the spec's "the tile says so, with a Close button".
- Task 22: in the chat area alone, Switch Dashboard and Chat Area is the first action of the top-right tile's frame (an empty area: its top right corner, as Task 19b put it), so it covers no tile's control (VS Code 1.147 puts its layout toggles in its title bar, `MenuId.LayoutControlMenu` in `.titlebar-right`'s action toolbar, and a group's own actions in its title's action bar, `.editor-actions`): the app's window has no title bar of its own, and there VS Code's grid has its top-right group's action bar, under the layout controls (Task 22's ruling).
- Task 22: a chat shown in its own window and in a tile is read once, and both get the same answer, read as far back as the place that wants the most wants it: Show earlier in one is shared by the read, but Latest isn't (it gives up only that place's want: the read stays as long as the other place wants, so the place that pressed Latest keeps getting that longer read, and the other's history is left as it is; the final review's rewording), and a bookmark reached in one is that one's alone; each keeps its own scroll (VS Code's two editors of one file share its model, and each reveals its own range of it): the 19c review's ruling, one read while any of its surfaces shows.
- Task 23: the app takes the colours of the theme your VS Code uses when it's one of VS Code's own ten. A theme from an extension gives your preferred theme of the desktop's type (`workbench.preferredDarkColorTheme` or `workbench.preferredLightColorTheme`, Dark 2026 or Light 2026 unless you set one); a preferred theme from an extension gives VS Code's default for it, as VS Code falls back to its default of the type; no VS Code, or no theme set, gives VS Code's default for the desktop's type, as a fresh VS Code shows; `workbench.colorCustomizations` and `workbench.sizeCustomizations` aren't applied, nor a VS Code profile's own settings (VS Code's webviews get any theme's colours, customized, in the profile of their window): the app reads VS Code's default profile's settings, but can't run VS Code's theme extensions.
- Task 23: with Auto Detect Color Scheme off, the app still follows the desktop's dark or light: a theme of the other type gives its partner from the same built-in family (Dark+ and Light+, Dark Modern and Light Modern, Dark 2026 and Light 2026, Dark and Light (Visual Studio), Dark and Light High Contrast), so Dark+ shows as Light+ on a light desktop (VS Code with auto detect off keeps one theme whatever the desktop's mode): the owner's ruling (2026-11-25), that the app follow the laptop's light or dark mode. With auto detect on, or high contrast, the choice is VS Code's own.
- Task 23: the settings page says under its search box which theme the colours are and how it came, naming the desktop's mode: "Colors: Light+, Dark+'s light partner, for the desktop's light mode."; "Colors: Dark 2026, VS Code's default dark theme, for the desktop's dark mode (Monokai isn't one of VS Code's own themes)." (VS Code's settings editor has no such line; its theme is its own): the app's colours come from another program's setting.
- Task 23: the tray's icon and its menu's dots follow the desktop's dark or light, not VS Code's theme: they sit in the desktop's panel.

---

## Self-review

- **Spec coverage:**
  - The chat area:
    - three views, a button and a key, the choice kept: Task 19b;
    - drag into an empty area or onto an edge, move by the frame, close, the layout kept: Tasks 19c–20;
    - the frame's contents, waiting colour and three buttons: Task 21 (maximize and own window from Task 20);
    - full and card, a dropped chat full: Task 21;
    - one tile per chat, tile and window at once, one draft: Tasks 19c–20;
    - a tile's chat that ends, is hidden, is gone or is out of reach: Task 21; restart: Task 20; the core lost: Task 19c;
    - the tree, the swap, the minimum, no cap: Task 20;
    - where things are kept: Tasks 16 and 19b;
    - fast and smooth: Tasks 20 and 22, measured again in 3a's Task 15.
  - The app's colours (Q10, the owner's answer): every built-in VS Code theme, live, with the fallback: Task 23.
  - Colours:
    - given, never default, about 8: Tasks 16, 17b;
    - the stripe, the dot, the window header: Task 18a; the tray: Task 18b; the tile frame: Task 21;
    - Plasma's list: release 4 (Q16); VS Code's list: Tasks 17b–18a;
    - kept with the star and keep going: Task 16; the filter: Task 18a.
  - The menu: everything in it, toggles in place, the row's one button, VS Code's view: Tasks 17a–17b; Add to the chat area: Task 19c.
  - "My calls":
    - Notify me (waiting, done, limits, never): Task 16;
    - Rename by `/rename`, never by name: Task 17b;
    - Move to another account as the hand-over: Task 17b;
    - the tray's dots, `●`: Task 18b.
- **Type consistency across the splits:**
  - `ContextMenu`/`MenuEntry`/`MenuPalette`/`MenuAt` (17a) are consumed by 17b and 18a.
  - `ChatAct` (17b) gains `tile` in 19c.
  - `AreaState` and its kin (19b) are extended by 19c (`tilesOf`, `addTile`, `closeTile`, `rects`, the tile messages), 20 (drops, sashes, `expandTile`, `withoutTiles`) and 21 (`setCard`, `rowOf`).
  - `newestState` (19b) is read by 19c, 20 and 21. `makeWorld`'s `live` (19c) is used by 21 and 22, and `extra` (22) by 22.
- **Pre-flight:** its 33 findings are applied in the tasks above, the split included. Its corrections that touch 3a's plan (F8, F30) and the questions file (F31) are applied there.
- **Gaps ruled on:**
  - the tray listed no chats (Q14);
  - the row's left edge already has the pet bar: the stripe sits outside it;
  - the waiting frame and the colour on one frame: an outline and a top border;
  - "Keep going at a limit": the handover line keeps its state;
  - "the window header" in the app is Talpy Chat's page header.
