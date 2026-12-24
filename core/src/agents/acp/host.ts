// The ACP host: the coding agents' processes and chats of one core (the core service's, shared by its windows; a VS
// Code window's own while it runs the core itself), what the dashboard, Talpy Chat and notifications read and drive.
// - One process per machine, agent, command and environment (processKeyOf: the last two only as a hash), started on a
//   chat's first use (process.ts; in the home folder), shared by that agent's chats there; it ends AGENT_IDLE_MS after its
//   last chat went idle or closed, or its agent worked on between turns (workedAt), unless a window shows one of its chats
//   (showing), or a chat's life is in it: its agent can neither load nor resume one (livesThere).
// - A chat: its state (chat.ts) from the agent's updates, your messages, its open asks and its queue. A message sent
//   while the agent works or waits goes into the queue, and the oldest goes when the turn ends (an ask of no turn
//   answered, or the chat's open done, when it was sent meanwhile); you can take one back till then (unqueue; not one
//   whose send waits for the chat's open: that send has it). At a Stop (of a turn, of an ask of no turn, or of a chat
//   whose message is about to go), a turn that failed or that the agent cancelled itself, the agent's end, an open that
//   failed, or the chat's close, what was queued is handed back, as you wrote it, for Talpy Chat to put back in its box
//   (takeBack; a closed chat's kept till taken; so is a send's own whose window went as it waited for the open: keep):
//   it never goes to the agent unasked. One sent after a Stop, while the stopped turn's end is still to come, goes as
//   it ends. The agent ending mid-turn stops the chat ("The agent ended." / "The connection to <machine> was lost." /
//   "The agent crashed."), its asks go, and nothing starts till you send again: that starts the agent and opens the
//   chat first (session/load, else session/resume), sets again what you set in it and the agent forgot with its process
//   (setAgain: its mode, say; where it can't, your message waits for you), then your message goes.
// - Asks: the agent's permission requests, with its own options, and its elicitations (a link to open: one Open
//   choice, declined when it can't be opened; a form: its questions, as Claude's are asked, forms.ts; one that can't
//   be shown so is declined). The first answer wins; any later one is told it was answered. A turn's end answers
//   what's still asked as cancelled (one the agent asked after a Stop). One the agent takes back ($/cancel_request) goes.
// - Your yes (consent.ts) to a package runner's launch, to an environment override that changes how programs start
//   (RISKY_ENV), whatever the launch, and to a found command that may not be the agent (find.ts askFirst), at its
//   path: asked for before the agent runs.
// - A Copilot CLI chat VS Code started (vscodeCopilot.ts), opened on this computer while VS Code runs: asked first, in
//   the window that opens it (OpenHow), as both would write to it; Cancel, or no window to ask in: it isn't opened.
// - Signing in (auth.ts): a start the agent refuses for a sign-in (-32000) says so with its ways to sign in, kept for
//   the agent and machine (signInActions). signIn runs one: the agent's own (authenticate, on its process there,
//   SIGN_IN_TIMEOUT_MS at most, then that process ends unless a chat at work uses it; a link it asks to open
//   meanwhile, an ask of no chat, is shown by the sign-in, declined once it's over), or, once a terminal's sign-in
//   ran (or a variable is to be set on a host), its processes there are retired: one nothing at work uses ends now (a
//   chat shown keeps none), one at work once it's done, and the next start gets a new one, which reads the new
//   sign-in. What it says of its sign-in (auth/status after initialize where it offers that, and auth/status_update)
//   is kept for display (authState); its account's label never reaches the log. An ask of no chat is for the request
//   its requestId names (else the process's sign-in, else its starts): any but a sign-in's link is declined, and that
//   request's failure says the agent asked for something it couldn't show.
// - Talpy Den's record of the chats it started (records.ts) is written when a chat starts or opens, when its name
//   changes, when a turn ends or is cut off (at most once a minute a chat) and when it closes, never per update; what
//   wasn't written yet, once more as the host ends.
// - Each turn, as it ends (however it ends), is a line for the Recap (turnLog.ts): when it began and ended, and when it
//   waited for your answer. What an agent replays as a chat opens is no turn, so it has none.
// - Light: a core makes this only when a window first uses an agent (agents/agentHost.ts loads it then), and it
//   makes, reads or starts nothing before the first chat (or list) of an agent; no timer runs but a process's idle
//   end and a sign-in's time limit, while it runs. busy() looks only at the chats.
// - The log says only an agent's id, its machine and how its process started and ended (process.ts), and a fixed
//   line when the chats' record or a turn's line can't be read or written, never a prompt, a reply, a title, a path, an error's
//   message or anything the agent printed.

