// The app's New chat dialog as its page keeps it (webview/util/newChat.ts, and the layer's state: util/dialogState.ts):
// what's preselected, what Start waits for, an account switched, and the one answer it gives the core, which takes it
// (core/src/shared/newChat.ts answerOf). VS Code never gets one.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DialogPageMessage } from "../../core/src/shared/dialogs";
import { answerOf, type NewChatAccount, type NewChatForm } from "../../core/src/shared/newChat";
import { NEW_CHAT_EFFORTS } from "../../core/src/shared/pane";
import { Shown } from "../webview/util/dialogState";
import {
  answerFor, chipText, folderLabel, initialState, laterChoices, menuStep, placeHint, placeShown, startProblem, withAccount,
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
  account: 0, fixed: false, place: "talpy", model: "opus", effort: "xhigh", mode: "",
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
// false), the folder Choose a folder… picked is taken once, and Start answers once and gives the keyboard back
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
