// The app's chat area (core/src/shared/area.ts): its three views in the order the toolbar's button and Ctrl+B go
// through them, a layout the app keeps only when it's a whole one, and a tile's key: its chat's host and id, never its
// name (spec: a chat is its session id).

import assert from "node:assert/strict";
import { test } from "node:test";
import { AREA_FULL, AREA_VIEWS, addTile, type AreaNode, type AreaState, closeTile, EMPTY_AREA, isTilePageMessage, movedTile, nextView, rects, tileChatOf, tileKey, tileRow, tilesOf, validArea, withView } from "../src/shared/area";
import { demoState } from "../src/shared/demo";
import { chatRefOf, recentRef } from "../src/shared/model";
import type { ChatRef } from "../src/shared/types";

const NOW = 1_800_000_000_000;

const chat = (sessionId: string, more: Partial<ChatRef> = {}): ChatRef => ({ key: `k-${sessionId}`, sessionId, profileDir: "/home/me/.claude", name: "fix-auth", ...more });
const tile = (ref: ChatRef, card = false): AreaNode => ({ tile: { key: tileKey(ref), chat: ref, card } });
const area = (root: AreaNode | null, more: Partial<AreaState> = {}): AreaState => ({ ...EMPTY_AREA, view: "both", root, ...more });

test("nextView: dashboard, both, area, dashboard", () => {
  assert.deepEqual(AREA_VIEWS, ["dashboard", "both", "area"]);
  assert.equal(nextView("dashboard"), "both");
  assert.equal(nextView("both"), "area");
  assert.equal(nextView("area"), "dashboard");
  assert.deepEqual(EMPTY_AREA, { v: 1, view: "dashboard", dashWidth: 440, root: null, maximized: null, active: null });
  // (the view alone changes; the same area when it's that view already)
  const both = withView(EMPTY_AREA, "both");
  assert.deepEqual(both, { ...EMPTY_AREA, view: "both" });
  assert.equal(withView(both, "both"), both);
});

test("validArea refuses a split with one child, sizes not summing to 1, two tiles of one chat, an unknown view", () => {
  const [a, b, c] = [chat("s-a"), chat("s-b"), chat("s-c")];
  const good = area({ split: "row", sizes: [0.5, 0.5], children: [tile(a), { split: "column", sizes: [0.4, 0.6], children: [tile(b, true), tile(c)] }] },
    { maximized: tileKey(b), active: tileKey(c) });
  assert.deepEqual(validArea(good), good);
  assert.deepEqual(validArea(EMPTY_AREA), EMPTY_AREA);
  assert.deepEqual(validArea({ ...EMPTY_AREA, dashWidth: 16384 })?.dashWidth, 16384, "as wide as a window is kept");
  assert.deepEqual(validArea(area(tile(a))), area(tile(a)), "one tile, the whole area");
  // (as the state file gives it back: a copy, its shares as written)
  assert.deepEqual(validArea(JSON.parse(JSON.stringify(good))), good);
  assert.deepEqual(validArea(area({ split: "row", sizes: [0.1, 0.2, 0.7], children: [tile(a), tile(b), tile(c)] }))?.root,
    { split: "row", sizes: [0.1, 0.2, 0.7], children: [tile(a), tile(b), tile(c)] }, "0.1 + 0.2 + 0.7 is 1, as floating point adds it");
  const refused: [string, unknown][] = [
    ["a split with one child", area({ split: "row", sizes: [1], children: [tile(a)] })],
    ["a split with none", area({ split: "column", sizes: [], children: [] })],
    ["sizes not summing to 1", area({ split: "row", sizes: [0.5, 0.4], children: [tile(a), tile(b)] })],
    ["a size for each child", area({ split: "row", sizes: [0.5, 0.25, 0.25], children: [tile(a), tile(b)] })],
    ["a share of nothing", area({ split: "row", sizes: [1, 0], children: [tile(a), tile(b)] })],
    ["two tiles of one chat", area({ split: "row", sizes: [0.5, 0.5], children: [tile(a), tile(chat("s-a", { name: "another name" }))] })],
    ["a tile whose key isn't its chat's", area({ tile: { key: "other", chat: a, card: false } })],
    ["a tile with no chat", area({ tile: { key: "|s-a", card: false } } as never)],
    ["an unknown view", { ...EMPTY_AREA, view: "editor" }],
    ["another version", { ...EMPTY_AREA, v: 2 }],
    ["a split of another way", area({ split: "diagonal", sizes: [0.5, 0.5], children: [tile(a), tile(b)] } as never)],
    ["a dashboard's width that isn't one", { ...EMPTY_AREA, dashWidth: "440" }],
    ["a dashboard narrower than VS Code's side bar can be", { ...EMPTY_AREA, dashWidth: 100 }],
    ["a dashboard wider than a window is kept (a hand-edited ui.area)", { ...EMPTY_AREA, dashWidth: 16385 }],
    ["maximized, a tile that isn't there", area(tile(a), { maximized: tileKey(b) })],
    ["active, a tile that isn't there", area(tile(a), { active: "nowhere" })],
    ["not an object", "dashboard"],
    ["nothing", null],
  ];
  for (const [why, value] of refused) assert.equal(validArea(value), null, why);
});

