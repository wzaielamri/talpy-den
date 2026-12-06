// The chat menu, drawn (spec, "The chat menu"; Q11): a chat's ⋯ (More Actions..., VS Code's words for it) on its
// dashboard row, a card and Talpy Chat's header, and a right-click on its row (at the pointer; not in a text field,
// nor over a selection: those keep the page's own menu) or Shift+F10 or the ContextMenu key on it (at the row, as VS
// Code's lists open theirs). What it offers and in what order is the core's (shared/chatMenu.ts chatMenu, from the
// facts it was given); the page draws it as VS Code's context menu (ContextMenu.tsx: its look, its keys, the keyboard
// back where it was) and says which act, for which chat (post: the dashboard's chatAct, Talpy Chat's for its own);
// Delete this chat… is the row's own question (onDelete: its DeleteAsk). Its colours are a palette row, VS Code's eight
// with their names, then Reset to default; Snooze's how-longs a submenu. Star, Keep going after limits and Notify me switch in place: the menu
// stays open and the ✓ flips at once; the row follows when the status comes. A switch flips back only when its own
// act failed: each act goes with an id, and the core answers that page with what came of it (chatActDone; the
// failure itself is said where you are: the dashboard's error line, Talpy Chat's line under its box); never on time
// alone, nor on another act's failure. One menu at a time, in a layer of its own over the page (rows move and
// animate under it), kept current by the row or ⋯ that opened it while that shows, and closed once that's gone (its
// chat moved to another list, a filter hiding it: the final review's 4b Minor 6), rather than showing old facts.

import { render, type JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { chatMenu, type ChatAct, type ChatMenuFacts, type ChatMenuItem, type ChatMenuWhere } from "../../../core/src/shared/chatMenu";
import { colorName, colorVar } from "../../../core/src/shared/model";
import type { ChatColor } from "../../../core/src/shared/types";
import { deleteHint, hideHint, stopTitle } from "../util/chat";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { shell } from "../util/shell";
import { createStore, useStore } from "../util/store";
import { ContextMenu, type MenuAt, type MenuEntry, type MenuPalette } from "./ContextMenu";

// post: the act to the core (the page's chatAct for its chat; Talpy Chat's for its own), with its id, which the answer
// names (chatActDone). extra: groups of the place's own after the chat's (Talpy Chat's bar: its view's items and the
// tools its width hides; a tile's Show as a Card, Maximize Tile and Close), read each time the menu is drawn; an item
// the chat's own already has (the same words) isn't there twice
type Props = { facts: ChatMenuFacts; where: ChatMenuWhere; post(act: ChatAct, id: number): void; onDelete?(): void; extra?(): MenuEntry[][] };

// VS Code's tooltip for an item's … (its toolbars' More Actions..., as the app's toolbar)
const MORE_ACTIONS = "More Actions...";
// (its colours' row's name: VS Code's word for it, "Color")
const COLOR_LABEL = "Color";

// The menu open now: where it opened, for which chat (its props, kept current by what opened it: owner, a row or a ⋯;
// a chat listed twice, under Recent chats and under ★ Starred chats, has two of them, and only that one keeps it)
interface Open { n: number; at: MenuAt; p: Props; owner: Element | null }
const shown = createStore<Open | null>(null);
let opened = 0;
let layer: HTMLElement | null = null;

// What the core answered of the acts sent (chatActDone: by id, whether it took), the latest few: the page's (its
// window's messages), and a Talpy Chat view's, which hands on those its channel brings (chat/ChatView.tsx: the chat
// page's are the window's too, told again here as they were)
const answered = createStore<ReadonlyMap<number, boolean>>(new Map());
let acts = 0;
export function chatActTold(id: number, ok: boolean): void {
  if (answered.get().get(id) === ok) return;
  const next = new Map(answered.get());
  next.set(id, ok);
  for (const k of next.keys()) if (next.size > 50) next.delete(k);
  answered.set(next);
}
if (typeof window !== "undefined") {
  window.addEventListener("message", (e: MessageEvent) => {
    const m = e.data as { type?: unknown; id?: unknown; ok?: unknown } | null;
    if (m?.type !== "chatActDone" || typeof m.id !== "number") return;
    chatActTold(m.id, m.ok === true);
  });
}

// The menu for a chat, at a point (a right-click), at a row (Shift+F10) or under its ⋯; owner: what keeps it current
// (the row, the ⋯; none: as it was opened). Nothing for a new chat, whose menu has nothing in it
export function openChatMenuAt(at: MenuAt, p: Props, owner?: Element): void {
  if (p.facts.fresh) return;
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "chat-menu-layer";
    layer.addEventListener("contextmenu", (e) => e.preventDefault()); // (a right-click on the menu opens no other, as VS Code's)
    document.body.appendChild(layer);
    render(<ChatMenuLayer />, layer);
  }
  shown.set({ n: ++opened, at, p, owner: owner ?? ("under" in at ? at.under : "row" in at ? at.row : null) });
}

