// The app's toolbar, in the dashboard's header (Header.tsx; VS Code's page never draws it: its view's title bar has
// these): VS Code's view title buttons, as the host tells them (appCommands, which main.tsx keeps in util/appCommands.ts:
// core/src/app/commands.ts viewTitle), each its command's icon, its title as its tooltip and name with the app's key
// for it after it, as VS Code's ("Open Settings (Ctrl+,)"), in VS Code's order (Find a Chat…, the SSH hosts, Refresh,
// Open Settings); then More Actions... (VS Code's …), its menu VS Code's view menu: its groups in order, a line between
// them, each command shown by its when, then the app's way to its command menu, Command Palette... (VS Code's gear
// menu's words, with its key). A button or an item runs its command through the host (appCommand), as VS Code's view
// title runs it. The menu's keys are VS Code's, and those it acts on are its own while it's open (util/popupKeys.ts:
// they reach none of the page's listeners; the rest go on, Ctrl+Shift+P and Ctrl+, too): ↑ ↓ move round its items,
// Home and End to the first and the last, Enter and Space run one, Escape or Tab (or a press elsewhere) closes it; the
// keyboard then goes
// back where it was before it opened (the …), as VS Code gives it back, before the item runs. It opens under the …, kept
// inside the window as VS Code keeps a context menu (its end at the …'s, else at the window's edge; what doesn't fit
// under it scrolls).

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppPageMessage } from "../../../core/src/shared/app";
import { bindingsOf } from "../../vendor/keys.mjs";
import { commandsTold, openCommandMenu } from "../util/appCommands";
import { appKeyOf, keyParts, titleAndKey } from "../util/commandMenu";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { holdKeys } from "../util/popupKeys";
import { useStore } from "../util/store";

// VS Code's words: the … button's tooltip (its toolbar's), and its gear menu's way to the command palette
const MORE_ACTIONS = "More Actions...";
const COMMAND_PALETTE = "Command Palette...";
const PALETTE_KEY = keyParts(bindingsOf("commands", "app")[0] ?? "").join("+");

export function AppToolbar({ post }: { post: (m: AppPageMessage) => void }) {
  const told = useStore(commandsTold);
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const before = useRef<HTMLElement | null>(null); // (where the keyboard was as it opened)

  // Open: under the …, inside the window
  useLayoutEffect(() => {
    const menu = bar.current?.querySelector<HTMLElement>(".toolbar-menu");
    const button = more.current?.getBoundingClientRect();
    if (!open || !menu || !button) return;
    const width = menu.offsetWidth;
    menu.style.left = `${Math.max(4, Math.min(button.right - width, window.innerWidth - width - 4))}px`;
    menu.style.top = `${button.bottom + 2}px`;
    menu.style.maxHeight = `${Math.max(60, window.innerHeight - button.bottom - 6)}px`;
  }, [open]);

  // Open: the keyboard on its first item (where it was kept, to go back to); its keys its own; a press elsewhere closes
  // it
  useEffect(() => {
    if (!open) return undefined;
    const at = document.activeElement;
    before.current = at instanceof HTMLElement && at !== document.body ? at : more.current;
    const menu = () => bar.current?.querySelector<HTMLElement>(".toolbar-menu") ?? null;
    menu()?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const outside = (e: MouseEvent) => {
      if (!menu()?.contains(e.target as Node) && !more.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside, true);
    const keys = holdKeys({
      inside: (t) => !!menu()?.contains(t),
      key: (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return false;
        const items = [...(menu()?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        const n = items.length;
        switch (e.key) {
          case "Escape":
          case "Tab":
            e.preventDefault();
            close();
            return true;
          case "ArrowDown":
          case "ArrowUp":
            e.preventDefault();
            if (n) items[((at < 0 ? (e.key === "ArrowDown" ? -1 : 0) : at) + (e.key === "ArrowDown" ? 1 : -1) + n) % n].focus();
            return true;
          case "Home":
          case "End":
            e.preventDefault();
            if (n) items[e.key === "Home" ? 0 : n - 1].focus();
            return true;
          case "Enter":
          case " ":
            return true; // (the item's own: its click)
          default:
            return false;
        }
      },
    });
    return () => {
      document.removeEventListener("mousedown", outside, true);
      keys();
    };
  }, [open]);

  if (!told) return null;
  const run = (id: string) => post({ type: "appCommand", id });
  // Closed: the keyboard back where it was before it opened
  const close = () => {
    setOpen(false);
    const back = before.current ?? more.current;
    before.current = null;
    if (back?.isConnected) back.focus();
  };
  return (
    <div class="header-actions app-toolbar" ref={bar}>
      {told.toolbar.map((c) => {
        const title = titleAndKey(c.title, appKeyOf(c.id, false));
        return (
          <button key={c.id} type="button" class="icon-btn" title={title} aria-label={title} onClick={() => run(c.id)}>
            <Icon name={CODICONS[c.icon ?? ""] ?? "more"} />
          </button>
        );
      })}
      <button ref={more} type="button" class="icon-btn" title={MORE_ACTIONS} aria-label={MORE_ACTIONS} aria-haspopup="menu" aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}>
        <Icon name={CODICONS["toolbar-more"]} />
      </button>
      {open ? (
        <div class="setting-menu toolbar-menu" role="menu" tabIndex={-1}
          onFocusOut={(e) => {
            if (!bar.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget) setOpen(false);
          }}>
          {[...told.menu.map((group) => group.map((c) => ({ id: c.id, label: c.title, key: "" }))),
            [{ id: "", label: COMMAND_PALETTE, key: PALETTE_KEY }]].flatMap((group, g) => [
            ...(g ? [<div key={`line-${g}`} class="toolbar-menu-separator" role="separator" />] : []),
            ...group.map((item) => (
              <button key={item.id || item.label} type="button" role="menuitem" onClick={() => {
                close();
                if (item.id) run(item.id);
                else openCommandMenu();
              }}>
                <span class="toolbar-menu-label">{item.label}</span>
                {item.key ? <span class="toolbar-menu-keybinding">{item.key}</span> : null}
              </button>
            )),
          ])}
        </div>
      ) : null}
    </div>
  );
}
