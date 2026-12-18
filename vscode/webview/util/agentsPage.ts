// The app's settings page's Agents section (components/AgentsPage.tsx): its words, each agent's lines and buttons, its
// dialogs' words, and the model servers' lines. What an agent can do on a machine is the core's (core/src/agents/
// agentsPage.ts, which checks each ask again); here are only the words and which buttons show. VS Code's page never
// shows it (its settings editor edits the same settings), so its words are the app's.

import { hostLabel, hostWhere } from "../../../core/src/shared/model";
import { OPENCODE_BEFORE, OPENCODE_FLOOR, type AccountsOn, type AgentRow, type HostMessage, type OpenCodeThere, type ServerRow, type WebviewMessage } from "../../../core/src/shared/types";

export type AgentsTold = Extract<HostMessage, { type: "agentsPage" }>;
export type ServersTold = Extract<HostMessage, { type: "agentServers" }>;
export type AgentsAsk = Extract<WebviewMessage, { type: "agentsPage" }>;

// The section's title, in the sections' list too
export const AGENTS_SECTION = "Agents";
export const ON_LABEL = "On";
export const THIS_COMPUTER: AccountsOn = { host: null, label: "This computer", container: false };
export const CHECKING = "Checking…";
export const WORKING = "Working…";
export const REFRESH = "Refresh";
export const MORE_AGENTS = "More agents";
export const SERVERS_TITLE = "Model servers";
export const LOCAL_TITLE = "Local servers";

// The first row: whose agents, and what an agent is here
export function agentsTitle(host: string | null): string {
  return host ? `Agents on ${hostLabel(host)}` : "Agents on this computer";
}
// (set: how talpyDen.agents is set, as the core tells it; added: how many agents New chat offers, null till it's told)
export function agentsNote(set: AgentsTold["agentsSet"], added: number | null): string {
  const what = "The coding agents New chat can start a chat with.";
  if (added === 0) return `${what} No agents are added, so New chat offers only Claude.`;
  if (set === "only") return `${what} New chat offers only the agents added here, each on the machines where it can start.`;
  if (set === "changed") return `${what} New chat offers the featured agents you haven't removed and the agents you added, each on the machines where it can start.`;
  return `${what} New chat offers the featured agents, each on the machines where it can start. Add other agents to offer them too.`;
}
const OFFERED = "New chat offers it on each machine where it can start.";
// An agent New chat offers (talpyDen.agents, the same on every machine): its tag, true of the machine shown: In New chat
// where it can start there (New chat lists it there), else Added (listed on the machines where it can start, not this
// one now: its line says why); none for one not added
export function offeredTag(r: AgentRow, host: string | null): { text: string; tip: string } | null {
  if (!r.added) return null;
  return r.ready ? { text: "In New chat", tip: `New chat offers it ${host ? hostWhere(host) : "on this computer"}.` } : { text: "Added", tip: OFFERED };
}
// Back to the featured agents: talpyDen.agents cleared (busy while it's done: RESETTING, as the core tells it)
export const RESETTING = "*";
export const RESET = { text: "Reset to Default", tip: "Clears talpyDen.agents, so New chat offers the featured agents and no others." };

// The registry the list comes from, under it
export function registryLine(r: { version: string; date: string }): string {
  return `From the ACP registry, version ${r.version} (${r.date}).`;
}

// The machines "On" offers: the core's last word, else this computer
export function machines(told: Record<string, AgentsTold>, host: string | null): AccountsOn[] {
  return (told[host ?? ""] ?? Object.values(told).at(-1))?.on ?? [THIS_COMPUTER];
}

// An agent's lines: its name; its version and licence; where it is (the path found, your own command, its runner) or
// why it isn't; its sign-in as it last said
export interface AgentLines { title: string; about: string; where: string; signIn: string }
export function agentLines(r: AgentRow, host: string | null, checking: boolean): AgentLines {
  const there = host ? hostWhere(host) : "on this computer";
  const runner = r.runner;
  const where = r.command ? `Your command: ${r.command}`
    : r.found ? r.found
    : runner?.allowed ? (runner.found ? `Runs with ${runner.kind}` : `Runs with ${runner.kind}, which isn't found ${there}`)
    : checking ? CHECKING
    : "Not installed";
  return {
    title: r.name,
    about: [r.version, r.license].filter(Boolean).join(" · "),
    where,
    signIn: r.signedIn === true ? "Signed in" : r.signedIn === false ? "Not signed in" : "",
  };
}

export type AgentButtonId = "add" | "remove" | "trust" | "signIn" | "install" | "page" | "command";
export interface AgentButton { id: AgentButtonId; label: string; enabled: boolean; tip: string }

// How an agent not installed can be: its npx or uvx command (Install command…), else its install page (an agent with a
// binary alone); none for one found, or started with your own command
export function installButtons(r: AgentRow): AgentButtonId[] {
  if (r.found || r.command) return [];
  return r.runner ? ["install"] : r.page ? ["page"] : [];
}

