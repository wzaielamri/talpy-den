// The app's New chat dialog: what the core offers it (NewChatForm, built by actions.ts from what its quick pick offers
// VS Code) and the one answer the page gives back (NewChatAnswer), which the core turns into the quick pick's own choice
// and starts as that one starts. The page (vscode/webview/components/NewChatDialog.tsx) only draws the choices; the
// words about what happens where come from the core. Pure: the page bundles it.

import { CLAUDE_CODE, isAcp, type AgentId } from "../agents";

// Where the chat opens: a Talpy Chat window, a terminal, VS Code's Claude Code chat tab
export type NewChatPlace = "talpy" | "terminal" | "panel";
export const NEW_CHAT_PLACES: readonly NewChatPlace[] = ["talpy", "terminal", "panel"];

// When a task starts: now (where it opens), or with no window, in the background: now, after the usage limit resets,
// or later, at a day and time asked next
export type NewChatWhen = "now" | "background" | "queue" | "schedule";
export const NEW_CHAT_WHENS: readonly NewChatWhen[] = ["now", "background", "queue", "schedule"];

// One of an account's folders: path on its machine, short as it shows (~/repos/app); talpy: why a chat there opens in a
// terminal instead of Talpy Chat ("" where Talpy Chat takes it); background: a task can start there with no window
// (Claude trusts it); note: what else it is ("the plan's")
export interface NewChatFolder { path: string; short: string; talpy: string; background: boolean; note?: string }

// A place an account's chat can open in, with what happens there: hint with no task, task with one
export interface NewChatPlaceOffer { place: NewChatPlace; hint: string; task: string }

export interface NewChatAccount {
  label: string; // "work · Team"
  where: string; // its machine: "" (this computer), "on lab", "in web on lab"
  machine: string; // the heading it's listed under: "This computer", "lab"
  // Its folders, the newest first and each once (the first is preselected); none: no folder known there yet
  folders: NewChatFolder[];
  // Home (~): this computer's home folder, or the host's (a chat there starts in it)
  home: NewChatFolder | null;
  // A folder not listed: chosen in the folder dialog (this computer's), or typed (a host's or a container's)
  other: "choose" | "type";
  homeDir: string; // that machine's home folder, for ~ ("" when it isn't known: a typed ~/… is refused)
  otherTalpy: string; // a folder chosen or typed there: why it opens in a terminal instead of Talpy Chat ("": it doesn't)
  otherBackground: boolean; // a task can start in the background in a folder chosen there (Claude's trust asked first)
  places: NewChatPlaceOffer[]; // where its chats can open, in this order
  off: string[]; // what isn't offered there and why ("Talpy Chat: lab hasn't answered its last check")
  blocked: string; // why no chat can start there ("": one can)
  needsTask: string; // why only a task can start one there ("": a chat can start without one)
  limit: string; // "in 1h 5m, at 14:00": when its usage limit resets ("": it isn't at one), for a task that waits
  later: boolean; // a task can start there at a time you pick
  // No claude command there: what it brings and how to get it, a tooltip only: on off's last line (which says there's
  // no terminal) and on a Start that can't go for it (blocked)
  cliHint?: string;
  // Not installed there: its ways in, shown in place of what happens where it opens (blocked still keeps Start back)
  setup?: NewChatSetup;
}

// An agent (or Claude Code) that isn't installed on the machine picked, and its ways in, as the dialog shows them
// under Open in: text, a plain line ("Gemini CLI isn't installed on this computer."); Install… (install "command": a
// terminal there with its maker's install command, which runs when you press Enter) or Install Page ("page": its
// maker's page), else neither; Run with npx or uvx (runner: your yes to its package launch, that runner found there),
// runNote saying what that starts; Check Again (checking: it runs now; looked: where the last one looked, having found
// nothing)
export interface NewChatSetup {
  text: string;
  install: "command" | "page" | null;
  runner?: "npx" | "uvx";
  runNote?: string;
  checking?: boolean;
  looked?: string;
}
export type NewChatSetupAct = "install" | "page" | "runner" | "check";

/** What Run with npx (or uvx) would start, as New chat and the Agents page say it before it's chosen: "Run with npx
 * starts Gemini CLI 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is
 * installed." */
