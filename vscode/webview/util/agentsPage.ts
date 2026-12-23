// The Agents page (components/AgentsPage.tsx, ClaudeCard.tsx, ModelServers.tsx: a section of the app's settings page, a tab
// of its own in VS Code) and its Add Agent window (AddAgent.tsx): their words, each agent's lines and buttons, the window's
// steps, and the model servers' lines. What an agent can do on a machine is the core's (core/src/agents/agentsPage.ts,
// which checks each ask again); here are only the words and which buttons show, the same in the app and VS Code.

import { dayText, hostLabel, hostWhere, limitUsed } from "../../../core/src/shared/model";
import { byName, commandQuestion, LAST_USED_AGENT, runNote } from "../../../core/src/shared/newChat";
import { type AccountInfo, type AccountsOn, type AgentRow, type AgentUsage, type HostMessage, type LocalAddresses, OPENCODE_BEFORE, OPENCODE_FLOOR, type OpenCodeThere, type ServerRow, type WebviewMessage } from "../../../core/src/shared/types";
import type { AccountsTold } from "./accountsPage";

export type AgentsTold = Extract<HostMessage, { type: "agentsPage" }>;
export type ServersTold = Extract<HostMessage, { type: "agentServers" }>;
export type AgentsAsk = Extract<WebviewMessage, { type: "agentsPage" }>;

// The section's title, in the sections' list too
export const AGENTS_SECTION = "Agents";
export const ON_LABEL = "On";
export const STARTS_LABEL = "New Chat starts with";
export const ADD_AGENT = "Add Agent…";
export const NO_AGENTS = "No agent added yet. Choose Add Agent… to add one.";
export const THIS_COMPUTER: AccountsOn = { host: null, label: "This computer", container: false };
export const CHECKING = "Checking…";
export const WORKING = "Working…";
export const LOCAL_TITLE = "Local servers";

export const CLAUDE = "claude-code"; // (agents.ts agentKeyOf's, Claude's)
export const CLAUDE_NAME = "Claude Code"; // (as an agent among the others; its chats and accounts are "Claude")
const thereOf = (host: string | null) => (host ? hostWhere(host) : "on this computer");

// The local servers' addresses as you edit them: null (nothing to save, no Save) once they're as saved again
export function localEdited(edited: LocalAddresses, saved: LocalAddresses | undefined): LocalAddresses | null {
  return saved && edited.ollama === saved.ollama && edited.lmstudio === saved.lmstudio && edited.llamacpp === saved.llamacpp ? null : edited;
}

// A machine's word as the section shows it (stale: its word from before you picked it, till its answer to the pick
// comes): that one as being checked, without what an act came to, what was running or why a search failed then
export function toldShown(kept: AgentsTold | undefined, stale: AgentsTold | undefined): AgentsTold | undefined {
  if (!kept || kept !== stale) return kept;
  const { said: _said, saidOn: _saidOn, problem: _problem, ...rest } = kept;
  return { ...rest, checking: true, busy: null };
}

// The machines "On" offers: the core's last word, else this computer
export function machines(told: Record<string, AgentsTold>, host: string | null): AccountsOn[] {
  return (told[host ?? ""] ?? Object.values(told).at(-1))?.on ?? [THIS_COMPUTER];
}

// Whether Claude Code is one of the page's agents: a machine shown has it, as the core says, or as their accounts' own
// answers do (its command found, or an account)
export function claudeKnown(told: Pick<AgentsTold, "claude"> | undefined, accounts: Record<string, AccountsTold>): boolean {
  return !!told?.claude.known || Object.values(accounts).some((a) => !!a.accounts && (a.accounts.length > 0 || a.canCheck));
}

// New Chat starts with: the agent and account used last (""), then by name each agent added and Claude (known, or the
// one set; with several accounts on this computer, on its default one), then each model server, by their settings' keys;
// picked: the one set, the first for one that's gone
export function startChoices(told: Pick<AgentsTold, "agents" | "servers" | "newChatAgent"> | undefined, accounts: readonly AccountInfo[], claude: boolean): { picked: string; list: { value: string; label: string }[] } {
  const own = accounts.length > 1 ? accounts.find((a) => a.default) : undefined;
  const agents = byName([
    ...(claude || told?.newChatAgent === CLAUDE ? [{ id: CLAUDE, name: own ? `Claude (${own.label})` : "Claude" }] : []),
    ...(told?.agents ?? []).filter((r) => r.added),
  ]);
  const list = [
    { value: "", label: LAST_USED_AGENT },
    ...agents.map((a) => ({ value: a.id, label: a.name })),
    ...(told?.servers ?? []).map((s) => ({ value: s.key, label: s.name })),
  ];
  return { picked: list.some((c) => c.value === told?.newChatAgent) ? told!.newChatAgent : "", list };
}
export const defaultAsk = (host: string | null, value: string): AgentsAsk => ({ type: "agentsPage", act: "default", host, key: value });

