// The app's chat area: the dashboard's window shows the dashboard,
// the chat area beside it, or the chat area alone (either part can be hidden, never both: three views, a fourth can't
// be). Chats you put there are tiles in a tree of splits, as VS Code's editor grid. Pure: the
// app's core keeps it (app/areaState.ts, the app's state file), the dashboard's page draws it
// (vscode/webview/area/), and what one says to the other is an AreaState (shared/app.ts appArea).
// - A tile is its chat's host and id (tileKey), never its name: a chat is its session id, so two chats
//   of one name are two tiles, and a chat renamed keeps its tile. Another coding agent's chat with its profile too: a
//   claude-acp chat has the id of the Claude chat it is, and each is a tile of its own.
// - A layout is kept only when it's a whole one (validArea): a split has two children or more, their shares summing
//   to 1; one tile per chat; maximized and active name a tile that's there.

import { chatRefOf, findPaneRow, placeKeyOf, placeOfKey, recentRef } from "./model";
import type { ChatPage, PaneHostMessage, PaneMessage } from "./pane";
import type { ChatRef, Group, RecentChat, Session, ViewState } from "./types";

export type AreaView = "dashboard" | "both" | "area";

// The views in the order the toolbar's Switch Dashboard and Chat Area and Ctrl+B go through them
export const AREA_VIEWS: readonly AreaView[] = ["dashboard", "both", "area"];

export interface AreaTile { key: string; chat: ChatRef; card: boolean } // card: the chat's card, else the whole Talpy Chat

// sizes: each child's share of its split, summing to 1; two children or more
export type AreaNode = { tile: AreaTile } | { split: "row" | "column"; sizes: number[]; children: AreaNode[] };

// dashWidth: the dashboard's width beside the area (its sash's); maximized, active: a tile's key
export interface AreaState { v: 1; view: AreaView; dashWidth: number; root: AreaNode | null; maximized: string | null; active: string | null }

// The dashboard alone (as before the area), 440 px wide beside an empty area, the first time (the dashboard
// window's own first width)
export const EMPTY_AREA: AreaState = { v: 1, view: "dashboard", dashWidth: 440, root: null, maximized: null, active: null };

// The dashboard beside the area is never narrower than VS Code 1.147's side bar can be (its SidebarPart's
// minimumWidth, 170, in workbench.desktop.main.js)
export const DASH_MIN = 170;

// The widest or tallest a window (and so the dashboard in it) is kept: larger than a screen could be
export const SIZE_MAX = 16384;

// A tile is at least about 280×160 px
export const TILE_MIN = { width: 280, height: 160 };
export const AREA_FULL = "There's no room for another tile here: a tile is at least 280 × 160.";
// A tile's chat that's gone (deleted: its conversation missing while the area runs; or the machine it runs on off the
// list): the tile says so, with a Close button
export const GONE_LINE = "This chat is gone.";

export interface AreaSize { width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }

