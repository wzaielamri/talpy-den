import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, mock, test } from "node:test";
import { Worker } from "node:worker_threads";
import { AwayWatch } from "../src/away";
import { Notifier } from "../src/notify";
import { demoState } from "../src/shared/demo";
import type { Session } from "../src/shared/types";
import { FakeHost } from "./fakeHost";

// (each test's cache, where the lead's file and away's mark go, is its own: gone after it, XDG_CACHE_HOME
// as it was)
const savedCache = process.env.XDG_CACHE_HOME;
const caches: string[] = [];
afterEach(() => {
  for (const dir of caches.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  if (savedCache === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = savedCache;
});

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
// keep it), and only its own lead (Task 11's "the core's leading window closes: the in-process window takes over")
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
  const read = nodeFs.readFileSync;
  // (as the lead's file is read to free it, another window claims the lead: session)
  const claimingAs = (session: string) => {
    let claimed = false;
    const spy = mock.method(nodeFs, "readFileSync", ((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      const text = (read as (...a: unknown[]) => unknown)(file, ...rest);
      if (!claimed && typeof file === "string" && file.startsWith(one.lead)) {
        claimed = true;
        fs.writeFileSync(one.lead, JSON.stringify({ pid: process.ppid, session, at: Date.now() }));
      }
      return text;
    }) as typeof fs.readFileSync);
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
// which it would take as no lead (isLeader claims it, release frees a fresh one)
test("a lead being claimed is never read half written", async () => {
  const [one] = windowsOfOneProcess("s1");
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
    // (each focus claims the lead: written anew)
    for (let i = 0; i < 2000; i++) {
      one.fake.setFocused(false);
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

test("a lead file of release 1 ({pid} only) of another live process keeps its lead", () => {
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

// The app and VS Code share one lead (Ruling R3-P2): the lead file says which kind of window leads and whether it's
// focused, so a VS Code window nobody looks at doesn't keep it from the app, whose notification goes to the desktop
// (a toast in an unfocused VS Code window is one nobody sees). Each session asks whether it leads as its check starts
// (Dashboard's --keep-going) and before it notifies. Setups of VS Code alone behave as before.
const appAndVsCode = () => {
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
  return { code: window("vscode", "code-window"), app: window("app", "app-session"), lead };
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
  const { code, app, lead } = appAndVsCode();
  try {
    code.fake.setFocused(true);
    assert.deepEqual(lead(), { session: "code-window", client: "vscode", focused: true });
    assert.equal(app.notifier.isLeader(), false, "the app doesn't take the lead from the window you look at");
    for (const w of [app, code]) w.notifier.handle(waitingChat("fix-auth"));
    assert.equal(code.fake.recorded.messages.length, 1, "VS Code's toast, in the window you look at");
    assert.equal(app.fake.recorded.messages.length, 0, "not the app's");
  } finally {
    code.notifier.dispose();
    app.notifier.dispose();
  }
});

test("VS Code focused last, then nothing focused: the app's desktop notification, not VS Code's toast", async () => {
  const { code, app, lead } = appAndVsCode();
  try {
    code.fake.setFocused(true);
    code.fake.setFocused(false);
    assert.ok(await waitFor(() => lead().focused === false), "the window that lost the focus says so");
    assert.equal(lead().session, "code-window", "and keeps the lead");
    assert.equal(code.notifier.isLeader(), true, "among VS Code's windows it still leads, as before");
    // (the app's session asks as its check starts, before either notifies)
    assert.equal(app.notifier.isLeader(), true, "the app takes the lead from a VS Code window nobody looks at");
    assert.deepEqual(lead(), { session: "app-session", client: "app", focused: false });
    for (const w of [code, app]) w.notifier.handle(waitingChat("fix-auth"));
    assert.equal(app.fake.recorded.messages.length, 1, "the app's notification (with no app window focused: on the desktop)");
    assert.equal(code.fake.recorded.messages.length, 0, "not VS Code's toast, which nobody would see");
    // VS Code focused again: its toast again
    code.fake.setFocused(true);
    assert.equal(app.notifier.isLeader(), false);
    for (const w of [code, app]) w.notifier.handle(waitingChat("fix-tests"));
    assert.deepEqual([code.fake.recorded.messages.length, app.fake.recorded.messages.length], [1, 1]);
  } finally {
    code.notifier.dispose();
    app.notifier.dispose();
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
    // VS Code's windows alone: the one focused last leads, focused or not
    two.fake.setFocused(false);
    assert.ok(await waitFor(() => JSON.parse(fs.readFileSync(one.lead, "utf8")).focused === false));
    assert.deepEqual([one.notifier.isLeader(), two.notifier.isLeader()], [false, true]);
  } finally {
    one.notifier.dispose();
    two.notifier.dispose();
  }
});
