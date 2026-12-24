// What a Talpy Chat view (ChatView.tsx) has of the page it's on. One page can show several: the chat page shows one
// (VS Code's Talpy Chat tab, the app's chat window: place "page"), the dashboard's page one per tile of its chat area
// (place "tile"). Each has its own channel, keys, find bar and size:
// - ChatChannel: what it says and what it's told. The chat page's are its window's messages (pageChannel, on the one
//   acquireVsCodeApi() its entry, chat.tsx, calls); a tile's go through the dashboard's page by its key.
// - activeView: the view with the keyboard. A view's keys act only while it has it (isActive). The chat page's view
//   (id 1) always has it. A tile has it once the focus or the last press went into it (its view, or its frame: the
//   tile's element, [data-tile]), and none has it once they go elsewhere on the page (the dashboard's part). A press or
//   the focus in one of the page's popups (a menu's layer, a dialog, the command menu: POPUPS) leaves it where it is:
//   the menu a tile opened acts for it; so does a press on what takes no focus (a frame's buttons, a sash: KEEPS_FOCUS).
// - Its size: the window's for the page, its root's for a tile (width, height, onResize). point() turns a point of the
//   window (a click's, an element's box) into one of the view's root, where its fixed panels are placed: the root
//   (styles.css .chat-view) is their containing block, so a tile's sit in their tile.
// - Find marks: CSS's highlights are the page's, one of each name, so every view's matches are merged into them
//   (setFindMarks, clearFindMarks), and each view can have its find bar open.

import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { PageKept, PaneHostMessage, PaneMessage } from "../../../core/src/shared/pane";
import { onHostMessage } from "../util/hostMessages";
import { createStore, type Store } from "../util/store";

export interface ChatChannel {
  post(m: PaneMessage): void;
  listen(fn: (m: PaneHostMessage) => void): () => void;
  // (VS Code's chat page: where the page was as it loaded, to start there, null: nowhere (core/src/shared/pane.ts
  // PageKept); keep: where it is now, as it changes. A tile's, the app's: none)
  readonly kept?: PageKept | null;
  keep?(place: PageKept): void;
}

// The chat page's: what it posts goes to its host (VS Code's webview, the app's preload), what its host posts comes
// as the window's messages
export function pageChannel(api: { postMessage(m: unknown): void }): ChatChannel {
  return {
    post: (m) => api.postMessage(m),
    listen(fn) {
      return onHostMessage((message) => {
        if (message && typeof message === "object") fn(message as PaneHostMessage);
      });
    },
  };
}

export type ViewPlace = "page" | "tile";

// The chat page's view; tiles are counted on from it
const PAGE_VIEW = 1;
let lastView = PAGE_VIEW;

// The view with the keyboard (a tile's id; the page's view is always 1), null: none (the dashboard's part has it)
export const activeView: Store<number | null> = createStore<number | null>(null);

// The page's popups, over every view: the chat menu's layer (components/ChatMenu.tsx), a view's menus' (ViewMenu.tsx),
// the dialogs and the command menu. What's pressed or focused there is no view's, and keeps the one with the keyboard
export const POPUPS = ".chat-menu-layer, .chat-popups, #dialogs, #commands";
const inPopup = (node: Node | null): boolean => {
  const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
  return !!el && typeof el.closest === "function" && !!el.closest(POPUPS);
};
// Whether one of them is open over what's on the page: a menu, a box of the host's (a pick list, a dialog), the command
// menu. (A toast and the status line, in the dialogs' layer too, lie over nothing you'd answer)
export const popupOpen = (): boolean =>
  !!document.querySelector(".chat-menu-layer > *, .chat-popups > *, #commands > *, #dialogs :is(.quick-input, [aria-modal=true])");

// What takes no focus from where it is as it's pressed: a tile frame's buttons (VS Code's action items stop their
// mousedown: area/Frame.tsx) and a sash (VS Code's cancels its pointerdown). A press there leaves the keyboard, and the
// view that has it, where they are (else Close on another tile moved the keys there and
// the typing to a neighbour; a sash press left no view the keys while the caret stayed in one)
export const KEEPS_FOCUS = ".area-frame-actions, .sash";
const keepsFocus = (node: Node | null): boolean => {
  const el = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
  return !!el && typeof el.closest === "function" && !!el.closest(KEEPS_FOCUS);
};

type Root = { current: HTMLElement | null };

export interface ViewScope {
  id: number;
  // whether its keys act: the page's always, a tile's while it has the keyboard
  isActive(): boolean;
  // its size: the window's (the page), its root's (a tile)
  width(): number;
  height(): number;
  // a point of the window (clientX/clientY, a box's edges) in the view's root
  point(x: number, y: number): { x: number; y: number };
  // fn each time its size changes (the window's, its root's); undone by what it returns
  onResize(fn: () => void): () => void;
}