// A chat's tile: its host and id, never its name: "<host>|<chat id>", another agent's "<host>|<profile>|<chat id>"
// (placeKeyOf, as its panes and windows are)
export function tileKey(chat: ChatRef): string {
  return placeKeyOf(chat.host, chat.profileDir, chat.chatId || chat.sessionId);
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


// ---------------------------------------------------------------- tiles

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

// A chat put in the area beside the others (Open side by side; Open chats in "area"): an empty area takes it whole; else the active tile (none: the last in
// reading order) splits to the right, as a drop on a tile's right edge splits it (splitAt: VS Code's splitSizing
// "auto"). Its chat as a tile keeps it (keptChat). It's the active tile then, the area shown whole (none maximized);
// the tile split expanded, the new one is expanded in its turn (VS Code's addGroup). A chat already in it: the area as
// it is (revealing it is the page's). No room (a tile of the split would be under TILE_MIN at this size): refused with
// AREA_FULL, the area as it was
export function addTile(a: AreaState, chat: ChatRef, size: AreaSize): { area: AreaState; refused?: string } {
  const key = tileKey(chat);
  const tile: AreaNode = { tile: { key, chat: keptChat(chat), card: false } };
  if (!a.root) return { area: { ...a, root: tile, maximized: null, active: key } };
  const all = tilesOf(a);
  if (all.some((t) => t.key === key)) return { area: a };
  const target = a.active !== null && all.some((t) => t.key === a.active) ? a.active : all[all.length - 1].key;
  return addedBeside(a, target, "right", tile, size);
}

// A chat Open chats in shows in full (the app's default; a chat menu's Open in the chat area), as VS Code opens a file in
// the editor group you were in last: an empty area takes it whole; else it takes the place of the chat of the tile you
// see whole (the maximized one), or else the active one (none: the last in reading order), as a drop on that tile's
// centre (dropChat), that chat leaving the area. A tile whose box has text you haven't sent (keeps: the page's drafts)
// keeps its chat: the new one goes beside it, as addTile (no room: refused with AREA_FULL). A chat already in it: the
// area as it is (revealing it is the page's)
export function fullTile(a: AreaState, chat: ChatRef, size: AreaSize, keeps: (key: string) => boolean = () => false): { area: AreaState; refused?: string } {
  const all = tilesOf(a);
  if (!a.root || all.some((t) => t.key === tileKey(chat))) return addTile(a, chat, size);
  const has = (key: string | null): key is string => key !== null && all.some((t) => t.key === key);
  const target = has(a.maximized) ? a.maximized : has(a.active) ? a.active : all[all.length - 1].key;
  if (keeps(target)) return addTile(a, chat, size);
  return dropChat(a, chat, { tile: target, edge: "center" }, size);
}

// added (a new tile) put on edge of the tile target, as VS Code's EditorPart.addGroup puts a group: its grid's addView
// with the split sizing (splitAt), then, when the target was expanded (two tiles or more), the new one expanded
// (`c&&this.arrangeGroups(1,r)`, 1: GroupsArrangement.EXPAND). The active tile, the area whole; no room: refused
function addedBeside(a: AreaState, target: string, edge: Exclude<DropEdge, "center">, added: AreaNode & { tile: AreaTile }, size: AreaSize):
  { area: AreaState; refused?: string } {
  const root = a.root && splitAt(a.root, pathOf(a.root, target)!, edge, added, size);
  if (!root) return { area: a, refused: AREA_FULL };
  const next: AreaState = { ...a, root, maximized: null, active: added.tile.key };
  return { area: tilesOf(a).length > 1 && isExpanded(a, target, size) ? expandTile(next, added.tile.key, size) : next };
}

type Split = Extract<AreaNode, { split: string }>;

// VS Code 1.147 adds and removes editor groups with workbench.editor.splitSizing "auto", its default (the editor
// options' splitSizing:"auto"; EditorPart's getSplitSizingStyle: Sizing.Auto; workbench.desktop.main.js): a split whose
// children are all within 2 px of each other (SplitView's areViewsDistributed: `t-e>2` is not) is shared evenly again
// as one comes or goes (Sizing.Distribute: distributeViewSizes, each clamped to its minimum); else one added halves the
// one it's put beside (Sizing.Split: getViewSize(index)/2, the target giving it up), and one removed gives its room to
// the one before it, or after it when it was first (Grid.removeView: `eu.Auto(r===0?1:r-1)`, then the view at that
// index takes `i.size+=n.size`). size null: a layout's shares alone, even when they're equal (as evenSplits leaves them)
const DISTRIBUTED_PX = 2;
function distributed(node: Split, r: Rect | null): boolean {
  const lengths = r ? partsOf(node, r).map((p) => (node.split === "row" ? p.width : p.height)) : node.sizes;
  return Math.max(...lengths) - Math.min(...lengths) <= (r ? DISTRIBUTED_PX : 1e-9);
}
// A split's children shared evenly at length (none under its minimum: the others share the rest), as VS Code's
// distributeViewSizes; null: too small for them all at their minimum. No length: equal shares
function evenShares(node: Split, length: number | null): number[] | null {
  const ones = node.children.map(() => 1);
  return length === null ? sharesOf(ones) : clampedShares(node, length, ones);
}
const lengthOf = (node: Split, r: Rect) => (node.split === "row" ? r.width : r.height);

// The node at path split on edge with added, at size, VS Code's splitSizing "auto" (above). When its parent split runs
// that way (a row for left and right, a column for top and bottom) added goes in beside it there: an even split shared
// evenly again, each at least its minimum; else the node's share halved, both halves at least TILE_MIN. Otherwise a
// split of the two takes its place, half and half (VS Code's grid adds a group beside another the same way: in its
// branch when the branch runs that way, else a new branch of the two, whose one child is even). null: no room
function splitAt(root: AreaNode, path: readonly number[], edge: Exclude<DropEdge, "center">, added: AreaNode, size: AreaSize): AreaNode | null {
  const way: Split["split"] = edge === "left" || edge === "right" ? "row" : "column";
  const before = edge === "left" || edge === "top";
  const parentPath = path.slice(0, -1);
  const parent = path.length ? nodeAt(root, parentPath) : null;
  if (parent && !("tile" in parent) && parent.split === way) {
    const i = path[path.length - 1];
    const r = rectAt(root, parentPath, size);
    const children = [...parent.children];
    children.splice(before ? i : i + 1, 0, added);
    if (distributed(parent, r)) {
      const across = way === "row" ? r.height >= TILE_MIN.height : r.width >= TILE_MIN.width;
      const sizes = evenShares({ split: way, sizes: [], children }, lengthOf(parent, r));
      return sizes && across ? changedAt(root, parentPath, () => ({ split: way, sizes, children })) : null;
    }
    if (!roomToSplit(rectAt(root, path, size), edge)) return null;
    const half = parent.sizes[i] / 2;
    return changedAt(root, parentPath, () => ({ split: way, sizes: [...parent.sizes.slice(0, i), half, half, ...parent.sizes.slice(i + 1)], children }));
  }
  if (!roomToSplit(rectAt(root, path, size), edge)) return null;
  return changedAt(root, path, (n) => ({ split: way, sizes: [0.5, 0.5], children: before ? [added, n] : [n, added] }));
}

// Whether a tile at r has room to be split on edge: both halves at least TILE_MIN (the smaller half: its place's half,
// rounded down, as rects() places whole pixels)
function roomToSplit(r: Rect, edge: Exclude<DropEdge, "center">): boolean {
  return edge === "left" || edge === "right"
    ? Math.floor(r.width / 2) >= TILE_MIN.width && r.height >= TILE_MIN.height
    : Math.floor(r.height / 2) >= TILE_MIN.height && r.width >= TILE_MIN.width;
}

// The layout with one tile taken out (r: the node's place, null with no size), VS Code's splitSizing "auto" (above):
// from its split, an even split shared evenly again (as it can be: equal shares when it's too small for them all at
// their minimum), else its share to the one before it, or after it when it was first. A split left with one child: that
// child in its place, with the split's share (VS Code's GridView.removeView folds it so, the sizes around it as they
// were; a split of the same way as the one it's in joins it, its shares within that share: one tree for one layout).
// null: none left; the node itself: the tile isn't in it
function without(node: AreaNode, key: string, r: Rect | null): AreaNode | null {
  if ("tile" in node) return node.tile.key === key ? null : node;
  const at = node.children.findIndex((c) => "tile" in c && c.tile.key === key);
  if (at >= 0) {
    const children = node.children.filter((_, i) => i !== at);
    if (children.length === 1) return children[0];
    if (distributed(node, r)) return { split: node.split, sizes: evenShares({ ...node, children }, r && lengthOf(node, r)) ?? sharesOf(children.map(() => 1)), children };
    const to = at === 0 ? 1 : at - 1;
    const sizes = node.sizes.map((s, i) => (i === to ? s + node.sizes[at] : s)).filter((_, i) => i !== at);
    return { split: node.split, sizes, children };
  }
  const parts = r ? partsOf(node, r) : null;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    const left = without(child, key, parts ? parts[i] : null);
    if (left === child) continue;
    if (left && !("tile" in left) && left.split === node.split) {
      // (folded into a split of this way: its children join this one)
      return { split: node.split, sizes: [...node.sizes.slice(0, i), ...left.sizes.map((s) => s * node.sizes[i]), ...node.sizes.slice(i + 1)],
               children: [...node.children.slice(0, i), ...left.children, ...node.children.slice(i + 1)] };
    }
    return { ...node, children: node.children.map((c, k) => (k === i ? left! : c)) };
  }
  return node;
}