import { createHash, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import { registryIdOf, type AcpAgentId } from "../../agents";
import { Emitter, type Disposable, type Event } from "../../events";
import { hostLabel, hostWhere, shortLine, UNSEEN_CHARS, wordList } from "../../shared/model";
import type { FileLink, Picture } from "../../chatDriver";
import { OPTION_KINDS, type OptionKind, type StartsWith } from "../../shared/agentOptions";
import { optionValueText } from "../../shared/pane";
import type { Answers, ChatRef } from "../../shared/types";
import type { ClientKind } from "../../protocol/hello";
import { agentInfo, nameServerAgents } from "../info";
import { authActions, authStateOf, keyNamesOf, UNKNOWN_AUTH, type AuthAction, type AuthState, type SignInLink } from "./auth";
import { addNote, applyUpdate, askCame, configOptionsOf, cut, formAnswered, isId, LINE_CHARS, MAX_LIST, MODE_OPTION, MODEL_OPTION, modelOption, modeSaid, newChatState, sessionModels, shownOptions, turnEnded, turnStarted, type AcpChatState,
         type AcpToolCall, type ChatConfigOption, type TurnState } from "./chat";
import { Consent, CONSENT_FILE, RISKY_ENV } from "./consent";
import { askFirst, isCopyOn, staleFound } from "./find";
import { formOf, type FormQuestion } from "./forms";
import { chatIdOf, chatKeyOf } from "./ids";
import { askedWith, planAsked, saysOf } from "./asked";
import { askLines } from "./items";
import { LEFT_DIR, LeftThere } from "./left";
import { machineKey, machineOf, type Machine, type MachineDeps } from "./machine";
import { consentIdOf, forClient, removeRunConfig, serverAgentId, serverIdOf, serverRun, ServerRunError, type ServerRun, type ServerRunDeps } from "./opencode";
import { CATEGORY, KeptOptions, modelsLate, modelValue, optionOfKind, ownModels } from "./options";
import { openCodeFor } from "./ownOpenCode";
import { AcpProcess, AcpStartError, FIRST_RUN_TIMEOUT_MS, takenBack, type ClientHandlers, type ExitWhy } from "./process";
import { ChatRecords, cutTitle, RECORDS_FILE } from "./records";
import { COPILOT_CLI, registryAgent, type Launch } from "./registry";
import type { ModelServer } from "./servers";
import { keptName } from "./status";
import { TurnLog, TURNS_FILE, type Span } from "./turnLog";
import { sessionFolderOk, startedInOpenVsCode } from "./vscodeCopilot";

export const AGENT_IDLE_MS = 300000;
const PAUSE_MS = 30 * 60000; // nothing from a turn's agent for this long isn't work (week.py's SLEEP_MS)
const RECORD_EVERY_MS = 60000; // a chat's record, at most this often at a turn's end
const LIST_PAGES = 10, LIST_MAX = 500; // session/list
// Updates for a session no chat has yet (one the agent sent right after session/new answered), kept till its chat
// comes: this many sessions, this many updates each, and this many characters of them in all, a process (earlyChars:
// what each may hold beyond the chat's own caps is bounded so; one more is dropped)
const EARLY_SESSIONS = 16, EARLY_UPDATES = 256;
export const EARLY_CHARS = 2 * 1024 * 1024;
const AUTH_REQUIRED = -32000;
const AGAIN = Symbol("again"); // (a start refused for a sign-in: once more, with the agent's own keys there)
// remote.py's --copilot-vscode at worst: a container's user asked (15 s), its look there (COPILOT_TIMEOUT, 20 s), and
// 10 s for Python and ssh to start
const COPILOT_CHECK_MS = 45000;
export const SIGN_IN_TIMEOUT_MS = 300000; // an agent's own sign-in (authenticate), at most
const SIGN_OUT_TIMEOUT_MS = 30000; // (an agent's own sign-out: its login's file or keyring entry removed)
// How long a request that failed because the connection went waits for its process's end (which says how it ended):
// process.ts sees the exit, then reads what's left of its output, PIPE_GRACE_MS each
const ENDING_MS = 5000;
// How long a chat's start or open (session/new, load, resume) waits for the agent's answer (an npx or uvx launch's:
// FIRST_RUN_TIMEOUT_MS, as its first run may still be setting up), and how long a Stop waits for the turn's end
export const SESSION_TIMEOUT_MS = 90000;
export const STOP_TIMEOUT_MS = 20000;
// (without: its process ended first, SIGKILL after KILL_AFTER_MS, and its output read)
const EXITED_MS = 6000;
const LATE = Symbol("late"); // (a request not answered in time)
class Late extends Error {} // (an open's: its load or resume not answered in time)

// A chat's open asks at most: one past them is declined at once (an agent that floods them can't flood the windows and
// notifications), said once in the log
export const ASKS_MAX = 20;
const QUEUED = "Queued: it goes when the agent's turn ends.";
const STOPPED_FIRST = "Stopped before it was sent.";
const GONE = "This chat isn't open anymore.";
const CLOSING = "Talpy Den is closing.";
// (where each yes is given: a command found that may be another program, in New Chat as it starts the agent or with
// Allow… in the app's Settings → Agents; an npx or uvx launch, with Run with npx (uvx) there. In a VS Code window's
// words: opencode.ts forClient)
const ALLOW_FOUND = "Allow this command first, in New Chat or in the app's Settings → Agents";
const allowFirst = (kind: string): string => `Allow this command first: Run with ${kind}, in the app's Settings → Agents`;
const CANT_REOPEN = "This agent can't reopen chats.";
const FORM_NOTE = "This agent asked for a form Talpy Den can't show.";
const ANSWERED = "Already answered";
const NOT_A_CHOICE = "That isn't one of this prompt's choices.";
const NOT_RUNNING = "The agent isn't running: send a message to start it.";
const NOT_OPENED = "The link couldn't be opened.";
const UNSHOWN = "asked for something Talpy Den can't show here.";
// A Copilot CLI chat VS Code started, opened while VS Code runs (vscodeCopilot.ts): asked first
export const VS_CODE_QUESTION: SharedQuestion = Object.freeze({
  text: "This chat was started in VS Code, and VS Code is open.",
  detail: "If you open it here as well, VS Code and Talpy Den would both write to it, which can damage the chat. Open it here only if it isn't open in VS Code.",
  go: "Open Here Anyway",
});
// (a Copilot CLI chat on a host or in a container, whose VS Code there Talpy Den couldn't look at, or which VS Code
// started where no agent host of VS Code's says it runs)
export const VS_CODE_UNSURE: SharedQuestion = Object.freeze({
  text: "Talpy Den can't tell whether VS Code has this chat open.",
  detail: "It may have been started in VS Code. If you open it here while VS Code has it open, VS Code and Talpy Den would both write to it, which can damage the chat. Open it here only if it isn't open in VS Code.",
  go: "Open Here Anyway",
});
export const NOT_OPENED_VS_CODE = "Not opened: VS Code may have this chat open.";

// A chat in these is the agent's at work (or about to be)
const AT_WORK: ReadonlySet<TurnState> = new Set<TurnState>(["starting", "working", "waiting"]);

export interface AcpAskOption {
  id: string;
  label: string; // the agent's name for it
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

// What a chat's agent asks of you. A permission prompt: the agent's options, the step it asks about (toolCallId: the
// agent's own id, its item's key is items.ts toolKey of it) with its title, kind, change and command. A link to open
// (url): one option, "open", which opens it (accepted; declined, with a note, when it can't be). A form (questions,
// forms.ts: a choice of words → those words, yes/no → Yes and No, words of your own → no options, a text box; each
// with its default and whether it's required): no options; answered "accept" with the answers (keyed by question,
// as Claude's), which must fit the form (else the answer is refused, saying why, and it stays asked), or "decline".
// Any: null (cancelled).
export interface AcpAsk {
  id: string;
  chatKey: string;
  toolCallId: string | null;
  title: string;
  kind: string | null;
  options: AcpAskOption[];
  diff: string[];
  command: string;
  args?: string[]; // what else it asks with, a "key: value" line each, as the agent has it (asked.ts)
  plan?: string; // the plan it wants a yes to, whole (asked.ts planAsked): no command then
  says?: string; // what it says as it asks, whole (asked.ts saysOf)
  at: number;
  frontAt?: number; // since when it's the chat's first, which its row shows, where another came before it
  questions?: FormQuestion[];
  url?: string;
}

export type HostEvent =
  | { type: "changed"; chatKey: string } // a chat's state, asks, queue or process (gone from chats(): it closed)
  | { type: "ask"; ask: AcpAsk }
  | { type: "askGone"; askId: string; why: "answered" | "cancelled" | "ended" }
  | { type: "agents" }; // an agent's process started or ended, a chat's start ended without a chat, or what an agent says of its sign-in changed

// What an agent's initialize answer offers, read defensively (anything missing or of another type: not offered)
export interface AgentOffers {
  load: boolean; // session/load: a chat opened again with its history replayed
  resume: boolean; // session/resume: opened again, its history kept by the agent
  list: boolean; // session/list
  close: boolean; // session/close
  title: boolean; // session/set_title: the name you give a chat is the agent's too
  delete: boolean; // session/delete: a chat gone from its agent's own list
  image: boolean; // pictures in a prompt
  authStatus: boolean; // auth/status (and auth/status_update)
  logout: boolean; // logout: its own login there let go of
  authMethods: Record<string, unknown>[]; // its sign-in methods as it sent them (each an object with a string id)
  agentInfo: { name: string; version: string } | null;
}

// A chat as the host hands it out. state is the host's own, read only: it changes as the agent's updates come
// (events say when). queued: your messages waiting for the agent's turn to end (not one whose send waits for the
// chat's open: its send has it); toGo: one of the queue goes by itself (a turn on its way to its end, the chat opening,
// or an ask of no turn just answered); handedBack: how many that won't go wait for Talpy Chat's box (takeBack). offers:
// its agent's, as its process answered (null: none has yet)
export interface AcpChatView {
  key: string;
  machine: Machine;
  agent: AcpAgentId;
  chatId: string;
  state: AcpChatState;
  asks: AcpAsk[];
  queued: string[];
  toGo?: true;
  handedBack: number;
  process: "starting" | "running" | "gone";
  offers: AgentOffers | null;
  began?: number; // when the chat did (ms); none: not known (one the agent had before Talpy Den did)
}

export interface StartChat {
  machine: Machine;
  agent: AcpAgentId;
  cwd: string;
  launch: Launch; // (launchOf's)
  env?: Record<string, string>; // overrides for the agent's process (part of its process's key)
  text?: string; // the first message
  files?: FileLink[]; // the ones it names (links.ts)
  config?: Record<string, string | boolean>; // its session config options, set before the first message
  with?: Partial<StartsWith>; // the model, reasoning effort and permission mode it starts with ("": the agent's own default)
  servers?: readonly ModelServer[]; // (a model server's agent: the servers of the window that starts it, as its settings list them now)
  client?: ClientKind; // (the window's: a message why it didn't start is worded for it, opencode.ts forClient)
}

// A start's answer: the chat's key (unsent: why its first message wasn't sent nor queued; missed: what of its model,
// effort and mode it couldn't start with; refused: of those, the ones it offers but answered with an error, or didn't
// take; held: its first message not sent since its model or its mode was missed), or why it didn't start
export type Started = { ok: true; key: string; unsent?: string; missed?: OptionKind[]; refused?: OptionKind[]; held?: true } | { ok: false; message: string; signIn?: AuthAction[] };

export type HostDeps = MachineDeps & {
  stateDir: string; // Talpy Den's state folder: the chats' record and the yeses to commands
  log(m: string): void;
  now?: () => number;
  openExternal?(url: string): Promise<boolean>; // (a link an agent asks to open)
  idleMs?: number; // (AGENT_IDLE_MS; a test's shorter)
  signInTimeoutMs?: number; // (SIGN_IN_TIMEOUT_MS; a test's shorter)
  sessionTimeoutMs?: number; // (SESSION_TIMEOUT_MS; a test's shorter)
  runsIn?: "vscode" | "app"; // (a VS Code window's own core, whose agents get VS Code's environment, or the app's own, with no
  // core service: the app's; none: Talpy Den's core service)
  stopTimeoutMs?: number; // (STOP_TIMEOUT_MS; a test's shorter)
  servers?: ServerRunDeps; // (your model servers, their keys and model lists: a server's agent's start; none: it can't. Its
  // servers(): those of every window, for a start no window's list came with: an open, a list, a sign-in)
};

// (final: it didn't open, and trying again can't help: the agent can't reopen chats; held: it did, but without what you
// had set in it, so no message goes unasked: why)
type OpenResult = { ok: boolean; key?: string; message: string; replayed: boolean; final?: true; held?: string };

/** A question for you before a chat opens, in the window that opens it (a modal message: go, or Cancel) */
export interface SharedQuestion { text: string; detail: string; go: string }
/** How a chat opens (open, and a send that opens it again): ask, the window's way to ask you first; with none, what
 * needs your answer doesn't open; client, the window's, which a message why it didn't is worded for (opencode.ts
 * forClient); lastAt, when the chat was last used, as the window lists it (none: its record's) */
export interface OpenHow { ask?: (q: SharedQuestion) => Promise<boolean>; client?: ClientKind; lastAt?: number }

interface Proc {
  readonly key: string;
  readonly machine: Machine;
  readonly agent: AcpAgentId;
  readonly profileVars: readonly string[]; // (on a host or in a container: its own keys it started with, by name)
  status: "starting" | "running" | "gone";
  ready: Promise<AcpProcess>; // (status "gone" at once as the host ends it for being idle: a send then starts another)
  process?: AcpProcess;
  offers?: AgentOffers;
  users: number; // the host's requests on it in flight (a start, an open, a list): it isn't idle meanwhile
  idleTimer?: ReturnType<typeof setTimeout>;
  readonly abort: AbortController; // (its start, as the host ends)
  readonly early: Map<string, { updates: acp.SessionUpdate[]; chars: number }>; // by session id
  earlyChars: number; // (of them all)
  readonly watches: Set<AskWatch>; // (the host's requests under way on it an ask of no chat may be for)
  retired?: boolean; // (its agent's sign-in changed: it ends once nothing at work uses it, shown or not)
  model?: string; // (a model server's agent: the model its chats start on, as its session's model option names it)
  configPath?: string; // (a model server's agent here: its start's config file, removed as it ends)
}

// A request of the host's under way on a process that an ask of no chat (scoped to a request) may be for: a sign-in's
// authenticate (signIn: a link it asks to open shown through link; none: it can't be) or a start's session/new
// (nothing shown). params: the request's own (its JSON-RPC id is the process's idOf them); unshown: the agent asked
// for something that couldn't be shown; over: settled as the sign-in is over (a link still shown is declined then)
interface AskWatch {
  readonly params: object;
  readonly signIn: boolean;
  readonly link?: (l: SignInLink) => Promise<boolean>;
  unshown: boolean;
  over?: Promise<false>;
}

// An agent on a machine, as its processes there had it: the launch (and overrides) it last started with, which a
// sign-in starts it with; its ways to sign in, as its last initialize offered them; what it says of its sign-in; its
// own sign-ins that worked, so far (a start's refusal from before one isn't newer than it); logout: it can sign out;
// load: it can give an earlier chat's messages
interface AgentThere {
  launch: Launch;
  env: Record<string, string>;
  actions: AuthAction[];
  auth: AuthState;
  signIns: number;
  logout?: boolean;
  load?: boolean;
}

// A message waiting for the agent's turn to end: what goes (text, pictures, the files it names) and what you wrote (draft: what Talpy
// Chat's box gets back, should it not go). opening: its send waits for the chat's open, and its caller has it back
// should that fail (never handed back too); notSent: why it didn't go, a Stop as it waited for that open, say (its send
// says so, and its caller has it back)
interface Queued { text: string; pictures: Picture[]; files: FileLink[]; draft: string; opening?: boolean; notSent?: string }

interface OpenAsk {
  ask: AcpAsk;
  chat: Chat;
  settle(optionId: string | null, answers?: Answers): string | null; // null: answered; else why not
  drop(): void; // the agent is gone: answered as cancelled, for the SDK's sake
}

// A turn under way, for the Recap: when it began, when it waited for you (asking: since when it does now), when nothing
// came from its agent for PAUSE_MS or more, and when something last did
interface Turn { start: number; waits: Span[]; asking: number | null; pauses: Span[]; heard: number }

interface Chat {
  readonly key: string;
  readonly machine: Machine;
  readonly agent: AcpAgentId;
  readonly sessionId: string;
  readonly chatId: string;
  state: AcpChatState;
  launch: Launch; // how its agent starts again
  env: Record<string, string>;
  proc: Proc | null;
  offers: AgentOffers | null;
  readonly asks: Map<string, OpenAsk>;
  readonly queue: Queued[];
  readonly handedBack: Queued[]; // (messages that didn't go: Stop, a failed turn, the agent's end, its close; takeBack)
  prompting: boolean; // a session/prompt in flight
  readonly yours: Map<string, string | boolean>; // the options you set in it (MODE_OPTION: its session mode), by id: setAgain
  turn?: Turn; // what the Recap's line of that turn needs (logTurn)
  turns: number; // the session/prompts sent (a Stop is for the turn it was asked in)
  stopping: boolean; // its turn was asked to stop (session/cancel): it ends stopped, whatever the agent answers
  stopTimer?: ReturnType<typeof setTimeout>; // (a Stop's deadline: the turn ends here, stopped, after STOP_TIMEOUT_MS)
  workedAt?: number; // (performance.now()) when its agent last worked between turns (a step, a reply, a thought)
  unanswered?: true; // (a Stop it didn't answer in time: busy() leaves it out till its next turn starts)
  askedTooMuch?: true; // (more than ASKS_MAX asks open at once: logged)
  // its last ask of no turn answered: what's queued goes in a moment, once the answer is written (goOnSoon's)
  goingOn: ReturnType<typeof setImmediate> | null;
  opening?: Promise<OpenResult>;
  replayed: boolean;
  bothWrite?: true; // (you said to open it here although VS Code may have it open: not asked again)
  readonly startedAt: number; // (0: not known, as its record says)
  recordedAt: number;
  recordedName?: string | null; // the name its record was written with (a new one is written at once)
  unrecorded: boolean; // changed since its record was written
  closed: boolean;
}

// Whether a message of the chat's queue goes by itself: with a turn on its way to its end, the chat opening for it, or
// its last ask of no turn just answered while its agent runs (one sent while that ask waits: the chat waits meanwhile,
// at work, then goes on). What a Stop, a failed turn, the agent's end or a failed open met isn't queued: it's handed
// back
function toGo(chat: Chat): boolean {
  return (chat.prompting || !!chat.opening || (!!chat.goingOn && chat.proc?.status === "running")) && chat.queue.length > 0;
}

// Whether a chat works, waits (an ask open), starts or has a queued message on its way (toGo)
function isAtWork(c: Chat): boolean {
  return c.prompting || c.asks.size > 0 || toGo(c) || AT_WORK.has(c.state.state);
}

function noPictures(chat: Chat): string {
  return `${nameOf(chat.agent)} doesn't take pictures.`;
}

// Once a process ended here has exited, EXITED_MS at most
function exited(p: AcpProcess): Promise<void> {
  return new Promise((done) => {
    const finish = () => (clearTimeout(timer), exit.dispose(), done());
    const timer = setTimeout(finish, EXITED_MS);
    const exit = p.onExit(finish);
  });
}

/** A process's key: the machine, the agent and a hash of its command and of the environment's overrides (sorted), never
 * their values */
export function processKeyOf(machine: Machine, agent: AcpAgentId, argv: readonly string[], env: Record<string, string>): string {
  const sorted = Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${machineKey(machine)}|${agent}|${createHash("sha256").update(JSON.stringify([argv, sorted]), "utf8").digest("hex")}`;
}

// What an agent sends as it works: between turns too (a build it goes on with), not a title, its usage or its settings
const WORK: ReadonlySet<string> = new Set<acp.SessionUpdate["sessionUpdate"]>(["agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update"]);

export class AcpHost implements Disposable {
  private readonly emitter = new Emitter<HostEvent>();
  readonly events: Event<HostEvent> = this.emitter.event;
  private readonly procs = new Map<string, Proc>();
  private leftFile?: LeftThere; // (processes on hosts and in containers whose end there wasn't seen: left())
  private readonly chatList = new Map<string, Chat>();
  private readonly asks = new Map<string, OpenAsk>();
  private readonly shown = new Map<string, number>(); // chat key -> the windows that show it
  private readonly hidden = new Map<string, ReadonlySet<string>>(); // machine -> the keys of the chats there you hid
  private readonly there = new Map<string, AgentThere>(); // by thereKey
  private readonly retired = new Set<Proc>(); // (out of procs, till they end)
  private readonly ending = new Set<Proc>(); // (ended here: out of both, till they exited)
  private readonly held = new Map<string, Promise<void>>(); // by thereKey: nothing of the agent starts there till it's done (without)
  private readonly leftBack = new Map<string, Queued[]>(); // chat key -> what a closed chat handed back, till taken
  private readonly now: () => number;
  private pending = 0; // starts in flight
  private recordsFile?: ChatRecords;
  private turnLog?: TurnLog;
  private optionsKept?: KeptOptions;
  private consentFile?: Consent;
  private disposed = false;

  constructor(private readonly deps: HostDeps) {
    this.now = deps.now ?? Date.now;
    // (your model servers' names, for their agents' chats recorded: the windows' settings, as they are now)
    if (deps.servers) nameServerAgents(deps.servers.servers());
  }

  chats(): AcpChatView[] {
    return [...this.chatList.values()].map((c) => this.viewOf(c));
  }

  chat(key: string): AcpChatView | undefined {
    const c = this.chatList.get(key);
    return c && this.viewOf(c);
  }

  /** A new chat (session/new) with the agent on the machine, its process started first if it isn't running; then its
   * config options set and its first message sent (not waited for). A package runner's launch, or a risky
   * environment override, needs your yes first (Consent: the message says what to allow); an agent that wants a
   * sign-in says so, with the ways to (signIn); on a host or in a container, once its process there started again
   * with its own keys from ~/.profile there, when it hadn't (keysLeftOut) */
  async start(o: StartChat): Promise<Started> {
    let r = await this.startOnce(o, false);
    if (r === AGAIN) r = await this.startOnce(o, true);
    if (r === AGAIN) return { ok: false, message: GONE }; // (never: once only)
    return r.ok ? r : { ...r, message: forClient(r.message, o.client) };
  }

  private async startOnce(o: StartChat, again: boolean): Promise<Started | typeof AGAIN> {
    if (this.disposed) return { ok: false, message: GONE };
    const env = { ...o.env };
    const refused = this.refusal(o.machine, o.agent, o.launch, env);
    if (refused) return { ok: false, message: refused };
    const name = nameOf(o.agent);
    this.pending++;
    const proc = this.claim(o.machine, o.agent, o.launch, env, o.servers);
    let made: Chat | undefined;
    try {
      let p: AcpProcess;
      try {
        p = await proc.ready;
      } catch (error) {
        return { ok: false, message: startFailed(error, name) };
      }
      let r: unknown;
      const params = { cwd: o.cwd, mcpServers: [] };
      const watch: AskWatch = { params, signIn: false, unshown: false };
      const signIns = this.there.get(thereKey(o.machine, o.agent))?.signIns;
      proc.watches.add(watch);
      try {
        r = await this.within(p.agent.request(acp.methods.agent.session.new, params), o.launch);
        if (r === LATE) {
          this.endUnused(proc);
          return { ok: false, message: `${name} didn't answer.` };
        }
      } catch (error) {
        if (!again && this.keysLeftOut(proc, error)) {
          this.restart(o.machine, o.agent);
          return AGAIN;
        }
        const ways = authActions(p.init, o.launch, o.machine);
        const unshown = watch.unshown ? `\n${unshownOf(name, ways)}` : "";
        if (error instanceof acp.RequestError && error.code === AUTH_REQUIRED) {
          // (not over a sign-in under way, or one that worked since this asked: what that says is newer)
          if (!signingIn(proc) && !proc.retired && this.there.get(thereKey(o.machine, o.agent))?.signIns === signIns)
            this.setAuth(o.machine, o.agent, { signedIn: false, label: null });
          return { ok: false, message: `Sign in to ${name} first.${unshown}`, signIn: ways };
        }
        return { ok: false, message: `${name} couldn't start a chat: ${await this.whyFailed(proc, error)}${unshown}` };
      } finally {
        proc.watches.delete(watch);
      }
      const sessionId = objectOf(r)?.sessionId;
      if (this.disposed) return { ok: false, message: GONE };
      if (!isId(sessionId) || !sessionId || this.chatList.has(chatKeyOf(o.machine, o.agent, sessionId)))
        return { ok: false, message: `${name} didn't start a chat.` };
      const now = this.now();
      const chat = (made = this.newChat(o.machine, o.agent, sessionId, o.cwd, o.launch, env, now));
      chat.proc = proc;
      chat.offers = proc.offers ?? null;
      setUp(chat, r);
      this.options().note(machineKey(o.machine), o.agent, shownOptions(chat.state), true);
      chat.state.state = "idle";
      for (const u of earlyOf(proc, sessionId)) applyUpdate(chat.state, u, now);
      chat.state.config = ownModels(chat.agent, chat.state.config);
      this.chatList.set(chat.key, chat);
      this.record(chat, true);
      this.changed(chat);
      for (const [id, value] of Object.entries(o.config ?? {})) await this.setConfig(chat.key, id, value);
      if (!o.with?.model) await this.serverModel(chat, proc, o.config);
      const { missed, refused } = await this.startWith(chat, o.with ?? {});
      // (its first message not sent nor queued: the chat started, the caller keeps the text and says why. Never sent to
      // another model than the one picked, or in another permission mode)
      const held = !!o.text && missed.some((k) => k !== "effort");
      const sent = o.text && !held ? await this.send(chat.key, o.text, [], o.text, {}, o.files) : null;
      return { ok: true, key: chat.key, ...(sent && !sent.ok ? { unsent: sent.message } : {}), ...(missed.length ? { missed } : {}),
               ...(refused.length ? { refused } : {}), ...(held ? { held } : {}) };
    } finally {
      this.pending--;
      this.unclaim(proc);
      // (busy() may be false now: said)
      if (made) this.changed(made);
      else this.emitter.fire({ type: "agents" });
    }
  }

  /** A chat the agent has (its own, or one Talpy Den started) opened here: session/load (its history replayed into
   * the chat), else session/resume (the agent keeps its history: a note says where it is), else refused. One open
   * already, and its agent running: as it is; its agent ended: started again with the chat's own environment
   * overrides. A Copilot CLI chat VS Code started, while VS Code runs: only once you said so (how.ask), before its
   * agent starts */
  open(machine: Machine, agent: AcpAgentId, sessionId: string, cwd: string, launch: Launch, how: OpenHow = {}): Promise<OpenResult> {
    return this.openChat(machine, agent, sessionId, cwd, launch, {}, how).then((r) => (r.ok ? r : { ...r, message: forClient(r.message, how.client) }));
  }

  /** Whether a process of the agent starts or runs on the machine */
  runs(machine: Machine, agent: AcpAgentId): boolean {
    const m = machineKey(machine);
    for (const p of this.procs.values()) if (p.agent === agent && machineKey(p.machine) === m && p.status !== "gone") return true;
    return false;
  }

  /** The chats with the agent on the machine that work, wait for you, or have a message on its way (toGo) */
  atWorkThere(machine: Machine, agent: AcpAgentId): AcpChatView[] {
    const key = thereKey(machine, agent);
    return [...this.chatList.values()].filter((c) => thereKey(c.machine, c.agent) === key && isAtWork(c)).map((c) => this.viewOf(c));
  }

  /** Whether the host itself asks something of the agent on the machine: a chat it starts or opens, a list, a sign-in */
  usedThere(machine: Machine, agent: AcpAgentId): boolean {
    return this.procsThere(machine, agent).some((p) => p.users > 0);
  }

  /** The names (AcpProcess.name) of the agent's processes on the machine that Talpy Den started, those still ending
   * too; on a host or in a container also those whose end there wasn't seen yet (left.ts) */
  namesThere(machine: Machine, agent: AcpAgentId): string[] {
    const names = [...this.procsThere(machine, agent), ...this.ending].filter((p) => thereKey(p.machine, p.agent) === thereKey(machine, agent))
      .flatMap((p) => p.process?.name ?? []);
    return [...new Set([...names, ...(machine.kind === "remote" ? this.left().of(machine.ident) : [])])];
  }

  /** work done while the agent doesn't run on the machine for Talpy Den: may() is asked first (what's at work there may
   * have changed), then, at once, its processes there are ended (its chats at work stopped as Stop does), and none
   * starts there till work is done (a chat's start meanwhile waits). work gets their names (namesThere), as one on a
   * host may still be ending there. null: may() said no, nothing ended. Throws once the host is gone, with nothing done:
   * a core that quits meanwhile forgets it */
  async without<T>(machine: Machine, agent: AcpAgentId, may: () => boolean, work: (names: string[]) => Promise<T>): Promise<T | null> {
    const key = thereKey(machine, agent);
    while (this.held.has(key)) await this.held.get(key);
    if (this.disposed) throw new Error(CLOSING);
    if (!may()) return null;
    let release = () => undefined as void;
    this.held.set(key, new Promise<void>((done) => (release = done)));
    try {
      const names = this.namesThere(machine, agent);
      await Promise.all(this.atWorkThere(machine, agent).map((c) => this.cancel(c.key).catch(() => undefined)));
      for (const proc of this.procsThere(machine, agent)) {
        if (!proc.process) proc.abort.abort();
        this.endNow(proc);
      }
      await Promise.all([...this.ending].filter((p) => thereKey(p.machine, p.agent) === key).map((p) => exited(p.process!)));
      if (this.disposed) throw new Error(CLOSING);
      return await work(names);
    } finally {
      this.held.delete(key);
      release();
    }
  }

  /** The agents with a process of Talpy Den's on the machine, those still ending too */
  agentsThere(machine: Machine): AcpAgentId[] {
    const m = machineKey(machine);
    return [...new Set([...this.procs.values(), ...this.retired, ...this.ending].filter((p) => machineKey(p.machine) === m).map((p) => p.agent))];
  }

  /** Talpy Den's ids of the chats on a machine (its key) that are in the list (one whose agent ended too), or that a
   * window shows */
  openThere(machine: string): string[] {
    const start = `acp|${machine}|`;
    const shown = [...this.shown.keys()].filter((key) => key.startsWith(start)).map((key) => chatIdOf(key.slice(key.indexOf("|", start.length) + 1)));
    return [...new Set([...[...this.chatList.values()].filter((c) => machineKey(c.machine) === machine).map((c) => c.chatId), ...shown])];
  }

  private procsThere(machine: Machine, agent: AcpAgentId): Proc[] {
    const key = thereKey(machine, agent);
    return [...this.procs.values(), ...this.retired].filter((p) => p.status !== "gone" && thereKey(p.machine, p.agent) === key);
  }

  /** How the agent last started on the machine (a chat's start or open, its list), in this host; none yet. A chat
   * opens again as it started (its record's launch): this is for one with none */
  lastLaunch(machine: Machine, agent: AcpAgentId): Launch | undefined {
    return this.there.get(thereKey(machine, agent))?.launch;
  }

  /** Your message to the chat (pictures only to an agent that takes them; draft: what you wrote, handed back should it
   * not go): sent now when the agent is idle, else queued till its turn ends (one sent after a Stop, while the stopped
   * turn's end is still to come: as it ends); a chat whose agent ended starts it again and opens the chat first. Done
   * once it's sent or queued (not when the turn ends). One that couldn't be opened (its command needs your yes again,
   * the agent didn't start), or that a Stop met as it waited for that open: not kept, the caller has it to send again
   * (it would go twice); one queued meanwhile is handed back. how: the open's, as open's. files: those the message names,
   * which go as links */
  async send(key: string, text: string, pictures: Picture[] = [], draft = text, how: OpenHow = {}, files: FileLink[] = []): Promise<{ ok: boolean; queued: boolean; message: string }> {
    const chat = this.chatList.get(key);
    if (!chat || this.disposed) return { ok: false, queued: false, message: GONE };
    if (!text.trim() && !pictures.length) return { ok: false, queued: false, message: "Write a message first." };
    if (pictures.length && chat.offers && !chat.offers.image) return { ok: false, queued: false, message: noPictures(chat) };
    const mine: Queued = { text, pictures, files, draft };
    chat.queue.push(mine);
    // (an ask of no turn just answered: it waits for the turn that goes on then, while the agent runs)
    if (chat.prompting || chat.opening || (chat.goingOn && chat.proc?.status === "running") || AT_WORK.has(chat.state.state)) {
      this.changed(chat);
      return { ok: true, queued: true, message: QUEUED };
    }
    if (chat.proc?.status !== "running") {
      mine.opening = true;
      this.changed(chat);
      const r = await this.openChat(chat.machine, chat.agent, chat.sessionId, chat.state.cwd, chat.launch, chat.env, how);
      mine.opening = false;
      if (!r.ok) {
        const at = chat.queue.indexOf(mine);
        if (at >= 0) chat.queue.splice(at, 1);
        this.handBack(chat);
        this.changed(chat);
        return { ok: false, queued: false, message: forClient(r.message, how.client) };
      }
      if (chat.closed || this.disposed) return { ok: false, queued: false, message: GONE };
      if (mine.notSent) return { ok: false, queued: false, message: mine.notSent }; // (Stop and Quit as it opened, say: no turn starts)
    }
    // (said as it is: sent now, the oldest, or by the open's end already; else it waits, behind one sent while the chat
    // opened, say)
    this.next(chat);
    return chat.queue.includes(mine) ? { ok: true, queued: true, message: QUEUED } : { ok: true, queued: false, message: "" };
  }

  /** Stops the agent's turn: what was queued handed back (Talpy Chat's box), its open asks answered cancelled, then
   * session/cancel. The turn ends when the agent says so, stopped ("Stopped.", and a stopped turn to the notifiers,
   * never a finished one), even if the agent says it ended its turn (end_turn: ACP wants cancelled, but an agent may
   * answer the prompt as it was ending) or answers with an error of its own (an aborted call); a message sent before
   * then goes as it ends. A Stop of an ask of no turn hands back what was queued too. A chat with no turn whose message
   * is about to go (it opens, or its ask of no turn was just answered): that message is handed back (one whose send
   * waits for the open: that send says so), what its agent asked as it opens is cancelled, and no turn starts (Stop and
   * Quit) */
  async cancel(key: string): Promise<void> {
    const chat = this.chatList.get(key);
    if (!chat) return;
    if (!chat.prompting && (chat.opening || !chat.asks.size)) {
      if (!toGo(chat) && !chat.asks.size) return;
      this.notSent(chat, STOPPED_FIRST);
      if (chat.goingOn) clearImmediate(chat.goingOn);
      chat.goingOn = null;
      this.settleAll(chat);
      this.changed(chat);
      return;
    }
    const p = this.running(chat);
    if (!p) return;
    const back = chat.queue.length;
    this.handBack(chat);
    await this.stopTurn(chat, p, back !== chat.queue.length);
  }

  /** Stop and Send: the agent's turn stopped as cancel does, but the messages queued stay, and the oldest goes as that
   * turn ends (turnDone), so nothing is lost on its way: not should the agent never answer the Stop, or end (it's handed
   * back then). Nothing queued any more (it went as the turn ended meanwhile), or a chat still opening: nothing done */
  async stopAndSend(key: string): Promise<void> {
    const chat = this.chatList.get(key);
    const p = chat && this.running(chat);
    if (!p || chat.opening || !chat.queue.length) return;
    if (chat.prompting) return chat.stopping ? undefined : this.stopTurn(chat, p, false); // (stopping already: it goes as that ends)
    if (!chat.asks.size) return; // (on its way)
    this.goOnSoon(chat);
    this.settleAll(chat);
  }

  // (its open asks answered cancelled, then session/cancel; changed: whether its watchers are to be told of more)
  private async stopTurn(chat: Chat, p: AcpProcess, changed: boolean): Promise<void> {
    const { turns, prompting } = chat;
    if (prompting) {
      chat.stopping = true;
      this.stopDeadline(chat, turns);
    }
    this.settleAll(chat);
    if (changed) this.changed(chat);
    // (their answers go first: the SDK writes them in the microtasks before this)
    await new Promise<void>((done) => setImmediate(done));
    // (the turn it was for ended meanwhile, and your next message may have started another: that one isn't stopped)
    if (chat.turns !== turns || chat.prompting !== prompting || chat.closed) return;
    // (done once it's written, or a Stop's time is up: one that reads nothing more, but isn't ended (stopDeadline), never
    // takes it)
    await this.within(p.agent.notify(acp.methods.agent.session.cancel, { sessionId: chat.sessionId }).catch(() => undefined), undefined, this.stopMs());
  }

  private settleAll(chat: Chat): void {
    for (const open of [...chat.asks.values()]) {
      open.settle(null);
      this.closeAsk(open, "cancelled");
    }
  }

  /** Your queued messages taken back, as you wrote them: the one at index among those waiting (queued), else every one
   * waiting and every one handed back; never one whose send waits for the chat's open (that send has it, and says how
   * it went). None: nothing was there (one that went meanwhile) */
  unqueue(key: string, index?: number): string[] {
    const chat = this.chatList.get(key);
    if (!chat) return [];
    const waiting = chat.queue.filter((q) => !q.opening);
    const out = index === undefined ? waiting : Number.isInteger(index) && index >= 0 && index < waiting.length ? [waiting[index]] : [];
    const taken = [...(index === undefined ? chat.handedBack.splice(0) : []), ...out].map((q) => q.draft);
    if (out.length) chat.queue.splice(0, chat.queue.length, ...chat.queue.filter((q) => !out.includes(q)));
    if (taken.length) {
      this.changed(chat);
      this.idleCheck(chat.proc);
    }
    return taken;
  }

  /** A send's message that didn't go, as you wrote it, which its caller can't put back in a box: its window went as the
   * send waited for the chat's open (Stop and Quit). Kept for Talpy Chat's box as one handed back (takeBack), after
   * those there; a closed chat's till taken. Not an agent's chat's key, or nothing written: nothing kept */
  keep(key: string, draft: string): void {
    if (this.disposed || !draft.trim() || !key.startsWith("acp|")) return;
    const q: Queued = { text: draft, pictures: [], files: [], draft };
    const chat = this.chatList.get(key);
    if (!chat) {
      this.leftBack.set(key, [...(this.leftBack.get(key) ?? []), q]);
      return;
    }
    chat.handedBack.push(q);
    this.changed(chat);
  }

  /** The messages handed back (they didn't go: a Stop, a failed turn, the agent's end, an open that failed), as you
   * wrote them, oldest first: taken, for Talpy Chat's box */
  takeBack(key: string): string[] {
    const chat = this.chatList.get(key);
    if (!chat) {
      const left = this.leftBack.get(key);
      this.leftBack.delete(key);
      return left?.map((q) => q.draft) ?? [];
    }
    if (!chat.handedBack.length) return [];
    const taken = chat.handedBack.splice(0).map((q) => q.draft);
    this.changed(chat);
    return taken;
  }

  /** Answers an ask: optionId one of its options (a form's: "accept", with answers, or "decline"), null to cancel it.
   * The first answer wins: one to an ask answered or gone is refused, "Already answered". An ask of no turn: cancelled,
   * it's a Stop of that ask (what was queued is handed back); the last one answered, a message sent while it waited
   * goes once the answer is written (an agent may take a new prompt as an interrupt of what it asked). of: the row it's
   * answered from, where that names the ask itself: only an ask of that chat, on its machine */
  answer(askId: string, optionId: string | null, answers?: Answers, of?: Pick<ChatRef, "host" | "chatId">): { ok: boolean; message: string } {
    const open = this.asks.get(askId);
    if (!open || (of && (machineKey(open.chat.machine) !== (of.host ?? "") || open.chat.chatId !== of.chatId))) return { ok: false, message: ANSWERED };
    const refused = open.settle(optionId, answers);
    if (refused) return { ok: false, message: refused };
    const chat = open.chat;
    if (!chat.prompting && optionId === null) this.handBack(chat);
    else if (!chat.prompting && chat.asks.size === 1 && chat.queue.length) this.goOnSoon(chat);
    this.closeAsk(open, optionId === null ? "cancelled" : "answered");
    return { ok: true, message: "" };
  }

  // What's queued goes on after the moment the SDK takes to write the answer just given (its microtasks), the chat at
  // work meanwhile (toGo); one that can't go then is told, so the host's watchers see nothing at work. (The agent's end
  // meanwhile ends the moment: ended)
  private goOnSoon(chat: Chat): void {
    if (chat.goingOn) clearImmediate(chat.goingOn);
    chat.goingOn = setImmediate(() => {
      chat.goingOn = null;
      this.next(chat);
      if (!chat.prompting && !chat.closed && !this.disposed) this.changed(chat);
    });
  }

  /** One of the chat's session config options set (session/set_config_option); the agent's answer is its new set. Its list
   * of models beside them (MODEL_OPTION): session/set_model, which answers nothing */
  async setConfig(key: string, id: string, value: string | boolean): Promise<{ ok: boolean; message: string }> {
    const chat = this.chatList.get(key);
    if (!chat) return { ok: false, message: GONE };
    const proc = chat.proc;
    const p = this.running(chat);
    if (!proc || !p) return { ok: false, message: NOT_RUNNING };
    const sessionId = chat.sessionId;
    const was = chat.state.config;
    const models = id === MODEL_OPTION && modelOption(chat.state) === chat.state.models ? chat.state.models : null;
    try {
      if (models) {
        await p.agent.request(SET_MODEL, { sessionId, modelId: value });
        chat.state.models = { ...models, value } as ChatConfigOption;
        chat.yours.set(id, value);
        this.changed(chat);
        return { ok: true, message: "" };
      }
      const params: acp.SetSessionConfigOptionRequest =
        typeof value === "boolean" ? { sessionId, configId: id, type: "boolean", value } : { sessionId, configId: id, value };
      const r = await p.agent.request(acp.methods.agent.session.setConfigOption, params);
      setUp(chat, r);
      // (an answer that leaves its options out, and no update of them: this one is as set)
      if (chat.state.config === was) chat.state.config = was.map((o) => (o.id === id ? ({ ...o, value } as typeof o) : o));
      chat.yours.set(id, value);
      this.changed(chat);
      return { ok: true, message: "" };
    } catch (error) {
      return { ok: false, message: `${nameOf(chat.agent)} didn't take it: ${await this.whyFailed(proc, error)}` };
    }
  }

  /** The chat's mode set (session/set_mode) */
  async setMode(key: string, modeId: string): Promise<{ ok: boolean; message: string }> {
    const chat = this.chatList.get(key);
    if (!chat) return { ok: false, message: GONE };
    const proc = chat.proc;
    const p = this.running(chat);
    if (!proc || !p) return { ok: false, message: NOT_RUNNING };
    try {
      await p.agent.request(acp.methods.agent.session.setMode, { sessionId: chat.sessionId, modeId });
      chat.state.mode = modeId;
      chat.yours.set(MODE_OPTION, modeId);
      this.changed(chat);
      return { ok: true, message: "" };
    } catch (error) {
      return { ok: false, message: `${nameOf(chat.agent)} didn't take it: ${await this.whyFailed(proc, error)}` };
    }
  }

  /** The chat leaves the list: its asks cancelled, its turn stopped, what was queued handed back (kept till taken:
   * takeBack; one whose send waits for its open: that send has it), its record written, then session/close where the
   * agent offers it (closeThere; one being opened: once it's open) */
  async close(key: string): Promise<void> {
    const chat = this.chatList.get(key);
    if (!chat) return;
    for (const open of [...chat.asks.values()]) {
      open.settle(null);
      this.closeAsk(open, "cancelled");
    }
    const proc = chat.proc;
    const p = chat.opening ? undefined : this.running(chat); // (one being opened: its open closes it, reopen)
    const working = chat.prompting;
    this.logTurn(chat, "cancelled");
    chat.closed = true;
    clearTimeout(chat.stopTimer);
    chat.stopTimer = undefined;
    this.handBack(chat);
    chat.queue.length = 0;
    if (chat.handedBack.length) this.leftBack.set(key, [...(this.leftBack.get(key) ?? []), ...chat.handedBack.splice(0)]); // (moved: kept once)
    chat.state.state = "closed";
    this.record(chat, true);
    this.chatList.delete(key);
    this.changed(chat);
    if (p && proc) {
      proc.users++;
      try {
        await this.closeThere(proc, p, chat.sessionId, working);
      } finally {
        this.unclaim(proc);
      }
    }
  }

  // A chat's session closed at its agent, where it offers that, its turn stopped first (working). An agent that doesn't
  // take it within a Stop's time (it may read nothing more) is given up on, as one that doesn't answer a list is
  private async closeThere(proc: Proc, p: AcpProcess, sessionId: string, working: boolean): Promise<void> {
    const told = async () => {
      if (working) await p.agent.notify(acp.methods.agent.session.cancel, { sessionId }).catch(() => undefined);
      if (proc.offers?.close) await p.agent.request(acp.methods.agent.session.close, { sessionId }).catch(() => undefined);
    };
    if ((await this.within(told(), undefined, this.stopMs())) === LATE) this.endUnused(proc);
  }

  /** The chats the agent lists (session/list, every page up to LIST_MAX), in cwd when given; [] when it doesn't offer
   * a list. One that couldn't be asked (refused, the host disposed, the agent not started, an answer that failed, or
   * none within a chat's start's time: its process then ended unless something else uses it) rejects, never an empty
   * list: what it listed before stays as it was */
  async listSessions(machine: Machine, agent: AcpAgentId, launch: Launch, cwd?: string): Promise<{ sessionId: string; cwd: string; title: string | null; updatedAt: number | null }[]> {
    if (this.disposed) throw new Error("The agents have stopped.");
    const refused = this.refusal(machine, agent, launch, {});
    if (refused) throw new Error(refused);
    const proc = this.claim(machine, agent, launch, {});
    try {
      const p = await proc.ready;
      if (!proc.offers?.list) return [];
      const out: { sessionId: string; cwd: string; title: string | null; updatedAt: number | null }[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < LIST_PAGES && out.length < LIST_MAX; page++) {
        const answer = await this.within(p.agent.request(acp.methods.agent.session.list, { ...(cwd ? { cwd } : {}), ...(cursor ? { cursor } : {}) }), launch);
        if (answer === LATE) {
          this.endUnused(proc);
          throw new Error(`${nameOf(agent)} didn't answer.`);
        }
        const r = objectOf(answer);
        for (const s of Array.isArray(r?.sessions) ? r.sessions : []) {
          const listed = listedOf(s);
          if (listed) out.push(listed);
        }
        cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
        if (!cursor) break;
      }
      return out.slice(0, LIST_MAX);
    } finally {
      this.unclaim(proc);
    }
  }

  /** A chat deleted by its agent (session/delete), for good: not one of the list (close it first), nor one may() says no
   * to as it's about to be asked, nor where the agent doesn't offer it. ok: the agent said so; whether the chat is gone,
   * its store says. Rejects where the agent couldn't be asked (as listSessions) */
  async deleteSession(machine: Machine, agent: AcpAgentId, launch: Launch, sessionId: string, cwd: string,
                      may: () => boolean = () => true): Promise<{ ok: true } | { ok: false; why: "open" | "unoffered" | "refused" }> {
    if (this.disposed) throw new Error("The agents have stopped.");
    const refused = this.refusal(machine, agent, launch, {});
    if (refused) throw new Error(refused);
    const proc = this.claim(machine, agent, launch, {});
    try {
      const p = await proc.ready;
      if (!proc.offers?.delete) return { ok: false, why: "unoffered" };
      if (this.chatList.has(chatKeyOf(machine, agent, sessionId)) || !may()) return { ok: false, why: "open" };
      // (Qwen Code looks for the chat by the folder it was made in, as the request's _meta names it)
      const answer = await this.within(p.agent.request(acp.methods.agent.session.delete, { sessionId, ...(cwd ? { _meta: { cwd } } : {}) }).then(() => true, (e: unknown) => {
        if (e instanceof acp.RequestError) return false;
        throw e;
      }), launch);
      if (answer === LATE) {
        this.endUnused(proc);
        throw new Error(`${nameOf(agent)} didn't answer.`);
      }
      return answer ? { ok: true } : { ok: false, why: "refused" };
    } finally {
      this.unclaim(proc);
    }
  }

  /** Signs in to the agent on the machine, one of its ways (signInActions'). agent: authenticate {methodId} on its
   * process there (started as it last was, if it isn't running), a link it asks to open meanwhile shown through link
   * (none: declined; one still shown as the sign-in ends: declined then); done once the agent answered, or after
   * SIGN_IN_TIMEOUT_MS: that process ended (a sign-in left waiting ends with it), unless a chat on it works, waits,
   * starts, has a queued message on its way (toGo) or can't be without it (livesThere; then it's kept, and a retry
   * authenticates again there). terminal (once its command ran in a terminal, or as it opens where its end can't be
   * seen), and env on a host: its processes there are retired (each holds the sign-in and the environment it started
   * with), so its next start reads the new ones. env's message says what to set: here, in Talpy Den's environment, which its
   * agents' get as it starts (so restart it); on a host or in a container, in ~/.profile there, which a start there
   * reads them from (by name: keyNamesOf) */
  async signIn(machine: Machine, agent: AcpAgentId, a: AuthAction, link?: (l: SignInLink) => Promise<boolean>): Promise<{ ok: boolean; message: string }> {
    if (this.disposed) return { ok: false, message: GONE };
    const name = nameOf(agent);
    if (a.kind === "env") {
      if (machine.kind === "here") return { ok: true, message: envStep(wordList(a.vars), this.deps.runsIn) };
      this.restart(machine, agent);
      return { ok: true, message: `Set ${wordList(a.vars)} in ~/.profile ${hostWhere(machine.ident)}, then start a chat again.` };
    }
    if (a.kind === "terminal") {
      this.restart(machine, agent);
      return { ok: true, message: "" };
    }
    const there = this.there.get(thereKey(machine, agent));
    if (!there) return { ok: false, message: `Start a chat with ${name} first.` };
    const refused = this.refusal(machine, agent, there.launch, there.env);
    if (refused) return { ok: false, message: refused };
    const proc = this.claim(machine, agent, there.launch, there.env);
    if (signingIn(proc)) {
      this.unclaim(proc);
      return { ok: false, message: `Signing in to ${name} is under way.` };
    }
    const params = { methodId: a.methodId };
    let over!: () => void;
    const watch: AskWatch = { params, signIn: true, link, unshown: false, over: new Promise<false>((done) => (over = () => done(false))) };
    proc.watches.add(watch);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      let p: AcpProcess;
      try {
        p = await proc.ready;
      } catch (error) {
        return { ok: false, message: startFailed(error, name) };
      }
      const late = new Promise<false>((done) => {
        timer = setTimeout(() => done(false), this.deps.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS);
        timer.unref?.();
      });
      try {
        if (!(await Promise.race([p.agent.request(acp.methods.agent.authenticate, params).then(() => true), late]))) {
          // (a chat at work on it, or a start or list under way on it, keeps it: its lock goes, so a retry
          // authenticates again there; else it ends)
          if (!this.atWorkOn(proc) && this.workLeft(proc) <= 0 && !this.livesThere(proc) && proc.users <= 1) this.endNow(proc);
          return { ok: false, message: `Signing in to ${name} timed out.` };
        }
      } catch (error) {
        return { ok: false, message: `${name} didn't sign in: ${await this.whyFailed(proc, error)}${watch.unshown ? `\n${unshownOf(name, there.actions)}` : ""}` };
      }
      if (this.disposed) return { ok: false, message: GONE };
      there.signIns++;
      this.setAuth(machine, agent, { signedIn: true, label: this.authState(machine, agent).label });
      if (proc.offers?.authStatus) void this.readAuth(proc, p);
      return { ok: true, message: "" };
    } finally {
      clearTimeout(timer);
      over();
      proc.watches.delete(watch);
      this.unclaim(proc);
    }
  }

  /** What the agent on the machine says of its sign-in, as its processes there last said (not known: nulls). The
   * label is for display only: never log it */
  authState(machine: Machine, agent: AcpAgentId): AuthState {
    return { ...(this.there.get(thereKey(machine, agent))?.auth ?? UNKNOWN_AUTH) };
  }

  /** The agent's ways to sign in on the machine, as its last initialize there offered them (none started yet: none) */
  signInActions(machine: Machine, agent: AcpAgentId): AuthAction[] {
    return structuredClone(this.there.get(thereKey(machine, agent))?.actions ?? []);
  }

  /** The agent's ways to sign in on the machine (signInActions'), its process started with launch first when it hasn't
   * run there yet (the Agents page's Sign In…, before any chat with it); why not when it can't start (a yes it needs
   * first, a start that failed) */
  async signInWays(machine: Machine, agent: AcpAgentId, launch: Launch): Promise<{ ok: true; ways: AuthAction[] } | { ok: false; message: string }> {
    if (this.disposed) return { ok: false, message: "The agents have stopped." };
    const known = this.signInActions(machine, agent);
    if (known.length) return { ok: true, ways: known };
    const refused = this.refusal(machine, agent, launch, {});
    if (refused) return { ok: false, message: `${refused}.` };
    const proc = this.claim(machine, agent, launch, {});
    try {
      await proc.ready;
    } catch (error) {
      return { ok: false, message: startFailed(error, nameOf(agent)) };
    } finally {
      this.unclaim(proc);
    }
    return { ok: true, ways: this.signInActions(machine, agent) };
  }

  /** The agent started with launch on the machine, or found running there, to see that it starts (the Agents page's Run
   * with npx): the version it says it is ("": it says none), or why it doesn't start */
  async checkStart(machine: Machine, agent: AcpAgentId, launch: Launch): Promise<{ ok: true; version: string } | { ok: false; message: string }> {
    if (this.disposed) return { ok: false, message: GONE };
    const refused = this.refusal(machine, agent, launch, {});
    if (refused) return { ok: false, message: `${refused}.` };
    const proc = this.claim(machine, agent, launch, {});
    try {
      await proc.ready;
      return { ok: true, version: proc.offers?.agentInfo?.version ?? "" };
    } catch (error) {
      return { ok: false, message: startFailed(error, nameOf(agent)) };
    } finally {
      this.unclaim(proc);
    }
  }

  /** Whether the agent offers to sign out on the machine (its last initialize there) */
  canSignOut(machine: Machine, agent: AcpAgentId): boolean {
    return !!this.there.get(thereKey(machine, agent))?.logout;
  }

  /** Whether the agent gives an earlier chat's messages on the machine as it opens one again (its last initialize there;
   * undefined: it hasn't started there yet) */
  givesHistory(machine: Machine, agent: AcpAgentId): boolean | undefined {
    return this.there.get(thereKey(machine, agent))?.load;
  }

  /** The agent signs out on the machine (its own login there, which its own terminal uses too), its process there
   * started as it last was if it isn't running; then its processes there are retired, so its next start reads that. Not
   * while one of its chats there is at work */
  async signOut(machine: Machine, agent: AcpAgentId): Promise<{ ok: boolean; message: string }> {
    if (this.disposed) return { ok: false, message: GONE };
    const name = nameOf(agent);
    const there = this.there.get(thereKey(machine, agent));
    if (!there?.logout) return { ok: false, message: `${name} doesn't offer to sign out.` };
    const refused = this.refusal(machine, agent, there.launch, there.env);
    if (refused) return { ok: false, message: `${refused}.` };
    const proc = this.claim(machine, agent, there.launch, there.env);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      let p: AcpProcess;
      try {
        p = await proc.ready;
      } catch (error) {
        return { ok: false, message: startFailed(error, name) };
      }
      if (this.atWorkThere(machine, agent).length) return { ok: false, message: `A chat with ${name} is at work there. Stop it first, or wait until it's done.` };
      const late = new Promise<false>((done) => {
        timer = setTimeout(() => done(false), SIGN_OUT_TIMEOUT_MS);
        timer.unref?.();
      });
      try {
        if (!(await Promise.race([p.agent.request(acp.methods.agent.logout, {}).then(() => true), late]))) return { ok: false, message: `Signing out of ${name} timed out.` };
      } catch (error) {
        return { ok: false, message: `${name} didn't sign out: ${await this.whyFailed(proc, error)}` };
      }
      this.restart(machine, agent);
      this.setAuth(machine, agent, { signedIn: false, label: null }); // (known, where a restart forgets it)
      return { ok: true, message: "" };
    } finally {
      clearTimeout(timer);
      this.unclaim(proc);
    }
  }

  /** A window shows the chat: its agent's process doesn't end for being idle till every such Disposable is disposed */
  showing(key: string): Disposable {
    this.shown.set(key, (this.shown.get(key) ?? 0) + 1);
    this.idleCheck(this.chatList.get(key)?.proc);
    let done = false;
    return {
      dispose: () => {
        if (done) return;
        done = true;
        const n = (this.shown.get(key) ?? 1) - 1;
        if (n > 0) this.shown.set(key, n);
        else this.shown.delete(key);
        this.idleCheck(this.chatList.get(key)?.proc);
      },
    };
  }

  /** The chats on a machine (its key: "" this computer) you hid, as the dashboard last made its rows: one its agent can't
   * bring back keeps its process no longer (livesThere) */
  hide(machine: string, keys: readonly string[]): void {
    const was = this.hidden.get(machine);
    if ((was?.size ?? 0) === keys.length && keys.every((k) => was?.has(k))) return;
    this.hidden.set(machine, new Set(keys));
    for (const c of this.chatList.values()) if (machineKey(c.machine) === machine) this.idleCheck(c.proc);
  }

  /** A chat working, waiting or starting, or with a queued message on its way (toGo: not one handed back), or whose agent
   * worked on between turns within the idle time; a start under way. Not a chat whose agent didn't answer a Stop (till its
   * next turn starts) */
  busy(): boolean {
    if (this.pending > 0) return true;
    for (const c of this.chatList.values())
      if (!c.unanswered && (c.prompting || toGo(c) || AT_WORK.has(c.state.state) || (c.proc?.status === "running" && this.leftOf(c) > 0))) return true;
    return false;
  }

  /** Every agent process ended, the chats let go of (what of their records wasn't written yet, written once more) */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.recordsFile) for (const c of this.chatList.values()) if (c.unrecorded) this.record(c, true);
    for (const c of this.chatList.values()) {
      clearTimeout(c.stopTimer);
      this.logTurn(c, "ended");
    }
    for (const open of this.asks.values()) open.drop();
    this.asks.clear();
    for (const proc of [...this.procs.values(), ...this.retired]) {
      clearTimeout(proc.idleTimer);
      proc.abort.abort();
      proc.process?.dispose();
      try {
        this.dropConfig(proc, true);
      } catch {
        // (left in the state folder: no key in it)
      }
    }
    this.procs.clear();
    this.retired.clear();
    this.chatList.clear();
    this.leftBack.clear();
    this.shown.clear();
    this.there.clear();
    this.emitter.dispose();
  }

  private viewOf(c: Chat): AcpChatView {
    return {
      key: c.key,
      machine: c.machine,
      agent: c.agent,
      chatId: c.chatId,
      state: c.state,
      asks: [...c.asks.values()].map((a) => a.ask),
      queued: c.queue.filter((q) => !q.opening).map((q) => q.text),
      ...(toGo(c) ? { toGo: true as const } : {}),
      handedBack: c.handedBack.length,
      process: c.proc && c.proc.status !== "gone" ? c.proc.status : "gone",
      offers: c.offers,
      ...(c.startedAt ? { began: c.startedAt } : {}),
    };
  }

  private changed(chat: Chat): void {
    this.emitter.fire({ type: "changed", chatKey: chat.key });
  }

  // (one closed with messages handed back, opened again: it has them back, still to take)
  private newChat(machine: Machine, agent: AcpAgentId, sessionId: string, cwd: string, launch: Launch, env: Record<string, string>, startedAt: number): Chat {
    const key = chatKeyOf(machine, agent, sessionId);
    const handedBack = this.leftBack.get(key) ?? [];
    this.leftBack.delete(key);
    return {
      key, machine, agent, sessionId, chatId: chatIdOf(sessionId),
      state: newChatState(sessionId, cwd, this.now()), launch, env, proc: null, offers: null, asks: new Map(), queue: [],
      handedBack, prompting: false, yours: new Map(), turns: 0, stopping: false, goingOn: null, replayed: false, startedAt, recordedAt: -Infinity,
      unrecorded: false, closed: false,
    };
  }

  // The chat's agent's process, when it runs
  private running(chat: Chat): AcpProcess | undefined {
    return chat.proc?.status === "running" ? chat.proc.process : undefined;
  }

  // What to allow before the launch may run with these overrides (Consent: a found command asked about first, at its
  // path; a package runner's launch; the risky names of its environment's, its own and the chat's, whatever the
  // launch), else null
  private refusal(machine: Machine, agent: AcpAgentId, launch: Launch, env: Record<string, string>): string | null {
    const id = consentIdOf(agent);
    const names = Object.keys({ ...launch.env, ...env });
    this.consentFile ??= new Consent(join(this.deps.stateDir, CONSENT_FILE));
    if (launch.kind === "own" && askFirst(launch.argv[0] ?? "", machine, this.deps.env) && !this.consentFile.commandAllowed(id, launch.argv[0] ?? "")) return ALLOW_FOUND;
    if (this.consentFile.allowed(id, registryAgent(id)?.version ?? "", launch.kind, names)) return null;
    const risky = names.filter((k) => RISKY_ENV.test(k)).sort().join(", ");
    if (!risky) return allowFirst(launch.kind);
    return launch.kind === "npx" || launch.kind === "uvx" ? `Allow this command and ${risky} first` : `Allow ${risky} for this agent first`;
  }

  // The process for (machine, agent, its command, env): the one starting or running, else one started; in use (not idle)
  // till unclaim
  private claim(machine: Machine, agent: AcpAgentId, launch: Launch, env: Record<string, string>, servers?: readonly ModelServer[]): Proc {
    const all = { ...launch.env, ...env };
    const key = processKeyOf(machine, agent, launch.argv, all);
    const there = this.thereOf(machine, agent);
    there.launch = launch;
    there.env = env;
    let proc = this.procs.get(key);
    if (!proc || proc.status === "gone") {
      // (its own keys there by name, as its last start there offered ways to sign in: read from ~/.profile there)
      const profileVars = machine.kind === "remote" ? keyNamesOf(there.actions) : [];
      const made: Proc = (proc = { key, machine, agent, profileVars, status: "starting", ready: undefined!, users: 0, abort: new AbortController(), early: new Map(), earlyChars: 0, watches: new Set() });
      this.procs.set(key, made);
      const handlers: ClientHandlers = {
        update: (n) => this.updated(made, n),
        permission: (r, signal) => this.permission(made, r, signal),
        elicitation: (r, signal) => this.elicitation(made, r, signal),
        authStatus: (n) => this.authSaid(made, n),
      };
      const spec = { machine, agentId: agent, argv: launch.argv, env: all, firstRun: launch.needsYes, ...(profileVars.length ? { profileVars } : {}) };
      // (a model server's agent: its key, its config and its model first; the key not enumerable on what it starts
      // with, so a spec logged or inspected whole never shows it)
      const server = serverIdOf(agent);
      const run = () => (server ? this.serverRunOf(machine, server, launch, servers) : Promise.resolve(null));
      const held = this.held.get(thereKey(machine, agent)); // (without: it starts once that's done)
      made.ready = (held ? held.then(run) : run()).then((run) => {
        if (run) {
          made.model = run.model;
          made.configPath = run.configPath;
        }
        if (made.abort.signal.aborted) throw new Error("The agent's start was canceled.");
        // (OpenCode as the start found it: your own, or Talpy Den's copy in its place)
        const start = run ? { ...spec, ...(run.program ? { argv: [run.program, ...spec.argv.slice(1)] } : {}), env: { ...spec.env, ...run.env },
          ...(run.config ? { config: run.config } : {}) } : spec;
        if (run) Object.defineProperty(start, "secretEnv", { value: run.secretEnv, enumerable: false });
        return AcpProcess.start(start, handlers, { env: this.deps.env, backendJson: this.deps.backendJson, log: this.deps.log, signal: made.abort.signal, left: this.left() });
      }).then(
        (p) => {
          made.process = p;
          if (this.disposed) {
            p.dispose();
            this.dropConfig(made);
            throw new Error("The agent's start was canceled.");
          }
          made.offers = offersOf(p.init);
          made.status = "running";
          this.thereOf(machine, agent).actions = authActions(p.init, launch, machine);
          this.thereOf(machine, agent).logout = made.offers.logout;
          this.thereOf(machine, agent).load = made.offers.load;
          p.onExit((why) => this.ended(made, why));
          if (made.offers.authStatus) void this.readAuth(made, p);
          this.emitter.fire({ type: "agents" });
          return p;
        },
        (error) => {
          made.status = "gone";
          this.forget(made);
          this.dropConfig(made);
          // (Talpy Den's copy of OpenCode there, updated by another window, say: looked for again at the next start)
          if (machine.kind === "remote" && isCopyOn(machine, launch.argv[0] ?? "", this.deps.env)) staleFound(machine);
          throw error;
        },
      );
      made.ready.catch(() => undefined); // (its claimers see how it failed)
    }
    proc.users++;
    clearTimeout(proc.idleTimer);
    proc.idleTimer = undefined;
    return proc;
  }

  // How a model server's agent starts on the machine (opencode.ts serverRun), or why it can't: the server as servers
  // has it (the window's that starts it), else as deps.servers() has it; and, beside it, the OpenCode it starts with
  // (ownOpenCode.ts: the launch's own OpenCode at a version that may run it, else Talpy Den's copy there, else none:
  // refused). Its config written before that refusal is removed
  private async serverRunOf(machine: Machine, serverId: string, launch: Launch, servers?: readonly ModelServer[]): Promise<ServerRun> {
    if (!this.deps.servers) throw new ServerRunError("Model servers aren't available here.");
    nameServerAgents(servers ?? this.deps.servers.servers());
    const program = launch.kind === "own" && launch.argv[0] ? openCodeFor(machine, launch.argv[0], this.deps) : Promise.resolve(null);
    const [run, opencode] = await Promise.allSettled([serverRun(machine, serverId, this.deps.stateDir, this.deps.servers, servers), program]);
    if (run.status === "rejected") throw run.reason;
    if (opencode.status === "rejected") {
      if (run.value.configPath) await removeRunConfig(this.deps.stateDir, run.value.configPath).catch(() => undefined);
      throw opencode.reason;
    }
    if (opencode.value && opencode.value.path !== launch.argv[0]) run.value.program = opencode.value.path;
    return run.value;
  }

  // A model server's agent's config here removed, as its process ended or didn't start (sync: as the host ends, before
  // the core does)
  private dropConfig(proc: Proc, sync = false): void {
    const path = proc.configPath;
    if (!path) return;
    proc.configPath = undefined;
    if (sync) {
      if (path.startsWith(join(this.deps.stateDir, "agents") + "/")) rmSync(path, { force: true });
    } else void removeRunConfig(this.deps.stateDir, path).catch(() => undefined);
  }

  // A model server's agent's new chat on the model its process started for (its session's model option, unless the
  // start set one: OpenCode takes a project's own model over its config's)
  private async serverModel(chat: Chat, proc: Proc, config: StartChat["config"]): Promise<void> {
    const model = proc.model;
    const option = chat.state.config?.find((c) => c.id === "model" || c.category === "model");
    if (!model || !option || option.type !== "select" || option.value === model || config?.[option.id] !== undefined) return;
    if (modelsLate(chat.agent, option) || option.options?.some((c) => c.value === model)) await this.setConfig(chat.key, option.id, model);
    chat.yours.delete(option.id); // (not yours)
  }

  // The model, effort and mode a chat starts with (the model first: an agent may offer other efforts for another
  // model): those the agent doesn't offer (any more), or didn't take (refused: these alone)
  private async startWith(chat: Chat, w: Partial<StartsWith>): Promise<{ missed: OptionKind[]; refused: OptionKind[] }> {
    const missed: OptionKind[] = [];
    const refused: OptionKind[] = [];
    for (const kind of OPTION_KINDS) {
      const value = kind === "model" && w.model ? modelValue(chat.agent, w.model) : w[kind];
      if (!value) continue;
      const o = optionOfKind(shownOptions(chat.state), kind);
      if (o?.value === value) continue;
      if (!o || !(o.options?.some((c) => c.value === value) || (kind === "model" && modelsLate(chat.agent, o)))) {
        missed.push(kind);
        continue;
      }
      const set = o.id === MODE_OPTION && !chat.state.config.some((x) => x.id === MODE_OPTION) ? await this.setMode(chat.key, value)
        : await this.setConfig(chat.key, o.id, value);
      // (taken, but its answer still has another one: not taken)
      if (set.ok && optionOfKind(shownOptions(chat.state), kind)?.value === value) continue;
      missed.push(kind);
      refused.push(kind);
    }
    return { missed, refused };
  }

  // What you set in the chat (its model, first: an agent may offer other efforts for another; its effort, its mode, its
  // other options), set again as it opens again: an agent may keep it only in its process, and comes back with its own.
  // Only what the chat showed till then (shown) as you had set it, so never a mode that asks less than that one, where
  // the agent's answer has another value or says none, while it offers yours. What it's without now, as its options name
  // it; held: more than its effort, so your message doesn't go (as a start's: startWith)
  private async setAgain(chat: Chat, shown: readonly ChatConfigOption[], answer: unknown): Promise<{ without: string[]; held: boolean }> {
    const said = objectOf(answer);
    const without: string[] = [];
    let held = false;
    const mine = shown.filter((o) => chat.yours.get(o.id) === o.value);
    for (const was of [...mine.filter((o) => o.category === CATEGORY.model), ...mine.filter((o) => o.category !== CATEGORY.model)]) {
      const now = () => shownOptions(chat.state).find((o) => o.id === was.id);
      const mode = was.id === MODE_OPTION && !chat.state.config.some((o) => o.id === MODE_OPTION);
      const o = now();
      if (o?.value === was.value && (mode ? objectOf(said?.modes) : o === chat.state.models ? objectOf(said?.models) : Array.isArray(said?.configOptions))) continue;
      const offered = o?.type === "boolean" ? typeof was.value === "boolean" : o?.options?.some((c) => c.value === was.value) || (was.category === CATEGORY.model && modelsLate(chat.agent, o));
      const set = !offered ? null : mode ? await this.setMode(chat.key, was.value as string) : await this.setConfig(chat.key, was.id, was.value);
      if (set?.ok && now()?.value === was.value) continue;
      if (!this.running(chat)) break; // (its process ended: what you set stays for the next open)
      chat.yours.delete(was.id);
      without.push(`${was.name}: ${typeof was.value === "boolean" ? (was.value ? "On" : "Off") : was.options?.find((c) => c.value === was.value)?.name ?? optionValueText(was.value)}`);
      held ||= was.category !== CATEGORY.effort;
    }
    return { without, held };
  }

  private options(): KeptOptions {
    return (this.optionsKept ??= new KeptOptions(this.deps.stateDir, this.deps.log, this.now));
  }

  private unclaim(proc: Proc): void {
    proc.users--;
    this.idleCheck(proc);
  }

  // A chat's start's or open's request (session/new, load, resume), a list's page (session/list) or a name told
  // (session/set_title), answered within SESSION_TIMEOUT_MS (an npx or uvx launch's: FIRST_RUN_TIMEOUT_MS), else LATE (its
  // answer, when it comes, dropped). A Stop or a chat's close told: within ms
  private within<T>(request: Promise<T>, launch?: Launch, ms = this.deps.sessionTimeoutMs ?? (launch?.needsYes ? FIRST_RUN_TIMEOUT_MS : SESSION_TIMEOUT_MS)): Promise<T | typeof LATE> {
    request.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<typeof LATE>((done) => {
      timer = setTimeout(() => done(LATE), ms);
      timer.unref?.();
    });
    return Promise.race([request, late]).finally(() => clearTimeout(timer));
  }

  // A process a chat's start, open or close, or a list, gave up on (it didn't answer): ended, unless another request of
  // the host's is under way on it (users: that request's own claim aside) or another chat is on it
  private endUnused(proc: Proc, chat?: Chat): void {
    if (proc.status === "gone" || proc.users > 1) return;
    for (const c of this.chatList.values()) if (c.proc === proc && c !== chat) return;
    this.endNow(proc);
  }

  // A Stop the agent doesn't answer (the turn not ended STOP_TIMEOUT_MS on): the turn ends here, stopped, its asks
  // answered cancelled and what was queued handed back (it doesn't go to an agent that didn't answer); its answer, when
  // it comes, is ignored (turns), and busy() leaves the chat out till its next turn starts. Its process is ended, so what
  // you stopped doesn't go on (your next message starts another, which opens the chat again), unless another chat's work
  // or life, a request of the host's or this chat's life is in it; one that has read nothing since the Stop, although
  // something waits for it (not one a big message or a slow line still brings it to), only for another chat's
  private stopDeadline(chat: Chat, turn: number): void {
    if (chat.stopTimer) return;
    const asked = chat.proc?.process, taken = asked?.taken;
    chat.stopTimer = setTimeout(() => {
      chat.stopTimer = undefined;
      if (this.disposed || chat.closed || chat.turns !== turn || !chat.prompting) return;
      const now = this.now();
      chat.prompting = false;
      chat.stopping = false;
      chat.turns++;
      chat.unanswered = true;
      turnEnded(chat.state, "cancelled", null, now);
      this.settleAll(chat);
      const proc = chat.proc;
      const stuck = !!asked && proc?.process === asked && asked.unread && asked.taken === taken;
      const ends = !!proc && proc.status === "running" && !this.atWorkOn(proc) && (stuck ? !this.livesThere(proc, chat) : !proc.users && !this.livesThere(proc));
      addNote(chat.state, `${nameOf(chat.agent)} didn't answer the Stop${ends ? ", so it was ended" : ""}.`, false, now);
      this.logTurn(chat, "cancelled");
      this.record(chat, false);
      this.handBack(chat);
      this.changed(chat);
      if (ends) this.endNow(proc!);
      else this.idleCheck(proc);
    }, this.stopMs());
    chat.stopTimer.unref?.();
  }

  private stopMs(): number {
    return this.deps.stopTimeoutMs ?? STOP_TIMEOUT_MS;
  }

  // Its idle end: on its way when nothing uses it (no request of the host's in flight, none of its chats at work, with
  // an ask, or shown), else not; a retired one's at once (after what's under way now: a turn's end sends the next
  // queued message first)
  private idleCheck(proc: Proc | null | undefined): void {
    if (!proc || this.disposed || proc.status !== "running") return;
    if (this.inUse(proc)) {
      clearTimeout(proc.idleTimer);
      proc.idleTimer = undefined;
      return;
    }
    if (!proc.idleTimer) this.idleIn(proc, proc.retired ? 0 : this.idleMs());
  }

  private idleIn(proc: Proc, ms: number): void {
    proc.idleTimer = setTimeout(() => {
      proc.idleTimer = undefined;
      this.endIdle(proc);
    }, ms);
    proc.idleTimer.unref?.();
  }

  private idleMs(): number {
    return this.deps.idleMs ?? AGENT_IDLE_MS;
  }

  // A running process nothing uses ended, once its agent hasn't worked for the idle time either (between turns: workedAt);
  // not one a chat's life is in
  private endIdle(proc: Proc): void {
    if (proc.status !== "running" || this.inUse(proc)) return;
    const left = this.workLeft(proc);
    if (left > 0) this.idleIn(proc, left);
    else if (this.livesThere(proc)) this.emitter.fire({ type: "agents" }); // (it stays; busy() may be false now: said)
    else this.endNow(proc);
  }

  // How long till a chat's agent (one of a process's) hasn't worked between turns for the idle time; none left: 0 or less
  private leftOf(chat: Chat): number {
    return chat.workedAt === undefined ? 0 : chat.workedAt + this.idleMs() - performance.now();
  }
  private workLeft(proc: Proc): number {
    let left = 0;
    for (const c of this.chatList.values()) if (c.proc === proc) left = Math.max(left, this.leftOf(c));
    return left;
  }

  // Whether a chat with a turn lives only in the process: its agent can neither load nor resume one, so the chat would be
  // over with it. Not one you hid, nor but
  private livesThere(proc: Proc, but?: Chat): boolean {
    if (!proc.offers || proc.offers.load || proc.offers.resume) return false;
    for (const c of this.chatList.values()) if (c.proc === proc && c !== but && c.turns > 0 && !this.hidden.get(machineKey(c.machine))?.has(c.key)) return true;
    return false;
  }

  // A process ended now, whatever uses it (its chats stop as its end comes). (gone at once, not at its exit: a message
  // sent meanwhile starts another process rather than go to this one)
  private endNow(proc: Proc): void {
    clearTimeout(proc.idleTimer);
    proc.idleTimer = undefined;
    proc.status = "gone";
    this.forget(proc);
    if (proc.process) this.ending.add(proc);
    proc.process?.dispose();
    // (told now, not as it exits, up to KILL_AFTER_MS on)
    if (this.disposed) return;
    for (const c of this.chatList.values()) if (c.proc === proc) this.changed(c);
    this.emitter.fire({ type: "agents" });
  }

  // A process out of the host's lists (it ended, or its start failed)
  private forget(proc: Proc): void {
    if (this.procs.get(proc.key) === proc) this.procs.delete(proc.key);
    this.retired.delete(proc);
  }

  // The agent's processes on the machine retired (each holds the sign-in, and the environment, it started with): out
  // of procs, so its next start gets a new one, which reads the new ones; each ends once nothing at work uses it (at
  // once, for most). What they said of its sign-in goes with them
  private restart(machine: Machine, agent: AcpAgentId): void {
    const m = machineKey(machine);
    for (const proc of [...this.procs.values()]) if (machineKey(proc.machine) === m && proc.agent === agent) this.retire(proc);
    this.setAuth(machine, agent, UNKNOWN_AUTH);
  }

  /** A model server's agent's processes retired on every machine (its key was stored, cleared or removed, its address
   * changed, or it was removed): each holds the key and the settings it started with, so it ends once nothing at work
   * uses it (at once, for most; a chat shown keeps none), and the next chat with it gets a new one, which reads them as
   * they are then */
  retireServer(serverId: string): void {
    const agent = serverAgentId(serverId);
    for (const proc of [...this.procs.values()]) if (proc.agent === agent) this.retire(proc);
  }

  // A process out of procs (the next start gets a new one), ending once nothing at work uses it
  private retire(proc: Proc): void {
    proc.retired = true;
    this.procs.delete(proc.key);
    this.retired.add(proc);
    clearTimeout(proc.idleTimer);
    proc.idleTimer = undefined;
    this.idleCheck(proc);
  }

  // Whether the agent refused a request for a sign-in on a host or in a container whose process there didn't start with
  // all its own keys (the variables its ways to sign in name, as its initialize offered them: read from ~/.profile
  // there by a start that names them)
  private keysLeftOut(proc: Proc, error: unknown): boolean {
    if (proc.machine.kind !== "remote" || !(error instanceof acp.RequestError) || error.code !== AUTH_REQUIRED) return false;
    return keyNamesOf(this.there.get(thereKey(proc.machine, proc.agent))?.actions ?? []).some((n) => !proc.profileVars.includes(n));
  }

  private thereOf(machine: Machine, agent: AcpAgentId): AgentThere {
    const key = thereKey(machine, agent);
    let there = this.there.get(key);
    if (!there) this.there.set(key, (there = { launch: undefined!, env: {}, actions: [], auth: { ...UNKNOWN_AUTH }, signIns: 0 }));
    return there;
  }

  // What the agent on the machine says of its sign-in, now (said when it changed)
  private setAuth(machine: Machine, agent: AcpAgentId, auth: AuthState): void {
    if (this.disposed) return;
    const there = this.there.get(thereKey(machine, agent));
    if (!there || (there.auth.signedIn === auth.signedIn && there.auth.label === auth.label)) return;
    there.auth = { signedIn: auth.signedIn, label: auth.label };
    this.emitter.fire({ type: "agents" });
  }

  // auth/status asked of a process (it offers it): what it says kept, while it runs
  private async readAuth(proc: Proc, p: AcpProcess): Promise<void> {
    let r: unknown;
    try {
      r = await p.agent.request(acp.methods.agent.auth.status, {});
    } catch {
      return; // (no answer: as it was)
    }
    const auth = authStateOf(r);
    if (auth && proc.status !== "gone" && !proc.retired) this.setAuth(proc.machine, proc.agent, auth);
  }

  private authSaid(proc: Proc, n: acp.AuthStatusUpdateNotification): void {
    const auth = authStateOf(n);
    if (auth && proc.status !== "gone" && !proc.retired) this.setAuth(proc.machine, proc.agent, auth);
  }

  // Whether a chat on the process works, waits (an ask open), starts or has a queued message on its way (toGo)
  private atWorkOn(proc: Proc): boolean {
    for (const c of this.chatList.values()) if (c.proc === proc && isAtWork(c)) return true;
    return false;
  }

  // (a chat shown keeps a process that isn't retired)
  private inUse(proc: Proc): boolean {
    if (proc.users > 0) return true;
    for (const c of this.chatList.values()) {
      if (c.proc === proc && (c.prompting || c.asks.size || AT_WORK.has(c.state.state) || (!proc.retired && this.shown.has(c.key)))) return true;
    }
    return false;
  }

  // Its process ended: its chats' asks go; a chat at work is stopped, saying why; what was queued is handed back (one
  // that was to go on after an ask of no turn too: it can't now)
  private ended(proc: Proc, why: ExitWhy): void {
    proc.status = "gone";
    clearTimeout(proc.idleTimer);
    proc.idleTimer = undefined;
    this.ending.delete(proc);
    this.forget(proc);
    this.dropConfig(proc);
    if (this.disposed) return;
    const said = stoppedWhyOf(why, proc.machine);
    for (const chat of [...this.chatList.values()]) {
      if (chat.proc !== proc) continue;
      chat.proc = null;
      this.dropAsks(chat, "ended");
      this.logTurn(chat, "ended");
      const used = chat.prompting || (AT_WORK.has(chat.state.state) && !chat.opening);
      if (chat.prompting || AT_WORK.has(chat.state.state)) {
        addNote(chat.state, said, why !== "ended", this.now());
        chat.state.state = "stopped";
        chat.state.stoppedWhy = said;
        chat.state.restAt = this.now();
      }
      if (used) this.record(chat, false);
      chat.prompting = false;
      chat.stopping = false;
      clearTimeout(chat.stopTimer);
      chat.stopTimer = undefined;
      if (chat.goingOn) clearImmediate(chat.goingOn);
      chat.goingOn = null;
      this.handBack(chat);
      this.changed(chat);
    }
    this.emitter.fire({ type: "agents" });
  }

  // The oldest queued message to the agent, when it can take one (not while it asks something)
  private next(chat: Chat): void {
    const proc = chat.proc;
    const p = this.running(chat);
    if (!proc || !p || chat.closed || this.disposed || chat.prompting || chat.opening || chat.asks.size || !chat.queue.length) return;
    // (its pictures sent as the chat opened, before its agent said it takes none: it doesn't go, nor what came after it)
    if (chat.queue[0].pictures.length && chat.offers && !chat.offers.image) {
      if (!chat.queue[0].opening) addNote(chat.state, noPictures(chat), true, this.now());
      this.notSent(chat, noPictures(chat));
      this.changed(chat);
      return;
    }
    const { text, pictures, files } = chat.queue.shift()!;
    chat.prompting = true;
    chat.turns++;
    chat.stopping = false;
    delete chat.workedAt;
    delete chat.unanswered; // (a turn of its own: at work, whatever the stopped one's late end)
    const now = this.now();
    chat.turn = { start: now, waits: [], asking: null, pauses: [], heard: now };
    turnStarted(chat.state, text, now);
    if (keptName(chat.state) !== chat.recordedName) this.record(chat, false); // (your first message names it)
    chat.unrecorded = true; // (as last used in this turn, however it ends)
    this.changed(chat);
    this.idleCheck(proc);
    // (the files it names, as links: every agent takes those, and may read them at once)
    const prompt: acp.ContentBlock[] = [{ type: "text", text }, ...pictures.map((x) => ({ type: "image" as const, mimeType: x.mime, data: x.data })),
                                        ...files.map((x) => ({ type: "resource_link" as const, uri: x.uri, name: x.name }))];
    const turn = chat.turns;
    p.agent.request(acp.methods.agent.session.prompt, { sessionId: chat.sessionId, prompt }).then(
      (r) => this.turnDone(chat, proc, turn, stopOf(r), null),
      (error) => this.endOf(proc, error).then(() => this.turnDone(chat, proc, turn, "error", messageOf(error), error instanceof acp.RequestError)),
    ).catch(() => this.turnBroke(chat, proc, turn));
  }

  // A turn's end that threw (a bug, or an answer it couldn't read): the chat isn't left at work. Its asks answered
  // cancelled, it's idle, the turn failed, what was queued handed back (as after a failed turn); nothing here reads the
  // agent's words, so this can't throw too. (Its agent ended meanwhile, or a later turn began: said there)
  private turnBroke(chat: Chat, proc: Proc, turn: number): void {
    if (this.disposed || chat.closed || chat.proc !== proc || chat.turns !== turn) return;
    chat.prompting = false;
    chat.stopping = false;
    clearTimeout(chat.stopTimer);
    chat.stopTimer = undefined;
    this.dropAsks(chat, "cancelled");
    this.logTurn(chat, "error");
    if (AT_WORK.has(chat.state.state)) chat.state.state = "idle";
    chat.state.ended = "error";
    chat.state.restAt = this.now();
    this.handBack(chat);
    this.changed(chat);
    this.idleCheck(proc);
  }

  // Done at once for the agent's own error answer (null); for any other failure (the connection went as the agent's
  // output ended), once its process ended (which stops its chats, saying how): how it did, null when it hasn't within
  // ENDING_MS
  private endOf(proc: Proc, error: unknown): Promise<ExitWhy | null> {
    const p = proc.process;
    if (error instanceof acp.RequestError || !p || this.disposed) return Promise.resolve(null);
    return new Promise((done) => {
      const finish = (why: ExitWhy | null) => {
        clearTimeout(timer);
        exit.dispose();
        done(why);
      };
      const timer = setTimeout(() => finish(null), ENDING_MS);
      timer.unref?.();
      const exit = p.onExit(finish);
    });
  }

  // Why a request of the host's failed: the agent's own words, or how its process ended meanwhile
  private async whyFailed(proc: Proc, error: unknown): Promise<string> {
    const why = await this.endOf(proc, error);
    return why ? stoppedWhyOf(why, proc.machine) : messageOf(error);
  }

  // A turn's end: what's still asked is answered cancelled (an ask the agent sent after a Stop: ACP wants each
  // answered); the queue goes on after a turn that ended as the agent meant it to, and after one you stopped (what was
  // queued before the Stop was handed back then); after one that failed, or that the agent cancelled itself, it's
  // handed back. own: an error answer the agent sent itself. (A turn its Stop ended here already: its answer ignored)
  private turnDone(chat: Chat, proc: Proc, turn: number, stop: acp.StopReason | "error", message: string | null, own = false): void {
    if (this.disposed || chat.proc !== proc || !chat.prompting || chat.turns !== turn) return; // (its agent ended meanwhile: said then)
    chat.prompting = false;
    clearTimeout(chat.stopTimer);
    chat.stopTimer = undefined;
    // (you stopped it: whatever the agent says, its own error too (an aborted call); a lost connection failed)
    const stopped = chat.stopping;
    if (stopped && (stop !== "error" || (own && proc.status === "running"))) stop = "cancelled";
    chat.stopping = false;
    // (the turn's end first, so the change that closes an ask still open shows it, with the chat idle: told once)
    if (!chat.closed) turnEnded(chat.state, stop, message, this.now());
    this.settleAll(chat);
    if (chat.closed) return;
    this.logTurn(chat, stop);
    this.record(chat, false);
    const goesOn = stop !== "error" && (stop !== "cancelled" || stopped);
    if (!goesOn) this.handBack(chat);
    this.changed(chat);
    if (goesOn) this.next(chat);
    this.idleCheck(proc);
  }

  // What was queued, handed back (it won't go unasked), for Talpy Chat's box (takeBack); one whose send waits for an
  // open stays, its caller has it
  private handBack(chat: Chat): void {
    const stays = chat.queue.filter((q) => q.opening);
    chat.handedBack.push(...chat.queue.filter((q) => !q.opening));
    chat.queue.splice(0, chat.queue.length, ...stays);
  }

  // What's queued won't go: handed back; the one whose send waits for the chat's open too, which says why (its caller has
  // it back)
  private notSent(chat: Chat, why: string): void {
    for (const q of chat.queue) if (q.opening) q.notSent = why;
    chat.queue.splice(0, chat.queue.length, ...chat.queue.filter((q) => !q.opening));
    this.handBack(chat);
  }

  // The turn's line for the Recap, once, as it ends (turnLog.ts)
  private logTurn(chat: Chat, stop: string): void {
    const turn = chat.turn;
    if (!turn) return;
    chat.turn = undefined;
    const now = Math.max(turn.start, this.now()); // (a clock set back meanwhile: it ended no sooner than it began)
    if (turn.asking !== null) turn.waits.push([turn.asking, now]);
    else this.heard(chat, turn, now);
    const title = chat.state.yourName ?? keptName(chat.state);
    (this.turnLog ??= new TurnLog(join(this.deps.stateDir, TURNS_FILE), this.deps.log)).add({
      v: 1, machine: machineKey(chat.machine), agent: chat.agent, name: nameOf(chat.agent), chat: chat.chatId, title: title === null ? null : cutTitle(title),
      cwd: chat.state.cwd, start: turn.start, end: now, waits: turn.waits, ...(turn.pauses.length ? { pauses: turn.pauses } : {}), stop,
    });
  }

  // Something came from the turn's agent. PAUSE_MS or more after the last, with nothing asked and no tool at work, it
  // didn't work meanwhile (the computer slept), as the Recap has it for Claude's turns
  private heard(chat: Chat, turn: Turn, now: number): void {
    if (now - turn.heard >= PAUSE_MS && turn.asking === null && ![...chat.state.tools.values()].some((t) => t.status === "in_progress" || t.status === "pending"))
      turn.pauses.push([turn.heard, now]);
    turn.heard = Math.max(turn.heard, now); // (a clock set back meanwhile: no pause of that)
  }

  // Its record written now (force), else at most once in RECORD_EVERY_MS (else marked unrecorded)
  private record(chat: Chat, force: boolean): void {
    const now = this.now();
    const name = keptName(chat.state);
    if (!force && name === chat.recordedName && now - chat.recordedAt < RECORD_EVERY_MS) {
      chat.unrecorded = true;
      return;
    }
    chat.recordedAt = now;
    chat.recordedName = name;
    chat.unrecorded = false;
    // (how it started, so it opens again so: its launch with the chat's own overrides; a model server's chat, by its
    // agent's id alone)
    const launch = serverIdOf(chat.agent) ? undefined : { kind: chat.launch.kind, argv: chat.launch.argv, env: { ...chat.launch.env, ...chat.env } };
    // (the name you gave it: as its record has it, where another window's Rename… wrote it)
    const was = this.records().bySessionId(machineKey(chat.machine), chat.agent, chat.sessionId);
    if (was) chat.state.yourName = was.yours ?? null;
    const yours = chat.state.yourName;
    this.records().put({
      machine: machineKey(chat.machine), agent: chat.agent, sessionId: chat.sessionId, chatId: chat.chatId, cwd: chat.state.cwd,
      title: name, ...(yours ? { yours } : {}), startedAt: chat.startedAt, lastAt: chat.state.lastAt, ...(launch ? { launch } : {}),
    });
  }

  // The name you give a chat (Rename…), open here or not: kept in its record, for every window (one only its agent lists
  // gets a record for it), and said before the agent's own; "": the agent's again. An agent that keeps names is told
  // (tellName), its own again too where it had one: it holds on to a name it was told
  rename(chat: { machine: string; agent: AcpAgentId; sessionId: string; cwd: string; title: string | null; lastAt: number }, name: string, told = false): void {
    const key = chatKeyOf(machineOf(chat.machine), chat.agent, chat.sessionId);
    const open = this.chatList.get(key);
    if (open) this.record(open, true); // (its record as it is now)
    const { yours: before, ...record } = this.records().bySessionId(chat.machine, chat.agent, chat.sessionId) ?? {
      machine: chat.machine, agent: chat.agent, sessionId: chat.sessionId, chatId: chatIdOf(chat.sessionId), cwd: chat.cwd,
      title: chat.title, startedAt: 0, lastAt: chat.lastAt, yours: undefined,
    };
    this.records().put({ ...record, ...(name ? { yours: name } : {}) });
    if (open) open.state.yourName = name || null;
    this.emitter.fire({ type: "changed", chatKey: key });
    const tell = name || (before && record.title);
    if (tell && !told) void this.tellName(chat, tell);
  }

  /** Whether an agent there is told the name you give one of its chats, so its own list has it too: it runs, and takes
   * one (session/set_title: for any chat it has, open or not) */
  keepsNames(machine: string, agent: AcpAgentId): boolean {
    return !!this.namer(machine, agent);
  }

  private namer(machine: string, agent: AcpAgentId): Proc | undefined {
    return this.procsThere(machineOf(machine), agent).find((p) => p.status === "running" && p.offers?.title);
  }

  // The name as the agent keeps it (it may cut or tidy it) is the chat's then, unless you named it again meanwhile, and
  // isn't taken for its own title, which it may say it as. Where it refuses, or doesn't answer (within), yours stays as
  // you gave it
  private async tellName(chat: Parameters<AcpHost["rename"]>[0], name: string): Promise<void> {
    const proc = this.namer(chat.machine, chat.agent);
    if (!proc?.process) return;
    const open = this.chatList.get(chatKeyOf(machineOf(chat.machine), chat.agent, chat.sessionId)), own = open?.state.title ?? null;
    proc.users++;
    try {
      const answer = objectOf(await this.within(proc.process.agent.request(acp.methods.agent.session.setTitle, { sessionId: chat.sessionId, title: name })));
      const kept = typeof answer?.title === "string" ? shortLine(answer.title, LINE_CHARS) : "";
      if (kept && kept !== name && this.records().bySessionId(chat.machine, chat.agent, chat.sessionId)?.yours === name) {
        if (open?.state.title === kept) open.state.title = own;
        this.rename(chat, kept, true);
      }
    } catch {
      // (yours stays)
    } finally {
      this.unclaim(proc);
    }
  }

  private records(): ChatRecords {
    return (this.recordsFile ??= new ChatRecords(join(this.deps.stateDir, RECORDS_FILE), { log: (_, cause) => this.deps.log(recordsLine(cause)), now: this.now }));
  }

  private left(): LeftThere {
    return (this.leftFile ??= new LeftThere(join(this.deps.stateDir, LEFT_DIR), this.deps.log));
  }

  // (launch, env: a new chat's; one in the list keeps its own)
  private openChat(machine: Machine, agent: AcpAgentId, sessionId: string, cwd: string, launch: Launch, env: Record<string, string>,
                   how: OpenHow): Promise<OpenResult> {
    if (this.disposed) return Promise.resolve({ ok: false, message: GONE, replayed: false });
    const key = chatKeyOf(machine, agent, sessionId);
    const was = this.chatList.get(key);
    if (was?.opening) return was.opening;
    if (was?.proc?.status === "running") return Promise.resolve({ ok: true, key, message: "", replayed: was.replayed });
    // (one in the list starts as it did: its own launch, never the caller's, which is the agent's)
    const refused = this.refusal(machine, agent, was?.launch ?? launch, was?.env ?? env);
    if (refused) return Promise.resolve({ ok: false, message: refused, replayed: false });
    const recorded = was ? undefined : this.records().bySessionId(machineKey(machine), agent, sessionId);
    const chat = was ?? this.newChat(machine, agent, sessionId, cwd, launch, env, recorded?.startedAt ?? 0);
    // (its name as its record keeps it, till the agent or its history says another: not its folder's meanwhile)
    if (!was && recorded) {
      chat.state.title = recorded.title;
      chat.state.yourName = recorded.yours ?? null;
    }
    // (opened to be read, it's as last used as before: a turn, an ask or your message is what uses it)
    const lastAt = Math.max(recorded?.lastAt ?? 0, how.lastAt ?? 0);
    if (!was && lastAt) chat.state.lastAt = chat.state.restAt = lastAt;
    chat.state.state = "starting";
    if (!was) this.chatList.set(key, chat);
    this.changed(chat);
    // (in one step: a message sent while it opened, told "Queued", goes as the open ends, the chat at work all along)
    const opening = this.reopen(chat, !was, how).then(
      (r) => {
        chat.opening = undefined;
        if (r.held) {
          this.notSent(chat, r.held);
          this.changed(chat);
        } else if (r.ok) this.next(chat);
        return r;
      },
      (error: unknown) => {
        chat.opening = undefined;
        throw error;
      },
    );
    chat.opening = opening;
    return opening;
  }

  // The chat opened with its agent (started first, if it isn't running): loaded, else resumed. A new one that can't be
  // leaves the list; one that was there stops, saying why. A Copilot CLI chat VS Code started, while VS Code runs
  // (vscodeCopilot.ts; on a host or in a container, remote.py's look there, and one it can't tell there:
  // VS_CODE_UNSURE): asked first (how.ask), before its agent starts; no, or no way to ask: not opened. A host or
  // container that couldn't be asked: not opened, with why (its agent couldn't start there either). Refused for a
  // sign-in on a host or in a container: once more with its own keys there (keysLeftOut)
  private async reopen(chat: Chat, fresh: boolean, how: OpenHow, again = false): Promise<OpenResult> {
    const name = nameOf(chat.agent);
    const vsCode = !again && !chat.bothWrite && registryIdOf(chat.agent) === COPILOT_CLI ? await this.vsCodeHas(chat) : false;
    if (typeof vsCode === "string") {
      if (this.disposed || chat.closed) return { ok: false, message: GONE, replayed: false };
      return this.notOpened(chat, fresh, vsCode);
    }
    if (vsCode !== false) {
      const yes = !!how.ask && (await how.ask(vsCode === null ? VS_CODE_UNSURE : VS_CODE_QUESTION).catch(() => false)) === true;
      if (this.disposed || chat.closed) return { ok: false, message: GONE, replayed: false }; // (closed meanwhile)
      if (!yes) return this.notOpened(chat, fresh, NOT_OPENED_VS_CODE);
      chat.bothWrite = true;
    }
    const proc = this.claim(chat.machine, chat.agent, chat.launch, chat.env);
    chat.proc = proc;
    let replayed = false;
    let message: string | null = null;
    let final = false;
    let retry = false;
    let held: string | undefined;
    const kept = chat.state;
    const shown = shownOptions(kept);
    // (what this open began given up: what the agent asked in it, and the history it began to replay. The chat as it was)
    const putBack = (why: "cancelled" | "ended") => {
      this.dropAsks(chat, why);
      kept.yourName = chat.state.yourName; // (Rename… meanwhile)
      chat.state = kept;
    };
    try {
      let p: AcpProcess;
      try {
        p = await proc.ready;
      } catch (error) {
        message = startFailed(error, name);
        throw error;
      }
      chat.offers = proc.offers ?? null;
      const offers = proc.offers!;
      // (closed as its agent started: nothing to open)
      if (chat.closed && !this.disposed) return { ok: false, message: GONE, replayed: false };
      const params = { sessionId: chat.sessionId, cwd: chat.state.cwd, mcpServers: [] };
      earlyOf(proc, chat.sessionId);
      let answer: unknown;
      if (offers.load) {
        // (its history comes again: the chat starts anew, its title kept till the agent says another)
        chat.state = newChatState(chat.sessionId, kept.cwd, this.now());
        chat.state.state = "starting";
        chat.state.title = kept.title;
        chat.state.yourName = kept.yourName;
        chat.state.lastAt = kept.lastAt;
        chat.state.restAt = kept.restAt;
        try {
          answer = await this.within(p.agent.request(acp.methods.agent.session.load, params), chat.launch);
          if (answer === LATE) throw new Late();
          setUp(chat, answer, kept);
          this.options().note(machineKey(chat.machine), chat.agent, shownOptions(chat.state), false);
          replayed = true;
        } catch (error) {
          if (error instanceof Late || !offers.resume || chat.proc !== proc) throw error;
          putBack("cancelled");
        }
      }
      if (!replayed) {
        if (!offers.resume) {
          message = CANT_REOPEN;
          final = true;
          throw new Error(CANT_REOPEN);
        }
        answer = await this.within(p.agent.request(acp.methods.agent.session.resume, params), chat.launch);
        if (answer === LATE) throw new Late();
        setUp(chat, answer);
        if (!chat.state.entries.length) addNote(chat.state, `Earlier messages are in ${name}'s own history.`, false, this.now());
      }
      if (chat.yours.size && !chat.closed) {
        const set = await this.within(this.setAgain(chat, shown, answer), chat.launch);
        if (set === LATE) throw new Late();
        if (!chat.closed && !this.running(chat)) throw new Error(NOT_RUNNING); // (its process ended meanwhile)
        const without = `${name} started again without ${wordList(set.without)}.`;
        if (set.without.length) addNote(chat.state, without, true, this.now());
        if (set.held) held = `${without} Your message wasn't sent: check the chat's settings, then send it again.`;
      }
      if (chat.closed && !this.disposed) {
        // (closed while it opened: its session closed now, and what the agent sent of it meanwhile, no chat's, dropped)
        earlyOf(proc, chat.sessionId);
        await this.closeThere(proc, p, chat.sessionId, false);
        earlyOf(proc, chat.sessionId);
        return { ok: false, message: GONE, replayed: false };
      }
    } catch (error) {
      if (error instanceof Late) {
        // (not answered: its process ended unless another chat or request uses it)
        message = `${name} didn't answer.`;
        this.endUnused(proc, chat);
      }
      if (!again && message === null && !this.disposed && !chat.closed && this.keysLeftOut(proc, error)) {
        retry = true;
      } else {
        if (message === null) await this.endOf(proc, error);
        if (this.disposed) return { ok: false, message: GONE, replayed: false };
        // (its process ended meanwhile: why, as it was said, and noted; else the agent's own answer)
        const { state, stoppedWhy } = chat.state;
        const said = state === "stopped" && chat.state !== kept ? chat.state.entries.at(-1) : undefined;
        message ??= state === "stopped" && stoppedWhy ? stoppedWhy : `${name} couldn't open this chat: ${messageOf(error)}`;
        putBack("ended");
        if (said?.kind === "note") addNote(kept, said.text, !!said.error, this.now());
        if (chat.proc === proc) chat.proc = null;
        return { ...this.notOpened(chat, fresh, message), ...(final ? { final: true as const } : {}) };
      }
    } finally {
      this.unclaim(proc);
    }
    if (retry) {
      putBack("ended");
      if (chat.proc === proc) chat.proc = null;
      this.restart(chat.machine, chat.agent);
      return this.reopen(chat, fresh, how, true);
    }
    if (this.disposed || chat.closed) return { ok: false, message: GONE, replayed: false }; // (closed meanwhile)
    chat.replayed = replayed;
    if (replayed) chat.state.historyTill = this.now();
    // (an ask the agent sent as it opened: it waits for you)
    if (chat.state.state === "starting" || chat.state.state === "stopped") chat.state.state = chat.asks.size ? "waiting" : "idle";
    chat.state.stoppedWhy = null;
    this.record(chat, true);
    this.changed(chat);
    this.idleCheck(proc);
    return { ok: true, key: chat.key, message: "", replayed, ...(held ? { held } : {}) };
  }

  // Whether VS Code has this Copilot CLI chat open (it started it, and its agent host runs): here, as vscodeCopilot.ts
  // reads it; on a host or in a container, as remote.py's --copilot-vscode does there (only whether its
  // vscode.metadata.json is there and each agent host's pid runs). null: it can't be told there (VS Code started it,
  // and no agent host of VS Code's says whether it runs; or remote.py gave no answer: one that got there and said
  // nothing in time); a string: why nothing gets there (ssh couldn't connect, a container that's stopped), remote.py's
  // words
  private async vsCodeHas(chat: Chat): Promise<boolean | null | string> {
    if (chat.machine.kind === "here") return startedInOpenVsCode(chat.sessionId, this.deps.env);
    if (!sessionFolderOk(chat.sessionId)) return false;
    const r = objectOf(await this.deps.backendJson(["remote.py", "--copilot-vscode", chat.machine.ident, chat.sessionId], COPILOT_CHECK_MS).catch(() => null));
    if (r?.ok === false && r.unreachable === true && typeof r.message === "string" && r.message) return r.message; // (nothing gets there: why)
    return typeof r?.open === "boolean" ? r.open : null;
  }

  // An open that failed, saying why: what was queued meanwhile handed back (it won't go; one whose send waits for this
  // open: that send has it); a new chat leaves the list (what it had back from its close kept, once: a close during
  // this open moved it already), one that was there stops
  private notOpened(chat: Chat, fresh: boolean, message: string): OpenResult {
    this.handBack(chat);
    if (fresh) {
      chat.closed = true;
      if (this.chatList.get(chat.key) === chat) this.chatList.delete(chat.key);
      if (chat.handedBack.length) this.leftBack.set(chat.key, [...(this.leftBack.get(chat.key) ?? []), ...chat.handedBack.splice(0)]);
    } else {
      chat.state.state = "stopped";
      chat.state.stoppedWhy = message;
      chat.state.restAt = this.now();
    }
    this.changed(chat);
    return { ok: false, message, replayed: false };
  }

  // The chat of proc's with this session, unless it closed
  private chatOn(proc: Proc, sessionId: unknown): Chat | undefined {
    if (typeof sessionId !== "string") return undefined;
    const chat = this.chatList.get(chatKeyOf(proc.machine, proc.agent, sessionId));
    return chat && chat.proc === proc && !chat.closed ? chat : undefined;
  }

  private updated(proc: Proc, n: acp.SessionNotification): void {
    if (this.disposed || typeof n?.sessionId !== "string" || !n.update) return;
    const chat = this.chatList.get(chatKeyOf(proc.machine, proc.agent, n.sessionId));
    if (!chat) {
      // (a session no chat has yet: kept till its chat comes, a few; one whose id is longer than an id never has one)
      if (!isId(n.sessionId)) return;
      let early = proc.early.get(n.sessionId);
      if (early ? early.updates.length >= EARLY_UPDATES : proc.early.size >= EARLY_SESSIONS) return;
      const chars = charsOf(n.update, EARLY_CHARS - proc.earlyChars);
      if (chars === null) return;
      if (!early) proc.early.set(n.sessionId, (early = { updates: [], chars: 0 }));
      early.updates.push(n.update);
      early.chars += chars;
      proc.earlyChars += chars;
      return;
    }
    if (chat.proc !== proc || chat.closed) return;
    const now = this.now();
    if (chat.turn) this.heard(chat, chat.turn, now);
    const own = chat.state.title;
    const update = MODE_IN_WORDS.has(chat.agent) ? modeSaid(chat.state, n.update) : n.update;
    applyUpdate(chat.state, update, now);
    if (update.sessionUpdate === "config_option_update") chat.state.config = ownModels(chat.agent, chat.state.config);
    // (the name you gave the chat, said back: its own title stays, for when you take yours away)
    if (chat.state.yourName && chat.state.title === chat.state.yourName) chat.state.title = own;
    // (its agent works on after its turn: only the time is kept, the idle end looks at it as it comes)
    if (!chat.prompting && !chat.opening && !chat.unanswered && WORK.has(update.sessionUpdate)) {
      const first = this.leftOf(chat) <= 0;
      chat.workedAt = performance.now();
      if (first) this.idleCheck(proc); // (its idle time over before, where the process stayed)
    }
    if (update.sessionUpdate === "session_info_update") chat.unrecorded = true;
    if (update.sessionUpdate === "config_option_update") this.options().note(machineKey(chat.machine), chat.agent, shownOptions(chat.state), false);
    this.changed(chat);
  }

  private permission(proc: Proc, r: acp.RequestPermissionRequest, signal: AbortSignal): Promise<acp.RequestPermissionResponse> {
    const cancelled: acp.RequestPermissionResponse = { outcome: { outcome: "cancelled" } };
    const chat = this.chatOn(proc, r?.sessionId);
    if (!chat || this.tooMany(chat)) return Promise.resolve(cancelled);
    const now = this.now();
    const call = objectOf(r.toolCall);
    const toolCallId = isId(call?.toolCallId) ? call.toolCallId : null;
    // (the step it asks about, as the ask has it, into the chat: one the agent didn't send before shows there too)
    if (toolCallId) applyUpdate(chat.state, { ...(call as acp.ToolCallUpdate), sessionUpdate: "tool_call_update" }, now);
    const step = (toolCallId ? chat.state.tools.get(toolCallId) : undefined) ?? stepAsked(call, chat.state.cwd, now);
    const diff = step ? askLines(step, chat.state.cwd) : [];
    // (what it asks with as the ask itself has it, whole, where it does: a step's is kept cut)
    const input = call?.rawInput ?? step?.input;
    const options = optionsOf(r.options);
    const plan = step && !diff.length ? planAsked(step.title, step.kind, input) : null;
    const says = step && !diff.length && !plan ? saysOf(step.kind, step.output, options) : "";
    const asked = plan ? { command: "", args: plan.args } : askedWith(step?.title ?? "", step?.kind ?? "", input, diff.length > 0, chat.state.cwd);
    const ask: AcpAsk = {
      id: randomUUID(),
      chatKey: chat.key,
      toolCallId,
      title: cut(step?.title ?? "", LINE_CHARS),
      kind: step?.kind ?? null,
      options,
      diff,
      command: asked.command,
      ...(asked.args.length ? { args: asked.args } : {}),
      ...(plan ? { plan: plan.plan } : {}),
      ...(says ? { says } : {}),
      at: now,
    };
    return new Promise((resolve) =>
      this.opened(chat, ask, {
        settle: (optionId) => {
          if (optionId !== null && !ask.options.some((o) => o.id === optionId)) return NOT_A_CHOICE;
          resolve(optionId === null ? cancelled : { outcome: { outcome: "selected", optionId } });
          return null;
        },
        drop: () => resolve(cancelled),
      }, signal),
    );
  }

  private elicitation(proc: Proc, r: acp.CreateElicitationRequest, signal: AbortSignal): Promise<acp.CreateElicitationResponse> {
    const request = r as unknown as Record<string, unknown>;
    if (request.sessionId === undefined || request.sessionId === null) return this.requestAsk(proc, request, signal);
    const chat = this.chatOn(proc, request.sessionId);
    if (!chat || this.tooMany(chat)) return Promise.resolve({ action: "decline" });
    const now = this.now();
    const base = {
      id: randomUUID(),
      chatKey: chat.key,
      toolCallId: isId(request.toolCallId) ? request.toolCallId : null,
      title: cut(typeof request.message === "string" ? request.message : "", LINE_CHARS),
      kind: null,
      diff: [],
      command: "",
      at: now,
    };
    if (request.mode === "url") {
      const url = webAddress(request.url);
      if (!url) return Promise.resolve({ action: "decline" });
      const ask: AcpAsk = { ...base, options: [{ id: "open", label: "Open", kind: "allow_once" }], url };
      // (accepted once it opened; declined, with a note, when it couldn't: no window to open it in, or it failed)
      const opening = (resolve: (r: acp.CreateElicitationResponse) => void) => {
        let asked: Promise<boolean>;
        try {
          asked = Promise.resolve(this.deps.openExternal?.(url) ?? false);
        } catch {
          asked = Promise.resolve(false);
        }
        void asked.catch(() => false).then((opened) => {
          resolve({ action: opened ? "accept" : "decline" });
          if (opened || chat.closed || this.disposed) return;
          addNote(chat.state, NOT_OPENED, true, this.now());
          this.changed(chat);
        });
      };
      return new Promise((resolve) =>
        this.opened(chat, ask, {
          settle: (optionId) => {
            if (optionId === null) resolve({ action: "cancel" });
            else if (optionId !== "open") return NOT_A_CHOICE;
            else opening(resolve);
            return null;
          },
          drop: () => resolve({ action: "cancel" }),
        }, signal),
      );
    }
    if (request.mode === "form") {
      const form = formOf(request.requestedSchema);
      if (!form) {
        addNote(chat.state, FORM_NOTE, false, now);
        this.changed(chat);
        return Promise.resolve({ action: "decline" });
      }
      const ask: AcpAsk = { ...base, options: [], questions: form.questions };
      return new Promise((resolve) =>
        this.opened(chat, ask, {
          // (answered or declined, it stays in the chat where it was asked)
          settle: (optionId, answers) => {
            if (optionId === null) resolve({ action: "cancel" });
            else if (optionId === "decline") {
              formAnswered(chat.state, form.questions, null, this.now(), ask.title);
              resolve({ action: "decline" });
            } else if (optionId === "accept") {
              const made = form.content(answers ?? {});
              if ("message" in made) return made.message; // (it stays asked)
              formAnswered(chat.state, form.questions, answers ?? {}, this.now(), ask.title);
              resolve({ action: "accept", content: made.content });
            } else return NOT_A_CHOICE;
            return null;
          },
          drop: () => resolve({ action: "cancel" }),
        }, signal),
      );
    }
    return Promise.resolve({ action: "decline" });
  }

  // An elicitation of no chat (scoped to a request: requestId, the id of a request of the host's it's for; a sign-in's
  // authenticate, a start's session/new): a link to open as a sign-in runs, shown by that sign-in (signIn's link:
  // accepted once opened, else declined); anything else declined, the request it's for marked (its failure then says
  // the agent asked for something it couldn't show). signal: the agent's request, over once it took it back
  private requestAsk(proc: Proc, request: Record<string, unknown>, signal: AbortSignal): Promise<acp.CreateElicitationResponse> {
    const watches = watchesFor(proc, request.requestId);
    const watch = watches.length === 1 ? watches[0] : undefined;
    const url = request.mode === "url" ? webAddress(request.url) : null;
    if (!watch?.signIn || !watch.link || !url) {
      for (const w of watches) w.unshown = true;
      return Promise.resolve({ action: "decline" });
    }
    const message = cut(typeof request.message === "string" ? request.message : "", LINE_CHARS);
    const link = watch.link;
    const over = Promise.race([watch.over ?? false, new Promise<false>((done) => signal.addEventListener("abort", () => done(false), { once: true }))]);
    return Promise.resolve()
      .then(() => Promise.race([link({ message, url, over }), over]))
      .then(
        (opened): acp.CreateElicitationResponse => ({ action: opened ? "accept" : "decline" }),
        (): acp.CreateElicitationResponse => ({ action: "decline" }),
      );
  }

  // Whether the chat has ASKS_MAX asks open already (another is declined), logged the first time
  private tooMany(chat: Chat): boolean {
    if (chat.asks.size < ASKS_MAX) return false;
    if (!chat.askedTooMuch) this.deps.log(`${chat.agent} asked more than ${ASKS_MAX} questions at once in a chat: the others declined`);
    chat.askedTooMuch = true;
    return true;
  }

  // An ask of the chat's agent, open (signal: its request's)
  private opened(chat: Chat, ask: AcpAsk, how: Pick<OpenAsk, "settle" | "drop">, signal: AbortSignal): void {
    const open: OpenAsk = { ask, chat, ...how };
    signal.addEventListener("abort", () => takenBack(signal) && this.takenBack(open), { once: true });
    this.asks.set(ask.id, open);
    chat.asks.set(ask.id, open);
    if (chat.turn && chat.turn.asking === null) {
      const now = this.now();
      this.heard(chat, chat.turn, now);
      chat.turn.asking = now;
    }
    askCame(chat.state);
    if (!chat.prompting) chat.state.ended = null; // (an ask of no turn: its end is no turn's, the last one told already)
    if (chat.state.state === "working" || chat.state.state === "idle") chat.state.state = "waiting";
    this.emitter.fire({ type: "ask", ask });
    this.changed(chat);
    this.idleCheck(chat.proc);
  }

  // An open ask the agent took back ($/cancel_request: answered elsewhere, timed out, its step dropped): it goes, answered
  // as cancelled (ACP wants each answered). The last one of no turn: what was queued goes on, as once it's answered
  private takenBack(open: OpenAsk): void {
    const { ask, chat } = open;
    if (this.asks.get(ask.id) !== open) return; // (answered, or gone)
    open.drop();
    if (!chat.prompting && chat.asks.size === 1 && chat.queue.length) this.goOnSoon(chat);
    this.closeAsk(open, "cancelled");
  }

  // The chat's open asks gone, with their agent or the open they came in: answered as cancelled, for the SDK's sake
  private dropAsks(chat: Chat, why: "cancelled" | "ended"): void {
    for (const open of [...chat.asks.values()]) {
      open.drop();
      this.closeAsk(open, why);
    }
  }

  // An ask answered, cancelled or gone with its agent
  private closeAsk(open: OpenAsk, why: "answered" | "cancelled" | "ended"): void {
    const { ask, chat } = open;
    const front = chat.asks.values().next().value === open;
    this.asks.delete(ask.id);
    chat.asks.delete(ask.id);
    const next = front ? chat.asks.values().next().value : undefined;
    if (next) next.ask.frontAt = this.now();
    if (!chat.asks.size && chat.turn && chat.turn.asking !== null) {
      const now = this.now();
      chat.turn.waits.push([chat.turn.asking, now]);
      chat.turn.asking = null;
      chat.turn.heard = Math.max(chat.turn.heard, now);
    }
    if (!chat.asks.size && chat.state.state === "waiting") chat.state.state = chat.prompting ? "working" : "idle";
    chat.state.restAt = this.now();
    this.emitter.fire({ type: "askGone", askId: ask.id, why });
    this.changed(chat);
    this.idleCheck(chat.proc);
  }
}

