// Joining Talpy Den's core (src/client/coreClient.ts) as any kind of client: connectCore says which kind the window is
// in its hello, and keepSession keeps the window's session whatever happens (the core's when it can, else one run in
// the window's process), release 2's policy, VS Code's and the app's alike. A window here is a FakeHost and fake ports;
// VS Code's own window over the same code is vscode/test/coreClient.test.ts's.
//
// - The core is the real one where one is needed: out/test/talpy-den-core.js under support/activate.py (a stand-in for
//   systemd's socket activation) on a runtime folder (0700) of the test's own, in the test environment
//   (support/modes.ts: a made-up home with three made-up chats, its own XDG folders, a claude that fails first on
//   PATH), with a gdbus of the test's own first on PATH too (the screen is never locked).
// - The owner's core is never reached: each window's environment names a runtime folder of the test's own. A core is
//   killed by its pid only, and so is an activate.py.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { connectCore, keepSession } from "../src/client/coreClient";
import { Connection } from "../src/protocol/connection";
import { type ClientKind, coreHello, welcome } from "../src/protocol/hello";
import { BUILD } from "../src/protocol/version";
import type { SessionCall, SessionEnd, StartedSession } from "../src/session";
import type { HostMessage, RecentChat } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { type FakePorts, fakePorts } from "./support/fakePorts";
import { declaredKeys, testEnvironment, until } from "./support/modes";
import { repoPath } from "./support/repo";

const skip = {
  skip: (process.platform !== "linux" && "the core service is Linux's")
    || (spawnSync("python3", ["-I", "-c", "pass"]).status !== 0 && "no python3"),
};

const CORE = path.join(__dirname, "talpy-den-core.js");
const ACTIVATE = repoPath("core", "test", "support", "activate.py");
const CONNECTED = `Connected to Talpy Den's core (build ${BUILD})`;

// The test environment, and the stub gdbus first on PATH (for the test's windows and the cores alike): GetActive
// answers not locked; its monitor prints gdbus's first line, then waits for its parent (the core) to end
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
process.env.PATH = [stubs, process.env.PATH ?? ""].join(path.delimiter);
delete process.env.TALPY_DEN_CORE; // (each window's environment says what it wants)

// A runtime folder of a test's own (0700, as a real one is), with no core in it yet
let runtimes = 0;
function newRuntime(): string {
  const runtime = path.join(environment.root, `run-${++runtimes}`);
  fs.mkdirSync(runtime, { mode: 0o700 });
  return runtime;
}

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
  out: string[]; // what activate.py said: listening, started <pid>, exited <code>
  journal: string[]; // what the cores wrote (their stderr), a line each
  pid(): number | undefined; // the core running now
  kill(): number; // the core running now killed (SIGKILL, by its pid), its pid
}

// The real core under activate.py on runtime's socket (listening once this resolves), with a short idle grace.
// Stopped when the test is done (SIGTERM, which ends its core; SIGKILL 10 s on), and the helpers of its cores waited
// for (none then writes into the test environment once it's removed), by pid
async function startCore(t: TestContext, runtime: string): Promise<Core> {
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
  return { out, journal, pid, kill };
}

// ---------------------------------------------------------------- a window

interface Win { fake: FakeHost; fakes: FakePorts; log: string[] }

let windows = 0;
function newWindow(client: ClientKind): Win {
  const fake = new FakeHost({ client });
  fake.environment.sessionId = `window-${++windows}`;
  return { fake, fakes: fakePorts(), log: [] };
}

// connectCore's options for the window w, its environment naming runtime (and with what's given)
function options(w: Win, runtime: string, more: { timeoutMs?: number } = {}) {
  return {
    env: { ...process.env, XDG_RUNTIME_DIR: runtime }, build: BUILD, client: w.fake.environment.client, host: w.fake, ports: w.fakes,
    settingKeys: declaredKeys(), settingsQuery: "@ext:test.talpy-den", log: (m: string) => void w.log.push(m), timeoutMs: 20000, ...more,
  };
}

// The window's own session as keepSession is given it: what it ran, and how it ended (none yet: undefined)
function recording(): StartedSession & { runs: SessionCall[]; ended: SessionEnd | undefined } {
  const s = {
    runs: [] as SessionCall[], ended: undefined as SessionEnd | undefined,
    run: async (call: SessionCall) => void s.runs.push(call),
    dispose: async (end: SessionEnd = "window closed") => void (s.ended ??= end),
  };
  return s;
}

const states = (posts: HostMessage[]) => posts.filter((m): m is Extract<HostMessage, { type: "state" }> => m.type === "state");

// The made-up home's chats as the last state a page was sent lists them (none yet: [])
function listed(posts: HostMessage[]): RecentChat[] {
  return states(posts).at(-1)?.state.status?.groups.flatMap((g) => g.recent ?? []) ?? [];
}

// Where a session took a ready page in what the page was sent, from index from on: all a ready page gets (the state,
// how it shows, the games' bests); -1 if none did
function sendAllAt(posts: HostMessage[], from: number): number {
  const kinds = posts.map((m) => m.type);
  for (let i = kinds.length - 4; i >= from; i--) if (kinds.slice(i, i + 4).join(" ") === "state visible gameBest gameBest") return i;
  return -1;
}

// ---------------------------------------------------------------- the tests

