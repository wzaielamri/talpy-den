// A coding agent's chat as Talpy Chat's items (core/src/agents/acp/items.ts): your messages, the agent's replies and
// thinking, its steps with their changes as unified diff lines, notes; and the Review tab's changes, file by file.

import * as assert from "node:assert/strict";
import { test } from "node:test";
import type * as acp from "@agentclientprotocol/sdk";
import { addNote, applyUpdate, formAnswered, LINE_CHARS, MAX_LIST, MAX_TEXT, newChatState, turnStarted, type AcpChatState } from "../src/agents/acp/chat";
import { changedFiles, DIFF_CUT, formLead, moreChanges, NO_NEWLINE, reviewOf, toolKey, toPaneItems } from "../src/agents/acp/items";

const T0 = 1_765_000_000_000;
const NAME = "Gemini CLI";

function chat(...updates: acp.SessionUpdate[]): AcpChatState {
  const s = newChatState("sess-1", "/home/u/proj", T0);
  updates.forEach((u, i) => applyUpdate(s, u, T0 + 10 + i));
  return s;
}

function said(kind: "agent_message_chunk" | "agent_thought_chunk", text: string, messageId?: string): acp.SessionUpdate {
  return { sessionUpdate: kind, content: { type: "text", text }, ...(messageId ? { messageId } : {}) };
}

function edit(id: string, status: acp.ToolCallStatus, ...diffs: { path: string; oldText?: string | null; newText: string }[]): acp.SessionUpdate {
  return { sessionUpdate: "tool_call", toolCallId: id, title: `Edit ${id}`, kind: "edit", status, content: diffs.map((d) => ({ type: "diff", ...d })) };
}

function diffOf(s: AcpChatState, toolCallId: string): string[] | undefined {
  return toPaneItems(s, NAME).find((it) => it.key === toolKey(toolCallId))?.diff;
}

test("your message, then the agent's thinking and its reply under the agent's name", () => {
  const s = newChatState("sess-1", "/home/u/proj", T0);
  turnStarted(s, "Fix the build", T0 + 1);
  applyUpdate(s, said("agent_thought_chunk", "Checking the logs.", "m1"), T0 + 2);
  applyUpdate(s, said("agent_message_chunk", "Fixed **it**.", "m1"), T0 + 3);
  applyUpdate(s, said("agent_thought_chunk", "Only thinking here.", "m2"), T0 + 4);
  applyUpdate(s, said("agent_message_chunk", " \n ", "m3"), T0 + 5); // (nothing to show yet)
  const [you, r1, r2] = s.entries;
  assert.deepEqual(toPaneItems(s, NAME), [
    { kind: "you", key: you.id, text: "Fix the build", at: T0 + 1 },
    { kind: "claude", key: `${r1.id}/thinking`, name: NAME, text: "Checking the logs.", thinking: true, at: T0 + 2 },
    { kind: "claude", key: r1.id, name: NAME, text: "Fixed **it**.", at: T0 + 2 },
    { kind: "claude", key: `${r2.id}/thinking`, name: NAME, text: "Only thinking here.", thinking: true, at: T0 + 4 },
  ]);
});

test("what a command at work printed so far reads as in a terminal: no color codes, a progress bar's last line", () => {
  const s = chat({ sessionUpdate: "tool_call", toolCallId: "t1", title: "npm test", kind: "execute", status: "in_progress",
                   _meta: { terminal_output_delta: { data: "\x1b[32mok\x1b[0m 1\n10%\r100%" } } });
  assert.equal(toPaneItems(s, NAME)[0].output, "ok 1\n100%");
});

