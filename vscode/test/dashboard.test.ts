// A reaction that fails (a pet, a notification) must not stop the dashboard
// from taking in new status: the widget froze at every plan-limit reset when
// its reset reaction threw before the status was stored.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, mock, test } from "node:test";
import type * as vscode from "vscode";
import { host, manifest } from "./useHost";
import type { Backend } from "../../core/src/agents/claudeCode/backend";
import { Dashboard } from "../../core/src/dashboard";
import type { Notifier } from "../../core/src/notify";
import { demoState } from "../../core/test/support/claudeState";
import { chatRefOf, petKeyOf } from "../../core/src/shared/model";
import type { Session, Status } from "../../core/src/shared/types";
import { settingNames } from "../src/legacySettings";
import { VsCodeEditor } from "../src/vscodeEditor";
import { VsCodeHost } from "../src/vscodeHost";

const editor = new VsCodeEditor(host); // (the Claude Code panel over the stub: none, unless a test registers its commands)

const NOW = 1_800_000_000_000;

// (what the dashboard notes, which chats you opened among it, goes into a made-up home)
const home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-dashboard-"));
process.env.HOME = home;
for (const name of ["XDG_CACHE_HOME", "XDG_STATE_HOME"]) delete process.env[name];
after(() => fs.rmSync(home, { recursive: true, force: true }));

