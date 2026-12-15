// The core service in this process (core/src/service/core.ts CoreService), its windows over a real Unix socket in a
// private folder of the test's own, its backend a folder of Python stubs (a status that lists one chat, a pane.py
// that notes what it was asked): what happens to a reply a chat's tab held a moment (sent while Claude works, to be
// taken back) when its window's session ends. Its window closing takes it along, as a window's own session did;
// the core cutting the session off while the window lives (an event it can't send, its stop) sends it at once,
// through the backend, and a stop waits for that a bounded time. A chat that may run in the window's own terminal
// isn't sent to then: one line in the journal says so, never what the reply said. (The process itself, under
// socket activation: service.test.ts.)

import assert from "node:assert/strict";
import { once } from "node:events";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { Emitter } from "../src/events";
import { CLOSING, Connection } from "../src/protocol/connection";
import { MAX_FRAME } from "../src/protocol/frames";
import { clientHello } from "../src/protocol/hello";
import { BUILD } from "../src/protocol/version";
import { hear } from "../src/remote/methods";
import { RemoteSession } from "../src/remote/remoteSession";
import { serveHost } from "../src/remote/serveHost";
import { servePorts } from "../src/remote/servePorts";
import { acpId } from "../src/agents";
import { HERE } from "../src/agents/acp/machine";
import { CoreService, HELD_WAIT_MS, stopService } from "../src/service/core";
import { demoState } from "../src/shared/demo";
import { HOLD_MS } from "../src/shared/pane";
import { FakeHost } from "./fakeHost";
import { type FakePorts, fakePorts, type FakeSurface } from "./support/fakePorts";
import { declaredKeys, sleep, testEnvironment, until } from "./support/modes";

const environment = testEnvironment();
const SECRET = "the reply held a moment, word for word";

// A core of the test's own: its socket in a private folder, its backend the stubs (chat: the row the status
// lists; pane.py notes each call, a line of JSON each, and answers --send "sent in the background", or hangs a
// while once told to), its journal kept. Stopped (and its server closed) when the test is done
async function coreOf(t: TestContext, chat: Record<string, unknown>, idleGraceMs?: number) {
  const dir = fs.mkdtempSync(path.join(environment.root, "core-service-"));
  const run = path.join(dir, "run");
  fs.mkdirSync(path.join(run, "talpy-den"), { recursive: true, mode: 0o700 });
  fs.chmodSync(run, 0o700);
  const code = path.join(dir, "code");
  fs.mkdirSync(code);
  const status = structuredClone(demoState(Date.now()).status!);
  const row = { ...status.groups[0].sessions[0], ...chat };
  status.groups = [{ ...status.groups[0], sessions: [row as never], recent: [], starred: [] } as never];
  status.queue = [];
  fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify(status));
  const at = (name: string) => JSON.stringify(path.join(dir, name));
  // (big: the next status carries an error past what a frame may hold, so the state the window shows can't be sent)
  fs.writeFileSync(path.join(code, "talpy_den.py"), [
    "import json, os, sys",
    `status = json.load(open(${at("status.json")}))`,
    `if os.path.exists(${at("big")}):`,
    `    status["errors"] = ["x" * ${MAX_FRAME + 1}]`,
    'sys.stdout.write("\\n@@talpy-den@@" + json.dumps(status) + "\\n")',
  ].join("\n") + "\n");
  // (its command line, then your words from its stdin: never in the command line)
  fs.writeFileSync(path.join(code, "pane.py"), [
    "import json, os, sys, time",
    "texts = json.loads(sys.stdin.read()) if '--stdin-texts' in sys.argv else {}",
    `with open(${at("pane.log")}, "a") as f:`,
    "    f.write(json.dumps([sys.argv[1:], texts]) + '\\n')",
    'if "--send" in sys.argv:',
    `    if os.path.exists(${at("hang")}):`,
    "        time.sleep(20)",
    '    print(json.dumps({"ok": True, "how": "background", "message": "Sent (on in the background)"}))',
    "else:",
    '    print(json.dumps({"ok": True, "items": [], "more": False}))',
  ].join("\n") + "\n");
  const journal: string[] = [];
  const locked = new Emitter<boolean>();
  const core = new CoreService({ codeDir: code, build: BUILD, log: (m) => void journal.push(m), lock: { locked: false, onDidChange: locked.event }, idleGraceMs });
  const socket = path.join(run, "talpy-den", "core.sock");
  const server = net.createServer((s) => core.accept(s));
  server.listen(socket);
  await once(server, "listening");
  t.after(async () => {
    await stopService(server, core, () => undefined, 0);
    for (const pid of panePids(code)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // (gone)
      }
    }
  });
  const sends = () => (fs.existsSync(path.join(dir, "pane.log")) ? fs.readFileSync(path.join(dir, "pane.log"), "utf8").split("\n").filter(Boolean) : [])
    .map((l) => JSON.parse(l) as [string[], Record<string, string>]).filter(([argv]) => argv.includes("--send"));
  return { dir, core, server, socket, journal, row, sends, flag: (name: string) => fs.writeFileSync(path.join(dir, name), "") };
}

