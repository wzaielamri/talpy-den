// A tile's frame (Task 21; spec, "The chat area": "A tile's frame shows the chat's name, its state (working, waiting
// for you, done), its host or container, and the time. A chat waiting for you gets a coloured frame, as its row does";
// "Each frame has three buttons"). Release 4 (the owner's week with release 3: "it looks like a tab and you can stack
// them which is not true"): one bar over the tile, Talpy Chat's bar (chat/ChatBar.tsx), the chat page's header the same:
// - What it says: Talpy Chat's icon, the chat's name, its state in its row's words with the time its state gives
//   (PaneChat.stateText; one no Claude runs, "not running" and when it was last active, as its dashboard line words it:
//   PaneChat.ago) in a pill of its row's colour (SessionRow's stateClass), and the machine it runs on (hostLabel: an SSH
//   host, a container; its watcher out of reach: in the caution colour, its tooltip says why).
// - Then the chat's tools, which its view draws into the bar (its slot, BAR_TOOLS: ChatView.tsx), and the tile's buttons:
//   Show as a Card / Show in Full, Maximize Tile (Unmaximize Tile, checked, while it is: Task 20), Open in its own
//   window, the chat's ⋯ (where "tile"), and Close (Ctrl+W); first, where given (lead), the area's Switch Dashboard and
//   Chat Area. The tools hide where the tile is narrow (the text size first), the tile's buttons never; its ⋯ then has
//   them. The whole is VS Code's action bar to the keys (util/actionBar.ts: one Tab stop, ← and → round, Home and End,
//   Enter and Space; one that can't act now, Maximize Tile with one tile, still there to the keys, aria-disabled), a press
//   on a button taking no focus.
// - Its colour (the chat menu's): the bar's ground that colour (mixed into it as much as keeps it readable: styles.css
//   --bar-tint), and the tile framed in it, 2 px round it (the frame's edge, an element of its own over the tile). While
//   the chat waits for you the tile's outline is the waiting colour (ChatArea.tsx's .waiting), 2 px round the whole
//   tile, outside the colour's frame (both show), and its state's pill is filled with it. Black on a dark theme and
//   White on a light one are edged in the text's colour, as the row's stripe and dot.
// - A right-click on it (but in a text field), or Shift+F10 or the ContextMenu key in it, opens the chat's menu at the
//   pointer (or at the bar), with the tile's own items after the chat's: its view's (Readable column, the tools its
//   width hides), then Show as a Card, Maximize Tile and Close.
// - A press on it (but its buttons) takes the keyboard into the tile, clears a selection elsewhere (as a press does), and
//   can drag it; a double-click expands it (Task 20, kept). Dragged out of the window, its chat opens in its own window
//   and the tile closes (area/drag.ts).

