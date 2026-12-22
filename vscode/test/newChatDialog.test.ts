// The app's New chat dialog as its page keeps it (webview/util/newChat.ts, and the layer's state: util/dialogState.ts):
// what's preselected, what Start waits for, an account switched, and the one answer it gives the core, which takes it
// (core/src/shared/newChat.ts answerOf). VS Code never gets one.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DialogPageMessage } from "../../core/src/shared/dialogs";
import {
  answerOf, claudeAgent, NO_CLAUDE, notReadyNow, setupAskOf, SIGN_IN_FIRST, type NewChatAccount, type NewChatAgent, type NewChatForm, type NewChatSetup,
} from "../../core/src/shared/newChat";
import { NEW_CHAT_EFFORTS } from "../../core/src/shared/pane";
import { Shown } from "../webview/util/dialogState";
import {
  accountOf, agentChoices, answerFor, chipText, folderLabel, followForm, initialState, laterChoices, machineChoices, menuStep, needsSignIn, placeHint, placeShown, setupAsk,
  pickedSetup, signInAnswer, startProblem, taskHint, withAccount, withAgent, WORDS,
} from "../webview/util/newChat";

const places: NewChatAccount["places"] = [
  { place: "talpy", hint: "talpy", task: "talpy with a task" },
  { place: "terminal", hint: "terminal", task: "terminal with a task" },
];
const here: NewChatAccount = {
  label: "work · Team", where: "", machine: "This computer",
  folders: [
    { path: "/home/me/app", short: "~/app", talpy: "", background: true },
    { path: "/home/me/notes", short: "~/notes", talpy: "a terminal instead", background: false },
  ],
  home: { path: "/home/me", short: "~", talpy: "a terminal instead", background: false },
  other: "choose", homeDir: "/home/me", otherTalpy: "", otherBackground: true,
  places, off: [], blocked: "", needsTask: "", limit: "", later: true,
};
const lab: NewChatAccount = {
  ...here, where: "on lab", machine: "lab", folders: [], home: { path: "", short: "~", talpy: "a terminal instead", background: false },
  other: "type", otherTalpy: "a terminal there", otherBackground: false, places: places.slice(1),
};
const form = (change: Partial<NewChatForm> = {}): NewChatForm => ({
  title: "New chat", plan: false, task: "", taskHint: "What should Claude do? (optional)", accounts: [here, { ...here, label: "personal · Pro" }, lab],
  account: 0, agents: [claudeAgent()], fixed: false, place: "talpy", model: "opus", effort: "xhigh", mode: "",
  models: [{ value: "opus", label: "Opus" }, { value: "sonnet", label: "Sonnet" }], efforts: [{ value: "xhigh", label: "Extra high" }, { value: "", label: "Default" }],
  modes: [{ value: "", label: "Default" }, { value: "auto", label: "Auto mode" }], ...change,
});

test("the newest folder is preselected; with none known yet, none, and Start waits for one", () => {
  const f = form();
  const s = initialState(f);
  assert.deepEqual([s.folder, folderLabel(here, s)?.text, startProblem(f, s)], [{ kind: "listed", index: 0 }, "~/app", ""]);
  const bare = form({ accounts: [{ ...here, folders: [] }] });
  const none = initialState(bare);
  assert.deepEqual(none.folder, { kind: "none" });
  assert.ok(startProblem(bare, none), "a folder first");
  assert.equal(startProblem(bare, { ...none, folder: { kind: "home" } }), "", "Home will do");
  assert.equal(startProblem(bare, { ...none, folder: { kind: "chosen", path: "/srv/new" } }), "");
  assert.equal(folderLabel(here, { ...none, folder: { kind: "chosen", path: "/home/me/new" } })?.text, "~/new");
});

