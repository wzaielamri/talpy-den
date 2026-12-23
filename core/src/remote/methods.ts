// The methods a window and the core call each other by, and the events they send each other, with what each
// carries: both ends type their calls through these, so a wrong name or shape is a type error where it's made.
// The host's (remoteHost.ts in the core, serveHost.ts in the window), the ports' (remotePorts.ts, servePorts.ts)
// and the session's (serveSession.ts in the core, remoteSession.ts in the window).
//
// What crosses is JSON:
// - undefined in an object is left out, so "none" in a reply is null;
// - a function doesn't cross: input's validateInput becomes `validates`, then the window asks input.validate;
// - identity doesn't cross: actions, pick items and buttons go as data and come back as indices, which
//   RemoteHost turns into the caller's own; a terminal, a chat's surface and a dashboard's page go as ids.
// The other end is of this very build (the hello checks it), so what it sends is taken as typed; an index is
// still checked against what it indexes before it's used.
//
// The helpers go by direction, "Core" meaning to the core:
// - call and tell: a request and an event, core to window; handle and hear: the window answers and hears them;
// - callCore and tellCore: window to core; handleCore and hearCore: the core answers and hears them.

import type { Comparison } from "../comparisons";
import type { Disposable } from "../events";
import type {
  ChooseOptions, InputOptions, MessageLevel, MessageOptions, NoticeAnswer, NoticeRequest, PickButton, PickItem, PickOptions, QuickPickOptions, SaveOptions,
  SettingScope, WindowFolder,
} from "../host";
import type { ChatPage, ChatPlace, ChatWhere, Place, PlanComment, WindowView } from "../ports";
import { CLOSING, type Connection } from "../protocol/connection";
import type { AgentsBusy, SessionCall } from "../session";
import type { NewChatAnswer, NewChatForm } from "../shared/newChat";
import type { PaneHostMessage, PaneMessage } from "../shared/pane";
import type { HostMessage } from "../shared/types";

// How many versions of a pick list's items its indices may name (qp.selection, qp.active): the one shown and the
// one before it, so a row clicked just as new items cross it still names the item clicked
export const KEPT_VERSIONS = 2;

// Where a talpyDen setting is set (HostSettings.inspect)
export interface Inspected { global?: unknown; workspace?: unknown; workspaceFolder?: unknown }

// A pick list's title bar button as it crosses; index: the number the core gave the caller's button the first
// time it was set on that pick list (the same each time it's set again), which qp.button names
export interface WireButton extends PickButton { index: number }

export type LogLevel = "info" | "warn" | "error";

// The address a chat's page loads one of this computer's files at, as the core gives it (PaneSurface.resourceUri):
// RESOURCE and the file's path. The window turns it into its surface's own address before it posts (servePorts.ts)
export const RESOURCE = "talpy-resource:";

// What a dashboard's page is, as a window tells the core (its hello's pages, page.open)
export interface WirePage { id: string; editorTab: boolean; agents?: true; visible: boolean; ready: boolean }

// What a window's own UI says of Claude Code's panel (EditorPort's synchronous members), as it is now
export interface WireEditor { claudeCodeInstalled: boolean; localPanelConfigDir: string; localPanelProfileKey: string }

// Where a window's chats open, as it is now: whether a chat waits for its place (PaneSurfaces.openLater), and the
// place one opened now shows in (PaneSurfaces.place)
export interface WireChats extends ChatPlace { openLater: boolean }

type RunOptions = { private?: boolean; chatOn?: string; chatOnCheckedAt?: number; agent?: string };