// A tile closed at size (none: its shares alone): the others fill its place as VS Code's splitSizing "auto" has them
// (without). It was maximized: none is now. It was the active one: the one most recently active before it (recent: the
// page's order of the tiles last active, the newest first; VS Code's doRemoveEmptyGroup activates
// getGroups(MOST_RECENTLY_ACTIVE)[1]), none known the tile before it in reading order (none before: the next). The last
// one: an empty area. One not there: the area as it is
export function closeTile(a: AreaState, key: string, size?: AreaSize, recent: readonly string[] = []): AreaState {
  if (!a.root) return a;
  const all = tilesOf(a);
  const at = all.findIndex((t) => t.key === key);
  if (at < 0) return a;
  const root = without(a.root, key, size ? wholeOf(size) : null);
  const near = recent.find((k) => k !== key && all.some((t) => t.key === k)) ?? (all[at - 1] ?? all[at + 1])?.key;
  return {
    ...a, root,
    maximized: a.maximized === key || !root ? null : a.maximized,
    active: !root ? null : a.active === key ? near ?? null : a.active,
  };
}

// ---------------------------------------------------------------- the tree of splits

// Where a drop goes: into an empty area, or on a tile, on one of its edges (a split on that side) or its centre (the
// two chats swapped)
export type DropEdge = "left" | "right" | "top" | "bottom" | "center";
export type DropAt = { empty: true } | { tile: string; edge: DropEdge };

// Where on a tile at r (its chat's view, under its frame, as VS Code's overlay covers its group's editor under its
// tabs) a drop at x, y goes: VS Code 1.147's editor drop overlay (EditorDropTarget's positionOverlay, and the function
// it asks for the split's way, workbench.desktop.main.js), with its default openSideBySideDirection "right":
// - the centre (into that group) inside the edges: dragging an editor (a chat from the dashboard), 10% of the tile's
//   width and 10% of its height; dragging a group (tile: a tile by its frame), 30% of its width and 10% of its height;
// - outside them, by thirds of its width: its left third, the left; its right third, the right; between, above half
//   its height the top, else the bottom.
export function dropEdgeAt(r: Rect, x: number, y: number, tile = false): DropEdge {
  const [px, py, w, h] = [x - r.x, y - r.y, r.width, r.height];
  const edgeW = w * (tile ? 0.3 : 0.1);
  const edgeH = h * 0.1;
  if (px > edgeW && px < w - edgeW && py > edgeH && py < h - edgeH) return "center";
  const third = w / 3;
  return px < third ? "left" : px > third * 2 ? "right" : py < h / 2 ? "top" : "bottom";
}

// The least a part of the layout can be: a tile TILE_MIN; a row its children's widths side by side and the tallest's
// height; a column the other way (as VS Code's grid sums its branches' minimums)
function minOf(node: AreaNode): AreaSize {
  if ("tile" in node) return TILE_MIN;
  const mins = node.children.map(minOf);
  const sum = (k: keyof AreaSize) => mins.reduce((s, m) => s + m[k], 0);
  const max = (k: keyof AreaSize) => Math.max(...mins.map((m) => m[k]));
  return node.split === "row" ? { width: sum("width"), height: max("height") } : { width: max("width"), height: sum("height") };
}
const minAlong = (node: AreaNode, way: Split["split"]) => (way === "row" ? minOf(node).width : minOf(node).height);

// The whole area at size, in whole pixels
const wholeOf = (size: AreaSize): Rect => ({ x: 0, y: 0, width: Math.max(0, Math.round(size.width)), height: Math.max(0, Math.round(size.height)) });

