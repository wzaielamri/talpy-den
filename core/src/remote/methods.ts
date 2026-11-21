// The methods a window and the core call each other by, and the events they send each other, with what each
// carries: both ends type their calls through these, so a wrong name or shape is a type error where it's made.
// Task 7 has the host's (remoteHost.ts in the core, serveHost.ts in the window); Task 8 adds the ports' and the
// session's.
//
// What crosses is JSON:
// - undefined in an object is left out, so "none" in a reply is null;
// - a function doesn't cross: input's validateInput becomes `validates`, then the window asks input.validate;
// - identity doesn't cross: actions, pick items and buttons go as data and come back as indices, which
//   RemoteHost turns into the caller's own.
// The other end is of this very build (the hello checks it), so what it sends is taken as typed; an index is
// still checked against what it indexes before it's used.
//
// The helpers go by direction, "Core" meaning to the core:
// - call and tell: a request and an event, core to window; handle and hear: the window answers and hears them;
// - callCore and tellCore: window to core; handleCore and hearCore: the core answers and hears them.

import type { Disposable } from "../events";
import type {
  ChooseOptions, InputOptions, MessageLevel, MessageOptions, PickButton, PickItem, PickOptions, QuickPickOptions, SettingScope, WindowFolder,
} from "../host";
import type { Connection } from "../protocol/connection";

// How many versions of a pick list's items its indices may name (qp.selection, qp.active): the one shown and the
// one before it, so a row clicked just as new items cross it still names the item clicked
export const KEPT_VERSIONS = 2;

// Where a talpyDen setting is set (HostSettings.inspect)
export interface Inspected { global?: unknown; workspace?: unknown; workspaceFolder?: unknown }

// A pick list's title bar button as it crosses; index: the number the core gave the caller's button the first
// time it was set on that pick list (the same each time it's set again), which qp.button names
export interface WireButton extends PickButton { index: number }

export type LogLevel = "info" | "warn" | "error";

// Requests the core makes of a window
export interface ToWindow {
  // actions: their titles; the answer: the index of the one clicked
  "host.message": { p: { level: MessageLevel; text: string; options?: MessageOptions; actions: string[] }; r: number | null };
  // the answer: the index (pickMany: the indices) of the items picked
  "host.pick": { p: { items: PickItem[]; options?: PickOptions }; r: number | null };
  "host.pickMany": { p: { items: PickItem[]; options?: PickOptions }; r: number[] | null };
  // id: what input.validate names it by while it's open; validates: the caller gave validateInput
  "host.input": { p: { id: number; options: Omit<InputOptions, "validateInput">; validates: boolean }; r: string | null };
  "host.choose": { p: { options: ChooseOptions }; r: string[] | null };
  "host.clipboard.read": { p: Record<string, never>; r: string };
  "host.clipboard.write": { p: { text: string }; r: void };
  "host.openExternal": { p: { url: string }; r: boolean };
  "host.openFile": { p: { path: string }; r: void };
  "host.revealFile": { p: { path: string }; r: void };
  "host.openSettings": { p: { query: string }; r: void };
  "host.showView": { p: Record<string, never>; r: void };
  "host.reloadWindow": { p: Record<string, never>; r: void };
  // the answer: the key after (its value and where it's set), which RemoteHost reads at once
  "host.settings.update": { p: { key: string; value?: unknown; scope?: SettingScope }; r: { value?: unknown; inspect?: Inspected } };
  // the answer: the key's value after, as settings.update's
  "host.settings.updateOther": { p: { section: string; key: string; value?: unknown }; r: { value?: unknown } };
  "host.state.update": { p: { key: string; value?: unknown }; r: void };
}

// Events the core sends a window
export interface WindowEvents {
  "host.statusMessage": { text: string; ms: number };
  // a task running in the core: shown from host.progress till host.progressEnd of its id
  "host.progress": { id: number; where: "window" | "notification"; title: string };
  "host.progressEnd": { id: number };
  "host.log": { level: LogLevel; text: string };
  // A pick list the core made (id: the core's number for it), and what it set on it: version comes with items
  // (each set of items is a version, counted up from 1) and with active and selected, which are indices into
  // that version's items; buttons are the caller's, numbered
  "qp.create": { id: number; options: QuickPickOptions };
  "qp.update": {
    id: number; version?: number; items?: PickItem[]; active?: number[]; selected?: number[]; buttons?: WireButton[]; busy?: boolean;
    keepScrollPosition?: boolean;
  };
  "qp.show": { id: number };
  "qp.hide": { id: number };
  "qp.dispose": { id: number };
}

// Requests a window makes of the core
export interface ToCore {
  // what the caller's validateInput says of value, for the input box of id (null: no problem)
  "input.validate": { p: { id: number; value: string }; r: string | null };
}

// Events a window sends the core: what changed in it, each with the values as they were when it changed
export interface CoreEvents {
  // one per change of the window's state
  "window.focus": { focused: boolean; inUse: boolean };
  // keys: the talpyDen keys a change touched (as settings.get takes them); values and inspect: theirs, after
  "window.settings": { keys: string[]; values: Record<string, unknown>; inspect: Record<string, Inspected> };
  // keys: those of OTHER_SETTINGS a change touched; values: theirs, after
  "window.other": { keys: string[]; values: Record<string, unknown> };
  "window.folders": { folders: WindowFolder[]; remoteAuthority?: string };
  "window.environment": { remoteAuthority?: string };
  // a pick list's: what's typed, the rows ticked or under the cursor (indices into that version's items), a
  // button pressed (its number), Enter, closed
  "qp.value": { id: number; value: string };
  "qp.selection": { id: number; version: number; indices: number[] };
  "qp.active": { id: number; version: number; indices: number[] };
  "qp.button": { id: number; index: number };
  "qp.accept": { id: number };
  "qp.hidden": { id: number };
}

type Answer<R> = R | Promise<R>;

export function call<M extends keyof ToWindow>(conn: Connection, m: M, p: ToWindow[M]["p"]): Promise<ToWindow[M]["r"]> {
  return conn.request<ToWindow[M]["r"]>(m, p);
}

export function callCore<M extends keyof ToCore>(conn: Connection, m: M, p: ToCore[M]["p"]): Promise<ToCore[M]["r"]> {
  return conn.request<ToCore[M]["r"]>(m, p);
}

export function tell<M extends keyof WindowEvents>(conn: Connection, m: M, p: WindowEvents[M]): void {
  conn.notify(m, p);
}

export function tellCore<M extends keyof CoreEvents>(conn: Connection, m: M, p: CoreEvents[M]): void {
  conn.notify(m, p);
}

export function handle<M extends keyof ToWindow>(conn: Connection, m: M, handler: (p: ToWindow[M]["p"]) => Answer<ToWindow[M]["r"]>): Disposable {
  return conn.handle(m, (p) => handler(p as ToWindow[M]["p"]));
}

export function handleCore<M extends keyof ToCore>(conn: Connection, m: M, handler: (p: ToCore[M]["p"]) => Answer<ToCore[M]["r"]>): Disposable {
  return conn.handle(m, (p) => handler(p as ToCore[M]["p"]));
}

export function hear<M extends keyof WindowEvents>(conn: Connection, m: M, listener: (p: WindowEvents[M]) => void): Disposable {
  return conn.on(m, (p) => listener(p as WindowEvents[M]));
}

export function hearCore<M extends keyof CoreEvents>(conn: Connection, m: M, listener: (p: CoreEvents[M]) => void): Disposable {
  return conn.on(m, (p) => listener(p as CoreEvents[M]));
}
