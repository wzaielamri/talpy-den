// One coding agent's process (core/src/agents/acp/process.ts): started on its machine, its stdout through the line
// filter into the ACP SDK's client, initialized; how it ends, and what reaches the log. The agent is the fake one
// (test/support/fakeAcpAgent.ts, bundled as out/test/fake-acp-agent.js), playing a scenario written to a temp file.

import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { inspect } from "node:util";
import * as acp from "@agentclientprotocol/sdk";
import { HERE, machineOf, type Machine, type MachineDeps } from "../src/agents/acp/machine";
import { agentUmask, underCoreService } from "../src/platform/linux/agentUmask";
import { allEnded } from "../src/platform/linux/leftAtExit";
import {
  AcpProcess,
  AcpStartError,
  KILL_AFTER_MS,
  LineFilter,
  NOISE_BYTES,
  NOISE_LINES,
  type ClientHandlers,
  type ExitWhy,
  type ProcessSpec,
} from "../src/agents/acp/process";
import { shellQuote } from "../src/shared/model";
import type { FakeScenario } from "./support/fakeAcpAgent";
import { repoPath } from "./support/repo";

const FAKE = join(__dirname, "fake-acp-agent.js");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-process-"));
const processes: AcpProcess[] = [];

// Whatever a test left (it failed midway): ended, each fake by the pid it recorded, and the temp folder gone
after(() => {
  for (const p of processes) p.dispose();
  for (const name of readdirSync(root).filter((f) => f.endsWith(".jsonl"))) {
    const pid = recordOf(join(root, name)).pid;
    if (alive(pid)) process.kill(pid, "SIGKILL");
  }
  rmSync(root, { recursive: true, force: true });
});

let made = 0;
interface Written { file: string; record: string }

// The scenario in a file of its own, the fake's record beside it
function scenario(s: Omit<FakeScenario, "record">): Written {
  const n = ++made;
  const file = join(root, `scenario-${n}.json`);
  const record = join(root, `record-${n}.jsonl`);
  writeFileSync(file, JSON.stringify({ ...s, record }));
  return { file, record };
}

// What the fake recorded: its pid, each message it got, as it came, and each answer to a form it sent
function recordOf(file: string): { pid: number; got: Record<string, any>[]; answered: unknown[] } {
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const of = (key: string) => lines.filter((l) => key in l).map((l) => l[key]);
  return { pid: lines.find((l) => "pid" in l)?.pid, got: of("got"), answered: of("answered") };
}

// The pids a test saw end: never signaled again, nor said to run (another process may have the number by then)
const ended = new Set<number>();

function alive(pid: number): boolean {
  if (ended.has(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    ended.add(pid);
    return false;
  }
}

function spec(w: Written, machine: Machine = HERE): ProcessSpec {
  return { machine, agentId: "fake", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: w.file } };
}

function deps(log: string[], initTimeoutMs?: number, backendJson: MachineDeps["backendJson"] = async () => null, signal?: AbortSignal) {
  return { env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson, log: (m: string) => void log.push(m), initTimeoutMs, signal };
}

function handlers(over: Partial<ClientHandlers> = {}): ClientHandlers {
  return {
    update: () => undefined,
    permission: async () => ({ outcome: { outcome: "cancelled" } }),
    elicitation: async () => ({ action: "cancel" }),
    ...over,
  };
}

async function start(s: ProcessSpec, h: ClientHandlers, d: ReturnType<typeof deps>): Promise<AcpProcess> {
  const p = await AcpProcess.start(s, h, d);
  processes.push(p);
  return p;
}

// The AcpStartError a start fails with
async function startError(s: ProcessSpec, d: ReturnType<typeof deps>): Promise<AcpStartError> {
  try {
    processes.push(await AcpProcess.start(s, handlers(), d));
  } catch (error) {
    assert.ok(error instanceof AcpStartError, String(error));
    return error;
  }
  assert.fail("it started");
}

// The why its onExit gets
function exitOf(p: AcpProcess): Promise<ExitWhy> {
  return new Promise((done) => p.onExit(done));
}

const SHOWN = [process.execPath, FAKE].map(shellQuote).join(" ");
const ALLOW = { optionId: "allow", name: "Allow", kind: "allow_once" };
const REJECT = { optionId: "reject", name: "Reject", kind: "reject_once" };

