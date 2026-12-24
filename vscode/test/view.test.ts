// The dashboard's pages in VS Code: the page itself loads nothing but its own script and files, the badge
// follows the view, and the editor tab comes and goes. (What a page says is checked against the core's own
// state: core/test/dashboardPages.core.test.ts.)

import assert from "node:assert/strict";
import { test } from "node:test";
import * as vscode from "vscode";
import { DashboardPages } from "../../core/src/dashboardPages";
import { demoState } from "../../core/src/shared/demo";
import { badgeOf } from "../../core/src/shared/model";
import { host as windowHost } from "./useHost";
import { ViewHost } from "../src/view";
import { recorded } from "./vscode-stub";

const NOW = 1_800_000_000_000;

// The Activity Bar badge: chats that need you, else chats that finished since
// you last looked, as the Plasma panel's; on a tree view nobody sees until
// the view is there (a webview's badge shows only once it was opened), then on
// the view itself, so it follows the view to another container (a container
// adds up its views' numbers: never both)
test("the badge counts what needs you, else what finished, and its tooltip says which", () => {
  assert.equal(badgeOf(0, 0), undefined);
  assert.deepEqual(badgeOf(2, 3), { value: 2, tooltip: "2 chats need you" });
  assert.deepEqual(badgeOf(1, 0), { value: 1, tooltip: "1 chat needs you" });
  assert.deepEqual(badgeOf(0, 3), { value: 3, tooltip: "3 chats finished" });
  assert.deepEqual(badgeOf(0, 1), { value: 1, tooltip: "1 chat finished" });
});

test("the badge is on the hidden tree from startup, on the view once it's there, and back when it's gone", () => {
  const host = new ViewHost(vscode.Uri.file("/ext") as never);
  const tree = (vscode as unknown as { recorded: { treeViews: Map<string, { badge: unknown }> } }).recorded.treeViews.get("talpyDen.badge")!;
  host.setBadge(0, 2);
  assert.deepEqual(tree.badge, { value: 2, tooltip: "2 chats finished" });
  let dispose = () => {};
  let disposed = false;
  const page = { options: {}, html: "", postMessage: async () => true, onDidReceiveMessage: () => ({ dispose() {} }), asWebviewUri: (u: unknown) => u, cspSource: "" };
  const view = {
    badge: undefined as unknown,
    get webview() {
      if (disposed) throw new Error("Webview is disposed"); // (as VS Code's, from its onDidDispose on)
      return page;
    },
    visible: false, onDidChangeVisibility: () => ({}), onDidDispose: (f: () => void) => ((dispose = f), {}),
  };
  host.resolveWebviewView(view as never);
  assert.deepEqual(view.badge, { value: 2, tooltip: "2 chats finished" });
  assert.equal(tree.badge, undefined);
  host.setBadge(1, 2);
  assert.deepEqual(view.badge, { value: 1, tooltip: "1 chat needs you" });
  assert.equal(tree.badge, undefined);
  disposed = true;
  dispose();
  assert.deepEqual(tree.badge, { value: 1, tooltip: "1 chat needs you" });
  host.setBadge(0, 0);
  assert.equal(tree.badge, undefined);
});

// Closing the editor tab: VS Code refuses its panel's webview from then on
// (the stub's too), so the view forgets the tab without asking for it, and
// Open in Editor Tab opens a new one (it revealed the closed one, which
// throws)
test("a closed editor tab is forgotten, and Open in Editor Tab opens a new one", () => {
  const dash = {
    onState: () => ({ dispose() {} }), onPetEvent: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), onUsageCameIn: () => ({ dispose() {} }),
    onRuleWaits: () => ({ dispose() {} }), onInChat: () => ({ dispose() {} }),
    state: () => demoState(NOW), setVisible() {}, refreshAll() {}, fetchUsage: async () => undefined,
  };
  const host = new ViewHost(vscode.Uri.file("/ext") as never);
  const pages = new DashboardPages(windowHost, host, dash as never, {} as never, { show() {}, setUpUsageBars() {} }, "@ext:test");
  host.openInEditor();
  const first = recorded.panels.at(-1)!;
  first.dispose();
  assert.deepEqual(host.pages, [], "the closed tab isn't one of the pages");
  host.openInEditor();
  const second = recorded.panels.at(-1)!;
  assert.notEqual(second, first, "a new tab");
  pages.refresh();
  assert.deepEqual((second.sent as { type: string }[]).filter((m) => m.type === "readAgain"), [{ type: "readAgain" }]);
  second.dispose();
});