import type { JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { AreaTile } from "../../../core/src/shared/area";
import type { ChatAct } from "../../../core/src/shared/chatMenu";
import type { PaneChat } from "../../../core/src/shared/pane";
import { BAR_KEYS, BAR_TOOLS, barColor, BarTitle, barSlot } from "../chat/ChatBar";
import { ChatMenuButton, chatMenuOn } from "../components/ChatMenu";
import type { MenuEntry } from "../components/ContextMenu";
import { stateClass } from "../components/SessionRow";
import { useActionBar } from "../util/actionBar";
import { Icon } from "../util/icons";
import { tileDragStart } from "./drag";
import { focusTile } from "./tiles";

// VS Code's tab close button's tooltip: its action's label (editor.contribution "Close") with its key (keys.mjs "close")
export const CLOSE_TITLE = "Close (Ctrl+W)";
// VS Code's Maximize Group and Unmaximize Group (editor.contribution maximizeGroup, unmaximizeGroup; its Toggle Maximize
// Editor Group's screen-full icon), with Tile; and the chat's own window (the chat menu's Open in its own window)
export const MAXIMIZE_TITLE = "Maximize Tile";
export const UNMAXIMIZE_TITLE = "Unmaximize Tile";
export const OWN_WINDOW_TITLE = "Open in its own window";
// The spec's full ↔ card, in the brief's words (VS Code's editors have no such form: the plan's Differences)
export const CARD_TITLE = "Show as a Card";
export const FULL_TITLE = "Show in Full";

// (the tile's name till its chat says it: the one it keeps, else its id's start)
export function tileName(tile: AreaTile, chat: PaneChat | null): string {
  const id = tile.key.slice(tile.key.indexOf("|") + 1);
  return chat?.name || tile.chat.name || id.slice(0, 8);
}

export function Frame(p: {
  tile: AreaTile; chat: PaneChat | null; maximized: boolean; alone?: boolean; lead?: JSX.Element;
  onCard(card: boolean): void; onMaximize(): void; onExpand(): void; onClose(): void; post(act: ChatAct, id?: number): void;
}): JSX.Element {
  const { tile, chat, maximized } = p;
  const name = tileName(tile, chat);
  const onFrame = (e: Event) => !(e.target as Element | null)?.closest?.("button");
  const color = chat?.menu?.color ?? null;
  const tone = chat ? stateClass(chat.shown ?? chat.state, chat.reason ?? "") : "";
  const maximize = maximized ? UNMAXIMIZE_TITLE : MAXIMIZE_TITLE;
  const card = tile.card ? FULL_TITLE : CARD_TITLE;
  const said = chat ? chat.stateText + (chat.ago ? ` · ${chat.ago}` : "") : "";
  const noMaximize = !!p.alone && !maximized;
  // (VS Code's ActionBar to the keys: one Tab stop, ← → round, Home End, a press taking no focus; the view's tools too,
  // those the bar's width shows: util/actionBar.ts)
  const bar = useActionBar(BAR_KEYS);
  // (the slot its view draws its tools into: the view's items for its ⋯ come back through it)
  const tools = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (tools.current) barSlot(tools.current).restop = bar.restop;
  });
  // (its menu's own items, after the chat's: the view's, then the tile's; read as the menu is drawn, so they're current)
  const now = useRef(p);
  now.current = p;
  const extra = useRef((): MenuEntry[][] => {
    const q = now.current;
    const view = (tools.current && barSlot(tools.current).items?.()) || [];
    const own: MenuEntry[] = [
      { id: "tile:card", label: q.tile.card ? FULL_TITLE : CARD_TITLE, run: () => q.onCard(!q.tile.card) },
      { id: "tile:maximize", label: q.maximized ? UNMAXIMIZE_TITLE : MAXIMIZE_TITLE, disabled: !!q.alone && !q.maximized, run: () => q.onMaximize() },
      { id: "tile:close", label: "Close", key: "Ctrl+W", run: () => q.onClose() },
    ];
    return [...view, own];
  }).current;
  const menu = chat?.menu ? { facts: chat.menu, where: "tile" as const, post: (act: ChatAct, id: number) => p.post(act, id), extra } : null;
  return (
    <>
      <div class={"area-frame chat-bar" + (color ? " colored" : "")} {...barColor(color)} {...(menu ? chatMenuOn(menu) : {})}
        onPointerDown={(e) => onFrame(e) && tileDragStart(e, tile.key, name)}
        onMouseDown={(e) => {
          // (a press on its bar takes the keyboard into the tile, as VS Code focuses a group on a press on its tab;
          // not the bar itself, which takes no focus, nor a text selection of its name)
          if (!onFrame(e)) return;
          e.preventDefault();
          // (a selection elsewhere cleared, as a press's default clears it: kept from selecting the name, it didn't (20's
          // deferred item); a text field's own selection is the field's, kept)
          const at = document.activeElement;
          const sel = getSelection();
          if (sel && !sel.isCollapsed && !(at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement)) sel.removeAllRanges();
          focusTile(tile.key, false);
          const into = (e.currentTarget as HTMLElement).closest("[data-tile]");
          if (into && !into.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur?.(); // (no view yet: out of the other tile)
        }}
        onDblClick={(e) => onFrame(e) && p.onExpand()}>
        <BarTitle name={name} state={said} short={chat?.stateShort} tone={tone} host={chat?.host || undefined} trouble={chat?.watchTrouble || ""} legacy="area-frame" />
        <div class="area-frame-actions chat-bar-actions" role="toolbar" aria-label={name} ref={bar.ref} {...bar.props}>
          {p.lead}
          <span class={BAR_TOOLS} ref={tools} />
          <button type="button" class="icon-btn area-frame-card chat-bar-optional" title={card} aria-label={card} onClick={() => p.onCard(!tile.card)}>
            <Icon name={tile.card ? "unfold" : "fold"} />
          </button>
          <button type="button" class={"icon-btn area-frame-maximize chat-bar-optional" + (maximized ? " checked" : "")} title={maximize} aria-label={maximize} aria-pressed={maximized}
            aria-disabled={noMaximize || undefined} onClick={() => !noMaximize && p.onMaximize()}>
            <Icon name="screenFull" />
          </button>
          <button type="button" class="icon-btn area-frame-window chat-bar-optional" title={OWN_WINDOW_TITLE} aria-label={OWN_WINDOW_TITLE} aria-disabled={!chat || undefined}
            onClick={() => chat && p.post({ act: "window" })}>
            <Icon name="window" />
          </button>
          {menu ? <ChatMenuButton {...menu} /> : null}
          <button type="button" class="icon-btn area-frame-close" title={CLOSE_TITLE} aria-label="Close" onClick={p.onClose}>
            <Icon name="close" />
          </button>
        </div>
      </div>
      {/* (its colour round the tile, over its edge: styles.css .area-frame-edge) */}
      {color ? <div class="area-frame-edge" aria-hidden="true" {...barColor(color)} /> : null}
    </>
  );
}