// A view's scope, its listeners added by attach() once its root is drawn (and taken away by what that returns)
export function viewScope(root: Root, place: ViewPlace): ViewScope & { attach(): () => void } {
  const page = place === "page";
  const id = page ? PAGE_VIEW : ++lastView;
  return {
    id,
    isActive: () => page || activeView.get() === id,
    width: () => (page ? window.innerWidth : root.current?.clientWidth ?? 0),
    height: () => (page ? window.innerHeight : root.current?.clientHeight ?? 0),
    point(x, y) {
      // (the page's view is the window: its root's corner is the window's)
      const el = page ? null : root.current;
      if (!el) return { x, y };
      const r = el.getBoundingClientRect();
      return { x: x - r.left, y: y - r.top };
    },
    onResize(fn) {
      if (page) {
        window.addEventListener("resize", fn);
        return () => window.removeEventListener("resize", fn);
      }
      const el = root.current;
      if (!el || typeof ResizeObserver === "undefined") return () => undefined;
      // (only a change: not the size it had when this began, which an observer reports first)
      let width = el.clientWidth, height = el.clientHeight;
      const watch = new ResizeObserver(() => {
        if (el.clientWidth === width && el.clientHeight === height) return;
        width = el.clientWidth;
        height = el.clientHeight;
        fn();
      });
      watch.observe(el);
      return () => watch.disconnect();
    },
    attach() {
      if (page) {
        activeView.set(PAGE_VIEW);
        return () => undefined;
      }
      // (a tile's: its frame too, the element of the tile its view is in)
      const view = root.current;
      const el = (typeof view?.closest === "function" ? view.closest<HTMLElement>("[data-tile]") : null) ?? view;
      const doc = el?.ownerDocument;
      if (!el || !doc) return () => undefined;
      // (the focus came in: from elsewhere, or within it; gone out to another element of the page, none has it,
      // unless that's another tile, which says so; gone to nothing (a press that takes no focus, the window's focus
      // gone): the last press says, till the focus comes to another element, as with Tab from there)
      const focusIn = () => activeView.set(id);
      const focusElsewhere = (e: Event) => {
        const at = e.target as Node | null;
        if (activeView.get() === id && !el.contains(at) && !inPopup(at)) activeView.set(null);
      };
      const focusOut = (e: FocusEvent) => {
        const to = e.relatedTarget as Node | null;
        if (to && !el.contains(to) && !inPopup(to) && activeView.get() === id) activeView.set(null);
      };
      const press = (e: Event) => {
        const at = e.target as Node | null;
        if (keepsFocus(at)) return;
        if (el.contains(at)) activeView.set(id);
        else if (activeView.get() === id && !inPopup(at)) activeView.set(null);
      };
      el.addEventListener("focusin", focusIn);
      el.addEventListener("focusout", focusOut);
      doc.addEventListener("focusin", focusElsewhere, true);
      doc.addEventListener("pointerdown", press, true);
      return () => {
        el.removeEventListener("focusin", focusIn);
        el.removeEventListener("focusout", focusOut);
        doc.removeEventListener("focusin", focusElsewhere, true);
        doc.removeEventListener("pointerdown", press, true);
        if (activeView.get() === id) activeView.set(null);
      };
    },
  };
}

// A view's scope for as long as it's shown: its listeners from the frame its root is drawn in
export function useViewScope(root: Root, place: ViewPlace): ViewScope {
  const scope = useMemo(() => viewScope(root, place), []);
  useLayoutEffect(() => scope.attach(), []);
  return scope;
}

// fn each time the view's size changes, while on: one subscription for as long as the scope and on stay, however often
// the component is drawn again (fn: the latest drawing's)
export function useResized(scope: Pick<ViewScope, "onResize">, on: boolean, fn: () => void): void {
  const latest = useRef(fn);
  latest.current = fn;
  useLayoutEffect(() => (on ? scope.onResize(() => latest.current()) : undefined), [scope, on]);
}

// Every view's find marks (by its id): its matches near what it shows, and the one it went to
const finds = new Map<number, { all: Range[]; now: Range | null }>();

// (the CSS Custom Highlight API: marks without touching the page. Its registry is a Map, as DOM.Iterable types it)
const marking = () => typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";

function drawFinds(): void {
  if (!marking()) return;
  const highlights = CSS.highlights as unknown as Map<string, Highlight>;
  if (!finds.size) {
    highlights.delete("talpy-find");
    highlights.delete("talpy-find-now");
    return;
  }
  const all: Range[] = [];
  const now: Range[] = [];
  for (const f of finds.values()) {
    for (const r of f.all) all.push(r);
    if (f.now) now.push(f.now);
  }
  highlights.set("talpy-find", new Highlight(...all));
  highlights.set("talpy-find-now", new Highlight(...now));
}

// A view's marks now (all of them: they take the place of its last ones), merged with every other view's into
// talpy-find and talpy-find-now
export function setFindMarks(owner: number, all: Range[], now: Range | null): void {
  finds.set(owner, { all, now });
  drawFinds();
}

// A view's marks gone (its find bar closed, the view gone); the others' stay
export function clearFindMarks(owner: number): void {
  if (finds.delete(owner)) drawFinds();
}
