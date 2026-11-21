// Talpy Den's core as a background process (main.ts runs it under systemd's socket activation): each window that
// connects (VS Code's, Task 11) gets a session of its own, release 1's object graph as it is (startSession),
// reaching its window across the connection (RemoteHost, remotePorts; the window's commands through
// serveSession). What the sessions share: one WorkerPool (the Python workers of the status check), one SharedState
// (what VS Code keeps for every window: globalState) and one LockWatch (whether the screen is locked). The pool
// and the lock watch start with the first session and stop idleGraceMs (30 s) after the last one closed, so a
// window that reloads (a VS Code reload, the one after an account switch) finds them running, and a core with no
// window for longer runs no Python and no gdbus.
//
// A connection:
// - says hello within helloTimeoutMs, else it's closed; a hello of another build, protocol or client is refused,
//   naming why (coreHello);
// - then, in one turn (so the window's first requests and events find their handlers): its host and ports from
//   the hello, the welcome with a new session id, the session and serveSession;
// - once closed (the window closed it, its end came, its stream failed, or the core stops), the session and the
//   parts that reach the window are disposed, and the socket is dropped HALF_OPEN_MS on if the window hasn't
//   closed its end by then (Connection.close only ends this end).
//
// The log is the journal (main.ts): lifecycle lines only, a connection and its window named by their number,
// reasons and method names (the Connection's own lines), counts. What a session logs goes to its window
// (HostServices.log), never here.

import { randomUUID } from "node:crypto";
import type * as net from "node:net";
import { WorkerPool } from "../agents/claudeCode/worker";
import type { Disposable } from "../events";
import { type LockState, LockWatch } from "../platform/linux/lock";
import { Connection } from "../protocol/connection";
import { coreHello, type Hello, welcome } from "../protocol/hello";
import { RemoteHost, SharedState } from "../remote/remoteHost";
import { remotePorts } from "../remote/remotePorts";
import { serveSession } from "../remote/serveSession";
import { startSession } from "../session";

export const HELLO_TIMEOUT_MS = 5000;
export const HALF_OPEN_MS = 2000; // a closed connection's socket, dropped this long on if its window keeps its end open
export const IDLE_GRACE_MS = 30000; // the pool and the lock watch, kept this long after the last window closed
const STOPPING = "the core is stopping";

// What an error is, by its kind only (its message can carry a path or a chat's words)
export const kindOf = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

export interface CoreOptions {
  codeDir: string; // the Python backend's folder (the bundle's code/)
  build: string; // this core's build (BUILD), which a window's hello must name
  log: (m: string) => void; // the journal
  lock?: LockState; // whether the screen is locked (none: a LockWatch of the core's own, while a window is there)
  helloTimeoutMs?: number;
  idleGraceMs?: number; // (IDLE_GRACE_MS)
}

// Stops the service: no more connections, the core disposed. A part that throws as it stops is noted by its kind
// (never its message) and the stop goes on, so the process still exits as asked
export function stopService(server: { close(): unknown }, core: Disposable, log: (m: string) => void): void {
  for (const [what, stop] of [["the socket", () => server.close()], ["the core", () => core.dispose()]] as const) {
    try {
      stop();
    } catch (err) {
      log(`Stopping: ${what} didn't stop cleanly (${kindOf(err)})`);
    }
  }
}

export class CoreService implements Disposable {
  private readonly connections = new Set<Connection>(); // (open: said hello or not yet)
  private readonly windows = new Set<Connection>(); // (those with a session)
  private readonly shared = new SharedState();
  private pool?: WorkerPool;
  private lockWatch?: LockWatch;
  private idleTimer?: ReturnType<typeof setTimeout>; // (no window: the pool and the lock watch end when it fires)
  private accepted = 0;
  private disposed = false;

  constructor(private readonly options: CoreOptions) {}

  // The windows with a session now
  get sessions(): number {
    return this.windows.size;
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

  // Every connection closed (their sessions disposed with them), the pool's workers and the lock watch ended now
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const conn of [...this.connections]) conn.close(STOPPING);
    this.release();
  }

  private serve(conn: Connection, number: number, hello: Hello): void {
    if (conn.closed) return; // (closed since its hello)
    if (this.disposed) return conn.close(STOPPING);
    const { log } = this.options;
    // What reaches the window and its session, disposed in reverse
    const parts: Disposable[] = [];
    const disposeParts = () => {
      for (const part of parts.splice(0).reverse()) part.dispose();
    };
    try {
      let host: RemoteHost;
      let ports: ReturnType<typeof remotePorts>;
      try {
        parts.push((host = new RemoteHost(conn, hello.window, this.shared)));
        parts.push((ports = remotePorts(conn, hello.window)));
      } catch {
        disposeParts();
        conn.send({ t: "refused", reason: "a malformed hello" });
        return conn.close("refused: a malformed hello");
      }
      welcome(conn, this.options.build, randomUUID());
      clearTimeout(this.idleTimer); // (a window again: the pool and the lock watch stay)
      this.idleTimer = undefined;
      this.pool ??= new WorkerPool({ log });
      const lock = this.options.lock ?? (this.lockWatch ??= new LockWatch(log));
      const session = startSession(host, ports, { codeDir: this.options.codeDir, settingsQuery: hello.settingsQuery, workers: this.pool, lock });
      parts.push(session, serveSession(conn, session));
    } catch (err) {
      disposeParts();
      log(`Connection #${number}: its session didn't start (${kindOf(err)})`);
      conn.close("its session didn't start");
      return this.idle();
    }
    if (conn.closed) {
      // (closed while its session started: an event it couldn't be sent)
      disposeParts();
      return this.idle();
    }
    this.windows.add(conn);
    log(`Window #${number} came: ${this.windows.size} open`);
    conn.onClose(() => {
      disposeParts();
      this.windows.delete(conn);
      log(`Window #${number} left: ${this.windows.size} open`);
      this.idle();
    });
  }

  // No window left: the pool's workers and the lock watch end idleGraceMs on, unless a window comes meanwhile (at
  // once when the core stops; made again for the next window)
  private idle(): void {
    if (this.windows.size || this.idleTimer || (!this.pool && !this.lockWatch)) return;
    if (this.disposed) return this.release();
    this.idleTimer = setTimeout(() => this.release(), this.options.idleGraceMs ?? IDLE_GRACE_MS);
    this.idleTimer.unref();
  }

  private release(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.pool?.dispose();
    this.pool = undefined;
    this.lockWatch?.dispose();
    this.lockWatch = undefined;
  }
}