// What to do for an agent here to read a variable (names): set it where the core that starts it gets its environment,
// then restart that core (a VS Code window's own: VS Code; the app's own: the app, started from where it's set; else
// Talpy Den's core service, which the app's restart leaves running)
function envStep(names: string, runsIn: HostDeps["runsIn"]): string {
  const see = " (see Coding agents → A variable for an agent, in the documentation)";
  return runsIn === "vscode" ? `Set ${names} in VS Code's environment, then restart VS Code${see}.`
    : runsIn === "app" ? `Set ${names} in the environment Talpy Den starts from, then quit and reopen Talpy Den${see}.`
    : `Set ${names} in Talpy Den's environment, then restart Talpy Den's core${see}.`;
}

/** What an agent's initialize answer offers, read defensively */
export function offersOf(init: unknown): AgentOffers {
  const answer = objectOf(init);
  const caps = objectOf(answer?.agentCapabilities);
  const session = objectOf(caps?.sessionCapabilities);
  const info = objectOf(answer?.agentInfo);
  const methods = answer?.authMethods;
  return {
    load: caps?.loadSession === true,
    resume: !!objectOf(session?.resume),
    list: !!objectOf(session?.list),
    close: !!objectOf(session?.close),
    title: !!objectOf(session?.title),
    delete: !!objectOf(session?.delete),
    image: objectOf(caps?.promptCapabilities)?.image === true,
    authStatus: !!objectOf(objectOf(caps?.auth)?.status),
    logout: !!objectOf(objectOf(caps?.auth)?.logout),
    authMethods: Array.isArray(methods) ? methods.filter((m) => typeof objectOf(m)?.id === "string").slice(0, MAX_LIST) : [],
    agentInfo: typeof info?.name === "string" ? { name: cut(info.name, LINE_CHARS), version: typeof info.version === "string" ? cut(info.version, LINE_CHARS) : "" } : null,
  };
}

