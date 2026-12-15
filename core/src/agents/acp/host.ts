// The ACP host: the coding agents' processes and chats of one core (the core service's, shared by its windows; a VS
// Code window's own while it runs the core itself), what the dashboard, Talpy Chat and notifications read and drive.
// - One process per machine, agent and environment (processKeyOf: the environment only as a hash), started on a chat's
//   first use (process.ts), shared by that agent's chats there; it ends AGENT_IDLE_MS after its last chat went idle or
//   closed, unless a window shows one of its chats (showing).
// - A chat: its state (chat.ts) from the agent's updates, your messages, its open asks and its queue. A message sent
//   while the agent works or waits goes into the queue, and the oldest goes when the turn ends; after a turn you
//   stopped, one that failed, or the agent's end, the queue waits for your next send. The agent ending mid-turn stops
//   the chat ("The agent ended." / "The connection to <machine> was lost." / "The agent crashed."), its asks go, its
//   queue stays, and nothing starts till you send again: that starts the agent and opens the chat first (session/load,
//   else session/resume), then the queue goes.
// - Asks: the agent's permission requests, with its own options, and its elicitations (a link to open: one Open
//   choice; a form: its questions, as Claude's are asked; one that can't be shown so is declined). The first answer
//   wins; any later one is told it was answered.
// - Talpy Den's record of the chats it started (records.ts) is written when a chat starts or opens, when a turn ends
//   (at most once a minute a chat) and when it closes, never per update; what wasn't written yet, once more as the
//   host ends.
// - Light: nothing is made, read or started before the first chat (or list) of an agent; no timer runs but a process's
//   idle end. busy() looks only at the chats.
// - The log says only an agent's id, its machine and how its process started and ended (process.ts), never a
//   prompt, a reply, a title, an error's message or anything the agent printed.

import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import { registryIdOf, type AcpAgentId } from "../../agents";
import { Backend, helperEnv } from "../claudeCode/backend";
import { Emitter, type Disposable, type Event } from "../../events";
import type { Answers, Question } from "../../shared/types";
import { agentInfo } from "../info";
import type { AuthAction } from "./auth";
import { addNote, applyUpdate, configOptionsOf, cut, LINE_CHARS, MAX_LIST, newChatState, turnEnded, turnStarted, type AcpChatState, type TurnState } from "./chat";
import { Consent, CONSENT_FILE } from "./consent";
import { chatIdOf, chatKeyOf } from "./ids";
import { stepLines } from "./items";
import { machineKey, type Machine, type MachineDeps } from "./machine";
import { AcpProcess, AcpStartError, type ClientHandlers, type ExitWhy } from "./process";
import { ChatRecords, RECORDS_FILE, recordsPath } from "./records";
import { registryAgent, type Launch } from "./registry";

export const AGENT_IDLE_MS = 300000;
const RECORD_EVERY_MS = 60000; // a chat's record, at most this often at a turn's end
const MAX_QUESTIONS = 4; // of a form
const HEADER_CHARS = 40; // a form's question's short label
const LIST_PAGES = 10, LIST_MAX = 500; // session/list
// Updates for a session no chat has yet (one the agent sent right after session/new answered), kept till its chat
// comes: this many sessions, this many updates each
const EARLY_SESSIONS = 16, EARLY_UPDATES = 256;
const AUTH_REQUIRED = -32000;
// How long a request that failed because the connection went waits for its process's end (which says how it ended):
// process.ts sees the exit, then reads what's left of its output, PIPE_GRACE_MS each
const ENDING_MS = 5000;

const QUEUED = "Queued: it goes when the agent's turn ends.";
const GONE = "This chat isn't open any more.";
const ALLOW_FIRST = "Allow this command first";
const CANT_REOPEN = "This agent can't reopen chats.";
const FORM_NOTE = "This agent asked for a form Talpy Den can't show.";
const ANSWERED = "Already answered";
const NOT_A_CHOICE = "That isn't one of this prompt's choices.";
const NOT_RUNNING = "The agent isn't running: send a message to start it.";
const NO_LINKS = "Links can't be opened here.";

// A chat in these is the agent's at work (or about to be)
const AT_WORK: ReadonlySet<TurnState> = new Set<TurnState>(["starting", "working", "waiting"]);

