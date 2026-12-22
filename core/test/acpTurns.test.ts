// The other agents' turns the Recap counts (core/src/agents/acp/turnLog.ts, agent-turns.jsonl): the ACP host writes a
// line as each turn ends, however it ends, with the times it waited for your answer; none for a replayed history. A
// line that can't be written changes nothing for the chat, and the file is cut to its newest half once it's too big.

import * as assert from "node:assert/strict";
import fs from "node:fs";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { acpId } from "../src/agents";
import { chatIdOf } from "../src/agents/acp/ids";
import { AcpHost, type HostEvent } from "../src/agents/acp/host";
import { HERE, machineOf } from "../src/agents/acp/machine";
import type { Launch } from "../src/agents/acp/registry";
import { TurnLog, TURNS_FILE, WAITS_MAX, type LoggedTurn } from "../src/agents/acp/turnLog";
import { shellQuote } from "../src/shared/model";
import type { FakeScenario } from "./support/fakeAcpAgent";

const FAKE = join(__dirname, "fake-acp-agent.js");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-turns-"));
const GEMINI = acpId("gemini");
const ALLOW = { optionId: "allow", name: "Allow", kind: "allow_once" };
const REJECT = { optionId: "reject", name: "Reject", kind: "reject_once" };
const hosts: AcpHost[] = [];
after(() => {
  for (const h of hosts) h.dispose();
  rmSync(root, { recursive: true, force: true });
});

let made = 0;
const scenario = (s: FakeScenario): string => {
  const file = join(root, `scenario-${++made}.json`);
  writeFileSync(file, JSON.stringify(s));
  return file;
};
const launchOf = (file: string): Launch => ({ kind: "custom", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: file }, needsYes: false, shown: "fake" });
async function until(what: () => boolean, ms = 15000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail(`not within ${ms} ms`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

// A host with a clock of the test's own (at: moved by hand), its state folder and its log
function hostOf(over: Partial<ConstructorParameters<typeof AcpHost>[0]> = {}) {
  const log: string[] = [];
  const events: HostEvent[] = [];
  const stateDir = join(root, `state-${++made}`);
  const clock = { at: 1_000_000 };
  const h = new AcpHost({
    env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson: async () => null, stateDir, log: (m) => void log.push(m), now: () => clock.at, ...over,
  });
  hosts.push(h);
  h.events((e) => void events.push(e));
  const file = join(stateDir, TURNS_FILE);
  const lines = (): LoggedTurn[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LoggedTurn) : []);
  const asks = () => events.flatMap((e) => (e.type === "ask" ? [e.ask] : []));
  const state = (key: string) => h.chat(key)!.state.state;
  return { h, log, clock, file, lines, asks, state };
}

async function started(h: AcpHost, file: string, machine = HERE): Promise<string> {
  const r = await h.start({ machine, agent: GEMINI, cwd: root, launch: launchOf(file) });
  assert.ok(r.ok, r.ok ? "" : r.message);
  return r.key;
}

test("a turn that ends writes one line: its chat, its times, and each time it waited for your answer", async () => {
  const w = scenario({ sessionId: "sess-1", turns: [[{ ask: { toolCallId: "t1", options: [ALLOW, REJECT] } }, { ask: { toolCallId: "t2", options: [ALLOW, REJECT] } }, { say: "secret words" }]] });
  const { h, clock, file, lines, asks, state } = hostOf();
  const key = await started(h, w);
  await h.send(key, "Fix the login\nand its test");
  await until(() => asks().length === 1);
  clock.at += 5000;
  h.answer(asks()[0].id, "allow");
  await until(() => asks().length === 2);
  clock.at += 7000;
  h.answer(asks()[1].id, "allow");
  await until(() => state(key) === "idle" && lines().length === 1);
  assert.deepEqual(lines(), [{
    v: 1, machine: "", agent: "acp:gemini", name: "Gemini CLI", chat: chatIdOf("sess-1"), title: h.chat(key)!.state.title ?? "Fix the login", cwd: root,
    start: 1_000_000, end: 1_012_000, waits: [[1_000_000, 1_005_000], [1_005_000, 1_012_000]], stop: "end_turn",
  }]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file, "utf8").includes("secret words"), "nothing the agent said");
});

