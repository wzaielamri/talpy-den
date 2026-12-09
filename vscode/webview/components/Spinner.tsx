import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { onPageSeen, pageSeen } from "../pets/beat";
import { useReducedMotion } from "./BlinkDot";

// A spinner's turn: VS Code's ~spin (codicon-spin), a turn in 1.5 s
export const SPIN_MS = 1500;
const TURN: Keyframe[] = [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }];

// What shows a wait (a spinner, a busy bar's bit: DialogLayer's BusyBar), moving for as long as it's shown and on is:
// an animation of its transform alone, which the compositor runs, so it keeps moving while the page's main thread is
// busy (a tab's answer drawn), smoothly, at every frame of the screen (the owner, 2026-12-09: in VS Code's steps, 20 a
// second, and the busy bar's 16 from the page's clock, it looked slow, "so people will think that Talpy Den is slow").
// Measured in Electron 45, compositing on the GPU (one spinner, the browser, GPU and page processes): 14 to 16% of a
// core while one shows (6% in steps); there only while something's busy. A spinner keeps the page clock's phase (its
// start at the clock's 0: two turn together); a busy bar starts from its start (from now). Still with less motion
// asked for, and while nobody sees the page (beat.ts onPageSeen: no frame at all).
export function useMoving(ref: RefObject<HTMLElement>, frames: Keyframe[], ms: number, { on = true, fromNow = false } = {}): void {
  const still = useReducedMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el || !on || still || typeof el.animate !== "function") return undefined;
    let moving: Animation | undefined;
    const seen = (shown: boolean): void => {
      if (shown && !moving) {
        moving = el.animate(frames, { duration: ms, iterations: Infinity, easing: "linear" });
        if (!fromNow) moving.startTime = 0;
      } else if (!shown && moving) {
        moving.cancel();
        moving = undefined;
      }
    };
    seen(pageSeen());
    const stop = onPageSeen(seen);
    return () => {
      stop();
      moving?.cancel();
    };
  }, [on, still]);
}

// Something busy (a tab's first read, a host being checked, a rule being written, a task in a dialog's status line):
// a spinner, turned by useMoving. label: what it says to a screen reader (role status); without one it's hidden from it.
export function Spinner({ class: cls = "spinner", label, children }: { class?: string; label?: string; children?: ComponentChildren }) {
  const box = useRef<HTMLSpanElement>(null);
  useMoving(box, TURN, SPIN_MS);
  return label
    ? <span class={cls} ref={box} role="status" aria-label={label}>{children}</span>
    : <span class={cls} ref={box} aria-hidden="true">{children}</span>;
}
