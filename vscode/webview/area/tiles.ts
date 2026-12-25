// The chat area's tiles on the dashboard's page (the app's: VS Code's page never gets a tile message). A
// tile is a Talpy Chat view (chat/ChatView.tsx, place "tile") whose Pane is the core's, its surface the app's AppTiles
// (app/src/main/tiles.ts): what goes between them crosses the page's one channel to its host under the tile's key
// (TileHostMessage, TilePageMessage). Here:
// - Each tile's channel (tileChannel: one per tile, the same while its view is drawn, as its view reads its channel
//   once). What comes for a tile before its view listens waits for it.
// - tileOpen: a tile not in the layout is put in it (addTile, the dashboard alone becoming both; no room: refused, the
//   line says why and the tile is closed), and its view drawn; one its page says is full (Open chats in's default, Open
//   in the chat area: ChatPage.full) takes the place of the chat of the tile you were in last (fullTile), that tile
//   closed as a drop's is, but not one with text you haven't sent in its box (drafts): it goes beside that one. tileReveal: the area shown, another tile maximized
//   isn't, the keyboard in it. tileClose (the core closed its pane: the session went): its view goes, the tile stays,
//   and at the next state the page gets (newestState's, so in the area alone too) it's asked for again (openPane
//   tile); so is each tile the layout has as the page starts. A tile you close (its Close, Ctrl+W) leaves the layout,
//   the others filling its place, and its surface closes (tileClose).
// - What the page shows of its tiles (tileView, on each change): seen, those in sight (not the dashboard alone, nor
//   under another maximized: the app adds its window's view and the screen's lock); focused, the one with the keyboard
//   (chat/scope.ts activeView, a press or the focus in its frame or its view; kept while its own menu is open). A
//   tile's view is told it's hidden as soon as the page doesn't show it, before the app says so (its own view and its
//   window's are one: visible is both), so nothing in it moves while it isn't seen. The tile with the keyboard is the
//   area's active one (Open Side by Side splits it), as VS Code's active group is the one you're in.
// - A tile nobody sees draws nothing: what comes for its view meanwhile is kept (its chat and its conversation
//   the newest only), its frame's chat too, and its card's row draws no newer state (tileSeen); seen again, all of it
//   is drawn, as heldView.ts holds the dashboard. Its view asks for no beat meanwhile (its Talpy and its blinking dot
//   hold still: ChatView's shown), its focused box is read-only (FieldHold), and its surface isn't visible, so the core
//   reads nothing for it.
// - The app's session lost (the core gone: tileSessionLost), what the page asked for that hasn't opened won't: it's
//   asked for again at the next state, as a restore asks.
// - What's in a tile's box (draftChanged, either way) is kept here too: a tile whose view went with a lost session
//   comes back with it, and the app has it again.
// - A tile's chat Claude moved to a new id is asked for under that one, the tile keeping its place (movedTile); an open
//   tile whose chat says it has a new id (a new chat its first message started, one Claude moved) follows it at once,
//   the same view under the new key (tileMoved), the app's surface told (tileKey).
// - Its frame (area/Frame.tsx) shows what its chat says (its chat message: its name, state and the time its
//   state gives, its machine, whether it waits for you, its menu), each tile's own: one tile's chat changing draws no
//   other, and a message that changes nothing the frame shows draws nothing.
// - Show as a Card and Show in Full: the tile's form, kept with the layout (setCard).
// - Ctrl+W closes the tile with the keyboard, Ctrl+Tab and Ctrl+Shift+Tab move the keyboard through the tiles in
//   reading order (keys.mjs "close", "chats": the app's chat windows' keys, for the tiles of its dashboard's window).
// - The tree of splits, each a change of the layout the page makes (changeArea): a chat dropped in the area (a
//   row dragged: area/drag.ts) is put in its place (dropChat) and asked for as a tile (openPane tile, as Add to the
//   chat area), the chat it took the place of closed; a tile moved (its frame dragged), maximized, expanded (a
//   double-click on its frame), or opened in its own window (its chat's menu's act, the tile staying).
// - Restore: as the page starts, it asks for every tile the layout keeps, listed or not (an older chat, a hidden one:
//   by its bare id, as the tile keeps it); a tile whose first conversation answer is "missing" and whose chat no list
//   shows is dropped then, without a word (a restart's chats that are gone).

