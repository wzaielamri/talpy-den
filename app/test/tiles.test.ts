// The chat area's tiles (src/main/tiles.ts AppTiles) on the Electron stub: a tile of a chat is a PaneSurface in the
// dashboard's page, not a window. What its Pane posts goes to the dashboard's page under its key, what the page says of
// it comes back to its surface (never the session's DashboardPages), and the page tells which tiles it shows and which
// one has the keyboard (tileView): visible and active follow that, the window's view and the screen's lock. A page loaded
// again closes the tiles' surfaces (the new page asks for its tiles again); paste is the window's own.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DialogTarget } from "../../core/src/app/dialogs";
import { Emitter } from "../../core/src/events";
import type { ChatPage, PaneSurface, ViewPage } from "../../core/src/ports";
import type { PaneMessage } from "../../core/src/shared/pane";
import { AppPages } from "../src/main/dashboard";
import { AppTiles } from "../src/main/tiles";
import { BrowserWindow } from "./electron-stub";

const PAGE: ChatPage = { tab: "chat", local: true, scale: 1.15, split: true, font: "", suggest: true, side: { open: false, pick: "" as never }, fresh: false, tile: true };

function stateFile() {
  return { get: <T>(_key: string, fallback: T): T => fallback, update: async () => undefined };
}

// The dashboard's window, shown, its page ready; the tiles on it; the screen's lock; what the session's page hears
async function world() {
  const routed: { m: unknown; from: DialogTarget }[] = [];
  const logged: string[] = [];
  const pages = new AppPages(stateFile() as never, (m, from) => void routed.push({ m, from }), (m) => void logged.push(m));
  const session: unknown[] = [];
  const opened: ViewPage[] = [];
  pages.onDidOpen((page) => {
    opened.push(page);
    page.onDidReceive((m) => void session.push(m));
  });
  await pages.show();
  const win = BrowserWindow.made.at(-1)!;
  const begin = () => win.webContents.fromPage("talpy:config");
  const say = (m: unknown) => win.webContents.fromPage("talpy:post", m);
  begin();
  say({ type: "ready" });
  const lockChanged = new Emitter<boolean>();
  const lock = { locked: false, onDidChange: lockChanged.event };
  const setLocked = (on: boolean) => {
    lock.locked = on;
    lockChanged.fire(on);
  };
  const tiles = new AppTiles(pages, lock, (m) => void logged.push(m));
  const sent = () => win.webContents.of("talpy:message").filter((m) => String((m as { type: string }).type).startsWith("tile"));
  // a tile opened: its surface and what it was told, heard and saw
  const open = (key: string, title = key) => {
    const surface = tiles.open(key, title, PAGE);
    const heard: PaneMessage[] = [];
    surface.onDidReceive((m) => void heard.push(m));
    let views = 0;
    surface.onDidChangeView(() => void views++);
    let disposed = 0;
    surface.onDidDispose(() => void disposed++);
    return {
      surface, heard,
      get views() {
        return views;
      },
      get disposed() {
        return disposed;
      },
    };
  };
  return { pages, tiles, win, begin, say, sent, open, session, opened, routed, logged, setLocked };
}

const view = (s: PaneSurface) => [s.visible, s.active];

test("a tile's surface posts to the dashboard's page under its key", async () => {
  const w = await world();
  const before = BrowserWindow.made.length;
  const one = w.open("|c-1", "Fix the parser");
  assert.equal(BrowserWindow.made.length, before, "no window of its own");
  assert.deepEqual(w.sent(), [{ type: "tileOpen", key: "|c-1", title: "Fix the parser", page: PAGE }]);
  one.surface.post({ type: "textSize", scale: 1.3 });
  one.surface.post({ type: "focusReply", asking: false });
  assert.deepEqual(w.sent().slice(1), [{ type: "tile", key: "|c-1", m: { type: "textSize", scale: 1.3 } },
                                       { type: "tile", key: "|c-1", m: { type: "focusReply", asking: false } }]);
  assert.equal(w.tiles.surfaceOf("|c-1"), one.surface);
  assert.equal(w.tiles.surfaceOf("|c-2"), undefined);
  // a picture's address: the app's own, as a chat window's (served only from the pictures folder)
  assert.equal(one.surface.resourceUri("/home/me/.cache/talpy-den/images/a b.png"), `talpy://pictures/${encodeURIComponent("/home/me/.cache/talpy-den/images/a b.png")}`);
  // brought up: the window shown, then the page shows the tile
  w.pages.hide();
  one.surface.reveal();
  assert.equal(w.win.shown, true);
  assert.deepEqual(w.sent().at(-1), { type: "tileReveal", key: "|c-1" });
  // closed by the core: the page is told, its surface goes; posts after are dropped
  one.surface.dispose();
  assert.deepEqual(w.sent().at(-1), { type: "tileClose", key: "|c-1" });
  assert.equal(one.disposed, 1);
  assert.equal(w.tiles.surfaceOf("|c-1"), undefined);
  const count = w.sent().length;
  one.surface.post({ type: "textSize", scale: 1 });
  one.surface.dispose();
  assert.deepEqual([w.sent().length, one.disposed], [count, 1]);
  w.tiles.dispose();
});

