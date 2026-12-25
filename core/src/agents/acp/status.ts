// The coding agents' chats as the dashboard lists them: on each machine (this computer, an SSH host, a container), a
// group per agent that has a chat open there, a record of one Talpy Den started (records.ts), chats in its own list,
// or that you added (set true in talpyDen.agents: this computer's), with a row per open chat, in the shapes Claude Code's accounts
// and chats have (Group, Session): the rows, the needs-you count, the notifications, the pets and the tray take them
// as they are. The dashboard loads this only once a window used an agent, or a record or an added agent is there (it
// reads the agents' registry).
// - An agent's words in a row (a title, a reply's line, a step's title, an ask's line and choices) are one line of at
//   most ROW_CHARS, their unseen characters (UNSEEN_CHARS) left out; an ask's command and arguments keep their lines,
//   each with them written out (showLines), as a command to confirm is shown. A form's questions stay as forms.ts made them (its
//   words one line each, the same characters left out): your answers go back keyed by their words. Its last reply, which
//   the row unfolds to, keeps its lines, each such character written out (showUnseen).

import { homedir } from "node:os";
import { basename } from "node:path";
import { ACP_CAPABILITIES, isAcp, registryIdOf, type AcpAgentId } from "../../agents";
import { chatIdKey, hiddenIdOf, markIdOf, shortLine, showControls, showLines, showUnseen } from "../../shared/model";
import { cantDeleteText, STORES, storeOf, unofferedText } from "../../shared/oldChats";
import { linkLine, optionValueText, plainOf, planLines } from "../../shared/pane";
import type { ChangeSummary, ChatCost, Group, Peek, PermissionAsk, PlanAsk, RecentChat, Session, Status, TaskProgress } from "../../shared/types";
import { agentInfo, serverAgentNameIn } from "../info";
import { cut, modelOption } from "./chat";
import type { AcpAsk, AcpChatView } from "./host";
import { chatIdOf, chatKeyOf, profileDirOf, toolKey } from "./ids";
import { reviewedPaths } from "./items";
import { machineKey, machineOf } from "./machine";
import type { ChatRecord } from "./records";
import { FEATURED } from "./registry";

export const ROW_CHARS = 120; // of an agent's words in a row
const PROMPT_CHARS = 300; // of your last message and of the last reply, as the row unfolds to them (talpy_den.py's PEEK_…_CHARS)
const REPLY_CHARS = 1500;
const LABEL_CHARS = 40; // of an ask's choice, a button
const WHOLE_CHARS = 600; // of a longer one's words, beside its button (what an "always" lets through stands at their end)
const MODEL_CHARS = 60;
export const ARG_CHARS = 1200; // of one of an ask's arguments
const PLAN_START_CHARS = 4000; // of a plan an ask is about, as its row and its notification have it (its chat's page: whole, read.ts)
const CHANGES_LISTED = 12; // of the files a chat changed, by name (talpy_den.py's)
const RECENT_MAX = 10; // the recent chats a group lists when the dashboard doesn't say
export const LISTED_MAX = 50; // of an agent's own list of its chats, the newest its group's recent chats take
// (the longest tool use id an answer from a page carries: shared/pane.ts askShownOf's)
const TOOL_USE_CHARS = 200;

