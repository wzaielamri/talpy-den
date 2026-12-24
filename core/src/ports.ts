// What only one host can do, asked for through a port of its own (the rest goes through HostServices):
// terminals, VS Code's own UI (its changes view, Talpy Den's doc tab, an editor tab, the plan review,
// Claude Code's panel), the surfaces Talpy Chat's panes show in, the dashboard's pages and what the window
// shows outside them (its status bar, badge and context keys); and Talpy Chat's panes as the rest of the
// core uses them (ChatPanesPort: the core's own, not a host's). Each has exactly the members the core calls;
// paths cross as plain strings, never as a host's own types.

import type { Comparison } from "./comparisons";
import type { Event } from "./events";
import type { ChatStartOptions } from "./settings";
import type { HiddenKind } from "./shared/model";
import type { ChatFind, ChatPage, PaneHostMessage, PaneMessage } from "./shared/pane";
import type { Answers, AskShown, ChatColor, ChatRef, Decision, GameName, Group, HostMessage, Overall, PlanItem, TalpyLevel } from "./shared/types";
import type { Place } from "./terminal";

export type { Place } from "./terminal";

// A chat's terminal, once found or started
export interface TerminalHandle {
  show(): void; // actions' open and sendPlanFeedback; chatPanes' typeIn
  // addNewLine false: the text only, Enter sent on its own (actions' stop and sendPlanFeedback; chatPanes' send,
  // typeIn and interrupt)
  sendText(text: string, addNewLine: boolean): void;
}

// The host's terminals (VS Code: terminals.ts)
export interface TerminalPort {
  // The terminal of this window a process runs in (one of ancestors is its shell); ancestors are this
  // computer's, or the window's host's (actions' open, stop and sendPlanFeedback; chatPanes' windowTerminal)
  find(ancestors: Set<number>, onWindowHost: boolean): Promise<TerminalHandle | undefined>;
  // command in a new terminal, or the one still running it for key, shown; private: not kept over a reload
  // (a login); chatOn: the window's host a chat runs on (actions' open, openSystem, share and handOver: those
  // that run a chat's own command; the others pass none), with chatOnCheckedAt: when that host's last check that
  // answered started (Dashboard.hostCheckedAt; none yet: undefined), so the terminal counts as running the chat
  // until a check lists it; agent: the coding agent's name it's for (VS Code names the terminal "Gemini CLI: …";
  // none: "Claude: …")
  run(key: string, name: string, command: string, place: Place,
      opts?: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number; agent?: string }): Promise<TerminalHandle>;
  // A terminal of the window closed: by you, or its shell ended. Any of its terminals, also one it never gave
  // (VS Code: window.onDidCloseTerminal); a listener goes by the handles it holds and lets the others be (the core's
  // own: Actions, for a coding agent's sign-in in a terminal). A window across the connection forgets a handle it
  // gave then (servePorts.ts), and leaves alone a terminal it never handed over; the app's desktop terminals never
  // say (a window of the desktop's isn't watched)
  readonly onDidClose: Event<TerminalHandle>;
}

// A comment of yours on a plan's lines, sent with your feedback (jump.py --plan-feedback --comments)
export interface PlanComment {
  from: number; // its lines, from 1
  to: number;
  quote: string;
  text: string;
}

// What VS Code shows in its own UI and an app does its own way (or not at all) (VS Code: vscodeEditor.ts)
export interface EditorPort {
  // A chat's changed files side by side (VS Code's changes view); the error to report, or "" when it opened
  // (actions' compareChanges, chatPanes' diff)
  openComparison(c: Comparison): Promise<string>;
  // A Markdown file (a plan, a subagent's run, a memory) in Talpy Den's doc tab; the error to report, or "".
  // onWindowHost: a file of the host the window is connected to (Remote-SSH), else this computer's
  // (actions' openPlan, openMemory and openAgentRun; the extension's /markdown links)
  showDoc(path: string, options?: { onWindowHost?: boolean }): Promise<string>;
  // The file in an editor tab, to change it; throws when it can't open (actions' openPlan and openMemory, edit). unsaved:
  // one that isn't there yet, made as you save it (VS Code alone: the app's editors open only what's there)
  editFile(path: string, options?: { onWindowHost?: boolean; unsaved?: boolean }): Promise<void>;
  // What an editor holds of this computer's file and didn't save yet, saved (actions' sendPlanFeedback)
  saveEdits(path: string): Promise<void>;
  // Your comments on a plan file's lines, top to bottom; none before the plan review is there
  // (actions' sendPlanFeedback)
  planComments(path: string): Promise<PlanComment[]>;
  // ... sent: gone (actions' sendPlanFeedback)
  clearPlanComments(path: string): void;
  // Whether Claude Code's panel can open chats in this window (dashboard's checkClaudeCode, actions' panelChoice)
  claudePanelAvailable(): Promise<boolean>;
  // It may have come or gone: the host's extensions changed (dashboard checks claudePanelAvailable again)
  readonly onDidChangeClaudePanel: Event<void>;
  // Whether the Claude Code extension is installed, its panel able to open chats here or not (an untrusted
  // folder: not) (accountSwitch's switch: none, no VS Code Claude to switch)
  claudeCodeInstalled(): boolean;
  // The Claude config folder the panel runs this computer's chats on (actions' windowHasChat)
  localPanelConfigDir(): string;
  // ... as a profile key (dashboard's claudeCodeInfo; actions' openInClaudeCode and panelChoice;
  // accountSwitch's update, switch and switchTo)
  localPanelProfileKey(): string;
  // A new chat in the panel; prompt: typed into its input, for you to send (actions' panelChat)
  openPanelChat(prompt?: string): Promise<void>;
}

