// A tile's frame (Task 21; spec, "The chat area": "A tile's frame shows the chat's name, its state (working, waiting
// for you, done), its host or container, and the time. A chat waiting for you gets a coloured frame, as its row does";
// "Each frame has three buttons"). It's VS Code 1.147's editor group title as a fresh VS Code draws it (its modern UI
// on, workbench.experimental.modernUI's default, with its connected tabs, modernUIEditorTabStyle's default
// "connected"; workbench.desktop.main.js and .css), with the tile's one chat as its one tab:
// - The title: a strip of editorGroupHeader.connectedTabsBackground (VS Code's --modern-ui-connected-tab-strip-background
//   in that UI), 32 px high: its tab row, the tab's 24 px (the CSS's --editor-group-tab-height there, over the 28 + 1
//   its tabs control asks for) and VS Code's 4 px above and under it, less its stroke (31), and the stroke under the
//   tabs (1); its tabs control's height there is the row's (computeHeight: the container's offsetHeight). Laid out by
//   VS Code's own CSS in Electron to check it: styles.css .area-frame.
// - Its tab, the chat: Talpy Chat's icon (the extension's talpy-chat.svg, as VS Code's Talpy Chat tab shows it: 16 px,
//   6 px in, 6 px before the name), its name in VS Code 1.147's connected tab's foreground (modernEditorTab.
//   activeForeground, in every group alike: its modern UI's unfocused active foreground is the active one's), its top
//   right corner round (the tile at the area card's corner: its top left too, the card's), then as a tab's
//   description its state in its row's
//   words and colour with the time its state gives (PaneChat.stateText, SessionRow's stateClass; one no Claude runs,
//   "not running" and when it was last active, as its dashboard line words it: PaneChat.ago), and the machine it runs
//   on (hostLabel: an SSH host, a container); on the editor's ground, connected to the chat's view under it.
// - Its colour (the chat menu's, colorVar) as a 2 px line on the tab's top, where VS Code's tab.activeBorderTop sits
//   (its connected tab draws its top accent so, 2 px: spacing.size20). While it waits for you, the whole tile has a 2 px
//   outline in the waiting colour (--td-waiting, its row's): both show at once (the line over the outline). Black on a
//   dark theme and White on a light one are edged in the text's colour, as the row's stripe and dot.
// - Its buttons, VS Code's editor title actions (.editor-actions' monaco-action-bar: 22 px each, its 3 px padding round
//   a 16 px icon, 4 px apart, toolbar.hoverBackground hovered, focusBorder's outline focused, a checked one in
//   actionBar.toggledBackground; a press on one doesn't take the focus, as VS Code's action items stop their mousedown):
//   Show as a Card / Show in Full, Maximize Tile (Unmaximize Tile, checked, while it is: Task 20), Open in its own
//   window, the chat's ⋯ (where "tile"), and Close (Ctrl+W); the top-right tile's, in the area alone, first the area's
//   Switch Dashboard and Chat Area (lead: ChatArea.tsx, Task 22). Their keys are VS Code's ActionBar's (vs/base/browser/ui/
//   actionbar, the bundle's So, as its editor title's toolbar makes it: horizontal, no preventLoopNavigation, no
//   focusOnlyEnabledItems): one Tab stop (the item last focused, tabindex 0, the others -1: its items' focus() and
//   blur()), ← and → to the one before and after, round from either end, Home and End to the first and last, Enter and
//   Space run it; one that can't act now (Maximize Tile with one tile) is still there to the keys, as VS Code's
//   disabled action items are (aria-disabled), and does nothing.
// - A press on it (but its buttons) takes the keyboard into the tile, clears a selection elsewhere (as a press does), and
//   can drag it; a double-click expands it (Task 20, kept). Dragged out of the window, its chat opens in its own window
//   and the tile closes (area/drag.ts).

