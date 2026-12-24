// Talpy Chat's views on one page (webview/chat/scope.ts): the chat page's one, or the chat area's tiles, each with its
// own keys, find bar and size. The find marks of every view are one highlight of the page's (CSS's highlights are the
// page's, one per name); the view with the keyboard is the one the focus or the last press went into (the chat page's
// is always it); a point of the window is placed in a tile from its root, which holds its fixed panels. Over made-up
// elements: what each listens to is called by hand.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { test } from "node:test";
import { h, render } from "preact";
import type { Bookmark } from "../../core/src/shared/pane";
import { activeView, clearFindMarks, setFindMarks, viewScope } from "../webview/chat/scope";
import { SidePanel } from "../webview/components/SidePanel";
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
  // with nothing focused, the focus comes to the dashboard (Tab): b's keys aren't its own anymore
  focus(null, dashboard);
  assert.deepEqual(active(), [false, false]);
  fire("pointerdown", b.text);
  focus(dashboard, null);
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
  assert.deepEqual([pageRoot.listening(), doc.listening()], [0, 4], "(the page's view listens to nothing of its own; the document hears the presses and the focus for the two tiles)");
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

// The classes a chat view draws: those its own files name (the webview files chat/ChatView.tsx takes in, as esbuild's
// metafile lists them) in a class attribute, a className, a classList call or a selector it queries, a class built in a
// variable or by a function of the same file followed to its strings, and the families a template names (`st-${…}`).
// The menus drawn over the page (the chat menu's layer: VS Code's context menu, over the window) and the page's
// dialogs and command menu aren't in a view
const PAGE_LAYERS = /^(toolbar-menu|chat-menu-layer|dialog-|new-chat-block|quick-input|command-menu)/;
function viewClasses(): { named(c: string): boolean; families: string[] } {
  const req = createRequire(__filename);
  const { buildSync } = req("esbuild") as typeof import("esbuild"); // (not bundled into this test)
  const ts = req("typescript") as typeof import("typescript");
  const vscode = path.join(repo, "vscode");
  const files = Object.keys(buildSync({
    entryPoints: [path.join(vscode, "webview", "chat", "ChatView.tsx")], absWorkingDir: vscode, bundle: true, write: false, metafile: true,
    outdir: "out/metafile", platform: "browser", format: "iife", target: "chrome114", jsx: "automatic", jsxImportSource: "preact",
    loader: { ".svg": "dataurl" }, logLevel: "silent",
  }).metafile!.inputs).filter((f) => /^webview\/.*\.tsx?$/.test(f.replace(/\\/g, "/")));
  const words = new Set<string>();
  const families = new Set<string>();
  type Node = import("typescript").Node;
  const textsIn = (n: Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) for (const w of n.text.split(/[^\w-]+/)) words.add(w);
    else if (ts.isTemplateExpression(n))
      for (const part of [n.head, ...n.templateSpans.map((span) => span.literal)]) {
        for (const w of part.text.split(/[^\w-]+/)) words.add(w);
        const family = /([a-z][\w-]*-)$/.exec(part.text);
        if (family) families.add(family[1]);
      }
    ts.forEachChild(n, textsIn);
  };
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(path.join(vscode, file), "utf8"), ts.ScriptTarget.Latest, true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const decls = new Map<string, Node>();
    const collect = (n: Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) decls.set(n.name.text, n.initializer);
      if (ts.isFunctionDeclaration(n) && n.name && n.body) decls.set(n.name.text, n.body);
      ts.forEachChild(n, collect);
    };
    collect(source);
    const classIn = (n: Node, seen = new Set<string>()) => {
      textsIn(n);
      const follow = (m: Node) => {
        if (ts.isIdentifier(m) && decls.has(m.text) && !seen.has(m.text)) {
          seen.add(m.text);
          classIn(decls.get(m.text)!, seen);
        }
        ts.forEachChild(m, follow);
      };
      follow(n);
    };
    const visit = (n: Node) => {
      if (ts.isJsxAttribute(n) && /^(class|className)$/.test(n.name.getText()) && n.initializer) classIn(n.initializer);
      else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.arguments[0]) {
        const on = n.expression.expression;
        if (ts.isPropertyAccessExpression(on) && on.name.text === "classList") classIn(n.arguments[0]);
        if (/^(querySelector|querySelectorAll|closest|matches)$/.test(n.expression.name.text) && ts.isStringLiteralLike(n.arguments[0]))
          for (const m of n.arguments[0].text.matchAll(/\.([a-zA-Z_][\w-]*)/g)) words.add(m[1]);
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left)
                 && n.left.name.text === "className") classIn(n.right);
      ts.forEachChild(n, visit);
    };
    visit(source);
  }
  return { named: (c) => words.has(c) || [...families].some((f) => c.startsWith(f)), families: [...families] };
}