test("what the page says of a tile goes to its surface, never the session", async () => {
  const w = await world();
  const one = w.open("|c-1");
  const two = w.open("|c-2");
  w.session.length = 0;
  w.say({ type: "tile", key: "|c-1", m: { type: "ready" } });
  w.say({ type: "tile", key: "|c-2", m: { type: "more" } });
  w.say({ type: "tile", key: "|c-1", m: { type: "focus", on: true } }); // (the surface's own: active is the page's tileView)
  w.say({ type: "tile", key: "|c-3", m: { type: "more" } }); // (no such tile)
  w.say({ type: "tile", key: "|c-1" }); // (not a message)
  assert.deepEqual(one.heard, [{ type: "ready" }]);
  assert.deepEqual(two.heard, [{ type: "more" }]);
  assert.deepEqual(w.session, [], "the session's page hears none of it");
  // the session's own messages still go to it
  w.say({ type: "refresh" });
  assert.deepEqual(w.session, [{ type: "refresh" }]);
  // you closed one: its surface goes (its Pane with it), the page isn't told what it said itself
  const count = w.sent().length;
  w.say({ type: "tileClose", key: "|c-1" });
  assert.deepEqual([one.disposed, two.disposed], [1, 0]);
  assert.equal(w.sent().length, count);
  w.say({ type: "tile", key: "|c-1", m: { type: "more" } });
  assert.deepEqual(one.heard, [{ type: "ready" }], "nothing once it's gone");
  w.tiles.dispose();
  assert.equal(two.disposed, 1, "the tiles go with AppTiles");
});

// (release 4) A tile the page moved to its chat's new id (a new chat that started, one Claude moved: tileKey): its
// surface under that key from then on, both ways, its view as it was; told (AppChats' draft and window follow). One of
// that key there already isn't taken over
test("a tile that follows its chat to a new id: its surface under that key, both ways", async () => {
  const w = await world();
  const one = w.open("|new-1");
  const two = w.open("|c-2");
  const keys: string[][] = [];
  w.tiles.onDidChangeKey((e) => void keys.push([e.from, e.to]));
  w.say({ type: "tileView", seen: ["|new-1", "|c-2"], focused: "|new-1" });
  w.say({ type: "tileKey", key: "|new-1", to: "|c-1" });
  assert.deepEqual(keys, [["|new-1", "|c-1"]]);
  assert.equal(w.tiles.surfaceOf("|c-1"), one.surface);
  assert.equal(w.tiles.surfaceOf("|new-1"), undefined);
  assert.equal(one.surface.visible, true, "still seen");
  const count = w.sent().length;
  one.surface.post({ type: "focusReply", asking: false });
  assert.deepEqual(w.sent().slice(count), [{ type: "tile", key: "|c-1", m: { type: "focusReply", asking: false } }]);
  w.say({ type: "tile", key: "|c-1", m: { type: "more" } });
  assert.deepEqual(one.heard, [{ type: "more" }]);
  // onto a key there already: nothing
  w.say({ type: "tileKey", key: "|c-1", to: "|c-2" });
  assert.equal(w.tiles.surfaceOf("|c-1"), one.surface);
  assert.equal(w.tiles.surfaceOf("|c-2"), two.surface);
  assert.equal(keys.length, 1);
  w.tiles.dispose();
});

