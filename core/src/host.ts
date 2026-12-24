// What the core asks of whatever hosts it (the VS Code extension, the desktop app): dialogs, settings,
// the clipboard, the window's focus. Paths cross as plain strings, never as a host's own types.
//
// Texts may carry codicon markup, $(name) (VS Code's icon font: "$(check) Use It", "$(person-add) Add
// Account…"): the labels and descriptions of pick, pickMany and quickPick's items (accounts, accountSwitch,
// dictation, relay, actions' findChat) and statusMessage's text (actions' "$(check) The card is copied…"). A
// host shows the icon, or strips the markup ("$(check) Use It" -> "Use It").

import type { Event } from "./events";
import type { ClientKind } from "./protocol/hello";
import type { NewChatAnswer, NewChatForm } from "./shared/newChat";

export type MessageLevel = "info" | "warning" | "error";
// title: what the text starts with that names its subject (a chat's title, then " — " and the rest), for a host that
// shows a title apart (the app's desktop notification: its summary, the rest its body); VS Code shows the text alone;
// open: the action at that index is Talpy Den's own Open, which a click on the app's desktop notification answers too
// (never a button's that's only called Open)
export interface MessageOptions { modal?: boolean; detail?: string; title?: string; open?: number }

// A chat's notification as a host that has notice (the app's) shows it: one per key (the chat's, petKeyOf; the digest's
// "away-digest"), the next one of a key in place of the last, whose buttons then answer nothing (its answer null).
// kind: what it tells (the Notifier's Notice kinds, and the away digest); title: what the text starts with that names
// the chat (MessageOptions.title; "" for none); actions: its buttons' titles, as message's; icon: a picture of Talpy in
// a pose for it, an absolute path (null: the app's icon); reply: a reply field's words, where the buttons have
// REPLY_ACTION, which the field stands in for where the host shows one (KDE's: "Reply to <name>…", "Send")
export type NoticeKind = "waiting" | "done" | "stopped" | "overlap" | "reset" | "digest";
export type NoticePose = "oncall" | "trophy" | "sad" | "limit" | "error";
// open: as MessageOptions' (the Notifier's own Open's index; none, no click on the notification answers)
export interface NoticeRequest {
  key: string; kind: NoticeKind; level: MessageLevel; title: string; text: string; actions: string[];
  icon: string | null;
  open?: number;
  reply?: { placeholder: string; submit: string; instead: number }; // (instead: the index of Talpy Den's own Reply… it stands in for)
}
// The action clicked (its index in actions), the text typed in the reply field, or null (closed, replaced, withdrawn)
export type NoticeAnswer = { action: number } | { reply: string } | null;
// The button a reply field stands in for: it asks for the reply in an input box
export const REPLY_ACTION = "Reply…";