// The updates kept for a session no chat had, taken (none: none kept)
function earlyOf(proc: Proc, sessionId: string): acp.SessionUpdate[] {
  const early = proc.early.get(sessionId);
  if (!early) return [];
  proc.early.delete(sessionId);
  proc.earlyChars -= early.chars;
  return early.updates;
}

// What a value holds, as characters: its strings' and its keys', a few for anything else; null once that's past max
// (counted only so far: a 32 MiB update costs no more than max)
function charsOf(v: unknown, max: number): number | null {
  let n = 0;
  const left: unknown[] = [v];
  while (left.length) {
    const x = left.pop();
    if (typeof x === "string") n += x.length;
    else if (Array.isArray(x)) {
      n += 2 + x.length;
      if (n > max) return null;
      for (const y of x) left.push(y);
    } else if (x !== null && typeof x === "object") {
      n += 2;
      for (const k in x) {
        n += k.length + 4;
        if (n > max) return null;
        left.push((x as Record<string, unknown>)[k]);
      }
    } else n += 8;
    if (n > max) return null;
  }
  return n;
}

// An agent on a machine, as a key
function thereKey(machine: Machine, agent: AcpAgentId): string {
  return `${machineKey(machine)}|${agent}`;
}

// Whether a sign-in is under way on the process
function signingIn(proc: Proc): boolean {
  return [...proc.watches].some((w) => w.signIn);
}

