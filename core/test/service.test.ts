// Talpy Den's core as a process (core/src/service/main.ts, bundled as out/test/talpy-den-core.js) under a stand-in
// for systemd's socket activation (support/activate.py: an Accept=no socket), in the test environment
// (support/modes.ts: a made-up home with three made-up chats, its own XDG folders, a claude that fails first on
// PATH), with a gdbus of the test's own first on PATH too (the screen never locked; its monitor ends with its
// parent). So nothing here reaches the user's systemd, session bus, ~/.claude* or runtime folder: each test has a
// runtime folder of its own (0700). A window is what VS Code's will be (Task 11): serveHost(FakeHost) and
// servePorts(fakePorts()) over a real socket, its session through RemoteSession; a raw socket or Connection for
// the hello's cases. Each activator a test starts is stopped (SIGTERM: it ends its core) when the test is done.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { crashed, stopService } from "../src/service/core";
import { Connection } from "../src/protocol/connection";
import { type ClientKind, clientHello, type Welcome } from "../src/protocol/hello";
import { BUILD } from "../src/protocol/version";
import { RemoteSession } from "../src/remote/remoteSession";
import { serveHost } from "../src/remote/serveHost";
import { servePorts } from "../src/remote/servePorts";
import type { HostMessage, RecentChat } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { type FakePorts, fakePorts } from "./support/fakePorts";
import { declaredKeys, sleep, testEnvironment, until } from "./support/modes";
import { repoPath } from "./support/repo";

const skip = {
  skip: (process.platform !== "linux" && "the core service is Linux's")
    || (spawnSync("python3", ["-I", "-c", "pass"]).status !== 0 && "no python3"),
};

const CORE = path.join(__dirname, "talpy-den-core.js");
const ACTIVATE = repoPath("core", "test", "support", "activate.py");
const SETTINGS_QUERY = "@ext:test.talpy-den";
const HOW_TO_START = "talpy-den-core runs under systemd socket activation (talpy-den-core.socket); to run it by hand: "
  + "systemd-socket-activate -l $XDG_RUNTIME_DIR/talpy-den/core.sock node talpy-den-core.js";

// The test environment, and the stub gdbus first on PATH (for the test's windows and the cores alike): GetActive
// answers not locked; its monitor prints gdbus's first line, then waits for its parent (the core) to end
const environment = testEnvironment();
const stubs = path.join(environment.root, "service-bin");
fs.mkdirSync(stubs, { recursive: true });
fs.writeFileSync(path.join(stubs, "gdbus"), [
  "#!/bin/sh",
  'case "$1" in',
  '  call) echo "(false,)" ;;',
  "  monitor) echo 'Monitoring signals on object /ScreenSaver owned by org.freedesktop.ScreenSaver'",
  '           exec tail --pid="$PPID" -f /dev/null ;;',
  "  *) exit 1 ;;",
  "esac",
].join("\n") + "\n", { mode: 0o755 });
process.env.PATH = [stubs, process.env.PATH ?? ""].join(path.delimiter);

// A runtime folder of a test's own (0700, as a real one is)
let runtimes = 0;
function newRuntime(): string {
  const runtime = path.join(environment.root, `run-${++runtimes}`);
  fs.mkdirSync(runtime, { mode: 0o700 });
  return runtime;
}

// The core's environment: the test environment, its runtime folder, and TALPY_PROBE=service (a window's has its
// own); not the test runner's own variables
function coreEnv(runtime: string | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, TALPY_PROBE: "service" };
  delete env.NODE_TEST_CONTEXT;
  if (runtime === undefined) delete env.XDG_RUNTIME_DIR;
  else env.XDG_RUNTIME_DIR = runtime;
  return env;
}

// What a process is: running, or gone (a zombie counts as gone)
function alive(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

// A process's children that run: their pids and command lines
function childrenOf(pid: number): { pid: number; cmd: string }[] {
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).flatMap((p) => {
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (Number(ppid) !== pid || state === "Z") return [];
      return [{ pid: Number(p), cmd: fs.readFileSync(`/proc/${p}/cmdline`, "utf8").split("\0").join(" ") }];
    } catch {
      return []; // (gone meanwhile)
    }
  });
}

