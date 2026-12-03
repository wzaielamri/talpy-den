// KWin's word on the app's windows (src/main/kwin.ts AppKWin, release 3b Task 33) on the Electron stub: which of the
// app's windows (PageWindow) each of KWin's is, by its title and when it was shown; what KWin says of it (seen or not,
// gone); and every window seen again once the word is lost. The app's bus name is a stand-in (its own tests are the
// core's appBus.test.ts, on a bus of their own); the script's are the core's windowPlaces.test.ts.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import type { BesideWant } from "../../core/src/app/beside";
import { chatPlaceKey, type PlaceKey, placesOf, type Where } from "../../core/src/app/placesKept";
import { StateFile } from "../../core/src/app/stateFile";
import { Emitter } from "../../core/src/events";
import { AppKWin, type KWinBus, SHOWN_MS, startKWin } from "../src/main/kwin";
import { PageLoad, PageWindow } from "../src/main/pageWindow";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-kwin-test-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let files = 0;
const stateFile = () => path.join(root, `state-${++files}`, "app-state.json"); // (the app's state, a run's own)

// The stand-in's windows are X11's (windows.ts onWayland), whatever session runs the tests
delete process.env.WAYLAND_DISPLAY;

// The app's bus name as AppKWin uses it: what KWin's script tells (tell) and asks (ask: the app's answer), the
// connection lost, KWin's owner changed
function fakeBus() {
  const tells = new Emitter<unknown>();
  const lost = new Emitter<void>();
  const changed = new Emitter<void>();
  let answerer: ((word: unknown) => Promise<unknown>) | undefined;
  const bus: KWinBus = {
    onTell: tells.event, onDidLose: lost.event, onDidChangeKWin: changed.event,
    answer: (fn) => {
      answerer = fn;
      return { dispose: () => void (answerer = undefined) };
    },
  };
  return {
    bus,
    tell: (word: unknown) => tells.fire(word),
    ask: (word: unknown) => answerer ? answerer(word) : Promise.resolve(undefined),
    lose: () => lost.fire(),
    kwinChanged: () => changed.fire(),
  };
}

// A window of the app's; with a place: its key (read as it's needed), the places of a state file, and for a chat
// window what it wants beside the dashboard
function window(title: string, place?: { key: () => PlaceKey; state: StateFile; beside?: BesideWant }): PageWindow<PageLoad> {
  return new PageWindow<PageLoad>({
    page: "chat", title, bounds: { width: 760, height: 860 }, config: {}, state: undefined, load: (contents) => new PageLoad(contents),
    receive: () => undefined, route: () => undefined, stopped: "A test window's page", again: "it's shown", log: () => undefined,
    ...(place ? { place: { get key() { return place.key(); }, kept: placesOf(place.state), beside: place.beside } } : {}),
  });
}

// AppKWin on a stand-in bus, with a clock of the test's
function kwin() {
  const b = fakeBus();
  const clock = { now: 1_000_000 };
  const logged: string[] = [];
  const k = new AppKWin({ bus: b.bus, log: (m) => void logged.push(m), now: () => clock.now });
  const added = (id: string, caption: string, existing = false) => b.ask({ kind: "added", id, caption, ...(existing ? { existing } : {}) });
  const seen = (id: string, on: boolean) => b.tell({ kind: "seen", id, seen: on });
  const gone = (id: string, place?: Where) => b.tell({ kind: "gone", id, ...(place ? { place } : {}) });
  const moved = (id: string, place: Where) => b.tell({ kind: "moved", id, place });
  return { ...b, k, clock, logged, added, seen, gone, moved };
}

// Where a window is, as KWin's script tells it
const where = (x: number, y: number, screen = "HDMI-A-1", more: Partial<Where> = {}): Where => ({
  frame: { x, y, width: 760, height: 860 }, screen, maximize: 0, fullScreen: false, onAllDesktops: false, allActivities: false,
  keepAbove: false, keepBelow: false, ...more,
});
const BESIDE: BesideWant = { width: 760, minWidth: 280, minHeight: 240 };

