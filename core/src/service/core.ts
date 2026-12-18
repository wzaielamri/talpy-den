// Talpy Den's core as a background process (main.ts runs it under systemd's socket activation): each window that
// connects (VS Code's, the app's) gets a session of its own, the object graph the extension built in-process as it is
// (startSession), reaching its window across the connection (RemoteHost, remotePorts; the window's commands through
// serveSession). What the sessions share: one WorkerPool (the Python workers of the status check), one SharedState
// per kind of client (what VS Code keeps for every window, globalState; the app's own, never mixed with VS Code's),
// one LockWatch (whether the screen is locked) and one AcpHost (the other coding agents' processes and chats). The
// pool and the lock watch start with the first session, the agents' host when a window first uses an agent (loaded
// only then: agents/agentHost.ts); they stop idleGraceMs (30 s) after the last one closed, so a window that reloads (a
// VS Code reload, the one after an account switch) finds them running, and a core with no window for longer runs no
// Python and no gdbus. An agent at work then (AcpHost.busy: a chat starting, working, waiting for an answer, or with a
// queued message about to go; not one handed back to Talpy Chat's box) keeps its host till it's done, unless a window
// comes first; meanwhile the core tells of its chats on the desktop itself (agentNotices.ts: one that asks, finishes,
// fails or was stopped; those that wait as the window leaves a moment later, so a window that reloads is back first),
// with the last window's notification settings, till a window comes.
//
// A connection:
// - says hello within helloTimeoutMs, else it's closed; a hello of another build, protocol or client is refused,
//   naming why (coreHello);
// - then, in one turn (so the window's first requests and events find their handlers): its host and ports from
//   the hello, the welcome with a new session id, the session and serveSession;
// - once closed (the window closed it, its end came, its stream failed, or the core stops), the session and the
//   parts that reach the window are disposed, and the socket is dropped HALF_OPEN_MS on if the window hasn't
//   closed its end by then (Connection.close only ends this end). Closed by the window, what its chats' tabs held
//   a moment goes with it; closed by the core while the window lives (it stops, or closed the connection itself),
//   that is sent at once (session.ts SessionEnd), and a stop waits for it HELD_WAIT_MS at most.
//
// The log is the journal (main.ts): lifecycle lines only, a connection and its window named by their number,
// reasons and method names (the Connection's own lines), counts. What a session logs goes to its window
// (HostServices.log), never here.

import { randomUUID } from "node:crypto";
import type * as net from "node:net";
import * as path from "node:path";
import { type AcpHost, agentHostOf } from "../agents/agentHost";
import { Backend, helperEnv } from "../agents/claudeCode/backend";
import { WorkerPool } from "../agents/claudeCode/worker";
import { type Disposable, Emitter } from "../events";
import { gnomeSoundTheme } from "../platform/linux/desktop";
import { allEnded } from "../platform/linux/leftAtExit";
import { type LockState, LockWatch } from "../platform/linux/lock";
import type { Notices } from "../platform/linux/notifications";
import { CLOSING, Connection, connectionOf, OTHER_END_CLOSED, streamFailed } from "../protocol/connection";
import { type ClientKind, coreHello, type Hello, welcome } from "../protocol/hello";
import { hearCore } from "../remote/methods";
import { RemoteHost, SharedState } from "../remote/remoteHost";
import { remotePorts } from "../remote/remotePorts";
import { serveSession } from "../remote/serveSession";
import { type SessionEnd, type StartedSession, startSession } from "../session";
import { settingsOf } from "../settings";
import type { AgentNotices, AgentNoticeSettings } from "./agentNotices";

export const HELLO_TIMEOUT_MS = 5000;
export const HALF_OPEN_MS = 2000; // a closed connection's socket, dropped this long on if its window keeps its end open
export const IDLE_GRACE_MS = 30000; // the pool, the lock watch and the agents' host, kept this long after the last window closed
// The most a stop waits for the replies its windows' sessions held a moment, sent at once as they're cut off
// (ChatPanes.dispose), and for its agents' processes to end: the process exits then all the same
export const HELD_WAIT_MS = 2000;
const STOPPING = "the core is stopping";
// The closes that are the window's own going: its end closed, or its process ended with what the core sent still
// unread (Linux then resets the connection: the core reads ECONNRESET, or writes EPIPE)
const WINDOW_WENT = new Set([OTHER_END_CLOSED, streamFailed("ECONNRESET"), streamFailed("EPIPE")]);

