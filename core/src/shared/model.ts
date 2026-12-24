// The dashboard's derived values, shared by the extension (status bar,
// notifications) and the webview. Ported from the widget's main.qml.

import { ACP_CAPABILITIES, CLAUDE_CODE, isAcp, registryIdOf, type AgentId, type Capabilities } from "../agents";
import type { AccountAct, AccountInfo, Agent, AgentUsage, ChangeSummary, ChatColor, ChatCost, ChatHold, ChatRef, ChatStats, ClaudeCodeInfo, ContainerInfo, ContainerNote, Counts, Group, HostState, KeptChat, Limits, LimitWindow, LiveView, Memory, OpenChat, Overall, Overlap, PermissionAsk, PlanItem, ProjectRow, ProjectsData, QueuedTask, RecentChat, ReopenIn, Session, SharedPointer, SshUsage, Status, Stop, TaskProgress, ViewState, WorkflowRun, Workflows } from "./types";
import { CHAT_COLORS } from "./types";

// This computer's accounts and the hosts', for the counts, the badge and
// what needs you. A host whose last check failed still shows what it said
// before (dimmed), and at start what it said last time until its first check
// answers, but that doesn't count here: you can't reach its chats. Its other
// coding agents' chats count all the same (the core runs them, and knows them
// as they are).
export function allGroups(status: Status | null, hosts: HostState[]): Group[] {
  const out: Group[] = status ? status.groups.slice() : [];
  for (const h of hosts) {
    // (another coding agent's chats there are the core's own, as they are now, whatever its check said)
    const answered = !h.error && !h.cached;
    if (h.result) for (const g of h.result.groups) if (answered || isAcp(g.agent)) out.push({ ...g, host: h.name });
  }
  return out;
}

// ---------------------------------------------------------------- the chat a click means

// What the webview says when you click a chat (the extension does the work)
export function chatRefOf(s: Session, host?: string): ChatRef {
  return {
    host,
    key: s.key,
    sessionId: s.sessionId,
    chatId: s.chatId,
    profileDir: s.profileDir,
    name: s.name,
    entrypoint: s.entrypoint,
    pid: s.pid,
    cwd: s.cwd,
    kind: s.kind,
    state: s.state,
    reason: s.reason,
    tmux: !!s.tmux,
    jobId: s.jobId,
    bgStop: !!s.bgStop,
    remoteControl: s.remoteControl ?? null,
    remoteSwitch: !!s.remoteSwitch,
    remoteRisk: s.remoteRisk ?? null,
    openCommand: s.openCommand ?? null,
    stopCommand: s.stopCommand ?? null,
    terminalCommand: s.terminalCommand ?? null,
    vscodeTerminal: s.vscodeTerminal ?? null,
    // a fork of a shared chat is a chat of its own
    shared: !!s.shared && !s.shared.forkOf,
    plan: s.plan ? { slug: s.plan.slug, path: s.plan.path } : null,
  };
}

export function recentRef(c: RecentChat, host?: string): ChatRef {
  return {
    host,
    key: c.key,
    sessionId: c.sessionId,
    chatId: c.sessionId,
    profileDir: c.profileDir,
    name: c.name,
    cwd: c.cwd,
    kind: "chat",
    openCommand: c.openCommand ?? null,
    shared: c.shared,
  };
}

export function sharedRef(p: SharedPointer, host?: string): ChatRef {
  return {
    host,
    key: p.key,
    sessionId: p.sessionId,
    chatId: p.sessionId,
    profileDir: p.profileDir,
    name: p.name,
    openCommand: p.openCommand ?? null,
    shared: true,
  };
}

// A chat's row now, by its id (a Talpy Chat pane's, a tile's): a listed session, else one of its account's recent or
// starred chats. One Claude moved to the background under a new id (its terminal closed: the status's "moved") is that
// one's, movedTo, unless a chat still runs under the old (chatPanes.ts's, and the dashboard's page's for its tiles).
// profileDir, the chat's own (chatPanes.ts's): another coding agent's chat is a row of that agent's alone, and Claude's
// never another agent's (a claude-acp chat has the id of the Claude chat it is); none: by its id alone. Claude can have
// one chat open on two accounts: profileDir's own row first, then one that runs
export function findPaneRow(state: Pick<ViewState, "status" | "hosts">, host: string, chatId: string, follow = true,
                            profileDir?: string): { session?: Session; recent?: RecentChat; movedTo?: string } {
  const where = host ? state.hosts.find((h) => h.name === host)?.result : state.status;
  const agent = profileDir !== undefined && isAcp(profileDir as AgentId);
  const mine = (x: { profileDir?: string }) => profileDir === undefined || (agent ? x.profileDir === profileDir : !isAcp(x.profileDir as AgentId));
  const rows = (where?.groups ?? []).flatMap((g) => (g.sessions ?? []).filter((x) =>
    ((x.chatId || x.sessionId) === chatId || x.sessionId === chatId) && mine(x) && (!follow || agent || x.pid != null || !where?.moved?.[chatId])));
  const own = (x: { profileDir?: string }) => x.profileDir === profileDir;
  const session = rows.find((s) => own(s) && s.pid != null) ?? rows.find((s) => s.pid != null) ?? rows.find(own) ?? rows[0];
  if (session) return { session };
  const to = follow && !agent ? where?.moved?.[chatId] : undefined;
  if (to && to !== chatId) return { ...findPaneRow(state, host, to, false, profileDir), movedTo: to };
  const listed = (where?.groups ?? []).flatMap((g) => [...(g.recent ?? []), ...(g.starred ?? [])].filter((x) => x.sessionId === chatId && mine(x)));
  const recent = listed.find(own) ?? listed[0];
  return recent ? { recent } : {};
}

// A chat's id where Talpy Den keeps something of it by its id (its colour, Notify me, a hold and a star; its places
// below): Claude's chat's id as it always was, another coding agent's with its profile before it ("acp:claude-acp|<id>"),
// since a claude-acp chat has the id of the Claude chat it is and each keeps its own
export function chatIdKey(profileDir: string | null | undefined, chatId: string): string {
  return isAcp(profileDir as AgentId) ? `${profileDir}|${chatId}` : chatId;
}
// A chat's (or a row's) own chatIdKey: its chat id, else its session id
export function markIdOf(c: { chatId?: string | null; sessionId: string; profileDir?: string | null }): string {
  return chatIdKey(c.profileDir, c.chatId || c.sessionId);
}
// Another agent's chat's Hide, as this computer keeps it (dismissed.json, talpy_den.py AGENT_CHAT): its markIdOf, and on
// an SSH host or in a container its machine after an "@" (the same id elsewhere stays shown)
export function hiddenIdOf(markId: string, host: string | null | undefined): string {
  return host ? `${markId}@${host}` : markId;
}
// A chat's key among the places it shows in (Talpy Chat's panes and their surfaces: the app's windows, their places and
// state, its chat area's tiles and drafts, VS Code's editor tabs): "<host>|<chat id>" ("": this computer), another
// agent's "<host>|<profile>|<chat id>" (chatIdKey)
export function placeKeyOf(host: string | null | undefined, profileDir: string | null | undefined, chatId: string): string {
  return `${host ?? ""}|${chatIdKey(profileDir, chatId)}`;
}
// What a placeKeyOf key names: its host and chat id, and another agent's profile (none: a Claude chat's)
export function placeOfKey(key: string): { host: string; chatId: string; profileDir?: string } {
  const at = key.indexOf("|");
  const host = key.slice(0, Math.max(0, at));
  const rest = key.slice(at + 1);
  const bar = rest.indexOf("|");
  const profileDir = bar > 0 ? rest.slice(0, bar) : "";
  return isAcp(profileDir as AgentId) ? { host, chatId: rest.slice(bar + 1), profileDir } : { host, chatId: rest };
}

// The chat a click from the webview means, as the extension knows it now:
// found by host and row key, so the commands it runs are its own (from the
// status), never ones the page sent. null when it's gone (or never was). A
// shared chat's pointer (`<row key>/shared`) is the chat's own row, listed
// under the account it's used on: a click on it does what one on its name does.
export function findChatRef(status: Status | null, hosts: HostState[], host: unknown, key: unknown): ChatRef | null {
  if (typeof key !== "string" || !key || (host !== undefined && host !== null && typeof host !== "string")) return null;
  const where = host ? hosts.find((h) => h.name === host)?.result : status;
  for (const g of where?.groups ?? []) {
    const h = host ? (host as string) : undefined;
    for (const s of g.sessions ?? []) if (s.key === key) return chatRefOf(s, h);
    for (const c of [...(g.recent ?? []), ...(g.starred ?? [])]) if (c.key === key) return recentRef(c, h);
    for (const p of g.sharedHere ?? [])
      if (p.key === key)
        return (key.endsWith("/shared") ? findChatRef(status, hosts, host, key.slice(0, -"/shared".length)) : null) ?? sharedRef(p, h);
  }
  return null;
}

// A host's answer on this computer's clock: its times ("since", "last
// active", resets) are its own clock's, which may be off from ours
export function toLocalClock(result: Status, offset: number): Status {
  if (Math.abs(offset) < 5000) return result; // network delay, or close enough
  const at = (t: unknown) => (typeof t === "number" ? t + offset : t);
  const shift = (o: Record<string, unknown> | null | undefined, keys: string[]) => {
    if (o) for (const k of keys) o[k] = at(o[k]);
  };
  // (a subagent's times, or a workflow agent's, its running calls' too)
  const agent = (a: Agent) => {
    shift(a as unknown as Record<string, unknown>, ["started", "firstStarted", "updated"]);
    for (const r of a.running ?? []) shift(r as unknown as Record<string, unknown>, ["since"]);
  };
  const out = JSON.parse(JSON.stringify(result)) as Status;
  out.generatedAt = at(out.generatedAt) as number;
  for (const f of out.agentFiles ?? []) shift(f as unknown as Record<string, unknown>, ["updatedAt"]);
  for (const g of out.groups ?? []) {
    shift(g as unknown as Record<string, unknown>, ["usageFetchAt"]);
    shift(g.cap as unknown as Record<string, unknown>, ["resetsAt"]);
    for (const p of g.projects ?? []) shift(p as unknown as Record<string, unknown>, ["lastUsed"]);
    for (const s of g.sessions ?? []) {
      shift(s as unknown as Record<string, unknown>, ["since", "startedAt"]);
      shift(s.peek as unknown as Record<string, unknown>, ["at"]);
      shift(s.peek?.recap as unknown as Record<string, unknown>, ["at"]);
      shift(s.stopped as unknown as Record<string, unknown>, ["at", "resetsAt"]);
      shift(s.movedFrom as unknown as Record<string, unknown>, ["at"]);
      shift(s.plan as unknown as Record<string, unknown>, ["updatedAt"]);
      shift(s.stats as unknown as Record<string, unknown>, ["startedAt", "lastAt"]);
      shift(s.review as unknown as Record<string, unknown>, ["editedAt"]);
      shift(s.review?.tests as unknown as Record<string, unknown>, ["at"]);
      for (const a of s.agents?.tree ?? []) agent(a);
      for (const r of s.workflows?.runs ?? []) {
        shift(r as unknown as Record<string, unknown>, ["startedAt", "endedAt", "updatedAt"]);
        for (const a of r.agents) agent(a);
      }
    }
    for (const c of [...(g.recent ?? []), ...(g.starred ?? [])]) {
      shift(c as unknown as Record<string, unknown>, ["lastActive"]);
      shift(c.recap as unknown as Record<string, unknown>, ["at"]);
      shift(c.stopped as unknown as Record<string, unknown>, ["at", "resetsAt"]);
      shift(c.review as unknown as Record<string, unknown>, ["editedAt"]);
      shift(c.review?.tests as unknown as Record<string, unknown>, ["at"]);
    }
    for (const c of g.sharedHere ?? []) shift(c as unknown as Record<string, unknown>, ["lastActive", "since"]);
    for (const p of [...(g.plans ?? []), ...(g.starredPlans ?? [])]) shift(p as unknown as Record<string, unknown>, ["updatedAt"]);
    for (const m of [...(g.memories ?? []), ...(g.instructions ?? [])]) shift(m as unknown as Record<string, unknown>, ["updatedAt"]);
    if (g.limits) {
      shift(g.limits as unknown as Record<string, unknown>, ["updatedAt"]);
      for (const w of g.limits.windows ?? []) {
        shift(w as unknown as Record<string, unknown>, ["resetsAt"]);
        shift(w.forecast as unknown as Record<string, unknown>, ["fullAt"]);
      }
    }
  }
  return out;
}

// A chat with a process of its own can be stopped too (besides background
// sessions), whatever it's doing: in a terminal its claude quits (the chat is
// kept), in a Claude Code panel the tab shows it as interrupted and goes on with
// the next message (the widget's backend: stopping and interrupting chats).
export function canEndChat(s: { kind?: string; pid?: number | null; state?: string; entrypoint?: string }): boolean {
  return s.kind === "interactive" && s.pid != null;
}

// A chat that's working or waiting has something to interrupt (Ctrl+C), where
// it can be pressed: in a terminal of this window, or a tmux pane
export function hasTurn(s: { state?: string }): boolean {
  return s.state === "working" || s.state === "waiting";
}

// The claude command is on the machine a status came from (when unsure: no
// answer yet, or an older backend, it counts as there)
export function cliInstalled(status: Pick<Status, "cli"> | null | undefined): boolean {
  return status?.cli?.installed !== false;
}

// A machine's default account (VS Code's Claude's, else plain claude's: listed
// first), else its first one that's logged in (or needs no login)
export function defaultGroup(groups: Group[]): Group | undefined {
  const ready = groups.filter((g) => !g.loggedOut || g.noLogin);
  return ready.find((g) => g.defaultHere) ?? ready[0] ?? groups[0];
}

// The status of the machine a chat is on: this computer's, or an SSH host's
// last good answer
export function machineStatus(state: Pick<ViewState, "status" | "hosts">, host?: string): Status | null | undefined {
  return host ? state.hosts.find((h) => h.name === host)?.result : state.status;
}

// The accounts a chat can move between: those of its own machine (this
// computer, or the SSH host it's on), when that machine can share
export function shareAccounts(status: Pick<Status, "canShare" | "groups"> | null | undefined): Group[] {
  return status?.canShare ? status.groups.filter((g) => !!g.shareProfile) : [];
}

// The Claude Code extension can reopen this account's chats: it's in this
// window, on the account its settings give it (an SSH host's: the host's
// ~/.claude, through Remote-SSH)
export function claudeCodeHere(g: Pick<Group, "host" | "vscodeHere" | "profileKeys">, info: ClaudeCodeInfo): boolean {
  if (!info.available) return false;
  return g.host ? !!g.vscodeHere : !!info.profileKey && (g.profileKeys ?? []).includes(info.profileKey);
}

// Where recent chats reopen: in a Claude Code panel when you picked that, or
// when there's no claude command for a terminal
export function reopensInClaudeCode(prefer: ReopenIn, cliHere: boolean, codeHere: boolean): boolean {
  return codeHere && (prefer === "claudeCode" || !cliHere);
}

// A chat whose prompts only Talpy Den can show: a background chat Talpy Den's hook answers, at work
// or waiting, or one waiting on a request the hook relayed (the window that notifies watches its host)
export function hookedAtWork(s: Pick<Session, "hooked" | "state" | "permission">): boolean {
  return (!!s.hooked && (s.state === "working" || s.state === "waiting"))
    || (s.state === "waiting" && s.permission?.answer === "hook");
}

// What Talpy Chat needs to know of the machine a chat is on (talpyPlace):
// its claude command and hooks, and for an SSH host or a container, why its
// chats can't open there now: "connect" (its last check didn't answer, or
// not yet since this start), "stopped" (a stopped container) or "home" (a
// container that shares this computer's home: its hook's requests would be
// this computer's too)
export type TalpyPlace = Pick<Status, "cli"> & { reach?: "connect" | "stopped" | "home" };

export function talpyPlace(state: Pick<ViewState, "status" | "hosts">, host?: string): TalpyPlace | null | undefined {
  if (!host) return state.status;
  const h = state.hosts.find((x) => x.name === host);
  if (!h || !h.ok || !h.result || h.cached) return { cli: h?.result?.cli, reach: h?.stopped ? "stopped" : "connect" };
  const home = h.result.homeId;
  return home && home === state.status?.homeId ? { cli: h.result.cli, reach: "home" } : h.result;
}

// Why Talpy Chat can't open a machine's chats ("" when it can): not
// reachable now (TalpyPlace), no claude command, or (a new chat) no hook
// given to one chat runs (it answers what a background chat asks: managed
// settings may let only their own run). resuming: a chat that isn't running
// (it reopens), not a new one
export function talpyChatWhyNot(place: TalpyPlace | null | undefined, host: string | undefined,
                                resuming: boolean): "" | "connect" | "stopped" | "home" | "cli" | "hooks" {
  if (host && (!place || place.reach)) return place?.reach ?? "connect";
  if (!cliInstalled(place)) return "cli";
  return resuming || place?.cli?.hooks !== false ? "" : "hooks";
}

// Chats can open in Talpy Chat: here, or on an SSH host or in a container
// whose last check answered (talpyChatWhyNot)
export function talpyChatHere(place: TalpyPlace | null | undefined, host: string | undefined, resuming: boolean): boolean {
  return talpyChatWhyNot(place, host, resuming) === "";
}

// Where chats open, "talpyChat" | "terminal" | "claudeCode": Claude Code as
// reopensInClaudeCode says, else Talpy Chat where you picked it and it can be
export function openChatsIn(prefer: ReopenIn, place: TalpyPlace | null | undefined, host: string | undefined,
                            codeHere: boolean, resuming: boolean): ReopenIn {
  if (reopensInClaudeCode(prefer, cliInstalled(place), codeHere)) return "claudeCode";
  return prefer === "talpyChat" && talpyChatHere(place, host, resuming) ? "talpyChat" : "terminal";
}