export interface AcpAskOption {
  id: string;
  label: string; // the agent's name for it
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

// What a chat's agent asks of you. A permission prompt: the agent's options, the step it asks about (toolCallId: the
// agent's own id, its item's key is items.ts toolKey of it) with its title, kind, change and command. A link to open
// (url): one option, "open", which opens it. A form (questions, converted from the agent's: a choice of words →
// those words, yes/no → Yes and No, words of your own → no options, the box's own text): no options; answered
// "accept" with the answers (keyed by question, as Claude's), or "decline". Any: null (cancelled).
export interface AcpAsk {
  id: string;
  chatKey: string;
  toolCallId: string | null;
  title: string;
  kind: string | null;
  options: AcpAskOption[];
  diff: string[];
  command: string;
  at: number;
  questions?: Question[];
  url?: string;
}

export type HostEvent =
  | { type: "changed"; chatKey: string } // a chat's state, asks, queue or process (gone from chats(): it closed)
  | { type: "ask"; ask: AcpAsk }
  | { type: "askGone"; askId: string; why: "answered" | "cancelled" | "ended" }
  | { type: "agents" }; // an agent's process started or ended

// What an agent's initialize answer offers, read defensively (anything missing or of another type: not offered)
export interface AgentOffers {
  load: boolean; // session/load: a chat opened again with its history replayed
  resume: boolean; // session/resume: opened again, its history kept by the agent
  list: boolean; // session/list
  close: boolean; // session/close
  image: boolean; // pictures in a prompt
  authMethods: Record<string, unknown>[]; // its sign-in methods as it sent them (each an object with a string id)
  agentInfo: { name: string; version: string } | null;
}

// A chat as the host hands it out. state is the host's own, read only: it changes as the agent's updates come
// (events say when). queued: your messages waiting for the agent's turn to end. offers: its agent's, as its process
// answered (null: none has yet)
export interface AcpChatView {
  key: string;
  machine: Machine;
  agent: AcpAgentId;
  chatId: string;
  state: AcpChatState;
  asks: AcpAsk[];
  queued: string[];
  process: "starting" | "running" | "gone";
  offers: AgentOffers | null;
}

export interface StartChat {
  machine: Machine;
  agent: AcpAgentId;
  cwd: string;
  launch: Launch; // (launchOf's)
  env?: Record<string, string>; // overrides for the agent's process (part of its process's key)
  text?: string; // the first message
  config?: Record<string, string | boolean>; // its session config options, set before the first message
}

export type HostDeps = MachineDeps & {
  stateDir: string; // Talpy Den's state folder: the chats' record and the yeses to commands
  log(m: string): void;
  now?: () => number;
  openExternal?(url: string): Promise<boolean>; // (a link an agent asks to open)
  idleMs?: number; // (AGENT_IDLE_MS; a test's shorter)
};

type OpenResult = { ok: boolean; key?: string; message: string; replayed: boolean };

interface Proc {
  readonly key: string;
  readonly machine: Machine;
  readonly agent: AcpAgentId;
  status: "starting" | "running" | "gone";
  ready: Promise<AcpProcess>;
  process?: AcpProcess;
  offers?: AgentOffers;
  users: number; // the host's requests on it in flight (a start, an open, a list): it isn't idle meanwhile
  idleTimer?: ReturnType<typeof setTimeout>;
  readonly abort: AbortController; // (its start, as the host ends)
  readonly early: Map<string, acp.SessionUpdate[]>; // by session id
}

interface Picture { mime: string; data: string }

interface OpenAsk {
  ask: AcpAsk;
  chat: Chat;
  settle(optionId: string | null, answers?: Answers): string | null; // null: answered; else why not
  drop(): void; // the agent is gone: answered as cancelled, for the SDK's sake
}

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
  readonly queue: { text: string; pictures: Picture[] }[];
  prompting: boolean; // a session/prompt in flight
  opening?: Promise<OpenResult>;
  replayed: boolean;
  readonly startedAt: number;
  recordedAt: number;
  unrecorded: boolean; // changed since its record was written
  closed: boolean;
}

/** The host a core makes (the core service's, a VS Code window's own). It starts nothing and reads nothing till an
 * agent is used. Agents run in this process's environment, VS Code's own variables left out (helperEnv); remote.py
 * (for an agent on a host or in a container) through the Python backend in codeDir, with python's Python; the chats'
 * record and the yeses to commands are in Talpy Den's state folder */
export function agentHostOf(o: { codeDir: string; python: () => string; log(m: string): void; openExternal?(url: string): Promise<boolean> }): AcpHost {
  const env = helperEnv(process.env);
  let helpers: Backend | undefined;
  return new AcpHost({
    env,
    backendJson: (argv, timeoutMs) => (helpers ??= new Backend(o.codeDir, o.python, env)).helperJson(argv, timeoutMs),
    stateDir: dirname(recordsPath(env)),
    log: o.log,
    openExternal: o.openExternal,
  });
}

