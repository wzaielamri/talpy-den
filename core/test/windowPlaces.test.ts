// The app's windows come back where they were on Plasma's Wayland, and the app is told which of them nobody sees
// (core/src/platform/linux/windowPlaces.ts): the KWin script the app makes, run here on a stand-in for KWin's workspace
// and windows (as tests/test_jump.py runs the widget's KWIN_PLACE_SCRIPT) with a callDBus that notes what it's asked,
// its seenOf and covers on their own (the same text), and how the app loads it through gdbus: a gdbus of the test's
// own is first on PATH, which notes each call and answers as KWin would, so nothing here reaches the session bus or a
// real KWin (tools/kwin/nested.sh runs it in a KWin of its own, by hand).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import * as url from "node:url";
import type { Where } from "../src/app/placesKept";
import { Emitter } from "../src/events";
import { APP_BUS } from "../src/platform/linux/appBus";
import { CHAT_BACK_MS, HOLD_MS, KWIN, kwinWord, type OwnerChange, PLACES_NAME, placesScript, placesWanted, type PlacesWant, SEEN_JS, startPlaces } from "../src/platform/linux/windowPlaces";
import { sleep, until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "KWin is the Linux desktop's" };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-places-test-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const REPO = path.resolve(__dirname, "..", "..", ".."); // (core/out/test: the repository's)
const APP = "org.wzaielamri.talpyden.app";
const WANT: PlacesWant = { pid: 4242, id: APP, dashboard: "Talpy Den", chat: " — Talpy Chat", bus: null, place: true };
const TOLD: PlacesWant = { ...WANT, bus: APP_BUS, place: false }; // (who sees the app's windows told, as on X11)
const BOTH: PlacesWant = { ...WANT, bus: APP_BUS, place: true }; // (Wayland's: places, the app's answers, and the word)

// ---------------------------------------------------------------- the script, on a stand-in KWin

interface Rect { x: number; y: number; width: number; height: number }
interface Screen { name: string; geometry: Rect }
interface Desktop { id: string }

function signal<T = void>() {
  const fns: ((v: T) => void)[] = [];
  return {
    connect: (f: (v: T) => void) => void fns.push(f), emit: (v: T) => fns.slice().forEach((f) => f(v)), get count() { return fns.length; },
    disconnect: (f: (v: T) => void) => void (fns.includes(f) && fns.splice(fns.indexOf(f), 1)),
  };
}

const D1: Desktop = { id: "d1" }, D2: Desktop = { id: "d2" }; // (the desktop you're on, and another)

// A window as KWin's scripts see it: moved (frameGeometry set) at once, as KWin moves a window it's only asked to move,
// its frameGeometryChanged told the frame before; on the desktop you're on and in your activity, opaque (each opacity
// it's given noted in fades, opacityChanged told). later: a frame of another size lands as the window draws itself at
// it (land(): Wayland's resize, a configure and the window's answer), as a move does at once
let made = 0;
function win(o: { caption: string; at: Rect; output: Screen; pid?: number; id?: string; maximizeMode?: number; normal?: boolean; later?: boolean }) {
  let g = { ...o.at }, pending: Rect | null = null;
  const w = {
    caption: o.caption, captionNormal: o.caption, pid: o.pid ?? WANT.pid, desktopFileName: o.id ?? APP, resourceClass: o.id ?? APP,
    normalWindow: o.normal ?? true, output: o.output, maximizeMode: o.maximizeMode ?? 0, fullScreen: false, onAllDesktops: false,
    activities: ["work"] as string[], keepAbove: false, keepBelow: false, tile: null as unknown,
    moves: [] as Rect[], maximized: undefined as undefined | [boolean, boolean],
    setMaximize(v: boolean, h: boolean) { this.maximized = [v, h]; this.maximizeMode = (v ? 1 : 0) | (h ? 2 : 0); },
    internalId: `{w-${++made}}`, deleted: false, minimized: false, hidden: false, dialog: false, desktops: [D1] as Desktop[], fades: [] as number[],
    frameGeometryChanged: signal<Rect>(), stackingOrderChanged: signal(), minimizedChanged: signal(), desktopsChanged: signal(),
    activitiesChanged: signal(), opacityChanged: signal(), hiddenChanged: signal(), hiddenByShowDesktopChanged: signal(),
    interactiveMoveResizeFinished: signal(), maximizedChanged: signal(), tileChanged: signal(), outputChanged: signal(),
  };
  Object.defineProperty(w, "frameGeometry", {
    get: () => ({ ...g }),
    set: (v: Rect) => {
      w.moves.push({ ...v });
      if (o.later && (v.width !== g.width || v.height !== g.height)) pending = { ...v };
      else put(v);
    },
  });
  const put = (v: Rect) => {
    const old = g;
    g = { ...v };
    w.frameGeometryChanged.emit({ ...old });
  };
  Object.assign(w, {
    land() {
      if (pending) put(pending);
      pending = null;
    },
  });
  let opacity = 1;
  Object.defineProperty(w, "opacity", {
    get: () => opacity,
    set: (v: number) => {
      w.fades.push(v);
      opacity = v;
      w.opacityChanged.emit();
    },
  });
  return w as typeof w & { frameGeometry: Rect; opacity: number; land(): void };
}
type Win = ReturnType<typeof win>;

// A tile of KWin's, where it is; manage(): the window put in it
function tileAt(absoluteGeometry: Rect) {
  return { absoluteGeometry, managed: [] as Win[], manage(w: Win) { this.managed.push(w); } };
}

// Two screens side by side, each with a panel at its bottom (their work areas)
const LEFT: Screen = { name: "DP-1", geometry: { x: 0, y: 0, width: 1920, height: 1080 } };
const RIGHT: Screen = { name: "HDMI-A-1", geometry: { x: 1920, y: 0, width: 2560, height: 1440 } };
const AREAS: Record<string, Rect> = { "DP-1": { x: 0, y: 0, width: 1920, height: 1036 }, "HDMI-A-1": { x: 1920, y: 0, width: 2560, height: 1396 } };

// KWin's QTimer as its scripts see it: started and stopped; run out by the test (timeUp)
class Timer {
  interval = 0;
  singleShot = false;
  active = false;
  timeout = signal();
  start() {
    this.active = true;
  }
  stop() {
    this.active = false;
  }
}

// A call the script makes through callDBus: to the app's name (Tell, Ask), or KWin's own (Get showingDesktop)
interface Call { dest: string; method: string; args: unknown[]; answered?: (...v: unknown[]) => void }

// KWin's workspace as its scripts see it, the windows there (its stacking order, the bottom one first) given, and the
// script run on it
function kwin(want: PlacesWant = WANT, screens: Screen[] = [LEFT, RIGHT], there: Win[] = [], timer = true) {
  const clock = { now: 100000 };
  const timers: Timer[] = [];
  const sent: [Win, string][] = [];
  const order: Win[] = [...there];
  const calls: Call[] = [];
  let reads = 0; // (the stacking order read: what's worked out again)
  const workspace = {
    screens, currentDesktop: D1, currentActivity: "work", windowAdded: signal<Win>(), windowRemoved: signal<Win>(),
    currentDesktopChanged: signal(), currentActivityChanged: signal(),
    get stackingOrder() {
      reads++;
      return [...order];
    },
    currentDesktopForScreen: () => workspace.currentDesktop,
    clientArea: (option: number, screen: Screen, desktop: unknown) => {
      assert.equal(option, 2, "the maximize area");
      assert.equal(desktop, workspace.currentDesktop);
      return { ...AREAS[screen.name] };
    },
    sendClientToScreen: (w: Win, screen: Screen) => {
      sent.push([w, screen.name]);
      w.output = screen;
    },
  };
  const callDBus = (dest: string, _path: string, _iface: string, method: string, ...args: unknown[]) => {
    const answered = typeof args.at(-1) === "function" ? args.pop() as Call["answered"] : undefined;
    calls.push({ dest, method, args, ...(answered ? { answered } : {}) });
  };
  // (QTimer: a KWin 6.8's, or none)
  const QTimer = timer ? function () {
    const t = new Timer();
    timers.push(t);
    return t;
  } : undefined;
  new Function("workspace", "KWin", "Date", "callDBus", "options", "QTimer", placesScript(want))(
    workspace, { MaximizeArea: 2 }, { now: () => clock.now }, callDBus, { perOutputVirtualDesktops: false }, QTimer);
  let seen = 0; // (the calls to the app read so far: told())
  return {
    workspace, sent, clock, order, calls, timers,
    // the timers running run out (a single shot's: stopped as it runs out)
    timeUp: () => {
      for (const t of timers.filter((x) => x.active)) {
        if (t.singleShot) t.active = false;
        t.timeout.emit();
      }
    },
    get reads() {
      return reads;
    },
    // a window of the app's goes (hidden, closed: still in the stacking order as KWin says so, closed), and how long
    // after one comes (on top)
    gone: (w: Win) => {
      w.deleted = true;
      workspace.windowRemoved.emit(w);
      if (order.includes(w)) order.splice(order.indexOf(w), 1);
    },
    comes: (w: Win, afterMs = 50) => {
      clock.now += afterMs;
      order.push(w);
      workspace.windowAdded.emit(w);
    },
    // w raised to the top: each window whose place in the order changed is told
    raise: (w: Win) => {
      const before = [...order];
      order.splice(order.indexOf(w), 1);
      order.push(w);
      for (const x of order) if (before.indexOf(x) !== order.indexOf(x)) x.stackingOrderChanged.emit();
    },
    // What the app was told or asked since the last look: [method, word] (an Ask with its callback)
    told(): [string, unknown][] {
      const mine = calls.filter((c) => c.dest === APP_BUS.name);
      const fresh = mine.slice(seen);
      seen = mine.length;
      for (const c of fresh) assert.equal(c.method === "Ask", !!c.answered, "an Ask waits for its answer, a Tell doesn't");
      return fresh.map((c) => [c.method, JSON.parse(c.args[0] as string)]);
    },
    // KWin's own showingDesktop asked and not answered yet, answered: showing
    showing(): Call[] {
      return calls.filter((c) => c.dest === KWIN && c.method === "Get" && c.answered);
    },
    // The app's answer to its last Ask ("added") for w, as the app's bus name sends it back (one string of JSON)
    answer(w: Win, reply: unknown) {
      const c = calls.filter((x) => x.dest === APP_BUS.name && x.method === "Ask" && JSON.parse(x.args[0] as string).id === w.internalId).at(-1)!;
      c.answered!(typeof reply === "string" ? reply : JSON.stringify(reply));
    },
    answerShowing(on: boolean) {
      const c = calls.find((x) => x.dest === KWIN && x.method === "Get" && x.answered)!;
      assert.deepEqual(c.args, ["org.kde.KWin", "showingDesktop"]);
      const answer = c.answered!;
      delete c.answered;
      answer(on);
    },
  };
}

