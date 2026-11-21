// A VS Code window and Talpy Den's core (src/coreClient.ts). connectCore finds the core's socket and joins it, or
// says why it can't: null, and the window runs the core itself, as release 1 did. WindowSession is the session the
// window's commands run through (the core's or the window's own), and it decides what happens when the core goes.
//
// - Where a core is needed, it's the real one: out/test/talpy-den-core.js, of this very build (esbuild.mjs). It
//   runs under ../core/test/support/activate.py, which stands in for systemd's socket activation, on a runtime
//   folder (0700) of the test's own.
// - The test environment is core/test/support/modes.ts's: a made-up home with three made-up chats, its own XDG
//   folders, and a claude that fails, first on PATH. Ahead of it on PATH: a gdbus of the test's own (the screen is
//   never locked) and an ssh that fails (a Remote-SSH window's host is never dialled).
// - The owner's core is never reached: each test gives its own XDG_RUNTIME_DIR or TALPY_DEN_CORE=off. A core is
//   killed by its pid only, and so is an activate.py.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import * as vscode from "vscode";
import { Emitter } from "../../core/src/events";
import { Notifier } from "../../core/src/notify";
import { Connection } from "../../core/src/protocol/connection";
import { MAX_FRAME } from "../../core/src/protocol/frames";
import { coreHello, welcome } from "../../core/src/protocol/hello";
import { BUILD } from "../../core/src/protocol/version";
import type { Session, SessionCall } from "../../core/src/session";
import { demoState } from "../../core/src/shared/demo";
import type { HostMessage, RecentChat, Session as Chat, SessionState } from "../../core/src/shared/types";
import { FakeHost } from "../../core/test/fakeHost";
import { sleep, testEnvironment, until } from "../../core/test/support/modes";
import { repoPath } from "../../core/test/support/repo";
import { ChatSurfaces } from "../src/chatPane";
import { type CoreLink, connectCore, LOST_AGAIN_MS, WindowSession } from "../src/coreClient";
import { activate, deactivate } from "../src/extension";
import { settingNames } from "../src/legacySettings";
import { PlanReview } from "../src/planReview";
import { Terminals } from "../src/terminals";
import { ViewHost } from "../src/view";
import { VsCodeEditor } from "../src/vscodeEditor";
import { VsCodeHost } from "../src/vscodeHost";
import { VsCodeWindow } from "../src/vscodeWindow";

const stub = vscode as unknown as typeof import("./vscode-stub");
const skip = {
  skip: (process.platform !== "linux" && "the core service is Linux's")
    || (spawnSync("python3", ["-I", "-c", "pass"]).status !== 0 && "no python3"),
};

const CORE = path.join(__dirname, "talpy-den-core.js");
const ACTIVATE = repoPath("core", "test", "support", "activate.py");
const CODE = repoPath("package", "contents", "code");
const EXT = vscode.Uri.file(path.resolve("."));
const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
const SETTING_KEYS = settingNames(manifest);
const OWN = "Runs Talpy Den's core in this window: ";

// The test environment, and the stubs first on PATH (for this process and the cores alike). gdbus's GetActive
// answers "not locked"; its monitor prints gdbus's first line, then waits for its parent (the core) to end
const environment = testEnvironment();
const stubs = path.join(environment.root, "client-bin");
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
fs.writeFileSync(path.join(stubs, "ssh"), '#!/bin/sh\necho "a test never dials a host (coreClient.test.ts)" >&2\nexit 255\n', { mode: 0o755 });
process.env.PATH = [stubs, process.env.PATH ?? ""].join(path.delimiter);
delete process.env.TALPY_DEN_CORE; // (each test says what it wants)

// A runtime folder of a test's own, private (0700) as a real one is, unless mode says otherwise
let runtimes = 0;
function newRuntime(mode = 0o700): string {
  const runtime = path.join(environment.root, `run-${++runtimes}`);
  fs.mkdirSync(runtime);
  fs.chmodSync(runtime, mode);
  return runtime;
}

// runtime's talpy-den folder (made, with mode) and the core's socket in it
function socketIn(runtime: string, mode = 0o700): string {
  const folder = path.join(runtime, "talpy-den");
  fs.mkdirSync(folder);
  fs.chmodSync(folder, mode);
  return path.join(folder, "core.sock");
}

// ---------------------------------------------------------------- processes

