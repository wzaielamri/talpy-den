// The tray icon's badge and blink (tray.ts AppTray), as the Plasma widget's panel icon has them
// (package/contents/ui/CompactRepresentation.qml):
// - the badge: one count, the most urgent (model.ts badgeOf's rule, the window view's badge): the chats that need you,
//   in the panel's negative text colour (red), else the chats that finished since you last looked, in its positive one
//   (green); the Plasma style's (core/src/platform/linux/panelColors.ts), else Breeze's, the widget's own there. Its
//   label white: 1 to 9, then 9+ (drawn by build/trayIcons.mjs: badge-<label>.png, each as big as its badge). At the
//   icon's top right corner, parted from Talpy by a ring the panel shows through (the widget's border in the panel's
//   background colour);
// - the blink: every 450 ms Talpy goes from whole to a fifth (0.2) and back, the badge staying as it is (the widget dims
//   the icon, not its badge); while a chat that needs you hasn't been seen, and six times (three blinks) when one
//   finishes. Each step a picture made once (AppTray keeps them): the panel's icon has no fade, each change of it a
//   D-Bus signal to the panel.
// Electron's bitmaps (nativeImage's toBitmap, createFromBitmap) are BGRA, each colour premultiplied by its alpha, as
// Chromium keeps them; so are the ones here.

import { badgeOf } from "../../../core/src/shared/model";

export type Rgb = readonly [number, number, number];

export const BLINK_MS = 450; // (the widget's Timer)
export const PULSES = 6; // (three blinks: a step dimmed, a step whole, three times)
export const DIMMED = 0.2; // (the widget's opacity)

// The widget's colours where the panel's aren't known: Breeze's and Breeze Dark's [Colors:Window] ForegroundNegative
// and ForegroundPositive (the same in both)
export const BREEZE_BADGE = { negative: "#da4453", positive: "#27ae60" } as const;

// What the badge shows for the window's view (WindowView.badge): its label (1 to 9, then 9+) and whether it's the
// chats that need you (urgent: red) or those that finished unseen (green); none: no badge
export interface TrayBadge { label: string; urgent: boolean }

export function trayBadge(badge: { waiting: number; finished: number }): TrayBadge | undefined {
  const shown = badgeOf(badge.waiting, badge.finished);
  return shown && { label: shown.value > 9 ? "9+" : String(shown.value), urgent: badge.waiting > 0 };
}

// A badge label's picture (build/tray: badge-<label>.png, and -2x.png at twice the scale)
export function badgeFile(label: string, double = false): string {
  return `badge-${label.replace("+", "plus")}${double ? "-2x" : ""}.png`;
}

// The badge's colour: the panel's red or green where it's known (#rrggbb), else Breeze's
export function badgeFill(urgent: boolean, panel?: { negative?: string; positive?: string }): string {
  const given = (urgent ? panel?.negative : panel?.positive)?.toLowerCase();
  return given && /^#[0-9a-f]{6}$/.test(given) ? given : urgent ? BREEZE_BADGE.negative : BREEZE_BADGE.positive;
}

export function rgbOf(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
}

// How much of the pixel at x, y a pill covers (a rectangle w × h at left, top, its ends half circles), 4 × 4 samples
function pill(x: number, y: number, left: number, top: number, w: number, h: number): number {
  const r = h / 2;
  let inside = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const sx = x + (i + 0.5) / 4;
      const sy = y + (j + 0.5) / 4;
      const cx = Math.min(Math.max(sx, left + r), left + w - r);
      if ((sx - cx) ** 2 + (sy - top - r) ** 2 <= r * r) inside++;
    }
  }
  return inside / 16;
}

// The icon (its bitmap, px × px) with its badge at its top right corner: label, the label's bitmap (white, its alpha
// the label's ink), w × h, the badge's size; fill, its colour; gap, the ring's width (a pixel at 22 px, two at 44).
// A new bitmap; a label that doesn't fit, or a bitmap that isn't as big as it says: the icon as it is
export function withBadge(icon: Buffer, px: number, label: Buffer, w: number, h: number, fill: Rgb, gap: number): Buffer {
  const out = Buffer.from(icon);
  if (w > px || h > px || icon.length < px * px * 4 || label.length < w * h * 4) return out;
  const left = px - w;
  const paint = [fill[2], fill[1], fill[0], 255]; // (BGRA, opaque)
  for (let y = 0; y < Math.min(px, h + gap + 1); y++) {
    for (let x = Math.max(0, left - gap - 1); x < px; x++) {
      const ring = pill(x, y, left - gap, -gap, w + 2 * gap, h + 2 * gap);
      if (!ring) continue;
      const badge = pill(x, y, left, 0, w, h);
      const ink = x >= left && y < h ? label[(y * w + x - left) * 4 + 3] / 255 : 0;
      const at = (y * px + x) * 4;
      for (let c = 0; c < 4; c++) {
        let v = out[at + c] * (1 - ring); // (the ring: Talpy cleared, the panel shows)
        v = paint[c] * badge + v * (1 - badge);
        v = 255 * ink + v * (1 - ink);
        out[at + c] = Math.round(v);
      }
    }
  }
  return out;
}

// A bitmap at a part of its opacity (by: 0.2, the blink's dimmed step); a new one
export function dimmed(bitmap: Buffer, by = DIMMED): Buffer {
  const out = Buffer.alloc(bitmap.length);
  for (let i = 0; i < bitmap.length; i++) out[i] = Math.round(bitmap[i] * by);
  return out;
}