// Its CSS (styles.css): a view goes by its own size, the chat page's as a tile's. Its root (.chat-view) is a size
// container, whose layout containment holds its fixed panels and menus; whatever it draws (its column and panels, the
// Markdown, the code and diffs, the subagents' tree, tags, buttons, what it asks, the review) sizes by its cqw and
// cqh, never the window's vw or vh, and no page-wide @media (width) rule reaches it. The chat page's view is the whole
// window. A rule is the view's when every class it names (but body's and html's) is one the view draws
test("the chat view's CSS goes by its own size: container units, the window's for the chat page's view alone", () => {
  const css = readFileSync(path.join(repo, "vscode", "webview", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] }));
  const drawn = viewClasses();
  for (const c of ["pane", "pane-side", "pane-bookmarks", "md-code", "md-copy", "cv", "cv-no", "agents", "agent-head", "tag", "icon-btn", "btn",
                   "talpy-icon", "ask-box", "review-head", "commit-box", "confirm", "chat-bar", "pane-item", "turn"])
    assert.ok(drawn.named(c), `(the view draws .${c})`);
  assert.ok(!drawn.named("recent-item") && !drawn.named("settings-page") && !drawn.named("week-readout"), "(not the dashboard's own)");
  const classesOf = (one: string) => one.split(/\s*[>+~]\s*|\s+/).filter((c) => !/^(body|html)\b/.test(c))
    .flatMap((c) => [...c.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]));
  // (a rule's selectors, by its commas at the top level: not those inside :is(), :not() or :has(); a split on
  // every comma cut ":is(.a, .b) .c" and could miss a rule)
  const selectorsOf = (sel: string) => {
    const out: string[] = [];
    let depth = 0, from = 0;
    for (let i = 0; i < sel.length; i++) {
      if (sel[i] === "(") depth++;
      else if (sel[i] === ")") depth--;
      else if (sel[i] === "," && depth === 0) {
        out.push(sel.slice(from, i));
        from = i + 1;
      }
    }
    return [...out, sel.slice(from)];
  };
  assert.deepEqual(selectorsOf(":is(.pane-tool, .pane-you) .pane-gutter, .md-code").map((s) => s.trim()), [":is(.pane-tool, .pane-you) .pane-gutter", ".md-code"]);
  const ofView = (sel: string) => selectorsOf(sel).some((one) => {
    const classes = classesOf(one.trim());
    return classes.length > 0 && classes.every(drawn.named) && !classes.some((c) => PAGE_LAYERS.test(c));
  });
  const own = rules.filter((r) => ofView(r.sel));
  assert.ok(own.length > 400, `(the scan finds them: ${own.length})`);
  assert.ok([".md-code", ".cv", ".agents", ".tag", ".icon-btn"].every((c) => own.some((r) => r.sel.includes(c))), "(its parts' rules)");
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
  assert.ok(media.length >= 1, "(the scan finds them: the dialogs' on a narrow page)");
  assert.deepEqual(media.flatMap((block) => [...block.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter(ofView)), []);
  // (nor under the dashboard's narrow classes, which follow the dashboard's own width: html.dash-max-640 and
  // html.dash-max-480, the Recap's two that were media rules)
  const narrow = rules.filter((r) => /dash-max-/.test(r.sel));
  assert.ok(narrow.length >= 4, "(the scan finds them)");
  assert.deepEqual(narrow.filter((r) => ofView(r.sel.replace(/:where\(html\.dash-max-\d+\)\s*/g, ""))).map((r) => r.sel), []);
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

// A made-up document Preact draws into: elements and text, their attributes, style and listeners (nothing laid out)
class DomNode {
  childNodes: DomNode[] = [];
  parentNode: DomNode | null = null;
  attributes: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty(this: Record<string, unknown>, k: string, v: unknown) { this[k] = v; } };
  constructor(readonly nodeType: number, readonly localName: string, public data = "") {}
  get firstChild(): DomNode | null { return this.childNodes[0] ?? null; }
  get nextSibling(): DomNode | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  insertBefore(n: DomNode, before: DomNode | null): DomNode {
    n.parentNode?.removeChild(n);
    const at = before ? this.childNodes.indexOf(before) : -1;
    if (at < 0) this.childNodes.push(n);
    else this.childNodes.splice(at, 0, n);
    n.parentNode = this;
    return n;
  }
  appendChild(n: DomNode): DomNode { return this.insertBefore(n, null); }
  removeChild(n: DomNode): DomNode {
    this.childNodes.splice(this.childNodes.indexOf(n), 1);
    n.parentNode = null;
    return n;
  }
  setAttribute(k: string, v: unknown): void { this.attributes[k] = String(v); }
  removeAttribute(k: string): void { delete this.attributes[k]; }
  addEventListener(): void {}
  removeEventListener(): void {}
  focus(): void {}
}
const fakeDocument = {
  createElement: (tag: string) => new DomNode(1, tag),
  createElementNS: (_ns: string, tag: string) => new DomNode(1, tag),
  createTextNode: (text: string) => new DomNode(3, "#text", text),
};

