// Motion in the list and the numbers (the widget does the same in Plasma):
// a chat's row that moves (it needs you, it finished, a row above it grew)
// slides from where it was to where it is, a new one fades in, and a number
// glides to its new value. Only transform and opacity animate: the
// compositor's work, no layout. Less motion asked for: nothing moves.

import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { reducedMotion } from "../pets/motion";

const SLIDE: KeyframeAnimationOptions = { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };
const APPEAR: KeyframeAnimationOptions = { duration: 380, easing: "cubic-bezier(0.5, 1, 0.89, 1)" };

// The rows: the container's children with data-flip="their key" (one key a
// row: two of one key and the first slid from where the second is at every
// render: GroupSection's listKeys); the container is their offsetParent
// (position: relative), so where a row is doesn't count what it's sliding by
export function useFlip(ref: RefObject<HTMLElement>): void {
  const spots = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !box.offsetParent) return; // (hidden, another tab showing: where they were stays)
    const was = spots.current;
    const rows = (Array.from(box.children) as HTMLElement[]).filter((row) => row.dataset.flip);
    const tops = rows.map((row) => [row.dataset.flip!, row.offsetTop] as const);
    if (was && !reducedMotion() && !document.hidden)
      slides(was, tops).forEach((by, i) => {
        if (by === "new") rows[i].animate([{ opacity: 0, transform: "translateX(-10px)" }, { opacity: 1, transform: "none" }], APPEAR);
        else if (by !== null) rows[i].animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], SLIDE);
      });
    spots.current = new Map(tops);
  });
}

// What each row of a list does at a render, of the rows' keys and tops in order and where each key was at the last
// one (was): "new" (it fades in), how far from its place it starts its slide (px, below it when positive: where it
// was), or null (it stays)
export function slides(was: ReadonlyMap<string, number>, tops: readonly (readonly [string, number])[]): ("new" | number | null)[] {
  return tops.map(([key, y]) => {
    const from = was.get(key);
    return from === undefined ? "new" : Math.abs(from - y) >= 1 ? from - y : null;
  });
}

// A number shown gliding to its new value over ms
export function useGlide(value: number, ms = 600): number {
  const [shown, setShown] = useState(value);
  const at = useRef(value);
  useEffect(() => {
    const from = at.current;
    if (reducedMotion() || document.hidden || Math.abs(value - from) < 0.5) {
      at.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const step = (): void => {
      const t = Math.min(1, (performance.now() - start) / ms);
      at.current = from + (value - from) * (1 - (1 - t) ** 3);
      setShown(at.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}
