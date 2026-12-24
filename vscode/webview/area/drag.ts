// Dragging a chat into the chat area, and a tile within it (the app's only: VS Code's page has no area, and
// its rows are no drag sources). What drags:
// - a row of the dashboard (SessionRow, RecentLine: dragSource, a ref callback), pressed anywhere but a button, a link
//   or a field (and its panels: its peek, its question, its subagents, whose text stays yours to select), its name
//   included (a button, but the row's label: VS Code's list rows drag by theirs), while the area shows (the
//   dashboard alone has nowhere to drop it); let go after a drag, the row isn't clicked (util/rowClick.ts);
// - a tile, by its frame but its buttons (tileDragStart).
// With pointer events, not HTML drag and drop, so the overlay follows at the screen's rate (Chromium fires dragover
// every 50 ms): one frame of work a frame (requestAnimationFrame), nothing between drags.
// - The start: once the pointer is more than DRAG_START px from where it was pressed, on either axis, as Chromium starts
//   the HTML drag VS Code's editor uses (see DRAG_START). Pressed and let go before that: a click, as it was.
// - The label: the chat's name, VS Code's drag image (.monaco-drag-image, which its tab and list drags put 10 px right of
//   and below the pointer: dataTransfer.setDragImage(image, -10, -10)), moved by whole pixels (a transform, the only
//   one in the area: nothing else moves text).
// - The overlay (DropShown, drawn by the area: ChatArea.tsx): VS Code's editor drop overlay
//   (.editor-group-overlay-indicator, in editorGroup.dropBackground) over the place a drop goes: the empty area whole,
//   or the half of a tile's view on the side dropEdgeAt says, or its whole view for its centre (its frame counts as
//   its centre, as VS Code's tabs take an editor into their group). A drop the area has no room for shows AREA_FULL's
//   line in it, and changes nothing.
// - Escape cancels; so does the window losing the pointer (pointercancel) or its focus.
// - The drop: the area's (area/tiles.ts dropOnArea, moveTileTo), told to the app once, as the layout's one change. A
//   tile let go outside the window: its chat in its own window, the tile closed (tiles.ts tileToOwnWindow), as VS Code
//   1.147's workbench.editor.dragToOpenWindow (true by default) moves a group let go outside its window into a window
//   of its own (onGroupDragEnd: the pointer outside the window's bounds; isNewWindowOperation: not with Alt held as the
//   drag began).

import { AREA_FULL, type DropAt, type DropEdge, dropChat, dropEdgeAt, moveTile, type Rect, rects } from "../../../core/src/shared/area";
import type { ChatRef } from "../../../core/src/shared/types";
import { shell } from "../util/shell";
import { createStore, type Store } from "../util/store";
import { areaLayout } from "./areaStore";
import { areaSizeNow, dropOnArea, moveTileTo, tileToOwnWindow } from "./tiles";

// Where Chromium starts an HTML drag (the one VS Code's tabs and lists use: VS Code 1.147's workbench has no pointer
// drag threshold of its own): once the pointer is more than 4 px from where it was pressed on either axis (Blink's
// kDragThresholdX and kDragThresholdY, 4 and 4, in MouseEventManager::DragThresholdExceeded). Not measurable in the
// page with Electron 45.4.1: none of the displays a test can use starts an HTML drag at all (Chromium's headless
// Ozone platform, and Wayland on a nested KWin: a draggable element pressed, the pointer moved 1 to 20 px by
// CDP's Input.dispatchMouseEvent and by webContents.sendInputEvent, never fires dragstart), so the value is Blink's
// constant; app/test/area.test.ts holds the start to it (4 px: still a press; 5 px: a drag)
export const DRAG_START = 4;

// VS Code's drag image's place: 10 px right of and below the pointer (setDragImage(image, -10, -10))
const LABEL_OFFSET = 10;

// What a drag is over: where its drop goes, the overlay's place in the area (in its body's own pixels), and the line
// it shows when the area has no room for it
export interface DropShown { rect: Rect; line: string | null }
export const dropShown: Store<DropShown | null> = createStore<DropShown | null>(null);

type Source = { chat: ChatRef } | { tile: string };
interface Target { at: DropAt; key: string; shown: DropShown }

let pressed: { id: number; x: number; y: number; source: Source; name: string; outward: boolean } | null = null;
let drag: { id: number; x: number; y: number; source: Source; label: HTMLElement; frame: number; over: string; outward: boolean } | null = null;

// ---------------------------------------------------------------- what drags