// A step's title is the line you read before you allow it: what reorders, hides or blanks out text in it (a direction
// override that shows "gpj.exe" as "exe.jpg") is written out as an escape, as a command to confirm is; its lines kept
test("a step's title shows what reorders or hides text as escapes, its lines kept", () => {
  const s = chat({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit \u202egpj.exe\u202c\nthen\u200b run\tit", kind: "edit", status: "pending" });
  const it = toPaneItems(s, NAME)[0];
  assert.deepEqual([it.name, it.line], ["Edit \\u202egpj.exe\\u202c\nthen\\u200b run\\tit", "Edit \\u202egpj.exe\\u202c\nthen\\u200b run\\tit"]);
  // (one with none: as it is, the same text)
  const plain = chat({ sessionUpdate: "tool_call", toolCallId: "t2", title: "npm test", kind: "execute", status: "pending" });
  assert.equal(toPaneItems(plain, NAME)[0].line, "npm test");
  // (a long one cut as every name is, its escapes counted, since each redraw makes it; what asks about it has it whole)
  for (const title of ["x".repeat(MAX_TEXT), "\u200b".repeat(5000)]) {
    const line = toPaneItems(chat({ sessionUpdate: "tool_call", toolCallId: "t3", title }), NAME)[0].line!;
    assert.deepEqual([line.length, line.slice(-7)], [LINE_CHARS, "… (cut)"]);
  }
});

test("a step: its title as its name and line, its kind, status, input, output and locations", () => {
  const s = chat({
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "npm test",
    kind: "execute",
    status: "pending",
    rawInput: { command: "npm test" },
    locations: [{ path: "/home/u/proj/package.json", line: 3 }, { path: "/home/u/proj/README.md" }],
  });
  assert.deepEqual(toPaneItems(s, NAME), [
    {
      kind: "tool",
      key: "tool/t1",
      name: "npm test",
      line: "npm test",
      toolKind: "execute",
      status: "open",
      input: JSON.stringify({ command: "npm test" }, null, 2),
      output: "",
      diff: [],
      locations: [{ path: "/home/u/proj/package.json", line: 3 }, { path: "/home/u/proj/README.md" }],
      at: T0 + 10,
    },
  ]);
  const statuses: [acp.ToolCallStatus, string][] = [["in_progress", "open"], ["completed", "ok"], ["failed", "error"]];
  for (const [status, shown] of statuses) {
    applyUpdate(s, { sessionUpdate: "tool_call_update", toolCallId: "t1", status, content: [{ type: "content", content: { type: "text", text: "3 passing" } }] }, T0 + 20);
    const it = toPaneItems(s, NAME)[0];
    assert.equal(it.status, shown, status);
    assert.equal(it.output, "3 passing");
  }
  // (a step with no raw input has none; one whose input is long is cut to 2 KB)
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "t2", title: "Think" }, T0 + 30);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "t3", title: "Write", rawInput: { content: "x".repeat(5000) } }, T0 + 31);
  const [, t2, t3] = toPaneItems(s, NAME);
  assert.equal(t2.input, undefined);
  assert.equal(t2.locations, undefined);
  assert.equal(t2.toolKind, "other");
  assert.ok(t3.input!.length <= 2048 && t3.input!.endsWith("… (cut)"), `${t3.input!.length}`);
});

test("a note, and an error note", () => {
  const s = newChatState("sess-1", "/home/u/proj", T0);
  addNote(s, "Context compacted", false, T0 + 1);
  addNote(s, "The agent refused this request.", true, T0 + 2);
  assert.deepEqual(toPaneItems(s, NAME), [
    { kind: "note", key: s.entries[0].id, text: "Context compacted", at: T0 + 1 },
    { kind: "note", key: s.entries[1].id, text: "The agent refused this request.", error: true, at: T0 + 2 },
  ]);
});