// Talpy Chat's panes, as notify.ts and actions.ts use them. Not a host's to implement: the core's own
// ChatPanes (chatPanes.ts) is it, on the host's PaneSurfaces; this is how notify and actions reach the panes
// without importing chatPanes.ts
export interface ChatPanesPort {
  // The chat's pane, opened or brought up (notify's handle, askQuestions, told and openChat; actions' open and nextChat);
  // tile: its pane in a tile of the app's chat area (the chat menu's Open in the Chat Area, Open Side by Side), beside its window's;
  // restore: a tile the page asks for again, which isn't brought up if it's there
  open(chat: ChatRef, tab?: "chat" | "review", tile?: boolean, restore?: boolean): void;
  // The chat's pane, opened or brought up as open does, its find bar open at those words (a chat Find a Chat found)
  openAt(chat: ChatRef, find: ChatFind): void;
  // A new chat in a pane of its own, nothing started yet; plan: one it carries out (actions' newChat); draft: put in its
  // box to send yourself; options: the model, effort and mode it starts with (the New Chat dialog's; none: the
  // new-chat settings, as it starts)
  openNew(group: Group, folder: { path: string; short: string }, task?: string, plan?: PlanItem, draft?: string, options?: ChatStartOptions): void;
  // An answer to what a waiting chat asks, to the prompt shown and no other; changed: it asks something
  // else now (notify's handle and askQuestions: Allow, Deny, Approve, Keep planning, Claude's questions)
  answer(chat: ChatRef, decision: Decision, shown: AskShown | null, note?: string, answers?: Answers): Promise<{ ok: boolean; message: string; changed?: boolean }>;
  // A reply, sent the way the chat takes one (notify's handle: Reply…)
  reply(chat: ChatRef, text: string): Promise<{ ok: boolean; message: string }>;
  // Another agent's chat that isn't open, opened with its agent as a click on its line opens it, no pane shown: done once
  // its messages are here (actions' continueWith)
  openToRead(chat: ChatRef): Promise<{ ok: boolean; message: string }>;
  // The chat's pane, open with text as its unsent reply (notify's notSent: a reply that didn't go)
  draft(chat: ChatRef, text: string): void;
}

// What a chat's page starts with (shared/pane.ts, where the dashboard's page reads it too: a tile's tileOpen): its tab,
// local, text size, side by side, font, suggested replies, side questions panel, fresh; tile: the app's chat area's
// (the chat in a tile of the dashboard's page, not a window of its own)
export type { ChatPage } from "./shared/pane";

