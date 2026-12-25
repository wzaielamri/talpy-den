// Talpy Chat's windows (src/main/chats.ts AppChats) on the Electron stub: each chat in a window of its own with its
// page, what the window says of itself (visible, active, each change, the screen's lock), closed by you or by the core,
// what's the surface's own (focus, paste), a picture's address, the window's keys (Ctrl+Tab, Ctrl+W), a reload (its
// dialogs' target closes), the renderer gone, and what's kept (the last window's size, the page's state by chat).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { mock, test } from "node:test";
import type { DialogTarget } from "../../core/src/app/dialogs";
import { Emitter } from "../../core/src/events";
import type { ChatPage, PaneSurface } from "../../core/src/ports";
import { AppChats } from "../src/main/chats";
import { AppPages } from "../src/main/dashboard";
import { AppTiles } from "../src/main/tiles";
import { pictureFile } from "../src/main/pages";
import type { PageStart } from "../src/main/windows";
import { app as electronApp, BrowserWindow } from "./electron-stub";

// The stand-in's windows are X11's (windows.ts onWayland), whatever session runs the tests
delete process.env.WAYLAND_DISPLAY;

const PAGE: ChatPage = { tab: "chat", local: true, scale: 1.15, split: true, font: "", suggest: true, side: { open: false, pick: "" as never }, fresh: false };

// The app's state file as AppChats uses it: what it holds, and each write
function stateFile(values: Record<string, unknown> = {}) {
  const writes: { key: string; value: unknown }[] = [];
  return {
    writes,
    get: <T>(key: string, fallback: T): T => (key in values ? (values[key] as T) : fallback),
    update: async (key: string, value: unknown) => void writes.push({ key, value }),
  };
}

function chats(values: Record<string, unknown> = {}) {
  const state = stateFile(values);
  const routed: { m: unknown; from: DialogTarget }[] = [];
  const logged: string[] = [];
  const lockChanged = new Emitter<boolean>();
  const lock = { locked: false, onDidChange: lockChanged.event };
  const setLocked = (on: boolean) => {
    lock.locked = on;
    lockChanged.fire(on);
  };
  // (the pages a modal box of the app's host is open on: AppHost.modalOpen's answer)
  const modals = new Set<DialogTarget>();
  const app = new AppChats(state as never, (m, from) => void routed.push({ m, from }), lock,
    { modal: (page) => modals.has(page), log: (m) => void logged.push(m) });
  // a chat opened: its surface, its window, and what the surface was told
  const open = (key: string, title = key) => {
    const surface = app.open(key, title, PAGE);
    const win = BrowserWindow.made.at(-1)!;
    const heard: unknown[] = [];
    surface.onDidReceive((m) => void heard.push(m));
    let views = 0;
    surface.onDidChangeView(() => void views++);
    let disposed = 0;
    surface.onDidDispose(() => void disposed++);
    return {
      surface, win, heard,
      get views() {
        return views;
      },
      get disposed() {
        return disposed;
      },
      // (a document begins in the window: its preload asks for its config; its script says it's ready)
      begin: () => win.webContents.fromPage("talpy:config") as PageStart,
      say: (m: unknown) => win.webContents.fromPage("talpy:post", m),
      sent: () => win.webContents.of("talpy:message"),
    };
  };
  return { app, state, routed, logged, modals, setLocked, open };
}

const type = (m: unknown) => (m as { type: string }).type;

test("a chat opens in a window of its own with its page", () => {
  const c = chats();
  const before = BrowserWindow.made.length;
  const one = c.open("|k-1", "fix the tests");
  const two = c.open("|k-2", "the parser");
  assert.equal(BrowserWindow.made.length - before, 2, "a window each");
  assert.deepEqual([one.win.title, two.win.title], ["fix the tests — Talpy Chat", "the parser — Talpy Chat"]);
  assert.equal(one.win.webContents.url, "talpy://ui/chat.html");
  assert.deepEqual([one.win.options.width, one.win.options.height, one.win.options.show], [760, 860, false]);
  // what the page starts with: the core's page, and the shell it's in
  const start = one.begin();
  assert.deepEqual([start.page, start.config], ["chat", { ...PAGE, shell: "app" }]);
  // shown once it's drawn (ready-to-show), in front; seen from the start (a window opened to be shown: its chat read as
  // its page is ready, not once it shows), with no keyboard till then
  assert.deepEqual([one.surface.visible, one.surface.active], [true, false]);
  one.win.emit("ready-to-show");
  assert.deepEqual([one.win.shown, one.surface.visible, one.surface.active], [true, true, true]);
  // its name, as the core changes it: the window's title
  one.surface.title = "fix the parser";
  assert.deepEqual([one.surface.title, one.win.title], ["fix the parser", "fix the parser — Talpy Chat"]);
  // what's posted before the page is ready waits for it (also from before its document began), in order
  two.surface.post({ type: "textSize", scale: 1.3 });
  two.begin();
  two.surface.post({ type: "font", family: "monospace" });
  assert.deepEqual(two.sent(), []);
  two.say({ type: "ready" });
  assert.deepEqual(two.sent().map(type), ["textSize", "font"]);
  assert.deepEqual(two.heard.map(type), ["ready"], "the page's own messages go to the core");
  two.say({ type: "more" });
  assert.deepEqual(two.heard.map(type), ["ready", "more"]);
  // the app's messages (its dialogs' answers) go to the app's host, from the window's page
  two.say({ type: "dialogAnswer", id: 4, index: 0 });
  assert.deepEqual(c.routed.map((r) => type(r.m)), ["dialogAnswer"]);
  assert.ok(c.app.targets.includes(c.routed[0].from as never), "from the window's page, one of the targets");
  assert.equal(two.heard.length, 2, "never the core's");
  // a message from anywhere but the app's page is dropped
  two.win.webContents.url = "https://example.com/";
  two.say({ type: "more" });
  assert.equal(two.heard.length, 2);
});

