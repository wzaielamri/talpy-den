# The app after a week of use (2026-12-02): fixes, checks on your desktop, open questions

Branch `worktree-app-r4`, on top of release 3 (`worktree-app-r3`, 700c7f34). Seven areas were built in parallel, then
merged and checked together. Every suite passes on the merged tree (see "Tests").

## The afternoon's round (your follow-ups)

| You said | Now |
|---|---|
| Ultracode isn't shown as an option | **Ultracode** after Max wherever a new chat's effort is picked (dialog, New Chat…, Talpy Chat's ⚙ line, the setting, Plasma's box); starts as `claude --effort ultracode` |
| A slightly thicker frame | 3 px round a coloured tile, and round a coloured chat window too; the bar's buttons stay clear of it |
| Colour as the row's background in the dashboard | A coloured chat's row (and its Recent and Focus lines) is tinted in its colour, readable in every VS Code theme |
| The tray icon doesn't show the count and doesn't blink | The widget's badge (red: chats that need you; else green: finished unseen) and its blink (while one needs you unseen; three blinks when one finishes); Settings → App → Blink the tray icon |
| Snooze / Mark as done don't reach VS Code and the display | The display: the jobs file now applies them (same rule as the core, checked by shared test values). VS Code: install this branch's `.vsix` (the old one runs its own core, which doesn't know them) |
| The Mark as done icon isn't intuitive | Words: "Marked done · 4m"; no icon |
| Why doesn't the window's title bar go dark | The app draws its own title bar, copied from VS Code's on Linux (its sizes, buttons, colours, focus dimming), with the view switch in it; Settings → Appearance → **Title bar** → The desktop's brings KDE's back |
| Workflows don't show in Talpy Den | A line per workflow under a chat's header (bar, name, phase, agents done/started, time, tokens, as Claude Code's own), unfolding into phases and agents; a "Workflow 2/3" tag on the chat's row |
| Why is Default light | Your global theme (Fedora's) has a dark Plasma style but light application colours; Default follows the application colours, as every app does. Dark: Color theme → Dark, or System Settings → Colors → Breeze Dark |

**Try on your desktop (title bar):** open the app (no KDE frame, dark bar in Dark); drag the bar (also to the top edge
and the side edges for tiling, and a maximized window down); double-click it; resize from every edge and corner (the top
edge too); the middle button shows Restore whenever it's maximized; minimize and bring it back (task bar, tray); Close,
Alt+F4, Ctrl+W, Alt+F3 (KWin's menu still); right-click the empty bar (the app's menu at the pointer); the edges without
KWin's shadow next to other windows; the bars dim when the window loses focus; Title bar → The desktop's.
**Tray:** the badge's number and colour, the blink while a chat waits unseen, three blinks when one finishes.
**Display:** snooze a waiting chat; the display shows it idle at its next check.

**More open questions (choice taken in brackets):** the title bar is left-aligned (VS Code centres it) [left]; a right-click on
the empty bar opens the app's menu, KWin's stays on Alt+F3 [app's]; no "reopen windows now" when the setting changes
[not offered]; a chat window's bar is 35 px, a tile's 32 px [as is]; the snoozed pill keeps the idle colour [as is];
workflow "2/3" counts agents as Claude Code does, not phases [agents]; a finished workflow keeps its line 10 minutes,
then goes under "Earlier workflows" for 24 h [so]; workflow agents' file edits aren't in the Review tab [not added].

## The evening's round

| You said | Now |
|---|---|
| The dashboard comes back on the main screen after the tray hides it | It comes back exactly where it was (maximized and tiled too): a KWin script of the app's remembers its place, as the widget's chat windows are placed. A chat window closed and reopened later is still placed by KWin |
| An indent for the workflow list, as the agents' | An unfolded workflow's phases hang off it on the agents' branch (└), a phase's agents one step further in |
| The tray shows no number when something finishes | Fixed: typing in a chat window counted as looking at the dashboard, so nothing finished was ever unseen. Now only the dashboard's own window, focused, counts |
| Move slowly while working; colour? | Talpy glances every 1.5 s while a chat works (never while locked or idle); Settings → Appearance → Tray icon: Plain (default) or Colored |
| Is the app still fast when hidden? | A working chat window drew 10–20 frames a second, also behind other windows (Wayland can't tell it's covered). Now 4, about half the CPU; hidden and minimized-by-the-app windows draw nothing (tested) |

**Known gap:** a window minimized by KDE itself (task bar, shortcut) isn't told to the page: Chromium 156 reads KWin's
"suspended" state but doesn't turn it into the page's visibility. KWin sends such a window no frames, so it should draw
nothing anyway; the app still counts it as seen. A fix would watch minimize through the app's KWin script.

**Try:** tray hide/show on each screen, maximized, tiled; the green number when a chat finishes while you type in another
chat's window; Talpy glancing while a chat works; the renderer's CPU with a working chat window open (it was 15–21%,
expected about 6–8% now).

## What changed (your list → what it does now)

| You said | Now |
|---|---|
| Colour mode only light, though the desktop is dark | Settings → Appearance → **Color theme**: Default / Light / Dark. Cause: your Plasma style is Breeze Dark but the apps' colours are Breeze Light, so the desktop reports "light". |
| Where are the setting tabs, why all the same | The settings page lists its sections at the left (a row of tabs in the narrow dashboard window), the current one marked; headings stand out. |
| Chat colours aren't clear | A chat's colour tints its bar and frames its tile. |
| Filter by colour shows names only | Each colour's dot before its name. |
| Tray icon invisible | It takes the panel's colours (Plasma style), as the widget's does. |
| Close the chat's window when it's added to the chat area; don't move the main window | Done. The dashboard is no longer hidden and shown again on Wayland when it's raised from another of the app's windows. |
| Diff tab slow | Compared ahead when a turn ends, kept until something changes, and git is asked once per folder (a large review: 1.8 s → shown at once). |
| View switch hidden in "only chat" | Three buttons at the window's top right in every view (Dashboard / Dashboard and chats / Chats), plus a right-click menu. |
| Show earlier jumps to the top | It keeps your place. |
| Chats that need input → done | **Mark as done** and **Snooze** (1 h, 3 h, until tomorrow 9:00, until it changes) in the chat menu; undo from the same menu. |
| Card view looks like copied text | The card shows your last message, Claude's reply rendered (markdown), faded where cut, and what the chat does now. |
| Deep Dig bubble far down | Over Talpy's head (Plasma too). |
| Run feet too fast, not in step | Feet take turns, 2–3 strides a second with the speed. |
| Right-click on the chat's top bar | Opens the chat's menu. |
| Option: open chats in the app or a window | Settings → App → **Open chats in**: their own window / the chat area. |
| Pictures: save as? | Yes: **Open** and **Save as…** on each picture's line and its right-click menu. |
| "Keep going after limits" cut off | Fixed in every menu. |
| Open image missing | Open is on the picture's line now, SSH host chats too. |
| Notification icon wrong | Talpy Den's icon. |
| Time/Copy block selecting text | They sit above the message and step aside while you select. |
| Offer Choose folder when no folder yet / the new-chat list is cluttered | A **New chat** dialog: task, one folder field (Choose a folder…, Home), Open in, model/effort/mode chips, Start. VS Code keeps its quick pick. |
| Tab plus toolbar looks like stackable tabs | One bar: name, state, machine, tools, tile buttons. |
| Width doesn't go full screen | The conversation fills the window; Settings → **Chat width** brings back the column. |

## Please check on your desktop (things no test here can see)

1. **Add to the chat area** from a chat window's ⋯ (dashboard showing "Dashboard and chats"): the chat window closes,
   the dashboard doesn't move, it comes to the front with the tile, typing goes into the tile.
2. The same with the dashboard behind another app, and with the dashboard alone (it becomes "Dashboard and chats" where
   it is).
3. Drag a row whose chat has its own window into the area: the window closes once the tile shows.
4. Ctrl+Tab between two chat windows: each comes to the front where it is.
5. If any of 1–4 brings the dashboard up without the focus (its task bar entry flashing), KWin refused it: say so, and
   whether *Focus stealing prevention* is above Low in System Settings.
6. The **tray icon** shows on your dark panel; switch the Plasma style to Breeze (light) and back: it follows.
7. A **notification** shows the Talpy Den icon.
8. **Color theme** → Dark: every window turns dark at once.
9. A picture's **Save as…** opens KDE's save dialog in Downloads; **Open** opens your image viewer.
10. The Review tab of a chat that changed files opens at once.

## Open questions (the choice taken meanwhile in brackets)

**New chat dialog**
1. Model/effort/mode chips apply to this chat only. Keep them for the next chat instead? [this chat only]
2. Starting in the background / after the limit / later lives in Start's ▾, not a fourth Open-in button. [▾]
3. The dialog opens on the default account, not the last one used. [default]
4. Ctrl+V of a picture into the task box isn't there. [left out]

**Chat bar, colour, width**
5. Waiting on a coloured tile: orange outline outside the colour frame, and the state pill filled orange. Or should
   waiting replace the colour frame while it lasts? [both]
6. Tint strength: 30 % of the colour on dark themes, 18 % on light ones (more makes light themes' text hard to read).
7. *Readable column* in ⋯ switches every chat, not just one. [every chat]

**Chat area**
8. The view switch sits in the chat area's own 32 px bar ("Chat area · N chats") whenever the area shows, so it never
   jumps. Keep the bar, or float the switch in the corner? [bar]
9. **Open chats in** is under App, not Chats. [App]
10. The card shows the reply from its start (the closing question pulled out under it). Show the reply's end instead?
    [start + question]
11. The card repeats the chat's name/state (bar and row). Drop it from the row in a card? [kept]
12. Adding to the area closes the window at once, no undo (Open in its own window brings it back). [at once]

**Mark as done / Snooze**
13. "Until tomorrow" is tomorrow's date at 9:00, even after midnight. Or the next 9:00? [tomorrow's date]
14. "Done · 4m" counts from when you marked it. [from the mark]

**Settings, tray, notifications**
15. Sections as tabs in narrow windows (VS Code hides them). [tabs]
16. The tray's right-click menu dots follow the apps' colours. Is that menu light on your desktop? If dark, they
    should follow the panel too (one line).
17. Notifications use the app icon; Talpy in a pose per kind (as the widget) is possible later. [app icon]
18. Clicking a section during a search scrolls to it (VS Code filters). [scroll]

**Pictures, hover tools**
19. The hover tools above a message add ~8 px above replies. [kept]
20. Your own pasted pictures don't get Save as…. [not added]
21. Opening an SSH host's picture opens its kept copy (named by a hash). Copy it to its real name first? [kept copy]

**Games**
22. Run stride pace: 2 a second at the start, ~2.8 at top speed, 3 at most. Faster or slower?
23. The cookie chase keeps 2 strides a second whatever his speed. [as is]

## Tests (merged tree)

- core: 763 tests, all pass (one timing test needs the CPU to itself: it failed once while other suites ran, and
  passes alone).
- VS Code: 530, all pass.
- app: 278, all pass one file at a time (`node --test --test-concurrency=1`); with every file at once, a different
  timing test flakes each run, as before this round.
- Python: 1902, all pass (9 skipped: real-time scrolling, on request only).
- Fixed on the way: the palettes regenerated from VS Code 1.148; three tests that failed only on this machine (a
  Wayland session, the installed app's units, VS Code 1.148's minified names).