const TITLE = "Fix the tray — Talpy Chat";

test("added maps KWin's id to the window shown under that title", async () => {
  const t = kwin();
  const w = window(TITLE), other = window("Other — Talpy Chat");
  other.show();
  t.clock.now += 300;
  w.show();
  t.clock.now += 40; // (KWin gets it as Chromium maps it)
  assert.deepEqual(await t.added("{1}", TITLE), {}, "answered: a window with no place, KWin's own");
  t.seen("{1}", false);
  assert.deepEqual([w.visible, w.kwinSeen, other.visible], [false, false, true]);
  // one shown longer ago than SHOWN_MS, another of its title shown since: the one shown since
  const late = window("Late — Talpy Chat");
  late.show();
  t.clock.now += SHOWN_MS + 1;
  const since = window("Late — Talpy Chat");
  since.show();
  await t.added("{2}", "Late — Talpy Chat");
  t.seen("{2}", false);
  assert.deepEqual([late.visible, since.visible], [true, false]);
  // alone with its title and shown before AppKWin was there (the dashboard as the app starts: its show unheard): it
  // (Task 36)
  const before = window("Before — Talpy Chat");
  before.show();
  const t2 = kwin();
  t2.clock.now += SHOWN_MS + 1;
  await t2.added("{5}", "Before — Talpy Chat");
  t2.seen("{5}", false);
  assert.equal(before.visible, false);
  // alone with its title, but shown longer ago than SHOWN_MS while AppKWin was there: never it (KWin has had it since,
  // and the window KWin means is another of that title's, its own word maybe on its way)
  const slow = window("Slow — Talpy Chat");
  slow.show();
  t.clock.now += SHOWN_MS + 1;
  await t.added("{4}", "Slow — Talpy Chat");
  t.seen("{4}", false);
  assert.equal(slow.visible, true);
  // a caption no window of the app's has: nothing
  await t.added("{3}", "Talpy Den");
  t.seen("{3}", false);
  assert.deepEqual([w.visible, other.visible, late.visible], [false, true, true]);
  for (const x of [w, other, late, since, slow, before]) x.close();
  t.k.dispose();
  t2.k.dispose();
});

test("two windows of one title shown one after the other each get their own id", async () => {
  const t = kwin();
  const one = window(TITLE), two = window(TITLE);
  one.show();
  await t.added("{1}", TITLE);
  t.clock.now += 100;
  two.show();
  await t.added("{2}", TITLE);
  t.seen("{2}", false);
  assert.deepEqual([one.visible, two.visible], [true, false]);
  t.seen("{1}", false);
  t.seen("{2}", true);
  assert.deepEqual([one.visible, two.visible], [false, true]);
  // two of one title shown before KWin got either (two chats of one name opened at once): neither taken, both seen
  const t2 = kwin();
  const three = window("Same — Talpy Chat"), four = window("Same — Talpy Chat");
  three.show();
  four.show();
  await t2.added("{3}", "Same — Talpy Chat");
  await t2.added("{4}", "Same — Talpy Chat");
  t2.seen("{3}", false);
  t2.seen("{4}", false);
  assert.deepEqual([three.visible, four.visible], [true, true]);
  for (const x of [one, two, three, four]) x.close();
  t.k.dispose();
  t2.k.dispose();
});

test("seen false makes the window unseen; true seen again", async () => {
  const t = kwin();
  const w = window(TITLE);
  w.show();
  await t.added("{1}", TITLE);
  let changes = 0;
  w.onDidChangeView(() => void changes++);
  t.seen("{1}", false);
  assert.deepEqual([w.visible, changes], [false, 1]);
  t.seen("{1}", false); // (said again: no change)
  assert.equal(changes, 1);
  t.seen("{1}", true);
  assert.deepEqual([w.visible, w.kwinSeen, changes], [true, true, 2]);
  // its own events still count: minimized by the app, KWin's seen doesn't make it visible
  w.win.minimize();
  t.seen("{1}", true);
  assert.equal(w.visible, false);
  w.win.restore();
  assert.equal(w.visible, true);
  // closed: KWin's word for it changes nothing, and nothing throws
  w.close();
  t.seen("{1}", false);
  t.gone("{1}");
  t.k.dispose();
});

