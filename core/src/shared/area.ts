// The app's chat area (spec, "The chat area, colours and the chat menu"): the dashboard's window shows the dashboard,
// the chat area beside it, or the chat area alone (either part can be hidden, never both: three views, a fourth can't
// be). Chats you put there are tiles in a tree of splits, as VS Code's editor grid (Tasks 19c–21 fill it). Pure: the
// app's core keeps it (app/areaState.ts, the app's state file), the dashboard's page draws it
// (vscode/webview/area/), and what one says to the other is an AreaState (shared/app.ts appArea).
// - A tile is its chat's host and id (tileKey), never its name: a chat is its session id (spec, Rename), so two chats
//   of one name are two tiles, and a chat renamed keeps its tile.
// - A layout is kept only when it's a whole one (validArea): a split has two children or more, their shares summing
//   to 1; one tile per chat; maximized and active name a tile that's there.

import { chatRefOf, findPaneRow, recentRef } from "./model";
import type { ChatPage, PaneHostMessage, PaneMessage } from "./pane";
import type { ChatRef, ViewState } from "./types";

export type AreaView = "dashboard" | "both" | "area";

// The views in the order the toolbar's Switch Dashboard and Chat Area and Ctrl+B go through them (Q12)
export const AREA_VIEWS: readonly AreaView[] = ["dashboard", "both", "area"];

export interface AreaTile { key: string; chat: ChatRef; card: boolean } // card: the chat's card, else the whole Talpy Chat (Task 21)

// sizes: each child's share of its split, summing to 1; two children or more
export type AreaNode = { tile: AreaTile } | { split: "row" | "column"; sizes: number[]; children: AreaNode[] };

// dashWidth: the dashboard's width beside the area (its sash's); maximized, active: a tile's key
export interface AreaState { v: 1; view: AreaView; dashWidth: number; root: AreaNode | null; maximized: string | null; active: string | null }

// The dashboard alone (as before the area), 440 px wide beside an empty area, the first time (Q13: the dashboard
// window's own first width)
export const EMPTY_AREA: AreaState = { v: 1, view: "dashboard", dashWidth: 440, root: null, maximized: null, active: null };

// The dashboard beside the area is never narrower than VS Code 1.147's side bar can be (its SidebarPart's
// minimumWidth, 170, in workbench.desktop.main.js)
export const DASH_MIN = 170;

// The widest or tallest a window (and so the dashboard in it) is kept: larger than a screen could be
export const SIZE_MAX = 16384;

// spec: "a tile is at least about 280×160 px"
export const TILE_MIN = { width: 280, height: 160 };
export const AREA_FULL = "There's no room for another tile here: a tile is at least 280 × 160.";

export interface AreaSize { width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }

// A chat's tile: its host and id, never its name
export function tileKey(chat: ChatRef): string {
  return `${chat.host ?? ""}|${chat.chatId || chat.sessionId}`;
}

export function nextView(v: AreaView): AreaView {
  return AREA_VIEWS[(AREA_VIEWS.indexOf(v) + 1) % AREA_VIEWS.length];
}

// The area in another view, the rest as it is (the same area when it's in that view already)
export function withView(a: AreaState, view: AreaView): AreaState {
  return a.view === view ? a : { ...a, view };
}

// ---------------------------------------------------------------- a whole layout

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const SUM_SLACK = 1e-6; // (shares as floating point adds them: 0.1 + 0.2 + 0.7)

// A chat as a tile keeps it: the fields that find it (its row's key, ids, profile; its name for its frame)
function chatProblem(c: unknown): string | null {
  if (!isObject(c)) return "a tile has no chat";
  for (const field of ["key", "sessionId", "profileDir", "name"]) if (typeof c[field] !== "string") return `a tile's chat has no ${field}`;
  for (const field of ["host", "chatId"]) if (c[field] !== undefined && typeof c[field] !== "string") return `a tile's chat's ${field} isn't a name`;
  return null;
}

