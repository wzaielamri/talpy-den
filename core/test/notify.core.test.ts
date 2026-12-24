import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, mock, test } from "node:test";
import { Worker } from "node:worker_threads";
import { AwayTracker, AwayWatch } from "../src/away";
import { REPLY_ACTION } from "../src/host";
import { Notifier, poseOf } from "../src/notify";
import { RemoteHost, SharedState } from "../src/remote/remoteHost";
import { serveHost } from "../src/remote/serveHost";
import { demoState } from "../src/shared/demo";
import { ASK_SETTLE_MS } from "../src/shared/pane";
import type { ChatRef, Question, Session } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { holdablePair } from "./support/pair";

// (each test's cache, where the lead's file and away's mark go, is its own: gone after it, XDG_CACHE_HOME
// as it was)
const savedCache = process.env.XDG_CACHE_HOME;
const caches: string[] = [];
afterEach(() => {
  for (const dir of caches.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  if (savedCache === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = savedCache;
});

// Another window's claim, as Notifier's claim makes it: the lead written whole under a name of its own (another
// process's), then renamed over the file
const claimAs = (file: string, lead: Record<string, unknown>) => {
  const written = `${file}.${process.ppid}.${crypto.randomUUID()}`;
  fs.writeFileSync(written, JSON.stringify(lead), { mode: 0o600 });
  fs.renameSync(written, file);
};

// The notifier talks to its host alone (no vscode): which window leads, and a question's buttons (a
// permission prompt's: vscode/test/notify.test.ts, through VsCodeHost)
const setup = () => {
  process.env.XDG_CACHE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-notify-core-"));
  caches.push(process.env.XDG_CACHE_HOME);
  const fake = new FakeHost();
  const notifier = new Notifier(fake, { sound() {} } as never, () => undefined);
  return { fake, notifier };
};

test("an unfocused window that leads notifies; a focused one claims the lead", () => {
  const { fake, notifier } = setup();
  assert.equal(fake.focus.focused, false);
  assert.equal(notifier.isLeader(), true, "no one leads yet: this window takes it");
  // another window leads (a live process that isn't this one): this one doesn't speak until it is focused
  const other = fs.readFileSync(path.join(process.env.XDG_CACHE_HOME!, "talpy-den", "vscode-notify.json"), "utf8");
  assert.equal(JSON.parse(other).pid, process.pid);
  fs.writeFileSync(path.join(process.env.XDG_CACHE_HOME!, "talpy-den", "vscode-notify.json"), JSON.stringify({ pid: process.ppid, at: Date.now() }));
  assert.equal(notifier.isLeader(), false);
  fake.setFocused(true);
  assert.equal(notifier.isLeader(), true);
  notifier.dispose();
});

// Windows that one core process serves (one pid), each its own session, sharing one cache: the lead is a
// window's, not a process's
const windowsOfOneProcess = (...sessionIds: string[]) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-notify-core-"));
  caches.push(cache);
  return sessionIds.map((sessionId) => {
    const fake = new FakeHost();
    fake.environment.sessionId = sessionId;
    fake.environment.variables.XDG_CACHE_HOME = cache;
    return { fake, notifier: new Notifier(fake, { sound() {} } as never, () => undefined), lead: path.join(cache, "talpy-den", "vscode-notify.json") };
  });
};

test("two sessions in one process: only the one focused last leads", () => {
  const [one, two] = windowsOfOneProcess("s1", "s2");
  one.fake.setFocused(true);
  assert.equal(one.notifier.isLeader(), true);
  assert.equal(two.notifier.isLeader(), false);
  one.fake.setFocused(false);
  two.fake.setFocused(true);
  assert.equal(two.notifier.isLeader(), true);
  assert.equal(one.notifier.isLeader(), false);
  one.notifier.dispose();
  two.notifier.dispose();
});

test("a leader that closed hands over", () => {
  const [one, two] = windowsOfOneProcess("s1", "s2");
  two.fake.setFocused(true);
  assert.equal(one.notifier.isLeader(), false, "s2 leads");
  two.notifier.dispose();
  assert.equal(one.notifier.isLeader(), true, "s2 is gone: s1 takes the lead");
  assert.equal(JSON.parse(fs.readFileSync(one.lead, "utf8")).session, "s1");
  one.notifier.dispose();
});

// The core's windows share its one process with each other, and the cache with the in-process VS Code windows of
// other processes: the core's leading window that closes frees the lead (its process lives on, so its file would
// keep it), and only its own lead (the core's leading window closes: the in-process window takes over)
test("a leading window's dispose frees the lead, only its own and only once its session has no window left here", () => {
  const [one, two, again] = windowsOfOneProcess("s1", "s2", "s1");
  one.fake.setFocused(true); // (s1 leads)
  two.notifier.dispose();
  assert.equal(JSON.parse(fs.readFileSync(one.lead, "utf8")).session, "s1", "not the leader's: the lead stays");
  one.notifier.dispose();
  assert.equal(JSON.parse(fs.readFileSync(one.lead, "utf8")).session, "s1", "s1 still has a window here: the lead stays");
  again.notifier.dispose();
  assert.equal(fs.existsSync(one.lead), false, "the leader is gone: the lead is free for a window of any process");
  // a file that names another process isn't this one's to free
  const [three] = windowsOfOneProcess("s3");
  fs.mkdirSync(path.dirname(three.lead), { recursive: true });
  fs.writeFileSync(three.lead, JSON.stringify({ pid: process.ppid, session: "s3", at: Date.now() }));
  three.notifier.dispose();
  assert.equal(JSON.parse(fs.readFileSync(three.lead, "utf8")).pid, process.ppid);
});

// Another window (of any process) claims the lead just as this one frees its own: the new lead stays. The file is
// taken aside before it's read, so a lead written meanwhile is a file of its own, never removed or overwritten
test("a lead claimed while a window frees its own stays", () => {
  const [one, two] = windowsOfOneProcess("s1", "s2");
  // (node:fs itself, as the notifier's code reads it at each call: the bundle's import of it is a copy of getters)
  const nodeFs = require("node:fs") as typeof fs;
  const open = nodeFs.openSync;
  // (as the lead's file is read to free it, another window claims the lead: session)
  const claimingAs = (session: string) => {
    let claimed = false;
    const spy = mock.method(nodeFs, "openSync", ((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      const fd = (open as (...a: unknown[]) => number)(file, ...rest);
      if (!claimed && typeof file === "string" && file.startsWith(one.lead)) {
        claimed = true;
        claimAs(one.lead, { pid: process.ppid, session, at: Date.now() });
      }
      return fd;
    }) as typeof fs.openSync);
    return { claimed: () => claimed, restore: () => spy.mock.restore() };
  };
  one.fake.setFocused(true); // (s1 leads)
  let claim = claimingAs("elsewhere");
  try {
    one.notifier.dispose();
  } finally {
    claim.restore();
  }
  assert.equal(claim.claimed(), true, "(the claim came while the lead was being freed)");
  assert.equal(JSON.parse(fs.readFileSync(one.lead, "utf8")).session, "elsewhere", "the new lead stays");
  // freeing a lead that isn't this window's: put back, unless a newer one came meanwhile
  fs.writeFileSync(one.lead, JSON.stringify({ pid: process.ppid, session: "older", at: Date.now() }));
  claim = claimingAs("newest");
  try {
    two.notifier.dispose();
  } finally {
    claim.restore();
  }
  assert.equal(JSON.parse(fs.readFileSync(one.lead, "utf8")).session, "newest", "the newest lead stays");
  assert.deepEqual(fs.readdirSync(path.dirname(one.lead)).filter((n) => n.startsWith("vscode-notify.json.")), [], "nothing left aside");
});

// Another process reads the lead as this one claims it, again and again (a worker thread here, reading the file on
// its own as a window of another process does): it sees the lead before or after, never half written or empty,
// which it would take as no lead (isLeader claims it, release frees a fresh one). (Claims alone: a window's unfocused
// note takes the lead aside for a moment, as release() does: tested below with a window asking meanwhile)
test("a lead being claimed is never read half written", async () => {
  const [one, two] = windowsOfOneProcess("s1", "s2");
  one.fake.setFocused(true); // (s1 leads: the file is there)
  const stop = new SharedArrayBuffer(4);
  const reader = new Worker(`
    const { parentPort, workerData } = require("node:worker_threads");
    const fs = require("node:fs");
    const stop = new Int32Array(workerData.stop);
    let reads = 0, torn = 0, missing = 0;
    parentPort.postMessage("reading");
    while (Atomics.load(stop, 0) === 0 && reads < 200000) {
      let text;
      try {
        text = fs.readFileSync(workerData.file, "utf8");
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
        missing++;
        continue;
      }
      reads++;
      try { JSON.parse(text); } catch { torn++; }
    }
    parentPort.postMessage({ reads, torn, missing });
  `, { eval: true, workerData: { file: one.lead, stop } });
  try {
    const said = (): Promise<unknown> => new Promise((resolve, reject) => {
      reader.once("message", resolve);
      reader.once("error", reject);
    });
    await said(); // ("reading")
    const counted = said();
    // (each focus claims the lead: written anew, by one window and the other)
    for (let i = 0; i < 1000; i++) {
      two.fake.setFocused(true);
      one.fake.setFocused(true);
    }
    Atomics.store(new Int32Array(stop), 0, 1);
    const { reads, torn, missing } = (await counted) as { reads: number; torn: number; missing: number };
    assert.ok(reads > 0, "the other process read it meanwhile");
    assert.deepEqual({ torn, missing }, { torn: 0, missing: 0 }, "always a whole lead");
    assert.deepEqual(fs.readdirSync(path.dirname(one.lead)).filter((n) => n.startsWith("vscode-notify.json.")), [], "nothing left aside");
  } finally {
    await reader.terminate();
    one.notifier.dispose();
    two.notifier.dispose();
  }
});

// A window that doesn't lead leaves the lead's file alone as it closes: not moved, not rewritten
test("a window that doesn't lead never touches the lead file as it closes", () => {
  const [one, two] = windowsOfOneProcess("s1", "s2");
  two.fake.setFocused(true); // (s2 leads)
  const nodeFs = require("node:fs") as typeof fs;
  const touched: string[] = [];
  const names = ["renameSync", "linkSync", "rmSync", "unlinkSync", "writeFileSync"] as const;
  const spies = names.map((name) => {
    const real = nodeFs[name] as (...a: unknown[]) => unknown;
    return mock.method(nodeFs, name, ((...args: unknown[]) => {
      touched.push(name);
      return real.apply(nodeFs, args);
    }) as never);
  });
  try {
    one.notifier.dispose();
  } finally {
    for (const spy of spies) spy.mock.restore();
  }
  assert.deepEqual(touched, [], "nothing moved, removed or written");
  assert.equal(JSON.parse(fs.readFileSync(one.lead, "utf8")).session, "s2");
  two.notifier.dispose();
});

test("an old lead file ({pid} only) of another live process keeps its lead", () => {
  const [one] = windowsOfOneProcess("s1");
  fs.mkdirSync(path.dirname(one.lead), { recursive: true });
  fs.writeFileSync(one.lead, JSON.stringify({ pid: process.ppid, at: Date.now() }));
  assert.equal(one.notifier.isLeader(), false);
  one.notifier.dispose();
});

test("a lead file naming a process that's gone: this window takes the lead", () => {
  const [one] = windowsOfOneProcess("s1");
  const gone = spawnSync("true").pid; // (it ran, exited and was reaped)
  fs.mkdirSync(path.dirname(one.lead), { recursive: true });
  fs.writeFileSync(one.lead, JSON.stringify({ pid: gone, session: "x", at: Date.now() }));
  assert.equal(one.notifier.isLeader(), true);
  const lead = JSON.parse(fs.readFileSync(one.lead, "utf8"));
  assert.deepEqual([lead.pid, lead.session], [process.pid, "s1"], "the file names this window now");
  one.notifier.dispose();
});

test("the host's use state drives the away watch: its first use marks the window used, nothing to sum up; in use again after it left, it came back", () => {
  const { fake } = setup();
  const mark = path.join(process.env.XDG_CACHE_HOME!, "talpy-den", "vscode-active.json");
  const backs: number[] = [];
  const watch = new AwayWatch(fake, (now) => backs.push(now));
  assert.equal(fs.existsSync(mark), false, "started in the background: not used yet");
  fake.setActive(true); // (the first use of a window that started in the background: nothing to sum up)
  assert.equal(JSON.parse(fs.readFileSync(mark, "utf8")).pid, process.pid, "marked: this window was in use");
  assert.deepEqual(backs, []);
  fake.setActive(false);
  assert.notEqual(watch.tracker.since, null, "left");
  fake.setActive(true);
  assert.equal(backs.length, 1, "back");
  watch.dispose();
});

test("a question with an option named Open: its own Open button opens the chat, the option answers", async () => {
  const { fake, notifier } = setup();
  const answers: unknown[] = [];
  const opened: string[] = [];
  notifier.panes = {
    answer: async (_c: unknown, d: string, _s: unknown, _n: string, a: unknown) => (answers.push([d, a]), { ok: true, message: "" }),
    open: (c: { name: string }) => opened.push(c.name),
  } as never;
  const q = { question: "Open the PR or draft it?", header: "PR", multiSelect: false, options: [{ label: "Open", description: "" }, { label: "Draft", description: "" }] };
  const s = {
    ...demoState(Date.now()).status!.groups[0].sessions[0], state: "waiting", name: "pr",
    permission: { tool: "AskUserQuestion", line: q.question, command: "", file: "", diff: [], always: "", questions: [q], request: "r1", answer: "hook" },
  } as unknown as Session;
  const notify = async () => {
    notifier.handle({ notices: [{ key: s.key, kind: "waiting", title: "pr asks you", body: "", session: s }], petEvents: [], sound: "", finished: [] });
    await new Promise((r) => setTimeout(r, 10));
  };
  fake.answer.message = () => 3; // the last button: Open
  await notify();
  assert.deepEqual(fake.recorded.messages[0].actions, ["Open", "Draft", "Other…", "Open"]);
  assert.deepEqual([opened.length, answers], [1, []], "Open opened the chat");
  fake.answer.message = () => 0; // the option: Open
  await notify();
  assert.deepEqual([opened.length, answers], [1, [["answer", { [q.question]: ["Open"] }]]], "the option answered");
  notifier.dispose();
});

// Another coding agent's form (answer "acp"): its one question's choices as buttons, a box for words of your own (its
// default in it), else one question after the other; the answers go to its host, by the ask's id
test("an agent's form: a button per choice, your own words where it takes them, answered through its host", async () => {
  const { fake, notifier } = setup();
  notifier.clicks.settleMs = 0;
  const answered: unknown[] = [];
  const from: unknown[] = []; // (the chat each answer is given for)
  notifier.agents = () => ({ answer: (id: string, option: string | null, answers?: unknown, of?: ChatRef) => (answered.push([id, option, answers]), from.push([of?.host, of?.chatId]), { ok: true, message: "" }) }) as never;
  const asking = (questions: Question[]) => ({
    ...demoState(Date.now()).status!.groups[0].sessions[0], state: "waiting", name: "api",
    permission: { tool: "tool", line: "Pick one", command: "", file: "", diff: [], always: "", questions, request: "ask-9", answer: "acp", options: [] },
  }) as unknown as Session;
  const notify = async (s: Session) => {
    notifier.handle({ notices: [{ key: s.key, kind: "waiting", title: "api asks you", body: "", session: s }], petEvents: [], sound: "", finished: [] });
    await new Promise((r) => setTimeout(r, 10));
  };
  const branch = { question: "Which branch?", header: "Branch", multiSelect: false, options: [{ label: "main", description: "" }, { label: "dev", description: "" }],
                   other: false, preset: "main", required: true };
  fake.answer.message = () => "dev";
  await notify(asking([branch]));
  assert.deepEqual(fake.recorded.messages[0].actions, ["main", "dev", "Open"], "no words of its own: no Other…");
  assert.deepEqual(answered, [["ask-9", "accept", { "Which branch?": ["dev"] }]]);
  assert.deepEqual(from, [[undefined, asking([]).chatId]]);
  const name = { question: "Your name?", header: "Name", multiSelect: false, options: [], other: true, preset: "Ada", required: true };
  fake.answer.message = () => "Answer…";
  fake.answer.input = (o) => (o.value === "Ada" ? " Ada L. " : undefined);
  await notify(asking([name]));
  assert.deepEqual(fake.recorded.messages[1].actions, ["Answer…", "Open"]);
  assert.deepEqual(answered[1], ["ask-9", "accept", { "Your name?": ["Ada L."] }], "its default in the box");
  fake.answer.pick = (items) => items.find((i) => i.label === "main");
  fake.answer.input = () => "Grace";
  await notify(asking([branch, name]));
  assert.deepEqual(fake.recorded.picks.at(-1)!.items.map((i) => i.label), ["main", "dev"], "a choice: no Other…");
  assert.deepEqual(answered[2], ["ask-9", "accept", { "Which branch?": ["main"], "Your name?": ["Grace"] }]);
  // (a choice that reads as an icon's markup: its words in the picker, and as they are in the answer)
  const nproc = { ...branch, options: [{ label: "make -j$(nproc)", description: "" }] };
  fake.answer.pick = (items) => items[0];
  await notify(asking([nproc, name]));
  assert.equal(fake.recorded.picks.at(-1)!.items[0].label, "make -j$\u200b(nproc)");
  assert.deepEqual((answered.pop() as unknown[])[2], { "Which branch?": ["make -j$(nproc)"], "Your name?": ["Grace"] });
  // (a choice's words on a button: one line, short; the agent's own label its answer)
  const long = "release/2027-q1\nthe one with the parser fix and the new tests";
  const pick = { ...branch, options: [{ label: long, description: "" }, { label: "\u202e", description: "" }] };
  fake.answer.message = (_text, actions) => actions[0];
  await notify(asking([pick]));
  assert.deepEqual(fake.recorded.messages.at(-1)!.actions, ["release/2027-q1 the one with the parser…", "Choice 2", "Open"]);
  assert.deepEqual(answered[3], ["ask-9", "accept", { "Which branch?": [long] }]);
  notifier.dispose();
});

// Another agent's finished chat: Reply… as Claude's have it, your words sent through Talpy Chat (its driver: the agents'
// host)
test("an agent's finished chat: Reply… sends your words through Talpy Chat", async () => {
  const { fake, notifier } = setup();
  const replies: [string, string, string][] = [];
  notifier.panes = { reply: async (chat: { profileDir: string; key: string }, text: string) => (replies.push([chat.profileDir, chat.key, text]), { ok: true, message: "" }) } as never;
  const s = demoState(Date.now()).status!.groups[0].sessions[0];
  const done = (session: Session) => notifier.handle({ notices: [{ key: session.key, kind: "done", title: `${session.name} finished`, body: "", session }],
                                                       petEvents: [], sound: "", finished: [] });
  done(s);
  fake.answer.message = (text, actions) => (text.startsWith("c1 finished") && actions.includes(REPLY_ACTION) ? REPLY_ACTION : undefined);
  fake.answer.input = () => "Now the docs";
  done({ ...s, key: "acp||acp:gemini|c1", name: "c1", chatId: "c1", sessionId: "c1", profileDir: "acp:gemini", entrypoint: "acp" });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(fake.recorded.messages.map((m) => m.actions), [[REPLY_ACTION, "Open"], [REPLY_ACTION, "Open"]]);
  assert.deepEqual(replies, [["acp:gemini", "acp||acp:gemini|c1", "Now the docs"]]);
  notifier.dispose();
});

// VS Code's windows without the core service: each has its own agents' host, its chats listed in that window alone, so
// that window notifies of them though another leads (the leading one only of its own: never twice); Claude's chats,
// which every window lists, the leading one alone
test("a window's own agents: notified there though another window leads; Claude's only by the leading one", async () => {
  const [one, two, three] = windowsOfOneProcess("s1", "s2", "s3");
  const sounds: string[] = [];
  for (const w of [one, two, three]) (w.notifier as unknown as { backend: unknown }).backend = { sound: (file: string) => sounds.push(file) };
  one.fake.setFocused(true);
  assert.equal(one.notifier.isLeader(), true);
  two.notifier.ownAgents = true;
  const s = demoState(Date.now()).status!.groups[0].sessions[0];
  const agent = { ...s, key: "acp:gemini/c1", name: "fix it", entrypoint: "acp", reason: "failed" } as Session;
  const changes = { notices: [{ key: s.key, kind: "done" as const, title: `${s.name} finished`, body: "", session: s },
                              { key: agent.key, kind: "done" as const, title: "fix it failed", body: "", session: agent }],
                    petEvents: [], sound: "done" as const, finished: [] };
  two.notifier.handle(changes);
  three.notifier.handle(changes);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(two.fake.recorded.messages.map((m) => m.text), ["fix it failed — "], "its own agent's chat, not Claude's");
  assert.deepEqual(three.fake.recorded.messages, [], "no agents of its own: nothing, another window leads");
  assert.equal(sounds.length, 1, "its notice's sound");
  // You're away: the leading window holds Claude's finished chats back for its away digest, the only one shown as a
  // notification, which doesn't list this window's agents (it doesn't see them): they're told here at once, so each is
  // told once
  two.notifier.handle(changes, { holdDone: true });
  one.notifier.handle({ ...changes, notices: changes.notices.slice(0, 1) }, { holdDone: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(two.fake.recorded.messages.map((m) => m.text), ["fix it failed — ", "fix it failed — "], "not held back");
  assert.deepEqual([one.fake.recorded.messages, sounds.length], [[], 2], "the leading window: held for its digest, no sound");
  for (const w of [one, two, three]) w.notifier.dispose();
});

// Another agent's chat finished while you're away, where its window leads: held for the away digest, as Claude's (that
// window lists it: its digest has it, AwayTracker.note); where another leads, told at once (the test above)
test("an agent's finished chat is held for the away digest where its window leads, as Claude's; in the digest then", async () => {
  const [one] = windowsOfOneProcess("s1");
  const sounds: string[] = [];
  (one.notifier as unknown as { backend: unknown }).backend = { sound: (file: string) => sounds.push(file) };
  one.fake.setFocused(true);
  one.notifier.ownAgents = true;
  const s = demoState(Date.now()).status!.groups[0].sessions[0];
  const agent = { ...s, key: "acp:gemini/c1", name: "fix it", entrypoint: "acp", reason: "" } as Session;
  one.notifier.handle({ notices: [{ key: s.key, kind: "done", title: `${s.name} finished`, body: "", session: s },
                                  { key: agent.key, kind: "done", title: "fix it finished", body: "", session: agent }],
                        petEvents: [], sound: "done", finished: [] }, { holdDone: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([one.fake.recorded.messages, sounds.length], [[], 0], "both held");
  one.notifier.dispose();
  // (in the digest of the window that held it; not where it was told at once)
  const NOW = Date.now();
  const finished = [{ id: "acp:gemini/c1", at: NOW, session: agent }];
  for (const [agents, lines] of [[true, ["Finished: fix it"]], [false, []]] as const) {
    const tracker = new AwayTracker();
    tracker.leave(NOW - 3_600_000);
    tracker.note({ finished } as never, [], NOW, agents);
    assert.deepEqual(tracker.back(NOW, NOW - 3_600_000, [], 0)?.lines ?? [], lines);
  }
});

// The core's agents' chats (its host, shared by its windows) while the lead is a window of another process (VS Code's
// on its own core, which doesn't list them): told by one window of the core, the app's where it's there, else the one
// focused last; Claude's by the leading window alone. The lead in the core: its leading window tells them, as Claude's
test("the core's agents are told by one of its windows while another process's window leads", async () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-notify-core-"));
  caches.push(cache);
  const lead = path.join(cache, "talpy-den", "vscode-notify.json");
  const window = (sessionId: string, client: "vscode" | "app" = "vscode") => {
    const fake = new FakeHost({ client });
    fake.environment.sessionId = sessionId;
    fake.environment.variables.XDG_CACHE_HOME = cache;
    const notifier = new Notifier(fake, { sound() {} } as never, () => undefined);
    notifier.agents = () => undefined; // (the core's agents' host, shared: ownAgents stays false)
    return { fake, notifier };
  };
  const [one, two] = [window("s1"), window("s2")];
  const s = demoState(Date.now()).status!.groups[0].sessions[0];
  const agent = { ...s, key: "acp:gemini/c1", name: "fix it", entrypoint: "acp" } as Session;
  const changes = { notices: [{ key: s.key, kind: "done" as const, title: `${s.name} finished`, body: "", session: s },
                              { key: agent.key, kind: "done" as const, title: "fix it finished", body: "", session: agent }],
                    petEvents: [], sound: "done" as const, finished: [] };
  const told = async (...ws: { fake: FakeHost; notifier: Notifier }[]) => {
    for (const w of ws) w.fake.recorded.messages.length = 0;
    for (const w of ws) w.notifier.handle(changes);
    await new Promise((r) => setTimeout(r, 10));
    return ws.map((w) => w.fake.recorded.messages.map((m) => m.text));
  };
  // two was focused last; then a window of another process took the lead (focused there)
  one.fake.setFocused(true);
  one.fake.setFocused(false);
  two.fake.setFocused(true);
  two.fake.setFocused(false);
  claimAs(lead, { pid: process.ppid, session: "own-window", client: "vscode", focused: true, at: Date.now() });
  assert.deepEqual(await told(one, two), [[], ["fix it finished — "]], "the core's agents by the one focused last; Claude's by the other process");
  // the app's session is there: it tells them (on the desktop, as its notifications go)
  const app = window("app-window", "app");
  claimAs(lead, { pid: process.ppid, session: "own-window", client: "vscode", focused: true, at: Date.now() });
  assert.deepEqual(await told(one, two, app), [[], [], ["fix it finished — "]], "the app's");
  // a window of the core leads: it tells them, with Claude's
  one.fake.setFocused(true);
  assert.deepEqual(await told(one, two, app), [[`${s.name} finished — `, "fix it finished — "], [], []], "the leading window, everything");
  for (const w of [one, two, app]) w.notifier.dispose();
});

// The app and VS Code share one lead: the lead file says which kind of window leads and whether it's
// focused, and the app's session says it's there (app-notify.json, kept fresh while it runs). A VS Code window nobody
// looks at leaves the notifications to the app while the app is there (a toast in it is one nobody sees), whichever
// session hears a change first; the app takes the lead from it. Setups of VS Code alone behave as before.
const appAndVsCode = (o: { app?: boolean; windows?: string[] } = {}) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-notify-core-"));
  caches.push(cache);
  const window = (client: "vscode" | "app", sessionId: string) => {
    const fake = new FakeHost({ client });
    fake.environment.sessionId = sessionId;
    fake.environment.variables.XDG_CACHE_HOME = cache;
    return { fake, notifier: new Notifier(fake, { sound() {} } as never, () => undefined) };
  };
  const file = path.join(cache, "talpy-den", "vscode-notify.json");
  const lead = (): { session?: string; client?: string; focused?: boolean } => {
    const { session, client, focused } = JSON.parse(fs.readFileSync(file, "utf8"));
    return { session, client, focused };
  };
  const windows = (o.windows ?? ["code-window"]).map((id) => window("vscode", id));
  const app = o.app === false ? undefined : window("app", "app-session");
  const all = [...windows, ...(app ? [app] : [])];
  // (each window's notifier handles the same change, in this order; how many notifications each showed)
  const notify = (name: string, order = all) => {
    for (const w of order) w.notifier.handle(waitingChat(name));
    return all.map((w) => w.fake.recorded.messages.filter((m) => m.text.includes(name)).length);
  };
  const dispose = () => {
    for (const w of all) w.notifier.dispose();
  };
  return { code: windows[0], windows, app: app!, lead, file, present: path.join(cache, "talpy-den", "app-notify.json"), notify, dispose };
};

// A chat that waits for you, as the dashboard hands it to the notifier
const waitingChat = (name: string) => ({
  notices: [{ key: name, kind: "waiting" as const, title: `${name} needs your input`, body: "", session: { ...demoState(Date.now()).status!.groups[0].sessions[0], state: "waiting", name, permission: null } as unknown as Session }],
  petEvents: [], sound: "" as const, finished: [],
});

// (real time, at most ms)
const waitFor = async (what: () => boolean, ms = 5000): Promise<boolean> => {
  for (const end = Date.now() + ms; !what(); await new Promise((r) => setTimeout(r, 20))) if (Date.now() > end) return false;
  return true;
};

test("VS Code focused: VS Code's toast", () => {
  const { code, app, lead, notify, dispose } = appAndVsCode();
  try {
    code.fake.setFocused(true);
    assert.deepEqual(lead(), { session: "code-window", client: "vscode", focused: true });
    assert.equal(app.notifier.isLeader(), false, "the app doesn't take the lead from the window you look at");
    assert.deepEqual(notify("fix-auth", [app, code]), [1, 0], "VS Code's toast, in the window you look at; not the app's");
    assert.deepEqual(notify("fix-tests", [code, app]), [1, 0]);
  } finally {
    dispose();
  }
});

test("VS Code focused last, then nothing focused: the app's desktop notification, not VS Code's toast", () => {
  const { code, app, lead, present, notify, dispose } = appAndVsCode();
  try {
    assert.deepEqual(JSON.parse(fs.readFileSync(present, "utf8")).session, "app-session", "the app says it's there");
    code.fake.setFocused(true);
    code.fake.setFocused(false);
    assert.deepEqual(lead(), { session: "code-window", client: "vscode", focused: false }, "noted at once, the app being there");
    // whichever session handles the change first (VS Code's hears an SSH host's first: it watches them)
    assert.deepEqual(notify("fix-auth", [code, app]), [0, 1], "the app's notification (with no app window focused: on the desktop)");
    assert.deepEqual(lead(), { session: "app-session", client: "app", focused: false });
    assert.deepEqual(notify("fix-tests", [app, code]), [0, 1]);
    // VS Code focused again: its toast again
    code.fake.setFocused(true);
    assert.deepEqual(notify("fix-docs", [app, code]), [1, 0]);
    assert.deepEqual(notify("fix-lint", [code, app]), [1, 0]);
  } finally {
    dispose();
  }
});

test("two VS Code windows and the app: the focused window notifies, else the app", () => {
  const { windows: [one, two], app, notify, dispose } = appAndVsCode({ windows: ["one", "two"] });
  try {
    one.fake.setFocused(true);
    assert.deepEqual(notify("chat-a"), [1, 0, 0]);
    one.fake.setFocused(false);
    two.fake.setFocused(true);
    assert.deepEqual(notify("chat-b", [app, one, two]), [0, 1, 0]);
    two.fake.setFocused(false);
    assert.deepEqual(notify("chat-c", [one, two, app]), [0, 0, 1], "none focused: the app");
    assert.deepEqual(notify("chat-d", [two, app, one]), [0, 0, 1]);
    one.fake.setFocused(true);
    assert.deepEqual(notify("chat-e", [app, two, one]), [1, 0, 0]);
  } finally {
    dispose();
  }
});

test("an app that's gone (its process ended, or its note gone stale): VS Code behaves as without it", () => {
  const { code, present, notify, dispose } = appAndVsCode({ app: false });
  try {
    code.fake.setFocused(true);
    code.fake.setFocused(false);
    fs.writeFileSync(present, JSON.stringify({ pid: spawnSync("true").pid, session: "app-session", at: Date.now() }));
    assert.equal(code.notifier.isLeader(), true, "a dead app's note is ignored");
    assert.deepEqual(notify("chat-a"), [1]);
    fs.writeFileSync(present, JSON.stringify({ pid: process.ppid, session: "app-session", at: Date.now() - 10 * 60000 }));
    assert.equal(code.notifier.isLeader(), true, "a stale one too (an app that hangs)");
    fs.writeFileSync(present, JSON.stringify({ pid: process.ppid, session: "app-session", at: Date.now() }));
    assert.equal(code.notifier.isLeader(), false, "a live one: the app notifies");
  } finally {
    dispose();
  }
});

test("the app starting while an unfocused VS Code window leads: it takes the lead once that window asks", () => {
  const { code, file, dispose } = appAndVsCode({ app: false });
  const fake = new FakeHost({ client: "app" });
  fake.environment.sessionId = "late-app";
  fake.environment.variables.XDG_CACHE_HOME = path.dirname(path.dirname(file));
  let app: Notifier | undefined;
  try {
    code.fake.setFocused(true);
    code.fake.setFocused(false);
    // (its lead says it's focused still: taken before the app came, its note not written yet)
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, session: "code-window", at: Date.now(), client: "vscode", focused: true }));
    app = new Notifier(fake, { sound() {} } as never, () => undefined);
    assert.equal(app.isLeader(), false, "the lead says VS Code's window is focused");
    assert.equal(code.notifier.isLeader(), false, "VS Code's window, unfocused, leaves it to the app and notes it");
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).focused, false);
    assert.equal(app.isLeader(), true);
  } finally {
    app?.dispose();
    dispose();
  }
});

