// The chat menu, drawn (spec, "The chat menu"; Q11): a chat's ⋯ (More Actions..., VS Code's words for it) on its
// dashboard row, a card and Talpy Chat's header, and a right-click on its row (at the pointer; not in a text field,
// nor over a selection: those keep the page's own menu) or Shift+F10 or the ContextMenu key on it (at the row, as VS
// Code's lists open theirs). What it offers and in what order is the core's (shared/chatMenu.ts chatMenu, from the
// facts it was given); the page draws it as VS Code's context menu (ContextMenu.tsx: its look, its keys, the keyboard
// back where it was) and says which act, for which chat (post: the dashboard's chatAct, Talpy Chat's for its own);
// Delete this chat… is the row's own question (onDelete: its DeleteAsk). Its colours are a palette row, VS Code's eight
// with their names, then Reset to default. Star, Keep going after limits and Notify me switch in place: the menu
// stays open and the ✓ flips at once; the row follows when the status comes. A switch flips back only when its action
// failed, which the dashboard's error line then says (the action's own report), never on time alone.
// One menu at a time, in a layer of its own over the page (rows move and animate under it), kept current by the ⋯ of
// the chat it's for while that shows.

import { render, type JSX } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { chatMenu, type ChatAct, type ChatMenuFacts, type ChatMenuItem, type ChatMenuWhere } from "../../../core/src/shared/chatMenu";
import { colorVar } from "../../../core/src/shared/model";
import type { ChatColor } from "../../../core/src/shared/types";
import { deleteHint, hideHint, stopTitle } from "../util/chat";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { shell } from "../util/shell";
import { createStore, useStore } from "../util/store";
import { ContextMenu, type MenuAt, type MenuEntry, type MenuPalette } from "./ContextMenu";
import { ViewContext } from "./context";

type Props = { facts: ChatMenuFacts; where: ChatMenuWhere; post(act: ChatAct): void; onDelete?(): void };

// VS Code's tooltip for an item's … (its toolbars' More Actions..., as the app's toolbar)
const MORE_ACTIONS = "More Actions...";

// The menu open now: where it opened, for which chat (its props, kept current), and the dashboard's error line then
interface Open { n: number; at: MenuAt; p: Props; error: string }
const shown = createStore<Open | null>(null);
let opened = 0;
let layer: HTMLElement | null = null;
let errorLine = ""; // (the dashboard's: Talpy Chat's page has none)

// The menu's chat, by its id and host, and where it is
const keyOf = (p: Props) => `${p.where}|${p.facts.ref.host ?? ""}|${p.facts.ref.chatId || p.facts.ref.sessionId}`;

// The menu for a chat, at a point (the right-click's, Shift+F10's) or under its ⋯ (nothing: a chat with nothing in it)
export function openChatMenuAt(at: MenuAt, p: Props): void {
  if (!chatMenu(p.facts, p.where, shell).length) return;
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "chat-menu-layer";
    layer.addEventListener("contextmenu", (e) => e.preventDefault()); // (a right-click on the menu opens no other, as VS Code's)
    document.body.appendChild(layer);
    render(<ChatMenuLayer />, layer);
  }
  shown.set({ n: ++opened, at, p, error: errorLine });
}

// A row's right-click, Shift+F10 and ContextMenu key: its menu (for its own element: a row, a line, a card). The keys
// as VS Code's lists take them (vs/base/browser/ui/list/listWidget, read in the workbench bundle: keyCode 58, the
// ContextMenu key, or Shift with 68, F10): their keydown stopped, the menu opened as the key comes up, at the item
// with the keyboard
const menuKey = (e: KeyboardEvent) => (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) || e.key === "ContextMenu";
const inTextField = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");
export function chatMenuOn(p: Props): Pick<JSX.HTMLAttributes<HTMLElement>, "onContextMenu" | "onKeyDown" | "onKeyUp"> {
  return {
    onContextMenu: (e) => {
      const target = e.target instanceof Element ? e.target : null;
      // (a text field's, and a selection's: the page's own menu, Cut, Copy and Paste)
      if (!target || inTextField(target)) return;
      const selection = getSelection();
      if (selection && !selection.isCollapsed && selection.containsNode(target, true)) return;
      e.preventDefault();
      openChatMenuAt({ x: e.clientX, y: e.clientY }, p);
    },
    onKeyDown: (e) => {
      if (menuKey(e) && !inTextField(e.target)) e.preventDefault(); // (Chromium opens a contextmenu of its own on the key otherwise)
    },
    onKeyUp: (e) => {
      if (!menuKey(e) || !(e.target instanceof HTMLElement) || inTextField(e.target)) return;
      e.preventDefault();
      const at = e.target.getBoundingClientRect();
      openChatMenuAt({ x: at.left, y: at.bottom }, p);
    },
  };
}

