// Old chats (core/src/oldChats.ts, shared/oldChats.ts): the setting's choices and words, a change asked first, whether
// to keep every chat asked once, and the page's asks. cleanup.py is a stand-in here: its own tests are Python's.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import { askToKeep, cleaningText, OldChats, storedAsk, type StoredTold } from "../src/oldChats";
import { settingsOf } from "../src/settings";
import { choiceOf, choiceText, cleanupOf, cleanupText, keepsNotes, oldChatsChoice, overridesNote, rowName, rowsShown, runText, sentence, sizeText, totalOf, type StoredRow } from "../src/shared/oldChats";
import { FakeHost } from "./fakeHost";
import { repoPath } from "./support/repo";

const settle = () => new Promise((r) => setTimeout(r, 5));

// The window's session over a cleanup.py that answers by its first argument; asked: every call
function world(answers: Record<string, (args: string[]) => Record<string, unknown> | null>) {
  const host = new FakeHost();
  host.setFocused(true);
  host.environment.variables = {};
  const asked: string[][] = [];
  const backend = { cleanup: async (args: string[]) => (asked.push(args), answers[args[0]]?.(args) ?? null) };
  const chats = new OldChats({ host, backend, settings: settingsOf(host), demo: () => false,
    on: () => [{ host: null, label: "This computer", container: false }, { host: "lab", label: "lab", container: false }] });
  return { host, asked, backend, chats };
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
  assert.equal(choiceText("custom", 1), "Chats that haven't been used for 1 day are deleted once a day. Starred, open and queued chats are kept.");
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
});

test("the table: agents by name, an account named where there are several", () => {
  const rows: StoredRow[] = [{ agent: "goose", name: "goose", chats: 1, bytes: 1, keeps: "Why." }, { agent: "claude", account: "work", chats: 2, bytes: 2 },
    { agent: "claude", account: "home", chats: 3, bytes: 3 }, { agent: "codex-acp", name: "Codex", chats: 4, bytes: 4, keeps: "Why." }];
  assert.deepEqual(rowsShown(rows).map((r) => rowName(r, rows)), ["Claude (work)", "Claude (home)", "Codex", "goose"]);
  assert.equal(rowName({ agent: "claude", account: "work", chats: 2, bytes: 2 }, [rows[1]]), "Claude");
  assert.deepEqual(totalOf(rows), { chats: 10, bytes: 10 });
  assert.deepEqual(keepsNotes(rows), ["goose and Codex: Why."]);
});