test("the app starting just after VS Code's window lost the focus: exactly one notifies, whichever hears it first", () => {
  const { code, file, dispose } = appAndVsCode({ app: false });
  const fake = new FakeHost({ client: "app" });
  fake.environment.sessionId = "late-app";
  fake.environment.variables.XDG_CACHE_HOME = path.dirname(path.dirname(file));
  let app: Notifier | undefined;
  try {
    code.fake.setFocused(true);
    code.fake.setFocused(false); // (noted at once: the app may come at any moment)
    app = new Notifier(fake, { sound() {} } as never, () => undefined);
    for (const [name, order] of [["chat-p4a", [app, code.notifier]], ["chat-p4b", [code.notifier, app]]] as const) {
      for (const n of order) n.handle(waitingChat(name));
      const told = [code.fake, fake].map((f) => f.recorded.messages.filter((m) => m.text.includes(name)).length);
      assert.deepEqual(told, [0, 1], `${name}: the app's, on the desktop`);
    }
  } finally {
    app?.dispose();
    dispose();
  }
});

// Another window asks while the unfocused note has the lead aside (VS Code alone): it finds none and claims it, and
// the note then leaves that claim be. The window focused last no longer leads, but one window does, and only one
test("a window asking while another's unfocused note is written: exactly one notifies", () => {
  const { windows: [one, two], file, notify, dispose } = appAndVsCode({ app: false, windows: ["one", "two"] });
  const nodeFs = require("node:fs") as typeof fs;
  const open = nodeFs.openSync;
  let asked: boolean | undefined;
  one.fake.setFocused(true);
  const spy = mock.method(nodeFs, "openSync", ((f: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    const fd = (open as (...a: unknown[]) => number)(f, ...rest);
    if (asked === undefined && typeof f === "string" && f.startsWith(`${file}.`)) asked = two.notifier.isLeader();
    return fd;
  }) as typeof fs.openSync);
  try {
    one.fake.setFocused(false);
  } finally {
    spy.mock.restore();
  }
  try {
    assert.equal(asked, true, "(it asked while the lead was aside, found none, and claimed it)");
    assert.deepEqual(notify("chat-p7a", [one, two]), [0, 1]);
    assert.deepEqual(notify("chat-p7b", [two, one]), [0, 1]);
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith("vscode-notify.json.")), [], "nothing left aside");
  } finally {
    dispose();
  }
});

