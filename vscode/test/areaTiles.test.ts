// The chat area's tiles on the dashboard's page (webview/area/tiles.ts), under node: the area's active tile (the one
// Add to the chat area splits, Task 19c) follows the keyboard, and keeps what an add, a reveal, a drop or a move made
// it till the keyboard really goes to another tile (Task 20's carried item: the page used to write the tile the focus
// was still in back over the one it had just made active). Over a made-up page: which tile each view is in, and which
// view has the keyboard (chat/scope.ts activeView), set by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AreaState, EMPTY_AREA, type TilePageMessage, tileKey, tilesOf } from "../../core/src/shared/area";
import type { ChatPage } from "../../core/src/shared/pane";
import type { ChatRef, ViewState } from "../../core/src/shared/types";
import { areaLayout, areaTold, changeArea, gotNewestState } from "../webview/area/areaStore";
import { areaDrawn, closeTileByYou, followTiles, gotTileMessage, goneTiles, openTiles, tilesOnState, tilesTalkTo } from "../webview/area/tiles";
import { activeView } from "../webview/chat/scope";

type Any = any; // (the page's globals, made up)

const chat = (id: string): ChatRef => ({ key: `k-${id}`, sessionId: id, profileDir: "/home/me/.claude", name: `Chat ${id}` });
const [A, B, C] = [chat("s-a"), chat("s-b"), chat("s-c")];

// A page whose views are in tiles (view id -> its tile's key); no element takes the keyboard (a view not drawn yet, a
// tile hidden): focusTile finds none
const inTile = new Map<number, string>();
(globalThis as Any).document = {
  activeElement: null,
  body: null,
  querySelector: (selector: string) => {
    const id = /data-chat-view="(\d+)"/.exec(selector)?.[1];
    const key = id === undefined ? undefined : inTile.get(Number(id));
    return key === undefined ? null : { closest: () => ({ getAttribute: () => key }) };
  },
  querySelectorAll: () => [],
};

test("an add while the new tile's view can't take focus still leaves the new tile active", () => {
  const told: TilePageMessage[] = [];
  tilesTalkTo((m) => told.push(m), () => undefined);
  const one: AreaState = { ...EMPTY_AREA, view: "both", root: { tile: { key: tileKey(A), chat: A, card: false } }, active: tileKey(A) };
  areaTold(one);
  followTiles();
  // the keyboard in A's view
  inTile.set(1, tileKey(A));
  activeView.set(1);
  assert.equal(areaLayout.get().active, tileKey(A));
  // B added (its tileOpen: Add to the chat area), its view not drawn yet, so the keyboard stays in A's: B is the active one
  const page = { shell: "app", tile: true } as unknown as ChatPage;
  gotTileMessage({ type: "tileOpen", key: tileKey(B), title: B.name, page });
  assert.equal(areaLayout.get().active, tileKey(B), "the tile just added, not the one the focus was still in");
  // so the next add splits B, not A
  gotTileMessage({ type: "tileOpen", key: tileKey(C), title: C.name, page });
  assert.deepEqual(JSON.parse(JSON.stringify(areaLayout.get().root)).children.map((n: { tile: { key: string } }) => n.tile.key), [tileKey(A), tileKey(B), tileKey(C)]);
  assert.equal(areaLayout.get().active, tileKey(C));
  // the keyboard really moves: to the dashboard, then into A again; A is the active one
  activeView.set(null);
  assert.equal(areaLayout.get().active, tileKey(C), "the dashboard has it: the active tile as it was");
  activeView.set(1);
  assert.equal(areaLayout.get().active, tileKey(A));
  // into B's view once it's drawn
  inTile.set(2, tileKey(B));
  activeView.set(2);
  assert.equal(areaLayout.get().active, tileKey(B));
  assert.ok(told.some((m) => m.type === "tileView"), "the app told what's seen");
});