test("each way a turn ends has its line: stopped, no answer to a Stop, failed, closed, the agent's end, the core's", async () => {
  const hold = join(root, "never");
  const stops: Record<string, string> = {};
  const one = async (turn: FakeScenario["turns"][0], end: (h: AcpHost, key: string) => Promise<unknown> | void, over = {}) => {
    const { h, clock, lines } = hostOf(over);
    const key = await started(h, scenario({ turns: [turn] }));
    await h.send(key, "go");
    await until(() => h.chat(key)!.state.entries.some((e) => e.kind === "reply"));
    clock.at += 4000;
    await end(h, key);
    await until(() => lines().length > 0);
    await new Promise((done) => setTimeout(done, 100)); // (a second line for it would come by now)
    assert.equal(lines().length, 1);
    assert.deepEqual([lines()[0].start, lines()[0].end], [1_000_000, 1_004_000]);
    return lines()[0].stop;
  };
  const say = { say: "On it." };
  stops.stopped = await one([say, { waitCancel: true }], (h, key) => h.cancel(key));
  stops.silent = await one([say, { untilFile: hold }], (h, key) => h.cancel(key), { stopTimeoutMs: 50 });
  stops.closed = await one([say, { waitCancel: true }], (h, key) => h.close(key));
  stops.core = await one([say, { untilFile: hold }], (h) => h.dispose());
  assert.deepEqual(stops, { stopped: "cancelled", silent: "cancelled", closed: "cancelled", core: "ended" });

  const failed = hostOf();
  await failed.h.send(await started(failed.h, scenario({ turns: [[{ fail: "no more quota" }]] })), "go");
  await until(() => failed.lines().length === 1);
  assert.equal(failed.lines()[0].stop, "error");
  assert.ok(!readFileSync(failed.file, "utf8").includes("quota"));

  const crashed = hostOf();
  await crashed.h.send(await started(crashed.h, scenario({ turns: [[{ askLate: { toolCallId: "t1", options: [ALLOW] } }, { crash: true }]] })), "go");
  await until(() => crashed.lines().length === 1);
  assert.equal(crashed.lines()[0].stop, "ended");
});

test("a queued message's turn has a line of its own; a replayed history has none", async () => {
  const go = join(root, "go-queued");
  const w = scenario({ loadSession: true, history: [{ you: "before" }, { say: "answered before" }], turns: [[{ untilFile: go }, { say: "one" }], [{ say: "two" }]] });
  const { h, clock, lines, state } = hostOf();
  const r = await h.open(HERE, GEMINI, "sess-old", root, launchOf(w));
  assert.ok(r.ok, r.message);
  await h.send(r.key!, "first");
  assert.equal((await h.send(r.key!, "second")).ok, true);
  clock.at += 1000;
  writeFileSync(go, "");
  await until(() => lines().length === 2 && state(r.key!) === "idle");
  assert.deepEqual(lines().map((l) => [l.start, l.end]), [[1_000_000, 1_001_000], [1_001_000, 1_001_000]], "the replay before them: no line");
});

test("half an hour without a word from the agent, no tool at work and nothing asked, isn't work: the turn's pauses", async () => {
  const go = join(root, "go-asleep");
  const w = scenario({ turns: [[{ say: "one" }, { untilFile: go }, { say: "two" }]] });
  const { h, clock, lines } = hostOf();
  const key = await started(h, w);
  await h.send(key, "go");
  await until(() => h.chat(key)!.state.entries.some((e) => e.kind === "reply"));
  clock.at += 8 * 3600_000; // (the computer slept)
  writeFileSync(go, "");
  await until(() => lines().length === 1);
  assert.deepEqual((lines()[0] as { pauses?: number[][] }).pauses, [[1_000_000, 29_800_000]]);
});

test("a clock set back while the agent works: the turn still counts, with no time of its own", async () => {
  const go = join(root, "go-clock");
  const { h, clock, lines } = hostOf();
  const key = await started(h, scenario({ turns: [[{ say: "one" }, { untilFile: go }, { say: "two" }]] }));
  await h.send(key, "go");
  await until(() => h.chat(key)!.state.entries.some((e) => e.kind === "reply"));
  clock.at -= 3600_000;
  writeFileSync(go, "");
  await until(() => lines().length === 1);
  assert.deepEqual([lines()[0].start, lines()[0].end, lines()[0].pauses], [1_000_000, 1_000_000, undefined]);
});

