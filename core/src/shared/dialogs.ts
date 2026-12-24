// Dialogs a page draws for a host that has none of its own (the app: no VS Code to show a quick pick, an input box,
// a message box or a toast), as the core's Dialogs asks them (app/dialogs.ts) and a page's DialogLayer shows and
// answers them (vscode/webview/components/DialogLayer.tsx). They look and work as VS Code's own; in VS Code a page
// gets the New Chat dialog alone (vscode/src/pageDialogs.ts), the rest being VS Code's.
//
// What crosses is JSON, as across the connection (remote/methods.ts): items, actions and buttons go as data and come
// back as indices, which Dialogs turns into the caller's own. A pick list's indices name a version of its items (each
// set of items is one), and each of its buttons has a number for good (index), so a row or a button clicked just as
// new ones come still names the one clicked.

import type { NewChatAnswer, NewChatChosen, NewChatForm, NewChatHeld } from "./newChat";

// A row of a pick list (host.ts PickItem as it shows): separator, a heading line, not a choice; icon, a codicon id;
// heading, a choice drawn as a heading (1 a machine's, 2 a kind of thing under it); indent, how many steps in
export interface DialogItem {
  label: string; description?: string; detail?: string; picked?: boolean; alwaysShow?: boolean; separator?: boolean; icon?: string; heading?: 1 | 2;
  indent?: number;
}

// Words that aren't Talpy Den's own (a chat's name, what was said in it, an agent's choice), for a pick list's row or
// the status line: "make -j$(nproc)" is a codicon's markup there (VS Code's, which has no way to turn it off, and the
// page's, drawn as VS Code's), so what looks like one gets a character of no width after its $, and shows as it is.
// asWritten: the words again (a page draws and searches those)
export const asWords = (text: string): string => text.replace(/\$(?=\([A-Za-z0-9-]+(?:~[A-Za-z]+)?\))/g, "$\u200b");
export const asWritten = (text: string): string => text.replace(/\$\u200b(?=\()/g, "$");

// A button in a pick list's title bar: icon, a codicon id; index, the number Dialogs gave the caller's button the first
// time it was set (the same each time it's set again), which dialogButton names
export interface DialogButton { icon: string; tooltip: string; index: number }

export type Dialog =
  // modal: a box over the page (VS Code's dialog); else a toast; actions: their titles (dialogAnswer's index); close: a
  // modal one's action that closes it (VS Code's isCloseAffordance), in place of Cancel
  | { kind: "message"; id: number; level: "info" | "warning" | "error"; text: string; detail?: string; modal: boolean; actions: string[]; close?: number }
  // live: a quickPick (what's typed goes to the core, and it stays till the core closes it); version: of items (1 and
  // on); active and selected: indices into that version's items; ignoreFocusOut: a click outside doesn't dismiss it
  | { kind: "pick"; id: number; many: boolean; live: boolean; version: number; items: DialogItem[]; title?: string; placeHolder?: string;
      matchOnDescription?: boolean; matchOnDetail?: boolean; sortByLabel?: boolean; active?: number[]; selected?: number[];
      buttons?: DialogButton[]; busy?: boolean; ignoreFocusOut?: boolean; inTitleBar?: boolean }
  // validates: what's typed goes to the core (dialogValue), which answers its problem (dialogUpdate)
  | { kind: "input"; id: number; title?: string; prompt?: string; placeHolder?: string; value?: string; password?: boolean; validates: boolean;
      ignoreFocusOut?: boolean }
  // statusMessage: shown ms (VS Code: in its status bar)
  | { kind: "status"; id: number; text: string; ms: number }
  // a task running in the core, until dialogClose; where: VS Code's status bar ("window") or a toast ("notification")
  | { kind: "progress"; id: number; title: string; where?: "window" | "notification" }
  // the New Chat dialog (shared/newChat.ts), over the dimmed page as a modal message is
  | { kind: "newChat"; id: number; form: NewChatForm };

// core -> page
export type DialogHostMessage =
  | { type: "dialog"; dialog: Dialog }
  // a pick list's caller changed it (version comes with items, and with active and selected, which index that
  // version's items); an input's problem with the value typed last (null: none); the folder a New Chat dialog's
  // Choose a Folder… picked (dialogChoose), and the machine it's on
  | { type: "dialogUpdate"; id: number; version?: number; items?: DialogItem[]; active?: number[]; selected?: number[];
      buttons?: DialogButton[]; busy?: boolean; keepScrollPosition?: boolean; problem?: string | null; chosen?: NewChatChosen;
      form?: NewChatForm } // (form: a New Chat dialog's, newer: its other agents found)
  | { type: "dialogClose"; id: number };

// page -> core
export type DialogPageMessage =
  // an action, a row (pick), the rows ticked (pickMany), the value (input), or null: dismissed (Escape, closed, gone
  // after its time). A live pick's: Enter (its indices: what's picked, told just before as dialogSelection), or null:
  // hidden. A New Chat dialog's: newChat (go false: cancelled), or none (gone with its page)
  | { type: "dialogAnswer"; id: number; index?: number | null; indices?: number[] | null; value?: string | null; newChat?: NewChatAnswer }
  // typed: an input's (to validate), a live pick's, or a New Chat dialog's task so far (a moment after the last key):
  // kept should its page go; one drawn in place says all it holds (newChat)
  | { type: "dialogValue"; id: number; value: string; newChat?: NewChatHeld }
  // a live pick's: the row under the cursor, the rows ticked (or picked), of the items of that version
  | { type: "dialogActive"; id: number; version: number; indices: number[] }
  | { type: "dialogSelection"; id: number; version: number; indices: number[] }
  // a title bar button pressed: its index
  | { type: "dialogButton"; id: number; index: number }
  // a New Chat dialog's Choose a Folder…: the folder dialog shown for the entry picked (its id: on its machine), the
  // folder picked told back (dialogUpdate's chosen)
  | { type: "dialogChoose"; id: number; entry: string }
  // a model starred in a New Chat dialog's list, or not any more (shared/newChat.ts NewChatStar), checked by the core;
  // told back as a newer form
  | { type: "dialogStar"; id: number; star: unknown };

// How long a toast shows before it goes, by its level, as VS Code's (NotificationsToasts.PURGE_TIMEOUT): a page's toast
// counted from when it came while the page is visible (vscode/webview/util/dialogs.ts toastExpires), the app's desktop
// notification as its expiry (AppHost)
export const TOAST_MS: Readonly<Record<"info" | "warning" | "error", number>> = { info: 15000, warning: 18000, error: 20000 };

// Whether a toast is sticky, as VS Code's: it never goes by itself; an error with actions, a task's progress (till it
// ends). (A page's toast unfolded is sticky too, till it's folded again: the page's own)
export function toastSticky(d: { kind: "message"; level: "info" | "warning" | "error"; actions: readonly string[] } | { kind: "progress" }): boolean {
  return d.kind === "progress" || (d.level === "error" && d.actions.length > 0);
}

const PAGE_TYPES: ReadonlySet<string> = new Set<DialogPageMessage["type"]>(["dialogAnswer", "dialogValue", "dialogActive", "dialogSelection", "dialogButton", "dialogChoose", "dialogStar"]);

// Whether a page's message is one of these: its host's to answer, never the dashboard's or a chat's
export function isDialogPageMessage(m: unknown): m is DialogPageMessage {
  if (!m || typeof m !== "object") return false;
  const { type, id } = m as { type?: unknown; id?: unknown };
  return typeof type === "string" && PAGE_TYPES.has(type) && typeof id === "number" && Number.isInteger(id);
}