// A split's children's places within r (as place() puts them)
function partsOf(node: Split, r: Rect): Rect[] {
  const row = node.split === "row";
  return along(row ? r.x : r.y, row ? r.width : r.height, node.sizes)
    .map((p) => (row ? { x: p.at, y: r.y, width: p.length, height: r.height } : { x: r.x, y: p.at, width: r.width, height: p.length }));
}

// The place of the node at path, at size (none maximized)
function rectAt(root: AreaNode, path: readonly number[], size: AreaSize): Rect {
  let node = root;
  let r = wholeOf(size);
  for (const i of path) {
    if ("tile" in node) break;
    r = partsOf(node, r)[i];
    node = node.children[i];
  }
  return r;
}

// Shares of a split's length from its children's lengths: each its part, summing to 1 (the last one what's left, so
// floating point adds them to 1)
function sharesOf(lengths: readonly number[]): number[] {
  const total = lengths.reduce((s, l) => s + l, 0);
  const shares = lengths.map((l) => l / total);
  shares[shares.length - 1] = 1 - shares.slice(0, -1).reduce((s, l) => s + l, 0);
  return shares;
}

// A chat dropped in the area (VS Code's grid where it does the same):
// - into an empty area: it fills it;
// - on a tile's edge: that tile splits on that side, the two sharing its place half and half (splitAt), refused with
//   AREA_FULL when either half would be under TILE_MIN at the area's size now (the area as it was);
// - on a tile's centre: the chat takes that tile's place, the tile's chat leaving the area (one chat per tile: the two
//   swap places, the dashboard's for the area's);
// - a chat that's in the area already: its tile moves there (moveTile).
// The dropped chat's tile is full (card: false) and the active one. An edge drop shows the area whole (none maximized,
// as VS Code's grid leaves a maximized group when one is added); a centre drop on the maximized tile keeps the place
// maximized, the new chat in it
export function dropChat(a: AreaState, chat: ChatRef, at: DropAt, size: AreaSize): { area: AreaState; refused?: string } {
  const key = tileKey(chat);
  if (tilesOf(a).some((t) => t.key === key)) return moveTile(a, key, at, size);
  const tile: AreaNode = { tile: { key, chat: keptChat(chat), card: false } };
  if ("empty" in at) return a.root ? { area: a } : { area: { ...a, root: tile, maximized: null, active: key } };
  const path = a.root ? pathOf(a.root, at.tile) : null;
  if (!a.root || !path) return { area: a };
  if (at.edge === "center") {
    return { area: { ...a, root: changedAt(a.root, path, () => tile), maximized: a.maximized === at.tile ? key : a.maximized, active: key } };
  }
  return addedBeside(a, at.tile, at.edge, tile as AreaNode & { tile: AreaTile }, size);
}

// A tile moved (dragged by its frame, or its chat dropped again), as VS Code's EditorPart.moveGroup moves a group (its
// grid's moveView, with the split sizing):
// - on another tile's edge the way their split runs, in the same split: it moves along it, keeping its share and the
//   others theirs (Grid.moveView: `Ki(a,p)?this.gridview.moveView(a,c,h)`, the view out and back at its size); there
//   already: nothing;
// - on another tile's edge elsewhere: out of its place as a tile closed (without), then that tile splits there, as
//   dropChat (splitAt); no room: refused with AREA_FULL, the area as it was;
// - on another tile's centre: the two swap places, each with its full or card;
// - on itself, or into an area that isn't empty: nothing (VS Code shows no overlay for a group over itself).
// It's the active tile then; an edge drop shows the area whole, a swap with the maximized tile keeps the place
// maximized, the moved tile in it
export function moveTile(a: AreaState, key: string, at: DropAt, size: AreaSize): { area: AreaState; refused?: string } {
  const all = tilesOf(a);
  const moving = all.find((t) => t.key === key);
  if (!a.root || !moving || "empty" in at || at.tile === key) return { area: a };
  const target = all.find((t) => t.key === at.tile);
  if (!target) return { area: a };
  if (at.edge === "center") {
    const swap = (node: AreaNode): AreaNode => ("tile" in node
      ? (node.tile.key === key ? { tile: target } : node.tile.key === target.key ? { tile: moving } : node)
      : { ...node, children: node.children.map(swap) });
    return { area: { ...a, root: swap(a.root), maximized: a.maximized === target.key ? key : a.maximized === key ? target.key : a.maximized, active: key } };
  }
  const from = pathOf(a.root, key)!;
  const to = pathOf(a.root, target.key)!;
  const way: Split["split"] = at.edge === "left" || at.edge === "right" ? "row" : "column";
  const parentPath = from.slice(0, -1);
  const parent = nodeAt(a.root, parentPath);
  if (!("tile" in parent) && parent.split === way && to.length === from.length && to.slice(0, -1).every((v, k) => v === parentPath[k])) {
    // (along its own split: its child and share moved to the target's side)
    const i = from[from.length - 1];
    const order = parent.children.map((_, k) => k).filter((k) => k !== i);
    const t = order.indexOf(to[to.length - 1]);
    order.splice(at.edge === "left" || at.edge === "top" ? t : t + 1, 0, i);
    if (order.every((k, n) => k === n)) return { area: a };
    const root = changedAt(a.root, parentPath, () => ({ split: way, sizes: order.map((k) => parent.sizes[k]), children: order.map((k) => parent.children[k]) }));
    return { area: { ...a, root, maximized: null, active: key } };
  }
  const rest = without(a.root, key, wholeOf(size))!; // (another tile, the target, is left)
  const root = splitAt(rest, pathOf(rest, target.key)!, at.edge, { tile: moving }, size);
  if (!root) return { area: a, refused: AREA_FULL };
  return { area: { ...a, root, maximized: null, active: key } };
}

