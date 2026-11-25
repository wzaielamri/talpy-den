// Where VS Code's context menu opens at a point, as VS Code 1.147 places it (vs/base/browser/ui/contextview/contextview,
// functions `noe` and `U2e` of the installed workbench bundle, vs/workbench/workbench.desktop.main.js, read there): along
// each axis the menu goes after the anchor (below it, to its right) when it fits there; else before it (above, to the
// left: "flipped"); else it overlaps: pushed against the far edge of the window (`Math.max(size - menu, 0)`).
// At a point the anchor has no size, so the horizontal pass is the same whether VS Code takes its mode 0 or 1.

interface Placed { position: number; result: "ok" | "flipped" | "overlap" }

// `noe` for an anchor at `offset` with no extent, the menu going after it (position 0)
function along(room: number, size: number, offset: number): Placed {
  return size <= room - offset ? { position: offset, result: "ok" }
    : size <= offset ? { position: offset - size, result: "flipped" }
    : { position: Math.max(room - size, 0), result: "overlap" };
}

export function placeAtPoint(point: { x: number; y: number }, menu: { width: number; height: number }, window: { width: number; height: number }): { left: number; top: number } {
  return { left: along(window.width, menu.width, point.x).position, top: along(window.height, menu.height, point.y).position };
}