// The requests of the host's an ask of no chat is for: the one its requestId names (none of them: none); with no
// requestId, or where no id is known, the process's sign-in under way, else its starts (which of them can't be told)
function watchesFor(proc: Proc, requestId: unknown): AskWatch[] {
  const all = [...proc.watches];
  const p = proc.process;
  if (p && (typeof requestId === "number" || typeof requestId === "string")) {
    const ids = all.map((w) => p.idOf(w.params));
    if (ids.some((id) => id !== undefined)) return all.filter((_, i) => ids[i] === requestId);
  }
  const signIn = all.find((w) => w.signIn);
  return signIn ? [signIn] : all;
}

// What a request's failure adds when the agent asked for something that couldn't be shown: so, and its terminal
// sign-in where it offers one on the machine
function unshownOf(name: string, ways: readonly AuthAction[]): string {
  return `${name} ${UNSHOWN}${ways.some((a) => a.kind === "terminal") ? " Use its terminal sign-in instead." : ""}`;
}

function objectOf(v: unknown): Record<string, any> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : null;
}

function nameOf(agent: AcpAgentId): string {
  return agentInfo(agent).name;
}

// An error's text (an agent's, as it said it) as a note and a failure say it: one line, what reorders, hides or blanks
// out text left out, as a row has an agent's words
function messageOf(error: unknown): string {
  return shortLine(error instanceof Error ? error.message : String(error), LINE_CHARS);
}

