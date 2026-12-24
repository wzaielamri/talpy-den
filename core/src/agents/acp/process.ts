// One coding agent's process: its command started on its machine (machine.ts runLine), here under setpriv
// --pdeathsig TERM when it can (pdeathsig.ts: it ends with the core even when that's killed; for a host or a
// container that's the local ssh or engine), its stdout through a line filter into the ACP SDK's client
// connection, initialized (INIT_TIMEOUT_MS, FIRST_RUN_TIMEOUT_MS for a launch that may download first); then the
// requests the caller sends through `agent`, the agent's own through the handlers, and how it ended.
// - Its stderr is drained and never read. The log says only the agent's id, the machine, "started", "ended (…)" and
//   counts: never what it printed, never a prompt or a reply.
// - Text on stdout before its first JSON-RPC message (npx's notices, a banner, a JSON logger's lines) is skipped, up
//   to NOISE_LINES lines or NOISE_BYTES; more is "not-acp" at once. One that printed only such text by the timeout,
//   or ends having sent no message (an installer stub that says it isn't installed), is "not-acp" too, the first line
//   it printed kept as `said` (for the UI only); one that printed nothing by then is "timeout". One that answers
//   initialize with an error, or with an ACP version other than PROTOCOL_VERSION, is "not-acp" as well. After the
//   first message a line that isn't JSON is dropped, and counted in the log at its end.
// - A command that isn't there, or can't be run, is "crashed" with a message that says so. A start can be canceled
//   (deps.signal): "ended".
// - A start that fails ends the process first (SIGTERM, SIGKILL after KILL_AFTER_MS): nothing is left behind. One
//   still running as the core exits gets SIGKILL then (leftAtExit.ts), the timer gone with the core.
// - Here it leads a process group of its own (spawned detached: a package runner's npx, or OpenCode, runs the agent as
//   a child of its own), and each of those signals goes to the whole group; what it left in its group as it exited
//   gets SIGTERM then, and SIGKILL KILL_AFTER_MS on. On a host or in a container it's the local ssh or engine's
//   process alone: the line there ends what runs there (remote.py's watcher), and an ssh's shared connection, which
//   it may have started, is never ended with it.
// - A key of Talpy Den's (a model server's: secretEnv) is in its environment here; on a host or in a container it
//   goes on the line's input, before anything else, with a config file for it (spec.config), and the line there sets
//   it in the agent's environment alone (machine.ts runLine).
// - On a host or in a container its line has a token (left.ts LeftThere, a folder every core shares): written before
//   it starts; one whose end there wasn't seen (its ssh, or engine, exited 255 or by a signal: the connection went,
//   maybe without a word, or it was ended here) is lost, and the next start there, this core's or another's, ends it
//   first; one that ended with the remote's own status goes, and a start that worked forgets those it ended. A line
//   there that says why it can't start (AGENT_MARK) fails with that; one that says it keeps no record there
//   (AGENT_NOTE) is logged.
// - One that goes on asking and never reads its answers isn't read meanwhile: those waiting stay few (OWED_HOLD); past
//   OWED_MAX all the same (they repeat its ids and what it sent), it's ended.
// - It ended: "ended" (exit 0, or disposed), "lost" (the ssh of a host exited 255: the connection went), "broken" (the
//   SDK closed the connection while it ran: a message past its size limit, its stdout closed; nothing reads it then, so
//   one that doesn't end within a moment is ended; or OWED_MAX), else "crashed"; requests still waiting for an answer
//   reject.
// - Each request's JSON-RPC id is noted as it goes, by its params (idOf): an ask the agent sends for one of them names
//   it so (an elicitation's requestId).
// - It runs in the home folder, never the core's own working folder: one process serves its agent's chats in every
//   folder, each chat's folder going to the agent as its session's cwd (session/new, load, resume).

import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { Readable, Transform, Writable, type TransformCallback } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import type { Disposable } from "../../events";
import { agentUmask } from "../../platform/linux/agentUmask";
import { killAtExit, type AtExit } from "../../platform/linux/leftAtExit";
import { underPdeathsig } from "../../platform/linux/pdeathsig";
import { onPath } from "../../platform/linux/searchPath";
import { BUILD } from "../../protocol/version";
import { shellQuote, UNSEEN_CHARS } from "../../shared/model";
import type { LeftThere } from "./left";
import { AGENT_MARK, AGENT_NOTE, END_WAIT_MS, homeOf, runLine, type Machine, type MachineDeps } from "./machine";