test("an agent starts and is initialized, sent exactly the client's capabilities (no fs, no terminal)", async () => {
  const w = scenario({ turns: [[{ say: "Hello from the agent" }, { ask: { toolCallId: "t1", options: [ALLOW, REJECT] } }, { stop: "end_turn" }]] });
  const log: string[] = [];
  const updates: acp.SessionNotification[] = [];
  const asks: acp.RequestPermissionRequest[] = [];
  const p = await start(spec(w), handlers({
    update: (n) => void updates.push(n),
    permission: async (r) => (asks.push(r), { outcome: { outcome: "selected", optionId: "allow" } }),
  }), deps(log));

  assert.equal(p.init.protocolVersion, acp.PROTOCOL_VERSION);
  assert.equal(p.init.agentInfo?.name, "fake");
  const init = recordOf(w.record).got.find((m) => m.method === "initialize");
  assert.deepEqual(init?.params.clientCapabilities, { auth: { terminal: true }, elicitation: { form: {}, url: {} }, session: { configOptions: { boolean: {} } } });
  assert.deepEqual(init?.params.clientInfo, { name: "talpy-den", title: "Talpy Den", version: "test" });
  assert.equal(init?.params.protocolVersion, acp.PROTOCOL_VERSION);

  // and it talks: a session, a prompt, its update and its ask through the handlers
  const { sessionId } = await p.agent.request(acp.methods.agent.session.new, { cwd: root, mcpServers: [] });
  const r = await p.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Hi" }] });
  assert.equal(r.stopReason, "end_turn");
  assert.equal(updates.length, 1);
  assert.equal(updates[0].sessionId, sessionId);
  assert.equal(updates[0].update.sessionUpdate, "agent_message_chunk");
  assert.deepEqual(updates[0].update.sessionUpdate === "agent_message_chunk" && updates[0].update.content, { type: "text", text: "Hello from the agent" });
  assert.deepEqual(asks.map((a) => [a.sessionId, a.toolCall.toolCallId, a.options.map((o) => o.optionId)]), [[sessionId, "t1", ["allow", "reject"]]]);
  assert.deepEqual(log, ["fake on this computer: started"]);
});

// Under the core service (its entry says so as it starts), an agent here starts under your user manager's umask (the
// service's parent's) as it is, 0077 included, or 022 when it can't be read; under any other core (the app's own, a VS
// Code window's own), under the core's, whatever it is. The core's own umask is kept either way
test("an agent here starts under your session's umask: the user manager's under the core service, else the core's", async () => {
  const umaskOf = (pid: string | number) => parseInt(/^Umask:\s*([0-7]+)$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1], 8);
  // [what, the core's umask, the service's parent's (null: not the service; a function's null: not read), the agent's]
  const cases: [string, number, (() => number | null) | null, number][] = [
    ["a window's own core, under 077", 0o077, null, 0o077],
    ["a window's own core, under 002", 0o002, null, 0o002],
    ["the service, its user manager's 077", 0o077, () => 0o077, 0o077],
    ["the service, its user manager's 022", 0o077, () => 0o022, 0o022],
    ["the service, its user manager's 002", 0o077, () => 0o002, 0o002],
    ["the service, its user manager's not read", 0o077, () => null, 0o022],
  ];
  for (const [what, core, parent, agent] of cases) {
    const was = process.umask(core);
    try {
      underCoreService(parent !== null, parent ?? undefined);
      const w = scenario({ turns: [[]] });
      await start(spec(w), handlers(), deps([]));
      assert.equal(parseInt(JSON.parse(readFileSync(w.record, "utf8").split("\n")[0]).umask, 8), agent, what);
      assert.equal(umaskOf("self"), core, `${what}: the core's own kept`);
    } finally {
      process.umask(was);
      underCoreService(false);
    }
  }
  // (the service's parent read from /proc: this process's parent here)
  underCoreService();
  assert.equal(agentUmask(), umaskOf(process.ppid));
  underCoreService(false);
  assert.equal(agentUmask(), null);
  assert.match(readFileSync(repoPath("core", "src", "service", "main.ts"), "utf8"), /^ {2}underCoreService\(\);/m, "the service says so as it starts");
});

test("text on stdout before its first message (npx's notices, a banner) is skipped, up to NOISE_LINES lines", async () => {
  const banner = ["npm warn exec The following package was not found and will be installed: some-agent@1.2.3", ...Array.from({ length: 149 }, (_, i) => `banner line ${i}`)];
  const log: string[] = [];
  const p = await start(spec(scenario({ banner, turns: [[]] })), handlers(), deps(log));
  assert.equal(p.init.protocolVersion, acp.PROTOCOL_VERSION);
  assert.deepEqual(log, ["fake on this computer: started (150 lines before its first message skipped)"]);
});

test("more than NOISE_LINES lines before its first message: not ACP, at once, with the command and what it said", async () => {
  const banner = Array.from({ length: NOISE_LINES + 50 }, (_, i) => `banner line ${i}`);
  const log: string[] = [];
  const t0 = Date.now();
  const e = await startError(spec(scenario({ banner, turns: [[]] })), deps(log, 20000));
  assert.equal(e.why, "not-acp");
  assert.ok(Date.now() - t0 < 10000, "it didn't wait for the timeout");
  assert.equal(e.shown, SHOWN);
  assert.equal(e.said, "banner line 0");
  assert.deepEqual(log, ["fake on this computer: ended (not ACP)"]);
});

test("more than NOISE_BYTES before its first message: not ACP; what it said is cut", async () => {
  const banner = ["\u001b[1mx".repeat(NOISE_BYTES / 8), "y".repeat(NOISE_BYTES / 2), "z".repeat(NOISE_BYTES / 2)];
  const e = await startError(spec(scenario({ banner, turns: [[]] })), deps([], 20000));
  assert.equal(e.why, "not-acp");
  assert.equal(e.said, "x".repeat(199) + "…"); // (its escapes left out)
});

