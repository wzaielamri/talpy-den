// The chat menu: one ⋯ per chat, on its dashboard row, a card, a tile's frame and Talpy Chat's
// header, and a right-click on its row, with everything you can do to that chat. What it offers is reckoned here from
// the chat's row (chatMenuFacts: the same rules the row's buttons had, the facts a page and Talpy Chat's header are
// given), and drawn by the page in that order (chatMenu): VS Code's context menu, a line between its groups, a chat's
// colours (chatColors.ts) as its picker has its group colours, a palette in the menu. What each act does is the
// core's (chatActs.ts runChatAct); a page only says which act, for which chat. A chat is its id and host, never its
// name: two chats of one name have their own facts and menu.

import { atRest, canHide, canMoveToClaudeCode, canRemove, canShare, canShareRecent, canStop, chatIdKey, chatMark, chatRefOf, claudeCodeHere, cliInstalled, clockText,
         goOnAt, hasTurn, isBackground, keptChat, keptTitle, machineStatus, markIdOf, openChatsIn, openHint, opensInTalpyChat, queuedChat, recentRef, reopensInClaudeCode, shareAccounts,
         cantMoveWhy, capabilitiesOf, moveLabel, moveTitle, SNOOZES, snoozeUntil, startText, talpyPlace, canEndChat, terminalReopenHint, hostWhere, groupOfProfile, agentNameOf, type SnoozeFor } from "./model";
import { colorName } from "./chatColors";
import { agentStopTitle, remoteSwitchCan, remoteSwitchTitle } from "./pane";
import { isAcp, type AgentId } from "../agents";
import { CHAT_COLORS, type ChatColor, type ChatRef, type ChatsOpenIn, type Group, type KeptChat, type RecentChat, type ReopenIn, type Session, type Status, type ViewState } from "./types";

// What the menu does to its chat (the page's chatAct, for its chat; Talpy Chat's, for its own)
export type ChatAct =
  | { act: "color"; color: ChatColor | null } | { act: "star"; on: boolean } | { act: "keepGoing"; on: boolean } | { act: "notify"; on: boolean }
  | { act: "window" }        // Open In ▸ Its Own Window (the app) / Open in Talpy Chat (VS Code): openPane
  | { act: "tab" }           // Open In ▸ Editor Tab (VS Code's): its pane in a tab of its own, one in the side bar moved there
  | { act: "sideBar" }       // Open In ▸ Side Bar (VS Code's): its pane in Talpy Chat's view in the side bar, one in a tab moved there
  | { act: "tile" }          // Open In ▸ Chat Area, Side by Side (the app's: openPane in a tile beside the area's others)
  | { act: "full" }          // Open In ▸ Chat Area (the app's: in a tile, in place of the chat of the one you were in last)
  | { act: "place" }         // where it runs: openWindow (its terminal, its Claude Code panel); older pages' (Open In ▸ has the two below)
  | { act: "terminal" }      // Open In ▸ Terminal: a running chat's terminal; one that isn't running reopens in one (claude --resume)
  | { act: "claudeCode" }    // Open In ▸ Claude Code Panel: a running chat's panel; one that isn't running reopens in one
  | { act: "goOn" } | { act: "rename" } | { act: "share" } | { act: "moveAccount" } | { act: "keepOnly" } | { act: "moveToClaudeCode" } | { act: "continueWith" }
  | { act: "remoteControl"; on: boolean } | { act: "stop" } | { act: "hide" }
  | { act: "pickMode" }      // its mode tag's click (a background chat's: modeSwitch): which permission mode, then that
  | { act: "defaultSetting" } // Open In ▸ Change Default…: Settings, at Open chats in (the app's) or Chat Place (VS Code's)
  // a chat that needs you put aside (Mark as Done; Snooze, for how long: SNOOZES), or needing you again ("none")
  | { act: "hold"; hold: "done" | SnoozeFor | "none" };

const SWITCHES: readonly string[] = ["star", "keepGoing", "notify", "remoteControl"];
const PLAIN: readonly string[] = ["window", "tab", "sideBar", "tile", "full", "place", "terminal", "claudeCode", "goOn", "rename", "share", "moveAccount", "keepOnly", "continueWith", "moveToClaudeCode", "stop", "hide", "pickMode", "defaultSetting"];
const HOLDS: readonly string[] = ["done", ...SNOOZES, "none"];