// A tile whose chat is on an SSH host the core no longer shows (taken off the list) is gone, as a chat that is: as the
// page starts (a restart) it's dropped without a word; one the page showed says so, with its Close; the host back, it's
// asked for again once that host has answered
test("a tile on a host the core no longer shows: dropped at a restart, else shown gone", () => {
  const told: TilePageMessage[] = [];
  const asked: unknown[] = [];
  tilesTalkTo((m) => told.push(m), (m) => asked.push(m));
  const onHost = (id: string): ChatRef => ({ ...chat(id), host: "lab" });
  const [X, Y] = [onHost("s-x"), onHost("s-y")];
  const tileOf = (c: ChatRef) => ({ tile: { key: tileKey(c), chat: c, card: false } });
  changeArea({ ...EMPTY_AREA, view: "both", root: { split: "row", sizes: [0.5, 0.5], children: [tileOf(X), tileOf(Y)] }, active: tileKey(Y) });
  // Y was open in this page (then its view went with a lost session); X never was
  const page = { shell: "app", tile: true } as unknown as ChatPage;
  gotTileMessage({ type: "tileOpen", key: tileKey(Y), title: Y.name, page });
  gotTileMessage({ type: "tileClose", key: tileKey(Y) });
  gotNewestState({ status: { groups: [] }, hosts: [] } as unknown as ViewState);
  areaDrawn();
  tilesOnState();
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(Y)], "X dropped, Y kept");
  assert.ok(told.some((m) => m.type === "tileClose" && m.key === tileKey(X)), "X's surface closed");
  assert.deepEqual([...goneTiles.get()], [tileKey(Y)], "Y says it's gone");
  assert.deepEqual(asked, [], "neither asked for");
  // the host on the list again: not gone; asked for once it has answered
  gotNewestState({ status: { groups: [] }, hosts: [{ name: "lab", result: null }] } as unknown as ViewState);
  tilesOnState();
  assert.deepEqual([...goneTiles.get()], []);
  assert.deepEqual(asked, [], "not before the host has answered");
  gotNewestState({ status: { groups: [] }, hosts: [{ name: "lab", result: { groups: [] } }] } as unknown as ViewState);
  tilesOnState();
  assert.deepEqual(asked.map((m) => (m as { chat: ChatRef }).chat.sessionId), ["s-y"]);
});

// One open, its SSH host taken off the list while the area shows it: the core keeps no pane working for a host it
// doesn't show, so its view goes (its surface closed) and it says it's gone (Task 21's review: an open tile too), its
// draft kept; the host back and answering, it's asked for again
test("an open tile whose host leaves the list: its view closed, shown gone; the host back, asked for again", () => {
  const told: TilePageMessage[] = [];
  const asked: unknown[] = [];
  tilesTalkTo((m) => told.push(m), (m) => asked.push(m));
  const Z: ChatRef = { ...chat("s-z"), host: "box" };
  changeArea({ ...EMPTY_AREA, view: "both", root: { tile: { key: tileKey(Z), chat: Z, card: false } }, active: tileKey(Z) });
  const page = { shell: "app", tile: true } as unknown as ChatPage;
  gotTileMessage({ type: "tileOpen", key: tileKey(Z), title: Z.name, page });
  areaDrawn(); // (the area drawn: its tiles asked for at each state)
  assert.equal(openTiles.get().has(tileKey(Z)), true, "open");
  gotNewestState({ status: { groups: [] }, hosts: [{ name: "box", result: { groups: [] } }] } as unknown as ViewState);
  tilesOnState();
  assert.equal(goneTiles.get().has(tileKey(Z)), false, "its host listed: as it was");
  gotNewestState({ status: { groups: [] }, hosts: [] } as unknown as ViewState);
  tilesOnState();
  assert.equal(openTiles.get().has(tileKey(Z)), false, "its view closed");
  assert.ok(told.some((m) => m.type === "tileClose" && m.key === tileKey(Z)), "its surface closed");
  assert.deepEqual([...goneTiles.get()], [tileKey(Z)], "it says it's gone");
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(Z)], "the tile stays, for its Close");
  tilesOnState();
  assert.deepEqual([...goneTiles.get()], [tileKey(Z)], "still gone at the next state");
  gotNewestState({ status: { groups: [] }, hosts: [{ name: "box", result: { groups: [] } }] } as unknown as ViewState);
  tilesOnState();
  assert.deepEqual([...goneTiles.get()], []);
  assert.deepEqual(asked.map((m) => (m as { chat: ChatRef }).chat.sessionId), ["s-z"], "asked for again");
});

// The page keeps the tiles' order of being last active (VS Code's mostRecentActiveGroups): the active tile closed, the
// one most recently active before it takes its place (doRemoveEmptyGroup: getGroups(MOST_RECENTLY_ACTIVE)[1]), not its
// neighbour in reading order (the review's case: you work in R, click into Q, Ctrl+W: back to R)
test("closing the active tile goes back to the one most recently active before it", () => {
  tilesTalkTo(() => undefined, () => undefined);
  const [P, Q, R] = [chat("s-p"), chat("s-q"), chat("s-r")];
  const tileOf = (c: ChatRef) => ({ tile: { key: tileKey(c), chat: c, card: false } });
  changeArea({ ...EMPTY_AREA, view: "both", root: { split: "row", sizes: [1 / 3, 1 / 3, 1 / 3], children: [tileOf(P), tileOf(Q), tileOf(R)] },
               active: tileKey(P) });
  inTile.set(11, tileKey(R));
  inTile.set(12, tileKey(Q));
  activeView.set(11);
  activeView.set(12);
  assert.equal(areaLayout.get().active, tileKey(Q));
  closeTileByYou(tileKey(Q));
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(P), tileKey(R)]);
  assert.equal(areaLayout.get().active, tileKey(R), "R, the one last active before Q, not P beside it");
  activeView.set(null);
});
