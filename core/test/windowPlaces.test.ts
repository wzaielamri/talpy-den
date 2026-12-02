// The app's windows come back where they were on Plasma's Wayland (core/src/platform/linux/windowPlaces.ts): the KWin
// script the app makes, run here on a stand-in for KWin's workspace and windows (as tests/test_jump.py runs the
// widget's KWIN_PLACE_SCRIPT), and how the app loads it through gdbus: a gdbus of the test's own is first on PATH, which
// notes each call and answers as KWin would, so nothing here reaches the session bus or a real KWin.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { Emitter } from "../src/events";
import { CHAT_BACK_MS, KWIN, type OwnerChange, PLACES_NAME, placesScript, type PlacesWant, startPlaces } from "../src/platform/linux/windowPlaces";
import { sleep, until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "KWin is the Linux desktop's" };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-places-test-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const APP = "org.wzaielamri.talpyden.app";
const WANT: PlacesWant = { pid: 4242, id: APP, dashboard: "Talpy Den", chat: " — Talpy Chat" };

// ---------------------------------------------------------------- the script, on a stand-in KWin

interface Rect { x: number; y: number; width: number; height: number }
interface Screen { name: string; geometry: Rect }

function signal<T>() {
  const fns: ((v: T) => void)[] = [];
  return { connect: (f: (v: T) => void) => void fns.push(f), emit: (v: T) => fns.slice().forEach((f) => f(v)), get count() { return fns.length; } };
}

// A window as KWin's scripts see it: moved (frameGeometry set) at once, as KWin moves a window it's only asked to move
function win(o: { caption: string; at: Rect; output: Screen; pid?: number; id?: string; maximizeMode?: number; normal?: boolean }) {
  let g = { ...o.at };
  const w = {
    caption: o.caption, captionNormal: o.caption, pid: o.pid ?? WANT.pid, desktopFileName: o.id ?? APP, resourceClass: o.id ?? APP,
    normalWindow: o.normal ?? true, output: o.output, maximizeMode: o.maximizeMode ?? 0, fullScreen: false, onAllDesktops: false,
    activities: ["work"] as string[], keepAbove: false, keepBelow: false, tile: null as unknown,
    moves: [] as Rect[], maximized: undefined as undefined | [boolean, boolean],
    setMaximize(v: boolean, h: boolean) { this.maximized = [v, h]; this.maximizeMode = (v ? 1 : 0) | (h ? 2 : 0); },
  };
  Object.defineProperty(w, "frameGeometry", { get: () => ({ ...g }), set: (v: Rect) => { w.moves.push({ ...v }); g = { ...v }; } });
  return w as typeof w & { frameGeometry: Rect };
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

function kwin(want: PlacesWant = WANT, screens: Screen[] = [LEFT, RIGHT]) {
  const clock = { now: 100000 };
  const sent: [Win, string][] = [];
  const workspace = {
    screens, currentDesktop: { id: "d1" }, windowAdded: signal<Win>(), windowRemoved: signal<Win>(),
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
  new Function("workspace", "KWin", "Date", placesScript(want))(workspace, { MaximizeArea: 2 }, { now: () => clock.now });
  return {
    workspace, sent, clock,
    // a window of the app's goes (hidden, closed), and how long after one comes
    gone: (w: Win) => workspace.windowRemoved.emit(w),
    comes: (w: Win, afterMs = 50) => {
      clock.now += afterMs;
      workspace.windowAdded.emit(w);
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

test("none on X11, GNOME or another desktop: nothing asked", linuxOnly, async () => {
  const g = fakeGdbus();
  const options = (desktop: string) => ({ want: WANT, env: { ...g.env, XDG_CURRENT_DESKTOP: desktop }, log: () => undefined });
  assert.equal(startPlaces(false, options("KDE")), undefined, "X11 (or no Wayland)");
  assert.equal(startPlaces(true, options("GNOME")), undefined);
  assert.equal(startPlaces(true, options("ubuntu:GNOME")), undefined);
  assert.equal(startPlaces(true, options("")), undefined);
  await sleep(200);
  assert.deepEqual(g.calls(), []);
  const places = startPlaces(true, options("KDE"));
  assert.ok(places);
  await places.done;
  places.dispose();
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
