// The chat menu (spec, "The chat menu"): one ⋯ per chat, on its dashboard row, a card, a tile's frame and Talpy Chat's
// header, and a right-click on its row, with everything you can do to that chat. What it offers is reckoned here from
// the chat's row (chatMenuFacts: the same rules the row's buttons had, the facts a page and Talpy Chat's header are
// given), and drawn by the page in that order (chatMenu): VS Code's context menu, a line between its groups, its
// colours VS Code's group colours (Q11: the palette in the menu, with VS Code's words). What each act does is the
// core's (chatActs.ts runChatAct); a page only says which act, for which chat. A chat is its id and host, never its
// name: two chats of one name have their own facts and menu.

import { canHide, canMoveToClaudeCode, canRemove, canShare, canShareRecent, canStop, chatMark, chatRefOf, claudeCodeHere, cliInstalled, clockText, colorName,
         goOnAt, hasTurn, isBackground, keptChat, keptTitle, machineStatus, openChatsIn, openHint, opensInTalpyChat, queuedChat, recentRef, reopensInClaudeCode, shareAccounts,
         cantMoveWhy, moveLabel, moveTitle, SNOOZES, snoozeUntil, startText, talpyPlace, canEndChat, type SnoozeFor } from "./model";
import { remoteSwitchCan, remoteSwitchTitle } from "./pane";
import { CHAT_COLORS, CHATS_OPEN_IN, type ChatColor, type ChatRef, type ChatsOpenIn, type Group, type KeptChat, type RecentChat, type Session, type Status, type ViewState } from "./types";

// What the menu does to its chat (the page's chatAct, for its chat; Talpy Chat's, for its own)
export type ChatAct =
  | { act: "color"; color: ChatColor | null } | { act: "star"; on: boolean } | { act: "keepGoing"; on: boolean } | { act: "notify"; on: boolean }
  | { act: "window" }        // Open in its own window (the app) / Open in Talpy Chat (VS Code): openPane
  | { act: "tab" }           // Open in Editor Tab (VS Code's, with Talpy Chat in the side bar): its pane in a tab of its own
  | { act: "tile" }          // Open side by side (the app's: openPane in a tile beside the area's others, Task 19c)
  | { act: "full" }          // Open in the chat area (the app's: in a tile, in place of the chat of the one you were in last)
  | { act: "place" }         // where it runs: openWindow (its terminal, its Claude Code panel)
  | { act: "goOn" } | { act: "rename" } | { act: "share" } | { act: "moveAccount" } | { act: "moveToClaudeCode" }
  | { act: "remoteControl"; on: boolean } | { act: "stop" } | { act: "hide" }
  | { act: "pickMode" }      // its mode tag's click (a background chat's: modeSwitch): which permission mode, then that
  | { act: "clickOpens"; where: ChatsOpenIn } // Click opens in (the app's): Open chats in, set from the menu, for every chat
  // a chat that needs you put aside (Mark as done; Snooze, for how long: SNOOZES), or needing you again ("none")
  | { act: "hold"; hold: "done" | SnoozeFor | "none" };

const SWITCHES: readonly string[] = ["star", "keepGoing", "notify", "remoteControl"];
const PLAIN: readonly string[] = ["window", "tab", "tile", "full", "place", "goOn", "rename", "share", "moveAccount", "moveToClaudeCode", "stop", "hide", "pickMode"];
const HOLDS: readonly string[] = ["done", ...SNOOZES, "none"];