// One of the menu's acts, with what it needs (a page's message is checked before anything runs)
export function isChatAct(v: unknown): v is ChatAct {
  if (!v || typeof v !== "object") return false;
  const a = v as { act?: unknown; on?: unknown; color?: unknown; hold?: unknown };
  if (typeof a.act !== "string") return false;
  if (a.act === "color") return a.color === null || (typeof a.color === "string" && (CHAT_COLORS as readonly string[]).includes(a.color));
  if (a.act === "hold") return typeof a.hold === "string" && HOLDS.includes(a.hold);
  if (SWITCHES.includes(a.act)) return typeof a.on === "boolean";
  return PLAIN.includes(a.act);
}

// Where a menu opens: a dashboard row, a card (the area's), a tile's frame, Talpy Chat's header
export type ChatMenuWhere = "row" | "card" | "tile" | "header";

export interface ChatMenuFacts {
  ref: ChatRef; fresh: boolean;                       // fresh: a new chat not started (its menu is empty)
  color: ChatColor | null; notify: boolean; starred: boolean;
  keep: "on" | "off" | "none";                        // on: it keeps going; off: it can (working, or at a limit with nothing queued); none: not offered
  kept: KeptChat | null;                              // (on: what it says of itself, its switch's tooltip: keptTitle)
  goOnAt: number | null;                              // Go On at …: a limit's reset with nothing queued
  place: string;                                      // openHint(…): the words of the item that opens it where it runs
  rename: boolean; renameTitle?: string; share: boolean; moveAccount: boolean; moveToClaudeCode: boolean;
  remote: "on" | "off" | null; remoteCan: boolean;    // remoteCan false: shown disabled, remoteSwitchTitle's why as its title
  stop: string | null;                                // its label (the row's words), null: none
  stopTitle?: string;                                 // its tooltip, another agent's (none: the page's, stopTitle)
  working: boolean; hide: boolean; remove: boolean;   // remove: Delete This Chat… (the row's DeleteAsk)
  // another agent's chat: what Delete This Chat… does there (its tooltip), and why it can't (greyed). Older facts leave
  // them out (the page's own words; no item)
  removeTitle?: string;
  removeWhy?: string;
  // it needs you ("needs": Mark as Done, Snooze), or you put it aside ("done", "snooze": undone by Mark as Needing Me,
  // Unsnooze; the core's session.held); null: neither. Older facts leave it out
  hold?: "needs" | "done" | "snooze" | null;
  // VS Code's window with Talpy Chat's view in the side bar (1.106 or later): where a chat opens by default
  // (talpyDen.chatPlace, ViewSettings.chatPlace), so Open In ▸ has Side Bar and Editor Tab, that one marked Default.
  // None: an older VS Code, the app, older facts
  chatPlace?: "sideBar" | "tab" | null;
  // a running chat that could move to another account, but not now (working, waiting, in a Claude Code panel): why, its
  // item shown greyed. Older facts leave it out
  moveWhy?: string | null;
  // a shared chat, running or not: the account it's on, to keep it on alone (Keep Only on …). Older facts leave it out
  keepOnly?: string | null;
  // Continue With…: "" when it can, why not where it can't (an agent's chat that isn't open: only its agent has its
  // messages). Older facts leave it out
  continueWith?: string;
  // the app's: where a chat opens by default, a click on it among them (Open chats in: Open In ▸ marks it Default, and
  // has Change Default…); null: a click opens the chat itself (Click opens pane off). Older facts, and VS Code's, leave it out
  opensIn?: ChatsOpenIn | null;
  // a chat Talpy Chat has open that Claude doesn't run (its row's notRunning): Hide closes it there, and so does Delete
  notRunning?: boolean;
  // where it runs, or can reopen, besides Talpy Chat (Open In ▸'s second group): goOf. Older facts leave it out (their
  // place, an item of its own, says where it runs)
  go?: ChatGo[];
  // what a click on it opens (Click opens): Open In ▸ marks that place Default. Older facts leave it out (Talpy Chat)
  clicks?: ReopenIn;
}

// A place a chat runs in, or can reopen in, besides Talpy Chat: its act, what it does (openHint's words), and, where it
// can't now, why (a chat that isn't running, on a machine with no claude command: Terminal shown greyed)
export interface ChatGo { act: "terminal" | "claudeCode"; title: string; why?: string }

