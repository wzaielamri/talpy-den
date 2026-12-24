// The New Chat dialog, the app's and VS Code's: what the core offers it (NewChatForm, built by actions.ts and agents/newChat.ts) and the one
// answer the page gives back (NewChatAnswer), which the core starts. One list of agents for every machine, by name: every
// agent you added, each Claude account an entry of its own among them, then your model servers, each only where a chat with it can start now (it's
// installed there and signed in); Add Agent… gets another one ready. The page (vscode/webview/components/
// NewChatDialog.tsx) only draws the choices; the words about what happens where come from the core. Pure: the page
// bundles it.

import { agentKeyOf, CLAUDE_CODE, isAcp, type AgentId } from "../agents";
import { type AgentOptions, asksNothing, listOf, OPTION_KINDS, type StartsWith } from "./agentOptions";

// Where the chat opens: Talpy Chat, a terminal, Claude Code's chat tab in VS Code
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

// A place an account's chat can open in, with what happens there: hint with no task, task with one; folder: it always
// opens in this one, whichever is picked (its name; "": none, a window with no folder open): VS Code's own Claude Code
// chat tab, in the window's folder
export interface NewChatPlaceOffer { place: NewChatPlace; hint: string; task: string; folder?: string }

// Where an entry's chats can start: its folders on its machine, and the places they open in
export interface NewChatAccount {
  // Its folders, the newest first and each once (the first is preselected); none: no folder known there yet
  folders: NewChatFolder[];
  // Home (~): this computer's home folder, or the host's (a chat there starts in it)
  home: NewChatFolder | null;
  opensHome?: true; // the folder it was asked for in is Home (never among folders): preselected
  // A folder not listed: chosen in the folder dialog (this computer's, or the host's a VS Code window is connected to), or
  // typed (another host's or a container's)
  other: "choose" | "type";
  homeDir: string; // that machine's home folder, for ~ ("" when it isn't known: a typed ~/… is refused)
  otherTalpy: string; // a folder chosen or typed there: why it opens in a terminal instead of Talpy Chat ("": it doesn't)
  otherBackground: boolean; // a task can start in the background in a folder chosen there (Claude's trust asked first)
  places: NewChatPlaceOffer[]; // where its chats can open, in this order
  off: string[]; // what isn't offered there and why ("Talpy Chat: lab hasn't answered its last check")
  needsTask: string; // why only a task can start one there ("": a chat can start without one)
  limit: string; // "in 1h 5m, at 14:00": when its usage limit resets ("": it isn't at one), for a task that waits
  later: boolean; // a task can start there at a time you pick
}

/** What Run with npx (or uvx) would start, as Add Agent… says it before it's chosen: "Run with npx starts Gemini CLI
 * 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed." */
export function runNote(name: string, version: string, kind: string): string {
  const runner = kind === "uvx" ? "uvx" : "npx";
  return `Run with ${runner} starts ${name}${version ? ` ${version}` : ""} from ${runner === "uvx" ? "PyPI" : "the npm registry"} when a chat starts. ` +
    `${runner} keeps a copy in its cache; nothing else is installed.`;
}
// One agent on one machine, ready to start a chat there: a Claude account ("Claude (work)"; "Claude" with one account
// in all), or another agent you added. id: its name for the answer, the same as the form is told again; isDefault: the
// one New Chat starts with on its machine; defaultAccount: a Claude account, the default one of its machine (whichever
// agent New Chat starts with); command: the command it starts with there, to show (escaped, one line); problem:
// why it can't start there now, in a sentence (one listed all the same: it's asked for, or could start before); pending:
// not yet, its machine is still looked at
export interface NewChatEntry {
  id: string;
  agent: AgentId;
  name: string;
  machine: string; // "" this computer, else its SSH host or container
  isDefault: boolean;
  defaultAccount?: true;
  command?: string;
  problem?: string;
  pending?: true;
  account: NewChatAccount;
  options: AgentOptions; // the models, efforts and modes it offers there (none known yet: empty)
  starts: StartsWith; // what its new chats start with
  starred: string[]; // its starred models
  recent?: string[]; // the models its chats used last, newest first
}

// What New Chat opens on where no default agent is set, as Default Agent… and the Agents page name it
export const LAST_USED_AGENT = "Last used";

// Agents in the order they're listed in everywhere: by name, Claude among them
export const byName = <T extends { name: string }>(agents: readonly T[]): T[] => [...agents].sort((a, b) => a.name.localeCompare(b.name, "en"));

export const entryId = (machine: string, what: string): string => `${machine}\t${what}`;