/** A process's key: the machine, the agent and a hash of the environment's overrides (sorted), never their values */
export function processKeyOf(machine: Machine, agent: AcpAgentId, env: Record<string, string>): string {
  const sorted = Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${machineKey(machine)}|${agent}|${createHash("sha256").update(JSON.stringify(sorted), "utf8").digest("hex")}`;
}

export class AcpHost implements Disposable {
  private readonly emitter = new Emitter<HostEvent>();
  readonly events: Event<HostEvent> = this.emitter.event;
  private readonly procs = new Map<string, Proc>();
  private readonly chatList = new Map<string, Chat>();
  private readonly asks = new Map<string, OpenAsk>();
  private readonly shown = new Map<string, number>(); // chat key -> the windows that show it
  private readonly now: () => number;
  private pending = 0; // starts in flight
  private recordsFile?: ChatRecords;
  private consentFile?: Consent;
  private disposed = false;

  constructor(private readonly deps: HostDeps) {
    this.now = deps.now ?? Date.now;
  }

  chats(): AcpChatView[] {
    return [...this.chatList.values()].map((c) => this.viewOf(c));
  }

  chat(key: string): AcpChatView | undefined {
    const c = this.chatList.get(key);
    return c && this.viewOf(c);
  }

  /** A new chat (session/new) with the agent on the machine, its process started first if it isn't running; then its
   * config options set and its first message sent (not waited for). A package runner's launch needs your yes first
   * (Consent); an agent that wants a sign-in says so, with the ways to (signIn) */
  async start(o: StartChat): Promise<{ ok: true; key: string } | { ok: false; message: string; signIn?: AuthAction[] }> {
    if (this.disposed) return { ok: false, message: GONE };
    const env = { ...o.env };
    if (!this.consented(o.agent, o.launch, env)) return { ok: false, message: ALLOW_FIRST };
    const name = nameOf(o.agent);
    this.pending++;
    const proc = this.claim(o.machine, o.agent, o.launch, env);
    try {
      let p: AcpProcess;
      try {
        p = await proc.ready;
      } catch (error) {
        return { ok: false, message: startFailed(error, name) };
      }
      let r: unknown;
      try {
        r = await p.agent.request(acp.methods.agent.session.new, { cwd: o.cwd, mcpServers: [] });
      } catch (error) {
        if (error instanceof acp.RequestError && error.code === AUTH_REQUIRED) return { ok: false, message: `Sign in to ${name} first.`, signIn: [] };
        return { ok: false, message: `${name} couldn't start a chat: ${messageOf(error)}` };
      }
      const sessionId = objectOf(r)?.sessionId;
      if (this.disposed) return { ok: false, message: GONE };
      if (typeof sessionId !== "string" || !sessionId || this.chatList.has(chatKeyOf(o.machine, o.agent, sessionId)))
        return { ok: false, message: `${name} didn't start a chat.` };
      const now = this.now();
      const chat = this.newChat(o.machine, o.agent, sessionId, o.cwd, o.launch, env, now);
      chat.proc = proc;
      chat.offers = proc.offers ?? null;
      setUp(chat.state, r);
      chat.state.state = "idle";
      for (const u of proc.early.get(sessionId) ?? []) applyUpdate(chat.state, u, now);
      proc.early.delete(sessionId);
      this.chatList.set(chat.key, chat);
      this.record(chat, true);
      this.changed(chat);
      for (const [id, value] of Object.entries(o.config ?? {})) await this.setConfig(chat.key, id, value);
      if (o.text) await this.send(chat.key, o.text);
      return { ok: true, key: chat.key };
    } finally {
      this.pending--;
      this.unclaim(proc);
    }
  }

  /** A chat the agent has (its own, or one Talpy Den started) opened here: session/load (its history replayed into
   * the chat), else session/resume (the agent keeps its history: a note says where it is), else refused. One open
   * already, and its agent running: as it is */
  open(machine: Machine, agent: AcpAgentId, sessionId: string, cwd: string, launch: Launch): Promise<OpenResult> {
    return this.openChat(machine, agent, sessionId, cwd, launch, {});
  }

  /** Your message to the chat (pictures only to an agent that takes them): sent now when the agent is idle, else
   * queued till its turn ends; a chat whose agent ended starts it again and opens the chat first. Done once it's sent
   * or queued (not when the turn ends) */
  async send(key: string, text: string, pictures: Picture[] = []): Promise<{ ok: boolean; queued: boolean; message: string }> {
    const chat = this.chatList.get(key);
    if (!chat || this.disposed) return { ok: false, queued: false, message: GONE };
    if (!text.trim() && !pictures.length) return { ok: false, queued: false, message: "Write a message first." };
    if (pictures.length && chat.offers && !chat.offers.image) return { ok: false, queued: false, message: `${nameOf(chat.agent)} doesn't take pictures.` };
    chat.queue.push({ text, pictures });
    if (chat.prompting || chat.opening || AT_WORK.has(chat.state.state)) {
      this.changed(chat);
      return { ok: true, queued: true, message: QUEUED };
    }
    if (chat.proc?.status !== "running") {
      this.changed(chat);
      const r = await this.openChat(chat.machine, chat.agent, chat.sessionId, chat.state.cwd, chat.launch, chat.env);
      if (!r.ok) return { ok: false, queued: true, message: r.message };
      if (chat.closed || this.disposed) return { ok: false, queued: false, message: GONE };
    }
    const queued = chat.queue.length > 1;
    this.next(chat);
    return queued ? { ok: true, queued: true, message: QUEUED } : { ok: true, queued: false, message: "" };
  }

  /** Stops the agent's turn: its open asks answered cancelled, then session/cancel. The turn ends when the agent says
   * so ("Stopped."); the queue waits for your next send */
  async cancel(key: string): Promise<void> {
    const chat = this.chatList.get(key);
    const p = chat && this.running(chat);
    if (!chat || !p || (!chat.prompting && !chat.asks.size)) return;
    for (const open of [...chat.asks.values()]) {
      open.settle(null);
      this.closeAsk(open, "cancelled");
    }
    // (their answers go first: the SDK writes them in the microtasks before this)
    await new Promise<void>((done) => setImmediate(done));
    await p.agent.notify(acp.methods.agent.session.cancel, { sessionId: chat.sessionId }).catch(() => undefined);
  }

  /** Answers an ask: optionId one of its options (a form's: "accept", with answers, or "decline"), null to cancel it.
   * The first answer wins: one to an ask answered or gone is refused, "Already answered" */
  answer(askId: string, optionId: string | null, answers?: Answers): { ok: boolean; message: string } {
    const open = this.asks.get(askId);
    if (!open) return { ok: false, message: ANSWERED };
    const refused = open.settle(optionId, answers);
    if (refused) return { ok: false, message: refused };
    this.closeAsk(open, optionId === null ? "cancelled" : "answered");
    return { ok: true, message: "" };
  }

  /** One of the chat's session config options set (session/set_config_option); the agent's answer is its new set */
  async setConfig(key: string, id: string, value: string | boolean): Promise<{ ok: boolean; message: string }> {
    const chat = this.chatList.get(key);
    if (!chat) return { ok: false, message: GONE };
    const p = this.running(chat);
    if (!p) return { ok: false, message: NOT_RUNNING };
    const sessionId = chat.sessionId;
    try {
      const params: acp.SetSessionConfigOptionRequest =
        typeof value === "boolean" ? { sessionId, configId: id, type: "boolean", value } : { sessionId, configId: id, value };
      const r = await p.agent.request(acp.methods.agent.session.setConfigOption, params);
      setUp(chat.state, r);
      this.changed(chat);
      return { ok: true, message: "" };
    } catch (error) {
      return { ok: false, message: `${nameOf(chat.agent)} didn't take it: ${messageOf(error)}` };
    }
  }

  /** The chat's mode set (session/set_mode) */
  async setMode(key: string, modeId: string): Promise<{ ok: boolean; message: string }> {
    const chat = this.chatList.get(key);
    if (!chat) return { ok: false, message: GONE };
    const p = this.running(chat);
    if (!p) return { ok: false, message: NOT_RUNNING };
    try {
      await p.agent.request(acp.methods.agent.session.setMode, { sessionId: chat.sessionId, modeId });
      chat.state.mode = modeId;
      this.changed(chat);
      return { ok: true, message: "" };
    } catch (error) {
      return { ok: false, message: `${nameOf(chat.agent)} didn't take it: ${messageOf(error)}` };
    }
  }

  /** The chat leaves the list: its asks cancelled, its turn stopped, its record written, then session/close where the
   * agent offers it */
  async close(key: string): Promise<void> {
    const chat = this.chatList.get(key);
    if (!chat) return;
    for (const open of [...chat.asks.values()]) {
      open.settle(null);
      this.closeAsk(open, "cancelled");
    }
    const proc = chat.proc;
    const p = this.running(chat);
    const working = chat.prompting;
    chat.closed = true;
    chat.queue.length = 0;
    chat.state.state = "closed";
    this.record(chat, true);
    this.chatList.delete(key);
    this.changed(chat);
    if (p && proc) {
      proc.users++;
      try {
        if (working) await p.agent.notify(acp.methods.agent.session.cancel, { sessionId: chat.sessionId }).catch(() => undefined);
        if (proc.offers?.close) await p.agent.request(acp.methods.agent.session.close, { sessionId: chat.sessionId }).catch(() => undefined);
      } finally {
        this.unclaim(proc);
      }
    }
  }

  /** The chats the agent lists (session/list, every page up to LIST_MAX), in cwd when given; [] when it doesn't offer
   * a list, or can't be started */
  async listSessions(machine: Machine, agent: AcpAgentId, launch: Launch, cwd?: string): Promise<{ sessionId: string; cwd: string; title: string | null; updatedAt: number | null }[]> {
    if (this.disposed || !this.consented(agent, launch, {})) return [];
    const proc = this.claim(machine, agent, launch, {});
    try {
      const p = await proc.ready;
      if (!proc.offers?.list) return [];
      const out: { sessionId: string; cwd: string; title: string | null; updatedAt: number | null }[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < LIST_PAGES && out.length < LIST_MAX; page++) {
        const r = objectOf(await p.agent.request(acp.methods.agent.session.list, { ...(cwd ? { cwd } : {}), ...(cursor ? { cursor } : {}) }));
        for (const s of Array.isArray(r?.sessions) ? r.sessions : []) {
          const listed = listedOf(s);
          if (listed) out.push(listed);
        }
        cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
        if (!cursor) break;
      }
      return out.slice(0, LIST_MAX);
    } catch {
      return [];
    } finally {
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

  /** A chat working, waiting, starting or with queued text; a chat starting */
  busy(): boolean {
    if (this.pending > 0) return true;
    for (const c of this.chatList.values()) if (c.prompting || c.queue.length || AT_WORK.has(c.state.state)) return true;
    return false;
  }

  /** Every agent process ended, the chats let go of (what of their records wasn't written yet, written once more) */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.recordsFile) for (const c of this.chatList.values()) if (c.unrecorded) this.record(c, true);
    for (const open of this.asks.values()) open.drop();
    this.asks.clear();
    for (const proc of this.procs.values()) {
      clearTimeout(proc.idleTimer);
      proc.abort.abort();
      proc.process?.dispose();
    }
    this.procs.clear();
    this.chatList.clear();
    this.shown.clear();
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
      queued: c.queue.map((q) => q.text),
      process: c.proc && c.proc.status !== "gone" ? c.proc.status : "gone",
      offers: c.offers,
    };
  }

  private changed(chat: Chat): void {
    this.emitter.fire({ type: "changed", chatKey: chat.key });
  }

  private newChat(machine: Machine, agent: AcpAgentId, sessionId: string, cwd: string, launch: Launch, env: Record<string, string>, startedAt: number): Chat {
    return {
      key: chatKeyOf(machine, agent, sessionId), machine, agent, sessionId, chatId: chatIdOf(sessionId),
      state: newChatState(sessionId, cwd, this.now()), launch, env, proc: null, offers: null, asks: new Map(), queue: [],
      prompting: false, replayed: false, startedAt, recordedAt: -Infinity, unrecorded: false, closed: false,
    };
  }

  // The chat's agent's process, when it runs
  private running(chat: Chat): AcpProcess | undefined {
    return chat.proc?.status === "running" ? chat.proc.process : undefined;
  }

  private consented(agent: AcpAgentId, launch: Launch, env: Record<string, string>): boolean {
    if (!launch.needsYes) return true;
    const id = registryIdOf(agent);
    this.consentFile ??= new Consent(join(this.deps.stateDir, CONSENT_FILE));
    return this.consentFile.allowed(id, registryAgent(id)?.version ?? "", launch.kind, Object.keys(env));
  }

  // The process for (machine, agent, env): the one starting or running, else one started; in use (not idle) till
  // unclaim
  private claim(machine: Machine, agent: AcpAgentId, launch: Launch, env: Record<string, string>): Proc {
    const all = { ...launch.env, ...env };
    const key = processKeyOf(machine, agent, all);
    let proc = this.procs.get(key);
    if (!proc || proc.status === "gone") {
      const made: Proc = (proc = { key, machine, agent, status: "starting", ready: undefined!, users: 0, abort: new AbortController(), early: new Map() });
      this.procs.set(key, made);
      const handlers: ClientHandlers = {
        update: (n) => this.updated(made, n),
        permission: (r) => this.permission(made, r),
        elicitation: (r) => this.elicitation(made, r),
      };
      const spec = { machine, agentId: agent, argv: launch.argv, env: all, firstRun: launch.needsYes };
      made.ready = AcpProcess.start(spec, handlers, { env: this.deps.env, backendJson: this.deps.backendJson, log: this.deps.log, signal: made.abort.signal }).then(
        (p) => {
          made.process = p;
          if (this.disposed) {
            p.dispose();
            throw new Error("The agent's start was canceled.");
          }
          made.offers = offersOf(p.init);
          made.status = "running";
          p.onExit((why) => this.ended(made, why));
          this.emitter.fire({ type: "agents" });
          return p;
        },
        (error) => {
          made.status = "gone";
          if (this.procs.get(key) === made) this.procs.delete(key);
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

  private unclaim(proc: Proc): void {
    proc.users--;
    this.idleCheck(proc);
  }

  // Its idle end: on its way when nothing uses it (no request of the host's in flight, none of its chats at work, with
  // an ask, or shown), else not
  private idleCheck(proc: Proc | null | undefined): void {
    if (!proc || this.disposed || proc.status !== "running") return;
    if (this.inUse(proc)) {
      clearTimeout(proc.idleTimer);
      proc.idleTimer = undefined;
      return;
    }
    if (proc.idleTimer) return;
    proc.idleTimer = setTimeout(() => {
      proc.idleTimer = undefined;
      if (proc.status === "running" && !this.inUse(proc)) proc.process?.dispose();
    }, this.deps.idleMs ?? AGENT_IDLE_MS);
    proc.idleTimer.unref?.();
  }

  private inUse(proc: Proc): boolean {
    if (proc.users > 0) return true;
    for (const c of this.chatList.values()) {
      if (c.proc === proc && (c.prompting || c.asks.size || AT_WORK.has(c.state.state) || this.shown.has(c.key))) return true;
    }
    return false;
  }

  // Its process ended: its chats' asks go; a chat at work is stopped, saying why
  private ended(proc: Proc, why: ExitWhy): void {
    proc.status = "gone";
    clearTimeout(proc.idleTimer);
    proc.idleTimer = undefined;
    if (this.procs.get(proc.key) === proc) this.procs.delete(proc.key);
    if (this.disposed) return;
    const said = stoppedWhyOf(why, proc.machine);
    for (const chat of [...this.chatList.values()]) {
      if (chat.proc !== proc) continue;
      chat.proc = null;
      for (const open of [...chat.asks.values()]) {
        open.drop();
        this.closeAsk(open, "ended");
      }
      if (chat.prompting || AT_WORK.has(chat.state.state)) {
        chat.state.state = "stopped";
        chat.state.stoppedWhy = said;
        addNote(chat.state, said, why !== "ended", this.now());
      }
      chat.prompting = false;
      this.changed(chat);
    }
    this.emitter.fire({ type: "agents" });
  }

  // The oldest queued message to the agent, when it can take one
  private next(chat: Chat): void {
    const proc = chat.proc;
    const p = this.running(chat);
    if (!proc || !p || chat.closed || this.disposed || chat.prompting || chat.opening || !chat.queue.length) return;
    const { text, pictures } = chat.queue.shift()!;
    chat.prompting = true;
    turnStarted(chat.state, text, this.now());
    this.changed(chat);
    this.idleCheck(proc);
    const prompt: acp.ContentBlock[] = [{ type: "text", text }, ...pictures.map((x) => ({ type: "image" as const, mimeType: x.mime, data: x.data }))];
    p.agent.request(acp.methods.agent.session.prompt, { sessionId: chat.sessionId, prompt }).then(
      (r) => this.turnDone(chat, proc, stopOf(r), null),
      (error) => void this.endOf(proc, error).then(() => this.turnDone(chat, proc, "error", messageOf(error))),
    );
  }

  // Done at once for the agent's own error answer; for any other failure (the connection went as the agent's output
  // ended), once its process ended (which stops its chats, saying how), ENDING_MS at most
  private endOf(proc: Proc, error: unknown): Promise<void> {
    const p = proc.process;
    if (error instanceof acp.RequestError || !p || proc.status !== "running") return Promise.resolve();
    return new Promise((done) => {
      const finish = () => {
        clearTimeout(timer);
        exit.dispose();
        done();
      };
      const timer = setTimeout(finish, ENDING_MS);
      timer.unref?.();
      const exit = p.onExit(finish);
    });
  }

  // A turn's end: the queue goes on after one that ended as the agent meant it to; after one stopped or failed it
  // waits for your next send
  private turnDone(chat: Chat, proc: Proc, stop: acp.StopReason | "error", message: string | null): void {
    if (this.disposed || chat.proc !== proc || !chat.prompting) return; // (its agent ended meanwhile: said then)
    chat.prompting = false;
    if (chat.closed) return;
    turnEnded(chat.state, stop, message, this.now());
    this.record(chat, false);
    this.changed(chat);
    if (stop !== "cancelled" && stop !== "error") this.next(chat);
    this.idleCheck(proc);
  }

  // Its record written now (force), else at most once in RECORD_EVERY_MS (else marked unrecorded)
  private record(chat: Chat, force: boolean): void {
    const now = this.now();
    if (!force && now - chat.recordedAt < RECORD_EVERY_MS) {
      chat.unrecorded = true;
      return;
    }
    chat.recordedAt = now;
    chat.unrecorded = false;
    this.records().put({
      machine: machineKey(chat.machine), agent: chat.agent, sessionId: chat.sessionId, chatId: chat.chatId, cwd: chat.state.cwd,
      title: chat.state.title, startedAt: chat.startedAt, lastAt: chat.state.lastAt,
    });
  }

  private records(): ChatRecords {
    return (this.recordsFile ??= new ChatRecords(join(this.deps.stateDir, RECORDS_FILE), { log: this.deps.log, now: this.now }));
  }

  private openChat(machine: Machine, agent: AcpAgentId, sessionId: string, cwd: string, launch: Launch, env: Record<string, string>): Promise<OpenResult> {
    if (this.disposed) return Promise.resolve({ ok: false, message: GONE, replayed: false });
    const key = chatKeyOf(machine, agent, sessionId);
    const was = this.chatList.get(key);
    if (was?.opening) return was.opening;
    if (was?.proc?.status === "running") return Promise.resolve({ ok: true, key, message: "", replayed: was.replayed });
    if (!this.consented(agent, launch, env)) return Promise.resolve({ ok: false, message: ALLOW_FIRST, replayed: false });
    const chat = was ?? this.newChat(machine, agent, sessionId, cwd, launch, env,
      this.records().bySessionId(machineKey(machine), agent, sessionId)?.startedAt ?? this.now());
    chat.launch = launch;
    chat.env = env;
    chat.state.state = "starting";
    if (!was) this.chatList.set(key, chat);
    this.changed(chat);
    const opening = this.reopen(chat, !was).finally(() => (chat.opening = undefined));
    chat.opening = opening;
    return opening;
  }

  // The chat opened with its agent (started first, if it isn't running): loaded, else resumed. A new one that can't be
  // leaves the list; one that was there stops, saying why
  private async reopen(chat: Chat, fresh: boolean): Promise<OpenResult> {
    const name = nameOf(chat.agent);
    const proc = this.claim(chat.machine, chat.agent, chat.launch, chat.env);
    chat.proc = proc;
    let replayed = false;
    let message: string | null = null;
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
      const params = { sessionId: chat.sessionId, cwd: chat.state.cwd, mcpServers: [] };
      proc.early.delete(chat.sessionId);
      const kept = chat.state;
      let loaded = false;
      if (offers.load) {
        // (its history comes again: the chat starts anew, its title kept till the agent says another)
        chat.state = newChatState(chat.sessionId, kept.cwd, this.now());
        chat.state.state = "starting";
        chat.state.title = kept.title;
        try {
          setUp(chat.state, await p.agent.request(acp.methods.agent.session.load, params));
          loaded = replayed = true;
        } catch (error) {
          if (!offers.resume || chat.proc !== proc) throw error;
          chat.state = kept;
        }
      }
      if (!loaded) {
        if (!offers.resume) {
          message = CANT_REOPEN;
          throw new Error(CANT_REOPEN);
        }
        setUp(chat.state, await p.agent.request(acp.methods.agent.session.resume, params));
        if (!chat.state.entries.length) addNote(chat.state, `Earlier messages are in ${name}'s own history.`, false, this.now());
      }
    } catch (error) {
      if (message === null) await this.endOf(proc, error);
      if (this.disposed) return { ok: false, message: GONE, replayed: false };
      // (its process ended meanwhile: why, as it was said; else the agent's own answer)
      message ??= chat.state.state === "stopped" && chat.state.stoppedWhy ? chat.state.stoppedWhy : `${name} couldn't open this chat: ${messageOf(error)}`;
      if (chat.proc === proc) chat.proc = null;
      if (fresh) {
        chat.closed = true;
        if (this.chatList.get(chat.key) === chat) this.chatList.delete(chat.key);
      } else {
        chat.state.state = "stopped";
        chat.state.stoppedWhy = message;
      }
      this.changed(chat);
      return { ok: false, message, replayed: false };
    } finally {
      this.unclaim(proc);
    }
    if (this.disposed || chat.closed) return { ok: false, message: GONE, replayed: false }; // (closed meanwhile)
    chat.replayed = replayed;
    if (chat.state.state === "starting" || chat.state.state === "stopped") chat.state.state = "idle";
    chat.state.stoppedWhy = null;
    this.record(chat, true);
    this.changed(chat);
    this.idleCheck(proc);
    return { ok: true, key: chat.key, message: "", replayed };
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
      // (a session no chat has yet: kept till its chat comes, a few)
      let early = proc.early.get(n.sessionId);
      if (!early) {
        if (proc.early.size >= EARLY_SESSIONS) return;
        proc.early.set(n.sessionId, (early = []));
      }
      if (early.length < EARLY_UPDATES) early.push(n.update);
      return;
    }
    if (chat.proc !== proc || chat.closed) return;
    applyUpdate(chat.state, n.update, this.now());
    if (n.update.sessionUpdate === "session_info_update") chat.unrecorded = true;
    this.changed(chat);
  }

  private permission(proc: Proc, r: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    const cancelled: acp.RequestPermissionResponse = { outcome: { outcome: "cancelled" } };
    const chat = this.chatOn(proc, r?.sessionId);
    if (!chat) return Promise.resolve(cancelled);
    const now = this.now();
    const call = objectOf(r.toolCall);
    const toolCallId = typeof call?.toolCallId === "string" ? call.toolCallId : null;
    // (the step it asks about, as the ask has it, into the chat: one the agent didn't send before shows there too)
    if (toolCallId) applyUpdate(chat.state, { ...(call as acp.ToolCallUpdate), sessionUpdate: "tool_call_update" }, now);
    const step = toolCallId ? chat.state.tools.get(toolCallId) : undefined;
    const input = objectOf(step?.input);
    const ask: AcpAsk = {
      id: randomUUID(),
      chatKey: chat.key,
      toolCallId,
      title: cut(step?.title ?? (typeof call?.title === "string" ? call.title : ""), LINE_CHARS),
      kind: step?.kind ?? null,
      options: optionsOf(r.options),
      diff: step ? stepLines(step, chat.state.cwd) : [],
      command: typeof input?.command === "string" ? cut(input.command) : "",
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
      }),
    );
  }

  private elicitation(proc: Proc, r: acp.CreateElicitationRequest): Promise<acp.CreateElicitationResponse> {
    const request = r as unknown as Record<string, unknown>;
    const chat = this.chatOn(proc, request.sessionId);
    if (!chat) return Promise.resolve({ action: "decline" });
    const now = this.now();
    const base = {
      id: randomUUID(),
      chatKey: chat.key,
      toolCallId: typeof request.toolCallId === "string" ? request.toolCallId : null,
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
      return new Promise((resolve) =>
        this.opened(chat, ask, {
          settle: (optionId) => {
            if (optionId === null) resolve({ action: "cancel" });
            else if (optionId !== "open") return NOT_A_CHOICE;
            else if (!this.deps.openExternal) return NO_LINKS;
            else {
              void this.deps.openExternal(url).catch(() => false);
              resolve({ action: "accept" });
            }
            return null;
          },
          drop: () => resolve({ action: "cancel" }),
        }),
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
          settle: (optionId, answers) => {
            if (optionId === null) resolve({ action: "cancel" });
            else if (optionId === "decline") resolve({ action: "decline" });
            else if (optionId === "accept") resolve({ action: "accept", content: form.content(answers ?? {}) });
            else return NOT_A_CHOICE;
            return null;
          },
          drop: () => resolve({ action: "cancel" }),
        }),
      );
    }
    return Promise.resolve({ action: "decline" });
  }

  // An ask of the chat's agent, open
  private opened(chat: Chat, ask: AcpAsk, how: Pick<OpenAsk, "settle" | "drop">): void {
    const open: OpenAsk = { ask, chat, ...how };
    this.asks.set(ask.id, open);
    chat.asks.set(ask.id, open);
    if (chat.state.state === "working" || chat.state.state === "idle") chat.state.state = "waiting";
    this.emitter.fire({ type: "ask", ask });
    this.changed(chat);
    this.idleCheck(chat.proc);
  }

  // An ask answered, cancelled or gone with its agent
  private closeAsk(open: OpenAsk, why: "answered" | "cancelled" | "ended"): void {
    const { ask, chat } = open;
    this.asks.delete(ask.id);
    chat.asks.delete(ask.id);
    if (!chat.asks.size && chat.state.state === "waiting") chat.state.state = chat.prompting ? "working" : "idle";
    this.emitter.fire({ type: "askGone", askId: ask.id, why });
    this.changed(chat);
    this.idleCheck(chat.proc);
  }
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
    image: objectOf(caps?.promptCapabilities)?.image === true,
    authMethods: Array.isArray(methods) ? methods.filter((m) => typeof objectOf(m)?.id === "string").slice(0, MAX_LIST) : [],
    agentInfo: typeof info?.name === "string" ? { name: cut(info.name, LINE_CHARS), version: typeof info.version === "string" ? cut(info.version, LINE_CHARS) : "" } : null,
  };
}