test("a typed folder is a full path or one in the host's home; the answer passes the core's check", () => {
  const f = form({ account: 2 });
  const s = initialState(f);
  assert.deepEqual(s.folder, { kind: "none" }, "the host has no folder known yet");
  assert.ok(startProblem(f, { ...s, folder: { kind: "typed", text: "project" } }));
  const typed = { ...s, folder: { kind: "typed" as const, text: "~/project" } };
  assert.equal(startProblem(f, typed), "");
  assert.equal(folderLabel(lab, typed)?.text, "~/project");
  assert.deepEqual(answerOf(answerFor(f, typed, true), f), answerFor(f, typed, true));
  // Talpy Chat isn't offered there: the terminal is where it opens
  assert.equal(placeShown(lab, typed), "terminal");
});

test("Talpy Chat's line says why a folder opens in a terminal instead; with a task, what happens then", () => {
  const f = form();
  const s = initialState(f);
  assert.deepEqual(placeHint(f, s), { hint: "talpy", note: "" });
  assert.deepEqual(placeHint(f, { ...s, folder: { kind: "listed", index: 1 } }), { hint: "talpy", note: "a terminal instead" });
  assert.deepEqual(placeHint(f, { ...s, place: "terminal", folder: { kind: "listed", index: 1 } }), { hint: "terminal", note: "" });
  assert.equal(placeHint(f, { ...s, task: "Fix it" }).hint, "talpy with a task");
});

test("another account keeps the folder where it has it too, else its newest; a plan's stays", () => {
  const f = form();
  const s = { ...initialState(f), folder: { kind: "listed" as const, index: 1 } };
  assert.deepEqual(withAccount(f, s, 1).folder, { kind: "listed", index: 1 }, "the same folder on the same computer");
  assert.deepEqual(withAccount(f, s, 2).folder, { kind: "none" }, "the host's: none known");
  const chosen = { ...s, folder: { kind: "chosen" as const, path: "/srv/new" } };
  assert.deepEqual(withAccount(f, chosen, 1).folder, chosen.folder);
  assert.equal(withAccount(form({ fixed: true }), s, 1).account, 0);
});

test("a task with no window: only with a task, in a folder Claude trusts; after the limit only at one", () => {
  const f = form();
  const s = initialState(f);
  assert.deepEqual(laterChoices(f, s).map((l) => [l.when, !!l.problem]), [["background", true], ["schedule", true]], "no task yet");
  const task = { ...s, task: "Fix it" };
  assert.deepEqual(laterChoices(f, task).map((l) => [l.when, !!l.problem]), [["background", false], ["schedule", false]]);
  assert.ok(startProblem(f, { ...task, folder: { kind: "listed", index: 1 } }, "background"), "a folder it doesn't trust");
  const limited = form({ accounts: [{ ...here, limit: "in 1h, at 14:00" }] });
  assert.deepEqual(laterChoices(limited, task).map((l) => l.when), ["background", "queue", "schedule"]);
  assert.equal(startProblem(form({ plan: true }), s, "background"), "", "a plan is a task already");
});

// The effort's chip says "<effort> effort", but Ultracode, an effort of its own, and Claude's default, as New Chat…'s
// ⚙ line says them
test("the effort's chip: Extra high effort, Ultracode, Claude's default effort", () => {
  const f = form({ efforts: NEW_CHAT_EFFORTS.map(([value, label]) => ({ value, label })) });
  assert.deepEqual(["xhigh", "ultracode", ""].map((v) => chipText("effort", f, v)), ["Extra high effort", "Ultracode", "Claude's default effort"]);
  assert.equal(chipText("model", f, "opus"), "Opus");
});

test("a menu's ↑ ↓ skip the rows that can't be picked, round", () => {
  const off = [false, true, false, false];
  assert.deepEqual([menuStep(off, -1, 1), menuStep(off, 0, 1), menuStep(off, 3, 1), menuStep(off, -1, -1), menuStep(off, 2, -1)], [0, 2, 0, 3, 0]);
  assert.equal(menuStep([true, true], 0, 1), -1);
});

