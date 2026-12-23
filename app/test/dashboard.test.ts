// The dashboard's window (src/main/dashboard.ts AppPages) on the Electron stub: its page per load, what the page says
// (held for the session, the app's to the host), what's posted to it before it's ready, a link's navigation, the
// renderer gone, the page's state and the window's bounds kept, visible and focused, and the window's background.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { mock, test } from "node:test";
import type { DialogTarget } from "../../core/src/app/dialogs";
import type { ViewPage } from "../../core/src/ports";
import { AppPages, SecondStarts } from "../src/main/dashboard";
import { activationGiven, appFocused, remapsOnShow, useActivation } from "../src/main/pageWindow";
import { setAppTheme, useTheme } from "../src/main/windows";
import { type AreaState, EMPTY_AREA } from "../../core/src/shared/area";
import { app, BrowserWindow, screen } from "./electron-stub";

const THEME = path.join(__dirname, "..", "..", "..", "vscode", "webview", "theme.css"); // (app/out/test: the repository's)

// The stand-in's windows are X11's, placed where the app says (windows.ts onWayland), whatever session runs the tests
delete process.env.WAYLAND_DISPLAY;

// The app's state file as AppPages uses it: what it holds, and each write (key, value, when)
function stateFile(values: Record<string, unknown> = {}) {
  const writes: { key: string; value: unknown; at: number }[] = [];
  return {
    writes,
    get: <T>(key: string, fallback: T): T => (key in values ? (values[key] as T) : fallback),
    update: async (key: string, value: unknown) => void writes.push({ key, value, at: Date.now() }),
  };
}

function dashboard(values: Record<string, unknown> = {}, area?: () => AreaState) {
  const state = stateFile(values);
  const routed: { m: unknown; from: DialogTarget }[] = [];
  const logged: string[] = [];
  const pages = new AppPages(state as never, (m, from) => void routed.push({ m, from }), (m) => void logged.push(m), area);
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
  // (what a lost session never answered is asked again of the next; the page's first session: nothing was asked)
  const again = () => d.win().webContents.of("talpy:message").filter((m) => (m as { type: string }).type === "readAgain").length;
  d.opened[0].post({ type: "visible", visible: true });
  assert.equal(again(), 0);
  d.pages.holdMessages(true);
  d.pages.holdMessages(false);
  assert.equal(again(), 1);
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

// The dashboard's window shows the dashboard, both or the chat area, each view at its own size: the
// dashboard alone as before (ui.dashboardBounds), beside the chat area or the area alone each its own (ui.viewSizes;
// the first time both is the dashboard's width and a chat window's, 860 high, and the area alone both's as it was);
// the window stays where it is, its place in ui.dashboardBounds whatever the view
test("setView: each view's own size, the window's place kept", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 3_000_000 });
  try {
    const d = dashboard({ "ui.dashboardBounds": { x: 100, y: 50, width: 460, height: 800 } });
    await d.pages.show();
    const size = (win = d.win()) => {
      const { x, y, width, height } = win.options;
      return { x, y, width, height };
    };
    assert.deepEqual(size(), { x: 100, y: 50, width: 460, height: 800 });
    d.pages.setView("dashboard", 440);
    assert.deepEqual(size(), { x: 100, y: 50, width: 460, height: 800 }, "the view it has: nothing changes");
    d.pages.setView("both", 440);
    assert.deepEqual(size(), { x: 100, y: 50, width: 1200, height: 860 }, "both's first: the dashboard's 440 and a chat window's 760, 860 high");
    // you make it larger and move it
    d.win().setBounds({ x: 200, y: 60, width: 1400, height: 900 });
    mock.timers.tick(1000);
    d.pages.setView("area", 440);
    assert.deepEqual(size(), { x: 200, y: 60, width: 1400, height: 900 }, "the chat area's first: both's as you left it");
    d.win().setBounds({ width: 900, height: 700 });
    d.pages.setView("dashboard", 440);
    assert.deepEqual(size(), { x: 200, y: 60, width: 460, height: 800 }, "the dashboard's own, where the window is now");
    d.pages.setView("both", 440);
    assert.deepEqual(size(), { x: 200, y: 60, width: 1400, height: 900 });
    d.pages.setView("area", 440);
    assert.deepEqual(size(), { x: 200, y: 60, width: 900, height: 700 });
    // kept: the place and the dashboard's own size in ui.dashboardBounds; both's and the area's in ui.viewSizes
    const last = (key: string) => d.state.writes.filter((w) => w.key === key).at(-1)?.value;
    d.win().close();
    assert.deepEqual(last("ui.dashboardBounds"), { x: 200, y: 60, width: 460, height: 800 });
    assert.deepEqual(last("ui.viewSizes"), { both: { width: 1400, height: 900 }, area: { width: 900, height: 700 } });
    // made again in a view: its size there, at the place kept
    const again = dashboard({ "ui.dashboardBounds": last("ui.dashboardBounds"), "ui.viewSizes": last("ui.viewSizes") });
    again.pages.setView("both", 440);
    await again.pages.show();
    assert.deepEqual(size(again.win()), { x: 200, y: 60, width: 1400, height: 900 });
    // on its screen: at the screen's right edge it grows leftwards; larger than the screen, as large as it
    const docked = dashboard({ "ui.dashboardBounds": { x: 1480, y: 100, width: 440, height: 780 } });
    await docked.pages.show();
    docked.pages.setView("both", 440);
    assert.deepEqual(size(docked.win()), { x: 720, y: 100, width: 1200, height: 860 });
    const displays = screen.displays;
    screen.displays = [{ workArea: { x: 0, y: 0, width: 1024, height: 700 } }];
    try {
      const small = dashboard({ "ui.dashboardBounds": { x: 500, y: 0, width: 440, height: 600 } });
      await small.pages.show();
      small.pages.setView("both", 440);
      assert.deepEqual(size(small.win()), { x: 0, y: 0, width: 1024, height: 700 });
    } finally {
      screen.displays = displays;
    }
    // maximized or full screen: its size is the screen's, left as it is (the page lays itself out for it)
    for (const how of ["maximized", "fullScreen"] as const) {
      const max = dashboard();
      await max.pages.show();
      max.win()[how] = true;
      max.pages.setView("both", 440);
      assert.deepEqual([max.win().options.width, max.win().options.height], [440, 780], how);
    }
  } finally {
    mock.timers.reset();
  }
});

