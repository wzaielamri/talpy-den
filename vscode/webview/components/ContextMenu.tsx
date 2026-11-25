// VS Code's context menu, drawn once for the pages (the app's toolbar's … menu, the chat menu): the look of
// `.monaco-menu` (styles.css `.toolbar-menu`: each value there says where it was read), its keys VS Code's (util/menuKeys.ts,
// held through util/popupKeys.ts: while it's open the keys it acts on are its own, ↑ ↓ Home End Enter Space Escape
// Tab without Ctrl, Alt or Meta, and the rest go on, Ctrl+Shift+P and Ctrl+, too), the keyboard back where it was when
// it closes (before an item runs, as VS Code gives it back), a press elsewhere closes it. It opens inside the page: at
// the pointer (after it, flipped before it where it does not fit, as VS Code places it: util/menuPlace.ts), at a row
// (below it, else above it), or under a button with its end at the button's; kept inside the window, what doesn't fit
// scrolls.
// Rows: an entry (a check where `checked`, its key after it, `keepOpen` runs it without closing the menu) or a palette
// row of colour swatches (VS Code's `circle-filled` each, in its colour, its label the tooltip and the name, the
// checked one marked; one with no colour an empty ring). The classes `toolbar-menu`, `toolbar-menu-label`,
// `toolbar-menu-keybinding` and `[role=separator]` stay beside VS Code's (`monaco-menu`, `action-item`, `keybinding`)
// for the app's smoke tests.

import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { CODICONS } from "../util/dialogs";
import { I, Icon } from "../util/icons";
import { menuHolds, menuStep, paletteStep } from "../util/menuKeys";
import { placeAtElement, placeAtPoint } from "../util/menuPlace";
import { holdKeys } from "../util/popupKeys";

export interface MenuEntry { id: string; label: string; key?: string; checked?: boolean; keepOpen?: boolean; disabled?: boolean; title?: string; run(): void }
export interface MenuPalette { palette: { id: string; label: string; color: string | null; checked: boolean; run(): void }[] }
// at the pointer; under its button, its end at the button's; or at a row (Shift+F10, the ContextMenu key), as VS Code's
// lists open theirs at the focused row
export type MenuAt = { x: number; y: number } | { under: HTMLElement } | { row: HTMLElement };

const ROW = "[data-row]"; // (an entry, or a palette row: the keyboard's stops, ↑ ↓)
const STOP = "button:not(:disabled)"; // (what takes the keyboard in a row)