// (as Claude's answered question shows: its card, picked choices marked, and your answer right under it, as yours; the
// card starts with the form's own words, else who asked, so its first question never reads as the agent's words)
test("a form you answered: its words, its questions with what you picked, your answer under it; one declined says so, with no answer", () => {
  const s = newChatState("sess-1", "/home/u/proj", T0);
  const questions = [
    { question: "Branch", header: "", multiSelect: false, options: [{ label: "main", description: "" }, { label: "fix", description: "" }] },
    { question: "Note", header: "", description: "For the reviewers", multiSelect: false, options: [], other: true, preset: null, required: false },
  ];
  formAnswered(s, questions, { Branch: ["fix"], Note: ["Look at the cache"] }, T0 + 1, "Where should I push\nthe fix?");
  formAnswered(s, questions, null, T0 + 2);
  const [answered, declined] = s.entries;
  assert.deepEqual(toPaneItems(s, NAME), [
    { kind: "tool", key: answered.id, status: "ok", at: T0 + 1, asked: { state: "answered", title: "Where should I push the fix?", questions: [
      { question: "Branch", header: "", multiSelect: false, options: questions[0].options, picked: ["fix"] },
      { question: "Note", header: "", description: "For the reviewers", multiSelect: false, options: [], picked: ["Look at the cache"] },
    ] } },
    { kind: "you", key: `${answered.id}/answer`, text: "Branch: fix\nNote: Look at the cache", answered: "question", at: T0 + 1 },
    { kind: "tool", key: declined.id, status: "ok", at: T0 + 2, asked: { state: "declined", title: `${NAME} asked you 2 questions:`, questions: [
      { question: "Branch", header: "", multiSelect: false, options: questions[0].options, picked: [] },
      { question: "Note", header: "", description: "For the reviewers", multiSelect: false, options: [], picked: [] },
    ] } },
  ]);
  // (its words its one question's own: who asked, then the question, as it waited)
  assert.equal(formLead("Branch", questions.slice(0, 1), NAME), `${NAME} asked you:`);
});

// (as Claude's edits show theirs: hunks, no "---"/"+++" lines, which the chat's diff would draw as a line taken out
// and one added)
test("an edit's change as unified lines: each hunk; a step that changes several files names each before its lines", () => {
  const s = chat(edit("e1", "completed", { path: "f.txt", oldText: "a\nb\n", newText: "a\nc\n" }));
  assert.deepEqual(diffOf(s, "e1"), ["@@ -1,2 +1,2 @@", " a", "-b", "+c"]);
  // a file in the chat's folder by its path there, one elsewhere by its own; a new file from nothing; each file in turn
  const two = chat(edit(
    "e2",
    "pending",
    { path: "/home/u/proj/src/new.ts", oldText: null, newText: "export {};\n" },
    { path: "/etc/hosts", oldText: "127.0.0.1 a\n", newText: "127.0.0.1 b\n" },
    { path: "/home/u/proj/same.txt", oldText: "x\n", newText: "x\n" },
  ));
  assert.deepEqual(diffOf(two, "e2"), [
    "src/new.ts",
    "@@ -0,0 +1,1 @@",
    "+export {};",
    "/etc/hosts",
    "@@ -1,1 +1,1 @@",
    "-127.0.0.1 a",
    "+127.0.0.1 b",
  ]);
  // (a file's name that would read as a line of the change: "./" first)
  const odd = chat(edit("e3", "completed", { path: "-x.txt", oldText: "a\n", newText: "b\n" }, { path: "@@ y", oldText: "a\n", newText: "b\n" },
                        { path: " z", oldText: "a\n", newText: "b\n" }, { path: "+w", oldText: "a\n", newText: "b\n" }));
  assert.deepEqual(diffOf(odd, "e3")!.filter((l) => !/^(?:@@ -|[-+]a$|[-+]b$)/.test(l)), ["./-x.txt", "./@@ y", "./ z", "./+w"]);
});

// (a note as the chat's diff draws the others, "… (12 more lines)": no "\" first)
test("a last newline added or taken out shows as such; snippets without one don't say so", () => {
  const s = chat(
    edit("nl", "completed", { path: "f.txt", oldText: "a\nb", newText: "a\nb\n" }),
    edit("lost", "completed", { path: "g.txt", oldText: "a\nb\n", newText: "a\nc" }),
    edit("snip", "completed", { path: "h.txt", oldText: "a\nb", newText: "a\nc" }),
  );
  assert.deepEqual(diffOf(s, "nl"), ["@@ -1,2 +1,2 @@", " a", "-b", "No newline at end of file", "+b"]);
  assert.deepEqual(diffOf(s, "lost"), ["@@ -1,2 +1,2 @@", " a", "-b", "+c", "No newline at end of file"]);
  assert.deepEqual(diffOf(s, "snip"), ["@@ -1,2 +1,2 @@", " a", "-b", "+c"]);
});