test("a limit is asked first with what it deletes; not confirmed, the setting is put back", async () => {
  let kept = { ok: true, mode: "claude", days: 30 };
  const w = world({ "--setting": () => kept, "--status": () => ({ ok: true, preview: { chats: 5, bytes: 1048576 } }), "--set": (a) => (kept = { ok: true, mode: a[1], days: Number(a[2]) }) });
  w.host.values.set("oldChats", "90");
  w.host.answer.message = () => undefined;
  w.chats.changed(["oldChats"]);
  await settle();
  assert.equal(w.host.recorded.messages[0].text, "Delete chats that haven't been used for 90 days?");
  assert.match(w.host.recorded.messages[0].options!.detail!, /^On this computer, this deletes 5 chats \(1\.0 MB\) now\. .* Deleted chats can't be restored\. Starred, open and queued chats are kept\.$/);
  assert.equal(w.host.values.get("oldChats"), "notSet");
  assert.ok(!w.asked.some((a) => a[0] === "--set"));

  w.host.values.set("oldChats", "90");
  w.host.answer.message = () => "Delete";
  w.chats.changed(["oldChats"]);
  await settle();
  assert.deepEqual([kept.mode, kept.days], ["talpy", 90]);
  // (Keep all, and a longer limit, delete nothing sooner: not asked)
  const before = w.host.recorded.messages.filter((m) => m.options?.modal).length;
  w.host.values.set("oldChats", "forever");
  w.chats.changed(["oldChats"]);
  await settle();
  assert.equal(kept.days, 3649);
  assert.equal(w.host.recorded.messages.filter((m) => m.options?.modal).length, before);
  // (Not set again: asked with what Claude Code would delete)
  w.host.answer.message = () => undefined;
  w.host.values.set("oldChats", "notSet");
  w.chats.changed(["oldChats"]);
  await settle();
  assert.equal(w.host.values.get("oldChats"), "notSet", "nothing at risk: taken unasked");
  assert.equal(kept.mode, "claude");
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
  assert.deepEqual(w.asked.at(-1), ["--set", "talpy", "3649"]);
  const none = world({ "--ask": () => ({ ok: true, ask: false, set: false, days: 3650, agents: [] }) });
  await askToKeep(none.host, none.backend, []);
  assert.equal(none.host.recorded.messages.length, 0);
  assert.equal(cleaningText([{ name: "Claude Code", days: 20 }, { name: "Gemini CLI", days: 30 }]),
    "Claude Code deletes chats that haven't been used for 20 days, Gemini CLI for 30 days");
});

test("the page's asks are checked, and only a machine shown is read or cleaned", async () => {
  assert.deepEqual(storedAsk({ type: "storedChats", act: "load", host: null, x: 1 }), { type: "storedChats", act: "load", host: null });
  for (const bad of [{ act: "load" }, { act: "load", host: "a b" }, { act: "delete", host: null, days: 0 }, { act: "delete", host: null, days: 3649 }, { act: "delete", host: null, days: 1.5 }, { act: "x", host: null }])
    assert.equal(storedAsk({ type: "storedChats", ...bad }), null, JSON.stringify(bad));
  let left = 5;
  const w = world({
    "--stored": () => ({ ok: true, rows: [{ agent: "claude", account: "work", chats: left, bytes: 9 }, { x: 1 }], unused: [{ days: 90, chats: left }] }),
    "--delete": () => ((left = 0), { ok: true, chats: 5, bytes: 1048576 }),
  });
  const told: StoredTold[] = [];
  const hear = (ask: unknown) => w.chats.hear(storedAsk(ask)!, (m) => told.push(m));
  await hear({ type: "storedChats", act: "load", host: "gone" });
  assert.deepEqual([told[0].problem, w.asked.length], ["gone isn't connected.", 0]);
  await hear({ type: "storedChats", act: "load", host: "lab" });
  assert.deepEqual(w.asked[0], ["--stored", "--days", "30,90,365", "--host", "lab"]);
  assert.deepEqual([told[1].reading, told[1].rows, told[2].reading, told[2].rows?.length], [true, null, false, 1]);
  await hear({ type: "storedChats", act: "delete", host: "lab", days: 90 }); // (not confirmed)
  assert.equal(w.asked.length, 1);
  w.host.answer.message = () => "Delete";
  await hear({ type: "storedChats", act: "delete", host: "lab", days: 90 });
  assert.match(w.host.recorded.messages[0].options!.detail!, /^On lab, this deletes 5 chats/);
  assert.deepEqual(w.asked[1], ["--delete", "90", "--host", "lab"]);
  assert.equal(w.host.recorded.messages.at(-1)!.text, "Deleted 5 chats (1.0 MB).");
  assert.deepEqual([told.at(-2)!.busy, told.at(-1)!.busy, told.at(-1)!.rows![0].chats], [true, false, 0]);
});

test("the settings and the command are declared", () => {
  const pkg = JSON.parse(fs.readFileSync(repoPath("vscode", "package.json"), "utf8"));
  const props = Object.assign({}, ...pkg.contributes.configuration.map((c: any) => c.properties));
  assert.equal(props["talpyDen.oldChats"].default, "notSet"); // (nothing is deleted unless you choose)
  assert.deepEqual([props["talpyDen.oldChatsDays"].minimum, props["talpyDen.oldChatsDays"].maximum], [1, 3649]);
  assert.ok(pkg.contributes.commands.some((c: any) => c.command === "talpyDen.oldChats"));
});
