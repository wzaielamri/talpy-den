// The chat menu (spec, "The chat menu"): one ⋯ per chat, on its dashboard row, a card, a tile's frame and Talpy Chat's
// header, and a right-click on its row, with everything you can do to that chat. What it offers is reckoned here from
// the chat's row (chatMenuFacts: the same rules the row's buttons had, the facts a page and Talpy Chat's header are
// given), and drawn by the page in that order (chatMenu): VS Code's context menu, a line between its groups, its
// colours VS Code's group colours (Q11: the palette in the menu, with VS Code's words). What each act does is the
// core's (chatActs.ts runChatAct); a page only says which act, for which chat. A chat is its id and host, never its
// name: two chats of one name have their own facts and menu.

import { canHide, canMoveToClaudeCode, canRemove, canShare, canShareRecent, canStop, chatMark, chatRefOf, claudeCodeHere, cliInstalled, colorName,
         goOnAt, hasTurn, isBackground, keptChat, keptTitle, machineStatus, openChatsIn, openHint, opensInTalpyChat, queuedChat, recentRef, reopensInClaudeCode, shareAccounts,
         shareTitle, startText, talpyPlace, canEndChat } from "./model";
import { remoteSwitchCan, remoteSwitchTitle } from "./pane";
import { CHAT_COLORS, type ChatColor, type ChatRef, type Group, type KeptChat, type RecentChat, type Session, type Status, type ViewState } from "./types";

// What the menu does to its chat (the page's chatAct, for its chat; Talpy Chat's, for its own)
export type ChatAct =
  | { act: "color"; color: ChatColor | null } | { act: "star"; on: boolean } | { act: "keepGoing"; on: boolean } | { act: "notify"; on: boolean }
  | { act: "window" }        // Open in its own window (the app) / Open in Talpy Chat (VS Code): openPane
  | { act: "tile" }          // Add to the chat area (the app's: openPane in a tile, Task 19c)
  | { act: "place" }         // where it runs: openWindow (its terminal, its Claude Code panel)
  | { act: "goOn" } | { act: "rename" } | { act: "share" } | { act: "moveAccount" } | { act: "moveToClaudeCode" }
  | { act: "remoteControl"; on: boolean } | { act: "stop" } | { act: "hide" };

const SWITCHES: readonly string[] = ["star", "keepGoing", "notify", "remoteControl"];
const PLAIN: readonly string[] = ["window", "tile", "place", "goOn", "rename", "share", "moveAccount", "moveToClaudeCode", "stop", "hide"];

// One of the menu's acts, with what it needs (a page's message is checked before anything runs)
export function isChatAct(v: unknown): v is ChatAct {
  if (!v || typeof v !== "object") return false;
  const a = v as { act?: unknown; on?: unknown; color?: unknown };
  if (typeof a.act !== "string") return false;
  if (a.act === "color") return a.color === null || (typeof a.color === "string" && (CHAT_COLORS as readonly string[]).includes(a.color));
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
  goOnAt: number | null;                              // Go on at …: a limit's reset with nothing queued
  place: string;                                      // openHint(…): the words of the item that opens it where it runs
  rename: boolean; share: boolean; moveAccount: boolean; moveToClaudeCode: boolean;
  remote: "on" | "off" | null; remoteCan: boolean;    // remoteCan false: shown disabled, remoteSwitchTitle's why as its title
  stop: string | null;                                // its label (the row's words), null: none
  working: boolean; hide: boolean; remove: boolean;   // remove: Delete this chat… (the row's DeleteAsk)
}

export type ChatMenuView = Pick<ViewState, "status" | "hosts" | "settings" | "claudeCode" | "now">;

// Stop's words on a chat it can stop (canStop), as its row's button said them
function stopLabel(s: Pick<Session, "kind" | "pid" | "state" | "entrypoint" | "bgStop">): string {
  if (canEndChat(s)) return hasTurn(s) ? "Interrupt or stop this chat…" : "Stop this chat…";
  return hasTurn(s) && s.bgStop ? "Interrupt or stop this background chat…" : "Stop this background chat…";
}