// A chat whose window is its Talpy Chat tab, with Talpy Chat picked in Open
// in: one that isn't running (it reopens there), or a background one no
// terminal shows (it has none: its pet, its row, its notifications open it there)
export function opensInTalpyChat(c: { kind?: string; pid?: number | null; attached?: Session["attached"] | null },
                                 prefer: ReopenIn, place: TalpyPlace | null | undefined, host: string | undefined,
                                 codeHere: boolean): boolean {
  // a background chat no terminal shows: its window is Talpy Chat, whatever Open in says (here, on an SSH
  // host, in a container); Open in a Terminal there still shows it in one (claude attach)
  if (c.kind === "bg" && !!c.pid && !c.attached) return talpyChatHere(place, host, true);
  // a chat that isn't running: as Open in says
  return openChatsIn(prefer, place, host, codeHere, true) === "talpyChat" && c.kind === "chat" && !c.pid;
}

// The Talpy Chat half's tooltip (Plasma's talpyChatHint, the same words)
export function talpyChatHint(place: TalpyPlace | null | undefined, host: string | undefined, resuming: boolean): string {
  const why = talpyChatWhyNot(place, host, resuming);
  const there = host ? hostWhere(host) : "";
  if (why === "stopped") return `${hostLabel(host!)} is stopped: Talpy Chat opens its chats once it runs and answers.`;
  if (why === "connect") return `${hostLabel(host!)} hasn't answered its last check: Talpy Chat opens its chats once it does.`;
  if (why === "cli") return `${terminalReopenHint(host, false)}\n${claudeCommandHint(host)}`;
  if (why === "home")
    return `${hostLabel(host!)} shares this computer's home folder, so what its chats ask would be asked here too: Talpy Chat doesn't open its chats yet, so they open in a terminal or in VS Code.`;
  if (why === "hooks")
    return `Managed settings ${host ? there : "here"} let only their own hooks run (allowManagedHooksOnly), and Talpy Chat answers what a background chat asks through a hook of Talpy Den's.`;
  if (host)
    return resuming
      ? `A chat ${there} that isn't running opens in Talpy Chat: your next message goes on with it in the background there, and you answer Claude's prompts here. Open one in a terminal any time.`
      : `New chats ${there} run in the background there and open here: reply, answer Claude's prompts, see what changed. Talpy Den puts its permission hook there for them (one file). Open one in a terminal any time.`;
  return resuming
    ? "A chat that isn't running opens in Talpy Chat: your next message goes on with it in the background, and you answer Claude's prompts there. Open one in a terminal any time."
    : "New chats run in the background and open here: reply, answer Claude's prompts, see what changed. Open one in a terminal any time.";
}

// The Talpy Chat half's title: what it does, or why it's greyed out
export function talpyChatTitle(place: TalpyPlace | null | undefined, host: string | undefined, resuming: boolean): string {
  switch (talpyChatWhyNot(place, host, resuming)) {
    case "stopped": return "Stopped";
    case "connect": return "Not connected";
    case "home": return "Shares this computer's home";
    case "cli": return "No claude command";
    case "hooks": return "Hooks are off here";
  }
  return resuming ? "Reopen chats in Talpy Chat" : "New chats in Talpy Chat";
}

// New Chat… where its Talpy Chat section isn't offered: a line in its place,
// the switch's title and a short why (none without a claude command: the
// terminal's section says that)
export function talpyChatOff(place: TalpyPlace | null | undefined, host: string | undefined): { title: string; why: string } | null {
  const why = talpyChatWhyNot(place, host, false);
  if (why === "" || why === "cli") return null;
  const words = {
    stopped: `${hostLabel(host ?? "")} is stopped`,
    connect: `${hostLabel(host ?? "")} hasn't answered its last check`,
    home: `${hostLabel(host ?? "")} shares this computer's home folder`,
    hooks: `managed settings ${host ? hostWhere(host) : "here"} let only their own hooks run`,
  };
  return { title: talpyChatTitle(place, host, false), why: words[why] };
}

// A chat running in a terminal (VS Code's or another, here or on an SSH
// host) can move to a Claude Code panel when Claude Code is on its account
// (codeHere): Claude quits in the terminal and the chat reopens in the tab
export function canMoveToClaudeCode(s: { kind?: string; pid?: number | null; state?: string; entrypoint?: string }, codeHere: boolean): boolean {
  return codeHere && canEndChat(s) && s.entrypoint !== "claude-vscode";
}

// ---------------------------------------------------------------- what can be done to a chat

// The rules a chat's row had for its buttons, which its menu offers now (shared/chatMenu.ts; the page's rows,
// vscode/webview/util/chat.ts, take them from here)

// Claude does nothing in it now, nor waits for an answer to a prompt of its own: its turn is over. Idle, finished (its
// background process may still be up), or a background chat Claude Code calls Needs input (its turn ended with something for
// you) with no permission or question open
export function atRest(s: Pick<Session, "state"> & Partial<Pick<Session, "kind" | "waitingFor" | "permission">>): boolean {
  return s.state === "idle" || s.state === "done" || (s.state === "waiting" && s.kind === "bg" && !s.waitingFor && !s.permission);
}

// A finished chat can be shared, continued on another account or kept on
// one, between the accounts of its own machine (this computer, or its SSH
// host: status is that machine's); not while a session has it open.
export function canShare(s: Session, status: Status | null | undefined): boolean {
  return s.pid === null && atRest(s) && !!s.chatId && shareAccounts(status).length >= 2;
}

export function canShareRecent(status: Status | null | undefined): boolean {
  return shareAccounts(status).length >= 2;
}

// The chat's menu's one item for its machine's other accounts (Share… and Move to Another Account… were two):
// share: a chat no Claude has open, which can also be shared with all of them, or kept on one only
export function moveLabel(share: boolean): string {
  return share ? "Share or Move to Another Account…" : "Move to Another Account…";
}

// remote: its Remote Control is on (the move turns it off first: Actions.handOver)
export function moveTitle(ref: Pick<ChatRef, "pid" | "kind">, share: boolean, remote = false): string {
  const what = ref.pid == null ? "Reopens the chat on another account" : ref.kind === "bg" ? "Stops the chat and reopens it on another account"
    : "Quits Claude here and reopens the chat on another account";
  return what + (share ? ", or shares it with all accounts" : "") + (remote ? "\nTurns off Remote Control first" : "");
}

// Why a running chat can't move to another account now (movable refuses it): its menu's item greyed with this as its
// tooltip, and its Shared tag's tooltip
export function cantMoveWhy(s: Pick<Session, "pid" | "entrypoint" | "state">): string {
  if (s.pid != null && s.entrypoint === "claude-vscode") return "Close its Claude Code tab first";
  if (s.state === "waiting") return "Available after you answer the chat";
  return "Available when the chat is idle";
}

// Removing only hides a finished row, also one whose process is still there,
// as in the Plasma widget (it comes back once it runs again)
export function canRemove(s: Session): boolean {
  return s.state === "done";
}

// Hide: a finished row, and one no process runs that a usage limit or an
// expired login stopped, or that waits for you (talpy_den.row_over: it had no
// button that took it off the list; it comes back once it runs again); one
// Talpy Chat has open that Claude doesn't run (openRows: Hide closes it there);
// another agent's idle one (its agent's process is the core's, not the chat's:
// nothing else takes it off the list), never one that asks you or works
export function canHide(s: Session): boolean {
  if (isAcp(s.profileDir as AgentId)) return s.state === "idle" || !!s.notRunning;
  return canRemove(s) || !!s.notRunning || (s.pid === null && (s.state === "waiting" || (s.state === "idle" && !!s.stopped)));
}

// Background jobs with a running process (`claude stop`; a host's come with
// the command that stops them there), and idle chats in a terminal (canEndChat)
export function canStop(s: Session, host?: string): boolean {
  return canEndChat(s) || !!s.stopCommand || (!host && !!s.jobId && s.pid !== null);
}

export function isBackground(s: Pick<Session, "kind">): boolean {
  return s.kind === "bg" || s.kind === "job";
}

// inCode: a chat no Claude has open reopens in a Claude Code panel (the switch
// of Recent chats)
export function openHint(s: Pick<Session, "kind" | "entrypoint"> & { pid?: number | null; openCommand?: string | null }, host?: string, inCode = false,
                         inTalpy = false): string {
  if (inTalpy) return s.kind === "chat" ? "Reopen this chat in Talpy Chat" : "Open this background chat in Talpy Chat (no terminal shows it)";
  if (s.kind === "chat" && inCode) return host ? `Reopen this chat in a Claude Code panel (VS Code connected to ${hostLabel(host)})` : "Reopen this chat in a Claude Code panel";
  if (containerOf(host)) {
    const name = hostLabel(host!);
    if (s.entrypoint === "claude-vscode" && !s.openCommand) return `Show this conversation in VS Code (connected to ${name})`;
    if (!s.openCommand) return `Switch to the terminal open in ${name}`;
    if (s.kind === "chat") return `Reopen this chat in ${name} in a terminal`;
    return `Open this background chat in ${name} in a terminal`;
  }
  if (host) {
    if (s.entrypoint === "claude-vscode" && !s.openCommand) return `Show this conversation in VS Code (connected to ${host})`;
    if (!s.openCommand) return `Switch to the terminal with the ssh connection to ${host}`;
    if (s.kind === "chat") return `Reopen this chat on ${host} in a terminal (ssh)`;
    return `Open this background chat on ${host} in a terminal (ssh)`;
  }
  if (s.entrypoint === "claude-vscode") return "Open this conversation in VS Code";
  if (s.kind === "chat") return "Reopen this chat in a terminal (claude --resume)";
  if (isBackground(s) && s.pid === null) return "Reopen this background chat in a terminal";
  if (isBackground(s)) return "Show this background chat in a terminal";
  return "Switch to the terminal running this chat";
}

// The recent chats' switch: what each half does, or why it's greyed out
export function terminalReopenHint(host: string | undefined, cliHere: boolean): string {
  if (!cliHere)
    return `Claude Code's claude command isn't installed ${host ? hostWhere(host) : "here"}: it isn't on PATH, in ~/.local/bin, npm's or nvm's folders, on the login shell's PATH, nor in VS Code's Claude Code extension.`;
  if (containerOf(host)) return `Reopens the chat in ${hostLabel(host!)} in a terminal (claude --resume, in the container).`;
  return host ? `Reopens the chat on ${host} in a terminal (ssh, claude --resume).` : "Reopens the chat in a terminal (claude --resume).";
}

// Claude Code's install page (the claude command)
export const CLAUDE_INSTALL_PAGE = "https://code.claude.com/docs/en/setup";

// One line where something is greyed out for want of a claude command (a tooltip only): what it brings, how to get it
export function claudeCommandHint(host?: string): string {
  return `The claude command runs background chats, new chats in Talpy Chat, Keep Going and the usage numbers: install Claude Code${host ? ` ${hostWhere(host)}` : ""} from ${CLAUDE_INSTALL_PAGE}.`;
}

// Where the claude Talpy Den runs came from, when it's the one that comes with VS Code's Claude Code extension (there's
// no claude command): a line for the switch's tooltips, "" otherwise
export function bundledClaudeNote(place: Pick<Status, "cli"> | null | undefined, host?: string): string {
  return place?.cli?.installed !== false && place?.cli?.bundled
    ? `Using the claude that comes with the Claude Code extension${host ? ` ${hostWhere(host)}` : ""}.` : "";
}

// client: the window's (the app's Claude Code panel is VS Code's, on this computer: Plasma's words when it isn't there)
export function claudeCodeReopenHint(g: Pick<Group, "host" | "vscodeHere" | "profileKeys" | "title">, info: ClaudeCodeInfo, groups: Group[],
                                     client: "vscode" | "app" = "vscode"): string {
  if (!info.available) return client === "app" ? "VS Code isn't installed on this computer." : "The Claude Code extension isn't installed or enabled in this window.";
  if (g.host)
    return g.vscodeHere
      ? `Opens the chat in a Claude Code panel, in a VS Code window connected to ${hostLabel(g.host)} (${containerOf(g.host) ? "Dev Containers" : "Remote-SSH"}) on the chat's folder.`
      : `Claude Code ${hostWhere(g.host)} runs on another account: a new chat in its Claude Code chat tab on this one switches it, in a window connected to ${hostLabel(g.host)}.`;
  if (!claudeCodeHere(g, info)) {
    const on = groups.find((o) => !o.host && !!info.profileKey && (o.profileKeys ?? []).includes(info.profileKey));
    // (the app has no status bar: its Default Claude Account… is in the dashboard toolbar's … menu and the command
    // menu, as VS Code's view title and palette have it)
    return `Claude Code runs on ${on ? on.title : info.profileKey || "another account"}, not ${g.title}: switch it with ` +
      (client === "app" ? "Default Claude Account… (the toolbar's … menu, or the command menu: Ctrl+Shift+P)"
                        : "“Talpy Den: Default Claude Account…” (or the link in the hover of Talpy Den's status bar item)") +
      " to reopen this account's chats there.";
  }
  return "Opens the chat in a Claude Code panel, in the VS Code window that has the chat's folder (opened if it isn't).";
}

// One row for each chat, its most urgent: Claude can have a chat open on two accounts (or in two terminals) at once, a
// row for each. The one that waits for you (the longest), else one at work (the longest), else the one that came to
// rest last. idOf: which chat a row is of (its machine's: chatOf)
const URGENCY: Record<string, number> = { waiting: 0, working: 1 };
export function chatRows(groups: readonly Group[], idOf: (s: Session, host?: string) => string = chatOf): { session: Session; group: Group }[] {
  const rows = new Map<string, { session: Session; group: Group }>();
  for (const group of groups)
    for (const session of group.sessions) {
      const chat = idOf(session, group.host);
      const other = rows.get(chat)?.session;
      const rank = URGENCY[session.state] ?? 2, than = other ? URGENCY[other.state] ?? 2 : 3;
      const later = (session.since ?? 0) - (other?.since ?? 0);
      if (rank < than || (rank === than && (rank === 2 ? later > 0 : later < 0))) rows.set(chat, { session, group });
    }
  return [...rows.values()];
}

// A chat on its machine, whichever account its row is under
export function chatOf(s: Pick<Session, "sessionId" | "key"> & { chatId?: string }, host?: string): string {
  return `${host ?? ""}|${s.chatId || s.sessionId || s.key}`;
}

// (a chat you put aside counts as it shows: shownState; one listed twice, once)
export function countStates(groups: Group[]): Counts {
  const c: Counts = { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 };
  for (const { session: s } of chatRows(groups)) {
    const state = shownState(s);
    if (atLimit(s)) c.limit += 1; else if (state in c) c[state] += 1;
  }
  return c;
}

// ---------------------------------------------------------------- chats you put aside

// The state a chat shows and counts in: one you marked done shows done, one you snoozed idle (its row says till when:
// stateText); else its own. Its session keeps its own state: Talpy Chat answers what it asks by that
export function shownState(s: Pick<Session, "state"> & { held?: ChatHold | null }): Session["state"] {
  return s.held ? (s.held.kind === "done" ? "done" : "idle") : s.state;
}

// It needs you: it waits for you, and you haven't put it aside
export function needsYou(s: Pick<Session, "state"> & { held?: ChatHold | null }): boolean {
  return s.state === "waiting" && !s.held;
}

