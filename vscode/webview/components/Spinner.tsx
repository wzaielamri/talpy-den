import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { cancelBeat, nextStep, stepOf } from "../pets/beat";
import { spinTurn } from "../util/dialogs";
import { useReducedMotion } from "./BlinkDot";

// Something busy (a tab's first read, a host being checked, a rule being written, a task in a dialog's status line):
// a spinner turned in the page's steps (pets/beat.ts nextStep: an eighth of a turn each, four a second, on the frames
// of all that moves in steps), not by a CSS animation, which drew the page at every frame of the screen as long as it
// showed. Still with less motion asked for, and while nobody sees the page (no beat comes). label: what it says to a
// screen reader (role status); without one it's hidden from it.
export function Spinner({ class: cls = "spinner", label, children }: { class?: string; label?: string; children?: ComponentChildren }) {
  const box = useRef<HTMLSpanElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const el = box.current;
    if (!el || still) return undefined;
    let wish = 0;
    let stopped = false;
    const turn = (now: number): void => {
      el.style.transform = `rotate(${spinTurn(stepOf(now))}deg)`;
    };
    const step = (): void => {
      wish = nextStep((now) => {
        if (stopped) return;
        turn(now);
        step();
      });
    };
    turn(performance.now());
    step();
    return () => {
      stopped = true;
      cancelBeat(wish);
      el.style.transform = "";
    };
  }, [still]);
  return label
    ? <span class={cls} ref={box} role="status" aria-label={label}>{children}</span>
    : <span class={cls} ref={box} aria-hidden="true">{children}</span>;
}
