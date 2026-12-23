// A chat area card's summary (webview/area/cardNow.ts): the last exchange in the order it came, the question a
// reply ends with, and what the chat does now, by its state.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PaneChat, PaneItem } from "../../core/src/shared/pane";
import { cardNow, closingQuestion, lastExchange } from "../webview/area/cardNow";

const you = (text: string, key = "u1"): PaneItem => ({ kind: "you", key, text, at: 1 });
const claude = (text: string, key = "m1", thinking = false): PaneItem => ({ kind: "claude", key, text, at: 2, ...(thinking ? { thinking } : {}) });
const tool = (line: string, status: "ok" | "open" = "ok"): PaneItem => ({ kind: "tool", key: `t-${line}`, name: "Bash", line, status, at: 3 });
const chat = (patch: Partial<PaneChat>): Pick<PaneChat, "state" | "shown" | "activity" | "permission"> => ({ state: "idle", activity: "", permission: null, ...patch } as never);

test("the last exchange: your last message and Claude's last reply, in the order they came", () => {
  const ex = lastExchange([you("first"), claude("old"), you("fix it", "u2"), claude("Fixed.", "m2"), claude("weighing it", "m2/thinking", true), tool("npm test")]);
  assert.deepEqual([ex.you?.text, ex.reply?.text, ex.youAfter], ["fix it", "Fixed.", false], "a thinking line is no reply");
  const after = lastExchange([you("fix it"), claude("Fixed."), you("now push it", "u2")]);
  assert.deepEqual([after.you?.text, after.reply?.text, after.youAfter], ["now push it", "Fixed.", true], "yours after it: it's on that now");
  assert.deepEqual(lastExchange([you("hello")]), { you: you("hello"), reply: null, youAfter: false });
  assert.deepEqual(lastExchange([]), { you: null, reply: null, youAfter: false });
});

test("closingQuestion: the reply's last line's asking sentences, as plain text; none when it doesn't end with one", () => {
  assert.equal(closingQuestion("All 214 tests pass. Shall I open a pull request, or do you want to look at the **diff** first?"),
    "Shall I open a pull request, or do you want to look at the diff first?");
  assert.equal(closingQuestion("Done.\n\n- Want me to push it? Or keep it local?"), "Want me to push it? Or keep it local?");
  assert.equal(closingQuestion("Is that right?\n\nI went ahead anyway."), "", "it ends with an answer");
  assert.equal(closingQuestion(""), "");
  assert.equal(closingQuestion(`${"x".repeat(300)}?`).length, 240, "a long one, cut");
});

test("cardNow: at work what on, waiting what it asks, a finished turn's question; else nothing", () => {
  const items = [you("fix it"), claude("Fixed. Shall I push it?"), tool("npm test", "open")];
  const reply = items[1];
  assert.deepEqual(cardNow(chat({ state: "working", activity: "Running the parser tests" }), items, reply), { tone: "working", label: "Working on", text: "Running the parser tests" });
  assert.deepEqual(cardNow(chat({ state: "working" }), items, reply), { tone: "working", label: "Working on", text: "npm test" }, "the step going, its row saying nothing");
  assert.deepEqual(cardNow(chat({ state: "working" }), [], null), { tone: "working", label: "Working", text: "" });
  const ask = { tool: "Bash", line: "Bash: git push", command: "git push", file: "", diff: [], always: "", request: "r", answer: "hook" as const };
  assert.deepEqual(cardNow(chat({ state: "waiting", permission: ask }), items, reply), { tone: "waiting", label: "Waiting for you", text: "Bash: git push" });
  const questions = [{ question: "Which database?", header: "DB", multiSelect: false, options: [] }];
  assert.equal(cardNow(chat({ state: "waiting", permission: { ...ask, questions } }), items, reply)?.text, "Which database?");
  assert.equal(cardNow(chat({ state: "waiting" }), items, reply)?.text, "Shall I push it?", "no permission: its question");
  // (one you marked as done or snoozed: its question, without the call to act)
  assert.deepEqual(cardNow(chat({ state: "waiting", shown: "done", permission: ask }), items, reply), { tone: "asks", label: "Asks you", text: "Bash: git push" });
  assert.equal(cardNow(chat({ state: "waiting", shown: "idle" }), [claude("All done.")], claude("All done.")), null);
  assert.deepEqual(cardNow(chat({ state: "idle" }), items, reply), { tone: "asks", label: "Asks you", text: "Shall I push it?" });
  assert.equal(cardNow(chat({ state: "done" }), [claude("All done.")], claude("All done.")), null);
  assert.equal(cardNow(null, [], null), null);
});