// It can move to another account of its machine (the hand-over: jump.py --continue, after --end-first): handoverTarget's
// rule without the limit, a chat with no process, or an idle one not in a Claude Code panel whose session is the
// chat's own (td.end_for_handover refuses the rest); with two accounts or more there
function movable(s: Pick<Session, "chatId" | "sessionId" | "pid" | "entrypoint" | "state">, accounts: Group[]): boolean {
  if (!s.chatId || accounts.length < 2) return false;
  return s.pid == null || (s.entrypoint !== "claude-vscode" && s.state === "idle" && s.sessionId === s.chatId);
}

// A chat's menu, from its row (a running or finished chat's, or one of its account's recent or starred chats) on group,
// of host (an SSH host or a container; none: this computer), as the view has it now
export function chatMenuFacts(row: { session: Session } | { recent: RecentChat }, group: Group, host: string | undefined, view: ChatMenuView): ChatMenuFacts {
  const status = machineStatus(view, host);
  const codeHere = claudeCodeHere({ ...group, host }, view.claudeCode);
  const place = talpyPlace(view, host);
  const accounts = shareAccounts(status);
  if ("session" in row) {
    const s = row.session;
    const id = s.chatId || s.sessionId;
    const mark = chatMark(view.status, id, host);
    const kept = keptChat(view.status, id, host);
    const goOn = goOnAt(s);
    // (at a limit with nothing queued: it can go on once, or keep going from then; one at work can keep going)
    const atLimit = goOn > 0 && !queuedChat(view.status, id, host);
    const reopenInCode = s.kind === "chat" && reopensInClaudeCode(view.settings.reopenIn, cliInstalled(status), codeHere);
    return {
      ref: chatRefOf(s, host), fresh: false,
      color: mark.color, notify: mark.notify, starred: !!s.starred,
      keep: kept ? "on" : atLimit || (s.state === "working" && s.entrypoint !== "claude-vscode") ? "off" : "none",
      kept,
      goOnAt: atLimit ? goOn : null,
      // (where it opens in Talpy Chat, its window item does that: nothing else to name)
      place: opensInTalpyChat(s, view.settings.reopenIn, place, host, codeHere) ? "" : openHint(s, host, reopenInCode),
      // (not a background job that has no chat of its own: its id is the job's, talpy_den.py parked_row)
      rename: !!s.chatId && !(isBackground(s) && !!s.jobId && !s.jobSessionId),
      share: canShare(s, status),
      moveAccount: movable(s, accounts),
      moveToClaudeCode: canMoveToClaudeCode(s, codeHere),
      remote: s.remoteSwitch && s.pid != null ? (s.remoteControl ? "on" : "off") : null,
      remoteCan: remoteSwitchCan(s),
      stop: canStop(s, host) ? stopLabel(s) : null,
      working: s.state === "working",
      hide: canHide(s),
      remove: canRemove(s),
    };
  }
  // A chat no Claude has open (Recent chats, ★ Starred chats): it reopens where the switch above them says, when it can
  const c = row.recent;
  const mark = chatMark(view.status, c.sessionId, host);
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
    moveToClaudeCode: false,
    remote: null, remoteCan: false,
    stop: null,
    working: false, hide: false, remove: true,
  };
}

// A chat no list shows (Talpy Chat's header, for a chat that isn't listed any more): its colour, its star, Notify me,
// and where it opens
export function bareMenuFacts(ref: ChatRef, status: Status | null): ChatMenuFacts {
  const mark = chatMark(status, ref.chatId || ref.sessionId, ref.host);
  return {
    ref, fresh: false, color: mark.color, notify: mark.notify, starred: false, keep: "none", kept: null, goOnAt: null,
    place: openHint({ kind: ref.kind ?? "chat", entrypoint: ref.entrypoint ?? "", pid: ref.pid ?? null, openCommand: ref.openCommand }, ref.host),
    rename: false, share: false, moveAccount: false, moveToClaudeCode: false, remote: null, remoteCan: false, stop: null,
    working: false, hide: false, remove: false,
  };
}