export function runNote(name: string, version: string, kind: string): string {
  const runner = kind === "uvx" ? "uvx" : "npx";
  return `Run with ${runner} starts ${name}${version ? ` ${version}` : ""} from ${runner === "uvx" ? "PyPI" : "the npm registry"} when a chat starts. ` +
    `${runner} keeps a copy in its cache; nothing else is installed.`;
}
// The page's ask of a way in (dialogSetup): the entry's (agent: its place in agents; Claude's, 0, on account: its place
// in accounts, -1 with none), act; auto: Check Again as the window got the focus back (once per focus)
export interface NewChatSetupAsk { agent: number; account: number; act: NewChatSetupAct; auto?: boolean }

// Who a new chat is with (the dialog's Agent): Claude (on its accounts, NewChatForm.accounts), or another coding agent
// (one you added, else one found), once per machine ("" this computer, else its SSH host or container): ready to
// start there, or not and why ("Not installed on lab", "Checking lab…"); signIn: it asks you to sign in there first
// (why: SIGN_IN_FIRST, its Sign In… offered). account: that machine as the dialog's account list offers it for the
// agent (in its place: the machine's folders, Talpy Chat alone, now alone; blocked: why it isn't ready); Claude's has
// none
export interface NewChatAgent {
  agent: AgentId;
  choice?: string; // its own place in the Agent menu, where it shares its agent with others (a model server's, Goose with a model): none, its agent's
  name: string;
  icon: string | null; // its icon's data URL (drawn only as an <img>); null: none (Claude's)
  machine: string;
  ready: boolean;
  signIn: boolean;
  why: string;
  command?: string; // the command it starts with there, to show (its found path, else the line it runs: escaped, one line)
  account?: NewChatAccount;
  setup?: NewChatSetup; // (Claude's, with no account: claude isn't installed on this computer)
}

/** The Agent menu's choice an entry is under: its own (choice), else its agent's */
export function choiceOf(e: Pick<NewChatAgent, "agent" | "choice">): string {
  return e.choice ?? e.agent;
}

// An agent's why when it asks you to sign in first (only words: signIn says it)
export const SIGN_IN_FIRST = "Sign in first";

// An agent that can be picked: ready, or asking you to sign in first (its Sign In… there)
export const startable = (e: { ready: boolean; signIn: boolean }): boolean => e.ready || e.signIn;
// One the Agent menu lets you pick: startable, or not installed there with its ways in
export const pickable = (e: Pick<NewChatAgent, "ready" | "signIn" | "account" | "setup">): boolean => startable(e) || !!(e.account ?? e).setup;

// No Claude account to start a chat on: Claude's why among the agents, and New Chat…'s words when nothing can start
export const NO_CLAUDE = "No Claude Code account found yet";
// (another coding agent's: no agents' host in this window; a chat of one where Talpy Chat isn't)
export const AGENTS_GONE = "Coding agents aren't available here.";
export const TALPY_CHAT_ONLY = "This chat opens only in Talpy Chat, which isn't available in this window.";
export const NO_ACCOUNT = `${NO_CLAUDE}: run \`claude\` once in a terminal.`;

// Claude's place among the agents: first, ready while it has an account (why not: NO_CLAUDE)
export function claudeAgent(why = "", setup?: NewChatSetup): NewChatAgent {
  return { agent: CLAUDE_CODE.id, name: CLAUDE_CODE.name, icon: null, machine: "", ready: !why, signIn: false, why, ...(setup ? { setup } : {}) };
}

// A choice of the model, effort or permission mode: its value (claude's; "": Claude's own default), its words, and
// what it means
export interface NewChatChoice { value: string; label: string; detail?: string }

export interface NewChatForm {
  title: string; // "New chat", or "Carry out “Fix the parser”"
  plan: boolean; // a plan it carries out: its first message is the plan's (so a task is there already)
  task: string; // the task to start with as the box opens (the one left unsent last time)
  taskHint: string; // the box's placeholder
  accounts: NewChatAccount[];
  account: number; // the one it opens on
  agents: NewChatAgent[]; // Claude first, then each other agent offered on each machine (none: Claude alone)
  agent?: number; // the agent and machine it opens on, of agents (none: Claude, on account)
  over?: boolean; // nothing can start (no Claude account, no agent anywhere), every machine answered: the page closes as Cancel does
  checking?: string; // no Claude account and no agent that can start yet: the machines still checked for one, a sentence (under Start)
  fixed: boolean; // the account can't change (a plan's: Claude's)
  place: NewChatPlace; // where it opens, as last time
  model: string; effort: string; mode: string; // new chats' defaults (the newChatModel, newChatEffort and newChatMode settings)
  models: NewChatChoice[]; efforts: NewChatChoice[]; modes: NewChatChoice[];
}

