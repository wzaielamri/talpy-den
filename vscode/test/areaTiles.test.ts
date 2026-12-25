// The chat area's tiles on the dashboard's page (webview/area/tiles.ts), under node: the area's active tile (the one
// Add to the chat area splits) follows the keyboard, and keeps what an add, a reveal, a drop or a move made
// it till the keyboard really goes to another tile (the page used to write the tile the focus
// was still in back over the one it had just made active). Over a made-up page: which tile each view is in, and which
// view has the keyboard (chat/scope.ts activeView), set by hand.

import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { AREA_FULL, type AreaNode, type AreaState, EMPTY_AREA, type TilePageMessage, tileKey, tilesOf, withView } from "../../core/src/shared/area";
import type { ChatPage, PaneChat } from "../../core/src/shared/pane";
import type { ChatRef, ViewState, WebviewMessage } from "../../core/src/shared/types";
import { areaLayout, areaTold, changeArea, gotNewestState } from "../webview/area/areaStore";
import { areaSizeIn } from "../webview/area/layout";
import { areaDrawn, areaNotice, areaSizeIs, areaSizeNow, bothSizeIs, closeTileByYou, dropOnArea, focusedTile, followTiles, gotTileMessage, goneTiles, openTiles, tileChannel, tileChat, tileSeen,
         tileRenderId, tilesOnState, tilesTalkTo, tileAgent, tileToOwnWindow, chatActAnswered } from "../webview/area/tiles";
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
// doesn't show, so its view goes (its surface closed) and it says it's gone (an open tile too), its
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
// neighbour in reading order (you work in R, click into Q, Ctrl+W: back to R)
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

const tileOf = (c: ChatRef): AreaNode => ({ tile: { key: tileKey(c), chat: c, card: false } });
const PAGE = { shell: "app", tile: true } as unknown as ChatPage;

// A tile the page no longer shows (the switch to the dashboard alone) keeps no
// keyboard, so its keys, Ctrl+W and its commands are nobody's (Chromium blurs the hidden box with no relatedTarget,
// which the view's focusout leaves be)
test("a tile hidden by the switch to the dashboard alone keeps no keyboard", () => {
  tilesTalkTo(() => undefined, () => undefined);
  const S = chat("s-s");
  changeArea({ ...EMPTY_AREA, view: "both", root: tileOf(S), active: tileKey(S) });
  inTile.set(21, tileKey(S));
  activeView.set(21);
  assert.equal(focusedTile(), tileKey(S));
  changeArea(withView(areaLayout.get(), "dashboard"));
  assert.equal(focusedTile(), null, "no tile has the keyboard");
  assert.equal(activeView.get(), null, "nor any view: its keys don't act");
  changeArea(withView(areaLayout.get(), "both"));
  assert.equal(activeView.get(), null, "shown again: the keyboard where the next press puts it");
});

// The first Add to the chat area of a page that started in the dashboard alone draws the area as the tile
// comes; the area's first draw asks for the tiles it has, but not the one whose open is under way (asked twice, its
// focusReply was taken for a quiet one's and the tile didn't take the keyboard)
test("Add to the chat area from the dashboard alone asks for the tile once", () => {
  const asked: WebviewMessage[] = [];
  tilesTalkTo(() => undefined, (m) => asked.push(m));
  changeArea({ ...EMPTY_AREA, view: "dashboard", root: null, active: null });
  gotNewestState({ status: { groups: [] }, hosts: [] } as unknown as ViewState);
  // (the area drawn as the layout shows it: main.tsx's makeArea, ChatArea's areaDrawn, its tiles asked for then)
  const off = areaLayout.subscribe(() => tilesOnState());
  const T = chat("s-t");
  gotTileMessage({ type: "tileOpen", key: tileKey(T), title: T.name, page: PAGE });
  off();
  assert.equal(areaLayout.get().view, "both");
  assert.equal(openTiles.get().has(tileKey(T)), true);
  assert.deepEqual(asked.filter((m) => m.type === "openPane"), [], "not asked again: the app's open is under way");
});