// One chat's page, where the host shows it (VS Code: an editor tab, or Talpy Chat's view in the side bar).
// The surface handles the page's "paste" message itself, once however many listen, so it never reaches the core: it
// reads the clipboard for the page. onDidReceive delivers the rest, to each listener; also "focus", on which VS Code's
// `active` rests too (the core's: which chat you're in).
export interface PaneSurface {
  post(message: PaneHostMessage): void; // (ChatPanes posts nothing once it's closed)
  reveal(): void; // brought to the front
  readonly visible: boolean; // on screen (a hidden one's conversation isn't read)
  readonly active: boolean; // in front, with the focus: Talpy Chat's keys go to it (ChatPanes.key)
  title: string; // the chat's name, where the host shows one
  // The address the page loads one of this computer's files at (the pictures in your messages, shown small)
  resourceUri(path: string): string;
  readonly onDidReceive: Event<PaneMessage>; // what the page says (as it says it: each is checked before use)
  readonly onDidChangeView: Event<void>; // shown or hidden, or brought to the front or not (visible, active)
  readonly onDidDispose: Event<void>; // closed: by you, by the host (another chat takes its place), or dispose()
  dispose(): void;
  // Moved to the host's other place for chats (VS Code: Open in Editor Tab, Move to Side Bar): "tab", a place of its own;
  // "sideBar", the host's one place for chats (Talpy Chat's view in the side bar: the chat there closes, as when another
  // opens there). The same surface: its page loads there again, as it was (it says "ready" again, and is sent what it
  // shows again), and the place it was in is let go. There already, or no such place now: brought to the front. A host
  // with no such places (the app: its windows) has none
  moveTo?(where: ChatWhere, dropped?: string): void; // (dropped: as PaneSurfaces.open's)
  // Its chat goes on under a new id (a new chat that started, one Claude moved): its key from now on, as open's. For a
  // host that keeps something by a chat's key (the app: its window's place, its draft)
  rekeyed?(key: string): void;
  // In the host's one place for chats (VS Code: Talpy Chat's view in the side bar), which holds one chat: another that
  // opens there closes it (its onDidChangeView as it moves in or out). A host with no such place has none
  readonly inSideBar?: boolean;
}

// Where a chat's surface shows (PaneSurface.moveTo): a place of its own (VS Code: an editor tab), or the host's one
// place for chats (VS Code: Talpy Chat's view in the side bar)
export type ChatWhere = "tab" | "sideBar";

// Where Talpy Chat's chats show (VS Code: chatPane.ts ChatSurfaces; an app: its windows)
export interface PaneSurfaces {
  // A chat's surface, its page loaded with page; key: the chat's "<host>|<chat id>" as it opens; title: its name; where:
  // "tab", a place of its own whatever the host's place for chats is (VS Code: the chat menu's Open In ▸ Editor Tab);
  // "sideBar", the host's one place for chats whatever its default is (VS Code: Open In ▸ Side Bar; a host without one: a
  // place of its own); none: the host's default place. dropped: the "<host>|<chat id>" of a tab the host made for the
  // chat where it was put (VS Code's, chatEditor.ts), as that tab names it: the chat's id then, maybe not its id now
  open(key: string, title: string, page: ChatPage, where?: ChatWhere, dropped?: string): PaneSurface;
  // Before a chat opens (ChatPanes' open and openNew): true when the host makes the place it shows in first
  // (VS Code: Talpy Chat's view in the side bar, made once it's shown), run going again once it has; false:
  // open it now. where: as open's
  openLater(run: () => void, where?: ChatWhere): boolean;
  // Whether openLater would wait now, read without making the place (VS Code: the side bar is Talpy Chat's place
  // and its view isn't made); and where a chat opened now shows (place). onDidChangePlace: each time either may
  // have changed (the view made, shown, hidden or gone, talpyDen.chatPlace changed; made: before what waited goes
  // on). ChatPanes doesn't read them: a window across the connection tells its core with them (servePorts.ts), so
  // the core's openLater answers as the window's would, and a surface the core opens starts as the window's does
  readonly opensLater: boolean;
  readonly place: ChatPlace;
  readonly onDidChangePlace: Event<void>;
}

// Where a chat opened now shows: the host's one place for chats (sideBar; VS Code: Talpy Chat's view in the
// secondary side bar, one chat at a time), on screen or not (sideShown: the side bar can be closed, and a chat
// that opens there then starts hidden, not in front), once that place is made (sideMade; VS Code makes the view on
// its focus command: openLater); else, or before it's made, a place of its own (an editor tab), shown and in front
// as it opens
export interface ChatPlace {
  sideBar: boolean;
  sideShown: boolean;
  sideMade: boolean;
  // the host has that one place, whatever its default (VS Code 1.106 or later: talpyDen.chatPlace "tab" too), so a chat
  // can open there (open's where "sideBar"); none: it hasn't
  sideCan?: boolean;
}

// One page of Talpy Den's dashboard, where the host shows it (VS Code: the side bar's view, or an editor tab:
// view.ts ViewHost), as the core's DashboardPages runs it. The host loads the page (its script, its HTML) and
// passes on what it says; the core sends it what it shows.
export interface ViewPage {
  readonly id: string; // (the host's own name for it, one per page)
  readonly editorTab: boolean; // an editor tab's (Open in Editor Tab), not the side bar's view
  readonly agents?: boolean; // a page of its own alone (VS Code's Agents… and Old Chats), not the dashboard
  readonly visible: boolean; // on screen
  readonly ready: boolean; // its script said "ready" (a page shown before this core began)
  post(message: HostMessage): void; // (nothing once it's closed)
  readonly onDidReceive: Event<unknown>; // what it says, unchecked (DashboardPages checks)
  readonly onDidChangeVisible: Event<boolean>; // shown or hidden (it may say so when nothing changed)
  readonly onDidClose: Event<void>;
}

