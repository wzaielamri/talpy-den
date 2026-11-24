// The dashboard's window (src/main/dashboard.ts AppPages) on the Electron stub: its page per load, what the page says
// (held for the session, the app's to the host), what's posted to it before it's ready, a link's navigation, the
// renderer gone, the page's state and the window's bounds kept, visible and focused, and the window's background.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { mock, test } from "node:test";
import type { DialogTarget } from "../../core/src/app/dialogs";
import type { ViewPage } from "../../core/src/ports";
import { AppPages } from "../src/main/dashboard";
import { useTheme } from "../src/main/windows";
import { BrowserWindow, nativeTheme } from "./electron-stub";

const THEME = path.join(__dirname, "..", "..", "..", "vscode", "webview", "theme.css"); // (app/out/test: the repository's)

// The app's state file as AppPages uses it: what it holds, and each write (key, value, when)
function stateFile(values: Record<string, unknown> = {}) {
  const writes: { key: string; value: unknown; at: number }[] = [];
  return {
    writes,
    get: <T>(key: string, fallback: T): T => (key in values ? (values[key] as T) : fallback),
    update: async (key: string, value: unknown) => void writes.push({ key, value, at: Date.now() }),
  };
}

function dashboard(values: Record<string, unknown> = {}) {
  const state = stateFile(values);
  const routed: { m: unknown; from: DialogTarget }[] = [];
  const logged: string[] = [];
  const pages = new AppPages(state as never, (m, from) => void routed.push({ m, from }), (m) => void logged.push(m));
  const opened: ViewPage[] = [];
  pages.onDidOpen((page) => void opened.push(page));
  const win = () => BrowserWindow.made.at(-1)!;
  // (a document begins in the window: its preload asks for its config; its script says it's ready)
  const begin = () => win().webContents.fromPage("talpy:config");
  const ready = () => win().webContents.fromPage("talpy:post", { type: "ready" });
  return { pages, state, routed, logged, opened, win, begin, ready };
}

test("what the page says waits for the session, in order, but ready; what's the app's goes to the host at once", async () => {
  const d = dashboard();
  d.pages.holdMessages(true);
  await d.pages.show();
  d.begin();
  const heard: unknown[] = [];
  d.opened[0].onDidReceive((m) => void heard.push((m as { type: string }).type));
  const say = (m: unknown) => d.win().webContents.fromPage("talpy:post", m);
  d.ready();
  say({ type: "refresh" });
  say({ type: "dialogAnswer", id: 7, index: 0 });
  say({ type: "oldChats" });
  assert.deepEqual(heard, ["ready"]);
  assert.deepEqual(d.routed.map((r) => (r.m as { type: string }).type), ["dialogAnswer"]);
  assert.equal(d.routed[0].from, d.pages.target, "from the page's own target");
  d.pages.holdMessages(false);
  assert.deepEqual(heard, ["ready", "refresh", "oldChats"]);
  // a message from anywhere but the app's page is dropped
  d.win().webContents.url = "https://example.com/";
  say({ type: "refresh" });
  assert.equal(heard.length, 3);
});

test("what's posted before the page is ready waits for it, in order, a thousand at most", async () => {
  const d = dashboard();
  await d.pages.show();
  d.begin();
  for (let n = 1; n <= 1005; n++) d.opened[0].post({ type: "visible", visible: n % 2 === 0 } as never);
  const sent = () => d.win().webContents.of("talpy:message");
  assert.equal(sent().length, 0);
  d.ready();
  assert.equal(sent().length, 1000);
  assert.deepEqual([sent()[0], sent()[999]], [{ type: "visible", visible: false }, { type: "visible", visible: true }]);
});

test("a reload is a new page: the old one's target closes, the new one is the target once ready", async () => {
  const d = dashboard();
  await d.pages.show();
  d.begin();
  d.ready();
  const first = d.pages.target!;
  let closed = 0;
  first.onDidClose(() => void closed++);
  d.begin(); // (the next document)
  assert.deepEqual([closed, d.pages.target, d.opened.length], [1, undefined, 2]);
  d.ready();
  assert.ok(d.pages.target && d.pages.target !== first);
});