// The layer: the dialog shows as one box at a time, a pick in its place dismisses it (the task typed kept, its answer go
// false), the folder Choose a Folder… picked is taken once, and Start answers once and gives the keyboard back
test("the layer shows it, takes the chosen folder, and answers once", () => {
  const posted: DialogPageMessage[] = [];
  const given: string[] = [];
  const opened: string[] = [];
  const shown = new Shown({
    post: (m) => posted.push(m), changed() {}, now: () => 0, visible: () => true,
    holdFocus: () => () => given.push("the page"), boxOpened: (kind) => opened.push(kind),
  });
  const f = form();
  shown.told({ type: "dialog", dialog: { kind: "newChat", id: 1, form: f } });
  const n = shown.newChat!;
  assert.deepEqual([opened, n.told], [["newChat"], 0]);
  shown.chooseFolder(n);
  shown.told({ type: "dialogUpdate", id: 1, chosen: "/srv/new" });
  assert.deepEqual([posted, n.chosen, n.told], [[{ type: "dialogChoose", id: 1 }], "/srv/new", 1]);
  // a newer form (other agents found): the dialog draws it, the folder taken stays taken
  const newer = form({ agents: [...f.agents, { agent: "acp:gemini", name: "Gemini CLI", icon: null, machine: "", ready: true, signIn: false, why: "" }] });
  shown.told({ type: "dialogUpdate", id: 1, form: newer });
  assert.deepEqual([shown.newChat === n, n.d.form, n.chosen, n.told], [true, newer, "/srv/new", 1]);
  shown.told({ type: "dialogUpdate", id: 9, form: f });
  assert.equal(n.d.form, newer, "another dialog's: not this one's");
  // a pick in its place: dismissed with what's typed
  n.answer = () => ({ ...answerFor(f, initialState(f), false), task: "Fix it" });
  shown.told({ type: "dialog", dialog: { kind: "pick", id: 2, many: false, live: false, version: 1, items: [{ label: "One" }] } });
  assert.equal(shown.newChat, undefined);
  assert.deepEqual(posted[1], { type: "dialogAnswer", id: 1, newChat: { ...answerFor(f, initialState(f), false), task: "Fix it" } });
  shown.dismiss(shown.picker!.d);
  assert.deepEqual(given, ["the page"]);
  // shown again, Start: its answer, once, and the keyboard back
  shown.told({ type: "dialog", dialog: { kind: "newChat", id: 3, form: f } });
  const again = shown.newChat!;
  const go = answerFor(f, initialState(f), true);
  shown.newChatAnswered(again, go);
  shown.newChatAnswered(again, go);
  assert.deepEqual(posted.filter((m) => m.id === 3), [{ type: "dialogAnswer", id: 3, newChat: go }]);
  assert.deepEqual([shown.newChat, given], [undefined, ["the page", "the page"]]);
});

// The agents you added, beside Claude: Gemini CLI here and on lab, goose found nowhere, Qwen Code wanting a sign-in
// here; each machine as the account list offers it for the agent (Talpy Chat alone, nothing later)
const agentHere: NewChatAccount = {
  ...here, label: "This computer", machine: "This computer", folders: here.folders.map((f) => ({ ...f, talpy: "", background: false })),
  home: { path: "/home/me", short: "~", talpy: "", background: false }, otherTalpy: "", otherBackground: false,
  places: [{ place: "talpy", hint: "now", task: "now with the task" }], later: false,
};
const agentLab: NewChatAccount = { ...agentHere, label: "lab", where: "on lab", machine: "lab", folders: [], home: null, other: "type" };
const ICON = "data:image/svg+xml;base64,PHN2Zy8+";
const agents: NewChatAgent[] = [
  claudeAgent(),
  { agent: "acp:gemini", name: "Gemini CLI", icon: ICON, machine: "", ready: true, signIn: false, why: "", account: agentHere },
  { agent: "acp:gemini", name: "Gemini CLI", icon: ICON, machine: "lab", ready: true, signIn: false, why: "", account: agentLab },
  { agent: "acp:goose", name: "goose", icon: null, machine: "", ready: false, signIn: false, why: "Not installed on this computer", account: { ...agentHere, blocked: "Not installed on this computer" } },
  { agent: "acp:qwen-code", name: "Qwen Code", icon: null, machine: "", ready: false, signIn: true, why: SIGN_IN_FIRST, account: { ...agentHere, blocked: SIGN_IN_FIRST } },
];

