// One coding agent's process: its command started on its machine (machine.ts runLine), here under setpriv
// --pdeathsig TERM when it can (as gdbusMonitor.ts's gdbus is: it ends with the core even when that's killed; for a
// host or a container that's the local ssh or engine), its stdout through a line filter into the ACP SDK's client
// connection, initialized (INIT_TIMEOUT_MS, FIRST_RUN_TIMEOUT_MS for a launch that may download first); then the
// requests the caller sends through `agent`, the agent's own through the handlers, and how it ended.
// - Its stderr is drained and never read. The log says only the agent's id, the machine, "started", "ended (…)" and
//   counts: never what it printed, never a prompt or a reply.
// - Text on stdout before its first JSON line (npx's notices, a banner) is skipped, up to NOISE_LINES lines or
//   NOISE_BYTES; more is "not-acp" at once. One that printed only such text by the timeout, or ends having printed
//   no JSON (an installer stub that says it isn't installed), is "not-acp" too, the first line it printed kept as
//   `said` (for the UI only); one that printed nothing by then is "timeout". After the first JSON line a line that
//   isn't JSON is dropped, and counted in the log at its end.
// - A start that fails ends the process first (SIGTERM, SIGKILL after KILL_AFTER_MS): nothing is left behind.
// - It ended: "ended" (exit 0, or disposed), "lost" (the ssh of a host exited 255: the connection went), else
//   "crashed"; requests still waiting for an answer reject.

import { spawn, type ChildProcess } from "node:child_process";
import { basename } from "node:path";
import { Readable, Transform, Writable, type TransformCallback } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import type { Disposable } from "../../events";
import { underPdeathsig } from "../../platform/linux/gdbusMonitor";
import { BUILD } from "../../protocol/version";
import { shellQuote } from "../../shared/model";
import { runLine, type Machine, type MachineDeps } from "./machine";

export interface ClientHandlers {
  update(n: acp.SessionNotification): void;
  permission(r: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse>;
  elicitation(r: acp.CreateElicitationRequest): Promise<acp.CreateElicitationResponse>;
}

export type ExitWhy = "ended" | "crashed" | "not-acp" | "timeout" | "lost";

export interface ProcessSpec {
  machine: Machine;
  agentId: string;
  argv: string[];
  env: Record<string, string>;
  firstRun?: boolean; // (a package runner's first launch: it may download the agent first)
}

export const INIT_TIMEOUT_MS = 20000,
  FIRST_RUN_TIMEOUT_MS = 120000,
  KILL_AFTER_MS = 3000;
export const NOISE_LINES = 200,
  NOISE_BYTES = 256 * 1024;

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
};

// A start that failed: why, the command (shown: its words, never its environment) and said (the first line it
// printed that wasn't JSON, ≤ 200 characters, or null), both for the UI only
export class AcpStartError extends Error {
  constructor(readonly why: ExitWhy, readonly shown: string, readonly said: string | null, message = START_FAILED[why]) {
    super(message);
    this.name = "AcpStartError";
  }
}