// The folder picked: one of the account's (index), Home (~), one chosen in the folder dialog (its path), or typed (as
// typed); none: no folder yet
export type NewChatFolderAnswer =
  | { kind: "listed"; index: number } | { kind: "home" } | { kind: "chosen"; path: string } | { kind: "typed"; text: string } | { kind: "none" };

// The page's answer. go: Start (false: cancelled, task kept for next time); agent: another coding agent's chat (none:
// Claude's), account then its entry in agents (the machine it's on), in Talpy Chat, now; signIn: that agent's Sign In…
// where it asks for one (go false: nothing starts, the task kept)
export interface NewChatAnswer {
  go: boolean;
  account: number;
  agent?: AgentId;
  signIn?: boolean;
  task: string;
  folder: NewChatFolderAnswer;
  place: NewChatPlace;
  when: NewChatWhen;
  model: string; effort: string; mode: string;
}

const MAX_TEXT = 100_000;

// A typed folder as its machine names it: a full path, or one in its home folder (~/project, home: the machine's);
// null for any other (folders.ts typedFolder, the same rule)
export function typedPath(typed: string, home: string): string | null {
  const t = typed.trim();
  if (t.startsWith("/")) return t;
  if (home && (t === "~" || t.startsWith("~/"))) return home.replace(/\/+$/, "") + t.slice(1);
  return null;
}

// A path as its machine's home folder names it: ~/repos/x
export function tildePath(path: string, home: string): string {
  return home && (path === home || path.startsWith(home.replace(/\/+$/, "") + "/")) ? "~" + path.slice(home.replace(/\/+$/, "").length) : path;
}

const isText = (v: unknown, max = MAX_TEXT): v is string => typeof v === "string" && v.length <= max;

// The page's answer as the core takes it: every part checked against what the form offered, else null (a page that
// says something else is ignored, and the chat doesn't start). An agent's: one of its entries, that agent's, where it's
// ready (Sign In…: where it asks for one), in Talpy Chat, now
export function answerOf(raw: unknown, form: NewChatForm): NewChatAnswer | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.go !== "boolean" || !isText(a.task)) return null;
  const index = typeof a.account === "number" && Number.isInteger(a.account) ? a.account : -1;
  let account: NewChatAccount | undefined;
  if (a.agent !== undefined) {
    const e = form.agents[index];
    if (!e?.account || !isAcp(e.agent) || e.agent !== a.agent || form.fixed) return null;
    if (a.signIn !== undefined && (a.signIn !== true || a.go || e.ready || !e.signIn)) return null;
    if ((a.go && !e.ready) || a.place !== "talpy" || a.when !== "now") return null;
    account = e.account;
  } else {
    if (a.signIn !== undefined) return null;
    account = form.accounts[index];
    if (!account || (form.fixed && a.account !== form.account)) return null;
  }
  if (!NEW_CHAT_PLACES.includes(a.place as NewChatPlace) || !NEW_CHAT_WHENS.includes(a.when as NewChatWhen)) return null;
  const choice = (list: NewChatChoice[], v: unknown) => typeof v === "string" && list.some((c) => c.value === v);
  if (!choice(form.models, a.model) || !choice(form.efforts, a.effort) || !choice(form.modes, a.mode)) return null;
  const f = a.folder as Record<string, unknown> | null;
  let folder: NewChatFolderAnswer;
  if (!f || typeof f !== "object") return null;
  if (f.kind === "listed" && typeof f.index === "number" && Number.isInteger(f.index) && account.folders[f.index]) folder = { kind: "listed", index: f.index };
  else if (f.kind === "home" && account.home) folder = { kind: "home" };
  else if (f.kind === "chosen" && account.other === "choose" && isText(f.path, 4096) && f.path.startsWith("/")) folder = { kind: "chosen", path: f.path };
  else if (f.kind === "typed" && account.other === "type" && isText(f.text, 4096) && typedPath(f.text, account.homeDir)) folder = { kind: "typed", text: f.text };
  else if (f.kind === "none") folder = { kind: "none" };
  else return null;
  return {
    go: a.go, account: index, ...(a.agent !== undefined ? { agent: a.agent as AgentId } : {}), ...(a.signIn ? { signIn: true } : {}), task: a.task, folder,
    place: a.place as NewChatPlace, when: a.when as NewChatWhen, model: a.model as string, effort: a.effort as string, mode: a.mode as string,
  };
}