// An ask's choices in one wording for every agent, Claude's: a choice with no words of the agent's, or whose words
// say no more than its kind does (PLAIN: Allow, Yes, Reject…), says its kind's; one that says more (Allow for this
// session) keeps the agent's
type AskChoice = NonNullable<PermissionAsk["options"]>[number];
const CHOICE_WORDS: Record<AskChoice["kind"], string> = {
  allow_once: "Allow Once",
  allow_always: "Always Allow",
  reject_once: "Deny",
  reject_always: "Always Deny",
};
const PLAIN: Record<AskChoice["kind"], RegExp> = {
  allow_once: /^(allow|yes)?( ?(just )?(once|this time))?$/i,
  allow_always: /^(allow|yes|always( allow)?|(allow|yes),? always)?$/i,
  reject_once: /^(reject|deny|decline|no|don['’]t allow)?( ?(just )?(once|this time))?$/i,
  reject_always: /^(reject|deny|decline|no|always( (reject|deny|decline))?|(reject|deny|decline|no),? always|never( allow)?)?$/i,
};

/** An ask's choices as its row, its chat and its notification name them (two that would say the same keep the agent's
 * words) */
function choicesOf(ask: AcpAsk): AskChoice[] {
  const own = ask.options.map((o): AskChoice => {
    const label = ask.url && o.id === "open" ? "Open Link" : rowText(o.label, LABEL_CHARS);
    const long = o.label.length > LABEL_CHARS && label !== rowText(o.label, WHOLE_CHARS);
    return { id: o.id, label, kind: o.kind, ...(long ? { whole: shortLine(showControls(o.label), WHOLE_CHARS) } : {}) };
  });
  // (goose's words are the kinds' own names: allow_once)
  const said = own.map((o) => (PLAIN[o.kind].test(o.label.replace(/_/g, " ")) ? CHOICE_WORDS[o.kind] : o.label));
  return own.map((o, i) => ({ ...o, label: said.indexOf(said[i]) === said.lastIndexOf(said[i]) ? said[i] : o.label || said[i] }));
}

/** An agent's text as one line of at most max characters (model.ts shortLine) */
export function rowText(text: string | null | undefined, max = ROW_CHARS): string {
  return shortLine(text, max);
}

/** The first line of text with words, as rowText has it */
function firstLine(text: string): string {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    const line = rowText(text.slice(start, end));
    if (line) return line;
    start = end + 1;
  }
  return "";
}

/** The last line of text with words, as rowText has it */
function lastLine(text: string): string {
  let end = text.length;
  while (end > 0) {
    const start = text.lastIndexOf("\n", end - 1) + 1;
    const line = rowText(text.slice(start, end));
    if (line) return line;
    end = start - 1;
  }
  return "";
}

/** talpy_den.py's short_path: ~ for the home folder, "…/a/b" for a longer path (home: none on another machine) */
export function shortPath(path: string, home: string | null): string {
  if (!path) return "";
  let p = path;
  if (home && p === home) return "~";
  if (home && p.startsWith(home + "/")) p = "~/" + p.slice(home.length + 1);
  const parts = p.split("/");
  if (parts.length > 4) p = "…/" + parts.slice(-2).join("/");
  return rowText(p);
}

/** A changed file's name as a row or the Review tab shows it: relative to the chat's folder, else shortPath's
 * (talpy_den.py file_label) */
export function fileLabel(path: string, cwd: string, home: string | null): string {
  const dir = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return cwd && path.startsWith(dir) ? path.slice(dir.length) : shortPath(path, home);
}

export const homeOf = (machine: string): string | null => (machine ? null : homedir());

/** A chat's row: its state as Claude's rows have theirs, its words, numbers and ask. A turn is yours alone: working
 * once you sent a message (waiting, with what it asks, while it does); starting (opening, opening again: its history
 * replayed) is idle, as is idle, so an open is never a turn that finished; stopped (its process ended, its open failed)
 * is idle, failed, saying why (detail): a turn it broke off reads as failed, never as finished, and one that wasn't at
 * work raises nothing (the tracker sees idle stay idle). A turn you stopped (Stop, the app's Stop and Quit: it ended
 * cancelled) is idle, stopped, as a Claude chat that was stopped: the tracker says it was stopped, never finished; one
 * the agent answered with an error is idle, failed, as a Claude chat that failed, saying the agent's error (detail,
 * which its notification says too). Those hold till its next turn, or an ask of no turn (chat.ts ended). A turn that
 * ended with its ask open goes from waiting to idle: turnEnd says it ended (an ask of no turn answered does too, and is
 * none) */
export function sessionOf(c: AcpChatView, now: number): Session {
  const st = c.state;
  const info = agentInfo(c.agent);
  const machine = machineKey(c.machine);
  const ask = c.asks[0] ?? null;
  const state: Session["state"] = st.state === "working" ? "working" : st.state === "waiting" ? "waiting" : "idle";
  const stopped = st.state === "stopped";
  const asksYou = !!ask && (!!ask.questions || !!ask.url); // (an agent's form or link: a question, not a permission)
  return {
    key: c.key,
    profileDir: profileDirOf(c.agent),
    sessionId: c.chatId, // (the route-safe id: the agent's own is in the key)
    chatId: c.chatId,
    agent: c.agent,
    agentName: info.name,
    agentIcon: info.icon,
    pid: null,
    name: nameOf(c),
    cwd: st.cwd,
    cwdShort: shortPath(st.cwd, homeOf(machine)),
    profile: info.name,
    kind: "chat",
    entrypoint: "acp",
    state,
    reason: state === "waiting" ? (asksYou ? "question" : "permission") : stopped || st.ended === "error" ? "failed" : st.ended === "cancelled" ? "stopped" : "",
    waitingFor: state === "waiting" ? (asksYou ? "question" : "permission prompt") : "",
    detail: (stopped && rowText(st.stoppedWhy)) || (st.ended === "error" && errorOf(st)) || (state === "waiting" && ask?.plan ? rowText(`Plan: ${planShown(ask).title}`) : detailOf(st)),
    since: sinceOf(c, state, now),
    startedAt: st.startedAt,
    context: st.usage && st.usage.size > 0 ? Math.min(100, Math.max(0, Math.round((st.usage.used / st.usage.size) * 100))) : null,
    model: modelOf(st),
    costUsd: st.usage?.cost?.currency === "USD" && Number.isFinite(st.usage.cost.amount) ? st.usage.cost.amount : null,
    cost: costOf(st),
    agents: null,
    tasks: tasksOf(st),
    peek: peekOf(st, state === "working"),
    changes: changesOf(st, machine),
    shared: null,
    jobId: null,
    jobSessionId: null,
    permission: state === "waiting" && ask ? permissionOf(ask) : null,
    ...(state === "idle" && st.ended !== null ? { turnEnd: true as const } : {}),
  };
}

// What it's on first, then what's open, then what's done (talpy_den.py tasks_listed: the same order for Claude's tasks)
const TASK_ORDER: Record<string, number> = { in_progress: 0, completed: 2 };

/** Its plan as a chat's tasks (Claude's task list has the same): each entry one line, in TASK_ORDER, how many are done,
 * the one it's on; null without a plan */
function tasksOf(st: State): TaskProgress | null {
  if (!st.plan.length) return null;
  const items = st.plan.map((e) => ({ subject: rowText(e.content), status: e.status }))
    .sort((a, b) => (TASK_ORDER[a.status] ?? 1) - (TASK_ORDER[b.status] ?? 1)); // (stable: the plan's own order within each)
  return {
    done: items.filter((e) => e.status === "completed").length,
    total: items.length,
    current: items.find((e) => e.status === "in_progress")?.subject ?? "",
    items,
  };
}

/** What its agent says the chat cost so far; none said, or nothing (a plan's, a model of your own): null */
export function costOf(st: State): ChatCost | null {
  const cost = st.usage?.cost;
  return cost && Number.isFinite(cost.amount) && cost.amount > 0 && cost.currency ? cost : null;
}

// The files its Review tab lists (items.ts), as a Claude chat's ±N counts its own: looked for again only once a step
// that changed something ended (chat.ts edits), as each push makes each row again
const CHANGES = new WeakMap<State, { edits: number; cwd: string; made: ChangeSummary | null }>();
function changesOf(st: State, machine: string): ChangeSummary | null {
  if (!st.edits) return null;
  const kept = CHANGES.get(st);
  if (kept && kept.edits === st.edits && kept.cwd === st.cwd) return kept.made;
  const paths = reviewedPaths(st);
  const home = homeOf(machine);
  const made = paths.length ? { count: paths.length, files: paths.map((p) => fileLabel(p, st.cwd, home)).sort().slice(0, CHANGES_LISTED) } : null;
  CHANGES.set(st, { edits: st.edits, cwd: st.cwd, made });
  return made;
}

type State = AcpChatView["state"];

/** A chat's name, as its row and Talpy Chat say it: the one you gave it, else the agent's title, else your first
 * message's first line, else its folder's name, else the start of its id; one line (rowText) */
export function nameOf(c: Pick<AcpChatView, "state" | "chatId">): string {
  const st = c.state;
  return rowText(st.yourName) || rowText(st.title) || youFirst(st) || rowText(basename(st.cwd)) || c.chatId.slice(0, 8);
}

/** The name a chat's record keeps as its title (records.ts cuts it; the one you gave it beside it): the agent's title,
 * else your first message's first line, the name its row shows with none of yours (nameOf, but for the folder's, which
 * a row finds on its own); null with neither */
export function keptName(st: Pick<State, "title" | "entries">): string | null {
  return rowText(st.title) ? st.title : youFirst(st) || null;
}

// Your first message's first line (a chat's name till the agent gives it a title)
function youFirst(st: Pick<State, "entries">): string {
  const you = st.entries.find((e) => e.kind === "you");
  return you?.kind === "you" ? firstLine(you.text) : "";
}

// What it's on, since your last message: its latest step's title, or its reply's latest line
function detailOf(st: State): string {
  for (let i = st.entries.length - 1; i >= 0; i--) {
    const e = st.entries[i];
    if (e.kind === "you") break;
    const line = e.kind === "tool" ? rowText(st.tools.get(e.id)?.title) : e.kind === "reply" ? lastLine(e.text) : "";
    if (line) return line;
  }
  return "";
}

// The last exchange, as a Claude chat's: your last message, the last reply since it (its Markdown's marks out) and that
// one's first line, and at work its newest step; null while nothing was said
function peekOf(st: State, working: boolean): Peek | null {
  let activity = "", said: { text: string; at: number } | null = null;
  for (let i = st.entries.length - 1; i >= 0; i--) {
    const e = st.entries[i];
    if (e.kind === "you") return peek(rowText(e.text, PROMPT_CHARS));
    if (e.kind === "tool" && working && !activity) activity = rowText(st.tools.get(e.id)?.title);
    else if (e.kind === "reply" && !said && /\S/.test(e.text)) said = e;
  }
  return said || activity ? peek("") : null;

  function peek(prompt: string): Peek {
    // (only the reply's start is read: a long one is drawn whole in Talpy Chat alone)
    const plain = said ? showUnseen(plainOf(whole(said.text, 4 * REPLY_CHARS))).split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim() : "";
    const reply = plain.length > REPLY_CHARS || (said && said.text.length > 4 * REPLY_CHARS) ? whole(plain, REPLY_CHARS - 1).trimEnd() + "…" : plain;
    return { activity, prompt, reply, replyLine: firstLine(reply), at: said?.at ?? null };
  }
}

// text's first max characters, never half of one
const whole = (text: string, max: number): string => text.slice(0, max).replace(/[\ud800-\udbff]$/, "");

// Why its last turn failed: the agent's error, as the turn's end noted it (chat.ts turnEnded), as a row's words
function errorOf(st: State): string {
  for (let i = st.entries.length - 1; i >= 0; i--) {
    const e = st.entries[i];
    if (e.kind === "you") break;
    if (e.kind === "note" && e.error) return rowText(e.text);
  }
  return "";
}

// Since when it's in its state: waiting, since its oldest ask; at work, since your last message (its turn's start: never
// the chat's own start, which a chat opened again has from its record); otherwise, since it came to rest (restAt: a
// title, its usage or its commands told since change nothing of that)
function sinceOf(c: AcpChatView, state: Session["state"], now: number): number {
  const st = c.state;
  if (state === "waiting" && c.asks.length) return Math.min(...c.asks.map((a) => a.at));
  if (state === "working")
    for (let i = st.entries.length - 1; i >= 0; i--) if (st.entries[i].kind === "you") return st.entries[i].at;
  return st.restAt || now;
}

// The model its settings say it uses (chat.ts modelOption): that choice's name
function modelOf(st: State): string | null {
  const o = modelOption(st);
  if (!o) return null;
  const name = o.options?.find((x) => x.value === o.value)?.name ?? (typeof o.value === "string" ? optionValueText(o.value) : "");
  return rowText(name, MODEL_CHARS) || null;
}

/** The plan an ask is about, as a prompt has it: its Markdown, what reorders or hides text in it written out: its start
 * for a row and a notification (cut: there's more), all of it for its chat's page (whole). Its title: its first line
 * with words (planLines), as Claude's plan's is. Made once each: a push makes every row again */
export function planShown(ask: AcpAsk, whole = false): PlanAsk {
  const made = PLANS.get(ask) ?? {};
  PLANS.set(ask, made);
  return (made[whole ? "whole" : "start"] ??= (() => {
    const plan = ask.plan ?? "", start = plan.slice(0, PLAN_START_CHARS).replace(/[\ud800-\udbff]$/, "");
    return { text: showUnseen(whole ? plan : start), cut: !whole && plan.length > start.length, file: "", title: firstLine(planLines(start).join("\n")) };
  })());
}
const PLANS = new WeakMap<AcpAsk, { start?: PlanAsk; whole?: PlanAsk }>();

/** What an ask's tool says as it asks (asked.ts saysOf), as a line of its arguments, cut as they are; whole: all of it, as
 * its chat's page has it */
export function saysLine(says: string, whole = false): string {
  return showLines(`says: ${whole ? says : cut(says, ARG_CHARS)}`);
}

/** An ask as a row's permission (answer "acp": through the agents' host, by its id): the agent's choices (choicesOf)
 * (a link's Open: Open Link), its step's command and change, the start of the plan it's about; a form's questions as
 * asked */
export function permissionOf(ask: AcpAsk): PermissionAsk {
  const tool = ask.toolCallId === null ? null : toolKey(ask.toolCallId);
  return {
    tool: rowText(ask.kind, LABEL_CHARS) || "tool",
    line: rowText(ask.title),
    key: ask.id,
    command: showLines(ask.command),
    file: "",
    diff: ask.diff.slice(),
    ...(ask.url ? { args: [linkLine(ask.url)] } : ask.args?.length || ask.says ? { args: [...(ask.args ?? []).map(showLines), ...(ask.says ? [saysLine(ask.says)] : [])] } : {}),
    always: "",
    ...(ask.plan ? { plan: planShown(ask) } : {}),
    ...(ask.questions ? { questions: ask.questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o })) })) } : {}),
    request: ask.id,
    toolUse: tool && tool.length <= TOOL_USE_CHARS ? tool : null,
    answer: "acp",
    options: choicesOf(ask),
    ...(ask.frontAt ? { frontAt: ask.frontAt } : {}),
  };
}

