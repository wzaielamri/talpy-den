// Old chats (core/src/oldChats.ts, shared/oldChats.ts): the setting's choices and words, a change asked first, whether
// to keep every chat asked once, the page's asks, and the other agents' chats deleted beside Claude's. cleanup.py is a
// stand-in here (its own tests are Python's), and so is what deletes the others' (acpDeleteChats.test.ts).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import { askToKeep, cleaningText, OldChats, storedAsk, storedOf, type StoredTold } from "../src/oldChats";
import { settingsOf } from "../src/settings";
import {
  type AgentsRun, backText, choiceOf, choiceText, cleanupOf, cleanupText, keepsNotes, oldChatsChoice, overridesNote, rowName, rowsShown, runText, sentence, sizeText, STORES, staysText, totalOf, type StoredRow,
} from "../src/shared/oldChats";
import { FakeHost } from "./fakeHost";
import { repoPath } from "./support/repo";

const settle = () => new Promise((r) => setTimeout(r, 5));

// The window's session over a cleanup.py that answers by its first argument; asked: every call; old: what a run of the
// other agents' chats does (none: nothing there), ran: each one asked for
function world(answers: Record<string, (args: string[]) => Record<string, unknown> | null>, old?: (machine: string, days: number) => AgentsRun, open: string[] = []) {
  const host = new FakeHost();
  host.setFocused(true);
  host.environment.variables = {};
  const asked: string[][] = [];
  const backend = { cleanup: async (args: string[]) => (asked.push(args), answers[args[0]]?.(args) ?? null) };
  const ran: [string, number][] = [], by: number[] = [], daily: boolean[] = []; // (by: the choice each went by)
  const deleter = { old: async (machine: string, days: number, choice: number, d = false) => (ran.push([machine, days]), by.push(choice), daily.push(d), old?.(machine, days) ?? { ok: true, agents: [] }) };
  const chats = new OldChats({ host, backend, settings: settingsOf(host), demo: () => false, open: (m) => (m === "lab" ? open : []), deleter: () => deleter,
    on: () => [{ host: null, label: "This computer", container: false }, { host: "lab", label: "lab", container: false }] });
  return { host, asked, backend, chats, ran, by, daily };
}

test("the setting's choices and cleanup.py's, both ways, an older version's too", () => {
  for (const [choice, days, kept] of [["notSet", 30, { mode: "claude", days: 0 }], ["forever", 30, { mode: "talpy", days: 3649 }],
    ["365", 30, { mode: "talpy", days: 365 }], ["custom", 45, { mode: "talpy", days: 45 }]] as const) {
    assert.deepEqual(cleanupOf(choice, days), kept);
    assert.equal(choiceOf(kept), choice);
  }
  assert.deepEqual([oldChatsChoice("claude"), oldChatsChoice("talpyDen"), oldChatsChoice("90"), oldChatsChoice(7)], ["notSet", "custom", "90", "notSet"]);
});

test("what a run deletes, in a sentence", () => {
  assert.equal(cleanupText({}), "");
  assert.equal(sentence(cleanupText({ chats: 3, backgroundChats: 1, files: 12, plans: 1, bytes: 432 * 1024 * 1024 })),
    "Deletes 3 chats, 1 background chat and 12 other files (432.0 MB), and moves 1 plan to the Trash.");
  assert.equal(cleanupText({ plans: 2 }, true), "moved 2 plans to the Trash");
  assert.deepEqual([sizeText(500), sizeText(3 * 1024 ** 3)], ["0 KB", "3.0 GB"]);
  assert.equal(choiceText("custom", 1), "Chats that haven't been used for 1 day are deleted once a day. Starred, archived, open and queued chats are kept.");
  assert.equal(overridesNote([]), "");
  assert.match(overridesNote([{ path: "~/repo/.claude/settings.json", days: 7 }]), /because of ~\/repo\/\.claude\/settings\.json \(7 days\)\. To keep them, raise or remove cleanupPeriodDays there\.$/);
});