// What the log says of a problem with the chats' record: a fixed line and the error's code, never the file's path
// (your user name) nor the system's words
export function recordsLine(cause: string): string {
  const [what, code] = cause.split(":", 2);
  const tag = code && /^[A-Z0-9_]{1,32}$/.test(code) ? ` (${code})` : "";
  if (what === "read") return `agent chats: the record can't be read${tag}`;
  if (what === "write") return `agent chats: the record can't be written${tag}`;
  if (what === "busy") return "agent chats: the record kept changing while it was written";
  if (what === "invalid") return "agent chats: a record that isn't one wasn't kept";
  return "agent chats: the record isn't one; the next write replaces it";
}

// What a chat says when its agent's process ended mid-turn
function stoppedWhyOf(why: ExitWhy, m: Machine): string {
  if (why === "ended") return "The agent ended.";
  if (why === "lost") return `The connection to ${m.kind === "here" ? "this computer" : hostLabel(m.ident)} was lost.`;
  if (why === "broken") return "The agent's connection broke.";
  return "The agent crashed.";
}

// Why an agent didn't start, for the UI (an AcpStartError's message, the command and what it printed; never logged)
function startFailed(error: unknown, name: string): string {
  if (error instanceof ServerRunError) return `${name} didn't start. ${error.message}`;
  if (!(error instanceof AcpStartError)) return `${name} didn't start.`;
  const lines = [`${name} didn't start. ${error.message}`];
  if (error.why !== "lost" && error.why !== "ended" && error.why !== "broken") lines.push(`Command: ${error.shown}`);
  if (error.said) lines.push(`It printed: ${error.said}`);
  return lines.join("\n");
}

