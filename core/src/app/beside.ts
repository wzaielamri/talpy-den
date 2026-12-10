// A chat window beside the dashboard (release 3b, Task 36), as the Plasma widget puts its chat windows beside its popup
// (package/contents/ui/main.qml paneGeometry): on the side with more room, as wide as the chat window wants unless
// that side has less (never under its smallest width), as tall as the dashboard (its bottom lined up with the
// dashboard's when the dashboard is in the lower half of its screen, as under a bottom panel), and kept on the
// screen's work area. Where neither side has two thirds of the width wanted (a wide dashboard), it takes the width
// wanted, kept on the screen over the dashboard's edge, not a narrow strip beside it (the widget's went past the
// screen's edge). BESIDE_JS is the one text: KWin's script runs it on Wayland
// (core/src/platform/linux/windowPlaces.ts, the dashboard's frame and its screen's work area as KWin has them),
// besideRect here on X11 (app/src/main/chats.ts, Electron's) and in the tests.

export interface Rect { x: number; y: number; width: number; height: number }

// What a chat window wants beside the dashboard: its width (the last chat window's), and its smallest size
export interface BesideWant { width: number; minWidth: number; minHeight: number }

export const BESIDE_GAP = 8; // (between the dashboard and the chat window)

// beside(anchor, area, want, gap): plain ES2017, no import (KWin's script runs it as it is)
export const BESIDE_JS = `\
function beside(anchor, area, want, gap) {
    const right = area.x + area.width - (anchor.x + anchor.width) - gap, left = anchor.x - area.x - gap;
    const room = Math.max(right, left), fit = room >= want.width * 2 / 3 ? Math.min(want.width, room) : want.width;
    const width = Math.round(Math.min(area.width, Math.max(want.minWidth, fit)));
    const height = Math.round(Math.min(area.height, Math.max(anchor.height, want.minHeight)));
    const x = right >= width || right >= left ? anchor.x + anchor.width + gap : anchor.x - gap - width;
    const y = anchor.y - area.y > area.height / 2 ? anchor.y + anchor.height - height : anchor.y;
    return {x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
            y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))), width: width, height: height};
}
`;

const besideFn = new Function(`${BESIDE_JS}\nreturn beside;`)() as (anchor: Rect, area: Rect, want: BesideWant, gap: number) => Rect;

// Where a chat window goes beside anchor (the dashboard's frame) on area (its screen's work area)
export function besideRect(anchor: Rect, area: Rect, want: BesideWant, gap = BESIDE_GAP): Rect {
  return besideFn(anchor, area, want, gap);
}
