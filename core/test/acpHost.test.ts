// The ACP host (core/src/agents/acp/host.ts): its agent processes (one per machine, agent and environment, shared by
// that agent's chats, ended a while after its last chat went idle), its chats (started, opened again, sent to, a
// message sent while the agent works queued till its turn ends, handed back after a Stop, a failed turn or the agent's
// end), the agent's asks (permission prompts and forms: the
// first answer wins), what happens when the agent dies mid-turn, and what reaches the log. The agent is the fake one
// (test/support/fakeAcpAgent.ts, bundled as out/test/fake-acp-agent.js), playing a scenario written to a temp file;
// its record says what it was sent. And Consent (consent.ts): the yeses a package runner's launch, or a risky
// environment override, needs. (The forms' questions and answers: acpForms.test.ts.)

import * as assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { acpId } from "../src/agents";
import { Consent, CONSENT_FILE, RISKY_ENV } from "../src/agents/acp/consent";
import { AcpHost, processKeyOf, recordsLine, type HostEvent } from "../src/agents/acp/host";
import { HERE, machineOf } from "../src/agents/acp/machine";
import { RECORDS_FILE } from "../src/agents/acp/records";
import { registryAgent, type Launch } from "../src/agents/acp/registry";
import { chatIdOf, chatKeyOf } from "../src/agents/acp/ids";
import { sessionOf } from "../src/agents/acp/status";
import { shellQuote } from "../src/shared/model";
import { formAskedAgain, formNowOf, type FormSent } from "../src/shared/pane";
import type { Answers, Session } from "../src/shared/types";
import type { FakeScenario } from "./support/fakeAcpAgent";

const FAKE = join(__dirname, "fake-acp-agent.js");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-host-"));
const hosts: AcpHost[] = [];
const GEMINI = acpId("gemini"); // ("Gemini CLI" in the registry)

// Whatever a test left (it failed midway): its hosts disposed, each fake it started ended by the pids it recorded, and
// the temp folder gone
after(() => {
  for (const h of hosts) h.dispose();
  for (let n = 1; n <= made; n++) {
    const file = join(root, `record-${n}.jsonl`);
    if (!existsSync(file)) continue;
    for (const pid of recordOf(file).pids) if (alive(pid)) process.kill(pid, "SIGKILL");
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

// What the fake recorded: each process's pid as it started (and its environment's recordEnv), each message it got, as
// it came, and each answer to a form, a link or an askLate it sent
function recordOf(file: string): { pids: number[]; envs: unknown[]; got: Record<string, any>[]; answered: unknown[] } {
  if (!existsSync(file)) return { pids: [], envs: [], got: [], answered: [] };
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const of = (key: string) => lines.filter((l) => key in l).map((l) => l[key]);
  return { pids: of("pid"), envs: of("env"), got: of("got"), answered: of("answered") };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function until(what: () => boolean, ms = 15000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail(`not within ${ms} ms`);
    await sleep(10);
  }
}

// The fake as a launch: your own command (no yes needed), its scenario in its environment
function launchOf(w: Written, kind: Launch["kind"] = "custom"): Launch {
  return { kind, argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: w.file }, needsYes: kind === "npx" || kind === "uvx", shown: "fake" };
}

let hostsMade = 0;

// A host of the test's own: its state folder in the temp folder, its log and its events kept
function hostOf(over: Partial<ConstructorParameters<typeof AcpHost>[0]> = {}) {
  const log: string[] = [];
  const events: HostEvent[] = [];
  const opened: string[] = [];
  const stateDir = join(root, `state-${++hostsMade}`);
  const h = new AcpHost({
    env: { PATH: process.env.PATH ?? "", HOME: root },
    backendJson: async () => null,
    stateDir,
    log: (m) => void log.push(m),
    openExternal: async (url) => (opened.push(url), true),
    ...over,
  });
  hosts.push(h);
  h.events((e) => void events.push(e));
  return { h, log, events, opened, stateDir };
}

// The chat, which must be there
function chatOf(h: AcpHost, key: string) {
  const c = h.chat(key);
  assert.ok(c, `no chat ${key}`);
  return c;
}

const stateOf = (h: AcpHost, key: string) => chatOf(h, key).state.state;
const replies = (h: AcpHost, key: string) => chatOf(h, key).state.entries.flatMap((e) => (e.kind === "reply" ? [e.text] : []));
const yours = (h: AcpHost, key: string) => chatOf(h, key).state.entries.flatMap((e) => (e.kind === "you" ? [e.text] : []));
const notes = (h: AcpHost, key: string) => chatOf(h, key).state.entries.flatMap((e) => (e.kind === "note" ? [e.text] : []));
const prompts = (w: Written) => recordOf(w.record).got.filter((m) => m.method === "session/prompt").map((m) => m.params.prompt[0].text);
const asksOf = (events: HostEvent[]) => events.flatMap((e) => (e.type === "ask" ? [e.ask] : []));

async function started(h: AcpHost, w: Written, more: Partial<Parameters<AcpHost["start"]>[0]> = {}): Promise<string> {
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w), ...more });
  assert.ok(r.ok, r.ok ? "" : r.message);
  return r.key;
}

const ALLOW = { optionId: "allow", name: "Allow", kind: "allow_once" };
const ALWAYS = { optionId: "always", name: "Always allow", kind: "allow_always" };
const REJECT = { optionId: "reject", name: "Reject", kind: "reject_once" };

test("a chat starts, takes a message and its reply; a second chat of the agent shares its process", async () => {
  const w = scenario({ turns: [[{ think: "Thinking" }, { say: "Hello" }, { say: " there" }]] });
  const { h, log, events } = hostOf();
  const key = await started(h, w);
  const c = chatOf(h, key);
  assert.equal(c.agent, GEMINI);
  assert.equal(c.machine.kind, "here");
  assert.equal(c.chatId, chatIdOf(c.state.sessionId));
  assert.equal(c.process, "running");
  assert.equal(c.state.state, "idle");
  assert.deepEqual(c.queued, []);

  assert.deepEqual(await h.send(key, "hi"), { ok: true, queued: false, message: "" });
  assert.equal(stateOf(h, key), "working");
  await until(() => stateOf(h, key) === "idle");
  assert.deepEqual(yours(h, key), ["hi"]);
  assert.deepEqual(replies(h, key), ["Hello there"]);
  assert.ok(events.some((e) => e.type === "changed" && e.chatKey === key));

  const key2 = await started(h, w);
  assert.notEqual(key2, key);
  assert.equal(h.chats().length, 2);
  assert.equal(recordOf(w.record).pids.length, 1, "one process for both");
  assert.equal(recordOf(w.record).got.filter((m) => m.method === "session/new").length, 2);
  // (the log: the agent's id, the machine, started; never a prompt, a reply, or what the agent printed on stderr)
  assert.deepEqual(log, ["acp:gemini on this computer: started"]);
});

