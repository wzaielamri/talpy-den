// The window's session (core/src/session.ts), for any kind of client (VS Code's window, the app's): Talpy Den's
// core's when its socket is there (release 2: the core runs as a background process, core/src/service, started by
// its systemd socket), else the window's own, run in this process exactly as release 1 ran it (none installed, not
// running, refused, unreachable). Users see no difference: the same views, messages, commands, settings,
// notifications and terminals either way.
//
// - The socket is $XDG_RUNTIME_DIR/talpy-den/core.sock (core/src/platform/linux/runtime.ts), only ever reached in
//   a folder that's the user's own with no group or other bits. There's no other place: no XDG_RUNTIME_DIR, no
//   core (never one in /tmp). TALPY_DEN_CORE=off in the window's environment: no core, without trying.
// - connectCore joins the core in Task 7's order: the window's host and ports served first (serveHost,
//   servePorts: they answer at once and hold their events), the hello from their snapshots (naming the kind of
//   client), start() on the welcome. No welcome within timeoutMs, a refusal, a socket missing or refusing: null, at
//   once where it can be, and one line in the log says why.
// - keepSession is the session the window's commands run through: the core's, once it's joined (a command that
//   comes first waits for it), else the window's own. A miss (no core joined) with afterMiss: asked whether to try
//   once more (the app may have started the core meanwhile). The core lost (CoreLink.onDidDrop): the Talpy Chat
//   tabs it opened close, and the window connects once more, else runs its own. The window closing
//   (CoreLink.dispose): they close too, as the window's own session closes its own when it ends. Lost again within a
//   minute of the first loss, or lost because the core closed the connection itself, saying why last (Connection's
//   CLOSING: it couldn't send what the window shows, "<method> not sent: …", or read what the window sent; the same
//   would happen again), it runs its own from then on, unless retry() is asked (its own session ends as cut off,
//   then the core is tried once more; joined, that's a new start, the minute counted again from the next loss).
//   TALPY_DEN_CORE=off: neither afterMiss nor retry tries anything. A command on its way as the core goes isn't run
//   again (the log says so).
// The log is the window's own (its output channel): why it runs its own core, that it joined one (its build), that
// it lost it and why, and the connection's own lines (reasons and method names). Never what crosses: chat text.

import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { type Disposable, Emitter, type Event } from "../events";
import type { HostServices } from "../host";
import { coreFolderPrivate, coreSocketPath, privateDir } from "../platform/linux/runtime";
import { CLOSING, Connection } from "../protocol/connection";
import { shown } from "../protocol/frames";
import { type ClientKind, clientHello, type Welcome } from "../protocol/hello";
import { hear } from "../remote/methods";
import { RemoteSession } from "../remote/remoteSession";
import { serveHost } from "../remote/serveHost";
import { servePorts } from "../remote/servePorts";
import type { Session, SessionCall, SessionPorts, StartedSession } from "../session";

export const CONNECT_TIMEOUT_MS = 3000; // the most the window waits for the core's welcome
export const LOST_AGAIN_MS = 60000; // lost again this soon after the first loss: the window's own core for good
const HALF_OPEN_MS = 2000; // a closed connection's socket, dropped this long on if the core keeps its end open

const OWN = "Runs Talpy Den's core in this window: ";

// The core going away: why (the core's own reason when it said one, cut to 200 characters), and whether it said
// why last (Connection's CLOSING): it closed the connection itself, for what it couldn't send or read, which a
// reconnect would meet again
export interface LinkDrop { reason: string; said: boolean }

// The window's link to the core: its session there, and the core going away
export interface CoreLink extends Disposable {
  readonly session: Session;
  readonly onDidDrop: Event<LinkDrop>;
}

export interface ConnectOptions {
  env: NodeJS.ProcessEnv; // the window's environment
  build: string; // the window's build (BUILD): the core must be of the same
  client: ClientKind; // the kind of window it is, as its hello says
  host: HostServices;
  ports: SessionPorts;
  settingKeys: readonly string[]; // the talpyDen settings the window declares
  settingsQuery: string; // what Open Settings shows ("@ext:<extension id>")
  timeoutMs?: number; // (CONNECT_TIMEOUT_MS)
  log: (m: string) => void;
  // the window's remote authority may have changed (VS Code: window.onDidChangeVisibleTextEditors, whatever it
  // carries): the core is told it again (servedHost.refreshEnvironment) on each
  environmentChanged?: Event<unknown>;
}