// Gemini CLI has no config option for its model: it lists its models in its answers' "models" and takes one by
// session/set_model, both of an ACP draft that's gone from the protocol. Read for it alone, and only while it has no
// option of the model kind (chat.ts modelOption); every other agent says its models as ACP has them
const MODELS_BESIDE: ReadonlySet<string> = new Set(["acp:gemini"]);
const SET_MODEL = "session/set_model";

// Gemini CLI says a change of its mode as words of its reply, not as ACP does (chat.ts modeSaid). Read for it alone:
// another agent's words stay its words
const MODE_IN_WORDS: ReadonlySet<string> = new Set(["acp:gemini"]);

// ACP's stop reasons: an answer's other words (the SDK doesn't check the answers to the client's own requests) are
// end_turn
const STOP_REASONS: ReadonlySet<string> = new Set<acp.StopReason>(["end_turn", "max_tokens", "max_turn_requests", "refusal", "cancelled"]);

function stopOf(r: unknown): acp.StopReason {
  const stop = objectOf(r)?.stopReason;
  return typeof stop === "string" && STOP_REASONS.has(stop) ? (stop as acp.StopReason) : "end_turn";
}

// A session/new, load, resume or set_config_option answer's modes and config options into the chat (the SDK doesn't
// check them: read defensively, a mode whose id is longer than an id left out); was: the chat as it was before its load,
// for what the answer leaves out (ACP lets it) and no update of the agent's said
// (of an agent of MODELS_BESIDE, its list of models beside them too)
function setUp({ state: s, agent }: Pick<Chat, "state" | "agent">, r: unknown, was?: AcpChatState): void {
  const answer = objectOf(r);
  const modes = objectOf(answer?.modes);
  if (modes) {
    s.mode = isId(modes.currentModeId) ? modes.currentModeId : null; // (one refused: none, never an old one)
    if (Array.isArray(modes.availableModes))
      s.modes = modes.availableModes.slice(0, MAX_LIST).flatMap((m: unknown) => {
        const mode = objectOf(m);
        const about = typeof mode?.description === "string" ? cut(mode.description, LINE_CHARS) : "";
        return isId(mode?.id) ? [{ id: mode.id, name: cut(typeof mode.name === "string" ? mode.name : mode.id, LINE_CHARS), ...(about ? { description: about } : {}) }] : [];
      });
  } else if (was && !s.modes.length) {
    s.modes = was.modes;
    s.mode ??= was.mode;
  }
  if (Array.isArray(answer?.configOptions)) s.config = ownModels(agent, configOptionsOf(answer.configOptions));
  else if (was && !s.config.length) s.config = was.config;
  if (MODELS_BESIDE.has(agent)) s.models = sessionModels(answer?.models) ?? was?.models ?? s.models;
}