test("one process per machine, agent and environment; the environment's values never in its key", () => {
  const a = processKeyOf(HERE, GEMINI, { MODEL_KEY: "sk-very-secret", OLLAMA_HOST: "127.0.0.1" });
  assert.equal(a, processKeyOf(HERE, GEMINI, { OLLAMA_HOST: "127.0.0.1", MODEL_KEY: "sk-very-secret" }));
  assert.notEqual(a, processKeyOf(HERE, GEMINI, { MODEL_KEY: "sk-other", OLLAMA_HOST: "127.0.0.1" }));
  assert.notEqual(a, processKeyOf(machineOf("lab"), GEMINI, { MODEL_KEY: "sk-very-secret", OLLAMA_HOST: "127.0.0.1" }));
  assert.notEqual(a, processKeyOf(HERE, acpId("goose"), { MODEL_KEY: "sk-very-secret", OLLAMA_HOST: "127.0.0.1" }));
  assert.ok(!a.includes("sk-very-secret") && !a.includes("127.0.0.1"), a);
});

test("an ask: the agent's options; the first answer wins, a second is told it's answered", async () => {
  const w = scenario({ turns: [[{ ask: { toolCallId: "t1", options: [ALLOW, ALWAYS, REJECT] } }, { say: "Done" }]] });
  const { h, events } = hostOf();
  const key = await started(h, w);
  await h.send(key, "edit it");
  await until(() => asksOf(events).length === 1);
  const [ask] = asksOf(events);
  assert.equal(ask.chatKey, key);
  assert.equal(ask.toolCallId, "t1");
  assert.deepEqual(ask.options, [
    { id: "allow", label: "Allow", kind: "allow_once" },
    { id: "always", label: "Always allow", kind: "allow_always" },
    { id: "reject", label: "Reject", kind: "reject_once" },
  ]);
  assert.equal(stateOf(h, key), "waiting");
  assert.deepEqual(chatOf(h, key).asks, [ask]);
  assert.equal(h.busy(), true);

  assert.deepEqual(h.answer(ask.id, "nope"), { ok: false, message: "That isn't one of this prompt's choices." });
  assert.deepEqual(h.answer(ask.id, "allow"), { ok: true, message: "" });
  assert.deepEqual(h.answer(ask.id, "reject"), { ok: false, message: "Already answered" });
  assert.ok(events.some((e) => e.type === "askGone" && e.askId === ask.id && e.why === "answered"));
  await until(() => stateOf(h, key) === "idle");
  assert.deepEqual(chatOf(h, key).asks, []);
  assert.deepEqual(replies(h, key), ["Done"]);
  const answered = recordOf(w.record).got.filter((m) => m.result?.outcome);
  assert.deepEqual(answered.map((m) => m.result.outcome), [{ outcome: "selected", optionId: "allow" }]);
  assert.equal(h.busy(), false);
});

test("an ask about a step: its title, kind, change and command from the step", async () => {
  const w = scenario({
    turns: [[
      { tool: { id: "t1", title: "Edit notes.txt", kind: "edit", status: "pending", diff: { path: join(root, "notes.txt"), oldText: "a\n", newText: "b\n" } } },
      { ask: { toolCallId: "t1", options: [ALLOW, REJECT] } },
    ]],
  });
  const { h, events } = hostOf();
  const key = await started(h, w);
  await h.send(key, "go");
  await until(() => asksOf(events).length === 1);
  const [ask] = asksOf(events);
  assert.equal(ask.title, "Edit notes.txt");
  assert.equal(ask.kind, "edit");
  assert.deepEqual(ask.diff, ["@@ -1,1 +1,1 @@", "-a", "+b"]); // (as its step shows it: no "---"/"+++" lines)
  assert.equal(ask.command, "");
  h.answer(ask.id, "allow");
  await until(() => stateOf(h, key) === "idle");
});

test("Stop during an ask: the ask is answered cancelled, then session/cancel; the turn ends Stopped.", async () => {
  const w = scenario({ turns: [[{ ask: { toolCallId: "t1", options: [ALLOW, REJECT] } }, { say: "never said" }]] });
  const { h, events } = hostOf();
  const key = await started(h, w);
  await h.send(key, "go");
  await until(() => asksOf(events).length === 1);
  const [ask] = asksOf(events);
  await h.cancel(key);
  assert.ok(events.some((e) => e.type === "askGone" && e.askId === ask.id && e.why === "cancelled"));
  await until(() => stateOf(h, key) === "idle");
  await until(() => recordOf(w.record).got.some((m) => m.method === "session/cancel"));
  const got = recordOf(w.record).got;
  const answered = got.findIndex((m) => m.result?.outcome?.outcome === "cancelled");
  const cancel = got.findIndex((m) => m.method === "session/cancel");
  assert.ok(answered >= 0 && answered < cancel, "the answer first, then session/cancel");
  assert.equal(notes(h, key).at(-1), "Stopped.");
  assert.deepEqual(replies(h, key), []);
  assert.deepEqual(h.answer(ask.id, "allow"), { ok: false, message: "Already answered" });
});

test("messages sent while the agent works wait, and go in order as each turn ends; busy() till then", async () => {
  const w = scenario({ turns: [[{ ask: { toolCallId: "t1", options: [ALLOW] } }, { say: "one" }], [{ say: "two" }], [{ say: "three" }]] });
  const { h, events } = hostOf();
  const key = await started(h, w);
  assert.equal(h.busy(), false);
  await h.send(key, "first");
  assert.equal(h.busy(), true);
  await until(() => asksOf(events).length === 1);
  assert.deepEqual(await h.send(key, "second"), { ok: true, queued: true, message: "Queued: it goes when the agent's turn ends." });
  assert.deepEqual(await h.send(key, "third"), { ok: true, queued: true, message: "Queued: it goes when the agent's turn ends." });
  assert.deepEqual(chatOf(h, key).queued, ["second", "third"]);
  assert.deepEqual(prompts(w), ["first"]);
  h.answer(asksOf(events)[0].id, "allow");
  await until(() => replies(h, key).length === 3 && stateOf(h, key) === "idle");
  assert.deepEqual(prompts(w), ["first", "second", "third"]);
  assert.deepEqual(yours(h, key), ["first", "second", "third"]);
  assert.deepEqual(replies(h, key), ["one", "two", "three"]);
  assert.deepEqual(chatOf(h, key).queued, []);
  assert.equal(h.busy(), false);
});