// (signal: aborted once the agent takes its request back, takenBack, or as the connection closes)
export interface ClientHandlers {
  update(n: acp.SessionNotification): void;
  permission(r: acp.RequestPermissionRequest, signal: AbortSignal): Promise<acp.RequestPermissionResponse>;
  elicitation(r: acp.CreateElicitationRequest, signal: AbortSignal): Promise<acp.CreateElicitationResponse>;
  authStatus?(n: acp.AuthStatusUpdateNotification): void; // (what it says of its sign-in changed: display only)
}

/** Whether an agent's request (its signal) ended as the agent took it back ($/cancel_request), not as the connection closed */
export function takenBack(signal: AbortSignal): boolean {
  return signal.reason instanceof acp.RequestError && signal.reason.code === -32800;
}

export type ExitWhy = "ended" | "crashed" | "not-acp" | "timeout" | "lost" | "broken";

export interface ProcessSpec {
  machine: Machine;
  agentId: string;
  argv: string[];
  env: Record<string, string>;
  firstRun?: boolean; // (a package runner's first launch: it may download the agent first)
  profileVars?: readonly string[]; // (on a host or in a container: its own keys, by name, from ~/.profile there)
  secretEnv?: Readonly<Record<string, string>>; // (a key of Talpy Den's own: here its environment's, there the line's input's)
  config?: { name: string; text: string }; // (on a host or in a container: a file the agent reads, the line writes there)
}

export const INIT_TIMEOUT_MS = 20000,
  FIRST_RUN_TIMEOUT_MS = 120000,
  KILL_AFTER_MS = 3000;
export const NOISE_LINES = 200,
  NOISE_BYTES = 256 * 1024;

// Answers to an agent's requests that wait for it to read them, in bytes, about (ANSWER_BYTES each, besides what they
// repeat of its own): how many till what it prints isn't read either, and how many end it
const OWED_HOLD = 256 * 1024, OWED_MAX = 4 * 1024 * 1024, ANSWER_BYTES = 200;

const PIECE_BYTES = 64 * 1024; // (what it's sent goes in pieces: whether it reads shows while a big one is still on its way)

// What a client advertises: never fs or terminal (it doesn't read, write or run anything for an agent)
const CLIENT_CAPABILITIES: acp.ClientCapabilities = {
  auth: { terminal: true },
  elicitation: { form: {}, url: {} },
  session: { configOptions: { boolean: {} } },
};

const PIPE_GRACE_MS = 1000; // its last output, read after it exited (a process it left may hold the pipe)
const SAID_CHARS = 200;
const SAID_BYTES = 4096; // (of its first line, kept to find SAID_CHARS in)

// (an AcpStartError's message, unless it has one of its own)
const START_FAILED: Record<ExitWhy, string> = {
  "not-acp": "This command doesn't speak ACP.",
  timeout: "The agent didn't answer in time.",
  crashed: "The agent stopped unexpectedly.",
  ended: "The agent exited before it was ready.",
  lost: "The connection was lost.",
  broken: "The agent's connection broke.",
};
const CANCELED = "The agent's start was canceled.";
const notFound = (file: string) => `The command ${file} wasn't found.`;
const noInterpreter = (file: string) => `The command ${file} can't be run: its interpreter wasn't found.`;
const notExecutable = (file: string) => `The command ${file} can't be run (not executable).`;
// (the version only when it's a small number: never an agent's own text)
const otherVersion = (v: unknown) =>
  `This agent uses an ACP version Talpy Den doesn't support${Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < 10000 ? ` (${v})` : ""}.`;

// A start that failed: why, the command (shown: its words, never its environment) and said (the first line it
// printed that wasn't a message, ≤ 200 characters, or null), both for the UI only: neither is enumerable, so an
// error logged or inspected whole never shows them
export class AcpStartError extends Error {
  declare readonly shown: string;
  declare readonly said: string | null;
  constructor(readonly why: ExitWhy, shown: string, said: string | null, message = START_FAILED[why]) {
    super(message);
    this.name = "AcpStartError";
    Object.defineProperties(this, { shown: { value: shown }, said: { value: said } });
  }
}

// The log's word for why
const LOGGED: Record<ExitWhy, string> = { ended: "ended", crashed: "crashed", "not-acp": "not ACP", timeout: "timeout", lost: "lost", broken: "connection broke" };

