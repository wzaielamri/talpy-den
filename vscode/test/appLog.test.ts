// The app's log panel's lines (webview/util/appLog.ts): each its own number, so a row stays the same row as lines come
// and the oldest go; the last LOG_MAX.

import assert from "node:assert/strict";
import { test } from "node:test";
import { LOG_MAX, takeLog } from "../webview/util/appLog";

test("each line keeps its number as lines come and the oldest go", () => {
  let kept = takeLog([], { lines: ["a", "b", "a"] });
  assert.deepEqual(kept, [{ n: 0, text: "a" }, { n: 1, text: "b" }, { n: 2, text: "a" }], "the same text twice: two lines");
  kept = takeLog(kept, { lines: ["c"], more: true });
  assert.deepEqual(kept.map((l) => l.n), [0, 1, 2, 3]);
  kept = takeLog(kept, { lines: ["d", "e"], more: true }, 4);
  assert.deepEqual(kept, [{ n: 2, text: "a" }, { n: 3, text: "c" }, { n: 4, text: "d" }, { n: 5, text: "e" }], "the oldest gone, the rest as they were");
  // every line again (Show Log again): the lines told, numbered on
  kept = takeLog(kept, { lines: ["x"] });
  assert.deepEqual(kept, [{ n: 6, text: "x" }]);
  assert.equal(LOG_MAX, 2000);
  assert.equal(takeLog([], { lines: Array.from({ length: LOG_MAX + 5 }, (_, i) => String(i)) }).length, LOG_MAX);
});