// The focus view's Finished lines: a turn that ended (long enough to tell)
// stays there until you open that chat, also after you looked at the view;
// one its tab showed, one a limit broke off, or one that works again, doesn't
test("a finished chat stays on the focus view until you open it", () => {
  const dash = new Dashboard(host, editor, {} as unknown as Backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { status: Status; noteUnseen(c: unknown): void };
  try {
    const status = structuredClone(demoState(NOW).status!);
    priv.status = status;
    const chat = (id: string): Session => ({ ...status.groups[0].sessions[0], key: id, chatId: id, sessionId: id, state: "idle", stopped: null });
    const [a, b] = [chat("fin-a"), chat("fin-b")];
    status.groups[0].sessions.push(a, b);
    const id = (s: typeof a) => petKeyOf(s);
    const ended = (s: typeof a, took: number, stop = "") => priv.noteUnseen({ finished: [{ id: id(s), session: s, took, at: NOW, stop }] });
    ended(a, 600_000);
    ended(b, 1000); // (shorter than notifyDoneMinSeconds)
    assert.deepEqual(dash.state().finished, [id(a)]);
    dash.setVisible(true);
    assert.deepEqual(dash.state().finished, [id(a)], "showing the view leaves it");
    dash.opened(chatRefOf(a));
    assert.deepEqual(dash.state().finished, []);
    dash.lookingAt = (x) => x === id(a);
    ended(a, 600_000);
    assert.deepEqual(dash.state().finished, [], "its tab showed it");
    dash.lookingAt = () => false;
    ended(a, 600_000);
    ended(a, 600_000, "limit");
    assert.deepEqual(dash.state().finished, [], "a limit broke it off");
    ended(a, 600_000);
    a.state = "working";
    assert.deepEqual(dash.state().finished, [], "at work again");
  } finally {
    dash.dispose();
  }
});

// A reply queued for when an SSH host's chat ends its turn waits while the
// host's last check failed (its chat isn't gone, nor reachable), and goes
// once the host lists the chat as done
test("a reply after a host chat's turn waits while the host's check fails", () => {
  const actions: string[][] = [];
  const backend = { action: async (_s: string, args: string[]) => (actions.push(args), { ok: true, message: "" }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { hosts: Map<string, unknown>; startDueTasks(s: Status): void; starting: Set<string> };
  try {
    const result = structuredClone(demoState(NOW).hosts[0].result!);
    // (its account not at a usage limit: a reply there would wait for the reset)
    Object.assign(result.groups[0], { limits: null, accountLimits: null, cap: null });
    for (const s of result.groups[0].sessions) s.stopped = null;
    const chat = result.groups[0].sessions[0];
    chat.state = "working";
    const status = { ...structuredClone(demoState(NOW).status!), queue: [
      { id: "q1", afterTurn: true, chat: chat.chatId || chat.sessionId, host: "lab", profile: result.groups[0].profileKeys[0] } as never] };
    priv.hosts.set("lab", { name: "lab", loading: false, ok: false, error: "timed out", result, updatedAt: NOW });
    priv.startDueTasks(status);
    priv.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result, updatedAt: NOW });
    priv.startDueTasks(status);
    assert.equal(actions.length, 0, "not while the check failed, nor while it works");
    chat.state = "idle";
    priv.startDueTasks(status);
    assert.deepEqual(actions.map((a) => a.slice(0, 2)), [["--start-queued", "q1"]]);
  } finally {
    priv.starting.clear();
    dash.dispose();
  }
});

// A reply (or /compact) queued for when a chat's turn ends goes once Claude's own turn is over,
// though the chat still counts as working on what it runs in the background (turnOver: commands, a
// subagent), as Claude Code's own queue takes it at its prompt; not while its turn goes on or it
// asks you, nor, for a terminal that takes no text, while anything of it runs (going on in the
// background would end that)
test("a reply after a chat's turn goes once its turn is over, while its background work goes on", () => {
  const actions: string[][] = [];
  const backend = { action: async (_s: string, args: string[]) => (actions.push(args), { ok: true, message: "" }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { hosts: Map<string, unknown>; startDueTasks(s: Status): void; starting: Set<string>; startingChats: Set<string> };
  try {
    const result = structuredClone(demoState(NOW).hosts[0].result!);
    Object.assign(result.groups[0], { limits: null, accountLimits: null, cap: null });
    for (const s of result.groups[0].sessions) s.stopped = null;
    const chat = result.groups[0].sessions[0];
    const status = { ...structuredClone(demoState(NOW).status!), queue: [
      { id: "q3", afterTurn: true, chat: chat.chatId || chat.sessionId, host: "lab", profile: result.groups[0].profileKeys[0], prompt: "/compact" } as never] };
    priv.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result, updatedAt: NOW });
    const goes = (row: Partial<Session>): boolean => {
      Object.assign(chat, row);
      actions.length = 0;
      priv.starting.clear(); // (each a pass of its own: the one before isn't out being sent)
      priv.startingChats.clear();
      priv.startDueTasks(status);
      return actions.some((a) => a[0] === "--start-queued" && a[1] === "q3");
    };
    assert.equal(goes({ state: "working", turnOver: false, reply: "background" }), false, "its turn goes on");
    assert.equal(goes({ state: "waiting", turnOver: false, reply: "background" }), false, "it asks you");
    assert.equal(goes({ state: "working", turnOver: true, reply: "background" }), true, "a background chat");
    assert.equal(goes({ state: "working", turnOver: true, reply: "tmux" }), true, "in tmux");
    assert.equal(goes({ state: "working", turnOver: true, reply: "terminal" }), false, "a terminal that takes no text");
    assert.equal(goes({ state: "idle", turnOver: false, reply: "terminal" }), true, "idle");
    assert.equal(goes({ state: "working", turnOver: undefined, reply: "background" }), false, "an older backend");
  } finally {
    priv.starting.clear();
    dash.dispose();
  }
});

// Only the first reply a chat has in the queue goes in a pass (a /compact put back where it was, then
// your follow-up); one put back as its turn ran after all goes again only once the host has answered
// a check asked after that, not on the row it was sent by (an ssh run each pass till then). Plasma's
// startDueTasks the same (tests/test_pane.py)
test("a chat's replies go in their order, and one put back waits for the host's next answer", async () => {
  const actions: string[][] = [];
  let answer: Record<string, unknown> = { ok: true, message: "", turnRuns: true };
  let pending: Promise<void> | undefined; // (q1's answer waits for it: out being sent)
  const backend = { action: async (_s: string, args: string[]) => {
    actions.push(args);
    if (pending && args[1] === "q1") await pending;
    return answer;
  }, status: async () => ({ status: null }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { hosts: Map<string, unknown>; hostAnswered: Map<string, number>; startDueTasks(s: Status): void;
                                    starting: Set<string>; heldBack: Map<string, number>; pollHost(h: string): Promise<void>; refresh(): Promise<void> };
  priv.pollHost = async () => {}; // (no real check of lab)
  priv.refresh = async () => {};
  try {
    const result = structuredClone(demoState(NOW).hosts[0].result!);
    Object.assign(result.groups[0], { limits: null, accountLimits: null, cap: null });
    for (const s of result.groups[0].sessions) s.stopped = null;
    const [a, b] = result.groups[0].sessions;
    Object.assign(a, { state: "idle" });
    Object.assign(b, { state: "idle" });
    const task = (id: string, chat: Session) => ({ id, afterTurn: true, chat: chat.chatId || chat.sessionId, host: "lab", profile: result.groups[0].profileKeys[0], prompt: id }) as never;
    const status = { ...structuredClone(demoState(NOW).status!), queue: [task("q1", a), task("q2", a), task("q3", b)] };
    priv.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result, updatedAt: NOW });
    priv.hostAnswered.set("lab", Date.now() - 5000);
    const pass = async (): Promise<string> => {
      actions.length = 0;
      priv.startDueTasks(status);
      await new Promise((r) => setTimeout(r, 10)); // (its startQueued answers)
      return actions.filter((x) => x[0] === "--start-queued").map((x) => x[1]).join(",");
    };
    assert.equal(await pass(), "q1,q3", "the first of each chat; q1 and q3 come back: their turn ran after all");
    assert.equal(await pass(), "", "nothing again on the row they were sent by");
    priv.hostAnswered.set("lab", Date.now() + 1); // (a check asked after the put-back answered)
    answer = { ok: true, message: "Sent" };
    assert.equal(await pass(), "q1,q3");
    assert.equal(priv.heldBack.size, 0, "sent: nothing of them kept");
    // one with an error waits for you (Start It Now or Cancel): it doesn't hold the chat's others
    (status.queue![0] as { error?: string }).error = "its terminal is gone";
    assert.equal(await pass(), "q2,q3");
    // one put back, then cancelled (gone from the queue): nothing of it kept
    answer = { ok: true, message: "", turnRuns: true };
    status.queue = [task("q3", b)];
    assert.equal(await pass(), "q3");
    assert.equal(priv.heldBack.size, 1);
    status.queue = [];
    await pass();
    assert.equal(priv.heldBack.size, 0);
    // one out being sent isn't in the queue the status lists meanwhile: none of its chat's others go
    let release!: () => void;
    pending = new Promise<void>((r) => (release = r));
    answer = { ok: true, message: "Sent" };
    status.queue = [task("q1", a), task("q2", a), task("q3", b)];
    assert.equal(await pass(), "q1,q3");
    status.queue = [task("q2", a), task("q3", b)];
    assert.equal(await pass(), "q3", "q1 is out being sent");
    release();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(await pass(), "q2,q3");
  } finally {
    priv.starting.clear();
    dash.dispose();
  }
});

test("a reply after a chat's turn waits for its account's usage limit to reset, as a queued task does", () => {
  const actions: string[][] = [];
  const backend = { action: async (_s: string, args: string[]) => (actions.push(args), { ok: true, message: "" }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { startDueTasks(s: Status): void; starting: Set<string> };
  try {
    const status = withFiveHour(100);
    const reset = Date.now() + 3600_000;
    status.groups[0].limits!.windows[0].resetsAt = reset;
    status.queue = [{ id: "q2", afterTurn: true, chat: "gone", profile: status.groups[0].profileKeys[0], startAt: 0 } as never];
    priv.startDueTasks(status);
    assert.deepEqual(actions.map((a) => a.slice(0, 4)), [["--requeue", "q2", "--at", String(reset + 60_000)]]);
    priv.starting.clear();
    actions.length = 0;
    status.queue = [{ ...status.queue[0], startAt: reset + 60_000 } as never]; // (requeued: it waits)
    priv.startDueTasks(status);
    assert.equal(actions.length, 0);
  } finally {
    priv.starting.clear();
    dash.dispose();
  }
});

// A reply queued for a chat's turn's end that fails to send is told outside
// the view too, with what you wrote, as a queued task that fails
test("a queued reply that couldn't be sent is notified while the view is hidden", async () => {
  const vscode = (await import("vscode")) as unknown as typeof import("./vscode-stub");
  const window = vscode.window as unknown as Record<string, unknown>;
  const was = window.showErrorMessage;
  const shown: string[] = [];
  window.showErrorMessage = async (m: string) => (shown.push(m), undefined);
  let answer: Record<string, unknown> = { ok: false, message: "its terminal is gone" };
  const as: unknown[] = []; // (whose words say what may have been done)
  const backend = { action: async (...args: unknown[]) => (as.push(args[4]), answer), status: async () => ({ status: null }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const reply = { id: "q5", afterTurn: true, chat: "e5e5e5e5", name: "fix", host: "", profile: ".claude-work", account: "work", prompt: "then run the tests" };
  try {
    await dash.startQueued(reply as never);
    assert.deepEqual(shown, ["Couldn't send your reply to fix: then run the tests — its terminal is gone"]);
    assert.equal(dash.state().actionError, "Couldn't send your reply to fix: its terminal is gone");
    // (its chat may still take it: no "Couldn't send")
    answer = { ok: false, maybe: true, message: "Claude hasn't read it yet" };
    await dash.startQueued({ ...reply, name: "" } as never);
    assert.equal(shown[1], "Your reply to the chat may not have gone: then run the tests — Claude hasn't read it yet");
    assert.equal(dash.state().actionError, "Your reply to the chat may not have gone: Claude hasn't read it yet");
    // (a new chat queued, whose start took too long)
    answer = { ok: false, maybe: true, message: "It took too long" };
    await dash.startQueued({ ...reply, afterTurn: false, chat: "", id: "q6" } as never);
    assert.equal(dash.state().actionError, "The queued task may not have started: It took too long");
    assert.match(shown[2], /^Talpy Den: the queued task “.*” may not have started: It took too long$/);
    await dash.startQueued({ ...reply, afterTurn: false, id: "q7" } as never); // (its chat goes on)
    assert.deepEqual(as, ["--send", "--send", "--start", "--continue-chat"]);
  } finally {
    window.showErrorMessage = was;
    dash.dispose();
  }
});

// A task due here whose account is at its usage limit by lab's newer numbers
// (this computer's are from the morning) waits for the reset, as the
// account's bar says (shareUsage)
test("a due task waits for its account's usage limit by another machine's newer numbers", () => {
  const actions: string[][] = [];
  const backend = { action: async (_s: string, args: string[]) => (actions.push(args), { ok: true, message: "" }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { hosts: Map<string, unknown>; startDueTasks(s: Status): void; starting: Set<string> };
  try {
    const status = withFiveHour(20);
    const g = status.groups[0];
    g.cap = null;
    for (const s of g.sessions) s.stopped = null;
    const reset = Date.now() + 3600_000;
    const lab = structuredClone(g);
    lab.limits = { ...lab.limits!, updatedAt: g.limits!.updatedAt + 3600_000, windows: [{ ...lab.limits!.windows[0], pct: 100, resetsAt: reset }] };
    priv.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result: { ...structuredClone(demoState(NOW).hosts[0].result!), groups: [lab] }, updatedAt: NOW });
    dash.shownHosts = () => ["lab"];
    status.queue = [{ id: "q4", due: true, profile: g.profileKeys[0], startAt: 0 } as never];
    priv.startDueTasks(status);
    assert.deepEqual(actions.map((a) => a.slice(0, 4)), [["--requeue", "q4", "--at", String(reset + 60_000)]]);
  } finally {
    priv.starting.clear();
    dash.dispose();
  }
});

// A chat's go-on that waits for its background commands says so once, as it
// starts waiting, and once it ends them and goes on; a normal go-on, or one
// that waits on, is told as before (by the Done setting) or not at all
test("a go-on that waits for a chat's background commands is told once, and when it ends them", async () => {
  const vscode = (await import("vscode")) as unknown as typeof import("./vscode-stub");
  const window = vscode.window as unknown as Record<string, unknown>;
  const was = { warning: window.showWarningMessage, info: window.showInformationMessage };
  const shown: string[] = [];
  window.showWarningMessage = async (m: string) => (shown.push(`warning: ${m}`), undefined);
  window.showInformationMessage = async (m: string) => (shown.push(`info: ${m}`), undefined);
  const answers: Record<string, unknown>[] = [];
  const backend = { action: async () => answers.shift(), status: async () => ({ status: null }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const task = { id: "q3", chat: "e5e5e5e5", name: "Fix it", host: "", profile: ".claude-work", account: "work", prompt: "" } as never;
  const waits = "Waits for its background command “npm run dev” to finish before it goes on; at 01:55 it ends it";
  try {
    answers.push({ ok: true, message: "“Fix it” waits for its background command “npm run dev” to finish before it goes on; at 01:55 it ends it", waits, notify: true });
    await dash.startQueued(task);
    assert.deepEqual(shown, ["warning: “Fix it” waits for its background command “npm run dev” to finish before it goes on; at 01:55 it ends it"]);
    assert.equal(dash.state().actionError, "");
    answers.push({ ok: true, message: "…", waits, notify: false }); // (a minute later: it waits on)
    await dash.startQueued(task);
    assert.equal(shown.length, 1, "told once");
    answers.push({ ok: true, message: "“Fix it” ended its background command “npm run dev” and went on in the background on work (1a2b3c4d)", ended: ["npm run dev"], notify: true });
    await dash.startQueued(task);
    assert.deepEqual(shown.slice(1), ["info: “Fix it” ended its background command “npm run dev” and went on in the background on work (1a2b3c4d)"]);
  } finally {
    Object.assign(window, { showWarningMessage: was.warning, showInformationMessage: was.info });
    dash.dispose();
  }
});

function withFiveHour(pct: number): Status {
  const status = structuredClone(demoState(NOW).status!);
  const windows = status.groups[0].limits!.windows;
  windows[0] = { ...windows[0], pct };
  return status;
}

// (a pet's failure stays in its listener, as with VS Code's emitter, which reports it; a notification's
// reaches the dashboard, which logs it)
test("the status keeps updating after a reaction to a limit reset throws", async () => {
  let next = withFiveHour(80);
  const backend = { status: async () => ({ status: next }) } as unknown as Backend;
  let checks = 0;
  const notifier = { handle() {
    if (++checks === 2) throw new Error("a notification fell over");
  }, isLeader: () => true } as unknown as Notifier;
  const errors: string[] = [];
  const logged = new VsCodeHost({ warn() {}, info() {}, error: (m: string) => errors.push(m) } as unknown as vscode.LogOutputChannel, settingNames(manifest));
  const reported = mock.method(console, "error", () => undefined);
  const dash = new Dashboard(logged, editor, backend, notifier);
  const resets: string[] = [];
  dash.onPetEvent((e) => {
    resets.push(e.kind);
    throw new Error("a pet fell over");
  });
  const fiveHour = () => dash.state().status!.groups[0].limits!.windows[0].pct;
  try {
    await dash.refresh();
    assert.equal(fiveHour(), 80);
    next = withFiveHour(2); // the 5-hour limit resets: the pets celebrate, and one throws; so does the notification
    await dash.refresh();
    assert.deepEqual(resets, ["reset"]);
    assert.equal(fiveHour(), 2, "the reset's status is stored");
    assert.equal(reported.mock.callCount(), 1, "the pet's failure is reported");
    assert.equal(errors.length, 1, "the notification's failure is logged");
    next = withFiveHour(3);
    await dash.refresh();
    assert.equal(fiveHour(), 3, "later polls still update");
  } finally {
    reported.mock.restore();
    dash.dispose();
    logged.dispose();
  }
});

test("opening the view doesn't cancel the next try of a Python that didn't work", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let checks = 0;
    const backend = {
      checkPython: async () => (++checks === 1 ? "python3 doesn't work" : ""),
      status: async () => ({ status: demoState(NOW).status! }),
    } as unknown as Backend;
    const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
    await dash.start();
    dash.setVisible(true); // polls right away (its timer used to be the retry's too)
    mock.timers.tick(30000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(checks, 2, "Python is checked again");
    dash.dispose();
  } finally {
    mock.timers.reset();
  }
});

test("a slow pollInterval isn't made faster while the view is hidden", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const { overrides } = await import("./vscode-stub");
  overrides.set("pollInterval", 30000);
  try {
    let polls = 0;
    const backend = {
      checkPython: async () => "",
      status: async () => (polls++, { status: demoState(NOW).status! }),
    } as unknown as Backend;
    const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
    await dash.start();
    mock.timers.tick(0);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(polls, 1);
    mock.timers.tick(10000); // hidden: not sooner than the setting
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(polls, 1, "no poll after 10 s");
    mock.timers.tick(20000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(polls, 2);
    dash.dispose();
  } finally {
    overrides.clear();
    mock.timers.reset();
  }
});

// Keep going and the queue go by a host's last answer: one that isn't shown is
// still checked while a chat of it keeps going or a task of it is queued here
// (else its go-on never comes), and only then; a stopped container isn't
test("a host that isn't shown is checked while something of it keeps going or is queued, and only then", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const { overrides } = await import("./vscode-stub");
  overrides.set("sshHosts", []);
  overrides.set("remotePollSeconds", 30);
  const asked: string[] = [];
  const backend = {
    hostStatus: async (host: string) => (asked.push(host), host.startsWith("docker:") ? { ok: false, error: "web is stopped.", stopped: true } : { ok: false, error: "x" }),
  } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const priv = dash as unknown as { status: Status; scheduleHosts(delay?: number): void };
  const tick = async (ms: number) => {
    mock.timers.tick(ms);
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  try {
    const status = structuredClone(demoState(NOW).status!);
    Object.assign(status, { keep: [], queue: [] });
    priv.status = status;
    priv.scheduleHosts(0);
    await tick(0);
    assert.deepEqual(asked, [], "nothing of it kept or queued: no ssh");
    Object.assign(status, { keep: [{ host: "lab", chat: "c1", name: "fix", profile: ".claude" }],
                            queue: [{ id: "t1", host: "docker:web", chat: null, startAt: NOW, error: "" }] });
    await tick(30000);
    assert.deepEqual(asked.splice(0), ["lab", "docker:web"]);
    await tick(30000);
    assert.deepEqual(asked.splice(0), ["lab"], "a stopped container isn't checked again");
  } finally {
    overrides.clear();
    dash.dispose();
    mock.timers.reset();
  }
});

test("a host listed twice in the settings is one host", async () => {
  const { overrides } = await import("./vscode-stub");
  const { settingsOf } = await import("../../core/src/settings");
  overrides.set("sshHosts", ["a", " b ", "a", ""]);
  try {
    assert.deepEqual(settingsOf(host).sshHosts(), ["a", "b"]);
  } finally {
    overrides.clear();
  }
});

test("with Show containers off, a Dev Containers window's own container isn't shown or checked either", async () => {
  const { overrides } = await import("./vscode-stub");
  const dash = new Dashboard(host, editor, {} as unknown as Backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  (dash as unknown as { windowHost: string }).windowHost = "docker:web";
  overrides.set("sshHosts", ["lab"]);
  try {
    assert.deepEqual(dash.shownHosts(), ["docker:web", "lab"]);
    overrides.set("showContainers", false);
    assert.deepEqual(dash.shownHosts(), ["lab"]);
  } finally {
    overrides.clear();
    dash.dispose();
  }
});

test("the Claude Code extension starting after this one is found without a reload", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const stub = await import("./vscode-stub");
  const getCommands = stub.commands.getCommands;
  let registered: string[] = []; // both start on onStartupFinished, in no set order
  stub.commands.getCommands = async () => registered;
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  try {
    const backend = { checkPython: async () => "", status: async () => ({ status: demoState(NOW).status! }) } as unknown as Backend;
    const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
    dash.setVisible(true);
    await dash.start();
    await settle();
    assert.equal(dash.claudeCodeInfo().available, false);
    registered = ["claude-vscode.editor.open"]; // its activate ran a moment later
    for (let s = 0; s < 10; s++) {
      mock.timers.tick(2000);
      await settle();
    }
    assert.equal(dash.claudeCodeInfo().available, true, "a Claude Code panel can reopen chats");
    dash.dispose();
  } finally {
    stub.commands.getCommands = getCommands;
    mock.timers.reset();
  }
});

test("a setting checks again only what it changes: the chat tab's text size or a sound just redraws", async () => {
  const { changeSettings, overrides } = await import("./vscode-stub");
  const backend = { status: async () => ({ status: demoState(NOW).status! }), hostStatus: async () => ({ ok: false, error: "x" }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const checks: string[] = [];
  const d = dash as unknown as { scheduleLocal(delay?: number): void; scheduleHosts(delay?: number): void };
  d.scheduleLocal = (delay?: number) => void checks.push(`here ${delay ?? "at its pace"}`);
  d.scheduleHosts = (delay?: number) => void checks.push(`hosts ${delay ?? "at their pace"}`);
  let redraws = 0;
  dash.onState(() => redraws++);
  const change = (key: string, value: unknown) => {
    overrides.set(key, value);
    changeSettings(`talpyDen.${key}`);
    const done = checks.splice(0);
    return done;
  };
  try {
    for (const [key, value] of [["chatTextScale", 1.5], ["diffSideBySide", false], ["soundVolume", 20], ["showPet", false], ["notifyDone", false], ["sshUsage", "all"]] as const)
      assert.deepEqual(change(key, value), [], key);
    assert.equal(redraws, 6, "the view and the status bar take the new settings");
    assert.deepEqual(change("keepDoneHours", 48), ["here 0", "hosts 0"]);
    assert.deepEqual(change("recentChats", 8), ["here 0", "hosts 0"]);
    assert.deepEqual(change("showTokens", false), [], "no setting anymore: every check skips the tokens");
    assert.deepEqual(change("usageCap", 80), ["here 0"]);
    assert.deepEqual(change("usageRefreshMinutes", 15), ["here 0", "hosts 0"]);
    assert.deepEqual(change("extraConfigDirs", ["/srv/claude-team"]), ["here 0"]);
    assert.deepEqual(change("sshHosts", ["lab"]), ["hosts 0"]);
    assert.deepEqual(change("includeCurrentRemote", false), [], "(no window host here)");
    assert.deepEqual(change("pollInterval", 5000), ["here at its pace"]);
    assert.deepEqual(change("remotePollSeconds", 60), ["hosts at their pace"]);
    assert.deepEqual(change("pythonPath", "/usr/bin/python3.12"), ["here 0", "hosts 0"]);
    assert.deepEqual(change("pythonPath", "/usr/bin/python3.12"), [], "set again as it was");
  } finally {
    overrides.clear();
    dash.dispose();
  }
});

// Talpy Chat's watchers of SSH hosts (remote.py --watch): one per host while a tab of a chat
// there shows, or (the window that notifies) a hooked chat there works or waits; only for a host that
// answered and doesn't share this computer's home. What it says: a request checks the host at once, a
// hooked chat that changed at most every 2 s (the last change of a burst too)
test("a host is watched only while Talpy Chat wants it; what changes there checks it", async () => {
  const watched: string[] = [];
  const polls: string[] = [];
  let release: () => void = () => undefined;
  const backend = {
    watchHost: (args: string[]) => (watched.push(args[2]), new Promise((r) => (release = () => r({ ok: true, timeout: true })))),
  } as unknown as Backend;
  let leader = false;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => leader } as unknown as Notifier);
  const d = dash as unknown as { hosts: Map<string, unknown>; status: Status | null; pollHost(h: string): Promise<void>;
                                 hostChanged(h: string, a: object): void; updateWatches(): void };
  d.pollHost = async (h: string) => void polls.push(h);
  const result = structuredClone(demoState(NOW).hosts[0].result!);
  const chat = result.groups[0].sessions[0];
  Object.assign(chat, { kind: "bg", hooked: true, state: "idle" });
  d.status = { ...structuredClone(demoState(NOW).status!), homeId: "here00000000" };
  d.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result: { ...result, homeId: "lab000000000" }, updatedAt: NOW });
  d.hosts.set("box", { name: "box", loading: false, ok: true, error: "", result: { ...result, homeId: "here00000000" }, updatedAt: NOW });
  try {
    d.updateWatches();
    assert.deepEqual(watched, [], "nothing wants it: nothing runs there");
    dash.setPaneHosts(["lab", "box"]);
    assert.deepEqual(watched, ["lab"], "a tab there shows; not one sharing this computer's home");
    assert.equal(dash.hostWatched("lab"), true);
    dash.setPaneHosts([]);
    assert.equal(dash.hostWatched("lab"), false, "the tab hidden: it stops");
    leader = true;
    d.updateWatches();
    assert.deepEqual(watched, ["lab"], "an idle hooked chat: not yet");
    chat.state = "working";
    d.updateWatches();
    assert.deepEqual(watched, ["lab", "lab"], "the window that notifies: a hooked chat at work there");
    d.hostChanged("lab", { ok: true, requests: true, changed: ["x"] });
    assert.deepEqual(polls, ["lab"], "a request: at once");
    d.hostChanged("lab", { ok: true, sessions: true, changed: ["someone-else"] });
    assert.deepEqual(polls, ["lab"], "another chat's change: the host's next check is soon enough");
    d.hostChanged("lab", { ok: true, sessions: true, changed: [chat.sessionId] });
    assert.deepEqual(polls, ["lab"], "within 2 s of the last check: held back");
    await new Promise((r) => setTimeout(r, 2100));
    assert.deepEqual(polls, ["lab", "lab"], "then checked (the last change of a burst too)");
  } finally {
    dash.dispose();
    release();
  }
});

// The chats of the tabs that show on a host go to its watcher (--chats): what it says was written there
// goes to their tabs (onHostChanged's wrote), which read them then, and isn't a reason to check the host
test("a host's watcher is told the chats of its tabs; a chat written there goes to its tab, not to a check", async () => {
  const watched: string[][] = [];
  const polls: string[] = [];
  const backend = {
    watchHost: (args: string[], _ms: number, signal?: AbortSignal) =>
      (watched.push(args), new Promise((r) => signal?.addEventListener("abort", () => r({ ok: false, message: "ended" })))),
  } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => false } as unknown as Notifier);
  const d = dash as unknown as { hosts: Map<string, unknown>; status: Status | null; pollHost(h: string): Promise<void>;
                                 hostChanged(h: string, a: object): void };
  d.pollHost = async (h: string) => void polls.push(h);
  d.status = { ...structuredClone(demoState(NOW).status!), homeId: "here00000000" };
  const result = structuredClone(demoState(NOW).hosts[0].result!);
  d.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result: { ...result, homeId: "lab000000000" }, updatedAt: NOW });
  const fired: unknown[] = [];
  const listening = dash.onHostChanged((e) => fired.push(e));
  try {
    dash.setPaneHosts(["lab"], new Map([["lab", ["c1"]]]));
    assert.deepEqual(watched.map((a) => a.slice(-2)), [["--chats", "c1"]]);
    dash.setPaneHosts(["lab"], new Map([["lab", ["c2", "c1"]]]));
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(watched.map((a) => a.slice(-2)), [["--chats", "c1"], ["--chats", "c1,c2"]], "another tab: it runs again with it");
    assert.equal(dash.hostWatched("lab", "c2"), true);
    assert.equal(dash.hostWatched("lab", "c3"), false, "a chat it doesn't watch");
    d.hostChanged("lab", { ok: true, sessions: false, requests: false, changed: [], wrote: ["c1"] });
    assert.deepEqual(fired, [{ host: "lab", changed: [], requests: false, wrote: ["c1"] }]);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(polls, [], "written: no check of the host");
  } finally {
    listening.dispose();
    dash.dispose();
  }
});

