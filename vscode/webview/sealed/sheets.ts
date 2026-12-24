// What a chat's page (components/PdfPages.tsx, SvgPicture.tsx), the sealed frame in it (frame.ts) and the worker that
// draws a PDF in that (draw.ts) agree on. Drawing a PDF is taken for running what whoever made it wrote: all the worker
// is given is the PDF's bytes and which pages to draw. What comes back is numbers, looked at in the frame and again in
// the page (heard), and drawn pages, which stay in the frame: what the numbers say is ours to put in words.

// The most pages that are drawn (Open has the rest), and a page's most pixels
export const PAGES_MAX = 100;
export const PIXELS_MAX = 8_000_000;
// A page's widest, and what's around each, in CSS pixels (so a page is seen as a sheet of a document, on the ground it
// lies on, whatever is drawn on it)
const WIDEST = 800;
const GAP = 8;
// A page is at most this many times as high as the sheets are wide: a longer one is drawn narrower
const LONGEST = 10;

export type Size = readonly [width: number, height: number];
export interface Sheet { left: number; top: number; width: number; height: number }

// Where each page is, by its size, in a frame so wide; and how high they are together
export function sheets(wide: number, sizes: readonly Size[]): { at: Sheet[]; height: number } {
  const most = Math.max(1, Math.min(WIDEST, wide - 2 * GAP));
  let top = GAP;
  const at = sizes.map(([w, h]) => {
    const width = Math.max(1, Math.round(Math.min(most, (most * LONGEST * w) / h)));
    const height = Math.max(1, Math.round((width * h) / w));
    const sheet = { left: Math.round((wide - width) / 2), top, width, height };
    top += height + GAP;
    return sheet;
  });
  return { at, height: at.length ? top : 0 };
}

// Those that show between two heights: the first's number, the last's
export function between(at: readonly Sheet[], top: number, bottom: number): [number, number] {
  let from = 0;
  while (from < at.length - 1 && at[from].top + at[from].height < top) from++;
  let to = from;
  while (to < at.length - 1 && at[to + 1].top <= bottom) to++;
  return [from, to];
}

// How wide an SVG is that has no width of its own, only a shape: it takes all there is
export const WIDE = 10_000;

// What the frame is told. A PDF: once the script of its worker, which starts with it and waits, and once the PDF, read
// meanwhile; then, as it changes, where each page is,
// which to keep (from, to) and which to draw (pages by number from 0, so wide in device pixels, the first wanted first),
// and how long its worker has for all that's still to do (ms, 0: nothing is, and none is started); stop: its worker ends.
// An SVG: once its data: URL, then its size (dense: device pixels to a CSS one); still: it stops moving. here: it's asked
// whether it answers
export type ToFrame =
  | { code: string }
  | { pdf: ArrayBuffer }
  | { at: readonly Sheet[]; keep: Range; draw: Draw[]; ms: number }
  | { stop: true }
  | { picture: string; dark: boolean }
  | { width: number; height: number; dense: number }
  | { still: true }
  | { here: true };
export type Range = readonly [from: number, to: number];
export type Draw = readonly [page: number, width: number];

// What the worker is told: the PDF, and what an earlier one said of it already (whether how many pages, whose sizes);
// then which pages to draw
export type ToWorker = { pdf: ArrayBuffer; counted: boolean; sized: number[] } | { draw: Draw[] };

// What the frame says, and the worker of these all but ready, here and picture: numbers, the first of them which it is
export const SAYS = { ready: 1, pages: 2, size: 3, drawn: 4, cant: 5, stopped: 6, here: 7, picture: 8 } as const;
// (cant: why; stopped: whether its worker was told to, or its time was up: by the clock, or as it says so itself, for a
// page that takes too much)
export const LOCKED = 1;
export const BROKEN = 2;
export const TOLD = 0;
export const LATE = 1;

export type Said =
  | { is: "ready" | "here" }   // (there, to be given what it draws; still there)
  | { is: "pages"; count: number }
  | { is: "size"; page: number; width: number; height: number }
  | { is: "drawn"; page: number; width: number; lacks: number }   // (so wide in device pixels; 1: something isn't on it)
  | { is: "cant"; why: number }
  | { is: "stopped"; why: number }
  | { is: "picture"; width: number; height: number; moves: number };   // (an SVG's size; 1: it may move)

const whole = (from: number, to: number) => (n: unknown): boolean => Number.isInteger(n) && (n as number) >= from && (n as number) <= to;
const long = (n: unknown): boolean => typeof n === "number" && n >= 0.01 && n <= 1e6;
const page = whole(0, PAGES_MAX - 1), either = whole(0, 1);

const SHAPES: Record<number, readonly [Said["is"], Record<string, (n: unknown) => boolean>]> = {
  [SAYS.ready]: ["ready", {}],
  [SAYS.pages]: ["pages", { count: whole(1, 1e6) }],
  [SAYS.size]: ["size", { page, width: long, height: long }],
  [SAYS.drawn]: ["drawn", { page, width: whole(0, 1e5), lacks: either }],
  [SAYS.cant]: ["cant", { why: whole(LOCKED, BROKEN) }],
  [SAYS.stopped]: ["stopped", { why: whole(TOLD, LATE) }],
  [SAYS.here]: ["here", {}],
  [SAYS.picture]: ["picture", { width: long, height: long, moves: either }],
};

// One of them, null: none there is (one number too many, a name in a number's place, one out of its range)
export function heard(data: unknown): Said | null {
  const is: unknown = Array.isArray(data) ? data[0] : null;
  if (typeof is !== "number" || !Object.hasOwn(SHAPES, is)) return null;
  const said = data as unknown[], parts = Object.entries(SHAPES[is][1]);
  if (said.length !== parts.length + 1 || !parts.every(([, fits], i) => fits(said[i + 1]))) return null;
  return { is: SHAPES[is][0], ...Object.fromEntries(parts.map(([name], i) => [name, said[i + 1]])) } as Said;
}