import { activate, addTile, type AreaSize, fullTile, type AreaState, type DropAt, dropChat, evenSplits, expandTile, GONE_LINE, isExpanded, maximize, movedTile, moveTile, rects, setCard, SIZE_MAX, tileChatOf, tileKey, tileRow, tilesOf, type TileHostMessage, type TilePageMessage, withoutTiles, withView } from "../../../core/src/shared/area";
import type { AgentId } from "../../../core/src/agents";
import { placeKeyOf, placeOfKey } from "../../../core/src/shared/model";
import { type ChatAgent, chatAgentOf, type ChatPage, type Draft, draftOf, type PaneChat, type PaneHostMessage, type PaneMessage } from "../../../core/src/shared/pane";
import type { ChatRef, WebviewMessage } from "../../../core/src/shared/types";
import { bindingMatches, bindingsOf } from "../../vendor/keys.mjs";
import { activeView, type ChatChannel } from "../chat/scope";
import { titleBar } from "../util/shell";
import { createStore, type Store } from "../util/store";
import { areaLayout, changeArea, newestState } from "./areaStore";
import { AREA_BAR, areaSizeIn, TITLE_BAR } from "./layout";

const MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
const CLOSE_KEYS = bindingsOf("close", "app"); // (Ctrl+W)
const CHATS_KEYS = bindingsOf("chats", "app"); // (Ctrl+Tab, then Ctrl+Shift+Tab: back)
const WAITING_MAX = 1000; // (what waits for a tile's view to listen, or to be seen, at most)
const NOTICE_MS = 8000;

// A tile whose view is drawn: its page's config, and n, a new one each time it opened (its view drawn anew)
export interface OpenTile { title: string; page: ChatPage; n: number }
export const openTiles: Store<ReadonlyMap<string, OpenTile>> = createStore<ReadonlyMap<string, OpenTile>>(new Map());

// The tiles whose chat is on a machine the core no longer shows (an SSH host taken off the list): gone, as a chat that
// is (an open one's view closed: tilesOnState); the tile says so, as a deleted chat's does (GoneNote: GONE_LINE),
// with its Close
export const goneTiles: Store<ReadonlySet<string>> = createStore<ReadonlySet<string>>(new Set());
export { GONE_LINE };

// Whose chat a tile's is, for its bar's icon: as its chat says it; till it does, its page's, else its key's agent
export function tileAgent(key: string, chat: PaneChat | null, page?: ChatPage): ChatAgent {
  return chatAgentOf(chat, page?.agent ?? { agent: placeOfKey(key).profileDir as AgentId | undefined });
}
function markGone(key: string, gone: boolean): void {
  if (goneTiles.get().has(key) === gone) return;
  const next = new Set(goneTiles.get());
  if (gone) next.add(key);
  else next.delete(key);
  goneTiles.set(next);
}

// A line the area shows for a moment (a tile it had no room for)
export const areaNotice: Store<{ text: string; n: number } | null> = createStore<{ text: string; n: number } | null>(null);

// A tile's chat as its frame shows it (its chat message's PaneChat: Frame.tsx reads its name, state, reason, the
// words and time of its state, its short words, when it was last active, its machine and whether its watcher reaches it,
// whether it asks you something, its menu): set only when one of those
// changes, so the rest of a chat message (what it's doing now, its tasks…) draws no frame. null: its view isn't open
const chats = new Map<string, Store<PaneChat | null>>();
export function tileChat(key: string): Store<PaneChat | null> {
  let store = chats.get(key);
  if (!store) {
    store = createStore<PaneChat | null>(null);
    chats.set(key, store);
  }
  return store;
}
const framed = (c: PaneChat) => JSON.stringify([c.name, c.chatId, c.host, c.state, c.shown ?? "", c.reason ?? "", c.stateText, c.stateShort, c.ago ?? "", c.watchTrouble ?? "", !!c.permission, c.menu]);
function frameChat(key: string, chat: PaneChat): void {
  const store = tileChat(key);
  const was = store.get();
  if (!was || framed(was) !== framed(chat)) store.set(chat);
}
// (a tile's chat as its pane said it while nobody sees the tile: its frame draws it once it's seen)
const heldChats = new Map<string, PaneChat>();