test("visible: the window shown, not locked, and the page sees it; active: the window focused and the tile has the keyboard", async () => {
  const w = await world();
  const one = w.open("|c-1");
  const two = w.open("|c-2");
  assert.deepEqual([view(one.surface), view(two.surface)], [[false, false], [false, false]], "till the page says it shows them");
  w.say({ type: "tileView", seen: ["|c-1", "|c-2"], focused: null });
  assert.deepEqual([view(one.surface), view(two.surface)], [[true, false], [true, false]]);
  w.say({ type: "tileView", seen: ["|c-1", "|c-2"], focused: "|c-2" });
  assert.deepEqual([view(one.surface), view(two.surface)], [[true, false], [true, true]]);
  const [views1, views2] = [one.views, two.views];
  // one maximized (the page shows the other alone), the keyboard in it
  w.say({ type: "tileView", seen: ["|c-1"], focused: "|c-1" });
  assert.deepEqual([view(one.surface), view(two.surface)], [[true, true], [false, false]]);
  assert.deepEqual([one.views - views1, two.views - views2], [1, 1], "each told once");
  w.say({ type: "tileView", seen: ["|c-1"], focused: "|c-1" });
  assert.deepEqual([one.views - views1, two.views - views2], [1, 1], "nothing changed: not told");
  // the window loses the focus: neither has the keyboard; hidden: neither shows
  w.win.emit("blur");
  assert.deepEqual(view(one.surface), [true, false]);
  w.win.focus();
  assert.deepEqual(view(one.surface), [true, true]);
  w.pages.hide();
  assert.deepEqual(view(one.surface), [false, false]);
  await w.pages.show();
  assert.deepEqual(view(one.surface), [true, true]);
  // the screen locked
  const before = one.views;
  w.setLocked(true);
  assert.deepEqual(view(one.surface), [false, true]);
  assert.equal(one.views, before + 1);
  w.setLocked(false);
  assert.deepEqual(view(one.surface), [true, true]);
  // what isn't a tileView is nothing
  w.say({ type: "tileView", seen: "|c-2", focused: null });
  assert.deepEqual(view(two.surface), [false, false]);
  w.tiles.dispose();
});

// (Task 22) Nobody sees a tile in the dashboard alone, under another maximized (the page says which it shows), in a
// hidden or minimized window, or with the screen locked: its surface isn't visible then, so the core reads nothing for
// it (core/src/chatRead.ts); seen again, it is, each change told once
test("a tile nobody sees isn't visible to the core; seen again, it is", async () => {
  const w = await world();
  const one = w.open("|c-1");
  const two = w.open("|c-2");
  const visible = () => [one.surface.visible, two.surface.visible];
  const told = () => [one.views, two.views];
  w.say({ type: "tileView", seen: ["|c-1", "|c-2"], focused: null });
  assert.deepEqual(visible(), [true, true], "the area shows both");
  // (a change of what the page shows: each tile it changes told once, the others not)
  const step = (why: string, want: boolean[], change: () => void) => {
    const [was, views] = [visible(), told()];
    change();
    assert.deepEqual(visible(), want, why);
    assert.deepEqual(told().map((n, i) => n - views[i]), want.map((v, i) => (v === was[i] ? 0 : 1)), `${why}: told once`);
  };
  step("the dashboard alone", [false, false], () => w.say({ type: "tileView", seen: [], focused: null }));
  step("the area again", [true, true], () => w.say({ type: "tileView", seen: ["|c-1", "|c-2"], focused: null }));
  step("the second maximized", [false, true], () => w.say({ type: "tileView", seen: ["|c-2"], focused: null }));
  step("both again", [true, true], () => w.say({ type: "tileView", seen: ["|c-1", "|c-2"], focused: null }));
  // the window minimized and restored, as the window manager says it
  w.win.emit("minimize");
  assert.deepEqual(visible(), [false, false], "minimized");
  w.win.emit("restore");
  assert.deepEqual(visible(), [true, true], "restored");
  // hidden, shown
  w.pages.hide();
  assert.deepEqual(visible(), [false, false], "hidden");
  await w.pages.show();
  assert.deepEqual(visible(), [true, true], "shown");
  // the screen locked, unlocked
  const views = told();
  w.setLocked(true);
  assert.deepEqual(visible(), [false, false], "locked");
  w.setLocked(false);
  assert.deepEqual(visible(), [true, true], "unlocked");
  assert.deepEqual(told().map((n, i) => n - views[i]), [2, 2], "each change told once");
  w.tiles.dispose();
});

// (the 19c review) The app's session lost (the core gone, its pages' messages held for the next): the page is told,
// once, so what it asked for and hasn't had (openPane, its tileOpen never coming) is asked for again
test("the session lost: the page is told what it asked for won't come", async () => {
  const w = await world();
  const lost = () => w.sent().filter((m) => (m as { type: string }).type === "tileSessionLost").length;
  assert.equal(lost(), 0);
  w.pages.holdMessages(true);
  assert.equal(lost(), 1, "told as it's lost");
  w.pages.holdMessages(true);
  assert.equal(lost(), 1, "once");
  w.pages.holdMessages(false);
  assert.equal(lost(), 1, "found again: nothing");
  w.pages.holdMessages(true);
  assert.equal(lost(), 2, "lost again");
  w.tiles.dispose();
});