// A chat window opened to be shown is seen from its creation, so its chat is read as its page is
// ready, as before tiles; hidden or minimized before it shows, or with the screen locked, it isn't
test("a chat window is seen as it opens, unless it's hidden, minimized or locked before it shows", () => {
  const c = chats();
  const one = c.open("|o-1");
  assert.equal(one.surface.visible, true, "opened to be shown");
  one.win.minimize();
  assert.equal(one.surface.visible, false, "minimized before it showed");
  one.win.restore();
  one.win.emit("ready-to-show");
  assert.equal(one.surface.visible, true);
  const two = c.open("|o-2");
  two.win.hide();
  assert.equal(two.surface.visible, false, "hidden before it showed");
  c.setLocked(true);
  const three = c.open("|o-3");
  assert.equal(three.surface.visible, false, "the screen locked");
  c.setLocked(false);
  assert.equal(three.surface.visible, true);
});

test("visible and active follow the window", () => {
  const c = chats();
  const one = c.open("|v-1");
  one.begin();
  one.win.emit("ready-to-show");
  const now = () => [one.surface.visible, one.surface.active];
  assert.deepEqual(now(), [true, true]);
  const at = one.views;
  one.win.minimize();
  assert.deepEqual(now(), [false, true]);
  one.win.emit("blur");
  assert.deepEqual(now(), [false, false]);
  one.win.restore();
  one.win.emit("focus");
  assert.deepEqual(now(), [true, true]);
  one.win.hide();
  assert.equal(one.surface.visible, false);
  one.win.show();
  assert.equal(one.views - at, 6, "each of minimize, blur, restore, focus, hide and show is told");
  // another chat's window in front: this one shown still, not active
  const two = c.open("|v-2");
  two.win.emit("ready-to-show");
  assert.deepEqual([now(), [two.surface.visible, two.surface.active]], [[true, false], [true, true]]);
  assert.equal(c.app.focused, true);
  // reveal: restored, shown and focused
  one.win.minimize();
  one.surface.reveal();
  assert.deepEqual([now(), one.win.minimized, two.surface.active], [[true, true], false, false]);
});

test("the user closing it disposes the surface; dispose closes the window", () => {
  const c = chats();
  const one = c.open("|d-1");
  const two = c.open("|d-2");
  one.begin();
  one.say({ type: "ready" });
  assert.equal(c.app.targets.length, 1);
  one.win.close(); // (you closed it)
  assert.deepEqual([one.disposed, one.surface.visible, one.surface.active, c.app.targets.length], [1, false, false, 0]);
  one.surface.post({ type: "more" } as never); // (nothing once it's closed)
  two.surface.dispose(); // (the core closed it)
  assert.deepEqual([two.win.destroyed, two.disposed], [true, 1]);
  two.surface.dispose();
  assert.equal(two.disposed, 1, "once");
});

test("paste is the surface's own, never the core's; focus is the core's (which chat you're in)", () => {
  const c = chats();
  const one = c.open("|f-1");
  one.begin();
  one.say({ type: "ready" });
  one.say({ type: "focus", on: true });
  one.say({ type: "paste" });
  one.say({ type: "focus", on: false });
  assert.deepEqual(one.heard.map(type), ["ready", "focus", "focus"]);
  assert.equal(one.win.webContents.pastes, 1, "the window's native paste, as VS Code's paste action");
  assert.deepEqual(c.routed, []);
});