function objectOf(v: unknown): Record<string, any> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : null;
}

function nameOf(agent: AcpAgentId): string {
  return agentInfo(agent).name;
}

function messageOf(error: unknown): string {
  return cut(error instanceof Error ? error.message : String(error), LINE_CHARS);
}

// What a chat says when its agent's process ended mid-turn
function stoppedWhyOf(why: ExitWhy, m: Machine): string {
  if (why === "ended") return "The agent ended.";
  if (why === "lost") return `The connection to ${m.kind === "here" ? "this computer" : m.ident} was lost.`;
  return "The agent crashed.";
}

// Why an agent didn't start, for the UI (an AcpStartError's message, the command and what it printed; never logged)
function startFailed(error: unknown, name: string): string {
  if (!(error instanceof AcpStartError)) return `${name} didn't start.`;
  const lines = [`${name} didn't start. ${error.message}`];
  if (error.why !== "lost" && error.why !== "ended") lines.push(`Command: ${error.shown}`);
  if (error.said) lines.push(`It printed: ${error.said}`);
  return lines.join("\n");
}

function stopOf(r: unknown): acp.StopReason {
  const stop = objectOf(r)?.stopReason;
  return typeof stop === "string" ? (stop as acp.StopReason) : "end_turn";
}

// A session/new, load, resume or set_config_option answer's modes and config options into the chat
function setUp(s: AcpChatState, r: unknown): void {
  const answer = objectOf(r);
  const modes = objectOf(answer?.modes);
  if (modes) {
    if (typeof modes.currentModeId === "string") s.mode = modes.currentModeId;
    if (Array.isArray(modes.availableModes))
      s.modes = modes.availableModes.slice(0, MAX_LIST).flatMap((m: unknown) => {
        const mode = objectOf(m);
        return typeof mode?.id === "string" ? [{ id: mode.id, name: cut(typeof mode.name === "string" ? mode.name : mode.id, LINE_CHARS) }] : [];
      });
  }
  if (Array.isArray(answer?.configOptions)) {
    try {
      s.config = configOptionsOf(answer.configOptions as acp.SessionConfigOption[]);
    } catch {
      // (not options as ACP has them: those kept)
    }
  }
}

