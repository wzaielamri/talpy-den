// The app's New Chat dialog as its page keeps it (webview/util/newChat.ts, and the layer's state: util/dialogState.ts):
// what's preselected, what Start waits for, another agent or machine picked, its models, and the one answer it gives the
// core, which takes it (core/src/shared/newChat.ts answerOf). VS Code never gets one.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CLAUDE_OPTIONS, NOTHING_SET } from "../../core/src/shared/agentOptions";
import type { DialogPageMessage } from "../../core/src/shared/dialogs";
import { answerOf, entryId, starOf, type NewChatAccount, type NewChatEntry, type NewChatForm } from "../../core/src/shared/newChat";
import { newChatForm } from "../dev/newChatForm";
import { choiceRows, firstActive, menuKey, rowAt } from "../webview/components/ChoiceMenu";
import { Shown } from "../webview/util/dialogState";
import {
  accountOf, agentRows, answerFor, chipsOf, entryOf, folderLabel, followForm, initialState, laterChoices, menuStep, nextForm, noneReady, optionRows, picked, placeHint, placeShown, searchHint, settingRows, startProblem,
  taskHint, withEntry, withMachine, WORDS,
} from "../webview/util/newChat";

const places: NewChatAccount["places"] = [
  { place: "talpy", hint: "talpy", task: "talpy with a task" },
  { place: "terminal", hint: "terminal", task: "terminal with a task" },
];
const here: NewChatAccount = {
  folders: [
    { path: "/home/me/app", short: "~/app", talpy: "", background: true },
    { path: "/home/me/notes", short: "~/notes", talpy: "a terminal instead", background: false },
  ],
  home: { path: "/home/me", short: "~", talpy: "a terminal instead", background: false },
  other: "choose", homeDir: "/home/me", otherTalpy: "", otherBackground: true,
  places, off: [], needsTask: "", limit: "", later: true,
};
const lab: NewChatAccount = {
  ...here, folders: [], home: { path: "", short: "~", talpy: "a terminal instead", background: false },
  other: "type", otherTalpy: "a terminal there", otherBackground: false, places: places.slice(1),
};
// (another agent's: Talpy Chat alone, now alone)
const agentHere: NewChatAccount = {
  ...here, folders: here.folders.map((f) => ({ ...f, talpy: "", background: false })), home: { path: "/home/me", short: "~", talpy: "", background: false },
  otherBackground: false, places: [{ place: "talpy", hint: "now", task: "now with the task" }], later: false,
};
const starts = { model: "opus", effort: "xhigh", mode: "" };
const claude = (machine: string, name: string, account: NewChatAccount, isDefault = false): NewChatEntry =>
  ({ id: entryId(machine, name), agent: "claude-code", name, machine, isDefault, account, options: CLAUDE_OPTIONS, starts, starred: [] });
const WORK = entryId("", "Claude (work)");
const COPILOT = entryId("", "acp:github-copilot-cli");
const GEMINI = entryId("lab", "acp:gemini");
const copilot: NewChatEntry = {
  id: COPILOT, agent: "acp:github-copilot-cli", name: "GitHub Copilot", machine: "", isDefault: false, account: agentHere,
  options: { models: ["gpt-5", "gpt-5-mini"].map((m) => ({ value: m, label: m })), efforts: [], modes: [{ value: "plan", label: "Plan" }] },
  starts: { model: "gpt-5", effort: "", mode: "" }, starred: [],
};
const gemini: NewChatEntry = { ...copilot, id: GEMINI, agent: "acp:gemini", name: "Gemini CLI", machine: "lab", account: { ...agentHere, folders: [], home: null, other: "type" }, options: { models: [], efforts: [], modes: [] }, starts: { ...NOTHING_SET } };
const form = (change: Partial<NewChatForm> = {}): NewChatForm => ({
  title: "New Chat", plan: false, task: "", machines: [{ id: "", label: "This computer", note: "" }, { id: "lab", label: "lab", note: "" }],
  entries: [claude("", "Claude (work)", here, true), claude("", "Claude (personal)", here), copilot, claude("lab", "Claude (work)", lab, true), gemini],
  entry: WORK, machine: "", fixed: false, place: "talpy", ...change,
});
const only = (account: NewChatAccount) => form({ entries: [claude("", "Claude (work)", account, true)] });

