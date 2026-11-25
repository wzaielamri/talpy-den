// The chat area's tiles on the dashboard's page (Task 19c; the app's: VS Code's page never gets a tile message). A
// tile is a Talpy Chat view (chat/ChatView.tsx, place "tile") whose Pane is the core's, its surface the app's AppTiles
// (app/src/main/tiles.ts): what goes between them crosses the page's one channel to its host under the tile's key
// (TileHostMessage, TilePageMessage). Here:
// - Each tile's channel (tileChannel: one per tile, the same while its view is drawn, as its view reads its channel
//   once). What comes for a tile before its view listens waits for it.
// - tileOpen: a tile not in the layout is put in it (addTile, the dashboard alone becoming both; no room: refused, the
//   line says why and the tile is closed), and its view drawn. tileReveal: the area shown, another tile maximized
//   isn't, the keyboard in it. tileClose (the core closed its pane: the session went): its view goes, the tile stays,
//   and at the next state the page gets (newestState's, so in the area alone too) it's asked for again (openPane
//   tile); so is each tile the layout has as the page starts. A tile you close (its Close, Ctrl+W) leaves the layout,
//   the others filling its place, and its surface closes (tileClose).
// - What the page shows of its tiles (tileView, on each change): seen, those in sight (not the dashboard alone, nor
//   under another maximized: the app adds its window's view and the screen's lock); focused, the one with the keyboard
//   (chat/scope.ts activeView, a press or the focus in its frame or its view; kept while its own menu is open). A
//   tile's view is told it's hidden as soon as the page doesn't show it, before the app says so (its own view and its
//   window's are one: visible is both), so nothing in it moves while it isn't seen. The tile with the keyboard is the
//   area's active one (Add to the chat area splits it), as VS Code's active group is the one you're in.
// - What's in a tile's box (draftChanged, either way) is kept here too: a tile whose view went with a lost session
//   comes back with it, and the app has it again.
// - A tile's chat Claude moved to a new id is asked for under that one, the tile keeping its place (movedTile).
// - Its frame's name and ⋯ come from what its chat says (its chat message), each tile's own: one tile's chat changing
//   draws no other.
// - Ctrl+W closes the tile with the keyboard, Ctrl+Tab and Ctrl+Shift+Tab move the keyboard through the tiles in
//   reading order (keys.mjs "close", "chats": the app's chat windows' keys, for the tiles of its dashboard's window).

import { addTile, type AreaSize, type AreaState, closeTile, movedTile, rects, SIZE_MAX, tileChatOf, tileKey, tileRow, tilesOf, type TileHostMessage, type TilePageMessage, withView } from "../../../core/src/shared/area";
import type { ChatPage, PaneChat, PaneHostMessage, PaneMessage } from "../../../core/src/shared/pane";
import type { WebviewMessage } from "../../../core/src/shared/types";
import { bindingMatches, bindingsOf } from "../../vendor/keys.mjs";
import { activeView, type ChatChannel } from "../chat/scope";
import { createStore, type Store } from "../util/store";
import { areaLayout, changeArea, newestState } from "./areaStore";
import { areaSizeIn } from "./layout";

const MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const CLOSE_KEYS = bindingsOf("close", "app"); // (Ctrl+W)
const CHATS_KEYS = bindingsOf("chats", "app"); // (Ctrl+Tab, then Ctrl+Shift+Tab: back)
const WAITING_MAX = 1000; // (what waits for a tile's view to listen, at most)
const NOTICE_MS = 8000;

// A tile whose view is drawn: its page's config, and n, a new one each time it opened (its view drawn anew)
export interface OpenTile { title: string; page: ChatPage; n: number }
export const openTiles: Store<ReadonlyMap<string, OpenTile>> = createStore<ReadonlyMap<string, OpenTile>>(new Map());

// A line the area shows for a moment (a tile it had no room for)
export const areaNotice: Store<{ text: string; n: number } | null> = createStore<{ text: string; n: number } | null>(null);