// A process's descendants, its children's too
function descendants(pid: number): number[] {
  const children = childrenOf(pid).map((c) => c.pid);
  return [...children, ...children.flatMap(descendants)];
}

// When a process started (in clock ticks since boot): with its pid, it names that process and no later one
function startOf(pid: number): string | undefined {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}

interface Activator {
  socket: string;
  folder: string; // (the socket's)
  out: string[]; // what activate.py said: listening, started <pid>, exited <code>
  journal: string[]; // what the cores wrote (their stderr), a line each
  core(): number | undefined; // the core running now
  kill(signal: NodeJS.Signals): number; // the core running now killed (its pid)
  ended: Promise<number | null>; // activate.py's exit code
}

// activate.py on <runtime>/talpy-den/core.sock (or socket), starting the bundled core; listening once this
// resolves. Stopped when the test is done (SIGTERM, which ends its core; SIGKILL if it's still there 10 s on)
// (command: what it starts instead of the core)
async function activator(t: TestContext, options: { runtime?: string; socket?: string; mode?: string; env?: NodeJS.ProcessEnv; command?: string[] } = {}): Promise<Activator> {
  const runtime = options.runtime ?? newRuntime();
  const socket = options.socket ?? path.join(runtime, "talpy-den", "core.sock");
  const folder = path.dirname(socket);
  const proc: ChildProcess = spawn("python3", ["-I", ACTIVATE, socket, ...(options.mode ? ["--mode", options.mode] : []), "--", ...(options.command ?? [process.execPath, CORE])],
    { env: options.env ?? coreEnv(runtime), stdio: ["ignore", "pipe", "pipe"] });
  const out: string[] = [];
  const journal: string[] = [];
  const lines = (into: string[]) => {
    let rest = "";
    return (chunk: Buffer) => {
      rest += chunk.toString("utf8");
      const all = rest.split("\n");
      rest = all.pop()!;
      into.push(...all);
    };
  };
  proc.stdout!.on("data", lines(out));
  proc.stderr!.on("data", lines(journal));
  const ended = new Promise<number | null>((done) => proc.on("exit", (code) => done(code)));
  // (the helpers of a core that ends go on till they're done; they're waited for, so none writes into the test
  // environment once it's removed: those of a core the test killed, and those of the one stopped at the end)
  const helpers = new Map<number, string | undefined>(); // (pid: its start, so a pid used again isn't taken for it)
  const note = (pids: number[]) => pids.forEach((pid) => helpers.set(pid, startOf(pid)));
  const running = () => [...helpers].filter(([pid, start]) => start !== undefined && alive(pid) && startOf(pid) === start).map(([pid]) => pid);
  t.after(async () => {
    note(descendants(proc.pid!));
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGTERM");
      const timer = setTimeout(() => proc.kill("SIGKILL"), 10000);
      await ended;
      clearTimeout(timer);
    }
    await until(() => !running().length, 15000);
    for (const pid of running()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // (gone)
      }
    }
  });
  const core = () => {
    const last = out.filter((l) => l.startsWith("started ") || l.startsWith("exited ")).at(-1);
    return last?.startsWith("started ") ? Number(last.slice("started ".length)) : undefined;
  };
  const kill = (signal: NodeJS.Signals) => {
    const pid = core()!;
    note(descendants(pid));
    process.kill(pid, signal);
    return pid;
  };
  assert.ok(await until(() => out.includes("listening") || proc.exitCode !== null, 10000), "activate.py listens");
  assert.ok(out.includes("listening"), `activate.py: ${journal.join(" | ")}`);
  return { socket, folder, out, journal, core, kill, ended };
}

// A socket connected to path
async function connected(socket: string, allowHalfOpen = false): Promise<net.Socket> {
  const s = net.connect({ path: socket, allowHalfOpen });
  await once(s, "connect");
  return s;
}

interface Window {
  welcome: Welcome;
  session: RemoteSession;
  fake: FakeHost;
  fakes: FakePorts;
  conn: Connection;
  close(): void;
}