// A row of the dashboard as a drag source for its chat (a ref callback: SessionRow's, RecentLine's): the same element
// keeps one listener, its chat the latest one it was drawn with
const rowChats = new WeakMap<HTMLElement, ChatRef>();
export function dragSource(el: HTMLElement | null, chat: ChatRef): void {
  if (!el || shell !== "app") return;
  if (!rowChats.has(el)) {
    el.addEventListener("pointerdown", (e) => {
      const now = rowChats.get(el);
      if (now) press(e, { chat: now }, now.name);
    });
  }
  rowChats.set(el, chat);
}

// A tile dragged by its frame (ChatArea.tsx's, its pointerdown: not on its buttons)
export function tileDragStart(e: PointerEvent, key: string, name: string): void {
  press(e, { tile: key }, name);
}

// (what's pressed there isn't the row's to drag: a button, a link, a field, a menu; or the row's panels, whose text is
// yours to select)
const NOT_A_HANDLE = "button, a, input, textarea, select, [contenteditable], [role=button], [role=menuitem], .peek, .ask-box, .agent-detail";
// (but a row's name, a button: the row's label, which VS Code's list rows drag by too)
const ROW_NAME = "button.session-name, button.recent-name";

// (the press itself goes on as any press: the keyboard leaves the tile it was in, a row's press as VS Code's list takes
// the focus, a tile's bar takes it into its tile (ChatArea.tsx); only a text selection is kept from starting while it's
// pressed or dragged: selectstart cancelled)
function press(e: PointerEvent, source: Source, name: string): void {
  if (e.button !== 0 || pressed || drag || areaLayout.get().view === "dashboard") return;
  const at = e.target as Element | null;
  const not = at?.closest?.(NOT_A_HANDLE);
  if (not && !not.matches(ROW_NAME)) return;
  pressed = { id: e.pointerId, x: e.clientX, y: e.clientY, source, name, outward: !e.altKey };
  listen(true);
}

// ---------------------------------------------------------------- the drag

function listen(on: boolean): void {
  const way = on ? window.addEventListener.bind(window) : window.removeEventListener.bind(window);
  way("pointermove", moved as EventListener, true);
  way("pointerup", released as EventListener, true);
  way("pointercancel", cancel, true);
  way("keydown", key as EventListener, true);
  way("blur", cancel);
  way("selectstart", noDefault, true);
  way("dragstart", noDefault, true); // (nor an HTML drag of what's pressed: an image, a selection)
}

function noDefault(e: Event): void {
  e.preventDefault();
}

// (a click by the keyboard, detail 0, is never a release's)
function swallow(e: MouseEvent): void {
  if (e.detail === 0) return;
  e.preventDefault();
  e.stopPropagation();
  removeEventListener("click", swallow, true);
}

function moved(e: PointerEvent): void {
  if (drag) {
    if (e.pointerId !== drag.id) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (!drag.frame) drag.frame = requestAnimationFrame(frame);
    return;
  }
  const p = pressed;
  if (!p || e.pointerId !== p.id) return;
  if (Math.abs(e.clientX - p.x) <= DRAG_START && Math.abs(e.clientY - p.y) <= DRAG_START) return;
  // past Chromium's drag start: the label, the pointer held by the page (nothing under it hovered meanwhile)
  const label = document.createElement("div");
  label.className = "area-drag-label";
  label.textContent = p.name;
  document.body.appendChild(label);
  getSelection()?.removeAllRanges();
  document.documentElement.classList.add("area-dragging");
  try {
    document.documentElement.setPointerCapture(e.pointerId);
  } catch {
    // (the pointer's gone already: its pointerup or pointercancel ends it)
  }
  drag = { id: p.id, x: e.clientX, y: e.clientY, source: p.source, label, frame: 0, over: "", outward: p.outward };
  pressed = null;
  frame();
}

// A frame of the drag: the label where the pointer is, and the overlay where a drop goes (drawn again only when that
// changes)
function frame(): void {
  const d = drag;
  if (!d) return;
  d.frame = 0;
  // (what's under it read first, then the label moved: no layout forced between a write and a read)
  const target = targetAt(d.source, d.x, d.y);
  d.label.style.transform = `translate(${Math.round(d.x) + LABEL_OFFSET}px, ${Math.round(d.y) + LABEL_OFFSET}px)`;
  const over = target ? `${target.key}|${"empty" in target.at ? "" : target.at.edge}|${JSON.stringify(target.shown)}` : "";
  if (over === d.over) return;
  d.over = over;
  dropShown.set(target ? target.shown : null);
}