// ---------------------------------------------------------------- an agent you added

// (not found there, and no command of your own; Run with npx or uvx offered where that runner is found and your yes
// isn't given yet)
const missing = (r: AgentRow) => !r.found && !r.command;
const canRun = (r: AgentRow) => missing(r) && !!r.runner && !r.runner.allowed && r.runner.found;

const NEEDS_ADAPTER = "Installed · Needs its adapter";
const adapterLeft = (r: Pick<AgentRow, "adapted"> & { ready?: boolean }) => !!r.adapted && !r.ready; // (your yes to npx starts it too)

// How an agent is there, in a few words, and what says more on its hover (its command); problem: it can't start there
// yet, so its Set Up… shows
export function agentState(r: AgentRow, host: string | null, checking: boolean, failed = false): { text: string; tip: string; problem: boolean } {
  const there = thereOf(host);
  const tip = r.command || r.found || (r.runner?.allowed ? r.runner.shown : "");
  const signIn = r.signedIn === true ? "Signed in" : r.signedIn === false ? "Not signed in" : "";
  if (failed) return { text: `${host ? hostLabel(host) : "This computer"} didn't answer the last check`, tip, problem: false };
  if (r.command) return { text: [signIn, "starts with your own command"].filter(Boolean).join(" · "), tip, problem: false };
  if (r.found && r.ask) return { text: "Waits for your OK before its first start", tip, problem: true };
  if (r.found) return { text: signIn || `Installed ${there}`, tip, problem: false };
  if (r.runner?.allowed && r.runner.found) return { text: [signIn, `runs with ${r.runner.kind}`].filter(Boolean).join(" · ").replace(/^r/, "R"), tip, problem: false };
  if (checking) return { text: CHECKING, tip, problem: false };
  if (r.runner?.allowed) return { text: `Runs with ${r.runner.kind}, which isn't found ${there}`, tip, problem: true };
  return { text: r.adapted ? NEEDS_ADAPTER : `Not installed ${there}`, tip: r.adapted ?? tip, problem: true };
}

// How much of its plan is used, on its card: "524 of 1,500 AI credits used · resets Thu 1 Jan"
export function usageLine(u: AgentUsage): string {
  const w = u.window;
  return limitUsed(w) + (!w.reset && w.resetsAt ? ` · resets ${dayText(new Date(w.resetsAt))}` : "");
}

export type AgentButtonId = "setUp" | "signIn" | "signOut" | "noRunner" | "command" | "remove";
export interface AgentButton { id: AgentButtonId; label: string; enabled: boolean; tip: string }

// An agent's buttons, always in the same order: Set Up… where it can't start there yet (the Add Agent window, on it);
// Sign In… where it can start and doesn't say it's signed in, Sign Out… where it does and offers that; Don't Run with
// npx once your yes is given; Command… on this computer; Remove. All off while an act runs
export function agentButtons(r: AgentRow, host: string | null, busy: boolean, checking = false): AgentButton[] {
  const on = !busy;
  const there = thereOf(host);
  const out: AgentButton[] = [];
  if (agentState(r, host, checking).problem) out.push({ id: "setUp", label: "Set Up…", enabled: on, tip: `What's left to do before it can start ${there}.` });
  else if (r.ready && r.signedIn !== true) out.push({ id: "signIn", label: "Sign In…", enabled: on, tip: "Shows the agent's ways to sign in." });
  else if (r.ready && r.signOut) out.push({ id: "signOut", label: "Sign Out…", enabled: on, tip: `Asks first, then the agent deletes its own login ${there}.` });
  if (missing(r) && r.runner?.allowed) out.push({ id: "noRunner", label: `Don't Run with ${r.runner.kind}`, enabled: on, tip: `New Chat stops starting it with ${r.runner.kind}.` });
  if (host === null) out.push({ id: "command", label: "Command…", enabled: on, tip: "Starts it with a command of your own on this computer." });
  out.push({ id: "remove", label: "Remove", enabled: on, tip: "Takes it off this list and off New Chat, on every machine. The agent itself stays installed." });
  return out;
}

