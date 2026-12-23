// The dashboard on its host alone (no vscode): the state it builds names each chat's and account's agent,
// the pace of this computer's checks follows the window's focus as the host tells it, and so does what it
// clears when you look. (What it sums up when you come back: comingBack.ts, run on VsCodeHost by
// vscode/test/vscodeHost.test.ts.)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, mock, test } from "node:test";
import type { AcpAgentId } from "../src/agents";
import { newChatState } from "../src/agents/acp/chat";
import type { AcpAsk, AcpChatView, AcpHost, HostEvent } from "../src/agents/acp/host";
import { chatIdOf, chatKeyOf } from "../src/agents/acp/ids";
import { HERE, machineKey, machineOf, type Machine } from "../src/agents/acp/machine";
import { KeptOptions } from "../src/agents/acp/options";
import { recordsPath } from "../src/agents/acp/records";
import { stateDirOf } from "../src/agents/acp/recordsPath";
import { agentInfo } from "../src/agents/info";
import type { Launch } from "../src/agents/acp/registry";
import { Backend } from "../src/agents/claudeCode/backend";
import { WorkerPool } from "../src/agents/claudeCode/worker";
import { OTHER_BUILD } from "../src/actions";
import { Dashboard, demoStepMs, keeperName } from "../src/dashboard";
import { Emitter } from "../src/events";
import { Notifier } from "../src/notify";
import { OpenedChats } from "../src/openedChats";
import type { Notice, Notices } from "../src/platform/linux/notifications";
import { AgentNotices } from "../src/service/agentNotices";
import { demoState } from "./support/claudeState";
import { readable } from "../src/hostAnswer";
import { usageLines } from "../src/shared/machine";
import { allGroups, chatRefOf, checkAnswered, countStates, headlineText, hiddenCount, holdAsk, holdSaid, hostAnswered, petKeyOf } from "../src/shared/model";
import type { Answers, Group, HostState, QueuedTask, Session, Status } from "../src/shared/types";
import type { Changes } from "../src/transitions";
import { trayChats } from "../src/windowView";
import { FakeHost } from "./fakeHost";
import { FakeEditor } from "./support/fakePorts";

const NOW = 1_800_000_000_000;

// (a home, a cache and a state folder of the tests' own: the live watch, away's mark file and the agents' chat records
// go there; HOME, XDG_CACHE_HOME and XDG_STATE_HOME as they were after)
const saved = { HOME: process.env.HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME, XDG_STATE_HOME: process.env.XDG_STATE_HOME };
let home = "";
before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-dashboard-core-"));
  process.env.HOME = home;
  process.env.XDG_CACHE_HOME = path.join(home, ".cache");
  process.env.XDG_STATE_HOME = path.join(home, ".local", "state");
});
after(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(home, { recursive: true, force: true });
});

const setup = () => {
  const fake = new FakeHost();
  // (no Claude Code panel here)
  const editor = new FakeEditor();
  const notifier = { handle() {}, isLeader: () => true } as unknown as Notifier;
  return { fake, editor, notifier };
};

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("with FakeHost and the demo data, the state carries every chat with its agent: several of them, none in more than two rows", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  try {
    dash.toggleDemo();
    const state = dash.state();
    const groups = [...(state.status?.groups ?? []), ...state.hosts.flatMap((h) => h.result?.groups ?? [])];
    const agents = groups.flatMap((g) => g.sessions.map((s) => s.agent));
    assert.ok(new Set(agents).size >= 5 && agents.includes("claude-code"), agents.join());
    for (const a of agents) assert.ok(agents.filter((x) => x === a).length <= 2, a);
    for (const g of groups) for (const s of g.sessions) assert.equal(s.agent, g.agent, s.key);
    assert.deepEqual(usageLines(groups).map((u) => u.name), ["Claude", "GitHub Copilot"], "the account signed in on both machines once");
  } finally {
    dash.dispose();
  }
});

// A chat at work, the view open, the chats watched (no live hook): a focused window checks at pollInterval
// (2 s), one that isn't at the working pace, 6 s
// (a test that compares two windows holds the story still: TALPY_DEN_DEMO_STEP_MS, read from the window's
// environment, so a core reads its window's)
test("demo mode's story moves on every 8 s, or as the window's TALPY_DEN_DEMO_STEP_MS says", () => {
  assert.equal(demoStepMs({}), 8000);
  assert.equal(demoStepMs({ TALPY_DEN_DEMO_STEP_MS: "600000" }), 600000);
  for (const odd of ["", "soon", "999", "1500.5", "-8000", "8e3x"]) assert.equal(demoStepMs({ TALPY_DEN_DEMO_STEP_MS: odd }), 8000, odd);
});

// The window that notifies looks after the chats that keep going, named to talpy_den.py as one copy (--keeper,
// look_after_kept: one copy looks at a time, and a usage cap's hold is the copy's that set it). In the core one
// process serves every window, each with its own settings and cap: each window is a copy of its own there too, by
// its session (the same in-process and connected: session.core.test.ts)
test("the window that notifies names itself as the copy that looks after kept chats: by its session", async () => {
  assert.equal(keeperName("", 4242), "vscode:4242", "no session id: its process, as before the core");
  assert.equal(keeperName("w1", 4242), "vscode:w1", "never its process's pid, which a core restart changes");
  assert.equal(keeperName("a1", 4242, "app"), "app:a1", "the app's session, named as VS Code's windows are");
  const { editor, notifier } = setup();
  const calls: string[][] = [];
  const backend = { status: async (args: string[]) => (calls.push(args), { status: structuredClone(demoState(NOW).status!) }) } as unknown as Backend;
  const one = new FakeHost();
  const two = new FakeHost();
  const app = new FakeHost({ client: "app" });
  one.environment.sessionId = "window-one";
  two.environment.sessionId = "window-two";
  app.environment.sessionId = "app-session";
  const dashes = [new Dashboard(one, editor, backend, notifier), new Dashboard(two, editor, backend, notifier), new Dashboard(app, editor, backend, notifier)];
  try {
    for (const dash of dashes) await dash.refresh();
    const keepers = calls.map((args) => args[args.indexOf("--keeper") + 1]);
    assert.deepEqual(keepers, ["vscode:window-one", "vscode:window-two", "app:app-session"]);
    assert.ok(calls.every((args) => args.includes("--keep-going")));
  } finally {
    for (const dash of dashes) dash.dispose();
  }
});

// The app's Claude Code panels are VS Code's (a chat reopens there: jump.py --vscode): offered only where VS Code's Claude
// Code extension is installed, as the status says (talpy_den.py add_vscode: vscode.claudeCode), not wherever a VS Code
// is (vscode.installed: a code on PATH)
test("the app offers Claude Code panels only where VS Code's Claude Code extension is installed", async () => {
  const { editor, notifier } = setup();
  const app = new FakeHost({ client: "app" });
  let vscode: { installed: boolean | null; on: string | null; claudeCode?: boolean | null } = { installed: true, on: null, claudeCode: false };
  const backend = { status: async () => {
    const status = structuredClone(demoState(NOW).status!);
    status.vscode = vscode;
    status.groups[0].vscodeHere = true;
    return { status };
  } } as unknown as Backend;
  const dash = new Dashboard(app, editor, backend, notifier);
  try {
    await dash.refresh();
    assert.deepEqual(dash.claudeCodeInfo(), { available: false, profileKey: null }, "VS Code, but no Claude Code in it");
    vscode = { installed: true, on: null, claudeCode: true };
    await dash.refresh();
    assert.equal(dash.claudeCodeInfo().available, true, "VS Code with its Claude Code");
    vscode = { installed: false, on: null, claudeCode: true };
    await dash.refresh();
    assert.equal(dash.claudeCodeInfo().available, false, "its folder left, but no VS Code to open it");
    vscode = { installed: true, on: null };
    await dash.refresh();
    assert.equal(dash.claudeCodeInfo().available, false, "a status that doesn't say: none offered");
  } finally {
    dash.dispose();
  }
});

test("the Recap of the machines the filter keeps: this computer, or a host whose check answered; none of them there: an error, never the others' numbers", async () => {
  const { editor, notifier } = setup();
  const asked: string[][] = [];
  const backend = { week: async (args: string[]) => (asked.push(args), { error: "none" }) } as unknown as Backend;
  const dash = new Dashboard(new FakeHost(), editor, backend, notifier);
  try {
    for (const machines of [[], [""], ["", "lab"]]) await dash.week(0, [], "week", machines);
    const machines = asked.map((args) => (args.includes("--machine") ? args[args.indexOf("--machine") + 1] : ""));
    assert.deepEqual(machines, ["", "here", "here"], "lab isn't shown and answering");
    assert.deepEqual(await dash.week(0, [], "week", ["lab"]), { error: "none of these machines answered its last check" });
    assert.equal(asked.length, 3, "nothing read for it");
    // the accounts and agents the filter keeps, each; the other agents' turns always
    await dash.week(0, ["0123456789ab", "acp:gemini"]);
    assert.deepEqual(asked[3].filter((a, i) => a === "--agents" || a === "--account" || asked[3][i - 1] === "--account"),
      ["--agents", "--account", "0123456789ab", "--account", "acp:gemini"]);
  } finally {
    dash.dispose();
  }
});

// Hide This Computer: in force only while an SSH host or a container shows; the Recap's All machines are then the
// hosts shown (--not-here), one machine asked for being one of them. The hosts going another way than by your own
// action (a setting changed in another window, a failed listing) never turns the choice off: it's only not in force;
// the state's flag goes by the hosts it sends, so none before the first syncHosts
// The other agents' turns are nowhere else: what goes with them is said before it does
test("the Recap's history off, or deleted: the other agents' turns are named where there are some", async () => {
  const { fake, editor, notifier } = setup();
  const kept = { keep: true, deletedChats: 2, planWindows: 5, agentTurns: 0, oldAgentTurns: 0, claude: true };
  const acted: string[][] = [];
  const backend = { historyStatus: async () => kept, action: async (_script: string, args: string[]) => (acted.push(args), { ok: true, message: "Done" }) } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const said = () => { const m = fake.recorded.messages.at(-1)!; return [m.text, m.options?.detail]; };
  fake.answer.message = () => undefined;
  fake.setFocused(true);
  try {
    await dash.setRecapHistory(false);
    assert.deepEqual(said(), ["Stop keeping the history?", "This deletes the numbers of 2 deleted chats, and your past plan usage. It can't be undone."]);
    await dash.forgetRecapHistory();
    assert.deepEqual(said(), ["Delete the Recap's saved history?",
      "This also deletes your past plan usage. The Recap starts again from Claude Code's chats still on this computer."]);
    Object.assign(kept, { agentTurns: 40, oldAgentTurns: 9 });
    await dash.setRecapHistory(false);
    assert.equal(said()[1], "This deletes the numbers of 2 deleted chats, your past plan usage, and turns older than 30 days of agents other than Claude. It can't be undone.");
    await dash.forgetRecapHistory();
    assert.deepEqual(said(), ["Delete the Recap's saved history?",
      "This also deletes your past plan usage and the turns of agents other than Claude. The Recap starts again from Claude Code's chats still on this computer, and counts other agents from their next turn."]);
    assert.deepEqual(acted, [], "nothing deleted without a yes");
    Object.assign(kept, { deletedChats: 0, planWindows: 0 });
    fake.answer.message = (_text, actions) => actions[0];
    await dash.setRecapHistory(false);
    assert.equal(fake.recorded.messages.at(-2)!.options?.detail, "This deletes turns older than 30 days of agents other than Claude. It can't be undone.");
    assert.deepEqual(acted, [["--history", "off"]]);
    // no Claude here: nothing said of it
    kept.claude = false;
    fake.answer.message = () => undefined;
    await dash.setRecapHistory(false);
    assert.equal(said()[1], "This deletes your agents' turns older than 30 days. It can't be undone.");
    await dash.forgetRecapHistory();
    assert.equal(said()[1], "This permanently deletes your agents' turns. The Recap starts again with your agents' next turn.");
    kept.agentTurns = 0;
    await dash.forgetRecapHistory();
    assert.equal(said()[1], "The Recap starts again with your agents' next turn.");
  } finally {
    dash.dispose();
  }
});

test("this computer hidden: only with a host shown, the Recap without it; the hosts going leave the choice", async () => {
  const { fake, editor, notifier } = setup();
  const asked: string[][] = [];
  const backend = { week: async (args: string[]) => (asked.push(args), { error: "none" }) } as unknown as Backend;
  fake.values.set("hideThisComputer", true);
  const dash = new Dashboard(fake, editor, backend, notifier);
  try {
    assert.deepEqual([dash.thisComputerHidden(), dash.state().thisComputerHidden], [false, undefined], "no host shown: shown");
    fake.set("sshHosts", ["lab"]);
    assert.deepEqual([dash.thisComputerHidden(), dash.state().thisComputerHidden], [true, true]);
    await dash.week(0);
    assert.ok((await dash.week(0, [], "week", [""])).error);
    const machines = asked.map((args) => args.filter((a) => a === "--not-here" || a === "--machine"));
    assert.deepEqual(machines, [["--not-here"]], "this computer's own Recap isn't asked for while it's hidden");
    fake.set("sshHosts", []);
    await settle();
    assert.deepEqual([fake.values.get("hideThisComputer"), dash.thisComputerHidden(), dash.state().thisComputerHidden], [true, false, undefined],
      "the hosts gone: shown, the choice kept");
  } finally {
    dash.dispose();
  }
  // a window starting with a host picked: no host in its state before its first syncHosts, so no flag either
  const early = setup();
  early.fake.values.set("hideThisComputer", true);
  early.fake.values.set("sshHosts", ["lab"]);
  const starting = new Dashboard(early.fake, early.editor, backend, early.notifier);
  try {
    assert.deepEqual([starting.state().hosts.length, starting.state().thisComputerHidden], [0, undefined]);
  } finally {
    starting.dispose();
  }
});

