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
// - Its tab, the chat: its name in the tab's foreground (tab.activeForeground in the tile with the keyboard, VS Code's
//   active group; tab.unfocusedActiveForeground in the others), then as a tab's description its state in its row's
//   words and colour with the time its state gives (PaneChat.stateText, SessionRow's stateClass), and the machine it
//   runs on (hostLabel: an SSH host, a container); on the editor's ground, connected to the chat's view under it.
// - Its colour (the chat menu's, colorVar) as a 2 px line on the tab's top, where VS Code's tab.activeBorderTop sits
//   (its connected tab draws its top accent so, 2 px: spacing.size20). While it waits for you, the whole tile has a 2 px
//   outline in the waiting colour (--td-waiting, its row's): both show at once (the line over the outline). Black on a
//   dark theme and White on a light one are edged in the text's colour, as the row's stripe and dot.
// - Its buttons, VS Code's editor title actions (.editor-actions' monaco-action-bar: 22 px each, its 3 px padding round
//   a 16 px icon, 4 px apart, toolbar.hoverBackground hovered, focusBorder's outline focused, a checked one in
//   actionBar.toggledBackground; a press on one doesn't take the focus, as VS Code's action items stop their mousedown):
//   Show as a Card / Show in Full, Maximize Tile (Unmaximize Tile, checked, while it is: Task 20), Open in its own
//   window, the chat's ⋯ (where "tile"), and Close (Ctrl+W).
// - A press on it (but its buttons) takes the keyboard into the tile and can drag it; a double-click expands it (Task
//   20, kept).

import type { JSX } from "preact";
import type { AreaTile } from "../../../core/src/shared/area";
import type { ChatAct } from "../../../core/src/shared/chatMenu";
import { colorVar, hostLabel } from "../../../core/src/shared/model";
import type { PaneChat } from "../../../core/src/shared/pane";
import { ChatMenuButton } from "../components/ChatMenu";
import { stateClass } from "../components/SessionRow";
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

// (a press on a button takes no focus: VS Code's action items stop their mousedown, so the keyboard stays where it is)
const keepFocus = (e: MouseEvent) => e.preventDefault();

export function Frame(p: {
  tile: AreaTile; chat: PaneChat | null; maximized: boolean; alone?: boolean;
  onCard(card: boolean): void; onMaximize(): void; onExpand(): void; onClose(): void; post(act: ChatAct, id?: number): void;
}): JSX.Element {
  const { tile, chat, maximized } = p;
  const name = tileName(tile, chat);
  const onFrame = (e: Event) => !(e.target as Element | null)?.closest?.("button");
  const color = chat?.menu?.color ?? null;
  const tone = chat ? stateClass(chat.state, chat.reason ?? "") : "";
  const maximize = maximized ? UNMAXIMIZE_TITLE : MAXIMIZE_TITLE;
  const card = tile.card ? FULL_TITLE : CARD_TITLE;
  return (
    <div class="area-frame"
      onPointerDown={(e) => onFrame(e) && tileDragStart(e, tile.key, name)}
      onMouseDown={(e) => {
        // (a press on its bar takes the keyboard into the tile, as VS Code focuses a group on a press on its tab;
        // not the bar itself, which takes no focus, nor a text selection of its name)
        if (!onFrame(e)) return;
        e.preventDefault();
        focusTile(tile.key, false);
        const into = (e.currentTarget as HTMLElement).closest("[data-tile]");
        if (into && !into.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur?.(); // (no view yet: out of the other tile)
      }}
      onDblClick={(e) => onFrame(e) && p.onExpand()}>
      <div class={"area-frame-tab" + (color ? " colored" : "")} {...(color ? { "data-frame-color": color, style: { "--frame-color": colorVar(color) } } : {})}>
        <span class="area-frame-name" title={name}>{name}</span>
        {chat ? <span class={`area-frame-state ${tone}`} title={chat.stateText}>{chat.stateText}</span> : null}
        {chat?.host ? <span class="area-frame-host" title={hostLabel(chat.host)}>{hostLabel(chat.host)}</span> : null}
      </div>
      <div class="area-frame-actions" role="toolbar" aria-label={name} onMouseDown={keepFocus}>
        <button type="button" class="icon-btn area-frame-card" title={card} aria-label={card} onClick={() => p.onCard(!tile.card)}>
          <Icon name={tile.card ? "unfold" : "fold"} />
        </button>
        <button type="button" class={"icon-btn area-frame-maximize" + (maximized ? " checked" : "")} title={maximize} aria-label={maximize} aria-pressed={maximized}
          disabled={!!p.alone && !maximized} onClick={p.onMaximize}>
          <Icon name="screenFull" />
        </button>
        <button type="button" class="icon-btn area-frame-window" title={OWN_WINDOW_TITLE} aria-label={OWN_WINDOW_TITLE} disabled={!chat}
          onClick={() => p.post({ act: "window" })}>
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
