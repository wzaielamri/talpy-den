// A question under a line, or on a card (a Delete…'s, a Move to project…'s: DeleteAsk.tsx, MoveAsk.tsx): while it's
// there, Escape and a press anywhere else let it be; once it can be answered, the button that lets it be has the
// keyboard, so Enter never does it. Gone, the keyboard is back where it was asked from.

import { type RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

// askFor: what its box carries (data-ask-for; the same chat in two lists has two), and its line's own button that asks it
// (IconButton's askFor: that one toggles it). The button that lets it be takes the ref
export function useAsk(askFor: string, open: boolean, ready: boolean, close: () => void): RefObject<HTMLButtonElement> {
  const no = useRef<HTMLButtonElement>(null);
  const from = useRef<HTMLElement | null>(null); // (where the keyboard was)
  useLayoutEffect(() => {
    if (!ready || !no.current) return;
    const box = no.current.closest("[data-ask-for]");
    if (!box?.contains(document.activeElement)) from.current = document.activeElement as HTMLElement | null;
    no.current.focus();
  }, [ready]);
  useLayoutEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const press = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest?.(`[data-ask-for="${CSS.escape(askFor)}"]`)) close();
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", press, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", press, true);
      // (on nothing: its box is gone; or in the box still, about to go with its component)
      const at = document.activeElement;
      if (at === document.body || at?.closest(`[data-ask-for="${CSS.escape(askFor)}"]`)) from.current?.focus({ preventScroll: true });
    };
  }, [open]);
  return no;
}
