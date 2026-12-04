import assert from "node:assert/strict";
import { test } from "node:test";
import { listKeys, rowKeyOf } from "../webview/util/chat";
import { slides } from "../webview/util/motion";

test("a row's open details stay open when its chat changes kind (a background session ends: live → job)", () => {
  const live = { key: ".claude-work/s1/live", profileDir: ".claude-work", sessionId: "s1", chatId: "c1" };
  assert.equal(rowKeyOf(live, "lab"), rowKeyOf({ ...live, key: ".claude-work/s1/job" }, "lab"));
  assert.equal(rowKeyOf(live, "lab"), "lab|.claude-work/c1");
  assert.equal(rowKeyOf({ ...live, chatId: "" }), ".claude-work/s1");
});

test("two rows of one chat keep keys of their own, and stay put while nothing moves", () => {
  // (lab's two background rows: the old record of a job that went on in another conversation after a /clear, and
  // that conversation's own job, both its chatId: one key, and useFlip slid the first from the second's place at
  // every render, so they looked to swap)
  const old = { key: ".claude-work/ee569dd2/job", profileDir: ".claude-work", sessionId: "ee569dd2", chatId: "006624f3" };
  const own = { key: ".claude-work/006624f3/job", profileDir: ".claude-work", sessionId: "006624f3", chatId: "006624f3" };
  const keys = listKeys([own, old], "lab");
  assert.deepEqual(keys, [
    { key: own.key, flip: "lab|.claude-work/006624f3" }, // (the first keeps its chat's: what's open in it stays open)
    { key: old.key, flip: "lab|.claude-work/006624f3|" + old.key },
  ]);
  const render = (flips: string[]) => flips.map((f, i) => [f, i * 40] as const);
  const shared = render([rowKeyOf(own, "lab"), rowKeyOf(old, "lab")]);
  assert.deepEqual(slides(new Map(shared), shared), [40, null]); // (the bug: the first slid 40 px, at every render)
  const own2 = render(keys.map((k) => k.flip));
  assert.deepEqual(slides(new Map(own2), own2), [null, null]);
  // (one row sent twice: still a key each)
  assert.deepEqual(listKeys([own, own]).map((k) => k.key), [own.key, own.key + "#2"]);
  assert.equal(new Set(listKeys([own, own, own]).map((k) => k.flip)).size, 3);
});