// What a button asks, for the machine shown (host)
export function buttonAsk(id: Exclude<AgentButtonId, "command" | "setUp">, r: AgentRow, host: string | null): AgentsAsk {
  const acts = { remove: "remove", signIn: "signIn", signOut: "signOut", noRunner: "revoke" } as const;
  return { type: "agentsPage", act: acts[id], host, agent: r.id };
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

// ---------------------------------------------------------------- Add Agent…

export const SEARCH_AGENTS = "Search all agents";
export const FEATURED_AGENTS = "Featured";
export const MORE_AGENTS = "More agents";
export const NO_AGENT_FOUND = "No agent matches";

// An agent as the window lists it: the registry's, or Claude Code (claudeRow); again: what it says once it's added,
// where there's more of it to add; words: what else a search finds it by
export type AddRow = Pick<AgentRow, "id" | "name" | "description" | "featured" | "added" | "found" | "ask" | "signedIn" | "adapted"> & { ready?: boolean; again?: string; words?: string };

// Claude Code as one of them, from what its accounts there say: added with an account, installed with its command alone
export function claudeRow(t: AccountsTold | undefined): AddRow {
  return {
    id: CLAUDE, name: CLAUDE_NAME, description: "Anthropic's coding agent", featured: true, added: !!t?.accounts?.length, found: t?.accounts && t.canCheck ? "claude" : "", ask: false, signedIn: null,
    again: "Added · Add another account", words: "claude account sign in",
  };
}

// The window's agents for what's typed in its search box: those named so first, then those it's about; nothing typed,
// the ones installed there and not added yet (or added, with their adapter still to install), the featured ones, then the
// rest. The window has a model server after the featured ones, found by its words too
export function addRows(rows: readonly AddRow[], query: string): { installed: AddRow[]; first: AddRow[]; more: AddRow[] } {
  const words = wordsOf(query);
  const named = (r: AddRow) => (words.length ? found(`${r.name} ${r.id}`, words) : r.featured);
  const hit = [...byName(rows.filter((r) => r.featured)), ...rows.filter((r) => !r.featured)].filter((r) => found(`${r.name} ${r.id} ${r.description} ${r.words ?? ""}`, words));
  const there = (r: AddRow) => !words.length && !!(r.found || r.adapted) && (!r.added || adapterLeft(r));
  const rest = hit.filter((r) => !there(r));
  return { installed: byName(hit.filter(there)), first: rest.filter(named), more: rest.filter((r) => !named(r)) };
}
export const installedOn = (host: string | null): string => `Installed ${thereOf(host)}`;
export function addDetail(r: AddRow): string {
  if (r.added) return r.again ?? (adapterLeft(r) ? "Added · Needs its adapter" : "Added");
  if (!r.found) return adapterLeft(r) ? NEEDS_ADAPTER : r.adapted ? "Installed" : r.description;
  return r.ask ? `Found at ${r.found}` : r.signedIn ? "Installed · Signed in" : "Installed";
}
export const ADD_SERVER = { label: "Model Server…", detail: "Your own address and key" };
export const addOther = (o: { label: string; detail: string }, query: string): boolean => found(`${o.label} ${o.detail}`, wordsOf(query));

// Where an agent is on its way there: to install (or to run with npx), to allow (a command that may be another
// program), to sign in, ready; on: you went on without signing in here (some sign in on their own, in a terminal)
export type AddStep = "install" | "allow" | "signIn" | "ready";
export const STEPS: readonly string[] = ["Install", "Sign in", "Ready"];
export function stepOf(r: AgentRow, on: boolean): AddStep {
  if (r.ask && !r.command) return "allow";
  if (!r.ready) return "install";
  return r.signedIn === true || on ? "ready" : "signIn";
}
export const stepAt = (s: AddStep): number => (s === "ready" ? 2 : s === "signIn" ? 1 : 0);

// A step's words: what's so there, its maker's install command under it, and what Run with npx would start
export function stepWords(r: AgentRow, host: string | null, step: AddStep): { text: string; command: string; note: string } {
  const there = thereOf(host);
  switch (step) {
    case "install": {
      const runner = r.runner?.allowed && !r.runner.found ? ` It's set to run with ${r.runner.kind}, which isn't found there.` : "";
      const text = r.adapted ? `${r.name} is installed ${there}. Talpy Den talks to it through its adapter, which isn't there yet.` : `${r.name} isn't installed ${there}.`;
      return { text: text + runner, command: r.installShown ?? "", note: canRun(r) ? runNote(r.name, r.version, r.runner!.kind) : "" };
    }
    case "allow": {
      const q = commandQuestion(r.name, r.name, r.found, host ? there : "", r.askWhy ?? "");
      return { text: q.text, command: "", note: q.detail };
    }
    case "signIn":
      return r.signedIn === false ? { text: `${r.name} isn't signed in ${there}.`, command: "", note: "" }
        : { text: `${r.name} is installed ${there}.`, command: "", note: "Sign in to it here. If you've signed in to it in a terminal already, continue." };
    case "ready":
      return { text: `${r.name} is ready ${there}. New Chat lists it now.`, command: "", note: "" };
  }
}

// A step's buttons (main: the one Enter presses; newChat, done: the window's own)
export type AddAct = "install" | "installPage" | "allow" | "trust" | "signIn" | "refresh" | "continue" | "newChat" | "done";
export function stepButtons(r: AgentRow, step: AddStep, checking: boolean): { act: AddAct; label: string; tip?: string; main?: true; off?: boolean }[] {
  switch (step) {
    case "install":
      return [
        ...(r.install === "command" ? [{ act: "install" as const, label: "Install…", main: true as const, tip: "Opens a terminal with this command, which runs when you press Enter." }]
          : r.install === "page" ? [{ act: "installPage" as const, label: "Install Page", main: true as const, tip: "Opens its install page in the browser." }] : []),
        ...(canRun(r) ? [{ act: "allow" as const, label: `Run with ${r.runner!.kind}`, tip: r.runner!.shown, ...(r.install ? {} : { main: true as const }) }] : []),
        { act: "refresh", label: checking ? CHECKING : "Check Again", off: checking },
      ];
    case "allow":
      return [{ act: "trust", label: "Allow", main: true }];
    case "signIn":
      return [{ act: "signIn", label: "Sign In…", main: true }, { act: "continue", label: "Continue" }];
    case "ready":
      return [{ act: "newChat", label: "New Chat", main: true }, { act: "done", label: "Done" }];
  }
}
export const INSTALL_OPENED = "A terminal opened with the command. Press Enter there to run it, then come back here.";

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);
const found = (text: string, words: readonly string[]) => words.every((w) => text.toLowerCase().includes(w));

