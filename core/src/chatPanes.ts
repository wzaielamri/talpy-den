// Talpy Chat: a chat's conversation as it goes (Claude's replies rendered,
// each tool call one line), a box to reply, what it asks while it waits for
// a permission (Allow Once, Always Allow, Deny), and its review: the files it
// changed against how they were before the chat, Undo, Commit only its files,
// Mark Reviewed. The widget's pane.py does the work; the chat's page
// (webview/chat.tsx) only shows it and says what you clicked.
//
// What runs is decided here, from Talpy Den's own state: the page names
// nothing but its own chat, and what you typed. The page shows where the
// host puts it (PaneSurfaces: VS Code's editor tab or side bar view,
// vscode/src/chatPane.ts), which only passes messages both ways.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type Actions, paneAsked } from "./actions";
import { tildeFolder } from "./folders";
import { AgentRead } from "./agentRead";
import { AGENT_ID } from "./agentRun";
import { queueGoOn, runChatAct, type ChatActDeps } from "./chatActs";
import { ChatDrivers, NOTHING_TO_STOP, type ChatDriver } from "./chatDriver";
import { ChatFinder } from "./chatFind";
import { ChatRead } from "./chatRead";
import type { ChatReader, ReadPlace } from "./chatReader";
import { agentKeyOf, CLAUDE_CODE, isAcp, type AcpAgentId, type AgentId } from "./agents";
import type { AcpHost, SharedQuestion } from "./agents/acp/host";
import type { AgentChat, AgentFolders, AgentOpens } from "./agents/acp/panes";
import { keepStarts, modelsUsed, noteModel, setStarred } from "./agents/choices";
import { agentInfo } from "./agents/info";
import type { Backend, PaneTexts } from "./agents/claudeCode/backend";
import { sessionDirs } from "./agents/claudeCode/live";
import { wordsFor } from "./clientWords";
import type { Dashboard } from "./dashboard";
import type { SessionEnd } from "./session";
import { Emitter, type Disposable } from "./events";
import type { HostServices } from "./host";
import { openMadeFile } from "./madeFile";
import { noLinks } from "./notify";
import type { ChatPage, ChatPanesPort, ChatWhere, EditorPort, PaneSurface, PaneSurfaces, TerminalHandle, TerminalPort } from "./ports";
import { isComparison } from "./comparisons";
import { cacheDir, CHAT_FONT_KEYS, chatOptionArgsOf, type ChatStartOptions, downloadsDir, homeOf, type Settings, settingsOf, xdgDir } from "./settings";
import { asksNothing } from "./shared/agentOptions";
import { bareMenuFacts, chatMenuFacts, isChatAct } from "./shared/chatMenu";
import { isDialogPageMessage } from "./shared/dialogs";
import { agentChoices, rowTag } from "./shared/machine";
import { agentUsageOf, chatRefOf, doingText, duration, findPaneRow, hostLabel, hostWhere, liveOf, machineStatus, modeSwitch, NOT_RUNNING, notGone, openRowOf, petKeyOf, placeKeyOf, queuedRetryAt, recentRef, shownState, stateText, unnamed } from "./shared/model";
import { AGENT_NOT_RUNNING, agentOf, agentRelayText, agentRelayWaits } from "./shared/pane";
import { answersOf, askHeightOf, askShownOf, canBookmark, canReach, chatWhere, commandRun, copyCut, HOLD_MS, oneLine, PICTURE_TYPES, queuedReplies, remoteControlPage, remoteSwitchCan, reviewPending, reviewSeen, sameAsk, sideAnswerOf, sideKeyOk, sidePartAnswerOf, sidePickOf, sideWidthOf, textScale, unhookedText, type ChatFind, type CommandRun, type Offers, type PageAgent, type PaneChat, type PaneHostMessage, type PaneMessage, type SendHow, type SendResult, type SidePick } from "./shared/pane";
import type { Answers, AskShown, ChatRef, ChatsOpenIn, Decision, Group, OpenChat, PlanItem, RecentChat, Session, ViewState } from "./shared/types";
import { isDecision } from "./shared/types";
import { ASKING, asPaste, keysElsewhere, localAncestors, typeInto } from "./terminal";

export const ASKS_SOMETHING_ELSE = "It asks something else now"; // (pane.py --keys --expect says the same)
const TEXT_MAX = 100_000; // (as a queued task's prompt may be)
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type DictationState = Extract<PaneHostMessage, { type: "dictation" }>["state"];
type HeldHow = "auto" | "background" | "enter" | "takeover"; // (how a held reply goes: the page holds no copy)
// A side question waits for its answer (pane.py: up to 240 s, an SSH host's a minute more to get there)
const SIDE_TIMEOUT_MS = 300_000;
const HOST_SIDE_TIMEOUT_MS = 360_000;
const ANSWER_MS = 120_000; // for an answer to a prompt (pane.py gives a host 90 s, HOST_KEYS_TIMEOUT, and then says itself what isn't known)
// The side questions panel's pick and whether it's open, kept for every Talpy Chat (the host's state: VS
// Code's globalState, by these keys)
export const SIDE_OPEN_KEY = "talpyDen.sideQuestions.open";
export const SIDE_PICK_KEY = "talpyDen.sideQuestions.pick";
export const SIDE_WIDTH_KEY = "talpyDen.sideQuestions.width";
// (and the most the prompt's box takes under a chat: its upper edge dragged)
export const ASK_HEIGHT_KEY = "talpyDen.prompt.height";
// What + attaches to an SSH host's chat: pictures (copied there)
const PICTURE_FILTERS = { Pictures: ["png", "jpg", "jpeg", "webp", "gif"] };

// Suggest replies (talpyDen.suggestReplies): off, nothing is read or worked out for them
function suggests(host: HostServices): boolean {
  return host.settings.get<unknown>("suggestReplies", true) !== false;
}

// The read of another agent's chat, loaded as the first one opens (a Claude-only window never loads the agents' code)
function acpRead(): typeof import("./agents/acp/read") {
  return require("./agents/acp/read") as typeof import("./agents/acp/read");
}

// ... and its driver, as the first one is driven (a message, Stop, an answer, a setting, its box's offers)
function acpDriver(): typeof import("./agents/acp/driver") {
  return require("./agents/acp/driver") as typeof import("./agents/acp/driver");
}

// ... and Talpy Chat's part for them (their opens, sends and answers), as the first one opens or is driven
function acpPanes(): typeof import("./agents/acp/panes") {
  return require("./agents/acp/panes") as typeof import("./agents/acp/panes");
}

// ... and its models' names, as its settings are shown
function acpOptions(): typeof import("./agents/acp/options") {
  return require("./agents/acp/options") as typeof import("./agents/acp/options");
}

// Another coding agent's chat (its profile is the agent's id: agents/acp/ids.ts)
function isAgentChat(chat: Pick<ChatRef, "profileDir">): boolean {
  return isAcp(chat.profileDir as AgentId);
}


// The files Review shows (their paths), which Undo All and Commit act on alone, as pane.py takes them; none: it goes by
// those it shows itself
function shownFiles(paths: unknown): PaneTexts {
  return Array.isArray(paths) && paths.every((p) => typeof p === "string") ? { "--shown": JSON.stringify(paths) } : {};
}

// A command's name, as the box has it ("/config"; "!": a shell command), for what's said of it
function commandNameOf(text: string): string {
  const t = text.trim();
  return /^\/[^\s/]+/.exec(t)?.[0] ?? (t.startsWith("!") ? "A shell command (!)" : "That command");
}

/** A chat's key among the panes, their tiles and reads, as its surface's (placeKeyOf): "<host>|<chat id>"; another
 * agent's "<host>|<its profile>|<chat id>" (a claude-acp chat has the id of the Claude chat it is: each has its own pane) */
export function paneKeyOf(host: string, profileDir: string, chatId: string): string {
  return placeKeyOf(host, profileDir, chatId);
}

// What another agent's chat has none of: the Review tab's acts on Claude's own backups and marks, and the rest that works
// on Claude Code's own chats, its transcripts and its helpers (pane.py, which would find a Claude chat of a claude-acp
// chat's id), each refused by its name in the UI
const CLAUDE_REVIEW_ONLY = "Diff, Undo, Commit and Mark Reviewed are available for Claude Code chats only.";
const claudeOnly = (feature: string, are = "is") => `${feature} ${are} available for Claude Code chats only.`;
const BOOKMARKS_CLAUDE_ONLY = claudeOnly("Bookmarks", "are");
const SIDE_CLAUDE_ONLY = claudeOnly("Side questions", "are");
const SUBAGENTS_CLAUDE_ONLY = claudeOnly("Subagents", "are");
const PLAN_CLAUDE_ONLY = claudeOnly("Opening the plan this chat made");
const HANDOFF_CLAUDE_ONLY = claudeOnly("Continue in a New Chat");
const REMOTE_CLAUDE_ONLY = claudeOnly("Remote Control");
const MOVE_CLAUDE_ONLY = claudeOnly("Move to a Claude Code Panel");
const START_HERE_CLAUDE_ONLY = "Start a chat with another agent from New Chat.";
const NOT_A_CHOICE = "That isn't one of this prompt's choices."; // (a pick: another agent's own choices; agents/acp/driver.ts)
const SETTING_CLAUDE = "A Claude Code chat's model and effort are set with /model and /effort.";
// (what was queued, handed back to the box: a Stop, a failed turn, the agent's end)
const HANDED_BACK = (n: number) => (n > 1 ? "Your queued messages weren't sent. They're back in the box." : "Your queued message wasn't sent. It's back in the box.");
// (your pictures in a message to another agent: read from Talpy Den's pictures folder, at most this big each: jump.py's
// IMAGE_MAX)

// A change side by side (talpyDen.diffSideBySide), where the page is wide enough
function sideBySide(host: HostServices): boolean {
  return host.settings.get<unknown>("diffSideBySide", true) !== false;
}

// The conversation in a readable column (talpyDen.chatWidth "column"), else the view's whole width
function readableColumn(host: HostServices): boolean {
  return host.settings.get<unknown>("chatWidth", "fill") === "column";
}

// The conversation's text size (talpyDen.chatTextScale), times the host's font size
function chatTextScale(host: HostServices): number {
  return textScale(host.settings.get<unknown>("chatTextScale", undefined));
}

// The chat's row now (shared/model.ts, where the dashboard's page finds a tile's chat the same way)
export { findPaneRow } from "./shared/model";

// A new chat Talpy Chat starts (New Chat… in a Talpy Chat tab), till its first message starts it
interface Fresh {
  profile: string; // its account's profile (pane.py --start)
  account: string;
  cwd: string;
  short: string;
  plan: { slug: string; profileDir: string; title: string } | null;
  task: string; // sent as its first message once the tab is ready
  draft?: string; // or put in its box, to send yourself (Continue in a New Chat's handoff note)
  options?: ChatStartOptions; // the model, effort and mode it starts with (the New Chat dialog's; none: the settings')
}

// The account a tab's chat is on (its name and its ⋯ in the header; Continue in a New Chat starts there): the group its
// own row is in (findPaneRow: Claude may have it open on two accounts), else the one of its profile
export function paneGroup(state: Pick<ViewState, "status" | "hosts">, host: string, chatId: string, profileDir: string, follow = true): Group | undefined {
  const where = host ? state.hosts.find((h) => h.name === host)?.result : state.status;
  const groups = where?.groups ?? [];
  const { session, recent } = findPaneRow(state, host, chatId, follow, profileDir);
  const row: Session | RecentChat | undefined = session ?? recent;
  const found = groups.find((g) => !!row && [...(g.sessions ?? []), ...(g.recent ?? []), ...(g.starred ?? [])].includes(row))
    ?? groups.find((g) => g.chatProfile === profileDir);
  return found && host ? { ...found, host } : found;
}

export type { ChatsOpenIn };

// Where a chat opens (ChatPanes.open): asked (tile: true, its tile; false, its own window), there; else as Open chats in
// says: "window", its own window; "full" (the default) and "area", its tile (made, or brought up there), but a chat with
// a window of its own open (hasWindow) is brought up there. Where there's no chat area (VS Code), its tab, whatever's
// asked
export function openPlace(tile: boolean | undefined, opensIn: ChatsOpenIn, hasWindow: boolean, tilesHere: boolean): "window" | "tile" {
  if (!tilesHere) return "window";
  if (tile !== undefined) return tile ? "tile" : "window";
  return opensIn !== "window" && !hasWindow ? "tile" : "window";
}

export class ChatPanes implements Disposable, ChatPanesPort {
  private panes = new Map<string, Pane>(); // its paneKeyOf -> its tab
  // ... -> its tile of the app's chat area: a pane per place, so a chat can be in its own window and in a tile
  // at once, each told what it does, each its own surface (its page a tile's: ChatPage.tile)
  private tiles = new Map<string, Pane>();
  // ... and their chats' conversations, each read once for its panes, by "<host>|<chat id>": Claude's from pane.py
  // (chatRead.ts), another agent's from the agents' host (agents/acp/read.ts), by "<host>|<its profile>|<chat id>"
  private reads = new Map<string, ChatReader>();
  // The agents' host (session.ts: SessionOptions.agents), made as an agent's chat opens; none where there's none
  agents?: () => AcpHost | undefined;
  // What drives a chat that isn't Claude's (chatDriver.ts): another agent's, registered as the first of its chats is
  // driven (driverOf); none for a Claude chat, whose messages, Stop and answers go as pane.py takes them
  private readonly drivers = new ChatDrivers();
  private agentsDriven = false;
  // Another agent's chats being opened again (agentOpen: agents/acp/panes.ts), made as the first one is
  private agentOpens?: AgentOpens;
  private agentFolders?: AgentFolders;
  private answers = 0; // (answers given: each one's id, for its tab)
  private newChats = 0;
  // (sendHeld's, waiting for their moment: each one's chat, text and how, should the session be cut off first)
  private readonly held = new Map<ReturnType<typeof setTimeout>, { chat: ChatRef; text: string; how: HeldHow }>();
  private readonly settings: Settings; // (this window's)
  // Where a line goes about a held reply that couldn't go once its window was gone (sendWithoutWindow): the core's
  // journal (session.ts: SessionOptions.journal), else this window's log
  journal: (m: string) => void = (m) => this.host.log.warn(m);

  // surfaces: where the chats' pages show (the host's tabs, its side bar's view). Besides pane.py: actions, what a
  // chat's buttons run (Open its window, its plan, a subagent's run, Remote Control, Move to Claude Code, the
  // queued reply taken back) and a chat brought up for a message copied or typed in; terminals, this window's
  // (one a chat runs in gets your message, Stop's Ctrl+C typed in: windowTerminal); editor, a file's change
  // side by side (the Review tab's diff)
  constructor(
    private host: HostServices,
    private backend: Backend,
    private dash: Dashboard,
    private surfaces: PaneSurfaces,
    private actions: Actions,
    private terminals: TerminalPort,
    private editor: EditorPort,
  ) {
    this.settings = settingsOf(host);
    // a turn that ends while its tab shows it: you're looking
    dash.lookingAt = (id) => this.all().some((p) => p.shows(id));
  }

  // Whether this window has a chat area to put a chat in (the app's dashboard window; VS Code has none)
  get tilesHere(): boolean {
    return this.host.environment.client === "app";
  }

  // Every pane, its window's and its tile's (each once)
  private all(): Pane[] {
    return [...new Set([...this.panes.values(), ...this.tiles.values()])];
  }

  // A pane's chat's read (its other pane's, if that has one: once for both), the one it had left
  readFor(pane: Pane, was?: ChatReader): ChatReader {
    const key = paneKeyOf(pane.host, pane.profileDir, pane.chatIdNow);
    let read = this.reads.get(key);
    if (read === was && read) return read;
    if (was) this.leaveRead(pane, was);
    if (!read) {
      read = this.newRead(pane);
      this.reads.set(key, read);
    }
    read.join(pane);
    return read;
  }

  // A new read of a pane's chat: Claude's, else another agent's, by the key Talpy Den knows its chat by (one the Recap
  // or a kept tile names by an id that isn't its session's too: agentChatOf)
  private newRead(pane: Pane): ChatReader {
    if (!isAcp(pane.profileDir as AgentId)) {
      return new ChatRead(pane.host, pane.chatIdNow, {
        backend: this.backend, dash: this.dash, suggest: () => suggests(this.host), configDirArgs: () => this.settings.configDirArgs(),
      });
    }
    const agents = this.agents?.();
    const chatKey = agents ? this.agentChatOf({ key: pane.chatKey, host: pane.host, profileDir: pane.profileDir, chatId: pane.chatIdNow }, agents)?.key : undefined;
    // (its title as Talpy Den knows it: what its page says while the host hasn't the chat, looked up only then)
    const title = () => this.dash.agentChatOf(pane.host, pane.profileDir as AcpAgentId, pane.chatIdNow)?.title ?? null;
    return acpRead().acpReadOf(agents, { host: pane.host, profileDir: pane.profileDir, chatIdNow: pane.chatIdNow, chatKey: chatKey ?? pane.chatKey, title,
      suggest: () => suggests(this.host), asks: async (reply) => (await this.backend.pane(["--asks", "-"], 20000, undefined, { "--text": reply })).asks ?? null,
      named: (said) => this.backend.pane(["--named", "-", ...(pane.host ? ["--host", pane.host] : [])], pane.host ? 60000 : 20000, undefined, { "--text": said }) });
  }

  // The driver of a chat that isn't Claude's, else none: another agent's is loaded, its host made (this is something you
  // do with an agent: send, stop, answer, set, complete), as the first of its chats is driven. Where there's no agents'
  // host, one that refuses its chats, saying so: never pane.py
  driverOf(chat: ChatRef): ChatDriver | undefined {
    if (!this.agentsDriven && isAgentChat(chat)) {
      this.agentsDriven = true;
      this.drivers.register(isAgentChat, acpDriver().acpDriverOf(this.agents?.(), { ask: (q) => this.askFirst(q), client: this.host.environment.client }));
    }
    return this.drivers.of(chat);
  }

  // Another agent's chat as Talpy Den knows it (AgentOpens.chatOf). None: not one Talpy Den knows
  private agentChatOf(chat: Pick<ChatRef, "key" | "host" | "profileDir" | "cwd"> & { chatId: string }, host: AcpHost | undefined): AgentChat | null {
    return this.opens().chatOf(chat, host);
  }

  // Another agent's chats' opens (agents/acp/panes.ts), made now if they aren't yet
  private opens(): AgentOpens {
    return (this.agentOpens ??= new (acpPanes().AgentOpens)({ dash: this.dash, ask: (q) => this.askFirst(q), client: this.host.environment.client }));
  }

  // Another agent's chat you opened (its row in Recent chats, Find a Chat, the Recap, a notification) that the agents'
  // host doesn't have: opened again there (AcpHost.open: its history replayed, where the agent can), its read told
  // meanwhile (ChatReader.opening). One the host has (at work, idle, stopped, opening; another window's open too) stays
  // as it is: a message opens it again. Only a chat Talpy Den knows (agentChatOf). What came of its open in this window;
  // none: nothing opened here
  private agentOpen(chat: ChatRef): Promise<{ ok: boolean; message: string; final?: boolean }> | null {
    const host = this.agents?.();
    const known = host ? this.agentChatOf({ ...chat, chatId: chat.chatId || chat.sessionId }, host) : null;
    if (!host || !known) return null;
    const { going, opening } = this.opens().open(host, known);
    if (opening && !going) void opening.then(() => this.openChanged()); // (open now, or not: OpenChat.closed)
    // (a read made before Talpy Den knew the chat's session, by the key of its route-safe id (no record of it, its
    // agent's list not here yet): made again for its panes, so they read the chat, being opened here or open already
    // (another window opened it); told of this window's open first, so its page goes on saying it's opening)
    const key = paneKeyOf(chat.host ?? "", chat.profileDir, chat.chatId || chat.sessionId);
    const read = this.reads.get(key);
    if (read?.chatKey !== undefined && read.chatKey !== known.key) {
      const panes = this.panesOf(key);
      this.reads.delete(key);
      if (panes.length) {
        const fresh = this.newRead(panes[0]);
        if (opening) fresh.opening?.(opening);
        this.reads.set(key, fresh);
        for (const pane of panes) pane.readAgain();
      }
    } else if (opening && !going) read?.opening?.(opening);
    return opening ?? null;
  }