export class AcpProcess implements Disposable {
  readonly agent: acp.ClientContext;
  private initialized?: acp.InitializeResponse;
  private readonly connection: acp.ClientConnection;
  private readonly filter: LineFilter;
  private readonly exits = new Set<(why: ExitWhy) => void>();
  private status?: { code: number | null; signal: NodeJS.Signals | null }; // (none: it never started)
  private why?: ExitWhy; // (it ended, or its start failed)
  private starting = true;
  private disposed = false;
  private ended = false; // (disposed while it ran: its end is "ended")
  private broken = false; // (the SDK closed the connection while it ran, and it was ended for it: its end is "broken")
  private breaking?: NodeJS.Timeout;
  private killer?: NodeJS.Timeout;
  private grace?: NodeJS.Timeout;
  private readonly gone: Promise<void>; // it exited and its output was read (or PIPE_GRACE_MS passed)
  private readonly sentIds = new WeakMap<object, acp.JsonRpcId>(); // a request's params -> the id it went with
  private readonly owing: number[] = []; // (its requests read, not answered yet: each answer's bytes, about, the oldest first)
  private owed = 0; // (their sum)

  /** The agent's process, started and initialized; else an AcpStartError once it's gone. signal: cancels the start
   * ("ended"), not the process once it has started (dispose ends that) */
  static async start(
    spec: ProcessSpec,
    handlers: ClientHandlers,
    deps: MachineDeps & { log(m: string): void; signal?: AbortSignal; initTimeoutMs?: number /* tests */; left?: LeftThere },
  ): Promise<AcpProcess> {
    const who = `${spec.agentId} on ${spec.machine.kind === "here" ? "this computer" : spec.machine.ident}`;
    const shown = spec.argv.map(shellQuote).join(" ");
    const failed = (why: ExitWhy, message?: string): AcpStartError => {
      deps.log(`${who}: ended (${LOGGED[why]})`);
      return new AcpStartError(why, shown, null, message);
    };
    if (deps.signal?.aborted) throw failed("ended", CANCELED);
    const there = spec.machine.kind === "remote" ? spec.machine.ident : null;
    const ended = there !== null ? deps.left?.of(there) ?? [] : [];
    let line: Awaited<ReturnType<typeof runLine>>;
    try {
      line = await runLine(spec.machine, spec.argv, spec.env, deps, { profileVars: spec.profileVars, secretEnv: spec.secretEnv, ended, ...(spec.config ? { config: spec.config } : {}) });
    } catch (error) {
      if (deps.signal?.aborted) throw failed("ended", CANCELED); // (canceled as its line was asked for: not lost)
      throw failed("lost", error instanceof Error ? error.message : String(error));
    }
    if (deps.signal?.aborted) throw failed("ended", CANCELED);
    const cant = cantRun(line.file, line.env.PATH ?? "");
    if (cant) throw failed("crashed", cant);
    const p = new AcpProcess(spec, line, handlers, deps.log, who, there !== null ? deps.left : undefined);
    const timeoutMs = deps.initTimeoutMs ?? (spec.firstRun ? FIRST_RUN_TIMEOUT_MS : INIT_TIMEOUT_MS);
    await p.initialize(timeoutMs + (ended.length ? END_WAIT_MS : 0), shown, deps.signal);
    if (there !== null && ended.length) deps.left?.ended(there, ended);
    if (there !== null && p.filter.noted === "no-records") {
      deps.log(`${who}: no folder there is only yours, so no record of it is kept: it ends there only once its connection's end is seen`);
    }
    return p;
  }

  private readonly child: ChildProcess;
  private readonly group: boolean; // (it leads a process group of its own: here)
  private atExit: AtExit = { release: () => undefined };
  private readonly toIt: Writable; // (its stdin, in pieces)
  private pieces = 0;
  private spawnError?: string; // (why it couldn't start, when it couldn't: a message)