// What a waiting chat had said, in a word (FNV-1a of your last prompt, Claude's last reply and what it needs, as its
// row has them): another one later is a change, a new question (holdNow). A word, so its words aren't kept with its mark
export function holdSaid(s: Pick<Session, "detail" | "peek">): string {
  const text = `${s.peek?.prompt ?? ""}\n${s.peek?.replyLine ?? ""}\n${s.detail ?? ""}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// The ask a hold notes, to tell another one: its tool use (Claude's); another agent's ask, by its own id (two can be of
// one step)
export function holdAsk(p: PermissionAsk | null | undefined): string | null {
  return (p?.answer === "acp" ? p.request : p?.toolUse) ?? null;
}

// A hold put on a chat, now: "on" while the chat waits as it did then; "changed" once it doesn't (it went on or ended,
// it said something new, it asks another permission); "ended" once a snooze's time came
export function holdNow(hold: ChatHold, s: Pick<Session, "state" | "detail" | "peek" | "permission">, now: number): "on" | "changed" | "ended" {
  if (s.state !== "waiting" || holdSaid(s) !== hold.said) return "changed";
  const ask = holdAsk(s.permission);
  if (hold.ask && ask && ask !== hold.ask) return "changed";
  return hold.kind === "snooze" && hold.until !== null && now >= hold.until ? "ended" : "on";
}

// Snooze's choices (the chat menu's Snooze submenu) and when each ends: in 1 hour, in 3 hours, tomorrow at 9:00 here,
// or not on time at all (until it changes: null)
export const SNOOZES = ["1h", "3h", "tomorrow", "change"] as const;
export type SnoozeFor = typeof SNOOZES[number];
export function snoozeUntil(choice: SnoozeFor, now: Date): number | null {
  if (choice === "1h") return now.getTime() + 3_600_000;
  if (choice === "3h") return now.getTime() + 3 * 3_600_000;
  if (choice === "tomorrow") return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0).getTime();
  return null;
}

// A chat you put aside, in words, no icon (its row's state, its Talpy Chat bar's, its tile's): "Marked done · 4m" (since
// you marked it), "Snoozed till 14:00", "Snoozed until it changes"
export function heldText(hold: ChatHold, now: number): string {
  if (hold.kind === "done") return `Marked done · ${duration(Math.max(0, now - hold.at))}`;
  return hold.until !== null ? `Snoozed till ${startText(hold.until, now)}` : "Snoozed until it changes";
}

// A chat a usage limit stopped, until it resets (whether a process still has
// it open or not): it waits for the limit, not for you
export function atLimit(s: Pick<Session, "state" | "stopped">): boolean {
  return stopOf(s) === "limit";
}

// What stopped a chat's turn before it was through, while that holds: a usage
// limit (until it resets), an expired login, the network or a Claude Code too
// old for the model, else ""
export function stopOf(s: Pick<Session, "state" | "stopped">): Stop["kind"] | "" {
  return (s.state === "idle" || s.state === "done") && s.stopped && !s.stopped.over ? s.stopped.kind : "";
}

// The focus view (webview FocusView.tsx): the chats waiting for you (the one
// waiting longest first), the ones that finished a turn you haven't opened
// yet (finished: Dashboard's, as the widget's; newest first), the ones at
// work (longest first), and the rest counted.
// A chat listed twice counts once, its most urgent row (chatRows).
export interface FocusItem {
  key: string;
  session: Session;
  group: Group;
}
export interface FocusLists {
  needs: FocusItem[];
  finished: FocusItem[];
  working: FocusItem[];
  rest: { idle: number; done: number; limit: number };
}
export function focusLists(groups: Group[], finished: readonly string[] = []): FocusLists {
  const out: FocusLists = { needs: [], finished: [], working: [], rest: { idle: 0, done: 0, limit: 0 } };
  const unopened = new Set(finished);
  for (const { session: s, group: g } of chatRows(groups)) {
    const key = petKeyOf(s, g.host);
    const item = { key, session: s, group: g };
    const state = shownState(s); // (one you put aside: as it shows)
    if (state === "waiting") out.needs.push(item);
    else if (state === "working") out.working.push(item);
    else if (unopened.has(key)) out.finished.push(item);
    else if (atLimit(s)) out.rest.limit += 1;
    else out.rest[state === "idle" ? "idle" : "done"] += 1;
  }
  const since = (i: FocusItem) => i.session.since ?? 0;
  out.needs.sort((a, b) => since(a) - since(b));
  out.working.sort((a, b) => since(a) - since(b));
  out.finished.sort((a, b) => since(b) - since(a));
  return out;
}

export function overallState(groups: Group[], counts: Counts): Overall {
  if (counts.waiting) return "waiting";
  if (counts.working) return "working";
  // finished jobs kept for the record don't count as running
  return groups.some((g) => g.sessions.some((s) => (shownState(s) === "idle" || shownState(s) === "done") && s.pid !== null))
    ? "idle"
    : "none";
}

// The status bar item's text (windowView.ts StatusBarView): Talpy's icon for the state ($(talpy-den-<overall>),
// the extension's icon font), the count, then the tail ("$(talpy-den-waiting) 1 · work 42%")
export function statusBarText(view: { overall: Overall; count: number; tail: string }): string {
  const { overall, count, tail } = view;
  return `$(talpy-den-${overall})` + (count ? ` ${count}` : "") + (tail ? (count ? " · " : " ") + tail : "");
}

export function plural(n: number, one: string, many: string): string {
  return (n === 1 ? one : many).replace("%1", String(n));
}

// ---- containers: docker:NAME, podman:NAME, nerdctl:NAME (this computer's),
// ENGINE:NAME@HOST (on the SSH host HOST), picked and shown like SSH hosts
// (remote.py's ids)

export const CONTAINER_ID = /^(docker|podman|nerdctl):([A-Za-z0-9][A-Za-z0-9_.-]*)(?:@(.+))?$/;

// {engine, name, host} of a container's id ("" host: this computer's), or null for an SSH host
export function containerOf(id: string | undefined): { engine: string; name: string; host: string } | null {
  const m = CONTAINER_ID.exec(id ?? "");
  return m ? { engine: m[1], name: m[2], host: m[3] ?? "" } : null;
}

// How an SSH host or a container is named: lab, web, or web on lab
export function hostLabel(id: string): string {
  const c = containerOf(id);
  return !c ? id : c.host ? `${c.name} on ${c.host}` : c.name;
}

// on lab, in web, in web on lab
export function hostWhere(id: string): string {
  return containerOf(id) ? `in ${hostLabel(id)}` : `on ${id}`;
}

// What a host's action said, without its name in front ("lab: No space left"), for a sentence that names it already
export function unnamed(host: string | undefined, message: unknown): string {
  const text = String(message ?? "");
  const name = host ? `${hostLabel(host)}: ` : "";
  return name && text.startsWith(name) ? text.slice(name.length) : text;
}

// The view's sections in a Remote-SSH window: the host it's connected to
// first ("this window"), then this computer's accounts, then the other hosts
export function thisWindowFirst<H extends { current: boolean }>(hosts: H[]): { first: H[]; rest: H[] } {
  return { first: hosts.filter((h) => h.current), rest: hosts.filter((h) => !h.current) };
}

// "stopped 3 days ago", "stopped 5h 10m ago", "stopped"
export function containerStopped(c: Pick<ContainerInfo, "activeAt">, now: number): string {
  const age = c.activeAt ? Math.max(0, now - c.activeAt) : -1;
  return age < 0 ? "stopped" : age >= 2 * 86400000 ? plural(Math.floor(age / 86400000), "stopped %1 day ago", "stopped %1 days ago")
    : `stopped ${duration(age)} ago`;
}

// What the hosts picker says of a container: "podman · ubuntu:22.04 · stopped 3 days ago"
export function containerDescription(c: ContainerInfo, now: number): string {
  const parts = [c.folderShort ? c.folderShort : c.engine + (c.image ? ` · ${c.image}` : "")];
  if (!c.running) parts.push(containerStopped(c, now));
  if (c.sharesHome) parts.push("shares your home folder");
  return parts.join(" · ");
}

// A picked container's header line: "podman · ubuntu:22.04", or its dev container's folder (· on lab)
export function containerDetail(id: string, info: ContainerInfo | null | undefined): string {
  const c = containerOf(id);
  if (!c) return "";
  const parts = [info?.folderShort ? info.folderShort : c.engine + (info?.image ? ` · ${info.image}` : "")];
  if (c.host) parts.push(`on ${c.host}`);
  return parts.join(" · ");
}

// The hosts picker's container sections: this computer's, then each
// connected SSH host's (and a host's whose container you picked); a picked
// container that isn't listed is still there, to unpick it. empty: what a
// place with nothing in it says (the picker leaves such a place out)
export function containerPlaces(
  here: ContainerInfo[],
  notes: ContainerNote[],
  hostContainers: Record<string, { containers?: ContainerInfo[]; notes?: ContainerNote[]; error?: string }>,
  connected: string[],
  picked: string[],
  days: number,
  now: number,
): { host: string; title: string; items: { id: string; label: string; description: string; picked: boolean }[]; notes: string[]; empty: string }[] {
  const none = days > 0 ? plural(days, "none active in the last day", "none active in the last %1 days") : "none running";
  const pickedOf = (host: string) => picked.filter((id) => containerOf(id)?.host === host);
  const hosts = connected.concat(
    picked.map((id) => containerOf(id)?.host ?? "").filter((h, i, all) => h && all.indexOf(h) === i && !connected.includes(h)),
  );
  const places = [{ host: "", title: "Containers on this computer", list: here, notes }];
  for (const host of hosts) {
    const kept = connected.includes(host) ? hostContainers[host] ?? {} : {};
    places.push({ host, title: `Containers on ${host}`, list: kept.containers ?? [], notes: [...(kept.notes ?? []), ...(kept.error ? [{ message: kept.error }] : [])] });
  }
  return places.map((place) => {
    const listed = place.list.filter((c) => c && c.id);
    const items = listed.map((c) => ({ id: c.id, label: c.name, description: containerDescription(c, now), picked: picked.includes(c.id) }));
    for (const id of pickedOf(place.host)) if (!listed.some((c) => c.id === id)) items.push({ id, label: containerOf(id)!.name, description: "", picked: true });
    const messages = place.notes.map((n) => n.message);
    return { host: place.host, title: place.title, items, notes: messages, empty: items.length || messages.length ? "" : none };
  });
}

// This computer's check answered: its status came (one with its other agents' chats alone is not its answer:
// Status.agentsOnly, while the check is still out or fails)
export function hereChecked(status: Status | null | undefined): boolean {
  return !!status && !status.agentsOnly;
}

// A host's check answered, with chats (groups: allGroups's, a host's marked): Claude's (its other agents' are there
// whatever its check said: still out, or failed)
export function hostAnswered(groups: readonly Group[]): boolean {
  return groups.some((g) => !!g.host && !isAcp(g.agent));
}

// A check answered: this computer's (hereChecked), or a host's (hostAnswered)
export function checkAnswered(status: Status | null | undefined, groups: readonly Group[]): boolean {
  return hereChecked(status) || hostAnswered(groups);
}

// VS Code on Windows: no chat can be started there yet, so New Chat…, Agents… and Add Agent… aren't offered
export const NOT_ON_WINDOWS = "Talpy Den doesn't run on Windows yet";

// The hero's headline: the most important thing on the dashboard
// hostsAnswered: SSH hosts' chats count while this computer's status is missing
export function headlineText(state: Pick<ViewState, "status" | "errorText" | "onWindows">, counts: Counts, hostsAnswered = false): string {
  const answered = hereChecked(state.status) || hostsAnswered;
  if (!answered && state.errorText) return "Status unavailable";
  if (!answered && state.onWindows) return "Not on Windows yet"; // (nothing is looked for: the line under it says why)
  if (!answered) return "Looking for your chats…";
  if (counts.waiting) return plural(counts.waiting, "%1 chat needs you", "%1 chats need you");
  if (counts.working) return plural(counts.working, "%1 chat working", "%1 chats working");
  if (counts.idle) return plural(counts.idle, "Your turn in %1 chat", "Your turn in %1 chats");
  if (counts.limit) return plural(counts.limit, "%1 chat waits for its usage limit", "%1 chats wait for their usage limit");
  if (counts.done) return plural(counts.done, "%1 finished chat to look at", "%1 finished chats to look at");
  return "All quiet";
}

// How many chats are in each state, the most urgent first: in words ("3 need input"), and the state each count's dot
// has where the header is narrow (a usage limit's: failed, as its rows' dots)
export function summaryParts(counts: Counts): { state: "waiting" | "working" | "idle" | "failed" | "done"; n: number; text: string }[] {
  const parts: ReturnType<typeof summaryParts> = [];
  if (counts.waiting) parts.push({ state: "waiting", n: counts.waiting, text: plural(counts.waiting, "%1 needs input", "%1 need input") });
  if (counts.working) parts.push({ state: "working", n: counts.working, text: `${counts.working} working` });
  if (counts.idle) parts.push({ state: "idle", n: counts.idle, text: `${counts.idle} idle` });
  if (counts.limit) parts.push({ state: "failed", n: counts.limit, text: `${counts.limit} at the usage limit` });
  if (counts.done) parts.push({ state: "done", n: counts.done, text: `${counts.done} done` });
  return parts;
}

export function summaryText(counts: Counts): string {
  const parts = summaryParts(counts);
  return parts.length ? parts.map((p) => p.text).join(" · ") : "No chats running";
}

// The subagents at work: a chat's own, and its workflows' (apart: none counted twice)
export function agentsRunning(groups: Group[]): number {
  let n = 0;
  for (const g of groups)
    for (const s of g.sessions) if (s.state !== "done") n += (s.agents?.running ?? 0) + workflowAgentsRunning(s.workflows);
  return n;
}

// Talpy's mood for the whole dashboard (talpy.mjs MOODS)
export function heroMood(state: Pick<ViewState, "status" | "errorText">, overall: Overall, groups: Group[]): string {
  const answered = checkAnswered(state.status, groups); // a host's chats count too
  if (!answered && state.errorText) return "error";
  if (!answered) return "loading";
  if (overall === "waiting") return "needs";
  if (overall === "working") return agentsRunning(groups) > 0 ? "agents" : "working";
  if (overall === "idle") return "idle";
  return "done";
}

// Plan usage is the account's, whichever machine it's used on. An account on
// several (this computer and SSH hosts: the same id) shows it once, where
// it's listed first, with the newest numbers of them all ("once"); "none": no host's.
export function shareUsage(
  status: Status | null,
  hosts: HostState[],
  mode: SshUsage,
  hereHidden = false,
): { status: Status | null; hosts: HostState[] } {
  const owners = new Map<string, { host: string; limits: Limits | null; from: string }>();
  const note = (g: Group, host: string) => {
    let o = owners.get(g.id);
    if (!o) owners.set(g.id, (o = { host, limits: null, from: "" }));
    if (g.limits && (!o.limits || g.limits.updatedAt > o.limits.updatedAt)) {
      o.limits = g.limits;
      o.from = host;
    }
  };
  // (this computer's accounts first, as the dashboard lists them; hidden (Hide This Computer), last: a host's copy of
  // one shows its usage)
  if (!hereHidden) for (const g of status?.groups ?? []) note(g, "");
  for (const h of hosts) for (const g of h.result?.groups ?? []) note(g, h.name);
  if (hereHidden) for (const g of status?.groups ?? []) note(g, "");
  // limitsHidden where it shows elsewhere (or no host's does), limitsFrom
  // when the numbers come from another machine; this computer hidden, its
  // copy of an account a host shows is hidden as a host's copy is, so each
  // account's usage is listed once (the status bar's tooltip, Talpy's line)
  const shown = (g: Group, host: string): Group => {
    const o = owners.get(g.id);
    const elsewhere = !!o && o.host !== host && (host !== "" || (hereHidden && mode !== "none"));
    if ((host && mode === "none") || elsewhere) return { ...g, limits: null, limitsHidden: true, accountLimits: o ? o.limits : g.limits };
    return !o || o.from === host ? g : { ...g, limits: o.limits, limitsFrom: o.from };
  };
  return {
    status: status && { ...status, groups: status.groups.map((g) => shown(g, "")) },
    hosts: hosts.map((h) => (h.result ? { ...h, result: { ...h.result, groups: h.result.groups.map((g) => shown(g, h.name)) } } : h)),
  };
}

// ---------------------------------------------------------------- Hide This Computer

// Whether a chat of this computer still shows on the dashboard while this computer is hidden: one Claude has open (a
// terminal, VS Code's Claude panel, a live background session: its process), a background chat at work or waiting for
// you with none (as talpy_den.py's account_in_use), one whose turn was broken off (a usage limit, a Keep going chat
// waiting for its reset included, an expired login, the network: stopOf), or one whose finished turn you haven't
// opened yet (finished: its trackKey, ViewState.finished): those wait for you too
export function runsHere(s: Session, finished: ReadonlySet<string> = new Set()): boolean {
  return s.pid != null || s.state === "working" || s.state === "waiting" || stopOf(s) !== "" || finished.has(trackKey(s));
}

// The state the dashboard's pages get (DashboardPages): while this computer is hidden, each of its accounts with only
// its chats that still show (runsHere) and none of its lists (recent and starred chats, plans, memories, its
// CLAUDE.md, the pointers to chats shared with it), and nothing of it hidden to show again. Every account stays, so a
// row's menu still has Share or Move… and Move to Another Account…, and a row says its account where there are two;
// what isn't a chat's row (the queue, the chats that keep going, their colours, …) stays too. The core keeps the
// whole status: the notifications, the badges, the status bar, Talpy Chat and the actions go by it
export function dashboardState(state: ViewState): ViewState {
  if (!state.thisComputerHidden || !state.status) return state;
  const finished = new Set(state.finished ?? []);
  const groups = state.status.groups.map((g): Group => ({
    ...g, sessions: g.sessions.filter((s) => runsHere(s, finished)),
    recent: [], recentCount: 0, starred: [], plans: [], starredPlans: [], memories: [], instructions: [], sharedHere: [],
  }));
  return { ...state, status: { ...state.status, groups, dismissed: 0, hiddenPlans: 0, hiddenMemories: 0, hiddenProjects: 0 } };
}

// Refresh's fetch of the plan usage (talpy_den.py --fetch-usage), asked for
// at askedAt: have its numbers come in (every account fetched for it,
// usageFetchAt, has numbers from after), or is its minute over? The Recap
// then reads again: it read at once, before they came (as the widget's
// main.qml: usageCameIn and GNOME's logic.js)
export const USAGE_WAIT_MS = 75000;
export function usageCameIn(groups: Group[], askedAt: number, now: number): boolean {
  if (now - askedAt > USAGE_WAIT_MS) return true;
  const fetched = groups.filter((g) => g.usageFetchAt && g.usageFetchAt >= askedAt);
  return fetched.length > 0 && fetched.every((g) => !!g.limits && g.limits.updatedAt >= g.usageFetchAt!);
}

// An account's plan usage, also where it isn't shown (shareUsage)
function usageOf(g: Pick<Group, "limits" | "accountLimits">): Limits | null {
  return g.limits ?? g.accountLimits ?? null;
}

// The account VS Code's Claude runs on in this window: this computer's, or
// in a Remote-SSH window the host's (what its VS Code server's settings say)
export function claudeCodeGroup(groups: Group[], hosts: HostState[], info: ClaudeCodeInfo): Group | undefined {
  const current = hosts.find((h) => h.current);
  return current
    ? groups.find((g) => g.host === current.name && g.vscodeHere)
    : groups.find((g) => !g.host && claudeCodeHere(g, info));
}

// The 5-hour window shown next to the status bar item: the account VS Code's
// Claude runs on (preferId, from claudeCodeGroup: its numbers may show on
// another machine's copy, shareUsage), else the account with an active
// session, else the one with the freshest numbers.
export function panelWindow(groups: Group[], preferId?: string): { window: LimitWindow; group: Group } | null {
  const preferred = preferId ? groups.find((g) => g.id === preferId && g.limits?.windows.length) : undefined;
  if (preferred) return { window: preferred.limits!.windows[0], group: preferred };
  let best: { window: LimitWindow; group: Group } | null = null;
  let bestScore = -1;
  for (const g of groups) {
    if (!g.limits || !g.limits.windows.length || isAcp(g.agent)) continue; // (Claude's 5-hour one: another agent has none)
    const active = g.sessions.some((s) => s.state === "working" || s.state === "waiting");
    const score = (active ? 1e15 : 0) + (Number.isFinite(g.limits.updatedAt) ? g.limits.updatedAt : 0);
    if (score > bestScore) {
      bestScore = score;
      best = { window: g.limits.windows[0], group: g };
    }
  }
  return best;
}

export function maxFiveHour(groups: Group[]): number {
  let m = 0;
  for (const g of groups) for (const w of g.limits ? g.limits.windows : []) if (w.key === "five_hour") m = Math.max(m, w.pct);
  return m;
}

// "work · Team", or "lab: work" for an SSH host's account
// Why NAME can't be a new account (~/.claude-NAME; accounts.py says the same
// and checks again), or "". folders: the accounts' folders now (~/.claude-NAME)
export function accountNameProblem(name: string, folders: string[]): string {
  if (!name) return "Give the account a name";
  if (name === "default" || name === "main") return `${name} is taken: main is what ~/.claude is called, default marks the default account`;
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(name)) return "Up to 32 letters, digits, - and _, starting with a letter";
  if (folders.includes(`~/.claude-${name}`)) return `There's an account called ${name} already`;
  return "";
}