export { addedAgents } from "./registry";

/** A chat in an agent's own list (AcpHost.listSessions's) */
export interface ListedChat { sessionId: string; cwd: string; title: string | null; updatedAt: number | null }

/** Of an agent's own list, the LISTED_MAX newest (one with no time last), newest first */
export function newestListed(listed: readonly ListedChat[]): ListedChat[] {
  return [...listed].sort((a, b) => (b.updatedAt ?? -1) - (a.updatedAt ?? -1)).slice(0, LISTED_MAX);
}

/** An agent's own list of its chats on a machine (AcpHost.listSessions) as recent chats: its LISTED_MAX newest,
 * newest first (newestListed) */
export function listedChats(machine: string, agent: AcpAgentId, listed: readonly ListedChat[]): RecentChat[] {
  const info = agentInfo(agent);
  return newestListed(listed).map((l) => recentOf(machine, agent, info.name, l.sessionId, l.cwd, l.title, l.updatedAt ?? 0));
}

/** The chats starred on a machine (host: "" this computer) as this computer's status lists them (agentStars: by
 * profile and id, chatIdKey) */
export function agentStarsOn(status: Pick<Status, "agentStars"> | null | undefined, host: string): Set<string> {
  return new Set((status?.agentStars ?? []).filter((m) => (m.host || "") === host).map((m) => m.chat));
}

