# Talpy Den for VS Code

All your coding agents' chats in one VS Code view, on this computer, in your
containers and on your SSH hosts: which ones need you, which are working, and
Talpy, a pet who acts it all out.

It works with Claude Code, Codex, Gemini CLI, GitHub Copilot, goose, Kimi
Code, Mistral Vibe, OpenCode, pi ACP, Qwen Code, the other agents in the
[ACP registry](https://github.com/agentclientprotocol/registry), and your own
model servers.

- **One list for every agent's chats**, per machine: here, on your SSH hosts
  and in your Docker, Podman or nerdctl containers (also from a Remote-SSH or
  Dev Containers window). The chats that need you come first. Filter them by
  agent, machine, state or color. Chats you start in Talpy Den show live,
  whatever the agent. One started in an agent's own terminal shows live for
  Claude Code, and in **Recent chats** for the agents that list theirs.
- **Start any agent the same way**: pick the agent and the machine, then its
  model, effort and permission mode. **Add Agent…** walks you through
  installing and signing in.
- **Answer without switching**: click a chat for **Talpy Chat** to follow the
  conversation, reply, answer its permission prompts and questions, stop it
  and review what it changed.
- **Keep working when a limit stops you**: **Continue With…** goes on in a new
  chat with another agent, with a summary you can edit first. How much of your
  plan is used, and when it resets, shows for Claude and GitHub Copilot.
- **Find it again**: Find a Chat, recent and starred chats, and everything by
  project on the Projects tab.
- **Recap and Permissions**: your day, week or month with all your agents, and
  what you allowed them, to revoke.
- **Notifications** when a chat needs you or finishes, and one key
  (Ctrl+Alt+Shift+C) for the chat that needs you.
- **On your desk**: [Talpy Den Display](https://github.com/wzaielamri/talpy-den-display),
  a small touch screen beside your keyboard, shows which of Claude Code's chats
  work, which need you and how much of your plan is used, fed by your Linux PC
  over USB.

Claude Code writes its chats to files Talpy Den can read, so a few things work
with it alone so far: a chat can go on by itself after a limit or move to
another account, and the changes it made can be undone or committed.
[What works with which agent](https://github.com/wzaielamri/talpy-den#what-works-with-which-agent)
says more.

<!-- Screenshots show demo data only (Talpy Den: Toggle Demo Data (for Screenshots), or dev/harness.html), never real chats. -->
<p>
  <img src="docs/screenshots/view-dark.png" alt="The Talpy Den view in a dark theme, with demo data: Talpy says one chat needs you; plan usage; an SSH host's chats, one at a usage limit; and this computer's, with chats of GitHub Copilot, Gemini CLI, Claude, goose and a model server, one of them asking to run a command" width="300">
  <img src="docs/screenshots/view-light.png" alt="The same view in a light theme" width="300">
</p>

As an editor tab (**Talpy Den: Open in Editor Tab**):

<img src="docs/screenshots/editor-tab.png" alt="The view opened as a wide editor tab" width="640">

## Install

Click **Install** on this page, or search for **Talpy Den** in VS Code's
Extensions view. Or download `talpy-den-<version>.vsix` from the
[latest release](https://github.com/wzaielamri/talpy-den/releases/latest)
and run `code --install-extension talpy-den-<version>.vsix` (or Extensions
view → **⋯** → **Install from VSIX…**); a downloaded extension doesn't update
by itself, so install a newer release the same way.

**Needs** Linux (not Windows yet), VS Code 1.90 or newer, Python 3.7+ and at
least one coding agent; for Claude's plan usage bars, `jq` and a small
status-line snippet (**Talpy Den: Set Up Claude's Plan Usage Bars…** adds it).
An SSH host needs key-based login (or **Log In…** where it wants a password)
and `python3`; nothing is installed there.

## Everything else

What each part of the view does, the settings and commands, privacy and
troubleshooting are in the
[Talpy Den repository](https://github.com/wzaielamri/talpy-den#readme),
for VS Code in [In VS Code](https://github.com/wzaielamri/talpy-den/blob/main/docs/vscode.md).
Talpy Den is a desktop app for Linux too.

An independent project: not affiliated with or endorsed by any agent's maker.
Claude and Claude Code are Anthropic's, Codex OpenAI's, Gemini Google's, GitHub
Copilot GitHub's, goose LF Projects', Kimi Code Moonshot AI's, Mistral Vibe
Mistral AI's, OpenCode Anomaly's, pi Earendil's and Qwen Code Alibaba's.
Made by [Wadhah Zai El Amri](https://wzaielamri.github.io/).
[MIT](LICENSE) © 2026 Wadhah Zai El Amri