test("an agent picked: its machines in the account list's place, Talpy Chat alone, now alone, the answer the core takes", () => {
  const f = form({ agents });
  const s = { ...initialState(f), place: "terminal" as const, folder: { kind: "listed" as const, index: 1 } };
  assert.equal(s.agent, 0, "Claude first");
  assert.deepEqual(agentChoices(f, s).map((c) => [c.name, c.index, c.why, c.problem, c.checked]), [
    ["Claude", 0, "", "", true], ["Gemini CLI", 1, "", "", false], ["goose", 3, "Not installed on this computer", "Not installed on this computer", false],
    ["Qwen Code", 4, SIGN_IN_FIRST, "", false],
  ], "Qwen Code says it wants a sign-in, and can be picked");
  const gemini = withAgent(f, s, 1);
  assert.deepEqual([gemini.agent, gemini.account, gemini.folder], [1, 0, { kind: "listed", index: 1 }], "the folder kept on the same machine");
  assert.equal(accountOf(f, gemini), agentHere);
  assert.deepEqual([placeShown(accountOf(f, gemini), gemini), laterChoices(f, gemini), startProblem(f, gemini), startProblem(f, gemini, "background")],
    ["talpy", [], "", WORDS.noPlace]);
  assert.deepEqual([placeHint(f, gemini).hint, taskHint(f, gemini), taskHint(f, s)], ["now", "What should Gemini CLI do? (optional)", f.taskHint]);
  // (a model server's: the server's own name)
  const server = form({ agents: [claudeAgent(), { agent: "acp:server-0123456789abcdef", name: "Work models (OpenCode)", icon: null, machine: "", ready: true, signIn: false, why: "", account: agentHere }] });
  assert.equal(taskHint(server, withAgent(server, initialState(server), 1)), "What should Work models do? (optional)");
  assert.deepEqual(machineChoices(f, gemini).map((m) => [m.label, m.index, m.problem, m.checked]), [["This computer", 1, "", true], ["lab", 2, "", false]]);
  assert.deepEqual(machineChoices(f, s), [], "Claude's are its accounts");
  const go = answerFor(f, { ...gemini, task: "Fix it" }, true);
  assert.deepEqual(go, { go: true, account: 1, agent: "acp:gemini", task: "Fix it", folder: { kind: "listed", index: 1 }, place: "talpy", when: "now",
    model: "opus", effort: "xhigh", mode: "" });
  assert.deepEqual(answerOf(go, f), go);
  // gone by the time it's answered (a newer form): not taken, and which entry says why
  const newer = form({ agents: agents.map((e, i) => (i === 1 ? { ...e, ready: false, why: "Not installed on this computer" } : e)) });
  assert.deepEqual([answerOf(go, newer), notReadyNow(go, newer)?.why, notReadyNow(go, f), notReadyNow({ ...go, go: false }, newer)],
    [null, "Not installed on this computer", null, null]);
  // on lab: no folder known there, one typed; back to Claude: its account and where it opens, as they were
  const lab = withAgent(f, gemini, 2);
  assert.deepEqual([lab.folder, agentChoices(f, lab)[1].index], [{ kind: "none" }, 2], "picked again: where it is");
  // (one that can start, not on the machine picked: where it starts instead, said)
  const elsewhere = form({ agents: [...agents, { ...agents[1], agent: "acp:opencode", name: "OpenCode" }] });
  assert.deepEqual([initialState(elsewhere), lab].map((at) => agentChoices(elsewhere, at).find((c) => c.name === "OpenCode")?.why), ["", "Starts on this computer"]);
  assert.equal(agentChoices(form({ agents: [...agents, { ...agents[3], machine: "lab", why: "Not installed on lab", account: { ...agentLab, blocked: "x" } }] }), lab)[2].problem,
    "Not installed on lab", "why not on the machine picked");
  const typed = { ...lab, folder: { kind: "typed" as const, text: "~/proj" } };
  assert.deepEqual(answerOf(answerFor(f, typed, true), f)?.account, 2);
  const claude = withAgent(f, gemini, 0);
  assert.deepEqual([claude.agent, accountOf(f, claude), placeShown(here, claude), "agent" in answerFor(f, claude, true)], [0, here, "terminal", false]);
});