test("the agent dies mid-turn: its ask goes, the chat is stopped, the queued message handed back, and nothing starts till you send", async () => {
  const w = scenario({ loadSession: true, turns: [[{ ask: { toolCallId: "t1", options: [ALLOW] } }, { say: "answered" }], [{ say: "and done" }]] });
  const { h, events, log } = hostOf();
  const key = await started(h, w);
  await h.send(key, "first");
  await until(() => asksOf(events).length === 1);
  const [ask] = asksOf(events);
  assert.equal((await h.send(key, "hand me back", [], "hand me back [Image: /p/a.png]")).queued, true);
  const [pid] = recordOf(w.record).pids;
  process.kill(pid, "SIGKILL");
  await until(() => stateOf(h, key) === "stopped");
  const c = chatOf(h, key);
  assert.equal(c.state.stoppedWhy, "The agent crashed.");
  assert.equal(notes(h, key).at(-1), "The agent crashed.");
  assert.equal(c.process, "gone");
  assert.deepEqual(c.asks, []);
  assert.ok(events.some((e) => e.type === "askGone" && e.askId === ask.id && e.why === "ended"));
  assert.deepEqual(h.answer(ask.id, "allow"), { ok: false, message: "Already answered" });
  // (what was queued: handed back as you wrote it, for Talpy Chat's box; nothing at work)
  assert.deepEqual(c.queued, []);
  assert.equal(c.handedBack, 1);
  assert.equal(h.busy(), false, "a queue nobody will send keeps nothing busy");
  await sleep(300);
  assert.equal(recordOf(w.record).pids.length, 1, "no new process unasked");
  assert.deepEqual(log, ["acp:gemini on this computer: started", "acp:gemini on this computer: ended (crashed)"]);
  assert.deepEqual(h.takeBack(key), ["hand me back [Image: /p/a.png]"]);
  assert.deepEqual(h.takeBack(key), [], "taken once");
  assert.equal(chatOf(h, key).handedBack, 0);

  // You send again: the agent starts, the chat is opened (session/load), and your message alone goes
  const sent = await h.send(key, "and this");
  assert.equal(sent.ok, true, sent.message);
  assert.equal(recordOf(w.record).pids.length, 2);
  const got = recordOf(w.record).got;
  assert.ok(got.some((m) => m.method === "session/load" && m.params.sessionId === c.state.sessionId));
  await until(() => asksOf(events).length === 2);
  h.answer(asksOf(events)[1].id, "allow");
  await until(() => stateOf(h, key) === "idle");
  assert.deepEqual(prompts(w), ["first", "and this"]);
  assert.equal(chatOf(h, key).process, "running");
});

test("after a Stop, or a turn that failed, what was queued is handed back, never sent unasked", async () => {
  const w = scenario({ turns: [[{ waitCancel: true }], [{ fail: "Model overloaded" }], [{ say: "done" }]] });
  const { h } = hostOf();
  const key = await started(h, w);
  await h.send(key, "first");
  await until(() => stateOf(h, key) === "working");
  assert.equal((await h.send(key, "second")).queued, true);
  assert.equal((await h.send(key, "third")).queued, true);
  await h.cancel(key);
  await until(() => stateOf(h, key) === "idle");
  assert.equal(notes(h, key).at(-1), "Stopped.");
  assert.deepEqual(chatOf(h, key).queued, []);
  assert.equal(chatOf(h, key).handedBack, 2);
  assert.equal(h.busy(), false);
  await sleep(200);
  assert.deepEqual(prompts(w), ["first"], "nothing went after the Stop");
  assert.deepEqual(h.takeBack(key), ["second", "third"]);
  // (a turn that fails: the same)
  await h.send(key, "fails");
  await until(() => stateOf(h, key) === "working");
  assert.equal((await h.send(key, "after the failure")).queued, true);
  await until(() => stateOf(h, key) === "idle" && chatOf(h, key).handedBack === 1);
  await sleep(200);
  assert.deepEqual(prompts(w), ["first", "fails"]);
  assert.deepEqual(h.takeBack(key), ["after the failure"]);
  assert.equal(h.busy(), false);
});

test("a queued message taken back: one of them by its place, or every one with what was handed back; one gone meanwhile, none", async () => {
  const w = scenario({ turns: [[{ waitCancel: true }]] });
  const { h, events } = hostOf();
  const key = await started(h, w);
  await h.send(key, "first");
  await until(() => stateOf(h, key) === "working");
  await h.send(key, "second", [], "second as written");
  await h.send(key, "third");
  await h.send(key, "fourth");
  const changes = events.filter((e) => e.type === "changed").length;
  assert.deepEqual(h.unqueue(key, 1), ["third"]);
  assert.ok(events.filter((e) => e.type === "changed").length > changes, "said");
  assert.deepEqual(chatOf(h, key).queued, ["second", "fourth"]);
  assert.deepEqual(h.unqueue(key, 5), []);
  assert.deepEqual(h.unqueue("acp||acp:gemini|gone"), []);
  assert.deepEqual(h.unqueue(key), ["second as written", "fourth"]);
  assert.deepEqual(chatOf(h, key).queued, []);
  assert.deepEqual(h.unqueue(key), []);
  await h.send(key, "fifth");
  await h.cancel(key); // (its turn ends Stopped: fifth handed back)
  await until(() => chatOf(h, key).handedBack === 1);
  await h.send(key, "sixth");
  await until(() => stateOf(h, key) === "working");
  assert.equal((await h.send(key, "seventh")).queued, true);
  assert.deepEqual(h.unqueue(key), ["fifth", "seventh"], "the handed back first, then what waits");
  assert.equal(chatOf(h, key).handedBack, 0);
  await h.cancel(key);
  await until(() => stateOf(h, key) === "idle");
  assert.deepEqual(prompts(w), ["first", "sixth"]);
});

