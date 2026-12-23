// The app's chat area (core/src/shared/area.ts): its three views in the order the toolbar's button and Ctrl+B go
// through them, a layout the app keeps only when it's a whole one, and a tile's key: its chat's host and id, never its
// name (a chat is its session id).

import assert from "node:assert/strict";
import { test } from "node:test";
import { activate, AREA_FULL, AREA_VIEWS, addTile, areaMinWidth, fullTile, type AreaNode, type AreaState, closeTile, type DropEdge, dropChat, dropEdgeAt, EMPTY_AREA, evenSplits, expandTile, isExpanded, isTilePageMessage, maximize, movedTile, moveTile, nextView, rects, resizeSplit, rowOf, sashDragged, sashDraggedOn, sashes, sashRange, setCard, tileChatOf, tileKey, tileRow, tilesOf, validArea, withoutTiles, withView } from "../src/shared/area";
import { demoState } from "./support/claudeState";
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
  // another coding agent's: its profile before its id (a claude-acp chat has the id of the Claude chat it is); Claude's
  // whatever its account's profile, as it always was
  assert.equal(tileKey(chat("s-1", { profileDir: "acp:claude-acp" })), "|acp:claude-acp|s-1");
  assert.equal(tileKey(chat("s-1", { profileDir: "acp:claude-acp", host: "build-box" })), "build-box|acp:claude-acp|s-1");
  assert.equal(tileKey(chat("s-1", { profileDir: "" })), "|s-1");
  assert.equal(tileKey(chat("s-1", { profileDir: ".claude-work", host: "build-box" })), "build-box|s-1");
});

// ---------------------------------------------------------------- tiles

// What a tile keeps of its chat (validArea, ui.area): its row's key, ids, profile, name and host; never what changes as
// it runs (its process, state, folder…), which would rewrite the app's state with what's stale the moment it's kept
const kept = (ref: ChatRef): ChatRef => ({ key: ref.key, sessionId: ref.sessionId, ...(ref.chatId !== undefined ? { chatId: ref.chatId } : {}),
                                           profileDir: ref.profileDir, name: ref.name, ...(ref.host !== undefined ? { host: ref.host } : {}) });