// (the way to the app: main.tsx's; none in a test)
let toTiles: (m: TilePageMessage) => void = () => undefined;
let toCore: (m: WebviewMessage) => void = () => undefined;
export function tilesTalkTo(tiles: (m: TilePageMessage) => void, core: (m: WebviewMessage) => void): void {
  toTiles = tiles;
  toCore = core;
}

// ---------------------------------------------------------------- each tile's channel

// What's in each tile's box, as its view or its other place last said (kept across its view going and coming back)
const drafts = new Map<string, Draft>();
const keepDraft = (key: string, m: { type: string }) => {
  const draft = m.type === "draftChanged" ? draftOf(m) : null;
  if (!draft) return;
  if (draft.text) drafts.set(key, draft);
  else drafts.delete(key);
};

interface Channel extends ChatChannel {
  heard: Set<(m: PaneHostMessage) => void>;
  waiting: PaneHostMessage[]; // (what came before its view listened, or while nobody sees it: drawn once it's seen)
  core: boolean; // (visible, as its surface last said)
  told: boolean; // (visible, as its view was last told: true till it's told otherwise, as a view starts)
  key: string; // (its tile's, now: a tile follows its chat to a new id, tileMoved)
}
const channels = new Map<string, Channel>();

function channelOf(key: string): Channel {
  let c = channels.get(key);
  if (c) return c;
  const made: Channel = {
    heard: new Set(), waiting: [], core: true, told: true, key,
    post: (m: PaneMessage) => {
      if (channels.get(made.key) !== made) return;
      keepDraft(made.key, m);
      toTiles({ type: "tile", key: made.key, m });
    },
    listen(fn) {
      made.heard.add(fn);
      tellVisible(made.key); // (seen or not as it starts: what waited for it drawn now, or once it's seen)
      if (made.told) drawWaiting(made);
      return () => void made.heard.delete(fn);
    },
  };
  channels.set(key, made);
  tileSeen(key).set(true);
  return made;
}

// A tile's channel, the same for as long as its view is drawn
export function tileChannel(key: string): ChatChannel {
  return channelOf(key);
}

// Whether a tile is seen now, as its view was last told (its card's row draws no newer state while it isn't: CardRow)
const seenTiles = new Map<string, Store<boolean>>();
export function tileSeen(key: string): Store<boolean> {
  let store = seenTiles.get(key);
  if (!store) {
    store = createStore(true);
    seenTiles.set(key, store);
  }
  return store;
}

// (kept for a view that isn't listening yet, or that nobody sees: of its chat and of a conversation read whole, the
// newest only; the rest in order, at most WAITING_MAX of them, the oldest going first: a tile can be unseen for hours)
const NEWEST_ONLY = new Set<string>(["chat", "conversation"]);
const newestOnly = (m: PaneHostMessage) => NEWEST_ONLY.has(m.type) && (m.type !== "conversation" || (m.answer as { ok?: boolean }).ok === true);
function deliver(key: string, m: PaneHostMessage): void {
  const c = channelOf(key);
  if (c.heard.size && c.told) {
    for (const fn of [...c.heard]) fn(m);
    return;
  }
  if (newestOnly(m)) c.waiting = c.waiting.filter((w) => w.type !== m.type);
  if (c.waiting.length >= WAITING_MAX) {
    const oldest = c.waiting.findIndex((w) => !newestOnly(w));
    c.waiting.splice(oldest >= 0 ? oldest : 0, 1);
  }
  c.waiting.push(m);
}

function drawWaiting(c: Channel): void {
  const waited = c.waiting;
  c.waiting = [];
  for (const m of waited) for (const fn of [...c.heard]) fn(m);
}

// A tile's view told whether it's seen: its surface's say, and the page's (it shows the tile now); seen again, what came
// meanwhile drawn (its frame's chat first)
function tellVisible(key: string): void {
  const c = channels.get(key);
  if (!c?.heard.size) return;
  const now = c.core && seenNow().has(key);
  if (now === c.told) return;
  c.told = now;
  tileSeen(key).set(now);
  for (const fn of [...c.heard]) fn({ type: "visible", visible: now });
  if (!now) return;
  const chat = heldChats.get(key);
  heldChats.delete(key);
  if (chat) frameChat(key, chat);
  drawWaiting(c);
}