function recentOf(machine: string, agent: AcpAgentId, profile: string, sessionId: string, cwd: string, title: string | null, lastActive: number): RecentChat {
  const chatId = chatIdOf(sessionId);
  return {
    key: chatKeyOf(machineOf(machine), agent, sessionId),
    sessionId: chatId,
    name: rowText(title) || rowText(basename(cwd)) || chatId.slice(0, 8),
    cwd,
    cwdShort: shortPath(cwd, homeOf(machine)),
    lastActive,
    profile,
    profileDir: profileDirOf(agent),
    shared: false,
  };
}

/** An open chat's row as a line of its agent's recent chats, last used at lastActive (none said: since it's in its state) */
export function lineOf(s: Session, lastActive = s.since ?? s.startedAt ?? 0): RecentChat {
  return { key: s.key, sessionId: s.chatId, name: s.name, cwd: s.cwd, cwdShort: s.cwdShort, lastActive, profile: s.profile,
           profileDir: s.profileDir, shared: false, ...(s.starred ? { starred: true } : {}) };
}

/** The chats of a machine's agents' groups (host: "" this computer) you starred or hid, as this computer's status lists
 * them (agentStars, agentHidden: by profile and id, markIdOf, a host's or a container's Hide with its machine after an
 * "@", hiddenIdOf; a Claude chat's by its id alone are never these): rows and recent lines starred; an idle row hidden
 * while it's at rest as it was when you hid it (one at work or asking you never is; a turn, a prompt or your message
 * since brings it back), and a line of its group's recent chats meanwhile, starred under ★ Starred too, as Claude's
 * are. How many rows were hidden */