test("the last cleanup: what it deleted, or why it didn't finish", () => {
  const when = (ms: number) => `t${ms}`;
  assert.equal(runText(null, when), "");
  assert.equal(runText({ ok: true, at: 1, mode: "talpy", chats: 1, bytes: 2048 }, when), "Last cleanup t1: deleted 1 chat (2 KB).");
  assert.equal(runText({ ok: true, at: 1, mode: "talpy" }, when), "Last cleanup t1: nothing to delete.");
  assert.equal(runText({ ok: true, at: 1, mode: "claude" }, when), "");
  assert.equal(runText({ ok: false, at: 2, message: "lab didn't answer" }, when), "The last cleanup (t2) didn't finish: lab didn't answer.");
  // (with the other agents' part of it, and why some of theirs stayed)
  const others: AgentsRun = { ok: true, at: 3, agents: [{ agent: "codex-acp", name: "Codex", chats: 2, bytes: 2048, stay: { refused: 1, starred: 4 } }, { agent: "goose", name: "goose", chats: 0, bytes: 0, stay: { running: 2 } }] };
  assert.equal(runText({ ok: true, at: 1, mode: "talpy", chats: 1, bytes: 2048 }, when, others),
    "Last cleanup t3: deleted 3 chats (4 KB). 1 Codex chat stayed: Codex didn't delete it. 2 goose chats stayed: goose was running, and may have had them open.");
  assert.equal(runText(null, when, { ...others, ok: false, message: "the stars can't be read" }), "The last cleanup (t3) didn't finish: the stars can't be read.");
  // (a machine's chats that stay by a longer choice than this computer's: whose it is)
  assert.equal(runText({ ok: true, at: 1, mode: "talpy", longer: { days: 3649, by: "there" } }, when, null, "lab"),
    "Last cleanup t1: nothing to delete. Chats on lab are kept until you delete them, as its own Old chats setting says.");
  assert.equal(runText(null, when, { ok: true, at: 1, agents: [], longer: { days: 365, by: "another" } }),
    "Last cleanup t1: nothing to delete. Chats on this computer are kept for 1 year, as the Old chats setting on another computer says.");
  assert.match(runText({ ok: true, at: 1, mode: "talpy", longer: { days: 3649, by: "another", name: "build-server" } }, when), /as the Old chats setting on build-server says\.$/);
  assert.match(runText({ ok: true, at: 1, mode: "talpy", longer: { days: 90, by: "another", name: "build-server", since: new Date(2026, 10, 3, 12).getTime() } }, when),
    /are kept for 90 days, as the Old chats setting on build-server says\. That computer was last heard from on 3 Nov\.$/);
});

test("the table: agents by name, an account named where there are several", () => {
  const rows: StoredRow[] = [{ agent: "goose", name: "goose", chats: 1, bytes: 1, keeps: "Why." }, { agent: "claude", account: "work", chats: 2, bytes: 2 },
    { agent: "claude", account: "home", chats: 3, bytes: 3 }, { agent: "codex-acp", name: "Codex", chats: 4, bytes: 4, keeps: "Why." }];
  assert.deepEqual(rowsShown(rows).map((r) => rowName(r, rows)), ["Claude (work)", "Claude (home)", "Codex", "goose"]);
  assert.equal(rowName({ agent: "claude", account: "work", chats: 2, bytes: 2 }, [rows[1]]), "Claude");
  assert.deepEqual(totalOf(rows), { chats: 10, bytes: 10 });
  assert.deepEqual(keepsNotes(rows), ["goose and Codex: Why."]);
  assert.deepEqual(keepsNotes([{ ...rows[0], keeps: undefined, database: true }, { ...rows[3], unread: "locked" }, { agent: "gemini", name: "Gemini CLI", chats: 1, bytes: 1, cleans: 30 }]), [
    "Codex: The chats can't be read (locked).",
    "Gemini CLI still deletes chats that haven't been used for 30 days: Talpy Den couldn't change its settings. To keep them, set general.sessionRetention.enabled to false there.",
    "goose: All chats are in one database. Deleting some makes room for new ones, but the file stays as large."]);
  assert.deepEqual([1, 2].flatMap((undated) => keepsNotes([{ ...rows[3], keeps: undefined, undated }])), [
    "Codex: 1 chat is kept because Talpy Den couldn't read when it was last used.", "Codex: 2 chats are kept because Talpy Den couldn't read when they were last used."]);
});