test("on Windows no check runs, and the platform note says why", async () => {
  const { editor, notifier } = setup();
  const ran: string[] = [];
  const backend = new Proxy({}, { get: (_t, name: string) => async () => (ran.push(name), { status: undefined }) }) as unknown as Backend;
  const dash = new Dashboard(new FakeHost(), editor, backend, notifier);
  dash.platform = "win32";
  try {
    await dash.start();
    await dash.refresh();
    await dash.pollHost("lab");
    await settle();
    assert.deepEqual(ran, [], "no Python run: no check failing every few seconds");
    assert.match(dash.state().platformNote, /^Talpy Den doesn't run on Windows yet/);
    assert.equal(dash.state().onWindows, true, "no New Chat… button");
    dash.platform = "darwin";
    assert.equal(dash.state().onWindows, undefined, "a Mac starts chats on SSH hosts");
    assert.equal(dash.state().errorText, "");
  } finally {
    dash.dispose();
  }
});

test("an unfocused window polls at the working interval", async () => {
  const { fake, editor, notifier } = setup();
  mock.timers.enable({ apis: ["setTimeout"] });
  let polls = 0;
  const backend = {
    checkPython: async () => "",
    status: async () => (polls++, { status: structuredClone(demoState(NOW).status!) }), // (one chat works)
  } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const advance = async (ms: number) => {
    mock.timers.tick(ms);
    await settle();
  };
  try {
    await dash.start();
    dash.setVisible(true);
    await advance(0);
    assert.equal(polls, 1);
    assert.equal(dash.watching, true, "the chats' session files are watched");
    assert.equal(fake.focus.focused, false);
    await advance(5999);
    assert.equal(polls, 1, "not at pollInterval: the window isn't focused");
    await advance(1);
    assert.equal(polls, 2, "6 s after the last check");
    fake.setFocused(true);
    await advance(6000); // (this check was set before the focus came)
    assert.equal(polls, 3);
    await advance(2000);
    assert.equal(polls, 4, "focused: pollInterval");
  } finally {
    dash.dispose();
    mock.timers.reset();
  }
});

// While the screen is locked nobody sees the view: this computer is checked at the hidden pace (10 s), checks and
// notifications still going; unlocked, at once and at the view's pace again
test("a locked screen paces the checks as a hidden view", async () => {
  const { fake, editor, notifier } = setup();
  mock.timers.enable({ apis: ["setTimeout"] });
  let polls = 0;
  const backend = {
    checkPython: async () => "",
    status: async () => (polls++, { status: structuredClone(demoState(NOW).status!) }), // (one chat works)
  } as unknown as Backend;
  const lock = { locked: false, changes: new Emitter<boolean>() };
  const state = { get locked() { return lock.locked; }, onDidChange: lock.changes.event };
  const dash = new Dashboard(fake, editor, backend, notifier, state);
  const advance = async (ms: number) => {
    mock.timers.tick(ms);
    await settle();
  };
  const setLocked = (on: boolean) => {
    lock.locked = on;
    lock.changes.fire(on);
  };
  try {
    fake.setFocused(true);
    await dash.start();
    dash.setVisible(true);
    await advance(0);
    assert.equal(polls, 1);
    await advance(2000);
    assert.equal(polls, 2, "shown and focused: pollInterval");
    setLocked(true);
    await advance(2000);
    assert.equal(polls, 3, "(the check set before the lock)");
    await advance(9999);
    assert.equal(polls, 3, "locked: not at pollInterval");
    await advance(1);
    assert.equal(polls, 4, "at the hidden pace");
    setLocked(false);
    await advance(0);
    assert.equal(polls, 5, "unlocked: at once");
    await advance(2000);
    assert.equal(polls, 6, "and at pollInterval again");
  } finally {
    dash.dispose();
    mock.timers.reset();
  }
});

// The dashboard's reaction to the focus: a chat that finished while you weren't looking stays unseen until the
// window has the focus with the view open
test("what finished unseen is cleared once the window has the focus with the view open", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; noteUnseen(c: Pick<Changes, "finished">): void };
  try {
    const status = structuredClone(demoState(NOW).status!);
    const done: Session = { ...status.groups[0].sessions[0], key: "fin", chatId: "fin", sessionId: "fin", state: "idle", stopped: null };
    status.groups[0].sessions.push(done);
    priv.status = status;
    const finished = (s: Session, at: number) => ({ id: petKeyOf(s), session: s, took: 600_000, at, stop: "" as const });
    priv.noteUnseen({ finished: [finished(done, NOW)] });
    assert.deepEqual([dash.unseenCount(), dash.unseenFinishes()], [1, 1], "counted, and one more finish: the tray's icon pulses");
    // another finishes as the first goes back to work: the count stays, a finish more all the same
    const next: Session = { ...done, key: "fin2", chatId: "fin2", sessionId: "fin2" };
    status.groups[0].sessions.push(next);
    done.state = "working";
    priv.noteUnseen({ finished: [finished(next, NOW + 1)] });
    assert.deepEqual([dash.unseenCount(), dash.unseenFinishes()], [1, 2]);
    priv.noteUnseen({ finished: [{ ...finished(next, NOW + 2), took: 1000 }] });
    assert.equal(dash.unseenFinishes(), 2, "too short to tell: no finish more");
    fake.setFocused(true);
    assert.equal(dash.unseenCount(), 1, "the view closed: not seen");
    fake.setFocused(false);
    dash.setVisible(true);
    assert.equal(dash.unseenCount(), 1, "the view open in a window without the focus: not seen");
    fake.setFocused(true);
    assert.equal(dash.unseenCount(), 0, "seen");
    priv.noteUnseen({ finished: [finished(next, NOW + 3)] });
    assert.deepEqual([dash.unseenCount(), dash.unseenFinishes()], [0, 2], "it finished as you looked");
  } finally {
    dash.dispose();
  }
});

// A chat in front of you (its Talpy Chat shown, in a window with the focus) that finishes or asks isn't unseen; one
// whose window lost the focus is, till you're back at it, show its tab or open it
test("a chat in front of you in Talpy Chat isn't unseen; one you come back to, or open, is seen", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; noteUnseen(c: Pick<Changes, "finished" | "waited">): void };
  try {
    const status = structuredClone(demoState(NOW).status!);
    const [chat, asks] = ["fin", "asks"].map((id): Session =>
      ({ ...status.groups[0].sessions[0], key: id, chatId: id, sessionId: id, state: id === "asks" ? "waiting" : "idle", stopped: null }));
    status.groups[0].sessions.push(chat, asks);
    priv.status = status;
    const happens = () => priv.noteUnseen({ finished: [{ id: petKeyOf(chat), session: chat, took: 600_000, at: NOW, stop: "" }], waited: [petKeyOf(asks)] });
    const counts = () => [dash.unseenCount(), dash.unseenWaitingCount(), dash.unseenFinishes()];
    let shown = [petKeyOf(chat), petKeyOf(asks)];
    dash.lookingAt = (id) => shown.includes(id);
    fake.setFocused(true);
    happens();
    assert.deepEqual(counts(), [0, 0, 0], "in front of you");
    fake.setFocused(false);
    happens();
    assert.deepEqual(counts(), [1, 1, 1], "its window without the focus: unseen");
    fake.setFocused(true);
    assert.deepEqual(counts(), [0, 0, 1], "back at it: seen");
    shown = [];
    happens();
    assert.deepEqual(counts(), [1, 1, 2], "in a tab behind another");
    shown = [petKeyOf(chat)];
    dash.setOpenChats([]);
    assert.deepEqual(counts(), [0, 1, 2], "its tab shown: seen");
    dash.opened(chatRefOf(asks));
    assert.deepEqual(counts(), [0, 0, 2], "opened: seen");
  } finally {
    dash.dispose();
  }
});

// The app's windows: you look at the dashboard only while its own window has the focus. A Talpy Chat window focused
// with the dashboard open behind it (or on another screen) isn't looking at it: what finishes then counts, and moving
// between the chat windows doesn't clear it; the dashboard's window focused does
test("in the app, a chat window focused with the dashboard open isn't looking at the dashboard", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; noteUnseen(c: Pick<Changes, "finished" | "waited">): void };
  try {
    const status = structuredClone(demoState(NOW).status!);
    const done: Session = { ...status.groups[0].sessions[0], key: "fin", chatId: "fin", sessionId: "fin", state: "idle", stopped: null };
    status.groups[0].sessions.push(done);
    priv.status = status;
    const finished = (at: number) => ({ id: petKeyOf(done), session: done, took: 600_000, at, stop: "" as const });
    dash.setVisible(true);
    fake.setAppFocus("other");
    priv.noteUnseen({ finished: [finished(NOW)], waited: [] });
    assert.deepEqual([dash.unseenCount(), dash.unseenFinishes()], [1, 1], "finished as you typed in a chat's window: unseen");
    fake.setAppFocus(undefined);
    fake.setAppFocus("other");
    assert.equal(dash.unseenCount(), 1, "another chat window focused: still unseen");
    fake.setAppFocus("view");
    assert.equal(dash.unseenCount(), 0, "the dashboard's window focused: seen");
    priv.noteUnseen({ finished: [finished(NOW + 1)], waited: [] });
    assert.deepEqual([dash.unseenCount(), dash.unseenFinishes()], [0, 1], "it finished as you looked");
  } finally {
    dash.dispose();
  }
});

// The tray icon's blink (the Plasma widget's unseenWaiting): a chat that began to need you while you weren't looking
// counts until you look (the window focused with the view open) or until it doesn't need you any more; one that began
// to while you looked doesn't count
test("a chat that began to need you unseen counts until you look, or it no longer needs you", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; noteUnseen(c: Pick<Changes, "finished" | "waited">): void };
  let told = 0;
  const heard = dash.onUnseen(() => told++);
  try {
    const status = structuredClone(demoState(NOW).status!);
    const ask = (id: string): Session => ({ ...status.groups[0].sessions[0], key: id, chatId: id, sessionId: id, state: "waiting", stopped: null, held: null });
    const [a, b] = [ask("a"), ask("b")];
    status.groups[0].sessions.push(a, b);
    priv.status = status;
    priv.noteUnseen({ finished: [], waited: [petKeyOf(a), petKeyOf(b)] });
    assert.equal(dash.unseenWaitingCount(), 2);
    assert.equal(told, 1, "told: the window's view is made again");
    // answered in the chat: let go
    a.state = "working";
    assert.equal(dash.unseenWaitingCount(), 1);
    a.state = "waiting";
    assert.equal(dash.unseenWaitingCount(), 1, "waiting again: only a new wait counts");
    fake.setFocused(true);
    dash.setVisible(true);
    assert.equal(dash.unseenWaitingCount(), 0, "seen");
    told = 0;
    priv.noteUnseen({ finished: [], waited: [petKeyOf(a)] });
    assert.deepEqual([dash.unseenWaitingCount(), told], [0, 0], "it began to need you as you looked");
    dash.setVisible(false);
    priv.noteUnseen({ finished: [], waited: [petKeyOf(b)] });
    assert.equal(dash.unseenWaitingCount(), 1);
    dash.seen(petKeyOf(b));
    assert.equal(dash.unseenWaitingCount(), 0, "its chat opened from the shortcut");
  } finally {
    heard.dispose();
    dash.dispose();
  }
});

// The Projects tab's read sets which plans the view lists (the window's plan files: they take comments and Send
// Feedback), and it changes no state: the dashboard tells that it came in, so the window shows the files at
// once. A read that failed keeps the projects read before: nothing new to tell
test("the Projects tab's read is told as it comes in, a failed one not", async () => {
  const { fake, editor, notifier } = setup();
  const answers: { data?: unknown; error?: string }[] = [{ data: { projects: [] } }, { error: "week.py failed" }];
  const backend = { projects: async () => answers.shift() } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  let told = 0;
  dash.onProjectsRead(() => told++);
  try {
    await dash.projects();
    assert.equal(told, 1);
    assert.deepEqual(dash.projectsRead(), { projects: [] });
    await dash.projects();
    assert.equal(told, 1, "the read failed: the projects as read before");
  } finally {
    dash.dispose();
  }
});

// A window that leads closes while one of its checks runs (the core's session ends; its notifier frees the lead):
// the check's answer, or a queued task's, comes back to a closed window. It doesn't take the lead again for the
// window that's gone (other windows, in other processes, would never lead then), and starts no queued task
const slowBackend = (stubs: Record<string, string>) => {
  const dir = fs.mkdtempSync(path.join(home, "slow-"));
  const code = path.join(dir, "code");
  fs.mkdirSync(code);
  for (const [name, body] of Object.entries(stubs)) fs.writeFileSync(path.join(code, name), body);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_CACHE_HOME: path.join(home, ".cache"), XDG_DATA_HOME: path.join(home, ".local", "share") };
  delete env.CLAUDE_CONFIG_DIR;
  return { dir, backend: new Backend(code, () => "python3", env) };
};
const until = async (what: () => boolean, ms = 10000) => {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const queued = (id: string): QueuedTask => ({
  id, host: "", profile: "nobody", account: "Nobody", folder: "/nowhere", folderShort: "/nowhere", prompt: "go on",
  plan: null, planProfile: null, planTitle: "", startAt: 0, createdAt: 0, error: "", due: true,
});

test("a leading window closed while its status check runs: the lead stays free and no queued task starts", async () => {
  const fake = new FakeHost();
  const leadFile = path.join(home, ".cache", "talpy-den", "vscode-notify.json");
  const marks = fs.mkdtempSync(path.join(home, "marks-"));
  const status = { ok: true, generatedAt: Date.now(), errors: [], groups: [], queue: [queued("q1")] };
  fs.writeFileSync(path.join(marks, "status.json"), JSON.stringify(status));
  const mark = (name: string) => JSON.stringify(path.join(marks, name));
  const { backend } = slowBackend({
    // (a status check that takes a while, as one does with many chats)
    "talpy_den.py": `import sys, time\nopen(${mark("checking")}, "w").close()\ntime.sleep(0.5)\nsys.stdout.write("\\n@@talpy-den@@" + open(${mark("status.json")}).read() + "\\n")\nopen(${mark("checked")}, "w").close()\n`,
    "jump.py": `open(${mark("started")}, "w").close()\nprint('{"ok": true, "message": "started"}')\n`,
  });
  const notifier = new Notifier(fake, backend, () => undefined);
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  await dash.start();
  await until(() => fs.existsSync(path.join(marks, "checking")));
  assert.equal(fs.existsSync(leadFile), true, "this window leads (its check runs with --keep-going)");
  // (the session's dispose: the dashboard, then the notifier)
  dash.dispose();
  notifier.dispose();
  assert.equal(fs.existsSync(leadFile), false, "the lead is freed");
  await until(() => fs.existsSync(path.join(marks, "checked")));
  await new Promise((resolve) => setTimeout(resolve, 300)); // (its answer read)
  assert.equal(fs.existsSync(leadFile), false, "the closed window didn't take the lead again");
  assert.equal(fs.existsSync(path.join(marks, "started")), false, "no queued task started");
});

test("a leading window closed while a queued task starts: the answer takes no lead and shows nothing", async () => {
  const fake = new FakeHost();
  const leadFile = path.join(home, ".cache", "talpy-den", "vscode-notify.json");
  const marks = fs.mkdtempSync(path.join(home, "marks-"));
  const mark = (name: string) => JSON.stringify(path.join(marks, name));
  const { backend } = slowBackend({
    "jump.py": `import time\nopen(${mark("starting")}, "w").close()\ntime.sleep(0.5)\nprint('{"ok": true, "message": "started", "ended": []}')\nopen(${mark("started")}, "w").close()\n`,
  });
  const notifier = new Notifier(fake, backend, () => undefined);
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  assert.equal(notifier.isLeader(), true);
  const shown = fake.recorded.messages.length;
  const start = dash.startQueued(queued("q2"));
  await until(() => fs.existsSync(path.join(marks, "starting")));
  dash.dispose();
  notifier.dispose();
  assert.equal(fs.existsSync(leadFile), false, "the lead is freed");
  await start;
  assert.equal(fs.existsSync(leadFile), false, "the closed window didn't take the lead again");
  assert.equal(fake.recorded.messages.length, shown, "nothing shown for a closed window");
});

// A Remote-SSH window reached on a port typed into its connect box: which port ssh <host> uses is asked of ssh as a
// helper of its own (one core serves every window, and ssh -G can take seconds), and once it has answered, a port
// that isn't the window's is said, once
test("a window reached on a port ssh doesn't use is said once ssh answers, without waiting for it", async () => {
  const dir = fs.mkdtempSync(path.join(home, "ssh-"));
  fs.writeFileSync(path.join(dir, "ssh"), "#!/bin/sh\nsleep 0.3\nprintf 'port 22\\n'\n", { mode: 0o755 });
  const fake = new FakeHost();
  fake.environment.remoteAuthority = "ssh-remote+" + Buffer.from(JSON.stringify({ hostName: "lab-port-test", port: 2222 })).toString("hex");
  fake.environment.variables.PATH = [dir, process.env.PATH ?? ""].join(path.delimiter);
  const t0 = Date.now();
  const dash = new Dashboard(fake, new FakeEditor(), {} as Backend, { handle() {}, isLeader: () => true } as unknown as Notifier);
  try {
    assert.ok(Date.now() - t0 < 200, "made without waiting for ssh");
    assert.equal(dash.currentHost, "lab-port-test");
    assert.equal(fake.recorded.messages.length, 0, "nothing said before ssh answers");
    await until(() => fake.recorded.messages.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const said = fake.recorded.messages.map((m) => m.text);
    assert.equal(said.length, 1);
    assert.match(said[0], /reached lab-port-test on port 2222, and ssh lab-port-test goes to port 22/);
  } finally {
    dash.dispose();
  }
});

// This computer's checks through the shared Python worker (WorkerPool), as the core service runs them: a stub
// talpy_den.py that notes each run and takes a moment, the real worker.py and poll.py
function workerBackend() {
  const dir = fs.mkdtempSync(path.join(home, "pooled-"));
  const code = path.join(dir, "code");
  fs.mkdirSync(code);
  const repo = path.resolve(__dirname, "..", "..", "..", "package", "contents", "code");
  for (const name of ["worker.py", "poll.py"]) fs.copyFileSync(path.join(repo, name), path.join(code, name));
  const status = { ...structuredClone(demoState(NOW).status!), queue: [] };
  fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify(status));
  const at = (name: string) => JSON.stringify(path.join(dir, name));
  fs.writeFileSync(path.join(code, "talpy_den.py"), [
    "import sys, time",
    "def main(argv=None):",
    `    with open(${at("runs")}, "a") as f:`,
    "        f.write('ran\\n')",
    "    time.sleep(0.4)",
    `    sys.stdout.write("\\n@@talpy-den@@" + open(${at("status.json")}).read() + "\\n")`,
  ].join("\n") + "\n");
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_CACHE_HOME: path.join(home, ".cache"), XDG_DATA_HOME: path.join(home, ".local", "share") };
  delete env.CLAUDE_CONFIG_DIR;
  const workers = new WorkerPool();
  const runs = () => (fs.existsSync(path.join(dir, "runs")) ? fs.readFileSync(path.join(dir, "runs"), "utf8").split("\n").filter(Boolean).length : 0);
  const make = () => {
    const fake = new FakeHost();
    fake.environment.variables = { ...env };
    // (the checks at their pace a minute apart and more, after the first: what a test asks is all that runs)
    fake.values.set("pollInterval", 60000);
    fake.values.set("idlePollInterval", 300000);
    const notifier = { handle() {}, isLeader: () => true } as unknown as Notifier;
    return new Dashboard(fake, new FakeEditor(), new Backend(code, () => "python3", env, workers), notifier);
  };
  return { make, runs, workers };
}