test("connectCore says its client kind in the hello", async (t) => {
  const runtime = newRuntime();
  const folder = path.join(runtime, "talpy-den");
  fs.mkdirSync(folder, { mode: 0o700 });
  // (a core's end of the test's own: it notes the hello's client and welcomes the window)
  const clients: string[] = [];
  const server = net.createServer((s) => {
    const conn = new Connection(s, s);
    t.after(() => conn.close("the test is done"));
    void coreHello(conn, BUILD, 5000).then((hello) => {
      clients.push(hello.client);
      welcome(conn, BUILD, "session-1");
    }, () => undefined);
  });
  await new Promise<void>((done) => server.listen(path.join(folder, "core.sock"), done));
  t.after(() => server.close());
  const w = newWindow("app");
  const link = await connectCore(options(w, runtime));
  assert.ok(link, w.log.join("\n"));
  t.after(() => link.dispose());
  assert.deepEqual(clients, ["app"]);
  assert.ok(w.log.includes(CONNECTED), w.log.join("\n"));
});

test("keepSession: in-process when no core, connected when one comes back on a drop", skip, async (t) => {
  // no core: the window's own at once, nothing tried
  const none = newWindow("app");
  let owns = 0;
  const own = recording();
  const alone = keepSession({ ...options(none, newRuntime()), inProcess: () => (owns++, own) });
  t.after(() => alone.dispose());
  assert.deepEqual([owns, alone.connected], [1, false], "started at once");
  await alone.run({ call: "refresh" });
  assert.equal(own.runs.length, 1);
  // a core: connected; it goes, the window connects again to the core that comes back (activate.py starts it 1 s on)
  const runtime = newRuntime();
  const core = await startCore(t, runtime);
  const w = newWindow("app");
  const told: boolean[] = [];
  const mine = recording();
  owns = 0;
  const kept = keepSession({ ...options(w, runtime), inProcess: () => (owns++, mine) });
  t.after(() => kept.dispose());
  kept.onDidChange(() => void told.push(kept.connected));
  await kept.run({ call: "toggleDemo" });
  assert.ok(kept.connected, w.log.join("\n"));
  assert.ok(await until(() => w.fake.recorded.messages.some((m) => m.text === "Talpy Den shows made-up demo chats now."), 20000), "run by the core's session");
  const first = core.kill();
  assert.ok(await until(() => w.log.filter((l) => l === CONNECTED).length === 2, 30000), w.log.join("\n"));
  assert.ok(w.log.some((l) => l.startsWith("Lost Talpy Den's core (") && l.endsWith("): connecting again")), w.log.join("\n"));
  assert.ok(core.pid() !== undefined && core.pid() !== first, "a new core");
  const shown = w.fake.recorded.messages.length;
  await kept.run({ call: "toggleDemo" });
  assert.ok(await until(() => w.fake.recorded.messages.slice(shown).some((m) => m.text.startsWith("Talpy Den shows")), 20000), "run by the new core's session");
  // gone again within a minute: the window's own for good
  core.kill();
  assert.ok(await until(() => owns === 1, 20000), w.log.join("\n"));
  await kept.run({ call: "refresh" });
  assert.deepEqual([kept.connected, mine.runs.length, w.log.filter((l) => l === CONNECTED).length], [false, 1, 2]);
  assert.ok(w.log.some((l) => l.startsWith("Lost Talpy Den's core again within a minute (")), w.log.join("\n"));
  assert.deepEqual(told, [true, false, true, false]);
});

test("keepSession: afterMiss true tries once more; retry connects a session that was in-process", skip, async (t) => {
  // a miss, and afterMiss starts the core (the app: its socket unit) and says try again: connected, never in-process
  const runtime = newRuntime();
  const w = newWindow("app");
  let asked = 0;
  let owns = 0;
  const kept = keepSession({
    ...options(w, runtime), inProcess: () => (owns++, recording()),
    afterMiss: async () => (asked++, await startCore(t, runtime), true),
  });
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.deepEqual([kept.connected, asked, owns], [true, 1, 0], w.log.join("\n"));
  assert.ok(w.log.includes(CONNECTED), w.log.join("\n"));
  // still a miss on the try after it: the window's own, afterMiss not asked again
  const missed = newWindow("app");
  let missedAsked = 0;
  const own = recording();
  const alone = keepSession({ ...options(missed, newRuntime()), inProcess: () => own, afterMiss: async () => (missedAsked++, true) });
  t.after(() => alone.dispose());
  await alone.run({ call: "refresh" });
  assert.deepEqual([alone.connected, missedAsked, own.runs.length], [false, 1, 1]);
  // in-process with a page open, then the core comes: retry ends the window's own session as cut off (what its chats'
  // tabs held a moment goes at once), connects, and the core's session adopts the page and sends it the whole state
  const later = newRuntime();
  const p = newWindow("app");
  const page = p.fakes.pages.open({ ready: true });
  const waiting: boolean[] = [];
  const mine = recording();
  const told: boolean[] = [];
  const retried = keepSession({ ...options(p, later), inProcess: () => mine, waiting: (on) => void waiting.push(on) });
  t.after(() => retried.dispose());
  retried.onDidChange(() => void told.push(retried.connected));
  await retried.run({ call: "refresh" });
  assert.deepEqual([retried.connected, mine.runs.length, mine.ended], [false, 1, undefined]);
  await startCore(t, later);
  const before = page.posts.length;
  await retried.retry();
  assert.deepEqual([retried.connected, mine.ended, told], [true, "cut off", [true]], p.log.join("\n"));
  assert.deepEqual(waiting, [true, false]);
  assert.ok(await until(() => {
    const taken = sendAllAt(page.posts, before);
    return taken >= 0 && listed(page.posts.slice(taken)).length === 3;
  }, 30000), "the page got the whole state from the core's session");
  await retried.run({ call: "refresh" });
  assert.equal(mine.runs.length, 1, "run by the core's session now");
  await retried.retry(); // (connected: nothing to retry)
  assert.equal(p.log.filter((l) => l === CONNECTED).length, 1);
});