// The dashboard's error line, as the pages' ⋯ see it: an open menu's switch that failed flips back with it
function noteError(line: string): void {
  if (line === errorLine) return;
  errorLine = line;
  const open = shown.get();
  if (open) shown.set({ ...open, error: line });
}

// A chat's ⋯ (none for a chat whose menu has nothing in it: a new chat's)
export function ChatMenuButton(p: Props): JSX.Element | null {
  const view = useContext(ViewContext);
  const button = useRef<HTMLButtonElement>(null);
  const open = useStore(shown);
  useEffect(() => noteError(view?.actionError ?? ""), [view?.actionError]);
  // its chat's menu open: what it offers now (the status came, its row was drawn again)
  useEffect(() => {
    const now = shown.get();
    if (now && keyOf(now.p) === keyOf(p) && JSON.stringify(now.p.facts) !== JSON.stringify(p.facts)) shown.set({ ...now, p });
  });
  if (!chatMenu(p.facts, p.where, shell).length) return null;
  const expanded = !!open && "under" in open.at && open.at.under === button.current;
  return (
    <button ref={button} type="button" class="icon-btn chat-menu-button" title={MORE_ACTIONS} aria-label={MORE_ACTIONS} aria-haspopup="menu"
      aria-expanded={expanded}
      onClick={(e) => {
        e.stopPropagation();
        if (expanded) shown.set(null);
        else openChatMenuAt({ under: button.current! }, p);
      }}>
      <Icon name={CODICONS.ellipsis} />
    </button>
  );
}

function ChatMenuLayer() {
  const open = useStore(shown);
  return open ? <OpenChatMenu key={open.n} open={open} /> : null;
}

type Switch = "star" | "keepGoing" | "notify";
const SWITCH_OF = (f: ChatMenuFacts): Record<Switch, boolean> => ({ star: f.starred, keepGoing: f.keep === "on", notify: f.notify });

function OpenChatMenu({ open }: { open: Open }) {
  const { p } = open;
  // the switches as you set them, until the status says so; one whose action failed (a new error line) flips back
  const [set, setSet] = useState<Partial<Record<Switch, { on: boolean; error: string }>>>({});
  useEffect(() => {
    const now = SWITCH_OF(p.facts);
    setSet((was) => {
      const kept = Object.entries(was).filter(([k, v]) => v.on !== now[k as Switch] && !(open.error && open.error !== v.error));
      return kept.length === Object.keys(was).length ? was : Object.fromEntries(kept);
    });
  }, [p.facts, open.error]);
  const facts: ChatMenuFacts = {
    ...p.facts,
    ...(set.star ? { starred: set.star.on } : {}),
    ...(set.keepGoing ? { keep: set.keepGoing.on ? "on" : "off" } : {}),
    ...(set.notify ? { notify: set.notify.on } : {}),
  };
  const ref = facts.ref;
  const close = () => {
    if (shown.get()?.n === open.n) shown.set(null);
  };
  const run = (item: ChatMenuItem) => () => {
    if (item.id === "delete") return p.onDelete?.();
    if (!item.act) return;
    p.post(item.act);
    if (item.toggle && "on" in item.act && (item.id === "star" || item.id === "keepGoing" || item.id === "notify"))
      setSet((was) => ({ ...was, [item.id]: { on: (item.act as { on: boolean }).on, error: open.error } }));
  };
  // (the tooltips that say where you are: the page's words)
  const title = (item: ChatMenuItem) => item.title ?? (item.id === "stop" ? stopTitle(ref)
    : item.id === "hide" ? `Hide this chat\n${hideHint("chats", ref.host)}` : item.id === "delete" ? `Delete this chat…\n${deleteHint("chat")}` : undefined);
  const groups = chatMenu(facts, p.where, shell).map((group): (MenuEntry | MenuPalette)[] => {
    const swatches = group.filter((i) => i.act?.act === "color" && i.act.color);
    const rows: (MenuEntry | MenuPalette)[] = group.filter((i) => !swatches.includes(i)).map((item) => ({
      id: item.act && item.act.act === "color" ? "color-none" : item.id, label: item.label, title: title(item), disabled: item.disabled,
      ...(item.toggle ? { checked: !!item.on, keepOpen: true } : {}), run: run(item),
    }));
    return swatches.length ? [{
      palette: swatches.map((item) => {
        const color = (item.act as { color: ChatColor }).color;
        return { id: color, label: item.label, color: colorVar(color), checked: !!item.on, run: run(item) };
      }),
    }, ...rows] : rows;
  });
  return <ContextMenu label={ref.name || "Chat"} at={open.at} groups={groups} onClose={close} />;
}
