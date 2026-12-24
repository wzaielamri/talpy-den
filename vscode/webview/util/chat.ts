// Keys, chat references and per-row rules shared by the components. The
// extension does the work (open, stop, share, menus); the webview only says
// which chat, as a ChatRef.

import { canEndChat, hasTurn, HIDDEN_NOUNS, type HiddenKind, petKeyOf, hostLabel } from "../../../core/src/shared/model";
import type { ChatRef, Group, Session } from "../../../core/src/shared/types";
import type { StageChat } from "../pets/api";
import { shell } from "./shell";
import { words } from "./words";

// An account's key: ids are only unique per machine
export function groupKeyOf(g: Group): string {
  return (g.host ? g.host + "/" : "") + g.id;
}

// A row's key, for UI state kept across polls (open subagent trees): by its
// chat, not its key, which goes from live to job when a background session ends
export function rowKeyOf(s: Pick<Session, "key" | "profileDir" | "sessionId" | "chatId">, host?: string): string {
  return (host ? host + "|" : "") + s.profileDir + "/" + (s.chatId || s.sessionId);
}

// The keys of a list's rows, each one used once in it: its own (Preact's key: the row's key) and the one its slide goes
// by (useFlip's data-flip: its chat's, rowKeyOf, which it keeps from live to job). A chat on two rows (two background
// records of one conversation, say) gives the later row its own key after the chat's: with one, useFlip moved the first
// row from where the second is at every render, and the two looked to swap places
export function listKeys(sessions: readonly Pick<Session, "key" | "profileDir" | "sessionId" | "chatId">[], host?: string): { key: string; flip: string }[] {
  const keys = new Set<string>(), flips = new Set<string>();
  const once = (used: Set<string>, first: string, then: string): string => {
    let k = used.has(first) ? then : first;
    for (let n = 2; used.has(k); n++) k = `${then}#${n}`;
    used.add(k);
    return k;
  };
  return sessions.map((s) => {
    const chat = rowKeyOf(s, host);
    return { key: once(keys, s.key, s.key), flip: once(flips, chat, chat + "|" + s.key) };
  });
}

// (built where the extension can rebuild them from its own state: model.ts)
export { chatRefOf, recentRef } from "../../../core/src/shared/model";

// A machine's chats for its pet stage (its rows: core's machineRows): the ones that need you or work
// first, one per conversation (a chat can have a running and a finished row); not one that isn't running. color: each
// one's (util/chatColors.ts)
export function stageChats(rows: readonly { session: Session; group: Group }[], color: (s: Session, host?: string) => string = () => ""): StageChat[] {
  const rank: Record<string, number> = { waiting: 0, working: 1, idle: 2, done: 3 };
  const seen = new Set<string>();
  const out: StageChat[] = [];
  for (const { session: s, group: g } of rows) {
    const key = petKeyOf(s, g.host);
    if (s.notRunning || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, session: s, ...(g.host ? { host: g.host } : {}), order: out.length, color: color(s, g.host) });
  }
  return out.sort((a, b) => (rank[a.session.state] ?? 4) - (rank[b.session.state] ?? 4) || a.order - b.order);
}

// A working chat whose context is nearly full and that has no pet of its own
// to show it; the hero says it now and then
export function contextFullText(groups: Group[], hasPet: (key: string) => boolean): string {
  for (const g of groups)
    for (const s of g.sessions)
      if (s.state === "working" && s.context != null && s.context >= 85 && !hasPet(petKeyOf(s, g.host)))
        return `${s.name}: context ${Math.round(s.context)}% full`;
  return "";
}

// (in core, as the chat menu reckons with them too: shared/chatMenu.ts)
export { canHide, canRemove, canShare, canShareRecent, canStop, isBackground, openHint } from "../../../core/src/shared/model";