export function agentMarksOn(groups: Group[], host: string, status: Pick<Status, "agentStars" | "agentHidden"> | null | undefined): number {
  const stars = agentStarsOn(status, host);
  const hidden = status?.agentHidden ?? {};
  let gone = 0;
  for (const g of groups) {
    if (stars.size) {
      for (const s of g.sessions) if (stars.has(markIdOf(s))) s.starred = true;
      for (const r of g.recent ?? []) if (stars.has(chatIdKey(r.profileDir, r.sessionId))) r.starred = true;
    }
    const shown = g.sessions.filter((s) => {
      const id = hiddenIdOf(markIdOf(s), host);
      const at = Object.hasOwn(hidden, id) ? hidden[id] : undefined;
      return typeof at !== "number" || s.state !== "idle" || (s.since ?? 0) > at;
    });
    const off = g.sessions.filter((s) => !shown.includes(s));
    if (!off.length) continue;
    gone += off.length;
    g.sessions = shown;
    const newest = (a: RecentChat, b: RecentChat) => b.lastActive - a.lastActive;
    const lines = off.map((s) => lineOf(s));
    g.recent = [...(g.recent ?? []), ...lines].sort(newest);
    if (lines.some((r) => r.starred)) g.starred = [...(g.starred ?? []), ...lines.filter((r) => r.starred)].sort(newest);
    g.recentCount = (g.recentCount ?? 0) + off.length;
  }
  return gone;
}