test("the newest folder is preselected; with none known yet, none, and Start waits for one", () => {
  const f = form();
  const s = initialState(f);
  assert.deepEqual([s.folder, folderLabel(here, s)?.text, startProblem(f, s), s.model, s.effort], [{ kind: "listed", path: "/home/me/app" }, "~/app", "", "opus", "xhigh"]);
  const bare = only({ ...here, folders: [] });
  const none = initialState(bare);
  assert.deepEqual(none.folder, { kind: "none" });
  assert.equal(startProblem(bare, none), WORDS.noFolder);
  assert.equal(startProblem(bare, { ...none, folder: { kind: "home" } }), "", "Home will do");
  assert.equal(startProblem(bare, { ...none, folder: { kind: "chosen", path: "/srv/new" } }), "");
  assert.equal(folderLabel(here, { ...none, folder: { kind: "chosen", path: "/home/me/new" } })?.text, "~/new");
});

test("asked for in the home folder, it opens on Home, and stays there for another agent of that machine", () => {
  const f = form({ entries: form().entries.map((e) => (e.machine ? e : { ...e, account: { ...e.account, opensHome: true as const } })) });
  const s = initialState(f);
  assert.deepEqual([s.folder, folderLabel(here, s), startProblem(f, s)], [{ kind: "home" }, { text: WORDS.home, home: true }, ""]);
  assert.deepEqual(withEntry(f, s, COPILOT).folder, { kind: "home" });
  const first = form({ entries: [], entry: "" });
  assert.deepEqual(followForm(f, initialState(first), first).folder, { kind: "home" }, "its machine answered after it opened");
  const bare = only({ ...here, folders: [], opensHome: true });
  assert.deepEqual([initialState(bare).folder, followForm(bare, { ...initialState(bare), folder: { kind: "none" } }, bare).folder], [{ kind: "home" }, { kind: "home" }]);
});

test("a typed folder is a full path or one in the host's home; the answer passes the core's check", () => {
  const f = form();
  const s = withMachine(f, initialState(f), "lab");
  assert.deepEqual([entryOf(f, s)?.name, s.folder], ["Claude (work)", { kind: "none" }], "the same account there, no folder known yet");
  assert.ok(startProblem(f, { ...s, folder: { kind: "typed", text: "project" } }));
  const typed = { ...s, folder: { kind: "typed" as const, text: "~/project" } };
  assert.deepEqual([startProblem(f, typed), folderLabel(lab, typed)?.text, placeShown(lab, typed)], ["", "~/project", "terminal"]);
  assert.deepEqual(answerOf(answerFor(f, typed, true), f), answerFor(f, typed, true));
});

test("Talpy Chat's line says why a folder opens in a terminal instead; with a task, what happens then", () => {
  const f = form();
  const s = initialState(f);
  assert.deepEqual(placeHint(f, s), { hint: "talpy", note: "" });
  assert.deepEqual(placeHint(f, { ...s, folder: { kind: "listed", path: "/home/me/notes" } }), { hint: "talpy", note: "a terminal instead" });
  assert.deepEqual(placeHint(f, { ...s, place: "terminal", folder: { kind: "listed", path: "/home/me/notes" } }), { hint: "terminal", note: "" });
  assert.equal(placeHint(f, { ...s, task: "Fix it" }).hint, "talpy with a task");
});