test("an older live lead ({pid, session}) beside the app: it keeps the lead, as before", () => {
  const { code, app, file, dispose } = appAndVsCode();
  try {
    fs.writeFileSync(file, JSON.stringify({ pid: process.ppid, session: "older-window", at: Date.now() }));
    assert.equal(app.notifier.isLeader(), false, "not known to be unfocused: the app leaves it be");
    assert.equal(code.notifier.isLeader(), false);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).session, "older-window");
  } finally {
    dispose();
  }
});

test("VS Code alone: the window focused last leads, focused or not, as before", async () => {
  const { windows: [one, two], lead, present, notify, dispose } = appAndVsCode({ app: false, windows: ["one", "two"] });
  try {
    one.fake.setFocused(true);
    one.fake.setFocused(false);
    assert.equal(lead().focused, false, "noted at once");
    assert.equal(fs.existsSync(present), false, "no app");
    assert.deepEqual(notify("chat-a", [two, one]), [1, 0]);
    two.fake.setFocused(true);
    two.fake.setFocused(false);
    assert.deepEqual(notify("chat-b", [one, two]), [0, 1]);
  } finally {
    dispose();
  }
});

test("a window that loses the focus keeps a lead it no longer has to itself: another's claim meanwhile stays", async () => {
  const [one, two] = windowsOfOneProcess("s1", "s2");
  try {
    one.fake.setFocused(true);
    one.fake.setFocused(false);
    two.fake.setFocused(true); // (the focus went to another window: it claims the lead at once)
    await new Promise((r) => setTimeout(r, 600));
    const { session, focused } = JSON.parse(fs.readFileSync(one.lead, "utf8"));
    assert.deepEqual({ session, focused }, { session: "s2", focused: true }, "s1's unfocused note never writes over s2's lead");
    two.fake.setFocused(false);
    assert.ok(await waitFor(() => JSON.parse(fs.readFileSync(one.lead, "utf8")).focused === false));
    assert.deepEqual([one.notifier.isLeader(), two.notifier.isLeader()], [false, true]);
  } finally {
    one.notifier.dispose();
    two.notifier.dispose();
  }
});