// (a running chat: the one place it runs in, its terminal or its Claude Code panel; one that isn't running: a terminal,
// greyed with why where the machine has no claude command or an SSH host's chat has no command here to reopen it (one
// only its Talpy Chat lists: open() can't), and for a chat, a Claude Code panel where Claude Code is)
function goOf(c: { kind?: string; entrypoint?: string; pid?: number | null; openCommand?: string | null }, host: string | undefined,
              cliHere: boolean, codeHere: boolean): ChatGo[] {
  const s = { kind: c.kind ?? "chat", entrypoint: c.entrypoint ?? "", pid: c.pid ?? null, openCommand: c.openCommand };
  if (s.pid !== null) return [{ act: s.entrypoint === "claude-vscode" ? "claudeCode" : "terminal", title: openHint(s, host) }];
  const why = !cliHere ? terminalReopenHint(host, false) : host && !s.openCommand ? `There's no command here to reopen it ${hostWhere(host)}: find it with Find a Chat.` : null;
  const go: ChatGo[] = [{ act: "terminal", title: openHint(s, host), ...(why ? { why } : {}) }];
  if (s.kind === "chat" && codeHere) go.push({ act: "claudeCode", title: openHint(s, host, true) });
  return go;
}

// (what a click opens: Click opens, else what an older core's two settings say)
function clicksOf(view: ChatMenuView): ReopenIn {
  return view.settings.clickOpens ?? (view.settings.clickOpensPane === false ? view.settings.reopenIn : "talpyChat");
}

// What a click on a chat opens, and where Talpy Chat shows it: always in Talpy Chat for a chat that opens nowhere else
// (talpy: another agent's, a background one no terminal shows), whatever Click opens says; else as it says. opensIn, the
// app's alone: where a chat opens by default, as Open chats in says; none with Click opens on another place
function clickFacts(view: ChatMenuView, talpy: boolean): Pick<ChatMenuFacts, "clicks" | "opensIn"> {
  const where = view.settings.chatOpensIn;
  return { clicks: talpy ? "talpyChat" : clicksOf(view), ...(where ? { opensIn: talpy || view.settings.clickOpensPane !== false ? where : null } : {}) };
}

export type ChatMenuView = Pick<ViewState, "status" | "hosts" | "settings" | "claudeCode" | "now">;

// Stop's words on a chat it can stop (canStop), as its row's button said them
function stopLabel(s: Pick<Session, "kind" | "pid" | "state" | "entrypoint" | "bgStop">): string {
  if (canEndChat(s)) return hasTurn(s) ? "Interrupt or Stop This Chat…" : "Stop This Chat…";
  return hasTurn(s) && s.bgStop ? "Interrupt or Stop This Background Chat…" : "Stop This Background Chat…";
}

// It can move to another account of its machine (the hand-over: jump.py --continue, after --end-first):
// a chat with no process, or one at rest (atRest) not in a Claude Code panel whose session is the
// chat's own (td.end_for_handover refuses the rest); with two accounts or more there
function movable(s: Pick<Session, "chatId" | "sessionId" | "pid" | "entrypoint" | "state" | "kind" | "waitingFor" | "permission">, accounts: Group[]): boolean {
  if (!s.chatId || accounts.length < 2) return false;
  return s.pid == null || (s.entrypoint !== "claude-vscode" && atRest(s) && s.sessionId === s.chatId);
}

// A chat's menu, from its row (a running or finished chat's, or one of its account's recent or starred chats) on group,
// of host (an SSH host or a container; none: this computer), as the view has it now
export function chatMenuFacts(row: { session: Session } | { recent: RecentChat }, group: Group, host: string | undefined, view: ChatMenuView): ChatMenuFacts {
  const facts = claudeMenuFacts(row, group, host, view);
  const s = "session" in row ? row.session : null;
  return isAcp(group.agent) || isAcp((s ?? (row as { recent: RecentChat }).recent).profileDir as AgentId) ? agentMenuFacts(facts, s, group, view) : facts;
}

// Another coding agent's chat: none of Claude Code's own items (Keep Going After Limits, Go On at …, another
// account, a Claude Code panel, Remote Control, a terminal or Claude Code to reopen in); Stop while it works or waits
// for you (what it asks, which may have no No of its own, is cancelled with its turn), through Talpy Chat (chatActs.ts)
const agentRenameTitle = (name: string, keeps: boolean) => "Rename…\n" + (keeps ? `${name} keeps the name: its own list shows it too.`
  : `Talpy Den keeps the name and shows it in every list. ${name}'s own list doesn't change.`);