// A window of its own (a FakeHost and fake ports, as setup leaves them) connected to the core at socket, as
// Task 11's window connects: serveHost and servePorts first, the hello from their snapshots, start() on the welcome
// (client: the kind of window it is, VS Code's unless said)
let windows = 0;
async function windowOn(socket: string, setup: (fake: FakeHost, fakes: FakePorts) => void = () => undefined, client: ClientKind = "vscode"): Promise<Window> {
  const fake = new FakeHost({ client });
  fake.environment.sessionId = `window-${++windows}`;
  const fakes = fakePorts();
  setup(fake, fakes);
  const s = await connected(socket);
  const conn = new Connection(s, s);
  const host = serveHost(conn, fake, declaredKeys());
  const ports = servePorts(conn, fakes, fake);
  const welcome = await clientHello(conn, { client, settingsQuery: SETTINGS_QUERY, window: { ...host.snapshot(), ...ports.snapshot() } }, BUILD, 20000);
  host.start();
  ports.start();
  const session = new RemoteSession(conn);
  let closed = false;
  return {
    welcome, session, fake, fakes, conn,
    close() {
      if (closed) return;
      closed = true;
      session.dispose();
      ports.dispose();
      host.dispose();
      conn.close("the window closed");
    },
  };
}

// The made-up home's chats as the state a page was sent lists them (none yet: [])
function listed(posts: HostMessage[]): RecentChat[] {
  const states = posts.filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state");
  return states.at(-1)?.state.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
}

// A window with the dashboard's page open (its script ready), that sees the made-up chats once its session
// checked them
const withPage = (_fake: FakeHost, fakes: FakePorts) => void fakes.pages.open({ ready: true });
const chatsListed = (w: Window) => until(() => listed(w.fakes.pages.pages[0].posts).length === 3, 30000);

// The journal has only what Global Constraints allow: none of a chat's words, no chats' paths, no settings
function privateJournal(journal: string[]): void {
  const text = journal.join("\n");
  for (const secret of [environment.home, "Bench", ".claude", "pythonPath"]) assert.ok(!text.includes(secret), `the journal names ${secret}:\n${text}`);
}

test("under socket activation a window gets a welcome and a session", skip, async (t) => {
  const core = await activator(t);
  const w = await windowOn(core.socket, withPage);
  try {
    assert.equal(w.welcome.build, BUILD);
    assert.match(w.welcome.session, /\S/);
    assert.ok(await chatsListed(w), "its session checked the made-up chats");
    await w.session.run({ call: "toggleDemo" });
    assert.ok(await until(() => w.fake.recorded.messages.some((m) => m.text === "Talpy Den shows made-up demo chats now.")), "and runs its commands");
    assert.ok(core.journal.some((l) => l.startsWith("Talpy Den's core started (build test")), core.journal.join("\n"));
    assert.ok(core.journal.includes("Window #1 came: 1 open"), core.journal.join("\n"));
  } finally {
    w.close();
  }
  assert.ok(await until(() => core.journal.includes("Window #1 left: 0 open"), 10000), core.journal.join("\n"));
  privateJournal(core.journal);
});

test("another build is refused, naming both builds", skip, async (t) => {
  const core = await activator(t);
  const s = await connected(core.socket);
  const conn = new Connection(s, s);
  const window = { sessionId: "w", web: false, focused: false, inUse: false, folders: [], settings: {}, inspect: {}, other: {}, state: {}, variables: {},
                   editor: { claudeCodeInstalled: false, localPanelConfigDir: "", localPanelProfileKey: "" }, chats: { openLater: false, sideBar: false, sideShown: false, sideMade: false }, pages: [] };
  await assert.rejects(clientHello(conn, { client: "vscode", settingsQuery: SETTINGS_QUERY, window }, "0.0.1+other", 20000),
    { message: `refused: another build (the core's ${BUILD}, the client's 0.0.1+other)` });
  assert.ok(await until(() => core.journal.includes(`Connection #1: closed: refused: another build (the core's ${BUILD}, the client's 0.0.1+other)`)),
    core.journal.join("\n"));
});