test("opening a chat: loaded (its history replayed), else resumed (a note), else refused", async () => {
  const loads = scenario({ loadSession: true, history: [{ you: "earlier question" }, { say: "earlier answer" }], turns: [[]] });
  const { h } = hostOf();
  const r = await h.open(HERE, GEMINI, "sess-old", root, launchOf(loads));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.replayed, true);
  assert.deepEqual(yours(h, r.key!), ["earlier question"]);
  assert.deepEqual(replies(h, r.key!), ["earlier answer"]);
  assert.equal(stateOf(h, r.key!), "idle");
  assert.equal(chatOf(h, r.key!).chatId, "sess-old");
  // (open again while it runs: the same chat, nothing asked of the agent)
  assert.deepEqual(await h.open(HERE, GEMINI, "sess-old", root, launchOf(loads)), { ok: true, key: r.key, message: "", replayed: true });
  assert.equal(recordOf(loads.record).got.filter((m) => m.method === "session/load").length, 1);

  const resumes = scenario({ resume: true, turns: [[]] });
  const r2 = await h.open(HERE, GEMINI, "sess-2", root, launchOf(resumes));
  assert.equal(r2.ok, true, r2.message);
  assert.equal(r2.replayed, false);
  assert.deepEqual(notes(h, r2.key!), ["Earlier messages are in Gemini CLI's own history."]);

  const neither = scenario({ turns: [[]] });
  const r3 = await h.open(HERE, GEMINI, "sess-3", root, launchOf(neither));
  assert.deepEqual(r3, { ok: false, message: "This agent can't reopen chats.", replayed: false });
  assert.equal(h.chats().length, 2);
});

test("a package runner's launch without your yes isn't started; with it, it is", async () => {
  const w = scenario({ turns: [[]] });
  const { h, stateDir } = hostOf();
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w, "npx") });
  assert.deepEqual(r, { ok: false, message: "Allow this command first" });
  assert.equal(existsSync(w.record), false, "nothing ran");
  new Consent(join(stateDir, "agent-consent.json")).allow("gemini", registryAgent("gemini")!.version, "npx", []);
  const r2 = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w, "npx") });
  assert.equal(r2.ok, true);
});

// A message to a chat whose agent must start again, refused (its command needs your yes again, say): not sent, and not
// kept either, so Talpy Chat puts it back in its box and your next send has it once, never twice; one sent while that
// open was on its way is handed back, never sent later unasked
test("a message whose chat can't be opened again isn't kept: sent again, it goes once; one queued meanwhile is handed back", async () => {
  const w = scenario({ loadSession: true, loadDelayMs: 300, turns: [[], []] });
  const { h, stateDir } = hostOf();
  const allow = () => new Consent(join(stateDir, CONSENT_FILE)).allow("gemini", registryAgent("gemini")!.version, "npx", []);
  allow();
  const key = await started(h, w, { launch: launchOf(w, "npx") });
  process.kill(recordOf(w.record).pids[0], "SIGKILL");
  await until(() => chatOf(h, key).process === "gone");
  rmSync(join(stateDir, CONSENT_FILE));
  assert.deepEqual(await h.send(key, "hello"), { ok: false, queued: false, message: "Allow this command first" });
  assert.deepEqual(chatOf(h, key).queued, []);
  assert.equal(h.busy(), false);
  allow();
  assert.equal((await h.send(key, "hello")).ok, true);
  await until(() => prompts(w).length === 1);
  await until(() => stateOf(h, key) === "idle");
  assert.deepEqual(prompts(w), ["hello"]);
  // (its agent ends again; a send reopens it, one sent meanwhile waits for that open, which fails: handed back)
  process.kill(recordOf(w.record).pids[1], "SIGKILL");
  await until(() => chatOf(h, key).process === "gone");
  const opening = h.send(key, "reopen it");
  await until(() => recordOf(w.record).got.filter((m) => m.method === "session/load").length === 2);
  assert.equal((await h.send(key, "while it opens")).queued, true);
  assert.deepEqual(chatOf(h, key).queued, ["while it opens"], "(the one whose send waits for the open: its send has it)");
  process.kill(recordOf(w.record).pids[2], "SIGKILL");
  assert.equal((await opening).ok, false);
  assert.deepEqual(chatOf(h, key).queued, []);
  assert.deepEqual(h.takeBack(key), ["while it opens"]);
  assert.equal(h.busy(), false);
  await sleep(200);
  assert.deepEqual(prompts(w), ["hello"]);
});

test("an agent that needs a sign-in: the start says so, with the ways to sign in", async () => {
  const w = scenario({ needsAuth: true, turns: [[]] });
  const { h } = hostOf();
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w) });
  assert.deepEqual(r, { ok: false, message: "Sign in to Gemini CLI first.", signIn: [] });
  assert.equal(h.chats().length, 0);
});

test("an agent that prints JSON logs and ends before it answers: not ACP, said plainly; the log has only why", async () => {
  const LOGGED = '{"level":"info","msg":"starting up"}';
  const w = scenario({ banner: [LOGGED], noJson: true, exitCode: 3, turns: [[]] });
  const { h, log, events } = hostOf();
  const r = await h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w) });
  assert.equal(r.ok, false);
  const shown = [process.execPath, FAKE].map(shellQuote).join(" ");
  assert.equal(r.ok ? "" : r.message, `Gemini CLI didn't start. This command doesn't speak ACP.\nCommand: ${shown}\nIt printed: ${LOGGED}`);
  assert.deepEqual(log, ["acp:gemini on this computer: ended (not ACP)"]);
  // (busy() was true while it started: an event says it may not be now)
  assert.deepEqual(events, [{ type: "agents" }]);
  assert.equal(h.busy(), false);
});

test("an idle process ends a while after its last chat went idle; not while a window shows one of its chats", async () => {
  const w = scenario({ loadSession: true, turns: [[{ say: "ok" }]] });
  const { h } = hostOf({ idleMs: 150 });
  const key = await started(h, w);
  const shown = h.showing(key);
  await h.send(key, "hi");
  await until(() => stateOf(h, key) === "idle");
  await sleep(500);
  const [pid] = recordOf(w.record).pids;
  assert.equal(alive(pid), true, "a window shows its chat");
  shown.dispose();
  await until(() => !alive(pid));
  await until(() => chatOf(h, key).process === "gone");
  assert.equal(stateOf(h, key), "idle");
  assert.deepEqual(notes(h, key), []);
  // (and comes back when you send)
  await h.send(key, "again");
  await until(() => replies(h, key).length === 1 && stateOf(h, key) === "idle");
  assert.equal(recordOf(w.record).pids.length, 2);
});