test("the script's description of the app's windows, every character past ASCII escaped", () => {
  const script = placesScript(WANT);
  const line = script.split("\n").find((l) => l.startsWith("const app = "))!;
  assert.match(line, /\\u2014 Talpy Chat/);
  assert.doesNotMatch(script, /[^\x00-\x7e]/, "ASCII only");
  assert.deepEqual(JSON.parse(line.slice("const app = ".length, -1)), { ...WANT, chatMs: CHAT_BACK_MS });
  assert.equal(placesScript({ ...WANT, dashboard: "$& $' $`" }).includes(`"dashboard":"$& $' $\`"`), true, "taken as it is");
});

test("the dashboard comes back where it was: moved before it's drawn, its size as the app gave it", () => {
  const k = kwin();
  assert.deepEqual([k.workspace.windowAdded.count, k.workspace.windowRemoved.count], [1, 1]);
  k.gone(win({ caption: "Talpy Den", at: { x: 3000, y: 200, width: 440, height: 780 }, output: RIGHT }));
  // (shown again: a new window for KWin, which placed it on the screen you're on)
  const again = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k.comes(again, 60000);
  assert.deepEqual(again.moves, [{ x: 3000, y: 200, width: 440, height: 780 }]);
  assert.deepEqual(k.sent, []);
  // brought up again later: back there again (the place is kept, not used up)
  const later = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k.comes(later);
  assert.deepEqual(later.moves, [{ x: 3000, y: 200, width: 440, height: 780 }]);
  // where it is already: not moved
  const there = win({ caption: "Talpy Den", at: { x: 3000, y: 200, width: 440, height: 780 }, output: RIGHT });
  k.comes(there);
  assert.deepEqual(there.moves, []);
  // one that comes first (the app's start) isn't touched
  const first = kwin();
  const fresh = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  first.comes(fresh);
  assert.deepEqual(fresh.moves, []);
});

// The view switch while it was hidden (the dashboard to both: 1180 wide): its place kept, its size the view's; at the
// screen's right edge it grows leftwards, as fitScreen keeps it on its screen on X11
test("a dashboard resized while it was hidden: its new size kept, inside its screen's work area", () => {
  const k = kwin();
  k.gone(win({ caption: "Talpy Den", at: { x: 1400, y: 300, width: 440, height: 780 }, output: LEFT }));
  const wider = win({ caption: "Talpy Den", at: { x: 400, y: 100, width: 1180, height: 900 }, output: LEFT });
  k.comes(wider);
  assert.deepEqual(wider.moves, [{ x: 1920 - 1180, y: 1036 - 900, width: 1180, height: 900 }]);
  // the same size as it went: its place as it was, even partly off its screen (you put it there)
  const k2 = kwin();
  k2.gone(win({ caption: "Talpy Den", at: { x: 1700, y: -20, width: 440, height: 780 }, output: LEFT }));
  const same = win({ caption: "Talpy Den", at: { x: 400, y: 100, width: 440, height: 780 }, output: LEFT });
  k2.comes(same);
  assert.deepEqual(same.moves, [{ x: 1700, y: -20, width: 440, height: 780 }]);
});

test("maximized: maximized again on its screen; full screen: on its screen", () => {
  const k = kwin();
  k.gone(win({ caption: "Talpy Den", at: { x: 1920, y: 0, width: 2560, height: 1396 }, output: RIGHT, maximizeMode: 3 }));
  const plain = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k.comes(plain);
  assert.deepEqual(k.sent.map(([w, s]) => [w === plain, s]), [[true, "HDMI-A-1"]]);
  assert.deepEqual([plain.maximized, plain.moves], [[true, true], []], "maximized, never moved to the maximized frame as a plain window");
  // (Chromium asked for it maximized itself, as it does: on its screen, and not maximized twice)
  const maximized = win({ caption: "Talpy Den", at: { x: 0, y: 0, width: 1920, height: 1036 }, output: LEFT, maximizeMode: 3 });
  k.comes(maximized);
  assert.deepEqual([k.sent.length, maximized.maximized, maximized.output], [2, undefined, RIGHT]);
  // maximized vertically only: so again
  const k2 = kwin();
  k2.gone(win({ caption: "Talpy Den", at: { x: 100, y: 0, width: 440, height: 1036 }, output: LEFT, maximizeMode: 1 }));
  const tall = win({ caption: "Talpy Den", at: { x: 100, y: 0, width: 440, height: 780 }, output: LEFT });
  k2.comes(tall);
  assert.deepEqual([tall.maximized, k2.sent.length], [[true, false], 0], "on its screen already");
  const k3 = kwin();
  const full = win({ caption: "Talpy Den", at: { x: 1920, y: 0, width: 2560, height: 1440 }, output: RIGHT });
  full.fullScreen = true;
  k3.gone(full);
  const back = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k3.comes(back);
  assert.deepEqual([k3.sent.map(([, s]) => s), back.maximized, back.moves], [["HDMI-A-1"], undefined, []]);
});

test("its tile, on all desktops or activities, kept above or below: as it was; else the desktop and activity you're on", () => {
  const k = kwin();
  const tiled = win({ caption: "Talpy Den", at: { x: 0, y: 0, width: 960, height: 1036 }, output: LEFT });
  const tile = tileAt({ x: 0, y: 0, width: 960, height: 1036 });
  Object.assign(tiled, { tile, onAllDesktops: true, activities: [], keepAbove: true });
  k.gone(tiled);
  // (Chromium makes it again a little smaller than the tile: moved there, then put in its tile)
  const back = win({ caption: "Talpy Den", at: { x: 486, y: 11, width: 948, height: 1014 }, output: LEFT });
  k.comes(back);
  assert.deepEqual([back.moves, tile.managed.length, tile.managed[0] === back, back.onAllDesktops, back.activities, back.keepAbove, back.keepBelow],
    [[{ x: 0, y: 0, width: 948, height: 1014 }], 1, true, true, [], true, false]);
  // a tile on another screen than the one it was on (moved there since), or one that's gone: not put in it
  const k3 = kwin();
  const elsewhere = tileAt({ x: 1920, y: 0, width: 1280, height: 1396 });
  const odd = win({ caption: "Talpy Den", at: { x: 100, y: 100, width: 440, height: 780 }, output: LEFT });
  odd.tile = elsewhere;
  k3.gone(odd);
  const back3 = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k3.comes(back3);
  assert.deepEqual([back3.moves, elsewhere.managed], [[{ x: 100, y: 100, width: 440, height: 780 }], []]);
  const gone = win({ caption: "Talpy Den", at: { x: 100, y: 100, width: 440, height: 780 }, output: LEFT });
  gone.tile = { get absoluteGeometry() { throw new TypeError("the tile was deleted"); } };
  k3.gone(gone);
  const back4 = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k3.comes(back4);
  assert.deepEqual(back4.moves, [{ x: 100, y: 100, width: 440, height: 780 }]);
  const k2 = kwin();
  const below = win({ caption: "Talpy Den", at: { x: 10, y: 10, width: 440, height: 780 }, output: LEFT });
  below.keepBelow = true;
  k2.gone(below);
  const back2 = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k2.comes(back2);
  assert.deepEqual([back2.tile, back2.onAllDesktops, back2.activities, back2.keepAbove, back2.keepBelow], [null, false, ["work"], false, true]);
});