// In the dashboard alone the area isn't drawn, so Add measures it as it'll be beside the dashboard
// in a window of both's size, not as it was last drawn (alone, wider); and when there's no room it says so where you'll
// see it: both shown, the line at the area's foot
test("in the dashboard alone Add measures the area as beside the dashboard, and with no room says so there", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const told: TilePageMessage[] = [];
    tilesTalkTo((m) => told.push(m), () => undefined);
    const [U, V] = [chat("s-u"), chat("s-v")];
    changeArea({ ...EMPTY_AREA, view: "dashboard", root: tileOf(U), active: tileKey(U) });
    areaSizeIs({ width: 1500, height: 800 }); // (drawn last in the area alone)
    bothSizeIs({ width: 1000, height: 800 });
    assert.deepEqual(areaSizeNow(), areaSizeIn({ width: 1000, height: 800 }, areaLayout.get()), "555 wide beside the dashboard's 440");
    gotTileMessage({ type: "tileOpen", key: tileKey(V), title: V.name, page: PAGE });
    assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(U)], "no room for two of 280 in 555");
    assert.ok(told.some((m) => m.type === "tileClose" && m.key === tileKey(V)), "its surface closed");
    assert.equal(areaLayout.get().view, "both", "shown, to say so");
    assert.equal(areaNotice.get()?.text, AREA_FULL);
  } finally {
    mock.timers.reset();
    areaNotice.set(null);
  }
});

// Open chats in's default, the chat area: a chat whose page says full takes the place of the chat of the tile
// you were in last, that tile closed (its surface told), so clicks never run out of room; a tile with text you haven't
// sent keeps its chat, the new one beside it
test("a full tile takes the place of the active tile's chat; one with text you haven't sent keeps its place", () => {
  const told: TilePageMessage[] = [];
  tilesTalkTo((m) => told.push(m), () => undefined);
  areaSizeIs({ width: 1200, height: 800 });
  const FULL = { ...PAGE, full: true } as ChatPage;
  const [F, G, H] = [chat("s-f"), chat("s-g"), chat("s-h")];
  changeArea({ ...EMPTY_AREA, view: "dashboard", root: null, active: null });
  gotNewestState({ status: { groups: [] }, hosts: [] } as unknown as ViewState);
  gotTileMessage({ type: "tileOpen", key: tileKey(F), title: F.name, page: FULL });
  assert.deepEqual([tilesOf(areaLayout.get()).map((t) => t.key), areaLayout.get().view], [[tileKey(F)], "both"], "the area, beside the dashboard");
  gotTileMessage({ type: "tileOpen", key: tileKey(G), title: G.name, page: FULL });
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(G)], "in F's place, the whole area");
  assert.ok(told.some((m) => m.type === "tileClose" && m.key === tileKey(F)), "F's surface closed");
  assert.equal(openTiles.get().has(tileKey(F)), false);
  // G has text you haven't sent: H opens beside it
  gotTileMessage({ type: "tile", key: tileKey(G), m: { type: "draftChanged", text: "half a thought" } });
  gotTileMessage({ type: "tileOpen", key: tileKey(H), title: H.name, page: FULL });
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(G), tileKey(H)]);
  assert.ok(!told.some((m) => m.type === "tileClose" && m.key === tileKey(G)), "G stays");
  // (its view made anew, a lost session's: the words come back with what's said of them)
  const half = { type: "draftChanged" as const, text: "half a thought", may: { text: "half a thought", message: "It may have been sent", known: ["m1"] } };
  gotTileMessage({ type: "tile", key: tileKey(G), m: half });
  gotTileMessage({ type: "tileOpen", key: tileKey(G), title: G.name, page: FULL });
  assert.deepEqual(told.at(-1), { type: "tile", key: tileKey(G), m: half });
  closeTileByYou(tileKey(H));
  closeTileByYou(tileKey(G));
});