  private constructor(
    readonly spec: ProcessSpec,
    line: { file: string; args: string[]; env: NodeJS.ProcessEnv; token?: string; input?: string },
    handlers: ClientHandlers,
    private readonly log: (m: string) => void,
    private readonly who: string,
    left?: LeftThere,
  ) {
    const ssh = basename(line.file) === "ssh";
    const there = spec.machine.kind === "remote" && left && line.token ? { ident: spec.machine.ident, token: line.token } : null;
    if (there) left!.begin(there.ident, there.token); // (before it starts: a core that crashes still leaves it written)
    const [file, ...args] = underPdeathsig([line.file, ...line.args], line.env.PATH ?? "");
    const group = (this.group = spec.machine.kind === "here");
    // (here, under the core service, your user manager's umask, not the service's 0077 (agentUmask.ts): the files it
    // writes in your projects as in a terminal; set only around this synchronous spawn, which the child takes as it
    // forks)
    const mask = group ? agentUmask() : null;
    const was = mask === null ? null : process.umask(mask);
    let child: ChildProcess;
    try {
      child = this.child = spawn(file, args, { cwd: workingFolder(line.env), env: line.env, stdio: ["pipe", "pipe", "pipe"], detached: group });
    } finally {
      if (was !== null) process.umask(was);
    }
    this.name = !group ? line.token ?? null : child.pid === undefined ? null : String(child.pid);
    this.atExit = killAtExit(child, group); // (its SIGKILL timer goes with this process: then, SIGKILL as it exits)
    child.stderr!.resume(); // (drained, never read)
    child.stdin!.on("error", () => undefined); // (it may have exited)
    if (line.input) child.stdin!.write(line.input); // (the line's own, before any message: a key and a config there)
    // It couldn't start (no status, and "close" follows: cantRun said it could, but it went meanwhile), or a signal
    // couldn't be sent
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (child.pid !== undefined) return;
      // (a file that's there: the interpreter its first line names, or an ELF's, isn't)
      if (error.code === "ENOENT") this.spawnError = isThere(line.file, line.env.PATH ?? "") ? noInterpreter(line.file) : notFound(line.file);
      else if (error.code === "EACCES") this.spawnError = notExecutable(line.file);
    });
    this.filter = new LineFilter(() => this.failStart?.("not-acp"));
    this.filter.on("error", () => undefined); // (the SDK's reading may end it so)
    child.stdout!.pipe(this.filter);
    this.gone = new Promise((done) => {
      child.on("exit", (code, signal) => {
        this.status = { code, signal };
        this.filter.hold(false); // (what it still printed is read)
        clearTimeout(this.killer);
        if (group) this.endGroup();
        // (its end there not seen: the next start there ends it first; else it ended there)
        if (there) {
          if (code === null || code === 255) left!.lost(there.ident, there.token);
          else left!.done(there.ident, there.token);
        }
        // (a process it left behind may hold its stdout: what came within a moment is all)
        this.grace = setTimeout(() => (child.stdout!.destroy(), child.stderr!.destroy()), PIPE_GRACE_MS);
      });
      child.on("close", () => {
        if (there && !this.status) left!.done(there.ident, there.token); // (it never started: no exit)
        clearTimeout(this.grace);
        if (!group) clearTimeout(this.killer); // (a group's: till what it left ended)
        if (!this.status) this.atExit.release();
        if (!this.filter.writableEnded && !this.filter.destroyed) this.filter.end();
        done();
      });
    });
    const toIt = (this.toIt = new Writable({
      write: (bytes: Buffer, _encoding, done) => {
        const next = (at: number): void => {
          child.stdin!.write(bytes.subarray(at, at + PIECE_BYTES), (error) => {
            if (!error) this.pieces++;
            if (error || at + PIECE_BYTES >= bytes.length) done(error);
            else next(at + PIECE_BYTES);
          });
        };
        next(0);
      },
    }));
    toIt.on("error", () => undefined);
    toIt.on("drain", () => this.owe(0));
    child.stdin!.on("close", () => toIt.destroy());
    const stream = acp.ndJsonStream(Writable.toWeb(toIt) as WritableStream<Uint8Array>, Readable.toWeb(this.filter) as ReadableStream<Uint8Array>);
    // (what goes to it, in order, each request's id noted by its params as it goes)
    const noted = new TransformStream<acp.AnyMessage, acp.AnyMessage>({
      transform: (m, out) => {
        const r = m as { id?: acp.JsonRpcId; method?: unknown; params?: unknown };
        if (typeof r.method === "string" && r.id !== undefined && r.params !== null && typeof r.params === "object") this.sentIds.set(r.params, r.id);
        if (r.method === undefined) this.owe(-(this.owing.shift() ?? 0)); // (an answer, on its way)
        out.enqueue(m);
      },
    });
    // (what comes from it, one at a time, each that gets an answer noted)
    const read = stream.readable.getReader();
    const heard = new ReadableStream<acp.AnyMessage>({
      pull: async (out) => {
        const { value, done } = await read.read();
        if (done) return out.close();
        const bytes = answerBytes(value);
        if (bytes) {
          this.owing.push(bytes);
          this.owe(bytes);
        }
        out.enqueue(value);
      },
      cancel: (why) => read.cancel(why),
    }, { highWaterMark: 0 });
    void noted.readable.pipeTo(stream.writable).catch(() => undefined);
    this.connection = acp
      .client({ name: "talpy-den" })
      .onRequest(acp.methods.client.session.requestPermission, ({ params, signal }) => handlers.permission(params, signal))
      .onRequest(acp.methods.client.elicitation.create, ({ params, signal }) => handlers.elicitation(params, signal))
      .onNotification(acp.methods.client.session.update, ({ params }) => handlers.update(params))
      .onNotification(acp.methods.client.auth.statusUpdate, ({ params }) => handlers.authStatus?.(params))
      .connect({ readable: heard, writable: noted.writable });
    this.agent = this.connection.agent;
    // (once it's gone, the SDK reads what it printed to its end, which its handlers get, before it's closed)
    void this.gone.then(() => within(this.connection.closed, PIPE_GRACE_MS)).then(() => this.exited(ssh));
    // (closed by the SDK while it runs: its output's end may come a moment before its exit, else it broke)
    void this.connection.closed.then(() => {
      if (this.disposed || this.status || this.why) return; // (closed here, or it's gone)
      this.breaking = setTimeout(() => this.broke(), PIPE_GRACE_MS);
    });
  }

  /** The agent's answer to initialize */
  get init(): acp.InitializeResponse {
    return this.initialized!;
  }

  /** The JSON-RPC id the request sent with these params (the very object passed to agent.request) went with, once it
   * went; else undefined */
  idOf(params: object): acp.JsonRpcId | undefined {
    return this.sentIds.get(params);
  }

  /** Whether what it was sent still waits, as it doesn't read it */
  get unread(): boolean {
    return this.toIt.writableLength > 0;
  }

  /** How many pieces of what it was sent it has read so far */
  get taken(): number {
    return this.pieces;
  }

  // Answers it's owed, more or fewer: while many wait and it reads none, what it prints isn't read either
  private owe(bytes: number): void {
    this.owed += bytes;
    if (this.owed > OWED_MAX) this.broke();
    else this.filter.hold(this.owed > OWED_HOLD && this.unread && !this.disposed && !this.status && !this.why);
  }

  /** What names this process on its machine to a helper there (week.py --own): here its pid, which leads its group; on a
   * host or in a container its record's token. null: it never started */
  readonly name: string | null;

  /** cb once it has ended, with why (at once, if it has) */
  onExit(cb: (why: ExitWhy) => void): Disposable {
    const why = this.why;
    if (why && !this.starting) queueMicrotask(() => cb(why));
    else this.exits.add(cb);
    return { dispose: () => void this.exits.delete(cb) };
  }

  /** Ends it: requests in flight reject, the process gets SIGTERM, SIGKILL after KILL_AFTER_MS; "ended" */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.status) this.ended = true; // (an end of its own on its way stays its own)
    this.stop();
  }

  // (set while it starts: the start fails with why)
  private failStart?: (why: ExitWhy) => void;
  private startExit?: (ssh: boolean) => void;

  private initialize(timeoutMs: number, shown: string, signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      const fail = (why: ExitWhy, message?: string, said: () => string | null = () => this.filter.said): void => {
        if (!this.starting || this.why) return;
        this.why = why;
        clearTimeout(timer);
        signal?.removeEventListener("abort", canceled);
        this.stop();
        void this.gone.then(() => {
          this.starting = false;
          this.log(`${this.who}: ended (${LOGGED[why]})`);
          reject(new AcpStartError(why, shown, said(), message));
        });
      };
      this.failStart = fail;
      // Ended before it answered: one that sent no message and either printed something else or ended well isn't
      // an ACP agent (an installer stub saying it isn't installed); else as any end (one that couldn't start: why)
      // (its line there said why it can't start: that, as it is)
      this.startExit = (ssh) =>
        this.spec.machine.kind === "remote" && this.filter.marked ? fail("crashed", this.filter.marked, () => null)
        : !this.filter.seenMessage && (this.filter.skipped > 0 || this.status?.code === 0) ? fail("not-acp") : fail(this.endOf(ssh), this.spawnError);
      // No answer in time: one that printed only text that isn't a message isn't an ACP agent; one that said
      // nothing, or started to, is slow
      const timer = setTimeout(() => fail(!this.filter.seenMessage && this.filter.skipped > 0 ? "not-acp" : "timeout"), timeoutMs);
      const canceled = () => fail("ended", CANCELED);
      signal?.addEventListener("abort", canceled, { once: true });
      this.agent
        .request(acp.methods.agent.initialize, {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientInfo: { name: "talpy-den", title: "Talpy Den", version: BUILD.split("+")[0] },
          clientCapabilities: CLIENT_CAPABILITIES,
        })
        .then(
          (init: unknown) => {
            if (this.why) return;
            // (the SDK hands its answer over as it came)
            const version = init && typeof init === "object" ? (init as { protocolVersion?: unknown }).protocolVersion : undefined;
            if (version !== acp.PROTOCOL_VERSION) return fail("not-acp", otherVersion(version));
            clearTimeout(timer);
            signal?.removeEventListener("abort", canceled);
            this.initialized = init as acp.InitializeResponse;
            this.starting = false;
            this.failStart = this.startExit = undefined;
            const skipped = this.filter.skipped;
            this.log(`${this.who}: started${skipped ? ` (${skipped} line${skipped === 1 ? "" : "s"} before its first message skipped)` : ""}`);
            resolve();
          },
          // An error it answered with: it can't be talked to (the connection closing instead: its end says why)
          (error) => {
            if (error instanceof acp.RequestError) fail("not-acp");
          },
        );
    });
  }

  // The SDK closed the connection, and it's still running a moment on: nothing reads it, so it's ended ("broken")
  private broke(): void {
    if (this.disposed || this.status || this.why) return;
    this.broken = true;
    this.filter.hold(false);
    if (this.starting) this.failStart?.("broken");
    else this.stop();
  }

  // It exited and its output was read
  private exited(ssh: boolean): void {
    clearTimeout(this.breaking);
    if (this.starting) {
      this.startExit?.(ssh);
      return;
    }
    if (this.why) return; // (its start failed: said there)
    const why = (this.why = this.ended ? "ended" : this.broken ? "broken" : this.endOf(ssh));
    this.connection.close(new Error("The agent ended."));
    const dropped = this.filter.dropped;
    this.log(`${this.who}: ended (${LOGGED[why]})${dropped === 1 ? ", 1 line that wasn't JSON dropped" : dropped ? `, ${dropped} lines that weren't JSON dropped` : ""}`);
    for (const cb of [...this.exits]) {
      try {
        cb(why);
      } catch (err) {
        console.error("Error in an agent's exit listener:", err);
      }
    }
    this.exits.clear();
  }

  // How it ended, by its exit: 0 ended, an ssh's 255 lost (the connection went), else crashed
  private endOf(ssh: boolean): ExitWhy {
    const code = this.status?.code;
    return code === 0 ? "ended" : ssh && code === 255 ? "lost" : "crashed";
  }

  // Requests in flight reject; stdin closed, SIGTERM, SIGKILL after KILL_AFTER_MS (nothing, once it's gone), to its
  // whole group here
  private stop(): void {
    this.connection.close(new Error("The agent ended."));
    this.filter.hold(false);
    if (this.status || this.child.pid === undefined || this.killer) return;
    this.child.stdin!.end();
    this.signal("SIGTERM");
    this.killer = setTimeout(() => this.signal("SIGKILL"), KILL_AFTER_MS);
  }

  private signal(signal: NodeJS.Signals): void {
    if (!this.group) {
      this.child.kill(signal);
      return;
    }
    try {
      process.kill(-this.child.pid!, signal);
    } catch {
      // (none of the group runs any more)
    }
  }

  // It exited, leading its group: what it left there gets SIGTERM, then SIGKILL KILL_AFTER_MS on; the group no longer
  // kept for the core's exit once none of it runs (a group id is never given to another process while one of the
  // group runs)
  private endGroup(): void {
    if (!groupRuns(this.child.pid!)) return this.atExit.release();
    this.signal("SIGTERM");
    this.killer = setTimeout(() => {
      this.signal("SIGKILL");
      this.atExit.release();
    }, KILL_AFTER_MS);
  }
}