test("no JSON at all: not ACP at the timeout, and the process is gone", async () => {
  const w = scenario({ banner: ["Usage: some-tool [options]", "", "  --help  this help"], noJson: true, turns: [[]] });
  const t0 = Date.now();
  const e = await startError(spec(w), deps([], 3000)); // (its banner comes well within it, even on a busy machine)
  assert.equal(e.why, "not-acp");
  assert.ok(Date.now() - t0 >= 2950, "at the timeout");
  assert.equal(e.said, "Usage: some-tool [options]");
  assert.equal(alive(recordOf(w.record).pid), false);
});

// A command on PATH that only installs the agent: a /usr/bin/copilot that prints this and exits 0, as one is packaged
test("an installer stub on PATH: not ACP, what it said is shown, and never logged", async () => {
  const STUB = "GitHub Copilot CLI was not found. Run copilot in a terminal to install it.";
  const log: string[] = [];
  const e = await startError(spec(scenario({ banner: [STUB], noJson: true, exitCode: 0, turns: [[]] })), deps(log, 20000));
  assert.equal(e.why, "not-acp");
  assert.equal(e.said, STUB);
  assert.deepEqual(log, ["fake on this computer: ended (not ACP)"]);
  assert.ok(!log.some((l) => l.includes("Copilot")));
  // (nor in the error logged or inspected whole: said and shown aren't enumerable)
  assert.ok(!inspect(e).includes("Copilot"), inspect(e));
  assert.ok(!inspect(e).includes(FAKE));
  assert.ok(!JSON.stringify(e).includes("Copilot"));
  assert.deepEqual(Object.keys(e).sort(), ["name", "why"]);
});

test("JSON before its first message that isn't JSON-RPC (a logger's) is skipped too; a logger that never says more isn't ACP", async () => {
  const LOGGED = '{"level":"info","msg":"starting up"}';
  const log: string[] = [];
  const p = await start(spec(scenario({ banner: [LOGGED, "a plain line", "[1, 2]"], turns: [[]] })), handlers(), deps(log));
  assert.equal(p.init.protocolVersion, acp.PROTOCOL_VERSION);
  assert.deepEqual(log, ["fake on this computer: started (3 lines before its first message skipped)"]);

  const e = await startError(spec(scenario({ banner: [LOGGED, '{"level":"info","msg":"ready"}'], noJson: true, exitCode: 0, turns: [[]] })), deps([], 20000));
  assert.equal(e.why, "not-acp");
  assert.equal(e.said, LOGGED);
});

test("an agent that answers another ACP version, or none: not ACP, and the process is gone", async () => {
  const cases: [unknown, string][] = [
    [2, "This agent uses an ACP version Talpy Den doesn't support (2)."],
    [null, "This agent uses an ACP version Talpy Den doesn't support."],
    ["v2 <b>beta</b>", "This agent uses an ACP version Talpy Den doesn't support."], // (its own text never in the message)
  ];
  for (const [protocolVersion, message] of cases) {
    const w = scenario({ protocolVersion, turns: [[]] });
    const log: string[] = [];
    const e = await startError(spec(w), deps(log, 20000));
    assert.equal(e.why, "not-acp");
    assert.equal(e.message, message);
    assert.equal(alive(recordOf(w.record).pid), false);
    assert.deepEqual(log, ["fake on this computer: ended (not ACP)"]);
  }
});

test("a command that isn't there, or can't be run: crashed, saying so", async () => {
  const missing = join(root, "no-such-agent");
  const plain = join(root, "not-executable-agent");
  writeFileSync(plain, "#!/bin/sh\n", { mode: 0o644 });
  const cases: [string[], string][] = [
    [[missing, "--acp"], `The command ${missing} wasn't found.`],
    [[plain, "--acp"], `The command ${plain} can't be run (not executable).`],
    [["talpy-den-no-such-agent", "acp"], "The command talpy-den-no-such-agent wasn't found."],
  ];
  for (const [argv, message] of cases) {
    const log: string[] = [];
    const e = await startError({ machine: HERE, agentId: "fake", argv, env: {} }, deps(log));
    assert.equal(e.why, "crashed");
    assert.equal(e.message, message);
    assert.equal(e.said, null);
    assert.deepEqual(log, ["fake on this computer: ended (crashed)"]);
  }
});