// What a window keeps (VS Code: globalState) is shared by VS Code's windows, and the app's is its own: k, here the
// run's best, which a session reads as a page of it comes ready (gameBest) and writes when a page's game beats it
test("an app and a VS Code window keep their state apart", skip, async (t) => {
  const K = "talpyDen.runBest";
  const core = await activator(t);
  const app = await windowOn(core.socket, (fake, fakes) => (fake.kept.set(K, 1), withPage(fake, fakes)), "app");
  const vscode = await windowOn(core.socket, withPage);
  const other = await windowOn(core.socket); // (a second VS Code window, without a page)
  try {
    // (the bests a page of the window was sent last, as its session read them)
    const best = (w: Window, game: "run" | "dig", page = w.fakes.pages.pages[0]) => page.of("gameBest").filter((m) => m.game === game).at(-1)?.best;
    assert.ok(await until(() => best(app, "run") !== undefined && best(vscode, "run") !== undefined, 20000), "both pages were sent the bests");
    assert.deepEqual([best(app, "run"), best(vscode, "run")], [1, 0], "the VS Code session's host.state.get(k, 0) is 0");
    // a write by one isn't read by the other: VS Code's game beats the run's best, the app's the dig's
    vscode.fakes.pages.pages[0].say({ type: "gameBest", game: "run", best: 5 });
    app.fakes.pages.pages[0].say({ type: "gameBest", game: "dig", best: 7 });
    assert.ok(await until(() => vscode.fake.kept.get(K) === 5 && app.fake.kept.get("talpyDen.digBest") === 7, 20000), "each kept by the window that wrote it");
    const readNow = async (w: Window) => {
      const page = w.fakes.pages.open();
      page.say({ type: "ready" });
      assert.ok(await until(() => best(w, "dig", page) !== undefined, 20000), "a page that comes ready is sent the bests");
      return [best(w, "run", page), best(w, "dig", page)];
    };
    assert.deepEqual(await readNow(app), [1, 7], "the app's session reads its own");
    assert.deepEqual(await readNow(vscode), [5, 0], "VS Code's reads its own");
    assert.deepEqual(await readNow(other), [5, 0], "which VS Code's windows share");
    assert.equal(app.fake.kept.get(K), 1, "nothing of VS Code's reached the app");
    assert.equal(vscode.fake.kept.has("talpyDen.digBest"), false, "nor the other way");
  } finally {
    for (const w of [other, vscode, app]) w.close();
  }
});

