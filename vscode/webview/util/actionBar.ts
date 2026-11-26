// VS Code 1.147's ActionBar to the keys (vs/base/browser/ui/actionbar, the bundle's, as its view title's and its editor
// title's toolbars make it: horizontal, no preventLoopNavigation, no focusOnlyEnabledItems): one Tab stop (the item last
// focused, tabindex 0, the others -1: its items' focus() and blur()), ← and → to the one before and after, round from
// either end, Home and End to the first and last, Enter and Space run it (a button's own); one that can't act now is
// still there to the keys, as VS Code's disabled action items are (aria-disabled); a press on an item takes no focus
// (its action items stop their mousedown). For a bar whose buttons (its children) are its items: the tile's frame
// (area/Frame.tsx), the app's toolbar (components/AppToolbar.tsx). Its stops are set after each draw.

import type { JSX, RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

export function useActionBar(): { ref: RefObject<HTMLDivElement>; props: Pick<JSX.HTMLAttributes<HTMLDivElement>, "onMouseDown" | "onFocusIn" | "onKeyDown"> } {
  const ref = useRef<HTMLDivElement>(null);
  const stop = useRef(0);
  const buttons = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>(":scope > button") ?? []);
  useLayoutEffect(() => {
    const all = buttons();
    if (stop.current >= all.length) stop.current = 0;
    all.forEach((b, i) => (b.tabIndex = i === stop.current ? 0 : -1));
  });
  const focusAt = (i: number) => {
    const all = buttons();
    if (!all.length) return;
    stop.current = (i + all.length) % all.length;
    all.forEach((b, k) => (b.tabIndex = k === stop.current ? 0 : -1));
    all[stop.current].focus();
  };
  return {
    ref,
    props: {
      // (a press on an item takes no focus: the keyboard stays where it is)
      onMouseDown: (e) => {
        if (buttons().some((b) => b.contains(e.target as Node))) e.preventDefault();
      },
      onFocusIn: (e) => {
        const i = buttons().indexOf(e.target as HTMLButtonElement);
        if (i >= 0 && i !== stop.current) focusAt(i);
      },
      onKeyDown: (e) => {
        const i = buttons().indexOf(document.activeElement as HTMLButtonElement);
        if (i < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const to = e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowRight" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? -1 : null;
        if (to === null) return;
        e.preventDefault();
        e.stopPropagation();
        focusAt(to);
      },
    },
  };
}