const agentRemoveTitle = (name: string) => `Delete This Chat…\nAsks first. Deletes the chat for good, from ${name}'s own chats too, and closes it in Talpy Chat; one at work is stopped first. The Recap keeps its numbers.`;
function agentMenuFacts(f: ChatMenuFacts, s: Session | null, group: Group, view: ChatMenuView): ChatMenuFacts {
  // (its messages are in memory while it's open; one that isn't is opened again for them, by an agent that gives them)
  const noMessages = (!s || s.closed) && group.noHistory;
  const name = agentNameOf(s?.agentName || !isAcp(group.agent) ? s ?? group : group); // (a Not running row has its group's)
  const turn = s?.state === "working" || s?.state === "waiting";
  return {
    ...f, keep: "none", kept: null, goOnAt: null, place: "", rename: true, renameTitle: agentRenameTitle(name, capabilitiesOf(group).names), share: false, moveAccount: false,
    moveWhy: null, keepOnly: null, moveToClaudeCode: false, remote: null, remoteCan: false, go: [], ...clickFacts(view, true),
    remove: !group.cantDelete, ...(group.cantDelete ? { removeWhy: group.cantDelete } : { removeTitle: agentRemoveTitle(name) }),
    stop: turn ? "Interrupt This Chat" : null, continueWith: noMessages ? `${name} can't give an earlier chat's messages.` : "",
    ...(turn ? { stopTitle: agentStopTitle(name, s?.state === "waiting") } : {}),
  };
}

function claudeMenuFacts(row: { session: Session } | { recent: RecentChat }, group: Group, host: string | undefined, view: ChatMenuView): ChatMenuFacts {
  const status = machineStatus(view, host);
  const codeHere = claudeCodeHere({ ...group, host }, view.claudeCode);
  const place = talpyPlace(view, host);
  const accounts = shareAccounts(status);
  if ("session" in row) {
    const s = row.session;
    const id = s.chatId || s.sessionId;
    const mark = chatMark(view.status, markIdOf(s), host);
    const kept = keptChat(view.status, id, host);
    const goOn = goOnAt(s);
    // (at a limit with nothing queued: it can go on once, or keep going from then; one at work can keep going)
    const atLimit = goOn > 0 && !queuedChat(view.status, id, host);
    const inTalpyChat = opensInTalpyChat(s, view.settings.reopenIn, place, host, codeHere);
    const reopenInCode = s.kind === "chat" && reopensInClaudeCode(view.settings.reopenIn, cliInstalled(status), codeHere);
    return {
      ref: chatRefOf(s, host), fresh: false,
      color: mark.color, notify: mark.notify, starred: !!s.starred,
      keep: kept ? "on" : atLimit || (s.state === "working" && s.entrypoint !== "claude-vscode") ? "off" : "none",
      kept,
      goOnAt: atLimit ? goOn : null,
      // (where it opens in Talpy Chat, its window item does that: nothing else to name)
      place: inTalpyChat ? "" : openHint(s, host, reopenInCode),
      // (not a background job that has no chat of its own: its id is the job's, talpy_den.py parked_row)
      rename: !!s.chatId && !(isBackground(s) && !!s.jobId && !s.jobSessionId),
      share: canShare(s, status),
      moveAccount: movable(s, accounts),
      moveWhy: !!s.chatId && accounts.length >= 2 && !movable(s, accounts) && !canShare(s, status) && s.pid != null ? cantMoveWhy(s) : null,
      keepOnly: s.shared && !s.shared.forkOf && accounts.length >= 2 ? group.title : null,
      moveToClaudeCode: canMoveToClaudeCode(s, codeHere),
      continueWith: "",
      remote: s.remoteSwitch && s.pid != null ? (s.remoteControl ? "on" : "off") : null,
      remoteCan: remoteSwitchCan(s),
      stop: canStop(s, host) ? stopLabel(s) : null,
      working: s.state === "working",
      hide: canHide(s),
      remove: canRemove(s) || !!s.notRunning,   // (Delete This Chat…, as its Recent line has it)
      hold: s.held ? s.held.kind : s.state === "waiting" ? "needs" : null,
      chatPlace: view.settings.chatPlace ?? null,
      ...(s.notRunning ? { notRunning: true } : {}),
      go: goOf(s, host, cliInstalled(status), codeHere),
      ...clickFacts(view, inTalpyChat),
    };
  }
  // A chat no Claude has open (Recent chats, ★ Starred chats): it reopens where Click opens says, when it can
  const c = row.recent;
  const mark = chatMark(view.status, chatIdKey(c.profileDir, c.sessionId), host);
  const kept = keptChat(view.status, c.sessionId, host);
  const goOn = goOnAt(c);
  const atLimit = goOn > 0 && !queuedChat(view.status, c.sessionId, host);
  const where = openChatsIn(view.settings.reopenIn, place, host, codeHere, true);
  const canOpen = where === "claudeCode" || cliInstalled(status);
  return {
    ref: recentRef(c, host), fresh: false,
    color: mark.color, notify: mark.notify, starred: !!c.starred,
    keep: kept ? "on" : atLimit ? "off" : "none",
    kept,
    goOnAt: atLimit ? goOn : null,
    place: canOpen && where !== "talpyChat" ? openHint({ kind: "chat", entrypoint: "", pid: null, openCommand: c.openCommand }, host, where === "claudeCode") : "",
    rename: true,
    share: canShareRecent(status),
    moveAccount: accounts.length >= 2,
    keepOnly: c.shared && canShareRecent(status) ? group.title : null,
    moveToClaudeCode: false,
    continueWith: "",
    remote: null, remoteCan: false,
    stop: null,
    working: false, hide: false, remove: true,
    chatPlace: view.settings.chatPlace ?? null,
    go: goOf({ kind: "chat", pid: null, openCommand: c.openCommand }, host, cliInstalled(status), codeHere),
    ...clickFacts(view, where === "talpyChat"),
  };
}