// The pane.py stubs of code still running (by pid: the core's own children, this process's)
function panePids(code: string): number[] {
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).flatMap((p) => {
    try {
      return fs.readFileSync(`/proc/${p}/cmdline`, "utf8").includes(path.join(code, "pane.py")) ? [Number(p)] : [];
    } catch {
      return [];
    }
  });
}

// A window connected to the core at socket as VS Code's connects (serveHost and servePorts first, the hello from
// their snapshots, start() on the welcome), its dashboard page open and ready; closing: why the core said it closed
async function windowOn(socket: string) {
  const fake = new FakeHost();
  const fakes: FakePorts = fakePorts();
  fakes.pages.open({ ready: true });
  const s = net.connect({ path: socket });
  await once(s, "connect");
  const conn = new Connection(s, s);
  const host = serveHost(conn, fake, declaredKeys());
  const ports = servePorts(conn, fakes, fake);
  let closing: string | undefined;
  hear(conn, CLOSING, ({ reason }) => void (closing = reason));
  await clientHello(conn, { client: "vscode", settingsQuery: "@ext:test.talpy-den", window: { ...host.snapshot(), ...ports.snapshot() } }, BUILD, 20000);
  host.start();
  ports.start();
  const session = new RemoteSession(conn);
  return {
    fake, fakes, conn, session, socket: s, closing: () => closing,
    close() {
      session.dispose();
      ports.dispose();
      host.dispose();
      conn.close("the window closed");
    },
  };
}

// The window's tab of the status's chat, its page ready, holding SECRET a moment (as the tab does with a reply sent
// while Claude works)
async function held(w: Awaited<ReturnType<typeof windowOn>>, key: string): Promise<FakeSurface> {
  const page = w.fakes.pages.pages[0];
  assert.ok(await until(() => page.of("state").some((m) => (m.state.status?.groups ?? []).length > 0), 20000), "the status came");
  page.say({ type: "openPane", chat: { host: "", key } });
  assert.ok(await until(() => w.fakes.chats.opened.length > 0), "its tab opened");
  const surface = w.fakes.chats.opened[0];
  surface.say({ type: "ready" });
  surface.say({ type: "hold", id: 1, text: SECRET, how: "auto" });
  await w.session.run({ call: "chatKey", key: "noop" }); // (a round trip: the hold is there)
  return surface;
}

const noSecret = (journal: string[]) => assert.ok(!journal.join("\n").includes(SECRET), `the journal has the reply:\n${journal.join("\n")}`);

test("a held reply, then an event the core can't send closes the connection: the reply goes at once", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  const t0 = Date.now();
  c.flag("big");
  await w.session.run({ call: "refresh" });
  assert.ok(await until(() => w.conn.closed, 30000), "the core closed the connection");
  assert.match(w.closing() ?? "", /^[\w.]+ not sent: a frame over the limit/, "and said why");
  assert.ok(await until(() => c.sends().length === 1, 10000), "the reply reached the backend");
  assert.ok(Date.now() - t0 < HOLD_MS, "at once, not when its moment was up");
  const [argv, texts] = c.sends()[0];
  assert.equal(texts["--text"], SECRET, "on its stdin");
  assert.ok(!argv.join("\n").includes(SECRET), "never in its command line, which every user can read");
  assert.equal(argv[argv.indexOf("--how") + 1], "auto");
  noSecret(c.journal);
});

test("a held reply, then the core stops: the reply goes before the stop is done, within its bound", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  const t0 = Date.now();
  await stopService(c.server, c.core, (m) => void c.journal.push(m));
  assert.equal(c.sends().length, 1, "sent before the stop was done");
  assert.ok(Date.now() - t0 < HELD_WAIT_MS + 500, `within the bound (${Date.now() - t0} ms)`);
  assert.ok(await until(() => w.conn.closed), "the window's connection closed");
  noSecret(c.journal);
});

