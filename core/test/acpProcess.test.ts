// One coding agent's process (core/src/agents/acp/process.ts): started on its machine, its stdout through the line
// filter into the ACP SDK's client, initialized; how it ends, and what reaches the log. The agent is the fake one
// (test/support/fakeAcpAgent.ts, bundled as out/test/fake-acp-agent.js), playing a scenario written to a temp file.

import * as assert from "node:assert/strict";
import { once } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import * as acp from "@agentclientprotocol/sdk";
import { HERE, machineOf, type Machine, type MachineDeps } from "../src/agents/acp/machine";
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

// What the fake recorded: its pid, and each message it got, as it came
function recordOf(file: string): { pid: number; got: Record<string, any>[] } {
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { pid: lines.find((l) => "pid" in l)?.pid, got: lines.filter((l) => "got" in l).map((l) => l.got) };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function spec(w: Written, machine: Machine = HERE): ProcessSpec {
  return { machine, agentId: "fake", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: w.file } };
}

function deps(log: string[], initTimeoutMs?: number, backendJson: MachineDeps["backendJson"] = async () => null) {
  return { env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson, log: (m: string) => void log.push(m), initTimeoutMs };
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
  const e = await startError(spec(w), deps([], 500));
  assert.equal(e.why, "not-acp");
  assert.ok(Date.now() - t0 >= 450, "at the timeout");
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
});

test("an agent that doesn't answer in time: timeout, and the process is gone", async () => {
  const w = scenario({ initDelayMs: 20000, turns: [[]] });
  const log: string[] = [];
  const e = await startError(spec(w), deps(log, 500));
  assert.equal(e.why, "timeout");
  assert.equal(e.said, null);
  assert.equal(alive(recordOf(w.record).pid), false);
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
  assert.equal(f.seenJson, true);
  assert.equal(f.skipped, 2);
  assert.equal(f.dropped, 2); // ("a debug line", and the unfinished last one)
  assert.equal(f.said, "npm warn one");
  assert.equal(noisy, 0);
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
  assert.equal(f.seenJson, false);
  assert.equal(f.said, "a".repeat(199) + "…");
});

test("the filter: more than NOISE_LINES lines before any JSON fail once", async () => {
  const { f, out, noisy } = await filtered([Array.from({ length: NOISE_LINES + 1 }, (_, i) => `line ${i}\n`).join(""), '{"id":1}\n']);
  assert.equal(noisy, 1);
  assert.equal(out, "");
  assert.equal(f.seenJson, false);
});

// (real time)
async function until(what: () => boolean, ms = 10000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail("it never happened");
    await new Promise((done) => setTimeout(done, 10));
  }
}