// A chat no list shows (Talpy Chat's header, for a chat that isn't listed any more): its colour, its star, Notify me,
// and where it opens, as its row would (what a click opens marked Default; its machine's claude command, and Claude Code
// where its account's is; another agent's: in Talpy Chat alone)
export function bareMenuFacts(ref: ChatRef, view: ChatMenuView): ChatMenuFacts {
  const mark = chatMark(view.status, markIdOf(ref), ref.host);
  const status = machineStatus(view, ref.host);
  const group = ref.profileDir ? groupOfProfile(status, ref.profileDir) : undefined;
  const codeHere = !!group && claudeCodeHere({ ...group, host: ref.host }, view.claudeCode);
  const agents = isAcp(ref.profileDir as AgentId);
  return {
    ref, fresh: false, color: mark.color, notify: mark.notify, starred: false, keep: "none", kept: null, goOnAt: null,
    place: agents ? "" : openHint({ kind: ref.kind ?? "chat", entrypoint: ref.entrypoint ?? "", pid: ref.pid ?? null, openCommand: ref.openCommand }, ref.host),
    rename: false, share: false, moveAccount: false, moveToClaudeCode: false, remote: null, remoteCan: false, stop: null,
    working: false, hide: false, remove: false,
    chatPlace: view.settings.chatPlace ?? null,
    go: agents ? [] : goOf(ref, ref.host, cliInstalled(status), codeHere),
    ...clickFacts(view, agents || opensInTalpyChat(ref, view.settings.reopenIn, talpyPlace(view, ref.host), ref.host, codeHere)),
  };
}

// An item of the menu: its act (none: the page's own, Delete This Chat…, asked on the row), its words and its tooltip
// (the row button's it replaces, where there was one), a switch's state (toggle, on), and whether it's greyed out
// (items: a submenu's, Snooze's, which has no act of its own)
// (key: the words at its right, where a shortcut's would be: Default, on the place a chat opens in by default; line: a
// line above it, in a submenu)
export interface ChatMenuItem { id: ChatAct["act"] | "delete" | "snooze" | "openIn"; label: string; title?: string; toggle?: boolean; on?: boolean; disabled?: boolean; act?: ChatAct;
                                items?: ChatMenuItem[]; key?: string; line?: boolean }

// The app's places to show a chat in, Open In ▸'s words (Settings' Open chats in says them so too: schema.ts)
const OPEN_IN: Record<ChatsOpenIn, string> = { full: "Chat Area", area: "Chat Area, Side by Side", window: "Its Own Window" };
const CHANGE_DEFAULT = "Change Default…";

// Snooze's submenu: how long, each its own act (snoozeUntil); tomorrow's time as this computer's clock says it
function snoozeItems(now: number): ChatMenuItem[] {
  const label = (c: SnoozeFor) => c === "1h" ? "For 1 Hour" : c === "3h" ? "For 3 Hours"
    : c === "tomorrow" ? `Until Tomorrow, ${clockText(snoozeUntil("tomorrow", new Date(now))!)}` : "Until It Changes";
  return SNOOZES.map((c) => ({ id: "hold" as const, label: label(c), act: { act: "hold" as const, hold: c } }));
}