test("an agent that wants a sign-in: Start waits, its Sign In… is the answer; one found nowhere isn't picked", () => {
  const f = form({ agents });
  const qwen = withAgent(f, initialState(f), 4);
  assert.deepEqual([startProblem(f, qwen), needsSignIn(f, qwen), needsSignIn(f, withAgent(f, qwen, 1))], [SIGN_IN_FIRST, true, false]);
  const asked = signInAnswer(f, { ...qwen, task: "Fix it" });
  assert.deepEqual([asked.go, asked.signIn, asked.agent, asked.account, asked.task], [false, true, "acp:qwen-code", 4, "Fix it"]);
  assert.deepEqual(answerOf(asked, f), asked);
  assert.equal(answerOf({ ...asked, go: true, signIn: undefined }, f), null, "it can't start there");
  assert.equal(startProblem(f, withAgent(f, qwen, 3)), "Not installed on this computer");
  // opened on an agent there (its group's +)
  const opened = initialState(form({ agents, agent: 2 }));
  assert.deepEqual([opened.agent, opened.folder, accountOf(form({ agents, agent: 2 }), opened)], [2, { kind: "none" }, agentLab]);
  // a plan's: Claude's alone
  assert.equal(withAgent(form({ agents, fixed: true }), initialState(f), 1).agent, 0);
});

// No Claude account: Claude's place with nothing to start on, why on Start; a newer form with an agent found moves the
// dialog there, while what's picked otherwise stays (one that can start; a machine still checked, its group's +)
test("a newer form: what's picked stays, unless it can't start and the form names one that can", () => {
  const none = form({ accounts: [], agents: [claudeAgent(NO_CLAUDE)] });
  const s = initialState(none);
  const a = accountOf(none, s);
  assert.deepEqual([s.agent, a.label, a.folders, a.places, startProblem(none, s)], [0, "", [], [], NO_CLAUDE]);
  assert.equal(followForm(none, s), s, "nothing found yet");
  // machines still checked, an agent listed that can't start yet: Claude's menu row keeps its own short why, the
  // check is said under Start alone
  const lab = "Checking lab for other coding agents…";
  const looking = form({ accounts: [], agents: [claudeAgent(NO_CLAUDE), agents[3]], checking: lab });
  const at = initialState(looking);
  assert.deepEqual([agentChoices(looking, at).map((c) => [c.name, c.problem]), startProblem(looking, at)],
    [[["Claude", NO_CLAUDE], ["goose", "Not installed on this computer"]], `${NO_CLAUDE}. ${lab}`]);
  const found = form({ accounts: [], agents: [claudeAgent(NO_CLAUDE), agents[1], agents[2]], agent: 1 });
  const moved = followForm(found, s);
  assert.deepEqual([moved.agent, accountOf(found, moved), startProblem(found, moved)], [1, agentHere, ""]);
  assert.equal(followForm(found, withAgent(found, moved, 2)).agent, 2, "another one picked: it stays");
  const f = form({ agents });
  const claude = initialState(f);
  assert.equal(followForm(form({ agents, agent: 1 }), claude), claude, "Claude, who can start: stays");
  const checking = form({ agents: [...agents, { ...agents[2], ready: false, why: "Checking lab…" }], agent: 5 });
  const onLab = initialState(checking);
  assert.deepEqual([onLab.agent, followForm(checking, onLab)], [5, onLab], "its group's machine, still checked: stays");
});