// What an error is, by its kind only (its message can carry a path or a chat's words)
export const kindOf = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

export interface CoreOptions {
  codeDir: string; // the Python backend's folder (the bundle's code/)
  build: string; // this core's build (BUILD), which a window's hello must name
  log: (m: string) => void; // the journal
  lock?: LockState; // whether the screen is locked (none: a LockWatch of the core's own, while a window is there)
  helloTimeoutMs?: number;
  idleGraceMs?: number; // (IDLE_GRACE_MS)
  notices?: () => Notices; // the desktop's notifications, for the agents' chats with no window (none: DesktopNotifications)
  sound?: (sound: string, volume: number) => void; // their sounds (none: played as a window's backend plays them)
  start?: typeof startSession; // a window's session's start (none: startSession; the tests')
}

// Stops the service: no more connections, the core disposed. A part that throws as it stops is noted by its kind
// (never its message) and the stop goes on, so the process still exits as asked. Done once the replies the
// windows' sessions held a moment are on their way (they're sent at once as the sessions are cut off) and the agents'
// processes ended, or after HELD_WAIT_MS (waitMs) at most
export function stopService(server: { close(): unknown }, core: Disposable & { settled?(ms: number): Promise<void> }, log: (m: string) => void,
                            waitMs = HELD_WAIT_MS): Promise<void> {
  for (const [what, stop] of [["the socket", () => server.close()], ["the core", () => core.dispose()]] as const) {
    try {
      stop();
    } catch (err) {
      log(`Stopping: ${what} didn't stop cleanly (${kindOf(err)})`);
    }
  }
  return core.settled?.(waitMs) ?? Promise.resolve();
}

// An exception nothing caught (a bug; main.ts's handler): noted by its kind, the core's helpers ended as they can be
// (its Python worker and gdbus: under KillMode=process systemd leaves them be, as it leaves the ssh its helpers
// started), then the exit code: 1, so systemd starts the core again (its state is unknown; the windows connect again)
export function crashed(err: unknown, core: { endHelpers(): void } | undefined, log: (m: string) => void): number {
  log(`The core stopped on an error (${kindOf(err)})`);
  try {
    core?.endHelpers();
  } catch (e) {
    log(`Its helpers didn't stop cleanly (${kindOf(e)})`);
  }
  return 1;
}

export class CoreService implements Disposable {
  private readonly connections = new Set<Connection>(); // (open: said hello or not yet)
  private readonly windows = new Set<Connection>(); // (those with a session)
  private readonly unawaited = new Map<Connection, number>(); // (a window's requests that failed with nothing waiting)
  private readonly shared = new Map<ClientKind, SharedState>(); // (by the hello's client)
  private pool?: WorkerPool;
  private lockWatch?: LockWatch;
  private agents?: AcpHost;
  private readonly agentsMade = new Emitter<AcpHost>(); // (told to the sessions: their dashboards read it from then on)
  private agentsKept?: Disposable; // (no window, an agent at work: its host ends once none is)
  private agentNotices?: AgentNotices; // (no window: the agents' chats told on the desktop by the core)
  private agentsWatch?: Disposable; // (no window, none at work: the change that puts an agent at work starts agentNotices)
  private noticeSettings?: NoticeSettings; // (the last window's that closed)
  private readonly hosts = new Map<Connection, RemoteHost>(); // (the windows', the newest last: the agents' Python and links)
  private idleTimer?: ReturnType<typeof setTimeout>; // (no window: the pool, the lock watch and the agents' host end when it fires)
  private accepted = 0;
  private disposed = false;
  private readonly sending = new Set<Promise<void>>(); // (sessions cut off: the held replies they send, till they're on their way)

  constructor(private readonly options: CoreOptions) {}