test("a picture's address names only the pictures folder", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-chats-")));
  try {
    const pictures = path.join(root, "pictures");
    fs.mkdirSync(pictures);
    const inside = path.join(pictures, "pasted 1.png");
    const outside = path.join(root, "secret.txt");
    fs.writeFileSync(inside, "png");
    fs.writeFileSync(outside, "no");
    const one = chats().open("|p-1");
    const address = one.surface.resourceUri(inside);
    assert.equal(address, `talpy://pictures/${encodeURIComponent(inside)}`);
    assert.equal(pictureFile(address, pictures), inside);
    assert.equal(pictureFile(one.surface.resourceUri(outside), pictures), null);
    assert.equal(pictureFile(one.surface.resourceUri(path.join(pictures, "..", "secret.txt")), pictures), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Ctrl+Tab brings up the window core/src/app/windowCycle.ts names (Plasma's order: its tests are the core's), restored
// if it's minimized; Ctrl+W closes this one
test("Ctrl+Tab focuses the next chat window, Ctrl+W closes this one", () => {
  mock.timers.enable({ apis: ["Date"], now: 5_000_000 });
  try {
    const c = chats();
    const lone = c.open("|t-0");
    lone.win.emit("ready-to-show");
    assert.equal(lone.win.webContents.key("Tab", { control: true }), true, "the app's key, not the page's");
    assert.equal(lone.surface.active, true, "one chat window: nothing else to go to");
    lone.win.close();
    const [one, two, three] = ["|t-1", "|t-2", "|t-3"].map((key) => c.open(key));
    for (const w of [one, two, three]) w.win.emit("ready-to-show"); // (in front in turn: one, two, three)
    const active = () => [one, two, three].map((w) => w.surface.active);
    assert.deepEqual(active(), [false, false, true]);
    three.win.webContents.key("Tab", { control: true });
    assert.deepEqual(active(), [false, true, false], "the one in front before this one");
    mock.timers.tick(2000); // (a list anew: two, three, one)
    one.win.minimize();
    two.win.webContents.key("Tab", { control: true, shift: true });
    assert.deepEqual([active(), one.win.minimized, one.surface.visible], [[true, false, false], false, true],
      "Ctrl+Shift+Tab: the other way (a minimized one restored)");
    // not the window's keys: Tab alone, Alt+Tab, a key let go
    assert.equal(one.win.webContents.key("Tab"), false);
    assert.equal(one.win.webContents.key("Tab", { control: true, alt: true }), false);
    assert.equal(one.win.webContents.key("Tab", { control: true, type: "keyUp" }), false);
    assert.deepEqual(active(), [true, false, false]);
    // Ctrl+W: this window closed, and its chat with it
    assert.equal(one.win.webContents.key("w", { control: true, shift: true }), false, "Ctrl+Shift+W isn't it");
    assert.equal(one.win.webContents.key("w", { control: true }), true);
    assert.deepEqual([one.win.destroyed, one.disposed, two.disposed, three.disposed], [true, 1, 0, 0]);
    two.win.focus();
    two.win.webContents.key("Tab", { control: true });
    assert.deepEqual([two.surface.active, three.surface.active], [false, true], "the closed one isn't brought up");
  } finally {
    mock.timers.reset();
  }
});

// VS Code's modal dialog holds the window's keys and its tab's close: while the app's host has a modal message box open
// on a chat window's page (AppHost.modalOpen), Ctrl+W, Ctrl+Tab and the window manager's close do nothing; the
// session's dispose and the app's Quit close it all the same
test("while a modal message is open on the page, its window's keys and its close do nothing; dispose and Quit close it", () => {
  const c = chats();
  const [one, two, three] = ["|m-1", "|m-2", "|m-3"].map((key) => c.open(key));
  for (const w of [one, two, three]) {
    w.begin();
    w.say({ type: "ready" });
    w.win.emit("ready-to-show");
  }
  c.modals.add(c.app.focusedTarget()!); // (three's)
  assert.equal(three.win.webContents.key("w", { control: true }), true, "taken from the page all the same");
  assert.equal(three.win.webContents.key("Tab", { control: true }), true);
  three.win.close(); // (the window manager's close button)
  assert.deepEqual([three.win.destroyed, three.disposed, three.surface.active, two.surface.active], [false, 0, true, false]);
  c.modals.clear(); // (answered)
  three.win.webContents.key("Tab", { control: true });
  assert.deepEqual([three.surface.active, two.surface.active], [false, true]);
  // the session closes it (its dispose), with a modal open
  c.modals.add(c.app.focusedTarget()!); // (two's)
  two.surface.dispose();
  assert.deepEqual([two.win.destroyed, two.disposed], [true, 1]);
  // the app quits: every chat window closes
  three.win.focus();
  c.modals.add(c.app.focusedTarget()!);
  c.app.quitting();
  three.win.close();
  one.win.close();
  assert.deepEqual([three.win.destroyed, one.win.destroyed], [true, true]);
});

// The app's host is told each change of which window has the focus (AppShell.onDidChangeFocus): also when it moves from
// one chat window to another, the app focused all along
test("the focus moving from one chat window to another is told", () => {
  const c = chats();
  const [one, two] = ["|c-1", "|c-2"].map((key) => c.open(key));
  let told = 0;
  c.app.onDidChangeFocus(() => void told++);
  one.win.emit("ready-to-show");
  assert.deepEqual([told, c.app.focused], [1, true]);
  const at = told;
  two.win.emit("ready-to-show"); // (two in front: one blurred, then two focused)
  assert.ok(told > at, `told ${told - at} times`);
  assert.deepEqual([c.app.focused, one.surface.active, two.surface.active], [true, false, true]);
  two.win.emit("blur");
  assert.equal(c.app.focused, false);
});

test("a chat window is not visible while the screen is locked", () => {
  const c = chats();
  const one = c.open("|l-1");
  one.win.emit("ready-to-show");
  let at = one.views;
  c.setLocked(true);
  assert.deepEqual([one.surface.visible, one.views - at], [false, 1]);
  const two = c.open("|l-2"); // (one that opens while it's locked starts so)
  two.win.emit("ready-to-show");
  assert.equal(two.surface.visible, false);
  at = one.views;
  c.setLocked(false);
  assert.deepEqual([one.surface.visible, two.surface.visible, one.views - at], [true, true, 1]);
  one.win.close();
  c.setLocked(true); // (a closed one isn't told)
  assert.equal(one.views - at, 1);
});

// A link clicked on the page starts a navigation that will-navigate cancels (security.ts): the page stays. A reload
// is a new page: the dialogs drawn on the old one close with it (its target's onDidClose), and the new one is a
// target once it's ready, as the dashboard's
test("a reload closes its dialogs' target; the page that loads is the target once ready", () => {
  const c = chats();
  const one = c.open("|r-1");
  one.begin();
  one.say({ type: "ready" });
  const first = c.app.targets[0];
  let closed = 0;
  first.onDidClose(() => void closed++);
  one.win.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "https://example.com/" });
  assert.deepEqual([closed, c.app.targets[0] === first], [0, true]);
  one.begin(); // (the next document)
  assert.deepEqual([closed, c.app.targets.length, one.disposed], [1, 0, 0], "the chat's surface stays");
  one.surface.post({ type: "textSize", scale: 1 });
  one.say({ type: "ready" });
  assert.equal(c.app.targets.length, 1);
  assert.notEqual(c.app.targets[0], first);
  assert.deepEqual(one.heard.map(type), ["ready", "ready"], "the core hears it's ready again (it sends the chat anew)");
  assert.deepEqual(one.sent().map(type).at(-1), "textSize");
  // the app's host's focused page: the focused chat window's, once it's ready
  one.win.emit("ready-to-show");
  assert.equal(c.app.focusedTarget(), c.app.targets[0]);
});

// Each chat window's page that loads is told to the app's host (onDidLoadPage, the shell's onDidOpenPage), as the
// dashboard's: what the host posts to it waits till it's ready
test("each chat window's page that loads is told, with its target", () => {
  const c = chats();
  const loaded: unknown[] = [];
  c.app.onDidLoadPage((target) => {
    loaded.push(target);
    target.post({ type: "appShow", what: "settings" });
  });
  const one = c.open("|r-1");
  one.begin();
  assert.equal(loaded.length, 1);
  assert.deepEqual(one.sent(), [], "not before it's ready");
  one.say({ type: "ready" });
  assert.equal(loaded[0], c.app.targets[0]);
  assert.deepEqual(one.sent().map(type), ["appShow"]);
  one.begin(); // (a reload)
  assert.equal(loaded.length, 2);
});

test("the renderer gone: the page loads again, three times a minute at most; then not till the chat is brought up", () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    const c = chats();
    const one = c.open("|g-1");
    one.begin();
    one.say({ type: "ready" });
    const contents = one.win.webContents;
    const gone = () => contents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
    for (let i = 0; i < 4; i++) {
      gone();
      mock.timers.tick(10_000);
    }
    assert.deepEqual([contents.reloads, c.app.targets.length, c.logged.length, one.disposed], [3, 0, 1, 0]);
    assert.match(c.logged[0], /^A Talpy Chat window's page stopped 4 times within a minute/);
    one.surface.reveal(); // (the chat opened again: its page loads again)
    assert.equal(contents.reloads, 4);
  } finally {
    mock.timers.reset();
  }
});