  // Whether the agents' host has another agent's chat open now (at work, idle, stopped, opening): its messages are here
  agentHas(chat: ChatRef): boolean {
    const host = this.agents?.();
    const known = host && this.agentChatOf({ ...chat, chatId: chat.chatId || chat.sessionId }, host);
    return !!known && (host.chat(known.key)?.state.state ?? "closed") !== "closed";
  }

  // Reopen on another agent's chat its page says is closed (a kept tile's, a window's restored): opened as Recent chats
  // opens it (agentOpen; its page says what came of it). None: under way, or open already; else why it can't be
  reopenAgentChat(chat: ChatRef): { ok: boolean; message: string } | null {
    const no = this.cantReopen(chat);
    if (!no) this.agentOpen(chat);
    return no;
  }

  private cantReopen(chat: ChatRef): { ok: boolean; message: string } | null {
    const host = this.agents?.();
    if (!host) return { ok: false, message: "Coding agents aren't available here." };
    if (!this.agentChatOf({ ...chat, chatId: chat.chatId || chat.sessionId }, host)) return { ok: false, message: "Talpy Den has no record of this chat." };
    return null;
  }

  async openToRead(chat: ChatRef): Promise<{ ok: boolean; message: string }> {
    return this.cantReopen(chat) ?? (await this.agentOpen(chat)) ?? { ok: true, message: "" };
  }

  // A question the agents' host asks before it opens a chat (a Copilot CLI chat VS Code started, while VS Code runs):
  // this window's, its yes the go button's
  private async askFirst(q: SharedQuestion): Promise<boolean> {
    return (await this.host.message("warning", q.text, { modal: true, detail: q.detail }, q.go)) === q.go;
  }

  // A pane left its chat's read (closed, or its chat moved to a new id): the read ends with its last pane
  leaveRead(pane: ReadPlace, read: ChatReader): void {
    read.leave(pane);
    if (!read.empty) return;
    read.dispose();
    for (const [k, r] of this.reads) if (r === read) this.reads.delete(k);
  }

  // A chat's panes (its window's, its tile's), by its paneKeyOf
  private panesOf(key: string): Pane[] {
    return [this.panes.get(key), this.tiles.get(key)].filter((p): p is Pane => !!p);
  }

  // tile: true, in a tile of the app's chat area (a chat dropped in the area; the page asking for a tile it shows
  // again), a pane of its own beside its window's (where there's no chat area, VS Code, its tab as an open does); false,
  // its own window (its menu's Open in Its Own Window); none given (a click on its row, Find a Chat, a notification, the
  // tray's chats, the chat that needs you), where Open chats in says (openPlace). restore: the page asks again for a
  // tile it keeps (the session gone and back, the page loaded again: area/tiles.ts tilesOnState), which, there already,
  // stays as it is, not brought up (an ask that crossed the core's loss can come twice). A chat dropped
  // in the area (tile, not a restore) leaves its own window: it closes once its tile is made (windowToTile)
  open(chat: ChatRef, tab: "chat" | "review" = "chat", tile?: boolean, restore = false): void {
    const place = openPlace(tile, this.opensIn(), this.panes.has(this.keyOf(chat)), this.tilesHere);
    if (place === "window") return void this.opened(chat, tab, false, !restore);
    if (tile === undefined) return this.showTile(chat, tab, false, this.opensIn() === "full"); // (Open chats in: the chat area)
    this.opened(chat, tab, true, !restore);
    if (!restore) this.windowToTile(this.keyOf(chat));
  }

  // Open Its Chat on a subagent's line (the dashboard's, a card's): the chat's Talpy Chat opens where a click on its row
  // opens it, with that agent's panel open in that pane alone (its window's or its tile's, as open's place: the other,
  // if it has one, reads none of it; one made now, once its page is ready)
  openAgent(chat: ChatRef, agentId: string): void {
    const key = this.keyOf(chat);
    if (!this.panes.has(key) && this.surfaces.openLater(() => this.openAgent(chat, agentId))) return;
    const place = openPlace(undefined, this.opensIn(), this.panes.has(key), this.tilesHere);
    this.open(chat, "chat");
    (place === "window" ? this.panes : this.tiles).get(this.keyOf(chat))?.showAgent(agentId);
  }

  // A chat Find a Chat found: its Talpy Chat opens as a click on its row opens it, its find bar open on the words found,
  // at the match (in that pane alone, as openAgent's panel; one made now, once its page is ready)
  openAt(chat: ChatRef, find: ChatFind): void {
    const key = this.keyOf(chat);
    if (!this.panes.has(key) && this.surfaces.openLater(() => this.openAt(chat, find))) return;
    const place = openPlace(undefined, this.opensIn(), this.panes.has(key), this.tilesHere);
    this.open(chat, "chat");
    (place === "window" ? this.panes : this.tiles).get(this.keyOf(chat))?.findWords(find);
  }

  // A bookmark's message that only the chat this one was copied from still has (a copy Claude compacted): that chat opens
  // as it is, not the copy it goes on under, at the message
  openOriginal(chat: ChatRef, key: string): void {
    const ref = { ...chat, original: true };
    if (!this.panes.has(this.keyOf(ref)) && this.surfaces.openLater(() => this.openOriginal(chat, key))) return;
    const place = openPlace(undefined, this.opensIn(), this.panes.has(this.keyOf(ref)), this.tilesHere);
    this.open(ref, "chat");
    (place === "window" ? this.panes : this.tiles).get(this.keyOf(ref))?.goTo(key);
  }

  // Open in Editor Tab (VS Code's chat menu, with Talpy Chat in the side bar): its pane in a tab of its own, made now
  // (nothing waits for the side bar's view); one open already is moved there from the side bar (the same pane: one read
  // of its conversation, one queue of what you send; its page loads in the tab, the side bar's view left empty), or, in
  // a tab already, brought up. Where there's a chat area (the app), as Open in Its Own Window
  // dropped: the tab the host made for it where it was put (session.ts chatTab), as that tab names it
  openInTab(chat: ChatRef, dropped?: string): void {
    if (this.tilesHere) return this.open(chat, "chat", false);
    this.opened(chat, "chat", false, true, "tab", false, dropped);
  }

  // Open In ▸ Side Bar (VS Code's chat menu): its pane in Talpy Chat's view in the side bar, whatever the default place
  // (talpyDen.chatPlace), the view made first if it isn't yet; one open already is moved there from its tab (the same
  // pane), or, there already, brought up. A host without that view: where a click opens it
  openInSideBar(chat: ChatRef): void {
    if (!this.sideCan) return this.open(chat, "chat");
    this.opened(chat, "chat", false, true, "sideBar");
  }

  // Whether the host has Talpy Chat's view in the side bar, whatever its default (VS Code 1.106 or later)
  get sideCan(): boolean {
    return this.surfaces.place.sideCan === true;
  }

  // Open Side by Side and Open in the Chat Area (the chat menu's; leaving: its own window closes once its tile is made,
  // windowToTile), and a chat Open chats in puts there (leaving false: one with a window of its own opens there,
  // openPlace): its tile made (open's), or brought up, and shown either way: the dashboard's window in front, the area
  // showing it (the dashboard alone becoming both: the page's tileOpen and tileReveal); a tile the page asks for again,
  // after the session went, isn't. full: a tile made now takes the place of the chat of the tile you were in last (its
  // page's ChatPage.full: the page's fullTile), else it goes beside the others (addTile)
  showTile(chat: ChatRef, tab: "chat" | "review" = "chat", leaving = true, full = false): void {
    if (!this.tilesHere) return;
    if (this.opened(chat, tab, true, true, undefined, full)) this.tiles.get(this.keyOf(chat))?.reveal(tab);
    if (leaving) this.windowToTile(this.keyOf(chat));
  }

  // Open chats in (the app's chatOpensIn): the chat area in full (the default), side by side, or a window of its own
  private opensIn(): ChatsOpenIn {
    return this.settings.chatOpensIn();
  }

  // A chat menu's Open In ▸ Change Default…: Settings, at Click opens and where Talpy Chat shows a chat (the app's Open
  // chats in, VS Code's Chat Place, where there's one), found by their ids
  async showOpensInSetting(): Promise<void> {
    await this.host.openSettings(`@id:talpyDen.clickOpens${this.tilesHere ? ",talpyDen.chatOpensIn" : this.sideCan ? ",talpyDen.chatPlace" : ""}`);
  }

  // A chat put in the chat area (Open in the Chat Area, Open Side by Side, a drop): its own window, if it has one, closes
  // once its tile is made, as the page shows it (its tile's surface shown: the page took it into its layout); a tile the page refused (no
  // room for it: its surface closed), or one nobody sees yet, leaves the window as it is till then. Its draft stays in
  // the tile (one draft: the app's AppChats)
  private windowToTile(key: string): void {
    const window = this.panes.get(key);
    const tile = this.tiles.get(key);
    if (!window || !tile) return;
    tile.onceShown(() => {
      if (this.panes.get(key) === window) window.dispose();
    });
  }

  // The chat's paneKeyOf: by the id it had, or the new id Claude moved it to (its pane, if one has it so); another
  // agent's by its id (none moves, and a Claude chat of its id isn't it)
  private keyOf(chat: ChatRef): string {
    const host = chat.host ?? "", chatId = chat.chatId || chat.sessionId;
    if (isAcp(chat.profileDir as AgentId) || chat.original) return paneKeyOf(host, chat.profileDir, chatId);
    return paneKeyOf(host, chat.profileDir, findPaneRow(this.dash.state(), host, chatId, true, chat.profileDir).movedTo ?? chatId);
  }

  // (open's: true when its pane was made now, false when it was there, brought up unless reveal is false; where "tab": in
  // a tab of its own, one there moved to it, openInTab; "sideBar": in the side bar's view, one there moved to it,
  // openInSideBar; full: a tile made now goes in place of the one you were in last)
  private opened(chat: ChatRef, tab: "chat" | "review", tile: boolean, reveal = true, where?: ChatWhere, full = false, dropped?: string): boolean {
    if (tile && !this.tilesHere) tile = false;
    const key = this.keyOf(chat);
    const place = tile ? this.tiles : this.panes;
    const pane = place.get(key);
    // (the side bar's view is made first: chatPlace; a tab of its own, a chat open already (in a tab, say), or a tile in
    // the dashboard's window, waits for nothing)
    if (!tile && !pane && where !== "tab"
        && this.surfaces.openLater(() => (where === "sideBar" ? this.openInSideBar(chat) : this.open(chat, tab, false)), where)) return false;
    // (looked at: off the focus view's Finished lines; a restore, the page asking for a tile it keeps, isn't a look)
    if (reveal) this.dash.opened(chat);
    // (another agent's chat that isn't open: opened again as you open it, not for a restore)
    if (pane) {
      if (reveal) pane.turnTo(chat);
      if (where) pane.moveTo(where, dropped);
      else if (reveal) pane.reveal(tab);
      if (reveal && isAgentChat(chat)) this.agentOpen(chat);
      return false;
    }
    const created = this.making(() => new Pane(this, chat, tab, null, tile, where, tile && full, dropped));
    if (tab === "chat" && reveal) created.focusReply(); // (once its page is ready; a restore doesn't take the keyboard)
    place.set(key, created);
    created.onClosed(() => (place.forEach((p, k) => p === created && place.delete(k)), this.watchesChanged()));
    this.watchesChanged();
    if (reveal && isAgentChat(chat)) this.agentOpen(chat);
    return true;
  }

  // Which hosts' watchers the tabs want (Dashboard: remote.py --watch): of a chat there that shows, or starts;
  // and the chats they watch there, of the tabs that show (it says when one is written: the tab reads it then)
  watchesChanged(): void {
    const hosts = new Set<string>();
    const chats = new Map<string, string[]>();
    for (const p of this.all())
      if (p.wantsWatch()) {
        hosts.add(p.host);
        const chat = p.watchedChat();
        // (a chat in a window and in a tile is listed once)
        if (chat && !chats.get(p.host)?.includes(chat)) chats.set(p.host, [...(chats.get(p.host) ?? []), chat]);
      }
    this.dash.setPaneHosts?.(hosts, chats);
    this.openChanged();
  }

  // The chats Talpy Chat has open here, for the dashboard, which lists each (model.ts openRows): told as they open, close
  // and follow their chat to a new id; a chat in a window and in a tile once
  // The side bar's view holds one chat (VS Code): of those whose surface says it's there, the newest; the one before it
  // closes as the new one opens there, at once in this process, a moment later across the connection (the window says so
  // then): it isn't listed meanwhile, so both tell the same. Not while a pane's surface is made (the chat it replaces
  // closes then, in this process: what's open is told once it's in place), nor as the window closes.
  // The one you're in is told with them: of the panes on screen, the one that had the keyboard last (gotKeyboard), so it
  // stays that one while you're in the dashboard; none for a new chat that isn't listed yet
  openChanged(): void {
    if (this.makingPane || this.ending) return;
    const panes = [...this.all()];
    const side = Math.max(0, ...panes.filter((p) => p.inSideBar).map((p) => p.made));
    const open: OpenChat[] = [];
    for (const p of panes) {
      const o = p.inSideBar && p.made < side ? null : p.openChat;
      if (o && !open.some((x) => paneKeyOf(x.host, x.profileDir, x.chatId) === paneKeyOf(o.host, o.profileDir, o.chatId))) open.push(o);
    }
    const last = panes.filter((p) => p.keyboardAt && p.visible).sort((a, b) => b.keyboardAt - a.keyboardAt)[0]?.openChat;
    this.dash.setOpenChats?.(open, last ? paneKeyOf(last.host, last.profileDir, last.chatId) : null);
  }
  private keyboards = 0;
  gotKeyboard(pane: Pane): void {
    pane.keyboardAt = ++this.keyboards;
    this.openChanged();
  }
  private makingPane = 0;
  private ending = false;
  private making(make: () => Pane): Pane {
    this.makingPane++;
    try {
      return make();
    } finally {
      this.makingPane--;
    }
  }

  // Hide and Delete (a chat's menu, its row's Delete…): its Talpy Chat closes, its window or its tab (VS Code's side bar
  // too), and its tile in the chat area, which the dashboard's page closes as you would (closedTile): what the dashboard
  // lists and what's open stay one
  close(chat: ChatRef): void {
    const key = this.keyOf(chat);
    this.panes.get(key)?.dispose();
    const tile = this.tiles.get(key);
    if (tile) this.closedTile(tile.placeKey);
  }

  // (a tile of the chat area to close, by its key (the page's key of it: Pane.placeKey): DashboardPages
  // sets it as the panes are given to it, and tells the dashboard's pages)
  closedTile: (key: string) => void = () => undefined;

  // A new chat in a tab of its own, for that account and folder, with nothing started yet: your first
  // message there starts it in the background (pane.py --start, with the permission hook for it
  // alone), a task at once; plan: one it carries out (its first message, with what you wrote); options: the model,
  // effort and mode it starts with (none: the new-chat settings, as it starts)
  // (the app's, Open chats in the chat area: in a tile, shown, as a chat that opens there; the page's tile follows its id
  // as it starts, area/tiles.ts)
  openNew(group: Group, folder: { path: string; short: string }, task = "", plan?: PlanItem, draft = "", options?: ChatStartOptions): void {
    if (this.surfaces.openLater(() => this.openNew(group, folder, task, plan, draft, options))) return; // (as open)
    const tile = this.tilesHere && this.opensIn() !== "window";
    const id = `new-${Date.now()}-${++this.newChats}`;
    const host = group.host ?? "";   // (an SSH host's or a container's account: it starts there)
    const chat: ChatRef = { key: id, sessionId: "", chatId: id, profileDir: group.chatProfile, name: `New chat in ${folder.short}`,
                            cwd: folder.path, kind: "chat", pid: null, ...(host ? { host } : {}) };
    const fresh: Fresh = { profile: group.chatProfile, account: group.title, cwd: folder.path, short: folder.short,
                           plan: plan ? { slug: plan.slug, profileDir: plan.profileDir, title: plan.title } : null,
                           task: task || (plan ? "Implement this plan." : ""), ...(draft ? { draft } : {}), ...(options ? { options: { ...options } } : {}) };
    const created = this.making(() => new Pane(this, chat, "chat", fresh, tile, undefined, tile && this.opensIn() === "full"));
    const place = tile ? this.tiles : this.panes;
    place.set(paneKeyOf(host, group.chatProfile, id), created);
    created.onClosed(() => (place.forEach((p, k) => p === created && place.delete(k)), this.watchesChanged()));
    this.watchesChanged();
    if (tile) created.reveal("chat"); // (the dashboard's window in front, the area showing it, as Open Side by Side)
  }

  // A tab's chat Claude moved to the background under a new id goes on under that one (Pane.follow); a tile's in its
  // place
  moved(pane: Pane, from: string, to: string): void {
    const place = pane.tile ? this.tiles : this.panes;
    if (place.get(from) === pane) place.delete(from);
    if (!place.has(to)) place.set(to, pane);
    pane.rekeyed(to);
    // (a message on its way to it under the id it had: the next ones still wait for it)
    const chain = this.sending.get(from);
    if (chain && !this.sending.has(to)) this.sending.set(to, chain);
  }