// An agent's buttons, always in the same order: Add or Remove; Allow… for a command found that may be another
// program; Sign in… where it can start; Install command… or Install page where it isn't installed; Command… on this
// computer. All off while an act runs
export function agentButtons(r: AgentRow, host: string | null, busy: boolean): AgentButton[] {
  const on = !busy;
  const out: AgentButton[] = [
    r.added
      ? { id: "remove", label: "Remove", enabled: on, tip: "New chat stops offering it on every machine." }
      : { id: "add", label: "Add", enabled: on, tip: OFFERED },
  ];
  if (r.ask) out.push({ id: "trust", label: "Allow…", enabled: on, tip: "This command may be another program: allow it for this agent." });
  if (r.ready && !r.ask) out.push({ id: "signIn", label: "Sign in…", enabled: on, tip: "Shows the agent's ways to sign in." });
  for (const id of installButtons(r)) {
    out.push(id === "install"
      ? { id, label: "Install command…", enabled: on, tip: `Shows the ${r.runner!.kind} command that runs it.` }
      : { id, label: "Install page", enabled: on, tip: "Opens its install page in the browser." });
  }
  if (host === null) out.push({ id: "command", label: "Command…", enabled: on, tip: "Starts it with a command of your own on this computer." });
  return out;
}

// The Install command… dialog: what the command does, the line it runs (drawn as it is, its hidden characters as
// escapes), and its button: allow it (Consent), or take that back once allowed
export interface InstallDialog { title: string; text: string; command: string; button: string; allowed: boolean }
export function installDialog(r: AgentRow): InstallDialog | null {
  const runner = r.runner;
  if (!runner) return null;
  const from = runner.kind === "npx" ? "the npm registry" : "PyPI";
  return {
    title: `Install command for ${r.name}`,
    text: `Talpy Den can run ${r.name} with ${runner.kind} when you start a chat with it. ${runner.kind} downloads version ${r.version} ` +
      `from ${from} the first time.`,
    command: runner.shown,
    button: runner.allowed ? `Don't run it with ${runner.kind}` : `Run it with ${runner.kind} when I start a chat`,
    allowed: runner.allowed,
  };
}

// What a dialog's button asks, for the machine shown (host): Install command…'s yes to the npx or uvx launch, or its
// taking back (one for every machine, told for the one shown); Allow…'s yes to the command found there
export function dialogAsk(kind: "install" | "trust", r: AgentRow, host: string | null): AgentsAsk {
  return kind === "trust" ? { type: "agentsPage", act: "trust", host, agent: r.id }
    : { type: "agentsPage", act: r.runner?.allowed ? "revoke" : "allow", host, agent: r.id };
}

// The Allow… dialog, for a command found that may be another program (a name other programs use too, or a folder
// agents aren't installed in)
export function trustDialog(r: AgentRow): { title: string; text: string; command: string; button: string } {
  return {
    title: `Allow this command for ${r.name}?`,
    text: `Talpy Den found it by its name, but it may be another program. Allow it only if it's ${r.name}.`,
    command: r.found,
    button: "Allow",
  };
}

// Your own command, as the Command… dialog's box has it: one word a line, the program first. The words (trailing empty
// lines dropped), or why they aren't a command (the core's own limits: agentsPage.ts argvOf)
export const COMMAND_WORDS_MAX = 64;
export const COMMAND_WORD_MAX = 4096;
export function commandWords(text: string): { argv: string[]; problem: string } {
  const lines = text.replace(/\r/g, "").split("\n");
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return { argv: [], problem: "" };
  if (!lines[0].trim()) return { argv: lines, problem: "Put the program on the first line." };
  if (lines[0].startsWith("-")) return { argv: lines, problem: "The first line is the program, not an option." };
  if (lines.length > COMMAND_WORDS_MAX) return { argv: lines, problem: `A command has ${COMMAND_WORDS_MAX} lines at most.` };
  if (lines.some((w) => w.length > COMMAND_WORD_MAX)) return { argv: lines, problem: `A line has ${COMMAND_WORD_MAX} characters at most.` };
  if (lines.some((w) => w.includes("\0"))) return { argv: lines, problem: "A line can't hold a NUL character." };
  return { argv: lines, problem: "" };
}
export const COMMAND_NOTE = "Enter the program and each argument on its own line. It runs without a shell, on this computer, in place of " +
  "the agent's own command. Leave it empty to use the agent's own command.";

// Whether a search finds the section (each word somewhere in its title or what it's about)
const ABOUT = "agents: coding agents on this computer or a host, add, remove, sign in, install command, npx, uvx, install page, " +
  "command, gemini, codex, opencode, goose, copilot, qwen, mistral, kimi, model servers, openai, key, keyring, ollama, lm studio, llama.cpp, " +
  "local models, refresh, install opencode, delete keys";
export function agentsMatch(query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((word) => ABOUT.includes(word));
}

// ---------------------------------------------------------------- model servers