// The core's socket in env, when the window may try it; else why not, known without trying
export function coreSocket(env: NodeJS.ProcessEnv): { socket: string } | { why: string } {
  if (env.TALPY_DEN_CORE === "off") return { why: "TALPY_DEN_CORE=off" };
  const socket = coreSocketPath(env);
  if (socket === null) return { why: "no XDG_RUNTIME_DIR (unset, or not an absolute path)" };
  const folder = path.dirname(socket);
  if (!fs.existsSync(folder)) return { why: `no core socket (${folder} isn't there)` };
  if (!coreFolderPrivate(env)) {
    // (which one, for the log line)
    const open = [path.dirname(folder), folder].find((dir) => !privateDir(dir)) ?? folder;
    return { why: `${open} isn't a private folder of yours (no group or other bits), so its socket is never used` };
  }
  return { socket };
}

// Why a connect to socket failed (net's error, or no connection within ms)
function unreachable(err: unknown, socket: string, ms: number): string {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === "ENOENT") return `no core socket (${socket} isn't there)`;
  if (code === "ECONNREFUSED") return `nothing listens on ${socket}`;
  if (code === "ETIMEDOUT") return `the core didn't answer in ${ms} ms`;
  return `can't connect to ${socket} (${code ?? (err instanceof Error ? err.name : typeof err)})`;
}

// A connection to the Unix socket at socket (only that: never a port), within ms
function opened(socket: string, ms: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ path: socket });
    const failed = (err: unknown) => {
      clearTimeout(timer);
      s.destroy();
      reject(err);
    };
    const timer = setTimeout(() => failed(Object.assign(new Error("no connection"), { code: "ETIMEDOUT" })), ms);
    s.once("error", failed);
    s.once("connect", () => {
      clearTimeout(timer);
      s.off("error", failed);
      resolve(s);
    });
  });
}

// Why the hello got no welcome (clientHello's rejection), for the log
function helloFailed(err: unknown, ms: number): string {
  const message = err instanceof Error ? err.message : String(err);
  if (message.startsWith("refused: ")) return `the core refused: ${message.slice("refused: ".length)}`;
  if (message.startsWith("no answer in ")) return `the core didn't answer in ${ms} ms`;
  return `the connection closed (${message.startsWith("closed: ") ? message.slice("closed: ".length) : message})`;
}

// The window joined to the core, or null (and why, in the log)
export async function connectCore(options: ConnectOptions): Promise<CoreLink | null> {
  const { log } = options;
  const at = coreSocket(options.env);
  if ("why" in at) {
    log(OWN + at.why);
    return null;
  }
  const timeoutMs = options.timeoutMs ?? CONNECT_TIMEOUT_MS;
  const started = Date.now();
  let socket: net.Socket;
  try {
    socket = await opened(at.socket, timeoutMs);
  } catch (err) {
    log(OWN + unreachable(err, at.socket, timeoutMs));
    return null;
  }
  return join(socket, options, timeoutMs, Math.max(1, timeoutMs - (Date.now() - started)));
}

