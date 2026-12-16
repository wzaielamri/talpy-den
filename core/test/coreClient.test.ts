// Joining Talpy Den's core (src/client/coreClient.ts) as any kind of client: connectCore says which kind the window is
// in its hello, and keepSession keeps the window's session whatever happens (the core's when it can, else one run in
// the window's process), VS Code's and the app's alike. A window here is a FakeHost and fake ports;
// VS Code's own window over the same code is vscode/test/coreClient.test.ts's.
//
// - The core is the real one where one is needed (support/coreProcess.ts): out/test/talpy-den-core.js under
//   support/activate.py (a stand-in for systemd's socket activation) on a runtime folder (0700) of the test's own, in
//   the test environment (a made-up home with three made-up chats, its own XDG folders, no session bus, a claude that
//   fails first on PATH), with a gdbus of the tests' own first on PATH too (the screen is never locked).
// - The real core is never reached: each window's environment names a runtime folder of the test's own. A core is
//   killed by its pid only, and so is an activate.py.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { type CoreLink, connectCore, keepSession, type LinkDrop } from "../src/client/coreClient";
import { Emitter } from "../src/events";
import { Connection } from "../src/protocol/connection";
import { type ClientKind, coreHello, welcome } from "../src/protocol/hello";
import { BUILD } from "../src/protocol/version";
import type { AgentsBusy, SessionCall, SessionEnd, StartedSession } from "../src/session";
import type { HostMessage, RecentChat } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { coreEnv, coreTestEnvironment, newRuntime, skip, startCore } from "./support/coreProcess";
import { type FakePorts, fakePorts } from "./support/fakePorts";
import { declaredKeys, sleep, until } from "./support/modes";

const CONNECTED = `Connected to Talpy Den's core (build ${BUILD})`;
const OWN = "Runs Talpy Den's core in this window: ";

coreTestEnvironment();
delete process.env.TALPY_DEN_CORE; // (each window's environment says what it wants)

// The real core under activate.py on runtime's socket (listening once this resolves), with a short idle grace;
// stopped when the test is done (support/coreProcess.ts)
const realCore = (t: TestContext, runtime: string) => startCore(t, { runtime, env: coreEnv(runtime, { TALPY_DEN_CORE_IDLE_GRACE_MS: "300" }) });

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

// The window's own session as keepSession is given it: what it ran, and how it ended (none yet: undefined); busy: what
// it says of the agents' chats at work
function recording(): StartedSession & { runs: SessionCall[]; ended: SessionEnd | undefined; busy: AgentsBusy } {
  const s = {
    runs: [] as SessionCall[], ended: undefined as SessionEnd | undefined, busy: { working: 0, waiting: 0 },
    run: async (call: SessionCall) => void s.runs.push(call),
    agentsBusy: async () => s.busy,
    dispose: async (end: SessionEnd = "window closed") => void (s.ended ??= end),
  };
  return s;
}

// A link to a core a test drops when it likes (a CoreLink as connectCore makes one), for keepSession's connect
function fakeLink(): CoreLink & { drop(reason: string): void } {
  const drops = new Emitter<LinkDrop>();
  return { session: recording(), onDidDrop: drops.event, drop: (reason: string) => drops.fire({ reason, said: false }), dispose: () => undefined };
}