test("old chats that stay for their files' times are counted, every agent's", () => {
  const others = [{ agent: "codex-acp", chats: 0, back: 2 }, { agent: "goose", chats: 1, back: 1 }, { agent: "github-copilot-cli", chats: 0, back: 4 }];
  const told = storedOf({ ...STORED, unused: [{ days: 90, chats: 0, back: 1, others }, { days: 30, chats: 0, others: others.slice(0, 1) }, { days: 365, chats: 3, others: [] }] }, ["goose"])!;
  assert.deepEqual(told.unused.map((u) => [u.back, u.by?.length]), [[4, 2], [2, undefined], [0, undefined]]);
  assert.deepEqual(told.unused.map(backText), [
    "4 chats not used for 90 days are kept: their files were restored, or changed in another way (their permissions, for example), within that time.",
    "2 chats not used for 30 days are kept: their files were restored, or changed in another way (their permissions, for example), within that time.", ""]);
});

// What cleanup.py says of a chat that stays, and the agents it counts, are the words' here too
test("every reason and agent of cleanup.py has its words", () => {
  const py = fs.readFileSync(repoPath("package", "contents", "code", "stores.py"), "utf8");
  const names = /^NAMES = [\s\S]*?\)\)\)/m.exec(py)![0];
  assert.deepEqual([...names.matchAll(/\("([\w-]+)", /g)].map((m) => m[1]).sort(), Object.keys(STORES).sort());
  for (const why of ["open", "work", "running", "unsure", "schedule", "pinned", "unread", "missing", "older"]) assert.notEqual(staysText(why, "goose"), staysText("", "goose"), why);
});

// (this computer's chats as cleanup.py --stored counts them: 5 of Claude's and 2 of Codex's not used for 90 days)
const STORED = {
  ok: true, unused: [{ days: 90, chats: 5, bytes: 1048576, others: [{ agent: "codex-acp", chats: 2, bytes: 1048576 }, { agent: "github-copilot-cli", chats: 9, bytes: 9 }, { agent: "goose", chats: 4, bytes: 0 }] }],
  rows: [{ agent: "claude", account: "work", chats: 5, bytes: 1 }, { agent: "codex-acp", name: "Codex", chats: 2, bytes: 2 }, { agent: "github-copilot-cli", name: "GitHub Copilot", chats: 9, bytes: 3, cant: "never" },
         { agent: "goose", name: "goose", chats: 4, bytes: 4, cant: "ask", database: true }],
};

const LONGER = { ...STORED, unused: [{ ...STORED.unused[0], longer: { days: 365, by: "another" } }] };