const keptTile = (ref: ChatRef, card = false): AreaNode => ({ tile: { key: tileKey(ref), chat: kept(ref), card } });
// (shares as floating point has them; a split's shares at path)
function near(got: number[], want: number[]): void {
  assert.ok(got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) < 1e-9), `${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
}
function sizesAt(a: AreaState, path: number[]): number[] {
  return (path.reduce<AreaNode>((n, i) => (n as Extract<AreaNode, { split: string }>).children[i], a.root!) as Extract<AreaNode, { split: string }>).sizes;
}

// The app's default for a click (Open chats in: the chat area), as VS Code opens a file in the editor group
// you were in: in place of the chat of the tile you see whole or were in last, never beside it, so a click never runs
// out of room; a tile with text you haven't sent keeps its chat
test("fullTile: an empty area takes it whole; then it takes the place of the active tile's chat; one with a draft keeps it", () => {
  const size = { width: 1200, height: 800 };
  const [a, b, c, d] = [chat("s-a"), chat("s-b"), chat("s-c"), chat("s-d")];
  const one = fullTile(area(null, { maximized: null }), a, size);
  assert.deepEqual([one.area.root, one.area.active, one.refused], [keptTile(a), tileKey(a), undefined], "the whole area");
  // the one tile's chat replaced: still one tile, the whole area
  const two = fullTile(one.area, b, size);
  assert.deepEqual([two.area.root, two.area.active], [keptTile(b), tileKey(b)]);
  // side by side tiles (a | b): the active one's chat replaced, the layout kept
  const pair = area({ split: "row", sizes: [0.3, 0.7], children: [keptTile(a), keptTile(b)] }, { active: tileKey(a) });
  const swapped = fullTile(pair, c, size);
  assert.deepEqual(swapped.area.root, { split: "row", sizes: [0.3, 0.7], children: [keptTile(c), keptTile(b)] });
  assert.equal(swapped.area.active, tileKey(c));
  // none active: the last in reading order; a maximized one: that one, still maximized
  assert.deepEqual(tilesOf(fullTile({ ...pair, active: null }, c, size).area).map((x) => x.key), [tileKey(a), tileKey(c)]);
  const max = fullTile({ ...pair, maximized: tileKey(b), active: tileKey(a) }, c, size);
  assert.deepEqual([tilesOf(max.area).map((x) => x.key), max.area.maximized], [[tileKey(a), tileKey(c)], tileKey(c)]);
  // a chat already there: the area as it is
  assert.equal(fullTile(pair, chat("s-b", { name: "renamed" }), size).area, pair);
  // the active tile has text you haven't sent: it keeps its chat, the new one beside it (as addTile), or no room
  const even = area({ split: "row", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(b)] }, { active: tileKey(a) });
  const kept = fullTile(even, d, size, (key) => key === tileKey(a));
  assert.deepEqual(tilesOf(kept.area).map((x) => x.key), [tileKey(a), tileKey(d), tileKey(b)]);
  assert.equal(fullTile(pair, d, size, (key) => key === tileKey(a)).refused, AREA_FULL, "a, 360 wide, has no room for two");
  // many clicks, one after another: never out of room
  let many = one.area;
  for (let i = 0; i < 12; i++) many = fullTile(many, chat(`s-${i}`), { width: 500, height: 400 }).area;
  assert.deepEqual(tilesOf(many).map((x) => x.key), [tileKey(chat("s-11"))]);
  assert.ok(validArea(many));
});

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
  // the active one now (b) splits, beside it in its row: the row even (VS Code's splitSizing "auto"), it's shared
  // evenly again
  const three = addTile(two.area, c, size);
  assert.deepEqual(tilesOf(three.area).map((t) => t.key), [tileKey(a), tileKey(b), tileKey(c)]);
  near(sizesAt(three.area, []), [1 / 3, 1 / 3, 1 / 3]);
  // a tile in a column: a row of the two in its place
  const column = area({ split: "column", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(b)] }, { active: tileKey(a) });
  assert.deepEqual(addTile(column, c, size).area.root,
    { split: "column", sizes: [0.5, 0.5], children: [{ split: "row", sizes: [0.5, 0.5], children: [keptTile(a), keptTile(c)] }, keptTile(b)] });
  // none active: the last in reading order splits
  assert.deepEqual(tilesOf(addTile({ ...two.area, active: null }, c, size).area).map((t) => t.key), [tileKey(a), tileKey(b), tileKey(c)]);
  // a tile maximized: the area shown whole again, the new tile in it
  const max = addTile({ ...two.area, maximized: tileKey(a) }, c, size);
  assert.deepEqual([max.area.maximized, max.area.active], [null, tileKey(c)]);
  // a chat already there: the area as it is
  assert.equal(addTile(two.area, chat("s-a", { name: "renamed" }), size).area, two.area);
  // no room: two tiles of 250 in an area 500 wide (a tile is at least 280 × 160); the area as it was
  const narrow = addTile(one.area, b, { width: 500, height: 800 });
  assert.deepEqual([narrow.area, narrow.refused], [one.area, AREA_FULL]);
  // an even row shares its room: a fourth fits (300 each), a fifth doesn't (240); an uneven one halves the active tile
  const four = addTile(three.area, d, size);
  assert.equal(four.refused, undefined, "four of 300");
  assert.equal(addTile(four.area, chat("s-e"), size).refused, AREA_FULL, "five of 240");
  const uneven = { ...four.area, root: { ...(four.area.root as Extract<AreaNode, { split: string }>), sizes: [0.375, 0.375, 0.125, 0.125] } };
  assert.equal(addTile(uneven, chat("s-e"), size).refused, AREA_FULL, "the active eighth (150) can't be halved");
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
  // its share to the one before it (the row isn't even: VS Code's splitSizing "auto"); it was maximized and active:
  // neither now, the one before it active (none more recently active known)
  const less = closeTile(row, tileKey(b));
  assert.deepEqual(less.root, { split: "row", sizes: [0.75, 0.25], children: [keptTile(a), keptTile(c)] });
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

// ---------------------------------------------------------------- the tree of splits

// A chat dropped in the area, a tile moved, a sash dragged, a tile maximized or expanded: VS Code's editor grid where it
// does the same (its drop overlay's places, its splitview's sashes, Maximize Group, Expand Editor Group), the app's
// own rules beyond it (one chat per tile, a drop on a centre swaps, no tile under 280 × 160)

const SIZE = { width: 1200, height: 800 };
const [A, B, C, D] = [chat("s-a"), chat("s-b"), chat("s-c"), chat("s-d")];
const row = (sizes: number[], ...children: AreaNode[]): AreaNode => ({ split: "row", sizes, children });
const column = (sizes: number[], ...children: AreaNode[]): AreaNode => ({ split: "column", sizes, children });

test("dropChat on an edge splits that side, half and half", () => {
  const one = area(keptTile(A), { active: tileKey(A) });
  const on = (edge: DropEdge) => dropChat(one, B, { tile: tileKey(A), edge }, SIZE);
  assert.deepEqual(on("right").area.root, row([0.5, 0.5], keptTile(A), keptTile(B)));
  assert.deepEqual(on("left").area.root, row([0.5, 0.5], keptTile(B), keptTile(A)));
  assert.deepEqual(on("top").area.root, column([0.5, 0.5], keptTile(B), keptTile(A)));
  assert.deepEqual(on("bottom").area.root, column([0.5, 0.5], keptTile(A), keptTile(B)));
  for (const edge of ["left", "right", "top", "bottom"] as const) {
    const dropped = on(edge);
    assert.equal(dropped.refused, undefined, edge);
    assert.equal(dropped.area.active, tileKey(B), `${edge}: the dropped chat's tile is the active one`);
    assert.ok(validArea(dropped.area), edge);
  }
  // into an empty area: it fills it, full (a dropped chat starts full), kept as a tile keeps it (its id, not its state)
  const running = chat("s-a", { pid: 4242, state: "working", cwd: "/home/me/app" });
  const filled = dropChat(area(null), running, { empty: true }, SIZE);
  assert.deepEqual([filled.area.root, filled.area.active, filled.refused], [keptTile(A), tileKey(A), undefined]);
  assert.equal(dropChat(one, B, { empty: true }, SIZE).area, one, "an area with a tile in it isn't empty");
  assert.equal(dropChat(one, B, { tile: "|nowhere", edge: "left" }, SIZE).area, one, "no such tile: as it is");
  // a tile maximized: the area shown whole, the new one beside the tile in its place
  const two = area(row([0.5, 0.5], keptTile(A), keptTile(C)), { maximized: tileKey(A), active: tileKey(A) });
  const beside = dropChat(two, B, { tile: tileKey(A), edge: "bottom" }, SIZE);
  assert.deepEqual([beside.area.root, beside.area.maximized], [row([0.5, 0.5], column([0.5, 0.5], keptTile(A), keptTile(B)), keptTile(C)), null]);
});

test("beside a tile in a split of the same way, it joins that split", () => {
  const two = area(row([0.5, 0.5], keptTile(A), keptTile(B)));
  const thirds = [1 / 3, 1 / 3, 1 / 3];
  const keys = (a: AreaState) => tilesOf(a).map((t) => t.key);
  // the split even: shared evenly again (VS Code's splitSizing "auto")
  const left = dropChat(two, C, { tile: tileKey(B), edge: "left" }, SIZE).area;
  assert.deepEqual(keys(left), [tileKey(A), tileKey(C), tileKey(B)]);
  near(sizesAt(left, []), thirds);
  const right = dropChat(two, C, { tile: tileKey(A), edge: "right" }, SIZE).area;
  assert.deepEqual(keys(right), [tileKey(A), tileKey(C), tileKey(B)]);
  near(sizesAt(right, []), thirds);
  // not even: the tile dropped on halved
  assert.deepEqual(dropChat(area(row([0.6, 0.4], keptTile(A), keptTile(B))), C, { tile: tileKey(B), edge: "left" }, { width: 2000, height: 800 }).area.root,
    row([0.6, 0.2, 0.2], keptTile(A), keptTile(C), keptTile(B)));
  // across the split: a split of the two in the tile's place
  assert.deepEqual(dropChat(two, C, { tile: tileKey(B), edge: "top" }, SIZE).area.root, row([0.5, 0.5], keptTile(A), column([0.5, 0.5], keptTile(C), keptTile(B))));
  const stacked = area(column([0.5, 0.5], keptTile(A), keptTile(B)));
  const top = dropChat(stacked, C, { tile: tileKey(B), edge: "top" }, SIZE).area;
  assert.deepEqual(keys(top), [tileKey(A), tileKey(C), tileKey(B)]);
  near(sizesAt(top, []), thirds);
  assert.deepEqual(dropChat(stacked, C, { tile: tileKey(A), edge: "right" }, SIZE).area.root, column([0.5, 0.5], row([0.5, 0.5], keptTile(A), keptTile(C)), keptTile(B)));
  assert.ok(validArea(dropChat(stacked, C, { tile: tileKey(A), edge: "right" }, SIZE).area));
});

