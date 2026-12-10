// Talpy Chat's search in the whole chat (chatFind.ts): the matches in what its page doesn't show, read as the past
// view reads it (pane.py --slice, a page at a time) and searched as the page searches (find.mjs findIn)

import assert from "node:assert/strict";
import { test } from "node:test";
import { ChatFinder, FIND_ON, FIND_PAGE, type FoundFar } from "../src/chatFind";

// (a chat of n messages of yours, u0 … u(n-1), "needle" in every 100th; pane.py --slice over it)
function chatOf(n: number) {
  const items = Array.from({ length: n }, (_, k) => ({ kind: "you", key: `u${k}`, text: k % 100 === 0 ? `the needle ${k}` : `message ${k}` }));
  const asked: string[] = [];
  const slice = async (key: string, above: number, below: number) => {
    asked.push(`${key}-${above}+${below}`);
    const at = items.findIndex((it) => it.key === key);
    if (at < 0) return { ok: true, found: false };
    const lo = Math.max(0, at - above), hi = Math.min(n, at + below + 1);
    return { ok: true, found: true, items: items.slice(lo, hi), earlier: lo > 0, later: hi < n };
  };
  return { slice, asked };
}

function finder(slice: (key: string, above: number, below: number) => Promise<Record<string, any>>) {
  const told: FoundFar[] = [];
  const f = new ChatFinder(slice, (found) => told.push(found));
  // (the newest search's last answer, once it's done)
  const done = async () => {
    const newest = () => told.at(-1);
    for (let i = 0; i < 1000 && !(newest()?.done && newest()!.id === asked); i++) await new Promise((r) => setImmediate(r));
    return told.at(-1)!;
  };
  let asked = 0;
  const find = f.find.bind(f);
  f.find = (id, ...rest) => void ((asked = id), find(id, ...rest));
  return { f, told, done };
}

test("the matches before what the page shows, a page read at a time, told as they're found", async () => {
  const chat = chatOf(5000);
  const { f, told, done } = finder(chat.slice);
  f.find(1, "NEEDLE", false, "u4880", "");
  const got = await done();
  assert.deepEqual(got.before.map((h) => h.key), Array.from({ length: 49 }, (_, k) => `u${k * 100}`), "every one, in the chat's order");
  assert.deepEqual(got.after, []);
  assert.deepEqual(chat.asked, [`u4880-${FIND_PAGE}+0`, `u2880-${FIND_PAGE}+0`, `u880-${FIND_PAGE}+0`], "back to its start");
  assert.ok(told.length >= 3 && told.slice(0, -1).every((t) => !t.done), "what it found so far, on the way");
  // other words, or the page reading further back: what was read, searched again at once
  chat.asked.length = 0;
  f.find(2, "needle 4", false, "u4880", "");
  assert.deepEqual((await done()).before.map((h) => h.key), ["u400", "u4000", "u4100", "u4200", "u4300", "u4400", "u4500", "u4600", "u4700", "u4800"]);
  f.find(3, "needle", false, "u3000", "");
  assert.equal((await done()).before.length, 30);
  assert.deepEqual(chat.asked, [], "nothing read again");
  // the chat went on (the page's first item a newer one): read on from what was kept
  f.find(4, "needle", false, "u4950", "");
  assert.equal((await done()).before.length, 50);
  assert.deepEqual(chat.asked, [`u4950-${FIND_ON}+0`], "the few before it alone");
});

test("the past view's: after its last item too, up to the chat's end; at the chat's start, nothing before", async () => {
  const chat = chatOf(5000);
  const { f, done } = finder(chat.slice);
  f.find(1, "needle", false, "u1000", "u1499");
  const got = await done();
  assert.deepEqual([got.before.length, got.after.length, got.after[0].key, got.after.at(-1)!.key], [10, 35, "u1500", "u4900"]);
  const { f: g, done: gDone } = finder(chatOf(300).slice);
  g.find(1, "needle", false, "u0", "");
  assert.deepEqual(await gDone(), { id: 1, before: [], after: [], done: true });
});

test("a new search gives up the one before; stopped, what was read is let go", async () => {
  const chat = chatOf(5000);
  let wait: (() => void) | null = null;
  const slow = (key: string, above: number, below: number) => new Promise<Record<string, any>>((done) => {
    wait = () => void chat.slice(key, above, below).then(done);
  });
  const { f, told, done } = finder(slow);
  f.find(1, "needle", false, "u4880", "");
  f.find(2, "message 7", false, "u4880", "");
  for (let i = 0; i < 20 && told.length === 0; i++) {
    const w = wait as (() => void) | null;
    wait = null;
    w?.();
    await new Promise((r) => setImmediate(r));
  }
  for (let i = 0; i < 200 && !told.at(-1)?.done; i++) {
    const w = wait as (() => void) | null;
    wait = null;
    w?.();
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(told.every((t) => t.id === 2), JSON.stringify(told.map((t) => t.id)));
  assert.ok((await done()).before.length > 0);
  f.stop();
  chat.asked.length = 0;
  f.find(3, "needle", false, "u4880", "");
  (wait as (() => void) | null)?.();
  await new Promise((r) => setImmediate(r));
  assert.ok(chat.asked.length > 0, "read again");
});