// What a tile's frame shows of its chat: its name, its menu's facts, whether it asks you something
export interface TileChat { name: string; menu: PaneChat["menu"] | null; asking: boolean }
const chats = new Map<string, Store<TileChat | null>>();
export function tileChat(key: string): Store<TileChat | null> {
  let store = chats.get(key);
  if (!store) {
    store = createStore<TileChat | null>(null);
    chats.set(key, store);
  }
  return store;
}

// (the way to the app: main.tsx's; none in a test)
let toTiles: (m: TilePageMessage) => void = () => undefined;
let toCore: (m: WebviewMessage) => void = () => undefined;
export function tilesTalkTo(tiles: (m: TilePageMessage) => void, core: (m: WebviewMessage) => void): void {
  toTiles = tiles;
  toCore = core;
}

// ---------------------------------------------------------------- each tile's channel

// What's in each tile's box, as its view or its other place last said (kept across its view going and coming back)
const drafts = new Map<string, string>();
const keepDraft = (key: string, m: { type: string; text?: unknown }) => {
  if (m.type !== "draftChanged" || typeof m.text !== "string") return;
  if (m.text) drafts.set(key, m.text);
  else drafts.delete(key);
};

interface Channel extends ChatChannel {
  heard: Set<(m: PaneHostMessage) => void>;
  waiting: PaneHostMessage[];
  core: boolean; // (visible, as its surface last said)
  told: boolean; // (visible, as its view was last told: true till it's told otherwise, as a view starts)
}
const channels = new Map<string, Channel>();

function channelOf(key: string): Channel {
  let c = channels.get(key);
  if (c) return c;
  const made: Channel = {
    heard: new Set(), waiting: [], core: true, told: true,
    post: (m: PaneMessage) => {
      if (channels.get(key) !== made) return;
      keepDraft(key, m);
      toTiles({ type: "tile", key, m });
    },
    listen(fn) {
      made.heard.add(fn);
      const waited = made.waiting;
      made.waiting = [];
      for (const m of waited) fn(m);
      tellVisible(key); // (seen or not as it starts)
      return () => void made.heard.delete(fn);
    },
  };
  channels.set(key, made);
  return made;
}

// A tile's channel, the same for as long as its view is drawn
export function tileChannel(key: string): ChatChannel {
  return channelOf(key);
}

function deliver(key: string, m: PaneHostMessage): void {
  const c = channelOf(key);
  if (c.heard.size) for (const fn of [...c.heard]) fn(m);
  else if (c.waiting.length < WAITING_MAX) c.waiting.push(m);
}

// A tile's view told whether it's seen: its surface's say, and the page's (it shows the tile now)
function tellVisible(key: string): void {
  const c = channels.get(key);
  if (!c?.heard.size) return;
  const now = c.core && seenNow().has(key);
  if (now === c.told) return;
  c.told = now;
  for (const fn of [...c.heard]) fn({ type: "visible", visible: now });
}

// ---------------------------------------------------------------- what the app says

const asked = new Set<string>(); // (asked for, its tileOpen not come yet)
const quiet = new Set<string>(); // (asked again, not by you: its first focusReply isn't a reason to take the keyboard)
let opened = 0;

function setOpen(key: string, tile: OpenTile | null): void {
  const next = new Map(openTiles.get());
  if (tile) next.set(key, tile);
  else next.delete(key);
  openTiles.set(next);
}

// A tile's view gone (its channel with it: what comes for it after is dropped); its frame's chat forgotten
function unmount(key: string): void {
  channels.delete(key);
  chats.get(key)?.set(null);
  if (openTiles.get().has(key)) setOpen(key, null);
}

// The area's size as it was last drawn (not while it's hidden: the dashboard alone); never drawn yet, as it'll be beside
// the dashboard in a window of the "both" view's size (the app's, in the page's config: bothSizeIs)
let areaSize: AreaSize = { width: 0, height: 0 };
let bothSize: AreaSize = { width: 0, height: 0 };
export function areaSizeIs(size: AreaSize): void {
  if (size.width > 0 && size.height > 0) areaSize = size;
}
export function bothSizeIs(size: AreaSize): void {
  bothSize = size;
}
// (neither known: no tile is too small, it scrolls)
const sizeNow = (): AreaSize => (areaSize.width > 0 ? areaSize : bothSize.width > 0 ? areaSizeIn(bothSize, areaLayout.get()) : { width: SIZE_MAX, height: SIZE_MAX });

