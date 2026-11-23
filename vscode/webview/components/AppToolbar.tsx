// The app's toolbar, in the dashboard's header (Header.tsx; VS Code's page never draws it: its view's title bar has
// these): VS Code's view title buttons, as the host tells them (appCommands: core/src/app/commands.ts viewTitle), each
// its command's icon, its title as its tooltip, in VS Code's order (Find a Chat…, the SSH hosts, Refresh, Open
// Settings); then More Actions... (VS Code's …), its menu VS Code's view menu: its groups in order, a line between
// them, each command shown by its when, then the app's way to its command menu, Command Palette... (VS Code's gear
// menu's words, with its key). A button or an item runs its command through the host (appCommand), as VS Code's view
// title runs it. The menu's keys are VS Code's: ↑ ↓ move, Enter runs, Escape (or a press elsewhere) closes it, the
// keyboard back on the … button. It opens under the …, kept inside the window as VS Code keeps a context menu (its
// end at the …'s, else at the window's edge; what doesn't fit under it scrolls).

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppPageMessage } from "../../../core/src/shared/app";
import { bindingsOf } from "../../vendor/keys.mjs";
import { keyParts } from "../util/commandMenu";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { useStore } from "../util/store";
import { commandsTold, openCommandMenu } from "./CommandMenu";

// VS Code's words: the … button's tooltip (its toolbar's), and its gear menu's way to the command palette
const MORE_ACTIONS = "More Actions...";
const COMMAND_PALETTE = "Command Palette...";
const PALETTE_KEY = keyParts(bindingsOf("commands", "app")[0] ?? "").join("+");

export function AppToolbar({ post }: { post: (m: AppPageMessage) => void }) {
  const told = useStore(commandsTold);
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);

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

  // Open: the keyboard on its first item; a press elsewhere closes it
  useEffect(() => {
    if (!open) return undefined;
    bar.current?.querySelector<HTMLButtonElement>(".toolbar-menu [role=menuitem]")?.focus();
    const outside = (e: MouseEvent) => {
      if (!bar.current?.querySelector(".toolbar-menu")?.contains(e.target as Node) && e.target !== more.current
        && !more.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside, true);
    return () => document.removeEventListener("mousedown", outside, true);
  }, [open]);

  if (!told) return null;
  const run = (id: string) => post({ type: "appCommand", id });
  const close = () => {
    setOpen(false);
    more.current?.focus();
  };
  return (
    <div class="header-actions app-toolbar" ref={bar}>
      {told.toolbar.map((c) => (
        <button key={c.id} type="button" class="icon-btn" title={c.title} aria-label={c.title} onClick={() => run(c.id)}>
          <Icon name={CODICONS[c.icon ?? ""] ?? "more"} />
        </button>
      ))}
      <button ref={more} type="button" class="icon-btn" title={MORE_ACTIONS} aria-label={MORE_ACTIONS} aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <Icon name={CODICONS["toolbar-more"]} />
      </button>
      {open ? (
        <div class="setting-menu toolbar-menu" role="menu" tabIndex={-1}
          onKeyDown={(e) => {
            const items = [...(bar.current?.querySelectorAll<HTMLButtonElement>(".toolbar-menu [role=menuitem]") ?? [])];
            const at = items.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === "Escape" || e.key === "Tab") {
              e.preventDefault();
              e.stopPropagation();
              close();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              const n = items.length;
              if (n) items[((at < 0 ? (e.key === "ArrowDown" ? -1 : 0) : at) + (e.key === "ArrowDown" ? 1 : -1) + n) % n].focus();
            }
          }}
          onFocusOut={(e) => {
            if (!bar.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget) setOpen(false);
          }}>
          {[...told.menu.map((group) => group.map((c) => ({ id: c.id, label: c.title, key: "" }))),
            [{ id: "", label: COMMAND_PALETTE, key: PALETTE_KEY }]].flatMap((group, g) => [
            ...(g ? [<div key={`line-${g}`} class="toolbar-menu-separator" role="separator" />] : []),
            ...group.map((item) => (
              <button key={item.id || item.label} type="button" role="menuitem" onClick={() => {
                setOpen(false);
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
