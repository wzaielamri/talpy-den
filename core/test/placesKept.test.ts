// The app's windows' places kept across restarts (core/src/app/placesKept.ts): by chat, at most 50 of them, the one
// kept longest ago dropped first; the dashboard's never; one PlacesKept per state file.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { chatPlaceKey, type KeptPlace, keptPlace, PLACES_KEY, PLACES_MAX, placesOf, PlacesKept, whereOf } from "../src/app/placesKept";
import { StateFile } from "../src/app/stateFile";

// The app's state file as PlacesKept uses it: what it holds, each write taken in
function stateFile(values: Record<string, unknown> = {}) {
  const writes: { key: string; value: unknown }[] = [];
  return {
    values, writes,
    get: <T>(key: string, fallback: T): T => (key in values ? (values[key] as T) : fallback),
    update: async (key: string, value: unknown) => {
      writes.push({ key, value });
      values[key] = value;
    },
  };
}

const place = (at: number, x = 100): KeptPlace => ({
  frame: { x, y: 50, width: 760, height: 860 }, screen: "DP-1", maximize: 0, fullScreen: false,
  onAllDesktops: false, allActivities: false, keepAbove: false, keepBelow: false, at,
});

test("kept per chat, at most 50, the oldest dropped", () => {
  assert.equal(PLACES_MAX, 50);
  const state = stateFile();
  const places = new PlacesKept(state);
  assert.equal(places.get(chatPlaceKey("|a")), undefined);
  // (kept out of order: by when, not by the order they came in)
  for (let i = PLACES_MAX + 2; i >= 1; i--) places.set(chatPlaceKey(`|c${i}`), place(i * 1000, i));
  assert.equal(places.get(chatPlaceKey("|c1")), undefined, "the oldest");
  assert.equal(places.get(chatPlaceKey("|c2")), undefined);
  assert.deepEqual(places.get(chatPlaceKey("|c3")), place(3000, 3));
  assert.deepEqual(places.get(chatPlaceKey(`|c${PLACES_MAX + 2}`)), place((PLACES_MAX + 2) * 1000, PLACES_MAX + 2));
  // written at each change, as the state's ui.places
  const last = state.writes.at(-1)!;
  assert.equal(last.key, PLACES_KEY);
  assert.equal(Object.keys(last.value as object).length, PLACES_MAX);
  // a chat kept again is the newest: c3 stays as the next one comes, c4 goes
  places.set(chatPlaceKey("|c3"), place(999_000, 7));
  places.set(chatPlaceKey("|new"), place(1_000_000));
  assert.deepEqual([places.get(chatPlaceKey("|c3"))?.frame.x, places.get(chatPlaceKey("|c4"))], [7, undefined]);
  // by its key, never its name: two chats of one name (their ids) each keep their own; a host's chat is another
  places.set(chatPlaceKey("|same-1"), place(2_000_000, 1));
  places.set(chatPlaceKey("|same-2"), place(2_000_001, 2));
  places.set(chatPlaceKey("host|same-1"), place(2_000_002, 3));
  assert.deepEqual(["|same-1", "|same-2", "host|same-1"].map((k) => places.get(chatPlaceKey(k))?.frame.x), [1, 2, 3]);
  // the window's own size with it, KWin's title bar left out (what the app makes the window at on Wayland)
  places.set(chatPlaceKey("|framed"), { ...place(2_000_003), client: { width: 760, height: 814 } });
  // what's held is read back after a restart (a new PlacesKept on the file the app wrote)
  const again = new PlacesKept(stateFile({ [PLACES_KEY]: JSON.parse(JSON.stringify(state.values[PLACES_KEY])) }));
  assert.deepEqual(again.get(chatPlaceKey("|same-2")), place(2_000_001, 2));
  assert.deepEqual(again.get(chatPlaceKey("|framed"))?.client, { width: 760, height: 814 });
  // what isn't a place is never one, as the file might hold it; one handed in isn't kept either
  const odd = new PlacesKept(stateFile({ [PLACES_KEY]: {
    "chat:|ok": place(5), "chat:|nan": { ...place(5), frame: { x: Number.NaN, y: 0, width: 10, height: 10 } }, "chat:": place(5),
    "chat:|wide": { ...place(5), frame: { x: 0, y: 0, width: 0, height: 10 } }, "chat:|max": { ...place(5), maximize: 4 },
    "chat:|at": { ...place(5), at: "now" }, "other": place(5), "chat:|str": "x",
  } }));
  assert.deepEqual([odd.get(chatPlaceKey("|ok")), odd.get(chatPlaceKey("|nan")), odd.get(chatPlaceKey("|wide")), odd.get(chatPlaceKey("|max")),
    odd.get(chatPlaceKey("|at"))], [place(5), undefined, undefined, undefined, undefined]);
  const writes = state.writes.length;
  places.set(chatPlaceKey("|bad"), { ...place(1), frame: { x: 0, y: 0, width: -1, height: 1 } });
  assert.deepEqual([places.get(chatPlaceKey("|bad")), state.writes.length], [undefined, writes]);
  // a place as KWin's script tells it (no time), its flags only true when they're true
  const { at: _at, ...where } = place(1);
  assert.deepEqual(whereOf({ ...where, keepAbove: 1, screen: "HDMI-A-1" }), { ...where, screen: "HDMI-A-1" });
  assert.equal(keptPlace(where), undefined);
});

test("a new chat that hasn't started has its place while the app runs, never in the file", () => {
  const NEW = chatPlaceKey("|new-1800000000000-3");
  const state = stateFile({ [PLACES_KEY]: { [NEW]: place(5), "chat:|a": place(6) } });
  const places = new PlacesKept(state);
  assert.deepEqual([places.get(NEW), places.get(chatPlaceKey("|a"))], [undefined, place(6)], "one an earlier version wrote is dropped");
  places.set(NEW, place(7));
  assert.deepEqual(places.get(NEW), place(7));
  assert.deepEqual(Object.keys(state.writes.at(-1)!.value as object), ["chat:|a"]);
});

test("the dashboard's place is never dropped", () => {
  const places = new PlacesKept(stateFile());
  places.set("dashboard", place(1, 1234));
  for (let i = 0; i < PLACES_MAX * 2; i++) places.set(chatPlaceKey(`|c${i}`), place(10 + i));
  assert.deepEqual(places.get("dashboard"), place(1, 1234));
  places.prune();
  assert.equal(places.get("dashboard")?.frame.x, 1234);
});

test("one PlacesKept per state file, read from the file once", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-places-kept-"));
  try {
    const file = path.join(root, "app-state.json");
    const state = new StateFile(file, () => undefined);
    assert.equal(placesOf(state), placesOf(state));
    assert.notEqual(placesOf(state), placesOf(new StateFile(file, () => undefined)));
    placesOf(state).set(chatPlaceKey("|a"), place(42, 300));
    // (the app started again: its state file read anew)
    assert.deepEqual(placesOf(new StateFile(file, () => undefined)).get(chatPlaceKey("|a")), place(42, 300));
    // a returned place is a copy: changing it changes nothing kept
    const got = placesOf(state).get(chatPlaceKey("|a"))!;
    got.frame.x = 1;
    assert.equal(placesOf(state).get(chatPlaceKey("|a"))?.frame.x, 300);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
