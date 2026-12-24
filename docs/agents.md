# Coding agents

Talpy Den works with Claude Code, Codex, Gemini CLI, GitHub Copilot, goose, Kimi Code, Mistral Vibe, OpenCode, pi ACP, Qwen Code and the rest of the [ACP registry](https://github.com/agentclientprotocol/registry), and with your own OpenAI-compatible model servers, which run through OpenCode. Their chats share one list, with their pets and notifications, and open in Talpy Chat, on this computer, on SSH hosts and in containers.

Talpy Den follows them in two ways. Claude Code keeps its chats in files, which Talpy Den reads, so it also sees chats started in a terminal as they run. Every other agent on this page speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP): Talpy Den starts it and shows what it reports. This page calls those *ACP agents*.

This is about the app and the VS Code extension. The Plasma widget and the GNOME extension, on hold, show Claude Code's chats only.

## Getting an agent

Each agent is a program of its own: install it as its documentation says, and sign in to it as you would in a terminal. Talpy Den doesn't install agents itself. The one exception is a copy of OpenCode for your model servers, and only when you ask for it (see [Talpy Den's copy of OpenCode](#talpy-dens-copy-of-opencode)).

**Add an agent** before you start chats with it. The app's first start looks for the coding agents installed on this computer and offers to add them. Claude Code needs no adding where it's installed. For any other time, **Add Agent…** is in New Chat's Agent menu and in [Settings → Agents](#settings--agents); in VS Code it's also in the view's **⋯** menu under **Agents**. It lists the agents it finds installed on the machine shown first, then the featured ones, Claude Code among them, then **Model Server…**, then the rest of the registry. A search box finds them by name or by what they're about.

Once you pick one, Talpy Den shows what's left to do on the machine shown (this computer, an SSH host or a container), one step at a time:

1. **Install:** **Install…** opens a terminal on that machine with the maker's own install command (every featured agent has one but Kimi Code). It runs only when you press Enter there, then says where the agent is, or on this computer that it went to a folder Talpy Den doesn't look in (one only `~/.profile` puts on the PATH) and what to do. For the others, **Install Page** opens the agent's page in your browser. **Run with npx** (or uvx) starts the agent without installing it, where that machine has npx or uvx. **Check Again** looks again; Talpy Den also does that when its window gets the focus back.
2. **Sign in:** **Sign In…** shows the agent's own ways to sign in. If you're signed in to it already, pick **Continue**. An agent that says it's signed in skips this step.
3. **Ready:** New Chat lists the agent on that machine from now on.

New Chat shows only what can start on the machine you pick there. When nothing can, it says so and offers **Add Agent…**. If the agent you picked can't start anymore, it stays picked with the reason under the task, and **Start** is off until it can. Claude Code is installed the same way, with its own installer, never through npx.

An install command that uses npm (Codex, Gemini CLI, pi ACP) puts the agent in `~/.local` where your account can't write to npm's global folder, as with a Linux distribution's own npm: the terminal says so and shows the command with `--prefix "$HOME/.local"`. Where there's no npm, it says to install Node.js first.

**The agents Talpy Den knows** come from the [ACP registry](https://github.com/agentclientprotocol/registry), as a snapshot taken when this version was built: registry version 1.0.0 of 2026-12-14, with 45 agents. Talpy Den never fetches the registry itself.

**Featured agents:** Claude Code, Codex, Gemini CLI, GitHub Copilot, goose, Kimi Code, Mistral Vibe, OpenCode, pi ACP and Qwen Code. **Add Agent…** lists these after the ones it finds installed, and the rest of the registry under **More agents**. **Remove** takes an agent off the list and off New Chat on every machine, and forgets what its new chats start with and its starred models; the agent itself stays installed. Both change the `talpyDen.agents` setting, which VS Code has too: `true` adds an agent by its registry id.

### How an agent starts

Talpy Den starts Claude Code with its own `claude`, and an ACP agent on a machine with the first of these that it finds there:

1. **Your own command** for it (**Command…** in Settings → Agents, or `talpyDen.agentCommands`): the program and its arguments, run without a shell, on this computer only.
2. **The agent's own command**, such as `gemini --acp`, found on PATH or in the folders agents and Node.js are usually installed in under your home folder: `~/.local/bin`, `~/.npm-global/bin`, `~/.bun/bin`, `~/.opencode/bin`, `~/.volta/bin`, fnm's default (`~/.local/share/fnm/aliases/default/bin`) and nvm's versions (`~/.nvm/versions/node/*/bin`, newest first). Talpy Den looks in those folders because its core may run as a service, which doesn't read your `~/.bashrc`. On an SSH host or in a container, the same search runs there, with the PATH your `~/.profile` sets there.
3. **npx or uvx**, for an agent the registry publishes as an npm or PyPI package, at the version of the snapshot. This runs only after you allow it: **Run with npx** (or uvx) in **Add Agent…** allows it (the button's tooltip shows the command; Talpy Den then starts it once and says its version, or why it didn't start), and **Don't Run with npx** on the agent's card in Settings → Agents, or **Revoke** in the Permissions tab, takes that back. The yes is kept per agent and version and covers every machine. npx or uvx downloads the agent the first time it starts.

Codex and pi speak ACP through an adapter, a command of its own (`codex-acp`, `pi-acp`). Where only `codex` or `pi` itself is there, the first start offers the agent all the same and says that its adapter is what's left, as New Chat does. **Add Agent…** lists it as *Installed · Needs its adapter* (*Added · Needs its adapter* once it's added), with **Install…** and **Run with npx** for the adapter. It uses the sign-in Codex or pi has there already.

VS Code puts a `copilot` of its own on PATH that only offers to install the Copilot CLI. Talpy Den doesn't take it for the agent: it looks past it for the real one.

Some starts are asked about first, once, and your answer is kept (the **Permissions** tab lists each yes, with **Revoke**):

- A command found by a name other programs use too (`goose`, for example), or found outside the folders above, may be another program. **Add Agent…** asks about it with **Allow**; in Settings → Agents its card says *Waits for your OK before its first start*, and **Set Up…** asks. If you haven't answered by its first start, New Chat asks then.
- A start that sets a variable that changes how programs start (`PATH`, `LD_*`, `NODE_OPTIONS`, `PYTHON*` or a proxy variable), from the agent's registry entry or for the chat.

Opening a Copilot CLI chat that VS Code started, while VS Code is open, asks first too (see [GitHub Copilot](#github-copilot)).

Two registry agents start only from your own command, because another program or another agent answers to their command: Google Antigravity (`antigravity-acp`) and Kimi CLI (Legacy) (`kimi`, whose `kimi acp` is Kimi Code's command too). For Google's Antigravity CLI, that command is `agy acp`; sign in once with `agy`, or with `agy acp --login`.

What New Chat found on a machine is kept for 10 minutes. **Check Again** in **Add Agent…** (or **Set Up…** on an agent's card) looks again.

### Settings → Agents

The app's settings have an **Agents** section, before **Chats**. VS Code has the same page as an editor tab: **Agents…** in the Command Palette or in the view's **⋯** menu. Where this documentation says *Settings → Agents*, that tab is meant too. **On** picks the machine it shows (this computer, or an SSH host or container the dashboard shows), and **New Chat starts with** says which agent New Chat opens on: **Last used** (the agent and account your last chat started with, as it is unless you change it), or one you pick. Then comes a card for each agent, by name and the same for all of them:

- **Claude Code**, where a machine shown has it, with its accounts: each one's plan and folder, **Sign In…** or **Sign Out…**, and a **⋯** menu to make it the default, give it its `claude-NAME` command, hide it or remove it ([Claude accounts](usage.md#claude-accounts)). **Add Account…** adds one more (**Sign In…**, the first).
- **Each agent you added**, with its version, whether it's installed there and whether it's signed in, where the agent says so (its tooltip shows the command it starts with). Its buttons, as they apply: **Set Up…** where something's left to do before it can start there, **Sign In…** or **Sign Out…**, **Don't Run with npx**, **Command…** (this computer only) and **Remove**.
- **Each of [your model servers](#your-model-servers-as-coding-agents)**, with how many models it has, and **Edit…**, **Refresh Models** and **Remove…**.

**What new chats start with** is on each card too: the model, the reasoning effort and the permission mode, as far as the agent has them. An agent's own models and modes show after its first chat on a machine. New Chat keeps them too: a chat's model, effort and mode are what the next one with that agent starts with, except a mode that goes ahead without asking you, which is that chat's alone (set it here to start every chat in it). In a model list, the star next to a model (or Alt+S on it) puts it first from then on, here, in New Chat and over an agent's chat's reply box; a long list has the three models you used last under the starred ones, and a search box. A starred model the agent doesn't offer anymore stays there, marked so, until you take its star off. If an agent doesn't take the model or the permission mode picked for a new chat, your first message isn't sent: it's in Talpy Chat's reply box, with a line that says what wasn't taken. If the agent doesn't start at all, the message is kept as the task of the next new chat.

The command **Default Agent…** picks the agent New Chat opens on from a list, in the app and in VS Code. VS Code keeps its own settings ([In VS Code](vscode.md#agents)), apart from the app's. A model server's key is the same in both: it's in your desktop keyring. While both list a server, removing it (or its key) in one keeps the key for the other, and says so.

## Signing in

Each agent keeps its own login, as it does in a terminal. Talpy Den never stores an agent's login. Claude Code's accounts are in [Claude accounts](usage.md#claude-accounts); this is how the ACP agents sign in.

**Sign In…** is a step of **Add Agent…** and a button on the agent's card in Settings → Agents, which says *Signed in* or *Not signed in* where the agent tells (Codex does). When an agent refuses to start a chat until you sign in, New Chat leaves it out on that machine until you have. An agent offers its own ways to sign in, and Talpy Den shows them by the agent's own names:

- **The agent signs in by itself**, usually in your browser. On this computer, Talpy Den asks the agent to sign in with the way you pick and waits up to 5 minutes. A link the agent asks to open meanwhile (a device code's page, say) is shown to you first.
- **In a terminal:** Talpy Den runs the agent's sign-in command (the agent's own command with the arguments it names, such as `opencode acp --login`) in a terminal on that machine. The next chat starts the agent again, so it reads the new login.
- **With an API key:** where the agent can keep one itself, that's the way to try first (see [An API key](#an-api-key)). **Sign In…** says how before it goes on: **Open Terminal** opens the agent's own command for it (Gemini CLI), **Continue** signs in with a key that's there already.
- **With a variable:** the agent reads a key from its environment, and Talpy Den says which one: *Set `NAME` in Talpy Den's environment, then restart Talpy Den's core* (in a VS Code window that runs the core itself: *in VS Code's environment, then restart VS Code*; in the app with its core service off: *in the environment Talpy Den starts from, then quit and reopen Talpy Den*). Keys are never kept in Talpy Den's settings. See [A variable for an agent](#a-variable-for-an-agent).

**On an SSH host or in a container**, a browser would open there, not here. So **Sign In…** there is one terminal on that machine (*Sign in on lab in a terminal*) that runs the agent's own command without its ACP arguments, so its own sign-in can ask you there. For an agent whose command is an ACP adapter (Codex, Mistral Vibe, pi ACP), that terminal is a login shell, where you sign in by hand. A sign-in in a terminal works there as here. A variable an agent names in its sign-in is read from your `~/.profile` there: *Set `NAME` in ~/.profile on lab, then start a chat again.*

### An API key

Keep the key in the agent itself, where it can. Its chats in Talpy Den and in a terminal then use the same one, and Talpy Den never sees it:

- **Codex:** `codex login --with-api-key` keeps a key. It needs Codex's own `codex` command, and reads the key from its input, so give it the key without putting it on a command line or in your shell's history:

  ```bash
  read -rs KEY && printf %s "$KEY" | codex login --with-api-key    # paste the key, then Enter: it isn't shown
  unset KEY
  ```

- **Gemini CLI:** run `gemini` in a terminal once, type `/auth`, choose *Use Gemini API key* and paste it. Gemini CLI keeps it in your keychain, and Talpy Den's chats use it.

On an SSH host or in a container, do the same in a terminal there. An agent that can't keep a key, or a key you'd rather not keep there, needs a variable.

### A variable for an agent

Some agents read a key from their environment, whether or not their sign-in names it: Codex's *API Key* reads `CODEX_API_KEY` or `OPENAI_API_KEY`, Gemini CLI's *Gemini API key* reads `GEMINI_API_KEY`, and Qwen Code reads `OPENAI_API_KEY`. Talpy Den never keeps such a key in its settings: set it in the environment the agent starts in. The examples below use `GEMINI_API_KEY`; use the name your agent reads.

On this computer, an agent gets the environment of the Talpy Den core that starts it, without Talpy Den's, VS Code's and Electron's own variables. Which environment that is depends on where the core runs:

- **Talpy Den's core service** (the app's core, or the one `./install.sh --core` installs for VS Code) is a systemd user service, so its agents get your systemd user environment, not your shell's: a variable set only in `~/.bashrc` doesn't reach them. To add a variable for this login session, without the key on a command line or in your shell's history:

  ```bash
  read -rs GEMINI_API_KEY && export GEMINI_API_KEY    # type the key, then Enter: it isn't shown
  systemctl --user import-environment GEMINI_API_KEY
  unset GEMINI_API_KEY                                 # (your shell no longer needs it)
  systemctl --user restart talpy-den-core.service
  ```

  To keep it across logins, put the line `GEMINI_API_KEY=your-key` in a file of its own in `~/.config/environment.d/`. Make the file readable only by you before the key goes in (these keep what's in it already), then add the line with your editor:

  ```bash
  mkdir -p ~/.config/environment.d
  touch ~/.config/environment.d/talpy-den.conf
  chmod 600 ~/.config/environment.d/talpy-den.conf
  ```

  Your user's systemd reads that folder when it starts, usually at your next login.

  Either way, every service your systemd user manager starts afterwards gets the variable, not only Talpy Den's core (`systemctl --user show-environment` lists it), and apps you start from your desktop session may get it too.

  Restarting the core ends the agent chats it runs; reopen them from Recent chats afterwards. Quitting and starting the app again doesn't restart the core.
- **The app with its core service off** runs the core, and its agents, in its own process, with the app's environment: quit the app, then start it from a shell where the variable is set (starting it while it runs only brings up the one that's running).
- **A VS Code window that runs the core itself**, where **Talpy Den: Show Log** says *Runs Talpy Den's core in this window*: agents get VS Code's environment. Quit VS Code and start it again from a shell where the variable is set. A window connected to a core service (the app's, or the one `./install.sh --core` installs, of the same build) gives its agents that service's environment, as above.

The core service runs with umask 0077, but an agent it starts on this computer gets your systemd user manager's umask instead, as it is (usually 0022, or 0077 if you set that; 0022 when it can't be read), so the files it writes in your projects get the permissions your other programs give theirs. Claude Code, a terminal and VS Code started from Talpy Den get it the same way. Under the app's or a VS Code window's own core, it gets theirs, unchanged.

On an SSH host or in a container, an agent gets the environment that ssh (or the container's `exec`) gives a command there, with the PATH your `~/.profile` sets there. A variable an agent names in its sign-in is read from `~/.profile` there too (`export NAME=…`), up to 16 of them, and passed to that agent alone. Keep a key there only in a `~/.profile` that only you can read (`chmod 600 ~/.profile`). Other variables, such as `GEMINI_API_KEY` for Gemini CLI, come only from the environment ssh gives a command there.

## Chats with an agent

**New Chat** offers each agent where it can start: pick the agent, the machine and the folder. The recent folders it lists come from every agent's chats there. The chat opens in Talpy Chat, which shows its replies, steps, changes and plans, its `/` commands, how full its context is, and its permission prompts with the agent's own choices (*Allow Once*, *Always Allow* and *Deny*, the same for every agent, where the agent's words say no more; one such as *Allow for this session* as the agent names it), answered from the chat, its row or a notification. Pictures can be sent where the agent takes them; another file you attach is named in your message. Talpy Chat's settings line has a list for each of the agent's settings (model, mode and reasoning effort first) and a switch for each on/off setting, by the agent's own names, and the chat's row names its model when the agent has a model setting.

What follows is about ACP agents' chats; [What only Claude Code's chats have, so far](#what-only-claude-codes-chats-have-so-far) names the differences.

**A step shows what it printed:** a command's output as it runs, where the agent sends it while it does, with *Exit code 1* first once it failed; else what the step says as it ends (an MCP server's answer, say). A sound or a file's bytes an agent sends aren't drawn; a line in its place says so (*A file, not shown here yet*).

**The files it makes or names** have a line each under the step or the reply, which a click unfolds or opens, the same for every agent ([Features](features.md#chat-with-any-agent)). Where they come from in an ACP agent's chat:

- The changes a step reports, the output of its commands, and the words of its replies.
- Files it hands over (`resource_link`), by a `file:` address of the machine it runs on. An address with another scheme or of another machine is shown as text.
- Pictures it sends as data, in a reply or a step: PNG, JPEG, GIF and WebP up to 8 MB, SVG up to 2 MB, told by their bytes, not by what the agent says they are. Talpy Den keeps them in memory with the chat, 32 MB of them in all; past that the oldest ones go, and their lines say so.

An agent that gives its earlier messages again when a chat reopens gets their lines again too; a file that's gone since says *not there anymore*.

**The files a chat changed** are in its **Review** tab, and counted on its row (**±3**; click it for that tab), once each edit is done. They're the changes the agent sends with its steps: a file a command wrote isn't among them. Undo, a commit from the review and comparing in VS Code work for Claude's chats alone, whose files as they were before are kept.

**A plan an agent asks you to approve** (Codex in its Plan mode, say) shows as Claude's does: its start in the chat's row and its notification, all of it in Talpy Chat, with the agent's own choices (*Yes, implement this plan*). A notification that can't show all of it, down to where its links go, says so and has no yes: **Open** has the rest. What a tool of the agent's own says as it asks, a plan too, is in its prompt as *says*. A note you add to a No goes to the agent as your next message.

**What a chat cost so far**, where its agent says so, is in the tooltip of its context (*Context 31% used*), in Talpy Chat and on its row, and in the row's unfolded box: *This chat cost $0.42 so far, as OpenCode counts it.* It's the agent's own number, in its own currency or unit; Talpy Den doesn't check or convert it. One that says nothing, or 0, has no such line.

**In the reply box**, `@` lists the files of the chat's folder (up to 20,000, as git lists them), `/` the agent's own commands, and ↑ goes through your messages in this chat, then the ones you sent Claude Code in that folder. A message goes as you typed it, and each file it names in the chat's folder (`@src/app.ts`) goes with it as a link (ACP's `resource_link`), so an agent that reads linked files has it at once. A file over 256 KB, or a link that leads out of the folder, goes by its name alone: an agent may put a linked file whole into the message, and from its name it reads the part it needs.

**Suggested replies** answer the question the agent's reply ends with, as in Claude's chats: small chips above the reply box (its options, the one it recommends in bold; an either/or's two halves; *Yes* and *No*), each sent only with a click. What you usually reply, and what you type completed in gray, are for Claude's chats only: they come from Claude Code's own transcripts.

**Compact Now** is in the menu of the context tag in the chat's header, and under the reply box once 90% of the context is used, where the agent has a command for it (`/compact`, else `/compress`): Talpy Den sends that command, once the turn ends if the agent is working. The menu takes what the summary must keep where the command does.

**Recent chats** of an agent are the chats Talpy Den started with it and, where the agent lists its chats (`session/list`), the newest 50 of the ones it keeps, also those you started in its own terminal. Talpy Den asks an agent for its list (500 chats at most) at most once a minute, and only on a machine where that agent runs, or where Talpy Den started a chat with it before (then it starts the agent to ask).

**Rename…** in a chat's menu gives it a name every list in Talpy Den shows. An agent that takes names (Codex does) is told it too while it runs on that machine, so its own list has it, and the chat has the name as the agent keeps it; another agent's own list doesn't change. The menu item's tooltip says which it is.

**Reopening a chat** asks the agent to load it, which replays its history in Talpy Chat. An agent that can't load chats but can resume them continues the chat without replaying it, and says its earlier messages are in the agent's own history. One that can do neither says *This agent can't reopen chats.* The mode, model and other settings you picked in a chat are set again when its agent comes back without them. Where the agent doesn't take one, the chat says so and your message waits in the reply box; for the reasoning effort alone, it goes.

**Delete This Chat…** in the ⋯ menu deletes a chat at its agent, for good, and asks first; Talpy Den's record of it goes too. One at work in Talpy Den is stopped first. Talpy Den can't delete GitHub Copilot's chats, nor those of an agent it doesn't know the chats of (any besides the ones [below](#featured-agents)). How each agent's chats are deleted, and how long old ones are kept, is in [Old chats](usage.md#old-chats).

**Since you last looked** says what a chat did while no window showed it: its steps, its replies, the files it changed and whether it asks you something, as in Claude's chats (not whether its tests passed: agents don't report that). **Recap** on that line sums the chat up from its own messages: what you asked last, how far its task list is, the files changed and its last reply. It's there at once, asks no agent and uses nothing of a plan.

**Stop** ends the agent's current turn; the chat stays and takes your next message. A permission prompt open at that moment is canceled. An agent that hasn't ended its turn 20 seconds after Stop is taken as stopped (*Codex didn't answer the Stop.*): a message still waiting goes back into the reply box, and what the agent sends for that turn afterwards is ignored. Unless it works on another chat too, or couldn't open this one again, its process is ended (*…, so it was ended.*); your next message starts it anew.

**A message you send while the agent works** waits for its turn to end: an ACP agent takes nothing in between. **Stop and Send** beside the waiting message (or Ctrl+Enter in the empty reply box) stops the turn and sends it at once. When the turn is stopped or fails, or the agent ends, a waiting message goes back into the reply box, as you wrote it: it never goes to the agent unasked. An agent that ends mid-turn says so in the chat (*The agent ended.*, *The agent crashed.* or *The connection to lab was lost.*), and nothing starts again until you send.

**The limits of a chat:** Talpy Chat keeps the newest 2,000 messages and steps of each chat, and cuts any one text at 64 KB (*… (cut)*).

### What only Claude Code's chats have, so far

Claude Code keeps its chats, its backups of the files it changes and its settings in files Talpy Den can read. These need them, so they're there for its chats alone:

- **Chats started anywhere, live:** a chat started in a terminal, in the Claude Code panel or in the background shows while it runs. One started in an ACP agent's own terminal shows in **Recent chats**, where the agent lists its chats. **Open In ▸ Terminal** and **Claude Code Panel** are Claude's too: an ACP agent's chat opens in Talpy Chat.
- **Changes:** **Undo**, **Undo All**, **Commit These Files…**, **Mark Reviewed** and VS Code's diff editor.
- **In the chat:** bookmarks, side questions (**Explain This** and **Ask from Here**), your usual replies as suggestions and in gray as you type, a subagent's own conversation, workflows, **Continue in a New Chat…**, and Remote Control.
- **Starting a chat** in a terminal or the Claude Code panel, in the background without a window, or later (when a limit resets, or at a time you pick).
- **Limits:** going on by itself once a limit resets, and the usage cap. **Continue With…** works after any agent's limit.
- **Accounts:** several accounts of one agent, with chats shared or moved between them.
- **Plans and memories:** the list of the plans its chats wrote, and its memories. An ACP agent's plan shows as its chat's task list.
- **Find a Chat** searches the replies of all of Claude's chats. An ACP agent's chat is found by its name and folder, and by what was said in it while it's open.
- **The Recap's** tokens, what they'd cost at API prices, commits, changed files and chat recaps.
- **Around it:** the keyboard answers from anywhere on Plasma, and the [jobs file](how-it-works.md#the-jobs-file) for other programs (such as [Talpy Den Display](https://github.com/wzaielamri/talpy-den-display)), which lists Claude Code's chats alone.

### Continue with another agent

**Continue With…** in a chat's ⋯ menu starts a new chat in the same folder, on the same machine, with another agent or account, and tells it where this one got to. It's there for every agent's chats, also after a usage limit stopped the chat: Talpy Den writes the summary itself, from the chat's own messages, and asks no agent for it.

The summary has your first message and your last ones, the chat's task list, the files it changed, its last reply and whether its last turn was broken off. Long texts are cut. You read it before it's sent, and can change it: New Chat opens with the summary as its task, on another agent than the chat's own where one is ready, and **Start** sends it.

The new chat gets the summary, not the conversation, and looks at the files itself. The old chat stays as it is, and nothing links the two. While the old one still works, both change the same files: stop it first. An ACP agent's messages are read from the agent, so a chat of its that isn't open opens first, as a click on it does. **Continue With…** is grayed out on such a chat only where its agent said it can't give an earlier chat's messages.

### An agent's instructions

Under **Instructions**, each machine lists the file every new chat with an agent reads first, for the agents you use there. Click one to read it, or its pencil to change it. One that isn't there yet says *none yet*, with **Create…**: the app asks and makes an empty file, VS Code opens a new one that's there once you save it. One on an SSH host opens in the app, or in a VS Code window connected to that host.

| Agent | File | Moved by |
|---|---|---|
| Claude Code | `CLAUDE.md` in each account's folder (`~/.claude/CLAUDE.md`) | |
| Codex | `~/.codex/AGENTS.md` (`AGENTS.override.md` first, where there is one) | `CODEX_HOME` |
| Gemini CLI | `~/.gemini/GEMINI.md` | `GEMINI_CLI_HOME` (its `.gemini` folder) |
| GitHub Copilot | `~/.copilot/copilot-instructions.md` | `COPILOT_HOME` |
| goose | `~/.config/goose/.goosehints` (`AGENTS.md` first, where there is one) | `XDG_CONFIG_HOME` |
| Kimi Code | `~/.kimi-code/AGENTS.md` | `KIMI_CODE_HOME` |
| Mistral Vibe | `~/.vibe/AGENTS.md` | `VIBE_HOME` |
| OpenCode, and your model servers | `~/.config/opencode/AGENTS.md`; with none, OpenCode reads `~/.claude/CLAUDE.md`, and the line says so | `XDG_CONFIG_HOME` |
| pi ACP | `~/.pi/agent/AGENTS.md` (`AGENTS.override.md` first, where there is one) | `PI_CODING_AGENT_DIR` |
| Qwen Code | `~/.qwen/QWEN.md` | `QWEN_HOME` |

A variable counts where Talpy Den's own environment on that machine has it. An agent that isn't in this table has no line. A project's own `AGENTS.md` or `CLAUDE.md` is the project's, and isn't listed here.

### Agent processes

- **One process per agent and machine** (and per model server, command, or other variables it starts with), shared by its chats there. It runs in your home folder. A chat tells the agent its own folder. When you change an agent's command, new chats start with it, and earlier ones keep the command they started with.
- **When it ends:** 5 minutes after its last chat went idle, or after the agent last did something in the background, unless a Talpy Chat window shows one of its chats. An agent that can neither load nor resume chats keeps running for a chat that has had a message, until you hide the chat or no Talpy Den window is left.
- **Its own process group:** an agent on this computer runs in a process group of its own. When the agent ends (idle, or Talpy Den's core ending), the whole group is signaled, so a program the agent started in that group (such as one npx or uvx runs) ends with it. A program that leaves the group isn't reached this way. An agent on a host or in a container ends when its line's input ends, and what it started there ends as that agent ends it.
- **Starting:** an agent has 20 seconds to answer, or 2 minutes when it starts through npx or uvx, which may download it first. A chat's start or reopen then waits 90 seconds (2 minutes through npx or uvx) for the agent to answer it; otherwise New Chat or the chat says *Codex didn't answer.* Its list of chats for Recent chats waits as long; without an answer, Recent chats keeps the list it had. Either way, the agent's process then ends unless another chat uses it. Text it prints before its first ACP message (an npx notice, a banner) is skipped, up to 200 lines or 256 KB; past that, or with only such text by the time limit, Talpy Den says *This command doesn't speak ACP.* Any other agent that hasn't answered by then gets *The agent didn't answer in time.*
- **What's logged:** the agent's id, the machine, that it started and how it ended (*ended*, *crashed*, *not ACP*, *timeout*, *lost*, *connection broke*), and counts. Never its error output, a prompt, a reply or an account name.

### Quitting the app

Talpy Den runs the ACP agents. When chats with them are working or waiting for you, quitting the app asks first (*2 agent chats are working. Stop them, or keep them running in the background?*). **Keep Running** (the default) leaves them to Talpy Den's core service, which still tells you on the desktop when one asks for permission (answered from the notification; a command too long to show there whole you can only deny there: open Talpy Den to read and allow it) or finishes. **Stop and Quit** stops them, and **Cancel** keeps the app open. When you open the app or a VS Code window again while the core shows a chat's permission notification, that notification closes and the window shows it again, with the same choices (in the window, a choice that rejects asks for an optional note first, as the chat's **Deny…** does).

With the core service off, the app runs its agents itself, and they end when it quits: it asks *2 agent chats are working. Stop them and quit?*, with **Stop and Quit** and **Cancel**. On a desktop with no tray, closing the app's last window asks the same, and so does **Restart Talpy Den**, offered after an update (*Stop them and restart?*). When the first start (or **Set Up Talpy Den Again…**) turns the core service on while the app's own agent chats work or wait for you, the app moves to the service once none of them does; those chats end then, and open again from Recent chats.

When you quit the app while a VS Code window stays connected to the core, the notification of a chat waiting for you closes with the app, and the VS Code window doesn't show it again. The chat's row in that window still shows what it waits for.

### Turns for the Recap

The Recap counts every agent's turns (see [Features](features.md)): Claude's from its transcripts, and an ACP agent's from a record of Talpy Den's own. Talpy Den reads none of an ACP agent's own chats for it: as each turn ends, Talpy Den's core adds a line to `~/.local/state/talpy-den/agent-turns.jsonl` (`$XDG_STATE_HOME/talpy-den`, only you can read it), a JSON object with:

| Field | |
|---|---|
| `machine`, `cwd` | Where the chat runs: `""` for this computer, else the SSH host's or container's name, and its folder there |
| `agent`, `name` | The agent's id (`acp:gemini`) and name |
| `chat`, `title` | The chat's id and name, as in Talpy Den's record of its chats |
| `start`, `end` | From your message to the turn's end, in milliseconds, by this computer's clock |
| `waits` | Each time it waited for your answer: `[from, to]`, the first 200 |
| `pauses` | Each half hour or more with nothing from the agent, nothing asked and no step at work (the computer slept), if any |
| `stop` | ACP's stop reason, `error`, or `ended` (its agent or Talpy Den's core ended) |

- **Every turn that ends has a line**, also one you stop or that fails; a history an agent replays as a chat opens has none. A turn under way when Talpy Den's core is killed isn't counted.
- **Not counted:** turns from before Talpy Den was updated to write this file, and chats you have with the agent outside Talpy Den.
- **Tokens and amounts** aren't in it: agents don't say them in a form Talpy Den can compare, so the Recap shows them for Claude alone, and says so. What a chat cost so far, where its agent says it, is in the chat itself (see [Chats with an agent](#chats-with-an-agent)).
- **Claude Code run through ACP** (`claude-acp`) writes Claude's own transcripts, so its chats count there, once.
- **How long it's kept:** as long as the Recap's history. Past 20 MB the older half goes; with the history off (`talpyDen.recapHistory`), turns older than 30 days go; **Delete the Recap's Saved History…** deletes it.

## On SSH hosts and in containers

Claude Code's chats on a host or in a container are read there, over the same connection ([Hosts](usage.md#hosts)). An ACP agent runs on an SSH host over your own ssh connection (`ssh -T`), and in a container through `docker exec -i`, `podman exec -i` or `nerdctl exec -i`, speaking ACP on that line. The host or container is one the dashboard shows, and nothing is installed there for the agent: the agent must be installed there itself. Talpy Den starts it with a POSIX `sh` there, which needs only `cat`, `sleep`, `rm`, `mkdir` and `chmod` besides the agent (and `base64` for a model server's chat). The agent runs with `SSH_AUTH_SOCK`, `DISPLAY` and `XAUTHORITY` unset. It still runs as you there: while any connection forwards your SSH agent or X display to that host (a terminal opened there with `ForwardAgent yes` in your `~/.ssh/config`, say), any program of yours there, an agent included, can find and use it. Don't forward your SSH agent to hosts where agents run.

- **While it runs**, Talpy Den's helper there keeps a small record of it: `$XDG_RUNTIME_DIR/talpy-den/agents/<token>`, else `~/.local/state/talpy-den/agents/<token>`, in folders only you can read. It holds the process ids and start times of the agent and of the helper that watches it, nothing else, and is removed when the agent ends.
- **When the line ends** (the agent idle, Talpy Den's core ending, a closed connection), that watcher ends the agent there: SIGTERM, then SIGKILL 3 seconds later.
- **A connection that's lost without a word** (a laptop that sleeps, a network that goes) can leave the agent running there until the host notices. Talpy Den remembers such lines, and the next chat it starts there, or New Chat's search there, ends them first. Talpy Den's ssh connections send keepalives, so this computer notices a dead connection within about a minute.

On your own hosts, have the SSH server notice a dead connection too, so it ends the agent sooner. In `/etc/ssh/sshd_config`, or a file in `/etc/ssh/sshd_config.d/`:

```text
ClientAliveInterval 30
ClientAliveCountMax 3
```

Then reload the SSH server (`sudo systemctl reload sshd`; the unit is `ssh` on Debian and Ubuntu). It then ends a session whose client hasn't answered for about 90 seconds. Without it, the server may only notice a connection that went without a reset much later.

## What Talpy Den relies on

With Claude Code, Talpy Den relies on its files and its own service: [claude-code-updates.md](claude-code-updates.md) lists what. With every other agent, it speaks ACP version 1 (with the ACP TypeScript SDK 2.15.0) and reads only the protocol's stable parts, with one exception, Gemini CLI's list of models (see **Settings** below). An agent of another protocol version doesn't start (*This agent uses an ACP version Talpy Den doesn't support.*).

- **What it offers an agent:** sign-in in a terminal, forms and links the agent asks you to fill in or open, and on/off settings. It never offers file system or terminal access: an agent reads and writes files and runs commands itself, as in its own terminal, and asks you through its permission prompts. A chat keeps at most 20 of them, and of its forms and links, open at once; one past that is declined. It names itself `talpy-den` (*Talpy Den*) and passes no MCP servers.
- **What it reads from the agent's `initialize` answer:** the protocol version; whether it can load chats (`loadSession`), resume, list, close, delete and name them (`sessionCapabilities`); whether it takes pictures (`promptCapabilities.image`); its ways to sign in (`authMethods`); whether it tells its sign-in state (`auth.status`); and its name and version.
- **What it calls:** `session/new`, `session/load` or `session/resume`, `session/list` (with no folder), `session/prompt`, `session/cancel`, `session/close` where offered, `session/delete` where offered and only for a chat you delete or an old one ([Old chats](usage.md#old-chats)), `session/set_mode` and `session/set_config_option`, `session/set_title` where offered, `authenticate`, and `auth/status` where offered.
- **What it shows of a chat:** its messages, thoughts, steps with their changes and what they printed (from their content, else the `terminal_output_delta`, `terminal_output` and `terminal_exit` that some agents add in `_meta`, else `rawOutput`), plans, `/` commands, modes and settings, title, context used and what the chat cost, notices and compactions.
- **Settings:** session modes, and config options of the `select` and `boolean` kinds. The option of category `model` names the chat's model on its row; `model` and `thought_level` back Talpy Chat's model and effort pickers. Gemini CLI has no such option: it lists its models in the `models` field of its `session/new` and `session/load` answers, from an earlier draft of ACP. Talpy Den reads that field for Gemini CLI alone and sets a model with `session/set_model`, until Gemini CLI has a `model` option; from any other agent the field isn't read. It tells of a change of its mode in a piece of its reply, `[MODE_UPDATE] <mode>`, not with `current_mode_update`: a piece that is only that, with a mode the chat has, changes the mode shown and isn't shown as text, from Gemini CLI alone.

## Featured agents

What the sections of the nine ACP agents say comes from each agent's source (or, for GitHub Copilot, its documentation and changelog) at the version in Talpy Den's registry snapshot, as linked, and from Talpy Den's tests with a stand-in agent, not yet from day-to-day use. Agents change quickly, so a newer version may differ. If something here doesn't match what you see, please say so on the [issue tracker](https://github.com/wzaielamri/talpy-den/issues), with the agent's version.

The commands, sign-ins and links were last compared with the makers' own pages on 2026-12-22: Codex's adapter 2.17.0, Gemini CLI 0.74.1, GitHub Copilot's documentation (1.0.129), goose 1.64.0, Kimi Code 2.10.2, Mistral Vibe 3.2.7, OpenCode 2.6.7, pi ACP 0.0.36 and Qwen Code 0.31.0.

### Claude Code

- **Command:** `claude`. Talpy Den follows its chats by the files it keeps, not over ACP.
- **Chats:** all of them, also those started in a terminal, in VS Code or in the background, live. Takes pictures.
- **Sign-in:** Claude Code's own login, for one account or several ([Claude accounts](usage.md#claude-accounts)).
- **Settings in Talpy Chat:** model, effort and permission mode.
- **Plan usage:** from Claude Code's status line ([Plan usage bars](vscode.md#plan-usage-bars)).
- **Good to know:** a few things work only with its chats so far ([What only Claude Code's chats have, so far](#what-only-claude-codes-chats-have-so-far)). What Talpy Den relies on in Claude Code has a page of its own: [claude-code-updates.md](claude-code-updates.md).

### Codex

- **Command:** `codex-acp`, Codex's ACP adapter. Registry: `codex-acp` 2.15.0, Apache-2.0, through npx (`@agentclientprotocol/codex-acp@2.15.0`). The package brings Codex with it (`CODEX_PATH` points it at another).
- **Chats:** loads, lists, resumes and closes chats, and takes the name you give one (since 2.17.0). Takes pictures. Tells its sign-in state (*Signed in* in Settings → Agents).
- **Sign-in:** *ChatGPT* (your browser; not offered when `NO_BROWSER` is set), *ChatGPT (device code)* (a page and a code to type there, shown as a link), and *API Key* (`CODEX_API_KEY`, else `OPENAI_API_KEY`, in Talpy Den's environment). A key kept with `codex login --with-api-key` needs none of these: Codex is signed in with it (see [An API key](#an-api-key)). Its *Custom model gateway* isn't offered to Talpy Den.
- **Settings in Talpy Chat:** *Model* (category `model`), its reasoning effort (`thought_level`), *Mode* (an approval and sandbox preset), its collaboration mode (Default or Plan), and its speed where the model has more than one (*Speed*: Standard, Fast or Ultrafast; a Fast switch before 2.16.0).
- **Good to know:** a chat stays on the model provider it was started with; resuming it on another provider fails.
- **Source:** [agentclientprotocol/codex-acp](https://github.com/agentclientprotocol/codex-acp) `v2.15.0`, `src/`.

### Gemini CLI

- **Command:** `gemini --acp`. Registry: `gemini` 0.73.0, Apache-2.0, through npx (`@google/gemini-cli@0.73.0 --acp`).
- **Chats:** loads chats; can't list or resume them; closes them. Takes pictures. Recent chats show only the chats Talpy Den started.
- **Sign-in:** *Log in with Google* (your browser), *Gemini API key* (kept by Gemini CLI: run `gemini` in a terminal once, type `/auth`, choose *Use Gemini API key* and paste it; or `GEMINI_API_KEY` in Talpy Den's environment), *Vertex AI* and *AI API Gateway*, each one Gemini CLI handles itself. *Log in with Google* works only with a Gemini Code Assist Standard or Enterprise license: Google ended it for personal accounts on June 18, 2026, free ones and those with Google AI Pro or Ultra alike. Those need a Gemini API key, Vertex AI (`GOOGLE_API_KEY`, or `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION`), or [Antigravity CLI](https://antigravity.google/docs/cli/acp/), which Google replaced it with (see [How an agent starts](#how-an-agent-starts)). The way you pick is kept in Gemini CLI's own user settings (`security.auth.selectedType`), as its terminal keeps it; reopening a chat needs one picked.
- **Settings in Talpy Chat:** its modes, *Default*, *Auto Edit*, *YOLO*, and *Plan* where its plan mode is on. Its model too, from Gemini CLI's own list (see [What Talpy Den relies on](#what-talpy-den-relies-on)).
- **Source:** [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli) `v0.73.0`, `packages/cli/src/acp/`.

### GitHub Copilot

- **Command:** `copilot --acp`. Registry: `github-copilot-cli` 1.0.125, proprietary, through npx (`@github/copilot@1.0.125 --acp`). GitHub says Copilot CLI's ACP support is in public preview.
- **Chats:** loads and lists chats, and closes them; doesn't offer to resume them. Takes pictures (1.0.129's own answer).
- **Sign-in:** Copilot CLI's own login: run `copilot login` in a terminal (on a host, in a terminal there). It can sign out over ACP: **Sign Out…** in Settings → Agents. It also reads a token from `COPILOT_GITHUB_TOKEN` (before `GH_TOKEN`, then `GITHUB_TOKEN`; each wins over `copilot login`), and runs without a GitHub login with your own model provider (`COPILOT_PROVIDER_*` or `COPILOT_PROVIDERS_CONFIG`).
- **Settings in Talpy Chat:** its modes and its settings: model, reasoning effort, custom agent, allow-all and context size.
- **Good to know:**
  - Options such as `--effort`, `--available-tools` and `--excluded-tools` apply to every chat of a Copilot process; add them with your own command (**Command…**, or `talpyDen.agentCommands`).
  - Its commands that open a picker or a full-screen view (`/diff`, `/resume`, `/theme`, `/settings`, `/login`, `/help`, `/tasks`, `/undo`) don't work over ACP.
  - VS Code's Copilot keeps its chats in Copilot CLI's store too, and runs them while VS Code is open. Opening such a chat here while VS Code is open asks first (*This chat was started in VS Code, and VS Code is open.*, with **Open Here Anyway**), since both would write to it. Where Talpy Den can't tell, it says so (*Talpy Den can't tell whether VS Code has this chat open.*).
- **What you always allow:** the app's and VS Code's **Permissions** tab lists Copilot CLI's own list on each machine, once Copilot is one of your agents: `$COPILOT_HOME/permissions-config.json`, else `~/.copilot/permissions-config.json`. Each command, tool, MCP server and folder you allowed is a line of its own, with the project it's for. **Revoke** takes that one out and keeps the rest of the file. (An approval for more than one repository, which only an extension can have, isn't listed; the tab says when there is one. A list that isn't valid JSON, is a link or is over 4 MB isn't read or changed, and the tab says why.)
  - **Copilot writes that list as it runs,** so a rule goes out while none runs on that machine, or when you say to do it anyway. Talpy Den first ends its own Copilot there, if nothing's at work in it. The chats stay, and each goes on with your next message.
  - **With chats at work there,** it asks: **Stop and Revoke**, or **When They're Done**. The rule then says what it waits for, with **Cancel**. It goes out once none works anymore, also with the tab closed; if Talpy Den quits first, nothing changes.
  - **With a Copilot running outside Talpy Den** (in a terminal, or VS Code's), it asks too, and never stops that one: end it, then **Check Again**, or **Revoke Anyway**. Talpy Den then reads the list again 10 seconds later, and says so if the rule came back. Where it can't tell whether one runs (in a container whose home folder is mounted from outside it, for example), it says that and asks the same.
- **Plan usage:** Copilot CLI doesn't tell Talpy Den how much of your plan is used, so Talpy Den asks GitHub through GitHub's own command, [`gh`](https://cli.github.com), as you're signed in with it on that machine (`gh auth login`). **Usage** at the top of the dashboard, Copilot's card in Settings → Agents and the header of its chats then show it: *AI credits*, *Requests* on a plan that still counts premium requests, or *Messages* on one that has neither, with when it resets.
  - **Whose:** the numbers are of the GitHub account `gh` is signed in with, which their tooltip names; Copilot CLI can be signed in with another.
  - **How often:** while a Copilot chat works, as often as `talpyDen.usageRefreshMinutes` says; when its turn ends; else once an hour; and with **Refresh**. On SSH hosts not with `talpyDen.sshUsage` set to `none`.
  - Nothing shows where `gh` isn't installed or signed in, or for a plan without a limit (a seat that draws on your organization's pool).
  - GitHub doesn't document what is asked (`copilot_internal/user`, which VS Code reads too), so this can stop working when GitHub changes it.
- **Source:** GitHub's [Copilot CLI ACP server](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) and [configuration directory](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference) documentation, and [github/copilot-cli](https://github.com/github/copilot-cli)'s `changelog.md` at `v1.0.125`.

### goose

- **Command:** `goose acp`. Registry: `goose` 1.63.0, Apache-2.0, as a build to download (install it yourself).
- **Chats:** loads, lists and closes chats; can't resume them. Takes pictures.
- **Sign-in:** its one way, *Configure Provider*, asks you to run `goose configure` in a terminal; goose's answer to Talpy Den's Sign In… changes nothing. Run `goose configure` yourself (on a host, in a terminal there).
- **Settings in Talpy Chat:** its provider, mode, model and thinking effort.
- **Good to know:** `goose` is a name other programs use too, so its first start is asked about. New Chat also offers goose with each model of your local Ollama (see [Goose with a local Ollama](#goose-with-a-local-ollama)).
- **Source:** [aaif-goose/goose](https://github.com/aaif-goose/goose) `v1.63.0`, `crates/goose/src/acp/`.

### Kimi Code

- **Command:** `kimi acp`. Registry: `kimi-code` 2.10.0, MIT, through npx (`@moonshot-ai/kimi-code@2.10.0 acp`), which needs Node.js 24.15 or later.
- **Chats:** loads, lists, resumes and closes chats. Takes pictures.
- **Sign-in:** *Login with Kimi account*, in a terminal: `kimi acp --login`.
- **Settings in Talpy Chat:** model, reasoning effort and mode.
- **Good to know:** the registry's Kimi CLI (Legacy) has the same command, so Talpy Den starts that one only from your own command.
- **Source:** [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code) at `@moonshot-ai/kimi-code@2.10.0`, `packages/acp-server/src/`.

### Mistral Vibe

- **Command:** `vibe-acp`. Registry: `mistral-vibe` 3.2.1, Apache-2.0, as a build to download (install it yourself; the registry has no musl build).
- **Chats:** loads, lists and closes chats; resumes them from 3.2.2 on. Takes pictures.
- **Sign-in:** *Sign in through Mistral AI Studio* (your browser), where its provider allows it. To sign in another way or register an API key, run `vibe-acp --setup` in a terminal; on a host, Sign In…'s login shell is the place for it.
- **Settings in Talpy Chat:** mode, model and reasoning effort, and its agent where you have more than one.
- **Source:** [mistralai/mistral-vibe](https://github.com/mistralai/mistral-vibe) `v3.2.1`, `vibe/acp/`.

### OpenCode

- **Command:** `opencode acp`. Registry: `opencode` 2.5.1, MIT, as a build to download (install it yourself; Talpy Den's own copy is for your model servers only).
- **Chats:** loads, lists, resumes and closes chats. Takes pictures. Lists the chats of every folder.
- **Sign-in:** *Login with opencode*, in a terminal: `opencode acp --login`, which runs OpenCode's own `auth login`.
- **Settings in Talpy Chat:** model, reasoning effort and mode.
- **Good to know:** your model servers run through OpenCode with a configuration of their own, apart from your own OpenCode chats (see [Your model servers as coding agents](#your-model-servers-as-coding-agents)).
- **Source:** [anomalyco/opencode](https://github.com/anomalyco/opencode) `v2.5.1`, `packages/cli/src/acp/`.

### pi ACP

- **Command:** `pi-acp`, an ACP adapter for the pi coding agent. Registry: `pi-acp` 0.0.36, MIT, through npx (`pi-acp@0.0.36`). It needs pi 0.99.0 or later on PATH (`npm install -g @earendil-works/pi-coding-agent`) and Node.js 22.19 or later.
- **Chats:** loads, lists and closes chats; can't resume them. Takes pictures. pi keeps its chats in `~/.pi/agent/sessions`.
- **Sign-in:** *Launch pi in the terminal*: `pi-acp --terminal-login`, where you set up pi's keys or log in.
- **Settings in Talpy Chat:** model and reasoning effort.
- **Source:** [svkozak/pi-acp](https://github.com/svkozak/pi-acp) `v0.0.36`, `src/acp/`.

### Qwen Code

- **Command:** `qwen --acp`. Registry: `qwen-code` 0.30.0, Apache-2.0, through npx (`@qwen-code/qwen-code@0.30.0 --acp --experimental-skills`).
- **Chats:** loads, lists and resumes chats; closes them from 0.31.0 on. Takes pictures.
- **Sign-in:** *Connect a Provider* (0.31.0 and later), in a terminal: Qwen Code's own `/auth` menu, for a Qwen account with a subscription, QwenCloud, Alibaba ModelStudio or another provider's key. 0.30.0 offers only *Use OpenAI API key*, which needs `OPENAI_API_KEY` in Talpy Den's environment; for the others, run `qwen` in a terminal and type `/auth`.
- **Settings in Talpy Chat:** mode, model, and reasoning effort where the model has it.
- **Good to know:** Qwen Code lists the chats of the folder it runs in. Talpy Den runs agents in your home folder, so Recent chats show Qwen Code's own chats of your home folder, beside every chat Talpy Den started with it.
- **Source:** [QwenLM/qwen-code](https://github.com/QwenLM/qwen-code) `v0.30.0`, `packages/cli/src/acp-integration/`.

## Your model servers as coding agents

- **Add Agent… → Model Server…** adds one of your OpenAI-compatible servers (`talpyDen.modelServers`: a name no other one has, and an address), and its key if it has one. It then has a card of its own in Settings → Agents, as every agent has. A server's key is kept only in your desktop keyring (the Secret Service, through `secret-tool`), under the attributes `service=talpy-den` and `server=<the sha256 of its address>`. It is never written to a settings file, a log or a page. Where there's no keyring to reach (no `secret-tool`, from the package `libsecret-tools` on Ubuntu and Debian or `libsecret` on Fedora, or no session bus), a key can't be kept, and a server's chats start without one. **Edit…** changes a server's name, address or key; there, **Remove Key** deletes its key from the keyring after you confirm, and keeps the server. **Remove…** takes the server off the list and deletes its key, after you confirm.
- **When Talpy Den asks a server for its models** (`GET <address>/models`, with its key): when the model servers come into view in Settings → Agents (VS Code's **Agents…** tab is the same page) or its **Add a Model Server** form opens; when you click **Refresh Models**, add, save or remove a server or its key, save the **Local servers** addresses, or answer **Delete Keys…** there; and as one of its chats starts. Ollama, LM Studio and llama.cpp on this computer are looked for at their addresses (`talpyDen.localModels`, loopback addresses only) at those same times there, and your local Ollama is asked for its models when New Chat finds goose on this computer (see [Goose with a local Ollama](#goose-with-a-local-ollama)).
- **New Chat** offers each server as *`<name>` (OpenCode)* on every machine where OpenCode is installed: your own `opencode` or Talpy Den's copy. A server whose address is on this computer (`localhost`, `127.0.0.1`, `[::1]`) is offered on this computer only: on an SSH host or in a container that address is the machine's own, so New Chat never sends its key or a chat there. As the chat starts, it uses your own if that's version 2.5.1 or later (before 3.0), otherwise Talpy Den's copy (see "Which OpenCode" and "Install OpenCode" below). Plain *OpenCode* in New Chat is always your own OpenCode: Talpy Den's copy is used only for your servers.
- **Another user's program at an address on this computer** isn't asked: your server's key doesn't go there, none of its chats starts, and it isn't found as your Ollama. Whose program it is, Linux says in `/proc/net/tcp`; root's, a system service's and your own containers' count as yours.
- When one of these chats starts, Talpy Den does the following:
  1. It reads the key from the keyring and asks the server for its models (`GET <address>/models`, with the key).
  2. It writes OpenCode a settings file for this start, with no key in it. Its name ends in a tag made at random for the start:
     - On this computer: `$XDG_STATE_HOME/talpy-den/agents/opencode-<id>-<tag>.json` (0600, in a folder only you can read).
     - On an SSH host or in a container: `~/.local/state/talpy-den/agents/opencode-<id>-<tag>.json`. Talpy Den's helper there writes it from its input (0600). It refuses a `~/.local/state/talpy-den/agents` that is a link or isn't yours alone.
  3. It starts `opencode acp` with `OPENCODE_CONFIG` set to that file, and with a project's own OpenCode config turned off (see below). The key goes in `TALPY_DEN_KEY_<TAG>`, a variable named for this start alone, in the agent's own environment only. For a host or a container, the key travels on the input of the ssh (or `exec`) line, never on a command line. The helper there exports it for the agent's process alone.
  4. Once the chat starts, it sets the chat's model through OpenCode's `model` option: the one New Chat was started with, or else the server's first model.
  5. When the agent ends, its settings file is removed: here by Talpy Den, on a host or in a container by Talpy Den's helper there (only while its folder is still yours, not a link). After a crash a settings file can stay until the server is removed (here) or removed by hand (on a host); it never holds the key.

The settings file looks like this:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "share": "disabled",
  "update": "disable",
  "enabled_providers": ["talpy-<id>"],
  "provider": {
    "talpy-<id>": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "<name>",
      "options": { "baseURL": "<address>", "apiKey": "{env:TALPY_DEN_KEY_<TAG>}" },
      "models": { "<model>": { "name": "<model>" } }
    }
  },
  "model": "talpy-<id>/<model>",
  "small_model": "talpy-<id>/<model>"
}
```

- `share` and `update` keep these chats off OpenCode's share page, and OpenCode from updating itself in them, whatever your global OpenCode config says. Talpy Den also starts it with `OPENCODE_DISABLE_MODELS_FETCH=1` and `OPENCODE_DISABLE_AUTOUPDATE=1`: it then doesn't fetch its list of every provider's models from `models.opencode.ai` (it uses the copy built into it; your server's models are in this file), nor ask `opencode.ai` for a newer version. An OpenCode you add yourself as an agent keeps its own settings.
- `enabled_providers` keeps OpenCode to your server alone, and `small_model` has it title chats with the server's model too, so a chat never falls back to another provider (and another key) of your global OpenCode config.
- Your global OpenCode config (`~/.config/opencode`) still applies to these chats, whether your own OpenCode or Talpy Den's copy runs them. If it has its own `enabled_providers` list, OpenCode keeps to that list over this file's, so a list without `talpy-<id>` stops your server's chats. Add `talpy-<id>` to it (the list's other providers then stay on in these chats too), or remove the list (these chats then keep to your server alone). `<id>` is the sha256 of the server's address as Settings → Agents shows it: with `/v1` where you gave no path, without a trailing `/` or `/models`, and its host in lowercase (for example `printf %s https://example.org/v1 | sha256sum`).
- OpenCode fills in `{env:…}` and `{file:…}` anywhere in this file before it reads it, and has no way to escape them. So every `{` and `}` Talpy Den writes in a name, an address or a model is written as JSON's `\u007b` and `\u007d`, which OpenCode reads back as `{` and `}` and never fills in. The only one it fills in is the key's variable.
- A model whose name contains `{` or `}` isn't offered at all, since OpenCode could read it as a placeholder for a file or a variable. Settings → Agents says how many of a server's models that leaves out.

### A project's own OpenCode config

A project's own OpenCode config (its `opencode.json`, its `.opencode` folder and the plugins in it) applies in your own OpenCode, not in your model servers' chats. Those run with `OPENCODE_DISABLE_PROJECT_CONFIG=1` and `OPENCODE_CONFIG_PROJECT_DISABLE=1`, so a folder you open, such as a repository you cloned, can't point your server's provider elsewhere, add a provider that uses the key, or load a plugin that reads it. OpenCode sends the key only to the server's address. The commands the agent runs for you inherit its environment, so they can see the key.

- OpenCode 2.5.1 reads `OPENCODE_CONFIG_PROJECT_DISABLE`, then `OPENCODE_DISABLE_PROJECT_CONFIG` when the first isn't set (`packages/cli/src/server-process.ts`). Talpy Den sets both, so neither can turn it back on from your own environment.
- With it off, OpenCode looks for no project folder (`packages/core/src/config/discovery.ts`): no project `opencode.json`, `.opencode`, `.agents` or `.claude` folder is read. Its plugins come only from the config folders it found (`packages/core/src/config/plugin/source.ts`), so a project's plugins aren't loaded either.
- A project's instructions are left out with it: OpenCode reads your own `~/.config/opencode/AGENTS.md`, not the `AGENTS.md` or `CLAUDE.md` of the chat's folder. It may still read one in a subfolder, when it opens a file there.

### Which OpenCode

Your own OpenCode runs your model servers' chats only at version 2.5.1 or later, before 3.0. Older versions don't read the variables above: OpenCode 1.0.0 and 1.1.1 read neither, so with one of those a project's `opencode.json` could point the server's provider elsewhere. 2.5.1 is the version whose config loading, project discovery, plugin sources and substitution were read for this page; a later range is allowed only once that version's source has been read too.

- **When the version is read:** as a server's chat starts on a machine, after its command was allowed, beside the request for the server's models, and never while New Chat or Settings → Agents looks for agents (a program found outside the agents' folders may not be OpenCode before you say yes to it). Here Talpy Den runs `<your opencode> --version` without a shell, for 5 seconds at most, in its state folder, in the environment an agent gets (none of Talpy Den's or VS Code's own variables), with a project's config turned off and color off (`NO_COLOR=1`, `FORCE_COLOR` unset: OpenCode 2.5.1 prints `opencode v2.5.1`, colored where `FORCE_COLOR` asks). On a host or in a container its helper does the same there (`remote.py --agent-version`), in your home folder there, for 5 seconds at most where the `timeout` command is there: one call, beside the model list, that also says whether Talpy Den's copy is there.
- **What's kept:** the answer, for that file as it was (its time, size and inode; for a link, such as npm's or bun's `opencode`, those of the program it points to), while Talpy Den runs. A file that changes is asked again. A wrapper script is stamped as itself, so a change only to the program it runs is seen once the script changes, after **Refresh** in Settings → Agents, or when Talpy Den restarts. An answer that isn't a version (nothing, another program's words, no answer in time) counts as unknown and is asked again at the next start.
- **New Chat** doesn't hold a refusal against a server: it offers the server wherever your own OpenCode is found, and the next start checks the version again (an updated OpenCode is seen then).
- **Otherwise:** the chat uses Talpy Den's copy on that machine. Without one, it doesn't start, and says so: "Your OpenCode on lab is 1.0.12. Your model servers' chats need OpenCode 2.5.1 or later, before 3.0. Update it, or install Talpy Den's copy in the app's Settings → Agents." For a version of 3.0 or later it says "Use a version before 3.0" instead of "Update it". In VS Code it names **Agents…** in Talpy Den's **⋯** menu instead of the app's settings.
- **Settings → Agents** says which one a server's chat uses on the machine shown, and why, once a chat's start there has read the version. For example: "Uses Talpy Den's copy on this computer: your OpenCode 1.1.1 is older than 2.5.1." It offers **Install Talpy Den's Copy…** when your own can't be used and there's no copy. **Refresh** forgets what was read there, so the next start reads it again.

### How OpenCode finds that file

These findings come from OpenCode 2.5.1's source (github.com/anomalyco/opencode, tag `v2.5.1`, MIT).

- **Where the variable is read.** OpenCode reads `OPENCODE_CONFIG` (beside `OPENCODE_CONFIG_CONTENT`) when it starts: `packages/cli/src/server-process.ts`, lines 132–133.
- **How the path is resolved.** It is resolved with `path.resolve` (`packages/core/src/config/discovery.ts`, line 160). A `~` is not expanded, so on this computer Talpy Den passes a full path. On a host, the helper's command line expands `$HOME`.
- **Where it ranks.** `packages/core/src/config.ts` loads settings in this order: managed policies, then the global config (`~/.config/opencode`), then `OPENCODE_CONFIG`, then the project's own `opencode.json`. `OPENCODE_CONFIG_CONTENT` and managed settings come above all of them.
  - A project's `opencode.json` would therefore rank above Talpy Den's file. Server chats turn project config off (above), and Talpy Den also sets the chat's model over ACP once the chat starts.
  - Talpy Den never writes into a project folder or into `~/.config/opencode`.
- **How the key is filled in.** In the file's text, before it's read as JSON, each `{env:NAME}` is replaced by that environment variable and each `{file:PATH}` by that file's text (`packages/core/src/config/variable.ts`: the patterns `\{env:([^}]+)\}` and `\{file:[^}]+\}`, a leading `~/` from the home folder). The values it reads are then used as they are: OpenCode's provider code (`packages/core/src/provider.ts`, `aisdk.ts`) fills nothing in.
- **What `opencode acp` starts.** It runs `opencode serve --stdio --port 0` with the same environment (`packages/cli/src/commands/handlers/acp.ts`, `services/standalone.ts`). That is OpenCode's own server, on a loopback port of its own with a random password. The key is in that process's environment too, and in the environment of the tools OpenCode runs.
- **What the docs say.** OpenCode's v1 documentation says the same: "Custom config (`OPENCODE_CONFIG` env var) … loaded between global and project configs" (`services/site/src/docs/v1/content/config.mdx`). The current page at opencode.ai/docs/config doesn't mention the variable.

## Talpy Den's copy of OpenCode

**Settings → Agents → Model servers → OpenCode** shows OpenCode on the machine picked under Agents: your own, Talpy Den's copy, or **Install Talpy Den's Copy…** (also when your own is of a version your servers' chats can't use). This computer downloads it and sends it to a host or container, so it works where that machine has no internet access. Only your model servers' chats use it: the agent OpenCode has an **Install…** of its own, which runs its maker's script on that machine. Nothing is downloaded until you confirm.

- **What it downloads:** the build that Talpy Den's snapshot of the ACP registry names for the machine. For OpenCode 2.5.1 that is `opencode-linux-x64`, `-arm64`, `-x64-musl` or `-arm64-musl` `.tar.gz`, from the GitHub release.
  - The machine's platform comes from `uname -m`, plus musl or glibc. The copy is for Linux machines only: on a Mac or a Windows PC, this computer or a host, Talpy Den says it has no build to install and downloads nothing.
- **How it downloads:** one HTTPS GET.
  - Redirects are followed only to `github.com`, `objects.githubusercontent.com` and `release-assets.githubusercontent.com` (where GitHub serves release files), at most 5 times, never to another port or address with a user name in it.
  - The download is capped at 512 MiB and 30 minutes in all, and stops after 60 seconds without data.
- **Where it goes first:** `$XDG_CACHE_HOME/talpy-den/downloads/` (0700, the file 0600), under a name of its own, so installs that run at the same time don't share a file.
  - Its sha256 is taken as it's unpacked, of the very bytes that are unpacked, and checked against the snapshot's before the copy is put in place. If it doesn't match, the download and what was unpacked of it are deleted, and Talpy Den says "The download didn't match its checksum."
  - The download is removed once it's unpacked, or as soon as anything fails. One left by a core that ended midway is removed by the next install, 30 minutes or more after it was last written to.
- **Where it's unpacked:** `~/.local/share/talpy-den/agents/opencode/<version>/` (folders 0700).
  - Only regular files and folders with relative paths are taken. Links, devices, FIFOs, absolute paths and `..` are refused, and so are more than 1,000 entries or more than 2 GiB unpacked.
  - On a host or in a container, the archive is checked on this computer first. It is then sent on the input of Talpy Den's helper there (`remote.py --agent-install`), which keeps it in a new folder, checks its sha256 again (`sha256sum`), unpacks it with `tar` and moves the copy into place. Each folder on the way must be yours and not a link. If that takes more than 10 minutes, the connection is ended.
- **Which copy is used, and updates:** your servers' chats use the newest copy there of a version in the same range as your own OpenCode's (2.5.1 or later, before 3.0). When a later Talpy Den installs a newer version, the copy that's there goes on working, and Settings → Agents offers **Update Talpy Den's Copy…**, which installs the newer one the same way. Once it's in place, the copies of older versions on that machine are deleted.
- **What's logged:** only that OpenCode was installed, and on which machine.

## Keys of servers no longer listed

- **When the keyring is checked:** when Settings → Agents loads, and after a server is added, changed or removed.
  - Talpy Den asks the keyring which `service=talpy-den` items it holds. Through `gdbus`, it reads their attributes only, never a key, and unlocks nothing.
  - It then counts the keys whose server is listed neither in Talpy Den's settings nor in VS Code's user settings (those of Code, Code - Insiders, Code - OSS and VSCodium, and of their Flatpaks).
- **What you see:** the page says how many there are. **Delete Keys…** deletes them after you confirm. The settings of any other editor with the extension aren't seen, so a server listed only there counts as no longer listed; the question says so.
- **Why they aren't deleted automatically:**
  - A settings file Talpy Den can't read looks like one with no servers.
  - VS Code's settings may list a server whose key is kept here.
- **When nothing is counted:** while the keyring is locked, when `talpyDen.modelServers` has entries that aren't servers, or when VS Code's settings can't be read.
- **Removing a server** deletes its key and its OpenCode settings files on this computer. Its agent, which holds the key it started with, ends as soon as none of its chats is at work, here and on hosts and containers; a settings file on a host or in a container is removed as it ends.
- **A key you save or remove, or an address you change,** reaches the next chat with that server: the agent started with the old one ends as soon as none of its chats is at work, and the next chat starts it again. After an address change (**Edit…**), the server's earlier chats go on at the new address: they stay in the server's list with their stars and marks. An address you change in the settings file by hand counts as another server, and the earlier chats stay with the old one.

## Goose with a local Ollama

When New Chat finds goose on this computer, it asks Ollama at its address (`talpyDen.localModels`) for its models. If Ollama answers, its models are in goose's model list on this computer, marked *Ollama*: in New Chat, and in Settings → Agents, where one of them can be goose's default. A chat with one of them starts goose with `GOOSE_PROVIDER=ollama`, `GOOSE_MODEL=<model>` and `OLLAMA_HOST=<Ollama's address>`, and with no other variable of Talpy Den's. If Ollama doesn't answer, or has no such model anymore, goose isn't started, and Talpy Den says why.