/** A window's own names on its model servers' agents' groups (servers: its talpyDen.modelServers), in place: each
 * group's, its rows' and its recent chats' (agentInfo's names are the core's, which windows sharing it may name
 * otherwise). Other groups, and a server it doesn't list, as they were */
export function nameServerGroups(groups: Group[], servers: readonly { id: string; name: string }[]): void {
  for (const g of groups) {
    const name = g.agent ? serverAgentNameIn(g.agent, servers) : null;
    if (!name) continue;
    g.agentName = g.name = g.title = name;
    for (const s of g.sessions) {
      s.agentName = name;
      s.profile = name;
    }
    for (const r of [...g.recent, ...(g.starred ?? [])]) r.profile = name;
  }
}

// Featured agents first, in FEATURED's order, then by name
function agentOrder(a: AcpAgentId, b: AcpAgentId): number {
  const rank = (id: AcpAgentId) => {
    const i = FEATURED.indexOf(registryIdOf(id));
    return i < 0 ? FEATURED.length : i;
  };
  return rank(a) - rank(b) || agentInfo(a).name.localeCompare(agentInfo(b).name, "en") || a.localeCompare(b, "en");
}

// The chats that need you first (the one asking longest first), the others in the order they started (newest
// last), as talpy_den.py orders Claude's
function rowOrder(a: Session, b: Session): number {
  const wa = a.state === "waiting", wb = b.state === "waiting";
  if (wa !== wb) return wa ? -1 : 1;
  const ta = (wa ? a.since : a.startedAt ?? a.since) ?? 0;
  const tb = (wb ? b.since : b.startedAt ?? b.since) ?? 0;
  return ta - tb || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/** The agents' groups on a machine (its key: "" this computer): one per agent with a chat open there (one that closed
 * isn't listed), a record, chats in recents (by agent: the agent's own list, AcpHost.listSessions) or one of enabled;
 * each with its rows, and its recent chats (the agent's list and the records, each chat once by its session, newest
 * first, the open ones left out: at most recentMax, and how many in all), and of those every one starred (stars: by
 * chatIdKey, agentStarsOn), however far down, under ★ Starred chats as Claude's accounts list theirs. of: the agent
 * whose group an agent's chats are in (a model server's at a new address: opencode.ts listedAgent), each its own agent's
 * all the same; noHistory: whether an agent said it can't give an earlier chat's messages there */
export function acpGroups(
  chats: readonly AcpChatView[],
  records: readonly ChatRecord[],
  recents: ReadonlyMap<AcpAgentId, readonly RecentChat[]>,
  machine: string,
  now: number,
  o: { enabled?: readonly AcpAgentId[]; recentMax?: number; stars?: ReadonlySet<string>; of?: (agent: AcpAgentId) => AcpAgentId;
       noHistory?: (agent: AcpAgentId) => boolean } = {},
): Group[] {
  const ofs = new Map<AcpAgentId, AcpAgentId>(); // (each asked once: there may be thousands of records)
  const of = (agent: AcpAgentId): AcpAgentId => {
    if (!o.of) return agent;
    let to = ofs.get(agent);
    if (to === undefined) ofs.set(agent, (to = o.of(agent)));
    return to;
  };
  const open = chats.filter((c) => machineKey(c.machine) === machine && c.state.state !== "closed");
  const kept = records.filter((r) => r.machine === machine && isAcp(r.agent));
  const agents = new Set<AcpAgentId>([...open.map((c) => of(c.agent)), ...kept.map((r) => of(r.agent)), ...o.enabled ?? []]);
  for (const [agent, list] of recents) if (list.length) agents.add(of(agent));
  // (OpenCode's one store has the chats with your model servers too, and each lists them all: a chat is the agent's that
  // started it, as another doesn't have its model; a server's agent lists only those Talpy Den had with it)
  const shares = (agent: AcpAgentId) => storeOf(registryIdOf(agent)) === "opencode";
  const isServer = (agent: AcpAgentId) => registryIdOf(agent).startsWith("server-");
  const sharing = [...agents].some(isServer);
  const starter = new Map<string, AcpAgentId>(sharing ? kept.filter((r) => r.startedAt && shares(r.agent)).map((r) => [r.chatId, of(r.agent)]) : []);
  const max = Math.max(0, o.recentMax ?? RECENT_MAX);
  return [...agents].sort(agentOrder).map((agent): Group => {
    const info = agentInfo(agent);
    const mine = open.filter((c) => of(c.agent) === agent);
    const known = kept.filter((r) => of(r.agent) === agent);
    const earlier = [...ofs].filter(([was, now]) => now === agent && was !== agent).map(([was]) => was);
    const rows = mine.map((c) => sessionOf(c, now)).sort(rowOrder);
    const live = new Set(rows.map((s) => s.chatId));
    if (sharing && shares(agent)) for (const c of open) if (shares(c.agent)) live.add(c.chatId);
    const hadHere = isServer(agent) ? new Set(known.map((r) => r.chatId)) : null;
    const elsewhere = (chatId: string) => sharing && shares(agent) && ((starter.get(chatId) ?? agent) !== agent || hadHere?.has(chatId) === false);
    const recent = new Map<string, RecentChat>();
    // (copies: what the agent listed is kept for a while, its lines' marks are this group's)
    for (const a of [agent, ...earlier])
      for (const r of recents.get(a) ?? []) if (!live.has(r.sessionId) && !recent.has(r.sessionId) && !elsewhere(r.sessionId)) recent.set(r.sessionId, { ...r });
    const theirs = new Set(recent.keys());
    for (const r of known) {
      if (elsewhere(r.chatId)) continue;
      const line = recent.get(r.chatId);
      if (!line && !live.has(r.chatId)) recent.set(r.chatId, recentOf(machine, r.agent, info.name, r.sessionId, r.cwd, r.title, r.lastAt));
      // (listed by the server's agent now, started under the one before: that one's)
      else if (line && theirs.delete(r.chatId) && line.profileDir !== profileDirOf(r.agent)) Object.assign(line, { key: chatKeyOf(machineOf(machine), r.agent, r.sessionId), profileDir: profileDirOf(r.agent) });
    }
    // (the name you gave one, before the one its agent lists)
    for (const r of known) {
      const line = r.yours ? recent.get(r.chatId) : undefined;
      if (line) line.name = rowText(r.yours) || line.name;
    }
    const all = [...recent.values()].sort((a, b) => b.lastActive - a.lastActive);
    const starred: RecentChat[] = [];
    if (o.stars?.size)
      for (const r of all)
        if (o.stars.has(chatIdKey(r.profileDir, r.sessionId))) {
          r.starred = true;
          starred.push(r); // (its line's key as Recent chats has it: the chat's own, as the dashboard and Talpy Chat know it)
        }
    const pictures = mine.some((c) => c.offers?.image), names = mine.some((c) => c.offers?.title && c.process === "running");
    const store = storeOf(registryIdOf(agent)), how = STORES[store];
    // (only the agent itself deletes one, and the one that runs here says it can't)
    const cantDelete = !how || how === "never" ? cantDeleteText(store, info.name) : how === "agent" && mine.some((c) => c.offers && !c.offers.delete) ? unofferedText(info.name) : "";
    return {
      id: `${agent}@${machine}`,
      agent,
      ...(earlier.length ? { earlierAgents: earlier } : {}),
      agentName: info.name,
      agentIcon: info.icon,
      capabilities: pictures || names ? Object.freeze({ ...ACP_CAPABILITIES, pictures, names }) : ACP_CAPABILITIES,
      ...(o.noHistory?.(agent) ? { noHistory: true as const } : {}),
      ...(cantDelete ? { cantDelete } : {}),
      name: info.name,
      plan: null,
      title: info.name,
      profiles: [],
      profileKeys: [],
      sessions: rows,
      limits: null,
      chatProfile: "",
      shareProfile: null,
      projects: [],
      sharedHere: [],
      recent: all.slice(0, max),
      recentCount: all.length,
      starred,
      ...(machine ? { host: machine } : {}),
    };
  });
}