test("on the centre swaps the two chats, each keeping its card", () => {
  const two = area(row([0.4, 0.6], keptTile(A, true), keptTile(B)), { active: tileKey(A) });
  // a chat that's in the area dropped on another tile's centre: the two swap places, each its full or card with it
  const swapped = dropChat(two, chat("s-b", { name: "renamed" }), { tile: tileKey(A), edge: "center" }, SIZE);
  assert.deepEqual(swapped.area.root, row([0.4, 0.6], keptTile(B), keptTile(A, true)));
  assert.equal(swapped.area.active, tileKey(B));
  assert.deepEqual(moveTile(two, tileKey(A), { tile: tileKey(B), edge: "center" }, SIZE).area.root, row([0.4, 0.6], keptTile(B), keptTile(A, true)));
  // a chat from the dashboard: it takes the tile's place, full; the tile's chat leaves the area (one chat per tile)
  const replaced = dropChat(two, C, { tile: tileKey(A), edge: "center" }, SIZE);
  assert.deepEqual([replaced.area.root, replaced.area.active, replaced.refused], [row([0.4, 0.6], keptTile(C), keptTile(B)), tileKey(C), undefined]);
  assert.ok(validArea(replaced.area));
  // the maximized tile's place stays maximized, the new chat in it; no room needed (nothing's split)
  const max = { ...two, maximized: tileKey(A) };
  assert.equal(dropChat(max, C, { tile: tileKey(A), edge: "center" }, SIZE).area.maximized, tileKey(C));
  assert.equal(moveTile(max, tileKey(B), { tile: tileKey(A), edge: "center" }, SIZE).area.maximized, tileKey(B));
  assert.equal(dropChat(two, C, { tile: tileKey(A), edge: "center" }, { width: 300, height: 100 }).refused, undefined);
});

test("a chat already in the area moves there", () => {
  const three = area(row([0.5, 0.25, 0.25], keptTile(A), keptTile(B), keptTile(C)), { active: tileKey(B), maximized: null });
  const moved = dropChat(three, chat("s-a", { name: "another name", pid: 7 }), { tile: tileKey(C), edge: "bottom" }, SIZE);
  // out of its place (the row isn't even: its share to the one after it, as it was first), then under C: one tile per
  // chat, the one it had
  assert.deepEqual(moved.area.root, row([0.75, 0.25], keptTile(B), column([0.5, 0.5], keptTile(C), keptTile(A))));
  assert.deepEqual(tilesOf(moved.area).map((t) => t.key), [tileKey(B), tileKey(C), tileKey(A)]);
  assert.equal(moved.area.active, tileKey(A));
  assert.ok(validArea(moved.area));
  assert.deepEqual(moved, moveTile(three, tileKey(A), { tile: tileKey(C), edge: "bottom" }, SIZE));
  // onto itself, or into an area with tiles in it: nothing (VS Code shows no overlay for a group over itself)
  for (const edge of ["left", "center", "bottom"] as const) assert.equal(moveTile(three, tileKey(A), { tile: tileKey(A), edge }, SIZE).area, three, edge);
  assert.equal(moveTile(three, tileKey(A), { empty: true }, SIZE).area, three);
  assert.equal(moveTile(three, "|nowhere", { tile: tileKey(A), edge: "left" }, SIZE).area, three);
});

test("a split under 280 × 160 is refused with AREA_FULL, and the area is as it was", () => {
  const one = area(keptTile(A));
  for (const edge of ["left", "right"] as const) {
    const refused = dropChat(one, B, { tile: tileKey(A), edge }, { width: 559, height: 800 });
    assert.equal(refused.refused, AREA_FULL, edge);
    assert.equal(refused.area, one, `${edge}: the area as it was`);
    assert.equal(dropChat(one, B, { tile: tileKey(A), edge }, { width: 560, height: 800 }).refused, undefined, `${edge}: two of 280`);
    assert.equal(dropChat(one, B, { tile: tileKey(A), edge }, { width: 1200, height: 159 }).refused, AREA_FULL, `${edge}: under 160 high`);
  }
  for (const edge of ["top", "bottom"] as const) {
    assert.equal(dropChat(one, B, { tile: tileKey(A), edge }, { width: 1200, height: 319 }).refused, AREA_FULL, edge);
    assert.equal(dropChat(one, B, { tile: tileKey(A), edge }, { width: 1200, height: 320 }).refused, undefined, `${edge}: two of 160`);
    assert.equal(dropChat(one, B, { tile: tileKey(A), edge }, { width: 279, height: 800 }).refused, AREA_FULL, `${edge}: under 280 wide`);
  }
  // a tile moved: its target's place once it's out (wider then, or not enough)
  const stacked = area(column([0.5, 0.5], keptTile(A), keptTile(B)));
  const moved = moveTile(stacked, tileKey(A), { tile: tileKey(B), edge: "right" }, { width: 500, height: 800 });
  assert.deepEqual([moved.area, moved.refused], [stacked, AREA_FULL]);
  assert.equal(moveTile(stacked, tileKey(A), { tile: tileKey(B), edge: "top" }, { width: 500, height: 400 }).refused, undefined, "B is 400 high once A's out");
  // the whole layout counts, not the tile alone: a third of 1000 can't be halved
  const thirds = area(row([1 / 3, 1 / 3, 1 / 3], keptTile(A), keptTile(B), keptTile(C)));
  assert.equal(dropChat(thirds, D, { tile: tileKey(B), edge: "left" }, { width: 1000, height: 800 }).refused, AREA_FULL);
});