function alive(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

// When a process started (clock ticks since boot): with its pid, it names that process and no later one
function startOf(pid: number): string | undefined {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}

function descendants(pid: number): number[] {
  const children = fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).flatMap((p) => {
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return Number(ppid) === pid && state !== "Z" ? [Number(p)] : [];
    } catch {
      return []; // (gone meanwhile)
    }
  });
  return [...children, ...children.flatMap(descendants)];
}

interface Core {
  runtime: string;
  out: string[]; // what activate.py said: listening, started <pid>, exited <code>
  journal: string[]; // what the cores wrote (their stderr), a line each
  pid(): number | undefined; // the core running now
  kill(): number; // the core running now killed (SIGKILL, by its pid), its pid
}

// The real core under activate.py, on a runtime folder of its own (listening once this resolves), in this
// process's environment (the test environment) with a short idle grace. Stopped when the test is done (SIGTERM,
// which ends its core; SIGKILL 10 s on), and the helpers of its cores waited for (none then writes into the test
// environment once it's removed), by pid
async function startCore(t: TestContext): Promise<Core> {
  const runtime = newRuntime();
  const socket = path.join(runtime, "talpy-den", "core.sock");
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_RUNTIME_DIR: runtime, TALPY_DEN_CORE_IDLE_GRACE_MS: "300" };
  delete env.NODE_TEST_CONTEXT;
  const proc: ChildProcess = spawn("python3", ["-I", ACTIVATE, socket, "--", process.execPath, CORE], { env, stdio: ["ignore", "pipe", "pipe"] });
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
  const ended = new Promise<void>((done) => proc.on("exit", () => done()));
  const helpers = new Map<number, string | undefined>();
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
  const pid = () => {
    const last = out.filter((l) => l.startsWith("started ") || l.startsWith("exited ")).at(-1);
    return last?.startsWith("started ") ? Number(last.slice("started ".length)) : undefined;
  };
  const kill = () => {
    const core = pid()!;
    note(descendants(core));
    process.kill(core, "SIGKILL");
    return core;
  };
  assert.ok(await until(() => out.includes("listening") || proc.exitCode !== null, 10000), "activate.py listens");
  assert.ok(out.includes("listening"), `activate.py: ${journal.join(" | ")}`);
  return { runtime, out, journal, pid, kill };
}

// The connections this process tries (node:net's connect and createConnection, where to): a test that must try
// none reads it
function connectsTried(t: TestContext): string[] {
  const tried: string[] = [];
  const real = require("node:net") as Record<string, (...args: unknown[]) => unknown>; // (the module itself: a bundle's import reads it at each call)
  for (const name of ["connect", "createConnection"]) {
    const original = real[name];
    real[name] = (...args: unknown[]) => {
      tried.push(JSON.stringify(args[0]));
      return original.apply(net, args);
    };
    t.after(() => {
      real[name] = original;
    });
  }
  return tried;
}

// A listener at socket that reads and never answers, with the connections it got (closed: the window hung up);
// closed when the test is done
async function silentListener(t: TestContext, socket: string): Promise<{ connections: net.Socket[]; closed: number }> {
  const connections: net.Socket[] = [];
  const state = { connections, closed: 0 };
  const server = net.createServer((s) => {
    connections.push(s);
    s.resume();
    s.on("close", () => void state.closed++);
  });
  await new Promise<void>((done) => server.listen(socket, done));
  t.after(() => {
    for (const s of connections) s.destroy();
    server.close();
  });
  return state;
}

// ---------------------------------------------------------------- a window

const quiet = { info() {}, warn() {}, error() {} } as unknown as vscode.LogOutputChannel;

interface Win {
  host: VsCodeHost;
  viewHost: ViewHost;
  window: VsCodeWindow;
  ports: { terminals: Terminals; editor: VsCodeEditor; chats: ChatSurfaces; pages: ViewHost; window: VsCodeWindow };
  log: string[]; // what the window's log got
}

// A VS Code window's own parts over the stub, as activate makes them (its session id: the stub's, from now on)
function vscodeWindow(t: TestContext, sessionId: string): Win {
  stub.env.sessionId = sessionId;
  const host = new VsCodeHost(quiet, SETTING_KEYS, stub.memento() as unknown as vscode.Memento);
  const viewHost = new ViewHost(EXT as never);
  const window = new VsCodeWindow(viewHost);
  const review = new PlanReview(() => [], window);
  const editor = new VsCodeEditor(host, review);
  const terminals = new Terminals(host, CODE);
  const chats = new ChatSurfaces(EXT as never, host, window);
  t.after(() => {
    for (const part of [terminals, review, window, viewHost, host]) part.dispose();
  });
  return { host, viewHost, window, ports: { terminals, editor, chats, pages: viewHost, window }, log: [] };
}

