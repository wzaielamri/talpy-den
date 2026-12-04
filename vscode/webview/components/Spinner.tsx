import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { onPageSeen, pageSeen } from "../pets/beat";
import { useReducedMotion } from "./BlinkDot";

// A spinner's turn: VS Code's own ~spin (codicon-spin 1.5s steps(30)), a turn in 1.5 s, 30 moves, 20 a second
export const SPIN_MS = 1500;
export const SPIN_STEPS = 30;
const TURN: Keyframe[] = [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }];

// Something busy (a tab's first read, a host being checked, a rule being written, a task in a dialog's status line):
// a spinner turned by an animation of its transform alone, which the compositor runs, so it keeps turning while the
// page's main thread is busy (a tab's answer drawn), in VS Code's steps, so a frame is drawn only when it moves. Measured
// in Electron 45, compositing on the GPU (one spinner, the browser, GPU and page processes): about 6% of a core while
// it shows; turned at every frame of the screen 14 to 16% (more on a faster screen); turned from the page in its
// beat's steps (four a second, 45° each), as it was, 2 to 3%, but it stuttered and stood still whenever the page was
// busy. Every spinner keeps the page clock's phase (its start at the clock's 0), so two move on the same frames (three
// out of phase: 10%). Still with less motion asked for, and while nobody sees the page (beat.ts onPageSeen: no frame
// at all). label: what it says to a screen reader (role status); without one it's hidden from it.
export function Spinner({ class: cls = "spinner", label, children }: { class?: string; label?: string; children?: ComponentChildren }) {
  const box = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const el = box.current;
    if (!el || still || typeof el.animate !== "function") return undefined;
    let turn: Animation | undefined;
    const seen = (on: boolean): void => {
      if (on && !turn) {
        turn = el.animate(TURN, { duration: SPIN_MS, iterations: Infinity, easing: `steps(${SPIN_STEPS})` });
        turn.startTime = 0;
      } else if (!on && turn) {
        turn.cancel();
        turn = undefined;
      }
    };
    seen(pageSeen());
    const stop = onPageSeen(seen);
    return () => {
      stop();
      turn?.cancel();
    };
  }, [still]);
  return label
    ? <span class={cls} ref={box} role="status" aria-label={label}>{children}</span>
    : <span class={cls} ref={box} aria-hidden="true">{children}</span>;
}