test("a window's size is the last one's; the page's state is kept by chat while the app runs", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const c = chats({ "ui.chatSize": { width: 700, height: 900 } });
    const one = c.open("|s-1");
    assert.deepEqual([one.win.options.width, one.win.options.height, one.win.options.x], [700, 900, undefined], "the window manager places it");
    one.win.setBounds({ width: 820, height: 640 });
    mock.timers.tick(1000);
    assert.deepEqual(c.state.writes.filter((w) => w.key === "ui.chatSize"), [{ key: "ui.chatSize", value: { width: 820, height: 640 } }]);
    const two = c.open("|s-2");
    assert.deepEqual([two.win.options.width, two.win.options.height], [820, 640]);
    // a size that isn't a window's: the first time's
    for (const bad of [{ width: 100, height: 900 }, { width: "500", height: 900 }, "big", null]) {
      const w = chats({ "ui.chatSize": bad }).open("|s-bad");
      assert.deepEqual([w.win.options.width, w.win.options.height], [760, 860], JSON.stringify(bad));
    }
    // the page's state: its own across a reload, and the chat's when it opens again
    one.begin();
    one.win.webContents.fromPage("talpy:state", { at: 12 });
    assert.deepEqual(one.begin().state, { at: 12 }, "a reload's");
    one.win.close();
    const again = c.open("|s-1");
    assert.deepEqual(again.begin().state, { at: 12 }, "the chat's, open again");
    assert.equal(two.begin().state, undefined, "another chat's: none");
  } finally {
    mock.timers.reset();
  }
});