test("moveTile folds a split left with one child", () => {
  const nested = area(row([0.5, 0.5], keptTile(A), column([0.4, 0.6], keptTile(B), keptTile(C))));
  // B out: its column left with C alone, C in its place; then B on A's left, beside it in the row
  const moved = moveTile(nested, tileKey(B), { tile: tileKey(A), edge: "left" }, SIZE);
  assert.deepEqual(tilesOf(moved.area).map((t) => t.key), [tileKey(B), tileKey(A), tileKey(C)]);
  near(sizesAt(moved.area, []), [1 / 3, 1 / 3, 1 / 3]); // (A and C even once B's out: the row shared evenly again)
  assert.ok(validArea(moved.area));
  // deeper: a column left with a row, which joins the row it's in, its shares within its share
  const deep = area(row([0.5, 0.5], keptTile(A), column([0.5, 0.5], keptTile(B), row([0.5, 0.5], keptTile(C), keptTile(D)))));
  const down = moveTile(deep, tileKey(B), { tile: tileKey(A), edge: "bottom" }, SIZE);
  assert.deepEqual(down.area.root, row([0.5, 0.25, 0.25], column([0.5, 0.5], keptTile(A), keptTile(B)), keptTile(C), keptTile(D)));
  assert.ok(validArea(down.area));
  // tiles taken out together (a restart's chats that are gone) fold the same way
  assert.deepEqual(withoutTiles(deep, new Set([tileKey(B), "|nowhere"])).root, row([0.5, 0.25, 0.25], keptTile(A), keptTile(C), keptTile(D)));
  assert.deepEqual(withoutTiles(deep, new Set([tileKey(A), tileKey(B), tileKey(C), tileKey(D)])).root, null);
  assert.equal(withoutTiles(deep, new Set()), deep);
});

// VS Code 1.147 adds and removes editor groups with workbench.editor.splitSizing "auto", its default (EditorPart's
// getSplitSizingStyle, SplitView's areViewsDistributed, Grid's removeView): a split whose children are within 2 px of
// each other is shared evenly again; else an added tile halves the one it's put beside, and a closed one's room goes
// to the one before it (the next when it was first). A tile added beside an expanded one is expanded in its turn
// (addGroup's arrangeGroups(EXPAND))
test("split sizing as VS Code's auto: an even split stays even; else the target halved, or the room to the one before", () => {
  const two = area(row([0.5, 0.5], keptTile(A), keptTile(B)), { active: tileKey(B) });
  const thirds = [1 / 3, 1 / 3, 1 / 3];
  near(sizesAt(addTile(two, C, SIZE).area, []), thirds);
  // within 2 px is even (601 and 599 of 1200); 6 px apart isn't: the target halved
  near(sizesAt(addTile(area(row([601 / 1200, 599 / 1200], keptTile(A), keptTile(B)), { active: tileKey(B) }), C, SIZE).area, []), thirds);
  near(sizesAt(addTile(area(row([603 / 1200, 597 / 1200], keptTile(A), keptTile(B)), { active: tileKey(B) }), C, SIZE).area, []),
    [603 / 1200, 597 / 2400, 597 / 2400]);
  // closed from an even split: the rest even again
  const even = area(row(thirds, keptTile(A), keptTile(B), keptTile(C)));
  near(sizesAt(closeTile(even, tileKey(B), SIZE), []), [0.5, 0.5]);
  near(sizesAt(closeTile(even, tileKey(B)), []), [0.5, 0.5]); // (no size: its shares, as evenSplits leaves them)
  // from one that isn't: the room to the one before it, the first one's to the one after it
  const uneven = area(row([0.5, 0.25, 0.25], keptTile(A), keptTile(B), keptTile(C)));
  near(sizesAt(closeTile(uneven, tileKey(C), SIZE), []), [0.5, 0.5]);
  near(sizesAt(closeTile(uneven, tileKey(B), SIZE), []), [0.75, 0.25]);
  near(sizesAt(closeTile(uneven, tileKey(A), SIZE), []), [0.75, 0.25]);
  assert.deepEqual(tilesOf(closeTile(uneven, tileKey(A), SIZE)).map((t) => t.key), [tileKey(B), tileKey(C)]);
  // two even tiles, a third dropped on the right one's edge (thirds), the middle closed (halves)
  const dropped = dropChat(two, C, { tile: tileKey(B), edge: "right" }, SIZE).area;
  near(sizesAt(dropped, []), thirds);
  near(sizesAt(closeTile(dropped, tileKey(B), SIZE), []), [0.5, 0.5]);
  // a tile added beside an expanded one: expanded in its turn
  const expanded = expandTile(two, tileKey(B), SIZE);
  const added = addTile(expanded, C, SIZE).area;
  assert.equal(isExpanded(added, tileKey(C), SIZE), true);
  near(sizesAt(added, []), [280 / 1200, 280 / 1200, 640 / 1200]);
  assert.equal(isExpanded(dropChat(expanded, C, { tile: tileKey(B), edge: "bottom" }, SIZE).area, tileKey(C), SIZE), true);
  // withoutTiles goes the same way, one after another
  near(sizesAt(withoutTiles(area(row([0.25, 0.25, 0.25, 0.25], keptTile(A), keptTile(B), keptTile(C), keptTile(D))), new Set([tileKey(B)]), SIZE), []), thirds);
});

// A tile moved along its own split (onto a neighbour's edge the way the split runs) keeps its share and the others
// theirs, as VS Code's Grid.moveView moves a view within its branch (gridview.moveView: the view out and back at its
// size); elsewhere it goes out and in as a tile closed and added
test("a tile moved within its own split takes its share with it", () => {
  const three = area(row([0.5, 0.25, 0.25], keptTile(A), keptTile(B), keptTile(C)), { active: tileKey(B) });
  const end = moveTile(three, tileKey(A), { tile: tileKey(C), edge: "right" }, SIZE).area;
  assert.deepEqual(end.root, row([0.25, 0.25, 0.5], keptTile(B), keptTile(C), keptTile(A)));
  assert.deepEqual([end.active, end.maximized], [tileKey(A), null]);
  const between = moveTile(three, tileKey(A), { tile: tileKey(C), edge: "left" }, SIZE).area;
  assert.deepEqual(between.root, row([0.25, 0.5, 0.25], keptTile(B), keptTile(A), keptTile(C)));
  assert.deepEqual(moveTile(three, tileKey(C), { tile: tileKey(A), edge: "left" }, SIZE).area.root, row([0.25, 0.5, 0.25], keptTile(C), keptTile(A), keptTile(B)));
  // where it is already (on its right neighbour's left edge): nothing
  assert.equal(moveTile(three, tileKey(A), { tile: tileKey(B), edge: "left" }, SIZE).area, three);
  // no room needed: nothing's split
  assert.equal(moveTile(three, tileKey(A), { tile: tileKey(C), edge: "right" }, { width: 600, height: 200 }).refused, undefined);
});