// ---------------------------------------------------------------- what the app says

const asked = new Set<string>(); // (asked for, its tileOpen not come yet)
const closedAsked = new Set<string>(); // (asked for, then closed before its tileOpen came: that open is answered with tileClose)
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
  heldChats.delete(key);
  chats.get(key)?.set(null);
  if (openTiles.get().has(key)) setOpen(key, null);
}

// The area's size as it was last drawn; in the dashboard alone (where it isn't drawn: a tile added there shows it
// beside the dashboard) or never drawn yet, as it'll be beside the dashboard in a window of the "both" view's size (the
// app's, in the page's config, then the window's at rest in both: bothSizeIs)
let areaSize: AreaSize = { width: 0, height: 0 };
let bothSize: AreaSize = { width: 0, height: 0 };
export function areaSizeIs(size: AreaSize): void {
  if (size.width > 0 && size.height > 0) areaSize = size;
}
export function bothSizeIs(size: AreaSize): void {
  if (size.width > 0 && size.height > 0) bothSize = size;
}
// (neither known: no tile is too small, it scrolls)
const sizeNow = (): AreaSize => {
  // (the bar over the area: the window's own title bar, else the area's)
  const besideIt = bothSize.width > 0 ? areaSizeIn(bothSize, areaLayout.get(), titleBar ? TITLE_BAR : AREA_BAR) : null;
  if (areaLayout.get().view === "dashboard" && besideIt) return besideIt;
  return areaSize.width > 0 ? areaSize : besideIt ?? { width: SIZE_MAX, height: SIZE_MAX };
};
export const areaSizeNow = sizeNow;