// A row of a pick list; separator: a heading line, not a choice; icon: a codicon id; heading: a choice that heads the
// rows under it (Find a Chat's, which fold), 1 a machine's, 2 a kind of thing under it: the app draws it as a heading
// (DialogLayer), VS Code's quick pick as any row; indent: how many steps in it's drawn (the app: 16 px a step; VS
// Code's quick pick: a blank icon a step, its rows having no indent of their own)
export interface PickItem {
  label: string; description?: string; detail?: string; picked?: boolean; alwaysShow?: boolean;
  separator?: boolean; icon?: string; heading?: 1 | 2; indent?: number;
}
export interface PickOptions { title?: string; placeHolder?: string; matchOnDescription?: boolean; matchOnDetail?: boolean; ignoreFocusOut?: boolean }
export interface InputOptions {
  title?: string; prompt?: string; placeHolder?: string; value?: string; password?: boolean; ignoreFocusOut?: boolean;
  // The problem with what's typed so far (shown under it), or none; a host may take a promise of it (VS Code
  // does), which is how a window across the connection asks the core's (serveHost)
  validateInput?: (value: string) => string | undefined | null | Promise<string | undefined | null>;
}
// A button in a pick list's title bar; icon: a codicon id
export interface PickButton { icon: string; tooltip: string }
// many: several can be picked; sortByLabel false: the items keep the order given while you type, headings
// too (VS Code otherwise sorts them by how well they match, and drops the separators); inTitleBar: the app draws
// it in place of its title bar's search box (Find a Chat, which that box opens), its field where the box is, with
// no title row (the title still names it to a screen reader); VS Code has no such box of ours, and ignores it
export interface QuickPickOptions {
  title?: string; placeHolder?: string; many?: boolean; matchOnDescription?: boolean; matchOnDetail?: boolean; sortByLabel?: boolean;
  inTitleBar?: boolean;
}
// A pick list that stays open while its caller changes it (VS Code's QuickPick: actions' findChat searches as
// you type and folds headings, pickHosts reloads its hosts). Its items and buttons are the caller's own, and
// the same objects come back; activeItems: the one the cursor is on; hide(): closed as Escape closes it
// (onDidHide fires); dispose(): gone
export interface QuickPick<T extends PickItem> {
  items: readonly T[];
  activeItems: readonly T[];
  selectedItems: readonly T[];
  buttons: readonly PickButton[];
  busy: boolean;
  keepScrollPosition: boolean;
  readonly onDidChangeValue: Event<string>;
  readonly onDidChangeSelection: Event<readonly T[]>;
  readonly onDidTriggerButton: Event<PickButton>;
  readonly onDidAccept: Event<void>;
  readonly onDidHide: Event<void>;
  show(): void;
  hide(): void;
  dispose(): void;
}

// A folder the window has open. path: where it is on its machine; remote: that machine is the host the window
// is connected to (Remote-SSH, Dev Containers), not this computer; uri: the host's own name for the folder
// (VS Code: its URI, which a keybinding's talpyDen.newChatHere names it by)
export interface WindowFolder { name: string; path: string; remote: boolean; uri: string }

// onRemote: the window's remote file system (Remote-SSH), not this computer's; localOnly: keep only this
// computer's files (a Remote window's dialog can also pick the remote's)
export interface ChooseOptions {
  kind: "folder" | "file"; many?: boolean; title?: string; openLabel?: string; defaultPath?: string; onRemote?: boolean; localOnly?: boolean;
  filters?: Record<string, string[]>;
}

// Where a file is saved, asked in the host's save dialog: defaultPath the folder and name it starts with (this
// computer's), saveLabel its button; the answer is this computer's path (a Remote window's dialog can also pick the
// remote's: none then)
export interface SaveOptions { defaultPath: string; title?: string; saveLabel?: string; filters?: Record<string, string[]> }

// Where a setting is written (a caller keeps a value in the scope it is already set in)
export type SettingScope = "global" | "workspace" | "workspaceFolder";

// The talpyDen.* settings, and a few of other sections (other, updateOther, watchOther), which a host answers
// as VS Code would (its own setting, or the fallback):
// - editor.fontFamily, terminal.integrated.fontFamily and talpyDen.app.uiFontFamily: read and watched, the
//   conversation's font (settings.ts chatFont, CHAT_FONT_KEYS; chatPanes). The app's settings file answers the
//   terminal's and the interface's with the desktop's (SettingsFile.useDesktopFonts); VS Code has no
//   talpyDen.app.uiFontFamily: its fallback;
// - dev.containers.dockerPath: read, the docker that lists Dev Containers (dashboard);
// - claudeCode.environmentVariables: read and written, the account Claude Code's panel runs on (accountSwitch).
// Those of other sections, as full keys: all a window across the connection tells the core of (its hello and
// window.other carry these; core/test/hostConnection.test.ts checks every key core/src reads is here)
export const OTHER_SETTINGS = [
  "editor.fontFamily", "terminal.integrated.fontFamily", "talpyDen.app.uiFontFamily", "dev.containers.dockerPath", "claudeCode.environmentVariables",
] as const;