test("the word from KWin lost: every window counts as seen again", async () => {
  for (const how of ["the bus's connection closed", "KWin's owner changed", "AppKWin disposed"] as const) {
    const t = kwin();
    const a = window(TITLE), b = window("Talpy Den");
    a.show();
    b.show();
    await t.added("{a}", TITLE);
    await t.added("{b}", "Talpy Den");
    t.seen("{a}", false);
    t.seen("{b}", false);
    assert.deepEqual([a.visible, b.visible], [false, false], how);
    if (how === "the bus's connection closed") t.lose();
    else if (how === "KWin's owner changed") t.kwinChanged();
    else t.k.dispose();
    assert.deepEqual([a.visible, b.visible, a.kwinSeen, b.kwinSeen], [true, true, null, null], how);
    // the old ids are forgotten: a word for them changes nothing
    t.seen("{a}", false);
    assert.equal(a.visible, true, how);
    if (how === "KWin's owner changed") {
      // the new KWin's script tells the windows there as existing: mapped again
      await t.added("{a2}", TITLE, true);
      t.seen("{a2}", false);
      assert.equal(a.visible, false);
    }
    a.close();
    b.close();
    t.k.dispose();
  }
});

test("a window shown again under a new KWin id is mapped anew", async () => {
  const t = kwin();
  const w = window(TITLE);
  w.show();
  await t.added("{1}", TITLE);
  // show()'s re-map (Wayland): hidden and shown at once; KWin's word that the old one went comes after
  w.win.hide();
  w.show();
  t.clock.now += 30;
  t.gone("{1}");
  await t.added("{2}", TITLE);
  t.seen("{1}", false);
  assert.equal(w.visible, true, "the old id is no one's");
  t.seen("{2}", false);
  assert.equal(w.visible, false);
  w.close();
  t.k.dispose();
});

test("a window hidden while unseen and shown again is seen till KWin says otherwise", async () => {
  const t = kwin();
  const w = window(TITLE);
  w.show();
  await t.added("{1}", TITLE);
  t.seen("{1}", false);
  assert.equal(w.visible, false);
  // hidden (to the tray), and shown again before KWin's word that it went
  w.hide();
  w.show();
  assert.deepEqual([w.visible, w.kwinSeen], [true, null]);
  t.gone("{1}");
  assert.equal(w.visible, true);
  // the word that it went first, then shown again
  await t.added("{2}", TITLE);
  t.seen("{2}", false);
  w.hide();
  t.gone("{2}");
  w.show();
  assert.equal(w.visible, true);
  await t.added("{3}", TITLE);
  assert.equal(w.visible, true, "till KWin says");
  t.seen("{3}", false);
  assert.equal(w.visible, false);
  // the script run again in the same KWin: the window it has already, seen till it says
  await t.added("{3}", TITLE, true);
  assert.equal(w.visible, true);
  w.close();
  t.k.dispose();
});