function optionsOf(list: unknown): AcpAskOption[] {
  const kinds: readonly string[] = ["allow_once", "allow_always", "reject_once", "reject_always"];
  return (Array.isArray(list) ? list : []).slice(0, MAX_LIST).flatMap((o: unknown) => {
    const option = objectOf(o);
    if (typeof option?.optionId !== "string" || typeof option.name !== "string" || !kinds.includes(option.kind)) return [];
    return [{ id: option.optionId, label: cut(option.name, LINE_CHARS), kind: option.kind as AcpAskOption["kind"] }];
  });
}

function listedOf(v: unknown): { sessionId: string; cwd: string; title: string | null; updatedAt: number | null } | null {
  const s = objectOf(v);
  if (typeof s?.sessionId !== "string" || !s.sessionId || typeof s.cwd !== "string") return null;
  const at = typeof s.updatedAt === "string" ? Date.parse(s.updatedAt) : NaN;
  return { sessionId: s.sessionId, cwd: s.cwd, title: typeof s.title === "string" && s.title ? cut(s.title, LINE_CHARS) : null, updatedAt: Number.isFinite(at) ? at : null };
}

// An https or http address, else null
function webAddress(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? v : null;
  } catch {
    return null;
  }
}

interface Choice { label: string; value: string | boolean; description: string }