// connectCore's options for the window w, in env (the test environment, with what's given)
function options(w: Win, env: NodeJS.ProcessEnv, more: { build?: string; timeoutMs?: number } = {}) {
  return { env, build: BUILD, host: w.host, ports: w.ports, settingKeys: SETTING_KEYS, settingsQuery: "@ext:test.talpy-den", log: (m: string) => void w.log.push(m), ...more };
}

const envWith = (runtime: string | undefined, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...more };
  if (runtime === undefined) delete env.XDG_RUNTIME_DIR;
  else env.XDG_RUNTIME_DIR = runtime;
  return env;
};

// A dashboard page open in the window (an editor tab), shown, its script ready: what it was sent is in sent. (A
// window that shows nothing and isn't focused checks every 10 s or more: dashboard.ts paceMs)
function openPage(viewHost: ViewHost) {
  viewHost.openInEditor();
  const panel = stub.recorded.panels.at(-1)!;
  panel.show(true);
  panel.receive({ type: "ready" });
  return panel;
}

const states = (sent: unknown[]) => (sent as HostMessage[]).filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state");

// The made-up home's chats as the last state a page was sent lists them (none yet: [])
function listed(sent: unknown[]): RecentChat[] {
  return states(sent).at(-1)?.state.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
}

// A live chat's state as the last state a page was sent has it
function chatState(sent: unknown[], name: string): SessionState | undefined {
  return states(sent).at(-1)?.state.status?.groups.flatMap((g) => g.sessions).find((s) => s.name === name)?.state;
}

// A session that records what it ran
function recording(): Session & { runs: SessionCall[]; disposed: boolean } {
  const s = { runs: [] as SessionCall[], disposed: false, run: async (call: SessionCall) => void s.runs.push(call), dispose: () => void (s.disposed = true) };
  return s;
}

// ---------------------------------------------------------------- when there's no usable core

test("no socket: the window runs the core itself", async (t) => {
  // no talpy-den folder (the service isn't installed): known at once, the window's own session starts as in
  // release 1, before activate returns
  const runtime = newRuntime();
  const w = vscodeWindow(t, "window-no-folder");
  const own = recording();
  let tried = 0;
  let owns = 0;
  const session = new WindowSession({ env: envWith(runtime), connect: async () => (tried++, null), inProcess: () => (owns++, own), log: (m) => void w.log.push(m) });
  t.after(() => session.dispose());
  assert.deepEqual([tried, owns], [0, 1], "started at once, nothing tried");
  await session.run({ call: "refresh" });
  assert.deepEqual(own.runs, [{ call: "refresh" }]);
  assert.deepEqual(w.log, [`${OWN}no core socket (${path.join(runtime, "talpy-den")} isn't there)`]);
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  // the folder, but no socket in it (the socket unit stopped): at once too
  const socket = socketIn(runtime);
  w.log.length = 0;
  const started = Date.now();
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  assert.ok(Date.now() - started < 500);
  assert.deepEqual(w.log, [`${OWN}no core socket (${socket} isn't there)`]);
});

test("XDG_RUNTIME_DIR unset: in-process, and no path elsewhere is tried", async (t) => {
  const w = vscodeWindow(t, "window-no-runtime");
  const tried = connectsTried(t);
  for (const runtime of [undefined, "", "relative/run"]) {
    w.log.length = 0;
    assert.equal(await connectCore(options(w, envWith(runtime))), null);
    assert.deepEqual(w.log, [`${OWN}no XDG_RUNTIME_DIR (unset, or not an absolute path)`]);
  }
  assert.deepEqual(tried, []);
});

test("a socket folder others can read: never connected", async (t) => {
  const w = vscodeWindow(t, "window-open-folder");
  const tried = connectsTried(t);
  // the talpy-den folder 0755; the runtime folder 0755 with a private talpy-den folder in it
  const open = newRuntime();
  const inOpen = await silentListener(t, socketIn(open, 0o755));
  const openParent = newRuntime(0o755);
  const inOpenParent = await silentListener(t, socketIn(openParent));
  for (const [runtime, folder] of [[open, path.join(open, "talpy-den")], [openParent, openParent]]) {
    w.log.length = 0;
    assert.equal(await connectCore(options(w, envWith(runtime))), null);
    assert.deepEqual(w.log, [`${OWN}${folder} isn't a private folder of yours (no group or other bits), so its socket is never used`]);
  }
  await sleep(100);
  assert.deepEqual([inOpen.connections.length, inOpenParent.connections.length, tried.length], [0, 0, 0]);
});