// What's wrong with a node, its tiles' keys added to keys (null: nothing)
function nodeProblem(node: unknown, keys: Set<string>): string | null {
  if (!isObject(node)) return "a part of the layout isn't one";
  if ("tile" in node) {
    const tile = node.tile;
    if (!isObject(tile)) return "a tile isn't one";
    const chat = chatProblem(tile.chat);
    if (chat) return chat;
    if (typeof tile.key !== "string" || tile.key !== tileKey(tile.chat as unknown as ChatRef)) return "a tile's key isn't its chat's";
    if (typeof tile.card !== "boolean") return "a tile is neither full nor a card";
    if (keys.has(tile.key)) return "two tiles of one chat";
    keys.add(tile.key);
    return null;
  }
  if (node.split !== "row" && node.split !== "column") return "a split goes neither across nor down";
  const { sizes, children } = node;
  if (!Array.isArray(children) || children.length < 2) return "a split with fewer than two children";
  if (!Array.isArray(sizes) || sizes.length !== children.length) return "a split's shares aren't one for each child";
  if (!sizes.every((s) => typeof s === "number" && Number.isFinite(s) && s > 0)) return "a split's share isn't one";
  if (Math.abs(sizes.reduce((sum: number, s: number) => sum + s, 0) - 1) > SUM_SLACK) return "a split's shares don't sum to 1";
  for (const child of children) {
    const problem = nodeProblem(child, keys);
    if (problem) return problem;
  }
  return null;
}

// What's wrong with a layout (null: nothing): the reason validArea refuses it, for the log
export function areaProblem(v: unknown): string | null {
  if (!isObject(v)) return "it isn't an object";
  if (v.v !== 1) return `version ${String(v.v)} isn't this app's`;
  if (typeof v.view !== "string" || !(AREA_VIEWS as readonly string[]).includes(v.view)) return `no view ${String(v.view)}`;
  if (typeof v.dashWidth !== "number" || !Number.isFinite(v.dashWidth) || v.dashWidth < DASH_MIN || v.dashWidth > SIZE_MAX) {
    return "the dashboard's width isn't one";
  }
  const keys = new Set<string>();
  if (v.root !== null) {
    const problem = nodeProblem(v.root, keys);
    if (problem) return problem;
  }
  for (const field of ["maximized", "active"]) {
    const key = v[field];
    if (key !== null && (typeof key !== "string" || !keys.has(key))) return `${field} isn't a tile of it`;
  }
  return null;
}

// The layout when it's a whole one (a copy of its own: only its fields), else null
export function validArea(v: unknown): AreaState | null {
  if (areaProblem(v) !== null) return null;
  const a = v as AreaState;
  return { v: 1, view: a.view, dashWidth: a.dashWidth, root: a.root === null ? null : copyNode(a.root), maximized: a.maximized, active: a.active };
}

function copyNode(node: AreaNode): AreaNode {
  if ("tile" in node) return { tile: { key: node.tile.key, chat: keptChat(node.tile.chat), card: node.tile.card } };
  return { split: node.split, sizes: [...node.sizes], children: node.children.map(copyNode) };
}

// What a tile keeps of its chat: what finds it again (its row's key, its ids, its account's profile, its host) and its
// name for its frame; never what changes as it runs (its process, state, folder, commands), which would rewrite the
// app's state with what's stale the moment it's kept (the core finds the rest by its id: DashboardPages' openPane)
export function keptChat(chat: ChatRef): ChatRef {
  return { key: chat.key, sessionId: chat.sessionId, ...(chat.chatId !== undefined ? { chatId: chat.chatId } : {}), profileDir: chat.profileDir,
           name: chat.name, ...(chat.host !== undefined ? { host: chat.host } : {}) };
}


// ---------------------------------------------------------------- tiles (Task 19c)

// The tiles, in reading order: a row's left to right, a column's top to bottom, each split's children in turn
export function tilesOf(a: AreaState): AreaTile[] {
  const out: AreaTile[] = [];
  const walk = (node: AreaNode) => {
    if ("tile" in node) out.push(node.tile);
    else node.children.forEach(walk);
  };
  if (a.root) walk(a.root);
  return out;
}

// A split's children's places along it, in whole pixels, with no gap: each one from where the shares before it end
function along(from: number, length: number, sizes: readonly number[]): { at: number; length: number }[] {
  let sum = 0;
  return sizes.map((share) => {
    const start = Math.round(from + sum * length);
    sum += share;
    const end = Math.round(from + sum * length);
    return { at: start, length: end - start };
  });
}

function place(node: AreaNode, r: Rect, out: Map<string, Rect>): void {
  if ("tile" in node) {
    out.set(node.tile.key, r);
    return;
  }
  const row = node.split === "row";
  const parts = along(row ? r.x : r.y, row ? r.width : r.height, node.sizes);
  node.children.forEach((child, i) => place(child, row ? { x: parts[i].at, y: r.y, width: parts[i].length, height: r.height }
                                                       : { x: r.x, y: parts[i].at, width: r.width, height: parts[i].length }, out));
}

