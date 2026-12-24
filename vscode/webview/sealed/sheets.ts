// What a chat's page (components/SvgPicture.tsx) and the sealed frame in it (frame.ts) agree on. What comes back from the
// frame is numbers, looked at in the page (heard), and the drawn picture stays there: what the numbers say is ours to put
// in words.

// The most pixels that are drawn
export const PIXELS_MAX = 8_000_000;
// How wide an SVG is that has no width of its own, only a shape: it takes all there is
export const WIDE = 10_000;

export interface Sheet { left: number; top: number; width: number; height: number }

// What the frame is told: once the SVG's data: URL, then its size (dense: device pixels to a CSS one); still: it stops
// moving. here: it's asked whether it answers
export type ToFrame =
  | { picture: string; dark: boolean }
  | { width: number; height: number; dense: number }
  | { still: true }
  | { here: true };

// What the frame says: numbers, the first of them which it is
export const SAYS = { ready: 1, drawn: 4, cant: 5, here: 7, picture: 8 } as const;

export type Said =
  | { is: "ready" | "drawn" | "cant" | "here" }   // (there, to be given what it draws; still there)
  | { is: "picture"; width: number; height: number; moves: number };   // (an SVG's size; 1: it may move)

const whole = (from: number, to: number) => (n: unknown): boolean => Number.isInteger(n) && (n as number) >= from && (n as number) <= to;
const long = (n: unknown): boolean => typeof n === "number" && n >= 0.01 && n <= 1e6;

const SHAPES: Record<number, readonly [Said["is"], Record<string, (n: unknown) => boolean>]> = {
  [SAYS.ready]: ["ready", {}],
  [SAYS.drawn]: ["drawn", {}],
  [SAYS.cant]: ["cant", {}],
  [SAYS.here]: ["here", {}],
  [SAYS.picture]: ["picture", { width: long, height: long, moves: whole(0, 1) }],
};

// One of them, null: none there is (one number too many, a name in a number's place, one out of its range)
export function heard(data: unknown): Said | null {
  const is: unknown = Array.isArray(data) ? data[0] : null;
  if (typeof is !== "number" || !Object.hasOwn(SHAPES, is)) return null;
  const said = data as unknown[], parts = Object.entries(SHAPES[is][1]);
  if (said.length !== parts.length + 1 || !parts.every(([, fits], i) => fits(said[i + 1]))) return null;
  return { is: SHAPES[is][0], ...Object.fromEntries(parts.map(([name], i) => [name, said[i + 1]])) } as Said;
}