test("one list of agents for the machine picked, the default marked; another one keeps the folder, and starts with its own", () => {
  const f = form();
  const s = { ...initialState(f), folder: { kind: "listed" as const, path: "/home/me/notes" }, place: "terminal" as const };
  assert.deepEqual(agentRows(f, s).map((r) => [r.name, r.detail, r.checked]), [["Claude (work)", "Default", true], ["Claude (personal)", "", false], ["GitHub Copilot", "", false]]);
  const c = withEntry(f, s, COPILOT);
  assert.deepEqual([c.folder, c.model, c.effort, c.mode, placeShown(accountOf(f, c), c)], [{ kind: "listed", path: "/home/me/notes" }, "gpt-5", "", "", "talpy"]);
  assert.deepEqual([laterChoices(f, c), startProblem(f, c), startProblem(f, c, "background")], [[], "", WORDS.noPlace]);
  assert.deepEqual([taskHint(f, c), taskHint(f, s)], ["What should GitHub Copilot do? (optional)", "What should Claude do? (optional)"]);
  const server = form({ entries: [{ ...copilot, agent: "acp:server-0123456789abcdef", name: "Work models (OpenCode)" }], entry: COPILOT });
  assert.equal(taskHint(server, initialState(server)), "What should Work models do? (optional)", "a model server's: its own name");
  const go = answerFor(f, { ...c, task: "Fix it", mode: "plan" }, true);
  assert.deepEqual(go, { go: true, machine: "", entry: COPILOT, task: "Fix it", folder: { kind: "listed", path: "/home/me/notes" }, place: "talpy", when: "now", model: "gpt-5", effort: "", mode: "plan" });
  assert.deepEqual(answerOf(go, f), go);
  // back to Claude: where it opens is as it was; a plan's stays
  assert.equal(placeShown(here, withEntry(f, c, WORK)), "terminal");
  assert.equal(withEntry(form({ fixed: true }), s, COPILOT).entry, WORK);
  // gone by the time it's answered (a newer form), or something it doesn't offer: not taken
  assert.equal(answerOf(go, form({ entries: f.entries.slice(0, 2) })), null);
  assert.equal(answerOf({ ...go, model: "opus" }, f), null);
});

test("another machine: the same agent there, else the default one; nothing ready there says so, with Add Agent… for it", () => {
  const f = form({ machines: [...form().machines, { id: "box", label: "box", note: "" }, { id: "far", label: "far", note: "Checking…" }] });
  const s = initialState(f);
  assert.deepEqual([withMachine(f, s, "lab").entry, withMachine(f, withEntry(f, s, COPILOT), "lab").entry], [entryId("lab", "Claude (work)"), entryId("lab", "Claude (work)")]);
  assert.equal(withMachine(f, withEntry(f, withMachine(f, s, "lab"), GEMINI), "").entry, WORK);
  const box = withMachine(f, s, "box");
  assert.deepEqual([box.entry, noneReady(f, box), startProblem(f, box), agentRows(f, box)], ["", "No agent is ready on box.", "No agent is ready on box.", []]);
  assert.equal(noneReady(f, withMachine(f, s, "far")), "Checking…");
  const add = answerFor(f, { ...box, task: "Fix it" }, false, "now", true);
  assert.deepEqual([add.add, add.machine, add.task], [true, "box", "Fix it"]);
  assert.deepEqual(answerOf(add, f), { ...add, folder: { kind: "none" }, place: "talpy" });
  assert.equal(answerOf({ ...add, go: true }, f), null);
});

test("another machine where the agent New Chat starts with isn't ready: the first one listed there", () => {
  const two = [{ ...claude("lab", "Claude (personal)", lab), defaultAccount: true as const }, claude("lab", "Claude (work)", lab)];
  const f = form({ entries: [copilot, ...two], entry: COPILOT });
  const s = withMachine(f, initialState(f), "lab");
  assert.equal(s.entry, entryId("lab", "Claude (personal)"));
  // (nothing ready there yet as you picked it: once it answers)
  const before = form({ entries: [copilot], entry: COPILOT });
  assert.equal(followForm(f, withMachine(before, initialState(before), "lab"), before).entry, entryId("lab", "Claude (personal)"));
});