// The active tile closed: the one most recently active before it takes its place (VS Code's doRemoveEmptyGroup:
// getGroups(MOST_RECENTLY_ACTIVE)[1]); the page keeps that order (area/tiles.ts). None known: the one before it
test("closing the active tile activates the one most recently active before it", () => {
  const three = area(row([1 / 3, 1 / 3, 1 / 3], keptTile(A), keptTile(B), keptTile(C)), { active: tileKey(B) });
  // you worked in C, then clicked into B: Ctrl+W there goes back to C
  const recent = [tileKey(B), tileKey(C), tileKey(A)];
  assert.equal(closeTile(three, tileKey(B), SIZE, recent).active, tileKey(C));
  assert.equal(withoutTiles(three, new Set([tileKey(B)]), SIZE, recent).active, tileKey(C));
  // one gone meanwhile in the list: the next there
  assert.equal(closeTile(three, tileKey(B), SIZE, [tileKey(B), "|gone", tileKey(A)]).active, tileKey(A));
  // none known: the one before it in reading order (none before: the next)
  assert.equal(closeTile(three, tileKey(B), SIZE).active, tileKey(A));
  assert.equal(closeTile({ ...three, active: tileKey(A) }, tileKey(A), SIZE).active, tileKey(B));
  // another closed: the active one stays
  assert.equal(closeTile(three, tileKey(A), SIZE, recent).active, tileKey(B));
});

test("resizeSplit stops at the minimum", () => {
  const two = area(row([0.5, 0.5], keptTile(A), keptTile(B)));
  const size = { width: 1000, height: 600 };
  near(sizesAt(resizeSplit(two, [], [0.6, 0.4], size), []), [0.6, 0.4]);
  near(sizesAt(resizeSplit(two, [], [0.9, 0.1], size), []), [0.72, 0.28]);
  near(sizesAt(resizeSplit(two, [], [0.05, 0.95], size), []), [0.28, 0.72]);
  assert.equal(resizeSplit(two, [], [0.5, 0.5], size), two, "the same shares: as it is");
  assert.equal(resizeSplit(two, [], [0.9, 0.1], { width: 500, height: 600 }), two, "too small for both at their minimum: as it is");
  assert.equal(resizeSplit(two, [0], [0.9, 0.1], size), two, "a tile isn't a split");
  // three: the one under its minimum held there, the others sharing the rest as asked
  const three = area(row([1 / 3, 1 / 3, 1 / 3], keptTile(A), keptTile(B), keptTile(C)));
  near(sizesAt(resizeSplit(three, [], [0.1, 0.45, 0.45], size), []), [0.28, 0.36, 0.36]);
  // a split's minimum is its tiles' (a column of two: 280 wide, 320 high)
  const nested = area(column([0.5, 0.5], keptTile(A), row([0.5, 0.5], keptTile(B), keptTile(C))));
  near(sizesAt(resizeSplit(nested, [], [0.9, 0.1], size), []), [440 / 600, 160 / 600]);
  near(sizesAt(resizeSplit(nested, [1], [0.1, 0.9], size), [1]), [0.28, 0.72]);
  assert.ok(validArea(resizeSplit(nested, [1], [0.1, 0.9], size)));
  // a sash dragged as VS Code's splitview drags one: the nearest give first, held at what they can give
  const [between] = sashes(two, size);
  assert.deepEqual(sashRange(two, between, size), { min: -220, max: 220 }, "each side down to 280");
  near(sizesAt(sashDragged(two, between, 300, size), []), [0.72, 0.28]);
  near(sizesAt(sashDragged(two, between, -100, size), []), [0.4, 0.6]);
  near(sizesAt(sashDragged(two, between, -400, size), []), [0.28, 0.72]);
  const wide = { width: 1200, height: 600 };
  const [first] = sashes(three, wide);
  assert.deepEqual(sashRange(three, first, wide), { min: -120, max: 240 }, "the nearest, then the next");
  near(sizesAt(sashDragged(three, first, 250, wide), []), [640 / 1200, 280 / 1200, 280 / 1200]);
  near(sizesAt(sashDragged(three, first, 50, wide), []), [450 / 1200, 350 / 1200, 400 / 1200]);
  assert.equal(sashDragged(three, first, 0, wide), three);
});

test("maximize keeps the tile in the area; closing it unmaximizes", () => {
  const two = area(row([0.5, 0.5], keptTile(A), keptTile(B)), { active: tileKey(B) });
  const max = maximize(two, tileKey(A));
  assert.deepEqual([max.maximized, max.active], [tileKey(A), tileKey(A)]);
  assert.deepEqual(max.root, two.root, "the others stay in the layout");
  assert.deepEqual([...rects(max, SIZE)], [[tileKey(A), { x: 0, y: 0, width: 1200, height: 800 }]], "unseen");
  assert.ok(validArea(max), "kept with the layout");
  assert.deepEqual(sashes(max, SIZE), [], "no sash while one's maximized");
  assert.equal(maximize(max, tileKey(A)), max);
  assert.equal(maximize(max, null).maximized, null, "Unmaximize");
  assert.equal(maximize(two, null), two);
  assert.equal(maximize(area(keptTile(A)), tileKey(A)).maximized, null, "a lone tile: the whole area already (VS Code: two groups at least)");
  assert.equal(maximize(two, "|nowhere"), two);
  // closing it: none maximized, the other the whole area
  const closed = closeTile(max, tileKey(A));
  assert.deepEqual([closed.maximized, closed.root], [null, keptTile(B)]);
  // a drop on an edge, or a tile added, shows the area whole again
  assert.equal(dropChat(max, C, { tile: tileKey(A), edge: "right" }, SIZE).area.maximized, null);
  assert.equal(moveTile(max, tileKey(B), { tile: tileKey(A), edge: "left" }, SIZE).area.maximized, null);
});

