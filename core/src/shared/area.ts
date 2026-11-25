// The app's chat area (spec, "The chat area, colours and the chat menu"): the dashboard's window shows the dashboard,
// the chat area beside it, or the chat area alone (either part can be hidden, never both: three views, a fourth can't
// be). Chats you put there are tiles in a tree of splits, as VS Code's editor grid (Tasks 19c–21 fill it). Pure: the
// app's core keeps it (app/areaState.ts, the app's state file), the dashboard's page draws it
// (vscode/webview/area/), and what one says to the other is an AreaState (shared/app.ts appArea).
// - A tile is its chat's host and id (tileKey), never its name: a chat is its session id (spec, Rename), so two chats
//   of one name are two tiles, and a chat renamed keeps its tile.
// - A layout is kept only when it's a whole one (validArea): a split has two children or more, their shares summing
//   to 1; one tile per chat; maximized and active name a tile that's there.

import type { ChatRef } from "./types";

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
  if ("tile" in node) return { tile: { key: node.tile.key, chat: { ...node.tile.chat }, card: node.tile.card } };
  return { split: node.split, sizes: [...node.sizes], children: node.children.map(copyNode) };
}