export function gotTileMessage(m: TileHostMessage): void {
  switch (m.type) {
    case "tileOpen": {
      asked.delete(m.key);
      const layout = areaLayout.get();
      if (!tilesOf(layout).some((t) => t.key === m.key)) {
        const added = addTile(layout, tileChatOf(newestState.get(), m.key, m.title), sizeNow());
        if (added.refused) {
          const n = ++opened;
          areaNotice.set({ text: added.refused, n });
          setTimeout(() => {
            if (areaNotice.get()?.n === n) areaNotice.set(null);
          }, NOTICE_MS);
          toTiles({ type: "tileClose", key: m.key });
          return;
        }
        changeArea(added.area.view === "dashboard" ? withView(added.area, "both") : added.area);
      }
      // (one open already: drawn anew, its channel too)
      if (openTiles.get().has(m.key)) unmount(m.key);
      setOpen(m.key, { title: m.title, page: m.page, n: ++opened });
      // (its box as it was before its view went: a lost session's; the app has it again, for its window)
      const draft = drafts.get(m.key);
      if (draft) {
        deliver(m.key, { type: "draftChanged", text: draft });
        toTiles({ type: "tile", key: m.key, m: { type: "draftChanged", text: draft } });
      }
      break;
    }
    case "tile": {
      const said = m.m;
      if (!channels.has(m.key) && !openTiles.get().has(m.key)) return;
      keepDraft(m.key, said);
      if (said.type === "chat") {
        const c = said.chat;
        const store = tileChat(m.key);
        const now: TileChat = { name: c.name || c.chatId.slice(0, 8), menu: c.menu ?? null, asking: !!c.permission };
        if (JSON.stringify(store.get()) !== JSON.stringify(now)) store.set(now);
      }
      if (said.type === "visible") {
        // (its surface's say; the view's own is both: tellVisible)
        channelOf(m.key).core = said.visible;
        return tellVisible(m.key);
      }
      if (said.type === "focusReply" && quiet.delete(m.key)) {
        // (asked again, not by you: it takes the keyboard only where it had it, the area's active one with nothing else
        // focused)
        const focused = document.activeElement;
        if (areaLayout.get().active !== m.key || (focused && focused !== document.body)) return;
      }
      deliver(m.key, said);
      break;
    }
    case "tileReveal": {
      const a = areaLayout.get();
      if (!tilesOf(a).some((t) => t.key === m.key)) return;
      const next: AreaState = { ...(a.view === "dashboard" ? withView(a, "both") : a), maximized: a.maximized === m.key ? a.maximized : null, active: m.key };
      changeArea(next);
      setTimeout(() => focusTile(m.key, false), 0);
      break;
    }
    case "tileClose":
      // (the core closed its pane: the session went. Its view goes; the tile stays, asked for again at the next state)
      asked.delete(m.key);
      unmount(m.key);
      break;
  }
}

// A state message: the tiles the layout has that aren't drawn are asked for (as the page starts, once the session's
// back), each once its chat is listed (a session just begun has no lists yet; one no list shows waits), and once
// till it opens or closes again; none before the area is first drawn (the page started in the dashboard alone:
// nothing of the tiles runs till you show the area)
let drawn = false;
export function tilesOnState(): void {
  if (!drawn) return;
  const state = newestState.get();
  for (const t of tilesOf(areaLayout.get())) {
    if (openTiles.get().has(t.key) || asked.has(t.key)) continue;
    const chat = tileRow(state, t.key);
    if (!chat) continue;
    // (Claude moved it to a new id: the tile in its place under that one, its draft with it)
    const key = tileKey(chat);
    if (key !== t.key) {
      changeArea(movedTile(areaLayout.get(), t.key, chat));
      const draft = drafts.get(t.key);
      drafts.delete(t.key);
      if (draft) drafts.set(key, draft);
      if (openTiles.get().has(key) || asked.has(key)) continue;
    }
    asked.add(key);
    quiet.add(key);
    toCore({ type: "openPane", chat, tile: true });
  }
}