test("a newer form: what you picked stays; its default comes in while you picked nothing", () => {
  const f = form();
  const first = form({ entries: f.entries.slice(0, 2) });
  const s = initialState(first);
  const later = form({ entry: COPILOT });
  assert.equal(followForm(later, s, first).entry, COPILOT, "the default was found meanwhile");
  assert.equal(followForm(later, withEntry(first, s, entryId("", "Claude (personal)")), first).entry, entryId("", "Claude (personal)"), "one picked: it stays");
  // any pick, or a typed task, is one (NewChatDialog.tsx sets it with picked)
  for (const change of [{ task: "Fix it" }, { model: "haiku" }, { effort: "low" }, { mode: "plan" }, { place: "terminal" as const }, { folder: { kind: "listed" as const, path: "/home/me/notes" } }]) {
    const mine = picked(s, change);
    assert.deepEqual(followForm(later, mine, first), mine, Object.keys(change)[0]);
  }
  // nothing yet, then one: its newest folder; a task typed meanwhile stays, and so does the machine
  const empty = form({ entries: [], entry: "" });
  const none = initialState(empty);
  assert.equal(noneReady(empty, none), "No agent is ready on this computer.");
  const needs = "Codex needs its adapter before it can start on this computer. Choose Add Agent… to install it.";
  const bare = { ...empty, machines: empty.machines.map((m) => (m.id ? m : { ...m, needs })) };
  assert.deepEqual([noneReady(bare, none), startProblem(bare, none)], [needs, needs]);
  assert.equal(followForm(empty, none, empty), none);
  assert.deepEqual([followForm(f, none, empty).entry, followForm(f, none, empty).folder], [WORK, { kind: "listed", path: "/home/me/app" }]);
  const typed = picked(none, { task: "Fix it" });
  assert.deepEqual([followForm(f, typed, empty).entry, followForm(f, typed, empty).task], [WORK, "Fix it"]);
  assert.equal(followForm(form({ entries: [gemini], entry: GEMINI, machine: "lab" }), typed, empty).entry, "", "another machine's: not taken");
  // a machine picked, with nothing ready there yet: its default as it comes
  const far = withMachine(first, s, "lab");
  assert.equal(followForm(f, far, first).entry, entryId("lab", "Claude (work)"));
  // an agent asked for that isn't known there yet: nothing else takes its place
  const asked = form({ entry: "", machine: "" });
  assert.deepEqual([initialState(asked).entry, followForm(asked, initialState(asked), asked).entry], ["", ""]);
  // its folders told again in another order: the one picked, by its path; a model starred: what's picked for this chat stays
  const mine = { ...withEntry(f, s, COPILOT), model: "gpt-5-mini" };
  const turned = form({ entries: f.entries.map((e) => (e.id === COPILOT ? { ...e, starred: ["gpt-5"], account: { ...agentHere, folders: [...agentHere.folders].reverse() } } : e)) });
  const told = followForm(turned, mine, f);
  assert.deepEqual([told.folder, told.model], [{ kind: "listed", path: "/home/me/app" }, "gpt-5-mini"]);
  // one no longer listed there stays, as one you chose
  const shorter = form({ entries: f.entries.map((e) => (e.id === COPILOT ? { ...e, account: { ...agentHere, folders: agentHere.folders.slice(1) } } : e)) });
  assert.deepEqual(followForm(shorter, mine, f).folder, { kind: "chosen", path: "/home/me/app" });
});

// Talpy Chat's empty view: each form takes the place of the one before it, and the first one after its page went has what
// was there (kept)
test("drawn in place: as it was left where that's still listed; the next form is empty once Start was pressed", () => {
  const f = form({ inPlace: true });
  const mine = picked({ ...withEntry(f, initialState(f), COPILOT), folder: { kind: "typed", text: "/home/me/new" }, typed: "/home/me/new", mode: "plan" }, { task: "Fix it" });
  const kept = answerFor(f, mine, false);
  assert.deepEqual(initialState({ ...f, task: "Fix it", kept }), mine);
  const without = form({ entries: f.entries.filter((e) => e.id !== COPILOT) });
  assert.deepEqual(initialState({ ...without, task: "Fix it", kept }), { ...initialState(without), task: "Fix it" }, "its agent isn't listed anymore: its task");
  // the next one: after a start, as New Chat opens; else what's picked and typed stays, what isn't offered anymore goes
  const next = form({ entry: COPILOT });
  assert.deepEqual([nextForm(next, mine, f, true), nextForm(next, initialState(f), f, false)], [initialState(next), initialState(next)]);
  assert.deepEqual(nextForm(next, mine, f, false), mine);
  assert.deepEqual(nextForm(without, mine, f, false), { ...initialState(without), task: "Fix it", touched: true });
});