// (a check asked for a reason never takes a just-made answer: Refresh, an action, a chat that changed, and the check
// again after one that ran as a chat changed, each see what is now; checks at their pace may share one)
test("checks asked for a reason get a fresh answer; paced ones within a second share one", { timeout: 60000 }, async () => {
  const { make, runs, workers } = workerBackend();
  const one = make();
  const two = make();
  const busy = (d: Dashboard) => (d as unknown as { localBusy: boolean }).localBusy;
  try {
    // two windows' first checks (paced), a moment apart: one run
    await one.start();
    await until(() => runs() === 1 && !busy(one), 20000);
    await two.start();
    await until(() => !busy(two), 20000);
    assert.equal(runs(), 1, "two paced checks within a second: one run");
    // an action's refresh, right after: run again
    await one.refresh(true);
    assert.equal(runs(), 2, "an action's refresh: its own run");
    // a chat changed while a check ran: the check again once it's done, its own run too
    const ran = runs();
    const running = one.refresh();
    await until(() => runs() === ran + 1, 10000);
    void one.refresh(true); // (as it runs: again)
    await running;
    await until(() => runs() === ran + 2 && !busy(one), 10000);
    assert.equal(runs(), ran + 2, "the check again: a fresh answer, not the one just made");
    // Refresh (and the check after a send) while a check runs: a check of its own once that one's done
    const before = runs();
    const checking = one.refresh();
    await until(() => runs() === before + 1, 10000);
    one.refreshAll(); // (the Refresh button: as it runs)
    await checking;
    try {
      await until(() => runs() === before + 2 && !busy(one), 5000);
    } catch {
      // (none came: said below)
    }
    assert.equal(runs(), before + 2, "Refresh during a check: a fresh check after it");
  } finally {
    one.dispose();
    two.dispose();
    workers.dispose();
  }
});

// Notify me off for a chat (its marks in this computer's status: jump.py --mark): what the polls notify says nothing
// of it, no sound either, while it still counts in the badge and is the chat that needs you
test("a chat with Notify me off notifies nothing; the badge still counts it", async () => {
  const { fake, editor } = setup();
  const told: Changes[] = [];
  const notifier = { handle: (c: Changes) => void told.push(c), isLeader: () => false } as unknown as Notifier;
  const base = demoState(NOW).status!;
  const g = base.groups[0];
  const row = (id: string, state: Session["state"], since: number): Session =>
    ({ ...g.sessions[0], key: id, chatId: id, sessionId: id, name: id, state, since, reason: "", stopped: null, permission: null, overlaps: [] });
  const status = (at: number, sessions: Session[], marks: Status["marks"]): Status =>
    ({ ...structuredClone(base), generatedAt: at, queue: [], groups: [{ ...g, sessions }], marks });
  const poll = async (marks: Status["marks"]) => {
    const statuses = [status(NOW, [row("fin", "working", NOW - 60000), row("asks", "working", NOW - 60000)], marks),
                      status(NOW + 120000, [row("fin", "idle", NOW + 120000), row("asks", "waiting", NOW + 110000)], marks)];
    const backend = { status: async () => ({ status: statuses.shift() }) } as unknown as Backend;
    const dash = new Dashboard(fake, editor, backend, notifier);
    told.length = 0;
    await dash.refresh();
    await dash.refresh();
    return dash;
  };
  const quiet = await poll([{ chat: "fin", notify: false }, { chat: "asks", color: "red", notify: false }, { chat: "asks", host: "lab" }]);
  try {
    assert.deepEqual(told.flatMap((c) => c.notices), [], "no notice");
    assert.deepEqual(told.map((c) => c.sound), ["", ""], "no sound");
    assert.deepEqual(told[1].finished.map((f) => [f.session.name, f.quiet]), [["fin", true]]);
    assert.equal(quiet.unseenCount(), 1, "the badge counts its finished turn");
    assert.deepEqual(quiet.needingYou().map((spot) => spot.session.name), ["asks", "fin"], "the chats that need you");
  } finally {
    quiet.dispose();
  }
  const loud = await poll([{ chat: "asks", color: "red" }, { chat: "fin", host: "lab", notify: false }]);
  try {
    assert.deepEqual(told.flatMap((c) => c.notices).map((n) => [n.session.name, n.kind]), [["fin", "done"], ["asks", "waiting"]],
                     "Notify me on (a host's chat of that id is another chat): told");
  } finally {
    loud.dispose();
  }
});

// A queued task of a chat with Notify me off (its go-on at a limit's reset, a reply sent as its turn ended, a go-on
// that waits for its background commands) starts without a word; what went wrong with it is still said
test("a quiet chat's go-on starts without a notification", async () => {
  const fake = new FakeHost();
  const answers: Record<string, unknown>[] = [];
  const backend = {
    action: async () => answers.shift(),
    status: async () => ({ status: { ...structuredClone(demoState(NOW).status!), queue: [], marks: [{ chat: "q1", notify: false }] } }),
  } as unknown as Backend;
  const notifier = { handle() {}, isLeader: () => true } as unknown as Notifier;
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  const priv = dash as unknown as { status: Status };
  priv.status = { ...structuredClone(demoState(NOW).status!), queue: [], marks: [{ chat: "q1", notify: false }, { chat: "l1", color: "blue" }] };
  const goOn = (id: string, chat: string, more: Partial<QueuedTask> = {}): QueuedTask => ({ ...queued(id), chat, name: chat, ...more });
  const said = () => fake.recorded.messages.map((m) => m.level);
  try {
    answers.push({ ok: true, message: "It went on in the background" });
    await dash.startQueued(goOn("t1", "q1"));
    answers.push({ ok: true, message: "It went on in the background", ended: ["npm run watch"] });
    await dash.startQueued(goOn("t2", "q1"));
    answers.push({ ok: true, message: "Sent" });
    await dash.startQueued(goOn("t3", "q1", { afterTurn: true }));
    answers.push({ ok: false, message: "It waits for its background commands", waits: 1, notify: true });
    await dash.startQueued(goOn("t4", "q1"));
    await settle();
    assert.deepEqual(said(), [], "nothing said of the quiet chat's tasks");
    answers.push({ ok: false, message: "That chat isn't there anymore" });
    await dash.startQueued(goOn("t5", "q1"));
    assert.deepEqual(said(), ["error"], "what went wrong is still said");
    answers.push({ ok: true, message: "It went on in the background" });
    await dash.startQueued(goOn("t6", "l1"));
    assert.deepEqual(said(), ["error", "info"], "a chat with Notify me on: said");
  } finally {
    dash.dispose();
  }
});

// The marks of an SSH host's chats are kept here, in this computer's status with their host (as their stars): the
// host's poll asks it. A chat of the same id on this computer with Notify me off is another chat
const MIN = 60000;
const HOUR = 60 * MIN;
const lab = (result: Status | null): HostState => ({ name: "lab", loading: false, ok: true, error: "", result, updatedAt: NOW, current: false });
const rowOf = (id: string, state: Session["state"], since: number): Session => {
  const g = demoState(NOW).status!.groups[0];
  return { ...g.sessions[0], key: id, chatId: id, sessionId: id, name: id, state, since, reason: "", stopped: null, permission: null, overlaps: [] };
};
const statusOf = (at: number, sessions: Session[], marks: Status["marks"] = []): Status =>
  ({ ...structuredClone(demoState(NOW).status!), generatedAt: at, queue: [], groups: [{ ...demoState(NOW).status!.groups[0], sessions }], marks });

test("a host's chat with Notify me off is silent in the host's poll", async () => {
  const { fake, editor } = setup();
  const told: Changes[] = [];
  const notifier = { handle: (c: Changes) => void told.push(c), isLeader: () => false } as unknown as Notifier;
  const answers = [statusOf(NOW, [rowOf("quiet", "working", NOW - MIN), rowOf("loud", "working", NOW - MIN)]),
                   statusOf(NOW + 2 * MIN, [rowOf("quiet", "idle", NOW + 2 * MIN), rowOf("loud", "idle", NOW + 2 * MIN)])];
  const backend = { hostStatus: async () => ({ ok: true, result: answers.shift() }) } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const priv = dash as unknown as { status: Status; hosts: Map<string, HostState> };
  priv.status = statusOf(NOW, [], [{ chat: "quiet", host: "lab", notify: false }, { chat: "loud", notify: false }]);
  priv.hosts.set("lab", lab(null));
  try {
    await dash.pollHost("lab");
    await dash.pollHost("lab");
    assert.deepEqual(told.flatMap((c) => c.notices).map((n) => [n.session.name, n.kind, n.host]), [["loud", "done", "lab"]]);
    assert.deepEqual(told.map((c) => c.sound), ["", "done"]);
    assert.deepEqual(told[1].finished.map((f) => [f.session.name, f.quiet ?? false]), [["quiet", true], ["loud", false]]);
  } finally {
    dash.dispose();
  }
});

// One host's (or container's) answer in a wrong shape, live or kept from before: said on that host's row, the last good
// one kept, and it's asked again; this computer's chats, the pages, the tray and the badge go on as ever
test("a host whose answer can't be read has the error on its own row, is asked again, and nothing else stops", async () => {
  const good = () => statusOf(NOW, [rowOf("ask", "waiting", NOW)]);
  const group = (o: object) => ({ ...good(), groups: [{ ...good().groups[0], ...o }] });
  const row = (o: object) => group({ sessions: [{ ...rowOf("ask", "waiting", NOW), ...o }] });
  const odd: [string, unknown][] = [
    ["no groups", { ok: true }], ["groups null", { ...good(), groups: null }], ["a group null", { ...good(), groups: [null] }], ["a text", "x"],
    ["sessions null", group({ sessions: null })], ["a chat null", group({ sessions: [null] })], ["a name that's a number", row({ name: 5 })],
    ["no ids", group({ sessions: [{ state: "waiting" }] })], ["odd limits", group({ limits: { windows: [null] } })], ["a time that's a text", row({ since: "now" })],
    ["a folder's path that's a number", group({ projects: [{ path: 5, short: "app" }] })], ["a folder with no short name", group({ projects: [{ path: "/w/app" }] })],
    // (past the first look: what nothing here can be worked out with)
    ["an odd part", row({ workflows: { runs: [{ agents: 5 }] }, agents: { tree: 5 } })],
  ];
  // (a chat just starting has no id yet: nothing odd)
  assert.deepEqual([good(), row({ sessionId: "", chatId: "" })].map(readable), [true, true]);
  // (nor in an account's folders, or none sent)
  assert.deepEqual([group({ projects: [{ path: "/w/app", short: "~/app" }] }), group({ projects: undefined })].map(readable), [true, true]);
  for (const [how, result] of odd) {
    for (const kept of [false, true]) {
      const { fake, editor, notifier } = setup();
      fake.values.set("sshHosts", ["lab"]);
      // (a clock that's off: its times are moved to this computer's, all through it)
      const answers: unknown[] = [typeof result === "object" ? { ...result, generatedAt: Date.now() - 3600_000 } : result, good()];
      const backend = {
        hostStatus: async () => ({ ok: true, result: answers.shift() }),
        lastAnswers: async () => ({ lab: { at: NOW, offset: 3600_000, answer: { result } } }),
        hostContainers: async () => ({ containers: [] }),
      } as unknown as Backend;
      const dash = new Dashboard(fake, editor, backend, notifier);
      const priv = dash as unknown as { status: Status; hosts: Map<string, HostState>; loadLastAnswers(): Promise<void> };
      priv.status = statusOf(NOW, [rowOf("here", "working", NOW)]);
      priv.hosts.set("lab", { ...lab(null), ok: false });
      let states = 0;
      dash.onState(() => void states++);
      const shown = () => {
        const state = dash.state();
        return [trayChats(state).map((c) => c.name), state.hosts[0].error, !!state.hosts[0].result];
      };
      try {
        if (kept) {
          await priv.loadLastAnswers();
          assert.deepEqual([shown(), states > 0], [[["here"], "", false], true], `${how}, kept`);
          answers.shift();
        } else {
          await dash.pollHost("lab");
          assert.deepEqual([shown(), states > 0], [[["here"], "Its answer couldn't be read.", false], true], how);
        }
        await dash.pollHost("lab");
        assert.deepEqual(shown(), [["ask", "here"], "", true], `${how}: asked again, answered`);
      } finally {
        dash.dispose();
      }
    }
  }
});

// The tray icon's blink for an SSH host's chat that began to need you unseen: a check of its host that fails (the view
// leaves the host's chats out meanwhile) doesn't let it go, it still needs you; the host answering again with it still
// waiting keeps it; answered there, or gone from the host's list, it's let go
test("a host's chat that began to need you unseen counts through a failed check of its host", async () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab"]); // (a host picked: the view lists it)
  const answers: { ok: boolean; result?: Status; error?: string }[] = [];
  const backend = { hostStatus: async () => answers.shift() } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const priv = dash as unknown as { status: Status; hosts: Map<string, HostState> };
  priv.status = statusOf(NOW, []);
  priv.hosts.set("lab", lab(null));
  const at = (n: number, ...rows: Session[]) => ({ ok: true, result: statusOf(NOW + n * MIN, rows) });
  try {
    answers.push(at(0, rowOf("ask", "working", NOW)), at(1, rowOf("ask", "waiting", NOW + MIN)));
    await dash.pollHost("lab");
    await dash.pollHost("lab");
    assert.equal(dash.unseenWaitingCount(), 1, "it began to need you, unseen");
    answers.push({ ok: false, error: "lab couldn't be reached" });
    await dash.pollHost("lab");
    assert.equal(dash.state().hosts[0].error, "lab couldn't be reached");
    assert.equal(dash.unseenWaitingCount(), 1, "its host's check failed: kept");
    answers.push(at(2, rowOf("ask", "waiting", NOW + MIN)));
    await dash.pollHost("lab");
    assert.equal(dash.unseenWaitingCount(), 1, "back, still waiting: kept");
    answers.push(at(3, rowOf("ask", "working", NOW + 3 * MIN)));
    await dash.pollHost("lab");
    assert.equal(dash.unseenWaitingCount(), 0, "answered: let go");
    answers.push(at(4, rowOf("ask", "waiting", NOW + 4 * MIN)), at(5));
    await dash.pollHost("lab");
    assert.equal(dash.unseenWaitingCount(), 1);
    await dash.pollHost("lab");
    assert.equal(dash.unseenWaitingCount(), 0, "gone from the host's list: let go");
  } finally {
    dash.dispose();
  }
});