test("expandTile leaves its neighbours at their minimum; evenSplits shares every split evenly again", () => {
  const size = { width: 1000, height: 600 };
  const layout = area(row([0.5, 0.5], keptTile(A), column([0.5, 0.5], keptTile(B), keptTile(C))), { maximized: tileKey(C) });
  const expanded = expandTile(layout, tileKey(B), size);
  near(sizesAt(expanded, []), [0.28, 0.72]);
  near(sizesAt(expanded, [1]), [440 / 600, 160 / 600]);
  assert.deepEqual([expanded.maximized, expanded.active], [null, tileKey(B)], "the area shown whole, the tile the active one");
  assert.ok(validArea(expanded));
  const at = rects(expanded, size);
  assert.deepEqual([at.get(tileKey(A))!.width, at.get(tileKey(C))!.height], [280, 160], "its neighbours at their minimum");
  assert.equal(isExpanded(expanded, tileKey(B), size), true);
  assert.equal(isExpanded(expanded, tileKey(A), size), false);
  assert.equal(isExpanded(expanded, tileKey(C), size), false);
  assert.equal(isExpanded(layout, tileKey(B), size), false, "maximized: not expanded");
  // evenSplits: every split even again, as VS Code's arrangeGroups(EVEN) (distributeViewSizes from the root)
  const even = evenSplits(expanded, tileKey(B), size);
  near(sizesAt(even, []), [0.5, 0.5]);
  near(sizesAt(even, [1]), [0.5, 0.5]);
  assert.equal(isExpanded(even, tileKey(B), size), false);
  assert.equal(evenSplits(even, tileKey(B), size), even, "even already: as it is");
  assert.equal(evenSplits(even, "|nowhere", size), even);
  // the whole grid, not only the tile's path: a split beside it is evened too; a maximized tile shown whole again
  const beside = area(row([0.3, 0.7], column([0.2, 0.8], keptTile(A), keptTile(B)), keptTile(C)), { maximized: tileKey(A) });
  const evened = evenSplits(beside, tileKey(C), size);
  near(sizesAt(evened, []), [0.5, 0.5]);
  near(sizesAt(evened, [0]), [0.5, 0.5]);
  assert.equal(evened.maximized, null);
  // each share held to its child's minimum, top-down (a column holding a row is 560 wide at least): the others the rest
  const nested = area(row([0.5, 0.5], keptTile(A), column([0.3, 0.7], row([0.2, 0.8], keptTile(B), keptTile(C)), keptTile(D))));
  const held = evenSplits(nested, tileKey(A), { width: 900, height: 600 });
  near(sizesAt(held, []), [340 / 900, 560 / 900]);
  near(sizesAt(held, [1]), [0.5, 0.5]);
  near(sizesAt(held, [1, 0]), [0.5, 0.5]);
  assert.ok(validArea(held));
  near(sizesAt(evenSplits(nested, tileKey(A)), []), [0.5, 0.5]); // (no size: equal shares)
  // a lone tile is as large as it can be already
  const one = area(keptTile(A));
  assert.equal(isExpanded(one, tileKey(A), size), true);
  assert.deepEqual(expandTile(one, tileKey(A), size).root, one.root);
  // an area too small for its tiles at their minimum: nothing to give, its shares as they were
  near(sizesAt(expandTile(layout, tileKey(B), { width: 500, height: 300 }), []), [0.5, 0.5]);
  assert.equal(expandTile(layout, "|nowhere", size), layout);
});

// The keyboard gone into a tile makes it the active one, restored as VS Code restores a group it activates
// (doSetGroupActive's doRestoreGroup): another maximized, the area shown whole; one at its minimum, expanded
test("activate: the active tile, another maximized shown whole, one at its minimum expanded", () => {
  const size = { width: 1000, height: 600 };
  const two = area(column([0.5, 0.5], keptTile(A), keptTile(B)), { active: tileKey(A) });
  assert.equal(activate(two, tileKey(A), size), two, "the active one already");
  assert.equal(activate(two, "|nowhere", size), two);
  const b = activate(two, tileKey(B), size);
  assert.deepEqual([b.active, b.root], [tileKey(B), two.root], "not at its minimum: only the active one");
  // at its minimum (another expanded): expanded in turn
  const squeezed = expandTile(two, tileKey(A), size);
  const restored = activate(squeezed, tileKey(B), size);
  near(sizesAt(restored, []), [160 / 600, 440 / 600]);
  assert.equal(restored.active, tileKey(B));
  // another maximized: the area whole again
  const max = maximize(two, tileKey(A));
  assert.deepEqual([activate(max, tileKey(B), size).maximized, activate(max, tileKey(B), size).active], [null, tileKey(B)]);
  // the maximized one itself: as it is, but active
  assert.equal(activate({ ...max, active: tileKey(B) }, tileKey(A), size).maximized, tileKey(A));
  // a window too small for its tiles at their minimum (each under 280): nothing to give, the shares as you left them
  // (VS Code's expandView resizes nothing when every view is at its minimum)
  const tight = area(row([0.5, 0.25, 0.25], keptTile(A), keptTile(B), keptTile(C)), { active: tileKey(A) });
  const clicked = activate(tight, tileKey(B), { width: 700, height: 600 });
  assert.equal(clicked.active, tileKey(B));
  assert.deepEqual(clicked.root, tight.root, "the row as it was");
  // within it, a split that has room still gives it (a column 500 high in a row too narrow)
  const mixed = area(row([0.5, 0.5], keptTile(A), column([0.8, 0.2], keptTile(B), keptTile(C))), { active: tileKey(B) });
  const into = activate(mixed, tileKey(C), { width: 500, height: 500 });
  near(sizesAt(into, []), [0.5, 0.5]);
  near(sizesAt(into, [1]), [160 / 500, 340 / 500]);
});

test("areaMinWidth: the tree's least width, the dashboard's sash stops there", () => {
  assert.equal(areaMinWidth(area(null)), 280, "an empty area: a tile's");
  assert.equal(areaMinWidth(area(keptTile(A))), 280);
  assert.equal(areaMinWidth(area(row([1 / 3, 1 / 3, 1 / 3], keptTile(A), keptTile(B), keptTile(C)))), 840, "three side by side");
  assert.equal(areaMinWidth(area(column([0.5, 0.5], keptTile(A), row([0.5, 0.5], keptTile(B), keptTile(C))))), 560, "a column: its widest");
  // one maximized: its own (VS Code's maximizeView hides the others, their minimum 0)
  assert.equal(areaMinWidth(area(row([1 / 3, 1 / 3, 1 / 3], keptTile(A), keptTile(B), keptTile(C)), { maximized: tileKey(B) })), 280);
});