// An agent not installed on a machine that answered, with its ways in: pickable, listed after those that can start
// under Not installed; picked, its ways shown (Start held back); a newer form keeps it picked, and once it's found
// there it can start; Claude with no account where claude isn't installed: its own ways, on its own entry
const GEMINI_SETUP: NewChatSetup = { text: "Gemini CLI isn't installed on this computer.", install: "command", runner: "npx", runNote: "Run with npx starts Gemini CLI 0.73.0 from the npm registry when a chat starts. npx keeps a copy in its cache; nothing else is installed." };
const missing: NewChatAgent[] = [
  claudeAgent(),
  { agent: "acp:qwen-code", name: "Qwen Code", icon: null, machine: "", ready: true, signIn: false, why: "", account: agentHere },
  { agent: "acp:gemini", name: "Gemini CLI", icon: ICON, machine: "", ready: false, signIn: false, why: "Not installed on this computer",
    account: { ...agentHere, blocked: GEMINI_SETUP.text, setup: GEMINI_SETUP } }, // (as the core sends it: its machine's folders)
  { agent: "acp:goose", name: "goose", icon: null, machine: "lab", ready: false, signIn: false, why: "lab didn't answer", account: { ...agentLab, blocked: "lab didn't answer" } },
];

test("a missing agent with its ways in: picked from Not installed, its ways shown and asked for, kept picked as it's found", () => {
  const f = form({ agents: missing });
  const s = initialState(f);
  assert.deepEqual(agentChoices(f, s).map((c) => [c.name, c.index, c.why, c.problem, !!c.missing]), [
    ["Claude", 0, "", "", false], ["Qwen Code", 1, "", "", false], ["goose", 3, "lab didn't answer", "lab didn't answer", false], ["Gemini CLI", 2, "", "", true],
  ], "can't start, no way in: greyed with why; not installed with a way in: under Not installed, pickable");
  const g = withAgent(f, s, 2);
  assert.deepEqual([pickedSetup(f, g), startProblem(f, g), machineChoices(f, g).map((m) => m.problem)], [GEMINI_SETUP, GEMINI_SETUP.text, [""]]);
  assert.equal(folderLabel(agentHere, g)?.text, "~/app", "its Folder row: where it will start once it's found");
  assert.deepEqual([pickedSetup(f, s), setupAsk(f, s, "check")], [null, null], "Claude here: nothing to set up");
  const ask = setupAsk(f, g, "runner");
  assert.deepEqual(ask, { agent: 2, account: -1, act: "runner" });
  assert.deepEqual(setupAskOf(ask, f)?.setup, GEMINI_SETUP, "the core takes it");
  assert.deepEqual(setupAsk(f, g, "check", true), { agent: 2, account: -1, act: "check", auto: true });
  assert.equal(setupAskOf({ agent: 2, account: -1, act: "page" }, f), null, "no install page offered where Install… is");
  assert.equal(setupAskOf({ agent: 1, account: -1, act: "install" }, f), null, "one that's installed: nothing");
  // a newer form naming another that can start: it stays on Gemini CLI; found there, it can start, still picked
  const newer = form({ agents: missing, agent: 1 });
  assert.equal(followForm(newer, g).agent, 2);
  const found = form({ agents: missing.map((e, i) => (i === 2 ? { ...e, ready: true, why: "", account: agentHere } : e)) });
  assert.deepEqual([followForm(found, g).agent, startProblem(found, followForm(found, g)), pickedSetup(found, g)], [2, "", null]);

  // the layer posts its asks for this dialog
  const posted: DialogPageMessage[] = [];
  const shown = new Shown({ post: (m) => posted.push(m), changed() {}, now: () => 0, visible: () => true, holdFocus: () => () => undefined, boxOpened: () => undefined });
  shown.told({ type: "dialog", dialog: { kind: "newChat", id: 7, form: f } });
  shown.newChatSetup(shown.newChat!, ask!);
  assert.deepEqual(posted, [{ type: "dialogSetup", id: 7, setup: { agent: 2, account: -1, act: "runner" } }]);
});