// Back after a while (AwayWatch's onBack): the digest, its card and its notification, leaves out a chat with Notify
// me off that waits for you, a host's by its host
test("coming back, the away digest leaves out a quiet chat that waits for you", () => {
  const { fake, editor } = setup();
  const digests: { lines: string[] }[] = [];
  const notifier = { handle() {}, isLeader: () => false, digest: (d: { lines: string[] }) => void digests.push(d) } as unknown as Notifier;
  fake.values.set("sshHosts", ["lab"]); // (a host picked: the view lists it)
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as {
    status: Status; hosts: Map<string, HostState>; digest: { card: { lines: string[] } } | null;
    away: { tracker: { leave(now: number): void } }; cameBack(now: number, lastUse: number): void;
  };
  priv.status = statusOf(NOW, [rowOf("quiet", "waiting", NOW), rowOf("loud", "waiting", NOW + MIN), rowOf("twin", "waiting", NOW + 2 * MIN)],
                         [{ chat: "quiet", notify: false }, { chat: "twin", notify: false }, { chat: "quiet-lab", host: "lab", notify: false }]);
  priv.hosts.set("lab", lab(statusOf(NOW, [rowOf("quiet-lab", "waiting", NOW + 3 * MIN), rowOf("twin", "waiting", NOW + 4 * MIN)])));
  try {
    priv.away.tracker.leave(NOW);
    priv.cameBack(NOW + 2 * HOUR, 0);
    const lines = ["Needs you: loud (waiting 1h 59m)", "Needs you: twin · lab (waiting 1h 56m)"];
    assert.deepEqual(digests.map((d) => d.lines), [lines], "its notification");
    assert.deepEqual(priv.digest?.card.lines, lines, "its card");
  } finally {
    dash.dispose();
  }
});

// The chats you opened since they began to need you, or finished, in this window or another (VS Code's and the app's share
// opened.json): the digest says nothing of them; opened as its card shows, or no longer waiting, they leave it, and with
// none left the card goes and its notification is taken back
const digestWorld = () => {
  const cache = fs.mkdtempSync(path.join(home, "digest-"));
  const digests: string[][] = [];
  let gone = 0;
  const notifier = { handle() {}, isLeader: () => true, digest: (d: { lines: string[] }) => void digests.push(d.lines), digestGone: () => void gone++ } as unknown as Notifier;
  const make = (): { dash: Dashboard; fake: FakeHost } => {
    const { fake, editor } = setup();
    fake.environment.variables.XDG_CACHE_HOME = cache;
    fake.values.set("sshHosts", ["lab"]);
    return { dash: new Dashboard(fake, editor, {} as Backend, notifier), fake };
  };
  const priv = (dash: Dashboard) => dash as unknown as {
    status: Status; hosts: Map<string, HostState>; away: { tracker: { leave(now: number): void } };
    cameBack(now: number, lastUse: number): void; react(c: Partial<Changes>, resets: never[]): void;
  };
  return { digests, gone: () => gone, make, priv };
};
const finishedOf = (s: Session, at: number, host?: string) => ({ id: petKeyOf(s, host), session: s, ...(host ? { host } : {}), took: 5 * MIN, at, stop: "" as const });
const changesOf = (c: Partial<Changes>): Changes => ({ notices: [], petEvents: [], sound: "", finished: [], ...c });

test("coming back, the away digest leaves out the chats you opened since, here or in another window", () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = digestWorld();
  const here = w.make().dash;
  const other = w.make().dash; // (another window's: the app's, say)
  try {
    const rows = [rowOf("seen", "waiting", NOW + MIN), rowOf("again", "waiting", NOW + 30 * MIN), rowOf("ask", "waiting", NOW + 2 * MIN), rowOf("done", "idle", NOW + 3 * MIN), rowOf("built", "idle", NOW + 4 * MIN)];
    const there = rowOf("seen", "waiting", NOW + 5 * MIN); // (the same id on a host: another chat)
    w.priv(here).status = statusOf(NOW, rows);
    w.priv(here).hosts.set("lab", lab(statusOf(NOW, [there])));
    w.priv(here).away.tracker.leave(NOW);
    w.priv(here).react(changesOf({ finished: [finishedOf(rows[3], NOW + 3 * MIN), finishedOf(rows[4], NOW + 4 * MIN)] }), []);
    mock.timers.setTime(NOW + 10 * MIN);
    for (const s of [rows[0], rows[1], rows[3]]) other.opened(chatRefOf(s));
    mock.timers.setTime(NOW + HOUR);
    w.priv(here).cameBack(NOW + HOUR, 0);
    const lines = ["Needs you: ask (waiting 58m)", "Needs you: seen · lab (waiting 55m)", "Needs you: again (waiting 30m)", "Finished: built"];
    assert.deepEqual(w.digests, [lines], "opened since it began to need you, or finished: not named; asking anew since: named");
    assert.deepEqual(here.state().digest?.lines, lines, "its card");
    assert.equal(here.state().digest?.first?.name, "ask");

    // each one opened, here or there, leaves the card; what no longer waits too
    here.opened(chatRefOf(rows[2]));
    assert.deepEqual(here.state().digest?.lines, lines.slice(1), "opened here");
    assert.equal(here.state().digest?.first?.host, "lab", "the button opens the next that waits");
    other.opened(chatRefOf(there, "lab"));
    w.priv(here).react(changesOf({}), []);
    assert.deepEqual(here.state().digest?.lines, lines.slice(2), "opened in the other window: at the next check");
    w.priv(here).status = statusOf(NOW, rows.map((s) => (s === rows[1] ? rowOf("again", "working", NOW + HOUR) : s)));
    w.priv(here).react(changesOf({}), []);
    assert.deepEqual(here.state().digest?.lines, ["Finished: built"], "answered");
    assert.equal(w.gone(), 0, "its notification stays while it has one left");
    here.opened(chatRefOf(rows[4]));
    assert.equal(here.state().digest, null, "none left: the card goes");
    assert.equal(w.gone(), 1, "and its notification");
  } finally {
    here.dispose();
    other.dispose();
    mock.timers.reset();
  }
});

test("a chat shown in the window you use as it begins to need you counts as opened; one only shown doesn't", () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = digestWorld();
  const { dash: app, fake: window } = w.make(); // (its window has the chat shown)
  const code = w.make().dash;
  const open = (s: Session) => app.setOpenChats([{ host: "", chatId: s.chatId!, key: s.key, name: s.name, cwd: s.cwd, cwdShort: s.cwdShort, profileDir: s.profileDir! }]);
  try {
    const row = rowOf("front", "waiting", NOW + 10 * MIN);
    const away = rowOf("left", "waiting", NOW + 20 * MIN);
    app.lookingAt = () => true;
    open(row);
    window.setFocused(true);
    mock.timers.setTime(NOW + 10 * MIN + 2000);
    w.priv(app).react(changesOf({ waited: [petKeyOf(row)] }), []);
    window.setFocused(false); // (you leave, another chat shown)
    open(away);
    mock.timers.setTime(NOW + 20 * MIN + 2000);
    w.priv(app).react(changesOf({ waited: [petKeyOf(away)] }), []);
    w.priv(code).status = statusOf(NOW, [row, away]);
    w.priv(code).away.tracker.leave(NOW);
    w.priv(code).cameBack(NOW + HOUR, 0);
    assert.deepEqual(w.digests, [["Needs you: left (waiting 40m)"]]);
  } finally {
    app.dispose();
    code.dispose();
    mock.timers.reset();
  }
});

test("opened.json: the newest 500, only yours to read; one that isn't as written counts for nothing", () => {
  const dir = fs.mkdtempSync(path.join(home, "opened-"));
  const file = path.join(dir, "talpy-den", "opened.json");
  const mine = new OpenedChats({ XDG_CACHE_HOME: dir });
  for (let i = 0; i < 510; i += 10) mine.note(Array.from({ length: 10 }, (_, k) => `c${i + k}`), NOW + i);
  const kept = JSON.parse(fs.readFileSync(file, "utf8")).chats as Record<string, number>;
  assert.equal(Object.keys(kept).length, 500);
  assert.equal(kept.c9, undefined, "the oldest go");
  assert.equal(kept.c509, NOW + 500);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // (another window's come in; a mark never goes back)
  new OpenedChats({ XDG_CACHE_HOME: dir }).note(["c509", "new"], NOW);
  assert.deepEqual([mine.all().get("c509"), mine.all().get("new")], [NOW + 500, undefined], "older than the 500 kept: not kept");
  for (const text of ["[]", "{", '{"chats":[1]}', '{"chats":{"a":"x","b":-1,"c":null}}', "null"]) {
    fs.writeFileSync(file, text);
    assert.equal(new OpenedChats({ XDG_CACHE_HOME: dir }).all().size, 0, text);
  }
});

// A host's queued task: its chat's marks, kept here with its host, say whether it's quiet
test("a host's quiet chat's go-on starts without a notification", async () => {
  const fake = new FakeHost();
  const answers: Record<string, unknown>[] = [];
  const marks: Status["marks"] = [{ chat: "q1", host: "lab", notify: false }, { chat: "l1", notify: false }];
  const backend = { action: async () => answers.shift(), status: async () => ({ status: statusOf(NOW, [], marks) }) } as unknown as Backend;
  const notifier = { handle() {}, isLeader: () => true } as unknown as Notifier;
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, [], marks);
  const onLab = (id: string, chat: string): QueuedTask => ({ ...queued(id), host: "lab", chat, name: chat });
  const said = () => fake.recorded.messages.map((m) => [m.level, m.text.endsWith(" · lab")]);
  try {
    answers.push({ ok: true, message: "It went on in the background" });
    await dash.startQueued(onLab("t1", "q1"));
    await settle();
    assert.deepEqual(said(), [], "lab's quiet chat: nothing said");
    answers.push({ ok: false, message: "lab couldn't be reached" });
    await dash.startQueued(onLab("t2", "q1"));
    answers.push({ ok: true, message: "It went on in the background" });
    await dash.startQueued(onLab("t3", "l1"));
    await settle();
    assert.deepEqual(said(), [["error", false], ["info", true]], "its error said; lab's l1 (this computer's l1 is quiet): said");
  } finally {
    dash.dispose();
  }
});

// Your phone (phone.ts), told as the poll's changes come (react): while you're away (in the app, the screen locked for
// Away minutes), by the app's session that notifies, never in the demo; with no session bus, as here, through jump.py
// --phone (noted here: no Python, no kdeconnect-cli), the text on its stdin. Its words, its rules and the bus: phone.test.ts
const phoneWorld = (opts: { client?: "app" | "vscode"; notifier?: (fake: FakeHost, backend: Backend) => Notifier } = {}) => {
  const fake = new FakeHost({ client: opts.client ?? "app" });
  fake.values.set("phoneWhileAway", true);
  fake.values.set("phoneFinished", true);
  fake.values.set("phoneDevice", "abc");
  fake.environment.variables.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent/bus";
  const pings: string[][] = [];
  const statuses: Status[] = [];
  const backend = {
    status: async () => ({ status: statuses.shift() }),
    action: async (script: string, args: string[], _ms: number, texts?: Record<string, string>) => {
      if (script === "jump.py" && texts?.["--phone"]) pings.push([texts["--phone"], ...args]);
      return { ok: true, message: "Sent to Pixel" };
    },
    sound: () => undefined,
  } as unknown as Backend;
  const notifier = opts.notifier?.(fake, backend) ?? ({ handle() {}, isLeader: () => true } as unknown as Notifier);
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  const away = () => (dash as unknown as { away: { tracker: { leave(now: number): void } } }).away.tracker.leave(Date.now() - 10 * MIN);
  const poll = async (n: number, state: Session["state"]) => {
    statuses.push(statusOf(NOW + n * 1000, [{ ...rowOf("fix-parser", state, NOW + n * 1000), detail: "", cwdShort: "~/src/parser" }]));
    await dash.refresh();
    await settle();
  };
  return { dash, pings, poll, away, fake, notifier };
};

test("one ping per chat that begins to wait; within the minute's quiet, none again", async () => {
  const { dash, pings, poll, away } = phoneWorld();
  try {
    await poll(0, "working");
    await poll(1, "waiting");
    assert.deepEqual(pings, [], "the screen isn't locked (long enough)");
    await poll(2, "working");
    away();
    await poll(70, "waiting");
    await poll(71, "working");
    await poll(72, "waiting");
    await poll(73, "working");
    await poll(140, "waiting");
    const ping = ["Claude: fix-parser needs you · ~/src/parser", "--device", "abc"];
    assert.deepEqual(pings, [ping, ping], "at 70 s and 140 s: not at 72 s, within the minute");
  } finally {
    dash.dispose();
  }
});

// (the guards below: nothing pinged the phone before it came either)
test("VS Code's session never pings the phone", async () => {
  const { dash, pings, poll, away } = phoneWorld({ client: "vscode" });
  try {
    away();
    await poll(0, "working");
    await poll(100, "waiting");
    await poll(200, "idle");
    assert.deepEqual(pings, []);
  } finally {
    dash.dispose();
  }
});

// (the lead, shared with VS Code's windows, says whose toasts show: a VS Code window keeps it, focused as the screen
// locked, till it says it isn't. The phone isn't the lead's: only the app's session sends, and the app runs once)
test("the app pings while a VS Code window leads, focused", async () => {
  const leadFile = path.join(home, ".cache", "talpy-den", "vscode-notify.json");
  fs.mkdirSync(path.dirname(leadFile), { recursive: true });
  fs.writeFileSync(leadFile, JSON.stringify({ pid: process.ppid, session: "a VS Code window", at: Date.now(), client: "vscode", focused: true }));
  const { dash, pings, poll, away, notifier } = phoneWorld({ notifier: (fake, backend) => new Notifier(fake, backend, () => undefined) });
  try {
    assert.equal(notifier.isLeader(), false, "VS Code's window leads");
    away();
    await poll(0, "working");
    await poll(100, "waiting");
    assert.deepEqual(pings, [["Claude: fix-parser needs you · ~/src/parser", "--device", "abc"]], "once");
  } finally {
    dash.dispose();
    notifier.dispose();
    fs.rmSync(leadFile, { force: true });
  }
});

// Phone finished: a turn that ended after Notify done min seconds (30 by default) or more, while away; a shorter one,
// or with Phone finished off, nothing
test("a turn that ends after Notify done min seconds pings, with Phone finished", async () => {
  const turn = async (took: number, finished = true) => {
    const { dash, pings, poll, away, fake } = phoneWorld();
    fake.values.set("phoneFinished", finished);
    try {
      away();
      await poll(0, "working");
      await poll(took, "idle");
      return pings;
    } finally {
      dash.dispose();
    }
  };
  assert.deepEqual(await turn(40), [["Claude: fix-parser finished · took 1m", "--device", "abc"]]);
  assert.deepEqual(await turn(30), [["Claude: fix-parser finished · took 1m", "--device", "abc"]], "30 s: Notify done min seconds");
  assert.deepEqual(await turn(29), [], "shorter");
  assert.deepEqual(await turn(40, false), [], "Phone finished off");
});

test("the demo pings nothing", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  const { dash, pings, away } = phoneWorld();
  const ended: string[] = [];
  const heard = dash.onPetEvent((e) => void (e.kind === "done" && ended.push(e.text)));
  try {
    away();
    dash.toggleDemo();
    for (let i = 0; i < 40; i++) {
      mock.timers.tick(demoStepMs(process.env));
      await dash.refresh();
    }
    await settle();
    assert.ok(ended.length > 0, "its chats finished turns (Phone finished is on)");
    assert.deepEqual(pings, []);
  } finally {
    heard.dispose();
    dash.dispose();
    mock.timers.reset();
  }
});