// Requests the core makes of a window
export interface ToWindow {
  // whether the window answers (the core pings an app's: RemoteHost's answers); any answer will do
  "host.ping": { p: Record<string, never>; r: null };
  // actions: their titles; the answer: the index of the one clicked
  "host.message": { p: { level: MessageLevel; text: string; options?: MessageOptions; actions: string[] }; r: number | null };
  // a chat's notification (the app's window alone: RemoteHost has notice only for it); the answer as notice's
  "host.notice": { p: NoticeRequest; r: NoticeAnswer };
  // the answer: the index (pickMany: the indices) of the items picked
  "host.pick": { p: { items: PickItem[]; options?: PickOptions }; r: number | null };
  "host.pickMany": { p: { items: PickItem[]; options?: PickOptions }; r: number[] | null };
  // id: what input.validate names it by while it's open; validates: the caller gave validateInput
  "host.input": { p: { id: number; options: Omit<InputOptions, "validateInput">; validates: boolean }; r: string | null };
  "host.choose": { p: { options: ChooseOptions }; r: string[] | null };
  // the New Chat dialog: the page's answer (the core checks it: shared/newChat.ts answerOf), null when it went;
  // id: what host.newChatForm names it by (a newer form told while it's open); typed: the task is told as it's typed
  // (newChat.typed)
  "host.newChat": { p: { form: NewChatForm; id?: number; typed?: true }; r: NewChatAnswer | null };
  "host.saveTo": { p: { options: SaveOptions }; r: string | null };
  "host.clipboard.read": { p: Record<string, never>; r: string };
  "host.clipboard.write": { p: { text: string }; r: void };
  "host.openExternal": { p: { url: string }; r: boolean };
  "host.openFile": { p: { path: string }; r: boolean };
  "host.openInApp": { p: { path: string }; r: boolean };
  "host.revealFile": { p: { path: string }; r: void };
  "host.openSettings": { p: { query: string }; r: void };
  "host.showView": { p: Record<string, never>; r: void };
  "host.reloadWindow": { p: Record<string, never>; r: void };
  // the answer: the key after (its value and where it's set), which RemoteHost reads at once
  "host.settings.update": { p: { key: string; value?: unknown; scope?: SettingScope }; r: { value?: unknown; inspect?: Inspected } };
  // the answer: the key's value after, as settings.update's
  "host.settings.updateOther": { p: { section: string; key: string; value?: unknown }; r: { value?: unknown } };
  "host.state.update": { p: { key: string; value?: unknown }; r: void };
  // The ports' (remotePorts.ts): a terminal found or started, as its handle's id (none found: null)
  "terminals.find": { p: { ancestors: number[]; onWindowHost: boolean }; r: number | null };
  "terminals.run": { p: { key: string; name: string; command: string; place: Place; opts?: RunOptions }; r: number };
  // the window's own UI: each answers as EditorPort's member does (editFile's throw, an error reply)
  "editor.openComparison": { p: { comparison: Comparison }; r: string };
  "editor.showDoc": { p: { path: string; options?: { onWindowHost?: boolean } }; r: string };
  "editor.editFile": { p: { path: string; options?: { onWindowHost?: boolean; unsaved?: boolean } }; r: void };
  "editor.saveEdits": { p: { path: string }; r: void };
  "editor.planComments": { p: { path: string }; r: PlanComment[] };
  "editor.claudePanelAvailable": { p: Record<string, never>; r: boolean };
  "editor.openPanelChat": { p: { prompt?: string }; r: void };
}

// Events the core sends a window
export interface WindowEvents {
  "host.statusMessage": { text: string; ms: number };
  // the notification of key closed, if it's open (the app's window alone, as host.notice)
  "host.withdraw": { key: string };
  // a task running in the core: shown from host.progress till host.progressEnd of its id
  "host.progress": { id: number; where: "window" | "notification"; title: string };
  "host.progressEnd": { id: number };
  // a newer form for the New Chat dialog of that id (host.newChat's), while it's open
  "host.newChatForm": { id: number; form: NewChatForm };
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
  // The ports'. A terminal's handle, by the id terminals.find or .run answered
  "terminal.show": { handle: number };
  "terminal.sendText": { handle: number; text: string; addNewLine: boolean };
  "editor.clearPlanComments": { path: string };
  // A chat's surface the core opened (id: the core's number for it; where "tab": a tab of its own, asked), and what it
  // does with it (move: to the window's other place, PaneSurface.moveTo)
  "chats.open": { id: number; key: string; title: string; page: ChatPage; where?: ChatWhere; dropped?: string }; // (dropped: PaneSurfaces.open's)
  // what waits for the place chats show in (id: the core's number for it): chats.ready once it's made
  "chats.openLater": { id: number; where?: ChatWhere };
  "surface.post": { id: number; message: PaneHostMessage };
  "surface.reveal": { id: number };
  "surface.dispose": { id: number };
  "surface.title": { id: number; title: string };
  "surface.move": { id: number; where: ChatWhere; dropped?: string };
  "surface.rekeyed": { id: number; key: string }; // (its chat goes on under a new id: PaneSurface.rekeyed)
  // A dashboard's page, by the window's id for it
  "page.post": { id: string; message: HostMessage };
  "window.show": { view: WindowView };
  "window.setUpUsageBars": Record<string, never>;
  // the last event before the core closes the connection for one of KEPT_CURRENT it couldn't send (Connection sends
  // it, notify's orClose): that close's reason, "<method> not sent: <why>" (no content), as the core logs it
  [CLOSING]: { reason: string };
}