// Each page that loads is told to the app's host (onDidLoadPage, the shell's onDidOpenPage): what the host posts to it
// (the settings page's rows) waits till it's ready, and goes before the session's first state
test("each page that loads is told, with its target: what's posted to it goes once it's ready, first", async () => {
  const d = dashboard();
  const loaded: unknown[] = [];
  d.pages.onDidLoadPage((target) => {
    loaded.push(target);
    target.post({ type: "appShow", what: "settings" });
  });
  await d.pages.show();
  d.begin();
  assert.equal(loaded.length, 1);
  assert.deepEqual(d.win().webContents.of("talpy:message"), [], "not before it's ready");
  d.ready();
  assert.equal(loaded[0], d.pages.target, "the page's own target");
  assert.deepEqual(d.win().webContents.of("talpy:message"), [{ type: "appShow", what: "settings" }]);
  d.begin(); // (a reload: the next document)
  assert.equal(loaded.length, 2);
  assert.notEqual(loaded[1], loaded[0]);
});

// A link clicked on the page starts a navigation (did-start-navigation comes first), which will-navigate cancels and
// hands to the browser (security.ts): the page stays, and so does everything that goes to it
test("a navigation a link starts leaves the page as it is", async () => {
  const d = dashboard();
  await d.pages.show();
  d.begin();
  d.ready();
  const target = d.pages.target!;
  let closed = 0;
  target.onDidClose(() => void closed++);
  d.win().webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "https://example.com/plan" });
  assert.deepEqual([closed, d.pages.target === target, d.pages.pages.length], [0, true, 1]);
  d.opened[0].post({ type: "visible", visible: true } as never);
  assert.deepEqual(d.win().webContents.of("talpy:message").at(-1), { type: "visible", visible: true });
});

test("the renderer gone: the page loads again, three times a minute at most; then not till the dashboard is shown again", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    const d = dashboard();
    await d.pages.show();
    d.begin();
    d.ready();
    const contents = d.win().webContents;
    const gone = () => contents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
    for (let i = 0; i < 4; i++) {
      gone();
      mock.timers.tick(10_000);
    }
    assert.deepEqual([contents.reloads, d.pages.target, d.logged.length], [3, undefined, 1]);
    assert.match(d.logged[0], /^The dashboard's page stopped 4 times within a minute/);
    gone();
    assert.equal(contents.reloads, 3, "nothing more, nothing more said");
    assert.equal(d.logged.length, 1);
    await d.pages.show(); // (you open the dashboard: it loads again, and the count starts over)
    assert.equal(contents.reloads, 4);
    mock.timers.tick(61_000);
    gone();
    assert.equal(contents.reloads, 5);
  } finally {
    mock.timers.reset();
  }
});

test("the page's state is kept in the state file, written at most once a second, and is the next page's", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 2_000_000 });
  try {
    const d = dashboard({ "ui.dashboard": { tab: "week" } });
    await d.pages.show();
    assert.deepEqual((d.win().webContents.fromPage("talpy:config") as { state: unknown }).state, { tab: "week" }, "what was kept");
    const set = (s: unknown) => d.win().webContents.fromPage("talpy:state", s);
    set({ tab: "chats" });
    mock.timers.tick(0);
    set({ tab: "perms" });
    mock.timers.tick(300);
    set({ tab: "projects" });
    mock.timers.tick(699);
    assert.deepEqual(d.state.writes.map((w) => w.value), [{ tab: "chats" }]);
    mock.timers.tick(1);
    assert.deepEqual(d.state.writes.map((w) => [w.key, w.value]), [["ui.dashboard", { tab: "chats" }], ["ui.dashboard", { tab: "projects" }]]);
    assert.equal(d.state.writes[1].at - d.state.writes[0].at, 1000);
    assert.deepEqual((d.win().webContents.fromPage("talpy:config") as { state: unknown }).state, { tab: "projects" }, "a reload's");
  } finally {
    mock.timers.reset();
  }
});