test("windows up before the script loaded are mapped as it starts", async () => {
  const dash = window("Talpy Den"), chat = window(TITLE), twin1 = window("Same — Talpy Chat"), twin2 = window("Same — Talpy Chat");
  for (const w of [dash, chat, twin1, twin2]) w.show();
  // (AppKWin made later, as the bus connects; the script loaded later still)
  const t = kwin();
  t.clock.now += 60_000;
  for (const [id, caption] of [["{d}", "Talpy Den"], ["{c}", TITLE], ["{s1}", "Same — Talpy Chat"], ["{s2}", "Same — Talpy Chat"]]) {
    await t.added(id, caption, true);
    t.seen(id, false);
  }
  assert.deepEqual([dash.visible, chat.visible, twin1.visible, twin2.visible], [false, false, true, true], "two of one title: neither");
  // one hidden before the script started isn't KWin's: not mapped
  const hidden = window("Hidden — Talpy Chat");
  hidden.show();
  hidden.hide();
  await t.added("{h}", "Hidden — Talpy Chat", true);
  t.seen("{h}", false);
  hidden.show();
  assert.equal(hidden.visible, true);
  // shown before AppKWin was there and said as added, not existing (the dashboard as the app starts: the script loaded
  // before KWin got it): taken when it's alone with its title; two of one title: neither (Task 36)
  const old = window("Old — Talpy Chat"), same1 = window("Same old — Talpy Chat"), same2 = window("Same old — Talpy Chat");
  for (const w of [old, same1, same2]) w.show();
  const t2 = kwin();
  t2.clock.now += 60_000;
  await t2.added("{o}", "Old — Talpy Chat");
  t2.seen("{o}", false);
  await t2.added("{so}", "Same old — Talpy Chat");
  t2.seen("{so}", false);
  assert.deepEqual([old.visible, same1.visible, same2.visible], [false, true, true]);
  for (const w of [dash, chat, twin1, twin2, hidden, old, same1, same2]) w.close();
  t.k.dispose();
  t2.k.dispose();
});

// KWin's caption is the title simplified (Qt's simplified(): white space runs as one space, none at either end): a chat
// named with double, leading or trailing spaces is still its window
test("a title with runs of white space is KWin's caption simplified", async () => {
  const t = kwin();
  const w = window("  Fix  the\ttray  — Talpy Chat");
  w.show();
  await t.added("{1}", "Fix the tray — Talpy Chat");
  t.seen("{1}", false);
  assert.equal(w.visible, false);
  w.close();
  t.k.dispose();
});

// Each time the dashboard is shown from the tray it's a new window for KWin (mapped anew), never closed: what hears
// its close is one, not one more each time
test("a window mapped again and again has one close listener, none once it's closed", async () => {
  const t = kwin();
  const w = window("Talpy Den");
  let live = 0;
  const own = w.onDidClose;
  (w as { onDidClose: typeof own }).onDidClose = (listener) => {
    live++;
    const d = own(listener);
    let done = false;
    return { dispose: () => void (done || ((done = true), live--, d.dispose())) };
  };
  for (let i = 1; i <= 5; i++) {
    w.show();
    await t.added(`{${i}}`, "Talpy Den");
    t.seen(`{${i}}`, false);
    assert.equal(w.visible, false, `mapped (${i})`);
    w.hide();
    t.gone(`{${i}}`);
  }
  w.show();
  await t.added("{6}", "Talpy Den");
  assert.equal(live, 1);
  t.lose();
  assert.equal(live, 0, "the word lost: no id, nothing heard");
  await t.added("{7}", "Talpy Den", true);
  w.close();
  assert.equal(live, 0, "closed");
  t.k.dispose();
});

test("a word the app doesn't know is said once, and changes nothing", async () => {
  const t = kwin();
  const w = window(TITLE);
  w.show();
  await t.added("{1}", TITLE);
  t.tell({ kind: "moved", id: "{1}" });
  t.tell("not a word");
  assert.deepEqual(await t.ask({ kind: "seen", id: "{1}" }), {});
  assert.deepEqual([w.visible, t.logged], [true, ["KWin's script said something the app doesn't know: is it an older app's?"]]);
  w.close();
  t.k.dispose();
});

// ---------------------------------------------------------------- places (Task 36)