// An account's login, as its line says it: "not signed in", how it signed in when that isn't claude.ai ("signed in
// (console)"), else its email or name and its plan ("me@example.com · Max"); first: the line's first words, our own
// with a capital ("Not signed in"; an email stays as it is)
export function accountLogin(a: AccountInfo, first = false): string {
  const own = (text: string) => (first ? text.charAt(0).toUpperCase() + text.slice(1) : text);
  if (!a.loggedIn) return own("not signed in");
  if (a.method && a.method !== "claude.ai") return own(`signed in (${a.method})`);
  return [a.email || a.account || own("signed in"), a.plan].filter((t): t is string => !!t).join(" · ");
}

// Which Claude runs on an account: plain claude, and VS Code's Claude in VS Code's window (client "app": plain claude
// alone, VS Code's Claude being the default account's wherever VS Code is; the word is clientWords.ts's
// CLIENT_WORDS.vscode.claude, which a page can't import)
export function accountRuns(a: AccountInfo, client: "vscode" | "app"): string[] {
  return [...(a.main ? ["plain claude"] : []), ...(a.vscode && client === "vscode" ? ["VS Code's Claude"] : [])];
}

// An account in one line (Claude Accounts…' list): default, its login, which Claude runs on it, its chats, hidden.
// client: the window's
export function accountDetail(a: AccountInfo, client: "vscode" | "app" = "vscode"): string {
  return [...(a.default ? ["default"] : []), accountLogin(a), ...accountRuns(a, client), ...accountMore(a)].join(" · ");
}

// What an account's line ends with: the chats running on it, hidden
export function accountMore(a: AccountInfo): string[] {
  return [...(a.chats > 0 ? [a.chats === 1 ? "1 chat running" : `${a.chats} chats running`] : []), ...(a.hidden ? ["hidden"] : [])];
}

// What can be done to an account now, as the Plasma widget's Accounts page offers it (Claude Accounts…' quick pick
// keeps its own): Make Default a logged-in one that isn't the default (or is, while plain claude runs on another:
// ~/.claude links elsewhere), where something can be pointed at it and there's another account; Log In… one that
// isn't, Log Out… one that is with no chat running on it; Hide one that's neither hidden nor the default nor the last
// one shown, Show a hidden one; Remove… one accounts.py lets go; its claude-NAME command made or taken away. The app's
// settings page draws its buttons from it, and the core does nothing else
export function accountCan(a: AccountInfo, all: readonly AccountInfo[], at: { linked: boolean; canDefault: boolean }): Record<AccountAct, boolean> {
  const shown = all.filter((o) => !o.hidden).length;
  return {
    default: at.canDefault && all.length > 1 && a.loggedIn && (!a.default || (at.linked && !a.main)),
    login: !a.loggedIn,
    logout: a.loggedIn && a.chats === 0,
    remove: !a.notRemovable,
    hide: !a.hidden && !a.default && all.length > 1 && shown >= 2,
    show: !!a.hidden,
    command: !!a.commandName && !a.command,
    noCommand: !!a.commandName && a.command,
  };
}

export function groupLabel(g: Group): string {
  return g.host ? `${hostLabel(g.host)}: ${g.name}` : g.name;
}

/** An agent or account as New Chat and a chat's tag name it: another agent by its name; Claude with its account,
 * "Claude (work)", or just "Claude" while every Claude account there is (all) has one name */
export function agentTag(g: Pick<Group, "agent" | "agentName" | "name">, all: readonly Pick<Group, "agent" | "name">[]): string {
  if (isAcp(g.agent)) return g.agentName ?? g.name;
  return new Set(all.filter((x) => !isAcp(x.agent)).map((x) => x.name)).size > 1 ? `Claude (${g.name})` : "Claude";
}

/** A plan window that's nearly used up, as Talpy says it: "Claude (work): 92% of the 5-hour limit used". key: the
 * window, and whether it's full (a warning of its own); until: when it resets, 0 when that isn't known */
export interface UsageWarning { key: string; text: string; full: boolean; until: number }

// The plan windows at 90% or more, whichever agent's, each once (an account on several machines has the same ones);
// one that has reset since has none
export function highUsage(groups: Group[], now: number): UsageWarning[] {
  const out = new Map<string, UsageWarning>();
  for (const g of groups)
    for (const w of g.limits ? g.limits.windows : []) {
      if (w.pct < 90 || w.reset || (w.resetsAt !== null && w.resetsAt <= now)) continue;
      const who = agentTag(g, groups), full = w.pct >= 100;
      // (a Claude account by its id: the name shown for it changes once a host has another)
      const key = `${isAcp(g.agent) ? who : g.id}|${w.key}|${full ? "full" : "high"}`;
      const what = w.unit || `${w.label.replace(/^(\d+)h\b/, "$1-hour").replace(/^(\d+)d\b/, "$1-day")} limit`;
      if (!out.has(key)) out.set(key, { key, text: `${who}: ${Math.round(w.pct)}% of the ${what} used`, full, until: w.resetsAt ?? 0 });
    }
  return [...out.values()];
}

// A row's key: its account and conversation, so its pet, its notifications
// and whether you've seen it stay the same while the row changes (e.g. a
// background session's from running to finished, …/live to …/job). A chat
// open on two accounts has two; chatOf is the chat's.
export function petKeyOf(session: Pick<Session, "sessionId" | "key"> & { chatId?: string; profileDir?: string }, host?: string): string {
  return `${host ? `ssh:${host}|` : ""}${session.profileDir ?? ""}/${session.chatId || session.sessionId || session.key}`;
}

// The chat that waits longest for you (as chatsNeedingYou has them: the shortcut, Focus and the notifications)
export function firstWaiting(groups: Group[]): { session: Session; group: Group } | null {
  let first: { session: Session; group: Group } | null = null;
  for (const g of groups) for (const s of g.sessions) if (needsYou(s) && (!first || (s.since ?? 0) < (first.session.since ?? 0))) first = { session: s, group: g };
  return first;
}

// The chat the hero's headline is a button to: the one that waits longest, once a check answered (checkAnswered: the
// headline says so then; this computer's agents' chats alone while its check failed or is looking: none)
export function heroWaiting(status: Status | null | undefined, groups: Group[]): { session: Session; group: Group } | null {
  return checkAnswered(status, groups) ? firstWaiting(groups) : null;
}

export function reasonText(reason: string): string {
  switch (reason) {
    case "permission":
      return "Asks for permission";
    case "question":
      return "Has a question for you";
    case "network access":
      return "Asks for network access";
    case "goal approval":
      return "Proposes a goal";
    case "":
      return "Waiting for you";
    default:
      return reason;
  }
}

export function duration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

// "524 of 1,500 AI credits used"; "35% used" of a limit that doesn't say what it counts
export function limitUsed(w: LimitWindow): string {
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  return w.total ? `${n(w.used ?? 0)} of ${n(w.total)} ${w.unit ?? ""}`.trimEnd() + " used" : `${Math.round(w.pct)}% used`;
}

// Another agent's group's plan usage (types.ts AgentUsage); none where its machine doesn't say
export function agentUsageOf(g: Pick<Group, "agent" | "limits" | "limitsLogin"> | undefined): AgentUsage | undefined {
  if (!g || !isAcp(g.agent) || !g.limits?.windows.length) return undefined;
  return { window: g.limits.windows.reduce((a, w) => (w.pct > a.pct ? w : a)), login: g.limitsLogin ?? "", updatedAt: g.limits.updatedAt };
}

// What it says on hover: how much is used and when it resets, then whose it is and how old
export function agentUsageTitle(u: AgentUsage, now: number): string {
  const resets = !u.window.reset && u.window.resetsAt ? ` · ${resetText(u.window, now)}` : "";
  return `${limitUsed(u.window)}${resets}\n${[u.login ? `GitHub account ${u.login}` : "", planUsageText({ updatedAt: u.updatedAt, windows: [] }, "", now)].filter(Boolean).join(" · ")}`;
}

export function resetText(w: LimitWindow, now: number): string {
  if (w.reset) return "reset";
  if (!w.resetsAt) return "";
  // The last minute reads "<1m": a rounded "0m" looked stuck
  return `resets in ${w.resetsAt - now < 60000 ? "<1m" : duration(w.resetsAt - now)}`;
}

export function stateText(s: Pick<Session, "state" | "reason" | "since"> & { stopped?: Stop | null; held?: ChatHold | null; notRunning?: boolean }, now: number): string {
  if (s.held) return heldText(s.held, now); // (you put it aside)
  const since = s.since ? ` · ${duration(now - s.since)}` : "";
  const reason = s.reason ? ` · ${s.reason}` : "";
  if (s.stopped && (s.state === "idle" || s.state === "done")) {
    if (s.stopped.kind === "login") return "Login expired";
    if (s.stopped.kind === "network") return "Network blocked";
    if (s.stopped.kind === "update") return "Needs a Claude update";
    if (s.stopped.over) return s.stopped.moved ? "Moved · go on" : "Limit reset · go on";
    return s.stopped.resetsAt
      ? `Limit · resets in ${s.stopped.resetsAt - now < 60000 ? "<1m" : duration(s.stopped.resetsAt - now)}`
      : "Hit a usage limit";
  }
  if (s.notRunning) return NOT_RUNNING + since;
  switch (s.state) {
    case "waiting":
      return "Needs input" + reason;
    case "working":
      return "Working" + reason + since;
    case "done":
      return (s.reason === "failed" ? "Failed" : s.reason === "stopped" ? "Stopped" : "Done") + since;
    default:
      return (s.reason === "failed" ? "Failed" : "Idle") + since;   // (another agent's: its turn broke off)
  }
}

// (the unit by what it rounds to: 999,960 is "1.0M", not "1000.0k")
export function formatTokens(n: number): string {
  if (n >= 999.95e6) return (n / 1e9).toFixed(1) + "B";
  if (n >= 999.95e3) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
  return String(n);
}

// The dim line under an account's plan usage bars: how old the numbers are, and
// the host they're from when another machine's are newer (shareUsage); a
// fetch on its way (Refresh's, or while a chat works: fetchAt) says so
export function planUsageText(limits: Limits, from: string, now: number, fetchAt?: number | null): string {
  if (fetchingUsage(limits, now, fetchAt)) return "Fetching the plan usage…";
  if (!Number.isFinite(limits.updatedAt)) return "";
  const on = from ? `, ${hostWhere(from)}` : "";
  return now - limits.updatedAt < 60000 ? `Plan usage updated just now${on}` : `Plan usage as of ${duration(now - limits.updatedAt)} ago${on}`;
}

// A fetch of an account's plan usage started in the last 70 s, its numbers not in yet
export function fetchingUsage(limits: Limits | null | undefined, now: number, fetchAt?: number | null): boolean {
  return !!fetchAt && now - fetchAt < 70000 && (!limits || limits.updatedAt < fetchAt);
}

// Is Set Up Claude's Plan Usage Bars… worth offering (the view's ⋯ menu, the app's first start)? While one of a machine's
// Claude plan accounts (logged in, its numbers shown here) has no plan usage, or numbers older than Fetch plan usage
// older than (usageRefreshMinutes; its default when that's off) while one of its chats works: the status line's snippet
// would have brought them up to date, and Claude Code's fetch hasn't. Not while a fetch is on its way
export const USAGE_OLD_MINUTES = 5;
export function usageBarsWanted(groups: readonly Group[], now: number, refreshMinutes: number): boolean {
  const oldMs = (refreshMinutes > 0 ? refreshMinutes : USAGE_OLD_MINUTES) * 60000;
  return groups.some((g) => {
    if ((g.agent ?? CLAUDE_CODE.id) !== CLAUDE_CODE.id || !g.plan || g.loggedOut || g.limitsHidden) return false;
    if (fetchingUsage(g.limits, now, g.usageFetchAt)) return false;
    if (!g.limits || !g.limits.windows.length) return true;
    return now - g.limits.updatedAt > oldMs && g.sessions.some((s) => s.state === "working");
  });
}

// Is one of a machine's Claude Code accounts a plan's (logged in)? None (Claude Code not started yet, or API keys only):
// usageBarsWanted is false for want of an account, not because plan usage comes in (the app's first start says which)
export function planAccount(groups: readonly Group[]): boolean {
  return groups.some((g) => (g.agent ?? CLAUDE_CODE.id) === CLAUDE_CODE.id && !!g.plan && !g.loggedOut);
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return "just now";
  return `${duration(ms)} ago`;
}

// "high" ≥ 90 %, "medium" ≥ 70 %, else "low" (red / orange / accent)
export function usageLevel(pct: number): "high" | "medium" | "low" {
  return pct >= 90 ? "high" : pct >= 70 ? "medium" : "low";
}

// Characters that break a line, or reorder, hide or blank out text: control characters, the soft hyphen, the
// combining grapheme joiner, the Arabic letter mark, the Mongolian vowel separator, zero widths and direction marks,
// the line and paragraph separators, embeddings and overrides, word joiners and isolates, the Hangul fillers, the
// byte order mark, tags. (One list for every check of an agent's or a command's text: showControls, auth.ts.) Global:
// for replace and search only, never test or exec, whose lastIndex it would keep between calls
export const UNSEEN_CHARS =
  /[\x00-\x1f\x7f-\x9f\xad\u034f\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]/gu;

// The escapes showControls writes for these (any other: \xHH, \uHHHH, \u{HHHHH})
const SHOWN_CONTROLS: Readonly<Record<string, string>> = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };

// Text shown as it is, but its UNSEEN_CHARS (a line break inside a command's quoted word, a right-to-left override)
// written as escapes (\n, \x1b, \u202e, \u{e0041}): a command to confirm can't hide part of itself
export function showControls(text: string): string {
  return text.replace(UNSEEN_CHARS, (c) => {
    const named = SHOWN_CONTROLS[c];
    if (named) return named;
    const code = c.codePointAt(0)!;
    const hex = code.toString(16);
    return code < 0x100 ? `\\x${hex.padStart(2, "0")}` : code < 0x10000 ? `\\u${hex.padStart(4, "0")}` : `\\u{${hex}}`;
  });
}

// Text of several lines shown as it is, its lines kept, each with its other UNSEEN_CHARS written out (showControls), as
// a command to confirm is shown: an agent's step's title. One with none: the same text
export function showLines(text: string): string {
  return text.search(UNSEEN_CHARS) < 0 ? text : text.split("\n").map(showControls).join("\n");
}

// What's left as it is where text is drawn with its UNSEEN_CHARS marked: a tab, a line break, \r (a CRLF file's line
// end); a joiner or direction mark (ZWNJ, ZWJ, LRM, RLM) between two visible letters past ASCII, which an emoji's
// sequence, a script's joined letters or right-to-left prose need
const LAYOUT = new Set(["\t", "\n", "\r"]);
const JOINERS = new Set(["\u200c", "\u200d", "\u200e", "\u200f"]);
const EACH = new RegExp(UNSEEN_CHARS.source, "gu");
const ONE = new RegExp(`^(?:${UNSEEN_CHARS.source})$`, "u");
const SPACE = /\s/u;

