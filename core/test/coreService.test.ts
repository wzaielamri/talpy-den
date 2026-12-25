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
import { agentInfo } from "../src/agents/info";
import { HERE } from "../src/agents/acp/machine";
import { serverAgentId } from "../src/agents/acp/opencode";
import { serverId } from "../src/agents/acp/servers";
import { quitWithAgents, STOP_AND_QUIT } from "../src/app/trayHost";
import type { Notice, Notices, NoticeShown } from "../src/platform/linux/notifications";
import { TAKEOVER_MS } from "../src/service/agentNotices";
import { type CoreOptions, CoreService, HELD_WAIT_MS, stopService } from "../src/service/core";
import { startSession } from "../src/session";
import { demoState } from "../src/shared/demo";
import { ASK_SETTLE_MS, HOLD_MS } from "../src/shared/pane";
import { FakeHost } from "./fakeHost";
import { type FakePorts, fakePorts, type FakeSurface } from "./support/fakePorts";
import { declaredKeys, sleep, testEnvironment, until } from "./support/modes";

const environment = testEnvironment();
const SECRET = "the reply held a moment, word for word";

// A core of the test's own: its socket in a private folder, its backend the stubs (chat: the row the status
// lists; pane.py notes each call, a line of JSON each, and answers --send "sent in the background", or hangs a
// while once told to), its journal kept. Stopped (and its server closed) when the test is done
// (more: CoreOptions of the test's own, over these: sound undefined, the core's own way of playing them)
async function coreOf(t: TestContext, chat: Record<string, unknown>, idleGraceMs?: number, notices?: () => Notices, start?: CoreOptions["start"],
                      more: Partial<CoreOptions> = {}) {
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
    `    if os.path.exists(${at("unread")}):`,
    '        sys.exit(print(json.dumps({"ok": False, "maybe": True, "message": "Claude has not read it yet"})))',
    `    if os.path.exists(${at("hang")}):`,
    "        time.sleep(20)",
    '    print(json.dumps({"ok": True, "how": "background", "message": "Sent (on in the background)"}))',
    "else:",
    '    print(json.dumps({"ok": True, "items": [], "more": False}))',
  ].join("\n") + "\n");
  const journal: string[] = [];
  const locked = new Emitter<boolean>();
  const played: [string, number][] = []; // (the sounds of the core's own notifications)
  const core = new CoreService({ codeDir: code, build: BUILD, log: (m) => void journal.push(m), lock: { locked: false, onDidChange: locked.event }, idleGraceMs, notices, start,
                                 sound: (sound, volume) => void played.push([sound, volume]), ...more });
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
  return { dir, core, server, socket, journal, row, sends, played, flag: (name: string) => fs.writeFileSync(path.join(dir, name), "") };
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
async function windowOn(socket: string, values: Record<string, unknown> = {}) {
  const fake = new FakeHost();
  for (const [key, value] of Object.entries(values)) fake.values.set(key, value);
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

test("a held reply cut off, and nobody knows whether it went: the journal doesn't say it wasn't sent", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "working" });
  const w = await windowOn(c.socket);
  await held(w, c.row.key as string);
  c.flag("unread");
  await stopService(c.server, c.core, (m) => void c.journal.push(m));
  assert.equal(c.sends().length, 1);
  assert.ok(c.journal.includes("Window #1: It isn't known whether a held reply was sent"), c.journal.join("\n"));
  noSecret(c.journal);
  w.close();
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
  assert.ok(c.journal.includes("No window: the coding agents stay while a chat starts, works, waits for you or has a message about to go"), c.journal.join("\n"));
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

// Windows with model servers of their own (talpyDen.modelServers): the agents' host knows every window's, named as the
// newest window names them, from its start (a chat recorded with a server's agent is named before any New Chat); a
// start passes its own window's (acpOpencode.test.ts)
test("the agents' host: the model servers of every window sharing the core, named from the start", { timeout: 60000 }, async (t) => {
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" });
  const a = "https://a.example.org/v1";
  const b = "https://b.example.org/v1";
  const w1 = await windowOn(c.socket, { modelServers: [{ name: "Mine", url: a }] });
  const w2 = await windowOn(c.socket, { modelServers: [{ name: "Theirs", url: b }, { name: "Also mine", url: a }] });
  assert.ok(c.core.agentsOf());
  assert.deepEqual([agentInfo(serverAgentId(serverId(a))).name, agentInfo(serverAgentId(serverId(b))).name], ["Also mine (OpenCode)", "Theirs (OpenCode)"]);
  w1.close();
  w2.close();
});