test("a side over 5,000 lines shows as a whole-file replace, without diffing", () => {
  const old = Array.from({ length: 5001 }, (_, i) => `l${i}`);
  const now = old.map((l, i) => (i === 2500 ? "changed" : l));
  const s = chat(edit("big", "completed", { path: "big.txt", oldText: old.join("\n") + "\n", newText: now.join("\n") + "\n" }));
  const d = diffOf(s, "big")!;
  assert.equal(d.length, 1 + 2 * 5001);
  assert.deepEqual(d.slice(0, 2), ["@@ -1,5001 +1,5001 @@", "-l0"]);
  assert.equal(d[1 + 5001], "+l0");
  assert.equal(d[1 + 5001 + 2500], "+changed");
});

test("a change too long to compare quickly shows as a whole-file replace too", () => {
  const lines = (p: string) => Array.from({ length: 4000 }, (_, i) => `${p} ${i}`).join("\n") + "\n";
  const s = chat(edit("all", "completed", { path: "all.txt", oldText: lines("old"), newText: lines("new") }));
  const started = Date.now();
  const d = diffOf(s, "all")!;
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  assert.deepEqual(d.slice(0, 2), ["@@ -1,4000 +1,4000 @@", "-old 0"]);
  assert.equal(d.length, 1 + 8000);
});

test("items keep the entries' order, keyed by their ids", () => {
  const s = newChatState("sess-1", "/home/u/proj", T0);
  turnStarted(s, "go", T0 + 1);
  applyUpdate(s, said("agent_message_chunk", "Looking."), T0 + 2);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "t9", title: "ls" }, T0 + 3);
  addNote(s, "Stopped.", false, T0 + 4);
  assert.deepEqual(toPaneItems(s, NAME).map((it) => [it.kind, it.key]), s.entries.map((e) =>
    e.kind === "reply" ? ["claude", e.id] : e.kind === "tool" ? ["tool", `tool/${e.id}`] : [e.kind, e.id]));
});

test("a step's key stays apart from the others', whatever id the agent gives it", () => {
  const s = newChatState("sess-1", "/home/u/proj", T0);
  applyUpdate(s, said("agent_thought_chunk", "Hmm.", "m1"), T0 + 1);
  applyUpdate(s, said("agent_message_chunk", "Done.", "m1"), T0 + 2);
  const reply = s.entries[0].id;
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: reply, title: "ls" }, T0 + 3);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: `${reply}/thinking`, title: "cat" }, T0 + 4);
  const keys = toPaneItems(s, NAME).map((it) => it.key);
  assert.deepEqual(keys, [`${reply}/thinking`, reply, `tool/${reply}`, `tool/${reply}%2Fthinking`]);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(s.tools.get(reply)!.title, "ls"); // (an ask finds its step by its toolCallId)
});

test("items made again reuse a step's lines and input text", () => {
  const s = chat(
    edit("e1", "completed", { path: "f.txt", oldText: "a\n", newText: "b\n" }),
    { sessionUpdate: "tool_call", toolCallId: "r", title: "Write", rawInput: "x".repeat(MAX_TEXT) },
  );
  const [one, two] = [toPaneItems(s, NAME), toPaneItems(s, NAME)];
  assert.equal(one[0].diff, two[0].diff);
  assert.ok(one[1].input!.length <= 2048 && one[1].input!.startsWith('"xxx') && one[1].input!.endsWith("… (cut)"));
  // (a new update's diffs: new lines)
  applyUpdate(s, { sessionUpdate: "tool_call_update", toolCallId: "e1", content: [{ type: "diff", path: "f.txt", oldText: "a\n", newText: "c\n" }] }, T0 + 50);
  assert.deepEqual(diffOf(s, "e1"), ["@@ -1,1 +1,1 @@", "-a", "+c"]);
});

// A 4,000-line file of 30 characters a line (120 KB): over MAX_TEXT
const LONG = Array.from({ length: 4000 }, (_, i) => `line ${String(i + 1).padStart(4, "0")} ${"x".repeat(19)}`);
const longText = (lines: string[]) => lines.join("\n") + "\n";

