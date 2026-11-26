// Where VS Code's context menu opens at a point, at an element or under a button, as VS Code 1.147 places it
// (vs/base/browser/ui/contextview/contextview, functions `noe`, `U2e` and `kEt` of the installed workbench bundle,
// vs/workbench/workbench.desktop.main.js, read there): along each axis the menu goes after the anchor (below it, to its
// right) when it fits there; else before it (above, to the left: "flipped"); else it overlaps: pushed against the far
// edge of the window (`Math.max(size - menu, 0)`). A menu aligned to its anchor's end (VS Code's anchorAlignment
// RIGHT) goes before the anchor's end where it fits, else after its start, else at the window's start.
// A point is an anchor 1 px wide and 2 px high (`kEt`: `{ width: width || 1, height: height || 2 }`), so the menu's top
// is 2 px under the pointer.
// The menu is never taller than the window less 35 px (vs/base/browser/ui/menu/menu, the Menu's constructor: its
// maxHeight, `innerHeight - container.top - 35` with the context view's container at the window's top as the menu is
// made): what doesn't fit scrolls (MENU_ROOM).

interface Placed { position: number; result: "ok" | "flipped" | "overlap" }
interface Rect { left: number; top: number; width: number; height: number }
interface Size { width: number; height: number }

// (Menu: `Math.max(10, innerHeight - top - 35)`)
export const menuRoom = (windowHeight: number): number => Math.max(10, windowHeight - 35);

// `noe`: along one axis, an anchor at offset of size anchor. after (position 0, VS Code's Before): the menu after the
// anchor's end where it fits, else before its start ("flipped"), else against the far edge ("overlap"); else (position
// 1, VS Code's After): before the anchor's start where it fits, else after its end when the room before it is under
// half the menu ("flipped"), else at 0. startAligned (VS Code's mode 1, ALIGN, its horizontal pass): the anchor's start
// and end swap roles (after its start, before its end)
function along(room: number, size: number, offset: number, anchor = 0, startAligned = false, after = true): Placed {
  const afterAt = startAligned ? offset : offset + anchor;
  const beforeAt = startAligned ? offset + anchor : offset;
  if (after) {
    return size <= room - afterAt ? { position: afterAt, result: "ok" }
      : size <= beforeAt ? { position: beforeAt - size, result: "flipped" }
      : { position: Math.max(room - size, 0), result: "overlap" };
  }
  return size <= beforeAt ? { position: beforeAt - size, result: "ok" }
    : size <= room - afterAt && beforeAt < size / 2 ? { position: afterAt, result: "flipped" }
    : { position: 0, result: "overlap" };
}

// `U2e` with its axis vertical: the menu below the anchor (else above it, else pushed in from the window's bottom); along
// the other axis aligned to the anchor (its start at the anchor's start; with end: its end at the anchor's end), where
// it covers the anchor (pushed in) beside the anchor instead (VS Code's mode 0)
function place(at: Rect, menu: Size, window: Size, end: boolean): { left: number; top: number } {
  const top = along(window.height, menu.height, at.top, at.height).position;
  const covers = Math.min(top + menu.height, at.top + at.height) - Math.max(top, at.top) > 0;
  return { left: along(window.width, menu.width, at.left, at.width, !covers, !end).position, top };
}

// At an element (a list's row, as VS Code's lists open their menu on Shift+F10 or the ContextMenu key: the context view
// anchored at the focused row, its menu below it and aligned to its left)
export function placeAtElement(at: Rect, menu: Size, window: Size): { left: number; top: number } {
  return place(at, menu, window, false);
}

// At the pointer: VS Code's anchor of a point, 1 x 2 px
export function placeAtPoint(point: { x: number; y: number }, menu: Size, window: Size): { left: number; top: number } {
  return place({ left: point.x, top: point.y, width: 1, height: 2 }, menu, window, false);
}

// Under a button, its end at the button's end (VS Code's anchorAlignment RIGHT): the toolbar's … and a row's ⋯ sit at
// the window's right
export function placeUnder(button: Rect, menu: Size, window: Size): { left: number; top: number } {
  return place(button, menu, window, true);
}