// The split at path (child indexes from the root) given sizes (each child's share), at the area's size now: none of
// its children under its minimum (sashes stop there), the others giving it room in proportion to the sizes asked. An
// area too small for them all at their minimum: as it is (nothing to move). The same shares: the area as it is
export function resizeSplit(a: AreaState, path: number[], sizes: number[], size: AreaSize): AreaState {
  if (!a.root) return a;
  const node = nodeAt(a.root, path);
  if ("tile" in node || node.children.length !== sizes.length || !sizes.every((s) => Number.isFinite(s) && s > 0)) return a;
  const r = rectAt(a.root, path, size);
  const shares = clampedShares(node, node.split === "row" ? r.width : r.height, sizes);
  if (!shares || shares.every((s, i) => Math.abs(s - node.sizes[i]) < 1e-9)) return a;
  return { ...a, root: changedAt(a.root, path, (n) => ({ ...(n as Split), sizes: shares })) };
}

// A split length px long given sizes (its children's shares asked): none of its children under its minimum, the others
// sharing the rest in proportion to what was asked. null: too small for them all at their minimum
function clampedShares(node: Split, length: number, sizes: readonly number[]): number[] | null {
  const mins = node.children.map((c) => minAlong(c, node.split));
  if (length <= 0 || mins.reduce((s, m) => s + m, 0) > length) return null;
  const asked = sizes.reduce((s, v) => s + v, 0);
  const want = sizes.map((s) => (s / asked) * length);
  const px = [...want];
  const fixed = new Set<number>();
  for (;;) {
    const free = length - [...fixed].reduce((s, i) => s + mins[i], 0);
    const open = want.map((_, i) => i).filter((i) => !fixed.has(i));
    const total = open.reduce((s, i) => s + want[i], 0);
    for (const i of open) px[i] = (want[i] / total) * free;
    const under = open.filter((i) => px[i] < mins[i]);
    if (!under.length) break;
    for (const i of under) {
      fixed.add(i);
      px[i] = mins[i];
    }
  }
  return sharesOf(px);
}

// A sash between two tiles (or two splits): the split's path, at its children's boundary before child at (1 … n−1),
// the way its split runs (a row's sash is upright and moves across), and its place: VS Code's sash size (SASH_SIZE)
// across the boundary, centred on it. id: "<path>/<at>". ends: the sashes it starts and ends on, across it (VS Code's
// orthogonalStartSash and orthogonalEndSash: a split's sashes start and end on its parent's sashes either side of it,
// or on the area's own edge's, the dashboard's sash at its left beside it), by their ids; null: the area's edge
export const SASH_SIZE = 4; // VS Code 1.147's workbench.sash.size default (its configuration registry; area/ChatArea.tsx's)
export interface Sash { id: string; path: number[]; at: number; along: "row" | "column"; rect: Rect; ends: { start: string | null; end: string | null } }
export const sashId = (path: readonly number[], at: number) => `${path.join(".")}/${at}`;

// Every sash of the layout at size: one between each two neighbours of each split, the outer splits' first; none while
// a tile is maximized (VS Code's grid shows none then). left: the sash on the area's left edge (the dashboard's, beside
// it), as VS Code's editor part has the side bar's as its grid's boundary sash (EditorPart.setBoundarySashes); each
// split hands its children the sashes at their edges as BranchNode's boundarySashes do (`orthogonalStart:f?this.
// boundarySashes.start:this.splitview.sashes[g-1]`, its own sashes ending on its orthogonal ones)
export function sashes(a: AreaState, size: AreaSize, left: string | null = null): Sash[] {
  const out: Sash[] = [];
  if (!a.root || (a.maximized !== null && tilesOf(a).some((t) => t.key === a.maximized))) return out;
  // (bounds: the sashes on the node's edges, along its split and across it: start, end, oStart, oEnd)
  type Bounds = { start: string | null; end: string | null; oStart: string | null; oEnd: string | null };
  const walk = (node: AreaNode, path: number[], r: Rect, b: Bounds) => {
    if ("tile" in node) return;
    const parts = partsOf(node, r);
    const row = node.split === "row";
    for (let i = 1; i < parts.length; i++) {
      const at = row ? parts[i].x : parts[i].y;
      out.push({ id: sashId(path, i), path, at: i, along: node.split, ends: { start: b.oStart, end: b.oEnd },
                 rect: row ? { x: at - SASH_SIZE / 2, y: r.y, width: SASH_SIZE, height: r.height } : { x: r.x, y: at - SASH_SIZE / 2, width: r.width, height: SASH_SIZE } });
    }
    const last = node.children.length - 1;
    node.children.forEach((child, i) => walk(child, [...path, i], parts[i], {
      start: b.oStart, end: b.oEnd, oStart: i === 0 ? b.start : sashId(path, i), oEnd: i === last ? b.end : sashId(path, i + 1) }));
  };
  // (the area's edges: its left the given sash, the others none; a row's along it, a column's across it)
  const rowRoot = !("tile" in a.root) && a.root.split === "row";
  walk(a.root, [], wholeOf(size), rowRoot ? { start: left, end: null, oStart: null, oEnd: null } : { start: null, end: null, oStart: left, oEnd: null });
  return out;
}

