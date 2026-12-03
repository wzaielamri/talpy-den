import assert from "node:assert/strict";
import { test } from "node:test";
import type { PaneItem } from "../../core/src/shared/pane";
import { reuseItems } from "../webview/chat/sameItems";

// (each message brings a new object for every item, as postMessage copies it: the same content, another object)
const again = <T>(x: T): T => structuredClone(x);

const items: PaneItem[] = [
  { kind: "you", key: "u1", text: "Fix the week numbers", at: 1, thumbs: [{ path: "/tmp/a.png", src: "data:a" }] },
  { kind: "claude", key: "m1", text: "On it: **week 53** first.", at: 2 },
  { kind: "tool", key: "t1", name: "Edit", line: "Edit: parse.ts", status: "ok", diff: ["@@ -1 +1 @@", "-52", "+53"], at: 3 },
  { kind: "tool", key: "a1", name: "AskUserQuestion", line: "AskUserQuestion: Which weeks?", status: "ok", at: 4,
    asked: { state: "answered", questions: [{ question: "Which weeks?", header: "Weeks", multiSelect: false, options: [{ label: "ISO", description: "" }], picked: ["ISO"] }] } },
  { kind: "made", key: "t1/made/0", of: "t1", text: "badge.svg", made: { path: "/tmp/badge.svg", type: "picture", name: "badge.svg", size: 241 }, at: 3 },
];

test("an item with the same content keeps its object, a changed one doesn't", () => {
  const next = again(items);
  next[1] = { ...next[1], text: "On it: **week 53** first, then the tests." };   // (a reply that grew)
  next[2] = { ...next[2], diff: ["@@ -1 +1 @@", "-52", "+weeksInYear(date)"] };   // (deep in an array)
  (next[3].asked!.questions![0].picked as string[]).push("US");   // (deep in an object)
  const out = reuseItems(items, next);
  assert.equal(out[0], items[0], "the same content: the old object");
  assert.equal(out[4], items[4]);
  for (const i of [1, 2, 3]) {
    assert.equal(out[i], next[i], `item ${i} changed: the new object`);
    assert.notEqual(out[i], items[i]);
  }
  // a field more or less is a change too, and so is another kind under the same key
  const fewer = again(items[1]);
  delete (fewer as { at?: unknown }).at;
  assert.equal(reuseItems(items, [fewer])[0], fewer);
  const more = { ...again(items[1]), sending: true };
  assert.equal(reuseItems(items, [more])[0], more);
  const other = { ...again(items[1]), kind: "note" as const };
  assert.equal(reuseItems(items, [other])[0], other);
  // all of it the same: every object kept (nothing to draw), in a new list (read again as a message's)
  const all = reuseItems(items, again(items));
  assert.ok(all.every((it, i) => it === items[i]));
  assert.notEqual(all, items);
});

test("a key that's new, gone or moved: the result is next's order", () => {
  const [u1, m1, t1, a1, made] = again(items);
  const s1: PaneItem = { kind: "claude", key: "s1", text: "A new step", at: 5 };
  // (the first one gone, a new one at the end: as a working chat at the core's 120 items)
  const out = reuseItems(items, [m1, t1, a1, made, s1]);
  assert.deepEqual(out.map((it) => it.key), ["m1", "t1", "a1", "t1/made/0", "s1"]);
  assert.equal(out[0], items[1]);
  assert.equal(out[3], items[4]);
  assert.equal(out[4], s1);
  // moved: each kept, in next's order (a new list, not the old one)
  const moved = reuseItems(items, [made, a1, u1, t1, m1]);
  assert.deepEqual(moved.map((it) => it.key), ["t1/made/0", "a1", "u1", "t1", "m1"]);
  assert.deepEqual(moved, [items[4], items[3], items[0], items[2], items[1]]);
  assert.ok(moved.every((it, i) => it === [items[4], items[3], items[0], items[2], items[1]][i]));
  assert.notEqual(moved, items);
  // nothing before (a chat's first read), or nothing now
  const first = again(items);
  assert.equal(reuseItems([], first).every((it, i) => it === first[i]), true);
  assert.deepEqual(reuseItems(items, []), []);
});