// The app's waiting notification (its host's notice) is withdrawn once its chat no longer waits: the dashboard settles
// at each poll with every source's rows that wait, by key as their notices are (petKeyOf), a host's too
test("a waiting notification is withdrawn once its chat stops waiting, at the poll that sees it", async () => {
  const fake = new FakeHost({ client: "app", notices: true });
  fake.answer.notice = () => new Promise(() => undefined); // (open, unanswered)
  const statuses: Status[] = [];
  const backend = {
    status: async () => ({ status: statuses.shift() }), action: async () => ({ ok: true, message: "" }), sound: () => undefined,
    codeDir: path.join(home, "no-core", "code"),
  } as unknown as Backend;
  const notifier = new Notifier(fake, backend, () => undefined);
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  const poll = async (n: number, ...states: [string, Session["state"]][]) => {
    statuses.push(statusOf(NOW + n * 1000, states.map(([id, state]) => rowOf(id, state, NOW + n * 1000))));
    await dash.refresh();
    await settle();
  };
  try {
    await poll(0, ["fix-parser", "working"], ["fix-docs", "working"]);
    await poll(1, ["fix-parser", "waiting"], ["fix-docs", "waiting"]);
    assert.deepEqual(fake.notices.map((n) => [n.key, n.kind]), [[petKeyOf(rowOf("fix-parser", "waiting", NOW)), "waiting"], [petKeyOf(rowOf("fix-docs", "waiting", NOW)), "waiting"]]);
    await poll(2, ["fix-parser", "waiting"], ["fix-docs", "waiting"]);
    assert.deepEqual(fake.withdrawn, [], "they still wait");
    await poll(3, ["fix-parser", "working"], ["fix-docs", "waiting"]);
    assert.deepEqual(fake.withdrawn, [fake.notices[0].key], "answered: withdrawn");
    await poll(4, ["fix-docs", "waiting"]);
    await poll(5);
    assert.deepEqual(fake.withdrawn, [fake.notices[0].key, fake.notices[1].key], "gone from the list: withdrawn too, once each");
  } finally {
    dash.dispose();
    notifier.dispose();
  }
});

// A chat you put aside (Snooze, Mark as Done) leaves the notifications, as its hold says: its waiting notification is
// withdrawn at the poll that sees the hold, though the chat itself still waits
test("a hold put on a waiting chat withdraws its notice at the next poll", async () => {
  const fake = new FakeHost({ client: "app", notices: true });
  fake.answer.notice = () => new Promise(() => undefined); // (open, unanswered)
  const statuses: Status[] = [];
  const backend = {
    status: async () => ({ status: statuses.shift() }), action: async () => ({ ok: true, message: "" }), sound: () => undefined,
    codeDir: path.join(home, "no-core", "code"),
  } as unknown as Backend;
  const notifier = new Notifier(fake, backend, () => undefined);
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  const poll = async (n: number, marks: Status["marks"], ...states: [string, Session["state"]][]) => {
    statuses.push(statusOf(NOW + n * 1000, states.map(([id, state]) => rowOf(id, state, NOW + n * 1000)), marks));
    await dash.refresh();
    await settle();
  };
  try {
    await poll(0, [], ["fix-parser", "working"], ["fix-docs", "working"]);
    await poll(1, [], ["fix-parser", "waiting"], ["fix-docs", "waiting"]);
    assert.equal(fake.notices.length, 2);
    // (snoozed till it changes: what it had said then, as its menu's Snooze keeps it)
    const hold = { kind: "snooze" as const, at: NOW + 1500, until: null, said: holdSaid(rowOf("fix-parser", "waiting", NOW)), ask: null };
    await poll(2, [{ chat: "fix-parser", hold }], ["fix-parser", "waiting"], ["fix-docs", "waiting"]);
    assert.deepEqual(fake.withdrawn, [fake.notices[0].key], "put aside: withdrawn; the other still waits");
    await poll(3, [{ chat: "fix-parser", hold }, { chat: "fix-docs", hold: { ...hold, kind: "done", said: holdSaid(rowOf("fix-docs", "waiting", NOW)) } }],
      ["fix-parser", "waiting"], ["fix-docs", "waiting"]);
    assert.deepEqual(fake.withdrawn, [fake.notices[0].key, fake.notices[1].key], "marked done: withdrawn too, once each");
  } finally {
    dash.dispose();
    notifier.dispose();
  }
});

// ---------------------------------------------------------------- other coding agents' chats

const GEMINI: AcpAgentId = "acp:gemini";

// The agents' host as the dashboard reads it (agents/acp/host.ts AcpHost): its chats, its events, an ask's answer and
// an agent's own list of its chats, what was asked of it noted
class StubAgents {
  private readonly emitter = new Emitter<HostEvent>();
  readonly events = this.emitter.event;
  list: AcpChatView[] = [];
  answered: [string, string | null, Answers | undefined][] = [];
  listed: string[] = [];
  running = new Set<string>(); // ("<machine>|<agent>": its process there runs)
  hid: [string, readonly string[]][] = []; // (the chats you hid, as the dashboard tells them)
  history: Record<string, boolean> = {}; // (a machine -> whether its agents give an earlier chat's messages, once known)
  givesHistory(machine: Machine): boolean | undefined {
    return this.history[machineKey(machine)];
  }
  chats(): AcpChatView[] {
    return this.list;
  }
  runs(machine: Machine, agent: AcpAgentId): boolean {
    return this.running.has(`${machineKey(machine)}|${agent}`);
  }
  lastLaunch(): undefined {
    return undefined;
  }
  hide(machine: string, keys: readonly string[]): void {
    this.hid.push([machine, keys]);
  }
  chat(key: string): AcpChatView | undefined {
    return this.list.find((c) => c.key === key);
  }
  answer(askId: string, optionId: string | null, answers?: Answers): { ok: boolean; message: string } {
    this.answered.push([askId, optionId, answers]);
    return { ok: true, message: "" };
  }
  async listSessions(machine: Machine, agent: AcpAgentId): Promise<{ sessionId: string; cwd: string; title: string | null; updatedAt: number | null }[]> {
    this.listed.push(`${machineKey(machine)}|${agent}`);
    return [{ sessionId: "old-1", cwd: "/work/api", title: "An older chat", updatedAt: NOW - HOUR }];
  }
  fire(e: HostEvent): void {
    this.emitter.fire(e);
  }
}

const agentChat = (sessionId: string, state: AcpChatView["state"]["state"], machine: Machine = HERE): AcpChatView => {
  const st = newChatState(sessionId, "/work/api", NOW - MIN);
  st.state = state;
  return { key: chatKeyOf(machine, GEMINI, sessionId), machine, agent: GEMINI, chatId: chatIdOf(sessionId), state: st, asks: [], queued: [], handedBack: 0, process: "running", offers: null };
};

const agentAsk = (chatKey: string): AcpAsk => ({
  id: "ask-1", chatKey, toolCallId: "call-1", title: "Run npm test", kind: "execute", diff: [], command: "npm test", at: NOW,
  options: [
    { id: "always", label: "Always Allow", kind: "allow_always" },
    { id: "never", label: "Never", kind: "reject_always" },
    { id: "once", label: "Allow", kind: "allow_once" },
    { id: "no", label: "Reject", kind: "reject_once" },
  ],
});

test("an agent's chats show as its own group after Claude's, on this computer and on a host; the answers kept stay as they were", () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab"]);
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; hosts: Map<string, HostState> };
  priv.status = statusOf(NOW, [rowOf("claude-1", "idle", NOW)]);
  priv.hosts.set("lab", lab(statusOf(NOW, [rowOf("claude-2", "idle", NOW)])));
  const agents = new StubAgents();
  agents.list = [agentChat("g1", "idle"), agentChat("l1", "working", machineOf("lab"))];
  agents.history = { "": true, lab: false };
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    const state = dash.state();
    assert.deepEqual(state.status!.groups.map((g) => [g.agent, g.sessions.map((s) => s.chatId)]), [["claude-code", ["claude-1"]], [GEMINI, ["g1"]]]);
    assert.equal(state.status!.groups[1].name, "Gemini CLI");
    assert.deepEqual(state.hosts[0].result!.groups.map((g) => [g.agent, g.host, g.sessions.map((s) => s.chatId)]),
                     [["claude-code", undefined, ["claude-2"]], [GEMINI, "lab", ["l1"]]]);
    assert.deepEqual([priv.status.groups.length, priv.hosts.get("lab")!.result!.groups.length], [1, 1], "the checks' answers: as they came");
    // (an agent that said it gives no earlier chat's messages, on that machine: Continue With… reads it)
    assert.deepEqual([state.status!.groups[1].noHistory, state.hosts[0].result!.groups[1].noHistory], [undefined, true]);
    assert.deepEqual([priv.status.groups.length, priv.hosts.get("lab")!.result!.groups.length], [1, 1]);
  } finally {
    dash.dispose();
  }
});

// Hidden rows are counted on their own machine, so Show Hidden Chats Again is offered there, with This computer hidden
// and with the host's check failing too
test("an agent's chat you hid on a host counts among that host's hidden chats", () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab"]);
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; hosts: Map<string, HostState> };
  const since = NOW;
  priv.status = { ...statusOf(NOW, []), dismissed: 2, agentHidden: { "acp:gemini|l1@lab": since } } as Status;
  const agents = new StubAgents();
  agents.list = [agentChat("l1", "idle", machineOf("lab"))];
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    for (const answered of [{ ...statusOf(NOW, []), dismissed: 1 } as Status, null]) {
      priv.hosts.set("lab", lab(answered));
      const st = dash.state();
      assert.deepEqual([hiddenCount(st.status, "chats"), hiddenCount(st.hosts[0].result, "chats")], [2, answered ? 2 : 1]);
    }
    assert.deepEqual(agents.hid.at(-1), ["lab", [agents.list[0].key]], "its agents' host is told");
  } finally {
    dash.dispose();
  }
});

// Two chats changing the same files: an agent's with one of Claude's, and with another agent's, on each machine by its
// own; both rows say it, and a notification names both once they start to. What Claude's chats changed is asked of a
// machine's checks only while an agent's chat there has changed some, and never kept in the answer the pages get
test("an agent's chat and one of Claude's changing the same files: both rows say so, on this computer and on a host", async () => {
  const { fake, editor } = setup();
  const notifier = new Notifier(fake, { sound: () => undefined, codeDir: path.join(home, "no-core", "code") } as unknown as Backend, () => undefined);
  fake.values.set("sshHosts", ["lab"]);
  const asked: [string, boolean][] = [];
  const claude = (id: string) => ({ ...statusOf(Date.now(), [{ ...rowOf(id, "working", NOW), cwd: "/work/api" }]), changed: { [id]: ["/work/api/src/x.ts", "/work/api/y.ts"] } });
  const backend = {
    status: async (args: string[]) => (asked.push(["", args.includes("--changed-files")]), { status: claude("claude-1") }),
    hostStatus: async (host: string, args: string[]) => (asked.push([host, args.includes("--changed-files")]), { ok: true, result: claude("claude-2") }),
  } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const priv = dash as unknown as { status: Status; hosts: Map<string, HostState> };
  priv.hosts.set("lab", lab(null));
  const agents = new StubAgents();
  const step = (c: AcpChatView, id: string, path: string, kind = "edit"): AcpChatView => {
    c.state.tools.set(id, { id, title: "Edit", kind, status: "completed", output: "", diffs: [], locations: [{ path }], chars: 0 });
    return c;
  };
  agents.list = [agentChat("g1", "working"), step(agentChat("g2", "idle"), "t0", "/work/api/src/x.ts", "read"), agentChat("l1", "working", machineOf("lab"))];
  const said = () => {
    const st = dash.state();
    const rows = [...st.status!.groups, ...st.hosts[0].result!.groups].flatMap((g) => g.sessions);
    return Object.fromEntries(rows.map((s) => [s.chatId, (s.overlaps ?? []).map((o) => [o.chatId, o.count, o.files])]));
  };
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    await dash.refresh();
    await dash.pollHost("lab");
    assert.deepEqual(asked, [["", false], ["lab", false]], "no agent's chat changed a file: not asked for");
    assert.deepEqual(said(), { "claude-1": [], g1: [], g2: [], "claude-2": [], l1: [] }, "(a file only read: not changed)");
    step(agents.list[0], "t1", "/work/api/src/x.ts");
    step(agents.list[2], "t1", "y.ts"); // (a path in its folder: whole)
    agents.fire({ type: "changed", chatKey: agents.list[0].key });
    (dash as unknown as { acpUpdate(): void }).acpUpdate();
    asked.length = 0;
    await dash.refresh();
    await dash.pollHost("lab");
    assert.deepEqual(asked, [["", true], ["lab", true]]);
    const x = ["src/x.ts"], y = ["y.ts"];
    assert.deepEqual(said(), { "claude-1": [["g1", 1, x]], g1: [["claude-1", 1, x]], g2: [], "claude-2": [["l1", 1, y]], l1: [["claude-2", 1, y]] });
    assert.deepEqual([priv.status.changed, priv.status.groups[0].sessions[0].overlaps, priv.hosts.get("lab")!.result!.changed], [undefined, [], undefined], "the checks' answers: without them");
    const told = () => fake.recorded.messages.map((m) => m.text).filter((m) => m.includes("change the same files"));
    assert.equal(told().length, 2, JSON.stringify(fake.recorded.messages));
    // another agent's chat too; one whose agent has ended isn't at it any more
    step(agents.list[1], "t2", "/work/api/src/x.ts");
    (dash as unknown as { acpUpdate(): void }).acpUpdate();
    assert.deepEqual([said().g1, said().g2], [[["g2", 1, x], ["claude-1", 1, x]], [["g1", 1, x], ["claude-1", 1, x]]]);
    agents.list = [{ ...agents.list[0], process: "gone" }, agents.list[1], agents.list[2]];
    (dash as unknown as { acpUpdate(): void }).acpUpdate();
    assert.deepEqual([said().g1, said()["claude-1"]], [[], [["g2", 1, x]]]);
  } finally {
    dash.dispose();
  }
});

// A host whose check failed (what it said before kept, dimmed) or never answered: its agents' chats are the core's own,
// so they show all the same and count (the badge, the tray, what needs you). One nothing gets to now (its check got no
// connection; a container stopped or gone): each of its agents' chats that isn't running there says so, as its group
// does; unless one of them runs there (its own connection works): then, as one whose check failed otherwise (python3
// missing there), nothing said
test("a host that isn't answering: its agents' chats show and count all the same, those not running there and their group saying so", () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab", "build-server", "web", "box", "docker:api", "docker:db"]);
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; hosts: Map<string, HostState> };
  priv.status = statusOf(NOW, [rowOf("claude-1", "idle", NOW)]);
  const failed = (name: string, error: string, more: Partial<HostState> = {}): HostState => ({ ...lab(null), name, ok: false, error, updatedAt: 0, ...more });
  priv.hosts.set("lab", { ...lab(statusOf(NOW, [rowOf("claude-2", "idle", NOW)])), ok: false, error: "Can't reach lab: Connection timed out", unreachable: true });
  priv.hosts.set("build-server", failed("build-server", "Can't reach build-server: Connection timed out", { unreachable: true }));
  priv.hosts.set("web", { ...lab(null), name: "web", loading: true, ok: false, updatedAt: 0 });
  priv.hosts.set("box", failed("box", "python3 isn't installed on box; Talpy Den needs it there."));
  priv.hosts.set("docker:api", failed("docker:api", "There's no container api anymore.", { gone: true }));
  priv.hosts.set("docker:db", failed("docker:db", "db is stopped.", { stopped: true }));
  const agents = new StubAgents();
  const notRunning = (c: AcpChatView): AcpChatView => ({ ...c, process: "gone" });
  const idleOn = (id: string, on: string) => notRunning(agentChat(id, "idle", machineOf(on)));
  agents.list = [idleOn("b1", "build-server"), idleOn("w1", "web"), idleOn("x1", "box"), idleOn("a1", "docker:api"), idleOn("d1", "docker:db"),
                 idleOn("l1", "lab"), agentChat("l2", "working", machineOf("lab"))];
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    const state = dash.state();
    const said = (name: string) => state.hosts.find((h) => h.name === name)!.result!.groups.filter((g) => g.agent === GEMINI)
      .map((g) => [g.note, g.sessions.map((s) => [s.chatId, s.detail])]);
    // never answered, no connection: its agents' chats alone, said so
    const never = state.hosts.find((h) => h.name === "build-server")!.result!;
    assert.equal(never.agentsOnly, true);
    assert.deepEqual(said("build-server"), [["build-server isn't answering.", [["b1", "build-server isn't answering."]]]]);
    // a container stopped, or gone
    assert.deepEqual(said("docker:db"), [["db is stopped.", [["d1", "db is stopped."]]]]);
    assert.deepEqual(said("docker:api"), [["There's no container api anymore.", [["a1", "There's no container api anymore."]]]]);
    // no connection for its check, but an agent's chat there runs: nothing said; nor of a check that failed otherwise
    const [claude, gemini] = state.hosts.find((h) => h.name === "lab")!.result!.groups;
    assert.deepEqual([claude.note, gemini.note], [undefined, undefined]);
    assert.ok(gemini.sessions.every((s) => !/answering/.test(s.detail ?? "")));
    assert.ok(said("box").every(([note, rows]) => note === undefined && (rows as [string, string][]).every(([, d]) => !/answering/.test(d ?? ""))));
    // still connecting the first time: shown, nothing said yet
    assert.ok(said("web").every(([note]) => note === undefined));
    // counted: the agents' chats of every host, Claude's of one that answered (lab's are from before)
    assert.deepEqual(allGroups(state.status, state.hosts).flatMap((g) => g.sessions.map((s) => s.chatId)).sort(), ["a1", "b1", "claude-1", "d1", "l1", "l2", "w1", "x1"]);
    assert.equal(priv.hosts.get("build-server")!.result, null, "the checks' answers: as they came");
  } finally {
    dash.dispose();
  }
});