test("a screen that's gone, or a place no longer on its screen: KWin's own place", () => {
  const k = kwin(WANT, [LEFT]);
  k.gone(win({ caption: "Talpy Den", at: { x: 3000, y: 200, width: 440, height: 780 }, output: RIGHT }));
  const back = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k.comes(back);
  assert.deepEqual([back.moves, k.sent], [[], []]);
  // (the screen's there, but smaller now: the place is past it)
  const k2 = kwin();
  k2.gone(win({ caption: "Talpy Den", at: { x: 2000, y: 200, width: 440, height: 780 }, output: LEFT }));
  const back2 = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k2.comes(back2);
  assert.deepEqual(back2.moves, []);
  // its screen there under another object (unplugged and plugged in again): found by its name
  const k3 = kwin(WANT, [LEFT, { ...RIGHT }]);
  k3.gone(win({ caption: "Talpy Den", at: { x: 3000, y: 200, width: 440, height: 780 }, output: RIGHT }));
  const back3 = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k3.comes(back3);
  assert.deepEqual(back3.moves, [{ x: 3000, y: 200, width: 440, height: 780 }]);
});

test("only the app's own windows: its pid and its app id, normal windows, the dashboard's title or a chat window's", () => {
  const k = kwin();
  const at = { x: 3000, y: 200, width: 440, height: 780 };
  k.gone(win({ caption: "Talpy Den", at, output: RIGHT }));
  const elsewhere = { x: 700, y: 100, width: 440, height: 780 };
  const others = [
    win({ caption: "Talpy Den", at: elsewhere, output: LEFT, pid: 77 }), // (another program titled so: the widget's popup, a browser tab)
    win({ caption: "Talpy Den", at: elsewhere, output: LEFT, id: "org.kde.konsole" }),
    win({ caption: "Talpy Den", at: elsewhere, output: LEFT, normal: false }), // (a dialog of the app's)
    win({ caption: "Open File", at: elsewhere, output: LEFT }),
    win({ caption: "Talpy Den — Talpy Chat", at: elsewhere, output: LEFT }), // (a chat window, none gone)
  ];
  for (const w of others) k.comes(w);
  assert.deepEqual(others.map((w) => w.moves.length), [0, 0, 0, 0, 0]);
  // (another program's window that goes isn't kept: the dashboard's place stays)
  k.gone(win({ caption: "Talpy Den", at: { x: 5, y: 5, width: 440, height: 780 }, output: LEFT, pid: 77 }));
  const back = win({ caption: "Talpy Den", at: elsewhere, output: LEFT });
  k.comes(back);
  assert.deepEqual(back.moves, [at]);
  // the app id as its resource class only (no desktop file named so): the app's all the same
  const k2 = kwin();
  const classed = (w: Win) => Object.assign(w, { desktopFileName: "" });
  k2.gone(classed(win({ caption: "Talpy Den", at, output: RIGHT })));
  const back2 = classed(win({ caption: "Talpy Den", at: elsewhere, output: LEFT }));
  k2.comes(back2);
  assert.deepEqual(back2.moves, [at]);
  // KWin's " <2>" on a title that's taken: captionNormal is the title
  const k3 = kwin();
  k3.gone(win({ caption: "Talpy Den", at, output: RIGHT }));
  const second = win({ caption: "Talpy Den <2>", at: elsewhere, output: LEFT });
  second.captionNormal = "Talpy Den";
  k3.comes(second);
  assert.deepEqual(second.moves, [at]);
});

// A chat window has no key KWin sees but its title (its chat's name): put back only as it comes back at once, the
// same window shown again (show()'s re-map for focus)
test("a chat window shown again at once comes back where it was; one opened again later is KWin's", () => {
  const k = kwin();
  const at = { x: 2500, y: 120, width: 760, height: 860 };
  const elsewhere = { x: 580, y: 88, width: 760, height: 860 };
  k.gone(win({ caption: "Fix the tray — Talpy Chat", at, output: RIGHT }));
  const remapped = win({ caption: "Fix the tray — Talpy Chat", at: elsewhere, output: LEFT });
  k.comes(remapped, 80);
  assert.deepEqual(remapped.moves, [at]);
  // used once: the same title again, nothing gone since
  const again = win({ caption: "Fix the tray — Talpy Chat", at: elsewhere, output: LEFT });
  k.comes(again, 10);
  assert.deepEqual(again.moves, []);
  // closed, and opened again later
  k.gone(win({ caption: "Fix the tray — Talpy Chat", at, output: RIGHT }));
  const later = win({ caption: "Fix the tray — Talpy Chat", at: elsewhere, output: LEFT });
  k.comes(later, CHAT_BACK_MS + 1);
  assert.deepEqual(later.moves, []);
  // another chat's window that comes next: not this one's place, which is then forgotten
  k.gone(win({ caption: "Fix the tray — Talpy Chat", at, output: RIGHT }));
  const other = win({ caption: "Other chat — Talpy Chat", at: elsewhere, output: LEFT });
  k.comes(other, 10);
  const same = win({ caption: "Fix the tray — Talpy Chat", at: elsewhere, output: LEFT });
  k.comes(same, 10);
  assert.deepEqual([other.moves, same.moves], [[], []]);
  // a chat window's going leaves the dashboard's place as it was, and the other way round
  k.gone(win({ caption: "Talpy Den", at: { x: 10, y: 20, width: 440, height: 780 }, output: LEFT }));
  k.gone(win({ caption: "Fix the tray — Talpy Chat", at, output: RIGHT }));
  const dash = win({ caption: "Talpy Den", at: { x: 580, y: 88, width: 440, height: 780 }, output: LEFT });
  k.comes(dash, 10);
  const chat = win({ caption: "Fix the tray — Talpy Chat", at: elsewhere, output: LEFT });
  k.comes(chat, 10);
  assert.deepEqual([dash.moves, chat.moves], [[{ x: 10, y: 20, width: 440, height: 780 }], [at]]);
});

// ---------------------------------------------------------------- the places the app keeps (Task 36)

// A place as the app answers it (and as KWin's script tells it): where a window was
const where = (frame: Rect, screen = "HDMI-A-1", more: Partial<Where> = {}): Where => ({
  frame, screen, maximize: 0, fullScreen: false, onAllDesktops: false, allActivities: false, keepAbove: false, keepBelow: false, ...more,
});
const ELSEWHERE: Rect = { x: 580, y: 88, width: 760, height: 860 }; // (where KWin puts a new window)