// An elicitation form as questions, and your answers as its content; null when it can't be shown so (no question,
// more than MAX_QUESTIONS, or one that isn't a choice of words, yes/no or words of your own)
function formOf(schema: unknown): { questions: Question[]; content(answers: Answers): Record<string, string | boolean> } | null {
  const properties = objectOf(objectOf(schema)?.properties);
  const entries = Object.entries(properties ?? {});
  if (!entries.length || entries.length > MAX_QUESTIONS) return null;
  const fields: { key: string; question: string; header: string; choices: Choice[] }[] = [];
  for (const [key, raw] of entries) {
    const p = objectOf(raw);
    const title = typeof p?.title === "string" ? p.title : "";
    const description = typeof p?.description === "string" ? p.description : "";
    const choices: Choice[] | null =
      p?.type === "boolean" ? [{ label: "Yes", value: true, description: "" }, { label: "No", value: false, description: "" }]
      : p?.type === "string" ? choicesOf(p)
      : null;
    if (!choices) return null;
    let question = cut(description || title || key, LINE_CHARS);
    if (fields.some((f) => f.question === question)) question = cut(`${question} (${key})`, LINE_CHARS);
    if (fields.some((f) => f.question === question)) return null;
    fields.push({ key, question, header: cut(title || key, HEADER_CHARS), choices });
  }
  const questions = fields.map((f) => ({
    question: f.question,
    header: f.header,
    multiSelect: false,
    options: f.choices.map((c) => ({ label: c.label, description: c.description })),
  }));
  const content = (answers: Answers): Record<string, string | boolean> => {
    const out: Record<string, string | boolean> = {};
    for (const f of fields) {
      const given = answers[f.question]?.[0];
      if (typeof given !== "string") continue;
      const picked = f.choices.find((c) => c.label === given);
      if (picked) out[f.key] = picked.value;
      else if (f.choices.every((c) => typeof c.value === "string")) out[f.key] = given; // (your own words)
    }
    return out;
  };
  return { questions, content };
}

// A string property's choices (its oneOf's, else its enum's), [] for words of your own, null when they aren't words
function choicesOf(p: Record<string, any>): Choice[] | null {
  const out: Choice[] = [];
  const add = (value: string, label: string, description: string) => {
    const shown = out.some((c) => c.label === label) ? `${label} (${value})` : label;
    out.push({ label: cut(shown, LINE_CHARS), value, description: cut(description, LINE_CHARS) });
  };
  if (Array.isArray(p.oneOf)) {
    for (const o of p.oneOf.slice(0, MAX_LIST)) {
      const c = objectOf(o);
      if (typeof c?.const !== "string") return null;
      add(c.const, typeof c.title === "string" && c.title ? c.title : c.const, typeof c.description === "string" ? c.description : "");
    }
  } else if (Array.isArray(p.enum)) {
    for (const v of p.enum.slice(0, MAX_LIST)) {
      if (typeof v !== "string") return null;
      add(v, v, "");
    }
  }
  return out;
}