test("a limit is asked first with what it deletes of each agent's; not confirmed, the setting is put back", async () => {
  let kept: Record<string, unknown> = { ok: true, mode: "claude", days: 30 };
  const w = world({ "--setting": () => kept, "--status": () => ({ ok: true, preview: { chats: 5, bytes: 1048576 } }), "--stored": (a) => (a.includes("--daily") ? LONGER : STORED),
    "--set": (a) => (kept = { ok: true, mode: a[1], days: Number(a[2]), every: a.includes("--every") }), "--others-due": () => ({ ok: true, due: ["", "lab"], days: 90 }) });
  w.host.values.set("oldChats", "90");
  w.host.answer.message = () => undefined;
  w.chats.changed(["oldChats"]);
  await settle();
  assert.equal(w.host.recorded.messages[0].text, "Delete chats that haven't been used for 90 days?");
  assert.match(w.host.recorded.messages[0].options!.detail!, /^On this computer, this deletes 7 chats \(2\.0 MB\) now: Claude Code 5, Codex 2\. .* for every agent, .* Deleted chats can't be restored\. Starred, archived, open and queued chats are kept\. Chats on this computer are kept for 1 year, as the Old chats setting on another computer says\.$/);
  assert.equal(w.host.values.get("oldChats"), "notSet");
  assert.ok(!w.asked.some((a) => a[0] === "--set"));

  w.host.values.set("oldChats", "90");
  w.host.answer.message = () => "Delete";
  w.chats.changed(["oldChats"]);
  await settle();
  assert.deepEqual([kept.mode, kept.days, kept.every], ["talpy", 90, true]);
  assert.deepEqual([w.ran, w.daily], [[["", 90], ["lab", 90]], [true, true]], "the other agents' go at once too, on each machine where it's due");
  assert.deepEqual(w.asked.filter((a) => a[0] === "--others-due" || a[0] === "--others-ran").map((a) => [a[0], ...a.slice(2)]), [["--others-due", "lab"], ["--others-ran"], ["--others-ran", "--host", "lab"]]);
  // (Keep all, and a longer limit, delete nothing sooner: not asked)
  const before = w.host.recorded.messages.filter((m) => m.options?.modal).length;
  w.host.values.set("oldChats", "forever");
  w.chats.changed(["oldChats"]);
  await settle();
  assert.equal(kept.days, 3649);
  assert.equal(w.host.recorded.messages.filter((m) => m.options?.modal).length, before);
  // (Not set again: asked only with what the agents would delete by themselves then)
  w.host.answer.message = () => undefined;
  w.host.values.set("oldChats", "notSet");
  w.chats.changed(["oldChats"]);
  await settle();
  assert.equal(w.host.values.get("oldChats"), "notSet", "nothing at risk: taken unasked");
  assert.equal(kept.mode, "claude");
});

test("not set again: asked with what Claude Code and Gemini CLI delete by themselves then", async () => {
  const w = world({ "--setting": () => ({ ok: true, mode: "talpy", days: 3649, every: true }),
    "--status": () => ({ ok: true, preview: {}, claudeRisk: { days: 30, chats: 3, plans: 1 }, geminiRisk: { days: 30, chats: 2 } }) });
  w.host.answer.message = () => undefined;
  w.host.values.set("oldChats", "notSet");
  w.chats.changed(["oldChats"]);
  await settle();
  assert.match(w.host.recorded.messages[0].options!.detail!,
    /\n\nClaude Code deletes chats that haven't been used for 30 days: 3 chats and 1 plan\.\nGemini CLI deletes chats that haven't been used for 30 days: 2 chats\.\n\n/);
  assert.deepEqual([w.host.values.get("oldChats"), w.asked.some((a) => a[0] === "--set")], ["forever", false]);
});

test("a choice for Claude's chats alone deletes no other agent's till it's applied to every agent, asked first", async () => {
  let kept: Record<string, unknown> = { mode: "talpy", days: 90, every: false };
  const w = world({ "--setting": () => ({ ok: true, ...kept }), "--stored": () => ({ ...STORED, setting: kept }), "--status": () => ({ ok: true, preview: {} }),
    "--set": (a) => (kept = { ok: true, mode: a[1], days: Number(a[2]), every: a.includes("--every") }), "--others-due": () => (kept.every ? { ok: true, due: [""], days: 90 } : { ok: true, due: [] }) });
  w.host.values.set("oldChats", "90");
  const told: StoredTold[] = [];
  const hear = (ask: unknown) => w.chats.hear(storedAsk(ask)!, (m) => told.push(m));
  await w.chats.daily();
  await hear({ type: "storedChats", act: "load", host: null });
  assert.deepEqual([told.at(-1)!.claudeOnly, w.ran], [true, []]);
  await hear({ type: "storedChats", act: "apply", host: null }); // (not confirmed)
  assert.equal(w.host.recorded.messages[0].text, "Apply this choice to every agent?");
  assert.deepEqual([told.at(-1)!.claudeOnly, kept.every], [true, false]);
  w.host.answer.message = () => "Apply";
  await hear({ type: "storedChats", act: "apply", host: null });
  await settle();
  assert.deepEqual([told.at(-1)!.claudeOnly, kept, w.ran], [undefined, { ok: true, mode: "talpy", days: 90, every: true }, [["", 90]]]);
});

test("once a day the others' old chats go, only while a limit is set; a run whose code can't be loaded says so", async () => {
  const w = world({ "--others-due": () => ({ ok: true, due: [""], days: 30, at: 7 }) });
  await w.chats.daily();
  w.host.values.set("oldChats", "forever");
  await w.chats.daily();
  assert.deepEqual([w.asked, w.ran], [[], []]);
  w.host.values.set("oldChats", "30");
  await w.chats.daily();
  assert.deepEqual([w.ran, w.by], [[["", 30]], [7]]);
  // (another choice made while a machine is at it: none after it)
  let every = true;
  const two = world({ "--others-due": () => ({ ok: true, due: ["", "lab", "box"], days: 30 }), "--setting": () => ({ ok: true, mode: "talpy", days: 30, every }) },
    (machine) => ((every = machine !== "lab"), { ok: true, agents: [] }));
  two.host.values.set("oldChats", "30");
  await two.chats.daily();
  assert.deepEqual(two.ran, [["", 30], ["lab", 30]]);
  w.chats["p"].deleter = () => null;
  await w.chats.daily();
  const [name, run] = w.asked.at(-1)!;
  assert.deepEqual([name, JSON.parse(run).ok, JSON.parse(run).message], ["--others-ran", false, "Only Claude Code's chats were deleted: the code for the other coding agents couldn't be loaded"]);
});

test("a limit chosen while the others' run goes on has its own once that one has ended", async () => {
  let days = 30;
  const w = world({ "--others-due": () => ({ ok: true, due: [""], days, at: days }) }, () => {
    if (days === 30) void ((days = 90), w.chats.daily(true));
    return { ok: true, agents: [] };
  });
  w.host.values.set("oldChats", "30");
  await w.chats.daily();
  assert.deepEqual([w.ran, w.by], [[["", 30], ["", 90]], [30, 90]]);
});

test("a setting that can't be read isn't taken for Not set: nothing is deleted or changed by it, and you can choose anew", async () => {
  const unread = { ok: false, unread: true, message: "The Old chats setting can't be read (/x/cleanup.json). Choose it again" };
  const w = world({ "--setting": () => unread, "--set": () => ({ ok: true, message: "All chats are kept" }) });
  w.host.values.set("oldChats", "forever");
  await w.chats.sync();
  assert.equal(w.host.values.get("oldChats"), "forever");
  w.host.answer.message = () => "Delete";
  const told: StoredTold[] = [];
  await w.chats.hear({ type: "storedChats", act: "delete", host: null, days: 30 }, (m) => told.push(m));
  assert.deepEqual([told.at(-1)!.problem, w.ran, w.asked.some((a) => a[0] === "--delete")], [`${unread.message}.`, [], false]);
  for (const [choice, set] of [["forever", ["--set", "talpy", "3649", "--every"]], ["notSet", ["--set", "claude"]]] as const) {
    w.host.values.set("oldChats", choice);
    w.chats.changed(["oldChats"]);
    await settle();
    assert.deepEqual(w.asked.filter((a) => a[0] === "--set").at(-1), set);
  }
});

test("the setting follows cleanup.py's choice, another copy's change and an older version's value too", async () => {
  const w = world({ "--setting": () => ({ ok: true, mode: "talpy", days: 3649 }) });
  w.host.values.set("oldChats", "talpyDen");
  await w.chats.sync();
  assert.equal(w.host.values.get("oldChats"), "forever");
  assert.ok(!w.asked.some((a) => a[0] === "--set"), "its own write is no choice of yours");
});

test("whether to keep every chat is asked once, also when it isn't answered", async () => {
  const w = world({ "--ask": () => ({ ok: true, ask: true, set: false, days: 30, agents: [{ name: "Claude Code", days: 30 }] }), "--asked": () => ({ ok: true }), "--set": () => ({ ok: true }) });
  await askToKeep(w.host, w.backend, []);
  assert.deepEqual(w.asked.map((a) => a[0]), ["--ask", "--asked"]);
  w.host.answer.message = () => "Keep All";
  await askToKeep(w.host, w.backend, []);
  assert.deepEqual(w.asked.at(-1), ["--set", "talpy", "3649", "--every"]);
  const none = world({ "--ask": () => ({ ok: true, ask: false, set: false, days: 3650, agents: [] }) });
  await askToKeep(none.host, none.backend, []);
  assert.equal(none.host.recorded.messages.length, 0);
  assert.equal(cleaningText([{ name: "Claude Code", days: 20 }, { name: "Gemini CLI", days: 30 }]),
    "Claude Code deletes chats that haven't been used for 20 days, Gemini CLI for 30 days");
});

test("the page's asks are checked, and only a machine shown is read or cleaned", async () => {
  assert.deepEqual(storedAsk({ type: "storedChats", act: "load", host: null, x: 1 }), { type: "storedChats", act: "load", host: null });
  for (const bad of [{ act: "load" }, { act: "load", host: "a b" }, { act: "delete", host: null, days: 0 }, { act: "delete", host: null, days: 3649 }, { act: "delete", host: null, days: 1.5 }, { act: "x", host: null }, { act: "apply", host: "lab" }])
    assert.equal(storedAsk({ type: "storedChats", ...bad }), null, JSON.stringify(bad));
  let left = 5;
  const w = world({
    "--stored": () => ({ ok: true, rows: [{ agent: "claude", account: "work", chats: left, bytes: 9, undated: 2 }, { x: 1 }], unused: [{ days: 90, chats: left }],
      others: { ok: true, at: 5, agents: [], longer: { days: 365, by: "there" } } }),
    "--delete": () => ((left = 0), { ok: true, chats: 5, bytes: 1048576 }), "--setting": () => ({ ok: true, mode: "claude", days: 30, at: 7 }),
  }, () => ({ ok: true, agents: [{ agent: "codex-acp", name: "Codex", chats: 2, bytes: 1048576, stay: { refused: 1 } }] }), ["a", "b"]);
  const told: StoredTold[] = [];
  const hear = (ask: unknown) => w.chats.hear(storedAsk(ask)!, (m) => told.push(m));
  await hear({ type: "storedChats", act: "load", host: "gone" });
  assert.deepEqual([told[0].problem, w.asked.length], ["gone isn't connected.", 0]);
  await hear({ type: "storedChats", act: "load", host: "lab" });
  assert.deepEqual(w.asked[0], ["--stored", "--days", "30,90,365", "--host", "lab"]);
  assert.deepEqual([told[1].reading, told[1].rows, told[2].reading, told[2].rows?.length], [true, null, false, 1]);
  assert.deepEqual([told[2].rows![0].undated, told[2].others!.longer], [2, { days: 365, by: "there" }]);
  await hear({ type: "storedChats", act: "delete", host: "lab", days: 90 }); // (not confirmed)
  assert.equal(w.asked.length, 1);
  w.host.answer.message = () => "Delete";
  await hear({ type: "storedChats", act: "delete", host: "lab", days: 90 });
  assert.match(w.host.recorded.messages[0].options!.detail!, /^On lab, this deletes 5 chats/);
  assert.deepEqual(w.asked[2], ["--delete", "90", "--choice", "7", "--open", "a,b", "--host", "lab"]);
  assert.deepEqual([w.ran, w.by, w.daily, w.asked[3][0], w.asked[3].slice(2)], [[["lab", 90]], [7], [false], "--others-ran", ["--host", "lab"]]);
  assert.equal(w.host.recorded.messages.at(-1)!.text, "Deleted 7 chats (2.0 MB). 1 Codex chat stayed: Codex didn't delete it.");
  assert.deepEqual([told.at(-2)!.busy, told.at(-1)!.busy, told.at(-1)!.rows![0].chats], [true, false, 0]);
  // (what cleanup.py says, without its exception's name)
  const no = world({ "--stored": () => ({ ok: false, message: "OSError: stars.json can't be read" }) });
  await no.chats.hear({ type: "storedChats", act: "load", host: null }, (m) => told.push(m));
  assert.equal(told.at(-1)!.problem, "stars.json can't be read.");
  const off = world({ "--stored": () => ({ ...STORED, off: "The clock there is 2 hours ahead" }) });
  await off.chats.hear({ type: "storedChats", act: "load", host: "lab" }, (m) => told.push(m));
  assert.deepEqual([told.at(-1)!.problem, told.at(-1)!.rows!.length], ["The clock there is 2 hours ahead.", 4]);
});

test("the settings and the command are declared", () => {
  const pkg = JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8"));
  const props = Object.assign({}, ...pkg.contributes.configuration.map((c: any) => c.properties));
  assert.equal(props["talpyDen.oldChats"].default, "notSet"); // (nothing is deleted unless you choose)
  assert.deepEqual([props["talpyDen.oldChatsDays"].minimum, props["talpyDen.oldChatsDays"].maximum], [1, 3649]);
  assert.ok(pkg.contributes.commands.some((c: any) => c.command === "talpyDen.oldChats"));
});