test("a change past the first MAX_TEXT of a long file shows, at its line", () => {
  assert.ok(longText(LONG).length > MAX_TEXT);
  const now = LONG.map((l, i) => (i === 3499 ? "changed" : l));
  const s = chat(edit("far", "completed", { path: "/home/u/proj/long.txt", oldText: longText(LONG), newText: longText(now) }));
  const hunk = ["@@ -3497,7 +3497,7 @@", ...LONG.slice(3496, 3499).map((l) => ` ${l}`), `-${LONG[3499]}`, "+changed", ...LONG.slice(3500, 3503).map((l) => ` ${l}`)];
  assert.deepEqual(diffOf(s, "far"), hunk);
  assert.deepEqual(reviewOf(s), [{ path: "/home/u/proj/long.txt", diff: hunk }]);
});

test("a line added near the top of a long file shows alone: no change made up where it's cut", () => {
  const now = [...LONG.slice(0, 10), "added", ...LONG.slice(10)];
  const s = chat(edit("top", "completed", { path: "/home/u/proj/long.txt", oldText: longText(LONG), newText: longText(now) }));
  const hunk = ["@@ -8,6 +8,7 @@", ...LONG.slice(7, 10).map((l) => ` ${l}`), "+added", ...LONG.slice(10, 13).map((l) => ` ${l}`)];
  assert.deepEqual(diffOf(s, "top"), hunk);
  assert.deepEqual(reviewOf(s), [{ path: "/home/u/proj/long.txt", diff: hunk }]);
});

test("a change still over MAX_TEXT once its alike lines are left out is cut at whole lines, and says so", () => {
  // (every line from the 2nd to the 3,999th changed: what differs is 120 KB)
  const now = LONG.map((l, i) => (i === 0 || i === 3999 ? l : l.toUpperCase()));
  const s = chat(edit("all", "completed", { path: "/home/u/proj/long.txt", oldText: longText(LONG), newText: longText(now) }));
  const d = diffOf(s, "all")!;
  assert.match(d[0], /^@@ -1,\d+ \+1,\d+ @@$/); // (too many lines changed to compare: what differs, replaced)
  assert.equal(d[1], ` ${LONG[0]}`); // (the alike line before it as it is)
  assert.ok(d[2].startsWith("-LINE 0002") || d[2].startsWith("-line 0002"));
  assert.equal(d[d.length - 1], DIFF_CUT);
  assert.ok(d.every((l) => l === DIFF_CUT || /^[-+ @]/.test(l)));
  assert.equal(reviewOf(s)[0].diff[reviewOf(s)[0].diff.length - 1], DIFF_CUT);
  // a change past the step's budget: its file's name, and the note
  const sides = (c: string) => `${c}\n`.repeat(MAX_TEXT / 2 - 10);
  const many = chat(edit(
    "many",
    "completed",
    ...Array.from({ length: 3 }, (_, i) => ({ path: `/home/u/proj/f${i}.txt`, oldText: sides("a"), newText: sides("b") })),
  ));
  const lines = diffOf(many, "many")!;
  assert.deepEqual(lines.slice(-2), ["f2.txt", DIFF_CUT]);
  assert.deepEqual(reviewOf(many).map((f) => [f.path, f.diff[f.diff.length - 1]]), [
    ["/home/u/proj/f0.txt", "+b"],
    ["/home/u/proj/f1.txt", "+b"],
    ["/home/u/proj/f2.txt", DIFF_CUT],
  ]);
});

test("the Review tab: a file's whole texts give one change, from its first old text to its last new text, from finished edits only", () => {
  const s = chat(
    edit("e1", "completed", { path: "/home/u/proj/f.txt", oldText: "a\nb\n", newText: "a\nc\n" }),
    edit("e2", "failed", { path: "/home/u/proj/g.txt", oldText: "g\n", newText: "G\n" }),
    edit("e3", "completed", { path: "/home/u/proj/new.txt", newText: "n\n" }, { path: "/home/u/proj/f.txt", oldText: "a\nc\n", newText: "a\nd\n" }),
    edit("e4", "pending", { path: "/home/u/proj/f.txt", oldText: "a\nd\n", newText: "zzz\n" }),
    edit("e5", "completed", { path: "/home/u/proj/back.txt", oldText: "1\n", newText: "2\n" }),
    edit("e6", "completed", { path: "/home/u/proj/back.txt", oldText: "2\n", newText: "1\n" }),
  );
  assert.deepEqual(reviewOf(s), [
    { path: "/home/u/proj/f.txt", diff: ["@@ -1,2 +1,2 @@", " a", "-b", "+d"] },
    { path: "/home/u/proj/new.txt", diff: ["@@ -0,0 +1,1 @@", "+n"], created: true },
  ]);
});

