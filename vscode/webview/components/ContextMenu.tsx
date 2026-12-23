// VS Code's context menu, drawn once for the pages (the app's toolbar's … menu, the chat menu): the look of
// `.monaco-menu` (styles.css `.toolbar-menu`: each value there says where it was read), its keys VS Code's (util/menuKeys.ts,
// held through util/popupKeys.ts: while it's open the keys it acts on are its own, ↑ ↓ Home End PageUp PageDown Enter
// Space Escape Tab without Ctrl, Alt or Meta, and the rest go on, Ctrl+Shift+P and Ctrl+, too), the keyboard back where
// it was when it closes (before an item runs, as VS Code gives it back), a press elsewhere closes it, and so does the
// window losing the focus (VS Code's context menu hides on the window's blur: contextMenuHandler, `$(u, re.BLUR, () =>
// this.contextViewService.hideContextView(!0))`). Rows that change while it's open place it again inside the window;
// the row with the keyboard gone, the menu keeps the keyboard (its keys still its own). As VS Code 1.147's
// Menu (vs/base/browser/ui/menu/menu, read in the installed workbench bundle): it opens with no item having the keyboard
// (the context menu's `menu.focus(false)`: its list has it; ↓ then goes to the first, ↑ to the last); the pointer moving
// over an enabled item gives it the keyboard (its MOUSE_MOVE: setFocusedItem), over a disabled one or out of the menu
// none has it (MOUSE_OUT: focusedItem undefined), so one item at a time is lit. It opens inside the page where VS
// Code's context view puts it (util/menuPlace.ts): at the pointer (2 px under it, flipped before it where it does not
// fit), at a row (below it, else above it), or under a button (touching it, its end at the button's; above it where it
// doesn't fit below); never taller than the window less 35 px, what doesn't fit scrolls, and never past its edges.
// Rows: an entry (a check where `checked`, a colour's dot before its label where `dot` (Filter by Color's), its key
// after it, `keepOpen` runs it without closing the menu) or a palette
// row of colour swatches (VS Code's `circle-filled` each, in its colour, its label the tooltip and the name, the
// checked one marked; one with no colour an empty ring), the row named by its label. An entry with a `submenu` (the
// chat menu's Snooze) has VS Code's chevron-right at its end and opens its submenu as VS Code's Menu does: beside the
// menu (to its right, else its left), its first row level with the entry; the pointer over the entry, a click, → Enter
// or Space on it open it (the keys with its first row having the keyboard); in it ↑ ↓ Home End go round its rows, ← and
// Escape close it, the keyboard back on its entry; the pointer over another row closes it. One submenu deep. The
// classes `toolbar-menu`, `toolbar-menu-label`,
// `toolbar-menu-keybinding` and `[role=separator]` stay beside VS Code's (`monaco-menu`, `action-item`, `keybinding`)
// for the app's smoke tests.

import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { CODICONS } from "../util/dialogs";
import { I, Icon } from "../util/icons";
import { menuHolds, menuStep, paletteStep } from "../util/menuKeys";
import { menuRoom, placeAtElement, placeAtPoint, placeUnder } from "../util/menuPlace";
import { holdKeys } from "../util/popupKeys";

// (dot: a colour's dot before its label, a chat's own (.chat-dot): its id for the edge Black and White get, its colour)
// (submenu: its rows, shown beside it: an entry that has one runs nothing itself)
// (radio: a check that's one of a few to pick from, Talpy's level: read as a radio)
// (line: a line above it, in a submenu, as a menu's groups have between them)
export interface MenuEntry { id: string; label: string; key?: string; checked?: boolean; radio?: boolean; keepOpen?: boolean; disabled?: boolean; title?: string;
                             dot?: { id: string; color: string }; submenu?: MenuEntry[]; line?: boolean; run(): void }
// (a part's name over its rows, as the filter's menu has several: no row, the keyboard goes past it)
export interface MenuHeading { heading: string }
export interface MenuPalette { label?: string; palette: { id: string; label: string; color: string | null; checked: boolean; run(): void }[] }
// (a part of the caller's own among its rows: words the keyboard goes past, or, with field, a text field ↑ ↓ go to: while
// it has the keyboard, every key but ↑ ↓ Tab Escape is its own, and the pointer doesn't take the keyboard from it)
export interface MenuPart { part: ComponentChildren; field?: boolean }
// at the pointer; under its button, its end at the button's (start: its start at the button's); or at a row (Shift+F10,
// the ContextMenu key), as VS Code's lists open theirs at the focused row
export type MenuAt = { x: number; y: number } | { under: HTMLElement; start?: boolean } | { row: HTMLElement };