test("the agent picked can't start anymore: it stays, with why, Start off; it's as it was once it can again", () => {
  const f = form();
  const c = picked(withEntry(f, initialState(f), COPILOT), { task: "Fix it", mode: "plan" });
  const away = form({ entries: f.entries.map((e) => (e.id === COPILOT ? { ...e, problem: "This computer didn't answer." } : e)) });
  const gone = followForm(away, c, f);
  assert.deepEqual([gone, startProblem(away, gone), noneReady(away, gone)], [c, "This computer didn't answer.", ""]);
  assert.deepEqual([startProblem(away, gone, "background"), agentRows(away, gone).map((r) => r.name)], ["This computer didn't answer.", ["Claude (work)", "Claude (personal)", "GitHub Copilot"]]);
  assert.deepEqual(agentRows(away, initialState(away)).map((r) => r.name), ["Claude (work)", "Claude (personal)"], "not one to pick meanwhile");
  assert.deepEqual([followForm(f, gone, away), startProblem(f, gone)], [c, ""]);
  // to a machine where the same agent can't start: the default there
  const lab = form({ entries: f.entries.map((e) => (e.id === GEMINI ? { ...e, problem: "lab didn't answer." } : e)) });
  assert.equal(withMachine(lab, { ...withEntry(lab, initialState(lab), COPILOT) }, "lab").entry, entryId("lab", "Claude (work)"));
});

test("another account of the same agent keeps the model, effort and mode picked, where it offers them", () => {
  const f = form();
  const mine = picked(initialState(f), { model: "haiku", effort: "", mode: "plan" });
  const kept = (s: ReturnType<typeof initialState>) => [s.model, s.effort, s.mode];
  assert.deepEqual(kept(withEntry(f, mine, entryId("", "Claude (personal)"))), ["haiku", "", "plan"]);
  assert.deepEqual(kept(withMachine(f, mine, "lab")), ["haiku", "", "plan"], "on another machine too");
  assert.deepEqual(kept(withEntry(f, mine, COPILOT)), ["gpt-5", "", ""], "another agent: what it starts with");
  const other = form({ entries: [copilot, { ...copilot, id: entryId("lab", copilot.agent), machine: "lab", options: { ...copilot.options, modes: [] } }], entry: COPILOT });
  assert.deepEqual(kept(withMachine(other, picked(initialState(other), { model: "gpt-5-mini", mode: "plan" }), "lab")), ["gpt-5-mini", "", ""], "a mode it doesn't offer there: what it starts with");
});

test("a task with no window: only with a task, in a folder Claude trusts; after the limit only at one", () => {
  const f = form();
  const s = initialState(f);
  assert.deepEqual(laterChoices(f, s).map((l) => [l.when, !!l.problem]), [["background", true], ["schedule", true]], "no task yet");
  const task = { ...s, task: "Fix it" };
  assert.deepEqual(laterChoices(f, task).map((l) => [l.when, !!l.problem]), [["background", false], ["schedule", false]]);
  assert.ok(startProblem(f, { ...task, folder: { kind: "listed", path: "/home/me/notes" } }, "background"), "a folder it doesn't trust");
  assert.deepEqual(laterChoices(only({ ...here, limit: "in 1h, at 14:00" }), task).map((l) => l.when), ["background", "queue", "schedule"]);
  // (Claude Code's own tab: neither the folder nor the mode a task with no window would start with shows)
  const tab = only({ ...here, places: [...here.places.filter((p) => p.place !== "panel"), { place: "panel", hint: "", task: "", folder: "app" }] });
  assert.deepEqual([laterChoices(tab, { ...task, place: "panel" }), laterChoices(tab, { ...task, place: "terminal" }).length], [[], 2]);
  assert.equal(startProblem(form({ plan: true }), s, "background"), "", "a plan is a task already");
});