// Each tile shown and its place in the area (its top left corner at 0, 0), in whole pixels, in reading order; one
// maximized: it alone, the whole area (the others aren't shown)
export function rects(a: AreaState, size: AreaSize): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const whole: Rect = { x: 0, y: 0, width: Math.max(0, Math.round(size.width)), height: Math.max(0, Math.round(size.height)) };
  if (!a.root) return out;
  if (a.maximized !== null && tilesOf(a).some((t) => t.key === a.maximized)) {
    out.set(a.maximized, whole);
    return out;
  }
  place(a.root, whole, out);
  return out;
}

// The path to a tile: the child indexes from the root (null: not there)
function pathOf(node: AreaNode, key: string): number[] | null {
  if ("tile" in node) return node.tile.key === key ? [] : null;
  for (let i = 0; i < node.children.length; i++) {
    const below = pathOf(node.children[i], key);
    if (below) return [i, ...below];
  }
  return null;
}

// The node at path, made anew by change (the rest shared)
function changedAt(node: AreaNode, path: readonly number[], change: (n: AreaNode) => AreaNode): AreaNode {
  if (!path.length || "tile" in node) return change(node);
  const [i, ...rest] = path;
  return { ...node, children: node.children.map((child, k) => (k === i ? changedAt(child, rest, change) : child)) };
}

function nodeAt(node: AreaNode, path: readonly number[]): AreaNode {
  return path.reduce((n, i) => ("tile" in n ? n : n.children[i]), node);
}

// A chat put in the area (Add to the chat area): an empty area takes it whole; else the active tile (none: the last in
// reading order) splits to the right, the two sharing its place half and half (in its row beside it when it's in one,
// else a row of the two in its place, as a drop on a tile's edge splits it: Task 20). Its chat as a tile keeps it
// (keptChat). It's the active tile then, the area shown whole (none maximized). A chat already in it: the area as it
// is (revealing it is the page's). No room (either half would be under TILE_MIN at this size): refused with AREA_FULL,
// the area as it was
export function addTile(a: AreaState, chat: ChatRef, size: AreaSize): { area: AreaState; refused?: string } {
  const key = tileKey(chat);
  const tile: AreaNode = { tile: { key, chat: keptChat(chat), card: false } };
  if (!a.root) return { area: { ...a, root: tile, maximized: null, active: key } };
  const all = tilesOf(a);
  if (all.some((t) => t.key === key)) return { area: a };
  const target = a.active !== null && all.some((t) => t.key === a.active) ? a.active : all[all.length - 1].key;
  const at = rects({ ...a, maximized: null }, size).get(target)!;
  if (Math.floor(at.width / 2) < TILE_MIN.width || at.height < TILE_MIN.height) return { area: a, refused: AREA_FULL };
  const path = pathOf(a.root, target)!;
  const parentPath = path.slice(0, -1);
  const parent = path.length ? nodeAt(a.root, parentPath) : null;
  let root: AreaNode;
  if (parent && !("tile" in parent) && parent.split === "row") {
    const i = path[path.length - 1];
    root = changedAt(a.root, parentPath, (n) => {
      const split = n as Extract<AreaNode, { split: string }>;
      const half = split.sizes[i] / 2;
      return { split: "row", sizes: [...split.sizes.slice(0, i), half, half, ...split.sizes.slice(i + 1)],
               children: [...split.children.slice(0, i + 1), tile, ...split.children.slice(i + 1)] };
    });
  } else {
    root = changedAt(a.root, path, (n) => ({ split: "row", sizes: [0.5, 0.5], children: [n, tile] }));
  }
  return { area: { ...a, root, maximized: null, active: key } };
}

// A split's children with one of them taken out: its share to the others, each in proportion; null: none left. A
// child left alone takes the split's place
function without(node: AreaNode, key: string): AreaNode | null {
  if ("tile" in node) return node.tile.key === key ? null : node;
  const kept: { child: AreaNode; size: number }[] = [];
  node.children.forEach((child, i) => {
    const left = without(child, key);
    if (left) kept.push({ child: left, size: node.sizes[i] });
  });
  if (!kept.length) return null;
  if (kept.length === 1) return kept[0].child;
  const total = kept.reduce((sum, k) => sum + k.size, 0);
  // (a child that's a split of the same way joins this one, its shares within the share it had: one tree for one layout)
  const children: AreaNode[] = [];
  const sizes: number[] = [];
  for (const k of kept) {
    const share = k.size / total;
    if (!("tile" in k.child) && k.child.split === node.split && !node.children.includes(k.child)) {
      k.child.children.forEach((c, j) => {
        children.push(c);
        sizes.push(share * (k.child as Extract<AreaNode, { split: string }>).sizes[j]);
      });
    } else {
      children.push(k.child);
      sizes.push(share);
    }
  }
  return { split: node.split, sizes, children };
}