test("chats on two hosts and in a container: each line with its machine, in the file here", async () => {
  const w = scenario({ turns: [[{ say: "Hi." }]] });
  const command = `FAKE_ACP_SCENARIO=${shellQuote(w)} exec ${shellQuote(process.execPath)} ${shellQuote(FAKE)}`;
  const { h, lines } = hostOf({ backendJson: async () => ({ argv: ["sh", "-c", command] }) });
  for (const ident of ["lab", "gpu-box", "docker:web@lab"]) {
    const r = await h.start({ machine: machineOf(ident), agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
    assert.ok(r.ok, r.ok ? "" : r.message);
  }
  await until(() => lines().length === 3);
  assert.deepEqual(lines().map((l) => [l.machine, l.cwd]).sort(), [["docker:web@lab", "/srv/app"], ["gpu-box", "/srv/app"], ["lab", "/srv/app"]]);
});

const turn = (n: number, more: Partial<LoggedTurn> = {}): LoggedTurn =>
  ({ v: 1, machine: "", agent: "acp:gemini", name: "Gemini CLI", chat: `c${n}`, title: "t", cwd: "/home/me/app", start: n, end: n + 1, waits: [], stop: "end_turn", ...more });

test("lines that can't be written are dropped, never thrown: the log says so once, without the path", () => {
  const dir = join(root, "not-a-folder");
  writeFileSync(dir, "");
  const log: string[] = [];
  const t = new TurnLog(join(dir, TURNS_FILE), (m) => void log.push(m));
  t.add(turn(1));
  t.add(turn(2));
  assert.deepEqual(log, ["agent turns: a turn can't be written for the Recap (EEXIST)"]);
});

test("a file past its size keeps its newest half, cut at a line, at a core's first turn; many waits are bounded", () => {
  const dir = join(root, "big");
  mkdirSync(dir);
  const file = join(dir, TURNS_FILE);
  for (let n = 1; n <= 100; n++) appendFileSync(file, JSON.stringify(turn(n)) + "\n");
  const size = statSync(file).size;
  const t = new TurnLog(file, () => undefined, size - 1);
  t.add(turn(101, { waits: Array.from({ length: WAITS_MAX + 5 }, (_, i) => [i, i] as [number, number]) }));
  const kept = readFileSync(file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as LoggedTurn);
  assert.equal(kept.at(-1)!.chat, "c101");
  assert.equal(kept.at(-1)!.waits.length, WAITS_MAX);
  assert.ok(kept.length > 45 && kept.length < 55, `${kept.length} lines kept`);
  assert.equal(kept[0].start, 101 - kept.length + 1, "none missing among them");
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

// Two windows' cores at once, each with its first turn of the day: one cuts the file while the other does
test("a file another core cut meanwhile is left as that one wrote it, and still gets the line", (t) => {
  const dir = join(root, "two");
  mkdirSync(dir);
  const file = join(dir, TURNS_FILE);
  for (let n = 1; n <= 100; n++) appendFileSync(file, JSON.stringify(turn(n)) + "\n");
  const max = statSync(file).size - 1;
  const write = fs.writeFileSync;
  t.mock.method(fs, "writeFileSync", ((path: string, ...rest: [Buffer]) => {
    t.mock.restoreAll();
    new TurnLog(file, () => undefined, max).add(turn(101)); // (the other core, start to end)
    write(path, ...rest);
  }) as typeof fs.writeFileSync);
  const log: string[] = [];
  new TurnLog(file, (m) => void log.push(m), max).add(turn(102));
  const kept = readFileSync(file, "utf8").trimEnd().split("\n").map((l) => (JSON.parse(l) as LoggedTurn).chat);
  assert.deepEqual([kept.slice(-3), log], [["c100", "c101", "c102"], []]);
  assert.ok(kept.length > 45 && kept.length < 55, `${kept.length} lines kept`);
  assert.deepEqual(fs.readdirSync(dir), [TURNS_FILE], "no temp file left");
});

test("after a line that couldn't be written whole, the next one has a line of its own", (t) => {
  const dir = join(root, "full");
  mkdirSync(dir);
  const file = join(dir, TURNS_FILE);
  const log = new TurnLog(file, () => undefined);
  log.add(turn(1));
  const append = fs.appendFileSync;
  t.mock.method(fs, "appendFileSync", ((path: string, text: string) => { // (the disk is full: a part of it went)
    append(path, text.slice(0, 20));
    throw Object.assign(new Error("no space"), { code: "ENOSPC" });
  }) as typeof fs.appendFileSync);
  log.add(turn(2));
  t.mock.restoreAll();
  log.add(turn(3));
  const lines = readFileSync(file, "utf8").trimEnd().split("\n");
  assert.deepEqual([lines.length, (JSON.parse(lines[2]) as LoggedTurn).chat], [3, "c3"]);
});
