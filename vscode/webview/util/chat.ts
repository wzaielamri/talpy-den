// Keys, chat references and per-row rules shared by the components. The
// extension does the work (open, stop, share, menus); the webview only says
// which chat, as a ChatRef.

import { chatResource } from "../../../core/src/shared/chatDrag";
import { canEndChat, hasTurn, HIDDEN_NOUNS, type HiddenKind, petKeyOf, hostLabel } from "../../../core/src/shared/model";
import type { ChatRef, Group, Session } from "../../../core/src/shared/types";
import type { StageChat } from "../pets/api";
import { shell } from "./shell";
import { words } from "./words";

// A chat's name dragged onto VS Code's editor area: its Talpy Chat in a tab where it's let go (a new group beside one,
// on its edge), as a file's name does. The drag names the chat as a resource (core/src/shared/chatDrag.ts), which the
// extension's editor for it opens (vscode/src/chatEditor.ts); ResourceURLs, the one kind of drag VS Code's editor area
// opens (not text/uri-list: a text editor would take that as text). Its label: VS Code's, the name 10 px right of and
// below the pointer. VS Code's page only (the app's rows drag into its chat area: area/drag.ts), and a chat with an id
export function editorDrag(chat: ChatRef): { draggable?: boolean; onDragStart?: (e: DragEvent) => void } {
  const resource = shell === "vscode" ? chatResource(chat.host ?? "", chat.chatId || chat.sessionId) : null;
  if (!resource) return {};
  return {
    draggable: true,
    onDragStart: (e) => {
      const data = e.dataTransfer;
      if (!data) return;
      data.setData("ResourceURLs", JSON.stringify([resource]));
      data.effectAllowed = "copyMove";
      const label = document.createElement("div");
      label.className = "area-drag-label";
      label.textContent = chat.name;
      document.body.appendChild(label);
      data.setDragImage(label, -10, -10);
      setTimeout(() => label.remove(), 0);
    },
  };
}

// What a draggable name's tooltip ends with (editorDrag)
export function editorDragHint(chat: ChatRef): string {
  return editorDrag(chat).draggable ? "\nDrag it to the editor area to open it in an editor tab." : "";
}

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
export { canHide, canRemove, canShare, canShareRecent, canStop, isBackground, openHint } from "../../../core/src/shared/model";

// Stop's tooltip, on a chat's row (while it works) and in its menu: what it does, as its label says (the row's words;
// where Ctrl+C can be typed in is the client's)
export function stopTitle(c: Pick<ChatRef, "kind" | "pid" | "state" | "entrypoint" | "bgStop">): string {
  if (canEndChat(c))
    return c.entrypoint === "claude-vscode"
      ? "Stop this chat…\nAsks first. The Claude Code panel shows it as interrupted and continues with your next message."
      : hasTurn(c)
        ? `Interrupt or stop this chat…\nAsks first. Interrupt works like Ctrl+C (${words(shell).interruptWhere}): the current step and its subagents stop, and the chat stays open. Stop ends the step and quits Claude; the terminal stays open.`
        : "Stop this chat…\nAsks first. Claude quits and the terminal stays open; the chat stays under Recent chats.";
  return hasTurn(c) && c.bgStop
    ? "Interrupt or stop this background chat…\nAsks first. Interrupt works like Esc: the current step and its subagents stop, and the chat waits for your next message. Stop ends its process; the conversation is kept, and claude attach resumes it."
    : "Stop this background chat…\nAsks first. The conversation is kept, and claude attach resumes it.";
}

export function sharedTagTitle(s: Session): string {
  const info = s.shared;
  if (!info) return "";
  const stopped = info.stoppedCopies?.length ? `\nIts background chat on ${info.stoppedCopies.join(", ")} was stopped.` : "";
  if (info.forkOf) return `Copy of a shared chat\nForked on ${s.profile}: new messages are saved on ${s.profile} only.` + stopped;
  return `Shared with ${(info.profiles ?? []).join(", ")}\nIt continues on whichever account opens it. Only one can have it open at a time.` +
    (info.openIn ? `\nOpen in ${info.openIn}.` : "") + stopped;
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