// A runtime folder with the core's folder in it (private): keepSession tries it
function withFolder(): string {
  const runtime = newRuntime();
  fs.mkdirSync(path.join(runtime, "talpy-den"), { mode: 0o700 });
  return runtime;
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
  own.busy = { working: 1, waiting: 2 };
  assert.deepEqual(await alone.agentsBusy(), { working: 1, waiting: 2 }, "the agents' chats at work: its session's");
  // a core: connected; it goes, the window connects again to the core that comes back (activate.py starts it 1 s on)
  const runtime = newRuntime();
  const core = await realCore(t, runtime);
  const w = newWindow("app");
  const told: boolean[] = [];
  const mine = recording();
  owns = 0;
  const kept = keepSession({ ...options(w, runtime), inProcess: () => (owns++, mine) });
  t.after(() => kept.dispose());
  kept.onDidChange(() => void told.push(kept.connected));
  await kept.run({ call: "toggleDemo" });
  assert.ok(kept.connected, w.log.join("\n"));
  assert.deepEqual(await kept.agentsBusy(), { working: 0, waiting: 0 }, "the core's session's: no agent used");
  assert.ok(await until(() => w.fake.recorded.messages.some((m) => m.text === "Talpy Den shows made-up demo chats now."), 20000), "run by the core's session");
  const first = core.kill("SIGKILL");
  assert.ok(await until(() => w.log.filter((l) => l === CONNECTED).length === 2, 30000), w.log.join("\n"));
  assert.ok(w.log.some((l) => l.startsWith("Lost Talpy Den's core (") && l.endsWith("): connecting again")), w.log.join("\n"));
  assert.ok(core.core() !== undefined && core.core() !== first, "a new core");
  const shown = w.fake.recorded.messages.length;
  await kept.run({ call: "toggleDemo" });
  assert.ok(await until(() => w.fake.recorded.messages.slice(shown).some((m) => m.text.startsWith("Talpy Den shows")), 20000), "run by the new core's session");
  // gone again within a minute: the window's own for good
  core.kill("SIGKILL");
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
    afterMiss: async () => (asked++, await realCore(t, runtime), true),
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
  await realCore(t, later);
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

// With afterMiss (the app's), the log says what happens as it happens: connecting first; a miss afterMiss turns into
// another try says why it missed, and then how that try went; "runs the core in this window" only once it does
test("keepSession with afterMiss: the log says it connects first, and that it runs the core in the window only when it does", skip, async (t) => {
  const runtime = newRuntime();
  const w = newWindow("app");
  const missed = keepSession({ ...options(w, runtime), inProcess: () => recording(), afterMiss: async () => false });
  t.after(() => missed.dispose());
  await missed.run({ call: "refresh" });
  assert.deepEqual(w.log, ["Connecting to Talpy Den's core", `${OWN}no core socket (${path.join(runtime, "talpy-den")} isn't there)`]);
  // afterMiss starts the core and says try again: connected, never "runs … in this window"
  const later = newRuntime();
  const joined = newWindow("app");
  const kept = keepSession({
    ...options(joined, later), inProcess: () => recording(), afterMiss: async () => (await realCore(t, later), true),
  });
  t.after(() => kept.dispose());
  await kept.run({ call: "refresh" });
  assert.deepEqual(joined.log, [
    "Connecting to Talpy Den's core",
    `Couldn't join Talpy Den's core (no core socket (${path.join(later, "talpy-den")} isn't there)): trying once more`,
    CONNECTED,
  ]);
  // VS Code's window (no afterMiss) says what it always said: one line
  const code = newWindow("vscode");
  const alone = keepSession({ ...options(code, newRuntime()), inProcess: () => recording() });
  t.after(() => alone.dispose());
  await alone.run({ call: "refresh" });
  assert.equal(code.log.length, 1);
  assert.match(code.log[0], /^Runs Talpy Den's core in this window: no core socket \(/);
});

// afterMiss is told why the try missed, and, when a core answered and refused the window, its reason: the app restarts
// its core only for that (a core of another build), never for a socket that isn't there
test("keepSession: afterMiss is told why the try missed, and a core's refusal when one answered and refused", skip, async (t) => {
  const told: unknown[] = [];
  const afterMiss = async (miss: unknown) => (told.push(miss), false);
  const none = newRuntime();
  const missed = keepSession({ ...options(newWindow("app"), none), inProcess: () => recording(), afterMiss });
  t.after(() => missed.dispose());
  await missed.run({ call: "refresh" });
  assert.deepEqual(told, [{ why: `no core socket (${path.join(none, "talpy-den")} isn't there)` }]);
  const other = newRuntime();
  await realCore(t, other);
  const refused = keepSession({ ...options(newWindow("app"), other), build: "another build", inProcess: () => recording(), afterMiss });
  t.after(() => refused.dispose());
  await refused.run({ call: "refresh" });
  const reason = `another build (the core's ${BUILD}, the client's another build)`;
  assert.deepEqual(told[1], { why: `the core refused: ${reason}`, refused: reason });
});

// afterMiss isn't asked where starting the core's unit can't help: no XDG_RUNTIME_DIR, or a runtime folder (or its
// talpy-den folder) that isn't private, which no core and no window ever uses
test("keepSession: afterMiss isn't asked with no XDG_RUNTIME_DIR, nor where the core's folder isn't private", async () => {
  let asked = 0;
  const afterMiss = async () => (asked++, true);
  const unset = newWindow("app");
  const env = { ...process.env };
  delete env.XDG_RUNTIME_DIR;
  const none = keepSession({ ...options(unset, newRuntime()), env, inProcess: () => recording(), afterMiss });
  await none.run({ call: "refresh" });
  none.dispose();
  assert.deepEqual([asked, unset.log], [0, [`${OWN}no XDG_RUNTIME_DIR (unset, or not an absolute path)`]]);
  for (const [runtimeMode, folderMode] of [[0o755, undefined], [0o755, 0o700], [0o700, 0o755]] as const) {
    const runtime = newRuntime(runtimeMode);
    if (folderMode !== undefined) {
      fs.mkdirSync(path.join(runtime, "talpy-den"));
      fs.chmodSync(path.join(runtime, "talpy-den"), folderMode);
    }
    const w = newWindow("app");
    const open = keepSession({ ...options(w, runtime), inProcess: () => recording(), afterMiss });
    await open.run({ call: "refresh" });
    open.dispose();
    assert.equal(asked, 0, `runtime ${runtimeMode.toString(8)}, its talpy-den folder ${folderMode?.toString(8) ?? "not there"}`);
    assert.equal(w.log.length, 1, w.log.join("\n"));
    assert.ok(w.log[0].startsWith(OWN), w.log[0]);
  }
});

// TALPY_DEN_CORE=off: no core, without trying. retry() then has nothing to try (the window's own goes on as it is), and
// afterMiss is never asked: neither at the start nor on a drop's miss (the environment is read at each try, as VS
// Code's is process.env)
test("keepSession: under TALPY_DEN_CORE=off, retry leaves the window's own as it is and afterMiss is never asked", async () => {
  const runtime = withFolder(); // (a folder it would try, were it not off)
  const w = newWindow("app");
  let asked = 0;
  let owns = 0;
  const own = recording();
  const kept = keepSession({
    ...options(w, runtime), env: { ...process.env, XDG_RUNTIME_DIR: runtime, TALPY_DEN_CORE: "off" },
    inProcess: () => (owns++, own), afterMiss: async () => (asked++, true),
  });
  await kept.run({ call: "refresh" });
  await kept.retry();
  await kept.run({ call: "oldChats" });
  assert.deepEqual([owns, asked, own.ended, own.runs.length, kept.connected], [1, 0, undefined, 2, false]);
  assert.deepEqual(w.log, [`${OWN}TALPY_DEN_CORE=off`]);
  kept.dispose();
  // turned off while connected: the drop's reconnect misses, and afterMiss isn't asked
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_RUNTIME_DIR: runtime };
  const link = fakeLink();
  let connects = 0;
  const later = keepSession({
    ...options(newWindow("app"), runtime), env, connect: async () => (connects++ === 0 ? link : null),
    inProcess: () => recording(), afterMiss: async () => (asked++, true),
  });
  await later.run({ call: "refresh" });
  env.TALPY_DEN_CORE = "off";
  link.drop("the other end closed");
  await later.run({ call: "refresh" });
  assert.deepEqual([connects, asked, later.connected], [2, 0, false]);
  later.dispose();
});

test("keepSession: a second retry at once is done when the first's session is there", async () => {
  const w = newWindow("app");
  const link = fakeLink();
  let connects = 0;
  let answer = () => undefined as void;
  const kept = keepSession({
    ...options(w, withFolder()), inProcess: () => recording(),
    // (none at the start: the window's own; the retry's answered when the test says)
    connect: () => (connects++ === 0 ? Promise.resolve(null) : new Promise<CoreLink | null>((done) => (answer = () => done(link)))),
  });
  await kept.run({ call: "refresh" });
  const done: string[] = [];
  const first = kept.retry().then(() => void done.push("first"));
  const second = kept.retry().then(() => void done.push("second"));
  await sleep(50);
  assert.deepEqual(done, [], "neither is done before there's a session");
  answer();
  await Promise.all([first, second]);
  assert.deepEqual([done.length, kept.connected, connects], [2, true, 2]);
  kept.dispose();
});

// The minute a second loss is counted in (in-process for good) starts again with a retry that joins: the user asked
// for a new start
test("keepSession: a retry that joins is a new start, and the next drop gets its reconnect", async () => {
  const w = newWindow("app");
  const [first, retried, again] = [fakeLink(), fakeLink(), fakeLink()];
  const answers = [first, null, retried, again]; // (the start, the reconnect after the first drop, the retry, the reconnect)
  let connects = 0;
  let owns = 0;
  let clock = 1_000_000;
  const kept = keepSession({
    ...options(w, withFolder()), connect: async () => answers[connects++] ?? null, inProcess: () => (owns++, recording()), now: () => clock,
  });
  await kept.run({ call: "refresh" });
  first.drop("the other end closed"); // (the first loss: once more, which misses: the window's own)
  await kept.run({ call: "refresh" });
  assert.deepEqual([kept.connected, owns], [false, 1]);
  clock += 1000;
  await kept.retry();
  assert.equal(kept.connected, true);
  clock += 1000; // (within a minute of the first loss)
  retried.drop("the other end closed");
  await kept.run({ call: "refresh" });
  assert.deepEqual([kept.connected, connects, owns], [true, 4, 1]);
  assert.equal(w.log.filter((l) => l === "Lost Talpy Den's core (the other end closed): connecting again").length, 2);
  kept.dispose();
});