// A host taken off the list: the permission hook Talpy Chat put there goes (pane.py --relay forget
// there), from the window that notifies, for a host that answered; said only when it stays
test("a host taken off the list forgets Talpy Chat's hook there, and says when it stays", async () => {
  const { overrides } = await import("./vscode-stub");
  const asked: string[][] = [];
  const backend = { pane: async (args: string[]) => (asked.push(args), { ok: true, kept: 1, message: "1 chat Talpy Chat started there still runs: its permission hook stays there for them" }) } as unknown as Backend;
  const dash = new Dashboard(host, editor, backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  const d = dash as unknown as { hosts: Map<string, unknown>; syncHosts(): void; actionInfo: string; status: Status | null };
  overrides.set("sshHosts", []);
  try {
    d.status = { ...structuredClone(demoState(NOW).status!), homeId: "here00000000" };
    d.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result: null, updatedAt: NOW, current: false });
    d.hosts.set("gpu", { name: "gpu", loading: false, ok: false, error: "timed out", result: null, updatedAt: NOW, current: false });
    d.hosts.set("podman:box", { name: "podman:box", loading: false, ok: true, error: "", updatedAt: NOW, current: false,
                                result: { groups: [], homeId: "here00000000" } });
    d.syncHosts();
    await new Promise((r) => setTimeout(r, 10));
    // (not a host that didn't answer, nor a container sharing this computer's home: that copy is this computer's)
    assert.deepEqual(asked, [["--relay", "forget", "--host", "lab"]]);
    assert.equal(d.actionInfo, "lab: 1 chat Talpy Chat started there still runs: its permission hook stays there for them");
  } finally {
    overrides.clear();
    dash.dispose();
  }
});
