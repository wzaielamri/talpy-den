// How a coding agent that isn't installed gets installed: its maker's own install command, as its public page gives
// it (source), for Install… (a terminal on the machine picked shows the command first and runs it only when you press
// Enter: setup.ts). Only commands a maker's page gives are here, each with the page it came from, and only where the
// program it installs is the command Talpy Den looks for (bin: registry.ts ownCommand's, Claude Code's `claude`) in a
// folder it looks in (find.ts); any other agent offers its install page instead (installPageOf). Talpy Den never runs
// one itself: you do, in that terminal. Fixed strings: nothing a page, a setting or an agent says goes into them.
//
// Left out on purpose: Kimi Code (its script installs to ~/.kimi-code/bin, a folder Talpy Den doesn't look in: its
// npx launch is offered instead), Cursor (no install command confirmed on a page of its own). Those and every agent
// not featured: Install Page.

import { CLAUDE_CODE } from "../../agents";
import type { RegistryAgent } from "./registry";

export interface InstallCommand {
  command: string; // the line the terminal shows, then runs (sh)
  bin: string; // the command it installs, as Talpy Den looks for it
  source: string; // the maker's page that gives it
}

export const INSTALL_COMMANDS: Readonly<Record<string, InstallCommand>> = Object.freeze({
  [CLAUDE_CODE.id]: Object.freeze({
    command: "curl -fsSL https://claude.ai/install.sh | bash", bin: "claude", source: "https://code.claude.com/docs/en/setup",
  }),
  gemini: Object.freeze({
    command: "npm install -g @google/gemini-cli", bin: "gemini", source: "https://github.com/google-gemini/gemini-cli",
  }),
  "codex-acp": Object.freeze({
    command: "npm install -g @agentclientprotocol/codex-acp", bin: "codex-acp", source: "https://github.com/agentclientprotocol/codex-acp",
  }),
  opencode: Object.freeze({
    command: "curl -fsSL https://opencode.ai/v2/install | bash", bin: "opencode", source: "https://opencode.ai/docs/",
  }),
  goose: Object.freeze({
    command: "curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash", bin: "goose",
    source: "https://goose-docs.ai/docs/getting-started/installation/",
  }),
  "github-copilot-cli": Object.freeze({
    command: "curl -fsSL https://gh.io/copilot-install | bash", bin: "copilot", source: "https://github.com/github/copilot-cli",
  }),
  "qwen-code": Object.freeze({
    command: "curl -fsSL https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh | bash", bin: "qwen",
    source: "https://github.com/QwenLM/qwen-code",
  }),
  "mistral-vibe": Object.freeze({
    command: "curl -LsSf https://mistral.ai/vibe/install.sh | bash", bin: "vibe-acp", source: "https://github.com/mistralai/mistral-vibe",
  }),
  "pi-acp": Object.freeze({
    command: "npm install -g @earendil-works/pi-coding-agent && npm install -g pi-acp", bin: "pi-acp", source: "https://github.com/svkozak/pi-acp",
  }),
});

/** The same command with npm's packages put in ~/.local (its command in ~/.local/bin, a folder Talpy Den looks in): for
 * an account that can't write to npm's global folder; null: not npm's */
export function ownFolderCommand(command: string): string | null {
  return command.startsWith("npm install -g ") ? command.replaceAll("npm install -g ", 'npm install -g --prefix "$HOME/.local" ') : null;
}

/** An agent's install command (by its registry id, or Claude Code's), or undefined: none confirmed */
export function installCommandOf(id: string): InstallCommand | undefined {
  return Object.hasOwn(INSTALL_COMMANDS, id) ? INSTALL_COMMANDS[id] : undefined;
}

/** An agent's install page: the registry's website, else its repository, when it's an https:// address */
export function installPageOf(a: Pick<RegistryAgent, "website" | "repository">): string | null {
  for (const url of [a.website, a.repository]) {
    if (!url) continue;
    try {
      if (new URL(url).protocol === "https:") return url;
    } catch {
      // (not an address)
    }
  }
  return null;
}