test("a form the agent asks for: its questions, answered; one Talpy Den can't show is declined with a note", async () => {
  const properties = {
    plan: { type: "string", title: "Plan", oneOf: [{ const: "pro", title: "Pro" }, { const: "free", title: "Free" }], default: "free" },
    confirm: { type: "boolean", title: "Confirm", description: "Go ahead?" },
    note: { type: "string", title: "Note" },
  };
  const w = scenario({ turns: [[{ elicit: { message: "A few details", properties, required: ["plan", "confirm"] } }, { say: "thanks" }]] });
  const { h, events } = hostOf();
  const key = await started(h, w);
  await h.send(key, "go");
  await until(() => asksOf(events).length === 1);
  const [ask] = asksOf(events);
  assert.equal(ask.title, "A few details");
  assert.deepEqual(ask.options, []);
  assert.deepEqual(ask.questions, [
    { question: "Plan", header: "Plan", multiSelect: false, options: [{ label: "Pro", description: "" }, { label: "Free", description: "" }], other: false, preset: "Free", required: true },
    { question: "Go ahead?", header: "Confirm", multiSelect: false, options: [{ label: "Yes", description: "" }, { label: "No", description: "" }], other: false, preset: null, required: true },
    { question: "Note", header: "Note", multiSelect: false, options: [], other: true, preset: null, required: false },
  ]);
  assert.equal(stateOf(h, key), "waiting");
  // (answers the form doesn't take are refused, saying why; it stays asked)
  assert.deepEqual(h.answer(ask.id, "accept", { Plan: ["Pro"] }), { ok: false, message: 'Answer "Go ahead?" first.' });
  assert.deepEqual(h.answer(ask.id, "accept", { Plan: ["Gold"], "Go ahead?": ["Yes"] }), { ok: false, message: '"Gold" isn\'t one of the choices for "Plan".' });
  assert.deepEqual(chatOf(h, key).asks, [ask]);
  assert.deepEqual(h.answer(ask.id, "accept", { Plan: ["Pro"], "Go ahead?": ["Yes"], Note: ["by Friday"] }), { ok: true, message: "" });
  await until(() => recordOf(w.record).answered.length === 1);
  assert.deepEqual(recordOf(w.record).answered, [{ action: "accept", content: { plan: "pro", confirm: true, note: "by Friday" } }]);
  await until(() => stateOf(h, key) === "idle");

  const five = Object.fromEntries(["a", "b", "c", "d", "e"].map((k) => [k, { type: "string" }]));
  const w2 = scenario({ turns: [[{ elicit: { message: "Too many", properties: five } }]] });
  const key2 = await started(h, w2);
  await h.send(key2, "go");
  await until(() => recordOf(w2.record).answered.length === 1);
  assert.deepEqual(recordOf(w2.record).answered, [{ action: "decline" }]);
  await until(() => stateOf(h, key2) === "idle");
  assert.ok(notes(h, key2).includes("This agent asked for a form Talpy Den can't show."));
  assert.equal(asksOf(events).length, 1);
});

test("a form asked again in a turn begun from the queue (no idle seen between them): told apart by the turn's number, so it starts with its defaults; asked again in the same turn, with what you sent", async () => {
  const properties = { branch: { type: "string", title: "Branch", default: "fix/week-53" } };
  const form = { elicit: { message: "Where should the fix go?", properties } };
  const w = scenario({ turns: [[form, { say: "one" }], [form, form, { say: "two" }]] });
  const { h, events } = hostOf();
  // (the chat as its page gets it: sampled once a tick after it changed, as the dashboard sends it)
  const seen: Session[] = [];
  let key = "";
  let soon = false;
  h.events((e) => {
    if (e.type !== "changed" || e.chatKey !== key || soon) return;
    soon = true;
    setImmediate(() => {
      soon = false;
      const c = h.chat(key);
      if (c) seen.push(sessionOf(c, Date.now()));
    });
  });
  key = await started(h, w);
  // (the page: the form answered as shown, then each look after it, formAskedAgain)
  let sent: FormSent | null = null;
  let refills: (Answers | null)[] = [];
  let looked = 0;
  const look = () => {
    for (const s of seen.slice(looked)) {
      const step = formAskedAgain(sent, formNowOf(s, false));
      sent = step.sent;
      if (s.permission) refills.push(step.refill);
    }
    looked = seen.length;
  };
  const shown = async (n: number) => {
    await until(() => asksOf(events).length === n && seen.at(-1)?.permission?.request === asksOf(events)[n - 1].id);
    look();
    return seen.at(-1)!;
  };
  const answered = (s: Session, answers: Answers) => {
    look();
    sent = { chat: s.chatId, ask: s.permission!.request!, turn: s.agentTurn!, questions: s.permission!.questions!, answers };
    refills = [];
    assert.deepEqual(h.answer(s.permission!.request!, "accept", answers), { ok: true, message: "" });
  };

  await h.send(key, "first");
  const first = await shown(1);
  assert.equal(typeof first.agentTurn, "number");
  assert.equal((await h.send(key, "second")).queued, true);
  answered(first, { Branch: ["Fix Week 53"] });
  const next = await shown(2);
  assert.notEqual(next.agentTurn, first.agentTurn);
  assert.deepEqual(refills, [null]);
  answered(next, { Branch: ["Fix Week 53"] });
  const again = await shown(3);
  assert.equal(again.agentTurn, next.agentTurn);
  assert.deepEqual(refills, [{ Branch: ["Fix Week 53"] }]);
  assert.deepEqual(h.answer(again.permission!.request!, "accept", { Branch: ["fix/week-53"] }), { ok: true, message: "" });
  await until(() => stateOf(h, key) === "idle");
});

test("a link the agent asks to open: one Open choice, which opens it and accepts", async () => {
  const url = "https://example.com/device?code=ABCD";
  const w = scenario({ turns: [[{ openUrl: { message: "Sign in with code ABCD", url } }]] });
  const { h, events, opened } = hostOf();
  const key = await started(h, w);
  await h.send(key, "go");
  await until(() => asksOf(events).length === 1);
  const [ask] = asksOf(events);
  assert.equal(ask.title, "Sign in with code ABCD");
  assert.equal(ask.url, url);
  assert.deepEqual(ask.options, [{ id: "open", label: "Open", kind: "allow_once" }]);
  assert.deepEqual(h.answer(ask.id, "open"), { ok: true, message: "" });
  assert.deepEqual(opened, [url]);
  await until(() => recordOf(w.record).answered.length === 1);
  assert.deepEqual(recordOf(w.record).answered, [{ action: "accept" }]);

  // (one that can't be opened, no window to open it in or it failed: declined, and the chat says so)
  const w2 = scenario({ turns: [[{ openUrl: { message: "Sign in", url } }]] });
  const failing = hostOf({ openExternal: async () => false });
  const key2 = await started(failing.h, w2);
  await failing.h.send(key2, "go");
  await until(() => asksOf(failing.events).length === 1);
  assert.deepEqual(failing.h.answer(asksOf(failing.events)[0].id, "open"), { ok: true, message: "" });
  await until(() => recordOf(w2.record).answered.length === 1);
  assert.deepEqual(recordOf(w2.record).answered, [{ action: "decline" }]);
  await until(() => notes(failing.h, key2).includes("The link couldn't be opened."));
});