// A sash dragged by delta px (right or down) from where it was as the drag began (start: the area then), as VS Code's
// splitview resizes its views on its sash's change: the children before it and after it give and take, the nearest
// first, none under its minimum, delta held to what they can give (resizeSplit then)
export function sashDragged(start: AreaState, sash: Sash, delta: number, size: AreaSize): AreaState {
  const at = sashSides(start, sash, size);
  if (!start.root || !at) return start;
  const { px, up, down, room } = at;
  const d = Math.max(-up.reduce((s, i) => s + room(i), 0), Math.min(down.reduce((s, i) => s + room(i), 0), Math.round(delta)));
  if (!d) return start;
  const next = [...px];
  // (the side that grows: its nearest child takes it all; the side that shrinks: the nearest down to its minimum, then
  // the next)
  let give = Math.abs(d);
  for (const i of d > 0 ? down : up) {
    const take = Math.min(room(i), give);
    next[i] -= take;
    give -= take;
  }
  next[(d > 0 ? up : down)[0]] += Math.abs(d);
  return resizeSplit(start, sash.path, sharesOf(next), size);
}

// How far a sash can be dragged from where it is, in px (min: left or up, max: right or down): what the children
// before it and after it can give, none under its minimum (VS Code's splitview's sash at its minimum or maximum then)
export function sashRange(a: AreaState, sash: Sash, size: AreaSize): { min: number; max: number } {
  const at = sashSides(a, sash, size);
  if (!at) return { min: 0, max: 0 };
  return { min: -at.up.reduce((s, i) => s + at.room(i), 0), max: at.down.reduce((s, i) => s + at.room(i), 0) };
}

// A sash dragged as sashDragged, applied to the area now (a change that came meanwhile, a tile opened or a gone one
// dropped, kept): the sash's split as it was when the drag began (start), dragged by delta. Its split changed meanwhile
// (another way, other children): the area as it is now
export function sashDraggedOn(now: AreaState, start: AreaState, sash: Sash, delta: number, size: AreaSize): AreaState {
  if (!now.root || !start.root) return now;
  const was = nodeAt(start.root, sash.path);
  const is = nodeAt(now.root, sash.path);
  if ("tile" in was || "tile" in is || was.split !== is.split || was.children.length !== is.children.length) return now;
  // (each child still the one it was: some tile of it there still, a tile added or gone within it notwithstanding)
  const keysOf = (n: AreaNode) => tilesOf({ ...now, root: n }).map((t) => t.key);
  if (!was.children.every((c, i) => keysOf(c).some((k) => keysOf(is.children[i]).includes(k)))) return now;
  const base = { ...now, root: changedAt(now.root, sash.path, (n) => ({ ...(n as Split), sizes: [...was.sizes] })) };
  const moved = sashDragged(base, sash, delta, size);
  return moved === base && JSON.stringify(is.sizes) === JSON.stringify(was.sizes) ? now : moved;
}

// A sash's split: its children's lengths, those before it and after it (the nearest first), and the room each has over
// its minimum
function sashSides(a: AreaState, sash: Sash, size: AreaSize): { px: number[]; up: number[]; down: number[]; room(i: number): number } | null {
  if (!a.root) return null;
  const node = nodeAt(a.root, sash.path);
  if ("tile" in node || sash.at < 1 || sash.at >= node.children.length) return null;
  const px = partsOf(node, rectAt(a.root, sash.path, size)).map((p) => (node.split === "row" ? p.width : p.height));
  const mins = node.children.map((c) => minAlong(c, node.split));
  return {
    px,
    up: Array.from({ length: sash.at }, (_, k) => sash.at - 1 - k),
    down: Array.from({ length: node.children.length - sash.at }, (_, k) => sash.at + k),
    room: (i) => Math.max(0, px[i] - mins[i]),
  };
}

// One tile over the whole area (VS Code's Maximize Group: the others stay in the layout, unseen), or none (null:
// Unmaximize). Only with two tiles or more, as VS Code's (a lone tile is the whole area already). It's the active one
export function maximize(a: AreaState, key: string | null): AreaState {
  if (key === null) return a.maximized === null ? a : { ...a, maximized: null };
  const all = tilesOf(a);
  if (all.length < 2 || !all.some((t) => t.key === key)) return a;
  return a.maximized === key && a.active === key ? a : { ...a, maximized: key, active: key };
}

// The splits on a tile's path, from the root, each with its children's lengths at size (top-down, as they're placed)
function pathSplits(root: AreaNode, path: readonly number[], size: AreaSize, sizesOf?: (node: Split, r: Rect, i: number) => number[]):
  { root: AreaNode; splits: { node: Split; lengths: number[]; mins: number[]; i: number }[] } {
  let r = wholeOf(size);
  const splits: { node: Split; lengths: number[]; mins: number[]; i: number }[] = [];
  for (let depth = 0; depth < path.length; depth++) {
    const at = path.slice(0, depth);
    let node = nodeAt(root, at) as Split;
    const i = path[depth];
    if (sizesOf) {
      const sizes = sizesOf(node, r, i);
      root = changedAt(root, at, (n) => ({ ...(n as Split), sizes }));
      node = nodeAt(root, at) as Split;
    }
    const parts = partsOf(node, r);
    splits.push({ node, lengths: parts.map((p) => (node.split === "row" ? p.width : p.height)), mins: node.children.map((c) => minAlong(c, node.split)), i });
    r = parts[i];
  }
  return { root, splits };
}

