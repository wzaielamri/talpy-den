// The app's own title bar (src/main/titleBar.ts) on the Electron stub: the window's options for each Title bar
// setting (VS Code's for its custom title bar on Linux: no frame of the desktop's), what the page starts with, the
// window's focus and maximized state told to the page once each change, what the page's bar asks of the window (its
// buttons, its menu), the desktop's right-click on the bar's drag region, and the dashboard's window taking a changed
// setting the next time it opens.

import assert from "node:assert/strict";
import { test } from "node:test";
import { AppPages } from "../src/main/dashboard";
import { mappedWindows, PageLoad, PageWindow } from "../src/main/pageWindow";
import { frameOptions, setTitleBarStyle, type TitleBarStyle, titleBarOf } from "../src/main/titleBar";
import type { PageStart } from "../src/main/windows";
import { BrowserWindow, screen } from "./electron-stub";

// The stand-in's windows are X11's, placed where the app says (windows.ts onWayland), whatever session runs the tests
delete process.env.WAYLAND_DISPLAY;

// A window of the app's made while the setting is style, as the dashboard's and a chat's are (PageWindow)
function open(style: TitleBarStyle) {
  setTitleBarStyle(style);
  const routed: unknown[] = [];
  const received: unknown[] = [];
  const w = new PageWindow({
    page: "chat", title: "Fix the parser — Talpy Chat", bounds: { width: 760, height: 860, x: 100, y: 50 }, config: { tab: "chat" }, state: undefined,
    load: (contents) => new PageLoad(contents), receive: (m) => void received.push(m), route: (m) => void routed.push(m),
    stopped: "A Talpy Chat window's page", again: "you open its chat again", log: () => undefined,
  });
  const win = w.win as unknown as BrowserWindow;
  const contents = win.webContents;
  return {
    w, win, routed, received,
    // (a document begins: its preload asks for its config; its script says it's ready)
    start: () => contents.fromPage("talpy:config") as PageStart,
    ready: () => contents.fromPage("talpy:post", { type: "ready" }),
    say: (m: unknown) => contents.fromPage("talpy:post", m),
    told: () => contents.of("talpy:message").filter((m) => String((m as { type?: string }).type).startsWith("appWindow")),
  };
}

test("each window takes the Title bar setting as it's made: the app's own has no frame of the desktop's and its page starts with how the window is", () => {
  assert.equal(titleBarOf("desktop"), "desktop");
  for (const value of ["own", undefined, "", 3, "Desktop"]) assert.equal(titleBarOf(value), "own", String(value));
  // VS Code's options for its custom title bar off macOS; none for the desktop's
  assert.deepEqual(frameOptions("own"), { titleBarStyle: "hidden", frame: false });
  assert.deepEqual(frameOptions("desktop"), {});
  try {
    const own = open("own");
    assert.equal(own.win.options.frame, false);
    assert.equal(own.win.options.titleBarStyle, "hidden");
    assert.equal(own.win.options.titleBarOverlay, undefined, "no Window Controls Overlay: the page draws the buttons");
    assert.deepEqual(own.start().titleBar, { focused: false, maximized: false });
    // the setting changed: the window keeps its frame, one made after takes the desktop's
    const desktop = open("desktop");
    assert.ok(!("frame" in desktop.win.options) && !("titleBarStyle" in desktop.win.options), "the desktop's frame, as before");
    assert.equal(desktop.start().titleBar, null);
    assert.equal(own.start().titleBar?.focused, false, "the first one still draws its own");
    own.win.focus();
    own.win.maximize();
    assert.deepEqual(own.start().titleBar, { focused: true, maximized: true }, "a page beginning starts with how the window is then");
  } finally {
    setTitleBarStyle("own");
  }
});

test("its page is told the window's focus and maximized state once each change while it's seen, and nothing with the desktop's frame", () => {
  const o = open("own");
  o.start();
  o.ready();
  o.win.show();
  o.win.focus();
  assert.deepEqual(o.told(), [{ type: "appWindow", focused: true, maximized: false }]);
  o.win.emit("focus"); // (said again, nothing changed: not told again)
  o.win.maximize();
  o.win.emit("maximize");
  assert.deepEqual(o.told().slice(1), [{ type: "appWindow", focused: true, maximized: true }]);
  o.win.emit("blur");
  o.win.unmaximize();
  assert.deepEqual(o.told().slice(2), [{ type: "appWindow", focused: false, maximized: true }, { type: "appWindow", focused: false, maximized: false }]);
  // a page that loads again starts with the state then (its config), told only what changes after
  o.win.focus();
  const before = o.told().length;
  assert.deepEqual(o.start().titleBar, { focused: true, maximized: false });
  o.win.emit("focus");
  o.ready();
  assert.equal(o.told().length, before, "nothing it started with told again");
  // hidden (in the tray), or minimized: nobody sees its bar, which draws nothing; told as it's seen again, what changed
  const told = o.told().length;
  o.win.hide();
  o.win.emit("blur");
  o.win.maximize();
  o.win.minimize();
  o.win.show();
  assert.equal(o.told().length, told, "nothing told while it's unseen");
  o.win.restore();
  assert.deepEqual(o.told().slice(told), [{ type: "appWindow", focused: false, maximized: true }], "told as it's seen");
  // what changed before its script was ready waits for it
  const p = open("own");
  p.start();
  p.win.show();
  p.win.maximize();
  assert.deepEqual(p.told(), []);
  p.ready();
  assert.deepEqual(p.told(), [{ type: "appWindow", focused: false, maximized: true }]);
  // the desktop's frame: its page draws no bar, and is told nothing of it
  const d = open("desktop");
  setTitleBarStyle("own");
  d.start();
  d.ready();
  d.win.show();
  d.win.focus();
  d.win.maximize();
  assert.deepEqual(d.told(), []);
});