  // The windows with a session now
  get sessions(): number {
    return this.windows.size;
  }

  // The coding agents' host, while there is one (the tests')
  get agentHost(): AcpHost | undefined {
    return this.agents;
  }

  // A window's connection: its hello, then a session for it
  accept(socket: net.Socket): void {
    if (this.disposed) return void socket.destroy();
    const number = ++this.accepted;
    const conn = new Connection(socket, socket, (m) => this.options.log(`Connection #${number}: ${m}`));
    this.connections.add(conn);
    conn.onClose(() => {
      this.connections.delete(conn);
      if (socket.destroyed) return;
      const drop = setTimeout(() => socket.destroy(), HALF_OPEN_MS);
      drop.unref();
      socket.once("close", () => clearTimeout(drop));
    });
    // (refused or never said: closed already, the reason in the log)
    coreHello(conn, this.options.build, this.options.helloTimeoutMs ?? HELLO_TIMEOUT_MS).then((hello) => this.serve(conn, number, hello), () => undefined);
  }

  // Every connection closed (their sessions disposed with them, cut off), the pool's workers and the lock watch ended
  // now
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const conn of [...this.connections]) conn.close(STOPPING);
    this.release(true);
    this.agentNotices?.dispose();
    this.agentNotices = undefined;
    this.agentsWatch?.dispose();
    this.agentsWatch = undefined;
    this.agentsMade.dispose();
  }

  // A rejection nothing waited for (main.ts's unhandledRejection): one of a window's requests (a message shown and
  // forgotten, its window gone or its handler failed) is counted for that window, which says how many once it's
  // gone; true then. Anything else: false (main.ts says it at once)
  unhandled(err: unknown): boolean {
    const conn = connectionOf(err);
    if (!conn || !this.unawaited.has(conn)) return false;
    this.unawaited.set(conn, this.unawaited.get(conn)! + 1);
    return true;
  }

  // The pool's workers, the lock watch and the agents' processes ended now (a crash's last act: main.ts crashed), the
  // sessions left as they are
  endHelpers(): void {
    this.release(true);
  }

  // Done once the replies the sessions cut off send are on their way (sent, or they couldn't go) and the agents'
  // processes ended (SIGTERM, as the core was disposed), or after ms; one still running then gets SIGKILL as the
  // process exits (leftAtExit.ts)
  settled(ms: number): Promise<void> {
    const ended = allEnded(ms);
    if (!this.sending.size) return ended;
    return Promise.all([
      ended,
      new Promise<void>((done) => {
        const timer = setTimeout(done, ms);
        void Promise.allSettled([...this.sending]).then(() => {
          clearTimeout(timer);
          done();
        });
      }),
    ]).then(() => undefined);
  }

  private serve(conn: Connection, number: number, hello: Hello): void {
    if (conn.closed) return; // (closed since its hello)
    if (this.disposed) return conn.close(STOPPING);
    const { log } = this.options;
    // What reaches the window and its session, disposed in reverse (the session as end says: SessionEnd)
    const parts: Disposable[] = [];
    let session: StartedSession | undefined;
    const disposeParts = (end: SessionEnd = "window closed") => {
      for (const part of parts.splice(0).reverse()) {
        if (part !== session) part.dispose();
        else this.sent(session.dispose(end));
      }
    };
    let host: RemoteHost;
    try {
      let ports: ReturnType<typeof remotePorts>;
      try {
        parts.push((host = new RemoteHost(conn, hello.window, this.sharedOf(hello.client), hello.client)));
        parts.push((ports = remotePorts(conn, hello.window)));
      } catch {
        disposeParts();
        conn.send({ t: "refused", reason: "a malformed hello" });
        return conn.close("refused: a malformed hello");
      }
      welcome(conn, this.options.build, randomUUID());
      clearTimeout(this.idleTimer); // (a window again: the pool, the lock watch and the agents' host stay)
      this.idleTimer = undefined;
      this.agentsKept?.dispose();
      this.agentsKept = undefined;
      this.agentNotices?.dispose(); // (the window's notifier tells of them now)
      this.agentNotices = undefined;
      this.agentsWatch?.dispose();
      this.agentsWatch = undefined;
      this.pool ??= new WorkerPool({ log });
      const lock = this.options.lock ?? (this.lockWatch ??= new LockWatch(log));
      session = (this.options.start ?? startSession)(host, ports, {
        codeDir: this.options.codeDir, settingsQuery: hello.settingsQuery, workers: this.pool, lock,
        journal: (m) => log(`Window #${number}: ${m}`), agents: () => this.agentsOf(),
        agentsIfMade: () => this.agents, onAgentsMade: this.agentsMade.event,
      });
      parts.push(session); // (before serveSession: one that throws still disposes it)
      parts.push(serveSession(conn, session));
    } catch (err) {
      disposeParts();
      log(`Connection #${number}: its session didn't start (${kindOf(err)})`);
      conn.close("its session didn't start");
      this.noticeAgents(); // (no window after all: the core tells of its agents' chats again)
      return this.idle();
    }
    if (conn.closed) {
      // (closed while its session started: an event it couldn't be sent)
      disposeParts();
      this.noticeAgents();
      return this.idle();
    }
    this.windows.add(conn);
    this.hosts.set(conn, host);
    this.unawaited.set(conn, 0);
    log(`Window #${number} came: ${this.windows.size} open`);
    // (the other end closed, or reset the connection as its process ended: its window did, or ended, unless it said
    // why first (CLOSING: it closed for bytes from the core that weren't frames, and lives on). Any other reason, the
    // core's own: the window lives on)
    let said = false;
    parts.push(hearCore(conn, CLOSING, () => void (said = true)));
    conn.onClose((reason) => {
      // (before its host and session are disposed; none: a Claude-only window's; a window whose first check hadn't
      // answered knows no marks: the ones the core had stay)
      if (this.agents) this.noticeSettings = { ...noticeSettingsOf(host), marks: session?.agentNoticeMarks?.() ?? this.noticeSettings?.marks ?? [] };
      disposeParts(WINDOW_WENT.has(reason) && !said ? "window closed" : "cut off");
      this.windows.delete(conn);
      this.hosts.delete(conn);
      log(`Window #${number} left: ${this.windows.size} open`);
      this.noticeAgents();
      // (the requests its close rejected are told unhandled after it: counted till the next turn)
      setImmediate(() => {
        const failed = this.unawaited.get(conn) ?? 0;
        this.unawaited.delete(conn);
        if (failed) log(`Window #${number}: ${failed} request${failed === 1 ? "" : "s"} to it failed with nothing waiting for the answer`);
      });
      this.idle();
    });
  }

  // No window left with an agent at work: the core tells of its chats on the desktop (agentNotices.ts and the desktop's
  // notifications, loaded now: a core whose windows never used an agent loads neither). None at work: nothing to tell
  // of yet, but an agent may ask with no turn of its own (no window can start one): the change that puts one at work
  // starts it then, once (while the host is there: it ends with the others otherwise)
  private noticeAgents(): void {
    const agents = this.agents;
    if (this.windows.size || this.disposed || !agents || this.agentNotices) return;
    if (!agents.busy()) {
      // (once the host is done with the change, as keepAgents)
      this.agentsWatch ??= agents.events(() => queueMicrotask(() => {
        if (this.agents === agents) this.noticeAgents();
      }));
      return;
    }
    this.agentsWatch?.dispose();
    this.agentsWatch = undefined;
    const { AgentNotices: Told, desktopNotices, TAKEOVER_MS } = require("./agentNotices") as typeof import("./agentNotices");
    const notices = this.options.notices?.() ?? desktopNotices(this.options.log);
    const settings = this.noticeSettings ?? { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30, python: "python3" };
    const { codeDir } = this.options;
    // (with that window's Python, in the core's environment, as agentHost.ts runs the backend's helpers)
    const play = this.options.sound ?? ((sound: string, volume: number) => {
      const env = helperEnv(process.env);
      void gnomeSoundTheme(env).then((theme) => new Backend(codeDir, () => settings.python, env).sound(sound, volume, theme));
    });
    this.agentNotices = new Told(agents, notices, settings, Date.now, TAKEOVER_MS, { play, pets: path.join(codeDir, "..", "pets") });
  }

  // What the windows of a kind of client keep, shared by them (made with the first of them)
  private sharedOf(client: ClientKind): SharedState {
    let shared = this.shared.get(client);
    if (!shared) this.shared.set(client, (shared = new SharedState()));
    return shared;
  }

  // The coding agents' host, made at a window's first use of an agent (the sessions', the tests'): remote.py with the
  // Python of the newest window's settings, an agent's link opened through that window, the model servers of every
  // window. undefined once the core stops
  agentsOf(): AcpHost | undefined {
    if (this.disposed) return undefined;
    if (!this.agents) {
      const newest = () => [...this.hosts.values()].pop();
      this.agents = agentHostOf({
        codeDir: this.options.codeDir,
        python: () => {
          const host = newest();
          return host ? settingsOf(host).python() : "python3";
        },
        log: this.options.log,
        openExternal: async (url) => (await newest()?.openExternal(url)) ?? false,
        // (every window's, the newest's first, each server once: a start passes its own window's; an open, a list or a
        // sign-in finds it in any window that lists it)
        servers: () => {
          const seen = new Set<string>();
          return [...this.hosts.values()].reverse().flatMap((host) => settingsOf(host).modelServers()).filter((s) => !seen.has(s.id) && (seen.add(s.id), true));
        },
      });
      this.idle(); // (no window by now: it ends as the others do)
      if (this.agents) this.agentsMade.fire(this.agents);
    }
    return this.agents;
  }

  // No window left: the pool's workers, the lock watch and the agents' host end idleGraceMs on, unless a window comes
  // meanwhile (at once when the core stops; made again for the next window)
  private idle(): void {
    if (this.windows.size || this.idleTimer || (!this.pool && !this.lockWatch && !this.agents)) return;
    if (this.disposed) return this.release(true);
    this.idleTimer = setTimeout(() => this.release(), this.options.idleGraceMs ?? IDLE_GRACE_MS);
    this.idleTimer.unref();
  }

  private sent(sending: Promise<void>): void {
    this.sending.add(sending);
    void sending.finally(() => this.sending.delete(sending));
  }

  // (force: the core stops or crashed, so the agents' host ends too, at work or not)
  private release(force = false): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.pool?.dispose();
    this.pool = undefined;
    this.lockWatch?.dispose();
    this.lockWatch = undefined;
    const agents = this.agents;
    if (!agents || (!force && this.keepAgents(agents))) return;
    this.agentsKept?.dispose();
    this.agentsKept = undefined;
    this.agentsWatch?.dispose();
    this.agentsWatch = undefined;
    this.agents = undefined;
    agents.dispose();
  }

  // An agent at work (busy): its host stays, and ends once a change leaves none at work, unless a window came
  private keepAgents(agents: AcpHost): boolean {
    if (!agents.busy()) return false;
    if (!this.agentsKept) {
      this.options.log("No window: the coding agents stay while a chat starts, works, waits for you or has a message about to go");
      this.agentsKept = agents.events((e) => {
        if (e.type !== "changed" && e.type !== "agents") return;
        // (once the host is done with the change: it may go on with it after its event)
        queueMicrotask(() => {
          if (this.agents === agents && this.agentsKept && !this.windows.size && !agents.busy()) this.release();
        });
      });
    }
    return true;
  }
}

// The notification settings of a window (its host's): the last one's that closed are the core's with no window, with
// the Python its sounds play through
type NoticeSettings = AgentNoticeSettings & { python: string };
function noticeSettingsOf(host: RemoteHost): NoticeSettings {
  const settings = settingsOf(host);
  const sounds = settings.notifySound()
    ? { waiting: settings.soundWaiting(), done: settings.soundDone(), failed: settings.soundFailed(), volume: settings.soundVolume() }
    : null;
  return { notifyWaiting: settings.notifyWaiting(), notifyDone: settings.notifyDone(), notifyDoneMinSeconds: settings.notifyDoneMinSeconds(),
           sounds, showPet: settings.showPet(), python: settings.python() };
}
