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
export { chatRefOf, recentRef, sharedRef } from "../../../core/src/shared/model";

// The account's chats for its pet stage: the ones that need you or work
// first, one per conversation (a chat can have a running and a finished row)
export function stageChats(g: Group): StageChat[] {
  const rank: Record<string, number> = { waiting: 0, working: 1, idle: 2, done: 3 };
  const seen = new Set<string>();
  const out: StageChat[] = [];
  for (const s of g.sessions) {
    const key = petKeyOf(s, g.host);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(g.host ? { key, session: s, host: g.host, order: out.length } : { key, session: s, order: out.length });
  }
  return out.sort((a, b) => (rank[a.session.state] ?? 4) - (rank[b.session.state] ?? 4) || a.order - b.order);
}

export function fiveHourOf(g: Group): number {
  const w = g.limits?.windows.find((w) => w.key === "five_hour");
  return w ? w.pct : 0;
}

// A working chat whose context is nearly full and that has no pet of its own
// to show it; the hero says it now and then
export function contextFullText(groups: Group[], petColor: (key: string) => string): string {
  for (const g of groups)
    for (const s of g.sessions)
      if (s.state === "working" && s.context != null && s.context >= 85 && petColor(petKeyOf(s, g.host)) === "")
        return `${s.name}: context ${Math.round(s.context)}% full`;
  return "";
}

// (in core, as the chat menu reckons with them too: shared/chatMenu.ts)
export { canHide, canRemove, canShare, canShareRecent, canStop, isBackground, openHint, shareTitle } from "../../../core/src/shared/model";

// Stop's tooltip, on a chat's row (while it works) and in its menu: what it does, as its label says (the row's words;
// where Ctrl+C can be typed in is the client's)
export function stopTitle(c: Pick<ChatRef, "kind" | "pid" | "state" | "entrypoint" | "bgStop">): string {
  if (canEndChat(c))
    return c.entrypoint === "claude-vscode"
      ? "Stop this chat…\nAsks first; its Claude Code panel shows it as interrupted and goes on with your next message."
      : hasTurn(c)
        ? `Interrupt or stop this chat…\nAsks first. Interrupting is like Ctrl+C or the stop button of a Claude Code panel (${words(shell).interruptWhere}): its subagents stop too and the chat stays open. Stopping cuts off the current step, Claude quits and its terminal stays open.`
        : "Stop this chat…\nAsks first; Claude quits and its terminal stays open. The chat is kept and shows under Recent chats.";
  return hasTurn(c) && c.bgStop
    ? "Interrupt or stop this background chat…\nAsks first. Interrupting is like Esc in its terminal: the current step and its subagents stop, and the chat stays and takes your next message. Stopping ends its process; the conversation is kept and claude attach resumes it."
    : "Stop this background chat…\nAsks first; the conversation is kept and claude attach resumes it.";
}

export function sharedTagTitle(s: Session): string {
  const info = s.shared;
  if (!info) return "";
  const profiles = (info.profiles ?? []).join(" + ");
  const stopped = info.stoppedCopies?.length
    ? `\nIts background chat on ${info.stoppedCopies.join(", ")} was stopped; ${info.stoppedCopies.join(", ")} shows a link to this ${info.forkOf ? "copy" : "chat"}.`
    : "";
  if (info.forkOf)
    return (
      `Copy of a shared chat\nA copy of a chat shared between the ${profiles} profiles: Claude forked it into a chat of its own on ${s.profile}, so new messages here are only on ${s.profile}.` +
      (info.movedHere ? "\nThe shared chat continued here, so it isn't listed itself." : "") +
      stopped
    );
  return (
    `Shared chat\nThis chat is shared between the ${profiles} profiles: it continues on whichever account you open it with. Only one Claude can have it open at a time.` +
    (s.kind === "chat" ? `\nListed here because it was used on ${s.profile} last.` : "") +
    (info.openIn ? `\nOpen in ${info.openIn} right now.` : "") +
    stopped
  );
}

// Hide's tooltip, after its name: nothing is deleted, and what brings it back
export function hideHint(kind: HiddenKind, host?: string): string {
  const back = host ? `The eye button next to ${hostLabel(host)}'s name brings it back.`
    : `Show Hidden ${HIDDEN_NOUNS[kind][2]} Again (the view's ⋯ menu) brings it back.`;
  return "Only hides it here; nothing is deleted. " + (kind === "chats" ? "It comes back if the chat runs again. " : "") + back;
}

// Delete…'s tooltip, after its name (as Plasma's)
export function deleteHint(kind: "chat" | "plan" | "memory"): string {
  return kind === "chat" ? "Moves it to the Trash, on every account it's shared with, with its subagents and checkpoints; the Recap keeps its numbers. It asks first."
    : kind === "plan" ? "Moves its file to the Trash, on every account it's on. It asks first."
    : "Moves its file to the Trash and takes its line out of MEMORY.md: Claude stops reading it in new chats in its folder. It asks first.";
}
