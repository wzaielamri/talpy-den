# Using Talpy Den

## What a click does

| Where | What it does |
|---|---|
| Panel icon | Left-click opens the popup, middle-click refreshes. Right-click: *Refresh*, *Show Hidden Chats Again (N)* (and *… Plans …*, *… Memories …*, *… Projects Again (N)*, each while something of that kind is hidden), *Go to the Chat That Needs You* (when one does), *Play Peekaboo with Talpy*, *Run with Talpy*, *Dig with Talpy* and *Playful Talpy* (with the pet on; the run and the dig not on the desktop or with less motion), *Open Usage Page on claude.ai*, the *Default Account* (with two accounts or more), and the settings. |
| The popup's top row | The tabs, then Focus and Find a chat (on the first tab), SSH hosts, Refresh (on the Recap, Permissions or Projects tab it reads that tab again too: they have no button of their own for it; the Recap once more when the plan usage it fetched has come in), and the gear: the settings (in the system tray, the tray's own heading has that button). |
| The big Talpy | Click its headline (*… needs you*) to go to that chat. Click it to pet it (four quick clicks: he laughs, *Let's play!*, and a game starts, asleep too: he grumbles at the first three, then wakes up for it; *Play Peekaboo with Talpy*, *Run with Talpy* or *Dig with Talpy* in the right-click menu, or VS Code's **⋯** menu, start that one; in the run, click, tap, Space or ↑ to jump, hold ↓ or the right button to dig; in the dig, he goes where the pointer is over his stage, or ← and → steer him), double-click to make it dance, drag it out of its burrow (it hangs on for a second), or push it down into it (a drag that starts downward: it hangs on and pushes back, sinking a little, until you hold it down for a second or push on and it gives in; let go before that and it springs back up; back up or sideways, you pull it out instead, and back down before it's out, you push it in again). Double-click its stage a little away from it for a cookie: it runs after it as you drag the cookie around (let go and it floats down; pick it up again any time), and eats it. With *Playful Talpy* off (settings, or the right-click menu; in VS Code and the app, **Talpy: Quiet** in the **⋯** menu), Talpy only shows what your chats do: no tricks or props, no jokes, no cookie (one that's out vanishes in a puff, and he digs in where he is). |
| A chat's name | Jumps to the chat: its terminal tab, its VS Code window, or a terminal attached to the background chat. |
| The line under a chat | Unfolds your last prompt, Claude's reply, the chat's tasks, and buttons that compare what it changed (all of it, or its last turn). |
| **±3** next to a chat | Opens the chat's **Review** tab in Talpy Chat: the files it changed, each with its diff; **Open All in VS Code** there compares them all side by side (the app and VS Code; the Plasma widget compares them in VS Code at once). |
| An account's token line | Unfolds its last 14 days: tokens per day, chats, prompts, busiest folders and models. |
| Talpy Den's keyboard shortcut | Goes to the chat that needs you (in its own window, or in Talpy Chat: Settings → Notifications), else opens the popup (set the key in the settings, on the Keyboard Shortcuts page). The app has its own, **Ctrl+Alt+Shift+C** unless you set another (its *Shortcut key*, below; on GNOME with Wayland, none until you enter one): the same chats, else its dashboard. |
| Hovering a chat | Its row is shaded (a recent chat's, a plan's or a memory's line too, as in VS Code and GNOME). ■ stops or interrupts a chat (it asks first; for a chat that keeps going, also whether to turn that off), the hide button (a struck-out eye) hides a finished one, the trash button deletes it to the Trash (it asks first), and the share button shares a chat with your other accounts. The buttons also show while the chat's name or one of them has the keyboard's focus (Tab gets there), and on a touch screen when you press and hold the row. |
| A chat's pet | Opens its chat. |
| The speech bubble with a plus next to an account (**New chat**; in VS Code and the app, **New Chat…** at the top asks with whom) | A field for what Claude should do (optional), then the account's recent folders and **Choose folder…** (an SSH host's: its home folder instead). Click one for a new chat there: in Talpy Chat, a terminal or VS Code (the **Open in** switch at the top of the list) or, with a task and **In the background**, as a background chat. With Talpy Chat, a folder Claude doesn't trust yet starts in a terminal; one you pick with **Choose folder…** asks first whether you trust it, and yes opens it in Talpy Chat. |
| *Recent chats* | Unfolds the account's older conversations, newest first, a page at a time (as many as the *Recent chats* setting; **Show N More** under them for more, and the title says how many of all show: *Recent chats (5 of 23)*; folded again, it starts over). Click one to reopen it, in a terminal or in VS Code (the switch at the top of the list). Hovering one, the trash button deletes it (it asks first). |
| *★ Starred chats*, *★ Starred plans* | The chats and plans of the account you starred, however old, newest first, a page at a time as *Recent chats*. |
| A plan (under *★ Starred plans*, or in its project in the **Projects** tab) | Click it to open it. Hovering one: ▶ carries it out in a new chat, ◀ goes back to the chat that made it, **Move to Project…** (a page with an arrow out of it) puts its file into a project's own plans folder, the share button shares it with your other accounts, the hide button hides it and the trash button deletes it (both ask first). One in a project's folder has **Move Back to …** (its account; an arrow into the page) instead of sharing. *chat gone* where its folder would be: the chat that made it went before Talpy Den saw it, so its project isn't known. |
| Dragging a chat's row, or a recent chat's line (the app) | Anywhere but its buttons, into the chat area: into an empty area it fills it; onto a tile's edge it splits that side; onto a tile's middle or its bar it takes that tile's place. VS Code's drop overlay shows where; one that would make a tile smaller than 280 × 160 says so and does nothing. Escape cancels. |
| Dragging a tile by its bar (the app) | Moves it, as a chat's row drops; onto another tile's middle the two change places. A double-click on the bar makes it as large as it can be, and again shares the area evenly. |
| Dragging the line between two tiles (the app) | Resizes them, stopping at a tile's least size (280 × 160); a double-click shares them evenly. |
| A tile's Show as a Card / Show in Full (the app) | Shows the tile as the chat's card (its row, the last lines of Claude's latest reply, a small reply box) or as the whole Talpy Chat; the draft and its pictures stay, and the app keeps the choice. |
| Dragging a plan by its name in the **Projects** tab | Onto another project's card (it lights up; near the top or bottom the list scrolls): asks to move the plan there, at the top of that card. Dropping it on its own project or outside a card does nothing. |
| The question before a plan moves | Where it goes; *Keep this project's new plans there too* (checked: the project's `.claude/settings.local.json` names `.claude/plans`, so Claude's chats there find the plan; unchecked, they won't find it by its name); whether git would show it; **Keep Both** or **Replace** when a plan of that name is there. **Move** moves it; Esc, **Cancel** or a click anywhere else leaves it (Enter doesn't move it). |
| **Plan ↗** next to a chat | Opens the plan that chat wrote, to read. |
| **✎** next to it, or in a plan's row | Opens the plan's Markdown file to change it (your text editor; VS Code if the settings open plans there). |
| **↩ Send to Claude** next to a chat | You changed its plan: sends your changes to the chat, which revises the plan. |
| The account's `CLAUDE.md` (its last line: *Your instructions for every chat on this account*) | Click it to read it, ✎ to change it. |
| A memory (in its project in the **Projects** tab) | What Claude remembers: click one to read it, ✎ to change it, the hide button to hide it, the trash button to delete it (it asks first). |
| **Continue on …** under a chat (Plasma; in VS Code and the app, **Share or Move to Another Account…** in its ⋯ menu) | A usage limit stopped it: continues it on that account, which has room left. |
| **Go On at …** under a chat | A usage limit stopped it: it goes on by itself in the background once the limit resets (click again to cancel). In *Recent chats*, its **Limit** tag does the same (in VS Code and the app, its ⋯ menu). |
| **☆** next to a chat, a recent chat or a plan | Stars it: the account lists it under *★ Starred chats* or *★ Starred plans*, however old it is. **★** unstars it. |
| **Keep Going** under a chat | The same, and again after every later limit, until you switch it off: a turn that ends by itself doesn't end it (in *Recent chats*: **↻**). Click the **↻ Keeps going** tag (beside the chat's name, and in Talpy Chat's header), or the row's ↻ (on while it keeps going), to switch it off (hiding the chat does too). Red, it says why: *(gave up)* or *(can't go on now)*, with more in its tooltip. |
| A queued task under an account (in VS Code and the app, under a machine) | Starts it now, or cancels it (it asks first when it has text you wrote). A chat's go-on isn't listed there while the chat has a row: its **Goes on at …** tag says it. |
| **⚠ Same files** next to a chat | Goes to the other chat that changes the same files. |
| Filter button at the top (**Focus**) | Shows only what needs you, the chats that finished a turn you haven't looked at yet and one line for each chat at work; **Show Everything** goes back. |
| *Context 31% used* in Talpy Chat's header | How much of the chat's context is used, up to where Claude compacts it on its own (auto-compact), counted as Claude Code counts it; its bar and color turn to the warning color from 70% and red from 90% or once Claude Code says it's close. A chat's row says it too (*31% used*). Hover it for the tokens used and where Claude compacts it; click it: **Compact Now** (with what it must keep), or **Continue in a New Chat…** (Claude's handoff note, put in a new chat's box). |
| *8m 12s · 58 steps* on Talpy Chat's working line | While Claude works: the time since your message and the steps (tool calls) it took since. |
| **Copy** on a message in Talpy Chat | With the pointer on it, beside its time: puts Claude's reply on the clipboard as Markdown, as Claude wrote it, all of it (one Talpy Chat shows cut is read whole first), or your message as you wrote it; *Copied* once it's there. |
| The ribbon on a message in Talpy Chat (**Bookmark**) | With the pointer on it, beside **Copy**: bookmarks Claude's reply or your message (or Ctrl+D; again, the bookmark goes), and its dot (your ›) becomes a ribbon. The ribbon and count at the right of the tabs (Ctrl+Shift+B) list the chat's bookmarks on the side, in the chat's order, each with its first words: a click goes to it, however far back (one further back than what's shown is read first; past the newest 2000 steps, the part of the chat around it shows on its own, with **Show Later** and **Back to Latest** at its end), × removes it; Alt+↑ / Alt+↓ go to the one before / after what you read. |
| *↓ Latest* at the bottom of Talpy Chat | Whenever the conversation isn't at its newest part (after a bookmark, a search's match, scrolling up): goes back to it. *↓ 2 new* when new messages came in below meanwhile. Read further back for a bookmark or with **Show Earlier** (past the newest 2000 steps: the part of the chat before them, shown on its own), the chat is read as at first again once the button (or Ctrl+↓ / Alt+↓ past the last message or bookmark) takes you back, so it stays quick; scrolling back down by hand keeps what was read. |
| *Since you last looked: …* under Talpy Chat's conversation | A chat that went on without you, opened again: what it did since a Talpy Chat window last showed it (or since your last message): its steps, the files it changed, whether its tests passed, whether it waits for you; hover it for the files and the test command. A click goes to where you left (on the Steps tab, the first step since); scrolling, sending or × closes it. **Recap** asks Claude for a recap of it (`/recap`), shown under the line; Claude's own, when it wrote one, shows there at once. A thin *New since 14:32* line in the conversation marks where what came in since begins. It counts as seen once all of it has been in view for a moment with the conversation at rest, on that tab (a glimpse while scrolling past doesn't count); once seen, it goes when you've been at the newest part for about 10 seconds. It goes at once when you send a message, and when you hide the window (minimize it, or another VS Code tab comes in front): back with new items, it's at the new point; back with nothing new, there's none. |
| **Stop** on Talpy Chat's working line | While Claude works: stops what it does now, as Esc in its terminal; the chat stays and takes your next message. For a chat in tmux or in the background; elsewhere the line's tooltip says where to stop it. |
| A chip above Talpy Chat's reply box | Once Claude's turn is over: sends that reply, as if you typed it (an answer to Claude's question, or what you usually reply then). Shift+click, or *Edit Before Sending* on its right-click menu: in the box first; Alt+1…4: the first to the fourth; *Don't Suggest This* (right-click, one of your usual replies): never again. In the box, Tab or → takes the gray rest of a usual reply you started typing. |
| A `/` command in Talpy Chat's reply box | The list as you type offers Claude's commands, yours and the project's. Most run from here, and what they print shows under them. **Open in a Terminal** (tagged *Terminal* in the list): one that needs Claude's own panel or dialog (`/config`, `/btw`…) opens in the chat's terminal, typed in for you to press Enter there, else on the clipboard to paste there (in tmux, while it still stands in the chat's prompt, a message isn't sent behind it: Talpy Chat says so). `/model` and `/effort` list the models or effort levels: the one you pick is for that chat alone (a chat in a terminal: Claude's own, there). **Open Permissions** (`/permissions`, tagged *Talpy Den*): the Permissions tab. Grayed: it can't run on that chat, and the line under the box says why. |
| Microphone in Talpy Chat (**Dictate**) | Records your reply and writes it into the box (click again to stop); the first time, it offers to set dictation up. |
| Magnifier at the top | Finds a chat by the words in its name, folder or your prompts, and project folders, plans and memories with those words. |
| Hosts button at the top | Picks the SSH hosts and containers to show; **Reload** reads `~/.ssh/config` and the container lists again, the picker staying open (*Reloading…* until they've answered). |
| The eye button next to an SSH host's name | Shows that host's hidden chats, plans, memories or projects again. |
| **Start** at a stopped container | Starts it (`docker start`), then shows its chats. |
| A project in the **Projects** tab | Click it to open it: its open chats, Claude's last recap of it, its chats, plans and memories, a page at a time. The speech bubble starts a new chat there; the hide button (a struck-out eye) hides it from the tab (nothing is deleted); right-click → *Show Hidden Projects Again (N)* brings it back. |
| A project in the Recap's *What got done* | Opens it in the **Projects** tab. |
| **Sign In…** (the Plasma widget: **Log in…**) at an account | An account that isn't signed in (a new one, or one you signed out of): a terminal opens with Claude's own login. |

## Talpy Chat's keys

**?** in an empty reply box lists them all. Buttons' tooltips name their keys. The same in VS Code (each a command there, see [VS Code](vscode.md); Cmd for Ctrl on a Mac).

| Key | What it does |
|---|---|
| Enter / Shift+Enter | Send / a new line; Enter again in the empty box: the message waiting goes now |
| Ctrl+Enter | Send Now: while Claude works, without the 5 s wait; in an empty box, the message waiting goes now |
| Alt+Enter | Send When This Turn Ends |
| Ctrl+Shift+Enter | Send, Go On in the Background (a terminal that takes no text); Go On in Talpy Chat for a chat last open in VS Code's Claude panel |
| Ctrl+L | Clear the box (Ctrl+Z brings it back) |
| ↑ / ↓ | Your earlier messages (↑ in an empty box: a waiting one back first) |
| Tab or → | The gray rest of your usual reply |
| Alt+1 … Alt+4 | A suggested reply (with Shift: in the box first) |
| Alt+Y / Alt+A / Alt+N | Allow Once / Always Allow / Deny… what it asks (a plan: Approve / Approve, Accept Edits / Keep Planning…; questions: Send Answers / – / Decline…) |
| PageUp / PageDown | Scroll the conversation a page, from the box too |
| Ctrl+↑ / Ctrl+↓ | Your previous / next message (past the last: the end) |
| Ctrl+D | Bookmark the message under the pointer (else Claude's last reply, or the message at the top of what you read); again, the bookmark goes |
| Ctrl+Shift+B | The chat's bookmarks, on the side: a click goes to one; again, hides them |
| Alt+↑ / Alt+↓ | The bookmark before / after what you read (past the last: the end) |
| Ctrl+F | Search the chat: a find bar over its top right; Enter or F3 the next match, Shift+Enter or Shift+F3 the one before, Esc closes it |
| Ctrl+O | Unfold every long message, reply and output, and your answered questions and plans; again, fold them back |
| Ctrl+1 / Ctrl+2 / Ctrl+3 | The Chat, Steps and Review tabs |
| Ctrl+T | Show or hide the chat's tasks |
| Ctrl+Shift+C | Copy the last reply, as Markdown (all of it) |
| Ctrl+C | Copy what you selected, across messages too |
| Ctrl+A | In the conversation: select every message (in the reply box: all of its text) |
| Ctrl+= / Ctrl+- / Ctrl+0, Ctrl+wheel | Text size |
| Ctrl+Shift+O | Open Its Window (a background chat: in a terminal) |
| Ctrl+W | Close Talpy Chat's window |
| Ctrl+Tab / Ctrl+Shift+Tab | Your other Talpy Chat windows, the last one in front first |
| Ctrl+B | In the app's dashboard window: the dashboard, the dashboard beside the chat area, the chat area alone, in turn (VS Code's key for its side bar) |
| Ctrl+P | In the app's dashboard window: Find a Chat, its field where the search box in its title bar is (VS Code's Quick Open key) |
| Ctrl+F | In the app's dashboard (not in a tile): Find a Chat |
| Ctrl+= / Ctrl+- / Ctrl+0 | In the app's dashboard (not in a tile): zoom every window of the app in, out, or back to 100% (the Zoom setting; in VS Code, Zoom sizes Talpy Den's text, and VS Code's own zoom sizes everything) |
| Esc | Closes what's open first, one a press: a menu, the big picture, the `/` and `@` list, the find bar, the bookmarks, the list of keys, the gray completion; then, in an empty box while Claude works, **Stop** |

Select words in a message for **Reply to This**: they go in the reply box as a quote (`> …`), the cursor under it; **Explain This**, beside it, asks about them as a side question instead, in the side questions panel (the speech bubble with a question mark in the header), where you can also ask about the chat without adding to it. Right-click a message for *Ask from Here*: side questions then see the chat from that message's turn on, not all of it (less to send on a long chat); a line in the chat marks where, the line under the box says how many tokens that is, and × there goes back to the whole chat. A click on a side question's › folds it to its question (again: unfolds it). **Right-click** the conversation for *Copy* (what you selected), *Quote in Reply* (the same), *Copy Message* (the one you clicked, as its Copy button: a reply as Markdown), *Bookmark Message* (*Remove Bookmark* once it is) and *Select All*, or the reply box for *Undo*, *Redo*, *Cut*, *Copy*, *Paste* (a picture too, as Ctrl+V) and *Select All*; each item names its key.

## Settings

Right-click Talpy Den's icon → **Configure Talpy Den…**, or the gear at the end of the popup's top row. The settings come in pages, the same categories in the same order as GNOME's and VS Code's settings (VS Code adds *Agents*, for other coding agents, before *Advanced*): *General*, *Chats*, *Notifications*, *Usage & limits*, *Talpy*, *Recap*, *Hosts* and *Advanced*, then *Accounts* (below) and Plasma's own *Keyboard Shortcuts*.

### General

The chat list, then the panel icon.

| Setting | Default | |
|---|---|---|
| Recent chats per account | 5 | How many show at a time in *Recent chats*, *★ Starred chats* and *★ Starred plans* and a project's lists (**Show N more** for more); 0 hides *Recent chats* |
| Keep finished background chats | 24 h | 0 hides them right away |
| Tokens | on | Token totals |
| Usage | on | The default account's 5-hour usage next to the icon |
| Icon | on | Blink while a chat needs you (until you open the popup), pulse when one finishes |

### Chats

Where chats open, new chats, permission prompts, Talpy Chat.

| Setting | Default | |
|---|---|---|
| A click on a chat opens it in Talpy Chat | on | Off: in its terminal or VS Code tab. Where new and recent chats open, Talpy Chat, a terminal or VS Code, is the *Open in: Talpy Chat \| Terminal \| Claude Code panel* switch at the top of their lists (Terminal unless you pick another); the model, effort and permission mode a new chat starts with are picked in its new-chat box, or in Talpy Chat's ⚙ line |
| Talpy Chat text | in your terminal's font | The conversation and your reply in Talpy Chat, as Claude's terminal shows them: in the font of the terminal Talpy Den opens chats in (else a fixed-width one), or in the desktop's font. The size: **A−** / **A+** in the window |
| Answer permission prompts from Talpy Den | off | The hook that lets rows, the pane and notifications answer permission prompts and Claude's questions (see [Features](features.md)); changes Claude's settings at once. Without it, a chat in tmux is answered with its dialog's keys, where **Always allow** is offered only for an edit, as **Allow All Edits**: what a command's *don't ask again* lets through only Claude's dialog says, so you choose that in the chat |
| Keyboard answers | off | Two global shortcuts that answer the Claude chat on this computer that has waited longest for a permission, from anywhere: **Meta+Alt+Y** allows it once (a plan: approves it), **Meta+Alt+N** denies it (a plan: keeps planning). Never a prompt that came in the last two seconds, which you may not have seen (*A prompt just came: look at it first*), nor one whose chat no longer waits for it (answered there a moment before), nor one of a chat you put aside (*Snooze*, *Mark as Done*). Other agents' prompts aren't theirs to answer: the app's and VS Code's commands *Allow the Oldest Prompt* and *Deny the Oldest Prompt* take those too. They take *Answer permission prompts from Talpy Den*; pick other keys in System Settings → Shortcuts → Talpy Den. The app's *Keyboard answers* (Settings → Chats, on KDE Plasma) is the same switch: on in one, on in the other |
| Old chats: deleted by | Claude Code's own cleanup | Who deletes old chats and plans. **Claude Code's own cleanup:** when it starts, Claude Code deletes every chat, and every plan of an account's plans folder, older than its `cleanupPeriodDays` (30 days unless set), starred or not, for good. **Talpy Den, keeping what you starred:** once a day Talpy Den deletes the chats you haven't used for the days you pick (*Not used for*, 30 by default), with their undo history and files, and finished background chats, and moves old plans to the Trash; what you starred stays, and so do chats that are open, queued or keep going, or that you moved to another account within those days, and a plan while its chat stays. On an SSH host or in a container, that's so for what any computer that shows it starred, queued or keeps going, whichever computer's cleanup runs there. Meanwhile Claude Code's own cleanup is off on every account (`cleanupPeriodDays` 3650), here and on the SSH hosts and containers shown; choosing it again (or uninstalling) puts it back. Choosing Talpy Den's, or fewer days, first says what its first run deletes and asks; choosing Claude Code's again asks first when it would delete what Talpy Den keeps (a starred chat older than its days). Below: what its next run would delete, each place's last run, and any project or managed settings that still have Claude Code clean up there (Talpy Den doesn't change those). Changes at once, for GNOME and VS Code too |
| Suggest replies | on | Chips above Talpy Chat's box once Claude's turn is over (the answers to its question, your usual replies after a turn that ended the same way) and what you type completed in gray; off, nothing is read for them. *Suggest Hidden Replies Again* brings back the replies you hid |
| Dictation language | auto | The language you dictate in (`en`, `de`, `fr`…), or auto to let whisper tell; below it, set up dictation, download, delete or pick a speech model, or remove faster-whisper |

### Notifications

When to notify, sounds, while you're away, the keyboard shortcut.

| Setting | Default | |
|---|---|---|
| Notify | both on | When a chat needs input, and when it finishes a turn… |
| …if the turn took at least | 30 s | …that ran at least this long |
| Sound | on, 70% | Sounds for needs input / finished / failed or stopped (a usage limit or an expired login stopped a chat): from your sound theme, a file, or none |
| While you're away | on, 5 min | Once the screen has been locked this long, one notification sums it all up when you're back |
| Phone | off | Meanwhile, send chats that need you (and, if you like, ones that finish) to your phone with KDE Connect: every paired phone that's reachable, or the one you pick; *Send a test* tries it. The app has the same as *Phone while away*, *Phone finished* and *Phone device* (its phones listed once you scroll to it), with **Send a Test**; the widget's values come over at the app's next start |
| Keyboard shortcut | goes to the chat, in its own window | Opens the popup, or goes to the chat that needs you in its own window or in Talpy Chat (three choices); the key itself is set on the Keyboard Shortcuts page. The app's are *Shortcut goes to chat* (off: the key shows the dashboard, or hides it when it's in front), *Shortcut opens Talpy Chat* and *Shortcut key* (Ctrl+Alt+Shift+C; empty, none), which is taken once you leave the field, never while you type: on Plasma's Wayland each new key is asked for (*Global Shortcuts Requested*) and kept in System Settings → Shortcuts → Talpy Den beside the ones before, so change it there once it's taken. On GNOME with Wayland it's none until you enter a key: GNOME asks to allow it (*Add Keyboard Shortcuts*) at each start until you add it, then keeps it in Settings → Apps → Talpy Den |

### Usage & limits

| Setting | Default | |
|---|---|---|
| Usage cap | off (90% when on) | Once an account's 5-hour or weekly window reaches it, the account's chats at work on this computer are stopped, once in that window (in tmux and VS Code's Claude the turn is interrupted and the chat stays open); queued tasks wait for the reset; the cap pauses a chat that keeps going: Keep going stays on, and it goes on after that window resets. With different caps in Plasma and VS Code, the lower one wins: the copy with it looks after the chats that keep going, stops what's at work once a window reaches it and holds that window until it resets; meanwhile every front end shows the account at the cap, and queued tasks and go-ons wait for that reset. The hold ends sooner once that window has really reset (read as reset, a new window, or below 50% in a reading newer than the hold: never on a reading that only dips below the cap), or once that copy's cap is turned off or set to another value. Chats you start or answer yourself afterwards aren't stopped again |
| Fetch plan usage older than | 5 min | VS Code's Claude Code panel runs no status line, so its chats don't bring plan usage up to date: while one of an account's chats works and its numbers are this old, Claude Code fetches them (`claude -p /usage`, as `/usage` does: no tokens, no chat saved), at most this often; on SSH hosts too. 0: never |

### Talpy

| Setting | Default | |
|---|---|---|
| Pet | on | Talpy in the popup and in notifications |
| Playful Talpy | on | His tricks and props, jokes, cookies and games; off, he only shows what your chats do (his moods, his lamp and quiet moves), and a game or a cookie that's out ends at once. Also in the right-click menu |
| Chat pets per account | 5 | 0 keeps only the big Talpy. VS Code's and the app's *Chat pets* counts them per machine |

### Recap

| Setting | Default | |
|---|---|---|
| Monday recap | on | On Mondays, sum up the last 7 days in a notification (it opens the Recap) |
| Amounts in | US dollars | The Recap tab's amounts: US dollars (Claude's API prices), or another currency at the European Central Bank's rate of the day |
| Keep a history beyond Claude's 30 days | on | The Recap's **Overall** keeps the numbers of chats Claude Code has deleted, and your plan's windows that ended for 90 days. Unticking it asks first when the history holds such chats or windows, since they go for good; **Delete Saved History…** starts it again (the windows go too). The other coding agents' turns, which the app's and VS Code's Recap counts, go with it: unticked, the ones older than 30 days, and all of them with **Delete Saved History…** |
| Suggest rules for the permission prompts you answered | on | The Permissions tab offers rules that would have let those prompts through, each with **Allow**; off, it only counts the prompts |

### Hosts

SSH hosts and containers are picked with the hosts button at the top of the popup.

| Setting | Default | |
|---|---|---|
| Check SSH hosts every | 30 s | Containers too |
| Plan usage on SSH hosts | once per account | An account on this computer and a host (or on two hosts) shows its plan usage where it's listed first, with the newest numbers of them all; or on every host, or on none |
| Show containers | on | Docker, Podman and nerdctl containers in the hosts picker; off, no container engine is asked anything (the picked ones stay picked) |
| List containers active in the last | 30 days | Stopped containers started or stopped in these days are listed with the running ones; 0: only running ones |

### Advanced

How often Talpy Den checks, extra Claude folders, where plans open.

| Setting | Default | |
|---|---|---|
| While a chat works, check every | 2000 ms | How often a working chat's line (what it's doing) is brought up to date; grayed out with live mode on, whose steps show as they happen (a working chat is checked every 6 s then) |
| While no chat works, check every | 20000 ms | For what changes while no chat does anything: plan usage and its forecast, a usage limit resetting, a queued task coming due, a Claude that crashed. A chat that starts, ends, starts working, asks for something or finishes its turn shows at once either way |
| Live mode | off | A hook that notes each step of each chat as it happens (Claude doesn't wait for it), so rows, the pane and the line under the big Talpy follow every tool call; changes Claude's settings at once |
| Extra config dirs | – | Claude config folders besides `~/.claude` and `~/.claude-*` |
| Open plans and runs in | Okular if installed, else your browser | Plans and subagent runs (Markdown): in Okular, your browser (a page Talpy Den makes), VS Code (in a tab of the Talpy Den extension for VS Code, 1.13 or newer), or your app for Markdown files |

## Claude accounts

The **Accounts** page of the settings (on GNOME, the *Accounts* tab of its settings) lists the Claude accounts on this computer, or with **On:** those of an SSH host you picked in the popup: each one's folder, whom it's signed in as (Claude's own `claude auth status` says), whether it's the default, whether plain `claude` or VS Code's Claude runs on it, and its running chats. It works with one account or many, with `~/.claude` as a folder or as a link to one of them, with or without VS Code. The app has them in its settings' **Agents** section, on Claude's card, with **On** for the SSH hosts and containers its dashboard shows: **Sign In…** or **Sign Out…** next to each account, the rest in its **⋯** menu, and **Add Account…** under them. The list is read as you scroll to the section, after each change and when the app's window gets the focus back (a login done in the browser):

- **Add an account:** a name, e.g. `work`, makes `~/.claude-work` (with a `.profile-name` file holding its name), then opens a terminal with Claude's own login (`claude auth login`): Claude opens your browser, you sign in with the other account, and Claude keeps the login in that folder. The account is in the popup right away, with **Sign In…** until you're signed in.
  - **Settings shared with** an account you pick: its `settings.json` (your status line too, so the plan usage bars work at once), `CLAUDE.md`, `keybindings.json`, and your own skills, agents, commands, output styles and rules one by one, are linked into the new folder. A change on one account is a change on both. An account whose folder has no link to your rules gets them with `ln -s ~/.claude/rules ~/.claude-work/rules` (Claude Code 2.1.347 and later reads only the account's own folder). The links point at the real files, never through `~/.claude` (which may be switched to another account). The login, history, MCP servers, plugins and the skills claude.ai syncs for an account (`skills/synced`) stay per account. Or *Claude's defaults*: a fresh folder.
  - **A `claude-work` command** (on unless you untick it): `~/.local/bin/claude-work` runs Claude on the account in any terminal, in bash, zsh or fish. An existing program of that name is never replaced. Where `~/.claude` links to the account, it runs Claude under that name, as terminals do, since Claude keys its background service by the folder's name.
- **Sign In…** for an account that isn't signed in; **Sign Out…** (asks first; the widget's settings say **Log in…** and **Log out…**) is `claude auth logout`: Claude revokes the login and deletes it, and the account's chats and history stay. Not while chats run on it: they'd lose the login.
- **Remove…** (asks first) logs out, then moves the folder to the Trash, with its chats, history and settings: restore it from there if you change your mind. Its `claude-NAME` command goes too. Only for `~/.claude-NAME` folders that no chat, `~/.claude` (a link to it) or VS Code's Claude uses. Chats shared with your other accounts stay on them, and so does what they share from it: settings an account was added with (**Settings: Shared with…**), or a `projects` folder linked into it, moves to the first account that links to it (the default account first) before the folder goes, the others keep sharing it there, and the question says where each goes.
- **Make Default:** the default account is listed first in the popup (and in the VS Code extension), marked **default** where a machine has two or more accounts, its 5-hour usage goes next to the panel icon, and both VS Code's Claude and plain `claude` run on it. **Make Default** points them there: VS Code's Claude through its `claudeCode.environmentVariables` setting (only that entry of VS Code's settings file changes; its comments and the rest stay), plain `claude` by pointing the `~/.claude` link at the account. Where `~/.claude` is a folder, it's never turned into a link: plain `claude` stays on it, and `claude-NAME` runs the others. A link is only re-pointed, never made (also where there's no `~/.claude`): without `CLAUDE_CONFIG_DIR` set, plain `claude` reads its account settings from `~/.claude.json`, whatever the link says, so a `~/.claude` link of your own needs `export CLAUDE_CONFIG_DIR="$HOME/.claude"` in your shell (profile tools that make the link set it). Without VS Code and a `~/.claude` link there's nothing to switch, and **Make Default** doesn't show. The panel icon's right-click menu has the accounts too, under **Default Account**, to switch without opening the settings. Which account is the default: VS Code's Claude's where VS Code is installed (what the VS Code extension's status bar shows), else plain `claude`'s. When the two differ (say you switched VS Code's Claude by hand), the page says so, and **Make Default** on the default lines plain `claude` up with it.
  - **Not while it would cut a chat off:** a chat working in VS Code's Claude (VS Code's account changes, and its window reloads), or any Claude running through the name `~/.claude` (a chat in a terminal, VS Code or the background, or Claude's background service: pointed elsewhere, it would go on on the other account). Close those, or let them finish, then try again. Chats started on an account's own folder (`claude-work`, the new-chat bubble in the popup) aren't affected.
- **Hide** (for every account but the default one) is for an account you keep but don't use: Talpy Den leaves it out of the popup (GNOME's menu, VS Code's view), the right-click menu's default accounts, **Continue on …**, the new-chat account picker, VS Code's status bar item, the Recap and the Projects tab, and stops reading it: all a check looks at is whether one of its chats runs (a few small files), so every check is quicker. Nothing of the account changes: its login, chats, history and memories stay as they are (Talpy Den's cleanup of old chats leaves them too), `claude-NAME` still runs it, and the Permissions tab still lists what it lets through. Nothing of it goes on by itself meanwhile: hiding it turns *Keep Going* off for its chats, with a go-on already queued for one, and says so. While one of its chats runs (Claude open on it, or a background chat at work or waiting for you), it shows. **Show** brings it back, and so does **Make Default**: the default account is always shown, and the last account shown can't be hidden. It's hidden on every front end of this computer (Plasma, GNOME and VS Code); an SSH host's account is hidden on that host. To leave all of this computer out while you work on SSH hosts or containers, use **Hide This Computer** instead (the app and VS Code: the eye on the *This computer* heading, or the dashboard's **⋯** menu): its accounts, chats, plans and memories leave the dashboard, the Projects tab and the Recap until you show it again, and a chat running here still shows under the heading, and still notifies and counts (see [Features](features.md), *SSH hosts*).
- **On an SSH host** (**On:** at the top), all of this works the same, on the host's own accounts: over ssh, with nothing installed there (`accounts.py` goes over the connection like the status script). Signing in opens a terminal here, where Claude's login runs on the host: open the address it shows in your browser and paste the code you get back. Its default account is the one its VS Code server's Claude uses (that server's settings), else plain `claude`'s there, and it's marked **default** in the host's part of the popup. **Make Default** there changes that server's setting (only that entry; the file's comments stay) and the host's `~/.claude` link, with the same checks, made on the host; removing an account puts it into the host's own Trash.

Talpy Den never sees a login: you sign in on Claude's own pages, and Claude itself writes and deletes it (`.credentials.json` in the account's folder, which Talpy Den never opens). On an SSH host the code you paste goes into that terminal, straight to Claude on the host. A login terminal in VS Code isn't kept or restored by VS Code.

Chats aren't copied between accounts: to move a chat to another account, share it (see [Sharing chats](sharing.md)).

**The icon** shows one number, the most urgent: red for chats that need you, else green for chats that finished since you last opened the popup (turns as long as the "finished" notifications ask for). While a chat works, Talpy glances around; hovering the icon lists every count.

**In the system tray (Plasma):** Talpy Den can sit in the system tray as well as (or instead of) on a panel: right-click the tray's arrow → **Configure System Tray…** → **Entries** → **Talpy Den**. It's off until you switch it on. *Shown when relevant* shows it while a chat runs; clicking it opens the same popup. With two Talpy Den widgets or more (say one in the panel and one on the desktop), only one of them sends notifications and sounds: a copy with a popup (in a panel or the tray), the one running longest, so what a notification opens shows where you can see it; a copy shown in place on the desktop notifies only when no copy with a popup runs, and a lone copy always does. They share their settings: a change in one shows in the other within a few seconds, and a new one starts with what the others use.
