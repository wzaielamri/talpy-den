// The app's chat area (core/src/shared/area.ts): its three views in the order the toolbar's button and Ctrl+B go
// through them, a layout the app keeps only when it's a whole one, and a tile's key: its chat's host and id, never its
// name (spec: a chat is its session id).

import assert from "node:assert/strict";
import { test } from "node:test";
import { AREA_VIEWS, type AreaNode, type AreaState, EMPTY_AREA, nextView, tileKey, validArea, withView } from "../src/shared/area";
import type { ChatRef } from "../src/shared/types";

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