test("two chats with one name: each window comes back at its own place", async () => {
  const state = new StateFile(stateFile(), () => undefined);
  const t = kwin();
  const SAME = "Same — Talpy Chat";
  const chat = (id: string) => window(SAME, { key: () => chatPlaceKey(`|${id}`), state, beside: BESIDE });
  // opened the first time: no place kept, beside the dashboard
  const a = chat("a");
  a.show();
  assert.deepEqual(await t.added("{a1}", SAME), { beside: BESIDE });
  t.clock.now += 100;
  const b = chat("b");
  b.show();
  assert.deepEqual(await t.added("{b1}", SAME), { beside: BESIDE });
  // each moved, then closed (Electron's closed comes before KWin's word that it went: its place kept all the same)
  t.moved("{a1}", where(2000, 100));
  b.close();
  t.gone("{b1}", where(3000, 300));
  a.close();
  t.gone("{a1}", where(2100, 150));
  // opened again, one after the other: each at its own place, never the other's
  t.clock.now += 60_000;
  const b2 = chat("b");
  b2.show();
  assert.deepEqual(await t.added("{b2}", SAME), { place: where(3000, 300) });
  t.clock.now += 100;
  const a2 = chat("a");
  a2.show();
  assert.deepEqual(await t.added("{a2}", SAME), { place: where(2100, 150) });
  // a window there already as KWin's script started (existing): mapped, where it is, no place answered
  const solo = window("Solo — Talpy Chat", { key: () => chatPlaceKey("|a"), state, beside: BESIDE });
  solo.show();
  const t2 = kwin();
  assert.deepEqual(await t2.added("{s}", "Solo — Talpy Chat", true), {});
  t2.seen("{s}", false);
  assert.equal(solo.visible, false);
  for (const w of [a2, b2, solo]) w.close();
  t.k.dispose();
  t2.k.dispose();
});

// show() on Wayland maps a window anew (hides and shows it at once: brought up from the tray, a notification or the
// shortcut while another app is in front): KWin's word that its old window went comes after the show, and the new one
// comes back where the old one was (Task 36's review)
test("a window mapped anew comes back where it was: KWin's word that its old one went comes after the show", async () => {
  const state = new StateFile(stateFile(), () => undefined);
  const t = kwin();
  const w = window(TITLE, { key: () => chatPlaceKey("|m1"), state, beside: BESIDE });
  w.show();
  assert.deepEqual(await t.added("{1}", TITLE), { beside: BESIDE }, "the first time: beside the dashboard");
  t.clock.now += 5000;
  // hidden and shown at once; then KWin's word: the old one went from where it was, and the new one came
  w.hide();
  w.show();
  t.gone("{1}", where(1048, 120));
  t.clock.now += 30;
  assert.deepEqual(await t.added("{2}", TITLE), { place: where(1048, 120) });
  t.seen("{2}", false);
  assert.equal(w.visible, false, "the new id is the window's");
  w.close();
  t.k.dispose();
});

test("a renamed chat's window comes back at its place", async () => {
  const state = new StateFile(stateFile(), () => undefined);
  const t = kwin();
  const chat = (title: string) => window(`${title} — Talpy Chat`, { key: () => chatPlaceKey("host|r1"), state, beside: BESIDE });
  const w = chat("Old name");
  w.show();
  await t.added("{1}", "Old name — Talpy Chat");
  // renamed while it's open (its title, and KWin's caption, change; KWin's id doesn't), moved, closed
  w.win.setTitle("New name — Talpy Chat");
  t.moved("{1}", where(2500, 120));
  w.close();
  t.gone("{1}", where(2500, 120, "HDMI-A-1", { maximize: 3 }));
  // renamed again, opened later: its place, by its chat, not its name
  t.clock.now += 60_000;
  const again = chat("Newest name");
  again.show();
  assert.deepEqual(await t.added("{2}", "Newest name — Talpy Chat"), { place: where(2500, 120, "HDMI-A-1", { maximize: 3 }) });
  // another chat of the old name: not that place
  const other = window("Old name — Talpy Chat", { key: () => chatPlaceKey("host|r2"), state, beside: BESIDE });
  t.clock.now += 100;
  other.show();
  assert.deepEqual(await t.added("{3}", "Old name — Talpy Chat"), { beside: BESIDE });
  // a closed window whose word that it went never comes (the word lost): nothing kept for a later one under its id
  other.close();
  t.lose();
  t.gone("{3}", where(10, 10));
  assert.equal(placesOf(state).get(chatPlaceKey("host|r2")), undefined);
  again.close();
  t.k.dispose();
});