test("a held reply whose sending hangs: the stop is done after its bound all the same", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  c.flag("hang");
  const t0 = Date.now();
  await stopService(c.server, c.core, (m) => void c.journal.push(m));
  const took = Date.now() - t0;
  assert.ok(took >= HELD_WAIT_MS - 100 && took < HELD_WAIT_MS + 1000, `the bound (${took} ms)`);
  assert.equal(c.sends().length, 1, "it was on its way");
  w.close();
});

test("a held reply, then its window closes: it goes with the window", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  w.close();
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  await sleep(HOLD_MS + 1000);
  assert.deepEqual(c.sends(), [], "never sent");
});

test("a held reply to a chat that may run in the window's terminal, cut off: not sent, and the journal says so", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: 4242, kind: "interactive", entrypoint: "cli", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  await stopService(c.server, c.core, (m) => void c.journal.push(m));
  assert.deepEqual(c.sends(), [], "not sent");
  assert.ok(c.journal.some((l) => /^Window #1: A held reply couldn't be sent: its window's terminal is gone$/.test(l)), c.journal.join("\n"));
  noSecret(c.journal);
});

test("a held reply, then its window closes saying why (it lives on): the reply goes at once", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  // (as the window's Connection does on bytes from the core that aren't frames)
  w.conn.notify(CLOSING, { reason: "a line that isn't a JSON object" });
  w.close();
  assert.ok(await until(() => c.sends().length === 1, 10000), "the reply reached the backend");
  noSecret(c.journal);
});

// A rejection nothing waited for: one of a window's requests (Connection's own errors carry their connection) is
// counted for that window and said once as it leaves; any other is the process's own, said at once in neutral words
test("a window's failed request nothing waited for is counted for it; any other isn't", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  const conn = [...(c.core as unknown as { windows: Set<Connection> }).windows][0];
  const failure = conn.request("no.such.method").catch((err: unknown) => err);
  const err = await failure;
  assert.equal(c.core.unhandled(err), true, "the window's");
  assert.equal(c.core.unhandled(new Error("someone else's")), false);
  assert.equal(c.core.unhandled("thrown"), false);
  w.close();
  assert.ok(await until(() => c.journal.includes("Window #1: 1 request to it failed with nothing waiting for the answer")), c.journal.join("\n"));
});

// A window whose process ends with bytes the core sent still unread: Linux resets the connection, and the core reads
// ECONNRESET (or EPIPE as it writes). That's the window gone, as the other end closing is: what it held goes with it
test("a held reply, then its window's connection is reset: it goes with the window", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  // (the window stops reading, the core sends it its page's state again, and the window ends with that unread)
  (w.socket as unknown as { _handle: { readStop(): number } })._handle.readStop(); // (what comes stays in the kernel)
  w.fakes.pages.pages[0].say({ type: "ready" });
  await sleep(300);
  w.socket.destroy();
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  assert.ok(c.journal.some((l) => /^Connection #1: closed: the stream failed: (ECONNRESET|EPIPE)$/.test(l)), c.journal.join("\n"));
  await sleep(HOLD_MS + 1000);
  assert.deepEqual(c.sends(), [], "never sent");
});

// The coding agents' host: made when a window first uses an agent (not with its session: a window that uses only
// Claude Code never loads it); with no window, it stays while an agent works (its process too), and ends once none
// does (the fake agent: test/support/fakeAcpAgent.ts)
test("no window: an agent at work keeps the agents' host till it's done, then it ends with its process", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 50);
  const before = c.core.agentHost;
  assert.equal(before, undefined, "none before a window");
  const w = await windowOn(c.socket);
  assert.equal(c.core.agentHost, undefined, "none till an agent is used");
  const agents = c.core.agentsOf();
  assert.ok(agents);
  assert.equal(c.core.agentHost, agents);
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ waitCancel: true }]] }));
  const pid = () => Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid);
  t.after(() => {
    try {
      process.kill(pid(), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await agents.send(r.key, "PROMPT-WORDS");
  w.close();
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  await sleep(500); // (well past the grace)
  assert.equal(c.core.agentHost, agents, "kept while the agent works");
  assert.ok(c.journal.includes("No window: the coding agents stay while one works, waits or has a message queued"), c.journal.join("\n"));
  assert.doesNotThrow(() => process.kill(pid(), 0), "its process runs");
  await agents.cancel(r.key);
  assert.ok(await until(() => c.core.agentHost === undefined), "ended once it was done");
  assert.ok(await until(() => {
    try {
      process.kill(pid(), 0);
      return false;
    } catch {
      return true;
    }
  }), "its process ended");
  assert.ok(!c.journal.join("\n").includes("PROMPT-WORDS"), "nothing said in the chat in the journal");
});