// (with no setpriv to run it: the system's own error, a file that's there but whose interpreter isn't)
test("a command whose interpreter isn't there: crashed, saying so", async () => {
  const script = join(root, "no-interpreter-agent");
  writeFileSync(script, "#!/nonexistent/talpy-den-interpreter\n", { mode: 0o755 });
  const log: string[] = [];
  const e = await startError({ machine: HERE, agentId: "fake", argv: [script, "--acp"], env: { PATH: "/nonexistent" } }, deps(log));
  assert.equal(e.why, "crashed");
  assert.equal(e.message, `The command ${script} can't be run: its interpreter wasn't found.`);
  // (a name found on the line's PATH: the same, whatever the core's working folder holds)
  const bin = join(root, "no-interpreter-bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "talpy-den-no-interpreter"), "#!/nonexistent/talpy-den-interpreter\n", { mode: 0o755 });
  const named = await startError({ machine: HERE, agentId: "fake", argv: ["talpy-den-no-interpreter", "--acp"], env: { PATH: bin } }, deps([]));
  assert.equal(named.message, "The command talpy-den-no-interpreter can't be run: its interpreter wasn't found.");
});

// (a host's line still being asked for as the start is canceled: ended, as a cancel is, not a lost connection)
test("a start canceled while its host's line is asked for: ended", async () => {
  const stop = new AbortController();
  const e = await startError({ machine: machineOf("lab"), agentId: "fake", argv: ["some-agent", "--acp"], env: {} },
    deps([], undefined, async () => (stop.abort(), Promise.reject(new Error("ssh: interrupted"))), stop.signal));
  assert.equal(e.why, "ended");
  assert.equal(e.message, "The agent's start was canceled.");
});

test("a start canceled (its signal aborted): ended, and the process is gone", async () => {
  const w = scenario({ initDelayMs: 20000, turns: [[]] });
  const log: string[] = [];
  const stop = new AbortController();
  const starting = startError(spec(w), deps(log, 20000, undefined, stop.signal));
  await until(() => existsSync(w.record) && recordOf(w.record).got.some((m) => m.method === "initialize"));
  stop.abort();
  const e = await starting;
  assert.equal(e.why, "ended");
  assert.equal(e.message, "The agent's start was canceled.");
  assert.equal(alive(recordOf(w.record).pid), false);
  assert.deepEqual(log, ["fake on this computer: ended (ended)"]);

  // one canceled before it began: nothing started at all
  const before = scenario({ turns: [[]] });
  const e2 = await startError(spec(before), deps([], 20000, undefined, AbortSignal.abort()));
  assert.equal(e2.why, "ended");
  assert.equal(existsSync(before.record), false);
});

test("an agent that doesn't answer in time: timeout, and the process is gone", async () => {
  const w = scenario({ initDelayMs: 20000, turns: [[]] });
  const log: string[] = [];
  const e = await startError(spec(w), deps(log, 2000)); // (it starts well within it, even on a busy machine)
  assert.equal(e.why, "timeout");
  assert.equal(e.said, null);
  const { pid } = recordOf(w.record);
  assert.equal(typeof pid, "number");
  assert.equal(alive(pid), false);
  assert.deepEqual(log, ["fake on this computer: ended (timeout)"]);
});

test("a crash mid-turn: crashed, its request rejects, its stderr never logged; dispose after it is a no-op", async () => {
  const w = scenario({ turns: [[{ say: "Working" }, { crash: true }]] });
  const log: string[] = [];
  const p = await start(spec(w), handlers(), deps(log));
  const exit = exitOf(p);
  const { sessionId } = await p.agent.request(acp.methods.agent.session.new, { cwd: root, mcpServers: [] });
  await assert.rejects(p.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Go" }] }));
  assert.equal(await exit, "crashed");
  assert.equal(await exitOf(p), "crashed"); // (one that listens after it ended hears it too)
  p.dispose();
  p.dispose();
  assert.deepEqual(log, ["fake on this computer: started", "fake on this computer: ended (crashed)"]);
  assert.ok(!log.some((l) => l.includes("SECRET") || l.includes("Working")));
});

test("dispose: ended, the process gone, a request in flight rejects", async () => {
  const w = scenario({ turns: [[{ waitCancel: true }]] });
  const log: string[] = [];
  const p = await start(spec(w), handlers(), deps(log));
  const exit = exitOf(p);
  const { sessionId } = await p.agent.request(acp.methods.agent.session.new, { cwd: root, mcpServers: [] });
  const prompt = p.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Wait" }] });
  await until(() => recordOf(w.record).got.some((m) => m.method === "session/prompt"));
  p.dispose();
  await assert.rejects(prompt);
  assert.equal(await exit, "ended");
  assert.equal(alive(recordOf(w.record).pid), false);
  p.dispose();
  assert.deepEqual(log, ["fake on this computer: started", "fake on this computer: ended (ended)"]);
});

// The SDK closes the connection on a message past its limit (32 MiB), and with the agent's stdout closed: nothing reads
// the agent then, so one that doesn't end by itself is ended, its end "broken": the process gone, a request rejected
test("a connection the SDK closes (a message past its limit, stdout closed): the agent is ended, its end broken", async () => {
  for (const step of [{ hugeLine: 33 * 2 ** 20 }, { closeStdout: true as const }]) {
    const w = scenario({ turns: [[step]] });
    const log: string[] = [];
    const p = await start(spec(w), handlers(), deps(log));
    const exit = exitOf(p);
    const { sessionId } = await p.agent.request(acp.methods.agent.session.new, { cwd: root, mcpServers: [] });
    await assert.rejects(p.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Go" }] }));
    const said = await Promise.race([exit, new Promise((done) => setTimeout(() => done("still running"), 4000))]);
    assert.equal(said, "broken", Object.keys(step)[0]);
    assert.equal(alive(recordOf(w.record).pid), false);
    assert.deepEqual(log, ["fake on this computer: started", "fake on this computer: ended (connection broke)"]);
  }
});

// An agent that asks what Talpy Den doesn't have (each answered with an error), after session/new, and reads nothing
// meanwhile. ASKS: how many; ID: how long each one's id is; READS: it reads again after so long (ms), and answers
// session/new with how many answers came. What it wrote so far, in FILE
const ASKING = `
  const fs = require("fs"), n = Number(process.env.ASKS), pad = "x".repeat(Number(process.env.ID || 0));
  const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
  let rest = "", of = null, answers = 0, wrote = 0;
  const ask = () => {
    while (wrote < n) if (!send({ id: pad + ++wrote, method: "fs/read_text_file", params: {} })) break;
    fs.writeFileSync(process.env.FILE, String(wrote));
    if (wrote < n) process.stdout.once("drain", ask);
  };
  process.stdin.on("data", (d) => {
    const lines = (rest + d).split("\\n");
    rest = lines.pop();
    for (const m of lines.map((l) => JSON.parse(l))) {
      if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
      else if (m.method === "session/new") {
        of = m.id;
        process.stdin.pause();
        ask();
        if (process.env.READS) setTimeout(() => process.stdin.resume(), Number(process.env.READS));
      } else if (m.error && ++answers === n) send({ id: of, result: { sessionId: String(answers) } });
    }
  });
`;
const asking = (env: Record<string, string>) => {
  const file = join(root, `asked-${++made}`);
  return { file, wrote: () => (existsSync(file) ? Number(readFileSync(file, "utf8")) : 0),
           spec: { machine: HERE, agentId: "fake", argv: [process.execPath, "-e", ASKING], env: { FILE: file, ...env } } as ProcessSpec };
};

test("an agent that asks on and on and reads no answer isn't read either; every answer reaches one that reads again", async () => {
  const endless = asking({ ASKS: "10000000" });
  const p = await start(endless.spec, handlers(), deps([]));
  void p.agent.request("session/new", { cwd: root, mcpServers: [] }).catch(() => undefined);
  let wrote = -1;
  while (wrote !== endless.wrote()) {
    wrote = endless.wrote();
    await new Promise((r) => setTimeout(r, 400));
  }
  assert.ok(wrote > 0 && wrote < 60_000, `stopped at ${wrote}`);
  assert.equal(p.unread, true);
  p.dispose();
  await new Promise<void>((done) => p.onExit(() => done()));
  const later = asking({ ASKS: "20000", READS: "500" });
  const q = await start(later.spec, handlers(), deps([]));
  assert.deepEqual(await q.agent.request("session/new", { cwd: root, mcpServers: [] }), { sessionId: "20000" });
  assert.equal(q.unread, false);
});

test("an agent whose unread answer takes too much all the same (it repeats the id) is ended: its connection broke", async () => {
  const big = asking({ ASKS: "1", ID: "5000000" });
  const p = await start(big.spec, handlers(), deps([]));
  const why = new Promise((done) => p.onExit(done));
  await assert.rejects(p.agent.request("session/new", { cwd: root, mcpServers: [] }));
  assert.equal(await why, "broken");
});

test("lines on stdout that aren't JSON after its first message are dropped, and counted in the log at its end", async () => {
  for (const n of [1, 2]) {
    const raw = Array.from({ length: n }, (_, i) => ({ raw: `debug: step ${i}` }));
    const log: string[] = [];
    const updates: acp.SessionNotification[] = [];
    const p = await start(spec(scenario({ turns: [[...raw, { say: "Done" }]] })), handlers({ update: (u) => void updates.push(u) }), deps(log));
    const exit = exitOf(p);
    const { sessionId } = await p.agent.request(acp.methods.agent.session.new, { cwd: root, mcpServers: [] });
    assert.equal((await p.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Go" }] })).stopReason, "end_turn");
    assert.equal(updates.length, 1);
    p.dispose();
    assert.equal(await exit, "ended");
    assert.deepEqual(log, ["fake on this computer: started", `fake on this computer: ended (ended), ${n === 1 ? "1 line that wasn't" : "2 lines that weren't"} JSON dropped`]);
  }
});

test("a form the agent asks for (elicitation) goes to the handler, and its answer back", async () => {
  const w = scenario({ turns: [[{ elicit: { message: "Name the branch", properties: { branch: { type: "string", title: "Branch" } } } }, { stop: "end_turn" }]] });
  const forms: acp.CreateElicitationRequest[] = [];
  const p = await start(spec(w), handlers({
    elicitation: async (r) => (forms.push(r), { action: "accept", content: { branch: "fix-1" } }),
  }), deps([]));
  const { sessionId } = await p.agent.request(acp.methods.agent.session.new, { cwd: root, mcpServers: [] });
  assert.equal((await p.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Go" }] })).stopReason, "end_turn");
  assert.equal(forms.length, 1);
  assert.equal(forms[0].message, "Name the branch");
  assert.equal(forms[0].mode, "form");
  assert.deepEqual(recordOf(w.record).answered, [{ action: "accept", content: { branch: "fix-1" } }]);
});

test("one that SIGTERM doesn't end gets SIGKILL after KILL_AFTER_MS", async () => {
  const w = scenario({ ignoreTerm: true, turns: [[]] });
  const p = await start(spec(w), handlers(), deps([]));
  const exit = exitOf(p);
  const t0 = Date.now();
  p.dispose();
  assert.equal(await exit, "ended");
  assert.ok(Date.now() - t0 >= KILL_AFTER_MS - 50, "not before KILL_AFTER_MS");
  assert.equal(alive(recordOf(w.record).pid), false);
});

test("one that SIGTERM doesn't end is killed as the core exits (process.exit, or an exception nothing caught) right after it ended it", async () => {
  for (const how of ["exit", "throw"]) {
    const w = scenario({ ignoreTerm: true, turns: [[]] });
    const core = spawn(process.execPath, [join(__dirname, "core-exits.js"), FAKE, w.file, how], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    core.stdout.on("data", (d) => (out += d));
    const [code] = await once(core, "exit");
    assert.equal(out, "started\n", how);
    assert.equal(code, how === "exit" ? 0 : 1);
    const pid = recordOf(w.record).pid;
    const t0 = Date.now();
    while (alive(pid) && Date.now() - t0 < 1000) await new Promise((r) => setTimeout(r, 20));
    assert.equal(alive(pid), false, `${how}: still running ${Date.now() - t0} ms after the core exited`);
  }
});

// The fake started by a sh that waits for it: the agent is a child of the process started (npx, OpenCode's own server)
function wrapped(w: Written): ProcessSpec {
  return { machine: HERE, agentId: "fake", argv: ["/bin/sh", "-c", '"$0" "$1"; exit $?', process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: w.file } };
}

test("an agent here leads a process group of its own: its end reaches what it started too (SIGTERM, then SIGKILL after KILL_AFTER_MS), and so does the core's exit", async (t) => {
  const w = scenario({ ignoreTerm: true, turns: [[]] });
  const p = await start(wrapped(w), handlers(), deps([]));
  const fake = recordOf(w.record).pid;
  killAfter(t, () => fake);
  assert.notEqual(fake, (p as any).child.pid, "a child of the sh started");
  const exit = exitOf(p);
  const t0 = Date.now();
  p.dispose();
  assert.equal(await exit, "ended");
  while (alive(fake) && Date.now() - t0 < KILL_AFTER_MS + 2000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(alive(fake), false, "the sh's child ended too");
  assert.ok(Date.now() - t0 >= KILL_AFTER_MS - 50, "SIGKILL after KILL_AFTER_MS: it ignores SIGTERM");
  await allEnded(1000);
  // (the core's exit: the whole group)
  for (const how of ["exit", "throw"]) {
    const v = scenario({ ignoreTerm: true, turns: [[]] });
    const core = spawn(process.execPath, [join(__dirname, "core-exits.js"), FAKE, v.file, how, "wrapped"], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    core.stdout.on("data", (d) => (out += d));
    await once(core, "exit");
    assert.equal(out, "started\n", how);
    const pid = recordOf(v.record).pid;
    killAfter(t, () => pid);
    const t1 = Date.now();
    while (alive(pid) && Date.now() - t1 < 1000) await new Promise((r) => setTimeout(r, 20));
    assert.equal(alive(pid), false, `${how}: the sh's child still runs ${Date.now() - t1} ms after the core exited`);
  }
});

// A process a test started ended as it's done, whatever failed before; not one the test saw end (alive: its number
// may be another process's by then), nor one gone already
function killAfter(t: { after(fn: () => void): void }, pid: () => number): void {
  t.after(() => {
    try {
      if (alive(pid())) process.kill(pid(), "SIGKILL");
    } catch {
      // (gone between the two)
    }
  });
}

test("what an agent here started in the background ends with it", async (t) => {
  const w = scenario({ turns: [[]] });
  const marker = join(root, `sleep-${made}`);
  const p = await start({ ...wrapped(w), argv: ["/bin/sh", "-c", 'sleep 600 & echo $! >"$2"; "$0" "$1"; exit $?', process.execPath, FAKE, marker] }, handlers(), deps([]));
  const sleeper = Number(readFileSync(marker, "utf8"));
  killAfter(t, () => sleeper);
  assert.ok(alive(sleeper));
  const exit = exitOf(p);
  p.dispose();
  await exit;
  const t0 = Date.now();
  while (alive(sleeper) && Date.now() - t0 < 2000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(alive(sleeper), false);
});

test("an agent on a host or in a container is its ssh or engine alone: what that started beside it (a shared connection's master) is never signaled with it", async (t) => {
  const bin = join(root, "bin-master");
  mkdirSync(bin, { recursive: true });
  const w = scenario({ turns: [[]] });
  const marker = join(root, `master-${made}`);
  const ssh = join(bin, "ssh");
  writeFileSync(ssh, `#!/bin/sh\nsleep 600 & echo $! >${shellQuote(marker)}\nFAKE_ACP_SCENARIO=${shellQuote(w.file)} exec ${shellQuote(process.execPath)} ${shellQuote(FAKE)}\n`);
  chmodSync(ssh, 0o755);
  const p = await start({ machine: machineOf("lab"), agentId: "fake", argv: ["some-agent"], env: {} }, handlers(), deps([], undefined, async () => ({ argv: [ssh, "lab"] })));
  const master = Number(readFileSync(marker, "utf8"));
  killAfter(t, () => master);
  const exit = exitOf(p);
  p.dispose();
  assert.equal(await exit, "ended");
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(alive(master), "left as it was");
});

test("allEnded: done once the agents it was told of have ended, or after its time", async () => {
  for (const p of processes.splice(0)) p.dispose(); // (other tests' agents, left running)
  await allEnded(KILL_AFTER_MS + 1000);
  const w = scenario({ turns: [[]] });
  const p = await start(spec(w), handlers(), deps([]));
  const t0 = Date.now();
  await allEnded(100);
  assert.ok(Date.now() - t0 >= 90 && alive(recordOf(w.record).pid), "after its time, with it running");
  const exit = exitOf(p);
  p.dispose();
  await allEnded(5000);
  assert.ok(Date.now() - t0 < KILL_AFTER_MS, "once it ended (on SIGTERM)");
  await exit;
  const t1 = Date.now();
  await allEnded(5000);
  assert.ok(Date.now() - t1 < 50, "at once, with none");
});

test("an SSH client's exit 255 is a lost connection; the same exit of an agent here is a crash", async () => {
  // a host's line, as remote.py --agent-line gives it: an ssh (the test's own, which runs the fake here)
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const w = scenario({ exitCode: 255, turns: [[{ crash: true }]] });
  const ssh = join(bin, "ssh");
  writeFileSync(ssh, `#!/bin/sh\nFAKE_ACP_SCENARIO=${shellQuote(w.file)} exec ${shellQuote(process.execPath)} ${shellQuote(FAKE)}\n`);
  chmodSync(ssh, 0o755);
  const asked: string[][] = [];
  const log: string[] = [];
  const lab = machineOf("lab");
  const p = await start({ machine: lab, agentId: "fake", argv: ["some-agent", "--acp"], env: {} }, handlers(), deps(log, undefined, async (argv) => {
    asked.push(argv);
    return { argv: [ssh, "-T", "lab", "some-agent --acp"] };
  }));
  assert.deepEqual(asked, [["remote.py", "--agent-line", "lab", "some-agent --acp"]]);
  const exit = exitOf(p);
  const { sessionId } = await p.agent.request(acp.methods.agent.session.new, { cwd: "/home/u", mcpServers: [] });
  await assert.rejects(p.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt: [{ type: "text", text: "Go" }] }));
  assert.equal(await exit, "lost");
  assert.deepEqual(log, ["fake on lab: started", "fake on lab: ended (lost)"]);

  const here = await start(spec(scenario({ exitCode: 255, turns: [[{ crash: true }]] })), handlers(), deps([]));
  const hereExit = exitOf(here);
  const s = await here.agent.request(acp.methods.agent.session.new, { cwd: root, mcpServers: [] });
  await assert.rejects(here.agent.request(acp.methods.agent.session.prompt, { sessionId: s.sessionId, prompt: [{ type: "text", text: "Go" }] }));
  assert.equal(await hereExit, "crashed");
});

test("a host the SSH helper gives no line for: lost, with its message", async () => {
  const log: string[] = [];
  const e = await startError(spec(scenario({ turns: [[]] }), machineOf("lab")), deps(log, undefined, async () => ({ message: "lab: Host key verification failed." })));
  assert.equal(e.why, "lost");
  assert.equal(e.message, "lab: Host key verification failed.");
  assert.deepEqual(log, ["fake on lab: ended (lost)"]);
});

// The line filter alone: what passes to the SDK, what's skipped or dropped and counted

async function filtered(chunks: (string | Buffer)[]): Promise<{ f: LineFilter; out: string; noisy: number }> {
  let noisy = 0;
  const f = new LineFilter(() => void noisy++);
  const out: Buffer[] = [];
  f.on("data", (b: Buffer) => void out.push(b));
  for (const c of chunks) f.write(c);
  f.end();
  await once(f, "end");
  return { f, out: Buffer.concat(out).toString(), noisy };
}

test("the filter: a JSON line split across chunks passes whole; text before it is skipped, after it dropped, both counted", async () => {
  const { f, out, noisy } = await filtered([
    "npm warn one\n\n  \r\nnpm warn two\n",
    '{"jsonrpc":"2.0",',
    '"id":1,"result":{"text":"a\\nb"}}\n',
    "a debug line\n",
    '  {"jsonrpc":"2.0","method":"x"}\r\n',
    "an unfinished line",
  ]);
  assert.equal(out, '{"jsonrpc":"2.0","id":1,"result":{"text":"a\\nb"}}\n{"jsonrpc":"2.0","method":"x"}\r\n');
  assert.equal(f.seenMessage, true);
  assert.equal(f.skipped, 2);
  assert.equal(f.dropped, 2); // ("a debug line", and the unfinished last one)
  assert.equal(f.said, "npm warn one");
  assert.equal(noisy, 0);
});

test("the filter: a line of an agent's line there, before any JSON, after a login's banner, in pieces: marked, the rest of it; none after the first message", async () => {
  const { f } = await filtered(["Welcome to lab\n@@talpy-den-", "agent@@ The command sleep wasn't found on lab.\x1b[0m\n", "@@talpy-den-agent@@ second\n"]);
  assert.equal(f.marked, "The command sleep wasn't found on lab.");
  assert.equal(f.said, "Welcome to lab");
  const after = await filtered(['{"jsonrpc":"2.0","method":"x"}\n', "@@talpy-den-agent@@ too late\n"]);
  assert.equal(after.f.marked, null);
  assert.equal((await filtered(["@@talpy-den-agent@@x\n", "x @@talpy-den-agent@@ y\n"])).f.marked, null);
});

test("the filter: a note of an agent's line there, before any JSON, in pieces: noted, neither said nor skipped", async () => {
  const { f, out } = await filtered(["@@talpy-den-", "note@@ no-records\n", '{"jsonrpc":"2.0","method":"x"}\n']);
  assert.deepEqual([f.noted, f.said, f.skipped, f.marked], ["no-records", null, 0, null]);
  assert.equal(out, '{"jsonrpc":"2.0","method":"x"}\n');
  const banner = await filtered(["Welcome to lab\n@@talpy-den-note@@ no-records\nnpm notice\n"]);
  assert.deepEqual([banner.f.noted, banner.f.said, banner.f.skipped], ["no-records", "Welcome to lab", 2]);
});

test("the filter: a very long line before any JSON fails at NOISE_BYTES, and nothing is kept of it but what it said", async () => {
  const chunk = Buffer.alloc(64 * 1024, "a");
  let noisy = 0;
  const f = new LineFilter(() => void noisy++);
  const out: Buffer[] = [];
  f.on("data", (b: Buffer) => void out.push(b));
  for (let i = 0; i < 16; i++) f.write(chunk); // (1 MB, no newline)
  f.write('\n{"jsonrpc":"2.0","id":1,"result":{}}\n'); // (too late)
  f.end();
  await once(f, "end");
  assert.equal(noisy, 1);
  assert.equal(out.length, 0);
  assert.equal(f.seenMessage, false);
  assert.equal(f.said, "a".repeat(199) + "…");
});

test("the filter: before the first message, a line is it only if it's a JSON-RPC object; JSON that isn't is skipped", async () => {
  const { f, out, noisy } = await filtered([
    '{"level":"info","msg":"starting"}\n',
    "[1,2]\n",
    "{not json at all\n",
    '{"jsonrpc":"2.0","id":1,',
    '"result":{}}\n',
    '{"level":"debug"}\n', // (after it: JSON passes as it comes, for the SDK to judge)
  ]);
  assert.equal(out, '{"jsonrpc":"2.0","id":1,"result":{}}\n{"level":"debug"}\n');
  assert.equal(f.seenMessage, true);
  assert.equal(f.skipped, 3);
  assert.equal(f.said, '{"level":"info","msg":"starting"}');
  assert.equal(noisy, 0);
});

test("the filter: a line that may be the first message is held only up to NOISE_BYTES", async () => {
  let noisy = 0;
  const f = new LineFilter(() => void noisy++);
  const out: Buffer[] = [];
  f.on("data", (b: Buffer) => void out.push(b));
  f.write('{"jsonrpc":"2.0","id":1,"result":{"text":"');
  for (let i = 0; i < 16; i++) f.write(Buffer.alloc(64 * 1024, "a")); // (1 MB, no newline)
  f.write('"}}\n');
  f.end();
  await once(f, "end");
  assert.equal(noisy, 1);
  assert.equal(out.length, 0);
  assert.equal(f.seenMessage, false);
});

test("the filter: what it said leaves out terminal escapes (a link's, a colour's)", async () => {
  const { f } = await filtered(["\u001b]8;;https://example.com/install\u0007\u001b[1mInstall it\u001b[0m\u001b]8;;\u001b\\ first\n"]);
  assert.equal(f.said, "Install it first");  // (one never ended: what it would set, left out, to the next escape or the line's end)
  assert.equal((await filtered(["\u001b]0;secret title\u001b[1mInstall it\n"])).f.said, "Install it");
  assert.equal((await filtered(["Install it\u001b]8;;https://example.com/x\n"])).f.said, "Install it");
});

// (a direction override would show "Install gpj.exe" as "Install exe.jpg": what reorders, hides or blanks out text, out)
test("the filter: what it said leaves out what reorders or hides text (direction marks, overrides, zero widths)", async () => {
  const { f } = await filtered(["Install \u202egpj.exe\u202c now\u200b\u2066!\u2069\u061c\u200f\n"]);
  assert.equal(f.said, "Install gpj.exe now!");
});

test("the filter: more than NOISE_LINES lines before any JSON fail once", async () => {
  const { f, out, noisy } = await filtered([Array.from({ length: NOISE_LINES + 1 }, (_, i) => `line ${i}\n`).join(""), '{"id":1}\n']);
  assert.equal(noisy, 1);
  assert.equal(out, "");
  assert.equal(f.seenMessage, false);
});

// (real time)
async function until(what: () => boolean, ms = 10000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail("it never happened");
    await new Promise((done) => setTimeout(done, 10));
  }
}