// A tile as large as it can be, its neighbours at their minimum (VS Code's Expand Editor Group, the default double-click
// on a tab, doubleClickTabToToggleEditorGroupSizes "expand": its grid's expandView, each split on the group's path
// resizing its child to Infinity, `resizeChild(o[i],Number.POSITIVE_INFINITY)`): each split on its path, from the
// root, its other children at their minimum along it, the tile's side the rest. A split too small for them all at their
// minimum has nothing to give: its shares as they are (VS Code's views are all at their minimum there, and its
// splitview's resize moves none). The area shown whole (none maximized, as VS Code's); the tile the active one
export function expandTile(a: AreaState, key: string, size: AreaSize): AreaState {
  const path = a.root ? pathOf(a.root, key) : null;
  if (!a.root || !path) return a;
  const { root } = pathSplits(a.root, path, size, (node, r, i) => {
    const length = node.split === "row" ? r.width : r.height;
    const mins = node.children.map((c) => minAlong(c, node.split));
    const all = mins.reduce((s, m) => s + m, 0);
    if (length <= 0 || all > length) return node.sizes;
    return sharesOf(mins.map((m, k) => (k === i ? length - (all - m) : m)));
  });
  return { ...a, root, maximized: null, active: key };
}

// Whether a tile is expanded: none maximized, and each split on its path has its other children at their minimum along
// it (VS Code's isViewExpanded; a pixel over it, as whole pixels place them)
export function isExpanded(a: AreaState, key: string, size: AreaSize): boolean {
  const path = a.root ? pathOf(a.root, key) : null;
  if (!a.root || !path || a.maximized !== null) return false;
  return pathSplits(a.root, path, size).splits.every(({ lengths, mins, i }) => lengths.every((l, k) => k === i || l <= mins[k] + 1));
}

// Every split shared evenly again, from the root down (a double-click on an expanded tile's frame): VS Code's
// arrangeGroups(EVEN), its grid's distributeViewSizes() from the root, which evens every branch in turn
// (root.distributeViewSizes(true)) and leaves a maximized group. Each child the same share, none under its minimum at
// size (as VS Code's splitview clamps each to its minimum): the others sharing the rest; a split too small for its
// children at their minimum as it is. key: the tile double-clicked (the area as it is when it isn't there). No size:
// equal shares, unclamped
export function evenSplits(a: AreaState, key: string, size?: AreaSize): AreaState {
  if (!a.root || !pathOf(a.root, key)) return a;
  let changed = false;
  const even = (node: AreaNode, r: Rect): AreaNode => {
    if ("tile" in node) return node;
    const length = node.split === "row" ? r.width : r.height;
    const ones = node.sizes.map(() => 1);
    const shares = size ? clampedShares(node, length, ones) ?? node.sizes : sharesOf(ones);
    const same = shares.every((v, i) => Math.abs(v - node.sizes[i]) < 1e-9);
    if (!same) changed = true;
    const sized: Split = same ? node : { ...node, sizes: shares };
    const parts = partsOf(sized, r);
    const children = sized.children.map((c, i) => even(c, parts[i]));
    return children.every((c, i) => c === sized.children[i]) ? sized : { ...sized, children };
  };
  const root = even(a.root, wholeOf(size ?? { width: 0, height: 0 }));
  return !changed && a.maximized === null ? a : { ...a, root, maximized: null };
}

// The area's least width: its tree's, as VS Code's editor part is its grid's (root.minimumWidth): a row's tiles side by
// side at 280 each, a column the widest of its children; an empty area a tile's; a tile maximized, its own (VS Code's
// GridView.maximizeView hides every other view, `c.setChildVisible(u,!1)`, and a hidden view's minimum is 0). The
// dashboard's sash stops there
export function areaMinWidth(a: AreaState): number {
  if (a.root && a.maximized !== null && tilesOf(a).some((t) => t.key === a.maximized)) return TILE_MIN.width;
  return a.root ? minOf(a.root).width : TILE_MIN.width;
}

// The keyboard gone into a tile: it's the active one, restored as VS Code restores a group it makes active
// (EditorPart's doSetGroupActive, only when the active group changes, then doRestoreGroup): another tile maximized, the
// area shown whole again; the tile at its minimum width or height (an expand left it so: VS Code's
// `t.width===e.minimumWidth||t.height===e.minimumHeight`; under it here, where a window too small for the tiles shrinks
// them all, as VS Code's views stay at their minimum), expanded (arrangeGroups(EXPAND): expandTile, which leaves a split
// with nothing to give as it is). The active one already: the area as it is
export function activate(a: AreaState, key: string, size: AreaSize): AreaState {
  if (a.active === key || !tilesOf(a).some((t) => t.key === key)) return a;
  let next: AreaState = { ...a, active: key };
  if (next.maximized !== null && next.maximized !== key) next = { ...next, maximized: null };
  const at = rects(next, size).get(key);
  if (at && next.maximized === null && (at.width <= TILE_MIN.width || at.height <= TILE_MIN.height)) next = expandTile(next, key, size);
  return next;
}