test("a stale socket (nothing listening): in-process in under 500 ms", async (t) => {
  const runtime = newRuntime();
  const socket = socketIn(runtime);
  // (a socket file bound and never listened on, as a process that died leaves one)
  const made = spawnSync("python3", ["-I", "-c", "import socket, sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])", socket]);
  assert.equal(made.status, 0, String(made.stderr));
  const w = vscodeWindow(t, "window-stale");
  const started = Date.now();
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  assert.ok(Date.now() - started < 500, `${Date.now() - started} ms`);
  assert.deepEqual(w.log, [`${OWN}nothing listens on ${socket}`]);
});

test("a core that never answers: in-process after 3 s", async (t) => {
  const runtime = newRuntime();
  const socket = socketIn(runtime);
  const silent = await silentListener(t, socket);
  const w = vscodeWindow(t, "window-silent");
  const started = Date.now();
  assert.equal(await connectCore(options(w, envWith(runtime))), null);
  const took = Date.now() - started;
  assert.ok(took >= 2900 && took < 4000, `${took} ms`);
  assert.deepEqual(w.log, [`${OWN}the core didn't answer in 3000 ms`]);
  assert.equal(silent.connections.length, 1);
  assert.ok(await until(() => silent.closed === 1, 3000), "the window hung up");
});

test("another build: refused, in-process, the reason in the log", skip, async (t) => {
  const core = await startCore(t);
  const w = vscodeWindow(t, "window-other-build");
  assert.equal(await connectCore(options(w, envWith(core.runtime), { build: "0.0.1+other", timeoutMs: 20000 })), null);
  assert.deepEqual(w.log, [`${OWN}the core refused: another build (the core's ${BUILD}, the client's 0.0.1+other)`]);
  assert.ok(BUILD !== "dev" && BUILD !== "test", `the tests are of a build of their own: ${BUILD}`);
});

test("TALPY_DEN_CORE=off: in-process without trying", async (t) => {
  const runtime = newRuntime();
  const listener = await silentListener(t, socketIn(runtime));
  const tried = connectsTried(t);
  const w = vscodeWindow(t, "window-off");
  const env = envWith(runtime, { TALPY_DEN_CORE: "off" });
  assert.equal(await connectCore(options(w, env)), null);
  const own = recording();
  let connects = 0;
  const session = new WindowSession({ env, connect: async () => (connects++, null), inProcess: () => own, log: (m) => void w.log.push(m) });
  t.after(() => session.dispose());
  await session.run({ call: "refresh" });
  assert.deepEqual([connects, tried.length, listener.connections.length], [0, 0, 0]);
  assert.deepEqual(own.runs, [{ call: "refresh" }]);
  assert.deepEqual(w.log, [`${OWN}TALPY_DEN_CORE=off`, `${OWN}TALPY_DEN_CORE=off`]);
});

// ---------------------------------------------------------------- with a core

// The extension activated as VS Code does it, in this process's environment (XDG_RUNTIME_DIR: runtime), its log's
// lines into log; deactivated and its subscriptions disposed when the test ends
function activated(t: TestContext, runtime: string, log: string[]): void {
  const saved = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  delete process.env.TALPY_DEN_CORE;
  const window = stub.window as unknown as Record<string, unknown>;
  const make = window.createOutputChannel;
  const line = (m: string) => void log.push(m);
  window.createOutputChannel = () => ({ info: line, warn: line, error: line, debug() {}, trace() {}, show() {}, appendLine() {}, dispose() {} });
  const subscriptions: { dispose(): void }[] = [];
  activate({
    subscriptions, extensionPath: path.resolve("."), extensionUri: EXT, globalState: stub.memento({ settingsCarriedOver: true }),
    extension: { packageJSON: manifest, id: "test.talpy-den" },
  } as unknown as vscode.ExtensionContext);
  window.createOutputChannel = make;
  t.after(() => {
    deactivate();
    for (const s of subscriptions) s.dispose();
    process.env.XDG_RUNTIME_DIR = saved;
  });
}