test("without socket activation the core exits 78 and says how to start it", skip, () => {
  const env = coreEnv(newRuntime());
  // (none; another process's socket)
  for (const listen of [{}, { LISTEN_FDS: "1", LISTEN_PID: "1" }]) {
    const r = spawnSync(process.execPath, [CORE], { env: { ...env, ...listen }, encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 78, JSON.stringify(listen));
    assert.equal(r.stderr.trim(), HOW_TO_START);
  }
});

// A core that refuses to start (exit 78, which systemd doesn't restart: RestartPreventExitStatus), started for one
// connection: as under systemd, the socket starts it again at once for the connection still waiting, each time
// refusing with line, until the start limit (5 starts within 60 s of the first); then the socket fails too: it
// stops listening, its file is removed and the connection closed, so a window runs the core itself at once
async function refusedEachTime(core: Activator, line: string): Promise<void> {
  const s = await connected(core.socket);
  try {
    assert.ok(await until(() => core.out.includes("start limit hit"), 30000), core.out.join("\n"));
    assert.deepEqual(core.out.filter((l) => l.startsWith("exited")), Array(5).fill("exited 78"));
    assert.deepEqual(core.journal, Array(5).fill(line));
    assert.ok(await until(() => s.destroyed || s.readableEnded, 5000), "the connection closed");
    assert.equal(await core.ended, 3, "the socket failed");
    assert.equal(fs.existsSync(core.socket), false, "its file is gone");
  } finally {
    s.destroy();
  }
}

// A core that crashes as it starts (exit 1) is started again 1 s on (RestartSec), whether or not a window waits,
// and the start limit stops it: 5 starts within 60 s of the first, then its socket fails too
test("a core that keeps crashing is stopped by the start limit, and its socket goes", skip, async (t) => {
  const core = await activator(t, { command: [process.execPath, "-e", "process.exit(1)"] });
  const s = await connected(core.socket);
  s.destroy(); // (no window waits: the restarts come all the same)
  const t0 = Date.now();
  assert.ok(await until(() => core.out.includes("start limit hit"), 20000), core.out.join("\n"));
  const took = Date.now() - t0;
  assert.deepEqual(core.out.filter((l) => l.startsWith("exited")), Array(5).fill("exited 1"));
  assert.ok(took >= 3500 && took < 10000, `4 restarts 1 s apart (${took} ms)`);
  assert.equal(await core.ended, 3);
  assert.equal(fs.existsSync(core.socket), false, "its file is gone");
});

test("XDG_RUNTIME_DIR unset: the core exits 78 and says why", skip, async (t) => {
  const core = await activator(t, { env: coreEnv(undefined) });
  await refusedEachTime(core, "talpy-den-core: no XDG_RUNTIME_DIR (unset, or not an absolute path), so the core doesn't start");
});

test("a socket folder others can read: the core refuses to start", skip, async (t) => {
  const core = await activator(t, { mode: "0755" });
  await refusedEachTime(core, `talpy-den-core: ${core.folder} has mode 0755; it must be a folder of yours with no group or other bits (0700), `
    + "so the core doesn't start (its mode is left as it is)");
  assert.equal(fs.statSync(core.folder).mode & 0o777, 0o755, "the folder's mode is unchanged");
});

// (a hand-run systemd-socket-activate on another path, or an abstract one: any local user could reach it)
test("a socket at another path: the core refuses to start", skip, async (t) => {
  const runtime = newRuntime();
  fs.mkdirSync(path.join(runtime, "talpy-den"), { mode: 0o700 }); // (the right folder there, private)
  const core = await activator(t, { runtime, socket: path.join(runtime, "elsewhere", "core.sock") });
  await refusedEachTime(core, `talpy-den-core: systemd's socket (fd 3) isn't the Unix socket at ${path.join(runtime, "talpy-den", "core.sock")}, `
    + "so the core doesn't start");
});

test("two windows get two sessions; one closing leaves the other", skip, async (t) => {
  const core = await activator(t);
  const a = await windowOn(core.socket, withPage);
  const b = await windowOn(core.socket, withPage);
  try {
    assert.notEqual(a.welcome.session, b.welcome.session);
    assert.ok(await until(() => core.journal.includes("Window #2 came: 2 open")), core.journal.join("\n"));
    assert.ok(await chatsListed(a) && await chatsListed(b), "each session checked the chats");
    a.close();
    assert.ok(await until(() => core.journal.includes("Window #1 left: 1 open"), 10000), core.journal.join("\n"));
    await b.session.run({ call: "toggleDemo" });
    assert.ok(await until(() => b.fake.recorded.messages.some((m) => m.text === "Talpy Den shows made-up demo chats now.")), "the other runs on");
    assert.ok(await until(() => b.fakes.pages.pages[0].of("state").at(-1)?.state.demo === true), "and tells its page");
    assert.deepEqual(a.fake.recorded.messages, []);
  } finally {
    a.close();
    b.close();
  }
  privateJournal(core.journal);
});

test("a window that says nothing for 5 s is closed", skip, async (t) => {
  const core = await activator(t);
  // (half open on this end: it doesn't end its side when the core ends its own)
  const s = await connected(core.socket, true);
  const errors: string[] = [];
  s.on("error", (e: NodeJS.ErrnoException) => void errors.push(e.code ?? e.message));
  const t0 = Date.now();
  await once(s, "end");
  const waited = Date.now() - t0;
  assert.ok(waited >= 4500 && waited < 9000, `closed after ${waited} ms`);
  assert.ok(await until(() => core.journal.includes("Connection #1: closed: no hello in 5000 ms")), core.journal.join("\n"));
  // The core ended its side; this end didn't: the core drops the socket 2 s on (a write then fails)
  s.write("\n");
  await sleep(200);
  assert.deepEqual(errors, [], "still there just after");
  assert.ok(await until(() => {
    if (!errors.length && !s.destroyed) s.write("\n");
    return errors.length > 0 || s.destroyed;
  }, 5000), "dropped by the core");
  assert.ok(Date.now() - t0 - waited >= 1500, "after a grace");
  s.destroy();
});

test("with no window connected, no Python runs", skip, async (t) => {
  const runtime = newRuntime();
  const core = await activator(t, { runtime, env: { ...coreEnv(runtime), TALPY_DEN_CORE_IDLE_GRACE_MS: "300" } });
  const raw = await connected(core.socket); // (the core starts; nothing said yet)
  try {
    assert.ok(await until(() => core.core() !== undefined), "the core started");
    const pid = core.core()!;
    await sleep(1000);
    assert.deepEqual(childrenOf(pid), [], "no window: no Python, no gdbus");
    const w = await windowOn(core.socket, withPage);
    assert.ok(await chatsListed(w), "a window's session checks the chats");
    assert.ok(childrenOf(pid).some((c) => c.cmd.includes("worker.py")), "in the Python worker");
    w.close();
    assert.ok(await until(() => childrenOf(pid).length === 0, 15000), `left after the grace: ${JSON.stringify(childrenOf(pid))}`);
    assert.equal(core.core(), pid, "the core runs on");
  } finally {
    raw.destroy();
  }
});

test("a session's checks run with its window's environment", skip, async (t) => {
  const probeLog = path.join(environment.root, "probe.log");
  const probe = path.join(environment.root, "probe-python");
  fs.writeFileSync(probe, `#!/bin/sh\nprintf '%s|%s %s\\n' "$TALPY_PROBE" "$1" "$2" >> '${probeLog}'\nexit 0\n`, { mode: 0o755 });
  const core = await activator(t);
  const w = await windowOn(core.socket, (fake) => {
    fake.values.set("pythonPath", probe);
    fake.environment.variables.TALPY_PROBE = "window";
  });
  const runs = () => (fs.existsSync(probeLog) ? fs.readFileSync(probeLog, "utf8").split("\n").filter(Boolean) : []);
  try {
    assert.ok(await until(() => runs().some((r) => r.endsWith("|-I -c"))), "the session checked Python");
    assert.equal(runs().find((r) => r.endsWith("|-I -c")), "window|-I -c", "the session's Python check saw the window's environment");
    // (and every helper of its, the Python worker too: it starts in its first check's)
    assert.deepEqual(runs().filter((r) => !r.startsWith("window|")), []);
  } finally {
    w.close();
  }
});

// talpyDen.pythonPath as a name ("python3", its default) is found on the window's PATH, as every other helper's
// is, also for the Python worker: not on the core's (systemd's) PATH
test("the Python worker is the python3 the window's PATH finds", skip, async (t) => {
  const real = spawnSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).stdout.trim();
  const probeLog = path.join(environment.root, "path-probe.log");
  const dir = path.join(environment.root, "window-bin");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "python3"), `#!/bin/sh\nprintf '%s|%s\\n' "$TALPY_PROBE" "$*" >> '${probeLog}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const core = await activator(t);
  const w = await windowOn(core.socket, (fake, fakes) => {
    withPage(fake, fakes);
    fake.environment.variables.TALPY_PROBE = "window";
    fake.environment.variables.PATH = [dir, fake.environment.variables.PATH ?? ""].join(path.delimiter);
  });
  const runs = () => (fs.existsSync(probeLog) ? fs.readFileSync(probeLog, "utf8").split("\n").filter(Boolean) : []);
  try {
    assert.ok(await chatsListed(w), "the session checked the chats");
    assert.ok(runs().some((r) => r.startsWith("window|-I ") && r.endsWith("/worker.py")), `the worker is the window's python3:\n${runs().join("\n")}`);
    const pid = core.core()!;
    assert.ok(childrenOf(pid).some((c) => c.cmd.includes("worker.py")), "and it runs");
  } finally {
    w.close();
  }
});