export function gotTileMessage(m: TileHostMessage): void {
  // (said under a tile's key before it followed its chat to a new id, on its way as it did: its key now, tileMoved)
  const now = m.type !== "tileOpen" && "key" in m ? movedKeys.get(m.key) : undefined;
  if (now) m = { ...m, key: now } as TileHostMessage;
  switch (m.type) {
    case "tileOpen": {
      asked.delete(m.key);
      // (closed while its open was on its way: not put back, its surface closed again)
      if (closedAsked.delete(m.key)) return toTiles({ type: "tileClose", key: m.key });
      everAsked.add(m.key); // (open in this page's life: gone later, it says so, with Close)
      const layout = areaLayout.get();
      let next: AreaState | null = null;
      if (!tilesOf(layout).some((t) => t.key === m.key)) {
        const chat = tileChatOf(newestState.get(), m.key, m.title);
        const added = m.page.full ? fullTile(layout, chat, sizeNow(), (key) => drafts.has(key)) : addTile(layout, chat, sizeNow());
        if (added.refused) {
          // (said where it's seen: the dashboard alone shows the area beside it, the line at its foot)
          if (layout.view === "dashboard") changeArea(withView(layout, "both"));
          const n = ++opened;
          areaNotice.set({ text: added.refused, n });
          setTimeout(() => {
            if (areaNotice.get()?.n === n) areaNotice.set(null);
          }, NOTICE_MS);
          toTiles({ type: "tileClose", key: m.key });
          return;
        }
        next = added.area.view === "dashboard" ? withView(added.area, "both") : added.area;
      }
      // (one open already: drawn anew, its channel too). Open before the layout has it: the area drawn for it the
      // first time (the dashboard alone becoming both) asks for the tiles it has that aren't open, not this one
      // (asked twice, its focusReply was taken for a quiet one's)
      if (openTiles.get().has(m.key)) unmount(m.key);
      setOpen(m.key, { title: m.title, page: m.page, n: ++opened });
      if (next) {
        changeArea(next);
        // (the chat whose place it took, full: closed, as a drop's is)
        const kept = new Set(tilesOf(next).map((t) => t.key));
        for (const t of tilesOf(layout)) if (!kept.has(t.key)) closeTileHere(t.key);
      }
      // (its box as it was before its view went: a lost session's; the app has it again, for its window)
      const draft = drafts.get(m.key);
      if (draft) {
        deliver(m.key, { type: "draftChanged", ...draft });
        toTiles({ type: "tile", key: m.key, m: { type: "draftChanged", ...draft } });
      }
      break;
    }
    case "tile": {
      const said = m.m;
      if (!channels.has(m.key) && !openTiles.get().has(m.key)) return;
      // (its chat under another id now: a new chat that started, one Claude moved to a new id: the tile follows it)
      if (said.type === "chat" && said.chat.chatId && !said.chat.fresh) {
        const to = placeKeyOf(said.chat.host, said.chat.profileDir, said.chat.chatId);
        const moved = to === m.key ? "no" : tileMoved(m.key, to, said.chat);
        if (moved === "closed") return;
        if (moved === "moved") return gotTileMessage({ ...m, key: to });
      }
      // (a tile asked for as the page started: its first conversation says whether its chat is there; gone, and no list
      // shows it: a restart's chat that's gone, its tile dropped without a word)
      if (said.type === "conversation" && restoring.delete(m.key)) {
        const answer = said.answer as { ok: boolean; missing?: boolean };
        if (!answer.ok && answer.missing && !tileRow(newestState.get(), m.key)) return closeTileHere(m.key);
      }
      keepDraft(m.key, said);
      if (said.type === "chatActDone") chatActAnswered(said.id, said.ok === true);
      if (said.type === "chat") {
        // (nobody sees it: its frame draws it once it's seen)
        const c = channels.get(m.key);
        if (c?.heard.size && !c.told) heldChats.set(m.key, said.chat);
        else frameChat(m.key, said.chat);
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
      restoring.delete(m.key);
      unmount(m.key);
      break;
    case "tileSessionLost":
      // (the core went: what it was asked for and didn't open won't open; asked for again at the next state, as the
      // tiles whose views went with it are. What was asked meanwhile waits for the next session, the app's to give it)
      asked.clear();
      closedAsked.clear();
      break;
  }
}

// A state message: the tiles the layout has that aren't drawn are asked for (as the page starts, once the session's
// back), every one, listed or not: one no list shows (an older chat, a hidden one, one deleted meanwhile) by its bare
// id, as the tile keeps it (the core opens it so: its conversation says whether it's there). Each once the session has
// told its lists (a session just begun has none yet: a chat Claude moved to a new id is found under that one then), an
// SSH host's once that host's are in; and once till it opens or closes again. None before the area is first drawn (the
// page started in the dashboard alone: nothing of the tiles runs till you show the area). A tile asked for the first
// time in the page's life is a restart's (restoring: its first conversation says whether its chat is gone)
let drawn = false;
const everAsked = new Set<string>();
const restoring = new Set<string>();
export function tilesOnState(): void {
  if (!drawn) return;
  const state = newestState.get();
  if (!state?.status) return;
  for (const t of tilesOf(areaLayout.get())) {
    const host = t.chat.host;
    // (an open tile whose machine the core no longer shows (an SSH host taken off the list): the core keeps no pane
    // working for a host it doesn't show, so its view goes, its surface closed, and it says it's gone, with its Close;
    // its draft kept, for when its host is back)
    if (host && openTiles.get().has(t.key) && !state.hosts.some((h) => h.name === host)) {
      unmount(t.key);
      toTiles({ type: "tileClose", key: t.key });
      markGone(t.key, true);
      continue;
    }
    if (openTiles.get().has(t.key) || asked.has(t.key)) continue;
    // (its machine no longer one the core shows: gone, as a chat that is. A restart's: dropped without a word; one this
    // page showed: it says so, with its Close)
    if (host && !state.hosts.some((h) => h.name === host)) {
      if (everAsked.has(t.key)) markGone(t.key, true);
      else closeTileHere(t.key);
      continue;
    }
    markGone(t.key, false);
    if (host && !state.hosts.some((h) => h.name === host && h.result)) continue;
    const listed = tileRow(state, t.key);
    const chat = listed ?? t.chat;
    // (Claude moved it to a new id: the tile in its place under that one, its draft with it)
    const key = tileKey(chat);
    if (key !== t.key) {
      changeArea(movedTile(areaLayout.get(), t.key, chat));
      const draft = drafts.get(t.key);
      drafts.delete(t.key);
      if (draft) drafts.set(key, draft);
      if (openTiles.get().has(key) || asked.has(key)) continue;
    }
    if (!everAsked.has(key)) restoring.add(key);
    everAsked.add(key);
    asked.add(key);
    quiet.add(key);
    toCore({ type: "openPane", chat, tile: true, restore: true }); // (there already, as an ask that crossed a lost core: not brought up)
  }
}

// The area drawn the first time (ChatArea): its tiles asked for at once, if the session told the page its state already
export function areaDrawn(): void {
  if (drawn) return;
  drawn = true;
  if (newestState.get()) tilesOnState();
}

// The tiles in the order they were last active, the newest first: VS Code's mostRecentActiveGroups (EditorPart's
// doUpdateMostRecentActive puts a group first as it's made active, and takes it out as it goes). A closed active
// tile's place as the active one goes to the next of them (core/src/shared/area.ts closeTile)
let recentTiles: string[] = [];
function noteActive(): void {
  const a = areaLayout.get();
  const keys = new Set(tilesOf(a).map((t) => t.key));
  const next = recentTiles.filter((k) => keys.has(k) && k !== a.active);
  if (a.active !== null && keys.has(a.active)) next.unshift(a.active);
  recentTiles = next;
}

// A tile closed here: out of the layout (if it's still in it), the others in its place as VS Code's splitSizing "auto"
// has them at the area's size, the one last active before it the active one if it was; its view gone, its surface
// closed (its Pane), what it kept forgotten
function closeTileHere(key: string): void {
  noteActive();
  changeArea(withoutTiles(areaLayout.get(), new Set([key]), sizeNow(), recentTiles));
  if (asked.delete(key)) closedAsked.add(key);
  quiet.delete(key);
  restoring.delete(key);
  drafts.delete(key);
  markGone(key, false);
  unmount(key);
  // (what the page kept for it, forgotten: one entry per chat ever tiled would stay for the page's life)
  chats.delete(key);
  seenTiles.delete(key);
  everAsked.delete(key);
  renderIds.delete(key);
  for (const [was, now] of movedKeys) if (now === key) movedKeys.delete(was);
  toTiles({ type: "tileClose", key });
}

// A tile's chat under another id now (its chat message says so: a new chat's first message started it, Claude moved one
// to a new id): the tile follows it, in its place (movedTile), as what it is (its view, its channel, its frame's chat,
// its draft: the same, under the new key, so nothing of it is drawn anew), and the app's surface with it (tileKey); kept
// so, a restart finds it by that id. What comes under the key it had meanwhile is its (movedKeys). A tile of that chat
// there already: this one closes into it. "no": not a tile of the layout
const movedKeys = new Map<string, string>(); // (a key a tile had → its key now)
const renderIds = new Map<string, string>(); // (a tile's key → the key it was first drawn under: ChatArea's, tileRenderId)
export function tileRenderId(key: string): string {
  return renderIds.get(key) ?? key;
}
function tileMoved(from: string, to: string, chat: PaneChat): "moved" | "closed" | "no" {
  const layout = areaLayout.get();
  const all = tilesOf(layout);
  if (!all.some((t) => t.key === from)) return "no";
  if (all.some((t) => t.key === to)) {
    closeTileHere(from);
    return "closed";
  }
  const { host, chatId: id } = placeOfKey(to);
  const ref: ChatRef = tileRow(newestState.get(), to)
    ?? { key: id, sessionId: chat.sessionId || id, chatId: id, profileDir: chat.profileDir, name: chat.name, ...(host ? { host } : {}) };
  const move = <T>(map: Map<string, T>) => {
    if (!map.has(from)) return;
    map.set(to, map.get(from)!);
    map.delete(from);
  };
  const channel = channels.get(from);
  if (channel) channel.key = to;
  move(channels);
  move(chats);
  move(seenTiles);
  move(drafts);
  move(heldChats);
  for (const set of [asked, quiet, restoring, everAsked, closedAsked]) if (set.delete(from)) set.add(to);
  for (const w of windowActs.values()) if (w.key === from) w.key = to;
  renderIds.set(to, tileRenderId(from));
  renderIds.delete(from);
  for (const [was, now] of movedKeys) if (now === from) movedKeys.set(was, to);
  movedKeys.set(from, to);
  if (openTiles.get().has(from)) openTiles.set(new Map([...openTiles.get()].map(([k, v]) => [k === from ? to : k, v])));
  markGone(from, false);
  toTiles({ type: "tileKey", key: from, to }); // (the app's surface first: what the page tells next is under the new key)
  changeArea(movedTile(layout, from, ref));
  return "moved";
}

// Hide or Delete closed its chat (the core's closeTile, "<host>|<chat id>"): its tile closes, as if you had closed it
export function closeChatTile(key: string): void {
  if (tilesOf(areaLayout.get()).some((t) => t.key === key)) closeTileByYou(key);
}

// You closed a tile (its Close, Ctrl+W): closed here; the keyboard to the area's active one then (the one last active
// before it, if it was the active one), as VS Code's doRemoveEmptyGroup focuses its active group when one closes
export function closeTileByYou(key: string): void {
  const hadKeyboard = focusedTile() === key;
  closeTileHere(key);
  const next = areaLayout.get().active;
  if (hadKeyboard && next) setTimeout(() => focusTile(next, true), 0);
}

// ---------------------------------------------------------------- the tree of splits

// A chat dropped in the area (a row dragged: area/drag.ts): put in its place (dropChat: an empty area filled, a tile's
// edge split, its centre's chat swapped out, one already there moved), asked for as a tile as Open Side by Side asks
// (openPane tile: the core opens its pane, the app tells tileOpen, its view's drawn), the chat it took the place of
// closed. No room: the area as it was, and why (AREA_FULL); else null
export function dropOnArea(chat: ChatRef, at: DropAt): string | null {
  const before = areaLayout.get();
  const dropped = dropChat(before, chat, at, sizeNow());
  if (dropped.refused) return dropped.refused;
  if (dropped.area === before) return null;
  const key = tileKey(chat);
  const kept = new Set(tilesOf(dropped.area).map((t) => t.key));
  changeArea(dropped.area);
  for (const t of tilesOf(before)) if (!kept.has(t.key)) closeTileHere(t.key);
  if (openTiles.get().has(key)) setTimeout(() => focusTile(key, true), 0); // (moved: the keyboard in it, as VS Code's group dropped)
  else if (!asked.has(key)) {
    asked.add(key);
    closedAsked.delete(key);
    everAsked.add(key);
    toCore({ type: "openPane", chat, tile: true });
  }
  return null;
}

// A tile moved by its frame (area/drag.ts): moveTile's; the keyboard in it. No room: the area as it was, and why
export function moveTileTo(key: string, at: DropAt): string | null {
  const before = areaLayout.get();
  const moved = moveTile(before, key, at, sizeNow());
  if (moved.refused) return moved.refused;
  if (moved.area === before) return null;
  changeArea(moved.area);
  setTimeout(() => focusTile(key, true), 0);
  return null;
}

// A tile dragged out of the window (area/drag.ts): its chat opened in its own window and the tile closed, as VS Code
// 1.147 moves a group dragged out of its window into a window of its own (workbench.editor.dragToOpenWindow, true by
// default: onGroupDragEnd's transferToNewWindowAt, the group merged there and closed here, once the window exists). By
// its view's channel (its pane finds its chat by its id); a tile whose view isn't open, by its row as the page's newest
// state lists it; neither: nothing (there's nothing to open it with). The tile closes only on the act's success answer
// (chatActDone for its id); a failure or no answer (a demo chat, a lost core) leaves it where it is
const windowActs = new Map<number, { key: string; timer: ReturnType<typeof setTimeout> }>();
let windowActId = 1_000_000_000; // (past the menu's own ids: chat/ChatMenu.tsx counts from 1)
const WINDOW_ACT_WAIT_MS = 15000;
export function tileToOwnWindow(key: string): boolean {
  const id = ++windowActId;
  const c = channels.get(key);
  let row: ChatRef | null = null;
  if (!c) {
    row = tileRow(newestState.get(), key);
    if (!row) return false;
  }
  const timer = setTimeout(() => windowActs.delete(id), WINDOW_ACT_WAIT_MS);
  windowActs.set(id, { key, timer });
  if (c) c.post({ type: "chatAct", act: { act: "window" }, id });
  else toCore({ type: "chatAct", chat: row as ChatRef, act: { act: "window" }, id });
  return true;
}

// The core's answer to a chatAct (the page's own, or a tile's through its channel): a window act of a tile dragged out
// whose open took closes that tile
export function chatActAnswered(id: number, ok: boolean): void {
  const w = windowActs.get(id);
  if (!w) return;
  windowActs.delete(id);
  clearTimeout(w.timer);
  if (ok && tilesOf(areaLayout.get()).some((t) => t.key === w.key)) closeTileByYou(w.key);
}

// Maximize Tile, and again (or Unmaximize Tile) the area whole again: VS Code's Toggle Maximize Editor Group, the
// keyboard in the tile as its group's focused
export function toggleMaximize(key: string): void {
  const a = areaLayout.get();
  changeArea(a.maximized === key ? maximize(a, null) : maximize(a, key));
  setTimeout(() => focusTile(key, false), 0);
}

// A double-click on a tile's frame: VS Code's default for a double-click on a tab
// (workbench.editor.doubleClickTabToToggleEditorGroupSizes "expand", its toggleExpandGroup): the tile as large as it
// can be; once it is, every split shared evenly again (VS Code's arrangeGroups(EVEN): the whole grid)
export function toggleExpand(key: string): void {
  const a = areaLayout.get();
  const size = sizeNow();
  changeArea(isExpanded(a, key, size) ? evenSplits(a, key, size) : expandTile(a, key, size));
}

// Show as a Card, Show in Full (its frame's): the tile's form, in its place, kept with the layout. Its view is the same
// one either way (chat/ChatView.tsx form), so what's in its box and its pictures stay
export function setTileCard(key: string, card: boolean): void {
  changeArea(setCard(areaLayout.get(), key, card));
}

// ---------------------------------------------------------------- the keyboard and what's seen

// The tiles the page shows now
function seenNow(): Set<string> {
  const a = areaLayout.get();
  return a.view === "dashboard" ? new Set() : new Set(rects(a, { width: 1, height: 1 }).keys());
}

// The tile whose view has the keyboard (activeView), shown or not
function viewTile(): string | null {
  const id = activeView.get();
  if (id === null || typeof document === "undefined") return null;
  return document.querySelector(`[data-chat-view="${id}"]`)?.closest("[data-tile]")?.getAttribute("data-tile") ?? null;
}

// The tile with the keyboard: the one whose view does (activeView), and the page shows; null: none (the dashboard's
// part has it, or the tile isn't shown)
export function focusedTile(): string | null {
  const key = viewTile();
  return key !== null && seenNow().has(key) ? key : null;
}

// The keyboard in a tile: its reply box, or its view while it asks something (typing would answer it); move false: left
// where it is when it's in the tile already (brought up: opened there again, a notification)
export function focusTile(key: string, move = true): void {
  const tile = Array.from(document.querySelectorAll<HTMLElement>("[data-tile]")).find((el) => el.getAttribute("data-tile") === key);
  if (!tile || tile.hidden) return;
  if (!move && tile.contains(document.activeElement)) return;
  const box = tile.querySelector<HTMLTextAreaElement>("textarea.pane-reply");
  const view = tile.querySelector<HTMLElement>(".chat-view");
  if (box && !tileChat(key).get()?.permission) box.focus();
  else view?.focus();
}

// What the page shows of its tiles, told on each change; the tile the keyboard goes into made the area's active one
// (Open Side by Side splits it), only as it goes there: a tile an add, a reveal, a drop or a move made the active
// one stays so till the keyboard really goes to another (its view may not be there yet to take it). Made active, it's
// restored as VS Code restores a group it activates (activate: another maximized, the area whole again; at its minimum,
// expanded)
let toldView = "";
let lastFocused: string | null = null;
function tellView(): void {
  // (a tile the page no longer shows keeps no keyboard: hidden by the switch to the dashboard alone, Chromium blurs its
  // box with no relatedTarget, which its view's focusout leaves be; its keys, Ctrl+W and its commands are nobody's then)
  const held = viewTile();
  if (held !== null && !seenNow().has(held)) return activeView.set(null); // (told again)
  const focused = focusedTile();
  const a = areaLayout.get();
  const moved = focused !== lastFocused;
  lastFocused = focused;
  if (moved && focused && focused !== a.active && tilesOf(a).some((t) => t.key === focused)) return changeArea(activate(a, focused, sizeNow())); // (told again)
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
  areaLayout.subscribe(noteActive);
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
