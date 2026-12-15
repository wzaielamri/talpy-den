// A coding agent's chat as Talpy Chat's items (core/src/agents/acp/items.ts): your messages, the agent's replies and
// thinking, its steps with their changes as unified diff lines, notes; and the Review tab's changes, file by file.

import * as assert from "node:assert/strict";
import { test } from "node:test";
import type * as acp from "@agentclientprotocol/sdk";
import { addNote, applyUpdate, newChatState, turnStarted, type AcpChatState } from "../src/agents/acp/chat";
import { reviewOf, toPaneItems } from "../src/agents/acp/items";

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

function diffOf(s: AcpChatState, key: string): string[] | undefined {
  return toPaneItems(s, NAME).find((it) => it.key === key)?.diff;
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
      key: "t1",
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

test("an edit's change as unified lines: file headers, then each hunk", () => {
  const s = chat(edit("e1", "completed", { path: "f.txt", oldText: "a\nb\n", newText: "a\nc\n" }));
  assert.deepEqual(diffOf(s, "e1"), ["--- a/f.txt", "+++ b/f.txt", "@@ -1,2 +1,2 @@", " a", "-b", "+c"]);
  // a file in the chat's folder by its path there, one elsewhere by its own; a new file from nothing; each file in turn
  const two = chat(edit(
    "e2",
    "pending",
    { path: "/home/u/proj/src/new.ts", oldText: null, newText: "export {};\n" },
    { path: "/etc/hosts", oldText: "127.0.0.1 a\n", newText: "127.0.0.1 b\n" },
    { path: "/home/u/proj/same.txt", oldText: "x\n", newText: "x\n" },
  ));
  assert.deepEqual(diffOf(two, "e2"), [
    "--- a/src/new.ts",
    "+++ b/src/new.ts",
    "@@ -0,0 +1,1 @@",
    "+export {};",
    "--- /etc/hosts",
    "+++ /etc/hosts",
    "@@ -1,1 +1,1 @@",
    "-127.0.0.1 a",
    "+127.0.0.1 b",
  ]);
});

test("a side over 5,000 lines shows as a whole-file replace, without diffing", () => {
  const old = Array.from({ length: 5001 }, (_, i) => `l${i}`);
  const now = old.map((l, i) => (i === 2500 ? "changed" : l));
  const s = chat(edit("big", "completed", { path: "big.txt", oldText: old.join("\n") + "\n", newText: now.join("\n") + "\n" }));
  const d = diffOf(s, "big")!;
  assert.equal(d.length, 3 + 2 * 5001);
  assert.deepEqual(d.slice(0, 4), ["--- a/big.txt", "+++ b/big.txt", "@@ -1,5001 +1,5001 @@", "-l0"]);
  assert.equal(d[3 + 5001], "+l0");
  assert.equal(d[3 + 5001 + 2500], "+changed");
});

test("a change too long to compare quickly shows as a whole-file replace too", () => {
  const lines = (p: string) => Array.from({ length: 4000 }, (_, i) => `${p} ${i}`).join("\n") + "\n";
  const s = chat(edit("all", "completed", { path: "all.txt", oldText: lines("old"), newText: lines("new") }));
  const started = Date.now();
  const d = diffOf(s, "all")!;
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  assert.deepEqual(d.slice(0, 4), ["--- a/all.txt", "+++ b/all.txt", "@@ -1,4000 +1,4000 @@", "-old 0"]);
  assert.equal(d.length, 3 + 8000);
});

test("items keep the entries' order, keyed by their ids", () => {
  const s = newChatState("sess-1", "/home/u/proj", T0);
  turnStarted(s, "go", T0 + 1);
  applyUpdate(s, said("agent_message_chunk", "Looking."), T0 + 2);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "t9", title: "ls" }, T0 + 3);
  addNote(s, "Stopped.", false, T0 + 4);
  assert.deepEqual(toPaneItems(s, NAME).map((it) => [it.kind, it.key]), s.entries.map((e) => [e.kind === "reply" ? "claude" : e.kind, e.id]));
});

test("the Review tab: each file's first old text against its last new text, from finished edits only", () => {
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
    { path: "/home/u/proj/new.txt", diff: ["@@ -0,0 +1,1 @@", "+n"] },
  ]);
});