// A tile asked for (dropped, or restored) and closed before its open came isn't put back by that open: the
// open is answered with its surface closed
test("a tile closed while its open is on its way doesn't come back", () => {
  const told: TilePageMessage[] = [];
  const asked: WebviewMessage[] = [];
  tilesTalkTo((m) => told.push(m), (m) => asked.push(m));
  const [W, X] = [chat("s-w"), chat("s-x")];
  changeArea({ ...EMPTY_AREA, view: "both", root: tileOf(W), active: tileKey(W) });
  assert.equal(dropOnArea(X, { tile: tileKey(W), edge: "right" }), null);
  assert.equal(asked.filter((m) => m.type === "openPane").length, 1, "asked for");
  closeTileByYou(tileKey(X));
  const closes = () => told.filter((m) => m.type === "tileClose" && m.key === tileKey(X)).length;
  const before = closes();
  gotTileMessage({ type: "tileOpen", key: tileKey(X), title: X.name, page: PAGE });
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(W)], "not put back");
  assert.equal(openTiles.get().has(tileKey(X)), false);
  assert.equal(closes(), before + 1, "its open answered: closed");
  // dropped again later: asked for, and its open opens it
  assert.equal(dropOnArea(X, { tile: tileKey(W), edge: "right" }), null);
  gotTileMessage({ type: "tileOpen", key: tileKey(X), title: X.name, page: PAGE });
  assert.equal(openTiles.get().has(tileKey(X)), true);
  closeTileByYou(tileKey(X));
});

// What the page keeps for a tile (its frame's chat, whether it's seen) is forgotten as it closes
test("a closed tile's stores are forgotten", () => {
  tilesTalkTo(() => undefined, () => undefined);
  const Y = chat("s-y2");
  changeArea({ ...EMPTY_AREA, view: "both", root: tileOf(Y), active: tileKey(Y) });
  gotTileMessage({ type: "tileOpen", key: tileKey(Y), title: Y.name, page: PAGE });
  const [chatStore, seenStore] = [tileChat(tileKey(Y)), tileSeen(tileKey(Y))];
  closeTileByYou(tileKey(Y));
  assert.notEqual(tileChat(tileKey(Y)), chatStore, "its frame's chat");
  assert.notEqual(tileSeen(tileKey(Y)), seenStore, "whether it's seen");
});

// A tile dragged out of the window closes only when its window act is answered ok; a failure,
// or no answer, leaves it
test("a tile dragged out of the window closes only on its window act's success answer", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const told: TilePageMessage[] = [];
    tilesTalkTo((m) => told.push(m), () => undefined);
    const [P, Q, R] = [chat("s-p2"), chat("s-q2"), chat("s-r2")];
    changeArea({ ...EMPTY_AREA, view: "both", root: { split: "row", sizes: [1 / 3, 1 / 3, 1 / 3], children: [tileOf(P), tileOf(Q), tileOf(R)] }, active: tileKey(P) });
    for (const c of [P, Q, R]) {
      gotTileMessage({ type: "tileOpen", key: tileKey(c), title: c.name, page: PAGE });
      tileChannel(tileKey(c)); // (its view's channel)
    }
    const has = (c: ChatRef) => tilesOf(areaLayout.get()).some((t) => t.key === tileKey(c));
    const idOf = (c: ChatRef) => {
      const m = told.filter((t) => t.type === "tile" && t.key === tileKey(c)).map((t) => (t as Any).m).find((x: Any) => x.type === "chatAct" && x.act.act === "window");
      assert.ok(m, "the window act posted");
      return m.id as number;
    };
    // posted, not yet answered: the tile is still there
    assert.equal(tileToOwnWindow(tileKey(P)), true);
    assert.equal(has(P), true, "not closed on the post");
    // a failure: it stays
    chatActAnswered(idOf(P), false);
    assert.equal(has(P), true, "an open that failed leaves the tile");
    // a success: it closes
    assert.equal(tileToOwnWindow(tileKey(Q)), true);
    chatActAnswered(idOf(Q), true);
    assert.equal(has(Q), false, "an open that took closes the tile");
    // no answer: it stays
    assert.equal(tileToOwnWindow(tileKey(R)), true);
    mock.timers.tick(60000);
    chatActAnswered(idOf(R), true);
    assert.equal(has(R), true, "no answer in time: the tile stays");
  } finally {
    mock.timers.reset();
  }
});