// The page starts with the area as the app keeps it (config.area), asked as each page begins: a reload's is what's so
// then, so its first frame is already its view's
test("the dashboard's page starts with the chat area as it's kept, each page as it begins", async () => {
  let area: AreaState = { ...EMPTY_AREA, view: "area", dashWidth: 500 };
  const d = dashboard({}, () => area);
  await d.pages.show();
  const config = () => (d.win().webContents.fromPage("talpy:config") as { config: unknown }).config;
  // (bothSize: the window's in "both", as viewSize has it: the first time, the dashboard's width and 760, 860 high)
  assert.deepEqual(config(), { editorTab: false, shell: "app", area, bothSize: { width: 1260, height: 860 } });
  area = { ...area, view: "both" };
  assert.deepEqual(config(), { editorTab: false, shell: "app", area: { ...EMPTY_AREA, view: "both", dashWidth: 500 }, bothSize: { width: 1260, height: 860 } },
    "a reload's");
  const plain = dashboard();
  await plain.pages.show();
  assert.deepEqual((plain.win().webContents.fromPage("talpy:config") as { config: unknown }).config,
    { editorTab: false, shell: "app", area: EMPTY_AREA, bothSize: { width: 1200, height: 860 } }, "none given: the dashboard alone");
  const kept = dashboard({ "ui.viewSizes": { both: { width: 1300, height: 900 } } });
  await kept.pages.show();
  assert.deepEqual(((kept.win().webContents.fromPage("talpy:config") as { config: { bothSize: unknown } }).config).bothSize, { width: 1300, height: 900 },
    "both's kept size");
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

// The app quitting (before-quit): a show asked then (the first start's question as the quit lands) makes no window,
// which Electron's quit wouldn't close
test("show while the app quits makes no window and shows nothing", async () => {
  const d = dashboard();
  let shows = 0;
  d.pages.onDidShow(() => void shows++);
  d.pages.quitting();
  const made = BrowserWindow.made.length;
  await d.pages.show();
  assert.deepEqual([BrowserWindow.made.length - made, d.pages.window, shows], [0, undefined, 0]);
  // (one open already isn't shown again either)
  const e = dashboard();
  await e.pages.show();
  e.pages.hide();
  e.pages.quitting();
  await e.pages.show();
  assert.equal(e.pages.visible, false);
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

// What theme.css says the page's background is (its view's: the side bar's), for a theme's palette
function themeValue(key: string, name: string): string {
  const css = fs.readFileSync(THEME, "utf8");
  const block = new RegExp(`html\\[data-theme="${key}"\\] \\{([^}]*)\\}`).exec(css)![1];
  return new RegExp(`--vscode-${name}: ([^;]+);`).exec(block)![1];
}

// (the app's theme: your VS Code theme, which main.ts follows and sets)
test("the window's background is its page's, as theme.css has it, and follows the app's theme", async () => {
  useTheme(THEME);
  setAppTheme({ id: "Dark Modern", key: "dark", kind: "dark", name: "Dark Modern" });
  try {
    const d = dashboard();
    await d.pages.show();
    assert.equal(d.win().options.backgroundColor, themeValue("dark", "sideBar-background"), "before the page paints: no flash of another colour");
    const light = { id: "Light+", key: "light-plus", kind: "light", name: "Light+" } as const;
    setAppTheme(light);
    assert.equal(d.win().background, themeValue("light-plus", "sideBar-background"));
    assert.deepEqual(d.win().webContents.of("talpy:theme"), [light]);
  } finally {
    setAppTheme({ id: "Dark Modern", key: "dark", kind: "dark", name: "Dark Modern" });
  }
});

// Wayland (Fedora's KDE): Electron says nothing of a window minimized there (no minimize event: electron.d.ts, "On
// Wayland, 'minimized' is not currently a supported state"), so the page's document says it (the preload's
// talpy:visible, its visibilityState): a window shown whose document is hidden isn't visible, its page told so
test("a window whose document is hidden (minimized where Electron isn't told) isn't visible; seen again, it is", async () => {
  const d = dashboard();
  await d.pages.show();
  d.begin();
  const told: boolean[] = [];
  d.opened[0].onDidChangeVisible((v) => void told.push(v));
  let changes = 0;
  d.pages.onDidChangeVisible(() => void changes++);
  d.win().webContents.fromPage("talpy:visible", false);
  assert.deepEqual([d.pages.visible, d.opened[0].visible, told, changes], [false, false, [false], 1]);
  d.win().webContents.fromPage("talpy:visible", true);
  assert.deepEqual([d.pages.visible, told, changes], [true, [false, true], 2]);
  // (a message that isn't a boolean: nothing)
  d.win().webContents.fromPage("talpy:visible", "no");
  assert.equal(d.pages.visible, true);
  // a new document starts as seen till it says
  d.win().webContents.fromPage("talpy:visible", false);
  d.begin();
  assert.equal(d.pages.visible, true);
});

// Wayland: a window mapped but not focused (behind another, or minimized there) isn't brought up by focus() alone (KWin's
// focus-stealing prevention: the task bar flashes); it's mapped anew (hidden, then shown), as KWin focuses a window that
// maps. On X11 focus() brings it up, so it's left mapped
test("show on Wayland maps anew a window that's mapped but not focused; on X11 it's only focused", async () => {
  const events = (win: BrowserWindow) => {
    const seen: string[] = [];
    for (const e of ["hide", "show", "focus"]) win.on(e, () => void seen.push(e));
    return seen;
  };
  for (const ozone of ["wayland", "x11"]) {
    app.commandLine.switches.set("ozone-platform", ozone);
    try {
      const d = dashboard();
      await d.pages.show();
      const win = d.win();
      new BrowserWindow().focus(); // (another window has the focus)
      const seen = events(win);
      await d.pages.show();
      assert.deepEqual(seen, ozone === "wayland" ? ["hide", "show", "focus"] : ["show", "focus"], ozone);
      assert.equal(d.pages.focused, true);
      // focused already: nothing to map anew
      seen.length = 0;
      await d.pages.show();
      assert.deepEqual(seen, ["show", "focus"], `${ozone}: focused`);
    } finally {
      app.commandLine.switches.delete("ozone-platform");
    }
  }
});

// But while a window of the app's has the focus (Add to the chat area from a chat's window), the request is the
// focused app's own, which KWin's xdg-activation grants: focus() alone, the window left where it is, never mapped anew
// (KWin would place it again, beside the chat's window)
test("show on Wayland while another window of the app's has the focus: focused where it is, not mapped anew", async () => {
  app.commandLine.switches.set("ozone-platform", "wayland");
  try {
    const d = dashboard();
    await d.pages.show();
    const win = d.win();
    const other = dashboard(); // (another window of the app's: a chat's, say)
    await other.pages.show();
    const otherWin = other.win();
    assert.equal(other.pages.focused, true);
    const seen: string[] = [];
    for (const e of ["hide", "show", "focus"]) win.on(e, () => void seen.push(e));
    await d.pages.show();
    assert.deepEqual(seen, ["show", "focus"], "not hidden first");
    assert.equal(d.pages.focused, true);
    // that window gone, another app's in front: mapped anew, as before
    other.pages.dispose();
    otherWin.destroy();
    new BrowserWindow().focus();
    seen.length = 0;
    await d.pages.show();
    assert.deepEqual(seen, ["hide", "show", "focus"]);
    d.pages.dispose();
    win.destroy();
  } finally {
    app.commandLine.switches.delete("ozone-platform");
  }
});

// GNOME with Wayland (useActivation): a show a tray's click brings (its host gave an xdg-activation token with it,
// activationGiven) is Chromium's activation alone, which Mutter grants where the window is, unminimized; not focused
// within 400 ms (no token after all), it's mapped anew. With no click (a second start, the global shortcut), one over
// 2 s before, or elsewhere (KDE: useActivation off), mapped anew at once, as before
test("on GNOME with Wayland, a tray click's show brings the window up by activation where it is, else maps it anew", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 5_000_000 });
  app.commandLine.switches.set("ozone-platform", "wayland");
  useActivation(true);
  try {
    const d = dashboard();
    await d.pages.show();
    const win = d.win();
    const seen: string[] = [];
    for (const e of ["hide", "show", "focus", "restore"]) win.on(e, () => void seen.push(e));
    // (minimized by its own title bar, another app in front; then a show)
    const away = (click: boolean, minimize = true) => {
      if (minimize) win.minimize();
      new BrowserWindow().focus();
      if (click) activationGiven();
      seen.length = 0;
    };
    away(true);
    await d.pages.show();
    assert.deepEqual(seen, ["restore"], "restored (Chromium activates it with the token), not mapped anew");
    win.focus(); // (Mutter granted it: focused where it is)
    mock.timers.tick(1000);
    assert.deepEqual(seen, ["restore", "focus"], "focused: nothing more");
    away(true);
    await d.pages.show();
    mock.timers.tick(399);
    assert.deepEqual(seen, ["restore"]);
    mock.timers.tick(1);
    assert.deepEqual(seen, ["restore", "hide", "show", "focus"], "no focus within 400 ms: no token after all, mapped anew");
    // behind another app's window, not minimized: shown, which activates it
    away(true, false);
    await d.pages.show();
    assert.deepEqual(seen, ["show"]);
    win.focus();
    mock.timers.tick(1000);
    assert.deepEqual(seen, ["show", "focus"]);
    // hidden meanwhile (the tray's click again): not shown by the fallback
    away(true);
    await d.pages.show();
    d.pages.hide();
    mock.timers.tick(1000);
    assert.deepEqual(seen, ["restore", "hide"]);
    await d.pages.show();
    win.focus();
    // no click (a second start, the global shortcut), or one over 2 s before: mapped anew at once
    away(false);
    await d.pages.show();
    assert.deepEqual(seen, ["restore", "hide", "show", "focus"], "no click");
    away(true);
    mock.timers.tick(2001);
    await d.pages.show();
    assert.deepEqual(seen, ["restore", "hide", "show", "focus"], "a click too long before");
    // a click's token is the next show's alone: the show after it maps anew
    away(true);
    await d.pages.show();
    win.focus();
    away(false);
    await d.pages.show();
    assert.deepEqual(seen, ["restore", "hide", "show", "focus"], "the token taken by the show before");
    // KDE (off): mapped anew, the click or not
    useActivation(false);
    away(true);
    await d.pages.show();
    assert.deepEqual(seen, ["restore", "hide", "show", "focus"], "KDE");
    d.pages.dispose();
    win.destroy();
  } finally {
    useActivation(false);
    app.commandLine.switches.delete("ozone-platform");
    mock.timers.reset();
  }
});

// GNOME with Wayland: a window's first show, its page still loading, asks Chromium for no activation (showInactive):
// Chromium asks Mutter for activation tokens till the window's first frame is drawn and drops each one that came before
// it, and GNOME 48 and earlier show their busy cursor for each token never used, 15 s. Mutter focuses a new window as it
// maps. A tray click's first show (its token there), one while a window of the app has the focus (a chat opened in its
// own window from the dashboard: Chromium's token from the focused window is used, and Mutter's focus-new-windows
// 'strict' focuses a new window only so) and every later show are as before; elsewhere (KDE), as before
test("on GNOME with Wayland, a window's first show asks for no activation: shown inactive; later shows as before", async () => {
  app.commandLine.switches.set("ozone-platform", "wayland");
  const calls: string[] = [];
  const spied = (win: () => BrowserWindow) => (name: "show" | "showInactive" | "focus") => {
    const original = BrowserWindow.prototype[name];
    mock.method(BrowserWindow.prototype, name, function (this: BrowserWindow) {
      if (this === win()) calls.push(name);
      original.call(this);
    });
  };
  try {
    assert.equal(appFocused(), false, "no window of an earlier test left with the focus (it would make this show activate)");
    useActivation(true);
    let d = dashboard();
    for (const name of ["show", "showInactive", "focus"] as const) spied(() => d.win())(name);
    await d.pages.show();
    assert.deepEqual(calls, ["showInactive"], "its first show: no activation asked");
    d.win().focus(); // (Mutter focuses it as it maps)
    d.pages.hide();
    calls.length = 0;
    await d.pages.show();
    assert.deepEqual(calls, ["show", "focus"], "shown again: as before");
    // a first show while a window of the app has the focus: activated from it
    const focused = d;
    d = dashboard();
    calls.length = 0;
    await d.pages.show();
    assert.deepEqual(calls, ["show", "focus"], "opened from a focused window of the app");
    d.pages.dispose();
    focused.pages.dispose();
    // a tray click's first show: Chromium activates it with the click's token
    d = dashboard();
    calls.length = 0;
    activationGiven();
    await d.pages.show();
    assert.deepEqual(calls, ["show", "focus"], "a tray click's");
    d.pages.dispose();
    // KDE (off): as before
    useActivation(false);
    d = dashboard();
    calls.length = 0;
    await d.pages.show();
    assert.deepEqual(calls, ["show", "focus"], "KDE");
    d.pages.dispose();
  } finally {
    useActivation(false);
    mock.restoreAll();
    app.commandLine.switches.delete("ozone-platform");
  }
});

test("remapsOnShow: only on Wayland, mapped, unfocused, and no window of the app's focused", () => {
  const base = { wayland: true, mapped: true, focused: false, appFocused: false };
  assert.equal(remapsOnShow(base), true);
  assert.equal(remapsOnShow({ ...base, wayland: false }), false);
  assert.equal(remapsOnShow({ ...base, mapped: false }), false, "hidden: shown, a map of its own");
  assert.equal(remapsOnShow({ ...base, focused: true }), false);
  assert.equal(remapsOnShow({ ...base, appFocused: true }), false);
});

// GNOME's Mutter maps a hidden window at the size it had, dropping one asked meanwhile (the chat area opened from the
// tray while the dashboard was hidden stayed at 440 px, and that was kept, on Ubuntu 26.04): asked
// again as it shows, no view's size kept till then; and never a size larger than every screen
test("on Wayland a view's size asked while hidden is asked again as it shows, and none larger than the screen", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 3_000_000 });
  app.commandLine.switches.set("ozone-platform", "wayland");
  try {
    const d = dashboard();
    await d.pages.show();
    d.begin();
    d.ready();
    const win = d.win();
    const last = () => d.state.writes.filter((w) => w.key === "ui.viewSizes").at(-1)?.value;
    d.pages.hide();
    d.pages.setView("both", 440);
    win.setBounds({ width: 440, height: 780 }); // (Mutter: the size asked dropped)
    mock.timers.tick(1000);
    assert.equal(last(), undefined, "440 not kept as both's");
    await d.pages.show();
    mock.timers.tick(100);
    assert.deepEqual([win.options.width, win.options.height], [1200, 860], "asked again once shown");
    mock.timers.tick(1000);
    assert.deepEqual(last(), { both: { width: 1200, height: 860 } });
    // a kept size larger than every screen (1920 × 1080 here): the screen's, and not kept
    const big = dashboard({ "ui.viewSizes": { both: { width: 2400, height: 1400 } } });
    await big.pages.show();
    big.begin();
    big.ready();
    big.pages.setView("both", 440);
    assert.deepEqual([big.win().options.width, big.win().options.height], [1920, 1080]);
    big.win().setBounds({ width: 2400, height: 1400 }); // (grown past it all the same)
    mock.timers.tick(1000);
    assert.equal(big.state.writes.filter((w) => w.key === "ui.viewSizes").length, 0, "not kept");
  } finally {
    app.commandLine.switches.delete("ozone-platform");
    mock.timers.reset();
  }
});

