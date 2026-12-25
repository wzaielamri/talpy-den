# Changelog

## 2.0.0

### New

- Every coding agent in the ACP registry (Codex, Gemini CLI, GitHub Copilot, goose, Kimi Code, Mistral Vibe, OpenCode,
  pi ACP, Qwen Code and the rest) shows on the dashboard with its chats, as Claude Code does, on this computer, SSH
  hosts and containers.
- Talpy Chat works with every agent's chats: their replies, steps, diffs and plans, their permission prompts with
  their own choices and what else they ask, how full their context is, model and mode pickers, / commands and Review
  tab. It sends them your messages and pictures (one sent while the agent works waits for its turn, and Cancel puts it
  back in the box), Stop and your answers; a notification's Reply… sends there too.
- New Chat… is one small window over the dashboard (or over the chat you were in), the same as in Talpy Den's app: the
  agent and the machine in its title (your Claude accounts, the agents you added and your model servers, each where
  it's ready), the task, the folder, where it opens, and the model, effort and permission mode it starts with. It took
  one list after another. No Claude Code account is needed.
- New Chat… opens on the agent and account you used last, with the model, reasoning effort and permission mode that chat
  started with (a mode that asks you nothing isn't kept). Agents… can set one agent it always opens on.
- New Chat… never sends your first message in another permission mode or to another model than you picked: it waits in
  the reply box, with a line that says why.
- Agents… opens your agents in an editor tab, a card for each by name, then your model servers:
  what new chats start with (model, reasoning effort, permission mode), Sign In… or Sign Out…, Set Up… and Remove, for
  this computer or a host or container you pick. Default Agent… picks the one New Chat… starts with.
- Add Agent… (in New Chat, on that page, and in the view's **⋯** menu under **Agents**) lists the agents, Claude
  Code among them, and a model server in one place, the ones installed on that machine first, then goes through what's
  left to do there: install it, sign in, ready.
- Claude Code is one agent among the others: Add Agent… installs it and signs in to a first account like any other agent,
  New Chat… lists the agents by name, the one used last first, and the commands and settings that act on Claude alone say
  so, and leave the Command Palette where there's no Claude Code. Add Claude Account… says first when Claude Code isn't
  installed, and makes no folder then.
- Codex counts as installed without its ACP adapter too: Add Agent… lists it with the installed ones, and New Chat… and
  Add Agent… say that the adapter is what's left.
- Star the models you use: they come first where you pick a model, in New Chat… and over a chat's reply box; a long list
  has the ones you used last next, and a search box.
- Continue With… in every chat's ⋯ menu carries its work on with any agent, also after a usage limit: New Chat opens on
  the same folder with a summary of this one as its task, which you can read and change before you start it. Talpy
  Den opens a closed chat itself to read its messages; the item is gray only where the agent can't give them.
- Rename… in every agent's chat's ⋯ menu: Talpy Den keeps the name and shows it in every list and notification; an
  empty name brings the agent's own back. It's the name in the agent's own list too, where the agent takes names
  (Codex).
- A step shows what its command printed, whichever the agent, and an MCP server's answer. A command that failed says
  its exit code, and a picture or a sound an agent sends has a line in its place.
- A plan an agent asks to approve shows as a plan, as Claude's does: whole in Talpy Chat, its start on the row and in
  the notification, with the agent's own choices.
- ±N on every agent's chats: the files a chat changed, counted on its row; a click opens its Review tab.
- What a chat cost so far, where its agent says so (Mistral Vibe, OpenCode, pi): in the tooltip of its context and in
  its unfolded row.
- `@` in the reply box lists the project's files in every agent's chat, here, on SSH hosts and in containers, and a
  file you name (up to 256 KB) goes with the message as a link the agent can open.
- Suggested replies in every agent's chat: answers to the question its reply ends with, as chips over the reply box.
- Compact Now for every agent that has a command for it (`/compact` or `/compress`): in the context tag's menu, and
  under the reply box once the context is nearly full.
- Stop and Send on a message that waits for the agent's turn to end (Ctrl+Enter in the empty reply box) stops the turn
  and sends the message at once.
- Since you last looked, in every agent's chat: its steps, replies and changed files while no window showed it, with a
  **Recap** made from the chat's own messages, which asks no agent.
- Gemini CLI's models are in New Chat and in its chats' model list.
- Signing in with an API key says first where the agent keeps one itself (Codex, Gemini CLI); a variable is the second
  way.
- A link an agent asks to open shows its whole address in Talpy Chat.
- Demo data shows chats of several agents (*Toggle Demo Data*): Codex, GitHub Copilot, Claude, Gemini CLI, goose and a
  model server, on this computer and an SSH host, in every tab and on the Agents page.
- Videos play in Talpy Chat: one a chat makes or names, or Claude sent you, shows as a line, as pictures do, and
  unfolds to a player that fits the chat, with a button that fills the tab with it (VS Code gives extensions no full screen); an SSH
  host's or a container's too, up to 100 MB. VS Code's player shows only H.264 (MP4, MOV), most without
  sound, and says so: **Open** plays any video in your video player.
- Read a plan or a document right in the chat: one a reply names by its path (`~/plans/design.md`), or just by
  its name when the agent has just written it (`notes.md`), has a line under the reply, as pictures and videos do, and
  a click on the line, or on its path in code, shows it there; **Open** opens it in the editor. Any other document
  or PDF a reply names opens with a click on its underlined name. A link that leads to another kind of file isn't
  shown.
- Every agent's chat has a line for each file it makes or names: pictures, videos, pages, Markdown and PDFs. A click
  unfolds it, here, on SSH hosts and in containers.
- A PDF a reply names has a line too: a click on it, or on its path in code, opens it in your PDF viewer.
- SVGs in a chat are drawn apart from it, in a sealed frame that can't reach your chats, your files or the network, and
  that's stopped when it takes too long.
- Pictures an agent sends in its replies show in the chat.
- Old chats is one choice for Claude Code and the nine agents Talpy Den knows the chats of: keep them all, or delete
  the ones you haven't used for a year, 90 days, 30 days or a number of days of your own, once a day, on this
  computer, SSH hosts and containers. Starred, archived, open and queued chats always stay, and those you opened in
  Talpy Den within that time. Choosing a limit first shows how many chats of each agent it deletes, and asks; a longer
  one, *Keep all* or *Not set* stops a cleanup that's going on. GitHub Copilot's are counted, but only Copilot can
  delete them.
- See how much space your chats take: *Talpy Den: Old Chats* shows how many chats each agent has stored on a machine,
  their size and what each limit would delete; **Delete Old Chats…** deletes them once, whenever you choose.
- Old chats where several of your computers clean up, on an SSH host or in a container: the daily cleanup goes by the
  longest time one of them, or that machine itself, keeps chats for, and the setting names that computer. On a machine
  whose clock is more than an hour off, nothing is deleted.
- A chat you put back from the Trash or a backup, alone or with its project's or account's folder, is kept for the
  whole time again. The setting says how many old chats stay for that.
- Gemini CLI's own cleanup of chats after 30 days is turned off while Old chats is set, as Claude Code's is; *Not set*
  puts both back.
- An Old chats choice you made before is still for Claude's chats only, until you press **Apply to Every Agent…**
  there.
- Delete This Chat… deletes chats of Codex, Gemini CLI, goose, Kimi Code, Mistral Vibe, OpenCode, pi ACP and Qwen Code
  too: it asks first, stops a chat that's at work, and deletes it at its agent, for good.
- Whoever replies in Talpy Chat has one color, Talpy's lilac, the same for every agent, in place of Claude's orange.
- Every agent's row shows what was said last, the step it's on, or why its turn failed, and unfolds to the last
  exchange.
- New Chat lists the folders you used last with any agent on that machine, the same list for each agent; your home
  folder is there on a host without Claude too.
- The Recap names the agent when you use only one, whichever it is, on its tiles, the shared picture and Monday's
  message.
- Talpy tells you when any plan limit is nearly used up, a week's or GitHub Copilot's credits too, once at 90% and
  once when it's full.
- Find a Chat says what it searched when nothing has your words.
- A notification asks once whether to keep all your chats, where an agent deletes them by itself (Claude Code and
  Gemini CLI do, after 30 days).
- Files Claude sends you (its *SendUserFile* step) show in Talpy Chat: pictures, videos, pages and PDFs.
- Recent chats of each agent, including ones started in its own terminal when the agent lists them, reopen in Talpy
  Chat, with the agent started as that chat's was: your own command, npx, or goose's Ollama model. A Copilot CLI chat
  started in VS Code asks first while VS Code is open, since both would write to it.
- Install…, Install Page and Run with npx for an agent that's missing: Install… opens a terminal on that machine with
  its maker's install command, run when you press Enter there, and says how it went. What npm installs goes to
  `~/.local` where npm's global folder isn't yours to write to. Run with npx starts the agent once and says its version,
  or why it didn't start. Claude Code has Install… too, when `claude` isn't found.
- VS Code's own `copilot` isn't taken for the GitHub Copilot CLI: Talpy Den looks for the real one, here and on hosts.
- Settings for the agents: `talpyDen.agents` (the ones you added), `talpyDen.newChatAgent`,
  `talpyDen.agentStartsWith`, `talpyDen.starredModels`, `talpyDen.agentCommands` (your own command for one) and
  `talpyDen.localModels` (where the model servers on this computer answer).
- An agent can start with your own command (`talpyDen.agentCommands`), or through npx or uvx once you've allowed it; its
  card in Agents… shows the command. A command found by a name other programs use too, or outside the folders agents
  are installed in, is asked about once before it starts.
- Your model servers (`talpyDen.modelServers`) run as coding agents through OpenCode, here, on SSH hosts and in
  containers (one whose address is on this computer, here only), with their keys from your desktop keyring; a server's
  chat runs OpenCode with a project's own config and plugins turned off, and OpenCode sends the key only to the server's
  address, though the commands the agent runs can see it. Your own OpenCode runs these chats at version 2.5.1 or later,
  before 3.0 (its version checked again at the next start once it changes); otherwise Talpy Den's copy does.
- Goose can use your local Ollama: its models are in goose's own model list in New Chat….
- With no window open, agent chats still at work say on the desktop when one asks for permission (answered from the
  notification), finishes, or fails with the agent's error, with your notification sounds and Talpy's poses.
- An agent on this computer ends with the programs it started in its process group, such as the one npx or uvx runs,
  when it's idle or Talpy Den's core ends.
- A host or container that isn't answering keeps its agents' chats listed, and says so on them.
- Every agent has the same plain icon, Claude too, on the dashboard, in New Chat and in its chat's title bar.
- The extension ships `THIRD-PARTY-NOTICES.txt`: each package it bundles (Preact, the ACP SDK, zod and jsdiff) with its
  license and its NOTICE file, and where and when the agent registry's snapshot was taken.
- Docs: Coding agents (docs/agents.md) gives each featured agent's command, sign-in and settings, how to give
  an agent a key through Talpy Den's environment, and how to have an SSH host end an agent whose connection was lost
  (`ClientAliveInterval`).

### Changed

- The view has one list per machine, every agent's chats together: the chats that need you first, each row with whose
  it is (*Claude (work)*, *GitHub Copilot*) where you have more than one agent or account. Recent chats, starred chats
  and plans and the instructions of a machine are one list each too.
- The first tab is **Chats**, and **New Chat…** is one button at the top of every tab: it asks with whom, in place of a
  button on each account. Pets show per machine, at most `talpyDen.chatPets` of them.
- **Filter**, the funnel in the view, shows chats by agent, machine, state and color, in Focus too. It says how many
  hidden chats need you, and takes the place of Filter by Color.
- A chat has one color: its row's bar, its Talpy and the filter show the same, kept as long as it's listed. One you pick
  in its menu takes the place of the one it got by itself, and tints its row and frames its Talpy Chat; the stripe and
  the dot are gone. Orange and Purple are new; Black and White, no longer offered, show gray.
- With more running chats than colors, the color fewest of a machine's chats have is the one that repeats.
- The rows of the chats open in Talpy Chat are framed, and the one you're in is filled, as the Explorer shows the file
  you're in.
- A click anywhere on a chat's row opens it, not only on its name; one that's open already comes to the front. Recent
  chats, plans, memories and instructions open the same way.
- **Instructions** lists every agent's file, not only Claude's: GitHub Copilot's `copilot-instructions.md`, OpenCode's
  `AGENTS.md`, Gemini CLI's `GEMINI.md` and so on, to read or edit, with **Create…** for one that isn't there yet.
- The Projects tab has every agent's chats by project, on every machine, with the header's Filter.
- A project's new chat can be with any agent: its button opens New Chat… on its machine and in its folder.
- Talpy's icon at the top right of every editor opens Talpy Chat in the side bar. Right-click it to hide it.
- The empty Talpy Chat view is New Chat itself: any of your agents and accounts, on any machine, the folder you have open
  picked. It offered Claude's default account alone. **+** in the view's title bar, or **Close Chat** in the chat's ⋯
  menu, brings it back; the chat isn't stopped.
- **The Permissions tab has every agent's permissions**, each line with whose it is: Claude's, the agents you allowed to
  start, and GitHub Copilot's own *Always Allow* rules, each with Revoke, and a filter by agent and machine.
- **The Recap counts every coding agent** beside Claude, from their first turn after this update. A row at the top
  has *All* and each agent with its time, to see one alone; tokens, plan and limits, which only Claude tells, show when
  you pick Claude, or when it alone worked. The filter button picks its agents, accounts and machines, several at once.
- A prompt no longer covers the chat: the conversation keeps about a third of Talpy Chat over a long command, plan or
  question, which scrolls with its buttons in sight and says *More Below* where it's cut. Drag the prompt's upper edge
  to make it shorter or taller, for every chat's prompts; a double-click gives its automatic height back.
- Permission prompts say exactly what you allow: only an edit says it changes a file, any other tool shows its name, its
  file and what it's asked with, and hidden characters are written out in notifications. *Allow* and *Deny the Oldest
  Prompt* take the chat that has waited longest, whatever its agent, never one you put aside.
- A Claude command that asks to run outside the sandbox says so on its row, in Talpy Chat and in its notification, on
  hosts too: `dangerouslyDisableSandbox: true` stands under the command.
- A notification offers a yes only to what it shows whole: for a longer command it had *Allow Once*. Now it has
  **Open** and **Deny**, and Claude's plan shows its words there, with **Approve** when all of them fit.
- Hide and Find a Chat fit every agent: Hide takes an idle chat off the list until it has a turn, a prompt or a message
  from you, and one that works or asks can't be hidden. A host's hidden chats come back with that host. *Find a Chat*
  goes by name and folder, and by what was said in a chat that's open, also on a host that isn't answering.
- Plan usage stands once at the top, a line for each account, and folds to one line. An account on several machines
  shows once: `talpyDen.sshUsage` no longer has `all`.
- Opus 5.6 and Sonnet 5.6: their chats show how much context is left, and the Recap counts them at their own prices.
- A new Claude account shares your rules too, beside your skills, agents, commands and output styles: Claude Code reads
  them only from the account's own folder since 2.1.347.
- GitHub Copilot's plan usage (its AI credits, or premium requests) shows with your accounts' limits and in its chats'
  headers, where GitHub's `gh` command is signed in.
- **Keep only on …** is in a shared chat's ⋯ menu, also while the chat runs.
- **Talpy Den: Show SSH Hosts and Containers…** is the new name of Show Claude on SSH Hosts and Containers….
- Talpy Chat's Show More and Show Less point where they go: ⌄ to show more of a long text, a question's options or a
  plan, ⌃ to show less. The turning arrow stays beside names, such as a group's or a folder's.
- Talpy Chat's header names the account a chat goes on with as its row does (*Claude (work)*), running or not, and
  says *Shared* for a chat that isn't running too. *Goes on at …* names the account as well.

### Fixed

- A new chat's Talpy brings its name up with it; the name lay over its neighbor's while that one was still moving aside.
- A chat's tasks show what it's working on first, then what's open, then what's done. With more than 20, the newest were
  left out, open or not; now it's the ones done first.
- A long message pasted into Claude's terminal shows as you wrote it, without the marks Claude Code 2.1.357 puts around
  it. One that was only a paste was missing from Talpy Chat and from the chat's name.
- A model server's chats are listed under their server alone, not under OpenCode too, which can't go on with them. Their
  model menu has the server's own models from the start, and a model that isn't offered anymore says so.
- *While you were away* no longer names a chat you've already opened, in any VS Code window or the app, since it began
  to need you or finished. As you open or answer the ones it names, they leave its card at the top of the view.
- A shared chat Claude copied on one account (its terminal was closed there) stays the chat it is on the others: the
  original left the lists, lost its star and Keep Going, and went to the Trash with the copy. It also left the lists
  when you kept it only on its first account again.
- Delete and the clean-up leave what's still in use: a chat opened or moved meanwhile, the bookmarks and star of a copy
  another account keeps, and undo history, tasks and uploads where the projects folder is a link.
- Keep only on … brings the newest plan along, and the task list and uploads of a chat shared by an earlier version.
- With a chat open on two accounts, what you do on a row reaches that account's Claude: *Allow Once*, a message, a model
  or mode pick, feedback on a plan and a go-on could reach the other account's, and Talpy Chat opened the other's. While
  two have it open, neither is ended to go on, and *Keep only on …*, *Join with the copy on …* and a move are refused,
  as its Claude could lose messages. A chat you just moved stays moved when an older answer of its host comes in, and an
  account you hid gets no message.
- A shared chat keeps its model, effort and permission mode on every account it goes on with: from the other account's
  row it took that account's own effort, or what an older background job there had saved. Ultracode stays on too.
- A chat you moved to another account stays there: its next message, Keep Going, a *Go on at …* or a message that
  waited for it could take it back to the account it left, on that account's plan, and end the Claude open on the new
  one. It's listed under the new account at once and opens where your chats open, not always in a terminal.
- A background chat whose turn is over can be moved to another account: one that finished while its process was still
  up, and one that says *Needs input* with no permission or question open, had **Move to Another Account…** grayed.
- A chat's plan comes along each time it's moved or shared, the newest one: after Claude changed a shared plan, the
  other account kept the older one. That one goes to the Trash, and Talpy Den says when the plan couldn't come along.
- A shared chat whose copies came apart (Claude wrote its file anew on one account) says *Separate copies*; moving or
  sharing it, or **Join with the copy on …**, makes it one chat again. Keep only on …, Delete and the clean-up no
  longer take the subagents, tool results and undo history another account's copy still uses.
- A shared chat keeps its bookmarks and side questions when Claude makes a copy of it: they moved to the copy. A
  bookmark whose message a compacted copy left out opens the original at that message.
- One wording for every agent: an account signs in and out, Claude's too (*Sign In…*, *Sign Out…*), and a permission
  prompt's choices say *Allow Once*, *Always Allow* and *Deny* where the agent's own words say no more.
- Projects gives a chat the time its recent chat's line has, and Projects and the Recap show a shared chat under the
  account it's on now: the one you moved it to, or used it on last.
- The *Same files* warning covers every agent: a chat of another agent's that changes the same files as one of Claude's,
  or as another agent's, says so on both rows and in a notification, here, on SSH hosts and in containers.
- Share with All Accounts leaves out the accounts you hid, for a plan too. Keep only on … names the accounts that lose
  the chat, also one you hid, and says when its plan stays there.
- A chat shared by two of your accounts can be shared with a third: Share with All Accounts is there while an account
  doesn't have the chat, Keep only on … offers only the accounts that have it, and its question names no other.
- Where a chat can move, the account with the most room is always first, each with the limit it has used the most of,
  weekly ones too; one at its limit and one that isn't signed in are last, and say so. Only a chat a limit had stopped
  was sorted, by its 5-hour use.
- A chat open on two accounts at once is one chat: it counted twice and notified twice, and one account's permission
  prompt showed on the other's row too, with Allow Once. Each row now asks only its own, and says *Also open on …*.
- Keep only on … also moves a running chat's folders back, to the account it runs on. They stayed in the shared-chat
  folder for good, and deleting that folder lost them.
- A chat's task list and uploads come along when it's moved or shared. They stayed on the account it left.
- Shared chats no account has anymore leave the shared-chat folder too: with Claude Code's own cleanup of old chats,
  their transcript, subagents and checkpoints stayed there for good, listed nowhere. Talpy Den looks there once a day,
  on this computer, SSH hosts and containers.
- Deleting a chat takes the older transcripts Claude Code set aside (`<id>.jsonl.superseded-…`), its task list and its
  uploads along; they stayed on disk. The cleanup of old chats knows those transcripts too.
- A shared chat goes to the Trash once: its file and its folders, not a link for each account. Put back from there,
  it's a chat of one account again.
- Sharing that fails halfway, on a full disk say, leaves the chat as it was; parts of it stayed in the shared-chat
  folder.
- A chat moved to another account goes on as it was: in the permission mode, on the model (with its 1M context) and at
  the effort it had. And a chat Claude is just starting counts as open, so a second move in that moment no longer splits
  it.
- **Turn On Remote Control** asks first in a chat on Claude Code before 2.1.346, which can lose messages typed in a
  terminal once the Claude app opens the same chat.
- Talpy Den's own cleanup of old chats no longer deletes one you just moved or are opening. An old chat moved to
  another account and not used there yet, or one whose Claude was still starting, went for good. And a chat in use on
  one account keeps its checkpoints, task list and uploads when another account's old copy of it goes.
- **Old chats: unfinished background chats, routines and /loop chats are no longer deleted.** The cleanup kept their
  job but deleted the chat, once it hadn't been used for the days you chose.
- Old chats: a Claude chat that's open in Talpy Chat, or that you opened within the limit, is no longer deleted, and a
  computer's clock that's ahead no longer makes every chat old.
- A move that can't be leaves everything as it was: the idle Claude that had the chat open quit, and its Remote
  Control was turned off, before Talpy Den found that the chat couldn't move (another disk, copies that each went on,
  a folder that can't be written).
- A chat Claude wrote anew on one account is listed once, on the account it goes on with. It was listed on both, and
  Talpy Chat could open the older copy. Deleting it takes the older copy too, and *Keep only on …* names every account
  that loses it.
- A chat moved after it hit a usage limit says *Moved · go on*, not that its limit has reset, and a *Go on at …* or a
  message queued for it goes there right away; both waited for the other account's reset.
- A finished chat is offered the account with the most room for its model: a chat on Sonnet saw an account last
  because its Opus limit was reached.
- A move, share or Keep only on … that was cut off, by a crash say, is put right by the next one, or within a day. The
  chat could be left without its subagents, checkpoints, task list or uploads on one account.
- A leftover folder no longer stops a move: *work already has a different chat with the same id* was said for a chat's
  old checkpoints folder, or a broken link. A shared chat whose shared-chat folder is gone can be deleted.
- Sharing, moving or deleting a chat on an SSH host whose connection drops no longer shows a failure when the host did
  it: Talpy Den asks the host again, and says so when it can't tell.
- The Recap opens a chat of every account: a chat of an account whose folder's name has a space or another unusual
  character in it didn't open from the Recap, nor did a chat it shows with no account, which now opens on this
  computer's own.
- Talpy Chat's Alt+Y, Alt+A and Alt+N answer only the prompt shown when you press them, once: the next prompt the
  chat asks isn't answered by the same key press, and one Alt+Y on Claude's questions doesn't send the answers twice.
- Programs Talpy Den starts by name never come from the working folder: with an empty or relative entry in PATH (a
  trailing `:`), a `python3`, `git` or `claude` that Talpy Den itself started could be one in the folder VS Code was
  started in, not the installed one.
- Long lines in a reply no longer hold Talpy Chat up: a line of tens of thousands of characters (a heading or a
  table's rule padded with spaces, a run of `[`) took up to half a second each time the chat was drawn. A line over
  20,000 characters now shows as plain text.
- Thousands of spaces, backticks or the like in a row no longer hold Talpy Den up: in a reply, a command, a plan or
  Claude's recap, they kept the status check, Talpy Chat, the Recap or the window's extensions busy for seconds or
  longer.
- Hidden characters in code are shown: a right-to-left override, an isolate or a zero-width space is drawn as its
  escape, such as `\u202e`, in a command Claude asks to run and what it asks with, a diff, a file's lines and a file it
  asks to change, a reply's code, a step's arguments and a tool's output, so a line can't read differently from what it
  does (a reply, file, diff or step marks the first 200, those that reorder text first, and says how many more). Copied
  text keeps them all; a tool's output leaves out its color codes.
- A notification of several questions puts a · between them: Claude's questions ran together in one line, with
  nothing between one and the next.
- A chat's row says its context the one way, *32% used*: a chat whose compaction point wasn't known said *ctx 32%*.
- Talpy Chat says a chat that isn't running as its row does, *Not running · 40m*, in the row's muted color: its
  header said *not running · 40m ago* in green, the color of a finished chat.
- Talpy Chat's state in its header, and words in the state colors, read clearly in every theme: *Idle*'s green was pale
  on a light theme's white, *Working*'s blue dark on a dark theme, and *Needs input*'s white words pale on its orange in
  a light theme. Words in the state colors read clearly on every ground they're drawn on now, a chat's color and the
  shade under the pointer too: darker in a light theme, lighter in a dark one, each only as far as it must be, such as a
  row's *Needs input*, a working chat's *▸ what it's doing* and its time, *Same files*, a done task's *✓*, the context
  tag, Talpy's *1 chat needs you* and a question's answers. High Contrast keeps its own where they read. Talpy Chat's
  bold words, inline code and headings read clearly too, a change's lines show their code in the text's color (only
  their + and − in green and red), and *Context 95% used · Compact Now…* is in the tag's color, not gray.
- The dashboard's header counts chats in a narrow view too: where its words don't fit, each count shows with its
  state's dot (an orange dot and *3* for three chats that need input), or the most urgent alone, never one cut
  short; *No chats running* and *Status unavailable* show as a gray or a red dot. Its words stay in the tooltip and a
  screen reader still reads them. It was cut to *3 ne…* and *No…*.
- A chat's peek line names in its tooltip only what a click shows: it said *your last prompt and Claude's reply*
  where the chat had neither, such as one with only its changed files, and *the tasks* where it had no task listed.
- Buttons, menu items and commands are in Title Case throughout, as VS Code's own are: *Allow Once*, *New Chat*,
  *Move to Another Account…*. Some were, some weren't.
- A question's field for your own words is named by its question for a screen reader, in Talpy Chat and on the
  dashboard; it had only its placeholder, *Or answer in your own words…*.
- A snooze ending more than 24.8 days away (the computer's clock set back while it held) no longer redraws the
  dashboard every millisecond.
- A snoozed chat's permission prompt is told again when the snooze ends, quietly, with no sound; it wasn't before.
  Taking a snooze back or marking a chat as done tells nothing, as before.
- Talpy Chat keeps what you type while a message says Sending…: a message copied for a chat's Claude Code panel or
  terminal, or one for when the turn ends, took everything typed after it out of the box once it went.
- Messages for when a turn ends wait in line: the next one, Compact or Recap took the waiting one's place. They go in
  the order you wrote them, Cancel puts them back in the box, and one that was starting as you logged out is back in
  the queue and says it may have started.
- Sending to a chat in a terminal is safer: Talpy Den no longer ends Claude there when the chat can't go on in the
  background (the home folder, a removed folder), reaches a tmux pane that's scrolled back, and never adds your words
  to a command it had typed into the prompt there.
- Talpy Chat stays at the end of a chat that asks you something: when a message came in at the moment the prompt opened
  under it, the chat stopped there, its newest lines hidden and *Latest* shown.
- Talpy Chat sends the box you're in: Ctrl+Enter in a side question, a subagent's box or the commit message sent the
  draft in the reply box. A `/` command sent before the chat's commands are read goes as you typed it, a message waits
  for its picture, and words you type in a subagent's box while the last ones are sent stay.
- Files and pictures go into your reply as you attached them: in their order, every picture of a paste or drop, and
  words dragged onto the box too.
- Talpy Chat keeps your place: what you unfold at the end of a working chat stays where you clicked it, and switching
  between Chat, Steps and Review leaves you at the same part of the conversation.
- Replies are drawn as written: tables with one dash per column and their alignment, task lists, line breaks, code and
  lists in a quote, and a line that starts with code in three backticks, which turned the rest into one code block.
  Paragraphs, lists and what follows code stand apart. Find finds words a reply breaks over two lines.
- Hebrew, Arabic and other right-to-left text reads in its own order in Talpy Chat, in messages, in what's asked and in
  every box you type in; code and addresses stay left to right.
- Talpy Chat in a narrow or short window keeps every tag, the context and the folder in its header, its working line
  on one line, and a prompt's buttons, Send and the whole find bar in reach. A picture or video a chat made shows its
  whole name there.
- In a narrow Talpy Chat, Send When This Turn Ends is a clock beside Send, so the buttons keep to one line and chats
  side by side have their reply boxes at one height.
- Talpy Chat's menus work with the keyboard, and a screen reader is told whose each message is, what the chat asks and
  what couldn't be sent. The keyboard's focus can be seen on every button.
- What a chat made far back in a long conversation opens and is saved too, and a chat whose command printed a long run
  of base64 no longer makes Talpy Chat lag.
- Dictating stops by itself at five minutes and writes down what you said; it went on counting while nothing more was
  recorded.
- Side questions, Ask from Here and Explain This work once Claude has gone into a subfolder, and so do a project's own
  commands and skills in the `/` list. They failed with *No conversation found*.
- Commit in Review works when a file was moved or removed with git, and in a project reached through a link in your home
  folder; a second Ctrl+Enter no longer commits again. Review counts what a chat's subagents changed, and tests that ran
  before a subagent's edit don't count as passed since.
- Files Claude makes in a chat started or woken from Talpy Chat have their usual permissions; they were readable only
  by you.
- Keep Going goes on in more cases: a chat a usage limit stopped while a command it started runs on, a background chat
  you ran `/clear` in, a chat whose Claude folder isn't mounted for a moment, and a reset time named in another time
  zone. Hiding an account turns it off for its chats.
- Status checks take less time with many chats Claude moved to the background, and with Talpy Den open both on the
  desktop and in VS Code. A row no longer drops out for one check, which notified you twice.
- What an action came to is said on every tab; on Projects, Permissions and Recap it went unseen, as only Chats showed
  it.
- Revoke, Allow and trusting a folder keep what Claude Code writes to its settings at that moment, and say so when the
  file can't be read.
- The cleanup of old chats keeps more of what you use: what you starred on an SSH host, whichever computer cleans
  there, and an old plan whose chat you still use. A `cleanupPeriodDays` of your own comes back when Talpy Den stops
  cleaning, also when you remove an account whose settings others share.
- The Recap counts a chat once where a Toolbox or Distrobox container, or two hosts, share one home folder, and one
  that ran a workflow. It works for a host whose home folder can't be written to, and goes back past this computer's
  first chat.
- Sharing and moving take more along: the checkpoints of a chat of two accounts that share one projects folder, and
  the task list and uploads of a share that was cut off. A plan Claude changed since can be shared again, and one that
  fails says why in plain words. **Move to Project…** that fails leaves the project's settings alone.
- Nothing another program puts in `~/.cache` can make Talpy Den act: containers and other programs are sometimes given
  that folder. What Talpy Den acts on is in `~/.local/state/talpy-den` now, moved there at the first start, and
  nothing is written or deleted through a link. Pictures in the cache go after 30 days whether or not you paste
  another, and the earlier versions a comparison copied after a day, on hosts too.
- A repository you cloned can't start a program through Talpy Den: Review, the changes view and the file list as you
  type `@` read git without running anything the repository's settings name. **Commit** runs its hooks, as when you
  type it.
- Usage Refresh, SSH Usage, Recap Currency and Show Containers follow your user settings only, not a repository's or
  an SSH host's.
- A new chat's task, a queued message, a plan's comments and what goes to your phone no longer show on a helper's
  command line, which other users of the computer can read.
- A chat of an SSH host or a container is always read on that machine: the machine could make Talpy Chat show another
  chat of this computer in its place.
- Save As… and Open on a picture or a video an SSH host's or a container's chat made take that file alone: the machine
  could make them take a file of this computer instead.
- A file you unfold, open or save in Talpy Chat is the one its line names, also when a link or another file takes its
  name at that moment.
- A chat that names a file on a network drive that doesn't answer opens all the same, without that file's line.
- What an SSH host or a container says of an action has its name in front, also why it didn't work: *lab: Moved to the
  Trash*.
- Undo and Commit in Review follow a link only where it stands in your home folder itself, such as a `~/.bashrc` that
  leads to your dotfiles, or in a folder above it. Any other could be an agent's: the file is left alone, and the answer
  names the link, where it leads and what to do instead.
- Review, Undo and Commit leave out an edit you refused or that failed: Undo All could put git's last commit over a file
  such an edit named, with work in it you hadn't committed. The Recap doesn't count its lines either.
- Undo leaves a file alone when only git's last commit has an earlier version of it and you changed it too, and says so.
  It put that commit over your changes.
- Commit in Review waits while a merge or a cherry-pick is under way, or a file has a conflict, and says so: it marked the
  conflict as resolved, so your next commit could have had `<<<<<<<` in it. A commit that a hook refuses or that takes too
  long leaves what you had staged as it was.
- Commit makes none in another repository that a folder's `.git` leads to, and says which one it is.
- No red line on top any more when a background chat was killed or is started again: Claude Code 2.1.358 calls that
  *crashed*, *resuming* and *starting*, which Talpy Den didn't know. A chat cut off in the middle of a turn, or one you
  start again after it failed, counts as at work while Claude Code starts it, not as done or failed.
- Save As… and the Recap's picture replace a file of the same name instead of writing into it, and don't follow a link
  an agent could have put on the way.
- Review shows the first 1,000 files of a chat that changed more, and says how many more there are. Undo All and
  Commit act on the files shown.
- A prompt of a chat on an SSH host or in a container that can't be shown is said, and a changed line that's cut says
  how much more there was.
- Removing an account, and allowing or revoking a rule, on an SSH host asks in Talpy Den's own words, with what hides or
  reorders text written out. Remove Account names the folder, and what moves to your other accounts, in quotes.
- **Move to Project…** asks with the plan's name and lists your projects: it said *undefined* and had none to pick from.
- Talpy Den's views take messages from Talpy Den alone, no longer from other extensions' pages.
- An SSH host or container that answers in a wrong shape, or with far too much, has the error on its own row. It emptied
  the whole view, the Recap or Projects, and kept chats elsewhere from going on. What Talpy Den can't read of an answer
  is left out and said with the host's name. The last answer kept of a host goes once it's off your list.
- A double click on *Allow Once* doesn't allow the chat's next prompt too.
- The question whether you trust a folder shows its name in quotes, with line breaks and hidden characters written
  out, so a name can't add words of its own.
- Removing an account signed in with a Claude Console key takes the key out before its folder goes to the Trash.
- Sharing or moving a chat takes no plan along that isn't its own, and the cleanup of old chats deletes nothing where
  it can't read what you starred or keep going.
- A chat in a folder with an emoji in its name goes on in that folder, not where Claude last went from it, and its
  memories are listed under the folder's own name.
- On a Mac, **Talpy Chat with the Chat That Needs You** is on Ctrl+Alt+Shift+Q: with Cmd it's macOS' own key to log out.
  Plan usage read by the status line counts for the right account there, too, when `~/.claude` is a link.
- On a Mac, a chat that may still be open counts as open: the cleanup no longer deletes it when it's old, and Move to or
  a go-on no longer takes it, which put two Claudes on one conversation. Nothing there says for sure whether a chat's
  Claude still runs, so it stays where it is until you exit it.
- A task or a folder name with `${…}` in it reaches a chat's terminal as written. VS Code put its own values in
  (`${file}`, `${workspaceFolder}`, `${env:HOME}`), and one with a `'` in it, such as an open file's name, could run as
  a command there.
- On an SSH host that's a Mac, a new chat's task with braces in it (`{a,b}`, `{1..3}`) starts one chat: the shell there
  made a command of each.
- On a Mac without a Python, the view says how to install one, instead of macOS opening a window at each check.
- On Windows, **New Chat…** and the agents aren't offered: they can't run there yet. The view says so; it said it was
  looking for your chats, for good.
- A message for a chat in one of your terminals never goes to its shell: while Claude was suspended there (Ctrl+Z), the
  shell got it and ran it line by line. Nothing is typed then, nor, on Linux, into your draft while Claude's prompt is
  open in an editor (Ctrl+G), and Talpy Chat says why.
- In tmux a message goes only into an empty prompt, and counts as sent only once it has left it. With something typed
  there already, in shell mode, or with a search or the transcript open, nothing is typed; words you type there at that
  very moment no longer go along; and Talpy Chat says why, or that Claude hasn't read it yet and it may still go.
- In tmux a message from Talpy Chat that was stopped before Claude's first word makes room for the next one: Claude puts
  it back into its prompt, and the two went as one.
- Allow and Deny no longer type a number behind words that stand in Claude's prompt in tmux: Talpy Den said *Allowed*,
  and nothing was. It says to send or clear those words first.
- A command Claude doesn't know no longer runs as another one with a similar name (`/log` opened the sign-in), and a
  message that ends in a backslash is sent, in tmux and in VS Code's terminals.
- What may have arrived is no longer said to have failed: where Claude, tmux or an SSH host takes too long or ends
  without an answer, Talpy Den says that your message, your answer or the new chat may have got there, and where to look
  before you send it again.
- A message to a background chat isn't sent twice when Claude's background service answers late: the chat was stopped
  and started again with the same message, and a queued one went once more by itself. Talpy Den now says that it may
  have been sent, and sends nothing again without you. Only Keep Going tries again by itself, here and on an SSH host:
  once a few minutes have passed and nothing new came in the chat.
- A new chat or go-on you queued on an SSH host whose connection breaks as it starts isn't started a second time by
  itself once the host answers again: it may be at work there already. It says so and waits for you.
- New Chat in the background and queued chats say when they may have started: where Claude or an SSH host gives no
  answer in time, they said that the chat couldn't be started. It's now said where to look first, and a host gets up to
  110 seconds to start one, as Claude alone may take a minute.
- An answer a chat didn't take in time isn't given later all the same: Talpy Den said that the chat didn't take it, and
  a moment later an Allow went through. It's taken back now, and where it may have arrived, or a key or a note in tmux
  may, Talpy Den says so, from a notification, a shortcut and Talpy Chat alike.
- What Talpy Den says when something didn't run is shorter and true: no command line and no folders in it where Claude
  or one of its own helpers couldn't be started or stopped, no *may have been sent* for a helper that never ran, and no
  *Couldn't trust* for a folder that may be trusted by now.
- What's said of a message that may have been sent stays right over Talpy Chat's box as long as the message is in it,
  also when the chat is opened in another place; it went after 12 seconds, and the words looked like a draft. Once the
  chat shows the message, both go by themselves.
- A question's text in the box Other… opens is plain text: a link the chat put in it could run a VS Code command.
- A chat opened in the side bar after another no longer starts with the other chat's unsent words in its box.
- Show Changes of the plan usage bars shows the change asked about, also while an earlier diff is open.
- Light and high-contrast themes are easier to read: the green of done and Allow, golden stars, the names under the
  Talpys, a step's command and the picked row of a list. Plain buttons have the theme's thin frame, and checkboxes the
  theme's colors.
- In a narrow side bar the counts beside big Talpy and a row's time aren't cut off, and chats, plans and memories keep
  room for their names.
- What a chat's Talpy shows stays inside the stage: the top of his antenna was cut off as he stood up straight, and so was
  what appears over him, such as his bulb or *got it!*.
- The Talpys' names no longer cover each other in a narrow list: each keeps to its Talpy's part of the stage, cut with …
  where it's longer.
- Containers go by their name everywhere (*web on lab*, *in web*), and a stopped one, or a host that waits for your
  login, says so in the status bar's tooltip.
- Talpy's Run and Deep Dig are smooth at full speed, also while your computer is busy: everything moves evenly from
  picture to picture, and the run no longer gets faster than it should.
- Talpy Chat's ⋯ menu on an older chat has all its actions, **Rename…**, **Share or Move to Another Account…** and
  **Hide** too, and the dashboard's headline opens the chat that has waited longest.
- A chat you're looking at no longer counts on the badge, the tray icon or *Go to the Chat That Needs You* when it
  finishes, and one that ended no longer says *Starting…* for good.

## 1.32.0

### New

- On Open VSX: the extension is on Open VSX too, for VSCodium and other editors that install extensions from it;
  each release goes there with the Marketplace's.

### Fixed

- Claude's `/changelog` opens in the chat's terminal (Talpy Chat), as `/release-notes` does: Claude Code 2.1.345's
  new name for it went to the chat as a message, and in a background chat its panel opened where nobody could see it.

## 1.31.1

### Fixed

- Find in a chat goes to a match in Claude's notes further back: a match in one of Claude's short notes between its
  steps, further back than what Talpy Chat shows, was counted, but Enter and the arrows didn't read back to it.

## 1.31.0

### Changed

- A chat's subagents list the 5 newest on each level: the ones a subagent started show under it, unfolded, and its
  arrow folds them up; past their 5 newest (a running one is never hidden), their own Show N earlier agents line
  opens the others as an indented group under it.
- A subagent waiting for its background commands shows as running, not done: its line says what it waits for, and
  unfolded it lists them under Running now.
- Context left counts to where Claude compacts: on a 1M-token model Claude Code 2.1.334 and later compacts at about
  400K tokens unless you set another window; with Claude Code 2.1.336 and later, a row's N% used and Talpy Chat's
  Context N% used now count to that point.
- Background chats at work show as working with Claude Code 2.1.345, whose background service lists a chat's running
  process in another file; they showed as failed or done.
- The background service shows as talpy-den-core in process lists: where it's installed (with the app, or
  `./install.sh --core`), ps, top and system monitors name it so.
- Talpy Chat's task list looks as a dashboard row's does: done tasks muted and struck through, the one it's on in the
  working colour, and +N more past the ones listed.
- A dashboard row's tags, its subagents' lines and its workflow phases' lines light up under the pointer, as Talpy
  Chat's header's tags do.

### Added

- Signed releases: each release's `SHA256SUMS`, which lists the `.vsix`, is signed with the Talpy Den Packages
  key (`SHA256SUMS.asc`), and each file has a GitHub attestation of the workflow run that built it. Installing
  (docs/install.md, Checking a download) says how to check a download.

## 1.30.0

### Changed

- Find a Chat: under a machine's heading (its icon after the chevron), the kinds are a step in and what's found under
  each kind two, so each machine's part stands apart.
- A chat's ±N stays highlighted while it works, until you mark its changes reviewed.
- Talpy Chat's find (Ctrl+F) searches the whole chat: its count has the matches further back than what's loaded, and
  Enter loads back to each one.
- Coming back to a chat that did more than 120 items since you last looked: Talpy Chat loads back to where you left
  off (up to 2000 items), so the New since line and every step since show without Show earlier.
- The tasks and agents lines under Talpy Chat's header sit closer together.
- Lighter while a chat works: the status check writes its caches about 7 times faster (up to 160 ms of CPU each
  before, with a long history).
- Answer Permission Prompts from Talpy Den… and Live Mode… on a computer where Claude Code hasn't started yet: the
  hook goes into `~/.claude/settings.json`, which Claude Code reads as it first starts (it went into no file, while
  it said it was on).

### Added

- A chat on an SSH host or in a container: the Review tab's Open all in VS Code and each file's Diff compare its
  changes there and show them in the VS Code window connected to it (brought up, or opened once you say yes).

## 1.29.1

### Changed

- Find a Chat: a line over each heading (a machine, and each kind of thing found under it), so the kinds stand out
  from the rows.
- A chat's ±N opens its Review tab in Talpy Chat (on an SSH host or in a container too; recent chats show theirs),
  highlighted until you mark it reviewed; Open all in VS Code at the tab's top compares every file side by side, as a
  click on ±N did. The To review and tests tags are gone from the view: the Review tab's head says whether tests ran.

## 1.29.0

### Added

- Find a Chat searches Claude's replies too: after the chats found by their name, folder or your prompts, the chats
  with the words in one of Claude's replies (three, the rest behind *N more in Claude's replies*). A chat it found by
  your prompts or Claude's replies opens in Talpy Chat with its find bar on the words, at that match (read in first
  when it's further back), the keyboard in the find bar: Enter goes to the next match. A first search of a long history
  that runs out of time says so, and the next one goes on from there.
- **Hide This Computer:** while SSH hosts or containers are shown, the eye on the new *This computer*
  heading, the view's **⋯** menu or the host picker's *This computer* line leaves this computer out
  of the view, the Projects tab and the Recap. A chat running or waiting for you here, and its
  queued tasks, still show under the heading, and still notify and count; an account shared with a
  host shows its usage once, on the host's. **Show This Computer** (also on the Projects tab) brings
  it back, and so does taking the last host or container off the view yourself.
  Setting: `talpyDen.hideThisComputer`.

### Fixed

- Permissions: Revoke works for a permission with a long command and no spaces (a grep's pattern and its files, say):
  its question's Revoke and Cancel were past the tab's right edge. The question wraps now; Allow's too.

## 1.28.2

### Changed

- Spinners (Projects, Permissions, a host being checked…) turn smoothly instead of in steps.

### Fixed

- A chat's name on the dashboard is no longer draggable: dropping it on the editor area did nothing,
  since VS Code doesn't let a drag that starts in a webview, such as the dashboard, reach the editor
  area. Use **Open in ▸ Editor Tab** in the chat's **⋯** menu instead.

## 1.28.1

### Fixed

- For a chat open in VS Code's Claude panel, a slash command or `!` command typed in Talpy Chat is
  copied for the panel's input again (**Copy and open its panel**), instead of taking the chat over.
- **Take over here** and **Continue as a copy** say what happened once the message went (the panel
  stopped, a copy Talpy Chat follows now), and nothing else is sent while one is on its way; a
  message that waited behind a copy goes to the copy.
- *Send when this turn ends* on such a chat waits for all of Claude's work there and goes once it's
  idle, instead of being refused and tried again later; a folder Claude doesn't trust yet is asked
  about before it's queued.
- A takeover says when the panel's Claude was stopped but the chat couldn't go on here; a chat whose
  folder is gone says so before anything is stopped.

## 1.28.0

### New

- Find a Chat shows this computer's results as soon as they're found and each SSH host's as it
  answers, instead of waiting for the slowest host. Enter on words not searched yet searches, and
  Enter on a message line no longer closes it.
- A click on a chat's Talpy (or the big Talpy's *… needs you*) opens it as a click on its name
  does: in Talpy Chat by default.
- **Click opens** (`talpyDen.clickOpens`: Talpy Chat, Terminal or Claude Code panel) replaces
  `talpyDen.clickOpensPane` and the **Open in** switch above Recent chats (`talpyDen.reopenIn`),
  which is gone. Your choice carries over: the first time this version starts, it's written into
  Click opens and the two old settings are removed. If clicks opened Talpy Chat and the switch said
  *Claude Code panel*, a chat that isn't running reopens in a Claude Code panel from **Open in ▸**.
- **Open in ▸** in a chat's ⋯ menu has, below a separator, where the chat runs (**Terminal** or
  **Claude Code Panel**), or for a chat that isn't running both places it can reopen in. What a
  click opens is marked *Default*.
- Drag a chat's name from the dashboard onto the editor area to open it in Talpy Chat in a tab
  there, or in a new group beside one (drop it on an edge), as with a file. A chat open in the side
  bar or another tab moves there. These tabs come back when VS Code reloads the window, and Talpy
  Chat's keys and title bar buttons work in them.
- A chat's **⋯** menu has **Open in ▸ Side Bar** and **Editor Tab**, the default place marked, and
  **Change default…** (Settings at Chat Place). With tabs the default, Talpy Chat's view stays in
  the side bar for the chats you put there.
- A chat open in Talpy Chat that Claude isn't running has a row of its own, tagged **Not running**,
  and leaves Recent chats and Starred chats while it's open; closing it in Talpy Chat puts it back.
  Hiding or deleting a chat closes its Talpy Chat too (its tab, or the side bar's view).

## 1.27.1

### New

- Talpy Chat takes over a chat that's open in VS Code's Claude panel: **Take over here** (Enter,
  *Send when this turn ends* and a click on a suggested reply too) stops Claude in the panel, as its
  Stop button does, and the same chat goes on in Talpy Chat, with no copy. The panel can continue it
  once this background chat is stopped (its ⋯ menu: *Stop this background chat…*). **Continue as a copy** (was *Continue here as a copy*) and **Copy and open its panel**
  stay beside it.

## 1.27.0

### New

- Talpy Chat continues a chat that's open in VS Code's Claude panel: **Continue here as a copy**
  has Claude go on with a copy of it in the background, and Talpy Chat follows the copy; the panel
  keeps the original. **Copy and open its panel** (Enter and *Send when this turn ends* too) put your
  message in the clipboard for the panel, as before.

## 1.26.5

### Fixed

- A chat menu's widest item no longer loses its last letters to an ellipsis at some zoom levels
  and fonts though there is room: menus keep a pixel to spare.

## 1.26.4

### Fixed

- A chat menu's **Snooze** submenu in a narrow view, with no room beside the menu, opens under
  its entry instead of over it, so a click on Snooze can no longer land on For 1 hour.

## 1.26.3

- No changes in the extension. This release changes the Talpy Den app: a click on a chat
  opens it in the app's chat area, and a chat's menu offers where it opens.

## 1.26.2

### New

- A background chat's **permission mode** tag is a click: Manual, Accept edits, Plan or Auto,
  at once in a running chat (also while Claude works), else from its next message.

### Fixed

- A background chat's mode tag shows a mode change at once, not after your next message.
- Tags with an icon (Send, Shared, Remote Control) are as high as the others and line up with them.

## 1.26.1

### Fixed

- **Keep only on …** unshares a chat that moved into another folder (a worktree)
  after it was shared, instead of saying so while it stayed shared.
- **Keep only on …** works while the chat runs on the account it stays on.

## 1.26.0

### New

- **Zoom** (talpyDen.zoom): the size of Talpy Den's text in its views.
- **Keep only on …** on the line of a chat shared with an account but used on another, on hover.

### Changed

- A chat that can't move to another account yet keeps **Move to another account…**
  in its menu, greyed, with the reason; a move turns its Remote Control off first.
- An account's CLAUDE.md line reads **Instructions**, drawn like the folds above it.
- The hosts picker leaves out a place with no containers.
- Clearer wording in the chat menu's tooltips, Stop, Hide, Delete and the Shared tag.

### Fixed

- A reply to a chat open in Claude Code's panel goes to the clipboard, and the
  chat is shown, to paste it there: Claude Code takes no message from outside
  for an open chat ("Your prompt was not applied").
- A chat moved to another account no longer shows the steps it had on the old
  account once every step is done.

## 1.25.0

### New

- **A chat in an editor tab too.** Talpy Chat's view in the side bar
  stays where a click opens a chat; **Open in Editor Tab** (the view's
  title bar, a chat's ⋯ menu) puts one in a tab of its own: split it
  beside your code, drag it to another group or into a window of its own,
  keep several open. **Move to Side Bar** puts it back. It moves with its
  reply box and its place, and nothing is read again.
- **Talpy can be still.** Talpy has three levels: Playful, Quiet (what
  Playful Talpy off was) and Still: no moves, nothing drawn while nothing
  changes, his face still showing what your chats do. Pick it in the
  view's ⋯ menu (**Talpy: Playful**) or the *Talpy level* setting.
- **The Claude Code extension's claude, where there's no claude command.**
  Background chats, new chats in Talpy Chat, Keep going and the usage
  numbers now work with the Claude Code extension alone: Talpy Den runs
  the `claude` it comes with (the Open in switch's tooltip says so).
- **The Recap for one machine.** With an SSH host or container shown, a
  row of buttons under the accounts' picks **All machines**, **This
  computer** or one host, and goes with the account you pick.

### Changed

- **Talpy Chat's header says a chat's subagents once:** no *Agents* tag
  there any more, their line under it says it all (how many did what on
  hover); the rows keep their tag. Tags read in one order in the header
  and on the rows, what a chat is first, then what a click does: Remote
  Control and the permission mode swapped places.
- **Times on the 24-hour clock** (14:05, not 2:05 PM) and dates day
  first (Sat 5 Dec), whatever the system's language; the new *Clock*
  setting picks the 12-hour clock instead.
- **The games are under one Games submenu** in the view's ⋯ menu, and the
  accounts' three items under one **Accounts** submenu.
- **Set Up Plan Usage Bars… only shows when it would help:** while an
  account has no plan usage numbers, or old ones while it works.
- **Deep Dig is harder and never the same twice.** The way through moves
  right and left from row to row, rows come near and far apart, the ways
  narrow deeper down, and roots are thicker with rounded ends.
- **What a missing claude command keeps from you, on hover:** what's
  greyed out for it says, in its tooltip, what the command brings and
  where to install it.
- **Go on in Talpy Chat:** a chat last open in Claude Code's panel asks
  **Open in its Claude Code panel** or **Go on in Talpy Chat**.
- **Shared, Remote Control and Keeps going side by side:** a chat's tags
  a click acts on come after where it runs and its mode, on its row and
  in Talpy Chat's header. *Shared* opens Share or move to another
  account…; *Keeps going* moved up from the row's bottom line, and the
  header shows it too.
- **One item for your other accounts:** *Share…* and *Move to another
  account…* in a chat's ⋯ menu are one, **Share or move to another
  account…**.

### Fixed

- **A message held a moment in a Talpy Chat tab is no longer lost** when
  VS Code moves the tab into another window.
- **Talpy Chat no longer scrolls up to an empty view while Claude
  works:** a message's time and Copy bar, left where the message was as
  older ones left the top, made the conversation's end look further down.
- **Two rows of one chat are gone, and rows no longer jump.** A
  background chat's old record no longer shows beside the chat it went on
  in after a `/clear`, and two rows of one chat no longer look as if they
  swap places.
- **The loading circle turns smoothly again.** The spinner beside
  *Reading your chats…* (Recap, Projects, Permissions) jumped and stood
  still while the page was busy; it now turns as VS Code's own spinners
  do, and keeps turning while the page works.
- **Turn on Remote Control works the first time too.** In a Claude
  profile's first use, Claude Code's *Enable Remote Control?* stayed
  open in the chat's terminal; Talpy Den now answers it with your click.
- **Talpy Chat no longer makes a new chat each time you send.** An old
  Claude Code (before 2.1.310) copied the chat at each message: Talpy Den
  now asks you to run `claude update` there. A chat Claude woke as a copy
  goes on as that copy, a new chat a slow host confirmed late isn't
  started twice, and a chat last open in Claude Code's panel asks first:
  **Open in its Claude Code panel**, or go on in the background.
- **A network block isn't a login problem.** A chat a Cloudflare 403
  stopped (*Attention Required!*: a VPN or network the API refused) said
  *Needs input · login required*; it's now **Network blocked**, not
  counted as needing you, and **Keep going** tries it again. One whose
  Claude Code is too old for its model says **Needs a Claude update**.
- **The Recap's currency always applies, euros by default.** Where
  ecb.europa.eu can't be reached (an SSH host, a firewall), the Recap
  stayed in dollars; it now uses the last rate it fetched, else the one
  of the day this version was made, and says so. `talpyDen.recapCurrency`
  is `EUR` unless you pick another.
- **Two chats that need you no longer swap places** every few seconds
  when Claude's background service rewrites their records.
- **On Windows, the view says Talpy Den doesn't run there yet.** Its
  checks need Linux or macOS; each one failed (*No module named 'fcntl'*),
  again every few seconds. Now none runs.

### Better

- **Talpy Chat goes back as far as a chat goes.** A bookmark further back
  than the newest 2000 steps said *Too far back* and a click only copied it,
  and **Show earlier** stopped there. Now such a bookmark opens the part of
  the chat around it (quick in a chat of any size), and **Show earlier** goes
  on into the part before the newest 2000; its end has **Show later** and
  **Back to latest**.
- **An SSH host's button by its name says Disconnect.** It had a struck-out
  eye (*Stop showing*); it stops reading the host and now closes the
  connection to it too. A container's is a Disconnect as well.
- **The right-click menu hides the selection's buttons.** *Reply to
  this* and *Explain this*, which the menu has too, hide while it's open and
  come back if it closes with the selection still there.
- **The token line under an account's plan usage is gone.** It (*Tokens
  today 36.5M (236.4k out) · 7 days 3.6B (11.4M out)*) and the last days it
  unfolded said again what the **Recap** tab shows: today's and the week's
  tokens, by day, project, model and account. The `talpyDen.showTokens`
  setting went with it, and the status checks no longer add up each
  account's tokens.

## 1.24.1

### Fixed

- **Menus answer from the moment they open.** A chat's ⋯ menu and the
  right-click menus built like it started listening for Escape and a click
  elsewhere, and took the keyboard, a frame after they were drawn, so a quick
  Escape could slip past and leave the menu open. Now they do it from the
  moment they're on the page.
- **An agent's panel shows its type and model whole.** At the side panel's
  narrowest or in a wider font, *general-purpose · Sonnet 5.5* lost its model
  to an ellipsis; now each part goes to the next line when there's no room
  for it, cut only if one alone doesn't fit.
- **Filter by Color's dots sit in the middle of their rows,** in any font
  (they sat on the text's baseline, 1 to 2 px high).
- **Your message to a chat in tmux never goes to one of its agents.**
  Claude Code's terminal can show one of the chat's agents in place of the
  chat (↓, then Enter on it), and what's typed there goes to that agent.
  Talpy Chat no longer types your message into such a terminal: it says so,
  and you send it again once the terminal is back on the main chat. A
  background chat already got your message in the main chat, whatever its
  terminal shows.
- **Stop and Remote Control in a background chat never act on one of its
  agents.** When the chat's terminal shows one of its agents (also after
  every terminal has let it go), Talpy Chat's Stop would have stopped that
  agent and left the chat at work, and still said "Stopped"; with its agents
  or tasks list open, Stop only closed the list. Remote Control's switch
  would have typed its command into the agent's prompt. Now neither types
  anything then: each says what the terminal shows, and you switch it back
  to the main chat (`claude attach`) first.

## 1.24.0

### New

- **Workflows in Talpy Chat and on the dashboard.** A chat that runs a
  workflow (Claude Code's Workflow tool: a script that starts subagents in
  phases) shows it as Claude Code does under its prompt: in its Talpy Chat
  tab, a line with a thin bar, its name, the phase it's on and its count
  (*Review · 2/3*: its agents done of those started), how long it has run
  and its tokens. Click it for its phases and their agents (what each one is
  doing; Open the whole run). One that ended keeps its line for 10 minutes,
  then goes under *Earlier workflows*. A chat's row shows a running one as a
  **Workflow 2/3** tag. Its agents aren't counted in the chat's **Agents**
  tag: each workflow counts its own.
- **Ultracode as a new chat's effort.** **New Chat…**'s ⚙ line, a new
  chat's ⚙ line in Talpy Chat and `talpyDen.newChatEffort` (`ultracode`)
  offer **Ultracode** right after Max: Extra high effort with ultracode on,
  as `claude --effort ultracode` starts it (Claude Code 2.1.312 or newer).
- **Mark as done and Snooze.** A chat that needs you has **Mark as done**
  and **Snooze** (for 1 hour, 3 hours, until tomorrow 9:00, until it
  changes) in its menu: it reads *Marked done · 4m* or *Snoozed till
  14:00* and leaves the badge, Focus, the status item and notifications
  until it changes or its time comes; the jobs file (a desk display) lists
  it as done or idle too. **Mark as needing me** and **Unsnooze** undo them.
- **Talpy Chat: Chat width.** The conversation fills the tab
  (`talpyDen.chatWidth`: `fill`, the default); `column` is the old 860 px
  column, also *Readable column* in a chat's ⋯ menu.
- **Talpy Chat: a picture has Open and Save as…** on its line and in its
  right-click menu (VS Code's save dialog, from your Downloads folder); an
  SSH host's picture is brought here first.
- **Talpy Den's core, once for all your windows (optional).** Each window
  runs Talpy Den's core itself: its checks, its Python, Talpy Chat's logic,
  its notifications. From a clone of the repository, `./install.sh --core`
  (Node 18 or newer) installs that core as a background process instead, a
  systemd user service its socket starts, which every window connects to as
  it starts, each with a session of its own. Nothing you see changes: a
  test runs one scenario both ways (the view, a chat's tab, Find Chat, New
  Chat, a setting, Refresh, demo mode) and compares what a user would see.
  With no core (none installed, not running, of another build, unreachable
  within 3 s, or `TALPY_DEN_CORE=off`), a window runs its own, as before;
  **Talpy Den: Show Log** says which, and why. If the core restarts, the
  windows connect again (the chat tabs it opened close, the view gets
  everything again); if it's gone, each runs its own from then on (a core
  that can't start is tried at most 5 times a minute). A reply
  a chat tab was holding a moment (sent while Claude works) still goes:
  the core sends it at once as it stops, unless the chat may run in the
  window's own terminal, which it no longer reaches (its journal says so). The
  windows and the core talk over a Unix socket only you can reach, never a
  network port, and the service's journal gets lifecycle lines only.
- **A menu for each chat.** Everything you can do to a chat is in one menu,
  VS Code's context menu: the ⋯ on its row (on hover), a right-click on the
  row (not in a text box, nor over a selection), Shift+F10 on it, or the ⋯
  in its Talpy Chat tab's header. It has the chat's colour (VS Code's eight,
  then Reset to default), Star, Keep going after limits and Notify me for
  this chat (switches: they flip at once and leave the menu open), Open in
  Talpy Chat and where the chat runs, Go on at …, Rename…, Share…, Move to
  another account…, Move to a Claude Code panel…, Remote Control, Stop, Hide
  and Delete. A row keeps only the button its state calls for: Stop while
  the chat works, Keep going at a usage limit; what tells its state stays
  (Goes on at …, Keeps going, the ★). A recent chat's buttons are in its ⋯
  too. The menu, and the colour filter's, work as VS Code's own menus: no
  item is chosen as it opens (↓ takes the first), the item under the
  pointer is the one chosen, in the list's hover colour, PageUp and
  PageDown go to the first and the last, Tab does nothing, and a menu with
  no room below its ⋯ opens above it.
- **Notify me for this chat.** Switched off in a chat's menu, Talpy Den
  never notifies of that chat (waiting for you, done, usage limits),
  whatever the notification settings say; it still counts in the badge.
- **Rename a chat.** Rename… asks for the name, then sends Claude Code's
  /rename to the chat once its turn is over, the way your messages go:
  Claude Code keeps the name, so every list shows it. Talpy Den keeps no
  name of its own and still finds, opens and resumes the chat by its id, so
  two chats can share a name. A chat whose route can't take the command
  says so, and nothing is sent.
- **Move to another account….** A chat's menu moves it to one of its
  machine's other accounts, each with its 5-hour use, the one with the most
  room left in the limit that stopped it first: the hand-over the row's
  Continue on … did, now for any chat no Claude is busy with.
- **A colour for a chat, and a filter by colour.** A chat you give one of
  VS Code's eight colours in its menu gets a stripe on its row's left edge
  and a dot after its name, on the view and in its Talpy Chat tab's header,
  and its row, its recent chat's line and its Focus line are tinted in it
  (as much of it as keeps the text readable); its Talpy Chat tab is framed
  in it, 3 px round the whole page. Every window shows the same, kept with
  the chat's star. Black on a dark theme and White on a light one get an
  edge, so they read; chats you never colour look as before. **Filter by
  Color**, beside Focus in the view's header, shows only the chats of the
  colours you check (more than one at once): running, recent and starred
  ones, in Focus too, whose heading then names the filter and says when
  other chats need you. An account with none of them keeps its usage bars
  and says so in one line. **Clear Filters** shows every chat again, and the
  view keeps the filter as it keeps Focus. Focus's button is now a target
  (VS Code's Zen Mode icon), so the two don't look alike.
- **The view's pages can draw VS Code's dialogs, settings page and command
  menu themselves,** for a window that has none of its own: quick picks,
  input boxes, message boxes, toasts and progress with VS Code's look, keys
  and words, a settings page laid out as VS Code's Settings editor, and a
  command menu that works as VS Code's Command Palette. VS Code's own view
  and Talpy Chat tabs never draw them: VS Code shows its own, so nothing you
  see changes.

### Better

- **A working chat draws four frames a second, not ten to twenty.** Talpy's
  glyph on the working line drew 10 pictures a second, a running tool
  call's ● 10 more once it began on another beat than the glyph's, and the
  context tag's little bar slid for 0.6 s at the screen's rate each time it
  moved on. Now the small things that move (the glyph, the ●, the spinners)
  move in steps, four a second, all on the same frames whenever each began;
  the turn's clock comes with them; the context bar moves at once; and a
  chat said again unchanged isn't drawn again. The spinners turn an eighth
  of a turn a step instead of on a CSS animation at the screen's rate.
  Measured with the demo page (% of one core, software compositing): a
  working chat's tab 10 → 4 frames a second and 2.3 → 1.2, its Steps tab
  with new steps coming in 16 → 4.6 frames a second and 7.8 → 4.6.
- **A working chat draws only what changed.** Each new step of a chat at
  work drew its whole conversation again in its Talpy Chat tab, and a
  spacing rule of its Markdown made the page restyle every element of the
  conversation each time a row came or went. Now a row is drawn again only
  when its message changed or what it shows did (unfolded, still running,
  your answer on its way): a new step draws its own row and the working
  line, and about 20 elements are restyled instead of 1,400 (120 messages)
  or 6,000 (500). Measured with the demo page, a new step twice a second:
  28 → 2.4 ms a step with 120 messages, 103 → 4.9 ms with 500. Nothing on
  screen changes.
- **Talpy Chat's header is one bar, in the chat's colour.** The chat's name,
  state and machine, then its buttons and its ⋯, in one row; a chat you gave
  a colour has it as the bar's ground. A right-click on the bar opens the
  chat's menu.
- **Talpy Chat: Show earlier keeps your place.** The older messages come in
  above what you were reading, which stays where it was.
- **Talpy Chat: a message's time, bookmark and Copy show above it,** never
  over its text, and step aside while you drag a selection.
- **Talpy Chat: the Review tab shows at once,** compared ahead as a chat's
  turn ends and kept while nothing it compared changes; git is asked once
  per folder, not once per file.
- **Filter by Color shows each colour's dot** before its name.
- **A chat on an SSH host opens faster, and its tab no longer keeps a slow
  link busy.** A host's answers come back compressed (zlib on the host, put
  back as it was here): on a made-up chat, a read of 960 items came back as
  124 KB instead of 723 KB, which over a 150–300 KB/s link was most of the
  9.6 s a large chat took to open. And a tab of a chat there read it every
  5 s while Claude worked or waited (every second after you sent something),
  each read sending ~270 KB of code to the host: the host's watcher the tab
  already runs now also watches its chat's transcript (only its size and
  time) and says when it's written, so the tab reads it then (at most every
  5 s while Claude writes it), and otherwise
  once a minute. The code it sends goes with xz where the host's python3
  has lzma, a fifth smaller than with zlib (264 KB → 210 KB to read a
  chat). Nothing more is installed or kept on the host.

- **A line where new begins in Talpy Chat.** Coming back to a chat that went
  on without you, "Since you last looked" says what it did and its click goes
  to where you left; now a thin line in the accent colour, "New since 14:32"
  (the time you left), marks that place in the conversation, just above the
  first item that came in meanwhile (on Steps, the first step), and the click
  lands with it in view. Once you've seen it (in view for a moment with the
  conversation at rest: a glimpse while scrolling doesn't count), it goes
  when you've been at the newest part for about 10 seconds with the tab in
  front; till then it stays. It goes at once when you send a message (not
  with Recap's /recap) or another tab comes in front; back with new items,
  it's at the new point. It takes no room: nothing you read moves.

- **Talpy Chat's text as it scrolls.** Two likely causes of text that looks
  soft and shimmers while the conversation scrolls are changed. The
  conversation and the side questions scroll on an opaque background (the
  page's own: nothing looks different), so Chromium can scroll them on the GPU
  and keep the text's subpixel edges; at scale 1.5, where it already scrolled
  the see-through conversation on the GPU, 36% of the text's edge pixels kept
  them, now 80%. And the blinking dot of a tool call still going has no layer
  of its own inside the scrolling conversation any more (it steps on the
  page's beat).

- **The Reply to this / Explain this bar in Talpy Chat goes with the
  selection.** Scrolling with text selected closed the bar. Now it stays under
  the selection's last line, hides while that line is out of view and comes
  back with it, and stays inside the list (not over the reply box).

- **↓ Latest in Talpy Chat, and a chat read far back stays quick.** Whenever
  the conversation isn't at its newest part (after going to a bookmark, a
  search's match, or scrolling up), a floating ↓ Latest over its bottom takes
  you back; ↓ 2 new when new messages came in meanwhile (it was "2 new ↓",
  shown only then). A chat read further back for a bookmark or with Show
  earlier (up to 2000 items) is read as at first again once the button, or
  Ctrl+↓ or Alt+↓ past the last message or bookmark, takes you back (scrolling
  back down by hand keeps what was read), so each later read is quick again
  (0.4 s → 0.15 s a read on a made-up chat of 1,900 items), and with the find
  bar open a chat read again is searched again only where it changed.

- **A resumed subagent counts its time from the resume.** A running agent
  showed "running · 2h 17m" where Claude Code's agent list said "1h 30m 9s":
  Talpy counted from the agent's first entry, Claude Code from the prompt that
  began its current run. Reminders and queued messages inside a run don't
  restart it. The row's tooltip says when it first started.

- **The tasks and the subagents open on their own in Talpy Chat.** The line
  under a chat's header ("0/3 · what it's on") unfolded the tasks and the
  subagents together, so the subagents looked like part of the task list. Now
  it opens and folds only the tasks (a chat without a task list: its
  subagents, as its line says), the header's Agents tag only the subagents,
  and with a task list a small "Subagents" heading sits over the subagents
  whenever they are shown.
  The shortcut does what the line does.

- **Lighter while the pets move and Claude works: one beat for what keeps
  moving.** The view drew its pets on every frame of the screen (the big
  Talpy 60 pictures a second), its light and stars pulsed on animations of
  their own, each Talpy glyph had a timer of its own and Talpy Chat's
  blinking ● ran at the screen's rate. Each of those has Electron draw the
  whole window again. Now all of it moves on one beat, 30 times a second in
  step with the screen: the chats' pets keep their 30 pictures a second but
  move about 30 times a second instead of 60, the big Talpy has 30 pictures
  instead of 60 (every frame while you hold a pet or play a game), the
  glyphs and the dot 10. Nothing moves while the view or tab is hidden.
  Measured with the demo pages (% of one core): the view with its pets
  52 → 37, a working chat's tab 8.2 → 5.9 (its Steps tab 21 → 6.3), ten
  working chats 79 → 55. What they draw is the same.

- **Faster on SSH hosts and containers over a slow connection.** Nothing is
  installed on a host, so Talpy Den sends its code with every check (about
  920 KB to read a chat, 630 KB for each check of a host). Over a slow link
  (a jump host, say), that took most of the time. Now it goes compressed,
  a quarter of its size, and the host's `python3` unpacks it from its stdin;
  still nothing is installed or kept there. Reading a chat over a 300 KB/s
  uplink takes 1.4 s instead of 3.6 s; on a fast network it's as quick as
  before.

- **The status check keeps one Python running instead of starting one every
  2 s.** Starting Python was most of what each check cost. Now each window
  keeps one Python that answers its checks, with the same answers. If it
  stops or hangs, the next check starts a new one; if it stops three times
  within a minute, the checks start Python each time again for 10 minutes.
  Measured with made-up chats, a check every 2 s for a minute (% of one
  core): 3.1 → 0.7.

- **A status check costs less with many chats.** Each check read every
  account's `.claude.json` dozens of times and listed every chat folder
  again. Now that Python keeps what didn't change since the last check:
  each folder's list of chats (listed again only once a chat was added to
  it or removed; each chat is still looked at, so a new turn shows at
  once), the account files and Talpy Den's own caches (read again only
  once they changed), and each account and folder is worked out once a
  check. The answers are the same. With 1,200 made-up chats over three
  accounts, a check where nothing changed: 47 → 17 ms of CPU.

### Fixed

- **Menus: a row's letters are whole again.** The bottoms of g, y and p
  were cut (the chat menu's *Keep going after limits*).
- **Deep Dig: Talpy's words show over his head.** His bubble showed far
  below him when he bumped into something deep down.
- **Talpy's Run: his feet take turns and keep pace with the ground.** One
  foot bobbed fast while the other never moved.
- **A task queued for later** (New Chat… → Start with a task… → Later…) no
  longer comes back as the next New Chat…'s unsent task.
- **A message or /compact for when the turn ends goes once Claude's turn is
  over.** It waited while the chat counted as at work, and Claude Code counts
  a chat as at work while a background subagent or shell it started runs: a
  chat waiting on its subagents, with watch loops running for hours, kept
  *Sent when this turn ends: /compact* for hours, where Claude Code's own
  queue runs it as soon as the turn is over. Now it goes then, into the
  chat's prompt or through Claude's background service, and what runs in the
  background goes on. A message never stops a background chat that runs
  commands or subagents in the background: when Claude's service doesn't
  take it, one for when the turn ends is tried again a minute later, and
  from the third refusal on every ten minutes (*Tries again at 14:31*, the
  service's reason on hover); a plain Send isn't sent, with the service's
  reason. A chat's replies go in their order (one that failed waits for you
  and doesn't hold the others), and one for an SSH host's chat whose turn
  ran after all is tried again after the host's next check, not at each
  refresh.
- **Compact now while only what a chat left running works.** A chat whose own
  turn was over, with only its subagents, monitors or commands still at work,
  offered *Compact when this turn ends*, though Claude takes `/compact` at its
  prompt at once then. It now offers **Compact now** there. And Compact,
  Continue in a New Chat and Recap, clicked while a background chat asked for
  a permission, denied it with `/compact` as the note; they now wait till it's
  answered and the turn is over.
- **A chat's working line says what its agents do once its own turn is
  over.** A background chat whose turn had ended, its subagents still at
  work, said the end of Claude's last reply there, the same words as the
  reply above it. It now says the running agent whose step is newest, else
  a running workflow, else its background commands.
- **A chat tab's subagents get a line of their own** under the header, after
  the tasks and the workflows, and the agents list (there and under a
  chat's row) shows the newest first, the running ones before; past 5 (the
  running ones counted, and never hidden), the rest wait under *Show N
  earlier agents*.
- **An agent's own chat, live:** an agent's **Open its chat** (in a chat
  tab's agents, under a workflow, and under a chat's row in the side bar;
  on each agent's line too, the speech bubble under its fold arrow)
  opens its conversation beside the chat, in the side questions' place:
  its task, its steps as they come, what the main chat sent it and its
  report, with **Open as Markdown** for the whole run. While it runs, a box
  asks the main chat to pass your words on (Claude Code can't write to an
  agent from outside; it costs the main chat a turn).
- **Talpy Chat's side panel, wider or narrower:** drag its edge beside the
  chat (the side questions', or an agent's chat in their place), as VS
  Code's own panel edges; every Talpy Chat opens it at that width. From
  280 px to what leaves the chat 360 px; a double-click gives it its usual
  width back. With the keyboard: Tab to the edge, then ← and → (Shift: by
  more), Home for the usual width.
- **A message's time, bookmark and Copy stay sharp while the list
  scrolls:** their bar is placed on whole pixels.

- **Keep going stays on until you switch it off.** A chat that kept going
  was let go as soon as a turn of it ended by itself, so a chat that ends its
  turn while its subagents work stopped keeping going after one go-on. Now it
  goes on after every usage limit that stops it, until you switch it off: its
  ↻ Keeps going tag, the row's ↻ button (shown pressed while it keeps going),
  Stop and turn Keep going off, or cancelling its queued go-on. Hiding or
  deleting the chat switches it off too. The usage cap still stops kept chats
  at work. Stopping or interrupting a kept chat is you taking over: it goes
  on again only after its next usage limit (Stop made it go on again a few
  minutes later): each Stop, Interrupt or Talpy Chat Stop of it is noted,
  and a try again queued before it doesn't run. A turn that broke off on an
  API error, or whose process ended with no stop of yours (a crash), still
  tries again. A window read after a stop counts as reset early only below
  50%. Hiding a kept chat cancels its queued go-on too. One window or widget
  looks after kept chats at a time, the lower usage cap first, and the window
  that cap holds shows as the account's cap everywhere, so queued tasks and
  go-ons wait for it. A host's chat stopped by its stop command is noted once
  the command ran there. A go-on after the usage cap stays through a Stop;
  a refused reply for when the turn ends waits for you after a Stop instead
  of trying again by itself. A host that isn't shown, with only idle kept
  chats, is checked every 5 minutes. The one-off Go on at … says it goes on
  once.

- **Keep going goes on when the limit is really gone.** A chat that keeps
  going and that Claude's weekly limit stopped waited three days for the
  reset Claude named, though the account's weekly window was reset within
  the hour; and when it later stopped on a 5-hour limit that reset at 02:00,
  it still waited for the weekly one (one go-on per chat, and the old one
  won). Now the window that notifies checks each queued go-on against the
  account's usage and the chat's newest stop at every check: it goes on now
  once that limit is over, or a minute after a limit that resets sooner,
  never into an account still at its limit, and `go-on.log` says each time
  it was brought forward and why. A chat's limit is over in its row too once
  its window, read since, is below its limit. As in Plasma; SSH hosts' and
  containers' chats too.

- **An answer never reaches another prompt of the same line.** A prompt
  that came through the permission hook and one read from the transcript
  were told apart only by their one line (*Edit: config.py*), so Allow or
  Always allow on one (a toast, a row, Talpy Chat) could answer the next.
  Now an answer goes on only while the chat asks that very call (its tool
  and everything it's called with); else *It asks something else now*.
- **Ctrl+Alt+Shift+Y no longer allows a prompt you haven't seen.** Allow
  the Oldest Prompt answered the prompt that had waited longest, so when the
  one you looked at had just been answered in its terminal, it allowed
  another chat's that came a moment before. It now never answers a prompt
  that came in the last two seconds (*A prompt just came: look at it
  first*), nor one whose chat no longer waits for it.
- **Always allow says what it allows, also for a chat in tmux.** Answered
  with its dialog's keys, Always allow pressed Claude's *Yes, and don't ask
  again for …*, whose words only Claude's dialog showed. With keys it's now
  offered only for an edit, as **Allow all edits**; a command's you choose
  in the chat.
- **A reply typed into a chat's terminal never answers a dialog that came
  up meanwhile.** Talpy Chat types your message into the terminal (or tmux
  pane) that runs the chat, then presses Enter a moment later; a permission
  dialog that came up in that moment took the Enter as its *Yes*. The chat's
  state is now read again right before the Enter: if it asks something, the
  message waits in its prompt (*It asks something first*).
- **A reply chip never runs a command.** A chip made from Claude's question
  or from its guess at your reply sends its text with one click, and a text
  that begins with `!` runs in Claude's shell mode with no permission
  prompt (`/`: a command). Such a choice now makes no chip.
- **A permission request planted in `~/.cache` is no longer read.** The
  folder an older permission hook wrote to is read only on SSH hosts and in
  containers: here, whatever may write your cache could make a waiting chat
  show its request and refuse your answer to the real one.
- **Your messages no longer show in the process list.** A message, a side
  question, a new chat's task, a note after Deny, a question's answers and
  a commit's message went to Talpy Den's helper on its command line, which
  every user of the computer can read while it runs; they now go on its
  input, as they already did to SSH hosts.

## 1.23.0

### New

- **Deep Dig, a game of steering.** *Dig with Talpy* in the view's **⋯** menu
  (`talpyDen.digWithTalpy`; four quick clicks on him may pick it): his stage
  fills with earth and he digs straight down while roots, rocks, buried
  pipes, bottles, boulders and beetles come up at him. He goes where the
  pointer is over his stage (← and → too; a drag on touch), easing there and
  leaning into his way, through the way each row leaves (always one he can
  reach in time). The earth changes as he goes deeper; a twinkling cookie is
  worth 10 m. The first bump ends it with how deep he got and your best,
  kept by the extension. Not with reduced motion.
- **Talpy's Run, a game you can lose.** *Run with Talpy* in the view's **⋯**
  menu (or four quick clicks on him, which may pick it beside Peekaboo):
  his stage grows taller, its headline and counts fade out, and he runs
  while rocks, flower pots, hedgehogs, stumps, logs and birds come at
  him, more kinds the further he gets, with grass and clouds going by
  behind, and now and then a twinkling cookie worth 10 m. He falls, lands
  and steps as a body would. Click, tap, Space or ↑ to jump; hold ↓ or the
  right mouse button (swipe down on a touch screen) to dig in under a bird.
  It gets faster as he goes, and the first bump ends the run with how far
  he got and your best (*New best!*); a click runs again (with none in 5 s,
  the view is back to your chats). Your best is kept by the extension, in
  every window. Not offered with reduced motion. *Play with Talpy* is now
  *Play Peekaboo with Talpy*, *Run with Talpy* and *Dig with Talpy*.

## 1.22.2

### Better

- **What an agent is on stands apart from its task.** The chat tab's strip
  says a running subagent's task, then, apart from it and in the working
  color, the call it's on (*▸ Searching for weeksInYear*); under each
  running agent's task its call reads *▸ Reading week.py* in that color too,
  as a chat's own *▸ what it's doing* does. A finished agent's line stays
  dim.

### Fixed

- **Remote Control turns on with a hint in the prompt.** The phone button
  refused with *Something is typed in its prompt* when nothing was: Claude's
  hint in an empty prompt (*Press up to edit queued messages*, a suggested
  reply) read as typed text. Only text drawn plainly counts now, as Claude
  draws what you type; hints are dim.

- **Agents' and chats' lines, put right.** An agent's **Running now** left
  out a long command when a quicker call of the same reply came back first,
  and its line then said *(thinking about the result)* while the command
  still ran; now it stays listed until it's back. An agent that failed on an
  API error (a usage limit) showed no context; now it shows its last real
  reply's, as Claude counts it. In live mode, a call you allowed after
  Claude asked went back to the exact call and an edit you allowed lost its
  *+12 −3*; now both keep their words and counts. A working background
  chat's line could say your own message for a few seconds (*▸ continue*);
  now it says what Claude is on.

## 1.22.1

### Better

- **Agents say what they do, in words, and how big their context is.** A
  subagent's line was its raw tool call (*Bash: sed -n 1,25p CHANGELOG.md |
  cut -c1-400; …*). Now it says the call in Claude's words for its tools
  (*Reading the top of both CHANGELOG.md files*, *Editing week.ts*,
  *Searching for tipChatAct*) and ends with its context now (*222.7k
  tokens*), the number Claude's own agent list shows. Click an agent:
  **Running now** lists the calls it's on, exactly as Claude ran them, each
  with how long it has been running; its total reads *tokens processed*. A
  chat's own line says its call in words too, and a background chat at work
  shows Claude's own line for what it's on while that line is new. Nothing
  extra is read for it.

- **The chats a Recap tip names line up.** Their numbers stand in one column
  with the tips' shares and their **Stop** or **Keep going** with the
  commands, whatever their tip has on the right; every row is as tall, and
  the hours read *24h* as the tab's other durations do. In a narrow side bar
  the commands' column goes: the shares and the numbers end at the right
  edge, and a tip's command or a chat's button gets a line of its own, so
  the tips' words and the names keep their room.

## 1.22.0

### New

- **Remote Control: see it, open it, turn it on or off.** A chat that has
  Claude Code's Remote Control on (claude.ai/code and the Claude app show it)
  has a **Remote Control** tag with a phone, on its row and in Talpy Chat's
  header, as Claude's own panel shows it; a click opens the chat on
  claude.ai/code. A background chat's phone button (pressed while it's on)
  turns it on or off, as `/remote-control` does in its terminal: Talpy Den
  types the command in, and to turn it off picks *Disconnect this session* in
  Claude's dialog once it sees the mark there. Also while Claude works (the
  command runs at once and the turn goes on) and while it waits for your
  reply; not while a permission prompt or question of Claude's is open.
  Here, on SSH hosts and in containers.

### Better

- **Enter again sends a queued message now.** A message sent while Claude
  works waits 5 s, to be taken back. Enter again in the empty box now sends
  it at once, as **Send now** (or Ctrl+Enter) does.

- **What got done, in one list.** The Recap's *Where Claude worked* and
  *Chats it worked on most* are one section, *What got done*: a row per
  project with its commits and the files Claude's edits changed (*14
  commits · 212 files*), its time and amount. A click unfolds its chats,
  here and on an SSH host alike, each with Claude's recap of that work,
  its commits' subjects and, while you haven't reviewed its changes, *To
  review* with its tests; the folder button at a row's end opens the
  project on the Projects tab. What Claude did in all is the list's last
  line, with the period before's in its tooltip.

- **Your plan, in the Recap.** After *What got done*, a line per account
  says what the days shown meant for its plan: how much of its week they
  used (from the readings of it Talpy Den keeps, so use on claude.ai
  counts too), how many 5-hour windows ran full, how often it ran out and
  how long chats stood stopped by it (*66% of the week used in these days
  · 3 full 5-hour windows · ran out 3 times, chats stood stopped 4h 10m in
  all*); over a month or everything, each week on its own (*Weeks: 72% ·
  100% · 41% so far*), never added up past 100%. On today's Day the
  windows now are under it. Each project's row says its share of your
  week (*≈ 28%*, an estimate; a chat's and a day's in their tooltips),
  where the readings cover the days shown.

- **Where the usage went.** *At API prices*, by model, is now *Where the
  usage went*: the models' rows, with what each was the period before,
  then, as your plan's limits count it (weighed as Claude Code's `/usage`
  weighs it), how much went to subagents, to requests over 150k of context
  and to each effort level, each with its share the period before
  (*Subagents · 31% of usage · was 24%*).

- **Tips that stand on something, and act.** Each tip says what its share
  was the period before, and offers what acts on it: the chats that ran 8
  hours or more, with **Stop** for one that's idle (it asks first); the
  chats with the most requests over 150k of context, or that you came back
  to cold; the chats a usage limit stopped, with **Keep going** where the
  chat list offers it (that tip goes once they all keep going);
  **Permissions** for the time Claude waited for your answers; a name opens
  its chat. Coming back to chats after their cache expired is a tip like
  the others, from a tenth of the amount; days with too little in them say
  so instead of tips; a plugin's skill is one tip, not two; a tip's share
  is said once.

- **Your plan's limits over time, last in Overall, and right.** No more
  fold in the middle of the tab: it's Overall's last section, worked out
  only once you scroll to it. It starts with how full each of your weeks
  got (a bar per week, a red mark where it ran out, how many of its 5-hour
  windows ran full; a week the weekly limit began during says from when
  it's counted, its bar dimmed), then the changes of your limits (*No
  change seen since 12 Mar*), then what a window holds as one estimate:
  the upper end of your windows, since use not seen here only makes one
  look smaller (*5-hour window ≈ $180*), its share of the week from the
  readings themselves where there are enough, how long one lasts, one
  token figure in your mix with a bar of it by API price, and a chart with
  each stretch of the same limits on its own scale. The sizes, the share,
  the tokens and the chart agree.

- **The Day has its hours, and a day's name opens it.** On a Day, the
  chats' timeline has its whole hours, and pointing at it draws a line
  across every chat and says which worked, waited for you or were paused
  then. In the Week, a day's name opens that day alone; its row still
  unfolds its chats.

- **The Recap says each thing once.** The line of facts under the tiles,
  the *Other tools* line and the sentence about the cache under the models
  are gone (the timeline and the Tokens tile say them), and the Tokens
  tile's label says the cache's share (*Tokens · 98% cache*).

### Fixed

- **The Recap compares only with days it has whole.** A period before that
  began before the first chat the Recap has was compared as if it were
  whole (a month could say *+640 prompts* against 30 days of which it had
  5). Now there's no change on its tiles, the tooltip says since when the
  Recap has your chats, and the trend shows that period as a dot.

- **The Recap's API prices are today's, and a guessed one shows.** The
  prices are the API pricing page's of 18 Nov 2026, with Fable 5.2 and
  Mythos 5.2 (priced as Fable 5.1 before). A model newer than the list is
  priced as the newest of its family: its row says *≈*, with a tooltip, and
  the cost tile's tooltip says how much of the amount rests on that guess.

- **How often your plan ran out, not every chat it stopped.** The Recap
  counted stops within an hour of each other as one, so one full window
  stopping chats for hours counted several times. Now it counts how often
  each account's plan ran out (every stop until that limit resets is the
  same time) and keeps the chats: *your plan ran out 3 times (8 chats
  stopped)*. The timeline still marks each chat's stop.

- **Your plan's limits over time: no changes from stale readings.** A
  status line written again with older numbers made changes of your limits
  that never were (three in half an hour). Now such a reading is left out,
  a change has to hold in the reading after it, and changes close together
  count as their net.

## 1.21.0

### New

- **Side questions fold, and match in every window.** A click on a side
  question's › folds it to its question (again: unfolds it), kept with it,
  so it stays so in every window and after a reopen. One asked, removed or
  folded in another window (Plasma's too) shows here at once, not only once
  the chat changes.

- **Ask from here.** Right-click a message in Talpy Chat for *Ask from
  here*: side questions then see the chat from that message's turn on, not
  all of it, so a long chat's side question sends that part. The line under
  the box says where it starts and how many tokens that is, a line in the
  chat marks the spot (while a part is picked, the panel open or not; a
  click on the panel's line goes there), and × goes back to the whole chat.
  Explain this asks about what side questions see: the whole chat unless you
  picked a part. An answer about a part says so and offers *Ask with the
  whole chat*.

- **Trust a folder from Talpy Chat, and the message goes.** A message to
  a chat that isn't running didn't go when Claude doesn't trust the folder
  it goes on in (one you renamed since, say). Now Talpy Chat asks
  Claude's own question, as New Chat… does: *Trust It and Send* keeps
  your yes where Claude keeps it and sends the message. The same for a
  new chat's first message.
- **Talpy Chat says what runs in the background.** Under its working line,
  a muted line for each shell a chat runs in the background: the
  command's first line and since when. The Steps tab has the whole
  command, a long one folded with **Show more**. When Claude's turn is
  over and only those run, the line says *Waiting on a background
  shell…*. Nothing shows while none runs.

### Fixed

- **A new chat with a picture starts again, on Claude Code 2.1.326.** A
  new chat whose task named a pasted picture didn't start in the
  background: *Added folder not trusted: ~/.cache/talpy-den/images*. Since
  2.1.326 Claude Code wants a folder added to a chat trusted, as the chat's
  own folder is. Now the chat may read the pictures folder, and only that,
  without asking, so nothing has to be trusted.

## 1.20.0

### New

- **Side questions beside the chat, and Explain this.** Talpy Chat's header
  has **Side questions**: a panel where you ask about the chat without adding
  to it, as Claude's `/btw`, and Claude answers from what the chat has so far
  while it goes on with its work. **Explain this**, beside **Reply to this**,
  asks about what you selected. Follow-ups go with the answers before them,
  and the answers stay with the chat to read again. Answered on the chat's
  own model, or on Sonnet or Haiku to use less of your limit; the line under
  the box says how many tokens the first question in an hour sends again.
- **A new chat in the folder you have open.** Talpy Chat's empty view in
  the side bar has a button for each folder the window has open, **New chat
  in talpy-den**: a new chat there on the default account in a click (your
  first message starts it), and **Other folder or account…** for New Chat….
  New Chat… lists the window's folders first, marked *(open here)*, also
  one no chat ran in yet; Claude's trust question comes first where it's
  needed.

### Better

- **Every row says how full its chat's context is.** *31% used* showed only
  where Claude Code's status line runs with Talpy Den's snippet; now chats on
  SSH hosts and in containers, chats in VS Code's Claude panel and accounts
  without the snippet show it too, counted from the chat's newest reply as
  Talpy Chat's *Context 31% used* tag counts it. Fable 5.2 chats show it in
  Talpy Chat too.

### Fixed

- **Choose folder… opens a new chat in Talpy Chat, asking first.** A folder
  picked for a new chat in Talpy Chat always went to a terminal, without
  Claude's trust question: part of the helper's answer was dropped. The
  same dropped the question before a Claude Code panel chat opens on an SSH
  host or in a container with no window there (shown as an error instead),
  and the note that a go-on waits for a chat's background commands.
- **A background chat you cleared shows the conversation it's on.** After
  `/clear`, its row kept the conversation before it (its last reply, its
  context). Once that chat was sent a message with nothing running, Claude
  Code went on with it as a new background chat, and the old one stayed
  beside it, waiting for you, with no Hide or Stop. Now the row follows the
  `/clear`, and the old record goes.
- **Hide a background chat that waits for you with nothing running.** One
  Claude's service let go of while it waited for you stayed listed until you
  went on with it, with no Stop (nothing of it runs) and no Hide. It has
  Hide now, as a finished chat has, and comes back once it runs again; one
  whose Claude runs and asks you something still has none.
- **A model picked for a moved chat goes where it moved.** When Claude moved
  a chat to the background under a new id, its old copy's process could stay
  on, idle, listed beside it; a model picked in a Talpy Chat tab still on the
  old copy woke that copy again (two of the conversation at work) and didn't
  reach the chat you use. Now the pick goes to where the chat moved, and an
  idle old copy shown in no terminal isn't listed, so the tab follows the move.

- **A picture a command made and Claude then looked at shows once.** A
  screenshot a command made and named (`ls -l shot.png`), then read, was
  listed twice in Talpy Chat, under the command and under the read. Now it's
  one line, under the command, that shows what Claude saw.

## 1.19.0

### New

- **Quote in reply:** select words in Talpy Chat's conversation and
  **Reply to this** (or *Quote in reply* on the right-click menu) puts them in
  your reply box as a quote, the cursor under it.
- **Compact now, or go on in a new chat:** a click on Talpy Chat's
  *Context 31% used* (it said *69% left*; its bar now coloured as the usage
  bars) opens a menu: **Compact now**, with what the summary must keep, or
  **Continue in a new chat…**: Claude writes a handoff note, and a new chat
  in the same folder opens with it in its box, for you to send.
- **Since you last looked, in Talpy Chat:** a chat that went on without you
  says what it did when its tab shows it again, in one line under the
  conversation (*Since you last looked: 24 steps · 3 files changed · tests
  passed · it asks you something*); its tooltip names the files and the test
  command; a click goes to where you left, and scrolling, sending or × closes
  it; **Recap** has Claude sum it up (its `/recap`), shown under the line.
  How far a tab showed each chat is kept in `~/.cache/talpy-den/seen.json`
  (chat ids and times only).
- **Your chats' states for other programs:** your chats, here and on
  your SSH hosts and containers, with their states and where each one
  runs, and your accounts' plan usage, go to
  `$XDG_RUNTIME_DIR/talpy-den/jobs.json` whenever one changes, for a
  status bar, a desk display or a script to follow (it can wait for the
  file with inotify instead of asking again and again).
- **Bookmarks in Talpy Chat:** with the pointer on a message, the ribbon beside
  its **Copy** bookmarks Claude's reply or your message (or Ctrl+D, or
  *Bookmark message* on its right-click menu), and its dot becomes a ribbon. The
  count at the right of the tabs (Ctrl+Shift+B) lists the chat's bookmarks on
  the side (beside the conversation in a wide tab, where it stays open), each
  with its first words: a click goes to it, reading further back first when it
  isn't shown yet; × removes one; Alt+↑ / Alt+↓ go from one to the next. New
  commands under **Talpy Chat:** (Bookmark the Message, Show or Hide the Chat's
  Bookmarks, Go to the Previous / Next Bookmark); Ctrl+Shift+B takes the place
  of Run Build Task in a Talpy Chat tab only. Bookmarks are kept in
  `~/.cache/talpy-den/bookmarks` (an SSH host's chat's on this computer too),
  follow a chat Claude moves to the background, and go with a deleted chat,
  also one Talpy Den's cleanup of old chats deletes (a star keeps a chat from
  it, a bookmark doesn't).
- **What Claude made, in Talpy Chat:** a picture, a plan or a page Claude
  wrote, edited or looked at shows under the step that made it (or the reply
  that names it), on both tabs, folded: *icon.svg · 2 KB*, *Plan: …*. A click
  shows it: a picture at the tab's width (what Claude saw, for one it read),
  a plan rendered, a page's **Show source** and **Open in browser** (never
  drawn in the tab), and **Open** (VS Code's image viewer or editor). It's
  read only then, capped, only a file the chat's transcript names, a picture
  as a `data:` URL the tab's content policy already allows (an SVG as a
  picture: no script runs); an SSH host's file is fetched then too.
- **Talpy Chat on SSH hosts and containers:** New Chat… on a host or a
  container whose last check answered has *In Talpy Chat* with its own
  folders: the chat starts in the background there and its tab goes on with
  it; recent chats there reopen in Talpy Chat; a background chat there no
  terminal shows opens in its tab. What it asks is answered there: Talpy Den
  puts its permission hook in your home there (one file, only ever a newer
  copy), named only by those chats. **Answer it in a terminal** attaches over
  ssh. Two windows answering one prompt: the first answer counts. Not yet in a
  container that shares this computer's home.
- **A host's prompts within a second:** while a Talpy Chat tab of a chat on a
  host shows (or, in the window that notifies, while a hooked chat there works
  or waits), Talpy Den watches that host, so what it asks shows within about
  a second, not at the next check; the tab then reads every minute while
  Claude neither works nor waits there.
  A host taken off the list loses the hook's copy, unless a chat Talpy Chat
  started there still runs; in a Remote-SSH window, New Chat… lists the
  window's open folders first.
- **Hide an account you don't use:** Claude Accounts → the account → **Hide**
  leaves it out of the view, the status bar item, **Continue on …** and the
  new-chat account picker (and out of the Plasma widget's and GNOME's lists
  too), and Talpy Den stops reading it, so its checks are quicker. Its
  login, chats, history and memories stay as they are; it shows again while
  one of its chats runs, and **Show** brings it back. The default account
  is always shown.
- **Model and effort for one chat:** in a background chat or one that isn't
  open, `/model` and `/effort` list the models and effort levels as you type,
  and the one you pick (or `/model sonnet` typed) is for that chat alone:
  Claude's own commands save it as your default for every new chat. A
  background chat open idle takes it at once; one that isn't open, from your
  next message. A chat in a terminal still opens them there.
- **Right-click in Talpy Chat:** on the conversation, *Copy*, *Copy message*
  (as its Copy button) and *Select all* (every message; Ctrl+A there too);
  on the reply box, *Undo*, *Redo*, *Cut*, *Copy*, *Paste* (VS Code's own,
  as Ctrl+V: a picture too) and *Select all*, each with its key.
- **Old chats, your stars kept:** `talpyDen.oldChats` picks who deletes old
  chats and plans: Claude Code's own cleanup (the default: everything older
  than its `cleanupPeriodDays`, starred or not, for good) or Talpy Den, once
  a day, after `talpyDen.oldChatsDays` unused: it keeps what you starred and
  chats that are open, queued or keep going, and moves old plans to the Trash;
  here and on the SSH hosts and containers shown. Choosing it, or fewer days,
  asks first with what its first run deletes; **Talpy Den: Old Chats** shows
  each place's last run. One choice with Talpy Den on Plasma or GNOME.
- **Search and folds in Talpy Chat:** **Ctrl+F** (*Talpy Chat: Find in the
  Chat*) opens a find bar over the conversation's top right: what you type is
  found in what the tab shows (on Steps, what each step ran and got too), the
  matches near what you read marked in VS Code's own find colours, and the
  conversation stays where you read until you go to one: **Enter** or **F3**
  the next one from what you read, **Shift+Enter** or **Shift+F3** the one
  before (*3 of 12*); one in a folded part unfolds it first; **Esc** closes
  it. A message, reply or command output longer than about 40 lines shows its
  first 24 with *Show more · N more lines* (and *Show less*); a step's long
  output too. What the tab first read folds, but Claude's last reply then;
  what comes in while it's open doesn't. **Ctrl+O** (*Talpy Chat: Unfold or
  Fold Long Messages*) unfolds every long one and your answered questions and
  plans, and again folds them back as they were.
- **Keys in Talpy Chat:** each a command, *Talpy Chat: …*, whose key applies
  only while a Talpy Chat tab has the focus (never with it in the terminal or
  the side bar), and can be changed in Keyboard Shortcuts: **Ctrl+Enter**
  sends now (while Claude works, without the 5 s wait; in an empty box, the
  message waiting goes now), **Alt+Enter** when this turn ends,
  **Ctrl+Shift+Enter** on in the background where that button shows,
  **Ctrl+L** clears the box (Ctrl+Z brings it back), **Alt+1…4** take a
  suggested reply (with Shift: into the box first), **Alt+Y / Alt+A /
  Alt+N** answer what it asks as Allow once / Always allow / Deny… do,
  **Ctrl+↑ / Ctrl+↓** go to your previous / next message, **Ctrl+1 / 2 / 3**
  to Chat, Steps and Review, **Ctrl+T** shows or hides its tasks,
  **Ctrl+Shift+C** copies Claude's last reply, **Ctrl+Shift+O** opens its
  window; on a Mac, Cmd for Ctrl. In the tab, **Esc** closes what's open
  first (a menu, the big picture, the `/` and `@` list, the list of keys,
  the grey completion) and only then, in an empty box while Claude works,
  stops it; **PageUp / PageDown** scroll the conversation from the box too;
  **?** in an empty box lists every key, and buttons' tooltips name theirs.
  **Talpy Chat with the Chat That Needs You** (Ctrl+Alt+Shift+Q): Go to the
  Chat That Needs You, in its Talpy Chat tab.
- **Copy copies all of a reply:** one Talpy Chat shows cut (past 20,000
  characters) is read whole from the transcript on the click, and *Copied*
  shows once it's on the clipboard, else it says why.
- **Times, Copy and new messages in Talpy Chat:** a line comes before the
  first item of each new day (*Today*, *Yesterday*, *Mon 3 Nov*), and none
  before the first. With the pointer on a message, yours or Claude's reply,
  its time and **Copy** show over its top right corner: a reply goes on the
  clipboard as Markdown, as Claude wrote it, yours as you wrote it;
  *Copied* says it for a moment in the same place. Scrolled up while new
  messages come in, *2 new ↓* shows over the bottom of the conversation; a
  click goes to the end. Nothing moves what you're reading, and a long chat
  costs nothing more per message.
- **Context used and the turn so far in Talpy Chat:** its header has a tag,
  *Context 31% used*, with a small bar: how much of the chat's context is used,
  up to where Claude compacts it on its own (the warning colour from 70%, red
  from 90%),
  counted as Claude Code counts it (what Claude's last message read against
  its model's window), in the warning colour once Claude Code would say it's
  close, its tooltip suggesting `/compact` then; none when it can't be
  known. While Claude works, the working line ends with *8m 12s · 58 steps*
  before Stop: the time since your message, to the second, and its tool
  calls since, its clock ticking only while the tab is in front.
- **Commands in Talpy Chat:** a command you ran shows in its tab as yours,
  wherever you ran it (`/context`, `/model fable`, a skill, `$ ls` for
  Claude's `!` mode), with what it printed under it in Claude's colours. The
  `/` list runs each where it can (as checked on Claude Code 2.1.318): most
  from here; `/permissions` opens the view's Permissions tab; one that needs
  Claude's own panel or dialog (`/config`, `/btw`, `/clear`, and `/model`
  and `/effort`, which save your default for every new chat) opens in the
  chat's terminal with the command typed in for you to press Enter there
  (this window's terminal, tmux, its Claude Code panel's input), else on the
  clipboard; one that can't run on that chat is greyed, saying why.
- **Suggested replies in Talpy Chat:** once Claude's turn is over, small
  chips above the box answer the question it ended with (its options, the
  one it recommends in bold; an either/or's halves; Yes or No in its
  language) or offer what you usually reply after a turn that ended the
  same way (a usage limit, a chat that stopped…), from your own chats on
  that account and only when it's a good share of what you sent then. A
  click sends it; Shift+click (or *Edit before sending* on its right-click
  menu) puts it in the box; Alt+1…4 picks one; *Don't suggest this* hides
  one of yours (**Talpy Den: Suggest Hidden Replies Again** brings them
  back). Never while Claude works or asks, and none for half an hour after
  five messages in a row that weren't one. What you type is completed in
  grey from your usual replies (Tab or →). Worked out on this computer;
  `talpyDen.suggestReplies` (on) turns it off, and then nothing is read.
- **Stop in Talpy Chat:** while Claude works, **Stop** on the working line
  stops what it does now, as Esc in its terminal; the chat stays and takes
  your next message. For chats in this window's terminals, in tmux and in
  the background (Claude Code 2.1.318 and later 2.1 versions); elsewhere its
  tooltip says where to stop it.
- **Open in: Talpy Chat.** One more choice, listed first, in the switch
  above Recent chats: *Talpy Chat | Terminal | Claude Code panel*
  (`talpyDen.reopenIn`: `talpyChat`; the default stays `terminal`). A chat
  that isn't running opens in its Talpy Chat tab, where your next message
  goes on with it in the background, and a background chat no terminal
  shows opens there too. *New Chat…* lists *In Talpy Chat* first: an
  empty tab for that account and folder with a ⚙ line (model, effort,
  permission mode), and your first message starts the chat in the
  background, shown at once with *Starting…*; a task goes as its first
  message. What it asks is answered in its tab: chats Talpy Chat starts or
  wakes get Talpy Den's permission hook for themselves alone, unless it's on
  for every chat. *Answer it in a terminal* for a prompt it can't answer; a
  folder Claude doesn't trust yet starts in a terminal. This computer's
  chats only, for now: on an SSH host or in a container, *New Chat…* says
  *Talpy Chat: this computer's chats for now* and why in its section's
  place, as the switch's tooltip does.
- **Your answers show in the chat:** an answered question stays in Talpy
  Chat as Claude's (its options folded, the ones you picked ✓), with your
  answer right under it as your message: the options, what you typed and
  your notes; *Approved the plan* or *Keep planning* and your note; a
  Deny's note under its call. The same wherever you answered, and at once
  when you answer from Talpy Den.
- **SSH hosts' projects in the Projects tab:** each SSH host and container
  shown follows this computer's projects, under its name, with its projects
  as read there (week.py --projects --on HOST, over your ssh connection; each
  host on its own, so a slow one holds up no other): its open chats, recap,
  chats, plans and memories on the accounts they're on there, whose buttons
  act on that host (reopen, star, move, hide, delete); *New chat here* starts
  on it, with the command its read sent; a plan drags only onto a project of
  its own machine; the eye button next to its name shows what you hid there.
- **Talpy Chat in the side bar:** chats open in Talpy Chat's view in the
  secondary side bar now, beside Claude Code's and Copilot's chats, where no
  file opens over them: one chat at a time, the next one you open takes its
  place. Its keys work while the view has the focus. Set
  `talpyDen.chatPlace` to `tab` for an editor tab for each chat, as it was
  (a VS Code older than 1.106 has no such bar for extensions: tabs there).
- **A new folder opens in Talpy Chat:** *Choose folder…* under *In Talpy
  Chat* opened a terminal for every folder Claude didn't know yet. Now
  you're asked whether you trust it, in the words of Claude's own question:
  **Trust It, Open in Talpy Chat** keeps your yes where Claude keeps it (the
  Permissions tab lists the folder, with **Revoke**), **Open in a Terminal**
  is as before.

### Better

- **Talpy Chat: Claude's own guess at your reply.** With
  `talpyDen.suggestReplies` on, the chats Talpy Chat starts or wakes in the
  background predict your reply (Claude's grey suggestion); once Claude asks
  you something, its guess is the first chip, sent only with a click.
- **Talpy Chat: ultracode for one chat, and what a chat uses now.**
  `/effort`'s list has *Turn ultracode on* (Extra high effort, with
  ultracode) or *Turn ultracode off*, for that chat alone, your settings
  untouched. `/model` and `/effort`'s lists mark what the chat uses with ✓
  (*now*, or *from your next message*), and the line under the box says it
  (*Now: Opus · Extra high effort*).
- **Talpy Chat: Claude's thinking isn't shown as its reply.** The lines
  Claude Code writes to sum up Claude's thinking while it works are dimmed,
  in italics, after *∴*, as in Claude's terminal: such a line can tell what
  Claude means to do as if it were done. *Copy* on one copies that line
  alone, and Ctrl+Shift+C still copies Claude's last reply.
- **Talpy Chat:** a wake-up Claude scheduled for itself is a small note in
  its place, no longer a message of yours at the end of the chat; an
  answered question's options are a bulleted list, each with what it means
  under it.
- **Background chats open in Talpy Chat** whatever `talpyDen.reopenIn` says
  (one on this computer that no terminal shows); **Interrupt or stop** on a
  background chat's row at work; rows say *49% used* toward where Claude
  compacts the chat, counting your `autoCompactWindow`; Talpy Chat's header says
  *Working* without a second time; **Alt+Y** sends the answers to Claude's
  questions; turning the permission hook off asks whether the chats Talpy
  Chat started keep theirs.
- **Talpy Chat's icon:** Talpa with a speech bubble, on its tabs and the
  *Open in* switch (in colour) and on the buttons that open a chat in it.
- **A Remote-SSH window's host comes first** in the view, tagged *this
  window*, then this computer's accounts under a *This computer* head, then
  the other hosts.
- **One name: Talpy Chat.** A chat's tab is called Talpy Chat everywhere:
  *Open in Talpy Chat* on a row, in tooltips, settings and the docs.
- **Plan usage stays at its newest numbers.** An idle chat's status line,
  drawn again an hour after its last reply, no longer pulls an account's
  plan usage back to that hour's numbers (100% showed as 32%): each counts
  as of its chat's last reply.
- **Your plan's limits now, on today's Day.** The Recap shows it on the
  Day view of today only, with the newest numbers, as the Chats tab's.
- **Refresh brings the Recap the plan usage it fetched.** The Recap reads
  once more when the numbers Refresh asked for have come in, rather than
  keeping the old ones until you open it again.
- **Today against the days before by this time.** While today isn't over,
  the Recap compares it with the day (7 or 30 days) before up to this time
  of day, so its numbers don't look down until midnight.
- **One timeline on the Day.** *Chat by chat* has the day's own row, *All
  chats*, on top, on the same hours, and each chat's time and cost at its
  lane's end; *Through the day* and *Chats it worked on most* are gone from
  the Day, which said it again.
- **Rows of 7 days say their days** (*23–29 Oct*, *7–8 Oct*), and
  everything's oldest starts with your first chat's day.
- **What Claude did** lists only its *Other tools*, not the commands, edits
  and subagents counted above them.
- **Tips' shares** say what they are (*96% of usage*); their icons say where
  each tip comes from.
- **Your plan's limits over time** (was *Advanced analyses*) sits right after
  the limits now; the first tile says *You were at it*; project names get the
  room they need.
- **A copy keeps Talpy Chat's hook:** a chat Talpy Chat started that goes on
  as a copy (Keep going, a queued go-on) still has its prompts answered there.
- **One wake for two windows:** sending from Plasma's Talpy Chat and this
  tab to one stopped chat at once wakes it once (no copy of the chat).

### Fixed

- **An either/or question's first chip is its choice:** *Should the next
  file be named alpha.txt or beta.txt?* gave *Should the next file be named
  alpha.txt* and *Beta.txt*; now *Alpha.txt* and *Beta.txt*.
- **Messages sent from the Claude Code panel show in Talpy Chat:** the panel
  puts a note in front of what you type (the file open in the editor, the
  lines selected there), and a message that started with one was left out:
  about two of three sent from the panel.
- **A table's words stay whole in Talpy Chat:** a narrow column was squeezed
  to a letter or two; a table too wide for the tab scrolls sideways now.
- **Always allow says what it does:** for a file edit, where Claude offers
  only its accept edits mode, the button reads **Allow all edits** (in a
  row, Talpy Chat and a notification).
- **A chat a usage limit stopped can be hidden:** one whose process is gone
  (*Limit reset · go on*, *Not open*) has **Hide** now.
- **Stop works on a background chat Claude Code lost track of:** one whose
  job record is gone (say, deleted with its files) while it still runs said
  *Couldn't stop the chat: No job matching …*; Talpy Den ends its process
  now, and the row goes.

## 1.18.0

### New

- **A month in the Recap:** **Day | Week | Month | Overall**: your last 30
  days, a row per week, against the 30 days before, stepping back 30 days at
  a time; its share card says *My month with Claude*.
- **How your plan's limits changed:** a folded section at the end of the
  Recap works out, from your own chats and the limit readings Talpy Den
  keeps for 90 days, how much a 5-hour window and a week of each account's
  plan held, week by week, and says when a plan change, or one of
  Anthropic's, changed that and by how much.
- **One status bar item:** Talpy with the count of chats that need you, and
  the default account's 5-hour usage beside its name (**1 · work 42%**); its
  hover changes the default account.
- **The chat tab looks like Claude's terminal:** in your terminal's font
  (`talpyDen.chatFont`), bold and headings in the terminal's blue, bullets
  in Claude's orange and code blocks in their language's colors. A code
  block's **Copy** says *Copied*.
- **A message sent while Claude works is queued:** for 5 s it waits with
  **Edit**, **Send now** and **Cancel**, then Claude takes it in at its next
  step, as its terminal's queue does.
- **Pictures in your messages** read *[Image #1]*, with a thumbnail under
  the message, big on a click.

### Better

- **Your message shows the moment you press Enter,** and Claude's reply as
  soon as it's written: the chat tab waits on the chat's transcript rather
  than reading it every few seconds. Messages to a chat go one after the
  other, in order, none dropped, and ↑ brings back the one you just sent.
- **A reply to a background chat that asks you something answers it** (your
  words go with a Deny, or as the answer to its question), and a message to
  a running background chat goes in as if typed there: the chat is never
  stopped for it.
- **A chat Claude moves to the background stays the same chat:** its tab,
  your messages on their way, its pet, star, Keep going and queued go-on
  follow it to its new id, also on SSH hosts, and Delete takes its older
  copy along.
- **The Projects tab:** projects stand out (a bigger, bold name, shaded
  under the pointer, their *Active chats* apart), a worktree's chats are in
  its repository's project, and plans and memories are where they belong:
  plan files a chat wrote itself, a project's plans folder after Claude
  deleted its chats, a renamed project's memories. A project under *Where
  Claude worked* in the Recap opens there.
- **A container is named as its section names it** (*web on lab*, not
  `podman:web@lab`) in every notification, question and menu.
- **The Talpy Den tab keeps its pets** while you look at another tab; the
  Permissions tab's lines are shaded under the pointer, and a prompt's and a
  question's buttons are framed.
- **Status checks stay quick** with many chats open in a big project.

### Fixed

- **Keep going:** one go-on at the reset, not two; a chat that keeps going
  on a hidden SSH host or container still goes on after a limit; its notes
  and notifications say what's so.
- **Limits and queued tasks as in Plasma:** a turn a limit broke off is no
  longer told as finished, a task due on an account at its limit waits for
  the reset, a reply that can't be sent is told, and a message held 5 s
  still goes when you close the chat's tab.
- **Rows show what's so:** a chat in Claude's VS Code panel or in the
  background no longer shows an old run's model and cost, the **Tests**
  badge counts only a test run, and a starred chat you fork stays under
  *Starred*.
- **Deleting a plan** takes its older copies and the tasks queued to carry
  it out along.
- **The Recap** lists every window of your plan (one at 0% too), counts an
  SSH host's work on the right day when its clock is off, and its history
  setting covers your plan's windows, here and on every host.
- **SSH hosts and containers:** a click finds the chats of a host named
  `user@host` and a chat in a VS Code terminal of a container on a host; a
  new chat in VS Code on a host waits for its window to connect; a Docker
  socket you can't use, an old python3 and a paused Podman container each
  say so; and containers follow **Show containers**, with the Permissions
  tab working on them.
- **Smaller fixes:** **Move to project…** on a plan from your home folder
  asks which project, removing an account keeps your other accounts' shared
  skills working, *Shared through git* only in a git repository, bold ends
  at its own marks, and Find a Chat and a plan's comments work in more
  places.

### Safer

- **A container or an SSH host can no longer pick a program Talpy Den runs
  on this computer:** its Python, SSH hosts, Claude folders and Recap
  history are read only from your own user settings, never from a remote
  window's machine settings or a workspace.
- **A repository or a remote can no longer start your chats with permission
  prompts off, nor stop them:** the new chats' permission mode, model and
  effort and the usage cap come only from your user settings.
- **A chat can no longer put a link that runs a VS Code command into a
  notification:** what a chat or a host wrote shows there as written.
- **Plans, subagents' runs and memories open in a Talpy Den tab**, rendered
  as the chat tab renders replies, which loads no pictures from the web (VS
  Code's Markdown preview did, the moment you opened one). **Open as text**
  shows the file in the editor, with a plan's comments.
- **Opening VS Code on a container or an SSH host asks once:** a click no
  longer attaches VS Code to it by itself (sharing your SSH agent and Git
  credentials, or your clipboard); **Open in a terminal instead** is there
  too.
- **Nothing in your `~/.cache` runs or acts any more:** Talpy Den's compiled
  Python and what it acts on by itself (queued tasks, chats that keep going,
  shared settings, permission answers) are in `~/.local/share/talpy-den` and
  `~/.local/state/talpy-den`, so a container given your cache can't run code
  as you, start a chat or answer a prompt. Older files move over by
  themselves.
- **A repository's links can no longer reach your files:** a plan or a plans
  folder linked out of it isn't listed, and Undo, Allow and Move to project
  never write through a link.
- **A plan can no longer press keys in its chat** when you send your
  feedback on it.
- **Permission prompts show what you allow:** an MCP tool's arguments,
  everything *Always allow* saves (in notifications too), *New prompt* when
  one takes another's place under the pointer; a notification for a long
  command offers **Open** instead of *Always allow*.
- **Containers and SSH hosts stay in their place:** Talpy Den works in a
  container as its own user, never root because of a label; a host can't
  pick what opens here, list another host as its container or send more
  than 16 MB; your replies to its chats aren't in its process list.
- **Odd files no longer hang Talpy Den:** a link to `/dev/zero` or a pipe,
  a big file or deeply nested JSON in a repository or a chat is skipped or
  compared in part.
- **Dictation's Set up** installs the versions it was checked with and
  checks each speech model's SHA-256.

Every change in detail is in the repository's
[CHANGELOG](https://github.com/wzaielamri/talpy-den/blob/v1.18.0/CHANGELOG.md).

## 1.17.0

### New

- **Keep going on SSH hosts and in containers:** a chat there goes on by
  itself after each usage limit, as one on this computer. A go-on that
  couldn't reach its host starts once the host answers again, and what keeps
  going on a host you don't show is still listed, with **Show** and **Stop**.
- **Docker, Podman and nerdctl containers**, here and on your SSH hosts,
  shown like SSH hosts: their accounts, chats, plans and Recap.
- **The Projects tab:** every chat, plan and memory by project. The view
  itself is what goes on now and your shortlists: recent chats, ★ starred
  chats and plans, a page at a time.
- **Delete** a chat, a plan or a memory (to the Trash), and **hide** plans,
  memories and projects as you hide chats.
- **Plans in a project's own folder** (`plansDirectory`, `.claude/plans`) are
  listed, and **Move to project…** puts a plan there.
- **Play with Talpy:** a cookie to chase, a tug of war for his burrow, push
  him into it, or four quick clicks for a game (Playful Talpy turns it off).
- **The chat tab** shows what each subagent does (its *Agents* tag), the
  chat's tasks, what Claude tells you as it works, and the chat's tags.

### Better

- **A background chat goes on where it is** after a usage limit (a terminal
  showing it stays on it), in its own permission mode, model and effort, and
  a go-on waits for the commands it runs in the background.
- **A chat Claude moved to the background** when you closed its terminal
  keeps its star, Keep going, queued go-on and name under its new id.
- **Stop asks about Keep going**, and every question comes before what
  can't be undone.
- **The Recap reads as a story**, and the settings come in categories.
- **One look everywhere:** the same icons, words and button order as Talpy
  Den on Plasma and GNOME, colour only where it means something, buttons
  that look like buttons, rows that keep their buttons in a narrow view, and
  High Contrast themes.
- **The status bar shows Talpy** without redrawing VS Code all the time, and
  VS Code and Talpy Den on Plasma don't slow each other down.

### Fixed

- Plan usage keeps up with chats in Claude's VS Code panel, and Refresh
  fetches it too.
- Replies arrive whole, reach the window that runs the chat, and wait for a
  turn to end, also on SSH hosts and in tmux.
- Allow and Deny answer what the chat asks now; *Always allow* works for an
  edit in a tmux chat.
- The review's Undo, Commit and Compare show what the chat changed.
- Remote-SSH windows, hosts whose login shell is fish or tcsh, and
  Disconnect, which leaves your terminals open.
- Many smaller fixes to the pets, the Recap and the Permissions and Projects
  tabs.

Every change in detail is in the repository's
[CHANGELOG](https://github.com/wzaielamri/talpy-den/blob/v1.17.0/CHANGELOG.md).

## 1.16.1

- **Enter on a chat in a terminal copies your reply:** for a chat whose
  terminal takes no text from outside, the first Enter in the chat tab
  changed nothing you could see (it only got ready to ask), and the next
  one, or an Enter on a reply from a notification, made Claude in that
  terminal quit and the chat go on in the background. Enter now puts your
  reply on the clipboard and opens the chat's terminal, to paste it there;
  Claude there never quits on an Enter. **Send, go on in the background**
  still moves it to the background.
- **Allow answers only what it showed:** Allow, Deny and the other answers
  in a notification, a chat's row or its tab answered whatever the chat
  asked by then: a chat answered in its terminal that asked something else
  right after got no new notification, and the old one's Allow approved the
  new prompt, one you never saw. An answer now goes only to the prompt it
  showed (in tmux, `pane.py --keys … --expect`): when the chat asks
  something else, nothing is answered, you're told, and the new prompt gets
  a notification of its own.
- **A message goes once:** Enter pressed twice, or Enter and then Send, in a
  chat tab sent your message twice (in tmux typed in twice, in the
  background two runs). The box says *Sending…* until it has gone, and a
  chat takes one message at a time.
- **Chats in the Recap and Projects tabs reopen:** clicking one that wasn't
  running and wasn't among the account's recent chats said it *runs in a
  terminal outside this VS Code window* and opened nothing (where windows
  can't be brought up: GNOME without the Talpy Den extension, XFCE, macOS).
  It reopens in VS Code's terminal now (in a Claude Code tab where the
  switch says so), with the account's recent or starred chats' command, else
  the one `jump.py --resume --print-command` gives.
- **The microphone stops with the tab:** a second click on Dictate while the
  microphone was starting started a second recording, and closing the tab
  (or ×) then left that one recording for up to 5 minutes. A click while it
  starts does nothing now, and a closed tab stops a recording that's
  starting.
- **No errors after closing a chat tab:** a tab closed while it was reading
  its chat (seconds, for an SSH host's) logged *Webview is disposed* errors
  and went on reading. Nothing more is read or sent once it's closed.
- **Copying the Recap's card** used a file of a fixed name in the temp
  folder: on a computer you share, another user's card of the same day made
  it fail without a word. It's copied from a private folder of its own now,
  and a failure is said.
- **A setting checks again only what it changes:** every change to a Talpy
  Den setting (the chat tab's text size, a sound) checked every SSH host
  again. Now only one that changes what the checks run with does.
- **From the Plasma widget's fixes** (the same Python helpers): answering
  permission prompts and live mode work on Debian and Ubuntu, whose `sh` is
  dash, and with a space in your home folder's name; two Claude folders of
  one name (`~/.claude`, `/data/.claude`) no longer show each other's plan
  usage; in half-hour time zones (India, Nepal) the Recap counts tokens and
  cost on the right day; and Undo no longer deletes a file that was there
  before the chat when no earlier copy of it was kept.
- **Development:** fast-uri, markdown-it and undici (packages of the build
  tools) updated for their security fixes.

## 1.16.0

- **Now Talpy Den:** the extension is called **Talpy Den** and the pet
  **Talpy**. It is a new extension (`wzaielamri.talpy-den`, settings
  `talpyDen.*`): install it and remove *Claude Status* from VS Code's
  extensions. Your `claudeStatus.*` settings are copied to `talpyDen.*` the
  first time it starts (what you had already set under the new names stays).
  Its data folders moved to `talpy-den` by themselves (a link stays under the
  old name for an older status-line snippet), and the plan-usage setup
  recognizes what the old extension added (its snippet, its status-line
  wrapper) and brings it up to date. In the view the app's name is the first
  tab (your chats), where the title *Claude Code* and a *Chats* tab were.
- **Replies you send while Claude works show in a chat's tab:** a message
  sent in the middle of a turn never showed there (only prompts that started
  a turn did). It now shows the moment you send it, where you sent it, and
  only once; one you take back into your input box goes away again.
- **The weekly bar after a reset:** right after a week's limit reset, the
  weekly bar vanished until your first reply of the new week (Claude Code
  leaves that window out until it has usage). It now shows as *reset* at 0%.
- **A chat you continued on another account is listed once:** a background
  chat that waited at one account's usage limit and that you went on with on
  another account was listed on both. It's now listed where it runs, and the
  other account says where that is.
- **The Output tab looks like the terminal:** a background session's screen
  shows in Claude's own colors on a terminal's dark ground (tool calls,
  diffs, the spinner, the prompt box, your status line), stays at the end as
  it changes unless you scrolled up (⤓ takes you back), and is drawn again
  only when the screen changed.
- **Pets move in even steps:** each picture of a pet's move shows for the same
  number of frames (counted, not timed), so a frame that comes a little early
  or late no longer makes one picture show for a frame and the next for three.
- **Changes you can read at a glance in a chat's tab:** each edit shows its
  change right under it: line numbers, removed lines in red and added ones in
  green, the words that changed marked brighter, and the file's syntax
  colors. Folded, an edit shows the lines around its first change; click it
  for all of it. Where the tab is wide enough a change shows **side by side**
  (before | after); the switch in its corner, the Review tab's *Side by side*
  button and `talpyDen.diffSideBySide` set it. A change you're asked to
  allow shows the same way.
- **Tool calls that read well:** a call says what it did in code's font
  (**Bash** `git status`), and unfolded it shows the command and what it
  printed apart, a file it read as numbered lines in the file's colors, and
  a search's settings by name.
- **New files in the Review tab:** a file a chat made outside its folder
  showed *no earlier version kept* and nothing else; now the chat's own Edit
  and Write calls tell how it was (a new file shows all its lines as added),
  and one still unknown shows its lines as they are now.
- **Attach with +:** a **+** button by *Dictate* and *Screenshot…* opens VS
  Code's file dialog in the chat's folder: a picture goes into your reply as
  one, another file is named for Claude to read.
- **Smooth pets:** the chats' pets went through four pictures a move and
  faded from pose to pose; now each pet plays its moves as they are, a
  picture each frame of the move, each drawn once and shown again round
  after round, and moves from pose to pose through pictures in between.
  What flies about (dirt, hearts, z's, confetti) shows for every pet. The
  open burrow is drawn once and copied into each picture, which halves what
  a picture costs. A pet you pick up trails your mouse on a spring, swings
  as you move it and wobbles when you let go.
- **Projects:** a new **Projects** tab with each project you chatted in
  (its git repository, else its folder), the newest first: its chats at
  work now, Claude's last recap of it, how long Claude worked on it and what
  that cost (the last 7 days and everything kept), its latest chats (click
  one to bring it up), its plans and memories, and **+** for a new chat
  there (on the account of its newest chat, with that folder first).
- **Share your week as a picture:** the share button in the Recap makes a
  card of the period shown (a day, the 7 days or everything): Talpy, how
  long Claude worked and how long you did, your prompts and chats, Claude's
  work day by day and the tokens, with your projects' names if you tick
  *Name the projects on it*. **Save** puts it in your Pictures folder,
  **Copy** puts it on the clipboard.
- **The day, chat by chat:** the Recap's **Day** view has a lane for each
  chat that did something that day: when Claude worked, when it waited for
  you to allow something or answer a question, and when it was paused
  (asleep, a usage limit); between those it was your turn. Point at a lane
  for its numbers; a name brings the chat up.
- **The Monday recap:** once a week (Monday from 9 o'clock, or the first
  time VS Code runs after that), a notification sums up the last 7 days:
  how long Claude worked over how many chats, your time and prompts, the
  project most of it went to, and against the week before; **Open the
  Recap** shows them. It comes once, here or in the Plasma widget
  (`talpyDen.mondayRecap` turns it off).
- **A background session's screen:** the tab of a background session
  (`claude --bg`) has an **Output** tab: its terminal as Claude draws it
  right now (what `claude attach` would show), read again every 2 seconds
  while you look at it, from its background service (never started for it).
- **Dictate a reply:** **Dictate** in a chat's tab records what you say;
  click it again and whisper writes it down where you're typing (× drops
  it). It runs on this computer only (not in a Remote window): what you say
  never leaves it, and the recording is deleted once written down. The first
  click offers to set dictation up: faster-whisper (from pypi.org, in a
  Python environment of its own) and its base speech model (from
  huggingface.co), about 610 MB in `~/.local/share/talpy-den/whisper`,
  no sudo and no compiler needed. If whisper.cpp's `whisper-cli` is on your
  PATH it's used instead. **Talpy Den: Dictation Models…** lists the
  speech models (tiny to large-v3-turbo, with their sizes and what each is
  like) to download, delete or use (by default the best one downloaded), and
  removes faster-whisper again; one choice for the extension and the Plasma
  widget. `talpyDen.dictateLanguage` (auto by default).
- **A reply box that helps:** in a chat's tab, `/` at the start offers
  Claude's commands, your own and the project's commands and skills (with
  what each does); `@` offers the project's files; ↑ and ↓ go through what
  you asked in that folder before. ↑ / ↓ pick, Tab or Enter takes one, Esc
  closes the list.
- **Drop files and screenshots on a chat:** in a chat's tab, drop files
  from VS Code's Explorer on the reply (hold Shift while dragging, as for
  any web page in VS Code): a picture goes in as a pasted one, any other
  file is named in it (`@path`, as in Claude's prompt); pictures can be
  dropped from anywhere. **Screenshot…** lets you pick a region of the
  screen and puts its picture in your reply (Spectacle; GNOME Screenshot,
  grim and slurp, or maim elsewhere). An SSH host's chat takes pictures
  only (copied there).
- **Keyboard answers:** *Allow the Oldest Prompt* (Ctrl+Alt+Shift+Y) and
  *Deny the Oldest Prompt* (Ctrl+Alt+Shift+N) answer the chat that has
  waited longest for a permission (a plan: approve it, or keep planning);
  the status bar says what was answered. They take *Answer Permission
  Prompts from Talpy Den*.
- **Approve a plan from VS Code:** a chat that leaves plan mode shows its
  plan in its row (*Read the whole plan* opens its tab) and in its chat
  tab, with **Approve, accept edits**, **Approve** and **Keep planning…**
  (what to change: Claude works on the plan and shows it again). Its
  notification has the same buttons. That takes *Answer Permission Prompts
  from Talpy Den*; the chat's own dialog works too.
- **Focus view:** the filter button beside the tabs shows only what needs
  you: the chats waiting for you as full rows (their questions, Allow /
  Deny), the chats that finished a turn in the last 15 minutes, one line
  for each chat at work with what it does now (click to open it), how many
  others are idle or done, and each account's 5-hour usage. **Show
  everything** (or the button again) brings back the whole view.
- **Motion in the list:** a chat that moves up or down the list slides to
  its new place instead of jumping, a new chat fades in, the usage and
  context bars and the usage numbers glide to a new value, a tab slides in
  from the side it's on, and the chat tab grows open. Nothing moves when
  your system asks for less motion.
- **More for Talpy to do:** it blows soap bubbles, grows a flower and
  smells it, eats a cookie, takes a selfie, hops like a bunny, boogies, and
  cheers *yay!* when a chat finishes; petting it may get heart eyes, a wink
  or a blown kiss; asleep it dreams with a bubble at its nose, watches a
  shooting star or a firefly.
- **Chats change the moment they do:** this computer's chats were checked
  every 2 seconds (every 10 while the view was hidden), so a chat that
  started, waited for you or finished showed up late, and each check cost a
  little, also while nothing happened. Now the extension watches Claude's
  session files: a chat that starts, ends, starts working, asks for
  something or finishes its turn is checked at once (also when you answer
  or interrupt it in its terminal), with its pet, notification and sound. In
  between it checks far less often: every 20 seconds while no chat works,
  every 6 while the window isn't focused. Chat tabs read the conversation
  again when their chat changes, too.
- **Live mode:** each step of each chat as it happens: its row says what it
  does right now (*▸ Edit: parser.py +12 −3*, *▸ Bash: pytest*), and its tab
  reads the conversation again at each step (else every 5 seconds, not 1.5).
  **Talpy Den: Live Mode…** turns it on: it adds a hook to each Claude
  profile's `settings.json` that notes each event of a chat in
  `~/.cache/talpy-den/live` (Claude doesn't wait for it). Then the rest
  is checked every 6 seconds while chats work.
- **A setting for the checks while no chat works:** `talpyDen.idlePollInterval` (20 s by default) sets how often this computer is checked while no chat works, for what changes without a chat doing anything (plan usage, times); `talpyDen.pollInterval` says it's for while a chat works, and has no effect with Live Mode on.
- **What the chats do now, under the big Talpy:** one line with the step a
  working chat does right now, taking turns between the chats at work (a
  chat that did something new goes first). Click it for that chat's tab.
- **Now in the Talpy Den repository:** the extension moved to
  [github.com/wzaielamri/talpy-den](https://github.com/wzaielamri/talpy-den)
  (`vscode/`), next to the widget, and its releases come from there, with the
  widget's: download the `.vsix` from the
  [latest release](https://github.com/wzaielamri/talpy-den/releases/latest).
  The backend is the widget's own at each build, no longer a copy that
  could lag behind.

## 1.15.2

- **Move a chat to Claude Code:** a chat running in a terminal can go on in
  a Claude Code tab: **Move to Claude Code** in its tab, or the → button of
  its row (when Claude Code is on the chat's account). It asks first: Claude
  quits in its terminal, which stays open, and the chat reopens in a Claude
  Code tab. A chat that's working or waiting for you is stopped only once you
  say so (**Stop and Move**), and an idle one that got back to work
  meanwhile isn't touched.
- **Reopened where the switch says, from anywhere:** the **Terminal | Claude
  Code tab** switch above Recent chats said where they reopen, but **Open its
  window** in a chat's tab, its row and Find a Chat still reopened a chat
  that isn't running in a terminal. Now they all reopen it where the switch
  says.
- **The hole stays where it was:** pulling Talpa out of its burrow carried its
  hole along under it, shrinking within a third of a second, as if the hole
  were dragged by. Now the hole stays where Talpa was while you hold it, and
  fills in once Talpa has landed; it digs a new one where it lands, as before.
- **Tokens in the Recap:** a **Tokens** number beside *At API prices*, for the
  day, the 7 days or everything (**Day | Week | Overall**): all the tokens
  your chats read and wrote, against the period before, with its trend line;
  point at it for how many were new input, read from the cache, written to the
  cache and written by Claude. A row of the timeline says its tokens too when
  you point at its numbers. Vendored backend at the widget's 31760a8.
- **A bigger icon:** the extension's icon (in the Extensions list and on the
  Marketplace) is Talpa itself, as large as the widget's, without the navy
  square behind it.

## 1.15.1

- **Pictures in a reply:** Ctrl+V in a chat's tab pastes a picture (a
  screenshot, say): it's saved where the widget keeps pasted pictures, named
  in your reply with a thumbnail under the box (× takes it out). When the
  chat goes on in the background with it, it may open the picture; a chat
  that's running asks you first, as for any file outside its folder. For an
  SSH host's chat the tab asks to copy the picture there first.
- **Plan limits that line up:** in the Recap tab, each window's chart (and
  every other list's bars) got what room its row's text left, so the weekly
  one came out shorter than the 5-hour one. Now a list's bars all start and
  end at the same place.
- **Enter sends a reply:** in a chat's tab, Enter sends what you wrote and
  Shift+Enter starts a new line, as in Claude's own prompt (it took
  Ctrl+Enter). For a chat whose terminal takes no text from outside, the
  first Enter asks how to send it.
- **The big Talpa goes anywhere:** it was kept to the right half of its
  banner, clear of the headline. Now you can drag it all the way across, and
  it digs over the headline on its own too, in front of the words, as in the
  widget.
- **A chat's tab reads like Claude's terminal:** a dot before each of
  Claude's replies and tool calls (green when a call worked, red when it
  failed, blinking while it runs), what came of a call under it (*⎿ 3
  lines*, *⎿ 2 lines added, 1 removed*, the first line of what a command
  printed, or its error), your prompts set off in your accent color, and a
  gap before each of them, so a turn starts where you see it. Claude's
  replies are in larger text: headings in Claude's orange and in their size,
  lists, inline code in color, code blocks framed with their language and a
  **Copy** button, quotes and tables. While it works, the last line says so
  with Claude's spinner. **A−** / **A+** beside its name (or Ctrl+wheel) set
  the text size, kept in the new setting `claudeStatus.chatTextScale`.
- **Answer Claude's questions from the view:** when Claude asks you a
  multiple-choice question (its questions with options to pick from), the
  chat's row and its tab show each question with its options (choose one, or
  any for a question that takes several) and a field to answer in your own
  words, then **Send answers**, or **Decline…** (a note for Claude optional).
  Its notification has a button for each option when it's one question with
  one answer, then **Other…** (your own words); with more, **Answer…** goes
  through them one by one in VS Code's pickers. In the tab, what a chat asks
  takes at most half its height, so the conversation stays in sight. That
  takes **Claude Status: Answer Permission Prompts from Claude Status…**;
  Claude still asks in the chat too, and the first answer counts.

## 1.15.0

- **Chat with any chat from the view:** a click on a chat opens it in an
  editor tab: its conversation as it goes, Claude's replies rendered and each
  tool call folded into one line (*▸ Bash: pytest ✓*, click it for what it ran
  and got), with a box to reply: **Send**, or **Send when this turn ends**.
  The message goes the way the chat takes one: typed into its terminal in
  this window or its tmux pane, into its Claude Code tab's input, or the chat
  goes on with it in the background (`claude --bg --resume`, the same chat; a
  running background session stops first). A chat in a terminal outside VS
  Code takes no text from outside, so you choose there: it goes on in the
  background, or the message goes to the clipboard and its terminal comes
  up. Also for SSH hosts' chats; a notification takes a reply (**Reply…**).
  The window button beside a chat and a click on its pet still open the
  chat itself, and `claudeStatus.clickOpensPane` makes a click on its name
  do that again. A shared chat's line under another account does what a
  click on the chat's name does.
- **Answer permission prompts from the view:** a chat waiting for a
  permission shows the command, or the file and its change, with **Allow
  once**, **Always allow** and **Deny** (a note for Claude optional), in
  Claude's own order, in its row, its tab and its notification. That takes
  **Claude Status: Answer Permission Prompts from Claude Status…**, which adds
  a hook to Claude's settings (here and on the SSH hosts shown); Claude still
  asks in the chat too, and the first answer counts. Chats in tmux can be
  answered without it.
- **Review what a chat did:** the tab's **Review** lists the files a chat
  changed with their added and removed lines and diffs, against the files
  before the chat, with **Diff**, **Undo** (a file, or all), **Commit these
  files…** (only the chat's, with a message from its name and recap that you
  edit) and **Mark reviewed**. Finished chats that changed files say **to
  review** until then, with whether tests passed after their last edit.

- **A Recap tab:** the view's new **Recap** tab shows your last 7 days with
  Claude: how long you were at it and how long Claude worked (its own count
  of each turn, without the time it waited for your answers), against the
  week before; a timeline with a row per day (when you were at it, when
  Claude worked, darker where several chats worked at once, and when it
  waited for you; point at it to see what went on then); the projects and
  chats it worked on most; what the same work would cost at Claude's API
  prices, by model, with what the cache saved; and what would use less of
  your plan, with the rules of Claude Code's own `/usage` (*Start fresh when
  you switch tasks*, *Save max effort for hard tasks*, …): each tip with the
  share of the week's usage it touches and a command to copy. Step back a
  week at a time (up to four), and look at all accounts or one. SSH hosts
  shown count too. It reads the chats' transcripts, so it uses no tokens, and
  only while the tab is open; the status checks don't change.
- **Chat pets without the flicker, and smoother:** a chat's pet went a
  little darker and lighter again whenever it changed pose: while one
  picture faded into the next, both were half see-through, and the view's
  background showed through Talpa. The next pose now fades in mixed with
  the one shown, so its colors hold. Quick moves (typing, waving, bouncing,
  juggling) go round four pictures instead of two, slow ones (nodding off,
  swaying, floating) at their own pace, and the big moves are drawn as they
  happen again instead of fading: jumping out of its burrow when its chat
  is done, popping up when a chat starts, ducking down and peeking out, with
  what flies off landing first. While it types or bounces it looks straight
  at you.
- **A day, a week or everything:** the Recap tab switches between **Day**
  (one day across its 24 hours, against the day before; step back a day at
  a time), **Week** (the last 7 days, as before) and **Overall** (everything
  since your first chat, a row per 7 days), and steps back as far as your
  history goes. Claude Code deletes chats after 30 days; the Recap keeps
  their numbers past that (`claudeStatus.recapHistory`, on by default; one
  choice with the widget), and **Claude Status: Delete the Recap's Saved
  History…** starts it again from the chats Claude still has.
- **A Permissions tab:** the view's new **Permissions** tab, next to
  **Recap**, lists the permissions you gave, here and on the SSH hosts
  shown: the rules and modes in your settings, your administrator's and
  every folder's `.claude` settings (the rules Claude saved when you
  answered *don't ask again* included), approved `.mcp.json` servers, the
  settings that loosen a check, and the folders you trusted; **Revoke…**
  says what it changes in which file, then does, on the host for a host's
  (a folder's `.claude/settings.json`, shared through git, and your
  administrator's are listed, not changed). Under it, the permission prompts
  you answered in the last 7 days, with the rules that would have let the
  most of them through (another project's folder to read, edits in the
  chat's own folder, a read-only command, a site's pages): **Allow…** says
  what changes where, then writes the rule into the
  `.claude/settings.local.json` of the folder the chats started in, and
  **Undo** takes it back (`claudeStatus.recapRules` leaves the rules out, so
  there's no **Allow…** to click by mistake).
- **More in the Recap tab:** red marks on the timeline where a usage limit
  stopped a chat, and how full your plan's windows are now, with how they
  filled up. The turns that cost most, the costliest chats, and what coming
  back to chats after their cache had expired cost. A trend line of the last
  five weeks under each number. What Claude did: tool calls, commands, edits
  (files and lines), subagents, web searches, compactions. Click a day or a
  project for its chats. And `claudeStatus.recapCurrency` shows the amounts
  in euros or another currency, at the European Central Bank's rate of the
  day (downloaded at most every 6 hours, only while the tab is open).
- **The Recap tab's name** no longer breaks over two lines in a narrow view.
- **Keep going until it's done:** a chat at work on this computer can keep
  going while you're away (the ↻ button on its row): when a usage limit
  stops it, it goes on by itself in the background a minute after the limit
  resets, and again after each later limit, however many that takes, until
  a turn of it ends by itself. Its row says **↻ Keeps going**; click that to
  stop it. A chat a limit has stopped already offers both: **Go on at …**
  goes on once when the limit resets, **↻ Keep going** goes on then and after
  every later limit too (in Recent chats: **limit** and **↻** beside it). A
  queued go-on and *↻ Keeps going* show side by side, so you see what will
  happen.
- **A chat goes on in its permission mode:** a chat in auto mode (or plan
  mode, accept edits, …) that went on by itself after a limit went on in
  auto mode the first time, but in the default mode, asking before
  everything, from the second time on. It keeps its mode every time now.
  (Not bypass permissions: a chat in that mode goes on asking first.)
- **Going on is checked:** when a go-on didn't take (nothing new in the chat
  five minutes after it went on) or its turn broke off on an API error that
  isn't a limit (the connection lost, say), it goes on again after a pause,
  five times with longer and longer pauses, then says it gave up. A chat
  waiting for your answer, one whose login expired and one open in a Claude
  Code tab are left alone, and say why. (While the computer sleeps nothing
  can run: a chat goes on when it wakes up.)
- **A usage cap** (`claudeStatus.usageCap`): an account's chats at work on
  this computer are stopped once one of its plan windows reaches the
  percentage you set, once in that window. Queued tasks wait until it
  resets, and chats that keep going go on then.
- **Starred chats and plans:** the star button next to a chat (a running
  one or a recent one) or a plan stars it. Each account then lists its
  starred ones under **Recent chats → ★ Starred** and **Plans → ★ Starred**,
  newest first, however old they are; those folds stay closed until you
  open them. Click ★ to unstar. An SSH host's chats and plans can be starred
  too. The stars are kept on this computer and shared with the Plasma
  widget.
- **Model, effort and permissions for new chats:** **New Chat…** has the
  model (Opus, Sonnet, Fable, Haiku or Claude's default), the reasoning
  effort (low to max) and the permission mode (manual, accept edits, plan,
  auto, don't ask, bypass permissions or Claude's default) a chat in a
  terminal or in the background starts with, Opus, extra high and Claude's
  default mode to begin with (`claudeStatus.newChatModel`,
  `claudeStatus.newChatEffort`, `claudeStatus.newChatMode`). Also for queued
  tasks and SSH hosts; a Claude Code tab has its own settings for them.
- **When a limit resets:** hovering over *resets in 2h 5m* (a plan window's,
  or a chat's *Limit · resets in …*) shows the time it resets, with the day
  when that isn't today.
- **A chat a usage limit stops isn't "finished":** its notification said
  *… finished*, the pet cheered and the summary for when you're back listed
  it under *Finished*. Now it says *… hit the usage limit* with Claude's
  message (which limit, when it resets), and *It goes on by itself after the
  reset* for a chat that keeps going; the pet is out of steam, the sound is
  the one for a failed turn, and the summary has a line *Hit the usage
  limit: …*. A chat whose login expired says that. Claude writes a chat's
  last message a moment after its turn ends, so now and then the limit
  showed only on the next check: a second notification says so then.
- The backend is the widget's at 633e0f2.
- **A recent chat reopened in a Claude Code tab** opens in this window when
  it has the chat's project open. Where Claude had gone into a subfolder
  (`cd source`), or out of the folder the chat started in, a new VS Code
  window opened just for that folder. When another window has the project,
  that one comes up instead of a new one for the subfolder.

## 1.14.1

- **Claude Code tab** in Recent chats stayed greyed out (*The Claude Code
  extension isn't installed or enabled in this window*) for good when the
  Claude Code extension started a moment after this one, which both do as
  VS Code starts up. It's looked for again until it's there.

## 1.14.0

- **Talpa, a new pet of its own:** Clawd is gone. Talpa lives in a burrow:
  it stays half underground while it works and plays, digs over to another
  spot (towards your mouse) instead of walking, and only comes all the way
  out when you drag it out; dropped, it digs back in where it landed. A new
  chat's pet digs up out of the ground, and one whose chat leaves the list
  waves and digs away. Its lamp glows in the chat's state color, and it
  picks what to do at random from what fits the moment, so it's never the
  same twice. A chat's pet wears a calm version of the chat's color. It's
  the same creature as in the Plasma widget and the GNOME extension, drawn
  by the same code.
- **A new icon:** Talpa peeking up out of the ground, in the view's header
  (in the state color: it pops up when a chat needs you, glances around
  while Claude works, smiles when it's your turn and sleeps when nothing
  runs), in the sidebar and on the extension's page.
- **Chats in a steady order, pets too:** an account's chats that need you
  come first (the one asking longest first), the others in the order they
  started, the newest last; a row no longer jumps around while its chat
  works, idles or finishes. Its pets stand left to right in the same order,
  and when a new chat comes the others hurry over to make room. The bar in
  the pet's color next to each chat is twice as wide, so you find a pet's
  chat at a glance.
- **Lighter:** only the big Talpa is drawn all the time, and only as often
  as that shows something new. A chat's pet shows pictures, drawn when what
  it shows changes: each pose fades over to the next, quick moves go back
  and forth between two pictures, and it still blinks and looks around;
  while you hold it, it's drawn live. The stage's glow fades without
  redrawing the stage.
- Usage at the limit, failed chats and errors are in a proper red (the
  theme's chart red, not its paler error text color).

- A plan or memory in a long folder lost the end of its time ("5d 22h a")
  at the row's end, whatever the panel's width: the folder is now cut in
  the middle, as in **Recent chats**, and the time always shows.
- The chart of an account's last days drew a grey bar on days without any
  tokens, and the bars of days with no weekday under them reached down into
  the weekdays, taller than they should be: a day without tokens now has no
  bar, and all bars stand on the same line.
- Feedback on a plan was never sent: the chat didn't reopen and nothing
  was copied to paste, although your comments were cleared. It reaches the
  chat again.
- **Set Up Plan Usage Bars** replaced a `settings.json` that is a link
  (accounts sharing one settings file) with a plain file per account: it
  writes through the link now, once per file.
- **Remove from the list** is offered on every finished chat, also one whose
  process is still there, as in the Plasma widget.
- Continuing the chat that made a shared plan opened Claude Code on the
  plan's account instead of the chat's, and failed.
- A folder typed for an SSH host as `~/project` was ignored, so the chat
  started in the home folder: it's taken in the host's home folder now, and
  other relative paths are refused.
- While the view is hidden, a slow `claudeStatus.pollInterval` (over 10 s)
  is kept instead of checking every 10 s; a host listed twice in
  `claudeStatus.sshHosts` shows once.
- Where an SSH host's plan usage shows under another account
  (`claudeStatus.sshUsage`), **Continue on …** and waiting for the limit
  ignored that usage; the host's memories showed its own clock's time.
- Token counts said *1000.0k* just below a million.
- On GNOME without the widget's Claude Status GNOME Shell extension (not
  installed, turned off, or GNOME 45 to 48, which it doesn't run on),
  clicking a chat in another window, such as a VS Code window connected to
  an SSH host or a terminal app, failed with *Couldn't raise the VS Code
  window (is the Claude Status GNOME Shell extension enabled?)*. The view
  now checks that the GNOME Shell extension is running before it tries,
  and says where the chat runs when it isn't.
- Clicking a background job that a terminal outside VS Code already shows
  (such as the Konsole tab the Plasma widget opened) attached it a second
  time in VS Code's terminal: that terminal comes up now (on Plasma, and on
  GNOME with the Claude Status GNOME Shell extension; elsewhere the view
  says where it is), and one of this window's terminals that shows it is
  brought up.
- Pets: a chat's pet never heard that its usage limit had reset (it kept
  its low-battery pose); a hidden view piled up the sparks of pet
  reactions until it was shown; a pet you held could walk off or vanish
  from under the pointer; a pet still walking in went on to its old spot.
- The backend it shares with the Claude Status widget got the widget's
  fixes: tasks and plans reach Claude's tab whole (an `&` cut them), a
  one-word task no longer runs a Claude command, switching VS Code's account
  keeps the settings file as it was (a link, its line ends, commas inside
  values), **Remove** refuses to take files other accounts use to the
  Trash, and more (see the widget's changelog).

## 1.13.0

- **Wait for the usage limit:** when an account is at its usage limit,
  **New Chat… → Start with a task…** offers **After the limit resets (in
  2h 15m, at 16:10)**, in a recent folder or **Choose folder…**: the task
  is queued under the account and starts in the background a minute after
  the limit resets (as soon as VS Code or the widget runs, if neither did
  then). The account lists its queued
  tasks with when they start: start one now (▶) or cancel it (✕). One that
  can't start (e.g. its folder isn't trusted any more) stays, saying why.
  The queue is shared with the Plasma widget, and only one of them starts
  a task. Also for SSH hosts' accounts (they start from here, over ssh).
- **Queued tasks wait for the limit:** a task (or a chat going on by
  itself) whose account is at its usage limit when its time comes waits
  on, and starts a minute after that resets, instead of stopping at once;
  ▶ still starts it right away. A chat that went on by itself keeps its
  name.
- **Start a background task later:** **New Chat… → Start with a task…**
  offers **Later, at a time you pick…**: a day (today or one of the next
  six), a time, then the folder. The task waits under the account and
  starts in the background then (as soon as VS Code or the widget runs, if
  neither did then); it's listed with when it starts, to start now or
  cancel. Also for SSH hosts' accounts.
- **Chats go on by themselves after the limit:** a chat a usage limit
  stopped gets **⏱ Go on at 10:41** (next to **Continue on …**): a minute
  after the limit resets, it goes on in the background with *The usage
  limit has reset: go on where you stopped.* (`claude --bg --resume`: the
  same chat). An idle Claude that still has it open quits first (a
  background session is stopped); if the chat went on before then,
  nothing happens. It's listed with the queued tasks (click it again, or
  ✕, to cancel). In **Recent chats**, click a chat's red **limit** tag.
  Only in folders Claude trusts (as for background tasks). Also on SSH
  hosts.
- **A background session the limit stopped** said *Needs input* (Claude
  marks it as blocked, *rate limited — wait and retry*): it now says
  **Limit · resets in …** like the others, and doesn't count as needing
  you.
- **The summary counts chats at the usage limit apart:** *1 working · 2 at
  the usage limit* (red), instead of counting them as idle or done.
- **A recent chat's or a plan's tooltip** shows its whole folder (the
  line may cut it short).
- **Finding more than chats:** **Find a Chat…** also finds project folders
  (by their path: pick one for a new chat there), plans (by their title or
  text) and memories (by what they say), listed before the chats. Each
  kind folds under its heading (**Memories (9)**, **Chats (26)**: pick one
  to fold or unfold it), and so does each computer when SSH hosts are
  shown: the chats show at first, the rest too when no chat has the words.
  The button in the title bar unfolds (or folds) them all.
- **Find a Chat…** keeps its headings and lists the chats newest first
  while you type (VS Code sorted them by how well their names matched).
- **Each account's memories:** what Claude keeps about you and your
  projects (`<config>/projects/<folder>/memory`) is listed under each
  account (**Memories**, folded), after the account's own `CLAUDE.md` (your
  instructions for every chat on it), newest first, with the folder each is
  for: one opens in the Markdown preview, and the edit button opens its
  file, to change what Claude remembers.
- **Feedback on a plan, as in a review:** in a plan's file (✎), the **+**
  next to a line adds a comment for Claude; change the file itself too if
  you like. **Send Feedback to Claude** (the send button in the editor's
  title bar, **↩ send to Claude** next to the chat's plan, or the plan's
  row) sends your comments, with the lines they're on, and exactly what
  you changed (told apart from Claude's own version of the plan, rebuilt
  from the chat) to the chat that made it, which revises the plan in plan
  mode. A chat idle in one of this window's terminals, or in tmux, gets it
  typed in; one in a Claude Code tab or another terminal gets it on the
  clipboard and comes up, to paste it there; one that isn't open reopens
  in plan mode with it.
- **Plans open in the Markdown preview,** rendered, instead of as a text
  file. To change one, the **✎** next to a chat's **plan ↗** tag, or in
  the plan's row, opens its file in an editor tab (so does the preview's
  **Open Source** button): what you change is the plan.
- **Two chats changing the same files:** chats that are open and changed
  some of the same files get a red **⚠ same files** tag naming the other
  chat and the files (click it to go there), and a notification when it
  starts (with the "waiting" ones): two chats editing one file can
  overwrite each other's work. Also on SSH hosts.
- **The widget's plans and subagent runs in VS Code:** the Plasma
  widget's **Open plans and runs in: VS Code** shows them in VS Code's
  Markdown preview, through a `vscode://` link this extension handles (it
  opens only plans of a Claude config folder and the widget's runs).
- **Open the whole run** in a Remote-SSH window opens the run file of
  this computer (it looked for it on the SSH host).
- A background chat shared with another account, then kept only there
  (**Keep only on …**), came back under the account it ran on, as a
  stopped background session, for a day (Claude keeps that account's
  record of the session): it's now only on the account that kept it.

## 1.12.0

- **Chats a usage limit stopped:** a chat that hit a usage limit
  (*You've hit your session limit*) says so in red, with when that limit
  resets (from the account's plan usage, else from Claude's message), and
  its pet's battery runs low. Once the limit has reset, a notification
  per account says which chats can go on (with the "finished"
  notifications). Meanwhile **Continue on personal** under the chat moves
  it to another account with room left in that limit: shared with it,
  then reopened there in VS Code's terminal. An idle Claude that still has
  it open quits first; one in a Claude Code tab, close the tab first. A
  chat whose login expired says so too.
- **Claude's recap:** when you come back to a chat after a while, Claude
  Code writes a short recap of it (*You asked …; Next step: …*). While
  nothing was said after it, it's the line under the chat (instead of
  Claude's last words) and the first thing in its peek; recent chats show
  theirs in their tooltip.
- **Start a chat with a task, also in the background:** **New Chat…**
  offers **Start with a task…**: say what Claude should do, then pick
  where. In a terminal it's sent right away, in a Claude Code chat tab it's
  typed in for you to send, and **In the background** runs it as a
  background session (`claude --bg`): no window opens, and it's listed
  right away. The background only works in folders Claude trusts already
  (it can't ask there), so never in your home folder. Also on SSH hosts.
- **Find a Chat…** (the search button in the view's title bar): every
  chat with all the words you type in its name, its folder or one of your
  prompts, on this computer and on the SSH hosts shown, newest first. Pick
  one to go to it, or to reopen it.
- **Plans:** a chat that wrote a plan in plan mode gets a **plan ↗** tag
  that opens it in an editor tab (yours to change; an SSH host's that this
  window isn't connected to opens as a copy). Each account lists its plans
  (**Plans**, folded): open one, **carry it out** in a new chat (the plan
  is the chat's first message, with what you add, in a terminal, the
  background or a Claude Code tab), go back to the chat that made it, or
  share it with your other accounts (one file on all of them; **Keep only
  on …** undoes it). Sharing a chat shares its plan too.
- **Permission mode:** a chat in plan mode, auto mode, accept edits or
  don't ask says so next to its name; one that bypasses permissions says
  so in red.
- **SSH hosts that want a password:** such a host shows **Log in…**, which
  opens a terminal where `ssh` itself asks for the password (or
  passphrase, one-time code, new host key): the extension never sees it.
  The checks then go through the connection that login opened, until 30
  minutes after their last check, until you log out, or until you click
  the host's **Disconnect** button.
- The backend is the widget's 1.12.0: background sessions open, stop and
  start even with `CLAUDE_CODE_DISABLE_AGENT_VIEW` set for your whole
  desktop.

## 1.11.0

- **Accounts:** **Claude Status: Claude Accounts…**
  (in the view's ⋯ menu) lists this computer's Claude accounts: whom each
  is logged in as, whether plain `claude` or VS Code's Claude runs on it,
  its running chats. **Add Claude Account…** (also in the account item's
  switcher) makes `~/.claude-NAME` and opens a terminal with Claude's own
  login, optionally with your settings, `CLAUDE.md`, keybindings and own
  skills, agents and commands linked from another account, and a
  `claude-NAME` command. An account can log in or out
  (`claude auth logout`), get or lose its command, be used for VS Code's
  Claude, or be removed (logged out, its folder to the Trash). Login
  terminals are transient: VS Code doesn't keep or restore them. The
  extension never sees a login.
- **Log in…** in the view for an account that isn't logged in (a new one,
  or logged out), also on an SSH host.
- **One default account:** the default account is listed first and marked
  **default** (on each SSH host too, with two or more accounts) (as in the
  Plasma and GNOME widgets: this view listed the account `~/.claude` links
  to first, while the status bar showed VS Code's), its usage is in the
  status bar, and VS Code's Claude and plain `claude` run on it. The
  status bar's account item (**Default Claude Account…**) and **Make
  Default** in Claude Accounts point VS Code's Claude there and, where
  `~/.claude` is a link, plain `claude` too; refused while a chat works in
  VS Code's Claude or any Claude runs through the name `~/.claude`. In a
  Remote-SSH window: the host's default, its `~/.claude` included.
- **Accounts on SSH hosts:** Claude Accounts… first asks whose: this
  computer's or a host's in the view; on a host everything goes over ssh,
  with nothing installed there.
- **Switch Claude Code's account in a Remote-SSH window:** the account item in
  the status bar shows which of the host's accounts Claude Code there runs on,
  and switches it. VS Code keeps that setting per host (it's a machine
  setting, written to the host's Remote Settings from a window connected to
  it), so this computer's account stays as it is; the Claude extension
  follows the change for new chats.
- A new chat in the Claude Code chat tab on the host's other account switches
  Claude Code there to that account first (the menu says so), and it stays on
  it. Before, the chat started on the host's other account.
- **An account's plan usage shows once:** an account logged in on this
  computer and on an SSH host (or on two hosts) has one plan usage, which
  showed under each copy. It now shows where the account is listed first,
  with the newest numbers of them all (the machine they come from is named
  when it's another one). `claudeStatus.sshUsage` shows each host's own
  again (`all`) or none on hosts (`none`).
- The status bar's 5-hour usage is that of the account VS Code's Claude runs
  on (in a Remote-SSH window: the host's), when it has numbers. It was the
  account with a running chat, so a terminal chat on another account showed
  that account's.
- **Plan usage of accounts used in VS Code** (also on SSH hosts), the
  **Claude Code changed something** note, checks that cost less (`poll.py`)
  and VS Code's account listed first come with the widget's backend.
- **A chat in another window's terminal comes into view:** opening a chat
  that runs in the terminal of another VS Code window raised that window
  only; its terminal now comes up there, also with the panel closed. The
  same for a chat in the terminal of a Remote-SSH window connected to an
  SSH host, and when the Plasma and GNOME widgets open such a chat (they
  hand it over with a `vscode://wzaielamri.claude-status/terminal` link).
- **Orange like the widgets:** *needs you* and plan usage from 70% use VS
  Code's orange (`charts.orange`); they were the theme's warning color,
  which is yellow in VS Code's own themes, while the Plasma and GNOME
  widgets show orange.

## 1.10.1

- **Share chats on SSH hosts:** a host with two or more Claude accounts
  (the one this window is connected to with Remote-SSH, or any host you
  picked) gets the share button too: **Continue on …** shares the chat with
  that account there and opens it in VS Code's terminal (through ssh, or the
  window's own terminal on its Remote-SSH host), **Share with all accounts**
  and **Keep only on …** work as they do here, between the host's accounts.
  Nothing is installed on the host.

Fixes:

- A chat whose prompt or reply mentioned the status script's answer marker
  made the whole view say "The status script's answer couldn't be read".
- The extension runs a chat's open and stop commands from its own status,
  never ones the view sends it, and checks every message from the view.
- When Python didn't work at first and the view was opened meanwhile, SSH
  hosts never showed once it did. A fractional number in a count setting
  (e.g. 2.5 recent chats) broke every check; they're whole numbers now.
- A chat's notifications follow the chat, not its row: a background session
  whose row changes as it finishes still notifies, and one listed twice no
  longer alerts every minute. A host that stopped answering no longer counts
  in the badge, status bar or "go to the chat that needs you", and a host's
  clock being off no longer skews its times.
- Plan usage bars setup: a missing or outdated wrapper script is repaired,
  it's written before the settings point at it, files are replaced in one
  step, and what changed in them while the dialog was open is kept.
  `bash $HOME/…` status lines and more ways of reading the input are found.
- Switching VS Code's Claude to a plain `~/.claude` while VS Code itself was
  started with `CLAUDE_CONFIG_DIR` says so instead of doing nothing.
  `pythonPath`, `sshHosts` and `extraConfigDirs` can't be set by a workspace;
  the Terminal | Claude Code switch writes where its value comes from.
- A second quick click on a recent chat no longer starts it twice; a check
  that's given up on ends its ssh too; a window started in the background
  no longer greets you with "While you were away".
- The view: one account that fails to draw no longer blanks the rest,
  subagents that ended on an API error show as failed, pets fetch a pose
  again after a failed load, and polls do less work.
- With the widget's backend fixes (vendored): SSH answers, shared chats,
  caches shared by several copies, and more (see the widget's changelog).

## 1.10.0

- **Open a subagent:** click a subagent in a chat's agent tree to unfold it:
  the task it was given, its tool calls and tokens so far, its last steps
  and, once it's done, its report. **Open the whole run** shows everything
  it did in VS Code's Markdown preview: the task, every step with the start
  of each result, messages the chat sent it, and its report (an SSH host's
  is fetched over ssh). Claude Code itself can't open a subagent from
  outside, so this is the way to read one.

## 1.9.0

- **Your last days:** an account's token line unfolds its last 14 days:
  tokens per day as bars (today's in the accent color; hover one for its
  chats and prompts), the totals, the busiest folders and the models used.
- **A chat's recap:** the unfolded peek ends with the chat's numbers: your
  prompts, how long Claude worked, its tool calls by tool, its tokens
  (subagents included) and, when the status line says so, its cost at API
  prices.

## 1.8.0

- **See what a chat is doing without switching to it:** a line under each
  chat says what it's on right now (*▸ Bash: npm test*), what it needs, or
  the first line of Claude's last reply. Click it for your last prompt,
  Claude's whole reply, the chat's tasks and its changed files.
- **Task progress:** a chat with a task list gets a **2/4** tag that fills up
  as tasks get done; its tooltip lists them with the one it's on now.
- **Compare what a chat changed:** the **± 3 files** tag opens VS Code's
  changes view with every file the chat changed, as it was before the chat
  and now (or only its last turn, from the unfolded peek). The Plasma and
  GNOME widgets open the same view through this extension
  (`vscode://wzaielamri.claude-status/changes`).
- **Usage forecast:** each plan bar shows where your pace leads by the reset
  (lighter) and where an even pace would be by now (a tick). When the
  5-hour limit would run out first, a line under it says when.
- **Go to the chat that needs you:** Ctrl+Alt+Shift+C (**Claude Status: Go
  to the Chat That Needs You**) opens the chat waiting longest; press it again
  for the next one, then the chats that finished while you weren't looking.
  With none, it shows the view.
- **While you were away:** back at VS Code after 5 minutes or more
  (`claudeStatus.awayMinutes`), one notification and a card in the view sum
  up what happened: chats that need you, finished or failed, limits that
  reset. Meanwhile, notifications of finished chats wait for it
  (`claudeStatus.awayDigest`). With notifications off, only the card shows.

## 1.7.0

- The same version as the widget and the GNOME extension: all three are 1.7.0.
- **Stop or interrupt any running chat:** the ■ button works on every chat
  with a process, whatever it's doing, and asks first, saying what will
  happen. In a terminal, Claude quits as when its terminal closes (the chat
  is kept and moves to Recent chats); in a Claude Code tab it's like the tab's
  own stop button (the tab says *Interrupted* and goes on with your next
  message). A working chat in one of this window's terminals, or in tmux, can
  be interrupted instead: Ctrl+C, which stops the turn and its subagents, and
  keeps the chat open. Also on SSH hosts.
- **Model and effort:** chats show their reasoning effort next to the model,
  subagents the model they run on.
- From the widget's backend 1.7.0: stopping by signal as each host expects
  (SIGINT for Claude Code tabs, SIGTERM in terminals) and ending what a
  stopped chat leaves behind; `jump.py --interrupt`; models and effort.

## 1.6.0

- The same version as the widget and the GNOME extension: all three are 1.6.0.
- **Stop idle chats:** a chat in a terminal whose turn is over gets the ■
  stop button too (it asks first). Claude quits as when its terminal closes:
  the terminal stays open, and the chat is kept and moves to Recent chats. One
  that got back to work meanwhile isn't touched. Also on SSH hosts. Not for
  chats in a Claude Code tab, where it would show as an error.
- **Recent chats in a Claude Code tab:** a **Terminal | Claude Code tab**
  switch above an account's recent chats (`claudeStatus.reopenIn`). In Claude
  Code, a chat reopens in the window that has its folder (opened if needed;
  an SSH host's through Remote-SSH).
- **Terminal or Claude Code, whichever is there:** without the `claude`
  command on a chat's machine, Terminal is greyed out and recent chats reopen
  in Claude Code; **New chat** says so and offers the chat tab. Claude Code
  tab is greyed out when the extension isn't there or runs on another
  account. The tooltips say why.
- From the widget's backend: `claude_status.py` reports whether the `claude`
  command is there; `jump.py --stop` stops idle chats, and `jump.py --resume
  … --vscode` reopens a chat in VS Code.

## 1.5.0

- From now on this extension has the same version as the Plasma widget and the GNOME
  extension: all three are 1.5.0.
- **Switch VS Code's Claude between your accounts:** the status bar shows
  which account the Claude Code panel runs on (**Claude: work**); click it,
  or run **Use Account for VS Code's Claude…**, and the window reloads on
  the one you pick. It changes only VS Code's `claudeCode.environmentVariables`:
  plain `claude` in a terminal and running chats keep their accounts.
- **Continue on …** opens the chat on the other account in VS Code's
  terminal, like every other chat, instead of always in your desktop's
  terminal (`claudeStatus.openIn` = `system` keeps that).
- From the widget's backend:
  - `claude` is found beyond PATH: in `~/.local/bin`, npm's, bun's, Volta's,
    pnpm's and nvm's folders, or on your login shell's PATH.
  - SSH hosts work with any home folder: the shared-connection sockets moved
    to `$XDG_RUNTIME_DIR` (a long home folder name made their path too long).
  - The status-line snippet is plain POSIX sh (it broke status lines run by
    `sh`); **Set Up Plan Usage Bars…** replaces an older copy.
  - Sharing checks for one filesystem first, instead of failing half-way.
  - Lighter status checks: token totals are summed per day when transcripts
    are read, not on every check.

## 0.1.3

- Sharing chats between your accounts is built in (the widget 1.4's
  backend): with two or more Claude accounts on this computer, a finished
  chat's share button offers **Continue on …**, **Share with all accounts**
  and **Keep only on …**, with any profiles and no extra tool.
  **Continue on …** shares the chat with that account only.

## 0.1.2

- New chat asks where: in a terminal as before, or as a Claude Code chat tab
  in this window (the Claude Code extension's own chat). The tab is offered
  for accounts on the window's machine and opens in the window's folder; the
  menu says when the extension is set to another account than the one picked.

## 0.1.1

From the widget's latest fixes (backend synced to its GNOME release):

- A shared chat that moved on to a copy of itself, after that copy was shared
  too, is listed once instead of twice.
- The last minute before a plan limit resets reads "resets in <1m", not "0m".
- New status is stored before the pets and notifications react to it, so one
  reaction that fails can't stop the view from updating (the widget froze at
  every plan-limit reset that way).
- GNOME: chats running outside VS Code are brought to the front through the
  widget's GNOME Shell extension, chats open in GNOME's terminal with
  `claudeStatus.openIn` = `system`, and sounds use GNOME's sound theme.

## 0.1.0

First version: the Claude Status Plasma widget's dashboard in VS Code.

- Every Claude Code chat on this computer and on picked SSH hosts, in an
  Activity Bar view (also as an editor tab), with plan usage, tokens,
  subagents, recent chats and the animated Clawd pets.
- Runs on your side, also in Remote-SSH windows; the window's host is shown
  without setup.
- Chats open in VS Code's terminal on the machine they're on.
- Notifications and sounds from one window at a time; status bar item and
  Activity Bar badge.
- Plan usage bars setup for any status line, with undo.
- Demo mode for screenshots.