import type { JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { AreaTile } from "../../../core/src/shared/area";
import type { ChatAct } from "../../../core/src/shared/chatMenu";
import { colorVar, hostLabel } from "../../../core/src/shared/model";
import type { PaneChat } from "../../../core/src/shared/pane";
import { ChatMenuButton } from "../components/ChatMenu";
import { stateClass } from "../components/SessionRow";
import { Icon, TalpyChatLogo } from "../util/icons";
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

// (a press on a button takes no focus: VS Code's action items stop their mousedown, so the keyboard stays where it is)
const keepFocus = (e: MouseEvent) => e.preventDefault();

export function Frame(p: {
  tile: AreaTile; chat: PaneChat | null; maximized: boolean; alone?: boolean; lead?: JSX.Element;
  onCard(card: boolean): void; onMaximize(): void; onExpand(): void; onClose(): void; post(act: ChatAct, id?: number): void;
}): JSX.Element {
  const { tile, chat, maximized } = p;
  const name = tileName(tile, chat);
  const onFrame = (e: Event) => !(e.target as Element | null)?.closest?.("button");
  const color = chat?.menu?.color ?? null;
  const tone = chat ? stateClass(chat.state, chat.reason ?? "") : "";
  const maximize = maximized ? UNMAXIMIZE_TITLE : MAXIMIZE_TITLE;
  const card = tile.card ? FULL_TITLE : CARD_TITLE;
  const said = chat ? chat.stateText + (chat.ago ? ` · ${chat.ago}` : "") : "";
  const noMaximize = !!p.alone && !maximized;
  // (its one Tab stop: the button last focused, the first at the start; kept on each draw, as VS Code's items keep
  // their tabindex)
  const bar = useRef<HTMLDivElement>(null);
  const stop = useRef(0);
  const buttons = () => Array.from(bar.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  useLayoutEffect(() => {
    const all = buttons();
    if (stop.current >= all.length) stop.current = 0;
    all.forEach((b, i) => (b.tabIndex = i === stop.current ? 0 : -1));
  });
  const focusAt = (i: number) => {
    const all = buttons();
    if (!all.length) return;
    stop.current = (i + all.length) % all.length;
    all.forEach((b, k) => (b.tabIndex = k === stop.current ? 0 : -1));
    all[stop.current].focus();
  };
  return (
    <div class="area-frame"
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
      <div class={"area-frame-tab" + (color ? " colored" : "")} {...(color ? { "data-frame-color": color, style: { "--frame-color": colorVar(color) } } : {})}>
        <TalpyChatLogo class="area-frame-icon" />
        <span class="area-frame-name" title={name}>{name}</span>
        {chat ? <span class={`area-frame-state ${tone}`} title={said}>{said}</span> : null}
        {chat?.host ? <span class="area-frame-host" title={hostLabel(chat.host)}>{hostLabel(chat.host)}</span> : null}
      </div>
      <div class="area-frame-actions" role="toolbar" aria-label={name} ref={bar} onMouseDown={keepFocus}
        onFocusIn={(e) => {
          const i = buttons().indexOf(e.target as HTMLButtonElement);
          if (i >= 0 && i !== stop.current) focusAt(i);
        }}
        onKeyDown={(e) => {
          const i = buttons().indexOf(document.activeElement as HTMLButtonElement);
          if (i < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const to = e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowRight" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? -1 : null;
          if (to === null) return;
          e.preventDefault();
          e.stopPropagation();
          focusAt(to);
        }}>
        {p.lead}
        <button type="button" class="icon-btn area-frame-card" title={card} aria-label={card} onClick={() => p.onCard(!tile.card)}>
          <Icon name={tile.card ? "unfold" : "fold"} />
        </button>
        <button type="button" class={"icon-btn area-frame-maximize" + (maximized ? " checked" : "")} title={maximize} aria-label={maximize} aria-pressed={maximized}
          aria-disabled={noMaximize || undefined} onClick={() => !noMaximize && p.onMaximize()}>
          <Icon name="screenFull" />
        </button>
        <button type="button" class="icon-btn area-frame-window" title={OWN_WINDOW_TITLE} aria-label={OWN_WINDOW_TITLE} aria-disabled={!chat || undefined}
          onClick={() => chat && p.post({ act: "window" })}>
          <Icon name="window" />
        </button>
        {chat?.menu ? <ChatMenuButton facts={chat.menu} where="tile" post={(act, id) => p.post(act, id)} /> : null}
        <button type="button" class="icon-btn area-frame-close" title={CLOSE_TITLE} aria-label="Close" onClick={p.onClose}>
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}