// (Open chats in the chat area puts a new chat in a tile) A tile follows its chat to a new id: a new chat whose
// first message started it ("|new-…" till then), one Claude moved. Its chat message names the id: the tile takes it in
// its place, kept so (a restart finds it), the same view (its channel, its frame's chat, its draft, its render id), the
// app's surface told first; what comes under the key it had meanwhile is its. A tile of that chat there already: this
// one closes into it
test("a tile follows its chat to a new id: a new chat that started, one Claude moved", () => {
  const told: TilePageMessage[] = [];
  tilesTalkTo((m) => told.push(m), () => undefined);
  const fresh: ChatRef = { key: "new-1", sessionId: "", chatId: "new-1", profileDir: "/home/me/.claude", name: "New chat in x" };
  const [S, T] = [chat("s-started"), chat("s-other")];
  changeArea({ ...EMPTY_AREA, view: "both", root: { split: "row", sizes: [0.5, 0.5], children: [tileOf(fresh), tileOf(T)] }, active: "|new-1" });
  for (const c of [fresh, T]) gotTileMessage({ type: "tileOpen", key: tileKey(c), title: c.name, page: PAGE });
  const channel = tileChannel("|new-1");
  const heard: string[] = [];
  channel.listen((m) => void heard.push(m.type));
  const frame = tileChat("|new-1");
  const paneChat = (chatId: string, isNew = false) => ({ host: "", chatId, sessionId: chatId.startsWith("new-") ? "" : chatId, profileDir: "/home/me/.claude",
                                                       name: "New chat in x", fresh: isNew ? {} : null, state: "working" }) as Any;
  // still new: nothing moves
  gotTileMessage({ type: "tile", key: "|new-1", m: { type: "chat", chat: paneChat("new-1", true) } });
  assert.equal(tilesOf(areaLayout.get())[0].key, "|new-1");
  // started under its id
  told.length = 0;
  gotTileMessage({ type: "tile", key: "|new-1", m: { type: "chat", chat: paneChat(S.sessionId) } });
  const to = `|${S.sessionId}`;
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [to, tileKey(T)], "in its place");
  assert.equal(areaLayout.get().active, to);
  assert.equal(tilesOf(areaLayout.get())[0].chat.profileDir, "/home/me/.claude", "kept with its account's profile");
  assert.deepEqual(told[0], { type: "tileKey", key: "|new-1", to }, "the app's surface first");
  assert.equal(tileChannel(to), channel, "the same channel");
  assert.equal(tileChat(to), frame, "its frame's chat");
  assert.equal(frame.get()?.chatId, S.sessionId);
  assert.ok(openTiles.get().has(to) && !openTiles.get().has("|new-1"), "open under its id");
  assert.equal(tileRenderId(to), "|new-1", "drawn as the same element");
  // its view posts under its id now; what comes under the key it had is its
  channel.post({ type: "more" } as Any);
  assert.deepEqual(told.filter((m) => m.type === "tile").map((m) => (m as Any).key), [to]);
  gotTileMessage({ type: "tile", key: "|new-1", m: { type: "focusReply", asking: false } as Any });
  assert.ok(heard.includes("focusReply"), "delivered to its view");
  // moved again onto a chat that has a tile already: closes into it
  told.length = 0;
  gotTileMessage({ type: "tile", key: to, m: { type: "chat", chat: paneChat(T.sessionId) } });
  assert.deepEqual(tilesOf(areaLayout.get()).map((t) => t.key), [tileKey(T)]);
  assert.ok(told.some((m) => m.type === "tileClose" && m.key === to), "its surface closed");
  assert.equal(tileRenderId(to), to, "forgotten");
});

test("a tile's bar has its agent's icon before its chat is there: from its page, else its key; Talpy's for a Claude chat alone", () => {
  const icon = "data:image/svg+xml;base64,AAAA";
  const key = tileKey({ ...A, profileDir: "acp:gemini" });
  const page = { agent: { agent: "acp:gemini", agentName: "Gemini CLI", agentIcon: icon } } as unknown as ChatPage;
  const told = (p?: ChatPage, chat: PaneChat | null = null, k = key) => (({ acp, icon }) => [acp, icon])(tileAgent(k, chat, p));
  assert.deepEqual([told(), told(page)], [[true, null], [true, icon]]);
  assert.deepEqual([told({} as ChatPage, null, tileKey(A)), told(undefined, { profileDir: A.profileDir } as PaneChat, tileKey(A))], [[false, null], [false, null]]);
});
