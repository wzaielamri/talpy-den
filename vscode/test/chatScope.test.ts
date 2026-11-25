// Talpy Chat's views on one page (webview/chat/scope.ts): the chat page's one, or the chat area's tiles, each with its
// own keys, find bar and size. The find marks of every view are one highlight of the page's (CSS's highlights are the
// page's, one per name); the view with the keyboard is the one the focus or the last press went into (the chat page's
// is always it); a point of the window is placed in a tile from its root, which holds its fixed panels. Over made-up
// elements: what each listens to is called by hand.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import type { Bookmark } from "../../core/src/shared/pane";
import { activeView, clearFindMarks, setFindMarks, viewScope } from "../webview/chat/scope";
import { ribbonCss } from "../webview/util/ribbons";

const repo = path.resolve(__dirname, "..", "..", "..");

type Any = any; // (the page's globals and elements, made up)
type Listener = (e: Any) => void;

// An element of a made-up page: its parent, its listeners, its box
class FakeNode {
  parent: FakeNode | null;
  ownerDocument: FakeNode | null;
  listeners = new Map<string, Set<Listener>>();
  rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  clientWidth = 0;
  clientHeight = 0;
  constructor(readonly name: string, parent: FakeNode | null = null) {
    this.parent = parent;
    this.ownerDocument = parent ? (parent.ownerDocument ?? parent) : null;
  }
  contains(other: FakeNode | null): boolean {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
  addEventListener(type: string, fn: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }
  getBoundingClientRect() {
    return this.rect;
  }
  placed(left: number, top: number, width: number, height: number): this {
    this.rect = { left, top, right: left + width, bottom: top + height, width, height };
    this.clientWidth = width;
    this.clientHeight = height;
    return this;
  }
  listening(): number {
    return [...this.listeners.values()].reduce((n, s) => n + s.size, 0);
  }
}

// An event at target, heard on it and on each element it's in, up to the document (focusin, focusout and pointerdown
// all reach the document)
function fire(type: string, target: FakeNode, extra: Record<string, unknown> = {}): void {
  const event = { type, target, ...extra };
  for (let n: FakeNode | null = target; n; n = n.parent) for (const fn of [...(n.listeners.get(type) ?? [])]) fn(event);
}

// The keyboard moved from one element to another (null: out of the page's elements, or the window lost it)
function focus(from: FakeNode | null, to: FakeNode | null): void {
  if (from) fire("focusout", from, { relatedTarget: to });
  if (to) fire("focusin", to, { relatedTarget: from });
}

// A page: the dashboard's part (a button), and two tiles, each a chat view's root with its reply box and conversation
function page() {
  const doc = new FakeNode("document");
  const body = new FakeNode("body", doc);
  const dashboard = new FakeNode("dashboard's button", body);
  const tile = (name: string) => {
    const root = new FakeNode(`${name}'s root`, body);
    return { root, box: new FakeNode(`${name}'s reply box`, root), text: new FakeNode(`${name}'s conversation`, root) };
  };
  return { doc, dashboard, a: tile("a"), b: tile("b") };
}

test("find marks of two views make one highlight; clearing one keeps the other's", () => {
  const highlights = new Map<string, { ranges: unknown[] }>();
  Object.assign(globalThis, {
    CSS: { highlights },
    Highlight: class { ranges: unknown[]; constructor(...ranges: unknown[]) { this.ranges = ranges; } },
  });
  try {
    const range = (name: string) => ({ name }) as unknown as Range;
    const shown = (name: string) => (highlights.has(name) ? highlights.get(name)!.ranges.map((r) => (r as { name: string }).name) : null);
    // two tiles' find bars open: each one's matches near what it shows, and the one each went to
    setFindMarks(2, [range("a1"), range("a2")], range("a now"));
    setFindMarks(3, [range("b1")], range("b now"));
    assert.deepEqual(shown("talpy-find"), ["a1", "a2", "b1"], "one highlight of every view's matches");
    assert.deepEqual(shown("talpy-find-now"), ["a now", "b now"], "and one of the matches each went to");
    // one marks again (it scrolled; a step back from its match): its own marks change, the other's stay
    setFindMarks(2, [range("a2")], null);
    assert.deepEqual([shown("talpy-find"), shown("talpy-find-now")], [["a2", "b1"], ["b now"]]);
    // its find bar closed: the other's marks stay
    clearFindMarks(2);
    assert.deepEqual([shown("talpy-find"), shown("talpy-find-now")], [["b1"], ["b now"]]);
    clearFindMarks(2); // (cleared again: nothing changes)
    assert.deepEqual(shown("talpy-find"), ["b1"]);
    clearFindMarks(3);
    assert.deepEqual([shown("talpy-find"), shown("talpy-find-now")], [null, null], "none left: no highlight");
    // the chat page's one view, as it marked before: its matches, and an empty one for the match gone to
    setFindMarks(1, [range("m1")], null);
    assert.deepEqual([shown("talpy-find"), shown("talpy-find-now")], [["m1"], []]);
    clearFindMarks(1);
    assert.deepEqual([shown("talpy-find"), shown("talpy-find-now")], [null, null]);
  } finally {
    delete (globalThis as Any).CSS;
    delete (globalThis as Any).Highlight;
  }
});

test("the active view is the one the focus or the last press went into; the page's view is always active", () => {
  const { doc, dashboard, a, b } = page();
  activeView.set(null);
  const sa = viewScope({ current: a.root as Any }, "tile");
  const sb = viewScope({ current: b.root as Any }, "tile");
  assert.notEqual(sa.id, sb.id);
  assert.ok(sa.id !== 1 && sb.id !== 1, "1 is the chat page's view");
  const detachA = sa.attach();
  const detachB = sb.attach();
  const active = () => [sa.isActive(), sb.isActive()];
  assert.deepEqual(active(), [false, false], "a tile made: the keyboard stays where it is");

  focus(null, a.box);
  assert.equal(activeView.get(), sa.id, "the focus went into a");
  assert.deepEqual(active(), [true, false]);
  // a press in b's conversation (nothing there takes the focus: the box in a lets it go, to nothing)
  fire("pointerdown", b.text);
  focus(a.box, null);
  assert.equal(activeView.get(), sb.id, "the last press went into b");
  assert.deepEqual(active(), [false, true]);
  // the focus from b's box into a's
  focus(null, b.box);
  focus(b.box, a.box);
  assert.deepEqual(active(), [true, false]);
  // a press in the dashboard's part: no tile has the keyboard
  fire("pointerdown", dashboard);
  assert.equal(activeView.get(), null);
  assert.deepEqual(active(), [false, false], "a key in the dashboard reaches no tile");
  // the focus back in a, then out of it to the dashboard's button
  focus(null, a.box);
  assert.deepEqual(active(), [true, false]);
  focus(a.box, dashboard);
  assert.equal(activeView.get(), null, "the focus went elsewhere on the page");
  // the window lost the keyboard and has it again: the same tile
  focus(null, b.box);
  focus(b.box, null);
  assert.deepEqual(active(), [false, true], "(the window's focus gone: b still the one)");
  focus(null, b.box);
  assert.deepEqual(active(), [false, true]);

  // the chat page's view: always the one with the keyboard, whatever the store says
  const pageRoot = new FakeNode("the chat page's root", doc);
  const sp = viewScope({ current: pageRoot as Any }, "page");
  assert.equal(sp.id, 1);
  assert.equal(sp.isActive(), true);
  const detachPage = sp.attach();
  assert.equal(activeView.get(), 1, "the store says so too");
  activeView.set(sb.id);
  assert.equal(sp.isActive(), true, "the page's view is always active");
  assert.deepEqual([pageRoot.listening(), doc.listening()], [0, 2], "(the page's view listens to nothing of its own; the document hears the tiles' presses)");
  detachPage();

  // a tile gone: it isn't the one any more, and listens to nothing
  detachB();
  assert.equal(activeView.get(), null);
  detachA();
  assert.equal(a.root.listening() + b.root.listening() + doc.listening(), 0);
});

test("a point in a tile is its root's", () => {
  const { a } = page();
  a.root.placed(300, 120, 500, 400);
  const tile = viewScope({ current: a.root as Any }, "tile");
  assert.deepEqual(tile.point(310, 125), { x: 10, y: 5 }, "a click's point, in the tile's root");
  assert.deepEqual([tile.width(), tile.height()], [500, 400], "its size: its root's");
  a.root.placed(40, 60, 280, 160); // (the tile moved and was made smaller: a sash, a drop)
  assert.deepEqual(tile.point(310, 125), { x: 270, y: 65 });
  assert.deepEqual([tile.width(), tile.height()], [280, 160]);
  assert.deepEqual(viewScope({ current: null }, "tile").point(310, 125), { x: 310, y: 125 }, "(no root yet: as it is)");
  // the chat page's view is the window: a point is where it is, its size the window's
  Object.assign(globalThis, { window: { innerWidth: 1280, innerHeight: 900 } });
  try {
    const whole = viewScope({ current: a.root as Any }, "page");
    assert.deepEqual(whole.point(310, 125), { x: 310, y: 125 });
    assert.deepEqual([whole.width(), whole.height()], [1280, 900]);
  } finally {
    delete (globalThis as Any).window;
  }
});

// Its CSS (styles.css): a view goes by its own size, the chat page's as a tile's. Its root (.chat-view) is a size
// container, whose layout containment holds its fixed panels and menus; its parts size by its cqw and cqh, never the
// window's vw or vh, and no page-wide @media (width) rule reaches them. The chat page's view is the whole window
test("the chat view's CSS goes by its own size: container units, the window's for the chat page's view alone", () => {
  const css = readFileSync(path.join(repo, "vscode", "webview", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] }));
  const ofView = (sel: string) => /\.chat-view\b|\.pane\b|\.pane-|\.ask-box\b/.test(sel);
  const own = rules.filter((r) => ofView(r.sel));
  assert.ok(own.length > 100, `(the scan finds them: ${own.length})`);
  const rule = (sel: string) => rules.find((r) => r.sel === sel)?.body ?? "";
  const page = "body.chat-page > #root > .chat-view";
  assert.match(rule(".chat-view"), /container-type: size;/);
  assert.match(rule(".chat-view"), /contain: layout;/);
  assert.match(rule(page), /width: 100vw;[\s\S]*height: 100vh;/);
  assert.match(rule(".pane"), /height: 100cqh;/);
  const viewport = /\d(?:vw|vh|vmin|vmax|[sdl]v[wh])\b/;
  assert.deepEqual(own.filter((r) => r.sel !== page && viewport.test(r.body)).map((r) => r.sel), [], "none of the window's");
  // (no @media on the window's width or height holds a rule of the view's)
  const media: string[] = [];
  for (const m of css.matchAll(/@media([^{]*)\{/g)) {
    if (!/width|height/.test(m[1])) continue;
    let depth = 1, i = m.index! + m[0].length;
    const from = i;
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    media.push(css.slice(from, i));
  }
  assert.ok(media.length >= 2, "(the scan finds them)");
  assert.deepEqual(media.flatMap((block) => [...block.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter(ofView)), []);
});

// A bookmarked message's ribbon is one rule for the view's list (util/ribbons.ts): the chat page's as it was, a tile's
// within its root only (its data-chat-view), weighing no more, so another tile's rows with the same key keep their dot
test("a tile's bookmark ribbons mark its own rows only; the chat page's as before", () => {
  const g = globalThis as { CSS?: { escape(s: string): string } };
  const had = g.CSS;
  g.CSS = { escape: (s: string) => s.replace(/[^A-Za-z0-9_-]/g, (c) => "\\" + c) }; // (a browser's CSS.escape, for these keys)
  try {
    const m = { key: "msg_1", kind: "claude", at: 1, text: "", made: 1 } as Bookmark;
    assert.ok(ribbonCss([m]).startsWith('.pane-list>:is([data-key="msg_1"])>.pane-gutter{'), "the chat page's");
    assert.ok(ribbonCss([m], ':where([data-chat-view="2"]) ').startsWith(':where([data-chat-view="2"]) .pane-list>:is([data-key="msg_1"])>.pane-gutter{'),
      "a tile's: in its root");
    assert.equal(ribbonCss([], ':where([data-chat-view="2"]) '), "", "none: nothing");
  } finally {
    g.CSS = had;
  }
});