// How long the answer to a message of the agent's is, about (jsonrpc.js: one to a request repeats its id, one to what
// isn't a message all of it); 0: it gets none
function answerBytes(m: acp.AnyMessage): number {
  const r = m as { jsonrpc?: unknown; id?: unknown; method?: unknown };
  if (!("method" in r) && ("id" in r || "result" in r || "error" in r)) return 0; // (an answer of its own)
  if (r.jsonrpc !== "2.0" || typeof r.method !== "string") return ANSWER_BYTES + JSON.stringify(m).length;
  return "id" in r ? ANSWER_BYTES + (typeof r.id === "string" ? r.id.length : 0) + r.method.length : 0;
}

// Whether any process of the group pgid runs
function groupRuns(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

// Why file can't be run here (a message), or null: it isn't there (at its path, or on searchPath), or isn't an
// executable file. (So setpriv, which would run it, never fails to: its own failure would look like the agent's.)
function cantRun(file: string, searchPath: string): string | null {
  if (!file.includes("/")) {
    if (onPath(file, searchPath)) return null;
    const there = searchPath.split(delimiter).some((dir) => isAbsolute(dir) && existsSync(join(dir, file)));
    return there ? notExecutable(file) : notFound(file);
  }
  try {
    if (!statSync(file).isFile()) return notExecutable(file);
  } catch {
    return notFound(file);
  }
  try {
    accessSync(file, constants.X_OK);
    return null;
  } catch {
    return notExecutable(file);
  }
}

// Whether file is there: an absolute path, or a bare name on searchPath, as spawn finds it (never a file of that
// name in the core's own working folder)
function isThere(file: string, searchPath: string): boolean {
  return isAbsolute(file) ? existsSync(file) : !file.includes("/") && onPath(file, searchPath) !== undefined;
}

// Where it runs: the home folder (a host's or a container's ssh or engine too: the command there starts in that
// machine's home, as ssh's does), else /; never the core's own working folder (VS Code's is wherever it was started:
// a cloned repo, maybe), nor a chat's (one process serves chats in every folder: each one's goes as its session's cwd)
function workingFolder(env: NodeJS.ProcessEnv): string {
  const home = homeOf(env);
  try {
    return statSync(home).isDirectory() ? home : "/";
  } catch {
    return "/";
  }
}

// p settled, or ms passed
function within(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    const settled = () => (clearTimeout(timer), done());
    p.then(settled, settled);
  });
}

