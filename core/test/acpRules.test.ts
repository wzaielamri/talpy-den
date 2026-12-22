// What you allowed other agents, taken back from the Permissions tab (core/src/agents/acp/rules.ts): your yeses to start
// one, and a rule of GitHub Copilot's own list, which goes out of its file only while Talpy Den's Copilot there doesn't
// run (ended first, asked first with chats at work, or waited for) and, with one outside, only when you say so. The
// agents' host is a real one with the fake agent (test/support/fakeAcpAgent.ts); week.py's side is a stand-in that
// notes what ran as it was asked to write.

import * as assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { AcpHost } from "../src/agents/acp/host";
import { Consent } from "../src/agents/acp/consent";
import { HERE } from "../src/agents/acp/machine";
import { AgentRules, CHECK_AGAIN, COPILOT, REVOKE_ANYWAY, STOP_AND_REVOKE, Waits, WHEN_DONE } from "../src/agents/acp/rules";
import type { FakeScenario } from "./support/fakeAcpAgent";

const FAKE = join(__dirname, "fake-acp-agent.js");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-rules-"));
const hosts: AcpHost[] = [];
after(() => {
  for (const h of hosts) h.dispose();
  rmSync(root, { recursive: true, force: true });
});

const RULE = "0123456789ab";
const WHERE = "~/.copilot/permissions-config.json";
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
async function until(what: () => boolean, ms = 10000): Promise<void> {
  for (const end = Date.now() + ms; !what(); await sleep(10)) if (Date.now() > end) assert.fail(`not within ${ms} ms`);
}

