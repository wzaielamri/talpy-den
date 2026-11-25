// Where VS Code's context menu opens at a point or at an element, as VS Code 1.147 places it (vs/base/browser/ui/contextview/contextview,
// functions `noe` and `U2e` of the installed workbench bundle, vs/workbench/workbench.desktop.main.js, read there): along
// each axis the menu goes after the anchor (below it, to its right) when it fits there; else before it (above, to the
// left: "flipped"); else it overlaps: pushed against the far edge of the window (`Math.max(size - menu, 0)`).
// At a point the anchor has no size, so the horizontal pass is the same whether VS Code takes its mode 0 or 1.

interface Placed { position: number; result: "ok" | "flipped" | "overlap" }

// `noe`: along one axis, an anchor at offset of size anchor, the menu going after it (position 0): after its end where
// it fits, else before its start ("flipped"), else against the far edge ("overlap"). startAligned (VS Code's mode 1,
// its horizontal pass): after its start rather than its end, and flipped before its end rather than its start
function along(room: number, size: number, offset: number, anchor = 0, startAligned = false): Placed {
  const after = startAligned ? offset : offset + anchor;
  const before = startAligned ? offset + anchor : offset;
  return size <= room - after ? { position: after, result: "ok" }
    : size <= before ? { position: before - size, result: "flipped" }
    : { position: Math.max(room - size, 0), result: "overlap" };
}

// At an element (a list's row, as VS Code's lists open their menu on Shift+F10 or the ContextMenu key: the context view
// anchored at the focused row, `U2e` with the menu below it and aligned to its left): below it, else above it, else
// pushed in from the window's bottom; its left at the element's, else its right at the element's right; where it
// covers the element (pushed in), after the element's right edge instead (VS Code's mode 0)
export function placeAtElement(at: { left: number; top: number; width: number; height: number }, menu: { width: number; height: number },
                               window: { width: number; height: number }): { left: number; top: number } {
  const top = along(window.height, menu.height, at.top, at.height).position;
  const covers = Math.min(top + menu.height, at.top + at.height) - Math.max(top, at.top) > 0;
  return { left: along(window.width, menu.width, at.left, at.width, !covers).position, top };
}

export function placeAtPoint(point: { x: number; y: number }, menu: { width: number; height: number }, window: { width: number; height: number }): { left: number; top: number } {
  return placeAtElement({ left: point.x, top: point.y, width: 0, height: 0 }, menu, window);
}