// A menu's width (the menu's or a submenu's, its height capped already): its widest row's, read at the window's top left
// (where it was, the room to the window's edge could squeeze it), then a pixel more. Sized to the pixel, the widest row
// lost a fraction of one to rounding at some zooms and fonts, and its label showed an ellipsis: "Chat ar…", "(claude
// --resum…" (the CI image's font at 110 %)
function roomy(menu: HTMLElement): void {
  menu.style.width = "";
  menu.style.left = "0px";
  menu.style.top = "0px";
  menu.style.width = `${Math.ceil(menu.getBoundingClientRect().width) + 1}px`;
}

const ROW = "[data-row]"; // (an entry, or a palette row: the keyboard's stops, ↑ ↓)
const SUB_ROW = "[data-sub-row]"; // (a submenu's entries)
const STOP = ":is(button:not(:disabled), input)"; // (what takes the keyboard in a row)

export function ContextMenu(p: { label: string; groups: (MenuEntry | MenuPalette | MenuHeading | MenuPart)[][]; at: MenuAt; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null);
  // the entry whose submenu is open (its id), the submenu, and whether its first row takes the keyboard as it opens
  const [sub, setSub] = useState<string | null>(null);
  const subBox = useRef<HTMLDivElement>(null);
  const subFirst = useRef(false);
  const [idBase] = useState(() => `td-menu-${++menus}`);
  const subNow = useRef<string | null>(null);
  subNow.current = sub;
  const openSub = (id: string | null, first = false) => {
    if (id !== null && id === subNow.current) {
      if (first) subBox.current?.querySelector<HTMLElement>(STOP)?.focus(); // (open already: its first row)
      return;
    }
    subFirst.current = first;
    setSub(id);
  };

  // A submenu open: beside the menu, to its right where it fits, else to its left, its first row level with its entry
  // (its padding and border above it), inside the window; its first row with the keyboard when a key opened it. A
  // window too narrow for it on either side (a 440 px dashboard): over the menu, under its entry (else above it), so
  // the entry the pointer is on stays uncovered (level with it, a click on the entry hit the submenu's first row)
  useLayoutEffect(() => {
    const menu = box.current;
    const list = subBox.current;
    const entry = sub && menu ? [...menu.querySelectorAll<HTMLElement>("[data-sub]")].find((e) => e.dataset.sub === sub) : null;
    if (!menu || !list || !entry) return;
    const room = { width: document.documentElement.clientWidth, height: window.innerHeight }; // (not under the page's scroll bar)
    list.style.maxHeight = `${menuRoom(room.height)}px`;
    roomy(list);
    const [m, at, size] = [menu.getBoundingClientRect(), entry.getBoundingClientRect(), list.getBoundingClientRect()];
    const beside = m.right + size.width <= room.width || m.left - size.width >= 0;
    const left = m.right + size.width <= room.width ? m.right : Math.max(0, m.left - size.width);
    const lead = list.clientTop + (list.firstElementChild ? (list.firstElementChild as HTMLElement).offsetTop : 0);
    const level = beside ? at.top - lead : at.bottom + size.height <= room.height ? at.bottom : at.top - size.height;
    const top = Math.max(0, Math.min(level, room.height - size.height));
    list.style.left = `${left}px`;
    list.style.top = `${top}px`;
    if (subFirst.current) {
      subFirst.current = false;
      list.querySelector<HTMLElement>(STOP)?.focus();
    }
  }, [sub]);
  const before = useRef<HTMLElement | null>(null); // (where the keyboard was as it opened)
  const props = useRef(p);
  props.current = p;
  const anchorOf = () => ("under" in props.current.at ? props.current.at.under : null); // (read as used: the button may be drawn again)
  const under = "under" in p.at ? p.at.under : null;
  // (its rows as drawn: they change while it's open, it's placed again)
  const shape = JSON.stringify(p.groups.map((g) => g.map((r) =>
    ("part" in r ? "" : "heading" in r ? r.heading : "palette" in r ? r.palette.length : r.id || r.label))));
  const hadKeyboard = useRef(false); // (the menu had the keyboard as it was last drawn)

  // Open: where it goes, inside the window, as VS Code's context view places it (util/menuPlace.ts); its size read once
  // its height is capped, so the width its scrollbar takes is counted
  useLayoutEffect(() => {
    const menu = box.current;
    if (!menu) return;
    const at = props.current.at;
    const room = { width: document.documentElement.clientWidth, height: window.innerHeight }; // (not under the page's scroll bar)
    menu.style.maxHeight = `${menuRoom(room.height)}px`;
    roomy(menu);
    const rect = menu.getBoundingClientRect();
    const size = { width: Math.min(rect.width, room.width), height: Math.min(rect.height, room.height) };
    const spot = "under" in at ? (at.start ? placeAtElement : placeUnder)(at.under.getBoundingClientRect(), size, room)
      : "row" in at ? placeAtElement(at.row.getBoundingClientRect(), size, room) : placeAtPoint(at, size, room);
    menu.style.left = `${spot.left}px`;
    menu.style.top = `${spot.top}px`;
  }, [under, shape]);

  // (the row with the keyboard gone as it was drawn again: the menu keeps the keyboard, so its keys stay its own)
  useLayoutEffect(() => {
    const menu = box.current;
    if (!menu) return;
    const now = document.activeElement;
    if (hadKeyboard.current && (!now || now === document.body)) menu.focus({ preventScroll: true });
    hadKeyboard.current = menu.contains(document.activeElement);
  });

  // Closed (once: the keyboard given back takes it out of the menu, which would close it again), the keyboard back
  // where it was before it opened
  const closed = useRef(false);
  const ended = () => {
    if (closed.current) return;
    closed.current = true;
    props.current.onClose();
  };
  const close = () => {
    const back = before.current ?? anchorOf();
    before.current = null;
    ended();
    if (back?.isConnected) back.focus();
  };
  const choose = (run: () => void, keepOpen?: boolean) => {
    if (!keepOpen) close();
    run();
  };

  // Open: the keyboard in the menu, on none of its items (where it was kept, to go back to); its keys its own; the
  // pointer's item has the keyboard; a press elsewhere closes it. All of it as the menu is put in the page, before it's
  // drawn (a layout effect: an effect would run a frame later, up to 100 ms on a window that draws nothing, and an
  // Escape or a press meanwhile would go past it)
  useLayoutEffect(() => {
    const menu = box.current;
    if (!menu) return undefined;
    const active = document.activeElement;
    before.current = active instanceof HTMLElement && active !== document.body ? active : anchorOf();
    const outside = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node) && !anchorOf()?.contains(e.target as Node)) ended();
    };
    document.addEventListener("mousedown", outside, true);
    const rows = () => [...menu.querySelectorAll<HTMLElement>(ROW)].filter((r) => r.matches(STOP) || r.querySelector(STOP));
    const stopOf = (row: HTMLElement) => (row.matches(STOP) ? row : row.querySelector<HTMLElement>(`${STOP}[aria-checked=true]`) ?? row.querySelector<HTMLElement>(STOP));
    const inField = () => document.activeElement instanceof HTMLInputElement && menu.contains(document.activeElement);
    const none = () => {
      if (inField()) return;
      if (document.activeElement !== menu) menu.focus({ preventScroll: true });
    };
    none();
    // (VS Code's MOUSE_MOVE, a move that moved: the enabled item under it has the keyboard, a disabled one none; its
    // MOUSE_OUT, to outside the menu: none)
    // (and over a row of the menu itself: its submenu open, another's closed)
    const moved = (e: MouseEvent) => {
      if (e.movementX === 0 && e.movementY === 0) return;
      const over = e.target instanceof Element ? e.target.closest<HTMLElement>("button") : null;
      if (!over || !menu.contains(over)) return;
      if (over.matches(ROW)) openSub(over.dataset.sub && over.matches(STOP) ? over.dataset.sub : null);
      if (over.matches(STOP)) {
        if (inField()) return;
        if (document.activeElement !== over) over.focus({ preventScroll: true });
      } else none();
    };
    const out = (e: MouseEvent) => {
      if (!(e.relatedTarget instanceof Node) || !menu.contains(e.relatedTarget)) none();
    };
    menu.addEventListener("mousemove", moved);
    menu.addEventListener("mouseout", out);
    const lost = () => close();
    window.addEventListener("blur", lost);
    const kept = () => void (hadKeyboard.current = true);
    menu.addEventListener("focusin", kept);
    const keys = holdKeys({
      inside: (t) => menu.contains(t),
      key: (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return false;
        const now = document.activeElement as HTMLElement | null;
        if (inField() && !["ArrowUp", "ArrowDown", "Tab", "Escape"].includes(e.key)) return false;
        // in a submenu: ↑ ↓ Home End round its rows, Enter and Space run one, ← and Escape back to its entry
        const inSub = subBox.current;
        if (inSub && now && inSub.contains(now)) {
          if (e.key === "ArrowLeft" || e.key === "Escape") {
            e.preventDefault();
            const entry = [...menu.querySelectorAll<HTMLElement>("[data-sub]")].find((r) => r.dataset.sub === subNow.current);
            openSub(null);
            entry?.focus();
            return true;
          }
          const subRows = [...inSub.querySelectorAll<HTMLElement>(SUB_ROW)].filter((r) => r.matches(STOP));
          const step = menuStep(subRows.length, subRows.indexOf(now), e.key);
          if (step === null || step === "close") {
            if (!menuHolds(e.key) && e.key !== "ArrowRight") return false;
            e.preventDefault();
            return true;
          }
          if (step === "run") return true; // (its click)
          e.preventDefault();
          subRows[step]?.focus();
          return true;
        }
        // on an entry with a submenu: → Enter Space open it, its first row with the keyboard
        if (now?.dataset.sub && now.matches(STOP) && (e.key === "ArrowRight" || e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          openSub(now.dataset.sub, true);
          return true;
        }
        const list = rows();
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
        else {
          openSub(null); // (another row: a submenu open closes)
          stopOf(list[step])?.focus();
        }
        return true;
      },
    });
    return () => {
      document.removeEventListener("mousedown", outside, true);
      menu.removeEventListener("mousemove", moved);
      menu.removeEventListener("mouseout", out);
      window.removeEventListener("blur", lost);
      menu.removeEventListener("focusin", kept);
      keys();
    };
  }, []);

  return (
    <div ref={box} class="monaco-menu toolbar-menu" role="menu" aria-label={p.label} tabIndex={-1}
      onFocusOut={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !box.current?.contains(to) && !anchorOf()?.contains(to)) ended();
      }}>
      {p.groups.flatMap((group, g) => [
        ...(g ? [<div key={`line-${g}`} class="action-label separator toolbar-menu-separator" role="separator" />] : []),
        ...group.map((row, i) => "part" in row ? (
          <div key={`part-${g}-${i}`} class="menu-part" data-row={row.field ? "" : undefined}>{row.part}</div>
        ) : "heading" in row ? (
          <div key={`heading-${g}-${i}`} class="menu-heading" role="presentation">{row.heading}</div>
        ) : "palette" in row ? (
          <div key={`palette-${g}-${i}`} class="action-item menu-palette" role="group" aria-label={row.label} data-row data-palette>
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
        ) : row.submenu ? (
          // (the entry where it was whether its submenu shows or not: drawn again, it would lose the keyboard)
          [entry(row, false), sub === row.id ? (
            <div key={`sub-${row.id}`} ref={subBox} id={`${idBase}-${row.id}`} class="monaco-menu toolbar-menu toolbar-submenu" role="menu"
              aria-label={row.label} tabIndex={-1}>
              {row.submenu.flatMap((r) => [
                ...(r.line ? [<div key={`line-${r.id}`} class="action-label separator toolbar-menu-separator" role="separator" />] : []),
                entry(r, true),
              ])}
            </div>
          ) : null]
        ) : entry(row, false)),
      ])}
    </div>
  );

  // An entry (of a submenu: inSub), with a check where it's checked, a colour's dot, its label, its key or, with a
  // submenu, VS Code's chevron
  function entry(row: MenuEntry, inSub: boolean) {
    const opens = !inSub && !!row.submenu;
    return (
      <button key={row.id || row.label} type="button" class={`action-item action-menu-item${row.checked ? " checked" : ""}`}
        {...(inSub ? { "data-sub-row": "" } : { "data-row": "" })} data-sub={opens ? row.id : undefined}
        role={row.checked === undefined ? "menuitem" : row.radio ? "menuitemradio" : "menuitemcheckbox"} aria-checked={row.checked} disabled={row.disabled} title={row.title}
        aria-haspopup={opens ? "menu" : undefined} aria-expanded={opens ? sub === row.id : undefined}
        aria-controls={opens && sub === row.id ? `${idBase}-${row.id}` : undefined}
        onClick={() => (opens ? openSub(row.id) : choose(row.run, row.keepOpen))}>
        <span class="menu-item-check" aria-hidden="true">{row.checked ? <Icon name={I.done} /> : null}</span>
        <span class={`action-label toolbar-menu-label${row.dot ? " with-dot" : ""}`}>
          {row.dot ? (
            <>
              <span class="chat-dot menu-item-dot" data-chat-color={row.dot.id} style={{ color: row.dot.color }} aria-hidden="true">
                <Icon name={CODICONS["circle-filled"]} />
              </span>
              <span class="menu-item-text">{row.label}</span>
            </>
          ) : row.label}
        </span>
        {row.key ? <span class="keybinding toolbar-menu-keybinding">{row.key}</span> : null}
        {opens ? <span class="menu-submenu-indicator" aria-hidden="true"><Icon name={CODICONS["chevron-right"]} /></span> : null}
      </button>
    );
  }
}

let menus = 0; // (each menu's own ids: its submenu's, for aria-controls)