test("what it starts with: a chip for each kind the agent offers, in its words; none known yet, said", () => {
  const f = form();
  const s = initialState(f);
  const texts = (st = s) => chipsOf(f, st).chips.map((c) => c.text);
  assert.deepEqual([texts(), texts({ ...s, effort: "ultracode", mode: "auto" })], [["Opus", "Extra high effort", "Default mode"], ["Opus", "Ultracode", "Auto mode"]]);
  assert.deepEqual(texts(withEntry(f, s, COPILOT)), ["gpt-5", "Default mode"], "no effort: no chip");
  const g = withEntry(f, withMachine(f, s, "lab"), GEMINI);
  assert.deepEqual(chipsOf(f, g), { chips: [], hint: WORDS.afterFirst });
});

test("a long model list: starred first, the default marked, searched by its words; a short one has no search box", () => {
  const server = newChatForm(new URLSearchParams()).entries.find((e) => e.name.startsWith("Work models"))!;
  assert.deepEqual([searchHint("model", server), searchHint("model", copilot), searchHint("effort", { options: CLAUDE_OPTIONS })], ["Search 23 models", "", ""]);
  const rows = optionRows("model", server, "qwen3-coder");
  assert.deepEqual(rows.slice(0, 4).map((r) => [r.label, r.section, r.starred, r.checked, r.detail]), [
    ["qwen3-coder", "Starred", true, true, "Default"], ["gpt-oss-120b", undefined, true, false, ""],
    ["Default model", "All models", undefined, false, "qwen3-coder"], ["deepseek-v3.2", undefined, false, false, ""],
  ]);
  assert.deepEqual(optionRows("model", server, "", "GEMMA 27").map((r) => r.label), ["gemma-4-27b"]);
  assert.deepEqual(optionRows("model", { ...copilot, starts: NOTHING_SET }, "o9").map((r) => [r.label, r.section]), [["Default model", undefined], ["gpt-5", undefined], ["gpt-5-mini", undefined], ["o9", undefined]],
    "one set that it doesn't list anymore is there still");
  const f = form();
  assert.deepEqual(starOf({ entry: COPILOT, model: "gpt-5", on: true }, f), { entry: copilot, model: "gpt-5", on: true });
  assert.deepEqual([starOf({ entry: COPILOT, model: "x", on: true }, f), starOf({ entry: "x", model: "gpt-5", on: true }, f)], [null, null]);
});

test("the models used last: three of them under the starred ones, a starred one or one gone never there, none over a short list", () => {
  const server = { ...newChatForm(new URLSearchParams()).entries.find((e) => e.name.startsWith("Work models"))!, recent: ["qwen3-coder", "model-9", "gone", "gemma-4-27b", "deepseek-v3.2", "model-7"] };
  const sections = (rows: { section?: string; label: string }[]) => {
    const out: [string, string[]][] = [];
    for (const r of rows) r.section !== undefined || !out.length ? out.push([r.section ?? "", [r.label]]) : out.at(-1)![1].push(r.label);
    return out;
  };
  const [starred, recent, all] = sections(optionRows("model", server, ""));
  assert.deepEqual([starred, recent, all[0]], [["Starred", ["qwen3-coder", "gpt-oss-120b"]], ["Recent", ["model-9", "gemma-4-27b", "deepseek-v3.2"]], "All models"]);
  assert.ok(!recent[1].some((m) => all[1].includes(m)), "each once");
  assert.deepEqual(optionRows("model", { ...copilot, recent: ["gpt-5"] }, "").map((r) => r.section), Array(optionRows("model", copilot, "").length).fill(undefined));
  // a running chat's own setting: the same on top, no default; its other settings have neither
  const model = { id: "m", name: "Model", category: "model", type: "select" as const, value: "m3", options: Array.from({ length: 9 }, (_, i) => ({ value: `m${i}`, name: `Model ${i}` })) };
  assert.deepEqual(sections(settingRows(model, "m3", { starred: ["m8", "elsewhere"], recent: ["m3", "m8", "m1"] })),
    [["Starred", ["Model 8"]], ["Recent", ["Model 3", "Model 1"]], ["All models", ["Model 0", "Model 2", "Model 4", "Model 5", "Model 6", "Model 7"]]]);
  assert.deepEqual(settingRows(model, "m3", undefined).filter((r) => r.checked).map((r) => r.label), ["Model 3"]);
  assert.deepEqual(settingRows({ ...model, category: "mode", options: model.options.slice(0, 2) }, "other", { starred: ["m1"], recent: [] }).map((r) => [r.label, r.section, r.starred, r.checked]),
    [["other", undefined, undefined, true], ["Model 0", undefined, undefined, false], ["Model 1", undefined, undefined, false]], "what it's set to is among them");
  assert.deepEqual(settingRows(model, "gone", undefined).filter((r) => r.detail).map((r) => [r.label, r.detail]), [["gone", "Not offered anymore"]]);
});