let made = 0;
// The tab's rules with a host of its own: answers: what you press, in order; running: whether a Copilot runs outside
function setUp(answers: (string | undefined)[] = [], more: { running?: boolean | null; turns?: FakeScenario["turns"]; ignoreTerm?: boolean } = {}) {
  const dir = join(root, String(++made));
  mkdirSync(dir);
  const host = new AcpHost({ env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson: async () => null, stateDir: join(dir, "state"), log: () => undefined });
  hosts.push(host);
  const go = join(dir, "go"), record = join(dir, "record.jsonl"), scenario = join(dir, "scenario.json");
  writeFileSync(scenario, JSON.stringify({ record, ignoreTerm: more.ignoreTerm, turns: more.turns ?? [[{ say: "Hi" }, { untilFile: go }]] }));
  const pids = () => (existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).flatMap((l) => l.pid ?? []) : []) as number[];
  const there = { running: more.running === undefined ? (false as boolean | null) : more.running, rules: [{ id: RULE, title: "Read files" }], problem: "" };
  const calls: string[][] = [];
  const writes: { argv: string[]; ran: number[] }[] = []; // (ran: Talpy Den's Copilots that ran as it wrote)
  const asked: { text: string; detail: string; buttons: string[] }[] = [];
  const state = { onWrite: undefined as (() => void | Promise<void>) | undefined, host: host as AcpHost | undefined };
  const waits = new Waits();
  const consentFile = join(dir, "agent-consent.json");
  const rules = new AgentRules({
    host: () => state.host, consentFile, waits, backMs: 30,
    ask: async (text, detail, ...buttons) => (asked.push({ text, detail, buttons }), answers.shift()),
    helper: async (argv) => {
      calls.push(argv);
      if (!argv.includes("--revoke")) return { ok: true, message: "", running: there.running, copilot: { where: WHERE, problem: there.problem, rules: there.rules } };
      if (there.running !== false && !argv.includes("--anyway")) return { ok: false, running: there.running, outside: true, message: "runs" };
      writes.push({ argv, ran: pids().filter(alive) });
      await state.onWrite?.();
      there.rules = there.rules.filter((r) => r.id !== argv[argv.indexOf("--revoke") + 1]);
      return { ok: true, message: `Revoked: Read files (${WHERE})`, running: there.running };
    },
  });
  const start = async (text?: string) => {
    const r = await host.start({ machine: HERE, agent: COPILOT, cwd: root, launch: { kind: "custom", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" }, ...(text ? { text } : {}) });
    assert.ok(r.ok, r.ok ? "" : r.message);
    if (text) await until(() => host.chat(r.key)?.state.state === "working");
    return r.key;
  };
  return { host, rules, waits, there, calls, writes, asked, start, pids, state, consentFile, go: () => writeFileSync(go, "") };
}

test("nothing of Talpy Den's runs: it's written, with no question", async () => {
  const s = setUp();
  s.state.host = undefined;
  assert.deepEqual(await s.rules.revoke(RULE, ""), { ok: true, message: `Revoked: Read files (${WHERE})` });
  assert.deepEqual(s.writes[0].argv, ["week.py", "--agent", "github-copilot-cli", "--revoke", RULE]);
  assert.equal(s.asked.length, 0);
});

test("an idle Copilot of Talpy Den's has exited before the write, one that ignores SIGTERM too, and none starts till it's done", async () => {
  for (const ignoreTerm of [false, true]) {
    const s = setUp([], { ignoreTerm });
    const key = await s.start();
    const [pid] = s.pids();
    s.host.showing(key); // (a window shows it)
    let sent: Promise<unknown> | undefined;
    s.state.onWrite = async () => {
      sent = s.host.start({ machine: HERE, agent: COPILOT, cwd: root, launch: { kind: "custom", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: join(root, String(made), "scenario.json") }, needsYes: false, shown: "fake" } });
      await sleep(150);
      assert.equal(s.pids().length, 1, "a chat started meanwhile waits");
    };
    assert.equal((await s.rules.revoke(RULE, "")).ok, true);
    assert.deepEqual(s.writes.map((w) => w.ran), [[]]);
    assert.deepEqual(s.writes[0].argv.slice(-2), ["--own", String(pid)]);
    assert.equal(s.asked.length, 0);
    await sent;
    assert.equal(s.pids().length, 2, "then it starts");
    assert.ok(s.host.chat(key), "the chat stays");
  }
});

test("a rule that isn't in its list (made up by the page, or gone) stops, asks and writes nothing", async () => {
  const s = setUp();
  await s.start("Work");
  assert.deepEqual(await s.rules.revoke("ffffffffffff", ""), { ok: false, message: `That rule isn't in ${WHERE} any more` });
  s.there.problem = `${WHERE} couldn't be read: it is a link to another file`;
  assert.deepEqual(await s.rules.revoke(RULE, ""), { ok: false, message: s.there.problem });
  assert.deepEqual([s.asked.length, s.writes.length, s.host.chats()[0].state.state], [0, 0, "working"]);
});

test("a chat at work: Cancel changes nothing, Stop and Revoke stops it first", async () => {
  const s = setUp([undefined, STOP_AND_REVOKE]);
  const key = await s.start("Fix the tests");
  assert.deepEqual(await s.rules.revoke(RULE, ""), { ok: false, message: "" });
  assert.equal(s.asked[0].text, "1 chat with GitHub Copilot is at work on this computer");
  assert.match(s.asked[0].detail, /“Fix the tests”/);
  assert.deepEqual(s.asked[0].buttons, [STOP_AND_REVOKE, WHEN_DONE]);
  assert.deepEqual([s.writes.length, s.host.chat(key)?.state.state], [0, "working"]);
  assert.equal((await s.rules.revoke(RULE, "")).ok, true);
  assert.deepEqual(s.writes.map((w) => w.ran), [[]]);
  assert.notEqual(s.host.chat(key)?.state.state, "working");
});

test("When They're Done: it waits, and is written once none works", async () => {
  const s = setUp([WHEN_DONE]);
  await s.start("One");
  await s.start("Two");
  assert.deepEqual(await s.rules.revoke(RULE, ""), { ok: false, message: "" });
  assert.deepEqual(s.waits.waits, [{ id: RULE, host: "", chats: 2 }]);
  await sleep(50);
  assert.equal(s.writes.length, 0);
  s.go();
  await until(() => s.waits.notes.length > 0);
  assert.deepEqual(s.waits.notes, [{ id: RULE, host: "", ok: true, message: `Revoked: Read files (${WHERE})` }]);
  assert.deepEqual([s.waits.waits, s.writes.map((w) => w.ran), s.asked.length], [[], [[]], 1]);
});

test("When They're Done: a chat that starts again meanwhile is waited for too; one queued goes first", async () => {
  const s = setUp([WHEN_DONE]);
  const key = await s.start("One");
  await s.rules.revoke(RULE, "");
  await s.host.send(key, "And this"); // (queued: it goes as the turn ends)
  let seen = 0;
  const listener = s.host.events(() => {
    const said = s.host.chat(key)?.state.entries.filter((e) => e.kind === "you").length ?? 0;
    if (said > seen) seen = said;
  });
  s.go();
  await until(() => s.writes.length > 0);
  listener.dispose();
  assert.equal(seen, 2, "both messages went before it");
  assert.deepEqual(s.writes[0].ran, []);
});

test("When They're Done, canceled, or Talpy Den quit first: nothing is written", async () => {
  const s = setUp([WHEN_DONE, WHEN_DONE]);
  await s.start("One");
  await s.rules.revoke(RULE, "");
  assert.equal(s.waits.cancel(RULE, ""), true);
  assert.equal(s.waits.cancel(RULE, ""), false);
  s.go();
  await until(() => s.host.chats()[0].state.state !== "working");
  await sleep(50);
  assert.deepEqual([s.writes.length, s.waits.waits], [0, []]);

  const q = setUp([WHEN_DONE]);
  await q.start("One");
  await q.rules.revoke(RULE, "");
  q.host.dispose();
  q.state.host = undefined;
  await sleep(100);
  assert.equal(q.writes.length, 0);
});

test("Talpy Den quits while a question is open, or as Copilot ends: nothing is written", async () => {
  const s = setUp([], { running: true });
  await s.start();
  const rules = s.rules.revoke(RULE, "");
  s.host.dispose();
  s.state.host = undefined;
  assert.equal((await rules).ok, false);
  const e = setUp([], { ignoreTerm: true });
  await e.start();
  const going = e.rules.revoke(RULE, "");
  await sleep(100);
  e.host.dispose();
  assert.deepEqual(await going, { ok: false, message: "Talpy Den is closing." });
  assert.equal(s.writes.length + e.writes.length, 0);
});

test("a Copilot outside Talpy Den: each answer", async () => {
  const s = setUp([undefined, CHECK_AGAIN, undefined, CHECK_AGAIN, REVOKE_ANYWAY], { running: true });
  assert.deepEqual(await s.rules.revoke(RULE, ""), { ok: false, message: "" });
  assert.equal(s.asked[0].text, "GitHub Copilot also runs outside Talpy Den on this computer");
  assert.deepEqual(s.asked[0].buttons, [CHECK_AGAIN, REVOKE_ANYWAY]);
  assert.deepEqual(await s.rules.revoke(RULE, ""), { ok: false, message: "" });
  assert.equal(s.asked.length, 3, "checked again, asked again");
  assert.equal(s.writes.length, 0);
  assert.equal((await s.rules.revoke(RULE, "")).ok, true);
  assert.ok(s.writes[0].argv.includes("--anyway"));
  await sleep(100);
  assert.deepEqual(s.waits.notes, [], "it stayed out");
  // (ended by you before Check Again: no more questions)
  const t = setUp([CHECK_AGAIN], { running: true });
  const revoked = t.rules.revoke(RULE, "");
  t.there.running = false;
  assert.equal((await revoked).ok, true);
});

test("a rule that came back after Revoke Anyway is said; where it can't be told, the question says so", async () => {
  const s = setUp([REVOKE_ANYWAY], { running: null });
  s.state.onWrite = () => void setTimeout(() => s.there.rules.push({ id: RULE, title: "Read files" }), 5);
  assert.equal((await s.rules.revoke(RULE, "")).ok, true);
  assert.equal(s.asked[0].text, "Talpy Den can't tell whether Copilot runs there");
  await until(() => s.waits.notes.length > 0);
  assert.equal(s.waits.notes[0].ok, false);
  assert.match(s.waits.notes[0].message, /^“Read files” came back/);
});

test("one that waited changes nothing when a Copilot runs outside by then", async () => {
  const s = setUp([WHEN_DONE]);
  await s.start("One");
  await s.rules.revoke(RULE, "");
  s.there.running = true;
  s.go();
  await until(() => s.waits.notes.length > 0);
  assert.equal(s.waits.notes[0].ok, false);
  assert.match(s.waits.notes[0].message, /still allowed/);
  assert.equal(s.writes.length, 0);
});

test("on a host: its own file and processes", async () => {
  const s = setUp();
  const names = ["ab".repeat(16)];
  const order: string[] = [];
  s.state.host = {
    atWorkThere: () => [], usedThere: () => false, namesThere: (m: unknown) => (assert.deepEqual(m, { kind: "remote", ident: "lab" }), names),
    without: async (_m: unknown, _a: unknown, may: () => boolean, work: (n: string[]) => Promise<unknown>) => (order.push(`ended ${may()}`), work(names)),
  } as unknown as AcpHost;
  assert.equal((await s.rules.revoke(RULE, "lab")).ok, true);
  assert.deepEqual(s.calls, [["week.py", "--agent", "github-copilot-cli", "--own", names[0], "--on", "lab"],
    ["week.py", "--agent", "github-copilot-cli", "--revoke", RULE, "--own", names[0], "--on", "lab"]]);
  assert.deepEqual(order, ["ended true"]);
});

test("your yeses: each listed, and taken back one by one", async () => {
  const s = setUp();
  const c = new Consent(s.consentFile);
  c.allow("gemini", "1.0.0", "npx", ["NODE_OPTIONS", "GEMINI_MODEL"]);
  c.allow("goose", "", "custom", ["HTTPS_PROXY"]);
  c.allow("goose", "", "custom", []); // (the same one)
  c.allow("codex-acp", "2.0.0", "custom", ["OLLAMA_HOST"]); // (nothing it was asked for)
  c.allowCommand("goose", "/opt/x/goose");
  const yeses = s.rules.yeses();
  assert.deepEqual(yeses.map((y) => [y.agent, y.title, y.place]), [
    ["acp:gemini", "Run Gemini CLI with npx, with NODE_OPTIONS set", "Talpy Den, on every machine (version 1.0.0)"],
    ["acp:goose", "Start goose with HTTPS_PROXY set", "Talpy Den, on every machine"],
    ["acp:goose", "Start goose from /opt/x/goose", "Talpy Den, on every machine"]]);
  assert.ok(yeses.every((y) => /^[0-9a-f]{12}$/.test(y.id) && y.kind === "start"));
  assert.deepEqual(await s.rules.revoke(yeses[0].id, ""), { ok: true, message: "Revoked: Run Gemini CLI with npx, with NODE_OPTIONS set" });
  assert.equal(c.allowed("gemini", "1.0.0", "npx", []), false, "its Settings card reads the same");
  assert.deepEqual(s.rules.yeses().map((y) => y.id), yeses.slice(1).map((y) => y.id));
  assert.equal(s.calls.length, 0, "no agent's file is looked at");
});

test("the tab's data: Copilot's rules among each machine's, and what isn't listed", () => {
  const s = setUp();
  const rule = { id: RULE, kind: "read", value: "", title: "Read files", place: "chats in ~/webapp", where: WHERE, shared: false, change: "takes it out" };
  const data = s.rules.merged({
    ok: true, generatedAt: 1, from: "", to: "", prompts: null, granted: [], copilot: { where: WHERE, problem: "", more: true, rules: [rule] },
    hosts: [{ host: "lab", ok: true, error: "", granted: [], copilot: { where: WHERE, problem: "x couldn't be read", more: false, rules: [] } }, { host: "web", ok: false, error: "no" }],
  } as unknown as Parameters<AgentRules["merged"]>[0]);
  assert.deepEqual(data.granted, [{ ...rule, added: false, agent: COPILOT, agentName: "GitHub Copilot" }]);
  assert.match(data.agentNotes![0], /more than one repository/);
  assert.deepEqual(data.hosts![0].agentNotes, ["GitHub Copilot's own rules aren't listed: x couldn't be read."]);
  assert.equal("copilot" in data || "yeses" in data || "copilot" in data.hosts![0], false);
});