// Picked while it isn't installed and its machine's folders weren't known, it has no folder; found there, or allowed to
// run with npx, its newer form has the machine's folders: the newest is picked, and Start can go
test("a missing agent found, or run with npx, while it's picked: its newest folder is picked and Start can go", () => {
  const unknown = missing.map((e, i) => (i === 2 ? { ...e, account: { ...e.account!, folders: [], home: null, other: "type" as const, homeDir: "" } } : e));
  const g = withAgent(form({ agents: unknown }), initialState(form({ agents: unknown })), 2);
  assert.deepEqual(g.folder, { kind: "none" }, "nothing to pick a folder in yet");
  const found = form({ agents: missing.map((e, i) => (i === 2 ? { ...e, ready: true, why: "", command: "/usr/bin/gemini", account: agentHere } : e)) });
  const npx = form({ agents: missing.map((e, i) => (i === 2 ? { ...e, ready: true, why: "", command: "npx -y @google/gemini-cli@0.73.0 --acp", account: agentHere } : e)) });
  for (const now of [found, npx]) {
    const s = followForm(now, g, form({ agents: unknown }));
    assert.deepEqual([s.agent, s.folder, folderLabel(agentHere, s)?.text, startProblem(now, s)], [2, { kind: "listed", index: 0 }, "~/app", ""]);
  }
  const bare = form({ agents: missing.map((e, i) => (i === 2 ? { ...e, ready: true, why: "", account: { ...agentHere, folders: [] } } : e)) });
  assert.deepEqual(followForm(bare, g).folder, { kind: "none" }, "no folder known there either: still none");
  const picked = { ...g, folder: { kind: "home" as const } };
  assert.deepEqual(followForm(found, picked).folder, { kind: "home" }, "one picked: it stays");
});

test("Claude where claude isn't installed: with no account, its own entry's ways; on an account, that account's", () => {
  const text = "Claude Code isn't installed on this computer.";
  const setup: NewChatSetup = { text, install: "command" };
  const none = form({ accounts: [], agents: [claudeAgent(text, setup), missing[1]] });
  const s = initialState(none);
  assert.deepEqual([pickedSetup(none, s), startProblem(none, s), agentChoices(none, s)[0].problem], [setup, text, ""], "Claude can be picked back");
  assert.deepEqual(setupAsk(none, s, "install"), { agent: 0, account: -1, act: "install" });
  assert.equal(setupAskOf({ agent: 0, account: -1, act: "runner" }, none), null, "never npx for Claude");
  const on = form({ accounts: [{ ...here, blocked: "Can't start a chat in a terminal", setup }] });
  assert.deepEqual(setupAsk(on, initialState(on), "check"), { agent: 0, account: 0, act: "check" });
  assert.deepEqual(setupAskOf({ agent: 0, account: 0, act: "check" }, on)?.setup, setup);
});

test("Claude's accounts told again in another order: the one picked stays picked", () => {
  const was = form();
  const s = { ...initialState(was), account: 2 };
  const now = form({ accounts: [lab, here, { ...here, label: "personal · Pro" }] });
  assert.equal(followForm(now, s, was).account, 0, "lab, where it is now");
  assert.equal(followForm(form({ accounts: [here] }), s, was).account, 0, "gone: the first");
  assert.equal(followForm(was, s, was).account, 2, "the same list: as it was");
});