test("the Review tab: snippet edits of one file show as their own hunks, in turn, none made up", () => {
  const s = chat(
    edit("s1", "completed", { path: "/home/u/proj/a.ts", oldText: "const a = 1;", newText: "const a = 2;" }),
    edit("s2", "completed", { path: "/home/u/proj/a.ts", oldText: "const b = 1;", newText: "const b = 3;" }),
    // (one going on from the snippet before: one change with it)
    edit("s3", "completed", { path: "/home/u/proj/a.ts", oldText: "const b = 3;", newText: "const b = 4;" }),
  );
  assert.deepEqual(reviewOf(s), [{
    path: "/home/u/proj/a.ts",
    diff: ["@@ -1,1 +1,1 @@", "-const a = 1;", "+const a = 2;", "@@ -1,1 +1,1 @@", "-const b = 1;", "+const b = 4;"],
  }]);
  // and in the chat, each step its own
  assert.deepEqual(diffOf(s, "s2"), ["@@ -1,1 +1,1 @@", "-const b = 1;", "+const b = 3;"]);
});

test("a long insert cut short shows only what was added, not the lines after it as taken out", () => {
  // (3,000 lines added after line 2,000: what differs is 90 KB on the new side, cut there)
  const added = Array.from({ length: 3000 }, (_, i) => `added ${String(i).padStart(4, "0")} ${"y".repeat(19)}`);
  const now = [...LONG.slice(0, 2000), ...added, ...LONG.slice(2000)];
  const s = chat(edit("ins", "completed", { path: "/home/u/proj/long.txt", oldText: longText(LONG), newText: longText(now) }));
  const d = diffOf(s, "ins")!;
  const kept = d.length - 1 - 3 - 1; // (the hunk's line, 3 alike lines before, the cut's line)
  assert.deepEqual(d.slice(0, 4), [`@@ -1998,3 +1998,${kept + 3} @@`, ...LONG.slice(1997, 2000).map((l) => ` ${l}`)]);
  assert.deepEqual(d.slice(4, -1), added.slice(0, kept).map((l) => `+${l}`));
  assert.equal(d[d.length - 1], DIFF_CUT);
  assert.ok(!d.some((l) => l.startsWith("-")), "nothing shows as taken out");
  assert.deepEqual(reviewOf(s)[0].diff, d);
});

test("a change that changes nothing shows nowhere, past a step's budget or not", () => {
  const side = (c: string) => `${c}\n`.repeat(MAX_TEXT / 2 - 10);
  const s = chat(edit(
    "e",
    "completed",
    ...Array.from({ length: 2 }, (_, i) => ({ path: `/home/u/proj/f${i}.txt`, oldText: side("a"), newText: side("b") })),
    { path: "/home/u/proj/same.txt", oldText: side("s"), newText: side("s") },
  ));
  assert.ok(!diffOf(s, "e")!.some((l) => l.includes("same.txt") || l === DIFF_CUT));
  assert.deepEqual(reviewOf(s).map((f) => f.path), ["/home/u/proj/f0.txt", "/home/u/proj/f1.txt"]);
});

test("the files a chat changed: its finished steps' changes, and where one that edits, deletes or moves with none says it worked", () => {
  const s = chat(
    edit("a", "completed", { path: "/home/u/proj/a.txt", oldText: "1", newText: "2" }),
    edit("b", "failed", { path: "/home/u/proj/b.txt", oldText: "1", newText: "2" }),
  );
  const at = (id: string, kind: string, path: string) => s.tools.set(id, { id, title: "", kind, status: "completed", output: "", diffs: [], locations: [{ path }], chars: 0 });
  at("c", "delete", "sub/../c.txt");
  at("d", "read", "/home/u/proj/d.txt");
  assert.deepEqual([...changedFiles(s)], ["/home/u/proj/a.txt", "/home/u/proj/c.txt"]);
});

