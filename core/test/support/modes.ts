// The worlds a session test runs in: a window's host and ports as a test drives them, "in-process" (the session
// on the fakes themselves, as VS Code runs it in release 1) and "connected" (the session in a core that reaches
// the window through a connection: RemoteHost and remotePorts there, the fakes served from this side by serveHost
// and servePorts, the session's calls through RemoteSession and serveSession). In each, fake and fakes are what a
// test drives and reads, host and ports what startSession is given, serve(session) the session as the window
// reaches it; settle() lets what's on its way arrive. Every world is a window of its own (its own session id), in
// the test environment (testEnvironment), made with the first world.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { after } from "node:test";
import { SETTINGS } from "../../src/app/schema";
import type { Disposable } from "../../src/events";
import type { HostServices } from "../../src/host";
import type { ClientKind } from "../../src/protocol/hello";
import type { Connection } from "../../src/protocol/connection";
import { RemoteHost, SharedState } from "../../src/remote/remoteHost";
import { remotePorts } from "../../src/remote/remotePorts";
import { RemoteSession } from "../../src/remote/remoteSession";
import { serveHost } from "../../src/remote/serveHost";
import { servePorts } from "../../src/remote/servePorts";
import { serveSession } from "../../src/remote/serveSession";
import type { Session, SessionPorts } from "../../src/session";
import { FakeHost } from "../fakeHost";
import { engineStubs } from "./engines";
import { type FakePorts, fakePorts } from "./fakePorts";
import { connectionPair } from "./pair";
import { repoPath } from "./repo";

export type Mode = "in-process" | "connected";
export const MODES: readonly Mode[] = ["in-process", "connected"];

// (real time, also while a test mocks the timers)
const realSetTimeout = setTimeout;
export const sleep = (ms: number) => new Promise<void>((done) => realSetTimeout(done, ms));
const turn = () => new Promise<void>((done) => setImmediate(done));

// The helpers this process started that still run (Python, ssh): its children, by pid. A chat's wait for news
// (pane.py --conversation … --wait, which runs till its chat changes) doesn't count unless asked for.
export function helpers(waits = false): number[] {
  if (!fs.existsSync("/proc")) return [];
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map(Number).filter((pid) => {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (Number(ppid) !== process.pid || state === "Z") return false;
      return waits || !fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes("--wait");
    } catch {
      return false; // (gone meanwhile)
    }
  });
}

// Until what is true, in real time (at most ms): false if it never was
export async function until(what: () => boolean, ms = 20000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) return false;
    await sleep(20);
  }
  return true;
}

// The helpers still running, ended: those that answer, on their own; a chat's wait for news (a disposed pane's)
// or one that hung, by pid. So nothing a test started is still on its way in the next (whose mocked timers
// wouldn't clear a real one), nor writes into the test environment once it's removed.
export async function helpersEnded(): Promise<void> {
  await until(() => !helpers().length, 10000);
  for (const pid of helpers(true)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // (gone meanwhile)
    }
  }
  await until(() => !helpers(true).length, 5000);
  for (let i = 0; i < 20; i++) await turn(); // (their answers handled)
}

// The test environment (the plan's Global Constraints), once per test file: a made-up HOME with made-up chats
// (tools/bench/fake_chats.py: three chats of one account, ~/.claude, a fixed seed), its own cache, data, config, state
// and runtime folders (the runtime one private, 0700, as a real one is), no CLAUDE_CONFIG_DIR, a session bus that isn't
// there (DBUS_SESSION_BUS_ADDRESS names a socket path nothing listens on), no display (DISPLAY, WAYLAND_DISPLAY and
// XAUTHORITY out), and first on PATH a claude that fails and notes it ran (as tests/claude_guard.py does for Python;
// SHELL a login shell that knows only that one), the desktop's programs a helper could start (xdg-open, code, okular,
// konsole, wl-copy, xclip) as the same kind of stand-in, and stand-ins
// for podman, docker and nerdctl that list no container (engines.ts: every session's dashboard lists containers, and
// the real rootless podman, given a runtime folder of the tests', would take it for a reboot). Set in process.env,
// since core code still calls os.homedir() in places, so every FakeHost made after it carries the same. Nothing reaches
// the owner's ~/.claude*, cache or runtime folder, and no real claude runs. Removed once the file's tests are done,
// after the helpers they started (ended by pid, if they don't on their own); a test that ran the guard's claude fails
// the file then.
export interface TestEnvironment {
  root: string; // (the folder all of it is in)
  home: string;
  cache: string; // Talpy Den's cache folder ($XDG_CACHE_HOME/talpy-den)
  ran(): string[]; // what the guard's claude (and the desktop's stand-ins: "<name> <args>") was asked, a line per run
  forget(): void; // (for a test that runs one on purpose)
}