test("tileKey is the chat's host and id, never its name", () => {
  assert.equal(tileKey(chat("s-1")), "|s-1");
  assert.equal(tileKey(chat("s-1", { chatId: "c-1" })), "|c-1", "its chat id first (a chat Claude moved keeps its window's id)");
  assert.equal(tileKey(chat("s-1", { host: "build-box" })), "build-box|s-1");
  // two chats of one name: two keys; one chat renamed: its key
  assert.notEqual(tileKey(chat("s-1", { name: "same" })), tileKey(chat("s-2", { name: "same" })));
  assert.equal(tileKey(chat("s-1", { name: "before" })), tileKey(chat("s-1", { name: "after", key: "another row key" })));
  // the same id on another machine is another chat
  assert.notEqual(tileKey(chat("s-1")), tileKey(chat("s-1", { host: "build-box" })));
});

// ---------------------------------------------------------------- tiles (Task 19c)

// What a tile keeps of its chat (validArea, ui.area): its row's key, ids, profile, name and host; never what changes as
// it runs (its process, state, folder…), which would rewrite the app's state with what's stale the moment it's kept
const kept = (ref: ChatRef): ChatRef => ({ key: ref.key, sessionId: ref.sessionId, ...(ref.chatId !== undefined ? { chatId: ref.chatId } : {}),
                                           profileDir: ref.profileDir, name: ref.name, ...(ref.host !== undefined ? { host: ref.host } : {}) });
const keptTile = (ref: ChatRef, card = false): AreaNode => ({ tile: { key: tileKey(ref), chat: kept(ref), card } });

test("addTile: an empty area takes it whole; then the active tile splits to the right; no room: refused with AREA_FULL", () => {
  const size = { width: 1200, height: 800 };
  const [a, b, c, d] = [chat("s-a", { pid: 4242, state: "working", cwd: "/home/me/app", kind: "chat" }), chat("s-b"), chat("s-c"), chat("s-d")];
  const one = addTile(area(null, { maximized: null }), a, size);
  assert.equal(one.refused, undefined);
  assert.deepEqual(one.area.root, keptTile(a), "the whole area; the chat kept as a tile keeps it, no more");
  assert.equal(one.area.active, tileKey(a), "the new tile is the active one");
  assert.ok(validArea(one.area), "a whole layout");
  // the active tile (a) splits to the right, half and half
  const two = addTile(one.area, b, size);
  assert.deepEqual(two.area.root, { split: "row", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(b)] });
  assert.equal(two.area.active, tileKey(b));
  // the active one now (b) splits, beside it in its row: its half shared
  const three = addTile(two.area, c, size);
  assert.deepEqual(three.area.root, { split: "row", sizes: [0.5, 0.25, 0.25], children: [keptTile(a), keptTile(b), keptTile(c)] });
  // a tile in a column: a row of the two in its place
  const column = area({ split: "column", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(b)] }, { active: tileKey(a) });
  assert.deepEqual(addTile(column, c, size).area.root,
    { split: "column", sizes: [0.5, 0.5], children: [{ split: "row", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(c)] }, keptTile(b)] });
  // none active: the last in reading order splits
  assert.deepEqual(addTile({ ...two.area, active: null }, c, size).area.root,
    { split: "row", sizes: [0.5, 0.25, 0.25], children: [keptTile(a), keptTile(b), keptTile(c)] });
  // a tile maximized: the area shown whole again, the new tile in it
  const max = addTile({ ...two.area, maximized: tileKey(a) }, c, size);
  assert.deepEqual([max.area.maximized, max.area.active], [null, tileKey(c)]);
  // a chat already there: the area as it is
  assert.equal(addTile(two.area, chat("s-a", { name: "renamed" }), size).area, two.area);
  // no room: two tiles of 250 in an area 500 wide (a tile is at least 280 × 160); the area as it was
  const narrow = addTile(one.area, b, { width: 500, height: 800 });
  assert.deepEqual([narrow.area, narrow.refused], [one.area, AREA_FULL]);
  assert.equal(addTile(three.area, d, size).refused, AREA_FULL, "the active quarter (300) can't be halved");
  // an empty area takes it whatever its size (a window made small: the tile scrolls)
  assert.equal(addTile(area(null), a, { width: 200, height: 100 }).refused, undefined);
});