// The side questions over a tile's chat (SidePanel.tsx): placed under its tabs in the view's root, and again as the view
// changes size, which it hears through one subscription however often the panel is drawn again (a key typed in the chat
// draws it again: no observer made and dropped each time); none while it's beside the chat; none once it's gone
test("the side questions over a tile's chat hear its size once, however often they're drawn again", async () => {
  const had = (globalThis as Any).document;
  (globalThis as Any).document = fakeDocument;
  try {
    const heard = { made: 0, live: 0, resized: () => {} };
    const scope = {
      point: (x: number, y: number) => ({ x: x - 300, y: y - 120 }), // (the tile's root at 300, 120)
      onResize(fn: () => void) {
        heard.made++;
        heard.live++;
        heard.resized = fn;
        return () => void heard.live--;
      },
    };
    let tabsBottom = 180;
    const anchor = { current: { getBoundingClientRect: () => ({ bottom: tabsBottom }) } as unknown as HTMLElement };
    const none = () => {};
    const panel = (n: number, wide: boolean) => h(SidePanel, {
      items: [], wide, anchor, scope, shown: true, loaded: true, asked: 0, draft: { current: "" }, pick: "", pickOpen: false, setPickOpen: none,
      line: { text: `drawn ${n}`, tip: "" }, part: false, note: n % 2 ? { text: `note ${n}`, ok: true } : null, style: {},
      onAsk: none, onPick: none, onRemove: none, onRemoveAll: none, onAgain: none, onAskWhole: none, onCopy: none, onQuote: none,
      onCopyCode: none, onWhole: none, onShowPart: none, onFold: none, onClose: none,
    });
    const parent = new DomNode(1, "div");
    for (let n = 1; n <= 6; n++) render(panel(n, false), parent as unknown as Element);
    const card = parent.firstChild!;
    assert.equal(card.attributes.class, "pane-side over");
    assert.deepEqual([heard.made, heard.live], [1, 1], "one subscription, drawn six times");
    assert.equal(card.style.top, "60px", "under the tabs, in the tile's root");
    tabsBottom = 230; // (the tile made narrower: its header wraps)
    heard.resized();
    assert.equal(card.style.top, "110px", "placed again as the view's size changes");
    render(panel(7, true), parent as unknown as Element);
    assert.deepEqual([heard.made, heard.live], [1, 0], "beside the chat: none");
    assert.equal(card.style.top, "");
    render(panel(8, false), parent as unknown as Element);
    render(panel(9, false), parent as unknown as Element);
    assert.deepEqual([heard.made, heard.live], [2, 1], "over it again: one");
    render(null, parent as unknown as Element);
    assert.equal(heard.live, 0, "gone: none");
    await new Promise((done) => setTimeout(done, 150)); // (its effects after the frame, as Preact runs them, done)
  } finally {
    (globalThis as Any).document = had;
  }
});