test("what its page's bar asks, the window does: never the host's nor the session's", () => {
  const o = open("own");
  o.start();
  o.ready();
  o.say({ type: "windowAct", act: "minimize" });
  assert.equal(o.win.minimized, true);
  o.say({ type: "windowAct", act: "maximize" });
  assert.equal(o.win.maximized, true);
  o.say({ type: "windowAct", act: "unmaximize" });
  assert.equal(o.win.maximized, false);
  assert.deepEqual([o.routed, o.received.filter((m) => (m as { type: string }).type !== "ready")], [[], []]);
  o.say({ type: "windowAct", act: "close" });
  assert.equal(o.win.isDestroyed(), true, "closed, as its window's close");
  // a window with the desktop's frame draws no bar: nothing to ask
  const d = open("desktop");
  setTitleBarStyle("own");
  d.start();
  d.ready();
  d.say({ type: "windowAct", act: "minimize" });
  assert.equal(d.win.minimized, false);
});

// The desktop's right-click on the window's caption (Electron's system-context-menu), and whether its menu was kept
// from showing
function rightClick(win: BrowserWindow): boolean {
  let prevented = false;
  win.emit("system-context-menu", { preventDefault: () => void (prevented = true) }, { x: 0, y: 0 });
  return prevented;
}

test("the desktop's right-click on the bar's drag region opens the page's menu at the pointer, not the desktop's window menu", () => {
  const o = open("own");
  o.start();
  o.ready();
  screen.cursor = { x: 130, y: 70 }; // (the window's content at 100, 50)
  assert.equal(rightClick(o.win), true, "the desktop's menu not shown");
  assert.deepEqual(o.told(), [{ type: "appWindowMenu", x: 30, y: 20 }]);
  // (a pointer reported outside the window: kept inside it)
  screen.cursor = { x: 5000, y: -10 };
  rightClick(o.win);
  assert.deepEqual(o.told().at(-1), { type: "appWindowMenu", x: 759, y: 0 });
  // the desktop's frame: its own menu, untouched
  const d = open("desktop");
  setTitleBarStyle("own");
  d.start();
  d.ready();
  assert.equal(rightClick(d.win), false);
  assert.deepEqual(d.told(), []);
  screen.cursor = { x: 0, y: 0 };
});

test("the dashboard's window takes a changed Title bar setting the next time it opens: as you close it, or at once while it's hidden", async () => {
  setTitleBarStyle("own");
  try {
    const state = { get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined };
    const pages = new AppPages(state as never, () => undefined);
    await pages.show();
    const first = pages.window as unknown as BrowserWindow;
    assert.equal(first.options.frame, false);
    // changed while it shows: it stays as it is; closed (by you), it closes for real, and is made anew as it opens
    setTitleBarStyle("desktop");
    pages.restyled();
    assert.equal(first.isDestroyed(), false);
    first.close();
    assert.equal(first.isDestroyed(), true, "closed for real, not hidden");
    await pages.show();
    const second = pages.window as unknown as BrowserWindow;
    assert.notEqual(second, first);
    assert.ok(!("frame" in second.options), "the desktop's frame");
    // closed by you with the setting as it was made: hidden, as always
    second.close();
    assert.equal(second.isDestroyed(), false);
    // changed while it's hidden (in the tray): closed for real at once, made anew as it shows
    setTitleBarStyle("own");
    pages.restyled();
    assert.equal(second.isDestroyed(), true);
    await pages.show();
    assert.equal((pages.window as unknown as BrowserWindow).options.frame, false);
    // the same setting again: nothing happens
    const third = pages.window as unknown as BrowserWindow;
    pages.restyled();
    third.close();
    assert.equal(third.isDestroyed(), false, "hidden, as always");
    // changed while it's open but not seen (minimized; covered, as KWin says): it stays, as one you see does
    await pages.show();
    third.minimize();
    setTitleBarStyle("desktop");
    pages.restyled();
    assert.equal(third.isDestroyed(), false, "minimized: still in the task bar");
    third.restore();
    mappedWindows().at(-1)!.viewed({ kwinSeen: false });
    pages.restyled();
    assert.equal(third.isDestroyed(), false, "covered: still behind the others");
    third.close();
    assert.equal(third.isDestroyed(), true, "closed for real as you close it");
    pages.dispose();
  } finally {
    setTitleBarStyle("own");
  }
});