test("place: a window of its own, now; nothing waits", () => {
  const c = chats();
  let ran = 0;
  assert.equal(c.app.openLater(() => void ran++), false);
  assert.deepEqual([c.app.opensLater, c.app.place, ran], [false, { sideBar: false, sideShown: true, sideMade: true }, 0]);
  const surfaces: PaneSurface[] = [c.app.open("|x-1", "one", PAGE), c.app.open("|x-2", "two", PAGE)];
  c.app.dispose(); // (the app quits: its chat windows close)
  assert.deepEqual(surfaces.map((s) => s.visible), [false, false]);
  assert.ok(BrowserWindow.made.slice(-2).every((w) => w.destroyed));
});

// On X11 the app places its chat windows itself (on Wayland it's KWin's script, kwin.test.ts and the core's
// windowPlaces.test.ts)
test("on X11 a chat's window opens at its kept bounds, or beside the dashboard", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const kept = (x: number, y: number, more: Record<string, unknown> = {}) => ({
      frame: { x, y, width: 700, height: 800 }, screen: "", maximize: 0, fullScreen: false, onAllDesktops: false, allActivities: false,
      keepAbove: false, keepBelow: false, at: 5, ...more,
    });
    const c = chats({ "ui.places": { "chat:|p-1": kept(300, 120), "chat:|p-2": kept(200, 100, { maximize: 3 }), "chat:|p-3": kept(5000, 100) } });
    const bounds = (w: BrowserWindow) => [w.options.x, w.options.y, w.options.width, w.options.height];
    const placesWritten = () => c.state.writes.filter((w) => w.key === "ui.places").at(-1)?.value as Record<string, { frame: unknown }> | undefined;
    // where its chat's window was
    const one = c.open("|p-1");
    assert.deepEqual(bounds(one.win), [300, 120, 700, 800]);
    // maximized there: maximized as it shows
    const two = c.open("|p-2");
    assert.equal(two.win.maximized, false);
    two.win.emit("ready-to-show");
    assert.deepEqual([two.win.maximized, two.win.shown], [true, true]);
    // kept on a screen that's gone (no display there now): its size, where the window manager puts it
    assert.deepEqual(bounds(c.open("|p-3").win), [undefined, undefined, 700, 800]);
    // kept partly past its screen's work area (the screen changed since), or larger than it: inside it, no larger, as
    // fitScreen keeps a window (the stand-in's screen: 1920 × 1080)
    const fitted = chats({ "ui.places": { "chat:|f-1": kept(1500, 600), "chat:|f-2": { ...kept(-100, -50), frame: { x: -100, y: -50, width: 2400, height: 1300 } } } });
    assert.deepEqual(bounds(fitted.open("|f-1").win), [1920 - 700, 1080 - 800, 700, 800]);
    assert.deepEqual(bounds(fitted.open("|f-2").win), [0, 0, 1920, 1080]);
    fitted.app.dispose();
    // none kept, no dashboard shown: the last chat window's size, where the window manager puts it
    assert.deepEqual(bounds(c.open("|p-4").win), [undefined, undefined, 760, 860]);
    // none kept, the dashboard shown: beside it, on the side with more room, as tall as it
    const pages = new AppPages(c.state as never, () => undefined);
    await pages.show();
    const dashboard = pages.window as unknown as BrowserWindow;
    dashboard.setBounds({ x: 100, y: 100, width: 440, height: 780 });
    const five = c.open("|p-5");
    assert.deepEqual(bounds(five.win), [548, 100, 760, 780]);
    // the dashboard maximized, minimized or hidden: not beside it
    dashboard.maximize();
    assert.deepEqual(bounds(c.open("|p-6").win), [undefined, undefined, 760, 860]);
    dashboard.unmaximize();
    dashboard.minimize();
    assert.deepEqual(bounds(c.open("|p-7").win), [undefined, undefined, 760, 860]);
    dashboard.restore();
    pages.hide();
    assert.deepEqual(bounds(c.open("|p-8").win), [undefined, undefined, 760, 860]);
    // where it is, kept a second after it last moved or resized
    const writes = c.state.writes.length;
    five.win.setBounds({ x: 900, y: 40 });
    five.win.emit("move");
    mock.timers.tick(999);
    assert.equal(c.state.writes.slice(writes).filter((w) => w.key === "ui.places").length, 0);
    mock.timers.tick(1);
    assert.deepEqual(placesWritten()?.["chat:|p-5"].frame, { x: 900, y: 40, width: 760, height: 780 });
    // and as it closes; opened again, there
    one.win.setBounds({ x: 310, y: 130 });
    one.win.close();
    assert.deepEqual(placesWritten()?.["chat:|p-1"].frame, { x: 310, y: 130, width: 700, height: 800 });
    assert.deepEqual(bounds(c.open("|p-1").win), [310, 130, 700, 800]);
    // the app quits: each window's place written as it closes, no timer left (its size the last one's: 700×800)
    c.open("|p-9").win.setBounds({ x: 50, y: 60 });
    c.app.dispose();
    assert.deepEqual(placesWritten()?.["chat:|p-9"].frame, { x: 50, y: 60, width: 700, height: 800 });
    pages.dispose();
  } finally {
    mock.timers.reset();
  }
});