  // An answer to what a waiting chat asks (its row, the tab, a notification),
  // to the prompt that was shown there (shown) and no other: a chat that asks
  // something else now isn't answered. Through the hook's request shown, or
  // with keys in its tmux pane, which pane.py presses only while the chat
  // still asks about that tool use (--expect); Claude's questions: decision
  // "answer" with the answers. changed: it asks something else now. fromPage: a Talpy Chat page's own answer (another
  // agent's note that doesn't go: that page keeps it, or has it back in its box).
  async answer(chat: ChatRef, decision: Decision, shown: AskShown | null, note = "", answers?: Answers,
               fromPage = false): Promise<{ ok: boolean; message: string; changed?: boolean; warn?: boolean; maybe?: boolean }> {
    const driver = this.driverOf(chat);
    if (driver) return this.driverAnswer(driver, chat, decision, shown, note, answers, fromPage);
    if (decision === "pick") return { ok: false, message: NOT_A_CHOICE }; // (another agent's own choices: Claude's have none)
    const host = chat.host ?? "";
    const { session } = findPaneRow(this.dash.state(), host, chat.chatId || chat.sessionId, true, chat.profileDir);
    const p = session?.state === "waiting" ? session.permission : null;
    if (!session || !p || (p.answer !== "hook" && p.answer !== "keys")) return { ok: false, message: "It isn't asking anything you can answer from here" };
    // (keys only for the tool use shown, which pane.py checks it still asks about: --expect; one shown through its hook
    // and asked now with keys has none, so it's shown again first)
    if (!shown || !sameAsk(shown, p) || (p.answer === "keys" && !shown.toolUse)) {
      this.dash.setActionError(`Couldn't answer ${session.name}: ${ASKS_SOMETHING_ELSE}`);
      this.refresh(host);
      return { ok: false, message: ASKS_SOMETHING_ELSE, changed: true };
    }
    const given = decision === "answer" ? answersOf(answers) : null;
    if (decision === "answer" && !given) return { ok: false, message: "Choose your answers first" };
    // (the request shown; one that came for that same call after it was shown, else: sameAsk, by its key)
    const request = p.answer === "hook" ? (shown.request ?? p.request) : null;
    const toolUse = shown.toolUse;
    const args = request
      ? ["--answer", request]
      : ["--keys", session.sessionId, ...(session.profileDir ? ["--profile", session.profileDir] : []), ...(toolUse ? ["--expect", toolUse] : [])];
    // (shown at once as yours where it's open, its window and its tile, till the conversation has it)
    const asked = this.panesOf(paneKeyOf(host, chat.profileDir, chat.chatId || chat.sessionId));
    const tabs = asked.length ? asked : this.panesOf(paneKeyOf(host, session.profileDir, session.chatId || session.sessionId));
    const id = ++this.answers;
    for (const tab of tabs) tab.answering({ type: "answering", id, ask: p, decision, note, ...(given ? { answers: given } : {}) });
    // (your note and answers on its stdin, never in its command line: Backend.pane's texts)
    const r = await this.backend.pane([...args, "--decision", decision, ...(host ? ["--host", host] : this.settings.configDirArgs())], ANSWER_MS, undefined,
                                      { ...(note.trim() ? { "--note": note.trim() } : {}), ...(given ? { "--answers": JSON.stringify(given) } : {}) })
      .catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }) as Record<string, unknown>);
    for (const tab of tabs) tab.answering({ type: "answered", id, ok: !!r.ok });
    const answer = { ok: !!r.ok, message: String(r.message ?? ""), ...(r.changed === true ? { changed: true } : {}), ...(r.maybe ? { maybe: true } : {}) };
    if (!answer.ok) this.dash.setActionError(`${r.maybe ? session.name : `Couldn't answer ${session.name}`}: ${answer.message}`);
    this.refresh(host);
    return answer;
  }

  // Another agent's answer, through its driver (agents/acp/panes.ts answerThrough): a note with a No goes as your next
  // message; one that doesn't go back in a box (fromPage: the page's that answered, it does that)
  private driverAnswer(driver: ChatDriver, chat: ChatRef, decision: Decision, shown: AskShown | null, note: string,
                       answers: Answers | undefined, fromPage: boolean): Promise<{ ok: boolean; message: string; changed?: boolean; warn?: boolean }> {
    return acpPanes().answerThrough(driver, chat, decision, shown, note, answers, fromPage, {
      error: (message) => this.dash.setActionError(message), send: (c, text) => this.send(c, text, "auto", false),
      draftBack: (c, text, message) => this.draftBack(c, text, message),
    });
  }

  // Your words back in the chat's Talpy Chat, before what's typed there, with why: the one open, else opened for them
  // (once its place is made, where that waits: VS Code's side bar view not made yet)
  private draftBack(chat: ChatRef, text: string, message: string): void {
    const key = this.keyOf(chat);
    if (!this.panesOf(key).length && this.surfaces.openLater(() => this.draftBack(chat, text, message))) return;
    if (!this.panesOf(key).length) this.open(chat, "chat");
    this.panesOf(key)[0]?.putBack(text, message);
  }

  // A reply from a notification: sent the way the chat takes one; a chat in a
  // terminal that takes no text opens in its tab with it, to choose there
  async reply(chat: ChatRef, text: string): Promise<SendResult> {
    const answer = await this.send(chat, text, "auto", false);
    if (answer.ask) this.draft(chat, text);
    else if (!answer.ok) this.dash.setActionError(answer.message);
    else if (answer.message) this.dash.setActionInfo(answer.message);
    return answer;
  }

  // A message held a moment in a tab that closed before it went (sent while
  // Claude works, to be taken back): it goes when its moment is up all the
  // same, as if the tab were open; one that doesn't go is said, with its text
  // (its window closing first takes it along, as the window's own process did without a core; its session cut off
  // while the window lives sends it at once: dispose)
  sendHeld(chat: ChatRef, text: string, how: HeldHow, until: number): void {
    const timer = setTimeout(() => {
      this.held.delete(timer);
      void this.send(chat, text, how, false).then((r) => {
        if (r.ask) return this.draft(chat, text);
        if (r.ok) return;
        const what = notGone(chat.name, r.maybe);
        this.dash.setActionError(`${what}: ${r.message}`);
        void this.host.message("error", noLinks(`${what}: ${text} — ${r.message}`));
      });
    }, Math.max(0, until - Date.now()));
    timer.unref?.();
    this.held.set(timer, { chat, text, how });
  }

  // A held reply sent at once because its window's session was cut off while the window lives (the core stops or
  // restarts, or closed the connection itself: dispose): as its moment would have sent it, through the backend
  // alone, since nothing can be asked of the window now (its terminals, a question, its clipboard, a link). A
  // chat that may run in one of its terminals isn't sent to (it would have been typed in there); what doesn't go
  // is one line in the journal that says what happened, never what the reply said
  private async sendWithoutWindow(chat: ChatRef, text: string, how: HeldHow): Promise<void> {
    const said = (why: string) => this.journal(`A held reply couldn't be sent: ${why}`);
    const driver = this.driverOf(chat);
    if (driver) {
      text = text.trim();
      if (!text || text.length > TEXT_MAX) return;
      const r = await this.driverSend(driver, chat, text, how).catch(() => ({ ok: false, message: "" }));
      return r.ok ? undefined : said("its agent didn't take it");
    }
    const host = chat.host ?? "";
    const { session, movedTo } = findPaneRow(this.dash.state(), host, chat.chatId || chat.sessionId, true, chat.profileDir);
    if (inSomeTerminal(session, host)) return said("its window's terminal is gone");
    text = text.trim();
    if (!text || text.length > TEXT_MAX) return; // (as send: never sent)
    let r: Record<string, any>;
    try {
      r = await this.paneSend(chat, text, how, false, session, movedTo);
    } catch {
      return said("its helper failed");
    }
    if (!r.ok && r.maybe) return this.journal("It isn't known whether a held reply was sent");
    if (!r.ok) return said(r.trustAsk ? "Claude doesn't trust its folder yet, and nothing can ask now" : "the backend didn't send it");
    if (r.how === "ask") return said(r.panel ? "it was last open in VS Code's Claude panel, and its tab is gone"
      : "its terminal takes no text from outside, and its tab is gone");
    // (open in Claude Code's panel, which takes no message from outside: it needs pasting, and there's no clipboard now)
    if (r.how === "vscode" && r.paste) return said("its chat is open in VS Code's Claude panel, which can't take a message from outside");
    if (r.how === "vscode") {
      // (this computer's chat in Claude Code's panel: the link opens in the VS Code window that runs it, jump.py's
      // way, which needs no window here; an SSH host's would need this one)
      const sid = session?.sessionId ?? (movedTo ? "" : chat.sessionId);
      const opened = host || typeof r.link !== "string" || !r.link.startsWith("vscode://anthropic.claude-code/open?") ? { ok: false }
        : await this.backend.action("jump.py", ["--vscode-link", sid || movedTo || chat.chatId || chat.sessionId, r.link,
          ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...this.settings.configDirArgs()]);
      if (!opened.ok) return said("its chat's VS Code link couldn't be opened");
    }
  }

  // The chat's Talpy Chat, open or opened where chats open (its window, its tab, its tile), with text as its unsent reply
  // (once its place is made, where that waits, as open); mayHaveGone: it isn't known whether text was sent, said with it
  draft(chat: ChatRef, text: string, mayHaveGone = ""): void {
    const key = this.keyOf(chat);
    if (!this.panesOf(key).length && this.surfaces.openLater(() => this.draft(chat, text, mayHaveGone))) return;
    this.open(chat, "chat");
    const pane = this.panesOf(key)[0];
    if (mayHaveGone) pane?.putBack(text, mayHaveGone, true);
    else pane?.draft(text);
  }

  // Your message to a chat: typed into this window's terminal it runs in, or
  // as pane.py --send does (tmux, its Claude Code panel's input, the background).
  // how "enter" (Enter in the tab): auto, but a terminal that takes no text
  // gets the copy, so Claude there never quits on an Enter. One message to a
  // chat at a time (its tab, a notification's Reply…), in the order sent: one
  // sent while another is still on its way goes once that one has (never
  // dropped). went: it went into the chat itself (typed in, or on in the
  // background), not into VS Code's input or the clipboard. One that waited
  // behind a message that went on as a copy (Claude's new chat, which its tabs
  // follow then) goes to the copy, not to the chat it was written for.
  async send(chat: ChatRef, text: string, how: SendHow, afterTurn: boolean): Promise<SendResult> {
    text = text.trim();
    if (!text) return { ok: false, message: "Write your message first" };
    if (text.length > TEXT_MAX) return { ok: false, message: "That message is too long" };
    const key = paneKeyOf(chat.host ?? "", chat.profileDir, chat.chatId || chat.sessionId);
    const before = this.sending.get(key) ?? Promise.resolve(undefined);
    let result: SendResult = { ok: false, message: "" };
    const now = before.then(async (copy) => {
      const to = copy ? { ...chat, chatId: copy, sessionId: copy } : chat;
      try {
        const { copiedTo, ...r } = await this.sendNow(to, text, how, afterTurn);
        result = r;
        return copiedTo ?? copy;
      } catch (e) {
        result = { ok: false, message: `Couldn't send it: ${e instanceof Error ? e.message : String(e)}` };
        return copy;
      }
    });
    this.sending.set(key, now);
    try {
      await now;
      return result;
    } finally {
      if (this.sending.get(key) === now) this.sending.delete(key);
    }
  }

  // A chat's paneKeyOf: the last message on its way to it, done with the id of the copy one before it went on as, if any
  private sending = new Map<string, Promise<string | undefined>>();

  // A message that couldn't go because Claude doesn't trust the folder its chat goes on (or starts) in,
  // where a background chat can't ask (pane.py trustAsk; this computer's chats): Claude's own question,
  // in its words, as New Chat… asks it; yes trusts it where Claude keeps it (pane.py --trust-folder: the
  // Permissions tab lists it, with Revoke). true: trusted now, so it's sent again
  async trustFirst(r: Record<string, any>, profile: string | undefined, host: string): Promise<boolean> {
    const ask = r.trustAsk;
    if (r.ok || host || !ask || typeof ask.folder !== "string" || typeof ask.question !== "string") return false;
    const short = typeof ask.short === "string" && ask.short ? ask.short : ask.folder;
    const yes = "Trust It and Send";
    const choice = await this.host.message("warning", noLinks(`Trust ${short}?`), { modal: true, detail: noLinks(ask.question) }, yes);
    if (choice !== yes) return false;
    const done = await this.backend.pane(["--trust-folder", ask.folder, ...(profile ? ["--profile", profile] : []), ...this.settings.configDirArgs()]);
    if (done.ok) return true;
    void this.host.message("error", noLinks(`${done.maybe ? "" : `Couldn't trust ${short}: `}${String(done.message ?? "")}`));
    return false;
  }

  private async sendNow(chat: ChatRef, text: string, how: SendHow, afterTurn: boolean): Promise<SendResult & { copiedTo?: string }> {
    const driver = this.driverOf(chat);
    if (driver) {
      // (another agent's chat that isn't open: opened again first, or the open on its way waited for)
      const opened = await this.agentOpen(chat);
      if (opened && !opened.ok) return { ok: false, message: opened.message };
      return this.driverSend(driver, chat, text, how); // (one at work queues it: after its turn, as asked)
    }
    const host = chat.host ?? "";
    // (to where the chat is now: one Claude moved to the background meanwhile
    // goes on under its new id, also for a message that waited its turn)
    // (the original's own window writes to the original)
    const { session, movedTo } = findPaneRow(this.dash.state(), host, chat.chatId || chat.sessionId, !chat.original, chat.profileDir);
    const chatId = movedTo ?? (chat.chatId || chat.sessionId);
    const copy = async (said: string) => {
      await this.host.clipboard.write(text);
      if (session) await this.actions.open(chatRefOf(session, host || undefined), true); // (where it runs, to paste it there)
      return { ok: true, message: said };
    };
    if (!afterTurn && how === "copy") return copy("Your message is in the clipboard: paste it into the chat");
    // in one of this window's terminals: typed in, as a paste, then Enter
    const terminal = !afterTurn ? await this.windowTerminal(session, host) : undefined;
    if (terminal && session) {
      if (session.state === "waiting") return { ok: false, message: ASKING };
      const typed = await typeInto(terminal, session.pid!, text, sessionDirs(homeOf(this.host.environment.variables), this.settings.extraConfigDirs()));
      if (typed.pasted) this.refresh(host);
      return typed.why ? { ok: false, message: typed.why } : { ok: true, message: "Sent (typed into its terminal)", went: true };
    }
    const sid = session?.sessionId ?? (movedTo ? "" : chat.sessionId);
    const r = await this.paneSend(chat, text, how, afterTurn, session, movedTo);
    if (!r.ok && await this.trustFirst(r, chat.profileDir, host)) return this.sendNow(chat, text, how, afterTurn);
    if (r.ok && r.how === "ask" && how === "enter" && !r.panel)
      return copy("Its terminal takes no text from outside, so your message is in the clipboard: paste it there");
    if (r.ok && r.how === "ask") return { ok: true, message: String(r.message ?? ""), ask: r.panel ? "panel" : true };
    // (woken in the background as a copy, Claude's new chat: its tabs go on with that one, so the next message isn't
    // copied again from the chat it was; nor one that waited behind it, send's copiedTo)
    const copiedTo = r.ok && typeof r.chat === "string" && CHAT_ID.test(r.chat) && r.chat !== chatId ? r.chat : undefined;
    if (copiedTo) for (const place of [this.panes, this.tiles]) place.get(paneKeyOf(host, chat.profileDir, chatId))?.goOnWith(copiedTo);
    if (r.ok && r.how === "vscode" && typeof r.link === "string" && r.link.startsWith("vscode://anthropic.claude-code/open?")) {
      // (your message in the clipboard: one open in the panel takes it only so, one it opens if a tab still had it)
      await this.host.clipboard.write(text);
      // (this computer's chat: in the VS Code window that runs it, raised first, not the one used last)
      if (host) await this.host.openExternal(r.link);
      else {
        const opened = await this.backend.action("jump.py", ["--vscode-link", sid || chatId, r.link,
          ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...this.settings.configDirArgs()]);
        if (!opened.ok) return { ok: false, message: `Couldn't open the chat: ${opened.message}` };
      }
    }
    this.refresh(host);
    // (woken in the background without Talpy Den's permission hook: what it asks waits in its own prompt; after what
    // became of it, when that's said: a copy, a chat taken over from its panel)
    const tell = !!r.ok && r.tell === true;
    const said = tell && typeof r.message === "string" ? r.message : "";
    if (r.ok && r.hooked === false)
      return { ok: true, message: (said ? said + " " : "") + unhookedText(r.hookWhy), went: true, warn: true, ...(copiedTo ? { copiedTo } : {}) };
    return { ok: !!r.ok, message: String(r.message ?? ""), went: !!r.ok && (r.how === "typed" || r.how === "background"),
             ...(tell ? { tell } : {}), ...(r.maybe ? { maybe: true } : {}), ...(copiedTo ? { copiedTo } : {}) };
  }

  // Your message to another agent's chat, through its driver, with your pictures in it (agents/acp/panes.ts sendThrough)
  private driverSend(driver: ChatDriver, chat: ChatRef, text: string, how: SendHow): Promise<SendResult> {
    return acpPanes().sendThrough(driver, chat, text, how, picturesDir(this.host.environment.variables), this.folders().linked(driver, chat));
  }

  // Your message to a chat as pane.py --send sends it (session and movedTo: its row now, findPaneRow's)
  private async paneSend(chat: ChatRef, text: string, how: HeldHow | "copy" | "panel", afterTurn: boolean, session: Session | undefined,
                         movedTo: string | undefined): Promise<Record<string, any>> {
    const host = chat.host ?? "";
    const chatId = movedTo ?? (chat.chatId || chat.sessionId);
    const sid = session?.sessionId ?? (movedTo ? "" : chat.sessionId);
    // (enter goes as auto: the copy is the host's clipboard, also in a remote window)
    const args = ["--send", chatId, "--how", how === "enter" ? "auto" : how, "--no-copy", ...(sid ? ["--session", sid] : []),
                  ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...(afterTurn ? ["--after-turn", "--name", chat.name || ""] : []),
                  ...(suggests(this.host) ? ["--suggest"] : []),   // (a chat it wakes predicts your reply: pane.py PREDICT_ENV)
                  ...(host ? ["--host", host] : this.settings.configDirArgs())];
    // (your message on its stdin, any length, never in the process list: Backend.pane's texts; a host's, remote.py's)
    return this.backend.pane(args, 180000, undefined, { "--text": text });
  }

  // A command that needs Claude's own panel or dialog (shared/pane.ts commandRun "terminal"),
  // put where Claude's prompt is, for you to press Enter there (never sent): typed into one of
  // this window's terminals (and shown), or by pane.py --type-in into its tmux pane, its Claude
  // Code panel's input; else on the clipboard. Then its terminal comes up (as Open its window)
  async typeIn(chat: ChatRef, text: string): Promise<{ ok: boolean; message: string }> {
    if (this.driverOf(chat)) return { ok: false, message: claudeOnly(commandNameOf(text)) };
    const host = chat.host ?? "";
    const { session, movedTo } = findPaneRow(this.dash.state(), host, chat.chatId || chat.sessionId, !chat.original, chat.profileDir);
    const chatId = movedTo ?? (chat.chatId || chat.sessionId);
    const ref = session ? chatRefOf(session, host || undefined) : chat;
    const terminal = await this.windowTerminal(session, host);
    if (terminal && session && session.state !== "waiting") {
      const away = await keysElsewhere(session.pid!);
      if (away) await this.host.clipboard.write(text);
      else terminal.sendText(asPaste(text), false);
      terminal.show();
      return { ok: true, message: away ? `It's in the clipboard. ${away}, then paste it there` : "It's typed into its terminal: press Enter there" };
    }
    const sid = session?.sessionId ?? (movedTo ? "" : chat.sessionId);
    const r = await this.backend.pane(["--type-in", chatId, "--no-copy", ...(sid ? ["--session", sid] : []),
      ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...(host ? ["--host", host] : this.settings.configDirArgs())], host ? 60000 : 20000,
      undefined, { "--text": text });
    if (!r.ok) return { ok: false, message: String(r.message ?? "That didn't work") };
    if (r.how === "vscode" && typeof r.link === "string" && r.link.startsWith("vscode://anthropic.claude-code/open?")) {
      await this.host.clipboard.write(text);   // (open in the panel, which takes no text from outside: pasted there)
      if (host) await this.host.openExternal(r.link);
      else {
        const opened = await this.backend.action("jump.py", ["--vscode-link", sid || chatId, r.link,
          ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...this.settings.configDirArgs()]);
        if (!opened.ok) return { ok: false, message: `Couldn't open the chat: ${opened.message}` };
      }
      return { ok: true, message: String(r.message ?? "") };
    }
    if (r.how === "copy") await this.host.clipboard.write(text);   // (the host's clipboard: also in a remote window)
    await this.actions.open(ref, true);
    return { ok: true, message: r.how === "copy" ? `It's in the clipboard. ${String(r.message ?? "")}` : String(r.message ?? "") };
  }

  // What a chat's reply box offers (pane.py --complete): Claude's commands and how each runs there, the project's files,
  // your prompts; null: they couldn't be read. freshCwd: a new chat's folder (its commands and your prompts there).
  // Talpy Chat's / list and Rename read them the same way
  async offersOf(chat: ChatRef, freshCwd?: string): Promise<Offers | null> {
    const driver = this.driverOf(chat);
    if (driver) return this.folders().read(driver, chat);
    const host = chat.host ?? "";
    const r = await this.backend.pane([...(freshCwd !== undefined ? ["--complete", "-", "--cwd", freshCwd] : ["--complete", chat.chatId || chat.sessionId]),
      ...(chat.profileDir ? ["--profile", chat.profileDir] : []), ...(host ? ["--host", host] : this.settings.configDirArgs())], host ? 60000 : 20000);
    return r.ok ? { commands: Array.isArray(r.commands) ? r.commands : [], files: Array.isArray(r.files) ? r.files : [],
                    history: Array.isArray(r.history) ? r.history : [], typed: r.typed && typeof r.typed === "object" ? r.typed : {} } : null;
  }

  // ... an agent's chat's now, with nothing read (its / commands are in memory); none for a Claude chat
  offersNow(chat: ChatRef): Offers | null {
    const driver = this.driverOf(chat);
    return driver ? this.folders().offers(driver, chat) : null;
  }

  // What agents' chats' folders offer their boxes (agents/acp/panes.ts), made now if it isn't yet
  private folders(): AgentFolders {
    return (this.agentFolders ??= new (acpPanes().AgentFolders)({
      pane: (args, timeout) => this.backend.pane(args, timeout), configDirArgs: () => this.settings.configDirArgs(),
    }));
  }

  // Rename… (the chat's menu): the name asked, then Claude Code's /rename <name> sent to the chat as Talpy Chat sends
  // that command (commandRun on what its box offers there): by its route, once its turn is over ("here"); into its
  // terminal for you to press Enter there ("terminal"); where its route can't take it, it says why and sends nothing.
  // Claude Code keeps the name in the chat, so every list and client shows it; Talpy Den keeps none of its own. Another
  // agent's: renameAgentChat
  async rename(chat: ChatRef): Promise<void> {
    if (isAgentChat(chat)) return this.renameAgentChat(chat);
    const id = chat.chatId || chat.sessionId;
    const was = chat.name || id.slice(0, 8);
    const typed = await this.host.input({ title: `Rename “${was}”`, value: chat.name, prompt: "Claude Code keeps the name (/rename): every list shows it" });
    const name = typed?.replace(/\s+/g, " ").trim();
    if (!name) return;
    const text = `/rename ${name}`;
    const host = chat.host ?? "";
    const { session } = findPaneRow(this.dash.state(), host, id, true, chat.profileDir);
    const terminalHere = session ? await this.routeHere(session, host) : false;
    // (its commands unread, a host slow to answer: said so, and nothing goes, as Talpy Den writes no name of its own)
    const offers = await this.offersOf(chat);
    if (!offers) {
      void this.host.message("error", noLinks(`Couldn't rename ${was}: its commands couldn't be read where it runs. Try again in a moment.`));
      return;
    }
    const how = renameRun(commandRun(text, offers, { where: chatWhere(session, terminalHere),
                                                                        route: terminalHere ? "vscodeTerminal" : (session?.reply ?? "background") }));
    if (typeof how !== "string") {
      void this.host.message("error", noLinks(how.why));
      return;
    }
    const r: SendResult = how === "here" ? await this.send(chat, text, "auto", true) : await this.typeIn(chat, text);
    if (!r.ok) void this.host.message("error", noLinks(`${r.maybe ? `${was} may not have been renamed` : `Couldn't rename ${was}`}: ${r.message}`));
    else if (r.message) this.dash.setActionInfo(r.message);
  }

  // Another agent's chat: ACP has no request that gives a chat a name, so Talpy Den keeps it with its own
  // record of the chat and shows it wherever it names the chat; an empty one: the agent's name for it again
  private async renameAgentChat(chat: ChatRef): Promise<void> {
    const id = chat.chatId || chat.sessionId;
    const was = chat.name || id.slice(0, 8);
    const agent = agentInfo(chat.profileDir as AcpAgentId).name;
    const host = this.agents?.();
    const keeps = !!host?.keepsNames(chat.host ?? "", chat.profileDir as AcpAgentId);
    const typed = await this.host.input({ title: `Rename “${was}”`, value: chat.name, prompt: (keeps ? `${agent} keeps the name: its own list shows it too.`
      : `Talpy Den keeps the name: every list here shows it, ${agent}'s own doesn't.`) + ` Empty: ${agent}'s name again` });
    if (typed === undefined) return;
    const known = host ? this.agentChatOf({ ...chat, chatId: id }, host) : null;
    if (!host || !known || !this.opens().rename(host, known, typed.replace(/\s+/g, " ").trim())) {
      void this.host.message("error", noLinks(`Couldn't rename ${was}: Talpy Den has no record of this chat.`));
      return;
    }
    this.starred(chat.host); // (the Projects tab lists it by its name)
  }

  // What the chat menu's acts in a pane's header act with (chatActs.ts): as a dashboard row's
  acts(): ChatActDeps {
    return { actions: this.actions, panes: this, dash: this.dash, queueContinue: (chat, keep) => queueGoOn(this.dash, this.actions, chat, keep) };
  }

  // /permissions (commandRun "page"): Talpy Den's Permissions tab (set by what makes the panes, which has the view)
  openPermissions: () => Promise<void> = async () => undefined;

  // A chat starred or unstarred from a pane's header (a chat window's, a tile frame's ⋯): the Projects tab reads it
  // again, as a star from the dashboard's menu does (DashboardPages sets it as the panes are given to it)
  starred: (host: string | undefined) => void = () => undefined;

  // The side questions panel's pick, whether it's open and its width beside the chat (its edge dragged; an agent's chat
  // in its place the same), kept in the host's state (VS Code: the extension's globalState, for every window); nothing
  // kept: each tab starts closed, on the chat's own model, at the usual width
  sidePrefs(): { open: boolean; pick: SidePick; width?: number } {
    const width = sideWidthOf(this.host.state.get<unknown>(SIDE_WIDTH_KEY, undefined));
    return { open: this.host.state.get<unknown>(SIDE_OPEN_KEY, undefined) === true,
             pick: sidePickOf(this.host.state.get<unknown>(SIDE_PICK_KEY, undefined)) ?? "", ...(width ? { width } : {}) };
  }
  async keepSidePrefs(open: boolean | undefined, pick: SidePick | undefined, width?: number): Promise<void> {
    if (open !== undefined) await this.host.state.update(SIDE_OPEN_KEY, open);
    if (pick !== undefined) await this.host.state.update(SIDE_PICK_KEY, pick);
    if (width !== undefined) await this.host.state.update(SIDE_WIDTH_KEY, width || undefined);
  }

  // The prompt's box as tall as you made it (its upper edge dragged; none: its automatic height), kept there too, for
  // every chat: the ones open take it as you let go
  askHeight(): number | undefined {
    return askHeightOf(this.host.state.get<unknown>(ASK_HEIGHT_KEY, undefined));
  }
  async keepAskHeight(height: number, from: Pane): Promise<void> {
    for (const pane of this.all()) if (pane !== from) pane.askHeight(height);
    await this.host.state.update(ASK_HEIGHT_KEY, height || undefined);
  }

  // Stop on a chat's working line (shared/pane.ts stopOf): what Claude does
  // now stops and the chat stays. In one of this window's terminals Ctrl+C is
  // typed in, as Interrupt does; else pane.py --interrupt (Ctrl+C in its tmux
  // pane, Esc into a background chat through Claude's background service; an
  // SSH host's there)
  async interrupt(chat: ChatRef): Promise<{ ok: boolean; message: string }> {
    const driver = this.driverOf(chat);
    if (driver) return driver.interrupt(chat); // (its turn ends as the agent says so: "Stopped.")
    const host = chat.host ?? "";
    const { session } = findPaneRow(this.dash.state(), host, chat.chatId || chat.sessionId, true, chat.profileDir);
    if (!session || session.state !== "working") return { ok: false, message: NOTHING_TO_STOP };
    const terminal = await this.windowTerminal(session, host);
    if (terminal) {
      terminal.sendText("\x03", false); // (Ctrl+C, as if pressed in it: Claude's terminal is raw, a key, not a signal)
      await this.actions.userStopped(chat); // (a chat that keeps going: you took over, on after its next limit only)
      this.refresh(host);
      return { ok: true, message: "Interrupted (Ctrl+C in its terminal)" };
    }
    const chatId = session.chatId || session.sessionId;
    const r = await this.backend.pane(["--interrupt", chatId, ...(session.sessionId !== chatId ? ["--session", session.sessionId] : []),
      ...(session.profileDir ? ["--profile", session.profileDir] : []), ...(host ? ["--host", host] : this.settings.configDirArgs())], host ? 60000 : 20000);
    this.refresh(host);
    return { ok: !!r.ok, message: String(r.message ?? "") };
  }

  // The terminal of this window a chat of this computer (or of the host this
  // window is on) runs in, if one does
  private async windowTerminal(session: Session | undefined, host: string): Promise<TerminalHandle | undefined> {
    if (!inSomeTerminal(session, host)) return undefined;
    return this.terminals.find(localAncestors(session!.pid!), false);
  }

  refresh(host: string): void {
    void this.dash.refresh();
    if (host) void this.dash.pollHost(host);
  }

  // (for the panes)
  get ext() {
    return { host: this.host, backend: this.backend, dash: this.dash, surfaces: this.surfaces, actions: this.actions, editor: this.editor, panes: this };
  }

  // A key's command (talpyDen.chat.*, bound only while a chat tab has the focus): to the tab in
  // front, whose page does what it says (keys.mjs's id); false: no chat tab is in front. (VS Code's side
  // bar chat is the one in front while it has the focus, though a tab can be the editor in front all the
  // while: its surfaces say so, chatPane.ts)
  key(key: string): boolean {
    const pane = this.all().find((p) => p.active);
    if (!pane) return false;
    pane.key(key);
    return true;
  }

  async routeHere(session: Session | undefined, host: string): Promise<boolean> {
    return !!(await this.windowTerminal(session, host));
  }

  // end: how the window's session ends (session.ts SessionEnd). Its window closed: what its tabs held a moment goes
  // with it, as the window's own process took it along without a core. Cut off while the window lives: it's sent at
  // once (sendWithoutWindow), done once each is on its way or couldn't go
  dispose(end: SessionEnd = "window closed"): Promise<void> {
    this.ending = true; // (what's open isn't told any more)
    for (const p of this.all()) p.dispose();
    this.panes.clear();
    this.tiles.clear();
    // (after the panes: a pane closing hands its held messages to sendHeld)
    const held = [...this.held.values()];
    for (const timer of this.held.keys()) clearTimeout(timer);
    this.held.clear();
    if (end === "window closed" || !held.length) return Promise.resolve();
    return Promise.all(held.map((h) => this.sendWithoutWindow(h.chat, h.text, h.how))).then(() => undefined);
  }
}

// How Rename's /rename goes where the chat runs (commandRun's answer for it): "here" (sent as a message, by its
// route, after the turn), "terminal" (typed into its terminal, for you to press Enter there), else why it can't
// (its own words where commandRun has them: off; nothing is sent)
export function renameRun(ran: CommandRun | null): "here" | "terminal" | { why: string } {
  if (ran?.run === "here" || ran?.run === "terminal") return ran.run;
  return { why: ran?.run === "off" && ran.why ? ran.why : "This chat can't take /rename where it runs" };
}

// A chat of this computer that may run in a terminal of this window (windowTerminal asks the window which): one
// with a process of its own, not in Claude Code's panel, the background or tmux
function inSomeTerminal(session: Session | undefined, host: string): boolean {
  // (an SSH host's: only its pid is known, not its ancestors here)
  return !!session?.pid && session.entrypoint !== "claude-vscode" && session.kind !== "bg" && !session.tmux && !host;
}

// Talpy Den's folder of pictures (pasted ones, and those pasted into a chat
// in Claude's terminal: pane.py prompt_pictures); only its pictures show in a tab
// (and the host lets a chat's page load them: chatPane.ts); env: the window's environment
export function picturesDir(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(cacheDir(env), "images");
}
// (a picture there by its name: the cache can hold another program's file, which a message can name too)
function inPictures(file: string, env: Readonly<NodeJS.ProcessEnv>): boolean {
  return MADE_PICTURE.test(file) && path.resolve(file).startsWith(picturesDir(env) + path.sep);
}
// The folder a chat's page plays a video you unfold from (talpy_den.py videos_dir, made.py to_play), the only other one
// it may load from: in the state folder, not the cache, as a name there can be your own file's
export function videosDir(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(xdgDir(env, "XDG_STATE_HOME", path.join(".local", "state")), "talpy-den", "videos");
}
function inVideos(file: string, env: Readonly<NodeJS.ProcessEnv>): boolean {
  return MADE_VIDEO.test(file) && path.resolve(file).startsWith(videosDir(env) + path.sep);
}
// (how long a chat that changed files rests before its review is compared ahead: Pane.reviewAhead)
const REVIEW_AHEAD_MS = 1500;
// (how long a chat started here is Starting… while no check lists it: a host that doesn't answer)
const ROW_AWAITED_MS = 60_000;
let panesMade = 0;
// (a picture a chat made or read, as pane.py made.py PICTURES names one)
const MADE_PICTURE = /\.(png|jpe?g|gif|webp|svg)$/i;
// (a video it made, sent you or named: made.py VIDEOS)
const MADE_VIDEO = /\.(mp4|m4v|webm|mov|mkv)$/i;
const MADE_PDF = /\.pdf$/i;
// (what's opened, by its name: these two in the host's viewer, a page, a PDF (made.py PAGES and FILES) or a video in the
// system's app for it; never a program or a .desktop file)
const VIEWED = [MADE_PICTURE, /\.(md|markdown)$/i];
const OPENED = [...VIEWED, /\.html?$/i, MADE_PDF, MADE_VIDEO];
// A made file here opened to look at, once it's checked (madeFile.ts). Why not, "" once it's open. (The app that shows it
// gets the name of the file itself, no link's, and opens that anew: all that can change in between is that file)
async function openedHere(host: HostServices, file: string): Promise<string> {
  const made = await openMadeFile(file, OPENED);
  if (typeof made === "string") return made;
  try {
    if (MADE_VIDEO.test(file) && !(await made.isVideo())) return "it isn't a video";
    return (await (VIEWED.some((k) => k.test(file)) ? host.openFile(made.real) : host.openInApp(made.real))) ? "" : "no app on this computer opened it";
  } finally {
    await made.close();
  }
}
// (a host's video comes here in parts, up to 100 MB: pane.py --made)
const VIDEO_BRING_MS = 300000;
// (a path in the home folder as ~/…, as a line under the box says it)
function tildePath(file: string, env: Readonly<NodeJS.ProcessEnv>): string {
  const home = homeOf(env);
  return file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file;
}

class Pane implements Disposable, ReadPlace {
  private surface: PaneSurface;
  readonly made = ++panesMade; // (the order the panes were made in: ChatPanes.openChanged)
  keyboardAt = 0; // (when its page last got the keyboard, in their order; 0: never yet)
  readonly host: string;   // (its chat's SSH host or container, "" for this computer)
  private chatId: string;
  private chat: ChatRef;
  // (its chat's conversation, read for every pane of it: its window's, its tile's; chatRead.ts)
  private read: ChatReader;
  private disposables: Disposable[] = [];
  private closed = new Emitter<void>();
  readonly onClosed = this.closed.event;
  private ready = false;
  private offered = false; // (what its box offers was posted since its page loaded)
  private shown = false; // (the tab showed at its last view-state change)
  private pendingDraft = "";
  private held = new Map<number, { text: string; how: HeldHow; until: number }>(); // (the page's, till they go: ChatPanes.sendHeld)
  private terminalHere = false;
  private starting: Promise<{ ok: boolean; message: string; went?: boolean }> | null = null; // (a new chat's first message, on its way)
  startedAt = 0; // (it started: its transcript may not be there for a moment)
  // (started here, and no check has listed it yet, for a minute at most: Starting…, and not told as open meanwhile, or it
  // would be a Not running row while it runs; told once its row is there)
  private rowAwaited = false;
  private startedNote = ""; // (it started, or may have, but its chat wasn't found: pane.py --start's "started", "maybe")
  // Bookmarks: written one at a time, in click order (the last write on its way)
  private bookmarkChain: Promise<unknown> = Promise.resolve();
  // Its agent panel's subagent, read while the panel shows (agentRead.ts); one to open once its page is ready
  private agentRead: AgentRead | null = null;
  private readonly original: boolean; // (openOriginal's: not followed to the copy it goes on under)
  private agentToShow = "";
  private keyToShow = ""; // (the message openOriginal goes to, once its page is ready)
  private findToShow: ChatFind | null = null; // (the words Find a Chat found, for its find bar once its page is ready)
  private finder: ChatFinder | null = null; // (its find bar's search of what its page doesn't show: chatFind.ts)
  // (its window's settings and environment)
  private readonly settings: Settings;
  private readonly env: Readonly<NodeJS.ProcessEnv>;

  // tile: in a tile of the app's chat area (its page says so: ChatPage.tile), not its window; where "tab": in a tab of its
  // own, whatever the place for chats is (VS Code's Open In ▸ Editor Tab), "sideBar": in Talpy Chat's view in the side bar
  // (Open In ▸ Side Bar); full: its tile, made now, in place of the one you were in last (ChatPage.full), else beside the
  // others
  constructor(
    private owner: ChatPanes,
    chat: ChatRef,
    tab: "chat" | "review",
    private fresh: Fresh | null = null,
    readonly tile = false,
    where?: ChatWhere,
    full = false,
    dropped?: string,
  ) {
    this.chat = chat;
    this.host = chat.host ?? "";
    this.chatId = chat.chatId || chat.sessionId;
    this.original = !!chat.original;
    const { host: services } = owner.ext;
    this.settings = settingsOf(services);
    this.env = services.environment.variables;
    // (its page: the settings it follows, the side questions panel's pick and whether it was open, kept;
    // fresh: a new chat's, which has none)
    const page: ChatPage = { tab, local: !this.host, scale: chatTextScale(services), split: sideBySide(services), font: this.settings.chatFont(),
                             suggest: suggests(services), side: owner.sidePrefs(), ...(owner.askHeight() ? { askHeight: owner.askHeight() } : {}), fresh: !!this.fresh, ...(tile ? { tile: true } : {}), ...(tile && full ? { full: true } : {}),
                             ...(readableColumn(services) ? { column: true } : {}),
                             ...(this.settings.talpyLevel() === "still" ? { still: true } : {}),
                             ...(this.settings.clock() === "12h" ? { hour12: true } : {}),
                             ...(this.agentChat ? { agent: this.agentOf(this.row().session) } : {}) };
    // (Talpy Chat's view in the side bar, where that's its place: chatPlace; else, or asked, a tab of its own)
    this.surface = owner.ext.surfaces.open(this.placeKey, chat.name || this.chatId.slice(0, 8), page, where, dropped);
    this.shown = this.surface.visible;
    this.read = owner.readFor(this);
    // (another agent's: what waits for its turn's end, as it changes: its line, and what's handed back to the box)
    const driver = isAgentChat(chat) ? owner.driverOf(chat) : undefined;
    if (driver) this.disposables.push(driver.onQueue(chat, () => void this.pushChat()));
    this.disposables.push(
      this.surface.onDidReceive((m: unknown) =>
        void this.receive(m).catch((e) => services.log.warn(`Talpy Chat's request failed: ${e instanceof Error ? e.message : String(e)}`))),
      // shown again: the conversation at once if nobody saw the chat meanwhile (its other pane, seen, read it for both);
      // focus moving between editors changes nothing
      this.surface.onDidChangeView(() => {
        if (this.disposed) return;
        this.owner.openChanged(); // (moved out of the side bar's view, or into it: openChanged)
        if (this.surface.visible === this.shown) return;
        this.shown = this.surface.visible;
        if (this.host) this.owner.watchesChanged();   // (an SSH host's chat shown: its host watched, or not)
        this.post({ type: "visible", visible: this.shown });
        this.read.viewChanged(this);
        this.agentRead?.viewChanged(this.shown);   // (its agent panel's subagent: read while it's seen, never else)
        this.reviewAhead();
      }),
      this.surface.onDidDispose(() => this.dispose()),
      owner.ext.dash.onState(() => void this.pushChat()),
      // an SSH host's or a container's watcher: its chat changed there (a request, its state): a check of the
      // host (at most every 2 s) and the conversation now; its transcript written (wrote): the conversation
      // now, no check; a new chat starting there: the check
      ...(owner.ext.dash.onHostChanged ? [owner.ext.dash.onHostChanged((e) => {
        if (this.disposed || !this.host || e.host !== this.host) return;
        const mine = e.changed.includes(this.chatId) || (!!this.chat.sessionId && e.changed.includes(this.chat.sessionId));
        if ((mine || this.starting) && !e.requests) this.owner.ext.dash.pollHostSoon(this.host);
        if (mine && this.surface.visible) void this.load();
        else if ((e.wrote ?? []).includes(this.chatId) && this.surface.visible && !this.fresh) this.read.loadWritten();
        if (mine || (e.wrote ?? []).includes(this.chatId)) this.agentRead?.poke();   // (its agent panel's: a look now)
      })] : []),
      // live mode: the chat did a step: what it does now, and the conversation at once
      owner.ext.dash.onLive((e) => {
        if (this.host || !this.chat.sessionId || !e.changed.includes(this.chat.sessionId)) return;
        void this.pushChat();
        if (!this.disposed && this.surface.visible) void this.load();
      }),
      services.settings.onDidChange((keys) => {
        if (keys.includes("chatTextScale")) this.post({ type: "textSize", scale: chatTextScale(services) });
        if (keys.includes("chatFont")) this.post({ type: "font", family: this.settings.chatFont() });
        if (keys.includes("diffSideBySide")) this.post({ type: "diffLayout", split: sideBySide(services) });
        if (keys.includes("chatWidth")) this.post({ type: "chatWidth", column: readableColumn(services) });
        if (keys.includes("talpyLevel") || keys.includes("playfulTalpy")) this.post({ type: "still", on: this.settings.talpyLevel() === "still" });
        if (keys.includes("clock")) this.post({ type: "clock", hour12: this.settings.clock() === "12h" });
        if (keys.includes("suggestReplies")) {
          this.post({ type: "suggest", on: suggests(services) });
          // (read again, with or without how its turn ended)
          if (this.fresh) void this.load();
          else void this.read.readWhole();
        }
        if (this.fresh && (keys.includes("newChatModel") || keys.includes("newChatEffort") || keys.includes("newChatMode")))
          void this.pushChat();   // (its ⚙ line)
        if (keys.includes("starredModels") && (this.fresh || this.agentChat)) void this.pushChat();
      }),
      // (the terminal's font and the editor's, which talpyDen.chatFont picks from)
      services.settings.watchOther(CHAT_FONT_KEYS)(() => this.post({ type: "font", family: this.settings.chatFont() })),
    );
  }

  // run once its surface is shown (now, if it is), unless it closes first
  onceShown(run: () => void): void {
    if (this.disposed) return;
    if (this.surface.visible) return run();
    const watch = this.surface.onDidChangeView(() => {
      if (this.disposed || !this.surface.visible) return;
      watch.dispose();
      run();
    });
    this.disposables.push(watch);
  }

  // Moved to its host's other place (VS Code: a tab of its own, or Talpy Chat's view in the side bar): its surface's, which
  // loads its page there again (its "ready" then: pageAgain); a host with no other place brings it up
  moveTo(where: "tab" | "sideBar", dropped?: string): void {
    if (this.disposed) return;
    if (this.surface.moveTo) this.surface.moveTo(where, dropped);
    else this.reveal("chat");
  }

  // (its chat's new key, for the host: ChatPanes.moved)
  rekeyed(key: string): void {
    this.surface.rekeyed?.(key);
  }

  reveal(tab: "chat" | "review"): void {
    if (this.disposed) return;
    this.surface.reveal();
    // (on tab:review the page shows its Review tab and asks for the review, once)
    this.post({ type: "result", kind: "tab:" + tab, ok: true, message: "" });
    if (tab === "chat") this.focusReply();
  }

  // The cursor in its reply box: it's opened, or brought up again, to write in (a click on its row, a
  // notification, another program's request); its Review tab keeps its own. While it asks you something, out of
  // the box (typing and Enter there would answer it: a No with your words, your words as the answer): you click
  // the box or an answer. Before its page is ready: once it is.
  private wantsFocus = false;
  focusReply(): void {
    if (this.disposed) return;
    if (!this.ready) {
      this.wantsFocus = true;
      return;
    }
    const { session } = this.row();
    this.post({ type: "focusReply", asking: session?.state === "waiting" && !!session.permission });
  }

  // In front, with the focus (its keys go to it)
  get active(): boolean {
    return !this.disposed && this.surface.active;
  }
  key(key: string): void {
    if (this.ready) this.post({ type: "key", key });
  }

  // It's on screen with the chat id (petKeyOf) names
  shows(id: string): boolean {
    return !this.disposed && this.surface.visible && petKeyOf(this.chat, this.host || undefined) === id;
  }

  draft(text: string): void {
    if (this.ready) this.post({ type: "result", kind: "draft", ok: true, message: text, ask: true });
    else this.pendingDraft = text;
  }

  // Your words back in its box, before what's typed there, with why (message: "" none; maybe: they may have gone); before
  // its page is ready, the box gets them once it is
  putBack(text: string, message: string, maybe = false): void {
    if (this.disposed) return;
    const back = { text, message, ...(maybe && { maybe }) };
    if (this.ready) this.post({ type: "putBack", ...back });
    else this.pendingBack.push(back);
  }
  private pendingBack: { text: string; message: string; maybe?: boolean }[] = [];

  // Its agent panel opened on that subagent (Open Its Chat on the dashboard, a card): its page opens it, and asks for it
  showAgent(agentId: string): void {
    if (this.disposed || this.fresh) return;
    if (this.ready) this.post({ type: "agentShow", agentId });
    else this.agentToShow = agentId;
  }

  // To a message of it, read back to if it's further back than what's shown (openOriginal)
  goTo(key: string): void {
    if (this.disposed || this.fresh) return;
    if (this.ready) this.post({ type: "goTo", key });
    else this.keyToShow = key;
  }

  // Its find bar open on the words Find a Chat found it by, at the match (openAt): its page does it
  findWords(find: ChatFind): void {
    if (this.disposed || this.fresh) return;
    if (this.ready) this.post({ type: "findWords", ...find });
    else this.findToShow = find;
  }

  // The panel's subagent, read while the panel shows (the page asked: it opened, or showed it again)
  private openAgentRead(agentId: string): void {
    const was = this.agentRead;
    if (was && was.agentId === agentId && was.chatId === this.chatId) {
      if (was.last) this.post({ type: "agent", answer: was.last });
      was.viewChanged(this.surface.visible);
      return;
    }
    was?.dispose();
    const read = new AgentRead(this.host, this.chatId, agentId, {
      backend: this.owner.ext.backend, configDirArgs: () => this.settings.configDirArgs(), profileDir: this.chat.profileDir,
      show: (answer) => {
        if (this.agentRead === read) this.post({ type: "agent", answer });
      },
    });
    this.agentRead = read;
    this.agentListed(this.row().session);   // (one that ended: read once)
    read.viewChanged(this.surface.visible);
  }

  // Its agent panel's subagent as the dashboard lists it now (opened, and at each state): not at work, or its chat's
  // session gone, read a last time and no more; at work again, read on; one its listed chat doesn't list (a workflow's
  // past the newest 40), as it was
  private agentListed(session: Session | undefined): void {
    const agent = this.agentRead && session ? agentOf(session, this.agentRead.agentId) : null;
    if (!session || agent) this.agentRead?.listed(agent?.status === "running");
  }

  // The agent panel's box: your words for a subagent of this chat that runs now, which the main chat is asked to pass on
  // (agentRelayText), sent as your message to it is (send: its route, one at a time), for when its turn ends while it
  // asks you something (agentRelayWaits: never the answer to what it asks; how "later": they wait, behind what waits
  // there already). One that ended isn't offered: a message would start it again
  private async relay(agentId: string, words: string): Promise<SendResult & { how?: string }> {
    const text = words.trim();
    if (!text) return { ok: false, message: "Write your message first" };
    const state = this.owner.ext.dash.state();
    const { session } = this.row(state);
    const listed = session ? agentOf(session, agentId) : null;
    const read = this.agentRead?.agentId === agentId ? this.agentRead.last?.agent : undefined;
    const status = listed?.status ?? read?.status;
    if (!session || status !== "running") return { ok: false, message: AGENT_NOT_RUNNING };
    const waits = agentRelayWaits(session);
    const r = await this.owner.send(this.chat, agentRelayText(listed?.description || read?.description || listed?.type || read?.type || "",
                                                              agentId, text), "enter", waits);
    await this.read.sent(!!this.host && !!r.went);
    return waits && r.ok ? { ...r, how: "later" } : r;
  }

  // The prompt's box as tall as you made it in another chat (ChatPanes.keepAskHeight)
  askHeight(height: number): void {
    if (this.ready) this.post({ type: "askHeight", height });
  }

  // An answer to what the chat asks, on its way or gone (ChatPanes.answer): shown at once
  answering(m: Extract<PaneHostMessage, { type: "answering" | "answered" }>): void {
    if (this.ready) this.post(m);
  }

  // (nothing once the tab is closed: a VS Code panel's webview, title and visible throw then)
  private post(m: PaneHostMessage): void {
    if (this.disposed) return;
    this.surface.post(m);
  }

  // Its page loaded again, the pane the same (VS Code moves a tab into another window by loading its page anew; Open in
  // Editor Tab and Move to Side Bar load it in the other place): a message the old page held a moment goes once its moment
  // is up, as when a tab closes (its undo went with that page); a PDF it was given isn't read on; the new page is told
  // how it shows and the settings it follows as they are now (it starts as the chat's first page did); in sight, its box
  // gets the cursor (focusReply's rule: not while the chat asks you something). The rest comes as for any ready page: the
  // chat, its last conversation (its read's, not read again: chatRead.ts placeReady)
  private pageAgain(): void {
    this.pdfs.clear();   // (what the page before asked for)
    for (const h of this.held.values()) this.owner.sendHeld(this.chat, h.text, h.how, h.until);
    this.held.clear();
    const { host: services } = this.owner.ext;
    this.post({ type: "visible", visible: this.surface.visible });
    this.post({ type: "textSize", scale: chatTextScale(services) });
    this.post({ type: "font", family: this.settings.chatFont() });
    this.post({ type: "diffLayout", split: sideBySide(services) });
    this.post({ type: "chatWidth", column: readableColumn(services) });
    this.post({ type: "still", on: this.settings.talpyLevel() === "still" });
    this.post({ type: "clock", hour12: this.settings.clock() === "12h" });
    this.post({ type: "suggest", on: suggests(services) });
    this.post({ type: "askHeight", height: this.owner.askHeight() ?? 0 });
    if (this.surface.visible) this.wantsFocus = true;
  }

  // The chat as the tab shows it, from the extension's state now
  private async pushChat(): Promise<void> {
    if (this.disposed) return;
    const state = this.owner.ext.dash.state();
    const { session, recent, movedTo } = this.row(state);
    if (session) this.chat = chatRefOf(session, this.host || undefined);
    else if (recent) this.chat = recentRef(recent, this.host || undefined);
    if (movedTo) this.follow(movedTo);
    this.agentListed(session);
    if (this.rowAwaited && (session || recent || Date.now() - this.startedAt > ROW_AWAITED_MS)) {
      this.rowAwaited = false;
      this.owner.openChanged();
    }
    this.terminalHere = session ? await this.owner.routeHere(session, this.host) : false;
    if (this.disposed) return; // (closed meanwhile)
    const item = session ?? (recent ? { ...recent, chatId: recent.sessionId, state: "done" as const } : undefined);
    const driver = this.agentChat ? this.owner.driverOf(this.chat) : undefined;
    const waiting = driver ? [] : queuedReplies(state.status, this.chatId, this.host || undefined);
    const queued = waiting[0];
    // (a new chat: till it's listed, "Starting…" once your first message went)
    const starting = !!this.starting || this.rowAwaited;
    const agent = this.agentChat ? this.agentOf(session) : null;
    const chat: PaneChat = {
      host: this.host,
      chatId: this.chatId,
      sessionId: session?.sessionId ?? this.chat.sessionId,
      profileDir: session?.profileDir ?? recent?.profileDir ?? this.chat.profileDir,
      name: session?.name ?? recent?.name ?? this.chat.name,
      cwd: session?.cwd ?? recent?.cwd ?? this.chat.cwd ?? "",
      state: session?.state ?? "done",
      ...(session?.held ? { shown: shownState(session) } : {}),
      reason: session?.reason ?? "",
      // (one no Claude runs: Not running, and how long since it was last active, as its row says it, muted as its row)
      stateText: session ? stateText(session, state.now) : starting ? "starting" : this.fresh ? "new" : NOT_RUNNING,
      ...(!session && !starting && !this.fresh ? { notRunning: true } : {}),
      stateShort: session ? stateText({ ...session, since: null }, state.now) : "",
      ago: !session && recent ? duration(state.now - recent.lastActive) : "",
      route: this.terminalHere ? "vscodeTerminal" : (session?.reply ?? "background"),
      busy: session?.state === "working" || session?.state === "waiting",
      atWork: session?.state === "working" && session.reason !== "background shell",
      turnOver: !!session?.turnOver,
      bgStop: !!session?.bgStop,
      remoteControl: remoteControlPage(session?.remoteControl),
      remoteSwitch: !!session?.remoteSwitch && !!session.pid,
      remoteCan: remoteSwitchCan(session),
      // (its host's watcher fails: what it asks shows at the host's next check)
      watchTrouble: this.host ? (this.owner.ext.dash.hostWatchTrouble?.(this.host) ?? "") : "",
      activity: session ? doingText(session, this.host ? null : liveOf(session, state.live)) : "",
      permission: session?.state === "waiting" ? (session.permission ?? null) : null,
      changes: (session?.changes ?? recent?.changes)?.count ?? 0,
      reviewPending: item ? reviewPending(item, state.status, this.host || undefined) : false,
      reviewed: item ? reviewSeen(item, state.status, this.host || undefined) : true,
      review: session?.review ?? recent?.review ?? null,
      queued: driver ? acpPanes().agentQueued(driver.queued(this.chat), this.chatKey)
        : queued ? { id: queued.id, prompt: waiting.length > 1 ? `${oneLine(queued.prompt)} (and ${waiting.length - 1} more)` : queued.prompt, error: queued.error,
                     refused: queued.refused ?? "", retryAt: queuedRetryAt(queued, Date.now()), back: true, ...(waiting.length > 1 ? { count: waiting.length } : {}) } : null,
      canMove: !!session && this.owner.ext.actions.canMoveToClaudeCode(this.chat),
      where: starting ? "background" : this.fresh ? "new" : chatWhere(session, this.terminalHere),
      terminalApp: session?.terminalApp ?? "",
      attached: session?.kind === "bg" ? (session.attached ?? null) : null,
      profile: session?.profile ?? recent?.profile ?? "",
      account: this.accountOf(state),
      // (one that isn't running is shared all the same)
      shared: session ? session.shared ?? null : recent?.shared ? { profiles: recent.sharedOn ?? [], openIn: null } : null,
      ...((session ?? recent)?.apart ? { apart: (session ?? recent)!.apart } : {}),
      ...(session?.alsoOn ? { alsoOn: session.alsoOn } : {}),
      mode: session?.peek?.mode ?? "",
      modeSwitch: modeSwitch(session),
      plan: session?.plan ? { title: session.plan.title } : null,
      agents: session?.agents ?? null,
      workflows: session?.workflows ?? null,
      tasks: session?.tasks && session.tasks.total > 0 ? session.tasks : null,
      fresh: this.fresh ? { account: this.fresh.account, folder: this.fresh.short, plan: this.fresh.plan?.title ?? "",
                            ...(this.fresh.options ?? { model: this.settings.newChatModel(), effort: this.settings.newChatEffort(), mode: this.settings.newChatMode() }) } : null,
      starting,
      menu: this.menuOf(state, session, recent),
      // (another agent's: which, its name and icon, for the page to say and draw)
      ...(agent ? { ...agent, ...this.usageOf(agent.agent, state) } : {}),
      ...(this.agentChat || this.fresh ? { models: this.models() } : {}),
    };
    this.surface.title = chat.name || this.chatId.slice(0, 8);
    if (this.ready) this.post({ type: "chat", chat });
    // (what was queued and won't go: back in the box, once its page can take it)
    if (driver && this.ready) {
      const back = driver.handedBack(this.chat);
      if (back.length) this.putBack(back.join("\n"), HANDED_BACK(back.length));
    }
    this.reviewAhead();
    // (its turn beginning or ending reads the conversation: its read's, once for its panes)
  }

  // Whose the chat is and which account it goes on with, as its row says it ("Claude (work)"): "" with only one agent or
  // account in all, and another agent's (its page says whose it is by its agent)
  private accountOf(state: ViewState): string {
    if (isAcp(this.chat.profileDir as AgentId)) return "";
    const group = paneGroup(state, this.host, this.chatId, this.chat.profileDir, !this.original);
    return group ? rowTag(group, agentChoices([...(state.status?.groups ?? []), ...state.hosts.flatMap((h) => h.result?.groups ?? [])])) : "";
  }

  // What the ⋯ in its header offers: its row's menu (the account that lists it; one no list has, the Not running row the
  // dashboard makes of it while it's open: openRows), else bare (a chat of no account shown); a new chat's has nothing yet
  private menuOf(state: ViewState, session: Session | undefined, recent: RecentChat | undefined): PaneChat["menu"] {
    if (this.fresh) return { ...bareMenuFacts(this.chat, state), fresh: true };
    const group = session || recent ? paneGroup(state, this.host, this.chatId, this.chat.profileDir, !this.original) : undefined;
    if (group && session) return chatMenuFacts({ session }, group, this.host || undefined, state);
    if (group && recent) return chatMenuFacts({ recent }, group, this.host || undefined, state);
    const open = this.openChat;
    const row = open && openRowOf(open, machineStatus(state, this.host)?.groups ?? [], this.host || undefined);
    if (row) return chatMenuFacts({ session: row.session }, this.host ? { ...row.group, host: this.host } : row.group, this.host || undefined, state);
    return bareMenuFacts(this.chat, state);
  }

  // Claude moved the chat to the background under a new id (its terminal
  // closed): the same conversation goes on there, so the tab goes on with it,
  // its new transcript read now (a read for the id it had is left out)
  private follow(to: string): void {
    this.owner.moved(this, paneKeyOf(this.host, this.chat.profileDir, this.chatId), paneKeyOf(this.host, this.chat.profileDir, to));
    this.chatId = to;
    if ((this.chat.chatId || this.chat.sessionId) !== to) this.chat = { ...this.chat, chatId: to, sessionId: to }; // (its row may come a check later)
    if (this.host) this.owner.watchesChanged();   // (its host's watcher watches the new id)
    else this.owner.openChanged();
    this.rejoin();
    void this.load();
  }

  // The chat opened again from another account's row: Claude has it open on two (its question is asked on one), or its
  // copies came apart. It's that row's from now on
  turnTo(chat: ChatRef): void {
    if (this.fresh || this.disposed || isAgentChat(chat) || !chat.profileDir || chat.profileDir === this.chat.profileDir) return;
    this.chat = { ...chat, chatId: this.chatId };
    void this.pushChat();
    void this.load();
  }

  // A message woke the chat in the background as a copy (Claude's new chat, with the conversation so far): the tab goes
  // on with that one, as with a chat Claude moved
  goOnWith(copy: string): void {
    if (copy !== this.chatId && !this.disposed) this.follow(copy);
  }

  // (its chat's id now: Claude may move it to a new one, a new chat gets one as it starts)
  get chatIdNow(): string {
    return this.chatId;
  }

  // (its row's key: another agent's chat is read by it from the agents' host)
  get chatKey(): string {
    return this.chat.key;
  }

  // Its surface's key, as the page and the app know a chat's window or tile, its place and state and draft: "<host>|<chat
  // id>", another agent's "<host>|<profile>|<chat id>" (placeKeyOf; shared/area.ts tileKey)
  get placeKey(): string {
    return placeKeyOf(this.host, this.chat.profileDir, this.chatId);
  }

  // (another coding agent's chat: no pane.py, no Claude backups or host watcher for it; its driver drives it)
  private get agentChat(): boolean {
    return isAgentChat(this.chat);
  }

  // Another agent's chat: its agent, name and icon, as its row says them (else the registry's)
  private agentOf(session: Session | undefined): PageAgent {
    const info = agentInfo((session?.agent ?? this.chat.profileDir) as AgentId);
    return { agent: info.id, agentName: session?.agentName ?? info.name, agentIcon: session?.agentIcon ?? info.icon };
  }
  private usageOf(agent: PageAgent["agent"], state: ViewState): Pick<PaneChat, "usage"> {
    const usage = agentUsageOf(((this.host ? state.hosts.find((h) => h.name === this.host)?.result : state.status)?.groups ?? []).find((g) => g.agent === agent));
    return usage ? { usage } : {};
  }

  // The name its agent's settings go by, and a model of it a chat was set to: it's among those used last
  private get agentKey(): string {
    return this.agentChat ? agentKeyOf(this.chat.profileDir as AgentId) : CLAUDE_CODE.id;
  }
  private async usedModel(model: string): Promise<void> {
    await noteModel(this.owner.ext.host, this.agentKey, this.agentChat ? acpOptions().plainModel(this.chat.profileDir as AcpAgentId, model) : model);
    void this.pushChat();
  }
  // Its agent's starred models and those used last, by the names its chats have for them (a model server's: with its
  // provider's before it)
  private models(): NonNullable<PaneChat["models"]> {
    const named = (models: string[]) => (this.agentChat ? models.map((m) => acpOptions().modelValue(this.chat.profileDir as AcpAgentId, m)) : models);
    return { starred: named(this.settings.starredModels(this.agentKey)), recent: named(modelsUsed(this.owner.ext.host, this.agentKey)) };
  }

  // Its chat's row now: of its own agent (a claude-acp chat has the id of the Claude chat it is: findPaneRow)
  private row(state: ViewState = this.owner.ext.dash.state()): ReturnType<typeof findPaneRow> {
    return findPaneRow(state, this.host, this.chatId, !this.original, this.chat.profileDir);
  }

  // What the dashboard lists of it while it's open (ViewState.open): its chat now, as it knows it; none for a new chat
  // that hasn't started (nothing to list yet), nor for one that started here till a check lists its row
  get openChat(): OpenChat | null {
    if (this.fresh || this.disposed || this.rowAwaited) return null;
    const cwd = this.chat.cwd ?? "";
    // (a host's command reopens the chat it opened with: not one it moved on from)
    const reopens = this.host && this.chat.openCommand && (this.chat.chatId || this.chat.sessionId) === this.chatId ? this.chat.openCommand : null;
    return { host: this.host, chatId: this.chatId, key: `${this.chat.profileDir}/${this.chatId}/open`, name: this.chat.name, cwd,
             cwdShort: this.host ? cwd : tildeFolder(cwd, os.homedir()), profileDir: this.chat.profileDir, ...(reopens ? { openCommand: reopens } : {}),
             ...(this.agentChat && !this.owner.agentHas(this.chat) ? { closed: true } : {}) };
  }

  // In the side bar's view (VS Code), which holds one chat: openChanged
  get inSideBar(): boolean {
    return !this.disposed && this.surface.inSideBar === true;
  }

  // Its chat's read made again (ChatPanes.agentOpen: another agent's chat whose session Talpy Den knows now)
  readAgain(): void {
    this.rejoin();
  }

  // Its chat's read: the one of its id now (moved to a new id, started), shared with its other pane's
  private rejoin(): void {
    const was = this.read;
    this.read = this.owner.readFor(this, was);
    if (this.read !== was) {   // (another chat's, or its own under a new id: what its search read was the one before's)
      this.finder?.stop();
      this.finder = null;
    }
  }

  // What the read reads for it (ReadPlace): its page's, for this place; a new chat has nothing to read till it starts
  get visible(): boolean {
    return !this.disposed && this.surface.visible;
  }
  get reading(): boolean {
    return this.ready && !this.fresh;
  }
  get profileDir(): string {
    return this.chat.profileDir;
  }
  // (your pictures, small: those in Talpy Den's folder of them, by the address its page can load; not an SSH host's, and
  // none that's an SVG: what you paste never is, and one can take all the time and memory there is to draw)
  show(answer: Record<string, any>): void {
    if (this.disposed || this.fresh) return;
    const items = answer.ok && Array.isArray(answer.items) && !this.host
      ? (answer.items as Record<string, any>[]).map((it) => (Array.isArray(it.pictures)
        ? { ...it, thumbs: it.pictures.filter((f: unknown): f is string => typeof f === "string" && inPictures(f, this.env) && !/\.svg$/i.test(f))
            .map((f: string) => ({ path: f, src: this.surface.resourceUri(f) })) } : it))
      : undefined;
    this.post({ type: "conversation", answer: (items ? { ...answer, items } : answer) as never });
  }
  away(away: unknown): void {
    this.post({ type: "away", away: away as never });
  }

  // The conversation now: its read's (once for its panes), or a new chat's, empty, ready for your first message
  private load(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.fresh) {
      this.post({ type: "conversation", answer: { ok: true, items: [], stamp: "", more: false } as never });
      return Promise.resolve();
    }
    return this.read.load();
  }

  // A new chat's first message: it starts in the background (pane.py --start: on its account, in
  // its folder, with the new-chat model, effort and mode, and the permission hook for it alone),
  // and the tab goes on with it under its id. One sent while that's on its way goes to it after.
  private async start(text: string): Promise<SendResult> {
    if (this.starting) {
      const first = await this.starting;
      if (!first.ok || this.fresh) return { ok: false, message: this.startedNote || "The chat didn't start: send it again once it has" };
      return this.owner.send(this.chat, text, "auto", false);
    }
    const f = this.fresh;
    if (!f) return this.owner.send(this.chat, text, "auto", false);
    // (another agent's chat starts from New Chat, never as pane.py --start, which starts Claude's)
    if (this.owner.driverOf(this.chat)) return { ok: false, message: START_HERE_CLAUDE_ONLY };
    // (never started again: that would be a second chat)
    if (this.startedNote) return { ok: false, message: this.startedNote };
    this.starting = (async () => {
      const go = async (): Promise<Record<string, any>> => {
        try {
          // (on an SSH host or in a container: started there, with Talpy Den's permission hook copied there;
          // this computer's extra Claude folders stay here. Your task on its stdin: Backend.pane's texts)
          return await this.owner.ext.backend.pane([
            "--start", f.profile, "--cwd", f.cwd,
            ...(f.options ? chatOptionArgsOf(f.options) : this.settings.chatOptionArgs()),
            ...(f.plan ? ["--plan", f.plan.slug, "--plan-profile", f.plan.profileDir] : []), ...(suggests(this.owner.ext.host) ? ["--suggest"] : []),
            ...(this.host ? ["--host", this.host] : this.settings.configDirArgs()),
          ], 180000, undefined, { "--text": text });
        } catch (e) {
          return { ok: false, message: e instanceof Error ? e.message : String(e) };
        }
      };
      let r = await go();
      if (!r.ok && !this.disposed && await this.owner.trustFirst(r, f.profile, this.host)) r = await go();   // (its folder trusted: started now)
      if (!r.ok && (typeof r.started === "string" || r.maybe === true)) {
        this.startedNote = typeof r.started === "string"
          ? `It started already${r.started ? ` (${r.started})` : ""}, but its chat wasn't found in time: open it from the list`
          : `It may have started ${this.host ? hostWhere(this.host) : "on this computer"}: look for it in the list (sending again here won't start another)`;
        this.owner.refresh(this.host);
      }
      if (this.disposed || !r.ok || typeof r.chat !== "string")
        return { ok: false, message: String(r.message || "It didn't start"), ...(this.startedNote ? { maybe: true } : {}) };
      const from = this.chatId;
      this.fresh = null;
      this.startedAt = Date.now();
      this.rowAwaited = true;
      this.owner.moved(this, paneKeyOf(this.host, this.chat.profileDir, from), paneKeyOf(this.host, this.chat.profileDir, r.chat));
      this.chatId = r.chat;
      this.chat = { ...this.chat, key: r.chat, chatId: r.chat, sessionId: r.chat, profileDir: typeof r.profileDir === "string" ? r.profileDir : this.chat.profileDir };
      this.owner.openChanged();   // (started: its new chat's place in the list is its row's, once a check lists it)
      this.rejoin();
      this.owner.refresh(this.host);
      if (r.hooked === false) return { ok: true, message: unhookedText(r.hookWhy), went: true, warn: true };
      return { ok: true, message: "", went: true };
    })();
    void this.pushChat();   // (Starting…)
    if (this.host) this.owner.watchesChanged();
    try {
      return await this.starting;
    } finally {
      this.starting = null;
      if (this.host) this.owner.watchesChanged();
      void this.pushChat();
      void this.load();
    }
  }

  // pane.py --made's words for a file of this chat: Claude's by its transcript; another agent's ("-") has none, and only
  // a file its conversation shows is ever asked for (shown, checked before)
  private madeArgs(file: string, ...more: string[]): string[] {
    const profile = !this.agentChat && this.chat.profileDir ? ["--profile", this.chat.profileDir] : [];
    return ["--made", this.agentChat ? "-" : this.chatId, "--path", file, ...more, ...profile, ...(this.host ? ["--host", this.host] : this.settings.configDirArgs())];
  }

  // A PDF of this chat for the frame that draws it, in the app: its bytes as they are, a part after the other (pane.py --made
  // --offset), till all of it is there, it's folded, its time is up or the chat's page is gone. What made.py holds to
  // (PDF_PART, PDF_SHOW_MAX, PDF_BRING_MAX, how a PDF begins) is looked at here too: from an SSH host or a container its
  // answers are that machine's
  private readonly pdfs = new Set<number>();
  private async sendPdf(id: number, file: string): Promise<void> {
    this.pdfs.add(id);
    const PART = 4 << 20, most = (this.host ? 20 : 50) << 20, until = Date.now() + (this.host ? 180_000 : 60_000);
    let at = 0, size = -1, stamp: unknown = "";
    const failed = (message: string, more = {}) => this.post({ type: "made", id, ok: false, message, ...more });
    while (this.pdfs.has(id) && !this.disposed) {
      const left = until - Date.now();
      const r = left > 0 ? await this.owner.ext.backend.pane(this.madeArgs(file, "--offset", String(at)), Math.min(left, this.host ? 60000 : 20000)) : null;
      if (!this.pdfs.has(id)) break;
      if (!r || Date.now() > until) {
        failed(this.host ? "It took too long to bring here" : "It took too long to read");
        break;
      }
      if (!r.ok) {
        failed(String(r.message ?? "It couldn't be read"), { ...(r.gone ? { gone: true } : {}), ...(r.big ? { big: true } : {}) });
        break;
      }
      const data = typeof r.data === "string" ? r.data : "", had = Buffer.byteLength(data, "base64");
      if (at && (r.size !== size || r.stamp !== stamp)) {
        failed("It was written again while it was read: unfold it again");
        break;
      }
      [size, stamp] = [typeof r.size === "number" ? r.size : 0, r.stamp];
      if (!had || size > most || had !== Math.min(PART, size - at) || (!at && !Buffer.from(data.slice(0, 8), "base64").toString("latin1").startsWith("%PDF-"))) {
        failed("It couldn't be read");
        break;
      }
      const more = at + had < size;
      this.post({ type: "made", id, ok: true, data, at, size, ...(more ? { more } : {}) });
      at += had;
      if (!more) break;
    }
    this.pdfs.delete(id);
  }

  // A made file as a file here, to open or save: this computer's own, as it is; a picture of an SSH host's chat, or one
  // Claude saw (a Read's step) that isn't here any more, as a copy kept here (pane.py --made --as-file, as Plasma's Talpy
  // Chat shows it: a picture of at most 8 MB, an SVG 2 MB; kept in Talpy Den's pictures folder, gone after 30 days), as is
  // a picture another agent sent as its bytes. Only one the conversation shows, as its page names it (asked: the step it says)
  private async madeHere(file: string, asked: unknown): Promise<{ file: string } | { message: string }> {
    const sent = typeof asked === "string" ? this.read.picture?.(asked) : null;
    if (sent) {
      const kept = await this.owner.ext.backend.saveImage(sent.mime, sent.data);
      return kept.path ? { file: kept.path } : { message: kept.message };
    }
    const shown = this.read.made;
    if (!shown.paths.has(file)) return { message: "it isn't a file this chat made" };
    const step = typeof asked === "string" && shown.steps.has(asked) ? asked : undefined;
    if (!this.host) {
      const there = step ? await openMadeFile(file, OPENED) : "";
      if (typeof there !== "string") await there.close();
      if (!step || typeof there !== "string") return { file };
    }
    if (!MADE_PICTURE.test(file) && !MADE_VIDEO.test(file)) return { message: `it's ${hostWhere(this.host)}` };
    const r = await this.owner.ext.backend.pane(this.madeArgs(file, ...(step ? ["--step", step] : []), "--as-file"), !this.host ? 20000 : MADE_VIDEO.test(file) ? VIDEO_BRING_MS : 60000);
    // (a copy pane.py made here, in one of its two folders: never a path an SSH host or a container may have put in)
    if (r.ok && typeof r.file === "string" && (inPictures(r.file, this.env) || inVideos(r.file, this.env))) return { file: r.file };
    if (r.ok) return { message: "it couldn't be read" };
    const why = String(r.message ?? "it couldn't be read");
    return { message: why.charAt(0).toLowerCase() + why.slice(1) };
  }

  // The folder its chat started in (its transcript's first: the one its row has follows Claude's own cd; another agent's:
  // the one Talpy Den started it in, never what the agent says). "": not known; null: an SSH host's or a container's chat,
  // whose folder isn't here
  private async startedIn(): Promise<string | null> {
    if (this.host) return null;
    if (this.fresh) return this.fresh.cwd;
    if (this.agentChat) return this.owner.ext.dash.agentChatOf("", this.chat.profileDir as AcpAgentId, this.chatIdNow)?.started ?? "";
    const r = await this.owner.ext.backend.pane(["--started", this.chatId, ...(this.chat.profileDir ? ["--profile", this.chat.profileDir] : [])]);
    return r.ok && typeof r.folder === "string" ? r.folder : "";
  }

  // Its review (pane.py --review: what it changed, against the files before it), to the page. The last one is kept with
  // what it compared as it was then (reviewStats: each file's size and time, a repository's last commit): while its chat
  // made no edit since and none of those changed, it's what the page gets, at once; else it's compared again. An SSH
  // host's (its files there): the one kept at once, while it's compared again. again (Compare Again, after an undo or
  // a commit): compared again in any case
  private reviewKept: { answer: Record<string, any>; editedAt: number | null; stats: string } | null = null;
  private reviewing: { editedAt: number | null; gen: number; run: Promise<Record<string, any>> } | null = null;
  private reviewGen = 0; // (one more at each again: a comparison begun before it isn't kept or given)
  private aheadTimer: NodeJS.Timeout | undefined;
  private aheadFor: number | null = null; // (the last edit compared ahead for: once for each, even if it failed)

  private async loadReview(again = false): Promise<void> {
    const own = this.read.review?.(); // (another agent's chat: its changes, from its read)
    if (own) return void this.post({ type: "review", answer: own.ok ? own : null, error: own.ok ? "" : String(own.message ?? "") });
    const kept = this.reviewKept;
    if (again) {
      this.reviewGen += 1;
      this.reviewKept = null;
    } else if (kept && kept.editedAt === this.editedAtNow()) {
      if (!this.host && (await this.reviewStats(kept.answer)).sig === kept.stats) {
        this.post({ type: "review", answer: kept.answer as never, error: "" });
        return;
      }
      if (this.host) this.post({ type: "review", answer: kept.answer as never, error: "" });
    }
    const gen = this.reviewGen;
    const r = await this.compare();
    if (gen === this.reviewGen) this.post({ type: "review", answer: r.ok ? (r as never) : null, error: r.ok ? "" : String(r.message ?? "") });
  }

  // One comparison at a time: asked again for the same edit while one is on its way, that one's answer
  private compare(): Promise<Record<string, any>> {
    const editedAt = this.editedAtNow(), gen = this.reviewGen, was = this.reviewing;
    if (was && was.editedAt === editedAt && was.gen === gen) return was.run;
    const run = (async () => {
      const started = Date.now();
      const r = await this.owner.ext.backend.pane([
        "--review", this.chatId, ...(this.chat.profileDir ? ["--profile", this.chat.profileDir] : []),
        ...(this.host ? ["--host", this.host] : this.settings.configDirArgs()),
      ], this.host ? 90000 : 60000);
      if (!r.ok || this.disposed || gen !== this.reviewGen) return r;
      // (kept unless one of its files changed while it was compared: then the next ask compares again)
      const now = this.host ? { sig: "", newest: 0 } : await this.reviewStats(r);
      if (Math.floor(now.newest) <= started && gen === this.reviewGen) this.reviewKept = { answer: r, editedAt, stats: now.sig };
      return r;
    })().finally(() => {
      if (this.reviewing?.run === run) this.reviewing = null;
    });
    this.reviewing = { editedAt, gen, run };
    return run;
  }

  // (its chat's last edit, as the dashboard's state says it: talpy_den.py's TestsCache)
  private editedAtNow(): number | null {
    const { session, recent } = this.row();
    return (session?.review ?? recent?.review)?.editedAt ?? null;
  }

  // What a review compared, as it is now: each file's size and time (pane.py's "compared", every file the chat changed,
  // and those it shows), and each repository's last commit (git's log of HEAD: a commit, a checkout; a file with no
  // backup is compared with git's last commit); newest: the latest time among them
  private async reviewStats(answer: Record<string, any>): Promise<{ sig: string; newest: number }> {
    const paths = new Set<string>();
    for (const f of Array.isArray(answer.compared) ? answer.compared : []) if (typeof f === "string") paths.add(f);
    for (const f of Array.isArray(answer.files) ? answer.files : []) if (typeof f?.path === "string") paths.add(f.path);
    for (const r of Array.isArray(answer.repos) ? answer.repos : []) if (typeof r === "string") paths.add(path.join(r, ".git", "logs", "HEAD"));
    let newest = 0;
    const each = await Promise.all([...paths].sort().map(async (p) => {
      const st = await fs.promises.stat(p).catch(() => null);
      if (st) newest = Math.max(newest, st.mtimeMs);
      return st ? `${st.size}:${st.mtimeMs}` : "-";
    }));
    return { sig: each.join("|"), newest };
  }

  // Its review compared ahead, so its Review tab shows it at once: this computer's chat (an SSH host's: each comparison
  // sends the script there), its page ready and on screen, not at work, that changed files since the review kept (its
  // last edit); once that has held REVIEW_AHEAD_MS, and given to its page as the tab would get it. Each change of its
  // state looks again: at work again, hidden, closed, it isn't
  private reviewAhead(): void {
    const { session, recent } = this.row();
    const editedAt = (session?.review ?? recent?.review)?.editedAt ?? null;
    const changes = (session?.changes ?? recent?.changes)?.count ?? 0;
    const due = !this.disposed && !this.host && !this.agentChat && !this.fresh && this.ready && this.surface.visible && changes > 0 && session?.state !== "working"
      && editedAt !== null && editedAt !== (this.reviewKept?.editedAt ?? null) && editedAt !== this.aheadFor && !this.reviewing;
    if (!due) {
      if (this.aheadTimer) clearTimeout(this.aheadTimer);
      this.aheadTimer = undefined;
      return;
    }
    if (this.aheadTimer) return;
    this.aheadTimer = setTimeout(() => {
      this.aheadTimer = undefined;
      if (this.disposed || !this.surface.visible) return;
      this.aheadFor = editedAt;
      void this.compare().then((r) => {
        if (r.ok && this.reviewKept?.answer === r) this.post({ type: "review", answer: r as never, error: "" });
      });
    }, REVIEW_AHEAD_MS);
  }

  private result(kind: string, r: SendResult & { how?: string }, id?: number): void {
    this.post({ type: "result", kind, ok: r.ok, message: r.message, ...(r.ask ? { ask: r.ask } : {}), ...(r.went ? { went: true } : {}),
                ...(r.warn ? { warn: true } : {}), ...(r.maybe ? { maybe: true } : {}), ...(r.tell ? { tell: true } : {}), ...(r.how ? { how: r.how } : {}), ...(typeof id === "number" ? { id } : {}) });
  }

  private async receive(raw: unknown): Promise<void> {
    if (!raw || typeof raw !== "object") return;
    // (a dialog the page drew for a host with none of its own: the host's to answer, never the chat's)
    if (isDialogPageMessage(raw)) return;
    const m = raw as PaneMessage;
    const { host: services, backend, actions } = this.owner.ext;
    const where = this.host ? ["--host", this.host] : this.settings.configDirArgs();
    const profile = this.chat.profileDir ? ["--profile", this.chat.profileDir] : [];
    // ("paste" and "closeChat" are its surface's own: the host's paste, its view's Close Chat, VS Code's chatPane.ts)
    switch (m.type) {
      case "focus":
        if (m.on === true) this.owner.gotKeyboard(this);
        return;
      case "ready":
        if (this.ready) this.pageAgain();
        this.ready = true;
        this.offered = false;
        await this.pushChat();
        // (its chat's answer, if its other pane has one; read, if nothing showed it: chatRead.ts)
        if (this.fresh) await this.load();
        else this.read.placeReady(this);
        if (this.wantsFocus) {
          this.wantsFocus = false;
          this.focusReply();
        }
        if (this.pendingDraft) {
          this.draft(this.pendingDraft);
          this.pendingDraft = "";
        }
        for (const b of this.pendingBack.splice(0)) this.post({ type: "putBack", ...b });
        this.agentRead?.dispose();   // (a page loaded again: its panel is closed, till it opens one)
        this.agentRead = null;
        if (this.keyToShow) {
          this.post({ type: "goTo", key: this.keyToShow });
          this.keyToShow = "";
        }
        if (this.agentToShow) {   // (Open Its Chat on the dashboard, before its page was ready)
          this.post({ type: "agentShow", agentId: this.agentToShow });
          this.agentToShow = "";
        }
        if (this.findToShow) {   // (a chat Find a Chat found, before its page was ready)
          this.post({ type: "findWords", ...this.findToShow });
          this.findToShow = null;
        }
        // (a new chat's task: its first message, shown as sent at once, as one you typed)
        if (this.fresh?.task) {
          this.post({ type: "startWith", text: this.fresh.task });
          this.fresh.task = "";
        } else if (this.fresh?.draft) {   // (in its box, for you to read and send)
          this.post({ type: "prefill", text: this.fresh.draft });
          this.fresh.draft = "";
        }
        break;
      case "chatOptions": {
        if (![m.model, m.effort, m.mode].every((v) => typeof v === "string")) break;
        const was = this.fresh?.options ?? this.settings.startsWith(CLAUDE_CODE.id);
        const now = { model: m.model, effort: m.effort, mode: m.mode };
        // (a chat the New Chat dialog gave its own, or one in a mode that's never kept: it starts with these)
        if (this.fresh && (this.fresh.options || asksNothing(now.mode))) {
          this.fresh.options = now;
          void this.pushChat();
        }
        await keepStarts(this.owner.ext.host, CLAUDE_CODE.id, was, now);
        break;
      }
      case "more":
        // Show Earlier: read further back (its chat's read, for this pane: chatRead.ts)
        if (this.fresh) await this.load();
        else await this.read.more(this);
        break;
      case "openOriginal":
        if (typeof m.chat !== "string" || !CHAT_ID.test(m.chat) || typeof m.key !== "string" || !canReach(m.key) || this.fresh || this.agentChat) break;
        this.owner.openOriginal({ ...(this.host ? { host: this.host } : {}), key: `${this.chat.profileDir}/${m.chat}/original`, sessionId: m.chat, chatId: m.chat,
                                  profileDir: this.chat.profileDir, name: `${this.chat.name} (original)`, kind: "chat", pid: null, ...(this.chat.cwd ? { cwd: this.chat.cwd } : {}) }, m.key);
        break;
      case "reach":
        // a bookmark further back than what's shown, or a find bar's match there (a note of Claude's between its steps
        // too): read back far enough to show it (pane.py --reach), where to go told to this pane alone
        if (typeof m.key !== "string" || !canReach(m.key) || this.fresh) break;
        await this.read.reach(this, m.key);
        break;
      case "later":
        // Show Later (the past view's): further toward the newest (chatRead.ts)
        if (!this.fresh) await this.read.later(this);
        break;
      case "findAll": {
        // the find bar's words in what the page doesn't show, found as the past view reads it (chatFind.ts); none:
        // the bar closed, what was read let go
        if (typeof m.id !== "number") break;
        const first = typeof m.first === "string" ? m.first : "", last = typeof m.last === "string" ? m.last : "";
        if (typeof m.query !== "string" || !m.query || this.fresh || (!first && !last)) {
          this.finder?.stop();
          if (typeof m.query === "string" && m.query) this.post({ type: "findAll", id: m.id, before: [], after: [], done: true });
          break;
        }
        const read = this.read;
        this.finder ??= new ChatFinder((key, above, below) => read === this.read ? read.sliceOf(key, above, below) : Promise.resolve({ ok: false }),
          (found) => !this.disposed && this.post({ type: "findAll", ...found }));
        this.finder.find(m.id, m.query, m.steps === true, first, last);
        break;
      }
      case "latest":
        // back at the newest (the tab's ↓ Latest, the past view's Back to Latest, or a key past the last message): it
        // wants it read as at first again
        if (!this.fresh) await this.read.latest(this);
        break;
      case "bookmark": {
        // kept by pane.py on this computer (a host's chat's too, as stars are), one write at a time
        // in click order; the answer is the chat's whole list, or why not (the page undoes it)
        if (typeof m.id !== "number" || typeof m.key !== "string" || this.fresh) break;
        if (this.agentChat) {
          this.post({ type: "bookmarks", id: m.id, chatId: this.chatId, ok: false, message: BOOKMARKS_CLAUDE_ONLY, bookmarks: [], bookmarksV: 0 });
          break;
        }
        const on = m.on === true;
        if (on ? !canBookmark({ kind: m.kind, key: m.key, at: null }) || typeof m.text !== "string" || typeof m.at !== "number"
               : !canBookmark({ kind: "you", key: m.key, at: null })) break;
        const chatId = this.chatId;
        const args = ["--bookmark", chatId, "--key", m.key,
                      ...(on ? ["--kind", m.kind, "--at", String(Number.isFinite(m.at) ? Math.max(0, Math.floor(m.at)) : 0)] : ["--off"]),
                      ...profile, ...where];
        // (the message's words on its stdin: Backend.pane's texts)
        const run = this.bookmarkChain.then(() => backend.pane(args, this.host ? 30000 : 15000, undefined, on ? { "--text": oneLine(m.text) } : undefined))
          .catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }) as Record<string, any>);
        this.bookmarkChain = run;
        const r = await run;
        this.post({ type: "bookmarks", id: m.id, chatId, ok: !!r.ok, message: String(r.message ?? (r.ok ? "" : "That didn't work")),
                    bookmarks: Array.isArray(r.bookmarks) ? r.bookmarks : [], bookmarksV: typeof r.bookmarksV === "number" ? r.bookmarksV : 0 });
        break;
      }
      case "sideAsk": {
        // a side question (Claude's /btw): answered by a copy of the chat Claude doesn't keep, with no tools,
        // nothing added to the chat (pane.py --side-question: it waits for the answer); several go at once,
        // none waits for another. Kept on this computer, a host's chat's too (asked there)
        if (typeof m.id !== "number" || typeof m.text !== "string" || this.fresh) break;
        if (this.agentChat) {
          this.post(sideAnswerOf("ask", m.id, this.chatId, { ok: false, message: SIDE_CLAUDE_ONLY }));
          break;
        }
        const pick = sidePickOf(m.pick ?? "");
        const text = m.text.trim();
        const chatId = this.chatId;
        if (pick === null || !text || text.length > TEXT_MAX) {
          this.post(sideAnswerOf("ask", m.id, chatId, { ok: false, message: !text ? "Write your question first" : pick === null ? "Not a model side questions can use" : "That question is too long" }));
          break;
        }
        // (Ask from Here, Explain This: about the part of the chat from that message's turn on)
        if (m.from !== undefined && !sideKeyOk(m.from)) {
          this.post(sideAnswerOf("ask", m.id, chatId, { ok: false, message: "Which message?" }));
          break;
        }
        // (on its stdin, any length, as a message is: out of the process list, Backend.pane's texts)
        let r: Record<string, unknown>;
        try {
          r = await backend.pane(["--side-question", chatId, ...(pick ? ["--model", pick] : []),
                                  ...(m.from !== undefined ? ["--from", m.from] : []), ...profile, ...where], this.host ? HOST_SIDE_TIMEOUT_MS : SIDE_TIMEOUT_MS,
                                 undefined, { "--text": text });
        } catch (e) {
          r = { ok: false, message: e instanceof Error ? e.message : String(e) };
        }
        this.post(sideAnswerOf("ask", m.id, chatId, r));
        break;
      }
      case "sideFold": {
        // folded to its question, or unfolded (a click on its ›): kept here with it, a host's chat's too, so
        // every window shows it so (pane.py --side-question --fold)
        if (typeof m.id !== "number" || typeof m.side !== "string" || !(m.side === "all" || /^[0-9a-f]{12}$/.test(m.side))
            || typeof m.on !== "boolean" || this.fresh) break;
        const chatId = this.chatId;
        if (this.agentChat) {
          this.post(sideAnswerOf("fold", m.id, chatId, { ok: false, message: SIDE_CLAUDE_ONLY }));
          break;
        }
        const r = await backend.pane(["--side-question", chatId, "--fold", m.side, ...(m.on ? [] : ["--off"]), ...where], this.host ? 30000 : 15000)
          .catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }) as Record<string, unknown>);
        this.post(sideAnswerOf("fold", m.id, chatId, r));
        break;
      }
      case "sideRemove": {
        // one of the chat's side questions removed, or all of them (kept here, a host's chat's too)
        if (typeof m.id !== "number" || typeof m.side !== "string" || !(m.side === "all" || /^[0-9a-f]{12}$/.test(m.side)) || this.fresh) break;
        const chatId = this.chatId;
        if (this.agentChat) {
          this.post(sideAnswerOf("remove", m.id, chatId, { ok: false, message: SIDE_CLAUDE_ONLY }));
          break;
        }
        const r = await backend.pane(["--side-question", chatId, "--remove", m.side, ...where], this.host ? 30000 : 15000)
          .catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }) as Record<string, unknown>);
        this.post(sideAnswerOf("remove", m.id, chatId, r));
        break;
      }
      case "sidePart": {
        // Ask from Here: where a part of the chat from that message's turn on starts and what it costs (pane.py
        // --side-question --part, read where the chat is: a host's there); one call per message picked
        if (typeof m.id !== "number" || !sideKeyOk(m.key) || this.fresh) break;
        const chatId = this.chatId;
        if (this.agentChat) {
          this.post(sidePartAnswerOf(m.id, chatId, { ok: false, message: SIDE_CLAUDE_ONLY }));
          break;
        }
        const r = await backend.pane(["--side-question", chatId, "--part", m.key, ...profile, ...where], this.host ? 30000 : 15000)
          .catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }) as Record<string, unknown>);
        this.post(sidePartAnswerOf(m.id, chatId, r));
        break;
      }
      case "sidePrefs":
        await this.owner.keepSidePrefs(typeof m.open === "boolean" ? m.open : undefined, sidePickOf(m.pick) ?? undefined,
          m.width === 0 ? 0 : sideWidthOf(m.width));
        break;
      case "askHeight":
        await this.owner.keepAskHeight(askHeightOf(m.height) ?? 0, this);
        break;
      case "hold":
        if (typeof m.id === "number" && typeof m.text === "string"
            && (m.how === "auto" || m.how === "background" || m.how === "enter" || m.how === "takeover"))
          this.held.set(m.id, { text: m.text, how: m.how, until: Date.now() + HOLD_MS });
        break;
      case "unhold":
        this.held.delete(m.id);
        break;
      case "send": {
        if (typeof m.id === "number") this.held.delete(m.id); // (it goes now: from the tab)
        if (typeof m.text !== "string" || !["auto", "background", "copy", "enter", "panel", "takeover"].includes(m.how)) break;
        // (a new chat's first message starts it; one sent meanwhile waits for that, then goes to it)
        const r = this.fresh || this.starting ? await this.start(m.text) : await this.owner.send(this.chat, m.text, m.how, m.afterTurn === true);
        // (another agent's that didn't go: its page puts it back in the box; one gone meanwhile can't, so its host keeps
        // it for the box: Stop and Quit as the send waited for the chat's open)
        if (!r.ok && this.disposed && this.agentChat) this.owner.driverOf(this.chat)?.keepBack(this.chat, m.text);
        this.result(m.afterTurn ? "later" : "send", r, typeof m.id === "number" ? m.id : undefined);
        // (the watcher has it already, as it's written; an SSH host's chat now, then every second for 10 s, till it shows)
        if (this.fresh) await this.load();
        else await this.read.sent(!!this.host && !!r.went);
        break;
      }
      case "unqueue": {
        // (every message that waits taken back, into the box, before what's typed there)
        const driver = this.owner.driverOf(this.chat);
        if (driver) {
          const taken = driver.unqueue(this.chat);
          if (taken.length) this.putBack(taken.join("\n"), "");
          break;
        }
        // (Claude's: in one go, so none slips out between them; one that went meanwhile doesn't come back)
        const waiting = queuedReplies(this.owner.ext.dash.state().status, this.chatId, this.host || undefined);
        if (!waiting.length || actions.demoOnly()) break;
        const r = await backend.action("jump.py", ["--unqueue", waiting.map((t) => t.id).join(","), ...this.settings.configDirArgs()]);
        if (r.text) this.putBack(r.text, "");
        if (!r.ok) this.owner.ext.dash.setActionError(`Couldn't cancel it: ${r.message}`);
        this.owner.refresh("");
        break;
      }
      case "answer":
        if (isDecision(m.decision))
          this.result("answer", await this.owner.answer(this.chat, m.decision, askShownOf(m.shown), typeof m.note === "string" ? m.note : "",
                                                        answersOf(m.answers) ?? undefined, true));
        break;
      case "review":
        await this.loadReview(m.again === true);
        break;
      case "diff":
        if (this.agentChat) this.result("diff", { ok: false, message: CLAUDE_REVIEW_ONLY });
        else if (typeof m.path === "string") await (this.host ? this.diffThere(this.host, m.path) : this.diff(m.path));
        break;
      case "undo": {
        if (this.agentChat) {
          this.result("undo", { ok: false, message: CLAUDE_REVIEW_ONLY });
          break;
        }
        if (typeof m.path !== "string") break;
        const r = m.path !== "*" ? await backend.pane(["--undo", this.chatId, "--file", m.path, ...profile, ...where])
          : await backend.pane(["--undo", this.chatId, ...profile, ...where], undefined, undefined, shownFiles(m.shown));
        this.result("undo", { ok: !!r.ok, message: String(r.message ?? "") });
        await this.loadReview(true);
        this.owner.refresh(this.host);
        break;
      }
      case "commit": {
        if (this.agentChat) {
          this.result("commit", { ok: false, message: CLAUDE_REVIEW_ONLY });
          break;
        }
        if (typeof m.message !== "string" || !m.message.trim()) break;
        const r = await backend.pane(["--commit", this.chatId, ...profile, ...where], 180000, undefined, { "--message": m.message, ...shownFiles(m.shown) });
        this.result("commit", { ok: !!r.ok, message: String(r.message ?? "") });
        await this.loadReview(true);
        break;
      }
      case "reviewed": {
        if (this.agentChat) {
          this.result("reviewed", { ok: false, message: CLAUDE_REVIEW_ONLY });
          break;
        }
        // (kept on this computer, for a host's chat too)
        const r = await backend.pane(["--reviewed", this.chatId, ...(m.on ? [] : ["--off"]), ...(this.host ? ["--host", this.host] : [])]);
        this.result("reviewed", { ok: !!r.ok, message: String(r.message ?? "") });
        this.owner.refresh(this.host);
        break;
      }
      case "openPlan": {
        if (this.agentChat) {
          this.result("openPlan", { ok: false, message: PLAN_CLAUDE_ONLY });
          break;
        }
        const { session } = this.row();
        if (session?.plan) void this.owner.ext.actions.openPlan({ ...session.plan, profileDir: this.chat.profileDir }, this.host || undefined, false);
        break;
      }
      case "openAgentRun":
        if (this.agentChat) this.result("openAgentRun", { ok: false, message: SUBAGENTS_CLAUDE_ONLY });
        else if (typeof m.agentId === "string" && AGENT_ID.test(m.agentId)) await actions.openAgentRun(this.chat, m.agentId);
        break;
      case "agentOpen":
        if (this.agentChat) this.result("agentOpen", { ok: false, message: SUBAGENTS_CLAUDE_ONLY });
        else if (typeof m.agentId === "string" && AGENT_ID.test(m.agentId) && !this.fresh) this.openAgentRead(m.agentId);
        break;
      case "agentClose":
        this.agentRead?.dispose();
        this.agentRead = null;
        break;
      case "agentRelay":
        if (this.agentChat) this.result("agentRelay", { ok: false, message: SUBAGENTS_CLAUDE_ONLY }, typeof m.id === "number" ? m.id : undefined);
        else if (typeof m.agentId === "string" && AGENT_ID.test(m.agentId) && typeof m.text === "string")   // (answered by its id: the page's for that agent)
          this.result("agentRelay", await this.relay(m.agentId, m.text), typeof m.id === "number" ? m.id : undefined);
        break;
      case "reopen": {
        // (another agent's chat its page says is closed: opened, its page told as it opens; why not, under its box)
        const r = this.agentChat && !this.fresh ? this.owner.reopenAgentChat(this.chat) : null;
        if (r) this.result("reopen", r);
        break;
      }
      case "openWindow":
        // (a background chat's: a terminal on it, claude attach, also where its window is this tab)
        if (!this.fresh) await actions.open(this.chat, true);
        break;
      case "handoff": {
        // (Continue in a New Chat: Claude's note, in a new chat's box in the same folder and account)
        if (this.fresh || typeof m.text !== "string" || !m.text.trim()) break;
        if (this.agentChat) {   // (its account's group starts Claude's chats: pane.py --start)
          this.result("handoff", { ok: false, message: HANDOFF_CLAUDE_ONLY });
          break;
        }
        const group = paneGroup(this.owner.ext.dash.state(), this.host, this.chatId, this.chat.profileDir);
        const cwd = this.chat.cwd ?? "";
        if (!group || !cwd) {
          this.result("handoff", { ok: false, message: "Couldn't tell which account and folder to start it in" });
          break;
        }
        this.owner.openNew(group, { path: cwd, short: cwd.replace(/^\/home\/[^/]+/, "~") }, "", undefined, m.text);
        break;
      }
      case "stop":
        if (!this.fresh) this.result("stop", await this.owner.interrupt(this.chat));
        break;
      case "stopAndSend": {
        // (only while the message the page showed still waits: gone as the turn ended meanwhile, it's the turn a stop would stop)
        const driver = this.fresh ? undefined : this.owner.driverOf(this.chat);
        if (driver && acpPanes().agentQueued(driver.queued(this.chat), this.chatKey)?.prompt === m.prompt) this.result("stop", await driver.stopAndSend(this.chat));
        break;
      }
      case "remoteControl": {
        if (this.agentChat) {
          this.result("remoteControl", { ok: false, message: REMOTE_CLAUDE_ONLY });
          break;
        }
        // (its row now: on or off, and whether Talpy Den can switch it)
        const { session } = this.row();
        if (!this.fresh && session) this.result("remoteControl", await actions.remoteControl(chatRefOf(session, this.host || undefined), m.on === true, false));
        break;
      }
      case "openRemoteControl": {
        if (this.agentChat) {
          this.result("openRemoteControl", { ok: false, message: REMOTE_CLAUDE_ONLY });
          break;
        }
        const { session } = this.row();
        if (session) await actions.openRemoteControl(chatRefOf(session, this.host || undefined));
        break;
      }
      case "moveToClaudeCode":
        if (this.agentChat) this.result("moveToClaudeCode", { ok: false, message: MOVE_CLAUDE_ONLY });
        else await actions.moveToClaudeCode(this.chat);
        break;
      case "chatAct": {
        // (an item of its header's menu: for this chat, as its row has it now; a new chat's menu has none). The page
        // told what came of it by the act's id (a switch that didn't take flips back), and why not under the box, in
        // this window (the action said it on the dashboard's line too, or in a message while that's out of sight)
        const id = typeof m.id === "number" && Number.isSafeInteger(m.id) ? m.id : undefined;
        let r = { ok: false, message: "" };
        if (!this.fresh && isChatAct(m.act)) {
          const { session, recent } = this.row();
          const chat = session ? chatRefOf(session, this.host || undefined) : recent ? recentRef(recent, this.host || undefined) : this.chat;
          // (its failure said under this pane's box, not in a message box too: paneAsked)
          const act = m.act;
          r = await paneAsked.run(true, () => runChatAct(this.owner.acts(), chat, act))
            .catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
          if (m.act.act === "star") this.owner.starred(chat.host);
        }
        if (id !== undefined) this.post({ type: "chatActDone", id, ok: r.ok });
        if (!r.ok && r.message) this.result("chatAct", { ok: false, message: r.message });
        break;
      }
      case "openPicture":
        // (a link there to something else opens nothing: openedHere)
        if (typeof m.path === "string" && !this.host && inPictures(m.path, this.env)) {
          const why = await openedHere(services, m.path);
          if (why) this.result("openMade", { ok: false, message: `Couldn't open it: ${why}` });
        }
        break;
      case "made": {
        // a made file unfolded: only one the conversation shows (madeOf), read by pane.py --made (which
        // checks a Claude transcript names it, and caps it); a picture as a data: URL, which the tab's CSP allows; a video by
        // the address of its file in Talpy Den's folder, which pane.py puts there (nothing elsewhere has one). A picture
        // another agent sent as its bytes: from memory
        if (typeof m.id !== "number" || typeof m.path !== "string") break;
        const sent = typeof m.step === "string" ? this.read.picture?.(m.step) : null;
        if (sent) {
          this.post({ type: "made", id: m.id, ok: true, src: `data:${sent.mime};base64,${sent.data}` });
          break;
        }
        const shown = this.read.made;
        const step = typeof m.step === "string" && shown.steps.has(m.step) ? m.step : undefined;
        if (!shown.paths.has(m.path) || (m.step !== undefined && !step)) {
          this.post({ type: "made", id: m.id, ok: false, message: "Not a file this chat made" });
          break;
        }
        if (MADE_PDF.test(m.path)) {
          // (only the app draws it: VS Code opens it, and its page is given none of it, whatever it asks)
          if (services.environment.client === "app") await this.sendPdf(m.id, m.path);
          else this.post({ type: "made", id: m.id, ok: false, message: "It can't be shown here" });
          break;
        }
        const video = MADE_VIDEO.test(m.path);
        const r = await backend.pane(this.madeArgs(m.path, ...(step ? ["--step", step] : []), ...(video ? ["--as-file"] : [])), video ? VIDEO_BRING_MS : this.host ? 60000 : 20000);
        if (video && r.ok) {
          const there = typeof r.file === "string" && inVideos(r.file, this.env);
          this.post(there ? { type: "made", id: m.id, ok: true, src: this.surface.resourceUri(path.resolve(r.file)), ...(r.sound ? { sound: true } : {}) }
            : { type: "made", id: m.id, ok: false, message: "It couldn't be read" });
          break;
        }
        const src = r.ok && typeof r.data === "string" && typeof r.mime === "string" && /^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(r.mime)
          ? `data:${r.mime};base64,${r.data}` : undefined;
        this.post(r.ok ? { type: "made", id: m.id, ok: true, ...(src ? { src } : {}), ...(typeof r.text === "string" ? { text: r.text, cut: !!r.cut } : {}) }
          : { type: "made", id: m.id, ok: false, message: String(r.message ?? "It couldn't be read"), ...(r.gone ? { gone: true } : {}), ...(r.big ? { big: true } : {}) });
        break;
      }
      case "madeOff":
        this.pdfs.delete(m.id);
        break;
      case "openMade": {
        // this computer's: a picture in VS Code's image viewer (the app: the system's), a plan in its editor, a page in
        // your browser, a video or a PDF in its app; an SSH host's picture or video, or a picture Claude saw that isn't
        // here any more, from its copy here (madeHere). Not opened: why not, said under the box
        if (typeof m.path !== "string") break;
        const here = await this.madeHere(m.path, m.step);
        const why = "message" in here ? here.message : await openedHere(services, here.file);
        if (why) this.result("openMade", { ok: false, message: `Couldn't open it: ${why}` });
        break;
      }
      case "saveMade": {
        // a picture or a video saved as…: the save dialog in your Downloads folder, with its name; copied there (an SSH host's
        // from its copy here: madeHere). Saved, or why not, said under the box
        if (typeof m.path !== "string") break;
        const named = (typeof m.step === "string" && this.read.picture?.(m.step)?.name) || m.path;
        const video = MADE_VIDEO.test(named);
        if (!video && !MADE_PICTURE.test(named)) break;
        const here = await this.madeHere(m.path, m.step);
        const from = "message" in here ? here.message : await openMadeFile(here.file, OPENED);
        if (typeof from === "string") {
          this.result("saveMade", { ok: false, message: `Couldn't save it: ${from}` });
          break;
        }
        const name = path.basename(named), ext = path.extname(name).slice(1).toLowerCase();
        try {
          const to = await services.saveTo({ defaultPath: path.join(await downloadsDir(this.env), name), title: video ? "Save Video As" : "Save Picture As",
                                             filters: { [`${ext.toUpperCase()} ${video ? "video" : "picture"}`]: ext === "jpg" || ext === "jpeg" ? ["jpg", "jpeg"] : [ext] } });
          if (!to) break;
          await from.copyTo(to, { home: homeOf(this.env), started: () => this.startedIn() });
          this.result("saveMade", { ok: true, message: `Saved as ${tildePath(to, this.env)}` });
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          this.result("saveMade", { ok: false, message: `Couldn't save it: ${code === "EACCES" || code === "EPERM" ? "that folder can't be written to"
            : (e as Error).message}` });
        } finally {
          await from.close();
        }
        break;
      }
      case "copy":
        // (a code block's Copy: its button says Copied, so nothing under the conversation)
        if (typeof m.text !== "string") break;
        try {
          await services.clipboard.write(m.text);
        } catch (e) {
          this.result("copy", { ok: false, message: `Couldn't copy it: ${(e as Error).message}` });
        }
        break;
      case "copyItem": {
        // all of it: a text shown cut is read whole from the transcript first (pane.py --reply-text);
        // Copied is said once it's on the clipboard
        if (typeof m.text !== "string" || typeof m.key !== "string" || typeof m.id !== "number") break;
        let text = m.text;
        if (copyCut(text) && !this.fresh && (this.read.textOf || this.agentChat)) {
          // (another agent's: from the agents' host, in memory)
          const whole = this.read.textOf?.(m.key) ?? null;
          if (whole === null) {
            this.post({ type: "copied", id: m.id, ok: false, message: "Couldn't copy all of it: it isn't in the chat anymore" });
            break;
          }
          text = whole;
        } else if (copyCut(text) && !this.fresh) {
          const r = await backend.pane(["--reply-text", this.chatId, "--key", m.key, ...profile, ...where], this.host ? 30000 : 15000);
          if (!r.ok || typeof r.text !== "string") {
            this.post({ type: "copied", id: m.id, ok: false, message: `Couldn't copy all of it: ${String(r.message ?? "it couldn't be read")}` });
            break;
          }
          text = r.text;
        }
        try {
          await services.clipboard.write(text);
          this.post({ type: "copied", id: m.id, ok: true, message: "" });
        } catch (e) {
          this.post({ type: "copied", id: m.id, ok: false, message: `Couldn't copy it: ${(e as Error).message}` });
        }
        break;
      }
      case "picture": {
        // saved where the widget keeps pasted pictures; an SSH host's chat gets a copy there
        // (the tab asked you first)
        if (typeof m.id !== "string" || typeof m.data !== "string" || !PICTURE_TYPES.includes(m.mime)) {
          this.post({ type: "picture", id: String(m.id ?? ""), path: "", error: this.agentChat ? "Talpy Chat takes PNG, JPEG, WebP and GIF pictures." : "Claude takes PNG, JPEG, WebP and GIF pictures" });
          break;
        }
        const saved = await backend.saveImage(m.mime, m.data);
        // (another agent's chat gets it in your message, from here: never copied to its host)
        const there = saved.path && this.host && !this.agentChat ? await backend.putImage(this.host, saved.path) : saved;
        this.post({ type: "picture", id: m.id, path: there.path ?? "",
                    error: there.path ? "" : this.host && saved.path ? `Couldn't copy the picture to ${hostLabel(this.host)}: ${unnamed(this.host, there.message)}` : there.message });
        break;
      }
      case "screenshot":
      case "attach": {
        // a picture goes in as a pasted one (an SSH host's chat gets a copy there,
        // as you asked for it on its tab); another file is named, this computer's chats only
        if (typeof m.id !== "string" || (m.type === "attach" && typeof m.path !== "string")) break;
        const got = m.type === "screenshot" ? await backend.screenshot() : await backend.attach(m.path);
        if (!got.path) {
          if (got.message !== "No screenshot taken") this.post({ type: "picture", id: m.id, path: "", error: got.message });
          else this.post({ type: "picture", id: m.id, path: "", error: "" });
          break;
        }
        if (m.type === "attach" && "picture" in got && got.picture === false) {
          if (this.host) this.post({ type: "picture", id: m.id, path: "", error: this.agentChat
            ? `Only pictures go to a chat ${hostWhere(this.host)} (in your message): that file is on this computer.`
            : `Only pictures go to ${hostLabel(this.host)}'s chat (copied there): that file is on this computer` });
          else this.post({ type: "file", id: m.id, path: got.path });
          break;
        }
        const there = this.host && !this.agentChat ? await backend.putImage(this.host, got.path) : got;
        this.post({ type: "picture", id: m.id, path: there.path ?? "",
                    error: there.path ? "" : `Couldn't copy the picture to ${hostLabel(this.host)}: ${unnamed(this.host, there.message)}` });
        break;
      }
      case "dictate":
        await this.dictate(m.action);
        break;
      case "complete":
        // (a new chat's: its folder's, and your prompts there; null: they couldn't be read: a command waiting for them
        // goes as a message. An agent's: its own / commands at once, before its folder is read)
        {
          const chat = { ...this.chat, chatId: this.chatId, host: this.host || undefined };
          const now = this.offered ? null : this.owner.offersNow(chat);
          this.offered = true;
          if (now) this.post({ type: "offers", offers: now });
          this.post({ type: "offers", offers: await this.owner.offersOf(chat, this.fresh?.cwd) });
        }
        break;
      case "typeIn":
        if (typeof m.text === "string" && m.text.trim() && !this.fresh) this.result("typein", await this.owner.typeIn(this.chat, m.text.trim()));
        break;
      case "openPermissions":
        await this.owner.openPermissions();
        break;
      case "setOptions": {
        // (for this chat alone: pane.py --set-options, never your settings; it may stop and wake a background chat)
        const pick = (v: unknown) => (typeof v === "string" && v.length <= 80 ? v : undefined);
        const model = pick(m.model), effort = pick(m.effort);
        if (this.fresh || (model === undefined && effort === undefined)) break;
        const driver = this.owner.driverOf(this.chat);
        if (driver) {
          // (another agent's: its own settings of those kinds, its model and how hard it thinks)
          let set = { ok: true, message: "" };
          if (model !== undefined) set = await driver.setOption(this.chat, "model", model);
          if (set.ok && effort !== undefined) set = await driver.setOption(this.chat, "thought_level", effort);
          this.result("options", set);
          if (set.ok && model) await this.usedModel(model);
          break;
        }
        const r = await backend.pane(["--set-options", this.chatId, ...(model !== undefined ? ["--model", model] : []),
          ...(effort !== undefined ? ["--effort", effort] : []), ...(this.chat.profileDir ? ["--profile", this.chat.profileDir] : []),
          ...where], this.host ? 90000 : 60000);
        this.result("options", { ok: !!r.ok, message: String(r.message ?? (r.ok ? "" : "That didn't work")), how: typeof r.how === "string" ? r.how : "" });
        if (r.ok) this.owner.refresh(this.host);
        break;
      }
      case "setOption": {
        // another agent's setting (its configOptions' id), for this chat: through its driver (Claude's have none)
        const ok = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 200;
        if (this.fresh || !ok(m.id) || !(typeof m.value === "boolean" || ok(m.value))) break;
        const driver = this.owner.driverOf(this.chat);
        // (seq: the page's number for this pick, which its answer carries: each setting picked waits for its own)
        const seq = typeof m.seq === "number" && Number.isSafeInteger(m.seq) ? m.seq : undefined;
        const set = driver ? await driver.setOption(this.chat, m.id, m.value) : { ok: false, message: SETTING_CLAUDE };
        this.result("options", set, seq);
        if (set.ok && m.model === true && typeof m.value === "string") await this.usedModel(m.value);
        break;
      }
      case "starModel":
        if (typeof m.model !== "string" || !m.model || m.model.length > 200 || typeof m.on !== "boolean" || !(this.agentChat || this.fresh)) break;
        // (its menu shows it as the setting changes)
        await setStarred(this.owner.ext.host, this.agentKey, this.agentChat ? acpOptions().plainModel(this.chat.profileDir as AcpAgentId, m.model) : m.model, m.on);
        break;
      case "replies": {
        // your usual replies, from the chats on its account (a first read can take some seconds: the tab doesn't wait)
        if (!suggests(this.owner.ext.host)) break;
        if (this.agentChat) {   // (Claude's accounts' replies: none for another agent's chat)
          this.post({ type: "replies", replies: null });
          break;
        }
        const r = await backend.pane([...(this.fresh ? ["--replies", "-", "--cwd", this.fresh.cwd] : ["--replies", this.chatId]),
          ...(this.chat.profileDir ? ["--profile", this.chat.profileDir] : []), ...where], this.host ? 90000 : 60000);
        if (r.ok) this.post({ type: "replies", replies: { chips: r.chips && typeof r.chips === "object" ? r.chips : {},
                                                          ranked: Array.isArray(r.ranked) ? r.ranked : [] } });
        break;
      }
      case "hideReply":
        // (your usual replies are Claude's accounts': another agent's chat shows none)
        if (!this.agentChat && typeof m.text === "string" && m.text.trim()) await backend.pane(["--hide-reply", m.text, ...where]);
        break;
      case "textSize":
        if (typeof m.scale === "number" && Number.isFinite(m.scale))
          await services.settings.update("chatTextScale", textScale(m.scale), "global");
        break;
      case "diffLayout":
        await services.settings.update("diffSideBySide", m.split === true, "global");
        break;
      case "chatWidth":
        await services.settings.update("chatWidth", m.column === true ? "column" : "fill", "global");
        break;
      case "pickFiles": {
        // + : the host's own file dialog (VS Code's), in the chat's folder; an SSH host's chat takes pictures
        // (an SSH host's chat: this computer's files, which go there, also in a window connected to it: localOnly)
        const folder = !this.host && this.chat.cwd ? this.chat.cwd : this.host ? os.homedir() : undefined;
        const picked = await services.choose({
          kind: "file", many: true, openLabel: "Attach", title: "Attach to your reply", ...(folder ? { defaultPath: folder } : {}),
          ...(this.host ? { filters: PICTURE_FILTERS } : {}), localOnly: true,
        });
        this.post({ type: "picked", paths: picked ?? [] });
        break;
      }
    }
  }

  // The microphone: record, then whisper (whisper.cpp, or the faster-whisper dictate.py sets up)
  // writes it down on this computer (Talpy Den runs on your side, also in a Remote window); not in a
  // browser, which runs no Python
  private recording = ""; // the recording's id while it records
  // Where dictating is: "starting" (--status, --start on their way: no second
  // recorder meanwhile), "recording", "writing" (--stop), "model", "setup"
  private dictation: DictationState = "";
  private cancelStart = false; // cancelled (or the tab closed) while it started: stopped once it has
  private async dictate(action: "toggle" | "cancel" | "getModel" | "setup"): Promise<void> {
    const { host: services, backend } = this.owner.ext;
    const tell = (m: Omit<Extract<PaneHostMessage, { type: "dictation" }>, "type">) => this.post({ type: "dictation", ...m });
    if (services.environment.web) {
      tell({ state: "", message: `Dictating works in ${wordsFor(services).name} on your computer, not in a browser`, ok: false });
      return;
    }
    if (action === "cancel") {
      if (this.dictation === "starting") {
        this.cancelStart = true; // (the start sees it)
        return;
      }
      const id = this.recording;
      this.recording = "";
      if (this.dictation === "recording") this.dictation = "";
      if (id) await backend.dictate(["--cancel", id]);
      tell({ state: this.dictation });
      return;
    }
    // a step still on its way (a click the page sent twice, say): the page hears where it is
    if (this.dictation !== "" && !(action === "toggle" && this.dictation === "recording")) {
      tell({ state: this.dictation });
      return;
    }
    if (action === "getModel" || action === "setup") {
      this.dictation = action === "getModel" ? "model" : "setup";
      tell({ state: this.dictation });
      const r = action === "getModel" ? await backend.dictate(["--get-model", "base"], 900000) : await backend.dictate(["--setup"], 3600000);
      this.dictation = "";
      tell({ state: "", message: String(r.message ?? ""), ok: !!r.ok });
    } else if (this.dictation === "recording") {
      const id = this.recording;
      this.recording = "";
      this.dictation = "writing";
      tell({ state: "writing" });
      const language = services.settings.get<string>("dictateLanguage", "auto") || "auto";
      const r = await backend.dictate(["--stop", id, "--language", language], 600000);
      this.dictation = "";
      tell({ state: "", text: r.ok ? String(r.text ?? "") : "", message: r.ok ? "" : String(r.message ?? "") });
    } else {
      this.dictation = "starting";
      this.cancelStart = false;
      tell({ state: "starting" });
      const id = `r${Date.now()}`;
      let started = false;
      try {
        const st = await backend.dictate(["--status"]);
        if (this.disposed || this.cancelStart) return tell({ state: "" });
        if (!st.ok) {
          if (st.recorder && st.canSetup) tell({ state: "", offerSetup: true, setupMb: Number(st.setupMb) || 612 });
          else if (st.recorder && st.tool && !st.model) tell({ state: "", offerModel: true, engine: String(st.engine ?? "whisper") });
          else tell({ state: "", message: `To dictate, install ${(Array.isArray(st.missing) ? st.missing : []).join(" and ")}.` });
          return;
        }
        const r = await backend.dictate(["--start", id]);
        if (r.ok && (this.disposed || this.cancelStart)) {
          // closed (or cancelled) while it started: it stops now, and its recording is deleted
          await backend.dictate(["--cancel", id]);
          return tell({ state: "" });
        }
        if (!r.ok) return tell({ state: "", message: String(r.message ?? "") });
        started = true;
        this.recording = id;
        tell({ state: "recording" });
      } finally {
        this.dictation = started ? "recording" : "";
        this.cancelStart = false;
      }
    }
  }

  // One file's change, in VS Code's diff editor (this computer's chats)
  private async diff(file: string): Promise<void> {
    const { backend, editor } = this.owner.ext;
    const answer = await backend.changes(this.chatId, this.chat.profileDir, false, this.settings.configDirArgs());
    // ("*": every file, the Review tab's Open All in VS Code, as the dashboard's ±N did: actions' compareChanges)
    const item = file === "*" ? undefined : answer.comparison?.items.find((i) => i.path === file);
    if (!answer.comparison || (file !== "*" && !item)) {
      this.result("diff", { ok: false, message: answer.message || (file === "*" ? "No changed files to compare" : "No earlier version of that file to compare with") });
      return;
    }
    const error = await editor.openComparison(item ? { ...answer.comparison, title: `${answer.comparison.title}: ${item.label}`, items: [item] } : answer.comparison);
    if (error) this.result("diff", { ok: false, message: error });
  }

  // An SSH host's or a container's chat: its changes compared there (pane.py --compare: the copies in its cache), in
  // the VS Code window connected to it, whose files are its: this window, when it is one (the editor); else jump.py
  // raises that window, or opens one once you said yes (as a click on its chat asks), and hands it the comparison
  private async diffThere(host: string, file: string): Promise<void> {
    const { backend, editor, dash } = this.owner.ext;
    const r = await backend.pane([
      "--compare", this.chatId, ...(this.chat.profileDir ? ["--profile", this.chat.profileDir] : []),
      ...(file === "*" ? [] : ["--file", file]), "--host", host,
    ], 90000);
    if (this.disposed) return;
    if (!r.ok || !isComparison(r.comparison)) {
      this.result("diff", { ok: false, message: String(r.message ?? "") || "No changed files to compare" });
      return;
    }
    if (host === dash.currentHost) {
      const error = await editor.openComparison(r.comparison);
      if (error) this.result("diff", { ok: false, message: error });
      return;
    }
    if (typeof r.manifest !== "string") return this.result("diff", { ok: false, message: "The comparison wasn't kept here" });
    let answer = await backend.action("jump.py", ["--open-comparison", r.manifest]);
    if (answer.ask === "vscode") {   // (the same comparison, once you said yes)
      const open = "Open in VS Code";
      if ((await this.owner.ext.host.message("warning", noLinks(answer.message), { modal: true }, open)) !== open || this.disposed) return;
      answer = await backend.action("jump.py", ["--open-comparison", r.manifest, "--allow-vscode"]);
    }
    this.result("diff", { ok: answer.ok, message: answer.message });
  }

  private disposed = false;

  // Its host's watcher is wanted: a chat there that shows, or one starting there
  wantsWatch(): boolean {
    return !this.disposed && !!this.host && !this.agentChat && (this.surface.visible || !!this.starting);
  }

  // The chat its host's watcher watches for it (said when it's written there): one there that shows
  watchedChat(): string {
    return this.wantsWatch() && this.surface.visible && !this.fresh ? this.chatId : "";
  }

  dispose(): void {
    if (this.disposed) return; // (closing the panel calls this again)
    this.disposed = true;
    if (this.aheadTimer) clearTimeout(this.aheadTimer);
    this.aheadTimer = undefined;
    // (the tab closed while it listened; one still starting is stopped once it has: dictate sees disposed)
    if (this.recording) void this.owner.ext.backend.dictate(["--cancel", this.recording]);
    this.recording = "";
    // (a message it held a moment still goes, when its moment is up)
    for (const h of this.held.values()) this.owner.sendHeld(this.chat, h.text, h.how, h.until);
    this.held.clear();
    this.owner.leaveRead(this, this.read); // (its chat's read goes on for its other pane; with none, it ends)
    this.finder?.stop();
    this.finder = null;
    this.agentRead?.dispose();
    this.agentRead = null;
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.closed.fire(undefined);
    this.closed.dispose();
    this.surface.dispose();
  }
}