// (an agent's own default: "Default" as its mode is called there says nothing under "Default mode")
test("the agent's own default is first in each list, named alike for Claude and every other, its line saying whose or which", () => {
  const first = (kind: "model" | "effort" | "mode", e: NewChatEntry, starts = NOTHING_SET) => optionRows(kind, { ...e, starts }, "").map((r) => [r.value, r.label, r.detail])[0];
  const claudes = form().entries[0];
  assert.deepEqual((["model", "effort", "mode"] as const).map((k) => first(k, claudes)), [["", "Default model", "Claude's own"], ["", "Default effort", "Claude's own"], ["", "Default mode", "Claude's own"]]);
  assert.deepEqual((["model", "effort", "mode"] as const).flatMap((k) => optionRows(k, claudes, "").slice(1).filter((r) => !r.value)), []);
  const modes = (detail: string) => ({ ...copilot, options: { ...copilot.options, modes: [{ value: "", label: "Default mode", detail }, { value: "default", label: "Default" }, { value: "plan", label: "Plan" }] } });
  assert.deepEqual([first("mode", copilot), first("mode", modes("Default")), first("mode", modes("Plan"))], [["", "Default mode", ""], ["", "Default mode", ""], ["", "Default mode", "Plan"]]);
  assert.deepEqual(optionRows("mode", { ...copilot, starts: { ...NOTHING_SET, mode: "plan" } }, "").map((r) => [r.label, r.detail]), [["Default mode", ""], ["Plan", "Default"]], "one you set is marked");
});

test("a starred model the agent doesn't offer anymore: last under Starred, saying so, its star there to take off, never picked", () => {
  const server = { ...copilot, starred: ["old-one", "gpt-5-mini"] };
  assert.deepEqual(optionRows("model", server, "gpt-5").map((r) => [r.label, r.section, r.starred, r.detail]), [
    ["gpt-5-mini", "Starred", true, ""], ["old-one", undefined, true, "Not offered anymore"], ["Default model", "All models", undefined, ""], ["gpt-5", undefined, false, "Default"],
  ]);
  assert.deepEqual(optionRows("model", server, "gpt-5", "old").map((r) => [r.label, r.section]), [["old-one", "Starred"]]);
  assert.deepEqual(optionRows("model", { ...gemini, starred: ["old-one"] }, "").map((r) => r.label), ["Default model"], "what it offers isn't known yet");
  const stars: [string, boolean][] = [];
  const rows = choiceRows("model", server, "gpt-5", "", () => undefined, (model, on) => stars.push([model, on]));
  assert.deepEqual(rows.map((r) => r.problem), [undefined, "Not offered anymore", undefined, undefined]);
  // (the keyboard gets to it for its star; a search starts on one that can be picked, where there is one)
  let at = 0;
  const key = (k: string, more = {}) => menuKey({ key: k, code: "", altKey: false, preventDefault() {}, ...more } as unknown as KeyboardEvent, rows, at, true, { move: (to) => (at = to), pick: () => undefined, close: () => undefined });
  key("ArrowDown");
  key("s", { altKey: true, code: "KeyS" });
  assert.deepEqual([at, stars, firstActive(rows.slice(1), "first"), firstActive(rows.slice(1, 2), "first")], [1, [["old-one", false]], 1, 0]);
  // (one set, picked now: as before)
  assert.deepEqual(choiceRows("model", { ...server, starts: { ...NOTHING_SET, model: "old-one" } }, "old-one", "", () => undefined, () => undefined).map((r) => [r.label, r.checked, r.problem]).slice(0, 2),
    [["gpt-5-mini", false, undefined], ["old-one", true, undefined]]);
  assert.deepEqual(starOf({ entry: COPILOT, model: "old-one", on: false }, form({ entries: [server] })), { entry: server, model: "old-one", on: false });
});