// A claude-acp chat has the id of the Claude chat it is: the core names its window "<host>|<profile>|<id>" (a Claude chat's
// "<host>|<id>", as always), so its kept place, its page's state and its draft are its own, never its Claude chat's
test("a claude-acp chat's window and the Claude chat's of its id: each its own place, page state and draft", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const frame = { x: 300, y: 120, width: 700, height: 800 };
    const kept = { frame, screen: "", maximize: 0, fullScreen: false, onAllDesktops: false, allActivities: false, keepAbove: false, keepBelow: false, at: 5 };
    const c = chats({ "ui.places": { "chat:|c-1": kept } });
    const bounds = (w: BrowserWindow) => [w.options.x, w.options.y];
    const claude = c.open("|c-1");
    const agent = c.open("|acp:claude-acp|c-1");
    assert.deepEqual([bounds(claude.win), bounds(agent.win)], [[300, 120], [undefined, undefined]], "the Claude chat's kept place: its own");
    claude.begin();
    claude.win.webContents.fromPage("talpy:state", { at: 12 });
    agent.begin();
    agent.win.webContents.fromPage("talpy:state", { at: 40 });
    claude.say({ type: "draftChanged", text: "Claude's draft" });
    agent.win.setBounds({ x: 900, y: 40 });
    agent.win.close();
    const places = c.state.writes.filter((w) => w.key === "ui.places").at(-1)?.value as Record<string, { frame: unknown }>;
    assert.deepEqual(Object.keys(places).sort(), ["chat:|acp:claude-acp|c-1", "chat:|c-1"]);
    assert.deepEqual(places["chat:|c-1"].frame, frame, "the Claude chat's place unchanged");
    const again = c.open("|acp:claude-acp|c-1");
    assert.deepEqual(again.begin().state, { at: 40 });
    assert.deepEqual(again.sent().filter((m) => type(m) === "draftChanged"), [], "the Claude chat's draft isn't its");
    // the Claude chat's, as they were: its draft in another of its places opened now, its page's state as it opens again
    const beside = c.open("|c-1");
    beside.begin();
    beside.say({ type: "ready" });
    assert.deepEqual(beside.sent().filter((m) => type(m) === "draftChanged"), [{ type: "draftChanged", text: "Claude's draft" }]);
    beside.win.close();
    claude.win.close();
    assert.deepEqual(c.open("|c-1").begin().state, { at: 12 });
    c.app.dispose();
  } finally {
    mock.timers.reset();
  }
});

// On Wayland (KDE's) a chat's window is made at its kept size, KWin's script placing it: the window's own size, the
// title bar KWin draws (the desktop's title bar) left out, so it doesn't grow by it each time it opens; a
// place kept before KWin told that size: its frame's
test("on Wayland a chat's window is made at its kept size, its title bar left out", () => {
  electronApp.commandLine.switches.set("ozone-platform", "wayland");
  try {
    const kept = (more: Record<string, unknown> = {}) => ({
      frame: { x: 1048, y: 120, width: 760, height: 826 }, screen: "DP-1", maximize: 0, fullScreen: false, onAllDesktops: false,
      allActivities: false, keepAbove: false, keepBelow: false, at: 5, ...more,
    });
    const c = chats({ "ui.places": { "chat:|w-1": kept({ client: { width: 760, height: 780 } }), "chat:|w-2": kept() } });
    const size = (w: BrowserWindow) => [w.options.x, w.options.y, w.options.width, w.options.height];
    assert.deepEqual(size(c.open("|w-1").win), [undefined, undefined, 760, 780], "the window's own size");
    assert.deepEqual(size(c.open("|w-2").win), [undefined, undefined, 760, 826], "kept before: its frame's");
    c.app.dispose();
  } finally {
    electronApp.commandLine.switches.delete("ozone-platform");
  }
});