test("with the core running: connected, and the view shows its state", skip, async (t) => {
  const core = await startCore(t);
  const log: string[] = [];
  stub.env.sessionId = "window-connected";
  activated(t, core.runtime, log);
  void stub.recorded.commands.get("talpyDen.openInEditor")!();
  const page = stub.recorded.panels.at(-1)!;
  page.receive({ type: "ready" });
  assert.ok(await until(() => listed(page.sent).length === 3, 30000), `the core's session lists the made-up chats: ${log.join(" | ")}`);
  assert.ok(log.includes(`Connected to Talpy Den's core (build ${BUILD})`), log.join("\n"));
  assert.ok(!log.some((l) => l.startsWith(OWN)), log.join("\n"));
  assert.ok(core.journal.includes("Window #1 came: 1 open"), core.journal.join("\n"));
  // its commands run there
  const told = stub.recorded.messages.length;
  await stub.recorded.commands.get("talpyDen.toggleDemo")!();
  assert.ok(await until(() => stub.recorded.messages.slice(told).includes("Talpy Den shows made-up demo chats now.")));
  // deactivate closes the connection: its session in the core is gone
  deactivate();
  assert.ok(await until(() => core.journal.includes("Window #1 left: 0 open"), 10000), core.journal.join("\n"));
});

test("the core killed mid-session: the window reconnects and the view gets the state again", skip, async (t) => {
  const core = await startCore(t);
  const log: string[] = [];
  stub.env.sessionId = "window-killed";
  activated(t, core.runtime, log);
  void stub.recorded.commands.get("talpyDen.openInEditor")!();
  const page = stub.recorded.panels.at(-1)!;
  page.receive({ type: "ready" });
  assert.ok(await until(() => listed(page.sent).length === 3, 30000), log.join(" | "));
  // a chat's tab the core's session opened
  const panels = stub.recorded.panels.length;
  page.receive({ type: "open", chat: { key: listed(page.sent).find((c) => c.name === "Bench short chat")!.key } });
  assert.ok(await until(() => stub.recorded.panels.length > panels, 20000), "its chat's tab");
  const tab = stub.recorded.panels.at(-1)!;
  const sentBefore = page.sent.length;
  const first = core.kill();
  assert.ok(await until(() => tab.disposed, 10000), "the lost session's chat tab closed");
  assert.ok(await until(() => log.filter((l) => l === `Connected to Talpy Den's core (build ${BUILD})`).length === 2, 20000), log.join("\n"));
  assert.ok(log.includes("Lost Talpy Den's core (the other end closed): connecting again"), log.join("\n"));
  assert.ok(core.pid() !== undefined && core.pid() !== first, core.out.join("\n"));
  assert.ok(await until(() => listed(page.sent.slice(sentBefore)).length === 3, 30000), "the page got the whole state again");
  // and the window's commands reach the new core
  const told = stub.recorded.messages.length;
  await stub.recorded.commands.get("talpyDen.toggleDemo")!();
  assert.ok(await until(() => stub.recorded.messages.slice(told).includes("Talpy Den shows made-up demo chats now.")), "run by the new core's session");
  // (each core counts its windows from 1)
  assert.equal(core.journal.filter((l) => l === "Window #1 came: 1 open").length, 2, core.journal.join("\n"));
  assert.ok(!log.some((l) => l.startsWith(OWN)), log.join("\n"));
});

// ---------------------------------------------------------------- notifications: one window speaks