// The step an ask is about, from the ask alone: one the chat doesn't keep (an id longer than one, its entry dropped)
function stepAsked(call: Record<string, any> | null, cwd: string, now: number): AcpToolCall | undefined {
  if (!call) return undefined;
  const alone = newChatState("", cwd, now);
  applyUpdate(alone, { ...(call as acp.ToolCallUpdate), toolCallId: "asked", sessionUpdate: "tool_call_update" }, now);
  return alone.tools.get("asked");
}

function optionsOf(list: unknown): AcpAskOption[] {
  const kinds: readonly string[] = ["allow_once", "allow_always", "reject_once", "reject_always"];
  return (Array.isArray(list) ? list : []).slice(0, MAX_LIST).flatMap((o: unknown) => {
    const option = objectOf(o);
    if (!isId(option?.optionId) || typeof option.name !== "string" || !kinds.includes(option.kind)) return [];
    return [{ id: option.optionId, label: cut(option.name, LINE_CHARS), kind: option.kind as AcpAskOption["kind"] }];
  });
}

function listedOf(v: unknown): { sessionId: string; cwd: string; title: string | null; updatedAt: number | null } | null {
  const s = objectOf(v);
  // (an id longer than one, or a path longer than a path, never names a chat Talpy Den can open; nor a folder that
  // isn't a full path, or has characters that break a line, or reorder, hide or blank out text: the folder shown is
  // what you go by to pick the chat)
  if (!isId(s?.sessionId) || !s.sessionId || typeof s.cwd !== "string" || s.cwd.length > LINE_CHARS || !s.cwd.startsWith("/")
      || s.cwd.search(UNSEEN_CHARS) >= 0) return null;
  const at = typeof s.updatedAt === "string" ? Date.parse(s.updatedAt) : NaN;
  return { sessionId: s.sessionId, cwd: s.cwd, title: typeof s.title === "string" && s.title ? cut(s.title, LINE_CHARS) : null, updatedAt: Number.isFinite(at) ? at : null };
}

// An https or http address with no user name or password in it (a familiar name before an @ would hide the host it
// goes to), as the URL parser writes it; else null
function webAddress(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