async function join(socket: net.Socket, options: ConnectOptions, timeoutMs: number, leftMs: number): Promise<CoreLink | null> {
  const { log, host } = options;
  let joined = false; // (till the welcome, the one line that says why it failed is enough)
  const conn = new Connection(socket, socket, (m) => joined && log(`Talpy Den's core connection: ${m}`));
  conn.onClose(() => {
    if (socket.destroyed) return;
    const drop = setTimeout(() => socket.destroy(), HALF_OPEN_MS);
    drop.unref();
    socket.once("close", () => clearTimeout(drop));
  });
  const servedHost = serveHost(conn, host, options.settingKeys);
  const servedPorts = servePorts(conn, options.ports, host);
  let said: string | undefined; // (why the core closed, when it said so last)
  const parts: Disposable[] = [hear(conn, CLOSING, ({ reason }) => void (said = reason)), servedPorts, servedHost];
  const end = () => {
    for (const part of parts.splice(0)) part.dispose();
  };
  let welcomed: Welcome;
  try {
    const window = { ...servedHost.snapshot(), ...servedPorts.snapshot() };
    welcomed = await clientHello(conn, { client: options.client, settingsQuery: options.settingsQuery, window }, options.build, leftMs);
  } catch (err) {
    end();
    conn.close("no welcome");
    socket.destroy();
    log(OWN + helloFailed(err, timeoutMs));
    return null;
  }
  if (conn.closed) {
    // (closed right after its welcome)
    end();
    socket.destroy();
    log(`${OWN}the connection closed as it began`);
    return null;
  }
  joined = true;
  const drops = new Emitter<LinkDrop>();
  let over = false;
  // (before start(): a close as it starts, its first events sent, is heard too)
  conn.onClose((reason) => {
    if (over) return;
    over = true;
    servedPorts.closeSurfaces(); // (the lost session's Talpy Chat tabs)
    end();
    // (the core's reason, cut as the connection's own lines are: the core chose its length)
    drops.fire(said !== undefined ? { reason: shown(said, 200), said: true } : { reason, said: false });
    drops.dispose();
  });
  servedHost.start();
  servedPorts.start();
  if (conn.closed) {
    // (closed as it started: no link to hand out)
    socket.destroy();
    log(`${OWN}the connection closed as it began`);
    return null;
  }
  // (a command on its way as the core goes isn't run again, as it may have run: said, by its name only)
  const session = new RemoteSession(conn, (call) => log(`Talpy Den's core went while a command ran (${call.call}); it isn't run again`));
  parts.unshift(session, ...(options.environmentChanged ? [options.environmentChanged(() => servedHost.refreshEnvironment())] : []));
  log(`Connected to Talpy Den's core (build ${welcomed.build})`);
  return {
    session,
    onDidDrop: drops.event,
    dispose() {
      if (over) return;
      over = true;
      servedPorts.closeSurfaces(); // (the Talpy Chat tabs its session opened, as the window's own session closes its own)
      end();
      conn.close("the window closed");
      drops.dispose();
    },
  };
}

// The session a window's commands run through (see the top): the core's or the window's own, and which it is now
export interface KeptSession extends Session {
  readonly connected: boolean; // the core's session (else the window's own, or none yet: a command waits for one)
  readonly onDidChange: Event<void>; // connected changed
  // The window's own now: it ends (cut off: what its chats' tabs held a moment is sent at once), then the core is
  // tried once more (afterMiss asked on a miss, as at the start), else the window's own again. Joined, it's a new
  // start: the next drop gets its reconnect, the minute counted again from that loss. Connected, or connecting
  // already (a reconnect, another retry): nothing more. Done once there's a session again. TALPY_DEN_CORE=off in the
  // environment: nothing at all (no core to try; the window's own goes on as it is)
  retry(): Promise<void>;
}

export interface KeepOptions extends ConnectOptions {
  inProcess: () => StartedSession; // the window's own session, as release 1 started it
  // A miss (no core joined, also no socket to try): whether to try once more, once (the app: it started the core's
  // socket unit); never asked under TALPY_DEN_CORE=off (env is read at each try). None: a miss is the window's own
  // at once, and with no socket to try, before keepSession returns (as VS Code's window has it)
  afterMiss?: () => Promise<boolean>;
  // whether the window has no session now (until the first, and between a lost core and the next): what its pages
  // say meanwhile waits for the session that comes (VS Code: ViewHost.holdMessages)
  waiting?: (on: boolean) => void;
  now?: () => number;
  connect?: () => Promise<CoreLink | null>; // (connectCore with these options; a test's own links)
}

// The window's session whatever happens: connected when it can be, else in-process; one reconnect on a drop, a second
// drop within LOST_AGAIN_MS of the first (or one the core said why it made) in-process for good, unless retry()
export function keepSession(options: KeepOptions): KeptSession {
  return new Kept(options);
}

const NONE: Session = { run: async () => undefined, dispose: () => undefined };

