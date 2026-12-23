// A file's path in a reply, as code (`~/notes/design.md`): a click shows the file in the chat, unfolding its line
// (MadeLine: under the reply, or under the step that made it) and going to it; a PDF opens in your PDF viewer, as a click
// on its line does. Only a file that has a line in the conversation, so a path an agent writes reads nothing by itself
// and starts no program.
import { useEffect, useRef } from "preact/hooks";
import type { PaneItem } from "../../../core/src/shared/pane";
import { madeTip } from "../components/MadeLine";

// The line of the file a reply (its key) names as word: its whole path, or how it's written from the home folder
// (~/notes/a.md) or the chat's (docs/a.md), as the line says (Made.short: never by its end alone, another file's can be
// the same), a line's number after it or not; the reply's own line first, else the nearest above, else the nearest
// below. undefined: none
export function madeNamed(items: readonly PaneItem[], key: string, word: string): PaneItem | undefined {
  const said = word.trim().replace(/(:\d+([:-]\d+)*)$/, "").replace(/^\.\//, "");
  if (said.length > 4096 || !/\.\w{2,8}$/.test(said)) return undefined;
  const named = (it: PaneItem | undefined) => it?.kind === "made" && !!it.made && (it.made.path === said || !!it.made.short?.includes(said));
  const at = items.findIndex((it) => it.kind === "claude" && String(it.key) === key);
  if (at < 0) return undefined;
  const own = items.slice(at + 1).find((it) => it.of === items[at].key && named(it));
  if (own) return own;
  for (let i = at - 1; i >= 0; i--) if (named(items[i])) return items[i];
  return items.slice(at + 1).find(named);
}

// On the list (its own listeners, so no row is drawn for it): a path that has a line is underlined under the pointer
// (data-shows: styles.css), the whole path of the file in its tooltip. touched: you may have scrolled the list since
export function NamedFiles({ list, items, host, show, touched }: {
  list: { readonly current: HTMLElement | null }; items: () => readonly PaneItem[]; host: string; show: (it: PaneItem) => void; touched: () => void;
}) {
  const now = useRef({ items, host, show, touched });
  now.current = { items, host, show, touched };
  useEffect(() => {
    const el = list.current;
    if (!el) return undefined;
    const lineOf = (t: EventTarget | null): [HTMLElement, PaneItem | undefined] | null => {
      const code = t instanceof Element ? t.closest<HTMLElement>("code") : null;
      if (!code || code.closest("pre, a, .pane-made")) return null;
      const row = code.closest<HTMLElement>(".pane-claude[data-key]");
      return row ? [code, madeNamed(now.current.items(), row.dataset.key!, code.textContent ?? "")] : null;
    };
    const over = (e: MouseEvent) => {
      const at = lineOf(e.target);
      if (!at) return;
      const [code, it] = at;
      if (it) {
        code.dataset.shows = "";
        code.title = madeTip(it.made!, now.current.host);
      } else if (code.dataset.shows !== undefined) {
        delete code.dataset.shows;
        code.removeAttribute("title");
      }
    };
    const click = (e: MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !(document.getSelection()?.isCollapsed ?? true)) return;
      const it = lineOf(e.target)?.[1];
      if (it) now.current.show(it);
    };
    const touch = (e: Event) => {
      if (!(e instanceof WheelEvent && e.ctrlKey)) now.current.touched();   // (Ctrl and the wheel: the text's size)
    };
    const touches = ["wheel", "touchmove", "pointerdown", "keydown"];
    el.addEventListener("mouseover", over);
    el.addEventListener("click", click);
    for (const t of touches) el.addEventListener(t, touch, { passive: true });
    return () => {
      for (const t of touches) el.removeEventListener(t, touch);
      el.removeEventListener("mouseover", over);
      el.removeEventListener("click", click);
    };
  }, []);
  return null;
}