export function ContextMenu(p: { label: string; groups: (MenuEntry | MenuPalette)[][]; at: MenuAt; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null); // (where the keyboard was as it opened)
  const props = useRef(p);
  props.current = p;
  const anchorOf = () => ("under" in props.current.at ? props.current.at.under : null); // (read as used: the button may be drawn again)
  const under = "under" in p.at ? p.at.under : null;

  // Open: where it goes, inside the window (at a point as VS Code's context view places it: util/menuPlace.ts)
  useLayoutEffect(() => {
    const menu = box.current;
    if (!menu) return;
    const at = props.current.at;
    const width = menu.offsetWidth;
    if ("under" in at) {
      const button = at.under.getBoundingClientRect();
      menu.style.left = `${Math.max(4, Math.min(button.right - width, window.innerWidth - width - 4))}px`;
      menu.style.top = `${button.bottom + 2}px`;
      menu.style.maxHeight = `${Math.max(60, window.innerHeight - button.bottom - 6)}px`;
    } else {
      menu.style.maxHeight = `${window.innerHeight}px`;
      const size = { width, height: menu.offsetHeight }, room = { width: window.innerWidth, height: window.innerHeight };
      const spot = "row" in at ? placeAtElement(at.row.getBoundingClientRect(), size, room) : placeAtPoint(at, size, room);
      menu.style.left = `${spot.left}px`;
      menu.style.top = `${spot.top}px`;
    }
  }, [under]);

  // Closed: the keyboard back where it was before it opened
  const close = () => {
    const back = before.current ?? anchorOf();
    before.current = null;
    props.current.onClose();
    if (back?.isConnected) back.focus();
  };
  const choose = (run: () => void, keepOpen?: boolean) => {
    if (!keepOpen) close();
    run();
  };

  // Open: the keyboard on its first item (where it was kept, to go back to); its keys its own; a press elsewhere closes it
  useEffect(() => {
    const menu = box.current;
    if (!menu) return undefined;
    const active = document.activeElement;
    before.current = active instanceof HTMLElement && active !== document.body ? active : anchorOf();
    const outside = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node) && !anchorOf()?.contains(e.target as Node)) props.current.onClose();
    };
    document.addEventListener("mousedown", outside, true);
    const rows = () => [...menu.querySelectorAll<HTMLElement>(ROW)].filter((r) => r.matches(STOP) || r.querySelector(STOP));
    const stopOf = (row: HTMLElement) => (row.matches(STOP) ? row : row.querySelector<HTMLElement>(`${STOP}[aria-checked=true]`) ?? row.querySelector<HTMLElement>(STOP));
    const first = rows()[0];
    if (first) stopOf(first)?.focus();
    const keys = holdKeys({
      inside: (t) => menu.contains(t),
      key: (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return false;
        const list = rows();
        const now = document.activeElement as HTMLElement | null;
        const at = list.findIndex((r) => r === now || r.contains(now));
        const swatches = now?.closest("[data-palette]") ? [...now.closest("[data-palette]")!.querySelectorAll<HTMLElement>(STOP)] : [];
        if (swatches.length && now) {
          const to = paletteStep(swatches.length, swatches.indexOf(now), e.key);
          if (to !== null) {
            e.preventDefault();
            swatches[to].focus();
            return true;
          }
        }
        const step = menuStep(list.length, at, e.key);
        if (step === null) {
          if (!menuHolds(e.key)) return false;
          if (e.key !== "Enter" && e.key !== " ") e.preventDefault(); // (held with no item to act on)
          return true;
        }
        if (step === "run") return true; // (the item's own: its click)
        e.preventDefault();
        if (step === "close") close();
        else stopOf(list[step])?.focus();
        return true;
      },
    });
    return () => {
      document.removeEventListener("mousedown", outside, true);
      keys();
    };
  }, []);

  return (
    <div ref={box} class="monaco-menu toolbar-menu" role="menu" aria-label={p.label} tabIndex={-1}
      onFocusOut={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !box.current?.contains(to) && !anchorOf()?.contains(to)) props.current.onClose();
      }}>
      {p.groups.flatMap((group, g) => [
        ...(g ? [<div key={`line-${g}`} class="action-label separator toolbar-menu-separator" role="separator" />] : []),
        ...group.map((row, i) => "palette" in row ? (
          <div key={`palette-${g}-${i}`} class="action-item menu-palette" role="group" data-row data-palette>
            {row.palette.map((c) => (
              <button key={c.id} type="button" class={`menu-swatch${c.checked ? " checked" : ""}`} role="menuitemradio" aria-checked={c.checked}
                aria-label={c.label} title={c.label} onClick={() => choose(c.run)}>
                {c.color ? (
                  // (data-chat-color: its id, for the edge a black or white dot gets where it would vanish, styles.css)
                  <span class="menu-swatch-dot" data-chat-color={c.id} style={{ color: c.color }}><Icon name={CODICONS["circle-filled"]} /></span>
                ) : (
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                    <circle cx="8" cy="8" r="4.5" fill="none" stroke="currentColor" stroke-width="1" />
                  </svg>
                )}
              </button>
            ))}
          </div>
        ) : (
          <button key={row.id || row.label} type="button" class={`action-item action-menu-item${row.checked ? " checked" : ""}`} data-row
            role={row.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={row.checked} disabled={row.disabled} title={row.title}
            onClick={() => choose(row.run, row.keepOpen)}>
            <span class="menu-item-check" aria-hidden="true">{row.checked ? <Icon name={I.done} /> : null}</span>
            <span class="action-label toolbar-menu-label">{row.label}</span>
            {row.key ? <span class="keybinding toolbar-menu-keybinding">{row.key}</span> : null}
          </button>
        )),
      ])}
    </div>
  );
}