// The log's word for why
const LOGGED: Record<ExitWhy, string> = { ended: "ended", crashed: "crashed", "not-acp": "not ACP", timeout: "timeout", lost: "lost" };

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
  private killer?: NodeJS.Timeout;
  private grace?: NodeJS.Timeout;
  private readonly gone: Promise<void>; // it exited and its output was read (or PIPE_GRACE_MS passed)

  /** The agent's process, started and initialized; else an AcpStartError once it's gone */
  static async start(
    spec: ProcessSpec,
    handlers: ClientHandlers,
    deps: MachineDeps & { log(m: string): void; initTimeoutMs?: number /* tests */ },
  ): Promise<AcpProcess> {
    const who = `${spec.agentId} on ${spec.machine.kind === "here" ? "this computer" : spec.machine.ident}`;
    const shown = spec.argv.map(shellQuote).join(" ");
    let line: Awaited<ReturnType<typeof runLine>>;
    try {
      line = await runLine(spec.machine, spec.argv, spec.env, deps);
    } catch (error) {
      deps.log(`${who}: ended (${LOGGED.lost})`);
      throw new AcpStartError("lost", shown, null, error instanceof Error ? error.message : String(error));
    }
    const p = new AcpProcess(spec, line, handlers, deps.log, who);
    await p.initialize(deps.initTimeoutMs ?? (spec.firstRun ? FIRST_RUN_TIMEOUT_MS : INIT_TIMEOUT_MS), shown);
    return p;
  }

  private readonly child: ChildProcess;

  private constructor(
    readonly spec: ProcessSpec,
    line: { file: string; args: string[]; env: NodeJS.ProcessEnv },
    handlers: ClientHandlers,
    private readonly log: (m: string) => void,
    private readonly who: string,
  ) {
    const ssh = basename(line.file) === "ssh";
    const [file, ...args] = underPdeathsig([line.file, ...line.args], line.env.PATH ?? "");
    const child = (this.child = spawn(file, args, { env: line.env, stdio: ["pipe", "pipe", "pipe"], detached: false }));
    child.stderr!.resume(); // (drained, never read)
    child.stdin!.on("error", () => undefined); // (it may have exited)
    child.on("error", () => undefined); // (it couldn't start: no status, and "close" follows; or a signal couldn't be sent)
    this.filter = new LineFilter(() => this.failStart?.("not-acp"));
    this.filter.on("error", () => undefined); // (the SDK's reading may end it so)
    child.stdout!.pipe(this.filter);
    this.gone = new Promise((done) => {
      child.on("exit", (code, signal) => {
        this.status = { code, signal };
        clearTimeout(this.killer);
        // (a process it left behind may hold its stdout: what came within a moment is all)
        this.grace = setTimeout(() => (child.stdout!.destroy(), child.stderr!.destroy()), PIPE_GRACE_MS);
      });
      child.on("close", () => {
        clearTimeout(this.grace);
        clearTimeout(this.killer);
        if (!this.filter.writableEnded && !this.filter.destroyed) this.filter.end();
        done();
      });
    });
    this.connection = acp
      .client({ name: "talpy-den" })
      .onRequest(acp.methods.client.session.requestPermission, ({ params }) => handlers.permission(params))
      .onRequest(acp.methods.client.elicitation.create, ({ params }) => handlers.elicitation(params))
      .onNotification(acp.methods.client.session.update, ({ params }) => handlers.update(params))
      .connect(acp.ndJsonStream(Writable.toWeb(child.stdin!) as WritableStream<Uint8Array>, Readable.toWeb(this.filter) as ReadableStream<Uint8Array>));
    this.agent = this.connection.agent;
    // (once it's gone, the SDK reads what it printed to its end, which its handlers get, before it's closed)
    void this.gone.then(() => within(this.connection.closed, PIPE_GRACE_MS)).then(() => this.exited(ssh));
  }

  /** The agent's answer to initialize */
  get init(): acp.InitializeResponse {
    return this.initialized!;
  }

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

  private initialize(timeoutMs: number, shown: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const fail = (why: ExitWhy): void => {
        if (!this.starting || this.why) return;
        this.why = why;
        clearTimeout(timer);
        this.stop();
        void this.gone.then(() => {
          this.starting = false;
          this.log(`${this.who}: ended (${LOGGED[why]})`);
          reject(new AcpStartError(why, shown, this.filter.said));
        });
      };
      this.failStart = fail;
      // Ended before it answered: one that printed no JSON and either printed something else or ended well isn't
      // an ACP agent (an installer stub saying it isn't installed); else as any end
      this.startExit = (ssh) => fail(!this.filter.seenJson && (this.filter.skipped > 0 || this.status?.code === 0) ? "not-acp" : this.endOf(ssh));
      // No answer in time: one that printed only text that isn't JSON isn't an ACP agent; one that said nothing, or
      // started to, is slow
      const timer = setTimeout(() => fail(!this.filter.seenJson && this.filter.skipped > 0 ? "not-acp" : "timeout"), timeoutMs);
      this.agent
        .request(acp.methods.agent.initialize, {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientInfo: { name: "talpy-den", title: "Talpy Den", version: BUILD.split("+")[0] },
          clientCapabilities: CLIENT_CAPABILITIES,
        })
        .then(
          (init) => {
            if (this.why) return;
            clearTimeout(timer);
            this.initialized = init;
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

  // It exited and its output was read
  private exited(ssh: boolean): void {
    if (this.starting) {
      this.startExit?.(ssh);
      return;
    }
    if (this.why) return; // (its start failed: said there)
    const why = (this.why = this.ended ? "ended" : this.endOf(ssh));
    this.connection.close(new Error("The agent ended."));
    const dropped = this.filter.dropped;
    this.log(`${this.who}: ended (${LOGGED[why]})${dropped ? `, ${dropped} line${dropped === 1 ? "" : "s"} that weren't JSON dropped` : ""}`);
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

  // Requests in flight reject; stdin closed, SIGTERM, SIGKILL after KILL_AFTER_MS (nothing, once it's gone)
  private stop(): void {
    this.connection.close(new Error("The agent ended."));
    if (this.status || this.child.pid === undefined || this.killer) return;
    this.child.stdin!.end();
    this.child.kill("SIGTERM");
    this.killer = setTimeout(() => this.child.kill("SIGKILL"), KILL_AFTER_MS);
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

/** An agent's stdout as the SDK reads it: its JSON lines (from their first `{`), and no other. Before the first,
 * lines that aren't JSON are skipped and counted (skipped), the first non-empty one kept (said); more than
 * NOISE_LINES of them or NOISE_BYTES calls tooNoisy, once, and nothing passes from then on. After the first, a line
 * that isn't JSON is dropped and counted (dropped). A line of only whitespace isn't counted as one (its bytes are,
 * before the first). No line is held: a JSON line passes as it comes, in pieces, and one that isn't is dropped as it
 * comes (said keeps at most SAID_BYTES). */
export class LineFilter extends Transform {
  seenJson = false;
  skipped = 0;
  dropped = 0;
  private bytes = 0; // (before the first JSON line)
  private failed = false;
  private mode: "start" | "json" | "text" = "start"; // at a line's start (its leading whitespace), in a JSON line, in another
  private saidText: string | null = null;
  private saidPart: Buffer[] = []; // (the first line that isn't JSON, as far as it came, up to SAID_BYTES)
  private saidBytes = 0;

  constructor(private readonly tooNoisy: () => void) {
    super();
  }

  /** The first non-empty line it printed that wasn't JSON (≤ SAID_CHARS, escapes and control characters left out),
   * or null */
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
          if (!this.seenJson) this.counted(1);
          continue;
        }
        if (b === 0x7b /* { */) {
          this.mode = "json";
          this.seenJson = true;
        } else {
          this.mode = "text";
          if (this.seenJson) this.dropped++;
          else this.skipped++;
        }
      }
      const nl = chunk.indexOf(NL, i);
      const end = nl < 0 ? chunk.length : nl + 1;
      if (this.mode === "json") this.push(chunk.subarray(i, end));
      else if (!this.seenJson) this.text(chunk.subarray(i, end));
      if (nl >= 0) {
        if (this.mode === "text") this.lineEnded();
        this.mode = "start";
      }
      i = end;
    }
    done();
  }

  override _flush(done: TransformCallback): void {
    if (this.mode === "text") this.lineEnded();
    done();
  }

  // Part of a line before the first JSON line that isn't JSON: counted, and kept while it may be what it said
  private text(part: Buffer): void {
    if (this.saidText === null && this.saidBytes < SAID_BYTES) {
      const kept = part.subarray(0, SAID_BYTES - this.saidBytes);
      this.saidPart.push(kept);
      this.saidBytes += kept.length;
    }
    this.counted(part.length);
  }

  private lineEnded(): void {
    if (this.saidText === null && this.saidPart.length) {
      this.saidText = cleaned(Buffer.concat(this.saidPart)) || null;
      this.saidPart = [];
      this.saidBytes = 0;
    }
  }

  // n more bytes before the first JSON line: too many of them, or of lines, and it's over
  private counted(n: number): void {
    this.bytes += n;
    if (this.failed || (this.bytes <= NOISE_BYTES && this.skipped <= NOISE_LINES)) return;
    this.failed = true;
    this.tooNoisy();
  }
}

// A line as text to show: terminal escapes and control characters left out, trimmed, at most SAID_CHARS (cut with …)
function cleaned(bytes: Buffer): string {
  const text = bytes
    .toString("utf8")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
    .trim();
  const chars = Array.from(text);
  return chars.length > SAID_CHARS ? chars.slice(0, SAID_CHARS - 1).join("") + "…" : text;
}