// A view switch the window won't be resized for (maximized, full screen, or its size already the view's): the page told
// (viewSwitchFixed), so it ends the switch at once rather than wait for a resize that never comes; un-maximized (or out
// of full screen), the window takes the view's own size, not the one it had before the switch
test("a view switch while maximized: the page told it won't resize; un-maximized, the view's own size", async () => {
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: 3_000_000 });
  try {
    for (const how of [["maximized", "unmaximize"], ["fullScreen", "leave-full-screen"]] as const) {
      const d = dashboard({ "ui.viewSizes": { both: { width: 1400, height: 900 } } });
      d.pages.setView("both", 440);
      await d.pages.show();
      d.begin();
      d.ready();
      const fixed = () => d.win().webContents.of("talpy:message").filter((m) => (m as { type?: string }).type === "viewSwitchFixed").length;
      d.win()[how[0]] = true;
      d.pages.setView("dashboard", 440);
      assert.equal(fixed(), 1, how[0]);
      assert.deepEqual([d.win().options.width, d.win().options.height], [1400, 900], "left as it is");
      d.win()[how[0]] = false;
      d.win().emit(how[1]);
      assert.deepEqual([d.win().options.width, d.win().options.height], [440, 780], "the dashboard's own size");
      mock.timers.tick(1000);
      const last = (key: string) => d.state.writes.filter((w) => w.key === key).at(-1)?.value as { width: number } | undefined;
      assert.equal(last("ui.dashboardBounds")?.width, 440, "the dashboard's size kept as its own");
    }
    // the view's size the window has already (both's and the area's alike): no resize comes either
    const same = dashboard({ "ui.viewSizes": { both: { width: 1400, height: 900 }, area: { width: 1400, height: 900 } } });
    same.pages.setView("both", 440);
    await same.pages.show();
    same.begin();
    same.ready();
    same.pages.setView("area", 440);
    assert.equal(same.win().webContents.of("talpy:message").filter((m) => (m as { type?: string }).type === "viewSwitchFixed").length, 1);
    same.pages.setView("dashboard", 440);
    assert.equal(same.win().webContents.of("talpy:message").filter((m) => (m as { type?: string }).type === "viewSwitchFixed").length, 1, "resized: not told");
    // only moved (kept on its screen at the same size): no resize comes, so it's told too
    const moved = dashboard({ "ui.dashboardBounds": { x: 1490, y: 100, width: 440, height: 780 }, "ui.viewSizes": { both: { width: 440, height: 780 } } });
    await moved.pages.show();
    moved.begin();
    moved.ready();
    moved.pages.setView("both", 440);
    assert.deepEqual([moved.win().options.x, moved.win().options.width], [1480, 440], "moved in");
    assert.equal(moved.win().webContents.of("talpy:message").filter((m) => (m as { type?: string }).type === "viewSwitchFixed").length, 1, "moved only: told");
  } finally {
    mock.timers.reset();
  }
});