// The note is taken aside and read there, as release() frees a lead: a claim another window (of any process) makes
// while it's written is a file of its own, never written over
test("a window's unfocused note never writes over a claim made while it's written", async () => {
  const [one] = windowsOfOneProcess("s1");
  const nodeFs = require("node:fs") as typeof fs;
  const open = nodeFs.openSync;
  let claimed = false;
  one.fake.setFocused(true);
  const spy = mock.method(nodeFs, "openSync", ((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    const fd = (open as (...a: unknown[]) => number)(file, ...rest);
    if (!claimed && typeof file === "string" && file.startsWith(`${one.lead}.`)) {
      claimed = true;
      claimAs(one.lead, { pid: process.ppid, session: "elsewhere", at: Date.now(), client: "vscode", focused: true });
    }
    return fd;
  }) as typeof fs.openSync);
  try {
    one.fake.setFocused(false);
    assert.ok(await waitFor(() => claimed, 2000), "(the claim came while the note was written)");
  } finally {
    spy.mock.restore();
  }
  const { session, focused } = JSON.parse(fs.readFileSync(one.lead, "utf8"));
  assert.deepEqual({ session, focused }, { session: "elsewhere", focused: true }, "the claim stays");
  assert.deepEqual(fs.readdirSync(path.dirname(one.lead)).filter((n) => n.startsWith("vscode-notify.json.")), [], "nothing left aside");
  one.notifier.dispose();
});