// VS Code's words for its colour picker's last item (vs/workbench/contrib/sessions/browser/views/sessionGroupAppearancePicker:
// resetColor)
const RESET_COLOR = "Reset to Default";

// The menu's groups, in order, a line between them (a group with nothing in it isn't there): the palette (the eight
// colours, CHAT_COLORS, then Reset to Default), a chat that needs you put aside (Mark as Done, Snooze and its
// submenu) or back (Mark as Needing Me, Unsnooze), the switches, where it opens (the app: Open In ▸, Chat Area, Chat
// Area, Side by Side and Its Own Window, the default one marked Default, then Change Default…, Settings at Open chats
// in; VS Code: its own items),
// what else can be done, then Stop,
// Hide and Delete. client: which window it's in (the app: a chat has its own window; VS Code: Talpy Chat's tab);
// now: for Go On at …'s time
export function chatMenu(f: ChatMenuFacts, where: ChatMenuWhere, client: "vscode" | "app", now = Date.now()): ChatMenuItem[][] {
  if (f.fresh) return [];
  const ref = f.ref;
  // what a go-on does first, as the row's buttons said it
  const ending = (ref.pid == null ? "" : ref.kind === "bg" ? " The background chat is stopped first." : " Claude quits in its terminal first; the terminal stays open.")
    + " It continues in the same permission mode.";
  const palette: ChatMenuItem[] = [
    ...CHAT_COLORS.map((color): ChatMenuItem => ({ id: "color", label: colorName(color), on: f.color === color, act: { act: "color", color } })),
    // (always there, as VS Code's picker has it: with no colour given it does nothing)
    { id: "color", label: RESET_COLOR, ...(f.color !== null ? { act: { act: "color", color: null } as const } : {}) },
  ];
  // a chat that needs you: put aside (Mark as Done, Snooze), or, put aside, needing you again
  const aside: ChatMenuItem[] = f.hold === "needs" ? [
    { id: "hold", label: "Mark as Done", act: { act: "hold", hold: "done" },
      title: "Mark as Done\nIt no longer counts as needing you (badge, notifications, Focus) until it continues or asks something new." },
    { id: "snooze", label: "Snooze", items: snoozeItems(now),
      title: "Snooze\nIt no longer counts as needing you until the time you pick, or until it continues or asks something new." },
  ] : f.hold === "done" ? [
    { id: "hold", label: "Mark as Needing Me", act: { act: "hold", hold: "none" }, title: "Mark as Needing Me\nYou marked it done: it counts as needing you again." },
  ] : f.hold === "snooze" ? [
    { id: "hold", label: "Unsnooze", act: { act: "hold", hold: "none" }, title: "Unsnooze\nIt counts as needing you again." },
  ] : [];
  const switches: ChatMenuItem[] = [
    { id: "star", label: "Star", toggle: true, on: f.starred, act: { act: "star", on: !f.starred },
      title: f.starred ? "Unstar This Chat\nRemoves it from ★ Starred chats."
        : "Star This Chat\nKeeps it under ★ Starred chats, however old it gets." },
    ...(f.keep === "none" ? [] : [{
      id: "keepGoing" as const, label: "Keep Going After Limits", toggle: true, on: f.keep === "on", act: { act: "keepGoing" as const, on: f.keep !== "on" },
      // (the row's words: its switch's, its Keep going's at a limit)
      title: f.keep === "on" && f.kept ? keptTitle(f.kept)
        : f.goOnAt !== null ? `Keep Going After Limits\nContinues the chat in the background at ${startText(f.goOnAt, now)}, a minute after the limit resets, and after every later limit, until you turn this off.${ending}`
        : "Keep Going After Limits\nWhen a usage limit stops this chat, it continues in the background a minute after the limit resets, in the same permission mode, until you turn this off. Claude quits in its terminal first; the terminal stays open.",
    }]),
    { id: "notify", label: "Notify Me for This Chat", toggle: true, on: f.notify, act: { act: "notify", on: !f.notify },
      title: "Notify Me for This Chat\nWhen off, this chat sends no notifications, whatever your settings say. It still counts in the badge." },
  ];
  // Open In ▸, one submenu with three groups, a line between them: Talpy Chat's places (the app: Chat Area, Chat Area, Side
  // by Side, Its Own Window, Talpy Chat's header having no Its Own Window, it's in it; VS Code: Side Bar and Editor Tab,
  // also in Talpy Chat's header, where it moves the chat, or, an older VS Code with tabs only, Talpy Chat, not in its
  // header); where the chat runs or can reopen (f.go: Terminal, Claude Code Panel); and Change Default…, Settings at
  // Click opens and where Talpy Chat shows it (the app's Open chats in, VS Code's Chat Place). What a click on the chat
  // opens is marked Default at its right: a place of Talpy Chat's (Click opens on Talpy Chat), else its own place. A tile's
  // own menu and its card's, which are in the chat area, have Open in Its Own Window and where it runs, as items of their
  // own. Older facts (no go): their place, an item of its own, as before
  const clicks = f.clicks ?? "talpyChat";
  const go = f.go ?? [];
  const goReady = go.filter((g) => !g.why);
  const clickGo = clicks === "talpyChat" ? undefined : goReady.length === 1 ? goReady[0] : goReady.find((g) => g.act === clicks) ?? goReady[0];
  const goLabel = (g: ChatGo) => (g.act === "terminal" ? "Terminal" : "Claude Code Panel");
  const goItems = (inMenu: boolean): ChatMenuItem[] => go.map((g, i) => {
    const label = inMenu ? goLabel(g) : g.act === "terminal" ? "Open in a Terminal" : "Open in a Claude Code Panel";
    return { id: g.act, label, act: { act: g.act }, title: `${label}\n${g.why ?? g.title}`, ...(g.why ? { disabled: true } : {}),
             ...(inMenu && g === clickGo ? { key: "Default" } : {}), ...(inMenu && i === 0 ? { line: true } : {}) };
  });
  const changeDefault = (where: string): ChatMenuItem => ({ id: "defaultSetting", label: CHANGE_DEFAULT, line: true, act: { act: "defaultSetting" },
    title: `${CHANGE_DEFAULT}\nOpens Settings at Click ${client === "app" ? "opens" : "Opens"}${where}: what a click on a chat opens, in a list, a notification or ${client === "app" ? "the tray" : "Find a Chat"}.` });
  // (a submenu whose first group is empty: no line above its second)
  const submenu = (items: ChatMenuItem[]): ChatMenuItem[] => [{ id: "openIn", label: "Open In", items: items[0]?.line ? [{ ...items[0], line: false }, ...items.slice(1)] : items }];
  const byDefault = (place: ChatsOpenIn) => (clicks === "talpyChat" && f.opensIn === place ? { key: "Default" } : {});
  const inArea = where === "tile" || where === "card";
  const appOpens: ChatMenuItem[] = client !== "app" ? [] : inArea ? [
    { id: "window", label: "Open in Its Own Window", act: { act: "window" }, title: "Open in Its Own Window\nOpens the chat in Talpy Chat: the conversation, a reply box and its changes." },
    ...(f.go ? goItems(false) : []),
  ] : submenu([
    { id: "full", label: OPEN_IN.full, act: { act: "full" }, ...byDefault("full"),
      title: `${OPEN_IN.full}\nShows the chat in the dashboard's window, in place of the chat you were in last there. A chat with text you haven't sent keeps its place: this one opens beside it. Its own window closes, keeping any text you typed.` },
    { id: "tile", label: OPEN_IN.area, act: { act: "tile" }, ...byDefault("area"),
      title: `${OPEN_IN.area}\nShows the chat in the dashboard's window, beside the chats already there. Its own window closes, keeping any text you typed.` },
    ...(where === "header" ? [] : [{ id: "window" as const, label: OPEN_IN.window, act: { act: "window" as const }, ...byDefault("window"),
      title: `${OPEN_IN.window}\nOpens the chat in a window of its own: the conversation, a reply box and its changes.` }]),
    ...goItems(true),
    ...(f.opensIn !== undefined ? [changeDefault(" and Open chats in")] : []),
  ]);
  const placeDefault = (place: "sideBar" | "tab") => (clicks === "talpyChat" && f.chatPlace === place ? { key: "Default" } : {});
  const codeOpens: ChatMenuItem[] = client !== "vscode" ? [] : submenu([
    ...(f.chatPlace ? [
      { id: "sideBar" as const, label: "Side Bar", act: { act: "sideBar" as const }, ...placeDefault("sideBar"),
        title: "Side Bar\nShows the chat in Talpy Chat's view in the secondary side bar, beside Claude Code's chats, where no file opens over it: one chat at a time, the one there now closes. If it's in an editor tab, it moves there." },
      { id: "tab" as const, label: "Editor Tab", act: { act: "tab" as const }, ...placeDefault("tab"),
        title: "Editor Tab\nShows the chat in an editor tab of its own, so you can split it, move it or keep several chats open. If it's in the side bar, it moves to the tab." },
    ] : where !== "header" ? [
      { id: "window" as const, label: "Talpy Chat", act: { act: "window" as const }, ...(clicks === "talpyChat" ? { key: "Default" } : {}),
        title: "Talpy Chat\nThe conversation, a reply box and its changes, in an editor tab." },
    ] : []),
    ...goItems(true),
    changeDefault(f.chatPlace ? " and Chat Place" : ""),
  ]);
  const opens: ChatMenuItem[] = f.go ? [...appOpens, ...codeOpens] : [
    ...appOpens,
    ...codeOpens,
    ...(f.place ? [{ id: "place" as const, label: f.place, act: { act: "place" as const } }] : []),
  ];
  const more: ChatMenuItem[] = [
    ...(f.goOnAt !== null ? [{ id: "goOn" as const, label: `Go On at ${startText(f.goOnAt, now)}`, act: { act: "goOn" as const },
      title: `Continue Once When the Limit Resets\nAt ${startText(f.goOnAt, now)}, a minute after the reset, the chat continues in the background.${ending} Nothing happens if it continued before then. To continue after every limit, choose Keep Going After Limits.` }] : []),
    ...(f.rename ? [{ id: "rename" as const, label: "Rename…", act: { act: "rename" as const },
      title: f.renameTitle ?? "Rename…\nRenames the chat with /rename once its turn ends. Claude Code and every list use the new name." }] : []),
    ...(f.continueWith !== undefined ? [{ id: "continueWith" as const, label: "Continue With…", act: { act: "continueWith" as const }, ...(f.continueWith ? { disabled: true } : {}),
      title: `Continue With…\n${f.continueWith || "Starts a new chat in the same folder, with the agent you pick and a summary of this one, which you can read and change before it's sent. This chat stays as it is."}` }] : []),
    // (one item, one list: the accounts to move it to, then, for a chat no Claude has open, sharing it with all or
    // keeping it on one; Share… and Move to Another Account… were two items that both moved it)
    ...(f.moveAccount || f.share ? [{ id: "moveAccount" as const, label: moveLabel(f.share), act: { act: "moveAccount" as const },
      title: moveTitle(ref, f.share, f.remote === "on") }]
      : f.moveWhy ? [{ id: "moveAccount" as const, label: moveLabel(false), disabled: true, title: f.moveWhy }] : []),
    ...(f.keepOnly ? [{ id: "keepOnly" as const, label: `Keep Only on ${f.keepOnly}…`, act: { act: "keepOnly" as const },
      title: `Keep Only on ${f.keepOnly}…\nRemoves it from the other accounts it's shared with. Asks first.` }] : []),
    ...(f.moveToClaudeCode ? [{ id: "moveToClaudeCode" as const, label: "Move to a Claude Code Panel…", act: { act: "moveToClaudeCode" as const },
      title: "Move to a Claude Code Panel…\nQuits Claude in its terminal (the terminal stays open) and reopens the chat in a Claude Code panel. Asks first if the chat is working or waiting for you." }] : []),
    ...(f.remote ? [{ id: "remoteControl" as const, label: f.remote === "on" ? "Turn Off Remote Control" : "Turn On Remote Control",
      act: { act: "remoteControl" as const, on: f.remote !== "on" }, disabled: !f.remoteCan, title: remoteSwitchTitle(f.remote === "on", f.remoteCan) }] : []),
  ];
  // (Stop's, Hide's and Delete's tooltips are the page's: they say where you are, util/chat.ts)
  const last: ChatMenuItem[] = [
    ...(f.stop ? [{ id: "stop" as const, label: f.stop, ...(f.stopTitle ? { title: f.stopTitle } : {}), act: { act: "stop" as const } }] : []),
    ...(f.hide ? [{ id: "hide" as const, label: "Hide This Chat", act: { act: "hide" as const } }] : []),
    ...((f.remove || f.removeWhy) && (where === "row" || where === "card") ? [{ id: "delete" as const, label: "Delete This Chat…",
      ...(f.removeWhy ? { disabled: true, title: `Delete This Chat…\n${f.removeWhy}` } : f.removeTitle ? { title: f.removeTitle } : {}) }] : []),
  ];
  return [palette, aside, switches, opens, more, last].filter((group) => group.length);
}