test("a very long model list: 200 of it listed, the one picked and the starred ones among them, the rest counted; its search finds them all", () => {
  const server = newChatForm(new URLSearchParams("models=1000")).entries.find((e) => e.name.startsWith("Work models"))!;
  assert.equal(searchHint("model", server), "Search 1000 models");
  let rows = optionRows("model", { ...server, starred: ["model-900"] }, "model-950");
  assert.deepEqual([rows.length, rows[0].label, rows.at(-1)?.label, rows.at(-1)?.checked, rows.at(-1)?.rest], [201, "model-900", "model-950", true, 800]);
  assert.equal(rows.filter((r) => r.rest).length, 1);
  rows = optionRows("model", server, "", "model-99");
  assert.deepEqual([rows.map((r) => r.label).slice(-2), rows.at(-1)?.rest], [["model-998", "model-999"], undefined]);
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
  shown.chooseFolder(n, f.entry);
  const chosen = { machine: "", path: "/srv/new" };
  shown.told({ type: "dialogUpdate", id: 1, chosen });
  assert.deepEqual([posted, n.chosen, n.told], [[{ type: "dialogChoose", id: 1, entry: f.entry }], chosen, 1]);
  // a newer form (another machine answered): the dialog draws it, the folder taken stays taken
  const newer = form({ entries: f.entries.slice(0, 2) });
  shown.told({ type: "dialogUpdate", id: 1, form: newer });
  assert.deepEqual([shown.newChat === n, n.d.form, n.chosen, n.told], [true, newer, chosen, 1]);
  shown.told({ type: "dialogUpdate", id: 9, form: f });
  assert.equal(n.d.form, newer, "another dialog's: not this one's");
  // a model starred goes to the core, for this dialog
  shown.newChatStar(n, { entry: COPILOT, model: "gpt-5", on: true });
  assert.deepEqual(posted.splice(1), [{ type: "dialogStar", id: 1, star: { entry: COPILOT, model: "gpt-5", on: true } }]);
  // the task typed so far, too
  shown.newChatTyped(n, "Fix");
  shown.newChatTyped({ ...n }, "another's");
  shown.newChatTyped(n, "Fix", { ...answerFor(f, initialState(f), false), used: true }); // (one drawn in place: its whole answer)
  assert.deepEqual(posted.splice(1), [{ type: "dialogValue", id: 1, value: "Fix" },
    { type: "dialogValue", id: 1, value: "Fix", newChat: { ...answerFor(f, initialState(f), false), used: true } }]);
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

// Alt+S on a model moves its row to the starred ones: the cursor goes with it, so Enter picks the model it was on
test("a menu's cursor stays on its row as the rows change", () => {
  const rows = (starred: string[]) => choiceRows("model", { options: { models: ["a", "b", "c", "d"].map((m) => ({ value: m, label: m })), efforts: [], modes: [] }, starts: NOTHING_SET, starred }, "", "", () => undefined, () => undefined);
  const cursor = rows([])[3].key;
  assert.deepEqual([rows([])[rowAt(rows([]), cursor)].label, rows(["c"])[rowAt(rows(["c"]), cursor)].label, rowAt(rows([]), "x")], ["c", "c", -1]);
});