// Requests a window makes of the core
export interface ToCore {
  // what the caller's validateInput says of value, for the input box of id (null: no problem)
  "input.validate": { p: { id: number; value: string }; r: string | null };
  // one of the window's commands, run by its session in the core: answered once it's done
  "session.run": { p: { call: SessionCall }; r: void };
  // the coding agents' chats at work in the core (the app's Quit asks, when the window's view says there are some)
  "session.agentsBusy": { p: Record<string, never>; r: AgentsBusy };
}

// Events a window sends the core: what changed in it, each with the values as they were when it changed
export interface CoreEvents {
  // one per change of the window's state
  "window.focus": { focused: boolean; inUse: boolean; viewFocused?: boolean };
  // a model starred in an open New Chat dialog, or not any more (host.newChat's id; NewChatForms.star)
  "newChat.star": { id: number; star: unknown };
  // the task typed in one so far (NewChatForms.typed)
  "newChat.typed": { id: number; task: unknown };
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
  // The ports'. A terminal the window handed over closed (its handle's id)
  "terminal.closed": { handle: number };
  // Claude Code's panel may have come or gone, or its folder changed: the editor's members as they are now
  "editor.changed": WireEditor;
  // whether a chat waits for its place now (PaneSurfaces.openLater), and where one opened now shows
  // (PaneSurfaces.place), when either changed; one waiting can go on
  "chats.state": WireChats;
  "chats.ready": { id: number };
  // a chat's surface: shown or in front or not (each change, and once right after it opened), what its page said,
  // closed by the user or the host
  "surface.view": { id: number; visible: boolean; active: boolean; side?: boolean };
  "surface.receive": { id: number; message: PaneMessage };
  "surface.closed": { id: number };
  // a dashboard's page: opened (one open at the hello is in its pages), what it said, shown or hidden, closed
  "page.open": WirePage;
  "page.receive": { id: string; message: unknown };
  "page.visible": { id: string; visible: boolean };
  "page.close": { id: string };
  // the last event before the window closes the connection for bytes from the core that weren't frames (Connection
  // sends it): that close's reason (frames.ts's, no content). The window lives on: the session is cut off
  [CLOSING]: { reason: string };
}

type Answer<R> = R | Promise<R>;

// (timeoutMs: rejects once it passes, as Connection.request does)
export function call<M extends keyof ToWindow>(conn: Connection, m: M, p: ToWindow[M]["p"], timeoutMs?: number): Promise<ToWindow[M]["r"]> {
  return conn.request<ToWindow[M]["r"]>(m, p, timeoutMs);
}

export function callCore<M extends keyof ToCore>(conn: Connection, m: M, p: ToCore[M]["p"]): Promise<ToCore[M]["r"]> {
  return conn.request<ToCore[M]["r"]>(m, p);
}

// The events a window keeps what it shows by: its status bar, badge and menus (window.show), a dashboard's page
// (page.post) and a chat's tab (surface.post). One that can't be sent (over MAX_FRAME, or not JSON) closes the
// connection, saying which, so the window reconnects or runs the core itself rather than go on showing what's no
// longer so; any other is dropped, and logged (Connection.notify)
export const KEPT_CURRENT: ReadonlySet<keyof WindowEvents> = new Set<keyof WindowEvents>(["window.show", "page.post", "surface.post"]);

export function tell<M extends keyof WindowEvents>(conn: Connection, m: M, p: WindowEvents[M]): void {
  conn.notify(m, p, KEPT_CURRENT.has(m));
}

// (false: not sent, as Connection.notify says)
export function tellCore<M extends keyof CoreEvents>(conn: Connection, m: M, p: CoreEvents[M]): boolean {
  return conn.notify(m, p);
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