// A tile closed: the others fill its place, its share to its siblings, each in proportion (a split left with one child:
// that child in its place). It was maximized: none is now; the active one: the tile before it in reading order (none
// before: the next). The last one: an empty area. One not there: the area as it is
export function closeTile(a: AreaState, key: string): AreaState {
  if (!a.root) return a;
  const all = tilesOf(a);
  const at = all.findIndex((t) => t.key === key);
  if (at < 0) return a;
  const root = without(a.root, key);
  const near = all[at - 1] ?? all[at + 1];
  return {
    ...a, root,
    maximized: a.maximized === key || !root ? null : a.maximized,
    active: !root ? null : a.active === key ? near.key : a.active,
  };
}

// A tile's chat (its key: tileKey's "<host>|<chat id>") as the state lists it, by its id as a tile is, as Talpy Chat's
// panes find theirs (findPaneRow): its running chat's row, else its recent or starred line, one Claude moved to a new
// id found under that (its key then another: movedTile); kept as a tile keeps it. null: no list shows it now
export function tileRow(state: Pick<ViewState, "status" | "hosts"> | null, key: string): ChatRef | null {
  const at = key.indexOf("|");
  const host = key.slice(0, Math.max(0, at));
  const id = key.slice(at + 1);
  if (!state || (host && !state.hosts.some((h) => h.name === host))) return null;
  const { session, recent } = findPaneRow(state, host, id);
  return session ? keptChat(chatRefOf(session, host || undefined)) : recent ? keptChat(recentRef(recent, host || undefined)) : null;
}

// A tile's chat found under another key (Claude moved it to a new id): the tile keeps its place, by its chat's key now
// (maximized and active with it); a tile of that key there already, this one closes into it. The same key: as it is
export function movedTile(a: AreaState, from: string, chat: ChatRef): AreaState {
  const to = tileKey(chat);
  if (to === from || !tilesOf(a).some((t) => t.key === from)) return a;
  if (tilesOf(a).some((t) => t.key === to)) return closeTile(a, from);
  const rekey = (node: AreaNode): AreaNode => ("tile" in node
    ? (node.tile.key === from ? { tile: { key: to, chat: keptChat(chat), card: node.tile.card } } : node)
    : { ...node, children: node.children.map(rekey) });
  return { ...a, root: a.root && rekey(a.root), maximized: a.maximized === from ? to : a.maximized, active: a.active === from ? to : a.active };
}

// ... else one of that id with name (its window's title: a chat no list shows)
export function tileChatOf(state: Pick<ViewState, "status" | "hosts"> | null, key: string, name: string): ChatRef {
  const at = key.indexOf("|");
  const host = key.slice(0, Math.max(0, at));
  const id = key.slice(at + 1);
  return tileRow(state, key) ?? { key: id, sessionId: id, chatId: id, profileDir: "", name, ...(host ? { host } : {}) };
}

// The app's main process (AppTiles) to the dashboard's page: a tile's chat opened (its page's config, as a chat
// window's: ChatPage, tile), what its Pane posts to it, brought up (Add to the chat area again, a notification), closed
// (the core closed its pane: the session went)
export type TileHostMessage =
  | { type: "tileOpen"; key: string; title: string; page: ChatPage } | { type: "tile"; key: string; m: PaneHostMessage }
  | { type: "tileReveal"; key: string } | { type: "tileClose"; key: string };

// The dashboard's page to AppTiles, never the session: what a tile's view says, which tiles it shows and which one has
// the keyboard (on every change of the view or the focus), and a tile you closed
export type TilePageMessage =
  | { type: "tile"; key: string; m: PaneMessage } | { type: "tileView"; seen: string[]; focused: string | null }
  | { type: "tileClose"; key: string };

// One of those (each checked: what it carries for a tile's view, the tile's surface checks as the core's Pane does)
export function isTilePageMessage(m: unknown): m is TilePageMessage {
  if (!isObject(m)) return false;
  if (m.type === "tile") return typeof m.key === "string" && isObject(m.m) && typeof m.m.type === "string";
  if (m.type === "tileView") {
    return Array.isArray(m.seen) && m.seen.every((k) => typeof k === "string") && (m.focused === null || typeof m.focused === "string");
  }
  return m.type === "tileClose" && typeof m.key === "string";
}