// At the screen's right edge, the dashboard moved in for both (it grows leftwards); back to the dashboard alone, it goes
// back where it was, unless you moved it meanwhile
test("both, then the dashboard alone: the window goes back where it was before it was moved in", async () => {
  const d = dashboard({ "ui.dashboardBounds": { x: 1400, y: 100, width: 440, height: 780 } });
  await d.pages.show();
  const place = () => [d.win().options.x, d.win().options.y];
  d.pages.setView("both", 440);
  assert.deepEqual(place(), [720, 100], "moved in");
  d.pages.setView("dashboard", 440);
  assert.deepEqual(place(), [1400, 100], "back where it was");
  d.pages.setView("both", 440);
  d.win().setBounds({ x: 600, y: 100 }); // (you move it)
  d.pages.setView("dashboard", 440);
  assert.deepEqual(place(), [600, 100], "where you put it");
});

// Wayland: a window's place is the compositor's (getNormalBounds' x and y are always 0 there: Electron's note), so a view
// switch sets its size alone, never clamped to the screen at the origin, and no place is kept
test("on Wayland a view switch sets the size alone, and the place isn't kept", async () => {
  app.commandLine.switches.set("ozone-platform", "wayland");
  const displays = screen.displays;
  screen.displays = [{ workArea: { x: 0, y: 0, width: 1280, height: 800 } }, { workArea: { x: 1280, y: 0, width: 2560, height: 1440 } }];
  try {
    const d = dashboard({ "ui.dashboardBounds": { x: 1500, y: 100, width: 440, height: 780 } });
    await d.pages.show();
    d.win().options.x = 0; // (what Electron says there)
    d.win().options.y = 0;
    d.pages.setView("both", 440);
    assert.deepEqual([d.win().options.width, d.win().options.height], [1200, 860]);
    d.win().options.width = 1600; // (you make it wider, on the large screen)
    d.pages.setView("dashboard", 440);
    d.pages.setView("both", 440);
    assert.deepEqual([d.win().options.width, d.win().options.height], [1600, 860], "not clamped to the screen at the origin");
    d.win().close();
    const kept = d.state.writes.filter((w) => w.key === "ui.dashboardBounds").at(-1)?.value;
    assert.deepEqual(kept, { x: 1500, y: 100, width: 440, height: 780 }, "the place as it was kept, not 0,0");
  } finally {
    screen.displays = displays;
    app.commandLine.switches.delete("ozone-platform");
  }
});

// A second start (talpy-den again): the dashboard brought up, but with --hidden (the autostart entry's), which never
// shows anything; one before the app is ready shows it once it is
test("a second start shows the dashboard, but with --hidden; one before the app is ready, once it is", async () => {
  const shows: string[] = [];
  const pages = { show: async () => void shows.push("shown") };
  const starts = new SecondStarts();
  starts.started(["/opt/talpy-den/talpy-den", "--hidden"]);
  starts.started(["/opt/talpy-den/talpy-den"]);
  assert.deepEqual(shows, [], "not ready: waits");
  assert.equal(starts.ready(pages), true, "one waited");
  assert.deepEqual(shows, ["shown"]);
  starts.started(["/opt/talpy-den/talpy-den", "--hidden"]);
  assert.deepEqual(shows, ["shown"], "--hidden: nothing");
  starts.started(["/opt/talpy-den/talpy-den"]);
  assert.deepEqual(shows, ["shown", "shown"]);
  const hidden = new SecondStarts();
  hidden.started(["talpy-den", "--hidden"]);
  assert.equal(hidden.ready(pages), false);
});