// The desktop's programs a helper could start, stand-ins in the test environment (see testEnvironment)
const DESKTOP_TOOLS = ["xdg-open", "code", "okular", "konsole", "wl-copy", "xclip"];

let environment: TestEnvironment | undefined;

export function testEnvironment(): TestEnvironment {
  if (environment) return environment;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-session-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const runtime = path.join(root, "run");
  const ranLog = path.join(root, "claude-ran.log");
  fs.mkdirSync(bin);
  fs.mkdirSync(runtime, { mode: 0o700 });
  fs.writeFileSync(ranLog, "");
  fs.writeFileSync(path.join(bin, "claude"), [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${ranLog}'`,
    'echo "a test ran claude (core/test/support/modes.ts)" >&2',
    "exit 97",
  ].join("\n") + "\n", { mode: 0o755 });
  engineStubs(bin, path.join(root, "engines.log"));
  // (the desktop's programs a helper could start: stand-ins that fail and note they ran, as the guard's claude)
  for (const tool of DESKTOP_TOOLS) {
    fs.writeFileSync(path.join(bin, tool), [
      "#!/bin/sh",
      `printf '${tool} %s\\n' "$*" >> '${ranLog}'`,
      `echo "a test ran ${tool} (core/test/support/modes.ts)" >&2`,
      "exit 97",
    ].join("\n") + "\n", { mode: 0o755 });
  }
  // (asked for its PATH as find_claude asks, it knows only the guard's claude; anything else gets a plain sh)
  fs.writeFileSync(path.join(root, "login-shell"),
    `#!/bin/sh\n[ "$*" = "-l -i -c env" ] && exec echo "PATH=${bin}:/usr/bin:/bin"\nexec /bin/sh "$@"\n`, { mode: 0o755 });
  const made = spawnSync("python3", ["-I", repoPath("tools", "bench", "fake_chats.py"), home], { encoding: "utf8" });
  if (made.status !== 0) throw new Error(`fake_chats.py: ${made.stderr}`);
  Object.assign(process.env, {
    HOME: home,
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    XDG_STATE_HOME: path.join(home, ".local", "state"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_RUNTIME_DIR: runtime,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "no-bus")}`,
    PATH: [bin, process.env.PATH ?? ""].join(path.delimiter),
    SHELL: path.join(root, "login-shell"),
  });
  delete process.env.CLAUDE_CONFIG_DIR;
  // (no display: nothing a test starts reaches the owner's)
  for (const name of ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY"]) delete process.env[name];
  const ran = () => fs.readFileSync(ranLog, "utf8").split("\n").filter(Boolean);
  const forget = () => fs.writeFileSync(ranLog, "");
  return (environment = { root, home, cache: path.join(home, ".cache", "talpy-den"), ran, forget });
}

after(async () => {
  if (!environment) return;
  await helpersEnded();
  const ran = environment.ran();
  fs.rmSync(environment.root, { recursive: true, force: true });
  if (ran.length) throw new Error(`a test ran claude or a desktop program: ${ran.join("; ")}`);
});

let worlds = 0;

export interface SessionWorld {
  host: HostServices;
  ports: SessionPorts;
  fake: FakeHost;
  fakes: FakePorts;
  // The session as the window reaches it: in-process, the session itself; connected, a RemoteSession on the
  // window's end of serveSession(session), whose dispose disposes the core's session too (as the core does when
  // its window goes)
  serve(session: Session): Session;
  settle(): Promise<void>;
  // Connected: the connection closed and both ends' parts disposed (the sessions are the test's own to dispose)
  dispose(): void;
}

// The talpyDen settings VS Code declares (its package.json), as settings.get takes them: what a connected
// window's hello carries
let declared: string[] | undefined;
export function declaredKeys(): string[] {
  if (declared) return declared;
  const manifest = JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8"));
  const sections: { properties?: Record<string, unknown> }[] = [manifest.contributes.configuration].flat();
  const keys = sections.flatMap((s) => Object.keys(s.properties ?? {}));
  return (declared = keys.filter((k) => k.startsWith("talpyDen.")).map((k) => k.slice("talpyDen.".length)));
}

// (the helpers the sessions asked have answered, a chat's wait for news aside, and what their answers started has
// run)
async function helpersSettled(): Promise<void> {
  await until(() => !helpers().length, 30000);
  for (let i = 0; i < 20; i++) await turn();
}

// window: a world's own window (its fake and fakes) run again in this mode, as the same window connected again
// after its core restarted, or run in-process after a fall back (the world it came from disposed first); none: a
// new window, of client's kind (VS Code's unless said)
export function sessionWorld(mode: Mode, window?: { fake: FakeHost; fakes: FakePorts }, client: ClientKind = "vscode"): SessionWorld {
  testEnvironment();
  const fake = window?.fake ?? new FakeHost({ client });
  if (!window) fake.environment.sessionId = `window-${++worlds}`;
  const fakes = window?.fakes ?? fakePorts();
  if (mode === "in-process") return { host: fake, ports: fakes, fake, fakes, serve: (s) => s, settle: helpersSettled, dispose: () => undefined };
  return connectedWorld(fake, fakes);
}

// The window and the core of a connected world, joined as Task 11's window and Task 9's core join: serveHost and
// servePorts first, the hello from their snapshots, RemoteHost and remotePorts from the hello, then start(). Joined
// the first time host or ports is read (as a session starts), so the hello carries the window as the test set it up
interface Joined { win: Connection; core: Connection; host: RemoteHost; ports: SessionPorts & Disposable; parts: Disposable[] }

function connectedWorld(fake: FakeHost, fakes: FakePorts): SessionWorld {
  let joined: Joined | undefined;
  let disposed = false;
  const join = (): Joined => {
    if (joined) return joined;
    if (disposed) throw new Error("the world is disposed");
    const [win, core] = connectionPair();
    // (an app's window declares every setting of the schema, as app/src/main/session.ts; VS Code's, its package.json's)
    const servedHost = serveHost(win, fake, fake.environment.client === "app" ? SETTINGS.map((s) => s.key) : declaredKeys());
    const servedPorts = servePorts(win, fakes, fake);
    const hello = { ...servedHost.snapshot(), ...servedPorts.snapshot() };
    const host = new RemoteHost(core, hello, new SharedState(), fake.environment.client);
    const ports = remotePorts(core, hello);
    servedHost.start();
    servedPorts.start();
    const parts = [win.handle("test.settle", () => null), core.handle("test.settle", () => null), servedHost, servedPorts];
    return (joined = { win, core, host, ports, parts });
  };
  // (a round trip each way: what either end sent before it has arrived, and what that sent back)
  const roundTrips = async () => {
    if (!joined || joined.win.closed) return;
    try {
      await joined.core.request("test.settle");
      await joined.win.request("test.settle");
    } catch {
      // (closed meanwhile)
    }
  };
  return {
    get host() {
      return join().host;
    },
    get ports() {
      return join().ports;
    },
    fake,
    fakes,
    serve(session: Session): Session {
      const { win, core, parts } = join();
      const served = serveSession(core, session);
      const remote = new RemoteSession(win);
      parts.push(served, remote);
      return {
        run: (call) => remote.run(call),
        dispose: () => {
          remote.dispose();
          served.dispose();
          session.dispose();
        },
      };
    },
    // (connected: the helpers settled and a round trip each way, three times over: what a helper's answer sent
    // across, and what that started on the other side, has arrived)
    settle: async () => {
      for (let i = 0; i < 3; i++) {
        await helpersSettled();
        await roundTrips();
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (!joined) return;
      const { win, core, host, ports, parts } = joined;
      ports.dispose();
      host.dispose();
      for (const part of parts.reverse()) part.dispose();
      win.dispose();
      core.dispose();
    },
  };
}