// Whether a search finds the section (each word somewhere in its title or what it's about)
const ABOUT = "agents: coding agents on this computer or a host, add agent, remove, new chat starts with, default agent, model, effort, mode, starred, " +
  "sign in, sign out, log in, log out, login, install, run with npx, npx, uvx, install page, command, claude code, claude accounts, add account, make default, hide, show, " +
  "claude-name command, gemini, codex, opencode, goose, copilot, qwen, mistral, kimi, model servers, openai, key, keyring, ollama, lm studio, llama.cpp, " +
  "local models, refresh models, delete keys";
export const agentsMatch = (query: string): boolean => found(ABOUT, wordsOf(query));

// ---------------------------------------------------------------- model servers

export const SERVERS_TITLE = "Model servers";
export const SERVER_NOTE = "An OpenAI-compatible server of your own, online or on this computer. Its chats run through OpenCode. Its key is kept in your " +
  "desktop keyring, never in the settings file.";
export const DELETE_KEYS = { text: "Delete Keys…", tip: "Asks first, then deletes these keys from the desktop keyring." };

// Under your servers: keys in the keyring of servers no longer listed (taken out of the settings file by hand)
export function orphanNote(n: number): string {
  if (!n) return "";
  return n === 1 ? "1 key in the desktop keyring belongs to a model server that's no longer listed."
    : `${n} keys in the desktop keyring belong to model servers that are no longer listed.`;
}