test("the script moves a window to the place the app answered", () => {
  const k = kwin(BOTH);
  const chat = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(chat);
  assert.deepEqual(k.told(), [["Ask", { kind: "added", id: chat.internalId, caption: "Fix the tray — Talpy Chat" }]]);
  assert.deepEqual(chat.moves, [], "nothing till the app answers");
  k.answer(chat, { place: where({ x: 2500, y: 120, width: 760, height: 860 }) });
  assert.deepEqual(chat.moves, [{ x: 2500, y: 120, width: 760, height: 860 }]);
  // its size as the app made it, the place kept inside its screen's work area; on all desktops, kept above, as it was
  const wide = win({ caption: "Wide — Talpy Chat", at: { x: 580, y: 88, width: 1200, height: 900 }, output: LEFT });
  k.comes(wide);
  k.answer(wide, { place: where({ x: 4000, y: 1000, width: 400, height: 300 }, "HDMI-A-1", { onAllDesktops: true, keepAbove: true }) });
  assert.deepEqual([wide.moves, wide.onAllDesktops, wide.keepAbove], [[{ x: 4480 - 1200, y: 1396 - 900, width: 1200, height: 900 }], true, true]);
  // maximized: on its screen, maximized
  const big = win({ caption: "Big — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(big);
  k.answer(big, { place: where({ x: 1920, y: 0, width: 2560, height: 1396 }, "HDMI-A-1", { maximize: 3 }) });
  assert.deepEqual([k.sent.map(([w, s]) => [w === big, s]), big.maximized, big.moves], [[[true, "HDMI-A-1"]], [true, true], []]);
  // an answer that comes once the window went, or that isn't a place: nothing, and nothing throws
  const late = win({ caption: "Late — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(late);
  k.gone(late);
  k.answer(late, { place: where({ x: 2500, y: 120, width: 760, height: 860 }) });
  const odd = win({ caption: "Odd — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(odd);
  for (const reply of ["not JSON", "null", "{}", { place: { frame: { x: "a", y: 0, width: 1, height: 1 }, screen: "HDMI-A-1" } }, { place: where({ x: 0, y: 0, width: 0, height: 5 }) },
    { beside: "x" }]) k.answer(odd, reply);
  assert.deepEqual([late.moves, odd.moves], [[], []]);
  // where they are, told as a move or resize ends, as they're maximized or tiled, or sent to another screen; and as
  // they go: so a window still open as the app quits keeps its last place
  k.told();
  chat.output = RIGHT; // (KWin's, once it moved it there)
  chat.frameGeometry = { x: 2600, y: 150, width: 700, height: 800 };
  assert.deepEqual(k.told(), [], "not each step of a move");
  chat.interactiveMoveResizeFinished.emit();
  chat.maximizeMode = 1;
  chat.maximizedChanged.emit();
  chat.output = LEFT;
  chat.outputChanged.emit();
  chat.tileChanged.emit();
  const at = { x: 2600, y: 150, width: 700, height: 800 };
  assert.deepEqual(k.told(), [
    ["Tell", { kind: "moved", id: chat.internalId, place: where(at) }],
    ["Tell", { kind: "moved", id: chat.internalId, place: where(at, "HDMI-A-1", { maximize: 1 }) }],
    ["Tell", { kind: "moved", id: chat.internalId, place: where(at, "DP-1", { maximize: 1 }) }],
    ["Tell", { kind: "moved", id: chat.internalId, place: where(at, "DP-1", { maximize: 1 }) }],
  ]);
  k.gone(chat);
  assert.deepEqual(k.told(), [["Tell", { kind: "gone", id: chat.internalId, place: where(at, "DP-1", { maximize: 1 }) }]]);
  chat.interactiveMoveResizeFinished.emit();
  assert.deepEqual(k.told(), [], "gone: nothing more");
  // X11's (the app keeps its windows' places itself): no Ask answered, no place told
  const x11 = kwin(TOLD);
  const there = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
  x11.comes(there);
  x11.answer(there, { place: where({ x: 2500, y: 120, width: 760, height: 860 }) });
  there.interactiveMoveResizeFinished.emit();
  x11.gone(there);
  assert.deepEqual([there.moves, x11.told().map(([, w]) => w)], [[], [
    { kind: "added", id: there.internalId, caption: "Fix the tray — Talpy Chat" }, { kind: "gone", id: there.internalId }]]);
});

test("beside: the script computes it from the dashboard's frame and the screen's area", () => {
  const want = { width: 760, minWidth: 280, minHeight: 240 };
  const dash = win({ caption: "Talpy Den", at: { x: 100, y: 100, width: 440, height: 780 }, output: LEFT });
  const k = kwin(BOTH, [LEFT, RIGHT], [dash]);
  const chat = () => win({ caption: "New — Talpy Chat", at: ELSEWHERE, output: LEFT });
  const opened = (c = chat()) => {
    k.comes(c);
    k.answer(c, { beside: want });
    return c.moves;
  };
  // (besideRect's, on the dashboard's screen's work area: the room on its right, as tall as it)
  assert.deepEqual(opened(), [{ x: 548, y: 100, width: 760, height: 780 }]);
  // on the other screen, at its right edge: on its left
  dash.frameGeometry = { x: 4000, y: 300, width: 440, height: 780 };
  dash.output = RIGHT;
  assert.deepEqual(opened(), [{ x: 4000 - 8 - 760, y: 300, width: 760, height: 780 }]);
  // the dashboard maximized, full screen, minimized, or not there: KWin's own place
  dash.maximizeMode = 3;
  assert.deepEqual(opened(), []);
  dash.maximizeMode = 0;
  dash.fullScreen = true;
  assert.deepEqual(opened(), []);
  dash.fullScreen = false;
  dash.minimized = true;
  assert.deepEqual(opened(), []);
  dash.minimized = false;
  assert.equal(opened().length, 1);
  k.gone(dash);
  assert.deepEqual(opened(), []);
  // another program's window titled as the dashboard is: not it
  const other = win({ caption: "Talpy Den", at: { x: 100, y: 100, width: 440, height: 780 }, output: LEFT, pid: 77 });
  k.comes(other);
  assert.deepEqual(opened(), []);
  // what isn't a size wanted: nothing
  const odd = chat();
  k.comes(odd);
  k.comes(win({ caption: "Talpy Den", at: { x: 100, y: 100, width: 440, height: 780 }, output: LEFT }));
  k.answer(odd, { beside: { width: "wide", minWidth: 280, minHeight: 240 } });
  assert.deepEqual(odd.moves, []);
});

test("the script's own memory places a window at once; the app is asked only for one it doesn't place; no answer: KWin's place", () => {
  const before = win({ caption: "Up already — Talpy Chat", at: ELSEWHERE, output: LEFT });
  const k = kwin(BOTH, [LEFT, RIGHT], [before]);
  const P = where({ x: 3000, y: 200, width: 760, height: 860 });
  // (one there as the script starts: where it is; an answer moves nothing)
  k.answer(before, { place: P });
  assert.deepEqual(before.moves, []);
  // the dashboard hidden and shown again: its place at once, before any answer; the answer moves nothing more
  const at = { x: 3000, y: 200, width: 440, height: 780 };
  k.gone(win({ caption: "Talpy Den", at, output: RIGHT }));
  const dash = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k.comes(dash);
  assert.deepEqual(dash.moves, [at]);
  k.answer(dash, { place: where({ x: 10, y: 10, width: 440, height: 780 }, "DP-1") });
  assert.deepEqual(dash.moves, [at]);
  // a chat window, even one shown again at once (show()'s re-map): the app's answer, by its chat (the script's memory
  // knows a chat window by its title alone, which two chats of one name share)
  const was = { x: 2500, y: 120, width: 760, height: 860 };
  k.gone(win({ caption: "Fix the tray — Talpy Chat", at: was, output: RIGHT }));
  const remapped = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(remapped, 80);
  assert.deepEqual(remapped.moves, [], "the app's answer");
  k.answer(remapped, { place: where(was) });
  assert.deepEqual(remapped.moves, [was]);
  // one it has no place for (opened again later): waits for the app's; none comes (the app gone): KWin's place
  const later = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.gone(remapped);
  k.comes(later, CHAT_BACK_MS + 1);
  assert.deepEqual(later.moves, []);
  // (the dashboard the first time in this KWin, after a restart: the app's place)
  const fresh = kwin(BOTH);
  const first = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  fresh.comes(first);
  assert.deepEqual(first.moves, []);
  fresh.answer(first, { place: where(at) });
  assert.deepEqual(first.moves, [at]);
});

// KWin can put a window it just placed back where it placed it, as the window acknowledges a configure KWin had sent
// with that place (a nested KWin 6.8 with Electron 45: the app's answer, a few ms after the window came, undone a ms
// later): put there again, twice at most, within its next few moves, never once you move or resize it
test("a window KWin puts back where it had placed it is put where it was moved again; never once you move it", () => {
  const k = kwin(BOTH);
  const P = { x: 2500, y: 120, width: 760, height: 860 };
  const placed = () => {
    const w = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
    k.comes(w);
    k.answer(w, { place: where(P) });
    return w;
  };
  const one = placed();
  one.frameGeometry = { ...ELSEWHERE }; // (KWin's own place again)
  assert.deepEqual(one.moves, [P, ELSEWHERE, P]);
  one.frameGeometry = { ...ELSEWHERE };
  one.frameGeometry = { ...ELSEWHERE };
  assert.deepEqual(one.moves.slice(3), [ELSEWHERE, P, ELSEWHERE], "twice at most");
  // moved, or resized, by you: where you put it
  const two = placed();
  Object.assign(two, { move: true });
  two.frameGeometry = { ...ELSEWHERE };
  const three = placed();
  Object.assign(three, { resize: true });
  three.frameGeometry = { ...ELSEWHERE, width: 700 };
  assert.deepEqual([two.moves, three.moves], [[P, ELSEWHERE], [P, { ...ELSEWHERE, width: 700 }]]);
  // moved elsewhere a few times first (KWin's, or another script's): let go
  const four = placed();
  for (let i = 0; i < 4; i++) four.frameGeometry = { ...P, x: 10 + i };
  four.frameGeometry = { ...ELSEWHERE };
  assert.deepEqual(four.moves.at(-1), ELSEWHERE);
  // beside the dashboard too, its size with it
  const dash = win({ caption: "Talpy Den", at: { x: 100, y: 100, width: 440, height: 780 }, output: LEFT });
  k.comes(dash);
  const five = win({ caption: "New — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(five);
  k.answer(five, { beside: { width: 760, minWidth: 280, minHeight: 240 } });
  five.frameGeometry = { ...ELSEWHERE };
  const beside = { x: 548, y: 100, width: 760, height: 780 };
  assert.deepEqual(five.moves, [beside, ELSEWHERE, beside]);
});

// A maximize or a tile after the answered move is yours, even when its corner is where KWin first put the window
// (ZeroCornered placement, or Smart on an empty screen: a nested KWin 6.8 put the maximized window back at its old
// frame): the undo check compares the whole frame, and lets go once the window is maximized, tiled or goes elsewhere
// (Task 36's review)
test("a maximize after the answered move stays maximized", () => {
  const k = kwin(BOTH);
  const P = { x: 700, y: 200, width: 760, height: 780 };
  const corner = { x: 0, y: 0, width: 760, height: 780 }; // (KWin's own place: ZeroCornered)
  const placed = () => {
    const w = win({ caption: "Corner — Talpy Chat", at: corner, output: LEFT });
    k.comes(w);
    k.answer(w, { place: where(P, "DP-1") });
    return w;
  };
  const one = placed();
  one.frameGeometry = { ...corner }; // (KWin's undo, as the configure with its place is acknowledged: put back)
  const maximized = { x: 0, y: 0, width: 1920, height: 1036 };
  one.maximizeMode = 3;
  one.frameGeometry = { ...maximized };
  assert.deepEqual(one.moves, [P, corner, P, maximized], "maximized from the corner: never moved back");
  // tiled to the left half by a key (its corner the same), then back to where KWin first put it: both yours
  const two = placed();
  const half = { x: 0, y: 0, width: 960, height: 1036 };
  two.frameGeometry = { ...half };
  two.frameGeometry = { ...corner };
  assert.deepEqual(two.moves, [P, half, corner]);
});

// A window that waits for the app's answer is held unseen (opacity 0) till it's where the answer put it: KWin draws a
// new window where it placed it, on the screen you're on, and the answer comes a few ms later, maybe for another screen
// (the owner, with two screens: "it first pops on the main screen and quickly changes to the other")
test("a window that waits for the app's answer is unseen till it's there; never for longer than HOLD_MS", () => {
  const k = kwin(BOTH);
  const P = where({ x: 2500, y: 120, width: 760, height: 860 });
  const comes = (o: Partial<Parameters<typeof win>[0]> = {}) => {
    const w = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT, ...o });
    k.comes(w);
    return w;
  };
  // unseen as it comes, the app still told it's seen (so it draws, and shows at once); shown as it's moved there
  const one = comes();
  assert.deepEqual([one.fades, k.told()], [[0], [["Ask", { kind: "added", id: one.internalId, caption: "Fix the tray — Talpy Chat" }]]]);
  assert.deepEqual(k.timers.map((t) => [t.interval, t.singleShot, t.active]), [[HOLD_MS, true, true]]);
  k.answer(one, { place: P });
  assert.deepEqual([one.moves, one.fades, k.timers[0].active], [[P.frame], [0, 1], false]);
  // KWin's undo a ms later: put there again, seen all along
  one.frameGeometry = { ...ELSEWHERE };
  assert.deepEqual([one.moves.at(-1), one.fades], [P.frame, [0, 1]]);
  // KWin's own place ({}, or an answer that isn't one), or where it is already: shown at once
  for (const reply of ["{}", "not JSON", { beside: "x" }, { place: where(ELSEWHERE, "DP-1") }]) {
    const w = comes();
    k.answer(w, reply);
    assert.deepEqual([w.moves, w.fades], [[], [0, 1]], JSON.stringify(reply));
  }
  // a resize that lands as the window draws itself at its new size (taller than the screen's work area): shown then,
  // not before
  const TALL = { x: 0, y: 0, width: 1200, height: 1200 };
  const wide = comes({ later: true, at: TALL });
  k.answer(wide, { place: where({ x: 1500, y: 600, width: 1200, height: 1200 }, "DP-1") });
  assert.deepEqual(wide.fades, [0], "not there yet");
  wide.land();
  assert.deepEqual([wide.frameGeometry, wide.fades], [{ x: 720, y: 0, width: 1200, height: 1036 }, [0, 1]]);
  // maximized on its screen: shown once it is
  const big = comes();
  k.answer(big, { place: where({ x: 1920, y: 0, width: 2560, height: 1396 }, "HDMI-A-1", { maximize: 3 }) });
  assert.deepEqual([big.output, big.maximizeMode, big.fades], [RIGHT, 3, [0, 1]]);
  // beside the dashboard
  k.comes(win({ caption: "Talpy Den", at: { x: 100, y: 100, width: 440, height: 780 }, output: LEFT }));
  const next = comes({ caption: "New — Talpy Chat" });
  k.answer(next, { beside: { width: 760, minWidth: 280, minHeight: 240 } });
  assert.deepEqual([next.moves, next.fades], [[{ x: 548, y: 100, width: 760, height: 780 }], [0, 1]]);
  // no answer (the app gone or busy), or a place it never gets to: shown HOLD_MS after it came, where KWin has it
  const none = comes();
  const stuck = comes({ later: true, at: TALL });
  k.answer(stuck, { place: where({ x: 1500, y: 600, width: 1200, height: 1200 }, "DP-1") });
  assert.deepEqual([none.fades, stuck.fades], [[0], [0]]);
  k.timeUp();
  assert.deepEqual([none.fades, stuck.fades, none.moves], [[0, 1], [0, 1], []]);
  stuck.land();
  assert.deepEqual(stuck.fades, [0, 1], "shown once");
  // an opacity something else gave it meanwhile (a window rule's, as KWin activates it): kept
  const ruled = comes();
  ruled.opacity = 0.8;
  k.answer(ruled, { place: P });
  assert.deepEqual(ruled.fades, [0, 0.8]);
  // gone while it waited: let go as it is (its close drawn unseen); its answer, and its time, do nothing
  const left = comes();
  k.gone(left);
  k.answer(left, { place: P });
  k.timeUp();
  assert.deepEqual([left.moves, left.fades], [[], [0]]);
  assert.deepEqual(k.timers.filter((t) => t.active), [], "no timer left running");
  // not held: the dashboard the script's own memory places (at once), one there as the script starts, X11's (no
  // place waited for), or a KWin with no QTimer (moved as the answer comes, as before)
  const at = { x: 3000, y: 200, width: 440, height: 780 };
  k.gone(win({ caption: "Talpy Den", at, output: RIGHT }));
  const dash = win({ caption: "Talpy Den", at: { x: 700, y: 100, width: 440, height: 780 }, output: LEFT });
  k.comes(dash);
  const before = win({ caption: "Up already — Talpy Chat", at: ELSEWHERE, output: LEFT });
  kwin(BOTH, [LEFT, RIGHT], [before]);
  const x11 = kwin(TOLD), there = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
  x11.comes(there);
  const old = kwin(BOTH, [LEFT, RIGHT], [], false), plain = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
  old.comes(plain);
  old.answer(plain, { place: P });
  assert.deepEqual([dash.moves, dash.fades, before.fades, there.fades, plain.moves, plain.fades], [[at], [], [], [], [P.frame], []]);
});

// A place the app kept, on a screen that has changed since (smaller, a panel moved): kept inside the screen's work area
// and no larger than it, as fitScreen keeps a window on X11 (Task 36's review); the dashboard put back in this KWin by
// the script's own memory keeps a place partly off the screen as you put it (the test above)
test("a kept place partly past its screen's work area: moved inside it, its size fitted", () => {
  const k = kwin(BOTH);
  const part = win({ caption: "Part — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(part);
  k.answer(part, { place: where({ x: 1500, y: 600, width: 760, height: 860 }, "DP-1") });
  assert.deepEqual(part.moves, [{ x: 1920 - 760, y: 1036 - 860, width: 760, height: 860 }]);
  const big = win({ caption: "Big — Talpy Chat", at: { x: 0, y: 0, width: 2400, height: 1200 }, output: LEFT });
  k.comes(big);
  k.answer(big, { place: where({ x: -100, y: -50, width: 2400, height: 1200 }, "DP-1") });
  assert.deepEqual(big.moves, [{ x: 0, y: 0, width: 1920, height: 1036 }]);
});

// With the desktop's title bar KWin's frame is larger than the window: the place told has the window's own size too
// (KWin's clientGeometry), which the app makes the window at: made at its frame's, it grew by its title bar each time
// it was opened again (Task 36's review)
test("a place told has the window's own size, its title bar left out", () => {
  const k = kwin(BOTH);
  const frame = { x: 1048, y: 120, width: 760, height: 826 };
  const chat = Object.assign(win({ caption: "Framed — Talpy Chat", at: frame, output: LEFT }), { clientGeometry: { x: 1048, y: 166, width: 760, height: 780 } });
  k.comes(chat);
  k.told();
  chat.interactiveMoveResizeFinished.emit();
  k.gone(chat);
  const told = where(frame, "DP-1", { client: { width: 760, height: 780 } });
  assert.deepEqual(k.told(), [["Tell", { kind: "moved", id: chat.internalId, place: told }], ["Tell", { kind: "gone", id: chat.internalId, place: told }]]);
});

test("the app's place on a screen that's gone: KWin places it", () => {
  const k = kwin(BOTH, [LEFT]);
  const chat = win({ caption: "Fix the tray — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(chat);
  k.answer(chat, { place: where({ x: 2500, y: 120, width: 760, height: 860 }, "HDMI-A-1") });
  assert.deepEqual([chat.moves, k.sent], [[], []]);
  // maximized on a screen that's gone: not maximized here
  const big = win({ caption: "Big — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(big);
  k.answer(big, { place: where({ x: 1920, y: 0, width: 2560, height: 1396 }, "HDMI-A-1", { maximize: 3 }) });
  assert.deepEqual([big.maximized, k.sent], [undefined, []]);
  // its screen there, smaller now: the place past it
  const off = win({ caption: "Off — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(off);
  k.answer(off, { place: where({ x: 2000, y: 120, width: 760, height: 860 }, "DP-1") });
  assert.deepEqual(off.moves, []);
  // a place kept on X11 (no screen's name): the screen its middle is on, when there is one
  const x11 = win({ caption: "X11 — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(x11);
  k.answer(x11, { place: where({ x: 300, y: 200, width: 760, height: 860 }, "") });
  const x11Gone = win({ caption: "X11 gone — Talpy Chat", at: ELSEWHERE, output: LEFT });
  k.comes(x11Gone);
  k.answer(x11Gone, { place: where({ x: 2300, y: 200, width: 760, height: 860 }, "") });
  // (its bottom past DP-1's panel: kept inside the work area)
  assert.deepEqual([x11.moves, x11Gone.moves], [[{ x: 300, y: 1036 - 860, width: 760, height: 860 }], []]);
});

// ---------------------------------------------------------------- who sees the app's windows (Task 33)

type SeenNow = { desktop(w: unknown): Desktop; activity: string; showingDesktop: boolean };
const { seenOf, covers } = new Function(`${SEEN_JS}\nreturn { seenOf, covers };`)() as {
  seenOf(w: unknown, windows: unknown[], now: SeenNow): boolean;
  covers(rects: Rect[], r: Rect, slack: number): boolean;
};
const NOW: SeenNow = { desktop: () => D1, activity: "work", showingDesktop: false };
const APP_AT: Rect = { x: 100, y: 100, width: 760, height: 860 };
const at = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
// (a window over the app's, as seenOf reads one: another program's)
const over = (r: Rect, more: Partial<Win> = {}) => Object.assign(win({ caption: "Konsole", at: r, output: LEFT, pid: 77, id: "org.kde.konsole" }), more);

test("seenOf: minimized, another desktop, Show Desktop, covered by two windows together: unseen", () => {
  const seen = (w: Win, below: Win[] = [], above: Win[] = [], now: SeenNow = NOW) => seenOf(w, [...below, w, ...above], now);
  const app = () => win({ caption: "Talpy Den", at: APP_AT, output: LEFT });
  assert.equal(seen(app()), true);
  assert.equal(seen(Object.assign(app(), { minimized: true })), false, "minimized");
  assert.equal(seen(Object.assign(app(), { desktops: [D2] })), false, "on another desktop");
  assert.equal(seen(Object.assign(app(), { desktops: [D2], onAllDesktops: true })), true, "on all desktops");
  assert.equal(seen(Object.assign(app(), { desktops: [D2, D1] })), true, "on two, yours one of them");
  assert.equal(seen(Object.assign(app(), { desktops: [{ id: "d1" }] })), true, "yours, as another object of KWin's");
  assert.equal(seen(app(), [], [], { ...NOW, desktop: () => D2 }), false, "a desktop per screen: its screen's is another");
  assert.equal(seen(Object.assign(app(), { activities: ["play"] })), false, "in another activity");
  assert.equal(seen(Object.assign(app(), { activities: [] })), true, "in all activities");
  assert.equal(seen(app(), [], [], { ...NOW, activity: "" }), true, "no activities (KWin without them)");
  assert.equal(seen(app(), [], [], { ...NOW, showingDesktop: true }), false, "Show Desktop");
  assert.equal(seen(Object.assign(app(), { hidden: true })), false, "hidden");
  // covered: by two windows together, each a half; by one, all over (a maximized one); above it only
  const left = () => over(at(0, 0, 480, 1036)), right = () => over(at(480, 0, 1440, 1036));
  assert.equal(seen(app(), [], [left(), right()]), false, "two together");
  assert.equal(seen(app(), [], [left()]), true, "one half");
  assert.equal(seen(app(), [left(), right()]), true, "under it: it's above them");
  assert.equal(seen(app(), [left()], [right()]), true, "one above, one under");
  assert.equal(seen(app(), [], [over(at(0, 0, 1920, 1036))]), false, "maximized over it");
  assert.equal(seen(app(), [], [over(at(0, 0, 1920, 1036), { dialog: true, normalWindow: false })]), false, "a dialog covers");
  // what doesn't cover: minimized, on another desktop or activity, closed (in KWin's order a moment), hidden, a panel
  // or a notification, see-through
  for (const [why, more] of [["minimized", { minimized: true }], ["on another desktop", { desktops: [D2] }], ["in another activity", { activities: ["play"] }],
    ["closed", { deleted: true }], ["hidden", { hidden: true }], ["a panel", { normalWindow: false }], ["see-through", { opacity: 0.8 }]] as const) {
    assert.equal(seen(app(), [], [over(at(0, 0, 1920, 1036), more as Partial<Win>)]), true, why);
  }
  assert.equal(seen(app(), [], [over(at(0, 0, 1920, 1036), { desktops: [D2], onAllDesktops: true })]), false, "on all desktops: covers");
  // a window KWin's order doesn't have (yet): seen
  assert.equal(seenOf(app(), [], NOW), true);
});

test("a window with a strip showing is seen (5 px of it, past the 4 px slack)", () => {
  const app = win({ caption: "Talpy Den", at: APP_AT, output: LEFT });
  const seenWith = (...rects: Rect[]) => seenOf(app, [app, ...rects.map((r) => over(r))], NOW);
  assert.equal(seenWith(at(0, 0, 1920, 100 + 860 - 5)), true, "5 px along its bottom");
  assert.equal(seenWith(at(0, 0, 1920, 100 + 860 - 4)), true, "4 px: the slack's, as cover.mjs's");
  assert.equal(seenWith(at(0, 0, 1920, 100 + 860 - 3)), false, "3 px: covered");
  assert.equal(seenWith(at(105, 0, 1815, 1036)), true, "5 px along its left");
  // between two windows side by side: a gap of 5 px shows, one of 3 doesn't (tiled windows' gap)
  assert.equal(seenWith(at(0, 0, 480, 1036), at(485, 0, 1435, 1036)), true);
  assert.equal(seenWith(at(0, 0, 480, 1036), at(483, 0, 1437, 1036)), false);
  // a corner left: 5×5 and 4×4 seen; 3×4 not
  assert.equal(seenWith(at(0, 0, 1920, 955), at(0, 955, 855, 81)), true);
  assert.equal(seenWith(at(0, 0, 1920, 956), at(0, 956, 856, 80)), true);
  assert.equal(seenWith(at(0, 0, 1920, 956), at(0, 956, 857, 80)), false);
});

// (a seeded PRNG: the same cases each run)
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("the script's covers agrees with cover.mjs on random windows", async () => {
  const mjs = await import(url.pathToFileURL(path.join(REPO, "package", "contents", "ui", "cover.mjs")).href) as { covers(rects: Rect[], r: Rect, slack?: number): boolean };
  const next = random(33);
  const int = (n: number) => Math.floor(next() * n);
  const counts = { covered: 0, not: 0 };
  for (let n = 0; n < 1000; n++) {
    const r = at(100 + int(200), 100 + int(200), 1 + int(400), 1 + int(400));
    const rects: Rect[] = [];
    const jitter = () => int(13) - 6;
    const add = (x: number, y: number, width: number, height: number) => rects.push(at(x, y, Math.max(1, width), Math.max(1, height)));
    if (next() < 0.6) {
      // (half the cases: two windows side by side over it, their edges up to 6 px off each way: gaps and strips
      // around the slack)
      const cut = r.x + int(r.width);
      add(r.x - int(20) + jitter(), r.y - int(20) + jitter(), cut - r.x + 20 + jitter(), r.height + 40 + jitter());
      add(cut + jitter(), r.y - int(20) + jitter(), r.x + r.width - cut + 20 + jitter(), r.height + 40 + jitter());
    }
    // (and windows anywhere near it)
    for (let i = int(4); i > 0; i--) add(r.x - 60 + int(r.width + 60), r.y - 60 + int(r.height + 60), 1 + int(r.width + 120), 1 + int(r.height + 120));
    const expected = mjs.covers(rects, r, 4);
    assert.equal(covers(rects, r, 4), expected, JSON.stringify({ rects, r }));
    counts[expected ? "covered" : "not"]++;
  }
  assert.ok(counts.covered > 100 && counts.not > 100, `both kinds of case: ${JSON.stringify(counts)}`);
});

test("the script is told only changes", () => {
  // (one of the app's windows there as the script starts, under another program's: told as existing, then unseen)
  const dash = win({ caption: "Talpy Den", at: at(1300, 50, 440, 780), output: LEFT });
  const top = over(at(1200, 0, 720, 1036));
  const k = kwin(TOLD, [LEFT, RIGHT], [dash, top]);
  assert.deepEqual(k.told(), [["Ask", { kind: "added", id: dash.internalId, caption: "Talpy Den", existing: true }], ["Tell", { kind: "seen", id: dash.internalId, seen: false }]]);
  assert.equal(k.showing().length, 1, "Show Desktop asked of KWin as it starts");
  k.answerShowing(false);
  assert.deepEqual(k.told(), []);
  // a chat window comes: added, nothing more (a window starts seen)
  const chat = win({ caption: "Fix the tray — Talpy Chat", at: APP_AT, output: LEFT });
  k.comes(chat);
  assert.deepEqual(k.told(), [["Ask", { kind: "added", id: chat.internalId, caption: "Fix the tray — Talpy Chat" }]]);
  // another program's window over it, all of it; moved, still over it: once
  const konsole = over(at(0, 0, 1920, 1036));
  k.comes(konsole);
  konsole.frameGeometry = at(10, 0, 1910, 1036);
  konsole.frameGeometry = at(0, 0, 1920, 1036);
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: chat.internalId, seen: false }]]);
  // a strip of it showing: seen; covered again
  konsole.frameGeometry = at(0, 0, 1920, 955);
  konsole.frameGeometry = at(0, 0, 1920, 1036);
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: chat.internalId, seen: true }], ["Tell", { kind: "seen", id: chat.internalId, seen: false }]]);
  // raised over it; raised again (nothing changes for it)
  k.raise(chat);
  k.raise(chat);
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: chat.internalId, seen: true }]]);
  // minimized, the signal twice; restored
  chat.minimized = true;
  chat.minimizedChanged.emit();
  chat.minimizedChanged.emit();
  chat.minimized = false;
  chat.minimizedChanged.emit();
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: chat.internalId, seen: false }], ["Tell", { kind: "seen", id: chat.internalId, seen: true }]]);
  // another desktop, then yours again
  k.workspace.currentDesktop = D2;
  k.workspace.currentDesktopChanged.emit();
  k.workspace.currentDesktop = D1;
  k.workspace.currentDesktopChanged.emit();
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: chat.internalId, seen: false }], ["Tell", { kind: "seen", id: chat.internalId, seen: true }]]);
  // Show Desktop: each window's signal; KWin asked once (once more after: the signals came while it was asked), its
  // windows unseen once it says so
  for (const w of k.order) w.hiddenByShowDesktopChanged.emit();
  assert.deepEqual([k.showing().length, k.told()], [1, []], "nothing till KWin says");
  k.answerShowing(true);
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: chat.internalId, seen: false }]], "the dashboard is unseen already");
  assert.equal(k.showing().length, 1, "asked once more");
  k.answerShowing(true);
  assert.deepEqual([k.showing().length, k.told()], [0, []]);
  // over: seen at once, before KWin answers
  for (const w of k.order) w.hiddenByShowDesktopChanged.emit();
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: chat.internalId, seen: true }]]);
  k.answerShowing(false);
  k.answerShowing(false);
  assert.deepEqual(k.told(), []);
  // a window that comes elsewhere, moved elsewhere, meeting none of the app's, before or after: nothing worked out again
  const elsewhere = over(at(0, 1000, 50, 30));
  const reads = k.reads;
  k.comes(elsewhere);
  assert.equal(k.reads, reads, "come elsewhere");
  elsewhere.frameGeometry = at(5, 1000, 50, 30);
  elsewhere.frameGeometry = at(5, 1000, 60, 30);
  elsewhere.stackingOrderChanged.emit(); // (its place in the stack changed: a raise elsewhere)
  elsewhere.minimizedChanged.emit();
  assert.equal(k.reads, reads);
  elsewhere.frameGeometry = at(120, 120, 60, 30);
  assert.equal(k.reads, reads + 1, "moved onto one");
  // another program's window that comes over one of the app's: worked out again
  const onIt = over(at(1300, 600, 100, 100));
  k.comes(onIt);
  assert.equal(k.reads, reads + 2, "come over the dashboard");
  // gone: told; one that isn't the app's: nothing told, and worked out again only for one that met the app's
  k.gone(chat);
  assert.equal(k.reads, reads + 3);
  const gone = k.reads;
  const far = over(at(0, 1000, 20, 20));
  k.comes(far);
  k.gone(far);
  assert.equal(k.reads, gone, "come and gone elsewhere");
  k.gone(elsewhere); // (it met the chat alone, gone)
  assert.equal(k.reads, gone);
  k.gone(onIt);
  assert.equal(k.reads, gone + 1, "gone from over one of the app's");
  assert.deepEqual(k.told(), [["Tell", { kind: "gone", id: chat.internalId }]]);
  // the windows over the dashboard closed: it's seen again
  k.gone(top);
  k.gone(konsole);
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: dash.internalId, seen: true }]]);
  // with none of the app's windows there, nothing is told and nothing worked out
  k.gone(dash);
  assert.deepEqual(k.told(), [["Tell", { kind: "gone", id: dash.internalId }]]);
  const after = k.reads;
  const last = over(at(0, 0, 1920, 1036));
  k.comes(last);
  last.frameGeometry = at(1, 1, 100, 100);
  last.minimizedChanged.emit();
  assert.deepEqual([k.reads, k.told()], [after, []]);
});