// A live chat of the made-up home's account: a process standing in for claude (sleep), and its session file as
// Claude Code writes it (busy: working; waiting: it needs you). The process ends with the test
function liveChat(t: TestContext, name: string, sessionId: string): (status: "busy" | "waiting") => void {
  const child = spawn("sleep", ["300"], { env: { PATH: process.env.PATH, HOME: environment.home }, stdio: "ignore" });
  t.after(() => void child.kill());
  const procStart = startOf(child.pid!);
  const file = path.join(environment.home, ".claude", "sessions", `${child.pid}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  t.after(() => fs.rmSync(file, { force: true }));
  const startedAt = Date.now() - 60000;
  return (status) => fs.writeFileSync(file, JSON.stringify({
    pid: child.pid, procStart, kind: "interactive", entrypoint: "cli", sessionId, cwd: environment.home, name, startedAt, statusUpdatedAt: Date.now(),
    status, ...(status === "waiting" ? { waitingFor: "permission prompt" } : {}),
  }));
}

// An in-process window of another process, as far as notifying goes: a Notifier in this process on a host of its
// own (its session id; the same cache folder as the core's windows: this process's environment), focused or not
function inProcessWindow(t: TestContext) {
  const fake = new FakeHost();
  fake.environment.sessionId = "window-in-process";
  const notifier = new Notifier(fake, { sound() {} } as never, () => undefined);
  t.after(() => notifier.dispose());
  // what it does with a chat that waits, as the dashboard hands it over
  const notify = (name: string) => notifier.handle({
    notices: [{ key: name, kind: "waiting", title: `${name} needs your input`, body: "", session: { ...demoState(Date.now()).status!.groups[0].sessions[0], state: "waiting", name, permission: null } as Chat }],
    petEvents: [], sound: "", finished: [],
  });
  const told = (name: string) => fake.recorded.messages.filter((m) => m.text.includes(name)).length;
  return { fake, notify, told };
}

// The lead's file (the notifier's: who notifies), as it is now (none: nobody leads)
function lead(): { pid: number; session: string } | undefined {
  const file = path.join(environment.cache, "vscode-notify.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
}

const toldInWindow = (name: string) => stub.recorded.messages.filter((m) => m.includes(name)).length;

// A connected window (the stub's), its page ready: the core's session for it
async function connectedWindow(t: TestContext, core: Core, sessionId: string): Promise<{ w: Win; link: CoreLink; page: ReturnType<typeof openPage> }> {
  const w = vscodeWindow(t, sessionId);
  const page = openPage(w.viewHost);
  const link = await connectCore(options(w, envWith(core.runtime), { timeoutMs: 20000 }));
  assert.ok(link, w.log.join("\n"));
  t.after(() => link.dispose());
  return { w, link, page };
}

test("an in-process window and a connected window: one notifies", skip, async (t) => {
  stub.setWindowFocused(false);
  t.after(() => stub.setWindowFocused(false));
  const core = await startCore(t);
  const own = inProcessWindow(t);
  const { page } = await connectedWindow(t, core, "window-notifies");
  // the connected window focused last: it notifies, the in-process one doesn't
  own.fake.setFocused(true);
  stub.setWindowFocused(true);
  assert.ok(await until(() => lead()?.pid === core.pid(), 10000), "the core's window leads");
  const a = liveChat(t, "Notify one", "44444444-4444-4444-8444-444444444441");
  a("busy");
  assert.ok(await until(() => chatState(page.sent, "Notify one") === "working", 30000), "seen working");
  a("waiting");
  assert.ok(await until(() => toldInWindow("Notify one") === 1, 30000), "the connected window notified");
  own.notify("Notify one");
  assert.equal(own.told("Notify one"), 0, "the in-process window didn't");
  // the in-process window focused last: it notifies, the connected one doesn't
  stub.setWindowFocused(false);
  own.fake.setFocused(false);
  own.fake.setFocused(true);
  assert.equal(lead()?.pid, process.pid);
  const b = liveChat(t, "Notify two", "44444444-4444-4444-8444-444444444442");
  b("busy");
  assert.ok(await until(() => chatState(page.sent, "Notify two") === "working", 30000), "seen working");
  b("waiting");
  assert.ok(await until(() => chatState(page.sent, "Notify two") === "waiting", 30000), "seen waiting");
  await sleep(500); // (a notification would have come before the state that shows it: Dashboard's react, then emit)
  assert.equal(toldInWindow("Notify two"), 0, "the connected window didn't");
  own.notify("Notify two");
  assert.equal(own.told("Notify two"), 1, "the in-process window did");
});

test("the core's leading window closes: the in-process window takes over", skip, async (t) => {
  stub.setWindowFocused(false);
  t.after(() => stub.setWindowFocused(false));
  const core = await startCore(t);
  const own = inProcessWindow(t);
  const { link } = await connectedWindow(t, core, "window-leaves");
  own.fake.setFocused(true);
  stub.setWindowFocused(true);
  assert.ok(await until(() => lead()?.pid === core.pid(), 10000), "the core's window leads");
  own.notify("Notify three");
  assert.equal(own.told("Notify three"), 0, "while it's there, the in-process window doesn't notify");
  link.dispose(); // (the window closed; the core goes on for its other windows)
  assert.ok(await until(() => core.journal.some((l) => /^Window #\d+ left: 0 open$/.test(l)), 10000), core.journal.join("\n"));
  assert.ok(await until(() => lead() === undefined, 5000), "its lead is freed");
  assert.ok(core.pid() !== undefined, "the core still runs");
  own.notify("Notify three");
  assert.equal(own.told("Notify three"), 1, "the in-process window notifies");
  assert.equal(lead()?.pid, process.pid);
});

// ---------------------------------------------------------------- Remote-SSH

test("a Remote-SSH window connected: the core names its host", skip, async (t) => {
  const core = await startCore(t);
  stub.env.remoteName = "ssh-remote";
  stub.setWorkspaceFolders([{ name: "app", uri: vscode.Uri.from({ scheme: "vscode-remote", authority: "ssh-remote+lab", path: "/home/me/app" }) as never }]);
  t.after(() => {
    stub.env.remoteName = undefined;
    stub.setWorkspaceFolders(undefined);
  });
  const { w } = await connectedWindow(t, core, "window-ssh");
  assert.ok(await until(() => w.window.currentHost === "lab", 20000), `the window's host: ${w.window.currentHost}`);
});