test("SIGTERM: the core and its worker are gone within 2 s", skip, async (t) => {
  const core = await activator(t);
  const w = await windowOn(core.socket, withPage);
  assert.ok(await chatsListed(w), "the session checked the chats");
  const pid = core.core()!;
  const worker = childrenOf(pid).find((c) => c.cmd.includes("worker.py"));
  assert.ok(worker, "in the Python worker");
  const t0 = Date.now();
  core.kill("SIGTERM");
  assert.ok(await until(() => !alive(pid) && !alive(worker.pid), 2000), "both gone");
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(await until(() => core.out.includes("exited 0")), core.out.join("\n"));
  assert.ok(await until(() => w.conn.closed), "the window's connection closed");
  assert.ok(core.journal.includes("Stopping (SIGTERM): 1 window open"), core.journal.join("\n"));
  // (the socket is systemd's: still there, and the next window starts a core again)
  assert.ok(fs.statSync(core.socket).isSocket(), "the socket stays");
  const again = await windowOn(core.socket);
  assert.notEqual(core.core(), pid);
  again.close();
});

test("a second activator on the same socket exits; the first keeps serving", skip, async (t) => {
  const runtime = newRuntime();
  const first = await activator(t, { runtime });
  const second = spawnSync("python3", ["-I", ACTIVATE, first.socket, "--", process.execPath, CORE], { env: coreEnv(runtime), encoding: "utf8", timeout: 20000 });
  assert.equal(second.status, 98);
  assert.equal(second.stderr.trim(), `activate.py: ${first.socket} is in use`);
  const w = await windowOn(first.socket);
  w.close();
});