// Stop's tooltip, on a chat's row (while it works) and in its menu: what it does, as its label says (the row's words;
// where Ctrl+C can be typed in is the client's)
export function stopTitle(c: Pick<ChatRef, "kind" | "pid" | "state" | "entrypoint" | "bgStop">): string {
  if (canEndChat(c))
    return c.entrypoint === "claude-vscode"
      ? "Stop This Chat…\nAsks first. The Claude Code panel shows it as interrupted and continues with your next message."
      : hasTurn(c)
        ? `Interrupt or Stop This Chat…\nAsks first. Interrupt works like Ctrl+C (${words(shell).interruptWhere}): the current step and its subagents stop, and the chat stays open. Stop ends the step and quits Claude; the terminal stays open.`
        : "Stop This Chat…\nAsks first. Claude quits and the terminal stays open; the chat stays under Recent chats.";
  return hasTurn(c) && c.bgStop
    ? "Interrupt or Stop This Background Chat…\nAsks first. Interrupt works like Esc: the current step and its subagents stop, and the chat waits for your next message. Stop ends its process; the conversation is kept, and claude attach resumes it."
    : "Stop This Background Chat…\nAsks first. The conversation is kept, and claude attach resumes it.";
}

export function sharedTagTitle(s: Session): string {
  const info = s.shared;
  if (!info) return "";
  const stopped = info.stoppedCopies?.length ? `\nIts background chat on ${info.stoppedCopies.join(", ")} was stopped.` : "";
  if (info.forkOf) return `Copy of a shared chat\nForked on ${s.profile}: new messages are saved on ${s.profile} only.` + stopped;
  return `Shared with ${(info.profiles ?? []).join(", ")}\nIt continues on whichever account opens it. Only one can have it open at a time.` +
    (info.openIn && !s.alsoOn?.length ? `\nOpen in ${info.openIn}.` : "") + stopped;
}

// A chat Claude has open on another account too (Session.alsoOn): its tag and that tag's tooltip
export function alsoOnTag(on: string[]): string {
  return `Also open on ${on.join(", ")}`;
}
export function alsoOnTitle(on: string[]): string {
  return `${alsoOnTag(on)}\n${on.length > 1 ? "Several Claudes write" : "Two Claudes write"} to this chat at once, and neither sees what the other does. Exit it on one account.`;
}

// A chat with copies that don't follow it any more (Session.apart): its tag and that tag's tooltip
export const APART_TAG = "Separate copies";
export function apartTitle(apart: string[]): string {
  const has = apart.length === 1 ? "has a copy" : "have copies";
  return `${apart.join(", ")} ${has} of this chat that no longer ${apart.length === 1 ? "follows" : "follow"} it: what's new here doesn't show there. Moving or sharing the chat joins them again.`;
}

// Hide's tooltip, after its name: nothing is deleted, and what brings it back
export function hideHint(kind: HiddenKind, host?: string): string {
  const back = host ? `the eye button next to ${hostLabel(host)}` : `Show Hidden ${HIDDEN_NOUNS[kind][2]} Again in the ⋯ menu`;
  return kind === "chats" ? `Hides it here and closes it in Talpy Chat; nothing is deleted. It returns if the chat runs again, or with ${back}.`
    : `Hides it here; nothing is deleted. To show it again, use ${back}.`;
}

// Hide's tooltip on a chat listed because Talpy Chat has it open (Not running: model.ts openRows)
export const NOT_RUNNING_HIDE = "Closes it in Talpy Chat, which takes it off this list: it's in Recent chats again. Nothing is deleted.";

// Delete…'s tooltip, after its name (as Plasma's)
export function deleteHint(kind: "chat" | "plan" | "memory"): string {
  return kind === "chat" ? "Asks first. Moves the chat, its subagents and checkpoints to the Trash on every account it's shared with, and closes it in Talpy Chat; the Recap keeps its numbers."
    : kind === "plan" ? "Asks first. Moves the plan's file to the Trash on every account it's on."
    : "Asks first. Moves the memory's file to the Trash and removes its line from MEMORY.md, so Claude no longer reads it.";
}