test("the chats an agent lists; none when it doesn't offer a list", async () => {
  const list = [{ sessionId: "a1", cwd: "/work", title: "Fix the build", updatedAt: "2026-12-01T10:00:00Z" }, { sessionId: "a2", cwd: "/work" }];
  const w = scenario({ list, turns: [[]] });
  const { h } = hostOf();
  assert.deepEqual(await h.listSessions(HERE, GEMINI, launchOf(w), "/work"), [
    { sessionId: "a1", cwd: "/work", title: "Fix the build", updatedAt: Date.parse("2026-12-01T10:00:00Z") },
    { sessionId: "a2", cwd: "/work", title: null, updatedAt: null },
  ]);
  assert.deepEqual(recordOf(w.record).got.find((m) => m.method === "session/list")?.params, { cwd: "/work" });
  assert.deepEqual(await h.listSessions(HERE, GEMINI, launchOf(scenario({ turns: [[]] }))), []);
});

test("a message whose send waits for the chat's open: not listed, not taken back; it goes first, said as sent, one sent meanwhile after it", async () => {
  const w = scenario({ loadSession: true, loadDelayMs: 300, turns: [[], [], []] });
  const { h } = hostOf();
  const key = await started(h, w);
  process.kill(recordOf(w.record).pids[0], "SIGKILL");
  await until(() => chatOf(h, key).process === "gone");
  const opening = h.send(key, "reopen it");
  await until(() => recordOf(w.record).got.some((m) => m.method === "session/load"));
  assert.deepEqual(chatOf(h, key).queued, []);
  assert.deepEqual(h.unqueue(key, 0), []);
  assert.deepEqual(h.unqueue(key), [], "Cancel takes nothing its send has");
  assert.equal(h.busy(), true);
  assert.deepEqual(await h.send(key, "while it opens"), { ok: true, queued: true, message: "Queued: it goes when the agent's turn ends." });
  assert.deepEqual(chatOf(h, key).queued, ["while it opens"]);
  assert.deepEqual(await opening, { ok: true, queued: false, message: "" }, "its own message went first: sent, not queued");
  await until(() => prompts(w).length === 2 && stateOf(h, key) === "idle");
  assert.deepEqual(prompts(w), ["reopen it", "while it opens"]);
  assert.equal(chatOf(h, key).handedBack, 0);
});

test("a chat closed with messages waiting: handed back, kept till taken; opened again first, it has them back", async () => {
  const w = scenario({ close: true, loadSession: true, turns: [[{ waitCancel: true }], [{ waitCancel: true }]] });
  const { h } = hostOf();
  const key = await started(h, w);
  const sessionId = chatOf(h, key).state.sessionId;
  await h.send(key, "first");
  await until(() => stateOf(h, key) === "working");
  assert.equal((await h.send(key, "second", [], "second as written")).queued, true);
  await h.close(key);
  assert.equal(h.chat(key), undefined);
  assert.equal(h.busy(), false);
  assert.deepEqual(h.takeBack(key), ["second as written"]);
  assert.deepEqual(h.takeBack(key), [], "taken once");
  // (opened again before they're taken: the chat has them, to take)
  assert.equal((await h.open(HERE, GEMINI, sessionId, root, launchOf(w))).ok, true);
  await h.send(key, "third");
  await until(() => stateOf(h, key) === "working");
  assert.equal((await h.send(key, "fourth")).queued, true);
  await h.close(key);
  assert.equal((await h.open(HERE, GEMINI, sessionId, root, launchOf(w))).ok, true);
  assert.equal(chatOf(h, key).handedBack, 1);
  assert.deepEqual(h.takeBack(key), ["fourth"]);
  assert.deepEqual(prompts(w), ["first", "third"]);
});

// A chat closed with a message handed back, opened again, and its open failing: the message is kept for its box, given
// back once; closed again while that open is on its way, and taken meanwhile: never given back a second time
test("a chat whose open fails keeps what it had back, to take once; closed during that open, never twice", async () => {
  const w = scenario({ close: true, loadSession: true, loadDelayMs: 300, turns: [[{ waitCancel: true }], [{ waitCancel: true }]] });
  const { h } = hostOf();
  const key = await started(h, w);
  const sessionId = chatOf(h, key).state.sessionId;
  const loads = () => recordOf(w.record).got.filter((m) => m.method === "session/load").length;
  const queuedThenClosed = async (text: string) => {
    await h.send(key, text === "second" ? "first" : "third");
    await until(() => stateOf(h, key) === "working");
    assert.equal((await h.send(key, text)).queued, true);
    await h.close(key);
  };
  await queuedThenClosed("second");
  // (opened again, its agent ending during the open: what it had back stays, to take once)
  let opening = h.open(HERE, GEMINI, sessionId, root, launchOf(w));
  await until(() => loads() === 1);
  process.kill(recordOf(w.record).pids[0], "SIGKILL");
  assert.equal((await opening).ok, false);
  assert.deepEqual(h.takeBack(key), ["second"]);
  assert.deepEqual(h.takeBack(key), [], "taken once");
  // (again, closed while it opens, and taken meanwhile: its failed open gives nothing back again)
  assert.equal((await h.open(HERE, GEMINI, sessionId, root, launchOf(w))).ok, true);
  await queuedThenClosed("fourth");
  opening = h.open(HERE, GEMINI, sessionId, root, launchOf(w));
  await until(() => loads() === 3);
  await h.close(key);
  assert.deepEqual(h.takeBack(key), ["fourth"]);
  process.kill(recordOf(w.record).pids.at(-1)!, "SIGKILL");
  assert.equal((await opening).ok, false);
  assert.deepEqual(h.takeBack(key), [], "never twice");
});

