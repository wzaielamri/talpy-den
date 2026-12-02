// VS Code 1.147's ActionBar to the keys (vs/base/browser/ui/actionbar, the bundle's, as its view title's and its editor
// title's toolbars make it: horizontal, no preventLoopNavigation, no focusOnlyEnabledItems): one Tab stop (the item last
// focused, tabindex 0, the others -1: its items' focus() and blur()), ← and → to the one before and after, round from
// either end, Home and End to the first and last, Enter and Space run it (a button's own); one that can't act now is
// still there to the keys, as VS Code's disabled action items are (aria-disabled); a press on an item takes no focus
// (its action items stop their mousedown). For a bar whose buttons (its children) are its items: the app's toolbar
// (components/AppToolbar.tsx); and Talpy Chat's bar (chat/ChatBar.tsx: a tile's frame, area/Frame.tsx, and the chat
// page's), whose items are its buttons and its tools' (items), some of which its width hides (watch: hides, the
// tools'): only those it shows are its items to the keys then, and a button turned off (disabled: Smaller text at the
// smallest) is none. Its stop is set after each draw: the one last focused while it's there, else the first it shows;
// as its width changes (watch), the first it shows if its stop hid. restop: set them again (its tools drawn by another
// part of the page: a tile's view).

import type { JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

export interface ActionBar {
  ref: RefObject<HTMLDivElement>;
  props: Pick<JSX.HTMLAttributes<HTMLDivElement>, "onMouseDown" | "onFocusIn" | "onKeyDown">;
  restop(): void;
}

export function useActionBar(o: { items?: string; watch?: { hides: string } } = {}): ActionBar {
  const ref = useRef<HTMLDivElement>(null);
  const stop = useRef<HTMLButtonElement | null>(null);
  const items = o.items ?? ":scope > button";
  const every = () => Array.from(ref.current?.querySelectorAll<HTMLButtonElement>(items) ?? []);
  const hides = (b: Element) => !!o.watch && !!b.closest(o.watch.hides);
  // (its items to the keys, as shown now: read where the layout is read anyway, a key, a change of its width)
  const shown = () => every().filter((b) => !b.disabled && (!hides(b) || b.getClientRects().length > 0));
  const mark = (all: HTMLButtonElement[]) => {
    for (const b of all) {
      const want = b === stop.current ? 0 : -1;
      if (b.tabIndex !== want) b.tabIndex = want;
    }
  };
  // (after a draw. Its stop: the one you moved it to while it's there, else the first it shows; that's read again only
  // when its items changed (a tool came or went, one turned off or on), so a draw as you type reads no layout)
  const chosen = useRef(false);
  const picked = useRef<HTMLButtonElement[]>([]);
  const restop = () => {
    const all = every();
    const live = all.filter((b) => !b.disabled);
    if (stop.current && !live.includes(stop.current)) chosen.current = false;
    const same = live.length === picked.current.length && live.every((b, i) => b === picked.current[i]);
    if (!chosen.current && (!same || !stop.current)) {
      stop.current = live.find((b) => !hides(b) || b.getClientRects().length > 0) ?? live[0] ?? null;
      picked.current = live;
    }
    mark(all);
  };
  useLayoutEffect(restop);
  // (its width changed: its stop, if it hid, the first it shows)
  useEffect(() => {
    const el = ref.current;
    if (!o.watch || !el || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => {
      const now = shown();
      if (stop.current && now.includes(stop.current)) return;
      stop.current = now[0] ?? null;
      mark(every());
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const focusAt = (all: HTMLButtonElement[], i: number) => {
    if (!all.length) return;
    stop.current = all[(i + all.length) % all.length];
    chosen.current = true;
    mark(every());
    stop.current.focus();
  };
  return {
    ref,
    restop,
    props: {
      // (a press on an item takes no focus: the keyboard stays where it is)
      onMouseDown: (e) => {
        if (every().some((b) => b.contains(e.target as Node))) e.preventDefault();
      },
      onFocusIn: (e) => {
        if (e.target === stop.current) return;
        const all = shown();
        const i = all.indexOf(e.target as HTMLButtonElement);
        if (i >= 0) focusAt(all, i);
      },
      onKeyDown: (e) => {
        const all = shown();
        const i = all.indexOf(document.activeElement as HTMLButtonElement);
        if (i < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const to = e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowRight" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? -1 : null;
        if (to === null) return;
        e.preventDefault();
        e.stopPropagation();
        focusAt(all, to);
      },
    },
  };
}