// The area drawn the first time (ChatArea): its tiles asked for at once, if the session told the page its state already
export function areaDrawn(): void {
  if (drawn) return;
  drawn = true;
  if (newestState.get()) tilesOnState();
}

// You closed a tile (its Close, Ctrl+W): out of the layout, the others in its place; its surface closed (its Pane)
export function closeTileByYou(key: string): void {
  const a = areaLayout.get();
  const near = tilesOf(a);
  const at = near.findIndex((t) => t.key === key);
  const hadKeyboard = focusedTile() === key;
  changeArea(closeTile(a, key));
  asked.delete(key);
  quiet.delete(key);
  drafts.delete(key);
  unmount(key);
  toTiles({ type: "tileClose", key });
  // (the keyboard to the one in its place, as VS Code's next group takes it when one closes)
  const next = near[at - 1] ?? near[at + 1];
  if (hadKeyboard && next) setTimeout(() => focusTile(next.key, true), 0);
}

// ---------------------------------------------------------------- the keyboard and what's seen

// The tiles the page shows now
function seenNow(): Set<string> {
  const a = areaLayout.get();
  return a.view === "dashboard" ? new Set() : new Set(rects(a, { width: 1, height: 1 }).keys());
}

// The tile with the keyboard: the one whose view does (activeView), null: none (the dashboard's part has it)
export function focusedTile(): string | null {
  const id = activeView.get();
  if (id === null || typeof document === "undefined") return null;
  return document.querySelector(`[data-chat-view="${id}"]`)?.closest("[data-tile]")?.getAttribute("data-tile") ?? null;
}

// The keyboard in a tile: its reply box, or its view while it asks something (typing would answer it); move false: left
// where it is when it's in the tile already (brought up: Add to the chat area again, a notification)
export function focusTile(key: string, move = true): void {
  const tile = [...document.querySelectorAll<HTMLElement>("[data-tile]")].find((el) => el.getAttribute("data-tile") === key);
  if (!tile || tile.hidden) return;
  if (!move && tile.contains(document.activeElement)) return;
  const box = tile.querySelector<HTMLTextAreaElement>("textarea.pane-reply");
  const view = tile.querySelector<HTMLElement>(".chat-view");
  if (box && !tileChat(key).get()?.asking) box.focus();
  else view?.focus();
}

// What the page shows of its tiles, told on each change; the tile with the keyboard made the area's active one (Add
// to the chat area splits it)
let toldView = "";
function tellView(): void {
  const focused = focusedTile();
  const a = areaLayout.get();
  if (focused && focused !== a.active && tilesOf(a).some((t) => t.key === focused)) return changeArea({ ...a, active: focused }); // (told again)
  const seen = seenNow();
  const view = { type: "tileView" as const, seen: [...seen], focused };
  const said = JSON.stringify(view);
  if (said !== toldView) {
    toldView = said;
    toTiles(view);
  }
  for (const key of channels.keys()) tellVisible(key);
}

// (the page's: the tiles told what's seen as the layout and the keyboard move)
export function followTiles(): void {
  areaLayout.subscribe(tellView);
  activeView.subscribe(tellView);
  openTiles.subscribe(tellView);
  tellView();
}

// Ctrl+W and Ctrl+Tab in the dashboard's window: the tile with the keyboard's (true: taken); in the dashboard's part
// they're nothing of the tiles'
export function tileKeys(e: KeyboardEvent): boolean {
  const key = focusedTile();
  if (!key || e.isComposing) return false;
  if (CLOSE_KEYS.some((b) => bindingMatches(b, e, MAC))) {
    if (!e.repeat) closeTileByYou(key);
    return true;
  }
  const back = CHATS_KEYS.findIndex((b) => bindingMatches(b, e, MAC)); // (0: Ctrl+Tab; 1: Ctrl+Shift+Tab, back)
  if (back < 0) return false;
  const shown = [...seenNow()];
  const at = shown.indexOf(key);
  if (shown.length > 1 && at >= 0) {
    const next = shown[(at + (back > 0 ? shown.length - 1 : 1)) % shown.length];
    focusTile(next, true);
  }
  return true;
}