const NL = 0x0a;
const MARK = Buffer.from(AGENT_MARK + " ");
const NOTE = Buffer.from(AGENT_NOTE + " ");
const MARKED_BYTES = MARK.length + SAID_BYTES;

/** An agent's stdout as the SDK reads it: its JSON lines (from their first `{`), and no other. Before its first
 * JSON-RPC message (a line that is a JSON object with jsonrpc "2.0"), other lines (JSON ones too: a logger's) are
 * skipped and counted (skipped), the first non-empty one kept (said); more than NOISE_LINES of them or NOISE_BYTES
 * calls tooNoisy, once, and nothing passes from then on. After the first, a line that isn't JSON is dropped and
 * counted (dropped). A line of only whitespace isn't counted as one (its bytes are, before the first). Only a line
 * that may be the first message is held, up to NOISE_BYTES (it is one, whole, or it's text); after it a JSON line
 * passes as it comes, in pieces, and one that isn't is dropped as it comes (said keeps at most SAID_BYTES). A line
 * before it that starts with AGENT_MARK and a space is what an agent's line there says (marked: the rest of it, as
 * said is kept); one that starts with AGENT_NOTE and a space, what it notes (noted: the rest of it, the last), is
 * neither said nor counted as skipped. */
export class LineFilter extends Transform {
  seenMessage = false;
  skipped = 0;
  dropped = 0;
  marked: string | null = null;
  noted: string | null = null;
  private bytes = 0; // (before the first message)
  private failed = false;
  // at a line's start (its leading whitespace), in one that may be the first message, in a JSON line after it, in another
  private mode: "start" | "maybe" | "json" | "text" = "start";
  private maybe: Buffer[] = []; // (the line that may be the first message, as far as it came)
  private maybeBytes = 0;
  private saidText: string | null = null;
  private saidPart: Buffer[] = []; // (the first line that isn't a message, as far as it came, up to SAID_BYTES)
  private saidBytes = 0;
  private head: Buffer[] = []; // (the text line's start, up to MARKED_BYTES, while none was marked)
  private headBytes = 0;
  private holding = false;
  private held?: TransformCallback; // (the piece read last, not done with while it holds)