test("a chat's settings and mode go to the agent; closing it closes its session and it leaves the list", async () => {
  const configOptions = [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "fast", options: [{ value: "fast", name: "Fast" }, { value: "deep", name: "Deep" }] }];
  const modes = { currentModeId: "ask", availableModes: [{ id: "ask", name: "Ask" }, { id: "code", name: "Code" }] };
  const w = scenario({ close: true, configOptions, modes, turns: [[]] });
  const { h, stateDir } = hostOf();
  const key = await started(h, w);
  const c = chatOf(h, key);
  assert.equal(c.state.config[0].value, "fast");
  assert.equal(c.state.mode, "ask");
  assert.deepEqual(c.state.modes, [{ id: "ask", name: "Ask" }, { id: "code", name: "Code" }]);
  assert.deepEqual(await h.setConfig(key, "model", "deep"), { ok: true, message: "" });
  assert.equal(chatOf(h, key).state.config[0].value, "deep");
  assert.deepEqual(await h.setMode(key, "code"), { ok: true, message: "" });
  assert.equal(chatOf(h, key).state.mode, "code");
  const got = recordOf(w.record).got;
  assert.deepEqual(got.find((m) => m.method === "session/set_config_option")?.params, { sessionId: c.state.sessionId, configId: "model", value: "deep" });
  assert.deepEqual(got.find((m) => m.method === "session/set_mode")?.params, { sessionId: c.state.sessionId, modeId: "code" });

  // (the chat is in Talpy Den's record of the chats it started, with nothing said in it)
  const records = JSON.parse(readFileSync(join(stateDir, RECORDS_FILE), "utf8"));
  assert.deepEqual(records.map((r: Record<string, unknown>) => [r.machine, r.agent, r.sessionId, r.chatId, r.cwd]), [["", GEMINI, c.state.sessionId, c.chatId, root]]);

  await h.close(key);
  assert.equal(h.chat(key), undefined);
  assert.deepEqual(h.chats(), []);
  assert.ok(recordOf(w.record).got.some((m) => m.method === "session/close" && m.params.sessionId === c.state.sessionId));
});

test("a chat's first message and settings with its start; nothing made or read before the first chat", async () => {
  const configOptions = [{ id: "model", name: "Model", type: "select", currentValue: "fast", options: [{ value: "fast", name: "Fast" }, { value: "deep", name: "Deep" }] }];
  const w = scenario({ configOptions, turns: [[{ say: "on it" }]] });
  const { h, stateDir } = hostOf();
  assert.deepEqual(h.chats(), []);
  assert.equal(h.busy(), false);
  assert.equal(existsSync(stateDir), false);
  const key = await started(h, w, { text: "begin", config: { model: "deep" } });
  await until(() => replies(h, key).length === 1 && stateOf(h, key) === "idle");
  assert.deepEqual(yours(h, key), ["begin"]);
  const got = recordOf(w.record).got.map((m) => m.method).filter(Boolean);
  assert.ok(got.indexOf("session/set_config_option") < got.indexOf("session/prompt"), got.join(" "));
  assert.equal(chatOf(h, key).state.config[0].value, "deep");
  assert.equal(statSync(join(stateDir, RECORDS_FILE)).mode & 0o777, 0o600);
});

test("pictures go to an agent that takes them; one that doesn't is told so", async () => {
  const takes = scenario({ image: true, turns: [[{ say: "nice" }]] });
  const { h } = hostOf();
  const key = await started(h, takes);
  assert.equal(chatOf(h, key).offers?.image, true);
  await h.send(key, "look", [{ mime: "image/png", data: "iVBORw0KGgo=" }]);
  await until(() => stateOf(h, key) === "idle" && replies(h, key).length === 1);
  const prompt = recordOf(takes.record).got.find((m) => m.method === "session/prompt")?.params.prompt;
  assert.deepEqual(prompt, [{ type: "text", text: "look" }, { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }]);

  const key2 = await started(h, scenario({ turns: [[]] }));
  assert.deepEqual(await h.send(key2, "look", [{ mime: "image/png", data: "iVBORw0KGgo=" }]), { ok: false, queued: false, message: "Gemini CLI doesn't take pictures." });
});

test("dispose ends every agent process and lets go of its chats", async () => {
  const w = scenario({ turns: [[{ waitCancel: true }]] });
  const { h } = hostOf();
  const key = await started(h, w);
  await h.send(key, "work");
  await until(() => prompts(w).length === 1);
  const [pid] = recordOf(w.record).pids;
  h.dispose();
  assert.deepEqual(h.chats(), []);
  assert.equal(h.busy(), false);
  await until(() => !alive(pid));
});

test("Consent: a package runner's launch needs your yes for its agent, version and kind; risky overrides by name", () => {
  const file = join(root, "consent", "agent-consent.json");
  const c = new Consent(file);
  assert.equal(c.allowed("gemini", "1.0.0", "own", []), true);
  assert.equal(c.allowed("gemini", "1.0.0", "custom", ["OLLAMA_HOST"]), true);
  assert.equal(c.allowed("gemini", "1.0.0", "npx", []), false);
  assert.equal(existsSync(file), false);
  c.allow("gemini", "1.0.0", "npx", []);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(c.allowed("gemini", "1.0.0", "npx", []), true);
  assert.equal(c.allowed("gemini", "1.0.1", "npx", []), false);
  assert.equal(c.allowed("gemini", "1.0.0", "uvx", []), false);
  assert.equal(c.allowed("gemini", "1.0.0", "npx", ["GEMINI_MODEL"]), true); // (not risky)
  assert.equal(c.allowed("gemini", "1.0.0", "npx", ["NODE_OPTIONS"]), false);
  assert.equal(c.allowed("gemini", "1.0.0", "own", ["PATH"]), false);
  c.allow("gemini", "1.0.0", "npx", ["NODE_OPTIONS"]);
  assert.equal(c.allowed("gemini", "1.0.0", "npx", ["NODE_OPTIONS"]), true);
  assert.equal(c.allowed("gemini", "1.0.0", "npx", []), true);
  assert.equal(new Consent(file).allowed("gemini", "1.0.0", "npx", []), true, "another core reads it");
  c.revoke("gemini");
  assert.equal(c.allowed("gemini", "1.0.0", "npx", []), false);
  // (a file that isn't one holds no yes, and a yes writes over it)
  writeFileSync(file, "not json");
  assert.equal(c.allowed("gemini", "1.0.0", "npx", []), false);
  c.allow("gemini", "1.0.0", "npx", []);
  assert.equal(c.allowed("gemini", "1.0.0", "npx", []), true);

  for (const risky of ["PATH", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "NODE_OPTIONS", "PYTHONPATH", "HTTPS_PROXY", "https_proxy"]) assert.ok(RISKY_ENV.test(risky), risky);
  for (const fine of ["OLLAMA_HOST", "GEMINI_API_KEY", "GOOSE_PROVIDER", "XPATH"]) assert.ok(!RISKY_ENV.test(fine), fine);
});