// The app's away is the screen locked, VS Code's a window in use: the app writes no mark
// of use that VS Code's windows read (vscode-active.json), and reads none of theirs
test("the app's away is its own: VS Code unused for 45 min holds for its digest while the app runs unlocked, and back", () => {
  const { code, app, dispose } = appAndVsCode();
  mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const codeWatch = new AwayWatch(code.fake, () => undefined);
  const appWatch = new AwayWatch(app.fake, () => undefined);
  const mark = path.join(code.fake.environment.variables.XDG_CACHE_HOME!, "talpy-den", "vscode-active.json");
  try {
    app.fake.setActive(true); // (the app in use: the screen unlocked)
    assert.equal(fs.existsSync(mark), false, "the app marks nothing VS Code reads");
    code.fake.setActive(true);
    code.fake.setActive(false); // (VS Code left)
    mock.timers.tick(45 * 60000);
    assert.equal(codeWatch.holding(Date.now(), 30 * 60000), true, "away from VS Code 45 min: finished chats wait for its digest");
    // the other way: the app away (locked) while VS Code is in use
    code.fake.setActive(true);
    app.fake.setActive(false);
    mock.timers.tick(45 * 60000);
    assert.equal(appWatch.holding(Date.now(), 30 * 60000), true, "locked 45 min: VS Code's use doesn't count for the app");
  } finally {
    codeWatch.dispose();
    appWatch.dispose();
    mock.timers.reset();
    dispose();
  }
});