// A machine's entries as they're listed: the one New Chat starts with first (the default agent; else, last: the ones used
// last, newest first, the last of them here), then by name, Claude's accounts side by side, the default one first, then
// your model servers
type Listed = Pick<NewChatEntry, "id" | "agent" | "name" | "isDefault" | "defaultAccount">;
export function listed<T extends Listed>(entries: readonly T[], last: readonly string[] = []): T[] {
  const top = entries.find((e) => e.isDefault)?.id ?? last.find((id) => entries.some((e) => e.id === id));
  const rank = (e: T) => (e.id === top ? 0 : e.agent.startsWith("acp:server-") ? 2 : 1);
  const own = (e: T) => (e.agent === CLAUDE_CODE.id ? CLAUDE_CODE.name : e.name);
  return [...entries].sort((a, b) => rank(a) - rank(b) || own(a).localeCompare(own(b), "en") || Number(!!b.defaultAccount) - Number(!!a.defaultAccount));
}

// Which of those that can start, as listed, New Chat opens on: the default agent; where that one can't start (or it's the
// one used last, and there's none yet), the agent added last (added: its settings' key), else the first
type Startable = Pick<NewChatEntry, "id" | "agent" | "machine" | "isDefault">;
export function defaultOf<T extends Startable>(ready: readonly T[], added = ""): T | undefined {
  return ready.find((e) => e.isDefault) ?? ready.find((e) => agentKeyOf(e.agent) === added) ?? ready[0];
}

// So on a machine (none asked for: this computer, or another where nothing here can start); not: the entry left out while
// another there can start (the chat's own, for Continue With…)
export function opensOnOf<T extends Startable>(ready: readonly T[], machine?: string, not?: string, added?: string): T | undefined {
  const there = ready.filter((e) => e.machine === (machine ?? ""));
  return defaultOf(there.filter((e) => e.id !== not), added) ?? there[0] ?? (machine === undefined ? defaultOf(ready, added) : undefined);
}

// Those used last (their ids, newest first) that can start, on machine (none asked for: any), but not the one left out
export const usedLast = <T extends Startable>(ready: readonly T[], last: readonly string[] = [], machine?: string, not?: string): T[] =>
  last.flatMap((id) => ready.find((e) => e.id === id && id !== not && (machine === undefined || e.machine === machine)) ?? []);

// A machine's entries, the one New Chat opens on there first, the others as listed
export function opensFirst<T extends Listed & Startable>(entries: readonly T[], machine: string, last?: readonly string[], added?: string): T[] {
  const all = listed(entries, last);
  const first = usedLast(all, last, machine)[0] ?? opensOnOf(all, machine, undefined, added);
  return first ? [first, ...all.filter((e) => e !== first)] : all;
}

// A machine of the dialog's Machine menu; note: why nothing (more) is listed there yet ("Checking…", "Didn't answer");
// needs: which agents you added are there without their adapters, so they aren't listed
export interface NewChatMachine { id: string; label: string; note: string; needs?: string }

// (no agents' host in this window; a chat of an agent where Talpy Chat isn't)
export const AGENTS_GONE = "Coding agents aren't available here.";
export const TALPY_CHAT_ONLY = "This chat opens only in Talpy Chat, which isn't available in this window.";

export interface NewChatForm {
  title: string; // "New Chat", or "Carry out “Fix the parser”"
  plan: boolean; // a plan it carries out: its first message is the plan's (so a task is there already)
  task: string; // the task to start with as the box opens (the one left unsent last time)
  machines: NewChatMachine[]; // this computer first
  entries: NewChatEntry[]; // by machine, in their order, each machine's as listed
  entry: string; // the entry it opens on ("": none can start yet, or the one asked for isn't known yet)
  machine: string; // the machine it opens on
  fixed: boolean; // the agent can't change (a plan's: its Claude account's)
  place: NewChatPlace; // where it opens, as last time
}

// The folder picked: one of the account's (its path), Home (~), one chosen in the folder dialog (its path), or typed (as
// typed); none: no folder yet
export type NewChatFolderAnswer =
  | { kind: "listed"; path: string } | { kind: "home" } | { kind: "chosen"; path: string } | { kind: "typed"; text: string } | { kind: "none" };

// A folder chosen in the folder dialog while the New Chat dialog is open, and the machine it's on (NewChatEntry.machine)
export interface NewChatChosen { machine: string; path: string }