// Show Desktop on, and the app shows a window anew (a tray click, a notification's Open on Wayland: a new window for
// KWin, its old one gone with no hiddenByShowDesktopChanged): KWin ends Show Desktop as it shows it, with no window it
// hid left to say so; the new one is seen, KWin asked again, and it's unseen only if KWin still shows the desktop
test("a window shown anew while Show Desktop was on is seen, and KWin asked again", () => {
  const dash = win({ caption: "Talpy Den", at: APP_AT, output: LEFT });
  const k = kwin(TOLD, [LEFT, RIGHT], [dash]);
  k.answerShowing(false);
  dash.hiddenByShowDesktopChanged.emit();
  k.answerShowing(true);
  assert.deepEqual(k.told().slice(1), [["Tell", { kind: "seen", id: dash.internalId, seen: false }]], "Show Desktop");
  k.gone(dash);
  const again = win({ caption: "Talpy Den", at: APP_AT, output: LEFT });
  k.comes(again);
  assert.deepEqual(k.told(), [["Tell", { kind: "gone", id: dash.internalId }], ["Ask", { kind: "added", id: again.internalId, caption: "Talpy Den" }]],
                   "no seen: false for it");
  assert.equal(k.showing().length, 1, "KWin asked again");
  k.answerShowing(false);
  assert.deepEqual([k.showing().length, k.told()], [0, []]);
  // (shown while KWin still shows the desktop: unseen once it says so)
  again.hiddenByShowDesktopChanged.emit();
  k.answerShowing(true);
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: again.internalId, seen: false }]]);
  const chat = win({ caption: "Fix the tray — Talpy Chat", at: at(900, 100, 400, 400), output: LEFT });
  k.comes(chat);
  assert.deepEqual(k.told(), [["Ask", { kind: "added", id: chat.internalId, caption: "Fix the tray — Talpy Chat" }],
                              ["Tell", { kind: "seen", id: again.internalId, seen: true }]], "seen till KWin says");
  k.answerShowing(true);
  assert.deepEqual(k.told(), [["Tell", { kind: "seen", id: again.internalId, seen: false }], ["Tell", { kind: "seen", id: chat.internalId, seen: false }]]);
});