// The dashboard's pages (VS Code: view.ts ViewHost): pages, those open now (a core that starts later adopts
// them); onDidOpen, each one that opens since
export interface ViewSurfaces {
  readonly pages: readonly ViewPage[];
  readonly onDidOpen: Event<ViewPage>;
}

// The status bar item (VS Code: statusBar.ts), as windowView.ts works it out: Talpy in the pose for the
// overall state, the count of chats that need you (or work), then tail ("work 42%": the account VS Code's
// Claude runs on, the 5-hour usage); warning: on the warning colour (a chat needs you); usageHigh: the text in
// the error colour (the usage at 90% or more, nothing waiting). Its hover: "Talpy Den" ("(demo data)": demo),
// lines, and with two accounts or more the account's tip and the link that switches it; label: what a screen
// reader says of it
export interface StatusBarView {
  overall: Overall;
  count: number;
  tail: string;
  warning: boolean;
  usageHigh: boolean;
  demo: boolean;
  lines: string[];
  account?: { tip: string; link: string };
  label: string;
}

// Talpy Chat's view with no chat in it (VS Code: chatSurface.ts emptyHtml): a new chat in each folder of
// these (uri: the host's own name for it, handed back; path: as shown, with its machine), with each agent or account of
// starts (id: handed back too; name: as New Chat… has it), the one New Chat… opens on first; none: none known there (yet)
export interface EmptyChatView {
  folders: { uri: string; name: string; path: string }[];
  starts?: { id: string; name: string }[];
}

// A chat in the tray's menu (windowView.ts trayChats): one that needs you or works, with its colour (null: none)
export interface TrayChat {
  ref: ChatRef;
  name: string;
  state: "waiting" | "working";
  color: ChatColor | null;
}

// The rest of the tray's menu (windowView.ts trayMenu): the Plasma widget's right-click items. hidden: the kinds with some
// hidden, here or on a host shown, in HIDDEN_KINDS' order (Show Hidden Chats Again (3)…); games: the big Talpy's
// (Peekaboo, Run, Dig) with the pets shown and Talpy playful, else none; level: how lively Talpy is, the radios of
// Playful, Quiet and Still (null: no pets, no item); accounts: the Default Account radios, each account the widget's rule lets be the default, when
// more than one does (isDefault: the default now), else none
export interface TrayMenuView {
  hidden: { kind: HiddenKind; count: number }[];
  games: GameName[];
  level: TalpyLevel | null;
  accounts: { profile: string; title: string; isDefault: boolean }[];
}

// What a window shows of Talpy Den outside its pages (windowView.ts), whole each time
export interface WindowView {
  status: StatusBarView;
  badge: { waiting: number; finished: number }; // the Activity Bar badge's (model.ts badgeOf); the app's tray icon's too
  // The app's tray icon blinks while a chat that needs you hasn't been seen (unseen: those that began to need you since
  // you last looked, Dashboard.unseenWaitingCount) and pulses when one finishes unseen (finishes: how many turns did so
  // far, Dashboard.unseenFinishes; it grows), as the Plasma widget's panel icon; on: blinking is on (the app's setting
  // trayBlink)
  blink: { unseen: number; finishes: number; on: boolean };
  // what the window's menus show by: talpyDen.needsYou, talpyDen.hidden.<kind>, talpyDen.planFolders
  context: Record<string, unknown>;
  planFiles: string[]; // the projects' plans listed (plan comments and Send Feedback take them)
  currentHost?: string; // the SSH host or container the window is on (its terminal links)
  emptyChat: EmptyChatView;
  chats: TrayChat[]; // the tray's chats: those that need you, then those at work, ten at most
  menu: TrayMenuView; // the rest of the tray's menu (VS Code's window has no such menu: it reads none of it)
  // A coding agent's chat at work (working, or waiting for you: session.ts agentsBusy), set only then: the app's Quit
  // asks the core how many and asks you first; without it, Quit asks nothing of the core
  agentsAtWork?: true;
}

// The window itself (VS Code: vscodeWindow.ts VsCodeWindow)
export interface WindowPort {
  show(view: WindowView): void; // the whole view whenever a part changed; the host applies the difference
  setUpUsageBars(): void; // the page's Set Up Usage Bars (VS Code: talpyDen.setupUsageBars)
}