// The page's answer. go: Start (false: cancelled, task kept for next time); add: Add Agent… on machine (go false);
// entry: the entry it starts on. Another agent's chat opens in Talpy Chat, now
export interface NewChatAnswer {
  go: boolean;
  add?: true;
  machine: string;
  entry: string;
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

// A folder an account doesn't list (any more), as one chosen or typed there
export const otherFolder = (account: NewChatAccount, path: string): NewChatFolderAnswer =>
  account.other === "choose" ? { kind: "chosen", path } : { kind: "typed", text: path };

const isText = (v: unknown, max = MAX_TEXT): v is string => typeof v === "string" && v.length <= max;

// The page's answer as the core takes it: every part checked against what the form offered, else null (a page that says
// something else is ignored, and the chat doesn't start)
export function answerOf(raw: unknown, form: NewChatForm): NewChatAnswer | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.go !== "boolean" || !isText(a.task)) return null;
  const machine = typeof a.machine === "string" && form.machines.some((m) => m.id === a.machine) ? a.machine : null;
  if (machine === null || (a.add !== undefined && (a.add !== true || a.go))) return null;
  const entry = form.entries.find((e) => e.id === a.entry);
  const none: NewChatAnswer = { go: false, machine, entry: "", task: a.task, folder: { kind: "none" }, place: "talpy", when: "now", model: "", effort: "", mode: "", ...(a.add ? { add: true } : {}) };
  if (!entry) return a.go ? null : none;
  if (form.fixed && a.entry !== form.entry) return null;
  if (!NEW_CHAT_PLACES.includes(a.place as NewChatPlace) || !NEW_CHAT_WHENS.includes(a.when as NewChatWhen)) return null;
  if (isAcp(entry.agent) && (a.place !== "talpy" || a.when !== "now")) return null;
  // (one its list doesn't have: only the one it's set to start with, or its own default)
  const picked = {} as StartsWith;
  for (const kind of OPTION_KINDS) {
    const v = a[kind];
    if (typeof v !== "string" || (v !== "" && v !== entry.starts[kind] && !listOf(entry.options, kind).some((c) => c.value === v))) return null;
    picked[kind] = v;
  }
  const account = entry.account;
  const f = a.folder as Record<string, unknown> | null;
  let folder: NewChatFolderAnswer;
  if (!f || typeof f !== "object") return null;
  // (one the page's form listed and a newer one doesn't: as one chosen, or typed, there)
  if (f.kind === "listed" && isText(f.path, 4096) && f.path.startsWith("/")) folder = account.folders.some((x) => x.path === f.path) ? { kind: "listed", path: f.path } : otherFolder(account, f.path);
  else if (f.kind === "home" && account.home) folder = { kind: "home" };
  else if (f.kind === "chosen" && account.other === "choose" && isText(f.path, 4096) && f.path.startsWith("/")) folder = { kind: "chosen", path: f.path };
  else if (f.kind === "typed" && account.other === "type" && isText(f.text, 4096) && typedPath(f.text, account.homeDir)) folder = { kind: "typed", text: f.text };
  else if (f.kind === "none") folder = { kind: "none" };
  else return null;
  return { ...none, go: a.go, entry: entry.id, folder, place: a.place as NewChatPlace, when: a.when as NewChatWhen, ...picked };
}

// The answer that starts at once what a form opens on, as Start pressed with no task: in the folder it opens on, in Talpy
// Chat, else a terminal, with what that agent's chats start with. null: the dialog has to be seen first, since it can't
// start there (yet), or its mode asks nothing
export function answerAtOnce(form: NewChatForm): NewChatAnswer | null {
  const e = form.entries.find((x) => x.id === form.entry);
  if (!e || e.problem || e.account.needsTask || asksNothing(e.starts.mode, e.options.modes)) return null;
  const { places, opensHome, folders } = e.account;
  const place = (["talpy", "terminal"] as const).find((p) => places.some((x) => x.place === p));
  const folder: NewChatFolderAnswer | undefined = opensHome ? { kind: "home" } : folders[0] && { kind: "listed", path: folders[0].path };
  return place && folder ? answerOf({ go: true, machine: e.machine, entry: e.id, task: "", folder, place, when: "now", ...e.starts }, form) : null;
}

// A model starred in the dialog's model menu, or not any more (dialogStar), checked against the form told
export interface NewChatStar { entry: string; model: string; on: boolean }
export function starOf(raw: unknown, form: NewChatForm): { entry: NewChatEntry; model: string; on: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const entry = form.entries.find((e) => e.id === a.entry);
  if (!entry || typeof a.on !== "boolean" || typeof a.model !== "string" || !a.model) return null;
  return entry.options.models.some((c) => c.value === a.model) || entry.starred.includes(a.model) ? { entry, model: a.model, on: a.on } : null;
}

// The task in a page's answer, as typed (kept for next time also when the answer isn't one the form offered: a Cancel
// with no account to start on); null: none
export function typedTask(raw: unknown): string | null {
  const task = raw && typeof raw === "object" ? (raw as Record<string, unknown>).task : undefined;
  return isText(task) ? task : null;
}

// The path of the folder picked on an account (its own, Home, one chosen where folders are chosen, one typed where
// they're typed: a full path, or in its home folder), as typedPath has it; null: none, or not one it takes
export function folderPath(account: NewChatAccount, f: NewChatFolderAnswer): string | null {
  switch (f.kind) {
    case "listed":
      return account.folders.some((x) => x.path === f.path) ? f.path : null;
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

// The question before an agent starts with a command found that may be another program, as New Chat asks it and
// Add Agent… does: name, the agent; program, what the command must be (OpenCode, for a model server's);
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