test("a stale socket file from a crashed core is replaced", skip, async (t) => {
  const runtime = newRuntime();
  const socket = path.join(runtime, "talpy-den", "core.sock");
  fs.mkdirSync(path.dirname(socket), { mode: 0o700 });
  // (bound, then the process ends without removing it: nothing listens there)
  const made = spawnSync("python3", ["-I", "-c", "import socket, sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])", socket]);
  assert.equal(made.status, 0);
  await assert.rejects(connected(socket), { code: "ECONNREFUSED" });
  const core = await activator(t, { runtime });
  const w = await windowOn(core.socket);
  assert.equal(w.welcome.build, BUILD);
  w.close();
});

test("the core comes back 1 s after it crashed, and serves the next connection", skip, async (t) => {
  const core = await activator(t);
  const before = await windowOn(core.socket);
  const pid = core.kill("SIGKILL");
  assert.ok(await until(() => before.conn.closed), "the window's connection closed with it");
  assert.ok(await until(() => core.out.includes("exited signal 9")), core.out.join("\n"));
  // (started again by itself, RestartSec on, with no window waiting)
  const t0 = Date.now();
  assert.ok(await until(() => core.core() !== undefined, 5000), core.out.join("\n"));
  assert.ok(Date.now() - t0 > 500, "not at once");
  const after = await windowOn(core.socket, withPage);
  try {
    assert.notEqual(core.core(), pid, "another core");
    assert.ok(await chatsListed(after), "and a session");
  } finally {
    after.close();
  }
});

test("a window request that rejects with nothing awaiting it doesn't end the core", skip, async (t) => {
  const core = await activator(t);
  // (the window's message box fails; the core shows one without waiting for it: toggleDemo's)
  const failing = await windowOn(core.socket, (fake) => {
    fake.answer.message = () => {
      throw new Error("a window's message box failed at /home/someone/secret");
    };
  });
  const pid = core.core()!;
  try {
    // (counted for its window, not a line each: said once, as the window leaves)
    await failing.session.run({ call: "toggleDemo" });
    await failing.session.run({ call: "toggleDemo" });
    await sleep(500);
    assert.ok(alive(pid) && core.core() === pid, "the core runs on");
    assert.ok(!core.journal.some((l) => /failed|rejected/.test(l)), core.journal.join("\n"));
    const other = await windowOn(core.socket, withPage);
    assert.ok(await chatsListed(other), "and serves another window");
    other.close();
  } finally {
    failing.close();
  }
  assert.ok(await until(() => core.journal.includes("Window #1: 2 requests to it failed with nothing waiting for the answer")), core.journal.join("\n"));
  assert.ok(!core.journal.some((l) => l.startsWith("Window #2:")), "none of the other window's");
  assert.ok(!core.journal.join("\n").includes("secret"), "the error's message isn't in the journal");
  privateJournal(core.journal);
});

