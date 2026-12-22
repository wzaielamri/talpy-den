<div align="center">

# Talpy Den

**Every Claude Code chat you have running, at a glance: in its own app on your Linux desktop, and in VS Code.**

Which chats are working, which need you and how much of your plan is left,
across all your accounts, SSH hosts and containers, one click away.
And Talpy, a pet that acts out what each chat is doing.

[![Tests](https://github.com/wzaielamri/talpy-den/actions/workflows/tests.yml/badge.svg)](https://github.com/wzaielamri/talpy-den/actions/workflows/tests.yml)
[![Latest release](https://img.shields.io/github/v/release/wzaielamri/talpy-den)](https://github.com/wzaielamri/talpy-den/releases/latest)
[![Linux app: Fedora, Ubuntu 24.04+](https://img.shields.io/badge/Linux_app-Fedora%20%7C%20Ubuntu_24.04%2B-e95420?logo=linux&logoColor=white)](#get-it)
[![VS Code](https://img.shields.io/badge/VS_Code-1.90%2B-007acc)](https://marketplace.visualstudio.com/items?itemName=wzaielamri.talpy-den)
[![Python 3.7+](https://img.shields.io/badge/python-3.7%2B-3776ab?logo=python&logoColor=white)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

<img src="docs/screenshots/dashboard-dark.png" alt="The Talpy Den dashboard: Talpy says one chat needs you; an SSH host's team account and this computer's personal account, each with its chats as pets, plan usage bars and its chats, one of them asking to run a command" width="300">&nbsp;<img src="docs/screenshots/dashboard-light.png" alt="The same dashboard in a light theme" width="300">

</div>

> [!NOTE]
> An independent project: not affiliated with or endorsed by Anthropic, and written with AI assistance. See [About this project](#about-this-project).

## Quick start

1. **Install** the package for your system from the [latest release](https://github.com/wzaielamri/talpy-den/releases/latest):

   ```bash
   # Fedora
   sudo dnf install ./talpy-den-*.x86_64.rpm
   # Ubuntu 24.04 or later
   sudo apt install ./talpy-den_*_amd64.deb
   ```

2. **Run** `talpy-den`, or start **Talpy Den** from your apps menu.
3. **See your chats:** after a few first-start questions, the dashboard lists the Claude Code chats running on this computer: which work, which need you, and how much of your plan is left.

Using VS Code? Install [Talpy Den from the Marketplace](https://marketplace.visualstudio.com/items?itemName=wzaielamri.talpy-den) instead. [Get it](#get-it) has the details.

## What it does

- **Every chat in one place:** terminal chats, background chats and VS Code's Claude tabs, on this computer, your SSH hosts and your Docker or Podman containers, per Claude account: which need you (and for what), which work (and on what), which are done, and each account's plan usage with where your pace leads.
- **Other coding agents too** (in the app and VS Code): Gemini CLI, Codex, OpenCode, goose, GitHub Copilot, Qwen Code, Mistral Vibe, Kimi Code, pi ACP and the rest of the ACP registry, each installed and signed in as you would for its terminal. Start their chats here, on an SSH host or in a container, and follow and answer them in Talpy Chat beside Claude's. Your own OpenAI-compatible model servers run as agents through OpenCode, their keys in your desktop keyring.
- **Act without switching:** jump to a chat's terminal or VS Code tab, or chat with it right from Talpy Den in **Talpy Chat** (in the app, a window of its own or side by side with others in the chat area): reply (suggested replies, commands, its own model and effort), answer its permission prompts and questions, stop it, ask it side questions, search and bookmark it, see what it did since you last looked and what it changed, and undo it; here, on your SSH hosts and in containers.
- **Start chats** in a terminal, in VS Code or in the background, with a task, later, or once a usage limit resets; a chat a limit stopped can keep going by itself.
- **Find and reuse:** any chat by its words, recent chats, plans and memories; continue a chat on another account when one hits its limit; hide what you don't need, or delete it to the Trash.
- **Recap and Permissions:** your day, week or everything with your agents (time, prompts, what got done, and Claude's tokens, what they would cost at API prices and what would use less of your plan), and every permission you gave, to Claude and to other agents, to revoke.
- **Notifications** when a chat needs you or finishes, one summary when you come back, and to your phone if you like.
- **On your desk:** [Talpy Den Display](https://github.com/wzaielamri/talpy-den-display), a small touch screen beside your keyboard, shows which chats work, which need you and your plan usage, fed by your PC over USB.

<p align="center"><img src="docs/screenshots/pets.gif" alt="Pets reacting: a chat finishes and its pet celebrates, a new chat's pet digs up out of the ground, and the big Talpy cheers when a usage limit resets" width="500"></p>

Everything it does: [Features](docs/features.md).

## Get it

**The Talpy Den app, on Linux:** its dashboard, Talpy Chat windows, the chat area that puts chats side by side, notifications and a tray icon, on KDE Plasma, GNOME or another desktop. Download the package for your system from the [latest release](https://github.com/wzaielamri/talpy-den/releases/latest) and install it:

```bash
# Fedora
sudo dnf install ./talpy-den-<version>.x86_64.rpm
# Ubuntu 24.04 or later
sudo apt install ./talpy-den_<version>_amd64.deb
```

Then start **Talpy Den** from your apps menu. Its first start asks a few things, one at a time: whether to add the small status-line snippet that plan usage comes from (it needs `jq`), whether Talpy Den should answer Claude's permission prompts and show each step live (two hooks in Claude's settings), whether to start at login, and whether to look for new versions; its settings change any of them later. It needs Claude Code; dnf or apt brings the rest. [Installing](docs/install.md) has the details.

**Checking a download:** each release's `SHA256SUMS` is signed (`SHA256SUMS.asc`), and so is its rpm, with the Talpy Den Packages key, [`talpy-den-2026-A.asc`](packaging/keys/talpy-den-2026-A.asc), fingerprint `245D 9247 9A0F D743 393A 78D4 8AEE AA67 1A9C 91A1`; each file also has a GitHub attestation of the workflow run that built it. [Checking a download](docs/install.md#checking-a-download) says how, and [SECURITY.md](SECURITY.md) how the key is kept.

**VS Code:** install it from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=wzaielamri.talpy-den) (or search for **Talpy Den** in the Extensions view); in VSCodium and other editors that install extensions from Open VSX, from [Open VSX](https://open-vsx.org/extension/wzaielamri/talpy-den). Or download `talpy-den-<version>.vsix` from the [latest release](https://github.com/wzaielamri/talpy-den/releases/latest), then `code --install-extension talpy-den-<version>.vsix`. It needs Python 3.7+ and works on its own or next to the app, also in Remote-SSH windows: see [In VS Code](docs/vscode.md). Optionally, `./install.sh --core` (Node 18+) runs Talpy Den's core once for all your VS Code windows, as a background service, instead of one in each window: [Talpy Den's core](docs/install.md#talpy-dens-core-for-vs-code-optional).

**Updating:** install the newer release's rpm or deb the same way, then quit the app from its tray icon and start it again (**About Talpy Den**, in the dashboard's **⋯** menu, shows the version you have); if you said yes at its first start, the app tells you when a new version is out. VS Code from the Marketplace or Open VSX updates by itself; a downloaded `.vsix` needs the newer release's.

**The Plasma widget and the GNOME extension** are on hold: [1.24.1](https://github.com/wzaielamri/talpy-den/releases/tag/v1.24.1) is their last release for now (its page has the widget's `.plasmoid` and the extension's `.zip`), and one that's installed keeps working. They come back in a later release as thin, light add-ons of the app. Until then the app's tray icon is in their place; on a GNOME that shows no tray icons (Fedora's), start the app from its menu entry. [On GNOME](docs/gnome.md) and [Installing](docs/install.md) still describe them.

## Documentation

- [Installing, updating and removing](docs/install.md): requirements, the status-line snippet, installing by hand
- [Features](docs/features.md): everything it shows and does, in detail
- [Using it](docs/usage.md): what each click does, the settings, accounts
- [Sharing chats between accounts](docs/sharing.md)
- [On GNOME](docs/gnome.md): the GNOME extension (1.24.1)
- [In VS Code](docs/vscode.md): the extension's view, its settings and commands
- [Other coding agents](docs/agents.md): Gemini CLI, Codex, Copilot and the others, signing in, SSH hosts, your model servers through OpenCode
- [Privacy](docs/privacy.md): it reads Claude Code's files, calls no Anthropic API itself and sends nothing anywhere
- [How it works](docs/how-it-works.md)
- [Troubleshooting and limitations](docs/troubleshooting.md)
- [Development](docs/development.md): tests, the layout of the code, releases

## About this project

I built Talpy Den to make my own day-to-day work with Claude Code easier. With several chats running across different profiles and machines, I wanted one glance at the panel to tell me which chats need me and how much of my plan I've used. I'm sharing it in case it's useful to others.

### Not affiliated with Anthropic

This is an independent, personal project. It is not affiliated with, endorsed by, sponsored by or otherwise connected to Anthropic, PBC, and building it does not make me a representative of Anthropic in any way. "Claude" and "Claude Code" are trademarks of Anthropic, PBC; they appear here only to describe what Talpy Den works with.

Talpy Den only reads files that Claude Code writes on your own computer, and changes them only when you ask it to: when you share a chat between your accounts, delete a chat, a plan or a memory (to the Trash), move a plan into a project's folder (and, if you leave it checked, name that folder in the project's `.claude/settings.local.json`), add, remove or pick the default account, allow or revoke a permission, undo or commit a chat's changes from its review, or turn on live mode or answering permission prompts from Talpy Den (a hook in Claude's settings). It does not call any Anthropic API itself, and it sends no data anywhere: plan usage that's old while a chat works (in VS Code's Claude Code panel, which runs no status line) is fetched by Claude Code's own `/usage` (`claude -p /usage`), signing in and out is Claude Code's own command, dictation runs on your computer, and the app's update check, if you turn it on, only asks GitHub for Talpy Den's latest release, sending nothing about you ([Privacy](docs/privacy.md) has the details). Other coding agents talk to their own services, as they would in a terminal; for them, Talpy Den itself only asks your model servers for their model lists, and downloads OpenCode when you confirm. Of their own files it changes one, GitHub Copilot's list of what you always allow, when you revoke a rule of it. The *Open Usage Page on claude.ai* menu entry just opens that page in your browser.

### AI-assisted development

The code, tests and documentation in this repository were largely generated with an AI coding assistant (Claude Code, using Anthropic's Claude models) under my direction. I defined what Talpy Den should do, made the design decisions, and reviewed and tested the result on my own machine (Fedora, KDE Plasma 6).

As with any open-source code, please read it before you run it. It is provided under the MIT License, "as is", without warranty of any kind.

## Credits

[Claude Usage Widget](https://github.com/projectvelox/claude-usage-widget) inspired how the pet reacts to usage and clicks.

## Author

Made by Wadhah Zai El Amri: more of my projects and work are on [my website](https://wzaielamri.github.io).

## License

[MIT](LICENSE) © 2026 Wadhah Zai El Amri