// The hero's headline waits for a check's answer: this computer's, or a host's Claude's; a host's other agents' chats
// alone (its check still out, or failed) aren't one, as this computer's alone aren't
test("the headline: a host's other agents' chats alone aren't a check's answer", () => {
  const agentsThere: Group = { ...statusOf(NOW, [rowOf("g1", "idle", NOW)]).groups[0], agent: GEMINI };
  const failing: HostState = { ...lab({ ...statusOf(NOW, []), groups: [agentsThere], agentsOnly: true }), ok: false, error: "Can't reach lab: Connection timed out" };
  const groups = allGroups(null, [failing]);
  assert.deepEqual(groups.map((g) => [g.host, g.agent]), [["lab", GEMINI]]);
  assert.equal(hostAnswered(groups), false);
  assert.equal(checkAnswered(null, groups), false);
  assert.equal(headlineText({ status: null, errorText: "" }, countStates(groups), hostAnswered(groups)), "Looking for your chats…");
  const answered = allGroups(null, [lab(statusOf(NOW, [rowOf("claude-2", "idle", NOW)]))]);
  assert.equal(checkAnswered(null, answered), true);
  assert.equal(headlineText({ status: null, errorText: "" }, countStates(answered), hostAnswered(answered)), "Your turn in 1 chat");
});

test("an agent's chat that begins to wait: it needs you, once; one notification with the agent's choices, answered through its host", async () => {
  const fake = new FakeHost();
  const backend = { sound: () => undefined, codeDir: path.join(home, "no-core", "code") } as unknown as Backend;
  const notifier = new Notifier(fake, backend, () => undefined);
  notifier.clicks.settleMs = 0;
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const agents = new StubAgents();
  const peek = () => agents as unknown as AcpHost;
  notifier.agents = peek;
  fake.answer.message = () => "Allow Once";
  try {
    dash.useAgents(peek);
    const chat = agentChat("g1", "working");
    agents.list = [chat];
    agents.fire({ type: "changed", chatKey: chat.key });
    await settle();
    assert.deepEqual([dash.needingYou().length, dash.unseenWaitingCount()], [0, 0]);
    chat.state.state = "waiting";
    chat.asks = [agentAsk(chat.key)];
    agents.fire({ type: "ask", ask: chat.asks[0] });
    await settle();
    assert.deepEqual([dash.needingYou().length, dash.unseenWaitingCount()], [1, 1]);
    const told = fake.recorded.messages.filter((m) => m.level === "warning");
    assert.equal(told.length, 1);
    assert.equal(told[0].text, "api asks for a permission — npm test · /work/api");
    assert.deepEqual(told[0].actions, ["Always Allow", "Always Deny…", "Allow Once", "Deny…", "Open"], "its choices as its row has them: its order, one wording, a No asks for a note");
    assert.deepEqual(agents.answered, [["ask-1", "once", undefined]], "Allow: the agent's option, through its host");
    agents.fire({ type: "changed", chatKey: chat.key });
    await settle();
    assert.equal(fake.recorded.messages.filter((m) => m.level === "warning").length, 1, "the same ask: told once");

    // (a No: your note asked for first; the box closed, nothing answered)
    const asked: string[] = [];
    fake.answer.message = () => "Deny…";
    fake.answer.input = (o) => (asked.push(`${o?.title} | ${o?.prompt}`), asked.length === 1 ? undefined : "Use make");
    for (const id of ["ask-2", "ask-3"]) {
      chat.asks = [{ ...agentAsk(chat.key), id }];
      agents.fire({ type: "ask", ask: chat.asks[0] });
      await settle();
    }
    assert.deepEqual(asked, ["Deny api | What should Gemini CLI do instead? (optional)", "Deny api | What should Gemini CLI do instead? (optional)"]);
    assert.deepEqual(agents.answered.slice(1), [["ask-3", "no", undefined]], "the first box closed: not answered");
  } finally {
    dash.dispose();
    notifier.dispose();
  }
});

test("no agent used, none added, no record of a chat: no group of theirs, a featured one's neither; a record or an agent you added: its group", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const file = recordsPath(process.env);
  try {
    dash.useAgents(() => undefined);
    assert.deepEqual(dash.state().status!.groups.map((g) => g.agent), ["claude-code"], "none added");
    fake.set("agents", { goose: false });
    assert.deepEqual(dash.state().status!.groups.map((g) => g.agent), ["claude-code"], "one removed: still none");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([{ machine: "", agent: GEMINI, sessionId: "s 1", chatId: chatIdOf("s 1"), cwd: "/work/api", title: "Fix it", startedAt: NOW - HOUR, lastAt: NOW - MIN }]));
    // (an agent you added: this computer's; the rows made again. One removed, one the registry hasn't: none)
    fake.set("agents", { cline: true, opencode: false, "no-such-agent": true });
    const groups = dash.state().status!.groups;
    assert.deepEqual(groups.map((g) => g.agent), ["claude-code", GEMINI, "acp:cline"]);
    assert.deepEqual(groups[1].recent.map((r) => [r.name, r.sessionId]), [["Fix it", chatIdOf("s 1")]], "a record's chat");
    assert.deepEqual([groups[2].name, groups[2].sessions, groups[2].recent], ["Cline", [], []], "an agent added: its group, empty");
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

test("GitHub Copilot's plan usage on this computer and on a host that answers, each asked there once; Refresh asks again", async () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab", "box"]);
  const asked: [string, string | undefined][] = [];
  const backend = {
    status: async () => ({ status: statusOf(NOW, []) }), fetchUsage: async () => [],
    agentLimits: async (agent: string, host?: string) => (asked.push([agent, host]), {
      ok: true, login: host ? "hubot" : "octocat", limits: { updatedAt: Date.now(), windows: [
        { key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: host ? 60 : 35, used: 1, total: 2, resetsAt: Date.now() + HOUR, reset: false }] } }),
  } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const priv = dash as unknown as { status: Status; hosts: Map<string, HostState> };
  priv.status = statusOf(NOW, []);
  priv.hosts.set("lab", lab(statusOf(NOW, [])));
  priv.hosts.set("box", { ...lab(null as never), name: "box", ok: false });
  const agents = new StubAgents();
  const copilot = (id: string, m?: string) => ({ ...agentChat(id, "idle", m ? machineOf(m) : undefined), agent: "acp:github-copilot-cli" as const });
  agents.list = [copilot("c1"), copilot("c2", "lab"), copilot("c3", "box")];
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    await new Promise((r) => setImmediate(r));
    const of = (gs: Group[]) => gs.filter((g) => g.agent === "acp:github-copilot-cli").map((g) => [g.limitsLogin, g.limits?.windows[0].pct]);
    assert.deepEqual(asked, [["github-copilot-cli", undefined], ["github-copilot-cli", "lab"]], "not the one that doesn't answer");
    assert.deepEqual([of(dash.state().status!.groups), of(dash.state().hosts[0].result!.groups)], [[["octocat", 35]], [["hubot", 60]]]);
    await dash.refresh();
    assert.equal(asked.length, 2, "a check asks no more");
  } finally {
    dash.dispose();
  }
});

// The agents' code refused as the dashboard first loads it (its file of another build: Talpy Den updated as this core
// ran): a window's session and its refresh go on with Claude Code's groups alone, said once in the log
test("the agents' code refused as the dashboard first loads it: the window's session and refresh go on, with no agent rows", async () => {
  const { fake, editor, notifier } = setup();
  const backend = { status: async () => ({ status: structuredClone(demoState(NOW).status!) }) } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  let loads = 0;
  dash.rowsCode = () => {
    loads++;
    throw Object.assign(new Error("talpy-den-core-agents.js is of another build"), { code: OTHER_BUILD });
  };
  try {
    fake.set("agents", { cline: true });
    dash.useAgents(() => undefined);
    await dash.refresh();
    await dash.refresh();
    const groups = dash.state().status!.groups;
    assert.ok(groups.length > 0);
    assert.deepEqual([...new Set(groups.map((g) => g.agent))], ["claude-code"]);
    assert.equal(loads, 1, "tried once");
    assert.deepEqual(fake.recorded.logs.filter((m) => m.includes("coding agents")),
      ["warn The other coding agents' code couldn't be loaded: talpy-den-core-agents.js is of another build"]);
  } finally {
    dash.dispose();
  }
});