// An item of the menu: its act (none: the page's own, Delete this chat…, asked on the row), its words and its tooltip
// (the row button's it replaces, where there was one), a switch's state (toggle, on), and whether it's greyed out
export interface ChatMenuItem { id: ChatAct["act"] | "delete"; label: string; title?: string; toggle?: boolean; on?: boolean; disabled?: boolean; act?: ChatAct }

// VS Code's words for its colour picker (vs/workbench/contrib/sessions/browser/views/sessionGroupAppearancePicker:
// resetColor; its colours are colorName's)
const RESET_COLOR = "Reset to default";

// The menu's groups, in order, a line between them (a group with nothing in it isn't there): the palette (VS Code's
// eight colours, CHAT_COLORS, then Reset to default), the switches, where it opens (the app: Add to the chat area first),
// what else can be done, then Stop,
// Hide and Delete. client: which window it's in (the app: a chat has its own window; VS Code: Talpy Chat's tab);
// now: for Go on at …'s time
export function chatMenu(f: ChatMenuFacts, where: ChatMenuWhere, client: "vscode" | "app", now = Date.now()): ChatMenuItem[][] {
  if (f.fresh) return [];
  const ref = f.ref;
  // what a go-on does first, as the row's buttons said it
  const ending = (ref.pid == null ? "" : ref.kind === "bg" ? " This background chat is stopped first (claude stop)." : " Claude here quits first (its terminal stays open).")
    + " It goes on in the permission mode it had.";
  const palette: ChatMenuItem[] = [
    ...CHAT_COLORS.map((color): ChatMenuItem => ({ id: "color", label: colorName(color), on: f.color === color, act: { act: "color", color } })),
    // (always there, as VS Code's picker has it: with no colour given it does nothing)
    { id: "color", label: RESET_COLOR, ...(f.color !== null ? { act: { act: "color", color: null } as const } : {}) },
  ];
  const switches: ChatMenuItem[] = [
    { id: "star", label: "Star", toggle: true, on: f.starred, act: { act: "star", on: !f.starred },
      title: f.starred ? "Unstar this chat\nA starred chat stays listed under its account's ★ Starred chats, however old it is."
        : "Star this chat\nOnce it isn't listed here any more, a starred chat stays under ★ Starred chats, however old it is." },
    ...(f.keep === "none" ? [] : [{
      id: "keepGoing" as const, label: "Keep going after limits", toggle: true, on: f.keep === "on", act: { act: "keepGoing" as const, on: f.keep !== "on" },
      // (the row's words: its switch's, its Keep going's at a limit)
      title: f.keep === "on" && f.kept ? keptTitle(f.kept)
        : f.goOnAt !== null ? `Keep going after every usage limit: at ${startText(f.goOnAt, now)}, a minute after the limit resets, the chat goes on in the background, and again after every later limit that stops it, until you switch Keep going off.${ending}`
        : "Keep going after every usage limit\nWhen a usage limit stops this chat, it goes on by itself in the background a minute after the limit resets, in the permission mode it had, and again after every later one, until you switch Keep going off. Claude here quits first then (its terminal stays open).",
    }]),
    { id: "notify", label: "Notify me for this chat", toggle: true, on: f.notify, act: { act: "notify", on: !f.notify },
      title: "Notify me for this chat\nOn, it notifies as your settings say. Off, it never notifies (waiting for you, done, usage limits), whatever they say; it still counts in the badge." },
  ];
  const opens: ChatMenuItem[] = [
    // (the app's chat area: in a tile of the dashboard's window, beside its own window if that's open too; not in the
    // tile's own menu, nor in its card's row, which are in it)
    ...(client === "app" && where !== "tile" && where !== "card" ? [{ id: "tile" as const, label: "Add to the chat area", act: { act: "tile" as const },
      title: "Add to the chat area\nTalpy Chat in the dashboard's window, beside the dashboard: its conversation as it goes and a box to reply. Its own window, if it's open, keeps its place: one draft for both." }] : []),
    ...(where === "header" ? [] : [client === "app"
      ? { id: "window" as const, label: "Open in its own window", act: { act: "window" as const }, title: "Open in its own window\nTalpy Chat: its conversation as it goes, a box to reply, and what it changed." }
      : { id: "window" as const, label: "Open in Talpy Chat", act: { act: "window" as const }, title: "Open in Talpy Chat\nIts conversation as it goes, a box to reply, and what it changed." }]),
    ...(f.place ? [{ id: "place" as const, label: f.place, act: { act: "place" as const } }] : []),
  ];
  const more: ChatMenuItem[] = [
    ...(f.goOnAt !== null ? [{ id: "goOn" as const, label: `Go on at ${startText(f.goOnAt, now)}`, act: { act: "goOn" as const },
      title: `Go on once, when the limit resets\nAt ${startText(f.goOnAt, now)}, a minute after the limit resets, the chat goes on in the background, telling Claude that the limit has reset.${ending} If it went on before then, nothing happens.\n\nThis happens once: to have it go on after every later limit too, choose Keep going after limits.` }] : []),
    ...(f.rename ? [{ id: "rename" as const, label: "Rename…", act: { act: "rename" as const },
      title: "Rename…\nThe name you give goes to the chat as /rename, once its turn is over: Claude Code keeps it, and every list shows it." }] : []),
    ...(f.share ? [{ id: "share" as const, label: "Share…", act: { act: "share" as const }, title: shareTitle(ref.host) }] : []),
    ...(f.moveAccount ? [{ id: "moveAccount" as const, label: "Move to another account…", act: { act: "moveAccount" as const },
      title: "Move to another account…\n" + (ref.pid != null
        ? ref.kind === "bg" ? "This background chat is stopped first (claude stop); then the chat is shared with the account you pick and reopens there in a terminal."
          : "Claude here quits first (its terminal stays open); then the chat is shared with the account you pick and reopens there in a terminal."
        : "The chat is shared with the account you pick and reopens there in a terminal.") }] : []),
    ...(f.moveToClaudeCode ? [{ id: "moveToClaudeCode" as const, label: "Move to a Claude Code panel…", act: { act: "moveToClaudeCode" as const },
      title: "Move to a Claude Code panel…\nGo on with this chat in a Claude Code panel: Claude quits in its terminal (the terminal stays open) and the chat reopens in a Claude Code panel. Asks first; a chat that's working or waiting for you is stopped only once you say so." }] : []),
    ...(f.remote ? [{ id: "remoteControl" as const, label: f.remote === "on" ? "Turn off Remote Control" : "Turn on Remote Control",
      act: { act: "remoteControl" as const, on: f.remote !== "on" }, disabled: !f.remoteCan, title: remoteSwitchTitle(f.remote === "on", f.remoteCan) }] : []),
  ];
  // (Stop's, Hide's and Delete's tooltips are the page's: they say where you are, util/chat.ts)
  const last: ChatMenuItem[] = [
    ...(f.stop ? [{ id: "stop" as const, label: f.stop, act: { act: "stop" as const } }] : []),
    ...(f.hide ? [{ id: "hide" as const, label: "Hide this chat", act: { act: "hide" as const } }] : []),
    ...(f.remove && (where === "row" || where === "card") ? [{ id: "delete" as const, label: "Delete this chat…" }] : []),
  ];
  return [palette, switches, opens, more, last].filter((group) => group.length);
}