// (the Review tab lists files, each with its path: the count goes under the step's own last file listed)
test("changes past a step's MAX_LIST are counted: one note in the step, one under its last file in the Review tab", () => {
  const files = Array.from({ length: MAX_LIST + 3 }, (_, i) => ({ path: `/home/u/proj/f${i}.txt`, oldText: "a\n", newText: "b\n" }));
  const s = chat(edit("many", "completed", ...files), edit("one", "completed", { path: "/home/u/proj/x.txt", oldText: "x\n", newText: "y\n" }));
  const d = diffOf(s, "many")!;
  assert.equal(d[d.length - 1], "… and 3 more changes not shown");
  assert.equal(d.filter((l) => /^f\d+\.txt$/.test(l)).length, MAX_LIST);
  assert.equal(moreChanges(1), "… and 1 more change not shown");
  const review = reviewOf(s);
  assert.equal(review.length, MAX_LIST + 1);
  assert.ok(review.every((f) => f.path), "no file without its path");
  assert.deepEqual(review[MAX_LIST - 1], { path: `/home/u/proj/f${MAX_LIST - 1}.txt`, diff: ["@@ -1,1 +1,1 @@", "-a", "+b"], notShown: 3 });
  assert.deepEqual(review[MAX_LIST], { path: "/home/u/proj/x.txt", diff: ["@@ -1,1 +1,1 @@", "-x", "+y"] });
  // (its last file back as it was, another step's file listed after it: under the step's own last file listed)
  const one = edit("one", "completed", { path: "/home/u/proj/x.txt", oldText: "x\n", newText: "y\n" });
  const back = chat(edit("many", "completed", ...files), edit("undo", "completed", { path: `/home/u/proj/f${MAX_LIST - 1}.txt`, oldText: "b\n", newText: "a\n" }), one);
  const listed = reviewOf(back);
  assert.deepEqual(listed.map((f) => [f.path, f.notShown]).slice(-2), [[`/home/u/proj/f${MAX_LIST - 2}.txt`, 3], ["/home/u/proj/x.txt", undefined]]);
  // (all its files back as they were: under its last file, listed for that alone)
  const undo = files.slice(0, MAX_LIST).map((f) => ({ path: f.path, oldText: "b\n", newText: "a\n" }));
  const gone = reviewOf(chat(edit("many", "completed", ...files), edit("undo", "completed", ...undo), one));
  assert.deepEqual(gone, [{ path: "/home/u/proj/x.txt", diff: ["@@ -1,1 +1,1 @@", "-x", "+y"] }, { path: `/home/u/proj/f${MAX_LIST - 1}.txt`, diff: [], notShown: 3 }]);
});

// A change of 600 lines, too many to compare (DIFF_EDITS): what differs shows replaced, between the alike lines
test("a long change whose last changed line ends like the old one still shows that line changed", () => {
  const ls = Array.from({ length: 600 }, (_, i) => `l${i}`);
  const text = (lines: string[]) => lines.join("\n") + "\n";
  // re-indented: the alike end starts mid-line on the new side
  const indented = chat(edit("ind", "completed", { path: "r.txt", oldText: text(["t0", ...ls, "t1", "t2"]), newText: text(["t0", ...ls.map((l) => `  ${l}`), "t1", "t2"]) }));
  const hunk = ["@@ -1,603 +1,603 @@", " t0", ...ls.map((l) => `-${l}`), ...ls.map((l) => `+  ${l}`), " t1", " t2"];
  assert.deepEqual(diffOf(indented, "ind"), hunk);
  assert.deepEqual(reviewOf(indented)[0].diff, hunk);
  // two lines joined at the end of it: on the new side too
  const joined = chat(edit("join", "completed", {
    path: "j.txt",
    oldText: text(["t0", ...ls, "X", "Y", "t1", "t2"]),
    newText: text(["t0", ...ls.map((l) => l.toUpperCase()), "XY", "t1", "t2"]),
  }));
  const joinHunk = ["@@ -1,605 +1,604 @@", " t0", ...ls.map((l) => `-${l}`), "-X", "-Y", ...ls.map((l) => `+${l.toUpperCase()}`), "+XY", " t1", " t2"];
  assert.deepEqual(diffOf(joined, "join"), joinHunk);
  assert.deepEqual(reviewOf(joined)[0].diff, joinHunk);
});