test("the window's bounds: 440×780 the first time; those kept where they're on a screen, else their size alone", async () => {
  const made = async (bounds: unknown) => {
    const d = dashboard(bounds === undefined ? {} : { "ui.dashboardBounds": bounds });
    await d.pages.show();
    const { width, height, x, y } = d.win().options;
    return { width, height, x, y };
  };
  assert.deepEqual(await made(undefined), { width: 440, height: 780, x: undefined, y: undefined });
  assert.deepEqual(await made({ x: 100, y: 50, width: 500, height: 900 }), { width: 500, height: 900, x: 100, y: 50 });
  assert.deepEqual(await made({ x: 5000, y: 50, width: 500, height: 900 }), { width: 500, height: 900, x: undefined, y: undefined }, "off every screen");
  for (const bad of [{ width: 100, height: 900 }, { width: "500", height: 900 }, { width: 500.5, height: 900 }, "big", null]) {
    assert.deepEqual(await made(bad), { width: 440, height: 780, x: undefined, y: undefined }, JSON.stringify(bad));
  }
  // where it is as it closes is kept
  const d = dashboard();
  await d.pages.show();
  d.win().close();
  assert.deepEqual(d.state.writes.map((w) => w.key), ["ui.dashboardBounds"]);
});

test("visible is shown and not minimized, focused follows the window, and each change is told", async () => {
  const d = dashboard();
  let focusChanges = 0;
  let visibleChanges = 0;
  d.pages.onDidChangeFocus(() => void focusChanges++);
  d.pages.onDidChangeVisible(() => void visibleChanges++);
  await d.pages.show();
  d.begin();
  const told: boolean[] = [];
  d.opened[0].onDidChangeVisible((v) => void told.push(v));
  const now = () => [d.pages.visible, d.pages.focused, d.opened[0].visible];
  assert.deepEqual(now(), [true, true, true]);
  d.win().minimize();
  assert.deepEqual(now(), [false, true, false]);
  d.win().emit("blur");
  d.win().restore();
  assert.deepEqual(now(), [true, false, true]);
  d.pages.hide();
  assert.deepEqual(now(), [false, false, false]);
  assert.deepEqual(told, [false, true, false]);
  assert.equal(focusChanges, 2);
  assert.equal(visibleChanges, 4, "shown, minimized, restored, hidden: each told (the log panel's lines follow it)");
  d.pages.quitting(); // (as the app quits: till then closing it only hides it, tray.test.ts)
  d.win().close();
  assert.deepEqual([d.pages.visible, d.pages.focused, d.pages.pages.length], [false, false, 0]);
});

// Disposed (the app quits), its page is closed and gone: nothing reaches it through pages or target any more
test("disposed, the dashboard's page is gone: no page, no target", async () => {
  const d = dashboard();
  await d.pages.show();
  d.begin();
  d.ready();
  let closed = 0;
  d.pages.target!.onDidClose(() => void closed++);
  d.pages.dispose();
  assert.deepEqual([closed, d.pages.pages.length, d.pages.target], [1, 0, undefined]);
});

// What theme.css says the page's background is (its view's: the side bar's), for a theme
function themeValue(dark: boolean, name: string): string {
  const css = fs.readFileSync(THEME, "utf8");
  const block = new RegExp(`html\\[data-theme="${dark ? "dark" : "light"}"\\] \\{([^}]*)\\}`).exec(css)![1];
  return new RegExp(`--vscode-${name}: ([^;]+);`).exec(block)![1];
}

test("the window's background is its page's, as theme.css has it, and follows the system's theme", async () => {
  useTheme(THEME);
  nativeTheme.shouldUseDarkColors = true;
  try {
    const d = dashboard();
    await d.pages.show();
    assert.equal(d.win().options.backgroundColor, themeValue(true, "sideBar-background"), "before the page paints: no flash of another colour");
    nativeTheme.shouldUseDarkColors = false;
    nativeTheme.emit("updated");
    assert.equal(d.win().background, themeValue(false, "sideBar-background"));
    assert.deepEqual(d.win().webContents.of("talpy:theme"), [false]);
  } finally {
    nativeTheme.shouldUseDarkColors = false;
  }
});