// A window that reloads (VS Code's Reload Window, the one after an account switch) comes back within the grace
// (30 s): the Python worker and the lock's gdbus are still there
test("a window that comes back within the grace gets the same Python worker", skip, async (t) => {
  const core = await activator(t);
  const before = await windowOn(core.socket, withPage);
  assert.ok(await chatsListed(before), "its session checked the chats");
  const pid = core.core()!;
  const worker = childrenOf(pid).find((c) => c.cmd.includes("worker.py"));
  assert.ok(worker, "in the Python worker");
  before.close();
  assert.ok(await until(() => core.journal.includes("Window #1 left: 0 open")), core.journal.join("\n"));
  await sleep(500);
  const after = await windowOn(core.socket, withPage);
  try {
    assert.ok(await chatsListed(after), "its session checked the chats");
    assert.deepEqual(childrenOf(pid).filter((c) => c.cmd.includes("worker.py")).map((c) => c.pid), [worker.pid], "the same worker");
  } finally {
    after.close();
  }
});

// A window that connects while the core is crashing waits in the socket's queue (systemd's, the activator's
// here), and the next core, started for it, serves it
test("a connection queued while the core crashes is served by the next core", skip, async (t) => {
  const core = await activator(t);
  const first = await windowOn(core.socket);
  const pid = core.core()!;
  process.kill(pid, "SIGSTOP"); // (it accepts nothing more: the next connection waits in the queue)
  const queued = windowOn(core.socket, withPage);
  await sleep(300);
  core.kill("SIGKILL");
  const w = await queued;
  try {
    assert.ok(await until(() => first.conn.closed), "the first window's connection closed with its core");
    assert.notEqual(core.core(), pid, "another core");
    assert.ok(await chatsListed(w), "it has a session");
    assert.deepEqual(core.out.filter((l) => l.startsWith("exited")), ["exited signal 9"]);
  } finally {
    w.close();
  }
});

// The stop on SIGTERM goes on past a part that throws as it stops: the exit code stays the stop's
test("a stop goes on past a part that throws, noting only its kind", () => {
  const log: string[] = [];
  let closed = 0;
  stopService({ close: () => closed++ }, { dispose: () => { throw new TypeError("at /home/someone/secret"); } }, (m) => void log.push(m));
  assert.equal(closed, 1);
  assert.deepEqual(log, ["Stopping: the core didn't stop cleanly (TypeError)"]);
  log.length = 0;
  let disposed = 0;
  stopService({ close: () => { throw new Error("not running"); } }, { dispose: () => void disposed++ }, (m) => void log.push(m));
  assert.equal(disposed, 1, "the core stops after the socket throws");
  assert.deepEqual(log, ["Stopping: the socket didn't stop cleanly (Error)"]);
});

// An exception nothing caught (a bug): the core still ends (exit 1: systemd starts it again), but first ends its
// Python worker and gdbus as it can (KillMode=process leaves them to it), noting only the error's kind
test("a crash ends the core's helpers first, as it can, and exits 1", () => {
  const log: string[] = [];
  let ended = 0;
  assert.equal(crashed(new RangeError("at /home/someone/secret"), { endHelpers: () => void ended++ }, (m) => void log.push(m)), 1);
  assert.equal(ended, 1);
  assert.deepEqual(log, ["The core stopped on an error (RangeError)"]);
  log.length = 0;
  assert.equal(crashed(new Error("x"), { endHelpers: () => { throw new TypeError("at /home/someone/secret"); } }, (m) => void log.push(m)), 1);
  assert.deepEqual(log, ["The core stopped on an error (Error)", "Its helpers didn't stop cleanly (TypeError)"]);
  log.length = 0;
  assert.equal(crashed("thrown", undefined, (m) => void log.push(m)), 1, "(before the core was made)");
  assert.deepEqual(log, ["The core stopped on an error (string)"]);
});