// Whether the character before (back) or at i is a visible letter past ASCII: not ASCII, not a space of any kind, not
// one of what's framed or left as layout (a joiner between two hidden characters or spaces joins nothing)
function letterAt(text: string, i: number, back: boolean): boolean {
  if (i < 0 || i >= text.length) return false;
  const second = back && i > 0 && (text.charCodeAt(i) & 0xfc00) === 0xdc00 && (text.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  const code = text.codePointAt(second ? i - 1 : i)!;
  if (code <= 0x7f) return false;
  const c = String.fromCodePoint(code);
  return !SPACE.test(c) && !ONE.test(c);
}

// Where text has what's to be framed: their indices, in order (one pass over it; most text has none: [])
export function unseenAt(text: string): number[] {
  if (text.search(UNSEEN_CHARS) < 0) return [];
  const at: number[] = [];
  EACH.lastIndex = 0;
  for (let m = EACH.exec(text); m; m = EACH.exec(text)) {
    const c = m[0], i = m.index;
    if (!LAYOUT.has(c) && !(JOINERS.has(c) && letterAt(text, i - 1, true) && letterAt(text, i + 1, false))) at.push(i);
  }
  return at;
}

// Text as it is, with what the page frames in it (unseenAt) written as escapes: a prompt's words in a notification,
// which can draw no frame
export function showUnseen(text: string): string {
  let out = "", from = 0;
  for (const i of unseenAt(text)) {
    const c = String.fromCodePoint(text.codePointAt(i)!);
    out += text.slice(from, i) + showControls(c);
    from = i + c.length;
  }
  return from ? out + text.slice(from) : text;
}

// Another agent's text (or anything not to be trusted) as one line of at most max characters: its unseen characters
// (UNSEEN_CHARS) left out (one that breaks a line or spaces: a space), spaces run together, cut with "…" (never in a
// character's middle). Only the text's start is looked at (4 × max, never half a character): a text longer than that
// is cut, with "…", however short its start reads; one whose start has nothing to show is "" (a caller's own words
// then)
export function shortLine(text: string | null | undefined, max: number): string {
  if (!text) return "";
  const long = text.length > max * 4;
  let head = long ? text.slice(0, max * 4) : text;
  if (long && /[\ud800-\udbff]$/.test(head)) head = head.slice(0, -1);
  const line = head.replace(UNSEEN_CHARS, (c) => (/\s/.test(c) ? " " : "")).replace(/\s+/g, " ").trim();
  if (!line || (!long && line.length <= max)) return line;
  let end = Math.min(max - 1, line.length);
  const c = line.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return line.slice(0, end).trimEnd() + "…";
}

// Words as a list: "A", "A and B", "A, B and C"
export function wordList(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// The same quoting as Python's shlex.quote, so commands built here match the
// backend's.
export function shellQuote(s: string): string {
  if (s === "") return "''";
  if (/^[\w@%+=:,./-]+$/.test(s)) return s;
  return "'" + s.replace(/'/g, "'\"'\"'") + "'";
}

// Tooltip lines: the summary, then each account's limits
export function tooltipLines(groups: Group[], counts: Counts, hosts: HostState[]): string[] {
  const lines = [summaryText(counts)];
  for (const g of groups) {
    if (!g.limits) continue;
    lines.push(
      (g.host ? hostLabel(g.host) + ": " : "") + g.title + ": " + g.limits.windows.map((w) => `${w.label} ${Math.round(w.pct)}%`).join(" · "),
    );
  }
  const why = (h: HostState) => (h.stopped ? "stopped" : h.login ? "log in to check it" : h.unreachable ? "not reachable" : "couldn't be checked");
  for (const h of hosts) if (h.error) lines.push(`${hostLabel(h.name)}: ${why(h)}`);
  return lines;
}

// ---------------------------------------------------------------- live mode

// A running chat's live view (this computer's; views: by session id), or null
export function liveOf(s: Pick<Session, "pid" | "sessionId">, views: Record<string, LiveView> | undefined): LiveView | null {
  return liveMatch(s, views ? views[s.sessionId] : undefined);
}

// v, if it's the running chat's (its process's, not over)
export function liveMatch(s: Pick<Session, "pid">, v: LiveView | undefined): LiveView | null {
  return s.pid && v && (!v.pid || v.pid === s.pid) && v.state !== "ended" ? v : null;
}

// The newest of each running chat's views: the rows' (a check) and those
// the extension followed since (known); only the chats listed are kept
export function liveFromRows(groups: Group[], known: Record<string, LiveView>): Record<string, LiveView> {
  const out: Record<string, LiveView> = {};
  for (const g of groups) {
    for (const s of g.sessions) {
      if (!s.pid) continue;
      const mine = known[s.sessionId];
      const row = s.live ? { ...s.live, sessionId: s.sessionId, pid: s.pid } : null;
      const best = mine && (!row || (mine.at || 0) >= (row.at || 0)) ? mine : row;
      if (best) out[s.sessionId] = best;
    }
  }
  return out;
}

// views with the newer ones of these in (a view that ended goes); null: nothing new
export function withLive(views: Record<string, LiveView>, more: LiveView[]): Record<string, LiveView> | null {
  let next: Record<string, LiveView> | null = null;
  for (const v of more) {
    const id = v.sessionId;
    const old = id ? views[id] : undefined;
    if (!id || (old && (old.at || 0) >= (v.at || 0))) continue;
    next = next ?? { ...views };
    if (v.state === "ended") delete next[id];
    else next[id] = v;
  }
  return next;
}

// What a working chat does now: a background chat's own words for it
// (workingOn: Claude's line in its job, while new), else its live step when
// that's newer than what the last check read from its transcript (an edit
// with the lines it added and removed: "Editing parser.py +12 −3"), else that.
// Its own turn over, with only what it left running at work (turnOver): what that
// does now (backgroundDoing), never its job's line, which says the end of its last
// reply then, nor its last step; "" when that's nothing it can say (its commands: the
// caller's own words)
export function doingText(s: Pick<Session, "peek"> & Partial<Pick<Session, "turnOver" | "agents" | "workflows">> & { workingOn?: string },
                          live: LiveView | null): string {
  if (s.turnOver) return backgroundDoing(s);
  if (s.workingOn) return s.workingOn;
  const peek = s.peek;
  if (live && live.doing && (live.at || 0) >= (peek?.at || 0)) {
    const main = (live.steps || []).filter((st) => !st.agent);
    const last = main.length ? main[main.length - 1] : null;
    const counts = last && (last.intent || last.text) === live.doing && (last.add || last.del) ? ` +${last.add || 0} −${last.del || 0}` : "";
    return live.doing + counts;
  }
  return peek?.activity || "";
}

// What a chat's subagents and workflows do once its own turn is over: the running
// agent whose step is newest ("Review the parser: Bash: npm test"; with others running
// too, "3 agents · " before it), else the running workflow's name and phase ("review-
// changes · Verify · 2/3"); "" when none runs
export function backgroundDoing(s: Partial<Pick<Session, "agents" | "workflows">>): string {
  const running = (s.agents?.tree ?? []).filter((a) => a.status === "running");
  if (running.length) {
    const a = running.reduce((n, b) => ((b.updated ?? 0) > (n.updated ?? 0) ? b : n));
    const what = a.description || a.type;
    const text = a.activity ? `${what}: ${a.activity}` : what;
    return running.length > 1 ? `${running.length} agents · ${text}` : text;
  }
  const run = (s.workflows?.runs ?? []).find((r) => r.state === "running");
  return run ? [run.name, workflowProgressText(run)].filter(Boolean).join(" · ") : "";
}

// The ticker under the big Talpy: what each working chat does now
export interface TickerItem {
  key: string;
  name: string;
  text: string;
  host?: string;
  session: Session;
}

export function tickerItems(groups: Group[], views: Record<string, LiveView> | undefined): TickerItem[] {
  const out: TickerItem[] = [];
  for (const g of groups) {
    for (const s of g.sessions) {
      if (s.state !== "working") continue;
      const text = doingText(s, g.host ? null : liveOf(s, views));
      if (text) out.push({ key: petKeyOf(s, g.host), name: s.name, text, host: g.host, session: s });
    }
  }
  return out;
}

// One item at a time: a chat's new step shows at once when it's that chat's
// turn; another chat's waits dwellMs behind the one on show; with nothing
// new, the chats take turns every turnMs
export class TickerTurns {
  shown: TickerItem | null = null;
  shownAt = 0;
  private queue: string[] = [];
  private noted = new Map<string, string>();
  private items: TickerItem[] = [];

  constructor(readonly dwellMs = 1500, readonly turnMs = 4000) {}

  private show(item: TickerItem, now: number): void {
    if (!this.shown || this.shown.key !== item.key) this.shownAt = now;
    this.shown = item;
  }

  private advance(now: number): void {
    while (this.queue.length) {
      const next = this.items.find((it) => it.key === this.queue[0]);
      this.queue.shift();
      if (next) return this.show(next, now);
    }
    if (!this.items.length) {
      this.shown = null;
      return;
    }
    const at = this.shown ? this.items.findIndex((it) => it.key === this.shown?.key) : -1;
    this.show(this.items[(at + 1) % this.items.length], now);
  }

  // New items (a check, a step): what shows now
  update(items: TickerItem[], now: number): TickerItem | null {
    this.items = items;
    const keys = new Set(items.map((it) => it.key));
    this.queue = this.queue.filter((k) => keys.has(k));
    for (const it of items) {
      if (this.noted.get(it.key) === it.text) continue;
      this.noted.set(it.key, it.text);
      if (this.shown?.key !== it.key && !this.queue.includes(it.key)) this.queue.push(it.key);
    }
    for (const k of [...this.noted.keys()]) if (!keys.has(k)) this.noted.delete(k);
    const mine = this.shown ? items.find((it) => it.key === this.shown?.key) : undefined;
    if (mine) this.show(mine, now); // (its own new step: at once)
    else this.advance(now);
    return this.shown;
  }

  // The clock: another chat's turn when it's due
  tick(now: number): TickerItem | null {
    const on = now - this.shownAt;
    if (this.items.length > 1 && ((this.queue.length && on >= this.dwellMs) || on >= this.turnMs)) this.advance(now);
    return this.shown;
  }
}

// ---------------------------------------------------------------- a peek at a chat

// The line under a chat's folder: what it's doing (working), what it needs
// (waiting), why its turn failed, its result (a finished background session) or what its agent said
// last (your turn, done); live: its live view (live mode). One you put aside
// as it shows (shownState): what it asked, then, as what it said last
export function peekLine(
  s: Pick<Session, "state" | "detail" | "reason" | "peek" | "tasks"> & Partial<Pick<Session, "agent" | "agentName">> & { stopped?: Stop | null; held?: ChatHold | null },
  live: LiveView | null = null,
): { kind: "activity" | "needs" | "result" | "reply" | "recap" | "stopped"; text: string } | null {
  const peek = s.peek;
  const state = shownState(s);
  if (state === "working") {
    const what = doingText(s, live) || s.tasks?.current || "";
    return what ? { kind: "activity", text: `▸ ${what}` } : null;
  }
  if (state === "waiting") return { kind: "needs", text: s.detail || peek?.activity || reasonText(s.reason) };
  // what stopped it (a usage limit, an agent's error), then a background session's result,
  // Claude's recap of the chat, what was said last
  if (s.stopped) return { kind: "stopped", text: stopText(s.stopped) };
  if (state === "idle" && s.reason === "failed" && s.detail) return { kind: "stopped", text: s.detail };
  if ((state === "done" || s.held) && s.detail) return { kind: "result", text: s.detail };
  if (peek?.recap?.text) return { kind: "recap", text: `Recap: ${peek.recap.text.split("\n")[0]}` };
  return peek?.replyLine ? { kind: "reply", text: `${agentNameOf(s)}: ${peek.replyLine}` } : null;
}

// Something to unfold under the row: the last exchange, tasks or changed files
export function hasPeek(s: Pick<Session, "peek" | "tasks" | "changes"> & { stats?: Session["stats"] }): boolean {
  return !!(s.peek && (s.peek.prompt || s.peek.reply || s.peek.recap)) || !!s.tasks?.items.length || !!s.changes || !!s.stats;
}

// The peek line's tooltip: what a click on it shows or hides (open: shown now), each part only where the row unfolds
// it (PeekPanel.tsx): Claude's recap, your last prompt, who's reply (another agent's chat has its plan only), the
// tasks while the list has items, the changed files; else its numbers
export function peekTitle(s: Pick<Session, "peek" | "tasks" | "changes">, who: string, open: boolean): string {
  const p = s.peek;
  const parts = [
    ...(p?.recap?.text ? ["Claude's recap"] : []),
    ...(p?.prompt ? ["your last prompt"] : []),
    ...(p?.reply ? [`${who}'s reply`] : []),
    ...(s.tasks?.items.length ? ["the tasks"] : []),
    ...(s.changes ? ["the changed files"] : []),
  ];
  const what = parts.length ? parts.slice(0, -1).join(", ") + (parts.length > 1 ? " and " : "") + parts[parts.length - 1] : "the chat's numbers";
  return `Click to ${open ? "hide" : "show"} ${what}.`;
}

// ---------------------------------------------------------------- what stopped a chat

// The line under a chat that something stopped. The network: Cloudflare in front of Anthropic's API refused the network
// the request came from (Claude Code may say "Please run /login", which changes nothing). An old Claude Code: the
// version it needs when Claude's message names it.
export function stopText(stop: Stop): string {
  if (stop.kind === "login") return "Claude's login expired. Sign in again (/login), then tell it to go on.";
  if (stop.kind === "network")
    return "Blocked before it reached Anthropic (Cloudflare 403): a VPN or network issue, not your login. Tell it to go on later; Keep Going retries it.";
  if (stop.kind === "update") {
    const needs = /(\d+\.\d+\.\d+)\S* or (?:newer|later)/.exec(stop.text)?.[1];
    const what = /organization/i.test(stop.text) ? "older than your organization allows" : "too old for this model";
    return `Claude Code is ${what}${needs ? ` (it needs ${needs} or newer)` : ""}: update it (claude update), then tell it to go on.`;
  }
  if (stop.moved) return "It hit the usage limit of the account it was on before you moved it here: open it and tell Claude to go on.";
  if (stop.over) return "The limit it hit has reset: open it and tell Claude to go on.";
  return stop.text;
}

// What stopped a turn that isn't a usage limit, in a few words (a notice's title, the pet's line, the phone's text)
export function stopWords(kind: Exclude<Stop["kind"], "limit">): string {
  return kind === "login" ? "the login expired" : kind === "network" ? "the network blocked it" : "Claude Code needs an update";
}

// The accounts a chat can move to, each with its fullest plan limit, the one that would stop the chat there first (a
// weekly limit of one model's only for a chat on that model): the most room first, then those with no numbers, those
// with none left, and those not signed in
export function moveTargets(s: { model?: string | null } | undefined, accounts: Group[]): { group: Group; fullest: LimitWindow | null }[] {
  const model = (s?.model ?? "").toLowerCase();
  const counts = (w: LimitWindow): boolean => {
    const of = /^seven_day_(opus|sonnet|haiku)$/.exec(w.key)?.[1];
    return !of || !model || model.includes(of);
  };
  const list = accounts.map((group) => ({
    group, fullest: (usageOf(group)?.windows ?? []).filter(counts).reduce<LimitWindow | null>((a, w) => (a && a.pct >= w.pct ? a : w), null),
  }));
  const place = (t: (typeof list)[number]): number => (t.group.loggedOut ? 3 : !t.fullest ? 1 : t.fullest.pct >= 100 ? 2 : 0);
  return list.sort((a, b) => place(a) - place(b) || (a.fullest?.pct ?? 0) - (b.fullest?.pct ?? 0));
}

// When a chat a usage limit stopped can go on by itself (a minute after the
// limit resets: jump.py --queue-continue), in ms, or 0. Not one open in
// VS Code's Claude (its tab can't be ended), nor in a session it was resumed
// in, nor one at work again (talpy_den.py held_elsewhere).
export function goOnAt(s: { stopped?: Stop | null; chatId?: string; sessionId: string; cleared?: boolean; pid?: number | null; entrypoint?: string; state?: string }): number {
  const stop = s.stopped;
  if (!stop || stop.kind !== "limit" || stop.over || !stop.resetsAt || !(s.chatId || s.sessionId)) return 0;
  if (s.pid != null && (s.entrypoint === "claude-vscode" || s.state !== "idle" || (s.sessionId !== s.chatId && !s.cleared))) return 0;
  return stop.resetsAt + 60_000;
}

// The queued task that goes on with this chat (here, or on host), or null
// (not a reply waiting for its turn to end: that isn't a go-on)
export function queuedChat(status: Pick<Status, "queue"> | null, chatId: string, host?: string): QueuedTask | null {
  return (status?.queue ?? []).find((t) => !!t.chat && t.chat === chatId && !t.afterTurn && (t.host || "") === (host || "")) ?? null;
}

// Whether a reply queued for when a chat's turn ends still waits (s: the chat's row; none: not
// listed, it goes): while Claude's turn goes on, or it asks you something. Not while only what it
// runs in the background goes on after its turn (turnOver: commands, subagents, monitors,
// talpy_den.turn_over): Claude takes a message in at its prompt then, as Claude Code's own queue
// does in a terminal, and they go on. A terminal that takes no text waits for them too: it goes on
// in the background with your message only once its Claude is idle, and ending it sooner would end
// them. jump.py --start-queued looks again where the chat runs (pane.py turn_runs, the same rule).
// When a reply its chat's background service refused is tried again (its startAt), for Talpy Chat's
// "Tries again at 14:31": only while that's to come and it has no error (it waits for you then);
// else 0, and the line says "Sent when this turn ends". Plasma's main.qml queuedRetryAt: the same
// (both tested with tests/after_turn_cases.json's "retry")
export function queuedRetryAt(t: Pick<QueuedTask, "refused" | "error" | "startAt">, now: number): number {
  return t.refused && !t.error && t.startAt > now ? t.startAt : 0;
}

// Plasma's main.qml afterTurnWaits: the same (both tested with tests/after_turn_cases.json).
export function afterTurnWaits(s: Pick<Session, "state" | "turnOver" | "reply"> | null | undefined): boolean {
  return !!s && (s.state === "waiting" || (s.state === "working" && !(s.turnOver && s.reply !== "terminal")));
}

// Whether a queued task's line would only repeat a row: a chat's go-on whose
// chat is one of the account's rows, which says Goes on at … (SessionRow's
// goingOn); not one that failed (its line says why) nor a reply for when a
// turn ends. The queue lists only what no row shows.
export function onItsRow(t: QueuedTask, g: Pick<Group, "host" | "sessions">, status: Pick<Status, "queue"> | null): boolean {
  if (!t.chat || t.afterTurn || t.error) return false;
  return (g.sessions ?? []).some((s) => {
    const id = s.chatId || s.sessionId;
    return id === t.chat && (goOnAt(s) > 0 || !!s.stopped) && queuedChat(status, id, g.host)?.id === t.id;
  });
}

// What a queued task does, in a line; a chat's go-on names the chat as it's
// called now (its row's name in the status of its machine), else as queued
export function queuedWhat(t: QueuedTask, status?: Pick<Status, "groups"> | null): string {
  const name = (t.chat ? chatNameNow(status, t.chat) : "") || t.name;
  return t.chat ? `Go on with “${name || t.chat.slice(0, 8)}”` : t.planTitle ? `Carry out “${t.planTitle}”${t.prompt ? `: ${t.prompt}` : ""}` : t.prompt;
}

// " on work · Max": the account a queued go-on or task runs on (status: its machine's), where there's more than one, else ""
export function onAccount(account: string, status: Pick<Status, "canShare" | "groups"> | null | undefined): string {
  return account && shareAccounts(status).length > 1 ? ` on ${account}` : "";
}

// A chat's name as its row (or its line in Recent chats) has it now, or ""
export function chatNameNow(status: Pick<Status, "groups"> | null | undefined, chatId: string): string {
  for (const g of status?.groups ?? []) {
    const s = g.sessions.find((x) => x.chatId === chatId || x.sessionId === chatId);
    if (s?.name) return s.name;
  }
  for (const g of status?.groups ?? []) {
    const r = (g.recent ?? []).find((x) => x.sessionId === chatId);
    if (r?.name) return r.name;
  }
  return "";
}

// Times on the clock the settings say (talpyDen.clock: 24-hour, its default, "14:05", or 12-hour, "2:05 PM") and dates
// day first ("Sat 5 Dec"), whatever the system's language would give (an English one: "Dec 5, 2:05 PM"). Each page
// sets the clock before it draws: the host (the dashboard, from the settings), the dashboard's view (its settings), a
// chat's view (its page, then a "clock" message)
const two = (n: number) => String(n).padStart(2, "0");
let hour12 = false;
export function setClock(clock: string | undefined): void {
  hour12 = clock === "12h";
}
export const onHour12 = (): boolean => hour12;
export function clockText(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  return hour12 ? `${h % 12 || 12}:${two(d.getMinutes())} ${h < 12 ? "AM" : "PM"}` : `${two(h)}:${two(d.getMinutes())}`;
}
/** "5 Dec", or with the weekday "Fri 5 Dec" */
export function dateText(ms: number, weekday = false): string {
  const d = new Date(ms);
  return `${weekday ? WEEKDAYS[d.getDay()] + " " : ""}${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** A chat Claude moved to the background under a new id (its row's movedFrom), in a line, or "". */
export function movedText(s: Pick<Session, "movedFrom">): string {
  const m = s.movedFrom;
  if (!m) return "";
  return (m.at ? `Moved to the background at ${clockText(m.at)}: Claude goes on with it under a new id.`
    : "Moved to the background: Claude goes on with it under a new id.") + "\n\n";
}

export function dayText(d: Date): string {
  return dateText(d.getTime(), true);
}

// The days a task can start on later: today and the next six
export function laterDays(now: Date): string[] {
  const out: string[] = [];
  for (let i = 0; i < 7; i++) out.push(i === 0 ? "Today" : i === 1 ? "Tomorrow" : dayText(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)));
  return out;
}

// When a task picked for later starts (ms): `day` days after now's date, at
// `clock` ("9", "930", "9:30", "14:30"); 0 for no time, or one that has passed
export function laterAt(day: number, clock: string, now: Date): number {
  // (14:30, 1430 or 14; on the 12-hour clock 2:30 PM, 2:30pm, 2 p.m.)
  const m = /^(\d{1,2})(?::?(\d{2}))?(?:\s*([ap])\.?\s*m\.?)?$/i.exec(clock.trim());
  if (!m || +(m[2] ?? 0) > 59 || (m[3] ? +m[1] < 1 || +m[1] > 12 : +m[1] > 23)) return 0;
  const hour = m[3] ? (+m[1] % 12) + (m[3].toLowerCase() === "p" ? 12 : 0) : +m[1];
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, hour, +(m[2] ?? 0)).getTime();
  return at > now.getTime() ? at : 0;
}

// Days from now's date to ms's (0 today, 1 tomorrow)
function daysAway(ms: number, now: number): number {
  const d = new Date(ms);
  const t = new Date(now);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()) / 86_400_000);
}

// When a queued task starts, in words: "14:30" today, "tomorrow 09:00", "Fri 24 Oct 09:00"
export function startText(ms: number, now: number): string {
  const days = daysAway(ms, now);
  return days <= 0 ? clockText(ms) : days === 1 ? `tomorrow ${clockText(ms)}` : `${dayText(new Date(ms))} ${clockText(ms)}`;
}

// When a usage limit resets, for the title of its "resets in …"
export function resetAtText(ms: number, now: number): string {
  const days = daysAway(ms, now);
  return days <= 0 ? `Resets at ${clockText(ms)}` : days === 1 ? `Resets tomorrow at ${clockText(ms)}` : `Resets on ${dayText(new Date(ms))} at ${clockText(ms)}`;
}

// The chat (of host: an SSH host or a container) that keeps going, or null:
// this computer's status lists them all, a host's too (kept here, they go on from here)
export function keptChat(status: Pick<Status, "keep"> | null | undefined, chatId: string, host?: string): KeptChat | null {
  return status?.keep?.find((k) => k.chat === chatId && (k.host || "") === (host || "")) ?? null;
}

// A chat's colour (null: none) and Notify me (false: off, it never notifies), of host's chat or this computer's: this
// computer's status lists them all, an SSH host's chats' too (kept here, as its star); one not listed has no colour and
// Notify me on
export function chatMark(status: Pick<Status, "marks"> | null | undefined, chatId: string, host?: string): { color: ChatColor | null; notify: boolean } {
  const mark = status?.marks?.find((m) => m.chat === chatId && (m.host || "") === (host || ""));
  return { color: mark?.color ?? null, notify: mark?.notify !== false };
}

// Each chat colour as VS Code 1.147's colour picker has it (out/vs/sessions/sessions.desktop.main.js: changeColor):
// its words (out/nls.messages.json, the keys black … white of
// vs/workbench/contrib/sessions/browser/views/sessionGroupAppearancePicker), and the theme colour of its dot
const CHAT_COLOR_OF: Record<ChatColor, { name: string; theme: string }> = {
  black: { name: "Black", theme: "terminal.ansiBlack" },
  red: { name: "Red", theme: "terminal.ansiRed" },
  green: { name: "Green", theme: "terminal.ansiGreen" },
  yellow: { name: "Yellow", theme: "terminal.ansiYellow" },
  blue: { name: "Blue", theme: "terminal.ansiBlue" },
  magenta: { name: "Magenta", theme: "terminal.ansiMagenta" },
  cyan: { name: "Cyan", theme: "terminal.ansiCyan" },
  white: { name: "White", theme: "terminal.ansiWhite" },
};

// A chat colour's name, VS Code's word for it: "Red"
export function colorName(c: ChatColor): string {
  return CHAT_COLOR_OF[c].name;
}

// Its theme colour as a CSS variable, as VS Code's webviews get theme colours (the id's dots as dashes):
// "var(--vscode-terminal-ansiRed)"
export function colorVar(c: ChatColor): string {
  return `var(--vscode-${CHAT_COLOR_OF[c].theme.replace(/\./g, "-")})`;
}

// The colours of the dashboard's filter (machine.ts ChatFilter):
// whether a chat (by its id, of host or this computer) shows. An empty filter shows every chat; else only the chats
// given one of its colours (one with none never shows)
export function colorShown(status: Pick<Status, "marks"> | null | undefined, chatId: string, host: string | undefined,
                           filter: readonly ChatColor[]): boolean {
  if (!filter.length) return true;
  const { color } = chatMark(status, chatId, host);
  return color !== null && filter.includes(color);
}

// The Focus view's heading over what needs you: needs, the chats it lists; filtered: a filter is on, so others may (the
// bar over it says how many)
export function focusNeedsText(needs: number, filtered = false): string {
  return needs === 0 ? (filtered ? "No matching chat needs you" : "Nothing needs you") : needs === 1 ? "Needs you" : `${needs} need you`;
}

// Kept chats and queued tasks of SSH hosts and containers that aren't shown
// (not picked, or containers while Show containers is off): they go on all
// the same, from here over ssh, so the list says so where the hosts go
// (UnseenLines): a kept chat with its queued go-on, then the other tasks
export interface UnseenItem {
  host: string;
  name: string;
  kept: KeptChat | null;
  task: QueuedTask | null;
}
export function unseenHostItems(status: Pick<Status, "keep" | "queue"> | null | undefined, shown: string[]): UnseenItem[] {
  const out: UnseenItem[] = [];
  const queue = status?.queue ?? [];
  for (const k of status?.keep ?? []) {
    if (!k.host || shown.includes(k.host)) continue;
    const task = queue.find((t) => t.chat === k.chat && (t.host || "") === k.host && !t.afterTurn) ?? null;
    out.push({ host: k.host, name: k.name || k.chat.slice(0, 8), kept: k, task });
  }
  for (const t of queue)
    if (t.host && !shown.includes(t.host) && !out.some((x) => x.task === t))
      out.push({ host: t.host, name: t.chat ? t.name || t.chat.slice(0, 8) : "", kept: null, task: t });
  return out;
}

// Whether an SSH host or a container that isn't shown can be checked at a quieter pace: by its answer
// (result), none of its chats that keep going works or waits for you there, and nothing is queued for it
// here; nothing of it can hit a limit meanwhile (Plasma's main.qml: unseenQuietOf)
export function unseenQuiet(result: Pick<Status, "groups"> | null | undefined, status: Pick<Status, "keep" | "queue"> | null | undefined, host: string): boolean {
  if ((status?.queue ?? []).some((t) => (t.host || "") === host)) return false;
  const kept = new Set((status?.keep ?? []).filter((k) => (k.host || "") === host).map((k) => k.chat));
  return !(result?.groups ?? []).some((g) =>
    (g.sessions ?? []).some((s) => (kept.has(s.chatId || s.sessionId) || kept.has(s.sessionId)) && (s.state === "working" || s.state === "waiting")));
}

// What a chat that keeps going does, for its tag's title
export function keptTitle(kept: KeptChat): string {
  return [
    "Keeps going after every usage limit, until you switch it off: when a usage limit stops it, it goes on by itself in the background a minute after the limit resets, in the permission mode it had, and again after every later one; a turn of it that ends by itself doesn't end it. When a go-on doesn't take or its turn breaks off (the connection lost), it tries again a few times.",
    kept.error || kept.note,
    "Click to switch Keep Going off (a go-on that's queued already stays).",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// When the usage limit an account is at resets (the latest of its full
// windows, or of one at the usage cap, else of the chats a limit stopped), or null
export function limitReset(g: Pick<Group, "limits" | "accountLimits" | "sessions" | "cap">, now: number): { at: number; label: string } | null {
  let best: { at: number; label: string } | null = null;
  for (const w of usageOf(g)?.windows ?? []) if (w.pct >= 95 && w.resetsAt && (!best || w.resetsAt > best.at)) best = { at: w.resetsAt, label: w.label };
  if (g.cap && (!best || g.cap.resetsAt > best.at)) best = { at: g.cap.resetsAt, label: g.cap.label };
  if (!best)
    for (const s of g.sessions)
      if (s.stopped?.kind === "limit" && !s.stopped.over && s.stopped.resetsAt && (!best || s.stopped.resetsAt > best.at))
        best = { at: s.stopped.resetsAt, label: "" };
  return best && best.at > now ? best : null;
}

// An account's queued tasks (on this computer, or on its SSH host)
export function queuedFor(status: Pick<Status, "queue"> | null | undefined, g: Pick<Group, "host" | "profileKeys">): QueuedTask[] {
  return (status?.queue ?? []).filter((t) => (t.host || "") === (g.host || "") && (g.profileKeys ?? []).includes(t.profile));
}

// "Also changed by “Renames”: src/parser.py", one line per other chat
export function overlapText(overlaps: Overlap[]): string {
  return overlaps
    .map((o) => `Also changed by “${o.name}”${o.count > 1 ? ` (${o.count} files)` : ""}: ${o.files.join(", ")}${o.count > o.files.length ? " …" : ""}`)
    .join("\n");
}

// ---------------------------------------------------------------- permission mode

// A chat's permission mode as its tag says it ("" when it isn't known; the
// default is Claude's manual mode)
export function modeText(mode: string | null | undefined): string {
  switch (mode) {
    case "default":
      return "Manual mode";
    case "plan":
      return "Plan mode";
    case "acceptEdits":
      return "Accept edits";
    case "auto":
      return "Auto mode";
    case "bypassPermissions":
      return "Bypass permissions";
    case "dontAsk":
      return "Don't ask";
    case "":
    case null:
    case undefined:
      return "";
    default:
      return mode;
  }
}

export function modeHint(mode: string | null | undefined): string {
  switch (mode) {
    case "plan":
      return "Plan mode: Claude looks around and writes a plan, and changes nothing until you approve it.";
    case "acceptEdits":
      return "Claude edits files without asking; other actions still ask you.";
    case "auto":
      return "Auto mode: Claude goes ahead with what it judges safe, and asks you about the rest.";
    case "bypassPermissions":
      return "Claude runs everything without asking.";
    case "dontAsk":
      return "What isn't allowed already is refused, without asking you.";
    case "default":
      return "Manual mode: Claude asks you before it edits a file or runs a command you haven't allowed. Shift+Tab in the chat changes it.";
    default:
      return "Shift+Tab in the chat changes it.";
  }
}

// Talpy Den changes a chat's permission mode from its tag (pane.py --set-options --permission-mode): a background
// chat's, one that runs on a Claude Code it knows (bgStop: Shift+Tab pressed in it) or one at rest (from its next
// message). A terminal's or VS Code's Claude panel's: Shift+Tab there
export function modeSwitch(s: { kind?: string; pid?: number | null; bgStop?: boolean } | null | undefined): boolean {
  return !!s && s.kind === "bg" && (s.pid == null || !!s.bgStop);
}

// The modes its tag offers: Shift+Tab's round, without bypass permissions (Claude offers it only in a chat started
// with it allowed)
export const MODE_PICKS = ["default", "acceptEdits", "plan", "auto"] as const;

// Its mode tag's tooltip (a row's, Talpy Chat's header's); canSwitch: a click picks another (modeSwitch)
export function modeTagTitle(mode: string | null | undefined, canSwitch: boolean): string {
  return `Permission mode: ${modeText(mode)}\n${modeHint(mode)}` + (canSwitch ? "\nClick to change it." : "");
}

// ---------------------------------------------------------------- plans

// One of an account's plans, found by its key, as the extension knows it now
// (never what the page sent): {plan, group}, or null when it's gone
export function findPlan(status: Status | null, hosts: HostState[], host: unknown, groupId: unknown, key: unknown): { plan: PlanItem; group: Group } | null {
  if (typeof key !== "string" || !key || typeof groupId !== "string" || (host !== undefined && host !== null && typeof host !== "string")) return null;
  const where = host ? hosts.find((h) => h.name === host)?.result : status;
  const group = where?.groups.find((g) => g.id === groupId);
  const plan = [...(group?.plans ?? []), ...(group?.starredPlans ?? [])].find((p) => p.key === key);
  return plan && group ? { plan, group: host ? { ...group, host: host as string } : group } : null;
}

// What Hide leaves out, kind by kind: [one, several, in a title]
export type HiddenKind = "chats" | "plans" | "memories" | "projects";
export const HIDDEN_NOUNS: Record<HiddenKind, [string, string, string]> = {
  chats: ["chat", "chats", "Chats"],
  plans: ["plan", "plans", "Plans"],
  memories: ["memory", "memories", "Memories"],
  projects: ["project", "projects", "Projects"],
};

// How many of a kind a machine's status says are hidden
export function hiddenCount(status: Pick<Status, "dismissed" | "hiddenPlans" | "hiddenMemories" | "hiddenProjects"> | null | undefined, kind: HiddenKind): number {
  if (!status) return 0;
  return (kind === "chats" ? status.dismissed : kind === "plans" ? status.hiddenPlans : kind === "memories" ? status.hiddenMemories : status.hiddenProjects) ?? 0;
}

// One of an account's memories, by its key, as the extension knows it
export function findMemory(status: Status | null, hosts: HostState[], host: unknown, groupId: unknown, key: unknown): { memory: Memory; group: Group } | null {
  if (typeof key !== "string" || !key || typeof groupId !== "string" || (host !== undefined && host !== null && typeof host !== "string")) return null;
  const where = host ? hosts.find((h) => h.name === host)?.result : status;
  const group = where?.groups.find((g) => g.id === groupId);
  const memory = [...(group?.memories ?? []), ...(group?.instructions ?? [])].find((m) => m.key === key);
  return memory && group ? { memory, group: host ? { ...group, host: host as string } : group } : null;
}

// ---------------------------------------------------------------- the Projects tab's
// Its chats, plans and memories are this computer's, from week.py
// --projects, or an SSH host's (week.py --projects --on HOST, read there),
// with the other agents' chats put in (projects.ts withAgentChats): the
// extension finds the one a click names in what it last read of that
// machine, and its account in that machine's status

// The account a project's chat, plan or memory is on, in its machine's status
export function groupOfProfile(status: Pick<Status, "groups"> | null | undefined, profileDir: string): Group | undefined {
  return status?.groups.find((g) => (g.profileKeys ?? []).includes(profileDir));
}

export function findProjectChat(data: Pick<ProjectsData, "projects"> | null | undefined, key: unknown, host?: string): ChatRef | null {
  if (typeof key !== "string" || !key) return null;
  for (const p of data?.projects ?? []) for (const c of p.chats ?? []) if (c.key === key) return recentRef(c, host);
  return null;
}

// (status: the machine's, host's when it's an SSH host's)
export function findProjectPlan(data: Pick<ProjectsData, "projects"> | null | undefined, status: Status | null | undefined, key: unknown, host?: string):
    { plan: PlanItem; group: Group } | null {
  if (typeof key !== "string" || !key) return null;
  const plan = (data?.projects ?? []).flatMap((p) => p.plans ?? []).find((x) => x.key === key);
  const group = plan ? groupOfProfile(status, plan.profileDir) : undefined;
  return plan && group ? { plan, group: host ? { ...group, host } : group } : null;
}

export function findProjectMemory(data: Pick<ProjectsData, "projects"> | null | undefined, status: Status | null | undefined, key: unknown, host?: string):
    { memory: Memory; group: Group } | null {
  if (typeof key !== "string" || !key) return null;
  const memory = (data?.projects ?? []).flatMap((p) => p.memories ?? []).find((m) => m.key === key);
  const group = memory ? groupOfProfile(status, memory.profileDir) : undefined;
  return memory && group ? { memory, group: host ? { ...group, host } : group } : null;
}

// A line's folder inside a project: only its part below the project's
// folder ("server" for ~/repos/api/server in ~/repos/api), nothing for the
// project's folder itself; outside a project (or outside its folder), short
export function folderIn(folder: string, project: string, short: string): string {
  if (!project || !folder) return short;
  if (folder === project) return "";
  return folder.startsWith(project + "/") ? folder.slice(project.length + 1) : short;
}

// The chats listed as an account's or agent's chats now (open, or kept for
// the record), by their chatIdKey: not again under a project's Chats
export function listedChats(groups: Pick<Group, "sessions">[]): Set<string> {
  const ids = new Set<string>();
  for (const g of groups) for (const s of g.sessions) for (const id of [s.chatId, s.sessionId, s.jobSessionId]) if (id) ids.add(chatIdKey(s.profileDir, id));
  return ids;
}

// ---------------------------------------------------------------- lists a page at a time
// Recent chats, ★ Starred chats and plans, and an opened project's chats,
// plans and memories show a page at a time (as many as the Recent chats
// setting, 5 when it's 0); "Show N More" adds the next page; folded again,
// a list shows its first page. The status lists a page more recent chats
// than show (so the next page is there at once) and counts them all
// (recentCount); past that a check that lists more is run once for the
// account (Dashboard.recentMore).

export function pageSizeOf(recentChats: number): number {
  return recentChats > 0 ? Math.round(recentChats) : 5;
}

// ---------------------------------------------------------------- chats Talpy Chat has open
//
// The dashboard lists every chat Talpy Chat has open (its windows, its tabs and side bar in VS Code, the app's tiles:
// ViewState.open), as VS Code's Open Editors lists every editor open: one Claude runs has its row; one it doesn't has a
// row of its own, "Not running", which goes when its Talpy Chat closes (back to Recent chats), or when Claude runs it
// again (its own row in its place). Hide and Delete close its Talpy Chat too. The page's, never the core's state: the
// badge, the notifications and Talpy Chat's own lookups see only the chats Claude runs

export const NOT_RUNNING = "Not running";
// (its state's tooltip, and its place tag's: where it's open)
export function notRunningTip(s: Pick<Session, "agent" | "agentName">): string {
  return `${agentNameOf(s)} isn't running this chat. It's listed while Talpy Chat has it open: your next message there continues it${isAcp(s.agent) ? "" : " in the background"}. ` +
    "Closing it in Talpy Chat takes it off this list.";
}
export const notRunningWhere = (s: Pick<Session, "agent" | "agentName">) => ({ tag: "Talpy Chat", title: `Open in Talpy Chat\n${notRunningTip(s)}` });

// The chats Talpy Chat has open on host (an SSH host or a container; none: this computer) that no row of groups (its
// machine's accounts) lists, each with the account that lists it: the one whose Recent or ★ Starred chats have it,
// else the one of its profile (none: an account not shown, it isn't listed). A chat is known by its chatIdKey, and
// looked for in the groups of its own kind (Claude's accounts, or its agent's): a claude-acp chat, which has the id of
// the Claude chat it is, is never that Claude chat, nor the other way round
function openUnlisted(open: readonly OpenChat[] | undefined, groups: readonly Group[], host: string | undefined): { o: OpenChat; g: Group; line: RecentChat | undefined }[] {
  const out: { o: OpenChat; g: Group; line: RecentChat | undefined }[] = [];
  const lineIn = (g: Group, key: string) => [...(g.recent ?? []), ...(g.starred ?? [])].find((c) => chatIdKey(c.profileDir, c.sessionId) === key);
  for (const o of open ?? []) {
    const key = chatIdKey(o.profileDir, o.chatId);
    if ((o.host || "") !== (host || "") || out.some((x) => chatIdKey(x.o.profileDir, x.o.chatId) === key)) continue;
    const agent = isAcp(o.profileDir as AgentId);
    const mine = groups.filter((g) => (agent ? ofAgent(g, o.profileDir) : !isAcp(g.agent)));
    const same = (s: Session, id: string | null | undefined) => !!id && chatIdKey(s.profileDir, id) === key;
    if (mine.some((g) => (g.sessions ?? []).some((s) => same(s, s.chatId) || same(s, s.sessionId) || same(s, s.movedFrom?.id)))) continue;
    const g = mine.find((x) => !!lineIn(x, key)) ?? mine.find((x) => x.chatProfile === o.profileDir || (x.profileKeys ?? []).includes(o.profileDir));
    if (g) out.push({ o, g, line: lineIn(g, key) });
  }
  return out;
}

// group's rows for the chats Talpy Chat has open that Claude doesn't run (openUnlisted), after its own: made from its
// Recent or Starred line (its key, so the core knows it by that), else from what Talpy Chat knows of it (its key
// "…/open", OpenChat's). Another agent's chat is that agent's row, as its running row is
export function openRows(open: readonly OpenChat[] | undefined, groups: readonly Group[], group: Group, host: string | undefined): Session[] {
  return openUnlisted(open, groups, host).filter((x) => x.g.id === group.id).map(openRow);
}
function openRow({ o, g, line: c }: { o: OpenChat; g: Group; line: RecentChat | undefined }): Session {
  return {
    key: c?.key ?? o.key, profileDir: c?.profileDir ?? o.profileDir, sessionId: o.chatId, chatId: o.chatId,
    ...(isAcp(o.profileDir as AgentId) ? { agent: o.profileDir as AgentId, ...(g.agentName ? { agentName: g.agentName } : {}) } : {}),
    ...(c?.starred ? { starred: true } : {}),
    pid: null, name: c?.name || o.name || o.chatId.slice(0, 8), cwd: c?.cwd ?? o.cwd, cwdShort: c?.cwdShort ?? o.cwdShort,
    profile: c?.profile ?? "", kind: "chat", entrypoint: "", state: "idle", reason: "", waitingFor: "", detail: "",
    since: c?.lastActive ?? null, startedAt: null, context: null, model: null, costUsd: null, agents: null, shared: null,
    jobId: null, jobSessionId: null, stopped: c?.stopped ?? null, changes: c?.changes ?? null, review: c?.review ?? null,
    openCommand: c?.openCommand ?? o.openCommand ?? null, notRunning: true, ...(o.closed ? { closed: true } : {}),
  };
}

// The row of one of them (openRows') and its account, for its Talpy Chat's own menu; none: an account not shown
export function openRowOf(o: OpenChat, groups: readonly Group[], host: string | undefined): { session: Session; group: Group } | null {
  const [x] = openUnlisted([o], groups, host);
  return x ? { session: openRow(x), group: x.g } : null;
}

// The chats of host's that Talpy Chat has open and a row of their own lists (openRows), by their chatIdKey, to leave
// out of Recent chats and ★ Starred chats: each chat listed once
export function openListed(open: readonly OpenChat[] | undefined, groups: readonly Group[], host: string | undefined): Set<string> {
  return new Set(openUnlisted(open, groups, host).map((x) => chatIdKey(x.o.profileDir, x.o.chatId)));
}

// An account's Recent chats, what a bigger check listed of them (more) and its ★ Starred chats, without the ones listed
// above (openListed, by chatIdKey); its count one less for each it had. gone: how many of its Recent lines (its own and
// more's) it left out, what a bigger check is asked for more by
export function withoutListed(group: Pick<Group, "recent" | "recentCount" | "starred">, more: RecentMore | null | undefined, listed: ReadonlySet<string>):
    { group: Pick<Group, "recent" | "recentCount" | "starred">; more: RecentMore | null | undefined; gone: number } {
  if (!listed.size) return { group, more, gone: 0 };
  const keep = (c: RecentChat) => !listed.has(chatIdKey(c.profileDir, c.sessionId));
  const recent = group.recent ?? [];
  const extra = more ? more.recent.filter((c) => !recent.some((r) => r.sessionId === c.sessionId)) : [];
  const gone = [...recent, ...extra].filter((c) => !keep(c)).length;
  return {
    group: { ...group, recent: recent.filter(keep), ...(group.recentCount !== undefined ? { recentCount: Math.max(0, group.recentCount - gone) } : {}),
             ...(group.starred ? { starred: group.starred.filter(keep) } : {}) },
    // (a bigger check that listed fewer than it was asked for has them all: asked for as many fewer as it lists)
    more: more ? { recent: more.recent.filter(keep), asked: Math.max(0, more.asked - more.recent.filter((c) => !keep(c)).length) } : more,
    gone,
  };
}

// An account's recent chats as a check that listed more has them: asked, how many it was asked for
export interface RecentMore {
  recent: RecentChat[];
  asked: number;
}

// An account's Recent chats with pages of them shown: all there are of them
// here (the status', then more's past those, each once), how many there are
// in all (a check that listed fewer than it was asked for has them all),
// how many show, and how many a check should list for the next page (0: it's
// here, or there's none)
export function recentPage(group: Pick<Group, "recent" | "recentCount">, more: RecentMore | null | undefined, pages: number, size: number):
    { all: RecentChat[]; count: number; shown: number; fetch: number } {
  const recent = group.recent ?? [];
  let all = recent;
  if (more) {
    const listed = new Set(recent.map((c) => c.sessionId));
    all = recent.concat(more.recent.filter((c) => !listed.has(c.sessionId)));
  }
  const count = more && more.recent.length < more.asked ? all.length : Math.max(group.recentCount ?? 0, recent.length);
  const wanted = Math.min(count, size * (pages + 1));
  return { all, count, shown: Math.min(all.length, size * pages), fetch: all.length < wanted ? wanted : 0 };
}

// A paged list's title: "Recent chats (5 of 23)", all of them shown "Recent chats (23)"
export function pagedTitle(title: string, shown: number, count: number): string {
  return shown < count ? `${title} (${shown} of ${count})` : `${title} (${count})`;
}

// Its "Show N More" (N: the next page's) and that button's tooltip
export function moreText(shown: number, count: number, size: number): string {
  return `Show ${Math.min(size, count - shown)} More`;
}

export function moreTitle(shown: number, count: number): string {
  return `${shown} of ${count} show. Folded again, the list shows its first ones again.`;
}

// What goes on in each project now: each open chat in one project only, the
// one that lists it (a worktree's folder may be anywhere), else the
// closest one whose folder holds the chat's (a chat in ~/repos/app is app's,
// not also ~/repos's and ~'s when chats once ran there too); by project path
export function openChatsByProject(projects: { path: string; chats?: Pick<RecentChat, "profileDir" | "sessionId">[] }[], sessions: Session[]): Map<string, Session[]> {
  const out = new Map<string, Session[]>();
  const listing = new Map<string, string>(sessions.map((s) => [markIdOf(s), ""]));
  for (const p of projects)
    for (const c of (p.path && p.chats) || []) {
      const id = chatIdKey(c.profileDir, c.sessionId);
      if (listing.has(id)) listing.set(id, p.path);
    }
  for (const s of sessions) {
    let best = listing.get(markIdOf(s)) ?? "";
    if (!best) for (const p of projects)
      if (p.path && p.path.length > best.length && !!s.cwd && (s.cwd === p.path || s.cwd.startsWith(p.path + "/")))
        best = p.path;
    if (best) (out.get(best) ?? out.set(best, []).get(best)!).push(s);
  }
  return out;
}

// An opened project's lists, pages of each shown: its chats (not the ones
// listed as an account's or agent's chats now), plans and memories; tagged: each line
// says whose it is (the project is on several accounts or agents)
export function projectLists(p: ProjectRow, listed: Set<string>, pages: { chats?: number; plans?: number; memories?: number }, size: number) {
  const chats = (p.chats ?? []).filter((c) => !listed.has(chatIdKey(c.profileDir, c.sessionId)));
  const plans = p.plans ?? [];
  const memories = p.memories ?? [];
  const shown = (n: number, pagesShown = 1) => Math.min(n, size * pagesShown);
  return {
    chats, chatsShown: shown(chats.length, pages.chats),
    plans, plansShown: shown(plans.length, pages.plans),
    memories, memoriesShown: shown(memories.length, pages.memories),
    tagged: (p.accounts ?? []).length > 1,
  };
}


export function taskMark(status: string): string {
  return status === "completed" ? "✓" : status === "in_progress" ? "▸" : "○";
}

export function tasksTitle(t: TaskProgress): string {
  const head = `Tasks: ${t.done} of ${t.total} done` + (t.current ? ` · now: ${t.current}` : "");
  return [head, ...t.items.map((i) => `${taskMark(i.status)} ${i.subject}`)].join("\n");
}

// The tag's text: "±3" (the widget's)
export function changesTag(c: ChangeSummary): string {
  return `±${c.count}`;
}

// (a click opens its Review tab in Talpy Chat; pending: not marked reviewed since it last changed files, the tag
// highlighted; agent: another agent's chat, whose steps say what they changed: nothing to undo or commit from here)
export function changesTitle(c: ChangeSummary, host?: string, pending = false, agent = false): string {
  const more = c.count > c.files.length ? `\n…and ${c.count - c.files.length} more` : "";
  const what = agent
    ? "\nClick to review them in Talpy Chat: each file's changes in this chat."
    : host
    ? "\nClick to review them in Talpy Chat: each file's changes against how it was before the chat, to undo or commit."
    : "\nClick to review them in Talpy Chat: each file's changes against how it was before the chat, to undo or commit, or all of them in VS Code's changes view.";
  const seen = pending ? "\nNot marked reviewed yet (the Review tab's Mark Reviewed)." : "";
  return `${plural(c.count, "%1 file changed", "%1 files changed")}:\n${c.files.join("\n")}${more}${what}${seen}`;
}

// ---------------------------------------------------------------- usage forecast

// "5h full in 1h 20m at this pace, 45m before it resets", when a plan window
// would run out before it resets
export function forecastWarning(w: LimitWindow, now: number): string {
  const f = w.forecast;
  if (!f || f.fullAt === null || !w.resetsAt || w.reset) return "";
  return `${w.label} full in ${duration(f.fullAt - now)} at this pace, ${duration(w.resetsAt - f.fullAt)} before it resets`;
}

export function forecastTitle(w: LimitWindow, now: number): string {
  const f = w.forecast;
  if (!f || w.reset) return "";
  const when = (ms: number) => (ms - now > 20 * 3600000 ? `${WEEKDAYS[new Date(ms).getDay()]} ${clockText(ms)}` : clockText(ms));
  const lines = [f.basis === "hour" ? `Your pace over the last hour: ${f.rate.toFixed(1)}% an hour.` : `Your pace in this window so far: ${f.rate.toFixed(1)}% an hour.`];
  if (f.fullAt !== null && w.resetsAt) lines.push(`At this pace it runs out at ${when(f.fullAt)}, ${duration(w.resetsAt - f.fullAt)} before it resets.`);
  else if (w.pct < 100) lines.push(`At this pace: about ${Math.round(f.atReset)}% when it resets (the faded part of the bar).`);
  lines.push(`An even pace through the window would be at ${Math.round(f.evenPct)}% by now (the mark).`);
  return lines.join("\n");
}

// ---------------------------------------------------------------- the chat that needs you

// A chat's key as the transition tracker keeps it ("ssh:<host>|…" for a host's)
export function trackKey(s: Pick<Session, "sessionId" | "key"> & { chatId?: string; profileDir?: string }, host?: string): string {
  return petKeyOf(s, host);
}

export interface ChatSpot {
  id: string; // trackKey
  session: Session;
  host?: string;
}

// The chats that need you, most urgent first: the waiting ones (the one
// waiting longest first), then the ones that finished a turn you haven't
// looked at yet (unseen: trackKey -> when; newest first)
// The Activity Bar badge, as the Plasma panel's: the chats that need you,
// else the ones that finished since you last looked; its tooltip says which
export function badgeOf(waiting: number, finished: number): { value: number; tooltip: string } | undefined {
  if (waiting > 0) return { value: waiting, tooltip: `${waiting} chat${waiting === 1 ? " needs" : "s need"} you` };
  if (finished > 0) return { value: finished, tooltip: `${finished} chat${finished === 1 ? "" : "s"} finished` };
  return undefined;
}

export function chatsNeedingYou(groups: Group[], unseen: ReadonlyMap<string, number>): ChatSpot[] {
  const waiting: ChatSpot[] = [];
  const finished: { spot: ChatSpot; at: number }[] = [];
  const seen = new Set<string>();
  for (const g of groups)
    for (const s of g.sessions) {
      const spot = { id: trackKey(s, g.host), session: s, host: g.host };
      if (seen.has(spot.id)) continue; // the chat's most urgent row came first
      seen.add(spot.id);
      if (needsYou(s)) waiting.push(spot); // (not one you put aside)
      else if (unseen.has(spot.id) && (s.state === "idle" || s.state === "done")) finished.push({ spot, at: unseen.get(spot.id)! });
    }
  waiting.sort((a, b) => (a.session.since ?? 0) - (b.session.since ?? 0));
  finished.sort((a, b) => b.at - a.at);
  return [...waiting, ...finished.map((f) => f.spot)];
}

// Which one a press of the shortcut goes to: the first, or (pressed again
// soon) the one after the last it went to; that one off the list (opened, a finished chat is seen): the first one it
// hasn't gone to in this round of presses (visited)
export function nextChatIndex(list: ChatSpot[], last: { id: string; at: number } | null, now: number, againMs = 30000,
                              visited: ReadonlySet<string> = new Set()): number {
  if (!list.length) return -1;
  if (!last || now - last.at > againMs) return 0;
  const i = list.findIndex((c) => c.id === last.id);
  return i < 0 ? Math.max(0, list.findIndex((c) => !visited.has(c.id))) : (i + 1) % list.length;
}

// ---------------------------------------------------------------- stats

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A local YYYY-MM-DD as a Date at local midnight
function localDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

// "Tue 15 Oct"
export function dayLabel(day: string): string {
  const d = localDate(day);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}



// The recap under a chat's peek: "3 prompts · worked 51m · 278 tool calls
// (Bash 236, Read 23, Write 5) · 85.3M tokens (249.0k out) · $12.40 at API prices"
export function recapText(st: ChatStats, costUsd?: number | null): string {
  const parts = [plural(st.prompts, "%1 prompt", "%1 prompts")];
  if (st.workedMs > 0) parts.push(`worked ${duration(st.workedMs)}`);
  if (st.toolCalls) {
    const top = (st.tools ?? []).slice(0, 3).map(([name, n]) => `${name} ${n}`).join(", ");
    parts.push(plural(st.toolCalls, "%1 tool call", "%1 tool calls") + (top ? ` (${top})` : ""));
  }
  if (st.tokens.total) parts.push(`${formatTokens(st.tokens.total)} tokens (${formatTokens(st.tokens.output)} out)`);
  if (costUsd) parts.push(`$${costUsd.toFixed(2)} at API prices`);
  return parts.join(" · ");
}

const MONEY = new Map<string, Intl.NumberFormat>(); // by currency: slow to make, and each row's tooltip needs one
const MONEY_KEPT = 20;

// What another agent says a chat cost so far, as words: "$0.42", "<$0.01", "CHF 1.20"; one counted in a unit of its
// own, "12.5 credits"
export function costText(c: ChatCost): string {
  const code = /^[a-z]{3}$/i.test(c.currency) ? c.currency.toUpperCase() : "";
  let money = code ? MONEY.get(code) : undefined;
  if (code && !money) {
    money = new Intl.NumberFormat("en-US", { style: "currency", currency: code });
    if (MONEY.size < MONEY_KEPT) MONEY.set(code, money);
  }
  const digits = money?.resolvedOptions().maximumFractionDigits ?? 2, least = 10 ** -digits;
  const put = (n: number) => (money ? money.format(n) : `${n.toLocaleString("en-US", { maximumFractionDigits: digits })} ${c.currency}`);
  return c.amount < least ? `<${put(least)}` : put(c.amount);
}
export function costLine(c: ChatCost, who: string): string {
  return `This chat cost ${costText(c)} so far, as ${who} counts it.`;
}

// ---------------------------------------------------------------- a subagent unfolded

// Its open state, kept by row and agent ("[host|]row key|agent id")
export function agentDetailKey(rowKey: string, agentId: string): string {
  return `${rowKey}|${agentId}`;
}

// The subagents that ended earlier shown (agentsListed): the chat's own (no parent), or the ones an agent started
// (no agent's id has a ":")
export function agentsEarlierKey(rowKey: string, parent: string | null = null): string {
  return parent ? `${rowKey}|${parent}:earlier` : `${rowKey}|:earlier`;
}

// The subagents an agent started folded up under it (agentsListed; unfolded until then)
export function agentKidsFoldedKey(rowKey: string, agentId: string): string {
  return `${rowKey}|${agentId}:folded`;
}

// "12 tool calls · 45.2k tokens processed" (every request's: not its
// context, which its row says), leaving out what isn't known
export function agentSummary(a: Pick<Agent, "toolCalls" | "tokens">): string {
  const parts = [];
  if (typeof a.toolCalls === "number") parts.push(plural(a.toolCalls, "%1 tool call", "%1 tool calls"));
  if (typeof a.tokens === "number" && a.tokens > 0) parts.push(`${formatTokens(a.tokens)} tokens processed`);
  return parts.join(" · ");
}

// An agent's state on its row: "running · 17m", "done"
export function agentStatusText(a: Pick<Agent, "status" | "started">, now: number): string {
  if (a.status === "running") return `running · ${duration(now - (a.started ?? now))}`;
  return a.status === "done" || a.status === "failed" ? a.status : "stopped";
}

// When a resumed agent first started, for its row's tooltip: "first started 09:37" ("" when it hasn't been resumed)
export function agentFirstStartText(a: Pick<Agent, "started" | "firstStarted">): string {
  return a.firstStarted && a.firstStarted !== a.started ? `first started ${clockText(a.firstStarted)}` : "";
}

// Its context now, as Claude's agent list counts it: "222.7k tokens" (at the
// end of its second line, under its state); "" when not known
export function agentContextText(a: Pick<Agent, "context">): string {
  return typeof a.context === "number" && a.context > 0 ? `${formatTokens(a.context)} tokens` : "";
}

// Talpy's Run: the best run (whole metres) after one that went `run` far,
// with `stored` the one kept: the larger, so a stale copy never lowers it
// (0 for what isn't a number)
export function nextBest(stored: unknown, run: unknown): number {
  const m = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);
  return Math.max(m(stored), m(run));
}

// How long a call it's on has been running: "for 2m", "for <1m"
export function ranFor(ms: number): string {
  return `for ${ms < 60_000 ? "<1m" : duration(ms)}`;
}

// How many subagents a list shows on each level (the chat's own; the ones each agent started) before that level's
// "Show N Earlier Agents" line, the running ones counted (agentsListed)
export const AGENTS_SHOWN = 5;

// A subagent with the ones it started, from the status's tree (in order): under the agent its parent names, or at
// the top when that one isn't in it (the status cuts a long tree to its newest: the one that started it may be cut);
// one with no parent named, by its depth under the one before it
type AgentNode = { agent: Agent; kids: AgentNode[]; i: number };

function agentNodes(tree: Agent[]): AgentNode[] {
  const top: AgentNode[] = [], path: AgentNode[] = [], byId = new Map<string, AgentNode>();
  tree.forEach((agent, i) => {
    const node: AgentNode = { agent, kids: [], i };
    while (path.length && path[path.length - 1].agent.depth >= agent.depth) path.pop();
    const under = agent.parent ? byId.get(agent.parent) : path[path.length - 1];
    (under ? under.kids : top).push(node);
    byId.set(agent.id, node);
    path.push(node);
  });
  return top;
}

// One level's agents as a list shows them: the newest first, the running ones before the ones that ended (one is
// running while an agent it started is), by when it started (else its last update; the status's tree is oldest
// first). The 5 newest are shown (first), the running ones counted; a running one is never hidden (more than 5 at
// work: all of them, and none that ended); the ones that ended before them come after its "Show N Earlier" line (rest).
function agentsSplit(nodes: AgentNode[]): { first: AgentNode[]; rest: AgentNode[] } {
  const when = (n: AgentNode) => n.agent.started ?? n.agent.updated ?? 0;
  const busy = (n: AgentNode): boolean => n.agent.status === "running" || n.kids.some(busy);
  const newest = [...nodes].sort((x, y) => when(y) - when(x) || y.i - x.i);
  const running = newest.filter(busy), ended = newest.filter((n) => !busy(n));
  const room = Math.max(0, AGENTS_SHOWN - running.length); // (what's left of the 5 for the ones that ended)
  return { first: [...running, ...ended.slice(0, room)], rest: ended.slice(room) };
}

const agentAndKids = (n: AgentNode): Agent[] => [n.agent, ...n.kids.flatMap(agentAndKids)];

// A workflow phase's agents (all of them; the workflow lists its newest 40 already), the chat's own ordered as
// agentsListed does, each with the ones it started under it in their order. hidden and at: as a list cut at the 5
// newest would have them (the ones past it, of the chat's own; where they start).
export function agentsShown(tree: Agent[], all: boolean): { shown: Agent[]; hidden: number; at: number } {
  const { first, rest } = agentsSplit(agentNodes(tree));
  const shown = first.flatMap(agentAndKids);
  return { shown: all ? [...shown, ...rest.flatMap(agentAndKids)] : shown, hidden: rest.length, at: shown.length };
}

// A line of a chat's subagents' list: an agent (kids: how many it started, folded: those folded up under it), or a
// level's "Show N Earlier Agents" line (parent: whose they are, null for the chat's own; open: shown under it). indent:
// how far in it is drawn (its depth, one more under an earlier line).
export type AgentLine =
  | { agent: Agent; indent: number; kids: number; folded: boolean }
  | { earlier: number; parent: string | null; indent: number; open: boolean };

// A chat's subagents as its row and Talpy Chat's strip list them: on each level (the chat's own, then the ones each
// agent started, under it) the 5 newest, the running ones first (agentsSplit); past them, that level's "Show N earlier
// agents" line, the earlier ones under it, indented one more, once it's open (earlierOpen). An agent's own are shown
// until it's folded (folded).
export function agentsListed(tree: Agent[], folded: (agentId: string) => boolean, earlierOpen: (parent: string | null) => boolean): AgentLine[] {
  const lines: AgentLine[] = [];
  const level = (nodes: AgentNode[], parent: string | null, indent: number) => {
    const { first, rest } = agentsSplit(nodes);
    for (const n of first) put(n, indent);
    if (!rest.length) return;
    const open = earlierOpen(parent);
    lines.push({ earlier: rest.length, parent, indent, open });
    if (open) for (const n of rest) put(n, indent + 1);
  };
  const put = (n: AgentNode, indent: number) => {
    const shut = n.kids.length > 0 && folded(n.agent.id);
    lines.push({ agent: n.agent, indent, kids: n.kids.length, folded: shut });
    if (n.kids.length && !shut) level(n.kids, n.agent.id, indent + 1);
  };
  level(agentNodes(tree), null, 0);
  return lines;
}

// What a chat's subagents do, for its strip's line when it has no task list:
// what (the running one's task, else how many run, else how they ended) and,
// shown apart from it in the working color, doing (the call it's on, or "")
export function agentsNow(agents: { done: number; total: number; tree: Agent[] }): { what: string; doing: string } {
  const running = agents.tree.filter((a) => a.status === "running");
  if (running.length === 1) return { what: running[0].description || running[0].type, doing: running[0].activity || "" };
  return { what: running.length > 1 ? `${running.length} running` : agents.done >= agents.total ? "all done" : "none running", doing: "" };
}

// ---------------------------------------------------------------- a chat's workflows (Claude Code's Workflow tool)

// How long a workflow that ended keeps a line of its own in Talpy Chat; after that it goes under the Earlier line
export const WORKFLOW_FRESH_MS = 10 * 60000;

// Its count as Claude Code's own line says it: its agents done of those started ("2/3"; "" before one started)
export function workflowCount(run: Pick<WorkflowRun, "done" | "total">): string {
  return run.total > 0 ? `${run.done}/${run.total}` : "";
}

// Its line's middle: the phase it's on, and its count ("Review · 2/3")
export function workflowProgressText(run: Pick<WorkflowRun, "phase" | "done" | "total">): string {
  return [run.phase, workflowCount(run)].filter(Boolean).join(" · ");
}

// Its bar: its agents done of those started (a run that ended done with none: full)
export function workflowRatio(run: Pick<WorkflowRun, "done" | "total" | "state">): number {
  return run.total > 0 ? Math.min(1, run.done / run.total) : run.state === "done" ? 1 : 0;
}

// How long it has run, or ran: "<1m", "12m", "1h 17m"
export function workflowElapsed(run: Pick<WorkflowRun, "startedAt" | "endedAt">, now: number): string {
  const ms = Math.max(0, (run.endedAt ?? now) - (run.startedAt ?? run.endedAt ?? now));
  return ms < 60000 ? "<1m" : duration(ms);
}

// How it ended, in a word ("" while it runs)
export function workflowEndText(run: Pick<WorkflowRun, "state">): string {
  return run.state === "running" ? "" : run.state === "done" || run.state === "failed" ? run.state : "stopped";
}

// Its line's tooltip: its name and description, its agents, its phase, when it started and its tokens
export function workflowTitle(run: WorkflowRun, now: number): string {
  const lines = [run.name];
  if (run.description) lines.push(run.description);
  lines.push(`Workflow ${run.state === "running" ? "running" : workflowEndText(run)}: ${plural(run.total, "%1 agent", "%1 agents")} started, ` +
    `${run.done} done${run.failed ? `, ${run.failed} failed` : ""}`);
  const at = run.phases.findIndex((p) => p.title === run.phase);
  if (run.phase) lines.push(`Phase ${at + 1} of ${run.phases.length}: ${run.phase}`);
  if (run.startedAt) lines.push(`Started ${clockText(run.startedAt)}, ${run.state === "running" ? "running for" : "ran"} ${workflowElapsed(run, now)}`);
  if (run.tokens) lines.push(`${formatTokens(run.tokens)} tokens: each agent's newest request, summed, as Claude Code counts them`);
  return lines.join("\n");
}

// A chat's running workflows, as its row's tag says them: "Workflow 2/3" (two or more: "Workflows 3/7", all their
// agents), or null for none running
export function workflowTag(w: Workflows | null | undefined): { text: string; title: string } | null {
  const running = (w?.runs ?? []).filter((r) => r.state === "running");
  if (!running.length) return null;
  const done = running.reduce((n, r) => n + r.done, 0), total = running.reduce((n, r) => n + r.total, 0);
  const count = workflowCount({ done, total });
  return {
    text: running.length > 1 ? `Workflows ${count || running.length}` : count ? `Workflow ${count}` : "Workflow",
    title: running.map((r) => `${r.name}${workflowProgressText(r) ? ": " + workflowProgressText(r) : ""}`).join("\n") +
      "\n\nIts agents done, of those started, as Claude Code counts them. Click to see its phases and what each agent is doing.",
  };
}

// Its runs as Talpy Chat lists them: a line each for those running and those that ended within WORKFLOW_FRESH_MS
// (live), the older ones under one Earlier line (earlier); each in the backend's order
export function workflowsShown(w: Workflows | null | undefined, now: number): { live: WorkflowRun[]; earlier: WorkflowRun[] } {
  const live: WorkflowRun[] = [], earlier: WorkflowRun[] = [];
  for (const r of w?.runs ?? []) (r.state === "running" || now - (r.endedAt ?? now) < WORKFLOW_FRESH_MS ? live : earlier).push(r);
  return { live, earlier };
}

// Its agents at work, in its runs that run (each phase counts all of its own, the listed ones and the rest)
export function workflowAgentsRunning(w: Workflows | null | undefined): number {
  let n = 0;
  for (const r of w?.runs ?? []) if (r.state === "running") for (const p of r.phases) n += p.running;
  return n;
}

// What a run's folded line shows, as one string: its line is drawn again only when this changes (its time each minute)
export function workflowLineKey(run: WorkflowRun, now: number): string {
  return [run.id, run.state, run.name, run.phase, run.done, run.failed, run.total, run.tokens ?? "", workflowElapsed(run, now)].join("|");
}

// The tooltip of "Open the Whole Run"
export function agentRunTitle(host?: string): string {
  return (
    "Its task, every step with the start of each result, and its report, as Markdown. Claude Code itself can't open a subagent from outside." +
    (host ? (containerOf(host) ? ` Fetched from ${hostLabel(host)}.` : ` Fetched from ${host} over ssh.`) : "")
  );
}

function clock(ms: number, now: number): string {
  return now - ms < 20 * 3600000 ? clockText(ms) : `${dateText(ms, true)} ${clockText(ms)}`;
}

export function recapTitle(st: ChatStats, now: number): string {
  const t = st.tokens;
  const lines = [];
  if (st.startedAt) lines.push(`Started ${clock(st.startedAt, now)}`);
  if (st.lastAt) lines.push(`Last activity ${clock(st.lastAt, now)} (${ago(now - st.lastAt)})`);
  if (st.workedMs) lines.push(`Claude worked ${duration(st.workedMs)}: each turn from your prompt to its last step`);
  if (st.tools.length) lines.push(`Tools: ${st.tools.map(([name, n]) => `${name} ${n}`).join(", ")}`);
  lines.push(
    `Tokens (subagents included): input ${formatTokens(t.input)} · output ${formatTokens(t.output)} · ` +
      `cache read ${formatTokens(t.cacheRead)} · cache write ${formatTokens(t.cacheWrite)}`,
  );
  return lines.join("\n");
}

// ---------------------------------------------------------------- the agent behind a chat or account

// Which coding agent a chat is of (the backend names none for Claude Code's).
export function agentOf(chat: Pick<Session, "agent">): AgentId {
  return chat.agent ?? CLAUDE_CODE.id;
}

// Whether a chat's agent (its profile) is the group's: a model server's from before its address was changed too
export function ofAgent(group: Pick<Group, "agent" | "earlierAgents">, agent: string): boolean {
  return group.agent === agent || !!group.earlierAgents?.includes(agent as AgentId);
}

// What the account's agent can do, for hiding what it can't: what the core put on the group, else its kind's.
export function capabilitiesOf(group: Pick<Group, "agent" | "capabilities">): Readonly<Capabilities> {
  return group.capabilities ?? (isAcp(group.agent) ? ACP_CAPABILITIES : CLAUDE_CODE.capabilities);
}

// The agent's name for the UI: what the core put on it, else an ACP agent's registry id, else Claude; one line
// (agentNameText)
export function agentNameOf(x: { agent?: AgentId; agentName?: string }): string {
  return agentNameText(x.agentName || (isAcp(x.agent) ? registryIdOf(x.agent) : "")) || CLAUDE_CODE.name;
}
// An agent's name as one line of at most 60 characters: no line breaks, control or bidi characters (an agent's
// registry entry names it, so its name is drawn as words only)
export function agentNameText(name: string): string {
  return name.replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 60);
}

// Claude Code's accounts among groups: the dashboard lists another agent's chats as a group too (one per agent on each
// machine), never an account to switch to, start a Claude chat on, or count as one
export function claudeGroups(groups: Group[]): Group[] {
  return groups.filter((g) => !isAcp(g.agent));
}

// Whether a machine has Claude at all: an account, one you hid too, or its command, not signed in yet
export function hasClaude(machine: Status): boolean {
  return claudeGroups(machine.groups).length > 0 || (machine.hiddenGroups?.length ?? 0) > 0 || machine.cli?.installed === true;
}

// What Disconnect's tooltip says of the chats there: Claude's run in its background service there; another agent's in
// Talpy Den, over a line of its own, which Disconnect leaves open (remote.py's disconnect). until: when a question shows again
export function chatsGoOn(groups: readonly Group[], until: string): string {
  const others = groups.some((g) => isAcp(g.agent) && g.sessions.length);
  const claude = groups.some((g) => !isAcp(g.agent));
  if (!others && !claude) return "";
  return (!others ? " Its chats go on there (Claude's background service runs them)."
    : claude ? " Its chats go on: Claude's in its background service there, the others while Talpy Den runs."
    : " Its chats go on while Talpy Den runs.") + ` What one asks waits ${until}.`;
}