// Nothing turns a text of the view (no transform on a tile's text, which would
// blur it): the side question's fold is VS Code's chevron icon, turned as the view's other chevrons are (.icon.open),
// not a "›" glyph turned
test("the side question's fold turns an icon, not a text", () => {
  const css = readFileSync(path.join(repo, "vscode", "webview", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const turned = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /pane-side-fold/.test(m[1]) && /transform\s*:/.test(m[2])).map((m) => m[1].trim());
  assert.deepEqual(turned.filter((sel) => !/\.icon\b/.test(sel)), [], "a rule that turns the button itself");
  const panel = readFileSync(path.join(repo, "vscode", "webview", "components", "SidePanel.tsx"), "utf8");
  const fold = /<button[^>]*pane-side-fold[\s\S]*?<\/button>/.exec(panel)?.[0] ?? "";
  assert.match(fold, /<Icon name=\{I\.folded\}/, "its chevron, an icon");
  assert.doesNotMatch(fold, />\s*›\s*</, "no glyph");
});

// A guard while ChatView.tsx isn't split: the card form returns
// early inside ChatView, so its conversation list (list.current) is a new element after card → full, and an effect
// that binds to it (a listener or an observer on it) must run again then: its deps carry `card`
// (the effects of the component `name` in `text` that bind to its list and whose deps lack `card`; an effect with no deps
// array runs after every render, so it needs none)
function listEffectsWithoutCard(text: string, name: string, fileName: string): { bound: number; missing: string[] } {
  const req = createRequire(__filename);
  const ts = req("typescript") as typeof import("typescript");
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let view: import("typescript").Node | undefined;
  const find = (n: import("typescript").Node) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === name) view = n;
    else ts.forEachChild(n, find);
  };
  find(source);
  assert.ok(view, "(the component found)");
  const bound: { line: number; deps: string | null }[] = [];
  // (an effect binds to the list when, in its own body (not a function it makes), it puts a listener or an observer on
  // list.current, or on a name it gave it)
  const bindsToList = (fn: import("typescript").Node) => {
    const names = new Set(["list.current"]);
    let binds = false;
    const own = (n: import("typescript").Node) => {
      if (n !== fn && ts.isFunctionLike(n)) return;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer?.getText(source) === "list.current") names.add(n.name.text);
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const target = n.expression.expression.getText(source).replace(/\?$/, "");
        const method = n.expression.name.text;
        if (method === "addEventListener" && names.has(target)) binds = true;
        if (method === "observe" && n.arguments[0] && names.has(n.arguments[0].getText(source))) binds = true;
      }
      ts.forEachChild(n, own);
    };
    own(fn);
    return binds;
  };
  const visit = (n: import("typescript").Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^use(Layout)?Effect$/.test(n.expression.text) && n.arguments.length) {
      if (bindsToList(n.arguments[0]))
        bound.push({ line: source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1, deps: n.arguments[1]?.getText(source) ?? null });
    }
    ts.forEachChild(n, visit);
  };
  visit(view!);
  return {
    bound: bound.length,
    missing: bound.filter((b) => b.deps !== null && !/\bcard\b/.test(b.deps)).map((b) => `line ${b.line}: ${b.deps}`),
  };
}

test("each effect of ChatView that binds to its list runs again after card → full", () => {
  const file = path.join(repo, "vscode", "webview", "chat", "ChatView.tsx");
  const found = listEffectsWithoutCard(readFileSync(file, "utf8"), "ChatView", file);
  assert.ok(found.bound >= 1, "(the scan finds them)");
  assert.deepEqual(found.missing, []);
});

test("the card-deps guard skips an effect with no deps array, and reports one whose deps lack card", () => {
  const demo = (effects: string) => `function V() { const list = useRef(null);\n${effects}\n return null; }`;
  const none = listEffectsWithoutCard(demo("useEffect(() => { list.current?.addEventListener('x', f); });"), "V", "v.tsx");
  assert.deepEqual(none, { bound: 1, missing: [] }, "no deps array: runs every render");
  const lacking = listEffectsWithoutCard(demo("useEffect(() => { list.current?.addEventListener('x', f); }, []);"), "V", "v.tsx");
  assert.equal(lacking.missing.length, 1, "deps without card");
  const has = listEffectsWithoutCard(demo("useEffect(() => { list.current?.addEventListener('x', f); }, [card]);"), "V", "v.tsx");
  assert.deepEqual(has.missing, []);
});