// OpenCode, which your model servers' chats run through, on the machine shown
export const OPENCODE_TITLE = "OpenCode";
const BEFORE = OPENCODE_BEFORE.replace(/\.0$/, ""); // ("3.0")
export const OPENCODE_NOTE = `Your model servers' chats run through OpenCode: your own where it's installed and version ${OPENCODE_FLOOR} or later (before ` +
  `${BEFORE}), otherwise the copy Talpy Den installs.`;
export const INSTALL_OPENCODE = { text: "Install Talpy Den's Copy…",
  tip: "Asks first, then this computer downloads OpenCode from its release on GitHub, checks it against its checksum and puts it on the machine shown. Only your model servers' chats use it." };
export const UPDATE_OPENCODE = { text: "Update Talpy Den's Copy…",
  tip: "Asks first, then this computer downloads the OpenCode this Talpy Den installs, checks it against its checksum and puts it in place of the older copy on the machine shown." };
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

/** Whether Install Talpy Den's Copy… is offered there: no copy of Talpy Den's, and no OpenCode of yours, or one a chat's start
 * found can't run your model servers' chats */
export function canInstallOpenCode(o: OpenCodeThere | undefined): boolean {
  return !!o && !o.copy && (!o.own || o.checked?.usable === false);
}

/** Whether Update Talpy Den's Copy… is offered there: the copy there is older than the one Talpy Den installs now, and
 * your model servers' chats run through it */
export function canUpdateOpenCode(o: OpenCodeThere | undefined): boolean {
  return !!o?.copy && !!o.update && (!o.own || o.checked?.usable === false);
}
export const NO_KEYRING = "The desktop keyring can't be reached, so a key can't be kept. It takes a session bus and secret-tool (the package libsecret-tools on " +
  "Ubuntu and Debian, libsecret on Fedora). Servers that need no key work without it.";
export const KEY_PLACEHOLDER = "API key (optional)";
export const KEY_KEEP = "Leave empty to keep the current key";

// A server's lines: how many models it lists; its key as the keyring said (never the key) and how many are starred; why
// its models can't be listed, or how many more it lists that aren't offered (their names have { or }, which OpenCode
// would read as a placeholder)
export function serverLines(s: ServerRow, checking: boolean): { about: string; state: string; note: string; problem: string } {
  const n = s.models?.length ?? 0;
  const left = s.left ?? 0;
  const starred = s.starred?.length ?? 0;
  const key = s.local || !s.key ? "" : s.key === "stored" ? "key saved" : "";
  return {
    about: s.models ? `${n} ${n === 1 ? "model" : "models"}` : checking ? CHECKING : "",
    state: [s.local ? "" : "Your model server", key, starred ? `${starred} starred ${starred === 1 ? "model" : "models"}` : ""].filter(Boolean).join(" · "),
    note: [s.local || !s.key || s.key === "stored" ? "" : s.key, left ? `${left} more ${left === 1 ? "isn't offered because its name contains" : "aren't offered because their names contain"} { or }.` : ""].filter(Boolean).join(" "),
    problem: s.models ? "" : s.problem,
  };
}

// Under your servers: entries of the setting that aren't servers, kept as they are
export function keptNote(kept: number): string {
  if (!kept) return "";
  return kept === 1 ? "1 entry in talpyDen.modelServers isn't a model server. It's kept as it is."
    : `${kept} entries in talpyDen.modelServers aren't model servers. They're kept as they are.`;
}

// The local servers, by their names, in their fields' order
export const LOCAL_NAMES: Readonly<Record<keyof LocalAddresses, string>> = { ollama: "Ollama", lmstudio: "LM Studio", llamacpp: "llama.cpp" };

// The local servers' line: which answered at their addresses and which didn't (found: those that did), Checking… till
// one does, or that none did
export function localNote(found: readonly ServerRow[], checking: boolean): string {
  const all = Object.keys(LOCAL_NAMES) as (keyof LocalAddresses)[];
  const did = all.filter((k) => found.some((s) => s.local === k));
  if (!did.length) return checking ? CHECKING : "None answered at these addresses on this computer.";
  const named = (ks: (keyof LocalAddresses)[]) => ks.length > 1 ? `${ks.slice(0, -1).map((k) => LOCAL_NAMES[k]).join(", ")} and ${LOCAL_NAMES[ks.at(-1)!]}` : LOCAL_NAMES[ks[0]];
  const didnt = all.filter((k) => !did.includes(k));
  return `${named(did)} answered.${didnt.length ? ` ${named(didnt)} didn't.` : ""}`;
}