// Connected to the core, the app's note (app-notify.json) is the core's to keep fresh, and a hung app keeps its socket
// open: the core pings it (remoteHost.ts, every 20 s), its note says when it last answered, and isn't kept fresh while
// it doesn't (no answer in 10 s). So VS Code takes the notifications back within a minute of the app's last answer,
// as from an app whose process ended; once the app answers again, they're the app's again
test("an app that stops answering, its connection still open: VS Code notifies again within a minute, and leaves it to the app once it answers", async () => {
  mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: Date.now() });
  const { code, dispose } = appAndVsCode({ app: false });
  const { win, core, hold } = holdablePair();
  const fake = new FakeHost({ client: "app" });
  fake.environment.sessionId = "app-session";
  fake.environment.variables.XDG_CACHE_HOME = code.fake.environment.variables.XDG_CACHE_HOME;
  const served = serveHost(win, fake, []);
  const host = new RemoteHost(core, { ...served.snapshot(), editor: { claudeCodeInstalled: false, localPanelConfigDir: "", localPanelProfileKey: "" },
    chats: { openLater: false, sideBar: false, sideShown: false, sideMade: false }, pages: [] }, new SharedState(), "app");
  served.start();
  const app = new Notifier(host, { sound() {} } as never, () => undefined);
  // (mocked seconds, what crosses the connection arriving after each: it goes by real turns)
  const seconds = async (n: number) => {
    for (let i = 0; i < n; i++) {
      mock.timers.tick(1000);
      for (let turn = 0; turn < 6; turn++) await new Promise<void>((done) => setImmediate(done));
    }
  };
  try {
    code.fake.setFocused(true);
    code.fake.setFocused(false);
    assert.equal(code.notifier.isLeader(), false, "the app is there: VS Code leaves it the notifications");
    await seconds(25); // (a ping answered)
    assert.equal(code.notifier.isLeader(), false);
    // (the app hears a change first and takes the lead from VS Code's unfocused note, as it would: then it hangs)
    assert.equal(app.isLeader(), true, "the app takes the lead");
    assert.equal(JSON.parse(fs.readFileSync(code.fake.environment.variables.XDG_CACHE_HOME + "/talpy-den/vscode-notify.json", "utf8")).client, "app");
    hold(true); // (the app hangs, its connection open)
    await seconds(30);
    assert.equal(code.notifier.isLeader(), false, "a silence of half a minute changes nothing");
    let silent = 30;
    while (!code.notifier.isLeader() && silent < 180) {
      await seconds(1);
      silent++;
    }
    assert.ok(silent <= 60, `VS Code leads again ${silent} s after the app went silent`);
    hold(false); // (it answers again)
    let back = 0;
    while (code.notifier.isLeader() && back < 60) {
      await seconds(1);
      back++;
    }
    assert.ok(back <= 20, `the app's again ${back} s after it answers`);
  } finally {
    app.dispose();
    host.dispose();
    served.dispose();
    win.close("the test is done");
    core.close("the test is done");
    mock.timers.reset();
    dispose();
  }
});

// The screen unlocked after a lunch-time lock, VS Code focused before it: the app's away ends (the lock) as VS Code's
// window gets the focus back, in either order. One "While you were away" shows: VS Code's, in its focused window; the
// app's waits a second and leaves it to a focused VS Code window
test("after a lock, the app's digest and VS Code's: one shows, VS Code's in its focused window, whichever comes first", () => {
  const { code, app, dispose } = appAndVsCode();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
  const digest = { away: 3600000, title: "While you were away (1h)", lines: ["a chat finished"], message: "While you were away (1h): a chat finished", first: null };
  const shown = (w: typeof code) => w.fake.recorded.messages.filter((m) => m.text.startsWith("While you were away")).length;
  try {
    code.fake.setFocused(true);
    code.fake.setFocused(false); // (the screen locked)
    // unlocked: the app hears it first, then VS Code's window gets the focus back
    app.notifier.digest(digest, () => undefined);
    code.fake.setFocused(true);
    code.notifier.digest(digest, () => undefined);
    mock.timers.tick(1500);
    assert.deepEqual([shown(code), shown(app)], [1, 0]);
    // no VS Code window focused after the lock: the app's shows, once
    code.fake.setFocused(false);
    app.notifier.digest(digest, () => undefined);
    assert.equal(shown(app), 0, "(it waits a second first)");
    mock.timers.tick(1500);
    assert.deepEqual([shown(code), shown(app)], [1, 1]);
  } finally {
    mock.timers.reset();
    dispose();
  }
});

// A process that ended between writing a lead (or the app's note, or a lead taken aside) and its rename left the file
// under its own name: the next notifier sweeps those of processes that have ended, and leaves a live one's
test("a lead's, the app's note's or a mark of use's temp file a process that ended left is swept", () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-notify-core-"));
  caches.push(cache);
  const dir = path.join(cache, "talpy-den");
  fs.mkdirSync(dir, { recursive: true });
  const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const left = [`vscode-notify.json.2147483646.${uuid}`, `app-notify.json.2147483646.${uuid}`, `vscode-active.json.2147483646.${uuid}`];
  const kept = [`vscode-notify.json.${process.ppid}.${uuid}`, "vscode-notify.json.2147483646.not-a-uuid", "other.json.2147483646." + uuid];
  for (const n of [...left, ...kept]) fs.writeFileSync(path.join(dir, n), "{}");
  const fake = new FakeHost();
  fake.environment.variables.XDG_CACHE_HOME = cache;
  const notifier = new Notifier(fake, { sound() {} } as never, () => undefined);
  try {
    assert.deepEqual(fs.readdirSync(dir).sort(), [...kept].sort());
  } finally {
    notifier.dispose();
  }
});

// The app's host: a chat's notices through notice (FakeHost with notices), the Notifier's code in a folder of the
// test's, the poses beside it as the build puts them (pets/notify-<pose>.svg; poses false: none there)
const POSES = ["oncall", "trophy", "sad", "limit", "error"] as const;
const appNotifier = (o: { poses?: boolean } = {}) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-notify-core-"));
  caches.push(cache);
  const core = path.join(cache, "core");
  fs.mkdirSync(path.join(core, "code"), { recursive: true });
  if (o.poses !== false) {
    fs.mkdirSync(path.join(core, "pets"));
    for (const pose of POSES) fs.writeFileSync(path.join(core, "pets", `notify-${pose}.svg`), "<svg/>");
  }
  const fake = new FakeHost({ client: "app", notices: true });
  fake.environment.variables.XDG_CACHE_HOME = cache;
  const notifier = new Notifier(fake, { sound() {}, codeDir: path.join(core, "code") } as never, () => undefined);
  return { fake, notifier, pets: path.join(core, "pets") };
};
const chatOf = (o: Record<string, unknown>) => ({ ...demoState(Date.now()).status!.groups[0].sessions[0], permission: null, ...o }) as unknown as Session;
const noticed = (...notices: { key: string; kind: "waiting" | "done" | "stopped" | "overlap" | "reset"; title: string; body: string; session: Session }[]) =>
  ({ notices, petEvents: [], sound: "" as const, finished: [] });