// One draft: a chat can be in its own window and in a tile of the dashboard's chat area at once; what you
// type in one (the page says draftChanged, 150 ms after the last key, at once on a send or a clear) is put in the
// other's box, by AppChats, never told to the session. A chat window opened later starts with it
test("a draft typed in a tile reaches the chat's window, and back; never the session", async () => {
  const state = stateFile();
  const pages = new AppPages(state as never, () => undefined, () => undefined);
  const session: unknown[] = [];
  pages.onDidOpen((page) => page.onDidReceive((m) => void session.push(m)));
  await pages.show();
  const dashboard = BrowserWindow.made.at(-1)!;
  dashboard.webContents.fromPage("talpy:config");
  dashboard.webContents.fromPage("talpy:post", { type: "ready" });
  session.length = 0; // (its ready)
  const lock = { locked: false, onDidChange: new Emitter<boolean>().event };
  const tiles = new AppTiles(pages, lock, () => undefined);
  const app = new AppChats(state as never, () => undefined, lock, { tiles });
  const heard: unknown[] = [];
  const surfaces: PaneSurface[] = [];
  const open = (key: string, page: ChatPage) => {
    const surface = app.open(key, key, page);
    surface.onDidReceive((m) => void heard.push(m));
    surfaces.push(surface);
    return surface;
  };
  // its window, then its tile (a page of the dashboard's: no window of its own)
  const windows = BrowserWindow.made.length;
  open("|c-1", PAGE);
  const win = BrowserWindow.made.at(-1)!;
  win.webContents.fromPage("talpy:config");
  win.webContents.fromPage("talpy:post", { type: "ready" });
  const tile = open("|c-1", { ...PAGE, tile: true });
  assert.equal(BrowserWindow.made.length, windows + 1, "the tile has no window");
  assert.equal(tiles.surfaceOf("|c-1"), tile, "it's the tiles'");
  // another chat's window
  open("|c-2", PAGE);
  const other = BrowserWindow.made.at(-1)!;
  other.webContents.fromPage("talpy:config");
  other.webContents.fromPage("talpy:post", { type: "ready" });
  heard.length = 0;
  const draftsTo = (w: BrowserWindow) => w.webContents.of("talpy:message").filter((m) => (m as { type: string }).type === "draftChanged");
  const tileDrafts = () => dashboard.webContents.of("talpy:message").filter((m) => (m as { type: string; m?: { type: string } }).m?.type === "draftChanged");
  // typed in the tile: the window's box has it
  dashboard.webContents.fromPage("talpy:post", { type: "tile", key: "|c-1", m: { type: "draftChanged", text: "Run the tests" } });
  assert.deepEqual(draftsTo(win), [{ type: "draftChanged", text: "Run the tests" }]);
  assert.deepEqual(tileDrafts(), [], "not back to the tile it came from");
  // and back: typed in the window, the tile's box has it
  win.webContents.fromPage("talpy:post", { type: "draftChanged", text: "Run the tests again" });
  assert.deepEqual(tileDrafts(), [{ type: "tile", key: "|c-1", m: { type: "draftChanged", text: "Run the tests again" } }]);
  assert.equal(draftsTo(win).length, 1, "not back to the window it came from");
  assert.deepEqual(draftsTo(other), [], "another chat's window: nothing");
  assert.deepEqual([heard, session], [[], []], "never the session's");
  // a window of it opened later starts with it (one closed first)
  surfaces[0].dispose();
  open("|c-1", PAGE);
  const later = BrowserWindow.made.at(-1)!;
  later.webContents.fromPage("talpy:config");
  later.webContents.fromPage("talpy:post", { type: "ready" });
  assert.deepEqual(draftsTo(later), [{ type: "draftChanged", text: "Run the tests again" }]);
  // sent from it, and nobody knows whether it went: the tile's box says so too, and a window opened then
  const may = { text: "Run the tests again", message: "It may have been sent", known: ["m1"] };
  later.webContents.fromPage("talpy:post", { type: "draftChanged", text: "Run the tests again", may });
  assert.deepEqual(tileDrafts().at(-1), { type: "tile", key: "|c-1", m: { type: "draftChanged", text: "Run the tests again", may } });
  dashboard.webContents.fromPage("talpy:post", { type: "tile", key: "|c-1", m: { type: "draftChanged", text: "Run the tests again", may: { ...may, known: ["m1", "m2"] } } });
  assert.deepEqual((draftsTo(later).at(-1) as { may: typeof may }).may.known, ["m1", "m2"]);
  surfaces.at(-1)!.dispose();
  open("|c-1", PAGE);
  const last = BrowserWindow.made.at(-1)!;
  last.webContents.fromPage("talpy:config");
  last.webContents.fromPage("talpy:post", { type: "ready" });
  assert.deepEqual(draftsTo(last), [{ type: "draftChanged", text: "Run the tests again", may: { ...may, known: ["m1", "m2"] } }]);
  // sent: the box empty in both
  last.webContents.fromPage("talpy:post", { type: "draftChanged", text: "" });
  assert.deepEqual(tileDrafts().at(-1), { type: "tile", key: "|c-1", m: { type: "draftChanged", text: "" } });
  app.dispose();
  tiles.dispose();
  pages.dispose();
});

