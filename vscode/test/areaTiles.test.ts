// The chat area's tiles on the dashboard's page (webview/area/tiles.ts), under node: the area's active tile (the one
// Add to the chat area splits, Task 19c) follows the keyboard, and keeps what an add, a reveal, a drop or a move made
// it till the keyboard really goes to another tile (Task 20's carried item: the page used to write the tile the focus
// was still in back over the one it had just made active). Over a made-up page: which tile each view is in, and which
// view has the keyboard (chat/scope.ts activeView), set by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type AreaState, EMPTY_AREA, type TilePageMessage, tileKey } from "../../core/src/shared/area";
import type { ChatPage } from "../../core/src/shared/pane";
import type { ChatRef } from "../../core/src/shared/types";
import { areaLayout, areaTold } from "../webview/area/areaStore";
import { followTiles, gotTileMessage, tilesTalkTo } from "../webview/area/tiles";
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