// A sash dragged while the layout changes elsewhere (a tile opened, a gone one dropped): the change kept, the drag on
// the sash's split as it began
test("sashDraggedOn keeps a change that came while the sash was dragged", () => {
  const size = { width: 1200, height: 600 };
  const start = area(row([0.5, 0.5], keptTile(A), column([0.5, 0.5], keptTile(B), keptTile(C))));
  const [rootSash] = sashes(start, size);
  // meanwhile, D split C (a tile opened)
  const now = dropChat(start, D, { tile: tileKey(C), edge: "right" }, size).area;
  assert.deepEqual(tilesOf(now).map((t) => t.key), [tileKey(A), tileKey(B), tileKey(C), tileKey(D)]);
  const dragged = sashDraggedOn(now, start, rootSash, -100, size);
  near(sizesAt(dragged, []), [500 / 1200, 700 / 1200]);
  assert.deepEqual(tilesOf(dragged).map((t) => t.key), [tileKey(A), tileKey(B), tileKey(C), tileKey(D)], "D kept");
  // frame after frame, from the start: the same place for the same delta; held to the new minimums (C and D side by
  // side: 560)
  assert.deepEqual(sashDraggedOn(dragged, start, rootSash, -100, size).root, dragged.root);
  near(sizesAt(sashDraggedOn(dragged, start, rootSash, 200, size), []), [640 / 1200, 560 / 1200]);
  // its split gone meanwhile (A closed: the root's another split): the area as it is now
  const gone = closeTile(now, tileKey(A));
  assert.equal(sashDraggedOn(gone, start, rootSash, -100, size), gone);
});

test("dropEdgeAt: the thresholds read from VS Code", () => {
  // a tile's view at 100, 50, 600 × 400; a chat from the dashboard (VS Code: an editor): the edges are 10% of each side
  const r = { x: 100, y: 50, width: 600, height: 400 };
  const at = (x: number, y: number, tile = false) => dropEdgeAt(r, r.x + x, r.y + y, tile);
  assert.equal(at(300, 200), "center");
  assert.deepEqual([at(61, 200), at(60, 200), at(59, 200)], ["center", "left", "left"], "10% of 600: 60");
  assert.deepEqual([at(539, 200), at(540, 200)], ["center", "right"]);
  assert.deepEqual([at(300, 41), at(300, 40), at(300, 359), at(300, 360)], ["center", "top", "center", "bottom"], "10% of 400: 40");
  // outside the centre, by thirds of its width: its left and right thirds the sides, between them its top or bottom half
  assert.deepEqual([at(150, 20), at(199, 20), at(201, 20), at(399, 380), at(401, 380), at(450, 20)], ["left", "left", "top", "bottom", "right", "right"]);
  // a tile dragged by its frame (VS Code: a group): 30% of its width, 10% of its height
  assert.deepEqual([at(179, 200, true), at(181, 200, true), at(419, 200, true), at(421, 200, true)], ["left", "center", "center", "right"]);
  assert.deepEqual([at(300, 39, true), at(300, 41, true)], ["top", "center"]);
});

test("sashes: one between each two neighbours", () => {
  const size = { width: 1000, height: 600 };
  const layout = area(row([0.5, 0.5], keptTile(A), column([0.4, 0.6], keptTile(B), keptTile(C))));
  assert.deepEqual(sashes(layout, size), [
    { id: "/1", path: [], at: 1, along: "row", rect: { x: 498, y: 0, width: 4, height: 600 }, ends: { start: null, end: null } },
    { id: "1/1", path: [1], at: 1, along: "column", rect: { x: 500, y: 238, width: 500, height: 4 }, ends: { start: "/1", end: null } },
  ], "VS Code's 4 px across each boundary, centred on it; the column's starts on the row's (its orthogonal sash)");
  // VS Code's orthogonal sashes: a split's sashes start and end on its parent's either side of it, or on the area's
  // edge's (the dashboard's sash at its left, beside it: VS Code's side bar's, the editor grid's boundary sash)
  const deep = area(column([0.5, 0.5], row([1 / 3, 1 / 3, 1 / 3], keptTile(A), column([0.5, 0.5], keptTile(B), keptTile(C)), keptTile(D)), keptTile(chat("s-e"))));
  assert.deepEqual(sashes(deep, size, "dash").map((s) => [s.id, s.ends.start, s.ends.end]), [
    ["/1", "dash", null], // (the root column's: from the area's left edge to its right)
    ["0/1", null, "/1"], ["0/2", null, "/1"], // (the row's: from the area's top to the column's sash)
    ["0.1/1", "0/1", "0/2"], // (the inner column's: between the row's two)
  ]);
  assert.deepEqual(sashes(layout, size, "dash").map((s) => [s.id, s.ends.start, s.ends.end]), [["/1", null, null], ["1/1", "/1", null]], "a row's own sashes run top to bottom");
  const three = area(row([1 / 3, 1 / 3, 1 / 3], keptTile(A), keptTile(B), keptTile(C)));
  assert.deepEqual(sashes(three, { width: 1001, height: 599 }).map((s) => [s.at, s.rect.x + 2]), [[1, 334], [2, 667]]);
  assert.deepEqual(sashes(area(keptTile(A)), size), []);
  assert.deepEqual(sashes(area(null), size), []);
  assert.deepEqual(sashes({ ...layout, maximized: tileKey(B) }, size), []);
});

// ---------------------------------------------------------------- the frame and the card