// ---------------------------------------------------------------- losing the core

// A core of the test's own at runtime's socket, speaking the protocol: it welcomes each window, then does what
// welcomed says with its end of the connection
async function fakeCore(t: TestContext, runtime: string, welcomed: (conn: Connection) => void): Promise<{ accepted: number }> {
  const socket = socketIn(runtime);
  const state = { accepted: 0 };
  const server = net.createServer((s) => {
    state.accepted++;
    const conn = new Connection(s, s);
    t.after(() => conn.close("the test is done"));
    void coreHello(conn, BUILD, 5000).then(() => {
      welcome(conn, BUILD, `session-${state.accepted}`);
      welcomed(conn);
    }, () => undefined);
  });
  await new Promise<void>((done) => server.listen(socket, done));
  t.after(() => server.close());
  return state;
}

// (the window's host is read from its folders, its workspace file and its editors: VS Code says when its editors
// change, nothing when the host they name does, so the core is told the host again then)
test("the window's editors changed: the core is told its remote host as it is now", async (t) => {
  const runtime = newRuntime();
  const told: unknown[] = [];
  await fakeCore(t, runtime, (conn) => void conn.on("window.environment", (p) => told.push(p)));
  stub.env.remoteName = "ssh-remote";
  t.after(() => {
    stub.env.remoteName = undefined;
    stub.setVisibleTextEditors([]);
  });
  const w = vscodeWindow(t, "window-editors");
  const link = await connectCore(options(w, envWith(runtime)));
  assert.ok(link, w.log.join("\n"));
  t.after(() => link.dispose());
  const file = (authority: string) => vscode.Uri.from({ scheme: "vscode-remote", authority, path: "/home/me/app/README.md" }) as never;
  stub.setVisibleTextEditors([file("ssh-remote+lab")]);
  stub.setVisibleTextEditors([file("ssh-remote+lab")]); // (the same host: nothing to tell)
  stub.setVisibleTextEditors([file("ssh-remote+gpu")]);
  assert.ok(await until(() => told.length === 2, 5000), JSON.stringify(told));
  assert.deepEqual(told, [{ remoteAuthority: "ssh-remote+lab" }, { remoteAuthority: "ssh-remote+gpu" }]);
});

test("a close for what the core couldn't send: the window's own core for good, without trying again", { timeout: 60000 }, async (t) => {
  const runtime = newRuntime();
  // (a core that can't send this window its view: too big for a frame, so it says why and closes)
  const fake = await fakeCore(t, runtime, (conn) => void conn.notify("window.show", { view: "x".repeat(MAX_FRAME) }, true));
  const w = vscodeWindow(t, "window-oversize");
  const own = recording();
  let connects = 0;
  let owns = 0;
  const session = new WindowSession({
    env: envWith(runtime),
    connect: () => (connects++, connectCore(options(w, envWith(runtime)))),
    inProcess: () => (owns++, own),
    log: (m) => void w.log.push(m),
  });
  t.after(() => session.dispose());
  assert.ok(await until(() => owns === 1, 20000), w.log.join("\n"));
  await session.run({ call: "refresh" });
  await sleep(300);
  assert.deepEqual([connects, fake.accepted, owns], [1, 1, 1], "never tried again");
  assert.deepEqual(own.runs, [{ call: "refresh" }]);
  const reason = `window.show not sent: a frame over the limit of ${MAX_FRAME} bytes`;
  assert.deepEqual(w.log.filter((l) => !l.startsWith("Talpy Den's core connection: ")), [
    `Connected to Talpy Den's core (build ${BUILD})`,
    `Lost Talpy Den's core: it closed the connection (${reason}); runs the core in this window from now on`,
  ]);
});

