// Continue With…'s summary (shared/continueWith.ts), put together from a chat's own messages: what was asked, its task
// list, the files it changed, its last reply and how its last turn ended; long ones cut, a chat with nothing said in it
// has none.

import assert from "node:assert/strict";
import { test } from "node:test";
import { continueBrief, editedFiles, recapOf, type ContinuedChat } from "../src/shared/continueWith";
import type { PaneItem } from "../src/shared/pane";

let n = 0;
const it = (kind: PaneItem["kind"], text: string, more: Partial<PaneItem> = {}): PaneItem => ({ kind, key: `k${n++}`, text, at: null, ...more });
const chat = (p: Partial<ContinuedChat> = {}): ContinuedChat => ({ name: "Fix the parser", who: "Claude (work)", items: [], more: false, tasks: [], files: [], state: "", ...p });

test("what was asked, its tasks, its files, its last reply and how it ended", () => {
  const items = [
    it("you", "Fix the parser.\n\nIt drops the last line."), it("claude", "Reading it."), it("tool", "", { name: "Read" }),
    it("you", "/compact", { command: {} }), it("you", "Yes, both", { answered: "question" }), it("you", "Add a\ntest too"),
    it("claude", "Thinking about it", { thinking: true }), it("claude", "The parser keeps the last line now. The test is next."),
    it("you", "And the docs", { queued: true }), it("note", "You've hit your session limit", { error: true }),
  ];
  assert.equal(continueBrief(chat({ items, state: "stopped", files: ["src/parse.ts", "README.md"],
    tasks: [{ subject: "Fix it", status: "completed" }, { subject: "Test it", status: "in_progress" }, { subject: "Ship it", status: "pending" }] })), `\
Fix the parser

Continue the work of another chat (Claude (work)), in this folder. A summary of that chat:

What was asked:
- Fix the parser.

It drops the last line.
- Add a test too

Its task list:
- [x] Fix it
- [ ] Test it (begun)
- [ ] Ship it

Files it changed: src/parse.ts, README.md

Its last reply:
The parser keeps the last line now. The test is next.

Its last turn was broken off. First look at the files as they are now and at the changes that aren't committed, then go on with what's left.`);
});

test("a long chat: its first message, its last ones, the reply cut; still at work, and one with earlier messages, said", () => {
  const asks = Array.from({ length: 20 }, (_, i) => it("you", `Step ${i + 1} ${"word ".repeat(400)}`));
  const text = continueBrief(chat({ items: [...asks, it("claude", "done ".repeat(5000))], more: true, state: "working", files: Array.from({ length: 40 }, (_, i) => `f${i}.ts`) }));
  assert.ok(text.length < 8000, `${text.length} characters`);
  assert.deepEqual([...text.matchAll(/^- Step (\d+)/gm)].map((m) => Number(m[1])), [1, 15, 16, 17, 18, 19, 20]);
  for (const said of ["(its earlier messages aren't in this summary)", "(13 more messages)", "f29.ts and 10 more\n", "word …", "done …", "That chat was still at work then."])
    assert.ok(text.includes(said), said);
});

test("its first line is the old chat's name, which the new one is listed under; never a command", () => {
  const first = (name: string) => continueBrief(chat({ name, items: [it("you", "Go")] })).split("\n")[0];
  assert.deepEqual(["Fix the parser", "Fix\nthe parser", "/review the parser", "!ls -la", "# Plan", "@src/a.ts is slow", "3 tests fail", "Öffne die Datei"].map(first),
                   ["Fix the parser", "Fix the parser", "review the parser", "ls -la", "Plan", "src/a.ts is slow", "3 tests fail", "Öffne die Datei"]);
  assert.equal(first("/!?"), "Continue the work of another chat (Claude (work)), in this folder. A summary of that chat:");
});

test("nothing said in it yet: no summary", () => {
  assert.equal(continueBrief(chat({ items: [it("note", "Started"), it("you", "/model", { command: {} }), it("you", "  ")] })), "");
});

test("Since you last looked's Recap: what you asked last, its tasks, the files and its last reply to that, as plain words", () => {
  const items = [it("you", "Read it"), it("claude", "Read."), it("you", "Fix the\nparser"), it("claude", "Hm", { thinking: true }),
    it("claude", "## Done\n\nThe **parser** keeps `\\n` now, see [the docs](https://example.com/a).\n```ts\nparse()\n```"), it("you", "Go", { queued: true })];
  const line = (r: ReturnType<typeof recapOf>) => r.map((l) => `${l.head}: ${l.text}`);
  assert.deepEqual(line(recapOf(items, { done: 1, total: 3, current: "Test it" }, { files: ["a.ts", "b.ts"], fileCount: 5 })), [
    "You asked: Fix the parser", "Tasks: 1 of 3 done, now: Test it", "Files changed: a.ts, b.ts and 3 more",
    "Its last reply: Done The parser keeps \\n now, see the docs. parse()"]);
  assert.deepEqual(line(recapOf([...items, it("you", "And the docs"), it("tool", "")], null, { files: [], fileCount: 0 })),
    ["You asked: And the docs", "Its last reply: none yet: what it did is on the Steps tab"]);
  assert.ok(recapOf([it("claude", "word ".repeat(1000))], null, { files: [], fileCount: 0 })[0].text.length <= 402);
});

// An agent's own compact command goes to it as a message of yours: it isn't what you asked, nor is what it says to it a
// reply to that
test("Compact Now is neither what was asked nor answered: not in a summary, not in a Recap", () => {
  const items = [it("you", "Fix the parser"), it("claude", "Fixed."), it("you", "/compact keep the tests"), it("tool", ""), it("claude", "Compacted.")];
  const line = (list: PaneItem[], last?: { ask: string; reply: string }) => recapOf(list, null, { files: [], fileCount: 0, last }).map((l) => `${l.head}: ${l.text}`);
  assert.deepEqual(line(items), ["You asked: Fix the parser", "Its last reply: Fixed."]);
  assert.deepEqual(line([...items, it("you", " /compress"), it("you", "/compactor is what?"), it("claude", "A name.")]), ["You asked: /compactor is what?", "Its last reply: A name."]);
  const text = continueBrief(chat({ items }));
  assert.ok(text.includes("What was asked:\n- Fix the parser\n\n") && text.includes("Its last reply:\nFixed.") && !/compact/i.test(text), text);
  // (what the page doesn't have, from the whole chat; its own newer ask and reply before that)
  const last = { ask: "Port it", reply: "Started." };
  assert.deepEqual(line([it("tool", "")], last), ["You asked: Port it", "Its last reply: Started."]);
  assert.deepEqual(line([it("claude", "Half done.")], last), ["You asked: Port it", "Its last reply: Half done."]);
  assert.deepEqual(line([it("you", "Stop there")], last), ["You asked: Stop there", "Its last reply: none yet: what it did is on the Steps tab"]);
});

test("the files a Claude chat changed: each once, from its folder on; not one it only read, or whose edit failed", () => {
  const step = (name: string, input: string, status: PaneItem["status"] = "ok") => it("tool", "", { name, input, status });
  assert.deepEqual(editedFiles([
    step("Read", "/w/app/a.ts"), step("Edit", "/w/app/b.ts\n- old\n+ new"), step("Write", "/w/app/b.ts\nall"), step("Edit", "/w/app/c.ts\nx", "error"),
    step("MultiEdit", "/etc/hosts\nx"), step("Bash", "rm d.ts"), step("Write", "/w/application/e.ts\nx"), step("NotebookEdit", ""),
  ], "/w/app"), ["b.ts", "/etc/hosts", "/w/application/e.ts"]);
});