// One of the menu's acts, with what it needs (a page's message is checked before anything runs)
export function isChatAct(v: unknown): v is ChatAct {
  if (!v || typeof v !== "object") return false;
  const a = v as { act?: unknown; on?: unknown; color?: unknown; hold?: unknown };
  if (typeof a.act !== "string") return false;
  if (a.act === "color") return a.color === null || (typeof a.color === "string" && (CHAT_COLORS as readonly string[]).includes(a.color));
  if (a.act === "hold") return typeof a.hold === "string" && HOLDS.includes(a.hold);
  if (a.act === "clickOpens") return typeof (v as { where?: unknown }).where === "string" && (CHATS_OPEN_IN as readonly string[]).includes((v as { where: string }).where);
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
  // it needs you ("needs": Mark as done, Snooze), or you put it aside ("done", "snooze": undone by Mark as needing me,
  // Unsnooze; the core's session.held); null: neither. Older facts leave it out
  hold?: "needs" | "done" | "snooze" | null;
  // Open in Editor Tab: VS Code's window, with Talpy Chat in the side bar (talpyDen.chatPlace), so a chat can open in a
  // tab of its own too (ViewSettings.chatTabs). Older facts leave it out
  tab?: boolean;
  // a running chat that could move to another account, but not now (working, waiting, in a Claude Code panel): why, its
  // item shown greyed. Older facts leave it out
  moveWhy?: string | null;
  // the app's: where a click on it opens it (Open chats in: its item says Click, and Click opens in has it checked);
  // null: a click opens the chat itself (Click opens pane off). Older facts, and VS Code's, leave it out
  click?: ChatsOpenIn | null;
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

// (the app's: where a click on a chat opens it, as Open chats in says; none with Click opens pane off; VS Code's: not there)
function clickFact(view: ChatMenuView): Pick<ChatMenuFacts, "click"> {
  const where = view.settings.chatOpensIn;
  return where ? { click: view.settings.clickOpensPane !== false ? where : null } : {};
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
      moveWhy: !!s.chatId && accounts.length >= 2 && !movable(s, accounts) && !canShare(s, status) && s.pid != null ? cantMoveWhy(s) : null,
      moveToClaudeCode: canMoveToClaudeCode(s, codeHere),
      remote: s.remoteSwitch && s.pid != null ? (s.remoteControl ? "on" : "off") : null,
      remoteCan: remoteSwitchCan(s),
      stop: canStop(s, host) ? stopLabel(s) : null,
      working: s.state === "working",
      hide: canHide(s),
      remove: canRemove(s),
      hold: s.held ? s.held.kind : s.state === "waiting" ? "needs" : null,
      tab: view.settings.chatTabs === true,
      ...clickFact(view),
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
    tab: view.settings.chatTabs === true,
    ...clickFact(view),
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
// (items: a submenu's, Snooze's, which has no act of its own)
// (key: the words at its right, as a shortcut's: Click, on the place a click opens a chat in; radio: one of a few to pick
// from, on: the one picked)
export interface ChatMenuItem { id: ChatAct["act"] | "delete" | "snooze" | "clickOpensIn"; label: string; title?: string; toggle?: boolean; on?: boolean; disabled?: boolean; act?: ChatAct;
                                items?: ChatMenuItem[]; key?: string; radio?: boolean }

// Click opens in's submenu (the app's): Open chats in's three, the one set checked
const CLICK_LABELS: Record<ChatsOpenIn, string> = { full: "The chat area", area: "The chat area, side by side", window: "Its own window" };
const CLICK_TITLES: Record<ChatsOpenIn, string> = {
  full: "A click on a chat shows it in the chat area, in place of the chat you were in last there.",
  area: "A click on a chat shows it in the chat area, beside the chats already there.",
  window: "A click on a chat opens it in a window of its own.",
};
function clickItems(now: ChatsOpenIn): ChatMenuItem[] {
  return CHATS_OPEN_IN.map((where) => ({ id: "clickOpens" as const, label: CLICK_LABELS[where], radio: true, on: where === now,
    act: { act: "clickOpens" as const, where }, title: `${CLICK_LABELS[where]}\n${CLICK_TITLES[where]} Settings: App, Open chats in.` }));
}

// Snooze's submenu: how long, each its own act (snoozeUntil); tomorrow's time as this computer's clock says it
function snoozeItems(now: number): ChatMenuItem[] {
  const label = (c: SnoozeFor) => c === "1h" ? "For 1 hour" : c === "3h" ? "For 3 hours"
    : c === "tomorrow" ? `Until tomorrow, ${clockText(snoozeUntil("tomorrow", new Date(now))!)}` : "Until it changes";
  return SNOOZES.map((c) => ({ id: "hold" as const, label: label(c), act: { act: "hold" as const, hold: c } }));
}

// VS Code's words for its colour picker (vs/workbench/contrib/sessions/browser/views/sessionGroupAppearancePicker:
// resetColor; its colours are colorName's)
const RESET_COLOR = "Reset to default";

// The menu's groups, in order, a line between them (a group with nothing in it isn't there): the palette (VS Code's
// eight colours, CHAT_COLORS, then Reset to default), a chat that needs you put aside (Mark as done, Snooze and its
// submenu) or back (Mark as needing me, Unsnooze), the switches, where it opens (the app: Open in the chat area, Open
// side by side, Open in its own window, the one a click does saying Click, then Click opens in on a row),
// what else can be done, then Stop,
// Hide and Delete. client: which window it's in (the app: a chat has its own window; VS Code: Talpy Chat's tab);
// now: for Go on at …'s time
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
  // a chat that needs you: put aside (Mark as done, Snooze), or, put aside, needing you again
  const aside: ChatMenuItem[] = f.hold === "needs" ? [
    { id: "hold", label: "Mark as done", act: { act: "hold", hold: "done" },
      title: "Mark as done\nIt no longer counts as needing you (badge, notifications, Focus) until it continues or asks something new." },
    { id: "snooze", label: "Snooze", items: snoozeItems(now),
      title: "Snooze\nIt no longer counts as needing you until the time you pick, or until it continues or asks something new." },
  ] : f.hold === "done" ? [
    { id: "hold", label: "Mark as needing me", act: { act: "hold", hold: "none" }, title: "Mark as needing me\nYou marked it done: it counts as needing you again." },
  ] : f.hold === "snooze" ? [
    { id: "hold", label: "Unsnooze", act: { act: "hold", hold: "none" }, title: "Unsnooze\nIt counts as needing you again." },
  ] : [];
  const switches: ChatMenuItem[] = [
    { id: "star", label: "Star", toggle: true, on: f.starred, act: { act: "star", on: !f.starred },
      title: f.starred ? "Unstar this chat\nRemoves it from ★ Starred chats."
        : "Star this chat\nKeeps it under ★ Starred chats, however old it gets." },
    ...(f.keep === "none" ? [] : [{
      id: "keepGoing" as const, label: "Keep going after limits", toggle: true, on: f.keep === "on", act: { act: "keepGoing" as const, on: f.keep !== "on" },
      // (the row's words: its switch's, its Keep going's at a limit)
      title: f.keep === "on" && f.kept ? keptTitle(f.kept)
        : f.goOnAt !== null ? `Keep going after limits\nContinues the chat in the background at ${startText(f.goOnAt, now)}, a minute after the limit resets, and after every later limit, until you turn this off.${ending}`
        : "Keep going after limits\nWhen a usage limit stops this chat, it continues in the background a minute after the limit resets, in the same permission mode, until you turn this off. Claude quits in its terminal first; the terminal stays open.",
    }]),
    { id: "notify", label: "Notify me for this chat", toggle: true, on: f.notify, act: { act: "notify", on: !f.notify },
      title: "Notify me for this chat\nWhen off, this chat sends no notifications, whatever your settings say. It still counts in the badge." },
  ];
  // (the app's: the place a click opens it in says Click at its right, as a shortcut would)
  const click = (place: ChatsOpenIn) => (f.click === place ? { key: "Click" } : {});
  const opens: ChatMenuItem[] = [
    // (the app's chat area: in a tile of the dashboard's window, in place of the chat of the one you were in last, or
    // beside the others; not in the tile's own menu, nor in its card's row, which are in it)
    ...(client === "app" && where !== "tile" && where !== "card" ? [
      { id: "full" as const, label: "Open in the chat area", act: { act: "full" as const }, ...click("full"),
        title: "Open in the chat area\nShows the chat in the dashboard's window, in place of the chat you were in last there. A chat with text you haven't sent keeps its place: this one opens beside it. Its own window closes, keeping any text you typed." },
      { id: "tile" as const, label: "Open side by side", act: { act: "tile" as const }, ...click("area"),
        title: "Open side by side\nShows the chat in the dashboard's window, beside the chats already there. Its own window closes, keeping any text you typed." },
    ] : []),
    ...(where === "header" ? [] : [client === "app"
      ? { id: "window" as const, label: "Open in its own window", act: { act: "window" as const }, ...click("window"), title: "Open in its own window\nOpens the chat in Talpy Chat: the conversation, a reply box and its changes." }
      : { id: "window" as const, label: "Open in Talpy Chat", act: { act: "window" as const }, title: "Open in Talpy Chat\nThe conversation, a reply box and its changes." }]),
    // (VS Code's, with Talpy Chat in the side bar: a tab of its own instead, one in the side bar moved there; not in Talpy
    // Chat's own header, whose view has it in its title bar)
    ...(client === "vscode" && f.tab && where !== "header" ? [{ id: "tab" as const, label: "Open in Editor Tab", act: { act: "tab" as const },
      title: "Open in Editor Tab\nOpens Talpy Chat in an editor tab, so you can split it, move it or keep several chats open. If it's in the side bar, it moves to the tab." }] : []),
    ...(f.place ? [{ id: "place" as const, label: f.place, act: { act: "place" as const } }] : []),
    // (the app's, on a dashboard row: where a click opens chats, picked here as in Settings, so it isn't missed)
    ...(client === "app" && where === "row" && f.click ? [{ id: "clickOpensIn" as const, label: "Click opens in", items: clickItems(f.click),
      title: "Click opens in\nWhere a click on a chat opens it. Settings: App, Open chats in." }] : []),
  ];
  const more: ChatMenuItem[] = [
    ...(f.goOnAt !== null ? [{ id: "goOn" as const, label: `Go on at ${startText(f.goOnAt, now)}`, act: { act: "goOn" as const },
      title: `Continue once when the limit resets\nAt ${startText(f.goOnAt, now)}, a minute after the reset, the chat continues in the background.${ending} Nothing happens if it continued before then. To continue after every limit, choose Keep going after limits.` }] : []),
    ...(f.rename ? [{ id: "rename" as const, label: "Rename…", act: { act: "rename" as const },
      title: "Rename…\nRenames the chat with /rename once its turn ends. Claude Code and every list use the new name." }] : []),
    // (one item, one list: the accounts to move it to, then, for a chat no Claude has open, sharing it with all or
    // keeping it on one; Share… and Move to another account… were two items that both moved it)
    ...(f.moveAccount || f.share ? [{ id: "moveAccount" as const, label: moveLabel(f.share), act: { act: "moveAccount" as const },
      title: moveTitle(ref, f.share, f.remote === "on") }]
      : f.moveWhy ? [{ id: "moveAccount" as const, label: moveLabel(false), disabled: true, title: f.moveWhy }] : []),
    ...(f.moveToClaudeCode ? [{ id: "moveToClaudeCode" as const, label: "Move to a Claude Code panel…", act: { act: "moveToClaudeCode" as const },
      title: "Move to a Claude Code panel…\nQuits Claude in its terminal (the terminal stays open) and reopens the chat in a Claude Code panel. Asks first if the chat is working or waiting for you." }] : []),
    ...(f.remote ? [{ id: "remoteControl" as const, label: f.remote === "on" ? "Turn off Remote Control" : "Turn on Remote Control",
      act: { act: "remoteControl" as const, on: f.remote !== "on" }, disabled: !f.remoteCan, title: remoteSwitchTitle(f.remote === "on", f.remoteCan) }] : []),
  ];
  // (Stop's, Hide's and Delete's tooltips are the page's: they say where you are, util/chat.ts)
  const last: ChatMenuItem[] = [
    ...(f.stop ? [{ id: "stop" as const, label: f.stop, act: { act: "stop" as const } }] : []),
    ...(f.hide ? [{ id: "hide" as const, label: "Hide this chat", act: { act: "hide" as const } }] : []),
    ...(f.remove && (where === "row" || where === "card") ? [{ id: "delete" as const, label: "Delete this chat…" }] : []),
  ];
  return [palette, aside, switches, opens, more, last].filter((group) => group.length);
}