// A link to a core a test drops when it likes (a CoreLink as connectCore makes one)
function fakeLink(): CoreLink & { session: ReturnType<typeof recording>; drop(reason: string): void; disposed: boolean } {
  const drops = new Emitter<string>();
  const link = {
    session: recording(),
    onDidDrop: drops.event,
    disposed: false,
    drop: (reason: string) => drops.fire(reason),
    dispose: () => void (link.disposed = true),
  };
  return link;
}

test("the core lost: once more, else the window's own; lost again within a minute of the first loss, the window's own for good", async (t) => {
  const runtime = newRuntime();
  socketIn(runtime); // (the folder is there: the window tries)
  const links = [fakeLink(), fakeLink(), fakeLink(), fakeLink()];
  let connects = 0;
  let clock = 1_000_000;
  const waiting: boolean[] = [];
  const own = recording();
  const log: string[] = [];
  // (each connect answers a moment later, as the core does: the window's commands wait for it)
  let answer: () => void = () => undefined;
  const session = new WindowSession({
    env: envWith(runtime),
    connect: () => new Promise<CoreLink | null>((done) => (answer = () => done(links[connects++]))),
    inProcess: () => own,
    log: (m) => void log.push(m),
    waiting: (on) => void waiting.push(on),
    now: () => clock,
  });
  t.after(() => session.dispose());
  const ran = session.run({ call: "refresh" });
  await sleep(10);
  assert.deepEqual(links[0].session.runs, [], "no session yet: the command waits");
  answer();
  await ran;
  assert.deepEqual(links[0].session.runs, [{ call: "refresh" }]);
  // lost: connects once more; a command meanwhile waits for it
  links[0].drop("the other end closed");
  assert.equal(links[0].disposed, true);
  const meanwhile = session.run({ call: "oldChats" });
  answer();
  await meanwhile;
  assert.deepEqual(links[1].session.runs, [{ call: "oldChats" }]);
  // lost again more than a minute after the first loss: once more (the minute counts from this loss now)
  clock += LOST_AGAIN_MS + 1;
  links[1].drop("the other end closed");
  answer();
  await session.run({ call: "pickHosts" });
  assert.deepEqual(links[2].session.runs, [{ call: "pickHosts" }]);
  // lost again within a minute of that loss: the window's own, for good
  clock += LOST_AGAIN_MS - 1;
  links[2].drop("the stream failed: EPIPE");
  await session.run({ call: "findChat" });
  assert.deepEqual(own.runs, [{ call: "findChat" }]);
  assert.equal(connects, 3, "not tried again");
  assert.deepEqual(waiting, [true, false, true, false, true, false]);
  assert.deepEqual(log, [
    "Lost Talpy Den's core (the other end closed): connecting again",
    "Lost Talpy Den's core (the other end closed): connecting again",
    "Lost Talpy Den's core again within a minute (the stream failed: EPIPE): runs the core in this window from now on",
  ]);
  session.dispose();
  assert.equal(own.disposed, true, "dispose ends the window's own session");
  assert.equal(links[3].disposed, false);
});

test("a reconnect that finds no core: the window's own; dispose closes the link to the core", async (t) => {
  const runtime = newRuntime();
  socketIn(runtime);
  const [first, second] = [fakeLink(), fakeLink()];
  const own = recording();
  let connects = 0;
  const session = new WindowSession({
    env: envWith(runtime), connect: async () => (connects++ === 0 ? first : null), inProcess: () => own, log: () => undefined,
  });
  t.after(() => session.dispose());
  await session.run({ call: "refresh" });
  first.drop("the other end closed");
  await session.run({ call: "oldChats" });
  assert.deepEqual([first.session.runs, own.runs, connects], [[{ call: "refresh" }], [{ call: "oldChats" }], 2]);
  // (a window that closes while connected: its link closed, nothing run after)
  const connected = new WindowSession({ env: envWith(runtime), connect: async () => second, inProcess: () => own, log: () => undefined });
  await connected.run({ call: "refresh" });
  connected.dispose();
  await connected.run({ call: "oldChats" });
  assert.deepEqual([second.disposed, second.session.runs], [true, [{ call: "refresh" }]]);
});