test("a first line too long to keep is cut, its line break kept: no false missing-newline line", () => {
  for (const long of [MAX_TEXT, MAX_TEXT + 10]) {
    const s = chat(edit("min", "completed", { path: "m.js", oldText: "x".repeat(long) + "\nend\n", newText: "y\nend\n" }));
    assert.deepEqual(diffOf(s, "min"), ["@@ -1,1 +1,1 @@", `-${"x".repeat(MAX_TEXT - 1 - "… (cut)".length)}… (cut)`, "+y", DIFF_CUT], `${long}`);
  }
});

test("past most of a step's budget, a change whose differing part is small is still kept, a long one or not", () => {
  const side = (c: string) => `${c}\n`.repeat(MAX_TEXT / 2 - 200); // (two of these use all but 1600 chars of the step's budget)
  const lines = Array.from({ length: 20000 }, (_, i) => `${i}`); // (over MAX_TEXT)
  const changed = lines.map((l, i) => (i === 12345 ? "changed" : l));
  const short = Array.from({ length: 1000 }, (_, i) => `m${i}`); // (within MAX_TEXT, over what's left)
  const s = chat(edit(
    "e",
    "completed",
    { path: "/home/u/proj/f0.txt", oldText: side("a"), newText: side("b") },
    { path: "/home/u/proj/f1.txt", oldText: side("a"), newText: side("b") },
    { path: "/home/u/proj/short.txt", oldText: short.join("\n") + "\n", newText: short.map((l) => (l === "m500" ? "M500" : l)).join("\n") + "\n" },
    { path: "/home/u/proj/big.txt", oldText: lines.join("\n") + "\n", newText: changed.join("\n") + "\n" },
    { path: "/home/u/proj/late.txt", oldText: lines.join("\n"), newText: "" },
  ));
  const review = reviewOf(s);
  assert.deepEqual(review[2], { path: "/home/u/proj/short.txt", diff: ["@@ -498,7 +498,7 @@", " m497", " m498", " m499", "-m500", "+M500", " m501", " m502", " m503"] });
  assert.deepEqual(review[3], { path: "/home/u/proj/big.txt", diff: ["@@ -12343,7 +12343,7 @@", " 12342", " 12343", " 12344", "-12345", "+changed", " 12346", " 12347", " 12348"] });
  // (what differs, all of it, is more than the budget has left: its path only)
  assert.deepEqual(review[4], { path: "/home/u/proj/late.txt", diff: [DIFF_CUT] });
});

// A change too long to compare whose sides end differently (one drops the file's last newline): said, as a unified
// diff says it, never two last lines that read the same
test("a long change that drops or adds the file's last newline says so", () => {
  const ls = Array.from({ length: 600 }, (_, i) => `l${i}`);
  const dropped = chat(edit("d", "completed", { path: "d.txt", oldText: ls.join("\n") + "\nend\n", newText: ls.map((l) => l.toUpperCase()).join("\n") + "\nend" }));
  const was = diffOf(dropped, "d")!;
  assert.deepEqual([was.slice(was.indexOf("-end"), was.indexOf("-end") + 2), was.slice(-2)], [["-end", "+L0"], ["+end", NO_NEWLINE]]);
  const added = chat(edit("a", "completed", { path: "a.txt", oldText: ls.join("\n") + "\nend", newText: ls.map((l) => l.toUpperCase()).join("\n") + "\nend\n" }));
  const now = diffOf(added, "a")!;
  assert.deepEqual([now.slice(now.indexOf("-end"), now.indexOf("-end") + 3), now.slice(-1)], [["-end", NO_NEWLINE, "+L0"], ["+end"]]);
  // (more lines than a side is compared at: the same)
  const many = Array.from({ length: 6000 }, (_, i) => `x${i}`);
  const longer = chat(edit("l", "completed", { path: "l.txt", oldText: many.join("\n") + "\n", newText: many.map((l) => `${l}!`).join("\n") }));
  assert.deepEqual(diffOf(longer, "l")!.slice(-2), ["+x5999!", NO_NEWLINE]);
});