// Deny with a Note…: its box asks what the chat's own agent should do instead (Claude's, or another's by its name)
// The notification of the next prompt (or of another chat's) shows where the last one was: a double click's second lands
// on it
test("a click on a prompt's notification a moment after the last one answers nothing: it's shown again; Open still opens", async () => {
  const { fake, notifier } = appNotifier();
  try {
    const answered: unknown[] = [], opened: string[] = [];
    notifier.panes = { answer: async (_c: unknown, d: string, s: { request: string }) => (answered.push([d, s.request]), { ok: true, message: "" }),
                       open: (c: { name: string }) => opened.push(c.name) } as never;
    const clicks: string[] = ["Allow Once", "Allow Once"];
    let late: (() => void) | undefined; // (the third click, a while later)
    fake.answer.notice = (n) => {
      const next = clicks.shift();
      return next ? { action: n.actions.indexOf(next) } : new Promise((r) => (late = () => r({ action: n.actions.indexOf("Allow Once") })));
    };
    const ask = (request: string) => noticed({ key: "k1", kind: "waiting", title: "fix-docs asks", body: "npm test", session: chatOf({ state: "waiting", name: "fix-docs",
      permission: { tool: "Bash", line: "Bash", command: "npm test", file: "", diff: [], always: "", request, answer: "hook" } }) });
    notifier.handle(ask("r1"));
    assert.ok(await waitFor(() => answered.length === 1));
    notifier.handle(ask("r2"));
    assert.ok(await waitFor(() => fake.notices.length === 3));
    assert.deepEqual([answered, fake.notices[2]], [[["allow", "r1"]], fake.notices[1]]);
    await new Promise((r) => setTimeout(r, ASK_SETTLE_MS));
    late!();
    assert.ok(await waitFor(() => answered.length === 2));
    assert.deepEqual(answered[1], ["allow", "r2"]);
    clicks.push("Open");
    notifier.handle(ask("r3"));
    assert.ok(await waitFor(() => opened.length === 1));
  } finally {
    notifier.dispose();
  }
});

test("Deny with a Note… asks what the chat's agent should do instead, by its name", async () => {
  const { fake, notifier } = appNotifier();
  notifier.clicks.settleMs = 0;
  try {
    const answered: [string, string][] = [];
    notifier.panes = { answer: async (c: { name: string }, _d: string, _s: unknown, note: string) => (answered.push([c.name, note]), { ok: true, message: "" }) } as never;
    fake.answer.notice = (n) => ({ action: n.actions.indexOf("Deny with a Note…") });
    fake.answer.input = () => "  Use the staging database ";
    const permission = { tool: "Bash", line: "Bash", command: "npm test", file: "", diff: [], always: "", request: "r1", answer: "hook" };
    notifier.handle(noticed({ key: "k1", kind: "waiting", title: "fix-docs asks", body: "npm test", session: chatOf({ state: "waiting", name: "fix-docs", permission }) }));
    notifier.handle(noticed({ key: "k2", kind: "waiting", title: "fix-api asks", body: "npm test",
                              session: chatOf({ state: "waiting", name: "fix-api", agent: "acp:gemini", agentName: "Gemini CLI", permission }) }));
    assert.ok(await waitFor(() => answered.length === 2));
    assert.deepEqual(fake.recorded.inputs.map((i) => i.prompt), ["What should Claude do instead? (optional)", "What should Gemini CLI do instead? (optional)"]);
    assert.deepEqual(answered, [["fix-docs", "Use the staging database"], ["fix-api", "Use the staging database"]]);
  } finally {
    notifier.dispose();
  }
});

test("an inline reply is sent to the chat once", async () => {
  const { fake, notifier, pets } = appNotifier();
  try {
    const replies: [string, string][] = [];
    notifier.panes = { reply: async (c: { name: string }, text: string) => (replies.push([c.name, text]), { ok: true, message: "" }) } as never;
    fake.answer.notice = () => ({ reply: "go on, and run the tests" });
    notifier.handle(noticed({ key: "k1", kind: "done", title: "fix-auth finished", body: "Took 2m", session: chatOf({ state: "idle", name: "fix-auth" }) }));
    assert.ok(await waitFor(() => replies.length === 1));
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(replies, [["fix-auth", "go on, and run the tests"]], "sent once");
    assert.deepEqual([fake.recorded.inputs, fake.recorded.messages], [[], []], "no box asked, no toast");
    assert.deepEqual(fake.notices, [{
      key: "k1", kind: "done", level: "info", title: "fix-auth finished", text: "fix-auth finished — Took 2m", actions: ["Reply…", "Open"], open: 1,
      icon: path.join(pets, "notify-trophy.svg"), reply: { placeholder: "Reply to fix-auth…", submit: "Send", instead: 0 },
    }]);
    // nothing typed: nothing sent; a permission prompt's buttons have no Reply…: no reply field
    fake.answer.notice = () => ({ reply: "  " });
    notifier.handle(noticed({ key: "k2", kind: "done", title: "fix-tests finished", body: "", session: chatOf({ state: "idle", name: "fix-tests" }) }));
    const asks = chatOf({ state: "waiting", name: "fix-docs", permission: { tool: "Bash", line: "Bash", command: "npm test", file: "", diff: [], always: "", request: "r1", answer: "hook" } });
    notifier.handle(noticed({ key: "k3", kind: "waiting", title: "fix-docs asks for a permission", body: "npm test", session: asks }));
    assert.ok(await waitFor(() => fake.notices.length === 3));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(replies.length, 1);
    assert.deepEqual([fake.notices[2].actions, fake.notices[2].reply], [["Allow Once", "Deny", "Deny with a Note…", "Open"], undefined]);
    // a question's choice called "Reply…" is a choice: no reply field in its place
    const q = { question: "Reply or wait?", header: "", multiSelect: false, options: [{ label: "Reply…", description: "" }, { label: "Wait", description: "" }] };
    const asked = chatOf({ state: "waiting", name: "fix-pr",
                           permission: { tool: "AskUserQuestion", line: q.question, command: "", file: "", diff: [], always: "", questions: [q], request: "r2", answer: "hook" } });
    notifier.handle(noticed({ key: "k4", kind: "waiting", title: "fix-pr asks you", body: "", session: asked }));
    assert.ok(await waitFor(() => fake.notices.length === 4));
    assert.deepEqual([fake.notices[3].actions, fake.notices[3].reply], [["Reply…", "Wait", "Other…", "Open"], undefined]);
  } finally {
    notifier.dispose();
  }
});

test("a waiting notification is closed once its chat stops waiting", async () => {
  const { fake, notifier } = appNotifier();
  try {
    fake.answer.notice = (n) => (n.key === "answered" ? { action: n.actions.indexOf("Open") } : new Promise(() => undefined)); // (open, unanswered)
    const waiting = (key: string) => ({ key, kind: "waiting" as const, title: `${key} needs your input`, body: "", session: chatOf({ state: "waiting", name: key }) });
    notifier.handle(noticed(waiting("fix-auth"), waiting("answered"), waiting("finished")));
    notifier.handle(noticed({ key: "finished", kind: "done", title: "finished finished", body: "", session: chatOf({ state: "idle", name: "finished" }) }));
    assert.ok(await waitFor(() => fake.notices.length === 4));
    await new Promise((r) => setTimeout(r, 20));
    let asked = 0;
    const waitingNow = (...keys: string[]) => () => (asked++, new Map(keys.map((k) => [k, null])));
    notifier.settle(waitingNow("fix-auth"));
    assert.deepEqual(fake.withdrawn, [], "it still waits");
    notifier.settle(waitingNow());
    assert.deepEqual(fake.withdrawn, ["fix-auth"], "it stopped waiting: withdrawn; not one answered, nor one a done one took the place of");
    notifier.settle(waitingNow());
    assert.deepEqual(fake.withdrawn, ["fix-auth"], "once");
    assert.equal(asked, 2, "nothing waiting shown: the rows aren't asked for");
  } finally {
    notifier.dispose();
  }
});