export interface HostSettings {
  get<T>(key: string, fallback: T): T;
  update(key: string, value: unknown, scope?: SettingScope): Promise<void>; // scope: global by default
  inspect(key: string): { global?: unknown; workspace?: unknown; workspaceFolder?: unknown } | undefined;
  other<T>(section: string, key: string, fallback: T): T; // another extension's or VS Code's setting
  updateOther(section: string, key: string, value: unknown): Promise<void>; // another section's key, globally
  // Tells which of these full keys ("editor.fontFamily") a settings change touched; silent when none
  watchOther(keys: readonly string[]): Event<string[]>;
  readonly onDidChange: Event<string[]>; // the talpyDen keys that changed
}

// Whether a window answers, as the core sees one across the connection (it pings an app's: remote/remoteHost.ts):
// answering, and when it last did (Date.now()); onDidChange: answering changed. A window that runs in this process has
// none: it answers as long as the process runs
export interface HostAnswers { readonly answering: boolean; readonly lastHeard: number; readonly onDidChange: Event<void> }

// A New Chat dialog's form while it's open: the last one, and each newer one as it comes; star: a model starred in its
// list, or not any more (shared/newChat.ts starOf checks it), told back as a newer form; typed: the task typed so far (one
// drawn in place: its answer so far; the caller checks it), for a caller that keeps it should the dialog go: another New
// Chat that has it closes this one, each kind (in place or not) apart
export interface NewChatForms { readonly last: NewChatForm; readonly onDidChange: Event<NewChatForm>; star?(ask: unknown): void; typed?(task: unknown): void }