  constructor(private readonly tooNoisy: () => void) {
    super();
  }

  /** Reads no more of it (on), till told to go on */
  hold(on: boolean): void {
    this.holding = on;
    if (on) return;
    const go = this.held;
    this.held = undefined;
    go?.();
  }

  /** The first non-empty line it printed that wasn't a message (≤ SAID_CHARS, escapes and control characters left
   * out), or null */
  get said(): string | null {
    return this.saidText ?? (this.saidPart.length ? cleaned(Buffer.concat(this.saidPart)) || null : null);
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    let i = 0;
    while (i < chunk.length && !this.failed) {
      if (this.mode === "start") {
        const b = chunk[i];
        if (b === NL || b === 0x20 || b === 0x09 || b === 0x0d) {
          i++;
          if (!this.seenMessage) this.counted(1);
          continue;
        }
        if (b === 0x7b /* { */) this.mode = this.seenMessage ? "json" : "maybe";
        else this.textLine();
      }
      const nl = chunk.indexOf(NL, i);
      const end = nl < 0 ? chunk.length : nl + 1;
      const part = chunk.subarray(i, end);
      if (this.mode === "json") this.push(part);
      else if (this.mode === "maybe") this.maybePart(part);
      else if (!this.seenMessage) this.text(part);
      if (nl >= 0 && !this.failed) this.lineEnd();
      i = end;
    }
    if (this.holding) this.held = done;
    else done();
  }