// Where a drop at x, y (the window's) goes, and the overlay for it; null: nowhere (outside the area, on the tile
// dragged, nothing it would change)
function targetAt(source: Source, x: number, y: number): Target | null {
  const a = areaLayout.get();
  if (a.view === "dashboard") return null;
  const body = document.querySelector<HTMLElement>("#area .area-body");
  if (!body) return null;
  // (its inside, where the tiles are: within the card's 1 px edge beside the dashboard, styles.css html.area-both)
  const box = body.getBoundingClientRect();
  const left = box.left + body.clientLeft;
  const top = box.top + body.clientTop;
  const b = { left, top, right: left + body.clientWidth, bottom: top + body.clientHeight, width: body.clientWidth, height: body.clientHeight };
  if (x < b.left || x >= b.right || y < b.top || y >= b.bottom) return null;
  const size = areaSizeNow();
  let at: DropAt;
  let key = "";
  let shown: Rect;
  if (!a.root) {
    at = { empty: true };
    shown = { x: 0, y: 0, width: Math.round(b.width), height: Math.round(b.height) };
  } else {
    // (the tile under it, as the layout places them in the area's body)
    const inBody = { x: x - b.left, y: y - b.top };
    for (const [k, r] of rects(a, { width: body.clientWidth, height: body.clientHeight })) {
      if (inBody.x >= r.x && inBody.x < r.x + r.width && inBody.y >= r.y && inBody.y < r.y + r.height) key = k;
    }
    if (!key || ("tile" in source && source.tile === key)) return null;
    const tile = [...body.querySelectorAll<HTMLElement>("[data-tile]")].find((el) => el.getAttribute("data-tile") === key);
    const view = tile?.querySelector<HTMLElement>(".area-tile-body")?.getBoundingClientRect();
    if (!view) return null;
    const r: Rect = { x: view.left, y: view.top, width: view.width, height: view.height };
    const edge: DropEdge = y < view.top ? "center" : dropEdgeAt(r, x, y, "tile" in source);
    at = { tile: key, edge };
    shown = half({ x: Math.round(r.x - b.left), y: Math.round(r.y - b.top), width: Math.round(r.width), height: Math.round(r.height) }, edge);
  }
  const result = "chat" in source ? dropChat(a, source.chat, at, size) : moveTile(a, source.tile, at, size);
  if (!result.refused && result.area === a) return null;
  return { at, key, shown: { rect: shown, line: result.refused ? AREA_FULL : null } };
}

// The overlay's place for a drop on edge: VS Code's, the half of the view on that side, or all of it
function half(r: Rect, edge: DropEdge): Rect {
  const w = Math.round(r.width / 2);
  const h = Math.round(r.height / 2);
  switch (edge) {
    case "left": return { ...r, width: w };
    case "right": return { ...r, x: r.x + r.width - w, width: w };
    case "top": return { ...r, height: h };
    case "bottom": return { ...r, y: r.y + r.height - h, height: h };
    default: return r;
  }
}

function released(e: PointerEvent): void {
  if (pressed && e.pointerId === pressed.id) return end(); // (a click: no drag)
  const d = drag;
  if (!d || e.pointerId !== d.id) return;
  const target = targetAt(d.source, e.clientX, e.clientY);
  const outside = e.clientX < 0 || e.clientY < 0 || e.clientX >= innerWidth || e.clientY >= innerHeight;
  end();
  if ("tile" in d.source && d.outward && outside) return void tileToOwnWindow(d.source.tile);
  if (!target || target.shown.line) return; // (nowhere, or no room: nothing changes, as the overlay said)
  if ("chat" in d.source) dropOnArea(d.source.chat, target.at);
  else moveTileTo(d.source.tile, target.at);
}

function key(e: KeyboardEvent): void {
  if (!drag || e.key !== "Escape") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  cancel();
}

function cancel(): void {
  end(true);
}

// The drag over (or the press let go): nothing of it left, no listener till the next press. held: given up, its button
// still down
function end(held = false): void {
  const d = drag;
  drag = null;
  pressed = null;
  listen(false);
  if (!d) return;
  cancelAnimationFrame(d.frame);
  d.label.remove();
  document.documentElement.classList.remove("area-dragging");
  // (the click a release makes after a drag isn't one: a row pressed to drag it isn't opened; given up, the release is
  // still to come: till the next press)
  addEventListener("click", swallow, true);
  const over = () => removeEventListener("click", swallow, true);
  if (held) addEventListener("pointerdown", over, { capture: true, once: true });
  else setTimeout(over, 0);
  try {
    if (document.documentElement.hasPointerCapture(d.id)) document.documentElement.releasePointerCapture(d.id);
  } catch {
    // (gone with its pointer)
  }
  dropShown.set(null);
}