class Kept implements KeptSession {
  private current: Promise<Session>;
  private link: CoreLink | undefined;
  private own: StartedSession | undefined;
  private firstLoss: number | undefined; // (the loss the minute counts from)
  private disposed = false;
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly options: KeepOptions) {
    const at = coreSocket(options.env);
    if ("why" in at && (!options.afterMiss || this.off)) {
      // nothing to try: the window's own at once, as release 1 started it
      options.log(OWN + at.why);
      this.current = Promise.resolve(this.startOwn());
    } else this.current = this.connect();
  }

  get connected(): boolean {
    return this.link !== undefined;
  }

  // Once there's a session: run by it
  async run(call: SessionCall): Promise<void> {
    return (await this.session())?.run(call);
  }

  async retry(): Promise<void> {
    if (this.disposed || this.off) return;
    const own = this.own;
    if (own) {
      this.own = undefined;
      this.current = this.connect(() => own.dispose("cut off"), true);
    }
    await this.session();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.link?.dispose();
    this.link = undefined;
    void this.own?.dispose(); // (its window closed)
    this.changed.dispose();
  }

  // TALPY_DEN_CORE=off in the window's environment (as it is now): no core, without trying
  private get off(): boolean {
    return this.options.env.TALPY_DEN_CORE === "off";
  }

  // The session there is once it's there (one lost meanwhile: the next); none once disposed
  private async session(): Promise<Session | undefined> {
    for (;;) {
      const current = this.current;
      const session = await current;
      if (this.disposed) return undefined;
      if (current === this.current) return session;
    }
  }

  // A session: the core's when it joins (ended first: the window's own ending, once the pages wait), else the
  // window's own (retried: a retry asked for it, and joined, the minute a second loss counts in starts again)
  private connect(ended?: () => Promise<void>, retried = false): Promise<Session> {
    this.options.waiting?.(true);
    const tried = ended ? ended().catch(() => undefined).then(() => this.tryCore()) : this.tryCore();
    return tried.then((link) => (link || !this.options.afterMiss || this.off ? link : this.afterMiss())).then((link) => {
      if (this.disposed) {
        link?.dispose();
        return NONE;
      }
      let session: Session;
      if (link) {
        this.link = link;
        if (retried) this.firstLoss = undefined;
        link.onDidDrop((drop) => this.lost(link, drop));
        session = link.session;
      } else session = this.startOwn();
      this.options.waiting?.(false);
      if (link) this.changed.fire(undefined);
      return session;
    });
  }

  private tryCore(): Promise<CoreLink | null> {
    const connect = this.options.connect ?? (() => connectCore(this.options));
    return connect().catch((err: unknown) => {
      this.options.log(`${OWN}the connection failed (${err instanceof Error ? err.name : typeof err})`);
      return null;
    });
  }

  // (a miss: once more if afterMiss says so)
  private async afterMiss(): Promise<CoreLink | null> {
    if (this.disposed) return null;
    let again = false;
    try {
      again = await this.options.afterMiss!();
    } catch (err) {
      this.options.log(`${OWN}trying again failed (${err instanceof Error ? err.name : typeof err})`);
    }
    return again && !this.disposed ? this.tryCore() : null;
  }

  private startOwn(): Session {
    return (this.own = this.options.inProcess());
  }

  // (said: the core said why it closed: it would again, for the same state: the window's own for good)
  private lost(link: CoreLink, { reason, said }: LinkDrop): void {
    if (this.disposed || this.link !== link) return;
    this.link = undefined;
    link.dispose();
    const now = (this.options.now ?? Date.now)();
    const { log } = this.options;
    let again = false;
    if (said) {
      log(`Lost Talpy Den's core: it closed the connection (${reason}); runs the core in this window from now on`);
    } else if (this.firstLoss !== undefined && now - this.firstLoss < LOST_AGAIN_MS) {
      log(`Lost Talpy Den's core again within a minute (${reason}): runs the core in this window from now on`);
    } else {
      this.firstLoss = now;
      log(`Lost Talpy Den's core (${reason}): connecting again`);
      again = true;
    }
    this.current = again ? this.connect() : Promise.resolve(this.startOwn());
    this.changed.fire(undefined); // (last: the session after it is in place)
  }
}