test("two chats with one name get two tiles", () => {
  const size = { width: 1200, height: 800 };
  const [first, second] = [chat("s-1", { name: "fix-auth" }), chat("s-2", { name: "fix-auth" })];
  const one = addTile(area(null), first, size).area;
  const both = addTile(one, second, size);
  assert.equal(both.refused, undefined);
  assert.deepEqual(tilesOf(both.area).map((t) => [t.key, t.chat.name]), [["|s-1", "fix-auth"], ["|s-2", "fix-auth"]], "a tile each, by its id");
  assert.ok(validArea(both.area));
  // the same id on another machine: another chat, another tile
  assert.deepEqual(tilesOf(addTile(both.area, chat("s-1", { host: "build-box" }), size).area).map((t) => t.key), ["|s-1", "|s-2", "build-box|s-1"]);
  // one closed: the other stays
  assert.deepEqual(tilesOf(closeTile(both.area, "|s-1")).map((t) => t.key), ["|s-2"]);
});

test("closeTile: the others fill its space; the last one leaves an empty area", () => {
  const [a, b, c] = [chat("s-a"), chat("s-b"), chat("s-c")];
  const row = area({ split: "row", sizes: [0.5, 0.25, 0.25], children: [keptTile(a), keptTile(b), keptTile(c)] }, { active: tileKey(b), maximized: tileKey(b) });
  // its share to its siblings, each in proportion; it was maximized and active: neither now, the one before it active
  const less = closeTile(row, tileKey(b));
  assert.deepEqual(less.root, { split: "row", sizes: [2 / 3, 1 / 3], children: [keptTile(a), keptTile(c)] });
  assert.deepEqual([less.maximized, less.active], [null, tileKey(a)]);
  assert.ok(validArea(less));
  // a split left with one child: that child in its place (a split of the same way: joined, its shares kept)
  const nested = area({ split: "row", sizes: [0.5, 0.5], children: [keptTile(a), { split: "column", sizes: [0.4, 0.6], children: [keptTile(b), keptTile(c)] }] },
    { active: tileKey(a) });
  assert.deepEqual(closeTile(nested, tileKey(b)).root, { split: "row", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(c)] });
  const deep = area({ split: "row", sizes: [0.5, 0.5], children: [keptTile(a), { split: "column", sizes: [0.5, 0.5],
    children: [keptTile(b), { split: "row", sizes: [0.5, 0.5], children: [keptTile(c), keptTile(chat("s-d"))] }] }] });
  assert.deepEqual(closeTile(deep, tileKey(b)).root,
    { split: "row", sizes: [0.5, 0.25, 0.25], children: [keptTile(a), keptTile(c), keptTile(chat("s-d"))] }, "joined into the row it's in");
  // one not there: the area as it is
  assert.equal(closeTile(row, "|nowhere"), row);
  // the last one: an empty area
  const last = closeTile(area(keptTile(a), { active: tileKey(a), maximized: tileKey(a) }), tileKey(a));
  assert.deepEqual([last.root, last.active, last.maximized, last.view], [null, null, null, "both"]);
});

test("rects: every tile's place, inside the area", () => {
  const [a, b, c] = [chat("s-a"), chat("s-b"), chat("s-c")];
  const layout = area({ split: "row", sizes: [0.5, 0.5], children: [keptTile(a), { split: "column", sizes: [0.4, 0.6], children: [keptTile(b), keptTile(c)] }] });
  assert.deepEqual([...rects(layout, { width: 1000, height: 600 })], [
    [tileKey(a), { x: 0, y: 0, width: 500, height: 600 }],
    [tileKey(b), { x: 500, y: 0, width: 500, height: 240 }],
    [tileKey(c), { x: 500, y: 240, width: 500, height: 360 }],
  ], "in reading order");
  assert.deepEqual(tilesOf(layout).map((t) => t.key), [tileKey(a), tileKey(b), tileKey(c)]);
  // whole pixels, with no gap and no overlap, every one inside the area
  const thirds = area({ split: "row", sizes: [1 / 3, 1 / 3, 1 / 3], children: [keptTile(a), keptTile(b), keptTile(c)] });
  const placed = [...rects(thirds, { width: 1001, height: 599 }).values()];
  assert.ok(placed.every((r) => [r.x, r.y, r.width, r.height].every(Number.isInteger)), JSON.stringify(placed));
  assert.deepEqual(placed.map((r) => [r.x, r.x + r.width]), [[0, 334], [334, 667], [667, 1001]]);
  assert.ok(placed.every((r) => r.y === 0 && r.height === 599));
  // one maximized: it alone, over the whole area (the others aren't shown)
  assert.deepEqual([...rects({ ...layout, maximized: tileKey(c) }, { width: 1000, height: 600 })], [[tileKey(c), { x: 0, y: 0, width: 1000, height: 600 }]]);
  // none
  assert.equal(rects(area(null), { width: 1000, height: 600 }).size, 0);
  assert.deepEqual(tilesOf(area(null)), []);
});

