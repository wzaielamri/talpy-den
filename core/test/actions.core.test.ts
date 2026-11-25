// The actions on their host alone (no vscode): what a Delete asks before anything goes, the terminal a chat
// opens in, which file system a new chat's folder dialog browses, and Find a Chat's pick list.

import assert from "node:assert/strict";
import * as os from "node:os";
import { test } from "node:test";
import type { AccountSwitch } from "../src/accountSwitch";
import { Actions } from "../src/actions";
import type { Answer, Backend, FindAnswer } from "../src/agents/claudeCode/backend";
import type { Dashboard } from "../src/dashboard";
import type { ChatRef, Group } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { FakeEditor, FakeTerminals } from "./support/fakePorts";

const work = (host?: string) => ({
  id: "w", title: "work", name: "work", chatProfile: ".claude-work", profileKeys: [".claude-work"], sessions: [], projects: [],
  homeChatCommand: "cd /home/me 2>/dev/null; claude", ...(host ? { host } : {}),
}) as unknown as Group;

// (when lab's last check that answered started)
const LAB_CHECKED_AT = 1_800_000_000_000;

// Actions over a FakeHost, with what they ran: the backend's helpers (without the --config-dir of the machine
// the tests run on) and the terminals. currentHost: the host a Remote-SSH window is connected to; groups: this
// computer's accounts (work alone, by default), canShare: they can share chats; found: what this computer's
// search finds (Find a Chat; no SSH host answers); visible: the dashboard is in view (by default)
const setup = (opts: { currentHost?: string; answers?: Partial<Answer>[]; groups?: Group[]; canShare?: boolean; found?: FindAnswer; visible?: boolean } = {}) => {
  const fake = new FakeHost();
  const terminals = new FakeTerminals();
  const helpers: [string, string[]][] = [];
  const backend = {
    action: async (script: string, args: string[]) => {
      helpers.push([script, args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir")]);
      return { ok: true, message: "", ...opts.answers?.shift() };
    },
    find: async () => opts.found,
  } as unknown as Backend;
  const editor = new FakeEditor(); // (no Claude Code panel)
  const hosts = opts.currentHost ? [{ name: opts.currentHost, current: true, ok: true, result: { groups: [work(opts.currentHost)], cli: { installed: true } } }] : [];
  const errors: string[] = [];
  const watched: string[] = []; // (the hosts whose login is watched)
  const refreshed: string[] = []; // (the checks asked for after an action: "" this computer's, else the host polled)
  const dash = {
    demo: false, currentHost: opts.currentHost, opened() {}, isVisible: () => opts.visible !== false, setActionError: (m: string) => void errors.push(m), setActionInfo() {},
    watchLogin: (host: string) => void watched.push(host),
    refresh: async () => void refreshed.push(""), pollHost: async (host: string) => void refreshed.push(host),
    claudeCodeInfo: () => ({ available: false, profileKey: null }), answeringHosts: () => [],
    hostCheckedAt: (host: string) => (host === "lab" ? LAB_CHECKED_AT : undefined),
    state: () => ({ status: { groups: opts.groups ?? [work()], cli: { installed: true }, canShare: opts.canShare }, hosts }),
  } as unknown as Dashboard;
  const actions = new Actions(fake, terminals, editor, backend, dash, {} as AccountSwitch);
  return { fake, terminals, helpers, errors, watched, refreshed, actions };
};

// A Delete is asked on its line, in the view: describeDelete gives it the question (the backend's
// --describe, which deletes nothing), and only an answer there runs delete. Removing a shared chat from
// the other accounts (Keep only on …) asks here, with a modal warning: no answer, no helper run.
test("a Delete only asks its question (the view's), deleting nothing; Keep Only on… with no answer unshares nothing", async () => {
  const question = "Delete “Fix the parser”? It goes to the Trash.";
  const { fake, helpers, actions } = setup({ answers: [{ question }] });
  assert.deepEqual(await actions.describeDelete("chat", "c1", ".claude-work"), { ok: true, question, message: "" });
  assert.deepEqual(helpers, [["jump.py", ["--delete-chat", "c1", "--profile", ".claude-work", "--describe"]]], "only what it would delete");
  assert.equal(fake.recorded.messages.length, 0, "the question is the view's, not a dialog of its own");

  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", kind: "chat", pid: null, shared: true } as ChatRef;
  const personal = { ...work(), id: "p", title: "personal", profileKeys: [".claude-personal"], shareProfile: "personal" };
  const sharing = setup({ groups: [{ ...work(), shareProfile: "work" }, personal], canShare: true });
  sharing.fake.answer.pick = (items) => items.find((i) => i.label === "Keep only on personal…");
  await sharing.actions.share(chat);
  assert.deepEqual(sharing.fake.recorded.messages.map((m) => [m.level, m.text, m.options?.modal, m.actions]),
    [["warning", "Keep “Fix the parser” only on personal?", true, ["Keep Only on personal"]]]);
  assert.deepEqual(sharing.helpers, [], "no answer: nothing unshared");
});

// The call that reopens a chat with its own command (actions.ts: open, "A command opens it"): a terminal of
// its own, found again by the chat's key on its machine
test("opening a terminal chat on this machine runs its open command in a terminal keyed host|chat", async () => {
  const chat = {
    key: ".claude-work/c1/recent", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", cwd: "/w/app",
    kind: "chat", pid: null, openCommand: "cd /w/app 2>/dev/null; claude --resume c1",
  } as ChatRef;
  const { terminals, helpers, errors, actions } = setup();
  await actions.open(chat);
  assert.deepEqual(terminals.runs, [{ key: "|.claude-work/c1/recent", name: "Fix the parser", command: chat.openCommand, place: { kind: "local" },
                                     opts: { chatOn: undefined, chatOnCheckedAt: undefined } }]);
  assert.deepEqual([helpers, errors], [[], []]);
  // an SSH host's: keyed by the host, in a terminal running ssh there (with when its last check that answered
  // started: on the window's host, the terminal counts as running the chat until a check lists it)
  await actions.open({ ...chat, host: "lab" });
  assert.deepEqual(terminals.runs[1], { key: "lab|.claude-work/c1/recent", name: "Fix the parser", command: chat.openCommand, place: { kind: "ssh", host: "lab" },
                                        opts: { chatOn: "lab", chatOnCheckedAt: LAB_CHECKED_AT } });
});

// A terminal that doesn't open (the app's desktop with no terminal app: jump.py's words; a window gone across the
// connection) is said as any action that failed is: in the dashboard's line, and as an error message when the
// dashboard isn't in view. VS Code's own terminals always open, so it never said one before.
test("a terminal that doesn't open is said, as an action that failed", async () => {
  const chat = {
    key: ".claude-work/c1/recent", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", cwd: "/w/app",
    kind: "chat", pid: null, openCommand: "cd /w/app 2>/dev/null; claude --resume c1",
  } as ChatRef;
  const { fake, terminals, errors, actions } = setup({ groups: [{ ...work(), loginCommand: "claude auth login" } as Group] });
  terminals.refused = "No terminal found to run it in";
  await actions.open(chat);
  await actions.login("w");
  assert.equal(terminals.runs.length, 2, "both asked for one");
  assert.deepEqual(errors, ["Couldn't open a terminal: No terminal found to run it in", "Couldn't open a terminal: No terminal found to run it in"]);
  assert.deepEqual(fake.recorded.logs, ["warn Couldn't open a terminal: No terminal found to run it in", "warn Couldn't open a terminal: No terminal found to run it in"]);
  assert.equal(fake.recorded.messages.length, 0, "the dashboard in view shows it");
  // the dashboard out of view: an error message
  const hidden = setup({ visible: false });
  hidden.terminals.refused = "No terminal found to run it in";
  await hidden.actions.open(chat);
  assert.deepEqual(hidden.fake.recorded.messages.map((m) => [m.level, m.text]), [["error", "Couldn't open a terminal: No terminal found to run it in"]]);
});

// A double click that doesn't open a terminal: one run, said once (the second click is the first one's)
test("a failed double click asks for one terminal and says so once", async () => {
  const chat = {
    key: ".claude-work/c1/recent", sessionId: "c1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", cwd: "/w/app",
    kind: "chat", pid: null, openCommand: "cd /w/app 2>/dev/null; claude --resume c1",
  } as ChatRef;
  const { terminals, errors, actions } = setup();
  terminals.refused = "No terminal found to run it in";
  await Promise.all([actions.open(chat), actions.open(chat)]);
  assert.equal(terminals.runs.length, 1);
  assert.deepEqual(errors, ["Couldn't open a terminal: No terminal found to run it in"]);
  // once it's over, a click again tries again
  await actions.open(chat);
  assert.equal(terminals.runs.length, 2);
  assert.equal(errors.length, 2);
});

// An SSH host's login in a terminal here: its login is watched only once the terminal is there
test("an SSH host's login is watched only once its terminal opened", async () => {
  const opened = setup();
  await opened.actions.loginHost("lab");
  assert.deepEqual([opened.terminals.runs.length, opened.watched, opened.errors], [1, ["lab"], []]);
  const refused = setup();
  refused.terminals.refused = "No terminal found to run it in";
  await refused.actions.loginHost("lab");
  assert.deepEqual([refused.terminals.runs.length, refused.watched, refused.errors],
    [1, [], ["Couldn't open a terminal: No terminal found to run it in"]]);
});

// New Chat…'s Choose folder…: a Remote-SSH window's dialog browses the host it's connected to, starting in
// the host's home folder, and the chat starts in the folder picked there; this computer's starts in its home
test("a new chat's folder dialog on a Remote-SSH window asks the remote file system", async () => {
  const { fake, terminals, actions } = setup({ currentHost: "lab" });
  const chooseFolder = (start: string) => (items: readonly { label: string }[]) =>
    items.find((i) => (i as { start?: string; choose?: string }).start === start && (i as { choose?: string }).choose === "dialog");
  fake.answer.pick = chooseFolder("terminal");
  fake.answer.choose = () => ["/home/me/proj"];
  await actions.newChat("w", "lab");
  assert.deepEqual(fake.recorded.choices, [{ kind: "folder", onRemote: true, defaultPath: "/home/me", openLabel: "Start Chat Here" }]);
  assert.equal(terminals.runs.length, 1);
  assert.match(terminals.runs[0].command, /^cd \/home\/me\/proj 2>\/dev\/null; claude( |$)/);
  assert.deepEqual(terminals.runs[0].place, { kind: "windowHost" }, "in a terminal on the window's host");
  // this computer's
  await actions.newChat("w");
  assert.deepEqual(fake.recorded.choices[1], { kind: "folder", onRemote: false, defaultPath: os.homedir(), openLabel: "Start Chat Here" });
  assert.deepEqual(terminals.runs[1].place, { kind: "local" });
});

// Find a Chat through the host's pick list (host.quickPick): the words typed search, each kind found folds under
// its heading, and its title bar button folds or unfolds them all. The button pressed comes back as the very
// one findChat set (as FakeQuickPick and VsCodeQuickPick hand it back): that's how it knows which it was
test("Find a Chat folds its headings: a heading picked folds or unfolds it, the title bar button all of them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const now = Date.now();
  const found: FindAnswer = {
    ok: true, more: false, message: "", plans: [], memories: [],
    results: [{ key: ".claude-work/c1/chat", sessionId: "c1", name: "Fix the parser", cwd: "/w/app", cwdShort: "~/app", lastActive: now, profile: "work",
                profileDir: ".claude-work", groupId: "w", account: "work", shared: false, match: "the parser" }],
    projects: [{ folder: "/w/app", folderShort: "~/app", lastActive: now, chats: 3, profile: "work", profileDir: ".claude-work", groupId: "w", account: "work" }],
  };
  const { fake, actions } = setup({ found });
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  const finding = actions.findChat();
  const qp = fake.recorded.quickPicks[0];
  assert.deepEqual([qp.shown, qp.options.title, qp.options.sortByLabel], [true, "Find a Chat", false]);
  qp.type("parser");
  t.mock.timers.tick(300);
  await settle();
  const lines = () => qp.items.map((i) => i.label);
  const button = () => qp.buttons.map((b) => b.tooltip);
  // (the chats show; the folders, with chats found, fold)
  assert.deepEqual(lines(), ["$(chevron-right) Folders (1)", "$(chevron-down) Chats (1)", "Fix the parser"]);
  assert.deepEqual(button(), ["Unfold all"]);
  qp.press(qp.buttons[0]);
  assert.deepEqual(lines(), ["$(chevron-down) Folders (1)", "$(folder) ~/app", "$(chevron-down) Chats (1)", "Fix the parser"]);
  assert.deepEqual(button(), ["Fold all"]);
  qp.press(qp.buttons[0]);
  assert.deepEqual(lines(), ["$(chevron-right) Folders (1)", "$(chevron-right) Chats (1)"]);
  assert.deepEqual(button(), ["Unfold all"]);
  // a heading picked unfolds, and stays where it is
  qp.accept(qp.items[1]);
  assert.deepEqual(lines(), ["$(chevron-right) Folders (1)", "$(chevron-down) Chats (1)", "Fix the parser"]);
  assert.deepEqual([qp.activeItems.map((i) => i.label), qp.keepScrollPosition], [["$(chevron-down) Chats (1)"], true]);
  // closed: nothing opens
  qp.hide();
  await finding;
  assert.equal(qp.disposed, true);
  assert.deepEqual(fake.recorded.messages, []);
});

// Where the app has words of its own (clientWords.ts), VS Code's stay as they were, word for word: a host's plan or
// memory opens from a VS Code window connected to it, and a task queued for later starts as soon as VS Code or Talpy
// Den runs again
test("VS Code still says a host's plan or memory opens from a window connected to it, and who starts a task later", async () => {
  const { fake, helpers, errors, actions } = setup();
  await actions.openPlan({ slug: "p", path: "/home/me/.claude/plans/p.md", profileDir: ".claude" }, "lab", true);
  await actions.openMemory({ path: "/home/me/.claude/projects/-home-me-app/memory/m.md" }, "lab");
  await actions.openMemory({ path: "/home/me/.claude/projects/-home-me-app/memory/m.md" }, "lab", true);
  assert.deepEqual(errors, [
    "That plan is on lab: change it from a VS Code window connected to lab.",
    "That memory is on lab: open it from a VS Code window connected to lab.",
    "That memory is on lab: open it from a VS Code window connected to lab.",
  ]);
  assert.deepEqual(helpers, [], "nothing handed on");
  fake.answer.pick = (items) => items.find((i) => i.label.includes("Later, at a time")) ?? items[0];
  await actions.newChat("w", undefined, undefined, "Fix the flaky test");
  assert.equal(fake.recorded.inputs.at(-1)?.prompt,
    "The time it starts, e.g. 14:30. It starts in the background then (or as soon as VS Code or Talpy Den runs again).");
});

// A chat's colour and Notify me (its menu: Task 17b's chatAct): kept beside its star by jump.py --mark, which is
// given only what changed. They're in this computer's status whatever the chat's host (an SSH host's are kept here,
// as its star): that's the check asked for after, never the host's
test("mark: jump.py --mark with the chat's id, its host, and only what changed; this computer's status refreshed", async () => {
  const { helpers, refreshed, errors, actions } = setup({ answers: [{}, {}, {}, {}, { ok: false, message: "Not a colour: purple" }] });
  const chat = { key: "k", sessionId: "s1", chatId: "c1", profileDir: ".claude-work", name: "Fix the parser", kind: "chat", pid: null } as ChatRef;
  await actions.mark(chat, { color: "red" });
  await actions.mark({ ...chat, host: "box" }, { color: null });
  await actions.mark(chat, { notify: false });
  await actions.mark({ ...chat, host: "box" }, { color: "blue", notify: true });
  await actions.mark(chat, { color: "purple" as never });
  assert.deepEqual(helpers, [
    ["jump.py", ["--mark", "c1", "--color", "red"]],
    ["jump.py", ["--mark", "c1", "--color", "none", "--host", "box"]],
    ["jump.py", ["--mark", "c1", "--notify", "off"]],
    ["jump.py", ["--mark", "c1", "--color", "blue", "--notify", "on", "--host", "box"]],
    ["jump.py", ["--mark", "c1", "--color", "purple"]],
  ]);
  assert.deepEqual(refreshed, ["", "", "", "", ""]);
  assert.deepEqual(errors, ["Couldn't change it: Not a colour: purple"]);
});