// Its chat still waits, but on another prompt this window doesn't tell of (another window leads now, say): the one shown
// is over, so it's withdrawn. The same prompt, known by its hook's request since, isn't another
test("a permission's notification is closed once its chat asks something else, told here or not", async () => {
  const { fake, notifier } = appNotifier();
  try {
    fake.answer.notice = () => new Promise(() => undefined); // (open, unanswered)
    const ask = (toolUse: string, request: string | null = null) => ({ tool: "Bash", line: "Bash: ls", command: "ls", file: "", diff: [], always: "", key: "k", request, toolUse, answer: "keys" as const });
    notifier.handle(noticed({ key: "fix", kind: "waiting", title: "fix asks for a permission", body: "ls", session: chatOf({ state: "waiting", name: "fix", permission: ask("t1") }) }));
    assert.ok(await waitFor(() => fake.notices.length === 1));
    notifier.settle(() => new Map([["fix", ask("t1", "r1")]]));
    notifier.settle(() => new Map([["fix", null]]));
    assert.deepEqual(fake.withdrawn, [], "the same prompt, or none known just now");
    notifier.settle(() => new Map([["fix", ask("t2", "r2")]]));
    assert.deepEqual(fake.withdrawn, ["fix"]);
  } finally {
    notifier.dispose();
  }
});

// A click on the notification itself is Talpy Den's own Open (open: its index), never an option that's only called
// Open: an agent's, or one of Claude's questions' options
test("the notification's own Open is marked, never an option called Open", async () => {
  const { fake, notifier } = appNotifier();
  try {
    const agent = { tool: "Bash", line: "Bash", command: "npm test", file: "", diff: [], always: "", request: "ask-1", answer: "acp",
                    options: [{ id: "go", label: "Open", kind: "allow_once" }, { id: "no", label: "Deny", kind: "reject_once" }] };
    const questions = [{ question: "Which one?", header: "", options: [{ label: "Open", description: "" }, { label: "Draft", description: "" }], multiSelect: false }];
    const claude = { tool: "AskUserQuestion", line: "Which one?", command: "", file: "", diff: [], always: "", questions, request: "r2", answer: "hook" };
    notifier.panes = {} as never;
    notifier.handle(noticed(
      { key: "k1", kind: "waiting", title: "fix-api asks", body: "npm test", session: chatOf({ state: "waiting", name: "fix-api", agent: "acp:gemini", entrypoint: "acp", permission: agent }) },
      { key: "k2", kind: "waiting", title: "fix-docs asks you", body: "Which one?", session: chatOf({ state: "waiting", name: "fix-docs", permission: claude }) },
      { key: "k3", kind: "done", title: "fix-auth finished", body: "", session: chatOf({ state: "idle", name: "fix-auth" }) },
    ));
    assert.ok(await waitFor(() => fake.notices.length === 3));
    assert.deepEqual(fake.notices.map((n) => [n.actions, n.open]), [
      [["Open", "Deny…", "Open"], 2],
      [["Open", "Draft", "Other…", "Open"], 3],
      [["Reply…", "Open"], 1],
    ]);
  } finally {
    notifier.dispose();
  }
});

test("the pose follows the kind, and showPet off gives the app's icon", async () => {
  const s = (o: Record<string, unknown>) => chatOf({ state: "idle", ...o });
  assert.deepEqual([
    poseOf("waiting", s({})), poseOf("overlap", s({})), poseOf("done", s({})), poseOf("done", s({ reason: "failed" })),
    poseOf("stopped", s({ stopped: { kind: "limit" } })), poseOf("stopped", s({ stopped: { kind: "login" } })), poseOf("reset", s({})),
    poseOf("digest", s({})), poseOf("digest", null),
  ], ["oncall", "oncall", "trophy", "sad", "limit", "error", "trophy", "oncall", "trophy"]);
  const { fake, notifier, pets } = appNotifier();
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const failed = { key: "k", kind: "done" as const, title: "fix-auth failed", body: "", session: s({ name: "fix-auth", reason: "failed" }) };
    notifier.handle(noticed(failed));
    fake.set("showPet", false);
    notifier.handle(noticed(failed));
    // the away digest: its own key, Talpy on call while a chat waits; no title (the app's name heads it)
    fake.set("showPet", true);
    const message = "While you were away (1h 2m): Finished: fix-tests";
    notifier.digest({ away: 3720000, title: "While you were away (1h 2m)", lines: [], message, first: { session: s({ state: "waiting", name: "fix-docs" }) } }, () => undefined);
    mock.timers.tick(1000);
    assert.equal(fake.notices.length, 3, "each asked as it's shown");
    assert.deepEqual(fake.notices.map((n) => n.icon), [path.join(pets, "notify-sad.svg"), null, path.join(pets, "notify-oncall.svg")]);
    assert.deepEqual([fake.notices[2].key, fake.notices[2].kind, fake.notices[2].title, fake.notices[2].actions], ["away-digest", "digest", "", ["Open fix-docs"]]);
  } finally {
    mock.timers.reset();
    notifier.dispose();
  }
  // the pictures not there (a core built before them): the app's icon
  const bare = appNotifier({ poses: false });
  try {
    bare.notifier.handle(noticed({ key: "k", kind: "done", title: "fix-auth finished", body: "", session: s({ name: "fix-auth" }) }));
    assert.ok(await waitFor(() => bare.fake.notices.length === 1));
    assert.equal(bare.fake.notices[0].icon, null);
  } finally {
    bare.notifier.dispose();
  }
});

// Every chat the away digest names opened by now (Dashboard.trimDigest): its notification is taken back, and one still
// waiting to be shown never is; VS Code can't take its toast back (nothing is asked of it)
test("the away digest's notification goes once it names no chat you haven't opened", () => {
  const digest = { away: 3720000, title: "While you were away (1h 2m)", lines: [], message: "While you were away (1h 2m): Finished: fix-tests", first: null };
  const { fake, notifier } = appNotifier();
  const code = setup();
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    notifier.digest(digest, () => undefined);
    notifier.digestGone();
    mock.timers.tick(2000);
    assert.equal(fake.notices.length, 0, "opened before it showed: it never does");
    notifier.digest(digest, () => undefined);
    mock.timers.tick(1000);
    assert.equal(fake.notices.length, 1);
    fake.withdrawn.length = 0;
    notifier.digestGone();
    assert.deepEqual(fake.withdrawn, ["away-digest"]);
    code.notifier.digest(digest, () => undefined);
    code.notifier.digestGone();
    assert.equal(code.fake.recorded.messages.length, 1);
  } finally {
    mock.timers.reset();
    notifier.dispose();
    code.notifier.dispose();
  }
});

// A guard (green before the desktop's touches came): VS Code's host has no notice, so its toasts are as they were, a
// chat's and the digest's, and settle asks nothing of it
test("VS Code's host: toasts as before", () => {
  const { fake, notifier } = setup();
  try {
    notifier.panes = { reply: async () => ({ ok: true, message: "" }) } as never;
    notifier.handle(noticed(
      { key: "k1", kind: "done", title: "fix-auth finished", body: "Took 2m", session: chatOf({ state: "idle", name: "fix-auth" }) },
      { key: "k2", kind: "waiting", title: "fix-tests needs your input", body: "Asks you", session: chatOf({ state: "waiting", name: "fix-tests" }) },
    ));
    notifier.digest({ away: 60000, title: "While you were away (1m)", lines: [], message: "While you were away (1m): Finished: fix-auth", first: null }, () => undefined);
    assert.deepEqual(fake.recorded.messages, [
      { level: "info", text: "fix-auth finished — Took 2m", options: { title: "fix-auth finished" }, actions: ["Reply…", "Open"] },
      { level: "warning", text: "fix-tests needs your input — Asks you", options: { title: "fix-tests needs your input" }, actions: ["Reply…", "Open"] },
      { level: "info", text: "While you were away (1m): Finished: fix-auth", options: undefined, actions: ["Show Chats"] },
    ]);
    notifier.settle(() => assert.fail("asked of VS Code's host"));
  } finally {
    notifier.dispose();
  }
});