// A page's view and tab as the core runs them (ViewSurfaces): the pages open (a core that starts later takes
// them as they are, a loaded one too), what each says passed on, and shown or hidden as VS Code says
test("the view's page and the editor tab's are the core's pages: open, loaded, shown and closed as VS Code says", () => {
  const host = new ViewHost(vscode.Uri.file("/ext") as never);
  const opened: string[] = [];
  host.onDidOpen((p) => void opened.push(p.id));
  let said: (m: unknown) => void = () => {}; // (what the view's page says)
  let visibility = () => {};
  const view = {
    badge: undefined as unknown, visible: true,
    webview: { options: {}, html: "", postMessage: async () => true, onDidReceiveMessage: (f: (m: unknown) => void) => ((said = f), { dispose() {} }),
               asWebviewUri: (u: unknown) => u, cspSource: "" },
    onDidChangeVisibility: (f: () => void) => ((visibility = f), {}), onDidDispose: () => ({}),
  };
  host.resolveWebviewView(view as never);
  host.openInEditor();
  const tab = recorded.panels.at(-1)!;
  const [side, editor] = host.pages;
  assert.deepEqual(opened, [side.id, editor.id]);
  assert.deepEqual([side.editorTab, side.visible, side.ready, editor.editorTab, editor.visible, editor.ready], [false, true, false, true, false, false]);
  const heard: unknown[] = [];
  side.onDidReceive((m) => void heard.push(m));
  said({ type: "ready" });
  said({ type: "refresh" });
  assert.equal(side.ready, true, "its script said it's ready");
  assert.deepEqual(heard, [{ type: "ready" }, { type: "refresh" }]);
  const shown: boolean[] = [];
  side.onDidChangeVisible((v) => void shown.push(v));
  editor.onDidChangeVisible((v) => void shown.push(v));
  view.visible = false;
  visibility();
  tab.show(true);
  assert.deepEqual(shown, [false, true]);
  editor.post({ type: "readAgain" });
  assert.deepEqual(tab.sent, [{ type: "readAgain" }]);
  let closed = 0;
  editor.onDidClose(() => void closed++);
  tab.dispose();
  editor.post({ type: "readAgain" });
  assert.deepEqual([closed, tab.sent.length, editor.visible, host.pages.length], [1, 1, false, 1], "closed: nothing more");
  host.dispose();
});

test("the page only runs its own script", () => {
  const host = new ViewHost(vscode.Uri.file("/ext") as never);
  const html = (webview: unknown, editorTab = false) => (host as unknown as { html(webview: unknown, start: object): string }).html(webview, { editorTab });
  const webview = {
    cspSource: "https://example.vscode-cdn.net",
    asWebviewUri: (uri: vscode.Uri) => ({ toString: () => "https://example.vscode-cdn.net" + uri.path }),
  };
  const page = html(webview, true);
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(page)![1];
  assert.match(csp, /^default-src 'none'; base-uri 'none'; form-action 'none'; /);
  const scriptSrc = /script-src ([^;]+)/.exec(csp)![1];
  const nonce = /^'nonce-([A-Za-z0-9+/=]+)'$/.exec(scriptSrc)![1];
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.doesNotMatch(csp, /(^|; )(script-src|default-src) [^;]*unsafe-inline/);
  assert.doesNotMatch(csp, /https?:\/\/(?!example\.vscode-cdn\.net)/); // nothing from outside the extension
  const scripts = page.match(/<script\b[^>]*>/g)!;
  assert.equal(scripts.length, 2);
  for (const tag of scripts) assert.ok(tag.includes(`nonce="${nonce}"`), tag);
  assert.equal(page.match(/<\/script>/g)!.length, 2);
  assert.match(page, /window\.TALPY_DEN = \{"editorTab":true\};/);
  // a nonce for each page
  assert.notEqual(/'nonce-([^']+)'/.exec(html(webview))![1], nonce);
});

// Between sessions (the window's first, while it connects to Talpy Den's core; the next, after the core was lost)
// what a page says waits for the session that comes, and goes to it in order; its ready doesn't wait: it's kept
// (page.ready, which a session that adopts the page reads) and passed on at once, so a core whose hello was taken
// before it hears it
test("what a page says while the window has no session waits for the next one; its ready doesn't", () => {
  const host = new ViewHost(vscode.Uri.file("/ext") as never);
  host.holdMessages(true);
  host.openInEditor();
  const panel = recorded.panels.at(-1)!;
  const page = host.pages[0];
  const heard: unknown[] = [];
  page.onDidReceive((m) => heard.push(m));
  panel.receive({ type: "ready" });
  panel.receive({ type: "refresh" });
  panel.receive({ type: "showTab", tab: "week" });
  assert.deepEqual(heard, [{ type: "ready" }]);
  assert.equal(page.ready, true);
  host.holdMessages(false);
  assert.deepEqual(heard, [{ type: "ready" }, { type: "refresh" }, { type: "showTab", tab: "week" }]);
  panel.receive({ type: "refresh" });
  assert.equal(heard.length, 4, "a session: passed on at once");
  // (what a lost session never answered is asked again of the next; the page's first session: nothing was asked)
  const again = () => (panel.sent as { type: string }[]).filter((m) => m.type === "readAgain").length;
  page.post({ type: "visible", visible: true });
  assert.equal(again(), 0);
  host.holdMessages(true);
  host.holdMessages(false);
  assert.equal(again(), 1);
  // held again (the core lost): a page closed meanwhile says nothing more
  host.holdMessages(true);
  panel.receive({ type: "refresh" });
  panel.dispose();
  host.holdMessages(false);
  assert.equal(heard.length, 4);
  host.dispose();
});
