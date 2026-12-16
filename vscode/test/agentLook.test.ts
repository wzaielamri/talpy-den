// An agent's Recent chats open as its group first shows (webview/util/agentLook.ts): its list asked as if just opened,
// only once the page is in sight and done starting, and then idle; never meanwhile, never once it's folded; once a page.

import assert from "node:assert/strict";
import { test } from "node:test";
import { lookOnce, lookWhenSettled, type LookWait } from "../webview/util/agentLook";

// A made-up page: whether it's ready, its Recent chats open, the idle callbacks waiting, what was asked
function page() {
  const p = {
    ready: false,
    open: true,
    asked: 0,
    watchers: new Set<() => void>(),
    idles: [] as (() => void)[],
    change(o: { ready?: boolean; open?: boolean }) {
      Object.assign(p, o);
      for (const w of [...p.watchers]) w();
    },
    runIdle() {
      const all = p.idles.splice(0);
      for (const run of all) run();
    },
  };
  const w: LookWait = {
    ready: () => p.ready,
    watch: (changed) => {
      p.watchers.add(changed);
      return () => p.watchers.delete(changed);
    },
    idle: (run) => {
      p.idles.push(run);
      return () => {
        const i = p.idles.indexOf(run);
        if (i >= 0) p.idles.splice(i, 1);
      };
    },
    still: () => p.open,
    ask: () => p.asked++,
  };
  return { p, w };
}

test("asked once the page is in sight and done starting, then idle; never before", () => {
  const { p, w } = page();
  lookWhenSettled(w);
  p.runIdle();
  assert.equal(p.asked, 0, "not ready: nothing asked, nothing waits for idle");
  assert.equal(p.idles.length, 0);
  p.change({ ready: true });
  assert.equal(p.asked, 0, "ready: it waits for the page to be idle");
  assert.equal(p.idles.length, 1);
  assert.equal(p.watchers.size, 0, "no longer watching");
  p.runIdle();
  assert.equal(p.asked, 1);
  p.change({ ready: false });
  p.change({ ready: true });
  p.runIdle();
  assert.equal(p.asked, 1, "once");
});

test("hidden again before idle: waits again; folded meanwhile: nothing asked; cancelled: nothing asked", () => {
  const a = page();
  a.p.ready = true;
  lookWhenSettled(a.w);
  a.p.ready = false;
  a.p.runIdle();
  assert.deepEqual([a.p.asked, a.p.watchers.size], [0, 1], "hidden: watching again");
  a.p.change({ ready: true });
  a.p.runIdle();
  assert.equal(a.p.asked, 1);

  const b = page();
  b.p.ready = true;
  lookWhenSettled(b.w);
  b.p.open = false;
  b.p.runIdle();
  b.p.change({ ready: true, open: true });
  b.p.runIdle();
  assert.equal(b.p.asked, 0, "folded: opening it asks, not this");

  const c = page();
  const cancel = lookWhenSettled(c.w);
  cancel();
  c.p.change({ ready: true });
  c.p.runIdle();
  assert.deepEqual([c.p.asked, c.p.watchers.size, c.p.idles.length], [0, 0, 0]);
});

test("once a page for each group: the same group's wait isn't made again", () => {
  const { p, w } = page();
  p.ready = true;
  lookOnce("acp:gemini@", w);
  lookOnce("acp:gemini@", w);
  assert.equal(p.idles.length, 1, "one wait");
  p.runIdle();
  lookOnce("acp:gemini@", w);
  p.runIdle();
  assert.equal(p.asked, 1);
  lookOnce("lab/acp:gemini@", w);
  p.runIdle();
  assert.equal(p.asked, 2, "another machine's group: its own");
});