export const SERVERS_NOTE = "Your own OpenAI-compatible model servers, online or on this computer. New chat offers each one as a coding " +
  "agent that runs through OpenCode. Their keys are kept in your desktop keyring, never in the settings file.";
export const DELETE_KEYS = { text: "Delete keys…", tip: "Asks first, then deletes these keys from the desktop keyring." };

// Under your servers: keys in the keyring of servers no longer listed (taken out of the settings file by hand)
export function orphanNote(n: number): string {
  if (!n) return "";
  return n === 1 ? "1 key in the desktop keyring belongs to a model server that's no longer listed."
    : `${n} keys in the desktop keyring belong to model servers that are no longer listed.`;
}

// OpenCode, which your model servers' chats run through, on the machine shown
export const OPENCODE_TITLE = "OpenCode";
const BEFORE = OPENCODE_BEFORE.replace(/\.0$/, ""); // ("3.0")
// (several: there are hosts or containers to pick from, under Agents)
export function openCodeNote(several: boolean): string {
  return `Your model servers' chats run through OpenCode: your own where it's installed and version ${OPENCODE_FLOOR} or later (before ` +
    `${BEFORE}), otherwise the copy Talpy Den installs${several ? ", on the machine selected above" : ""}.`;
}
export const INSTALL_OPENCODE = { text: "Install OpenCode…", tip: "Asks first, then downloads OpenCode from its release on GitHub and checks it against its checksum." };
export const INSTALLING = "Installing OpenCode…";
// Which one your model servers' chats use there, and why, and its path ("" for none), a sentence each: your own, once a
// chat's start there read its version and it may run them, or before any did (it's checked then); else Talpy Den's
// copy, saying why your own isn't used; neither, saying why your own can't be or that it isn't installed
export function openCodeLine(o: OpenCodeThere | undefined, host: string | null, checking: boolean): { text: string; path: string } {
  const where = host ? hostWhere(host) : "on this computer";
  const checked = o?.own ? o.checked : undefined;
  if (o?.own && checked?.usable) return { text: `Uses your OpenCode ${checked.version} ${where}.`, path: o.own };
  if (o?.own && !checked) return { text: `Your OpenCode is installed ${where}. Its version is checked when a chat starts.`, path: o.own };
  if (o?.copy) return { text: checked ? `Uses Talpy Den's copy ${where}: ${checked.why}.` : `Uses Talpy Den's copy ${where}.`, path: o.copy };
  if (checked) {
    return { text: checked.version ? `Your OpenCode ${checked.version} ${where} can't run your model servers' chats: they need ${OPENCODE_FLOOR} or ` +
      `later, before ${BEFORE}.` : `Your OpenCode ${where} can't run your model servers' chats: it didn't report a version.`, path: o!.own };
  }
  return { text: !o || checking ? CHECKING : `Not installed ${where}.`, path: "" };
}

/** Whether Install OpenCode… is offered there: no copy of Talpy Den's, and no OpenCode of yours, or one a chat's start
 * found can't run your model servers' chats */
export function canInstallOpenCode(o: OpenCodeThere | undefined): boolean {
  return !!o && !o.copy && (!o.own || o.checked?.usable === false);
}
export const NO_KEYRING = "The desktop keyring can't be reached, so a key can't be kept.";
export const KEY_PLACEHOLDER = "API key (optional)";
export const KEY_KEEP = "Leave empty to keep the current key";

// A server's lines: its name; its address; its key as the keyring said (never the key); its models, or why not, and
// how many more it lists that aren't offered (their names have { or }, which OpenCode would read as a placeholder)
export function serverLines(s: ServerRow, checking: boolean): { title: string; url: string; key: string; models: string; problem: string } {
  const n = s.models?.length ?? 0;
  const left = s.left ?? 0;
  const why = left === 1 ? "its name contains { or }" : "their names contain { or }";
  const listed = n ? `${n} ${n === 1 ? "model" : "models"}: ${s.models!.slice(0, 8).join(", ")}${n > 8 ? ", …" : ""}` : "";
  return {
    title: s.name,
    url: s.url,
    key: s.local ? "" : s.key === "stored" ? "Key: stored in the keyring" : s.key,
    models: s.models
      ? n && left ? `${listed}${n > 8 ? "" : "."} ${left} more ${left === 1 ? "isn't" : "aren't"} offered because ${why}.`
        : n ? listed
        : left ? `${left} ${left === 1 ? "model" : "models"} listed, none offered because ${why}.`
        : "No models listed"
      : checking ? CHECKING : "",
    problem: s.models ? "" : s.problem,
  };
}

// Under your servers: entries of the setting that aren't servers, kept as they are
export function keptNote(kept: number): string {
  if (!kept) return "";
  return kept === 1 ? "1 entry in talpyDen.modelServers isn't a model server. It's kept as it is."
    : `${kept} entries in talpyDen.modelServers aren't model servers. They're kept as they are.`;
}

// The local servers' line when none answered
export function localNote(found: number, checking: boolean): string {
  return found ? "Found at these addresses on this computer." : checking ? CHECKING : "None answered at these addresses on this computer.";
}