// A tile is the whole Talpy Chat or its card: the frame's Show as a Card / Show in Full changes that
// one tile's form and nothing else of the layout (its place, its share, the active and maximized ones), kept with it.
// A chat dropped or added starts full
test("setCard keeps the tile's place; a dropped chat starts full", () => {
  const two = area(row([0.4, 0.6], keptTile(A), column([0.5, 0.5], keptTile(B), keptTile(C))), { active: tileKey(B), maximized: tileKey(C) });
  const carded = setCard(two, tileKey(B), true);
  assert.deepEqual(carded.root, row([0.4, 0.6], keptTile(A), column([0.5, 0.5], keptTile(B, true), keptTile(C))), "that tile alone, in its place");
  assert.deepEqual([carded.active, carded.maximized, carded.view, carded.dashWidth], [two.active, two.maximized, two.view, two.dashWidth]);
  assert.deepEqual(rects(carded, SIZE), rects(two, SIZE), "every place as it was");
  assert.ok(validArea(carded), "kept as a whole layout");
  assert.equal(setCard(carded, tileKey(B), true), carded, "a card already: the area as it is");
  assert.equal(setCard(two, tileKey(D), true), two, "a tile not there: the area as it is");
  assert.deepEqual(setCard(carded, tileKey(B), false).root, two.root, "full again");
  // the tile's choice goes with it when it moves (a swap, a split elsewhere) and when Claude moves its chat
  const moved = moveTile(carded, tileKey(B), { tile: tileKey(A), edge: "left" }, SIZE).area;
  assert.equal(tilesOf(moved).find((t) => t.key === tileKey(B))?.card, true, "moved, still a card");
  assert.equal(tilesOf(movedTile(carded, tileKey(B), chat("s-b2"))).find((t) => t.key === tileKey(chat("s-b2")))?.card, true, "its chat moved: still a card");
  // a chat dropped in, or added by its menu: full
  assert.equal(tilesOf(dropChat(area(null), D, { empty: true }, SIZE).area)[0].card, false);
  assert.equal(tilesOf(dropChat(carded, D, { tile: tileKey(A), edge: "right" }, { width: 2400, height: 1600 }).area).find((t) => t.key === tileKey(D))?.card, false);
  assert.equal(tilesOf(dropChat(carded, D, { tile: tileKey(B), edge: "center" }, SIZE).area).find((t) => t.key === tileKey(D))?.card, false, "in a card's place: full");
  assert.equal(tilesOf(addTile(carded, D, SIZE).area).find((t) => t.key === tileKey(D))?.card, false);
});

// A card's row is the dashboard's own for its chat (SessionRow, else RecentLine), found by the tile's key, its chat's
// host and id, never its name, in the state the page has now (newestState, in every view), with the account it's
// under (its group) and its machine: its running chat's row, else its recent or starred line, else none
test("rowOf finds the chat's row, else its recent line, else none", () => {
  const state = demoState(NOW);
  const g = state.status!.groups[0];
  const s = g.sessions[1];
  const r = g.recent![0];
  const found = rowOf(state, tileKey(chatRefOf(s)));
  assert.ok(found && "session" in found);
  assert.equal(found.session, s, "its row");
  assert.equal(found.group, g, "under its account");
  assert.equal(found.host, undefined, "this computer's");
  const line = rowOf(state, `|${r.sessionId}`);
  assert.ok(line && "recent" in line);
  assert.deepEqual([line.recent, line.group, line.host], [r, g, undefined], "its recent line");
  // a starred chat, no longer under Recent chats: its line under ★ Starred chats
  const old = { ...r, sessionId: "starred-one", key: "k-starred-one", name: "an old one", starred: true };
  const starred = { ...state, status: { ...state.status!, groups: [{ ...g, starred: [old] }, ...state.status!.groups.slice(1)] } };
  const star = rowOf(starred, "|starred-one");
  assert.ok(star && "recent" in star);
  assert.equal(star.recent, old);
  // an SSH host's chat: that host's row, with its name; the same id on another machine is another chat
  const h = state.hosts.find((x) => x.result?.groups[0]?.sessions.length)!;
  const hs = h.result!.groups[0].sessions[0];
  const remote = rowOf(state, `${h.name}|${hs.chatId || hs.sessionId}`);
  assert.ok(remote && "session" in remote);
  assert.deepEqual([remote.session, remote.group, remote.host], [hs, h.result!.groups[0], h.name]);
  assert.equal(rowOf(state, `|${hs.chatId || hs.sessionId}`), null, "not this computer's");
  assert.equal(rowOf(state, `elsewhere|${hs.chatId || hs.sessionId}`), null, "a machine the state doesn't show");
  // by its id, never its name: a chat named as another isn't that one
  assert.equal(rowOf(state, `|${s.name}`), null);
  assert.equal(rowOf(state, "|gone"), null, "none: no list shows it");
  assert.equal(rowOf({ ...state, status: null }, tileKey(chatRefOf(s))), null, "no lists yet");
});

// A claude-acp chat has the id of the Claude chat it is: a tile of either finds its own row by its key, which says whose
// it is (tileKey), and a tile opened by its key alone (tileOpen) is its own chat's
test("a tile's row, of its own agent: a claude-acp chat and its Claude chat of one id each find their own, by the tile's key", () => {
  const demo = demoState(NOW);
  const groups = demo.status!.groups;
  const claude = groups[0].sessions[0];
  const id = claude.chatId || claude.sessionId;
  const agent = { ...claude, key: `acp||acp:claude-acp|${id}`, profileDir: "acp:claude-acp", entrypoint: "acp", name: "Its agent's" };
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...groups[0], id: "acp:claude-acp", sessions: [agent], recent: [], starred: [] }, ...groups] } };
  const claudeKey = tileKey(chatRefOf(claude)), agentKey = tileKey(chatRefOf(agent));
  assert.equal(claudeKey, `|${id}`, "Claude's as it always was");
  assert.equal(agentKey, `|acp:claude-acp|${id}`);
  assert.deepEqual(tileRow(state, claudeKey), kept(chatRefOf(claude)));
  assert.deepEqual(tileRow(state, agentKey), kept(chatRefOf(agent)));
  assert.equal(tileRow(state, `|acp:gemini|${id}`), null);
  assert.deepEqual(tileChatOf(state, claudeKey, "x"), kept(chatRefOf(claude)));
  assert.deepEqual(tileChatOf(state, agentKey, "x"), kept(chatRefOf(agent)));
  // (no list shows it: of its own agent all the same)
  assert.deepEqual(tileChatOf(null, `lab|acp:claude-acp|${id}`, "On lab"),
                   { key: id, sessionId: id, chatId: id, profileDir: "acp:claude-acp", name: "On lab", host: "lab" });
  const row = (key: string) => { const r = rowOf(state, key); return r && "session" in r ? r.session : null; };
  assert.equal(row(claudeKey), claude);
  assert.equal(row(agentKey), agent);
});