// No window (the app quit with Keep Running): the core tells of its agents' chats on the desktop itself, as a window's
// notifier would, with the last window's settings: a chat that waits as the window leaves, taken over a moment later
// (told again here, once, its buttons answering: the window's toast is gone with it; a window back within the moment,
// VS Code's reloading, and nothing is shown); a permission ask after, with the agent's choices; each answered from its
// notification and withdrawn once answered; the turn's end. Its sounds and Talpy's poses, the window's (none for the
// one taken over: the window played it). A window coming ends it
test("no window: the core tells of its agents' chats on the desktop, a permission answered there", { timeout: 60000 }, async (t) => {
  const shown: { n: Notice; answer: (a: NoticeShown) => void }[] = [];
  const closed: string[] = [];
  let ended = 0;
  const notices: Notices = {
    show: (n) => new Promise((answer) => void shown.push({ n, answer })),
    close: (key) => void closed.push(key),
    inlineReply: async () => false,
    dispose: () => void ended++,
  };
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 50, () => notices);
  const settings = { notifyDoneMinSeconds: 0, soundWaiting: "waiting.oga", soundDone: "done.oga", soundVolume: 40 };
  const w = await windowOn(c.socket, settings);
  const agents = c.core.agentsOf()!;
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  const pets = path.join(c.dir, "pets"); // (beside the core's code, as its build puts them)
  fs.mkdirSync(pets);
  for (const pose of ["oncall", "trophy"]) fs.writeFileSync(path.join(pets, `notify-${pose}.svg`), "<svg/>");
  const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Deny", kind: "reject_once" },
                   { optionId: "always", name: "Always Allow", kind: "allow_always" }];
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ ask: { toolCallId: "t1", options } }, { ask: { toolCallId: "t2", options } }, { say: "Done." }]] }));
  t.after(() => {
    try {
      process.kill(Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  void agents.send(r.key, "PROMPT-WORDS");
  assert.ok(await until(() => agents.chat(r.key)?.asks.length === 1), "it asks");
  w.close();
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  const reloaded = await windowOn(c.socket, settings);
  await sleep(TAKEOVER_MS + 500);
  assert.deepEqual([shown.length, ended], [0, 1], "a window back within the moment: nothing shown");
  reloaded.close();
  assert.ok(await until(() => c.journal.filter((l) => / left: 0 open$/.test(l)).length === 2), c.journal.join("\n"));
  assert.ok(await until(() => shown.length === 1), "the ask that waited as the window left, taken over");
  const taken = shown[0].n;
  assert.deepEqual([taken.actions, taken.expireMs > 0, typeof taken.key], [["Allow Once", "Deny", "Always Allow"], true, "string"], "the agent's own choices");
  await sleep(100);
  assert.deepEqual([shown.length, closed], [1, []], "once, and open while it waits");
  shown[0].answer(0); // (Allow, from the notification: through the agents' host)
  assert.ok(await until(() => shown.length === 2), "its next ask told");
  const ask = shown[1].n;
  assert.deepEqual([ask.actions, ask.key, closed], [["Allow Once", "Deny", "Always Allow"], taken.key, [taken.key]], "the one answered withdrawn");
  // (a double click's second, on the next ask's notification in the last one's place: shown again, nothing answered)
  shown[1].answer(0);
  assert.ok(await until(() => shown.length === 3));
  assert.deepEqual([shown[2].n, agents.chat(r.key)?.asks.length], [ask, 1]);
  await sleep(ASK_SETTLE_MS);
  shown[2].answer(0);
  assert.ok(await until(() => shown.length === 4), "its turn's end told");
  shown.splice(1, 1);
  assert.deepEqual([shown[2].n.actions, closed], [[], [taken.key, ask.key]], "the ask's notification withdrawn once answered");
  assert.ok(await until(() => c.core.agentHost === undefined), "the host ended once it was done");
  assert.ok(await until(() => ended === 2), "its notices end with it (the finished one stays on the desktop)");
  assert.deepEqual(shown.map((s) => s.n.summary), ["PROMPT-WORDS asks for a permission", "PROMPT-WORDS asks for a permission", "PROMPT-WORDS finished"],
                   "the window's words (the chat named by its prompt)");
  assert.deepEqual(shown.map((s) => path.basename(s.n.icon ?? "")), ["notify-oncall.svg", "notify-oncall.svg", "notify-trophy.svg"], "Talpy's poses");
  assert.deepEqual(c.played, [["waiting.oga", 40], ["done.oga", 40]], "the window's sounds, at its volume; none for the one taken over");
  assert.ok(!c.journal.join("\n").includes("PROMPT-WORDS"), "nothing said in the chat in the journal");
  await windowOn(c.socket);
  await sleep(100);
  assert.equal(ended, 2, "a window came: nothing more to end");
});

// The last window leaves: the chats' marks its session had (Dashboard.agentNoticeMarks) go to the core's own notices,
// as its settings do: a chat with Notify me off that waits as it leaves isn't told. A window that leaves before its
// first check answered knows no marks (null): the ones the core had stay
test("no window: a chat with Notify me off in the last window isn't told by the core either, nor after a window that knew no marks", { timeout: 60000 }, async (t) => {
  const shown: Notice[] = [];
  let made = 0;
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  let quiet = "";
  let sessions = 0;
  const start: CoreOptions["start"] = (host, ports, options) => {
    const first = ++sessions === 1;
    return { ...startSession(host, ports, options), agentNoticeMarks: () => (!first ? null : quiet ? [{ chat: quiet, notify: false as const }] : []) };
  };
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 50, () => (made++, notices), start);
  const w = await windowOn(c.socket, { notifyDoneMinSeconds: 0 });
  const agents = c.core.agentsOf()!;
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Deny", kind: "reject_once" }];
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ ask: { toolCallId: "t1", options } }]] }));
  t.after(() => {
    try {
      process.kill(Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  void agents.send(r.key, "PROMPT-WORDS");
  assert.ok(await until(() => agents.chat(r.key)?.asks.length === 1), "it asks");
  quiet = `${acpId("gemini")}|${agents.chat(r.key)!.chatId}`; // (its mark: by its profile and id)
  w.close();
  assert.ok(await until(() => made === 1), "no window: the core tells");
  await sleep(TAKEOVER_MS + 500);
  assert.equal(shown.length, 0, "Notify me off: not told");
  // a window comes and leaves before its first check answered: the marks stay the last window's
  const w2 = await windowOn(c.socket, { notifyDoneMinSeconds: 0 });
  w2.close();
  assert.ok(await until(() => made === 2), "no window again: the core tells again");
  await sleep(TAKEOVER_MS + 500);
  assert.equal(shown.length, 0, "Notify me off still: not told");
  await agents.cancel(r.key);
});

// Its sounds as a window's backend plays them (Backend.sound: notify_sound.py with the sound and the volume, the
// window's Python; GNOME's theme when there's one): here a notify_sound.py of the test's own that notes what it was
// given, and plays nothing
test("no window: the core's sound for an agent's chat goes through the backend's notify_sound.py, with the window's sound and volume", { timeout: 60000 }, async (t) => {
  const notices: Notices = { show: async () => null, close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 50, () => notices, undefined, { sound: undefined });
  const heard = path.join(c.dir, "sound.json");
  fs.writeFileSync(path.join(c.dir, "code", "notify_sound.py"),
    // (written beside it, then renamed: the file the test waits for is there whole or not at all)
    `import json, os, sys\nwith open(${JSON.stringify(heard + ".part")}, "w") as f:\n    json.dump(sys.argv[1:], f)\n`
    + `os.replace(${JSON.stringify(heard + ".part")}, ${JSON.stringify(heard)})\nprint(json.dumps({"ok": True}))\n`);
  const w = await windowOn(c.socket, { notifyDoneMinSeconds: 0, soundDone: "done.oga", soundVolume: 40 });
  const agents = c.core.agentsOf()!;
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  const go = path.join(c.dir, "go");
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ untilFile: go }, { say: "Done." }]] }));
  t.after(() => {
    try {
      process.kill(Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  void agents.send(r.key, "PROMPT-WORDS");
  assert.ok(await until(() => agents.chat(r.key)?.state.state === "working"), "at work");
  w.close();
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  fs.writeFileSync(go, "");
  assert.ok(await until(() => fs.existsSync(heard), 20000), "notify_sound.py ran");
  const argv = JSON.parse(fs.readFileSync(heard, "utf8")) as string[];
  assert.deepEqual(argv.slice(0, 3), ["done.oga", "--volume", "40"], argv.join(" "));
  assert.ok(argv.length === 3 || (argv.length === 5 && argv[3] === "--theme"), "(GNOME's theme, on GNOME)");
  assert.deepEqual(c.played, [], "not the test's own player");
});

// The last window leaves with no agent at work: nothing to tell of, so the core starts nothing for it (no desktop
// notifications made)
test("no window, no agent at work: the core starts nothing to tell of its agents' chats", { timeout: 60000 }, async (t) => {
  let made = 0;
  const notices: Notices = { show: async () => null, close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 60000, () => (made++, notices));
  const w = await windowOn(c.socket);
  assert.ok(c.core.agentsOf(), "the agents' host, none at work");
  w.close();
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  await sleep(200);
  assert.equal(made, 0);
});

// No agent at work as the last window leaves, then one asks for a permission with no turn of its own (an agent may): the
// core tells of it from then on (once: its desktop notifications made once), the ask answered from its notification
test("no window, an agent's ask after it left: the core tells of it from then on, answered there", { timeout: 60000 }, async (t) => {
  const shown: { n: Notice; answer: (a: NoticeShown) => void }[] = [];
  let made = 0;
  const notices: Notices = { show: (n) => new Promise((answer) => void shown.push({ n, answer })), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 60000, () => (made++, notices));
  const w = await windowOn(c.socket, { notifyDoneMinSeconds: 0 });
  const agents = c.core.agentsOf()!;
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  const ask = path.join(c.dir, "ask");
  const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Deny", kind: "reject_once" }];
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ askWhen: { file: ask, toolCallId: "t1", options } }, { say: "Done." }]] }));
  t.after(() => {
    try {
      process.kill(Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await agents.send(r.key, "PROMPT-WORDS");
  assert.ok(await until(() => agents.chat(r.key)?.state.state === "idle" && !agents.busy()), "its turn over");
  w.close();
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  await sleep(100);
  assert.equal(made, 0, "none at work: nothing started");
  fs.writeFileSync(ask, "");
  assert.ok(await until(() => shown.length === 1), "the ask told");
  assert.deepEqual([shown[0].n.summary, shown[0].n.actions, made], ["PROMPT-WORDS asks for a permission", ["Allow Once", "Deny"], 1]);
  shown[0].answer(0);
  assert.ok(await until(() => fs.readFileSync(record, "utf8").includes('"answered"')), "answered from its notification");
  assert.ok(fs.readFileSync(record, "utf8").includes('"optionId":"yes"'));
  await sleep(100);
  assert.equal(made, 1, "once");
});

// No window, an agent waiting for you, told by the core; then a window comes: the core's notification closed, and the
// window's session told of that chat, to tell it again with buttons that answer; a window after that, nothing
test("a window comes while the core tells of an agent's chat that waits: that window tells it again", { timeout: 60000 }, async (t) => {
  const shown: Notice[] = [];
  const closed: string[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: (key) => void closed.push(key), inlineReply: async () => false, dispose: () => undefined };
  const handed: (readonly string[] | undefined)[] = [];
  const start: CoreOptions["start"] = (host, ports, options) => (handed.push(options.agentsWaiting), startSession(host, ports, options));
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 50, () => notices, start);
  const w = await windowOn(c.socket);
  const agents = c.core.agentsOf()!;
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Deny", kind: "reject_once" }];
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ ask: { toolCallId: "t1", options } }, { say: "Done." }]] }));
  t.after(() => {
    try {
      process.kill(Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  void agents.send(r.key, "PROMPT-WORDS");
  assert.ok(await until(() => agents.chat(r.key)?.asks.length === 1), "it asks");
  w.close();
  assert.ok(await until(() => shown.length === 1), "the core tells of it");
  const key = shown[0].key!;
  const w2 = await windowOn(c.socket);
  assert.deepEqual([handed, closed], [[undefined, [key]], [key]]);
  const told = () => w2.fake.recorded.messages.filter((m) => m.text.startsWith("PROMPT-WORDS asks for a permission"));
  assert.ok(await until(() => told().length === 1), "the window tells it");
  assert.deepEqual(told()[0].actions.slice(0, 2), ["Allow Once", "Deny…"]);
  await windowOn(c.socket);
  assert.deepEqual(handed.at(-1), undefined, "once");
  await agents.cancel(r.key);
});

// No window, an agent at work, so the core tells of its chats; then a window whose session doesn't start (it throws, or
// its connection closes as it starts): the core tells of them again, as no window does
test("a window whose session doesn't start: the core still tells of its agents' chats", { timeout: 60000 }, async (t) => {
  let made = 0;
  let ended = 0;
  const notices: Notices = { show: async () => null, close: () => undefined, inlineReply: async () => false, dispose: () => void ended++ };
  let fails: "" | "throws" | "closes" = "";
  const start: CoreOptions["start"] = (host, ports, options) => {
    if (fails === "throws") throw new Error("a session that doesn't start");
    if (fails === "closes") ports.window.show({ big: "x".repeat(MAX_FRAME + 1) } as never); // (an event that can't be sent: closed)
    return startSession(host, ports, options);
  };
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 50, () => (made++, notices), start);
  const w = await windowOn(c.socket);
  const agents = c.core.agentsOf()!;
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ waitCancel: true }]] }));
  t.after(() => {
    try {
      process.kill(Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await agents.send(r.key, "PROMPT-WORDS");
  w.close();
  assert.ok(await until(() => made === 1), "no window: the core tells");
  fails = "throws";
  await windowOn(c.socket).catch(() => undefined);
  assert.ok(await until(() => c.journal.some((l) => /its session didn't start/.test(l))), c.journal.join("\n"));
  assert.ok(await until(() => made === 2), "its session didn't start: the core tells again");
  assert.equal(ended, 1);
  fails = "closes";
  await windowOn(c.socket).catch(() => undefined);
  assert.ok(await until(() => made === 3), "closed as its session started: the core tells again");
  assert.deepEqual([ended, c.core.sessions], [2, 0]);
  await agents.cancel(r.key);
});

// Stop and Quit (the app's Quit, as main.ts asks it): the chat at work stopped (session/cancel), then the app quits
// with the agent's answer still to come; the core tells of its chats from then on, and the turn's end, the agent's
// cancelled, is told as stopped, never as finished
test("Stop and Quit, the agent answering after the app quit: the core tells the turn was stopped, never that it finished", { timeout: 60000 }, async (t) => {
  const shown: Notice[] = [];
  let made = 0;
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const c = await coreOf(t, { pid: null, kind: "interactive", tmux: false, state: "idle" }, 50, () => (made++, notices));
  const w = await windowOn(c.socket, { notifyDoneMinSeconds: 0 });
  const agents = c.core.agentsOf()!;
  const scenario = path.join(c.dir, "agent.json");
  const record = path.join(c.dir, "agent.jsonl");
  const answer = path.join(c.dir, "answer");
  fs.writeFileSync(scenario, JSON.stringify({ record, turns: [[{ untilCancel: true }, { untilFile: answer }, { stop: "cancelled" }]] }));
  t.after(() => {
    try {
      process.kill(Number(JSON.parse(fs.readFileSync(record, "utf8").split("\n")[0]).pid), "SIGKILL");
    } catch {
      // (gone, or never started)
    }
  });
  const launch = { kind: "custom" as const, argv: [process.execPath, path.join(__dirname, "fake-acp-agent.js")], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  const r = await agents.start({ machine: HERE, agent: acpId("gemini"), cwd: c.dir, launch });
  assert.ok(r.ok, r.ok ? "" : r.message);
  void agents.send(r.key, "PROMPT-WORDS");
  assert.ok(await until(() => w.fakes.window.shown.at(-1)?.agentsAtWork === true), "the window's view says one is at work");
  const asked: string[] = [];
  let quits = 0;
  const quit = quitWithAgents({
    host: { message: async <A extends string | { title: string }>(_level: unknown, text: string, _options?: unknown, ...actions: A[]) =>
      (asked.push(text), actions.find((a) => a === STOP_AND_QUIT)) },
    atWork: () => !!w.fakes.window.shown.at(-1)?.agentsAtWork,
    busy: () => w.session.agentsBusy(),
    kept: () => true,
    stop: () => w.session.run({ call: "stopAgents" }),
    quit: () => {
      quits++;
      w.close();
    },
  });
  await quit();
  assert.deepEqual([asked, quits], [["1 agent chat is working. Stop it, or keep it running in the background?"], 1]);
  assert.ok(await until(() => c.journal.some((l) => / left: 0 open$/.test(l))), c.journal.join("\n"));
  assert.ok(await until(() => fs.readFileSync(record, "utf8").includes('"session/cancel"')), "stopped");
  assert.equal(agents.chat(r.key)?.state.state, "working", "its answer still to come");
  assert.equal(made, 1, "the core tells of its chats");
  fs.writeFileSync(answer, "");
  assert.ok(await until(() => shown.length === 1), "the turn's end told");
  await sleep(100);
  assert.deepEqual(shown.map((n) => n.summary), ["PROMPT-WORDS was stopped"]);
});