test("the dashboard comes back where it was after a restart", async () => {
  const file = stateFile();
  const dashboard = (state: StateFile) => window("Talpy Den", { key: () => "dashboard", state });
  // the app's first run: KWin's place the first time (nothing kept, and no beside for the dashboard)
  const t = kwin();
  const first = dashboard(new StateFile(file, () => undefined));
  first.show();
  assert.deepEqual(await t.added("{d1}", "Talpy Den"), {});
  // hidden to the tray (its place kept), shown again (KWin's script's own memory places it), moved; the app quits
  first.hide();
  t.gone("{d1}", where(3000, 200));
  first.show();
  t.clock.now += 20;
  await t.added("{d2}", "Talpy Den");
  t.moved("{d2}", where(3100, 250, "HDMI-A-1", { onAllDesktops: true }));
  first.close();
  t.k.dispose();
  // started again: its state read anew, the dashboard where it was
  const t2 = kwin();
  const again = dashboard(new StateFile(file, () => undefined));
  again.show();
  assert.deepEqual(await t2.added("{d3}", "Talpy Den"), { place: where(3100, 250, "HDMI-A-1", { onAllDesktops: true }) });
  again.close();
  t2.k.dispose();
});

test("a chat window open as the app quits comes back where it was after a restart", async () => {
  const file = stateFile();
  const chat = (state: StateFile) => window(TITLE, { key: () => chatPlaceKey("|q1"), state, beside: BESIDE });
  const t = kwin();
  const w = chat(new StateFile(file, () => undefined));
  w.show();
  await t.added("{1}", TITLE);
  // moved to the other screen and resized, then maximized: each told as it ends
  t.moved("{1}", where(2000, 80));
  t.moved("{1}", where(1920, 0, "HDMI-A-1", { maximize: 3 }));
  // the app quits with it open: no word that it went comes (the app's gone first)
  t.k.dispose();
  w.close();
  const t2 = kwin();
  const again = chat(new StateFile(file, () => undefined));
  again.show();
  assert.deepEqual(await t2.added("{2}", TITLE), { place: where(1920, 0, "HDMI-A-1", { maximize: 3 }) });
  // (kept with the app's time, in the state's ui.places)
  const kept = JSON.parse(fs.readFileSync(file, "utf8"))["ui.places"];
  assert.deepEqual(Object.keys(kept), ["chat:|q1"]);
  assert.equal(kept["chat:|q1"].at, 1_000_000);
  again.close();
  t2.k.dispose();
});

test("startKWin: on KDE only, the bus name first; none there, the script for the places alone; disposed, the bus too", async () => {
  const started: string[] = [];
  const env = { XDG_CURRENT_DESKTOP: "GNOME", PATH: "/nonexistent" };
  const want = { pid: 1, id: "org.wzaielamri.talpyden.app", dashboard: "Talpy Den", chat: " — Talpy Chat" };
  const start = async () => {
    started.push("bus");
    return null;
  };
  startKWin({ env, wayland: true, want, log: () => undefined, start }).dispose();
  await new Promise((done) => setImmediate(done));
  assert.equal(started.length, 0, "GNOME: nothing");
  // KDE: the bus asked for; disposed before it came: the bus it gives is disposed at once
  let disposed = 0;
  const b = fakeBus();
  const late = startKWin({
    env: { ...env, XDG_CURRENT_DESKTOP: "KDE" }, wayland: false, want, log: () => undefined,
    start: async () => {
      started.push("bus");
      return { ...b.bus, dispose: () => void disposed++ } as never;
    },
  });
  late.dispose();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([started, disposed], [["bus"], 1]);
});