// A chat's key changes as it starts (a new chat's "new-…" id) and as Claude moves it to the background: its window's
// place, its page's state and its draft are the chat's by its new id from then on
test("a chat window whose chat goes on under a new id keeps its place, its state and its draft under that one", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const NEW = "|new-1800000000000-1";
    const c = chats();
    const one = c.open(NEW, "New chat in ~/app");
    one.begin();
    one.win.setBounds({ x: 300, y: 120, width: 700, height: 800 });
    one.win.emit("move");
    mock.timers.tick(1000);
    const places = () => Object.keys((c.state.writes.filter((w) => w.key === "ui.places").at(-1)?.value ?? {}) as object);
    assert.deepEqual(places(), [], "not started: no place kept across a restart");
    one.win.webContents.fromPage("talpy:state", { at: 12 });
    one.surface.rekeyed!("|c-1");
    one.win.webContents.fromPage("talpy:state", { at: 13 });
    one.win.close();
    assert.deepEqual(places(), ["chat:|c-1"]);
    const again = c.open("|c-1");
    assert.deepEqual([again.win.options.x, again.win.options.y, again.win.options.width, again.win.options.height], [300, 120, 700, 800]);
    assert.deepEqual(again.begin().state, { at: 13 });
    // moved again before its page said more: its state follows
    again.surface.rekeyed!("|c-2");
    again.win.close();
    assert.deepEqual(c.open("|c-2").begin().state, { at: 13 });
    c.app.dispose();
  } finally {
    mock.timers.reset();
  }
  const state = stateFile();
  const pages = new AppPages(state as never, () => undefined, () => undefined);
  await pages.show();
  const dashboard = BrowserWindow.made.at(-1)!;
  dashboard.webContents.fromPage("talpy:config");
  dashboard.webContents.fromPage("talpy:post", { type: "ready" });
  const lock = { locked: false, onDidChange: new Emitter<boolean>().event };
  const tiles = new AppTiles(pages, lock, () => undefined);
  const app = new AppChats(state as never, () => undefined, lock, { tiles });
  const surface = app.open("|new-1800000000000-2", "New chat in ~/app", PAGE);
  const win = BrowserWindow.made.at(-1)!;
  win.webContents.fromPage("talpy:config");
  win.webContents.fromPage("talpy:post", { type: "ready" });
  const drafts = (w: BrowserWindow) => w.webContents.of("talpy:message").filter((m) => (m as { type: string }).type === "draftChanged");
  const tileDrafts = () => dashboard.webContents.of("talpy:message").filter((m) => (m as { m?: { type: string } }).m?.type === "draftChanged");
  win.webContents.fromPage("talpy:post", { type: "draftChanged", text: "First" });
  surface.rekeyed!("|c-3");
  // its tile, opened now: the window's draft in it; what's typed in either is in the other
  app.open("|c-3", "Fix it", { ...PAGE, tile: true });
  assert.deepEqual(tileDrafts(), [{ type: "tile", key: "|c-3", m: { type: "draftChanged", text: "First" } }]);
  win.webContents.fromPage("talpy:post", { type: "draftChanged", text: "Second" });
  assert.deepEqual(tileDrafts().at(-1), { type: "tile", key: "|c-3", m: { type: "draftChanged", text: "Second" } });
  dashboard.webContents.fromPage("talpy:post", { type: "tile", key: "|c-3", m: { type: "draftChanged", text: "Third" } });
  assert.deepEqual(drafts(win).at(-1), { type: "draftChanged", text: "Third" });
  // both follow it to another id, the tile's page first: still one draft
  dashboard.webContents.fromPage("talpy:post", { type: "tileKey", key: "|c-3", to: "|c-4" });
  surface.rekeyed!("|c-4");
  win.webContents.fromPage("talpy:post", { type: "draftChanged", text: "Fourth" });
  assert.deepEqual(tileDrafts().at(-1), { type: "tile", key: "|c-4", m: { type: "draftChanged", text: "Fourth" } });
  app.dispose();
  tiles.dispose();
  pages.dispose();
});