// A chat with one of your model servers, recorded: its group named after the server as your settings name it, from the
// first look (a core started anew has seen no New Chat yet)
test("a recorded chat with a model server's agent: its group named after the server, from the settings", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const file = recordsPath(process.env);
  const url = "https://models.example.org/v1";
  const agent = `acp:server-${createHash("sha256").update(url).digest("hex")}`;
  try {
    dash.useAgents(() => undefined);
    fake.set("modelServers", [{ name: "Lab models", url }]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([{ machine: "", agent, sessionId: "s1", chatId: "s1", cwd: "/work/api", title: "Fix it", startedAt: NOW - HOUR, lastAt: NOW - MIN }]));
    fake.set("agents", {});
    const group = dash.state().status!.groups.find((g) => g.agent === agent);
    assert.equal(group?.name, "Lab models (OpenCode)");
    // (another window sharing the core, that names the server otherwise: each window's rows its own names, whichever
    // drew last; the core's own (a chat's window, a notification) not changed by a window drawing)
    const core = agentInfo(agent as AcpAgentId).name;
    const two = setup();
    const other = new Dashboard(two.fake, two.editor, {} as Backend, two.notifier);
    (other as unknown as { status: Status }).status = statusOf(NOW, []);
    try {
      other.useAgents(() => undefined);
      two.fake.set("modelServers", [{ name: "GPU box", url }]);
      two.fake.set("agents", {});
      const named = (d: Dashboard) => {
        const g = d.state().status!.groups.find((x) => x.agent === agent)!;
        return [g.name, g.agentName, g.title, ...g.recent.map((r) => r.profile)];
      };
      assert.deepEqual(named(other), ["GPU box (OpenCode)", "GPU box (OpenCode)", "GPU box (OpenCode)", "GPU box (OpenCode)"]);
      assert.deepEqual(named(dash), ["Lab models (OpenCode)", "Lab models (OpenCode)", "Lab models (OpenCode)", "Lab models (OpenCode)"]);
      assert.equal(named(other)[0], "GPU box (OpenCode)");
      assert.equal(agentInfo(agent as AcpAgentId).name, core);
      // (a server renamed in a window: the core's name too, at that window's next look, for a chat's window and its
      // notifications; another window that names it otherwise doesn't change it back)
      fake.set("modelServers", [{ name: "Lab models 2", url }]);
      assert.equal(named(dash)[0], "Lab models 2 (OpenCode)");
      assert.equal(agentInfo(agent as AcpAgentId).name, "Lab models 2 (OpenCode)");
      assert.equal(named(other)[0], "GPU box (OpenCode)");
      assert.equal(agentInfo(agent as AcpAgentId).name, "Lab models 2 (OpenCode)");
    } finally {
      other.dispose();
    }
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

test("a session with no agents (the app's own, its core not there): none of theirs, whatever is recorded or added", () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const file = recordsPath(process.env);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([{ machine: "", agent: GEMINI, sessionId: "s1", chatId: "s1", cwd: "/work/api", title: null, startedAt: NOW - HOUR, lastAt: NOW - MIN }]));
    fake.set("agents", { gemini: true });
    assert.deepEqual(dash.state().status!.groups.map((g) => g.agent), ["claude-code"]);
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

test("an agent's own list of its chats: asked through its host only once one was made, kept a minute", async () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const agents = new StubAgents();
  let made = false;
  const launch = { kind: "binary", argv: ["gemini", "--acp"], env: {}, needsYes: false, shown: "gemini --acp" } as unknown as Launch;
  agents.running.add("|acp:gemini");
  try {
    dash.useAgents(() => (made ? (agents as unknown as AcpHost) : undefined));
    await dash.listAgentChats("", GEMINI, { launch });
    assert.deepEqual(agents.listed, [], "no host: nothing started for it");
    made = true;
    await dash.listAgentChats("", GEMINI, { launch });
    await dash.listAgentChats("", GEMINI, { launch });
    assert.deepEqual(agents.listed, ["|acp:gemini"]);
    const gemini = dash.state().status!.groups.find((g) => g.agent === GEMINI);
    assert.deepEqual(gemini?.recent.map((r) => r.name), ["An older chat"]);
  } finally {
    dash.dispose();
  }
});

// An agent's own list starts its process there: only of an agent you started on that machine before (a record of a chat
// with it there), or whose process there runs; never one you never used there. Opening its Recent chats (make) makes the
// agents' host for it, only then
test("an agent's own list: asked only where you used the agent before (a record there, its process running), never else", async () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab"]);
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const agents = new StubAgents();
  const launch = {} as Launch;
  const file = recordsPath(process.env);
  let peeked = false, made = 0;
  const make = () => (made++, (peeked = true), agents as unknown as AcpHost);
  try {
    dash.useAgents(() => (peeked ? (agents as unknown as AcpHost) : undefined));
    // no host yet, nothing recorded: not even made for a look
    await dash.listAgentChats("", GEMINI, { launch, make });
    assert.deepEqual([agents.listed, made], [[], 0], "never used: nothing made, nothing started");
    // a record of a chat with it on lab, not here
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([{ machine: "lab", agent: GEMINI, sessionId: "s1", chatId: "s1", cwd: "/work/api", title: null, startedAt: NOW - HOUR, lastAt: NOW - MIN }]));
    await dash.listAgentChats("", GEMINI, { launch, make });
    await dash.listAgentChats("lab", "acp:codex-acp", { launch, make });
    assert.deepEqual([agents.listed, made], [[], 0], "used on another machine, or another agent there: not asked");
    // without make (no window looking): the host isn't made for it
    await dash.listAgentChats("lab", GEMINI, { launch });
    assert.deepEqual([agents.listed, made], [[], 0]);
    await dash.listAgentChats("lab", GEMINI, { launch, make });
    assert.deepEqual([agents.listed, made], [["lab|acp:gemini"], 1], "used there before: made and asked");
    // its process running here, no record here: asked
    agents.running.add("|acp:gemini");
    await dash.listAgentChats("", GEMINI, { launch });
    assert.deepEqual(agents.listed, ["lab|acp:gemini", "|acp:gemini"]);
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

// Asked with no window looking at its Recent chats (no make), with the agents' host made and a record of a chat with it
// here: only while its process runs here, as asking would start it otherwise; a look (make) asks
test("an agent's own list asked with no look: never starts its agent, whatever is recorded; a look does", async () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const agents = new StubAgents();
  const launch = {} as Launch;
  const file = recordsPath(process.env);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([{ machine: "", agent: GEMINI, sessionId: "s1", chatId: "s1", cwd: "/work/api", title: null, startedAt: NOW - HOUR, lastAt: NOW - MIN }]));
    dash.useAgents(() => agents as unknown as AcpHost);
    await dash.listAgentChats("", GEMINI, { launch });
    assert.deepEqual(agents.listed, [], "its process not running: not started for it");
    await dash.listAgentChats("", GEMINI, { launch, make: () => agents as unknown as AcpHost });
    assert.deepEqual(agents.listed, ["|acp:gemini"], "a look: asked");
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

// ---------------------------------------------------------------- the Projects tab's: other agents' chats in it

const projectRow = (p: string, chats: unknown[] = []) => ({ name: path.basename(p), path: p, short: p, gone: false, lastAt: chats.length ? NOW - 3 * HOUR : 0, accounts: chats.length ? ["Work"] : [],
  chatCount: chats.length, chats, plans: [], memories: [], recap: null });
const claudeChat = { key: "c1", sessionId: "c1", name: "Claude's", cwd: "/work/api", cwdShort: "/work/api", lastActive: NOW - 3 * HOUR, profile: "Work", profileDir: ".claude", shared: false, account: "Work" };
const keep = (records: { machine: string; sessionId: string; cwd: string; title: string; lastAt: number }[]) => {
  const file = recordsPath(process.env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(records.map((r) => ({ agent: GEMINI, chatId: r.sessionId, startedAt: NOW - 2 * HOUR, ...r }))));
  return file;
};

test("the Projects tab: another agent's chats in their folders' projects, no agent asked; a click finds them, VS Code's Claude tab doesn't", async () => {
  const { fake, editor, notifier } = setup();
  const asked: string[][] = [];
  const backend = { projects: async (_args: string[], folders: string[]) => {
    asked.push(folders);
    return { data: { ok: true, projects: [projectRow("/work/api", [claudeChat])], hidden: 0, hiddenPaths: [],
                     folders: { "/work/api/web": { path: "/work/api", name: "api", short: "/work/api", gone: false }, "/work/old": { path: "/work/old", name: "old", short: "/work/old", gone: true } } } };
  } } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const agents = new StubAgents();
  const file = keep([{ machine: "", sessionId: "g1", cwd: "/work/api/web", title: "Fix the page", lastAt: NOW - HOUR }, { machine: "", sessionId: "g2", cwd: "/work/old", title: "Gone", lastAt: NOW - 2 * HOUR },
                     { machine: "lab", sessionId: "g3", cwd: "/work/lab", title: "Lab's", lastAt: NOW }]);
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    const { data } = await dash.projects(); // (no status yet: nothing checked)
    assert.deepEqual(asked, [["/work/api/web", "/work/old"]], "this computer's folders, the newest first");
    assert.deepEqual(data!.projects.map((p) => [p.path, p.gone, p.accounts.length, p.chats.map((c) => c.name)]),
      [["/work/api", false, 2, ["Fix the page", "Claude's"]], ["/work/old", true, 1, ["Gone"]]]);
    assert.ok(!("folders" in data!), "what was asked of the folders isn't the page's");
    assert.deepEqual(agents.listed, [], "no agent asked for its list");
    const g1 = data!.projects[0].chats[0];
    assert.equal(dash.moreChat(undefined, g1.key)?.sessionId, g1.sessionId, "a click on it finds it");
    assert.equal(dash.moreChatById("", g1.sessionId), null);
    assert.ok(dash.moreChatById("", "c1"));
    // one more started meanwhile: there at the next read
    agents.list = [agentChat("g4", "working")];
    assert.equal((await dash.projects()).data!.projects[0].chats.length, 3);
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

test("New Chat's folders of the other agents' chats: each machine's own, this computer's without those that are gone", async () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const there = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-test-folder-"));
  const file = keep([{ machine: "", sessionId: "g1", cwd: there, title: "Here", lastAt: NOW }, { machine: "", sessionId: "g2", cwd: path.join(there, "gone"), title: "Gone", lastAt: NOW - HOUR },
                     { machine: "lab", sessionId: "g3", cwd: "/work/lab", title: "Lab's", lastAt: NOW }]);
  try {
    dash.useAgents(() => new StubAgents() as unknown as AcpHost);
    await dash.lookAtAgentFolders();
    assert.deepEqual([dash.agentFolders("").map((f) => [f.path, f.lastUsed]), dash.agentFolders("lab").map((f) => f.path)], [[[there, NOW]], ["/work/lab"]]);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(there, { recursive: true, force: true });
    dash.dispose();
  }
});

test("the Projects tab with no other agent ever used: none of theirs asked about, the projects as read", async () => {
  const { fake, editor, notifier } = setup();
  const asked: string[][] = [];
  const read = { ok: true, projects: [projectRow("/work/api", [claudeChat])], hidden: 0, hiddenPaths: [] };
  const dash = new Dashboard(fake, editor, { projects: async (_a: string[], folders: string[]) => (asked.push(folders), { data: read }) } as unknown as Backend, notifier);
  try {
    dash.useAgents(() => undefined);
    assert.deepEqual((await dash.projects()).data, read);
    assert.deepEqual(asked, [[]]);
  } finally {
    dash.dispose();
  }
});

test("a host's projects: its agents' chats under their own folders when it doesn't say more; out of reach it keeps what it had", async () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab"]);
  const answers: unknown[] = [{ data: { host: "lab", ok: true, error: "", projects: [], hidden: 0, hiddenPaths: ["/work/secret"] } }, { error: "timed out" }];
  const asked: unknown[] = [];
  const backend = { hostProjects: async (host: string, folders: string[]) => (asked.push([host, folders]), answers.shift()) } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const agents = new StubAgents();
  const file = keep([{ machine: "lab", sessionId: "g3", cwd: "/work/lab/sub", title: "Lab's", lastAt: NOW }, { machine: "lab", sessionId: "g5", cwd: "/work/secret", title: "Hidden", lastAt: NOW - HOUR }]);
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    const names = () => dash.hostProjectsRead().filter((h) => h.host === "lab").map((h) => [h.ok, h.projects.map((p) => [p.path, p.chats.map((c) => c.name)])]);
    await dash.readHostProjects("lab");
    assert.deepEqual(asked, [["lab", ["/work/lab/sub", "/work/secret"]]]);
    assert.deepEqual(names(), [[true, [["/work/lab/sub", ["Lab's"]]]]]);
    await dash.readHostProjects("lab");
    assert.deepEqual(names(), [[false, [["/work/lab/sub", ["Lab's"]]]]]);
    assert.deepEqual(agents.listed, []);
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

// A chat of an agent by Talpy Den's id of it (a kept tile's, the Recap's: route-safe, not always its session id): its
// record's session, else the one the agent listed; none for an id Talpy Den doesn't know
test("an agent's chat by its route-safe id: its record's session, else the one its agent listed; none else", async () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const agents = new StubAgents();
  agents.running.add("|acp:gemini");
  agents.listSessions = async () => [{ sessionId: "listed/2", cwd: "/work/web", title: "Listed", updatedAt: NOW - HOUR },
                                     { sessionId: "kept 1", cwd: "/work/api", title: "Kept", updatedAt: NOW - 1000 }];
  const file = recordsPath(process.env);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([{ machine: "", agent: GEMINI, sessionId: "kept 1", chatId: chatIdOf("kept 1"), cwd: "/work/api", title: "Kept", startedAt: NOW - HOUR, lastAt: NOW - MIN }]));
    dash.useAgents(() => agents as unknown as AcpHost);
    assert.notEqual(chatIdOf("kept 1"), "kept 1");
    assert.deepEqual(dash.agentChatOf("", GEMINI, chatIdOf("kept 1")), { sessionId: "kept 1", cwd: "/work/api", title: "Kept", lastAt: NOW - MIN });
    assert.equal(dash.agentChatOf("", GEMINI, chatIdOf("listed/2")), null, "not listed yet");
    await dash.listAgentChats("", GEMINI, { launch: {} as Launch });
    assert.deepEqual(dash.agentChatOf("", GEMINI, chatIdOf("listed/2")), { sessionId: "listed/2", cwd: "/work/web", title: "Listed", lastAt: NOW - HOUR });
    assert.equal(dash.agentChatOf("", GEMINI, chatIdOf("kept 1"))?.lastAt, NOW - 1000, "used in its agent's terminal since");
    assert.equal(dash.agentChatOf("lab", GEMINI, chatIdOf("kept 1")), null, "another machine's");
    assert.equal(dash.agentChatOf("", "acp:codex-acp", chatIdOf("kept 1")), null, "another agent's");
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

// An agent's chat opened again starts its agent as the chat started (its record's launch: your own command, though the
// agent is installed too), while that's there; one with none recorded, as New Chat would (your own command first)
test("an agent's chat opens again with the launch it started with; one with none, as New Chat would start it", async () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const file = recordsPath(process.env);
  const bin = path.join(home, "mine", "my-gemini");
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, "#!/bin/sh\n", { mode: 0o755 });
  const record = (sessionId: string, more: object) => ({ machine: "", agent: GEMINI, sessionId, chatId: chatIdOf(sessionId), cwd: "/work/api", title: null,
                                                         startedAt: NOW - HOUR, lastAt: NOW - MIN, ...more });
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([record("s1", { launch: { kind: "custom", argv: [bin, "--acp"], env: { TD_X: "1" } } }), record("s2", {})]));
    fake.values.set("agentCommands", { gemini: [bin, "--other"] });
    assert.deepEqual(await dash.agentLaunch("", GEMINI, "s1"), { kind: "custom", argv: [bin, "--acp"], env: { TD_X: "1" }, needsYes: false, shown: `env TD_X=1 ${bin} --acp` });
    assert.deepEqual((await dash.agentLaunch("", GEMINI, "s2"))?.argv, [bin, "--other"], "none recorded: your own command");
  } finally {
    fake.values.delete("agentCommands");
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

// "Show N More" on an agent's group: its recent chats past those the dashboard lists, from its records (and what the
// agent listed), never Claude's check
test("more recent chats of an agent's group: from Talpy Den's records, no check run", async () => {
  const { fake, editor, notifier } = setup();
  const backend = { status: async () => assert.fail("no check") } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const file = recordsPath(process.env);
  const record = (n: number) => ({ machine: "", agent: GEMINI, sessionId: `s${n}`, chatId: `s${n}`, cwd: "/work/api", title: `Chat ${n}`, startedAt: NOW - HOUR, lastAt: NOW - n * MIN });
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([1, 2, 3, 4, 5].map(record)));
    dash.useAgents(() => undefined);
    const more = await dash.recentMore("acp:gemini@", undefined, 4);
    assert.deepEqual([more?.asked, more?.recent.map((r) => r.name)], [4, ["Chat 1", "Chat 2", "Chat 3", "Chat 4"]]);
    assert.equal(await dash.recentMore("acp:codex-acp@", undefined, 4), null, "a group that isn't there");
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

// Find a Chat's part of it: by every word, in a chat's name or folder, from the same records
test("Find a Chat among an agent's chats: by name or folder, a machine's own, no check run", async () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, { status: async () => assert.fail("no check") } as unknown as Backend, notifier);
  const file = recordsPath(process.env);
  const record = (sessionId: string, title: string, cwd: string, ago: number, machine = "") => ({ machine, agent: GEMINI, sessionId, chatId: sessionId, cwd, title, startedAt: NOW - HOUR, lastAt: NOW - ago });
  const found = (machine: string, query: string) => dash.findAgentChats(machine, query).map((c) => c.name);
  try {
    assert.deepEqual(found("", "parser"), [], "none started");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([record("s1", "Old parser", "/work/api", 9 * MIN), record("s2", "Fix the PARSER", "/work/web", MIN), record("s3", "Docs", "/work/parser", 5 * MIN),
                                           record("s4", "Parser there", "/srv", MIN, "lab")]));
    dash.useAgents(() => undefined);
    assert.deepEqual(found("", "parser"), ["Fix the PARSER", "Docs", "Old parser"]);
    assert.deepEqual(found("", "parser web"), ["Fix the PARSER"]);
    assert.deepEqual([found("", " "), found("", "nothing")], [[], []]);
    assert.deepEqual(found("lab", "parser"), ["Parser there"]);
    const [c] = dash.findAgentChats("", "docs");
    assert.deepEqual([c.sessionId, c.profileDir, c.groupId, c.cwd, c.match], ["s3", GEMINI, `${GEMINI}@`, "/work/parser", ""]);
  } finally {
    fs.rmSync(file, { force: true });
    dash.dispose();
  }
});

// An ask answered or let go (the host's askGone): its row no longer asks, nothing needs you, its notification withdrawn
test("an agent's ask gone: its row's permission cleared, nothing needs you, its notification withdrawn", async () => {
  const fake = new FakeHost({ client: "app", notices: true });
  fake.answer.notice = () => new Promise(() => undefined); // (open, unanswered)
  const backend = { sound: () => undefined, codeDir: path.join(home, "no-core", "code") } as unknown as Backend;
  const notifier = new Notifier(fake, backend, () => undefined);
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  (dash as unknown as { status: Status }).status = statusOf(NOW, []);
  const agents = new StubAgents();
  const peek = () => agents as unknown as AcpHost;
  notifier.agents = peek;
  const row = () => dash.state().status!.groups.find((g) => g.agent === GEMINI)!.sessions[0];
  try {
    dash.useAgents(peek);
    const chat = agentChat("g1", "working");
    agents.list = [chat];
    agents.fire({ type: "changed", chatKey: chat.key });
    await settle();
    chat.state.state = "waiting";
    chat.asks = [agentAsk(chat.key)];
    agents.fire({ type: "ask", ask: chat.asks[0] });
    await settle();
    assert.deepEqual([fake.notices.map((n) => n.kind), dash.needingYou().length, dash.unseenWaitingCount()], [["waiting"], 1, 1]);
    chat.state.state = "working";
    chat.asks = [];
    agents.fire({ type: "askGone", askId: "ask-1", why: "answered" });
    await settle();
    assert.deepEqual([row().permission, dash.needingYou().length, dash.unseenWaitingCount()], [null, 0, 0]);
    assert.deepEqual(fake.withdrawn, [fake.notices[0].key]);
  } finally {
    dash.dispose();
    notifier.dispose();
  }
});

// Mark as Done and Snooze on an agent's chat: held as Claude's are (this computer's marks, by its chat id) while it asks
// what it asked then; another ask clears the hold (its mark, by when it was put) and it needs you again
test("an agent's chat put aside: held while it asks the same, let go at its next ask", async () => {
  const { fake, editor, notifier } = setup();
  const helpers: string[][] = [];
  const backend = { action: async (_script: string, args: string[]) => (helpers.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir")), { ok: true, message: "" }) } as unknown as Backend;
  const dash = new Dashboard(fake, editor, backend, notifier);
  const priv = dash as unknown as { status: Status; acpUpdate(): void };
  priv.status = statusOf(NOW, []);
  const agents = new StubAgents();
  const row = () => dash.state().status!.groups.find((g) => g.agent === GEMINI)!.sessions[0];
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    const chat = agentChat("g1", "waiting");
    chat.asks = [agentAsk(chat.key)];
    agents.list = [chat];
    agents.fire({ type: "ask", ask: chat.asks[0] });
    await settle();
    assert.equal(dash.needingYou().length, 1);
    const hold = { kind: "done" as const, at: NOW, until: null, said: holdSaid(row()), ask: holdAsk(row().permission) };
    assert.equal(hold.ask, "ask-1", "an agent's ask: by its own id");
    // (a Claude chat's mark of that id is that chat's: a claude-acp chat has the id of the Claude chat it is)
    priv.status = statusOf(NOW, [], [{ chat: chat.chatId, hold }]);
    priv.acpUpdate();
    assert.deepEqual([row().held, dash.needingYou().length], [undefined, 1], "another chat's mark of its id: not this one's");
    const mark = `${GEMINI}|${chat.chatId}`; // (its own: by its profile and id)
    priv.status = statusOf(NOW, [], [{ chat: mark, hold }]);
    priv.acpUpdate(); // (as this computer's status with the mark comes in)
    assert.deepEqual([row().held, dash.needingYou().length], [hold, 0], "marked done");
    chat.asks = [{ ...agentAsk(chat.key), id: "ask-2" }];
    agents.fire({ type: "ask", ask: chat.asks[0] });
    await settle();
    assert.deepEqual([row().held, dash.needingYou().length], [undefined, 1], "it asks something else: it needs you again");
    assert.deepEqual(helpers, [["--mark", mark, "--hold", "none", "--held-at", String(NOW)]]);
  } finally {
    dash.dispose();
  }
});

// The core's own notices with no window (service/agentNotices.ts) go by the chats' marks as the window's do: Notify me
// off, Mark as Done and Snooze, as the window had them as it closed (agentNoticeMarks). Four agent chats: one with
// Notify me off begins to wait, one marked done and one snoozed while they wait, and one that begins to wait. The
// window tells of the last alone; the core, taking over all four as they wait, tells of that one alone too. (The
// window's clock: NOW, as the snooze's, so it holds whatever the day)
test("Notify me off, Mark as Done and Snooze: the core's notices with no window tell what the window's do", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { fake, editor } = setup();
  const told: Changes[] = [];
  const notifier = { handle: (c: Changes) => void told.push(c), isLeader: () => true, settle() {} } as unknown as Notifier;
  const dash = new Dashboard(fake, editor, { action: async () => ({ ok: true, message: "" }) } as unknown as Backend, notifier);
  const priv = dash as unknown as { status: Status; acpUpdate(): void };
  assert.equal(dash.agentNoticeMarks(), null, "before its first check: no marks known (the core keeps the ones it had)");
  priv.status = statusOf(NOW, []);
  const agents = new StubAgents();
  const [quiet, done, snoozed, plain] = ["g1", "g2", "g3", "g4"].map((id) => {
    const chat = agentChat(id, "working");
    chat.state.title = id;
    return chat;
  });
  const asking = (chat: AcpChatView, id: string) => {
    chat.state.state = "waiting";
    chat.asks = [{ ...agentAsk(chat.key), id }];
  };
  asking(done, "ask-2");
  asking(snoozed, "ask-3");
  agents.list = [quiet, done, snoozed, plain];
  const markOf = (chat: AcpChatView) => `${GEMINI}|${chat.chatId}`;
  const rowOfChat = (chat: AcpChatView) => dash.state().status!.groups.find((g) => g.agent === GEMINI)!.sessions.find((r) => r.chatId === chat.chatId)!;
  try {
    dash.useAgents(() => agents as unknown as AcpHost); // (what the window learns first: nothing told)
    const holdOf = (chat: AcpChatView, kind: "done" | "snooze") =>
      ({ kind, at: NOW, until: kind === "snooze" ? NOW + HOUR : null, said: holdSaid(rowOfChat(chat)), ask: holdAsk(rowOfChat(chat).permission) });
    priv.status = statusOf(NOW, [], [{ chat: markOf(quiet), notify: false }, { chat: markOf(done), hold: holdOf(done, "done") },
                                     { chat: markOf(snoozed), hold: holdOf(snoozed, "snooze") }, { chat: markOf(plain), color: "blue" }]);
    priv.acpUpdate();
    asking(quiet, "ask-1");
    asking(plain, "ask-4");
    agents.fire({ type: "ask", ask: plain.asks[0] });
    await settle();
    const byWindow = told.flatMap((c) => c.notices).filter((n) => n.kind === "waiting").map((n) => n.session.chatId);
    assert.deepEqual(byWindow, [plain.chatId], "the window: the one that isn't quiet nor put aside");
    // the window closes: the core takes over, with the marks it had
    const marks = dash.agentNoticeMarks()!;
    assert.deepEqual(marks.map((m) => [m.chat, m.notify ?? true, m.hold?.kind ?? null]),
                     [[markOf(quiet), false, null], [markOf(done), true, "done"], [markOf(snoozed), true, "snooze"]], "(a colour alone: not needed)");
    const shown: Notice[] = [];
    const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
    const core = new AgentNotices(agents as unknown as AcpHost, notices, { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 0, marks }, () => NOW, 0);
    core.dispose();
    assert.deepEqual(shown.map((n) => n.summary), ["g4 asks for a permission"], "the core: that one too");
    assert.equal(shown.length, byWindow.length, "the same count");
  } finally {
    dash.dispose();
  }
});

// A snoozed chat's prompt isn't counted as told while the snooze holds, whatever checks it meanwhile (a check 30 s in,
// one after the timer's early end past 24.8 days): the check after its end tells it, as one with no check between does
for (const [name, len, between] of [["checked meanwhile", 60_000, 30_000], ["a snooze of 40 days, checked at 24.8", 40 * 24 * HOUR, 2 ** 31 - 1]] as const) {
  test(`the window tells a snoozed chat's prompt once its snooze ends: ${name}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
    const { fake, editor } = setup();
    const told: Changes[] = [];
    const notifier = { handle: (c: Changes) => void told.push(c), isLeader: () => true, settle() {} } as unknown as Notifier;
    const dash = new Dashboard(fake, editor, { action: async () => ({ ok: true, message: "" }) } as unknown as Backend, notifier);
    const priv = dash as unknown as { status: Status; acpUpdate(): void };
    const agents = new StubAgents();
    const chat = agentChat("g1", "working");
    chat.state.title = "g1";
    agents.list = [chat];
    const waitingTold = () => told.flatMap((c) => c.notices).filter((n) => n.kind === "waiting").length;
    try {
      priv.status = statusOf(NOW, []);
      dash.useAgents(() => agents as unknown as AcpHost);
      priv.acpUpdate();
      chat.state.state = "waiting";
      chat.asks = [{ ...agentAsk(chat.key), id: "ask-1" }];
      const row = dash.state().status!.groups.find((g) => g.agent === GEMINI)!.sessions[0];
      const hold = { kind: "snooze" as const, at: NOW, until: NOW + len, said: holdSaid(row), ask: holdAsk(row.permission) };
      priv.status = statusOf(NOW, [], [{ chat: `${GEMINI}|${chat.chatId}`, hold }]);
      priv.acpUpdate();
      await settle();
      t.mock.timers.tick(between);
      priv.acpUpdate();
      await settle();
      assert.equal(waitingTold(), 0, "snoozed: not told");
      t.mock.timers.tick(NOW + len + 100 - Date.now());
      priv.acpUpdate();
      await settle();
      assert.equal(waitingTold(), 1, "its snooze ended: told");
    } finally {
      dash.dispose();
    }
  });
}

// A snooze that ends further out than a timer holds (24.8 days: a marks file edited by hand, a clock set back): its end
// timed at the most a timer holds, not every millisecond (Node runs a longer one at once, with a warning each time), and
// the dashboard isn't drawn again for it meanwhile
test("a snooze ending in 40 days: the window times it at 24.8 days, not every millisecond", async () => {
  const warned: string[] = [];
  const onWarning = (w: Error) => void (w.name === "TimeoutOverflowWarning" && warned.push(w.message));
  process.on("warning", onWarning);
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, { action: async () => ({ ok: true, message: "" }) } as unknown as Backend, notifier);
  const priv = dash as unknown as { status: Status; acpUpdate(): void };
  const agents = new StubAgents();
  const chat = agentChat("g1", "waiting");
  chat.state.title = "g1";
  chat.asks = [{ ...agentAsk(chat.key), id: "ask-1" }];
  agents.list = [chat];
  try {
    priv.status = statusOf(NOW, []);
    dash.useAgents(() => agents as unknown as AcpHost);
    const row = dash.state().status!.groups.find((g) => g.agent === GEMINI)!.sessions[0];
    const now = Date.now();
    const hold = { kind: "snooze" as const, at: now, until: now + 40 * 24 * HOUR, said: holdSaid(row), ask: holdAsk(row.permission) };
    priv.status = statusOf(NOW, [], [{ chat: `${GEMINI}|${chat.chatId}`, hold }]);
    priv.acpUpdate();
    await new Promise((r) => setTimeout(r, 50));
    let drawn = 0;
    const sub = dash.onState(() => void drawn++);
    await new Promise((r) => setTimeout(r, 200));
    sub.dispose();
    assert.deepEqual([drawn, warned], [0, []], "nothing again for it yet");
    assert.equal(dash.state().status!.groups.find((g) => g.agent === GEMINI)!.sessions[0].held?.kind, "snooze", "(snoozed: put aside)");
  } finally {
    dash.dispose();
    process.off("warning", onWarning);
  }
});

// Before this computer's check answers (or while it fails): its agents' chats show all the same, and what needs you;
// a Claude chat noted as needing you isn't let go for that (nothing of Claude's is listed yet)
test("an agent's chat shows before this computer's check answers; Claude's chats noted aren't let go for it", async () => {
  const { fake, editor, notifier } = setup();
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { unseenWaiting: Set<string> };
  const agents = new StubAgents();
  try {
    assert.equal(dash.state().status, null);
    dash.useAgents(() => agents as unknown as AcpHost);
    const chat = agentChat("g1", "waiting");
    chat.asks = [agentAsk(chat.key)];
    agents.list = [chat];
    agents.fire({ type: "ask", ask: chat.asks[0] });
    await settle();
    const status = dash.state().status!;
    assert.deepEqual([status.agentsOnly, status.overall, status.groups.map((g) => g.agent), dash.needingYou().length], [true, "waiting", [GEMINI], 1]);
    priv.unseenWaiting.add(".claude/claude-1");
    priv.unseenWaiting.add(`${GEMINI}/gone`);
    dash.unseenWaitingCount();
    assert.deepEqual([...priv.unseenWaiting].sort(), [".claude/claude-1", `${GEMINI}/${chat.chatId}`].sort(), "an agent's chat gone: let go; Claude's kept");
  } finally {
    dash.dispose();
  }
});

// An agent's own list that couldn't be asked: nothing kept for it (asked again next time), nothing thrown at the page
// that asked; a host taken off the list takes its agents' lists along
test("an agent's own list: a failed ask is asked again, a host taken off forgets its lists", async () => {
  const { fake, editor, notifier } = setup();
  fake.values.set("sshHosts", ["lab"]);
  const dash = new Dashboard(fake, editor, {} as Backend, notifier);
  const priv = dash as unknown as { status: Status; agentRows: { listed: Map<string, unknown> }; syncHosts(): void };
  priv.status = statusOf(NOW, []);
  const agents = new StubAgents();
  const listSessions = agents.listSessions.bind(agents);
  let fails = true;
  agents.listSessions = async (machine, agent) => (agents.listed.push(`${machineKey(machine)}|${agent}`), fails ? Promise.reject(new Error("no")) : listSessions(machine, agent));
  const launch = {} as Launch;
  agents.running.add("|acp:gemini").add("lab|acp:gemini");
  try {
    dash.useAgents(() => agents as unknown as AcpHost);
    await dash.listAgentChats("", GEMINI, { launch });
    assert.deepEqual([...priv.agentRows.listed.keys()], [], "nothing kept");
    fails = false;
    await dash.listAgentChats("", GEMINI, { launch });
    await dash.listAgentChats("lab", GEMINI, { launch });
    assert.deepEqual([...priv.agentRows.listed.keys()], ["|acp:gemini", "lab|acp:gemini"]);
    // asked again once its list is old, and that fails: the list it gave last stays, asked again next time
    const kept = priv.agentRows.listed.get("|acp:gemini") as { at: number; listed: { sessionId: string }[] };
    kept.at -= HOUR;
    const recentNow = () => dash.state().status?.groups.find((g) => g.id === "acp:gemini@")?.recent?.map((r) => r.name);
    assert.deepEqual(recentNow(), ["An older chat"]);
    fails = true;
    const asks = agents.listed.length;
    await dash.listAgentChats("", GEMINI, { launch });
    assert.equal(agents.listed.length, asks + 1, "asked");
    assert.equal(priv.agentRows.listed.get("|acp:gemini"), kept, "its last list kept");
    assert.deepEqual(kept.listed.map((l) => l.sessionId), ["old-1"]);
    assert.deepEqual(recentNow(), ["An older chat"], "its recent chats as they were");
    await dash.listAgentChats("", GEMINI, { launch });
    assert.equal(agents.listed.length, asks + 2, "asked again next time");
    fails = false;
    const offered = new KeptOptions(stateDirOf(process.env));
    for (const m of ["", "lab"]) offered.note(m, GEMINI, [{ id: "mode", name: "Mode", category: "mode", type: "select", value: "ask", options: [{ value: "ask", name: "Ask" }] }] as never, true);
    priv.syncHosts();
    assert.equal(Object.keys(offered.all()).length, 2);
    fake.values.set("sshHosts", []);
    priv.syncHosts();
    assert.deepEqual([...priv.agentRows.listed.keys()], ["|acp:gemini"]);
    assert.deepEqual(Object.keys(offered.all()), ["gemini\t"], "what its agents offer there goes too");
  } finally {
    dash.dispose();
  }
});

// The Permissions tab's read: another agent's own list only once GitHub Copilot is one of your agents (nothing of it
// asked for or looked at before), this computer left out while it's hidden, your yeses once there are any; and an
// agent's rule is taken back only on a machine shown
test("the Permissions tab asks for Copilot's list once Copilot is yours; your yeses are listed; its rules are taken back through week.py", async () => {
  const { fake, editor, notifier } = setup();
  const asked: string[][] = [];
  const helper: string[][] = [];
  const rule = { id: "0123456789ab", title: "Read files" };
  const list = { where: "~/.copilot/permissions-config.json", problem: "", more: false, rules: [rule] };
  const status = { ...demoState(NOW).status!, hiddenProjects: 0 };
  const backend = {
    status: async () => ({ status: structuredClone(status) }), hostStatus: async () => structuredClone(status),
    perms: async (args: string[]) => (asked.push(args), { data: { ok: true, granted: [], prompts: null, ...(args.includes("--agents") ? { copilot: list } : {}), hosts: [] } }),
    helperJson: async (argv: string[]) => (helper.push(argv), argv.includes("--revoke") ? { ok: true, message: "Revoked", running: false } : { ok: true, running: false, copilot: list }),
  } as unknown as Backend;
  const consent = path.join(path.dirname(recordsPath(process.env)), "agent-consent.json");
  const dash = new Dashboard(fake, editor, backend, notifier);
  try {
    assert.deepEqual(Object.keys((await dash.perms()).data!).sort(), ["granted", "hosts", "ok", "prompts"], "Claude alone: as it came");
    const flags = () => asked.at(-1)!.filter((a) => a === "--agents" || a === "--not-here");
    assert.deepEqual([flags(), dash.ruleWaits()], [[], null]);
    fs.mkdirSync(path.dirname(consent), { recursive: true });
    fs.writeFileSync(consent, JSON.stringify({ yes: [{ agent: "gemini", version: "1.0.0", kind: "npx", env: [] }] }));
    fake.values.set("agents", { "github-copilot-cli": true });
    const { data } = await dash.perms();
    assert.deepEqual(flags(), ["--agents"]);
    assert.deepEqual([data!.granted.map((g) => [g.id, g.agent]), data!.yeses!.map((g) => g.title), "copilot" in data!],
      [[["0123456789ab", "acp:github-copilot-cli"]], ["Run Gemini CLI with npx"], false]);
    assert.deepEqual(await dash.agentRevoke("0123456789ab", "lab"), { ok: false, message: "lab isn't one of the SSH hosts and containers shown" });
    assert.equal(helper.length, 0);
    assert.equal((await dash.agentRevoke("0123456789ab", "")).ok, true);
    assert.deepEqual(helper.at(-1), ["week.py", "--agent", "github-copilot-cli", "--revoke", "0123456789ab"]);
    assert.equal((await dash.agentRevoke("0123456789ab", "", true)).ok, false, "nothing waits");
    fake.values.set("hideThisComputer", true);
    fake.set("sshHosts", ["lab"]);
    await dash.perms();
    assert.deepEqual(flags(), ["--not-here", "--agents"]);
    dash.toggleDemo();
    assert.equal((await dash.agentRevoke("0123456789ab", "")).ok, false);
  } finally {
    dash.dispose();
    fs.rmSync(consent, { force: true });
  }
});