test("a page loaded again closes its tiles' surfaces", async () => {
  const w = await world();
  const one = w.open("|c-1");
  const two = w.open("|c-2");
  w.say({ type: "tileView", seen: ["|c-1", "|c-2"], focused: "|c-1" });
  const count = w.sent().length;
  w.begin(); // (the next document: a reload, the renderer gone)
  assert.deepEqual([one.disposed, two.disposed], [1, 1]);
  assert.equal(w.sent().length, count, "the new page is told nothing of them: it asks for its tiles itself");
  assert.equal(w.tiles.surfaceOf("|c-1"), undefined);
  // the new page's tiles, asked again, start unseen
  const again = w.open("|c-1");
  assert.deepEqual(view(again.surface), [false, false]);
  w.say({ type: "ready" });
  assert.deepEqual(w.sent().at(-1), { type: "tileOpen", key: "|c-1", title: "|c-1", page: PAGE });
  // the window closed for real (a desktop with no tray): the tiles go with its page
  w.pages.hide();
  w.pages.closeWindow();
  assert.equal(again.disposed, 1);
  w.tiles.dispose();
});

test("paste in a tile pastes in the dashboard's window", async () => {
  const w = await world();
  const one = w.open("|c-1");
  w.say({ type: "tile", key: "|c-1", m: { type: "paste" } });
  assert.equal(w.win.webContents.pastes, 1, "the window's native paste, into the focused field: a picture too");
  assert.deepEqual(one.heard, [], "the surface's own");
  w.tiles.dispose();
});

// Add to the chat area while the dashboard's window has no page (the app started hidden, in its tray; the window closed
// for real where the desktop has no tray): the window is made, and the tile is the page that loads in it, tileOpen first
// and what came after it, in order. Its surface isn't closed by that page's coming
test("a tile opened while the window has no page is the next page's, the window made for it", async () => {
  const pages = new AppPages(stateFile() as never, () => undefined, () => undefined);
  const lock = { locked: false, onDidChange: new Emitter<boolean>().event };
  const tiles = new AppTiles(pages, lock, () => undefined);
  const before = BrowserWindow.made.length;
  // started hidden: no window yet
  const one = tiles.open("|c-1", "Fix the parser", PAGE);
  let gone = 0;
  one.onDidDispose(() => void gone++);
  assert.equal(BrowserWindow.made.length, before + 1, "the window made");
  const win = BrowserWindow.made.at(-1)!;
  assert.equal(win.shown, false, "not shown by that alone");
  one.post({ type: "focusReply", asking: false });
  one.reveal(); // (Add to the chat area: shown)
  assert.equal(win.shown, true);
  const sent = () => win.webContents.of("talpy:message").filter((m) => String((m as { type: string }).type).startsWith("tile"));
  win.webContents.fromPage("talpy:config");
  win.webContents.fromPage("talpy:post", { type: "ready" });
  assert.equal(gone, 0, "its surface stays");
  assert.deepEqual(sent(), [{ type: "tileOpen", key: "|c-1", title: "Fix the parser", page: PAGE },
                            { type: "tile", key: "|c-1", m: { type: "focusReply", asking: false } }, { type: "tileReveal", key: "|c-1" }]);
  win.webContents.fromPage("talpy:post", { type: "tile", key: "|c-1", m: { type: "more" } });
  const heard: unknown[] = [];
  one.onDidReceive((m) => void heard.push(m));
  win.webContents.fromPage("talpy:post", { type: "tile", key: "|c-1", m: { type: "more" } });
  assert.deepEqual(heard, [{ type: "more" }], "what its page says reaches it");
  // the window closed for real (no tray): its page and its tile with it; a tile opened then has it made again
  pages.hide();
  pages.closeWindow();
  assert.equal(gone, 1);
  const two = tiles.open("|c-2", "Write the docs", PAGE);
  let twoGone = 0;
  two.onDidDispose(() => void twoGone++);
  assert.equal(BrowserWindow.made.length, before + 2, "made again");
  const again = BrowserWindow.made.at(-1)!;
  again.webContents.fromPage("talpy:config");
  again.webContents.fromPage("talpy:post", { type: "ready" });
  assert.equal(twoGone, 0);
  assert.deepEqual(again.webContents.of("talpy:message").filter((m) => String((m as { type: string }).type).startsWith("tile")),
    [{ type: "tileOpen", key: "|c-2", title: "Write the docs", page: PAGE }]);
  tiles.dispose();
  pages.dispose();
});

// (the final review) Each dashboard page loaded (a reload, the renderer gone, the window made again) is watched while
// it's there and let go once it closes: none is kept till the app quits
test("the pages the tiles watched are let go as they close", async () => {
  const w = await world();
  const watched = () => (w.tiles as unknown as { watched: Map<unknown, unknown> }).watched.size;
  assert.equal(watched(), 1);
  for (let i = 0; i < 5; i++) w.begin(); // (five reloads)
  assert.equal(watched(), 1, "the page there now alone");
  w.pages.hide();
  w.pages.closeWindow();
  assert.equal(watched(), 0);
  w.tiles.dispose();
});