test("a tile's page messages are told apart from the session's", () => {
  for (const m of [{ type: "tile", key: "|s-1", m: { type: "ready" } }, { type: "tileView", seen: ["|s-1"], focused: null },
                   { type: "tileView", seen: [], focused: "|s-1" }, { type: "tileClose", key: "|s-1" }])
    assert.equal(isTilePageMessage(m), true, JSON.stringify(m));
  for (const m of [null, "tile", { type: "tile", key: "|s-1" }, { type: "tile", key: 4, m: { type: "ready" } }, { type: "tile", key: "|s-1", m: null },
                   { type: "tileView", seen: "|s-1", focused: null }, { type: "tileView", seen: [4], focused: null }, { type: "tileView", seen: [] },
                   { type: "tileClose" }, { type: "ready" }, { type: "openPane", chat: chat("s-1"), tile: true }])
    assert.equal(isTilePageMessage(m), false, JSON.stringify(m));
});

// The page puts in its layout the chat a tile opened for (tileOpen says its key and title): as the state lists it, by
// its id (a running chat's row, else its recent or starred line), kept as a tile keeps it; one no list shows, by its id
test("a tile's chat, from its key: as the state lists it, by its id", () => {
  const state = demoState(NOW);
  const s = state.status!.groups[0].sessions[0];
  const r = state.status!.groups[0].recent![0];
  assert.deepEqual(tileChatOf(state, tileKey(chatRefOf(s)), "its title"), kept(chatRefOf(s)));
  assert.deepEqual(tileChatOf(state, `|${r.sessionId}`, "its title"), kept(recentRef(r)));
  assert.deepEqual(tileChatOf(state, "|gone", "Gone"), { key: "gone", sessionId: "gone", chatId: "gone", profileDir: "", name: "Gone" });
  assert.deepEqual(tileChatOf(null, "lab|c-1", "On lab"), { key: "c-1", sessionId: "c-1", chatId: "c-1", profileDir: "", name: "On lab", host: "lab" });
  assert.equal(tileChatOf(state, `lab|${s.chatId || s.sessionId}`, "x").host, "lab", "another machine's: not this one's row");
  // listed now, or not (the page asks for a tile again once its chat is: a session just begun has no lists yet)
  assert.deepEqual(tileRow(state, `|${r.sessionId}`), kept(recentRef(r)));
  assert.equal(tileRow(state, "|gone"), null);
  assert.equal(tileRow({ ...state, status: null }, tileKey(chatRefOf(s))), null);
});

// A tiled chat Claude moved to the background under a new id (its terminal closed: the status's "moved") is found
// under that one, as Talpy Chat's panes find theirs; its tile keeps its place, under its new key
test("a tile's chat Claude moved to a new id is found there, and its tile keeps its place", () => {
  const state = demoState(NOW);
  const g = state.status!.groups[0];
  const moved = { ...g.sessions[0], pid: null };
  const was = "old-id-before-it-moved";
  state.status = { ...state.status!, moved: { [was]: moved.chatId || moved.sessionId }, groups: [{ ...g, sessions: [moved, ...g.sessions.slice(1)] }, ...state.status!.groups.slice(1)] };
  assert.deepEqual(tileRow(state, `|${was}`), kept(chatRefOf(moved)));
  const [a, b] = [chat(was), chat("s-b")];
  const layout = area({ split: "row", sizes: [0.4, 0.6], children: [keptTile(a), keptTile(b)] }, { active: tileKey(a), maximized: tileKey(a) });
  const now = movedTile(layout, tileKey(a), chatRefOf(moved));
  assert.deepEqual(now.root, { split: "row", sizes: [0.4, 0.6], children: [keptTile(chatRefOf(moved)), keptTile(b)] }, "its place, its new key");
  assert.deepEqual([now.active, now.maximized], [tileKey(chatRefOf(moved)), tileKey(chatRefOf(moved))]);
  assert.ok(validArea(now));
  assert.equal(movedTile(layout, tileKey(b), b), layout, "the same key: as it is");
  // a tile of the new key there already: the old one's place goes to the others
  const both = area({ split: "row", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(chatRefOf(moved))] });
  assert.deepEqual(tilesOf(movedTile(both, tileKey(a), chatRefOf(moved))).map((t) => t.key), [tileKey(chatRefOf(moved))]);
});