  override _flush(done: TransformCallback): void {
    if (!this.failed) this.lineEnd();
    done();
  }

  // A line that isn't a message starts
  private textLine(): void {
    this.mode = "text";
    if (this.seenMessage) this.dropped++;
    else this.skipped++;
  }

  // Part of a line that may be the first message: held, unless the line is longer than NOISE_BYTES (text, then)
  private maybePart(part: Buffer): void {
    if (this.maybeBytes + part.length <= NOISE_BYTES) {
      this.maybe.push(part);
      this.maybeBytes += part.length;
      return;
    }
    const held = this.maybe;
    this.maybe = [];
    this.maybeBytes = 0;
    this.textLine();
    for (const p of [...held, part]) this.text(p);
  }

  private lineEnd(): void {
    if (this.mode === "maybe") {
      // The line that may have been the first message, whole: one passes; else it's text
      const line = Buffer.concat(this.maybe);
      this.maybe = [];
      this.maybeBytes = 0;
      if (isMessage(line)) {
        this.seenMessage = true;
        this.push(line);
      } else {
        this.textLine();
        this.text(line);
      }
    }
    // (a note of the line there: not what it said, nor a line skipped)
    const head = this.mode === "text" && this.head.length ? Buffer.concat(this.head) : null;
    this.head = [];
    this.headBytes = 0;
    if (head && head.subarray(0, NOTE.length).equals(NOTE)) {
      this.noted = cleaned(head.subarray(NOTE.length)) || null;
      this.skipped--;
      if (this.saidText === null) {
        this.saidPart = [];
        this.saidBytes = 0;
      }
    } else {
      if (this.mode === "text" && this.saidText === null && this.saidPart.length) {
        this.saidText = cleaned(Buffer.concat(this.saidPart)) || null;
        this.saidPart = [];
        this.saidBytes = 0;
      }
      if (head && head.subarray(0, MARK.length).equals(MARK)) this.marked = cleaned(head.subarray(MARK.length)) || null;
    }
    this.mode = "start";
  }

  // Part of a line before the first message that isn't one: counted, and kept while it may be what it said
  private text(part: Buffer): void {
    if (this.saidText === null && this.saidBytes < SAID_BYTES) {
      const kept = part.subarray(0, SAID_BYTES - this.saidBytes);
      this.saidPart.push(kept);
      this.saidBytes += kept.length;
    }
    if (this.marked === null && this.headBytes < MARKED_BYTES) {
      const kept = part.subarray(0, MARKED_BYTES - this.headBytes);
      this.head.push(kept);
      this.headBytes += kept.length;
    }
    this.counted(part.length);
  }

  // n more bytes before the first message: too many of them, or of lines, and it's over
  private counted(n: number): void {
    this.bytes += n;
    if (this.failed || (this.bytes <= NOISE_BYTES && this.skipped <= NOISE_LINES)) return;
    this.failed = true;
    this.tooNoisy();
  }
}

// Whether line is a JSON-RPC message: a JSON object with jsonrpc "2.0"
function isMessage(line: Buffer): boolean {
  try {
    const m: unknown = JSON.parse(line.toString("utf8"));
    return !!m && typeof m === "object" && !Array.isArray(m) && (m as { jsonrpc?: unknown }).jsonrpc === "2.0";
  } catch {
    return false;
  }
}

// A line as text to show: terminal escapes (OSC, such as a link's, and CSI, such as a colour's) and control
// characters left out, and what else reorders, hides or blanks out text (UNSEEN_CHARS: direction marks, overrides,
// zero widths), trimmed, at most SAID_CHARS (cut with …)
function cleaned(bytes: Buffer): string {
  const text = bytes
    .toString("utf8")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|(?=\x1b)|$)/g, "") // (one never ended: to the next escape, or the end)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
    .replace(UNSEEN_CHARS, (c) => (/\s/.test(c) ? " " : ""))
    .trim();
  const chars = Array.from(text);
  return chars.length > SAID_CHARS ? chars.slice(0, SAID_CHARS - 1).join("") + "…" : text;
}
