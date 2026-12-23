// What's attached goes into the reply box in the order you attached it, whichever is ready first
// (webview/chat/incoming.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { cameIn, type Incoming, putIn } from "../webview/chat/incoming";

function fill(box: string, pieces: [string, number][], ready: string[], typed = (t: string) => t): string {
  const coming = new Map<string, Incoming>(pieces.map(([id, at]) => [id, { at, url: "" }]));
  let text = box;
  for (const id of ready) {
    const put = putIn(text, coming.get(id)!.at, `@${id}`);
    cameIn(coming, id, put);
    text = typed(put.text);
  }
  assert.equal(coming.size, 0);
  return text;
}

test("files attached together stay in their order, whichever comes first", () => {
  const three: [string, number][] = [["one.ts", 8], ["two.ts", 8], ["three.ts", 8]];
  for (const ready of [["one.ts", "two.ts", "three.ts"], ["three.ts", "one.ts", "two.ts"], ["two.ts", "three.ts", "one.ts"]])
    assert.equal(fill("Compare ", three, ready), "Compare @one.ts @two.ts @three.ts ", ready.join(", "));
});

test("ones attached at different places go to their own, before and after what came first", () => {
  assert.equal(fill("a  b", [["x", 4], ["y", 2]], ["y", "x"]), "a @y  b @x ");
  assert.equal(fill("a  b", [["x", 4], ["y", 2]], ["x", "y"]), "a @y  b @x ");
  assert.equal(fill("", [["x", 40]], ["x"]), "@x ", "past the end: at it");
  assert.equal(fill("see", [["x", 3]], ["x"]), "see @x ", "a space after a word");
});