test("nothing an agent said, nor its stderr, reaches the log", async () => {
  const w = scenario({ turns: [[{ say: "REPLY-WORDS" }, { title: "TITLE-WORDS" }, { ask: { toolCallId: "t1", options: [ALLOW] } }]] });
  const { h, log, events } = hostOf();
  const key = await started(h, w);
  await h.send(key, "PROMPT-WORDS");
  await until(() => asksOf(events).length === 1);
  h.answer(asksOf(events)[0].id, "allow");
  await until(() => stateOf(h, key) === "idle");
  await h.close(key);
  h.dispose();
  const all = log.join("\n");
  for (const word of ["REPLY-WORDS", "TITLE-WORDS", "PROMPT-WORDS", "SECRET", root]) assert.ok(!all.includes(word), `${word} in:\n${all}`);
});

test("a chat opened again keeps its environment's overrides: its process is the one a start with them gets", async () => {
  const w = scenario({ loadSession: true, recordEnv: ["TD_TEST_OVERRIDE"], turns: [[]] });
  const { h } = hostOf();
  const key = await started(h, w, { env: { TD_TEST_OVERRIDE: "1" } });
  const [pid] = recordOf(w.record).pids;
  process.kill(pid, "SIGKILL");
  await until(() => chatOf(h, key).process === "gone");
  const r = await h.open(HERE, GEMINI, chatOf(h, key).state.sessionId, root, launchOf(w));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(recordOf(w.record).envs, [{ TD_TEST_OVERRIDE: "1" }, { TD_TEST_OVERRIDE: "1" }]);
  await started(h, w, { env: { TD_TEST_OVERRIDE: "1" } });
  assert.equal(recordOf(w.record).pids.length, 2, "the same process");
});

test("a risky environment override needs your yes, whatever the launch; another doesn't", async () => {
  const w = scenario({ turns: [[]] });
  const { h, stateDir } = hostOf();
  const start = (env: Record<string, string>, kind: Launch["kind"] = "custom") => h.start({ machine: HERE, agent: GEMINI, cwd: root, launch: launchOf(w, kind), env });
  assert.deepEqual(await start({ LD_PRELOAD: "" }), { ok: false, message: "Allow LD_PRELOAD for this agent first" });
  assert.deepEqual(await start({ NODE_OPTIONS: "" }, "npx"), { ok: false, message: "Allow this command and NODE_OPTIONS first" });
  assert.deepEqual(await h.listSessions(HERE, GEMINI, { ...launchOf(w), env: { ...launchOf(w).env, LD_PRELOAD: "" } }), []);
  assert.equal(existsSync(w.record), false, "nothing ran");
  assert.equal((await start({ TD_TEST_OVERRIDE: "1" })).ok, true);
  new Consent(join(stateDir, CONSENT_FILE)).allow("gemini", registryAgent("gemini")!.version, "custom", ["LD_PRELOAD"]);
  const r = await start({ LD_PRELOAD: "" });
  assert.equal(r.ok, true, r.ok ? "" : r.message);
});

test("a message sent as an idle process is ending goes to a new one", async () => {
  // (the fake ignores SIGTERM: the process ends only at the SIGKILL that follows, a while on)
  const w = scenario({ ignoreTerm: true, loadSession: true, turns: [[{ say: "ok" }]] });
  const { h } = hostOf({ idleMs: 100 });
  const key = await started(h, w);
  await until(() => chatOf(h, key).process === "gone");
  const [pid] = recordOf(w.record).pids;
  assert.equal(alive(pid), true, "still ending");
  const sent = await h.send(key, "hi");
  assert.equal(sent.ok, true, sent.message);
  await until(() => replies(h, key).length === 1 && stateOf(h, key) === "idle");
  assert.equal(recordOf(w.record).pids.length, 2);
  assert.deepEqual(prompts(w), ["hi"]);
});

test("an ask the agent sends after a Stop is answered cancelled as its turn ends", async () => {
  const w = scenario({ turns: [[{ untilCancel: true }, { askLate: { toolCallId: "t9", options: [ALLOW] } }, { stop: "cancelled" }]] });
  const { h, events } = hostOf();
  const key = await started(h, w);
  await h.send(key, "go");
  await until(() => prompts(w).length === 1);
  await h.cancel(key);
  await until(() => recordOf(w.record).answered.length === 1);
  assert.deepEqual(recordOf(w.record).answered, [{ outcome: "cancelled" }]);
  await until(() => stateOf(h, key) === "idle");
  assert.deepEqual(chatOf(h, key).asks, []);
  const [ask] = asksOf(events);
  assert.ok(events.some((e) => e.type === "askGone" && e.askId === ask.id && e.why === "cancelled"));
  assert.equal(h.busy(), false);
});

test("a chat closed while it's being opened: its session is closed once it's open", async () => {
  const w = scenario({ loadSession: true, close: true, loadDelayMs: 300, turns: [[]] });
  const { h } = hostOf();
  const opening = h.open(HERE, GEMINI, "sess-closing", root, launchOf(w));
  await until(() => recordOf(w.record).got.some((m) => m.method === "session/load"));
  const key = chatKeyOf(HERE, GEMINI, "sess-closing");
  await h.close(key);
  assert.equal(h.chat(key), undefined);
  assert.deepEqual(await opening, { ok: false, message: "This chat isn't open any more.", replayed: false });
  const closes = recordOf(w.record).got.filter((m) => m.method === "session/close");
  assert.deepEqual(closes.map((m) => m.params.sessionId), ["sess-closing"]);
  assert.deepEqual(h.chats(), []);
});

test("an agent that crashes mid-turn: the chat says so; what it printed on stderr isn't logged", async () => {
  const w = scenario({ turns: [[{ say: "starting" }, { crash: true }]] });
  const { h, log } = hostOf();
  const key = await started(h, w);
  await h.send(key, "go");
  await until(() => stateOf(h, key) === "stopped");
  assert.equal(chatOf(h, key).state.stoppedWhy, "The agent crashed.");
  assert.deepEqual(log, ["acp:gemini on this computer: started", "acp:gemini on this computer: ended (crashed)"]);
  assert.ok(!log.join("\n").includes("SECRET"));
});

test("the chats' record that can't be written: the log says so in a fixed line, never its path", async () => {
  const w = scenario({ turns: [[]] });
  const { h, log, stateDir } = hostOf();
  writeFileSync(stateDir, "not a folder");
  await started(h, w);
  assert.deepEqual(log, ["acp:gemini on this computer: started", "agent chats: the record can't be read (ENOTDIR)"]);
  assert.equal(recordsLine("write:EROFS"), "agent chats: the record can't be written (EROFS)");
  assert.equal(recordsLine(`write:${root}/agent-chats.json is gone`), "agent chats: the record can't be written");
  assert.equal(recordsLine("json"), "agent chats: the record isn't one; the next write replaces it");
});
