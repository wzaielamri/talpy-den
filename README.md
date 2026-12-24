<div align="center">

# Talpy Den

**All your coding agents' chats at a glance: in an app on your Linux desktop, and in VS Code.**

Which chats are working, which need you and what they ask,
across your agents, accounts, SSH hosts and containers, one click away.
And Talpy, a pet that acts out what each chat is doing.

Claude Code · Codex · Gemini CLI · GitHub Copilot · goose · Kimi Code · Mistral Vibe · OpenCode · pi ACP · Qwen Code
and the other agents in the [ACP registry](https://github.com/agentclientprotocol/registry), or your own model servers

[![Tests](https://github.com/wzaielamri/talpy-den/actions/workflows/tests.yml/badge.svg)](https://github.com/wzaielamri/talpy-den/actions/workflows/tests.yml)
[![Latest release](https://img.shields.io/github/v/release/wzaielamri/talpy-den)](https://github.com/wzaielamri/talpy-den/releases/latest)
[![Linux app: Fedora, Ubuntu 24.04+](https://img.shields.io/badge/Linux_app-Fedora%20%7C%20Ubuntu_24.04%2B-e95420?logo=linux&logoColor=white)](#get-it)
[![VS Code](https://img.shields.io/badge/VS_Code-1.90%2B-007acc)](https://marketplace.visualstudio.com/items?itemName=wzaielamri.talpy-den)
[![Python 3.7+](https://img.shields.io/badge/python-3.7%2B-3776ab?logo=python&logoColor=white)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

<img src="docs/screenshots/side-by-side.webp" alt="Talpy Den's window with demo data: four chats side by side, of GitHub Copilot, Codex, Claude and Gemini CLI, each writing its reply, and the list of chats beside them" width="880">

</div>

> [!NOTE]
> An independent project: not affiliated with or endorsed by any agent's maker, and written with AI assistance. See [About this project](#about-this-project).

## Quick start

1. **Install** the package for your system from the [latest release](https://github.com/wzaielamri/talpy-den/releases/latest):

   ```bash
   # Fedora
   sudo dnf install ./talpy-den-*.x86_64.rpm
   # Ubuntu 24.04 or later
   sudo apt install ./talpy-den_*_amd64.deb
   ```

2. **Run** `talpy-den`, or start **Talpy Den** from your apps menu.
3. **Add your agents and start a chat:** the first start looks for the coding agents on this computer and offers to add them. **Add Agent…** sets up one that isn't there yet (install, sign in, ready), and **New Chat** starts a chat with any of them. Claude Code needs no adding: chats it already runs on this computer are in the list at once.

Using VS Code? Install [Talpy Den from the Marketplace](https://marketplace.visualstudio.com/items?itemName=wzaielamri.talpy-den) instead. [Get it](#get-it) has the details.

## What it does

<p align="center"><img src="docs/screenshots/dashboard-dark.png" alt="The Talpy Den dashboard with demo data: Talpy says one chat needs you; plan usage; then a list for an SSH host and one for this computer, with chats of Codex, GitHub Copilot, Claude, Gemini CLI, goose and a model server, one of them asking to run a command" width="300">&nbsp;<img src="docs/screenshots/dashboard-light.png" alt="The same dashboard in a light theme" width="300"></p>

- **One list for every agent's chats,** per machine: this computer, your SSH hosts and your Docker or Podman containers. The chats that need you come first, each with what it asks; then what the others are working on, and which are done. Filter it by agent, machine, state or color. Chats you start in Talpy Den show live, whatever the agent. One started in an agent's own terminal shows live for Claude Code, and in **Recent chats** for the agents that list theirs.
- **Start any agent the same way:** pick the agent, the machine and the folder, then its model, effort and mode, as far as it has them. **Add Agent…** walks you through installing and signing in. Your own OpenAI-compatible model servers work too, through OpenCode, with their keys in your desktop keyring.
- **Answer without switching:** in **Talpy Chat** you reply, answer permission prompts and questions, stop a turn and see what changed; one chat in a window, or several side by side. A chat that went on without you says what it did since you last looked.
- **Keep working when a limit stops you:** **Continue With…** goes on in a new chat with another agent, with a summary you can edit first. How much of your plan is used, and when it resets, shows for Claude and GitHub Copilot.
- **Find it again:** search chats by their words; star, color or hide chats; see everything by project.
- **Look back:** the **Recap** has your day, week or month with all your agents: time, prompts and what got done. **Permissions** lists what you allowed them, to revoke.
- **Notifications** when a chat needs you or finishes, answered right there.
- **On your desk:** [Talpy Den Display](https://github.com/wzaielamri/talpy-den-display), a small touch screen beside your keyboard, shows which of Claude Code's chats work, which need you and how much of your plan is used, fed by your PC over USB.

<p align="center"><img src="docs/screenshots/new-chat.png" alt="New Chat, its agent list open: Claude, Codex, Gemini CLI, GitHub Copilot, goose, a model server through OpenCode, and Add Agent…" width="410"></p>
<p align="center">
  <img src="docs/screenshots/chat.png" alt="Talpy Chat with a Codex chat that asks to run npm test: Allow Once, Allow for Session or Deny" width="410" align="top">
  <img src="docs/screenshots/continue-with.png" alt="Continue With…: a Claude chat's work goes on with Gemini CLI, its summary in the task to read and change first" width="410" align="top">
</p>

### What works with which agent

Every agent below can be started, followed, answered and stopped in Talpy Den, on this computer, on SSH hosts and in containers, with permission prompts, notifications, the Recap, projects, Find a Chat and **Continue With…**. They differ in the rest:

| Agent | Chats started in its own terminal | What you pick for a chat | Plan usage |
|---|---|---|:---:|
| Claude Code | live | model, effort, permission mode | ✓ |
| Codex | in Recent chats | model, effort, mode | |
| Gemini CLI | not shown | model, mode | |
| GitHub Copilot | in Recent chats | model, effort, mode | ✓ |
| goose | in Recent chats | model, effort, mode | |
| Kimi Code | in Recent chats | model, effort, mode | |
| Mistral Vibe | in Recent chats | model, effort, mode | |
| OpenCode | in Recent chats | model, effort, mode | |
| pi ACP | in Recent chats | model, effort | |
| Qwen Code | in Recent chats (those of your home folder) | model, effort, mode | |

The rest of the [ACP registry](https://github.com/agentclientprotocol/registry)'s agents work the same way, and so do your own model servers, through OpenCode: what you pick for a chat is what the agent offers.

Claude Code writes its chats to files Talpy Den can read, so a few things work with it alone so far: tokens and what they'd cost at API prices, going on by itself after a limit, moving a chat to another account, undoing and committing a chat's changes, side questions and bookmarks. Every agent but Claude Code runs through the [Agent Client Protocol](https://agentclientprotocol.com), and shows what it reports over it.

[Coding agents](docs/agents.md) has each agent's command, sign-in and limits.

<p align="center"><img src="docs/screenshots/pets.gif" alt="Pets reacting: GitHub Copilot's chat asks to run a command and is allowed, Codex's chat finishes and its pet celebrates, and the pet of a new Gemini CLI chat digs up out of the ground" width="500"></p>

Everything it does: [Features](docs/features.md).

## Get it

**The Talpy Den app, on Linux:** its dashboard, Talpy Chat windows, the chat area that puts chats side by side, notifications and a tray icon, on KDE Plasma, GNOME or another desktop. Download the package for your system from the [latest release](https://github.com/wzaielamri/talpy-den/releases/latest) and install it:

```bash
# Fedora
sudo dnf install ./talpy-den-<version>.x86_64.rpm
# Ubuntu 24.04 or later
sudo apt install ./talpy-den_<version>_amd64.deb
```

Then start **Talpy Den** from your apps menu. You need at least one coding agent, installed and signed in (**Add Agent…** helps with both); dnf or apt brings the rest. The first start asks a few things, one at a time: whether to add the coding agents it finds on this computer, whether to keep all your chats where an agent deletes old ones by itself, whether to start at login and whether to check for new versions; and, with Claude Code on the computer, whether to add the small status-line snippet its plan usage comes from (it needs `jq`) and whether Talpy Den should answer its permission prompts and show each step live (two hooks in Claude's settings). The settings change any of them later. [Installing](docs/install.md) has the details.

**Checking a download:** each release's `SHA256SUMS` is signed (`SHA256SUMS.asc`), and so is its rpm, with the Talpy Den Packages key, [`talpy-den-2026-A.asc`](packaging/keys/talpy-den-2026-A.asc), fingerprint `245D 9247 9A0F D743 393A 78D4 8AEE AA67 1A9C 91A1`; each file also has a GitHub attestation of the workflow run that built it. [Checking a download](docs/install.md#checking-a-download) says how, and [SECURITY.md](SECURITY.md) how the key is kept.

**VS Code:** install it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=wzaielamri.talpy-den) (or search for **Talpy Den** in the Extensions view); in VSCodium and other editors that install extensions from Open VSX, from [Open VSX](https://open-vsx.org/extension/wzaielamri/talpy-den). Or download `talpy-den-<version>.vsix` from the [latest release](https://github.com/wzaielamri/talpy-den/releases/latest), then `code --install-extension talpy-den-<version>.vsix`. It needs Python 3.7+ and works on its own or next to the app, also in Remote-SSH windows: see [In VS Code](docs/vscode.md). Optionally, `./install.sh --core` (Node 18+) runs Talpy Den's core once for all your VS Code windows, as a background service, instead of one in each window: [Talpy Den's core](docs/install.md#talpy-dens-core-for-vs-code-optional).

**Updating:** install the newer release's rpm or deb the same way, then quit the app from its tray icon and start it again (**About Talpy Den**, in the dashboard's **⋯** menu, shows the version you have); if you said yes at its first start, the app tells you when a new version is out. VS Code from the Marketplace or Open VSX updates by itself; a downloaded `.vsix` needs the newer release's.

**The Plasma widget and the GNOME extension** are on hold: [1.24.1](https://github.com/wzaielamri/talpy-den/releases/tag/v1.24.1) is their last release for now (its page has the widget's `.plasmoid` and the extension's `.zip`), and one that's installed keeps working. They show Claude Code's chats only; for every other agent, use the app or the VS Code extension. They come back in a later release as thin, light add-ons of the app. Until then the app's tray icon is in their place; on a GNOME that shows no tray icons (Fedora's), start the app from its menu entry. [On GNOME](docs/gnome.md) and [Installing](docs/install.md) still describe them.

## Documentation

- [Installing, updating and removing](docs/install.md): requirements, checking a download, the core for VS Code
- [Coding agents](docs/agents.md): what each one needs, signing in, SSH hosts and containers, your model servers
- [Features](docs/features.md): everything it shows and does, in detail
- [Using it](docs/usage.md): what each click does, the keys, the settings
- [In VS Code](docs/vscode.md): the extension's view, its settings and commands
- [Sharing chats between Claude accounts](docs/sharing.md)
- [Privacy](docs/privacy.md): what it reads and keeps, and the few requests it makes
- [How it works](docs/how-it-works.md)
- [Troubleshooting and limitations](docs/troubleshooting.md)
- [Development](docs/development.md): tests, the layout of the code, releases
- [On GNOME](docs/gnome.md): the GNOME extension on hold (1.24.1, Claude Code only)

## About this project

I built Talpy Den to make my own day-to-day work with coding agents easier. With several chats running across different accounts and machines, I wanted one glance to tell me which chats need me and how much of my plan I've used. It began with Claude Code alone; since 2.0 every agent has the same place in it. I'm sharing it in case it's useful to others.

### Not affiliated with any agent's maker

This is an independent, personal project. It is not affiliated with, endorsed by, sponsored by or otherwise connected to Anthropic or any other company or project whose agent it works with, and building it does not make me a representative of any of them. Claude and Claude Code are Anthropic's, Codex and ChatGPT OpenAI's, Gemini Google's, GitHub Copilot GitHub's, goose LF Projects', Kimi Code Moonshot AI's, Mistral Vibe Mistral AI's, OpenCode Anomaly's, pi Earendil's and Qwen Code Alibaba's; every product name belongs to its owner.

### What it reads, changes and sends

Talpy Den shows what each agent tells it over ACP while it runs, and reads the files Claude Code writes on your own computer. It changes an agent's files only when you ask it to: when you edit an agent's instructions, allow or revoke a permission, delete a chat, or choose how long old chats are kept; and, with Claude Code, when you share or move a chat between your accounts, delete a plan or a memory (to the Trash), move a plan into a project's folder, add, remove or pick a default account, undo or commit a chat's changes from its review, or let Talpy Den answer its permission prompts and show its steps live (hooks in Claude's settings).

It has no server, no account and no telemetry. Each agent talks to its own service, as it would in a terminal. Talpy Den itself asks your model servers for their model lists, GitHub for Copilot's plan usage (through your own `gh`), and, if you say yes, GitHub for new versions and for OpenCode's download. Claude's plan usage comes from Claude Code itself. [Privacy](docs/privacy.md) has all of it.

### AI-assisted development

The code, tests and documentation in this repository were largely generated with an AI coding assistant (Claude Code, using Anthropic's Claude models) under my direction. I defined what Talpy Den should do, made the design decisions, and reviewed and tested the result on my own machine (Fedora, KDE Plasma 6).

As with any open-source code, please read it before you run it. It is provided under the MIT License, "as is", without warranty of any kind.

## Credits

[Claude Usage Widget](https://github.com/projectvelox/claude-usage-widget) inspired how the pet reacts to usage and clicks.

## Author

Made by Wadhah Zai El Amri: more of my projects and work are on [my website](https://wzaielamri.github.io).

## License

[MIT](LICENSE) © 2026 Wadhah Zai El Amri