// The area without some tiles (a tile closed, a restart's tiles of chats that are gone), the others filling their
// places (closeTile, at size, recent its order of the tiles last active)
export function withoutTiles(a: AreaState, keys: ReadonlySet<string>, size?: AreaSize, recent: readonly string[] = []): AreaState {
  return tilesOf(a).reduce((area, t) => (keys.has(t.key) ? closeTile(area, t.key, size, recent) : area), a);
}

// A tile's chat (its key: tileKey's) as the state lists it, by its id as a tile is, as Talpy Chat's panes find theirs
// (findPaneRow): its running chat's row, else its recent or starred line, one Claude moved to a new id found under that
// (its key then another: movedTile); kept as a tile keeps it. null: no list shows it now. Of the chat's own agent, as
// its key says: another agent's chat is a row of that agent's alone, a Claude chat a Claude row (a claude-acp chat has
// the id of the Claude chat it is)
export function tileRow(state: Pick<ViewState, "status" | "hosts"> | null, key: string): ChatRef | null {
  const { host, chatId: id, profileDir = "" } = placeOfKey(key);
  if (!state || (host && !state.hosts.some((h) => h.name === host))) return null;
  const { session, recent } = findPaneRow(state, host, id, true, profileDir);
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
  const { host, chatId: id, profileDir = "" } = placeOfKey(key);
  return tileRow(state, key) ?? { key: id, sessionId: id, chatId: id, profileDir, name, ...(host ? { host } : {}) };
}

// ---------------------------------------------------------------- the frame and the card

// A tile shown as its chat's card, or as the whole Talpy Chat again (its frame's Show as a Card and Show in Full): that
// tile alone, in its place (nothing else of the layout changes: places, shares, the active and maximized ones), kept
// with the layout (the app's ui.area, as the rest of it). A card already, or a tile not there: the area as it is. A
// chat dropped in or added starts full (dropChat, addTile: card false), and a tile keeps its choice as it moves
// (moveTile, movedTile)
export function setCard(a: AreaState, key: string, card: boolean): AreaState {
  const at = tilesOf(a).find((t) => t.key === key);
  if (!a.root || !at || at.card === card) return a;
  const change = (node: AreaNode): AreaNode => ("tile" in node
    ? (node.tile.key === key ? { tile: { ...node.tile, card } } : node)
    : { ...node, children: node.children.map(change) });
  return { ...a, root: change(a.root) };
}

// A card's row (the dashboard's own row for that chat): its chat (the tile's key, tileKey's: by its host, id and
// agent, never its name) as state lists it, found as tileRow and Talpy Chat's panes find theirs
// (findPaneRow: a running chat's row, else its recent or starred line; one Claude moved to a new id under that one),
// with the account it's under (its group) and its machine (an SSH host's or a container's; none: this computer).
// null: no list shows it now (the card's line is its chat's own then: PaneChat). Read on the page's newest state
// (newestState), so a card's row is current in every view, the area alone too
export function rowOf(state: ViewState, key: string): { session: Session; group: Group; host?: string } | { recent: RecentChat; group: Group; host?: string } | null {
  const { host, chatId: id, profileDir = "" } = placeOfKey(key);
  const where = host ? state.hosts.find((h) => h.name === host)?.result : state.status;
  if (!where) return null;
  const { session, recent } = findPaneRow(state, host, id, true, profileDir);
  const on = host ? { host } : {};
  for (const group of where.groups ?? []) {
    if (session && (group.sessions ?? []).includes(session)) return { session, group, ...on };
    if (recent && [...(group.recent ?? []), ...(group.starred ?? [])].includes(recent)) return { recent, group, ...on };
  }
  return null;
}

// The app's main process (AppTiles) to the dashboard's page: a tile's chat opened (its page's config, as a chat
// window's: ChatPage, tile), what its Pane posts to it, brought up (opened there again, a notification), closed
// (the core closed its pane: the session went), and the app's session lost (the core gone: what the page asked of it
// and hasn't had won't come)
export type TileHostMessage =
  | { type: "tileOpen"; key: string; title: string; page: ChatPage } | { type: "tile"; key: string; m: PaneHostMessage }
  | { type: "tileReveal"; key: string } | { type: "tileClose"; key: string } | { type: "tileSessionLost" };

// The dashboard's page to AppTiles, never the session: what a tile's view says, which tiles it shows and which one has
// the keyboard (on every change of the view or the focus), a tile you closed, and a tile that followed its chat to a
// new id (tileKey: a new chat that started, one Claude moved; its surface under that key from then on)
export type TilePageMessage =
  | { type: "tile"; key: string; m: PaneMessage } | { type: "tileView"; seen: string[]; focused: string | null }
  | { type: "tileClose"; key: string } | { type: "tileKey"; key: string; to: string };

// One of those (each checked: what it carries for a tile's view, the tile's surface checks as the core's Pane does)
export function isTilePageMessage(m: unknown): m is TilePageMessage {
  if (!isObject(m)) return false;
  if (m.type === "tile") return typeof m.key === "string" && isObject(m.m) && typeof m.m.type === "string";
  if (m.type === "tileView") {
    return Array.isArray(m.seen) && m.seen.every((k) => typeof k === "string") && (m.focused === null || typeof m.focused === "string");
  }
  if (m.type === "tileKey") return typeof m.key === "string" && typeof m.to === "string" && m.to.includes("|");
  return m.type === "tileClose" && typeof m.key === "string";
}