// A row's right-click, Shift+F10 and ContextMenu key: its menu (for its own element: a row, a line, a card). The keys
// as VS Code's lists take them (vs/base/browser/ui/list/listWidget, read in the workbench bundle: keyCode 58, the
// ContextMenu key, or Shift with 68, F10): their keydown stopped, the menu opened as the key comes up, at the row
// (view.domElement of the focused item there: below it, else above it)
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
      openChatMenuAt({ x: e.clientX, y: e.clientY }, p, e.currentTarget);
    },
    onKeyDown: (e) => {
      if (menuKey(e) && !inTextField(e.target)) e.preventDefault(); // (Chromium opens a contextmenu of its own on the key otherwise)
    },
    onKeyUp: (e) => {
      if (!menuKey(e) || inTextField(e.target)) return;
      e.preventDefault();
      openChatMenuAt({ row: e.currentTarget }, p);
    },
  };
}

// A chat's ⋯ (none for a new chat: its menu has nothing in it)
export function ChatMenuButton(p: Props): JSX.Element | null {
  const button = useRef<HTMLButtonElement>(null);
  const open = useStore(shown);
  // the menu its ⋯ or its row opened: what it offers now (the status came, the row was drawn again)
  useEffect(() => {
    const now = shown.get();
    const mine = !!now?.owner && !!button.current && (now.owner === button.current || now.owner.contains(button.current));
    if (now && mine && JSON.stringify(now.p.facts) !== JSON.stringify(p.facts)) shown.set({ ...now, p });
  });
  if (p.facts.fresh) return null;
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

// A chat's colour, given in its menu, by its name (Task 18a: its row's, its line's, Talpy Chat's header): VS Code's
// circle-filled, 8 px, in the colour (the theme's terminal colour, colorVar), titled with VS Code's name for it. Black
// on a dark theme and White on a light one get an edge, as the menu's swatches (styles.css [data-chat-color]). None
// without a colour: a chat you never coloured looks as before
export function ChatDot({ color }: { color: ChatColor | null }): JSX.Element | null {
  if (!color) return null;
  const title = `${colorName(color)}: the colour you gave this chat`;
  return (
    <span class="chat-dot" data-chat-color={color} style={{ color: colorVar(color) }} role="img" aria-label={title} title={title}>
      <Icon name={CODICONS["circle-filled"]} />
    </span>
  );
}

// The same colour as a 3 px stripe on its row's very left edge (styles.css [data-chat-stripe], left of the pet's bar),
// and as the row's ground, mixed in (as much of it as keeps the row's texts readable): the row's attributes, none
// without a colour
export function chatStripe(color: ChatColor | null): { "data-chat-stripe"?: ChatColor; style?: Record<string, string> } {
  return color ? { "data-chat-stripe": color, style: { "--chat-stripe": colorVar(color) } } : {};
}

function ChatMenuLayer() {
  const open = useStore(shown);
  return open ? <OpenChatMenu key={open.n} open={open} /> : null;
}

type Switch = "star" | "keepGoing" | "notify";
const SWITCH_OF = (f: ChatMenuFacts): Record<Switch, boolean> => ({ star: f.starred, keepGoing: f.keep === "on", notify: f.notify });

function OpenChatMenu({ open }: { open: Open }) {
  const { p } = open;
  const answers = useStore(answered);
  // the switches as you set them (with their act's id), until the status says so; one whose act failed flips back
  const [set, setSet] = useState<Partial<Record<Switch, { on: boolean; id: number }>>>({});
  useEffect(() => {
    const now = SWITCH_OF(p.facts);
    setSet((was) => {
      const kept = Object.entries(was).filter(([k, v]) => v.on !== now[k as Switch] && answers.get(v.id) !== false);
      return kept.length === Object.keys(was).length ? was : Object.fromEntries(kept);
    });
  }, [p.facts, answers]);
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
  // (what opened it gone from the page: closed)
  useLayoutEffect(() => {
    const owner = open.owner;
    if (!owner) return undefined;
    if (!owner.isConnected) return void close();
    const watch = new MutationObserver(() => {
      if (!owner.isConnected) close();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [open.owner]);
  const run = (item: ChatMenuItem) => () => {
    if (item.id === "delete") return p.onDelete?.();
    if (!item.act) return; // (Reset to default with no colour given: nothing to do)
    const id = ++acts;
    p.post(item.act, id);
    if (item.toggle && "on" in item.act && (item.id === "star" || item.id === "keepGoing" || item.id === "notify"))
      setSet((was) => ({ ...was, [item.id]: { on: (item.act as { on: boolean }).on, id } }));
  };
  // (the tooltips that say where you are: the page's words)
  const title = (item: ChatMenuItem) => item.title ?? (item.id === "stop" ? stopTitle(ref)
    : item.id === "hide" ? `Hide this chat\n${hideHint("chats", ref.host)}` : item.id === "delete" ? `Delete this chat…\n${deleteHint("chat")}` : undefined);
  const groups = chatMenu(facts, p.where, shell).map((group): (MenuEntry | MenuPalette)[] => {
    const swatches = group.filter((i) => i.act?.act === "color" && i.act.color);
    // (Snooze's submenu: each how long, an entry of its own)
    // (Click opens in's submenu: each place, a radio of its own; the place a click opens a chat in: Click, at its right)
    const entry = (item: ChatMenuItem): MenuEntry => ({
      id: item.id === "color" ? "color-none" : item.act?.act === "hold" ? `hold-${item.act.hold}` : item.act?.act === "clickOpens" ? `clickOpens-${item.act.where}` : item.id,
      label: item.label, title: title(item),
      disabled: item.disabled, ...(item.toggle ? { checked: !!item.on, keepOpen: true } : {}), ...(item.radio ? { checked: !!item.on, radio: true } : {}),
      ...(item.key ? { key: item.key } : {}),
      ...(item.items ? { submenu: item.items.map(entry) } : {}), run: run(item),
    });
    const rows: (MenuEntry | MenuPalette)[] = group.filter((i) => !swatches.includes(i)).map(entry);
    return swatches.length ? [{
      label: COLOR_LABEL,
      palette: swatches.map((item) => {
        const color = (item.act as { color: ChatColor }).color;
        return { id: color, label: item.label, color: colorVar(color), checked: !!item.on, run: run(item) };
      }),
    }, ...rows] : rows;
  });
  const said = new Set(groups.flat().map((r) => ("palette" in r ? "" : r.label)));
  const extra = (p.extra?.() ?? []).map((group) => group.filter((e) => !said.has(e.label))).filter((group) => group.length);
  return <ContextMenu label={ref.name || "Chat"} at={open.at} groups={[...groups, ...extra]} onClose={close} />;
}