const SETUP_ACTS: readonly NewChatSetupAct[] = ["install", "page", "runner", "check"];

/** The ways in of a form's entry (agent: its place in agents; Claude's, 0, on account: its place in accounts, -1 with
 * none), as the page shows them; undefined: that entry has none */
export function setupAt(form: NewChatForm, agent: number, account: number): NewChatSetup | undefined {
  const e = form.agents[agent];
  if (!e) return undefined;
  if (agent > 0) return isAcp(e.agent) ? e.account?.setup : undefined;
  return account >= 0 ? form.accounts[account]?.setup : account === -1 && !form.accounts.length ? e.setup : undefined;
}

/** The page's ask of a way in, checked against the form told (null: one it didn't offer), with the ways it's for */
export function setupAskOf(raw: unknown, form: NewChatForm): (NewChatSetupAsk & { setup: NewChatSetup }) | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const int = (v: unknown) => typeof v === "number" && Number.isInteger(v);
  if (!int(a.agent) || !int(a.account) || !SETUP_ACTS.includes(a.act as NewChatSetupAct)) return null;
  if (a.auto !== undefined && (a.auto !== true || a.act !== "check")) return null;
  const agent = a.agent as number;
  const account = agent > 0 ? -1 : (a.account as number);
  if (agent > 0 && form.fixed) return null; // (a plan's: its account's alone, Claude's)
  const setup = setupAt(form, agent, account);
  if (!setup) return null;
  const act = a.act as NewChatSetupAct;
  const offered = act === "check" || (act === "install" && setup.install === "command") || (act === "page" && setup.install === "page")
    || (act === "runner" && !!setup.runner);
  return offered ? { agent, account, act, ...(a.auto ? { auto: true } : {}), setup } : null;
}

// The task in a page's answer, as typed (kept for next time also when the answer isn't one the form offered: a Cancel
// with no account to start on); null: none
export function typedTask(raw: unknown): string | null {
  const task = raw && typeof raw === "object" ? (raw as Record<string, unknown>).task : undefined;
  return isText(task) ? task : null;
}

// The other agent's entry an answer would start that can't start now (it was ready when it was picked; a newer form
// says why not), else null
export function notReadyNow(raw: unknown, form: NewChatForm): NewChatAgent | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const e = typeof a.account === "number" ? form.agents[a.account] : undefined;
  return a.go === true && e?.account && isAcp(e.agent) && e.agent === a.agent && !e.ready ? e : null;
}

// The path of the folder picked on an account (its own, Home, one chosen where folders are chosen, one typed where
// they're typed: a full path, or in its home folder), as typedPath has it; null: none, or not one it takes
export function folderPath(account: NewChatAccount, f: NewChatFolderAnswer): string | null {
  switch (f.kind) {
    case "listed":
      return account.folders[f.index]?.path || null;
    case "home":
      return account.home?.path || null;
    case "chosen":
      return account.other === "choose" && f.path.startsWith("/") ? f.path : null;
    case "typed":
      return account.other === "type" ? typedPath(f.text, account.homeDir) : null;
    default:
      return null;
  }
}

// The question before an agent starts with a command found that may be another program, as New chat asks it and
// Settings → Agents' Allow… does: name, the agent; program, what the command must be (OpenCode, for a model server's);
// command, as shown; where, its machine's words ("" here); why, what makes it ask (askWhy)
export function commandQuestion(name: string, program: string, command: string, where: string, why: string): { text: string; detail: string } {
  return {
    text: `Start ${name} with ${command}${where ? ` ${where}` : ""}?`,
    detail: `${why} Start it only if it's ${program}. Talpy Den doesn't ask again for this command.`,
  };
}

// Who a new chat's task is asked of: the agent's name; a model server's, the server's own, without the "(OpenCode)" its
// entry has in lists (acp/opencode.ts serverAgentName)
export function taskWho(agent: string, name: string): string {
  return agent.startsWith("acp:server-") ? name.replace(/ \(OpenCode\)$/, "") : name;
}