export interface HostServices {
  // Resolves to the action clicked, or undefined when dismissed; an action is its text or an item with a
  // title, and the caller's own one comes back (the same object), so buttons of one title stay apart
  message<A extends string | { title: string }>(level: MessageLevel, text: string, options?: MessageOptions, ...actions: A[]): Promise<A | undefined>;
  // A chat's notification (NoticeRequest), shown as message would show it, with a desktop's touches where the host has
  // them; only the app has it (its windows across the connection too): VS Code's toasts can't be replaced or closed
  notice?(n: NoticeRequest): Promise<NoticeAnswer>;
  // The notification of key, if one is still open, closed (its answer null): its chat no longer waits
  withdraw?(key: string): void;
  // The caller's own item comes back (the same object), or undefined on Escape
  pick<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T | undefined>;
  pickMany<T extends PickItem>(items: readonly T[], options?: PickOptions): Promise<T[] | undefined>;
  quickPick<T extends PickItem>(options: QuickPickOptions): QuickPick<T>; // (shown once show() is called)
  input(options?: InputOptions): Promise<string | undefined>;
  choose(options: ChooseOptions): Promise<string[] | undefined>;
  // The New Chat dialog (shared/newChat.ts), drawn by one of the window's pages: every choice of a new chat at once,
  // answered once (its go false: cancelled; undefined: gone, its page closed). later: the form as it changes while the
  // dialog is open (other agents found): it shows the last one, then each newer
  newChatDialog(form: NewChatForm, later?: NewChatForms): Promise<NewChatAnswer | undefined>;
  saveTo(options: SaveOptions): Promise<string | undefined>; // (undefined: Escape)
  progress<R>(options: { where: "window" | "notification"; title: string }, task: () => Promise<R>): Promise<R>;
  statusMessage(text: string, ms: number): void;
  readonly settings: HostSettings;
  // inUse: interacted with recently, else focused (VS Code's window `active`, else `focused`); it can change
  // without the focus doing so, hence onDidChangeUse (away's AwayWatch). An implementation must fire
  // onDidChangeUse on every change of the window's focus too, not only when inUse changes: the dashboard's
  // reaction to the focus (clearing what was seen) listens on it, not on onDidChange. For one change of the
  // window's state, onDidChange fires before onDidChangeUse: the window claims the lead on the focus (Notifier),
  // and coming back (AwayWatch -> Dashboard.cameBack -> Notifier.digest) shows "While you were away" only in
  // the window that leads.
  // viewFocused: the window the dashboard's view is in has the focus, where the host's windows are more than that one
  // (the app: its dashboard's window, not a Talpy Chat window, whose focus is focused all the same); none given:
  // focused (VS Code's view is in its window). It changes with the focus, told by onDidChangeUse as the focus is: the
  // dashboard counts what finishes while it isn't looked at by it (Dashboard.looking)
  readonly focus: {
    readonly focused: boolean; readonly onDidChange: Event<boolean>;
    readonly inUse: boolean; readonly onDidChangeUse: Event<boolean>;
    readonly viewFocused?: boolean;
  };
  readonly clipboard: { read(): Promise<string>; write(text: string): Promise<void> };
  openExternal(url: string): Promise<boolean>;
  // This computer's file (a picture, a Markdown file a chat made) opened to look at, in the host's own viewer
  // or the system's default app for it (chatPanes' openPicture and openMade); VS Code: "vscode.open". false: nothing
  // opened it
  openFile(path: string): Promise<boolean>;
  // This computer's page, PDF or video in the system's default app for it (chatPanes' openMade, which checked that a
  // chat made it and that it's one of these); false: nothing opened it
  openInApp(path: string): Promise<boolean>;
  // This computer's file shown in the system's file manager (actions' Show It); VS Code: "revealFileInOS"
  revealFile(path: string): Promise<void>;
  // The settings shown at one: query is a talpyDen setting's full id ("talpyDen.oldChats"; the dashboard's
  // Settings button); VS Code: "workbench.action.openSettings". Or the Agents page (shared/agentsAt.ts): the app's, a
  // section of its settings; VS Code's, a tab of its own
  openSettings(query: string): Promise<void>;
  // Talpy Den's dashboard (its list of chats) brought up and shown, the window to the front (actions' nextChat
  // with no chat left, the away digest's Show Chats); VS Code: "talpyDen.view.focus"
  showView(): Promise<void>;
  // The window starts again, Claude Code's panel with it, on the account it was switched to (accountSwitch); a
  // host reloads its window, or whatever runs Claude Code's panel; VS Code: "workbench.action.reloadWindow",
  // which can be declined (unsaved files)
  reloadWindow(): Promise<void>;
  workspaceFolders(): readonly WindowFolder[];
  readonly onDidChangeWorkspaceFolders: Event<void>;
  // Values kept for every window, over restarts, by key (VS Code: the extension's globalState); chatPanes keeps
  // the side questions panel's pick and whether it's open. get: the value kept, else fallback; update with
  // undefined: the key is gone (VS Code's Memento); keys: those kept (a window's hello carries them all)
  readonly state: { get<T>(key: string, fallback: T): T; update(key: string, value: unknown): Promise<void>; keys(): readonly string[] };
  // remoteAuthority: the remote the window has open ("ssh-remote+lab", "dev-container+…"), as it is at
  // each read (dashboard: which host or container the window is on); sessionId: this window's own id, new
  // each time it starts (VS Code's env.sessionId; dashboard: the name its host watchers go by, watchName; the
  // notifier: which window of a process leads); variables: the environment the window's helpers run with, and
  // the one its settings and folders are read from (CLAUDE_CONFIG_DIR, XDG_CACHE_HOME, XDG_RUNTIME_DIR…; VS
  // Code: process.env), each window's own where one process serves several; client: which kind of window it is (VS
  // Code's or the app's): the words the core uses for it, and whether it has a Claude Code panel
  readonly environment: {
    readonly remoteName?: string; readonly remoteAuthority?: string; readonly web: boolean; readonly sessionId: string;
    readonly variables: Readonly<NodeJS.ProcessEnv>;
    readonly client: ClientKind;
  };
  readonly log: { info(m: string): void; warn(m: string): void; error(m: string): void };
  // The app's across the connection (RemoteHost): whether it answers the core's pings. The Notifier keeps the app's
  // note that it's there (app-notify.json) fresh only while it does, saying when it last did: an app that hangs with
  // its connection open (a frozen main process) leaves VS Code's windows to notify, as an app whose process ended does
  readonly answers?: HostAnswers;
}