test("the script's places and its word each only when wanted: places on Wayland, the word with the app's bus name", () => {
  const signals = (want: PlacesWant) => {
    const k = kwin(want);
    return [k.workspace.windowAdded.count, k.workspace.windowRemoved.count, k.workspace.currentDesktopChanged.count, k.showing().length];
  };
  assert.deepEqual(signals(WANT), [1, 1, 0, 0], "places only");
  assert.deepEqual(signals(TOLD), [1, 1, 1, 1], "the word only");
  assert.deepEqual(signals({ ...TOLD, place: true }), [2, 2, 1, 1], "both");
});

test("a word from KWin's script, as the app reads it", () => {
  assert.deepEqual(kwinWord({ kind: "added", id: "{a}", caption: "Talpy Den" }), { kind: "added", id: "{a}", caption: "Talpy Den" });
  assert.deepEqual(kwinWord({ kind: "added", id: "{a}", caption: "x", existing: true }), { kind: "added", id: "{a}", caption: "x", existing: true });
  assert.deepEqual(kwinWord({ kind: "seen", id: "{a}", seen: false }), { kind: "seen", id: "{a}", seen: false });
  assert.deepEqual(kwinWord({ kind: "gone", id: "{a}", extra: 1 }), { kind: "gone", id: "{a}" });
  // (with places: where it was, or is; a gone with a place that isn't one is still gone)
  const place = where({ x: 1, y: 2, width: 3, height: 4 });
  assert.deepEqual(kwinWord({ kind: "gone", id: "{a}", place }), { kind: "gone", id: "{a}", place });
  assert.deepEqual(kwinWord({ kind: "gone", id: "{a}", place: { frame: null } }), { kind: "gone", id: "{a}" });
  assert.deepEqual(kwinWord({ kind: "moved", id: "{a}", place: { ...place, extra: 1 } }), { kind: "moved", id: "{a}", place });
  // (the window's own size: kept when it's one, left out when it isn't)
  const sized = { ...place, client: { width: 3, height: 2 } };
  assert.deepEqual(kwinWord({ kind: "moved", id: "{a}", place: sized }), { kind: "moved", id: "{a}", place: sized });
  assert.deepEqual(kwinWord({ kind: "moved", id: "{a}", place: { ...place, client: { width: 0, height: "2" } } }), { kind: "moved", id: "{a}", place });
  for (const bad of [null, "x", {}, { kind: "seen", id: "{a}" }, { kind: "seen", id: "", seen: true }, { kind: "added", id: "{a}" }, { kind: "moved", id: "{a}" },
    { kind: "moved", id: "{a}", place: { ...place, maximize: 9 } }, { kind: "gone", id: 7 }]) {
    assert.equal(kwinWord(bad), undefined, JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------- loaded through gdbus

// A gdbus that notes each call (one line each, its arguments after --method) and answers as KWin would: unloadScript
// "(false,)", loadScript "(7,)", run "()"; one named in fail exits 1 as gdbus does with no such service
function fakeGdbus(fail = ""): { env: NodeJS.ProcessEnv; calls(): string[]; fail(method: string): void; seen: string } {
  const bin = fs.mkdtempSync(path.join(root, "bin-"));
  const asked = path.join(bin, "asked");
  const failing = path.join(bin, "fail");
  const seen = path.join(bin, "seen");
  fs.writeFileSync(failing, fail);
  fs.writeFileSync(path.join(bin, "gdbus"), [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${asked}'`,
    'method=""; prev=""; for a in "$@"; do [ "$prev" = --method ] && method="$a"; prev="$a"; done',
    `grep -qx "$method" '${failing}' && { echo "Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable" >&2; exit 1; }`,
    'case "$method" in',
    "  *.unloadScript) echo '(false,)' ;;",
    // (the file as KWin reads it: what it said is noted)
    `  *.loadScript) f=$(printf '%s' "$9" | sed "s/^'//; s/'$//"); cat "$f" > '${seen}'; echo '(7,)' ;;`,
    "  *.run) echo '()' ;;",
    "  *) exit 1 ;;",
    "esac",
  ].join("\n") + "\n", { mode: 0o755 });
  return {
    env: { PATH: `${bin}:${process.env.PATH}`, XDG_CURRENT_DESKTOP: "KDE", XDG_RUNTIME_DIR: path.join(root, "no-such-runtime") },
    calls: () => (fs.existsSync(asked) ? fs.readFileSync(asked, "utf8").split("\n").filter(Boolean).map((l) => l.replace(/^call --session --dest org\.kde\.KWin --object-path /, "")) : []),
    fail: (method) => fs.writeFileSync(failing, method),
    seen,
  };
}

const UNLOAD = `/Scripting --method org.kde.kwin.Scripting.unloadScript '${PLACES_NAME}'`;
const LOAD = (file: string) => `/Scripting --method org.kde.kwin.Scripting.loadScript '${file}' '${PLACES_NAME}'`;
const RUN = "/Scripting/Script7 --method org.kde.kwin.Script.run";

// The file loadScript was given
const fileOf = (calls: string[]) => /\.Scripting\.loadScript '([^']+)'/.exec(calls.find((c) => c.includes(".Scripting.loadScript ")) ?? "")?.[1] ?? "";

test("loaded as the app starts (an old one unloaded first), run, and unloaded as it quits", linuxOnly, async () => {
  const g = fakeGdbus();
  const logs: string[] = [];
  const dir = fs.mkdtempSync(path.join(root, "dir-"));
  const places = startPlaces(true, { want: WANT, env: g.env, log: (m) => void logs.push(m), dir });
  assert.ok(places);
  await places.done;
  const calls = g.calls();
  const file = fileOf(calls);
  assert.deepEqual(calls, [UNLOAD, LOAD(file), RUN]);
  assert.equal(path.dirname(path.dirname(file)), dir);
  assert.equal(fs.readFileSync(g.seen, "utf8"), placesScript(WANT), "KWin read the script");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.equal(places.isLoaded, true);
  assert.equal(fs.existsSync(file), true, "kept while it's loaded (KWin reads it as it runs it)");
  places.dispose();
  assert.equal(fs.existsSync(path.dirname(file)), false, "its folder gone as the app quits");
  assert.ok(await until(() => g.calls().length === 4, 10000), "unloaded");
  assert.deepEqual(g.calls(), [UNLOAD, LOAD(file), RUN, UNLOAD]);
  assert.deepEqual(logs, []);
  places.dispose();
  await sleep(200);
  assert.equal(g.calls().length, 4, "once");
});

test("loaded again when KWin comes back (its name's new owner); another name's change: nothing", linuxOnly, async () => {
  const g = fakeGdbus();
  const owners = new Emitter<OwnerChange>();
  const places = startPlaces(true, { want: WANT, env: g.env, log: () => undefined, owners: owners.event, dir: fs.mkdtempSync(path.join(root, "dir-")) })!;
  await places.done;
  const file = fileOf(g.calls());
  owners.fire({ name: "org.kde.StatusNotifierWatcher", owner: ":1.9" });
  owners.fire({ name: KWIN, owner: "" }); // (KWin gone: the script with it)
  assert.equal(places.isLoaded, false);
  await sleep(200);
  assert.equal(g.calls().length, 3, "nothing asked of a KWin that isn't there");
  owners.fire({ name: KWIN, owner: ":1.77" });
  assert.ok(await until(() => places.isLoaded, 10000), "loaded in the new KWin");
  assert.deepEqual(g.calls(), [UNLOAD, LOAD(file), RUN, UNLOAD, LOAD(file), RUN], "the same file");
  // (it comes back twice while it's loading: loaded once more after, never twice at once)
  owners.fire({ name: KWIN, owner: ":1.80" });
  owners.fire({ name: KWIN, owner: ":1.81" });
  owners.fire({ name: KWIN, owner: ":1.82" });
  assert.ok(await until(() => g.calls().length === 12, 10000));
  await sleep(300);
  assert.deepEqual(g.calls().slice(6), [UNLOAD, LOAD(file), RUN, UNLOAD, LOAD(file), RUN]);
  places.dispose();
  assert.ok(await until(() => g.calls().length === 13, 10000));
  owners.fire({ name: KWIN, owner: ":1.90" });
  await sleep(300);
  assert.equal(g.calls().length, 13, "disposed: no longer followed");
});

test("no KWin scripting, no gdbus, or KWin refuses it: said once, nothing more asked, nothing unloaded", linuxOnly, async () => {
  for (const fail of ["org.kde.kwin.Scripting.unloadScript", "org.kde.kwin.Scripting.loadScript", "org.kde.kwin.Script.run"]) {
    const g = fakeGdbus(fail);
    const logs: string[] = [];
    const places = startPlaces(true, { want: WANT, env: g.env, log: (m) => void logs.push(m), dir: fs.mkdtempSync(path.join(root, "dir-")) })!;
    await places.done;
    assert.equal(places.isLoaded, false, fail);
    assert.equal(logs.length, 1, fail);
    assert.match(logs[0], /^The app's windows aren't put back where they were by KWin \(.+\): KWin places them as new ones$/);
    const asked = g.calls().length;
    assert.equal(asked, fail.endsWith("unloadScript") ? 1 : fail.endsWith("loadScript") ? 2 : 3, fail);
    places.dispose();
    await sleep(200);
    assert.equal(g.calls().length, asked, `${fail}: nothing to unload`);
  }
  const logs: string[] = [];
  const places = startPlaces(true, { want: WANT, env: { PATH: fs.mkdtempSync(path.join(root, "empty-")), XDG_CURRENT_DESKTOP: "KDE" }, log: (m) => void logs.push(m) })!;
  await places.done;
  assert.deepEqual(logs, ["The app's windows aren't put back where they were by KWin (no gdbus): KWin places them as new ones"]);
  places.dispose();
});

test("placesWanted: KDE on X11 and Wayland, places on Wayland only", linuxOnly, async () => {
  const kde = { XDG_CURRENT_DESKTOP: "KDE" };
  assert.deepEqual([placesWanted(true, kde), placesWanted(false, kde)], [{ place: true }, { place: false }]);
  for (const desktop of ["GNOME", "ubuntu:GNOME", ""]) assert.equal(placesWanted(true, { XDG_CURRENT_DESKTOP: desktop }), undefined, desktop);
  // GNOME or another desktop: nothing asked; KDE's X11 without the app's bus name: nothing to do, nothing asked
  const g = fakeGdbus();
  const options = (desktop: string, bus: PlacesWant["bus"]) => ({ want: { ...WANT, bus }, env: { ...g.env, XDG_CURRENT_DESKTOP: desktop }, log: () => undefined });
  assert.equal(startPlaces(false, options("KDE", null)), undefined, "X11 (or no Wayland), no bus name");
  assert.equal(startPlaces(true, options("GNOME", APP_BUS)), undefined);
  assert.equal(startPlaces(true, options("ubuntu:GNOME", APP_BUS)), undefined);
  assert.equal(startPlaces(true, options("", APP_BUS)), undefined);
  assert.equal(startPlaces(false, options("GNOME", APP_BUS)), undefined);
  await sleep(200);
  assert.deepEqual(g.calls(), []);
  // KDE's X11 with the bus name: loaded, with no place; Wayland: places
  const x11 = startPlaces(false, options("KDE", APP_BUS));
  assert.ok(x11);
  await x11.done;
  assert.equal(fs.readFileSync(g.seen, "utf8"), placesScript({ ...WANT, bus: APP_BUS, place: false }));
  x11.dispose();
  const wayland = startPlaces(true, options("KDE", null));
  assert.ok(wayland);
  await wayland.done;
  assert.equal(fs.readFileSync(g.seen, "utf8"), placesScript({ ...WANT, bus: null, place: true }));
  wayland.dispose();
});

test("its file in XDG_RUNTIME_DIR when that's private, else in the temporary folder", linuxOnly, async () => {
  const g = fakeGdbus();
  const runtime = fs.mkdtempSync(path.join(root, "runtime-"));
  fs.chmodSync(runtime, 0o700);
  const places = startPlaces(true, { want: WANT, env: { ...g.env, XDG_RUNTIME_DIR: runtime }, log: () => undefined })!;
  await places.done;
  assert.equal(path.dirname(path.dirname(fileOf(g.calls()))), runtime);
  places.dispose();
  const open = fs.mkdtempSync(path.join(root, "runtime-"));
  fs.chmodSync(open, 0o755);
  const g2 = fakeGdbus();
  const places2 = startPlaces(true, { want: WANT, env: { ...g2.env, XDG_RUNTIME_DIR: open }, log: () => undefined })!;
  await places2.done;
  assert.equal(path.dirname(path.dirname(fileOf(g2.calls()))), os.tmpdir());
  places2.dispose();
});
