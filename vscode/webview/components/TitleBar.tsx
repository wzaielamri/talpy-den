// The dashboard's window's own title bar (release 4; the owner: "why the upper windowbar isnt also dark in dark mode?"):
// with the Title bar setting's "Talpy Den's own", the app's windows have no frame of the desktop's
// (app/src/main/titleBar.ts) and their pages draw the bar, in the app's theme, as VS Code's custom title bar on Linux
// (VS Code 1.149 as installed: out/vs/workbench/workbench.desktop.main.js and .css, its titlebar part). VS Code's page
// never draws it (its config has no titleBar: util/shell.ts), nor a window of the app's with the desktop's title bar.
// - One bar, 35 px (VS Code's with the overlay or the command centre on Linux), across the top of the window, in
//   titleBar.activeBackground and activeForeground, the inactive ones while the window isn't focused (VS Code's
//   .inactive, and 1.149's opacity .6 on what's in it), a 1 px titleBar.border under it where the theme sets one
//   (styles.css .titlebar). VS Code's structure: .titlebar-container, its .titlebar-drag-region over all of it
//   (-webkit-app-region: drag), the left part with the app's icon (.window-appicon, 35 px, its icon 16 px), the
//   window's title in the middle (in the search box: next), the right part with what takes clicks (no-drag): the view
//   switch (area/ViewSwitch.tsx, moved up here from the dashboard's toolbar and the chat area's bar, which goes: a bar
//   fewer over the tiles), then the window's buttons (WindowControls.tsx). Its title is "Talpy Den", with the chat area
//   shown "· Chat area ·" and how many chats it holds, as the area's bar said it.
// - (2026-12-09, the owner: "can the search field be shown on the title bar? Like in vscode?") The title is in VS Code's
//   command centre: a search box between the icon and the right part, in the middle of the room there (1.149's
//   .command-center-center: 22 px high, 38vw wide at most 600 px, a 1 px border, its corners cornerRadius-medium, in
//   commandCenter's colours, their active ones hovered; the search icon at 14 px, .8), no-drag; a click opens Find a
//   Chat, as Ctrl+P does (VS Code's Quick Open key; Ctrl+F too in the dashboard), so the toolbar has no search button
//   of its own here (AppToolbar.tsx).
// - VS Code's .resizer: 4 px across its top that aren't the drag region while the window isn't maximized, so the
//   window's top edge resizes it.
// - A right-click on it (the desktop's on its drag region: the app says where; on its switch and its buttons, the
//   page's own) opens its menu: the views, as the view switch's right-click menu has them (the one shown checked), then
//   Minimize, Maximize or Restore, and Close. A double-click on the drag region is the desktop's (Chromium's frame code:
//   maximize and restore, or what the desktop's double-click setting says), as in VS Code on Linux.
// - It draws only as the view changes, and as the area's count of chats does (areaCount: a layout drawn each frame, a
//   sash dragged, draws none of it); the window's focus and maximized state are <html>'s classes (WindowControls.tsx),
//   its max/restore button alone drawing again for them.

import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { type AreaView, tilesOf } from "../../../core/src/shared/area";
import { areaLayout, areaView } from "../area/areaStore";
import { showView, VIEW_NAMES, ViewSwitch } from "../area/ViewSwitch";
import { bindingsOf } from "../../vendor/keys.mjs";
import { titleAndKey } from "../util/commandMenu";
import { I, Icon, TalpyDenLogo } from "../util/icons";
import { createStore, type Store, useStore } from "../util/store";
import type { MenuAt } from "./ContextMenu";
import { onWindowMenu, openBarMenu, WindowControls, windowItems } from "./WindowControls";

// How many chats the chat area holds, set only as it changes (the title's words)
const areaCount: Store<number> = createStore(0);
let counting = false;
function countChats(): void {
  if (counting) return;
  counting = true;
  const count = () => areaCount.set(tilesOf(areaLayout.get()).length);
  areaLayout.subscribe(count);
  count();
}

// The chats the area holds, as the area's bar said it
export function chatsCount(n: number): string {
  return n === 0 ? "empty" : n === 1 ? "1 chat" : `${n} chats`;
}

// The dashboard's window's title: its name, and the chat area's while it shows
export function dashboardTitle(view: AreaView, count: number): string {
  return view === "dashboard" ? "Talpy Den" : `Talpy Den · Chat area · ${chatsCount(count)}`;
}

const ORDER: readonly AreaView[] = ["dashboard", "both", "area"];

// Its menu: the views (the one shown checked), then the window's
function openMenu(at: MenuAt): void {
  const shown = areaLayout.get().view;
  openBarMenu(at, "Talpy Den", [ORDER.map((view) => ({ id: `view-${view}`, label: VIEW_NAMES[view], checked: view === shown, run: () => showView(view) })),
    windowItems()]);
}

// (its search box's tooltip and name: Find a Chat's, with its key)
export const FIND_TITLE = titleAndKey("Find a Chat…", bindingsOf("findChat", "app")[0] ?? null);

export function TitleBar({ onFind }: { onFind: () => void }): JSX.Element {
  countChats(); // (before its first frame: the count right from the start)
  const view = useStore(areaView);
  const count = useStore(areaCount);
  useEffect(() => onWindowMenu(openMenu), []);
  return (
    <div class="titlebar"
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu({ x: e.clientX, y: e.clientY });
      }}>
      <div class="titlebar-container">
        <div class="titlebar-drag-region" />
        <div class="titlebar-left">
          <div class="window-appicon"><TalpyDenLogo /></div>
        </div>
        <div class="titlebar-center">
          <button type="button" class="command-center" title={FIND_TITLE} aria-label={FIND_TITLE} onClick={onFind}>
            <Icon name={I.search} class="search-icon" />
            <span class="window-title">{dashboardTitle(view, count)}</span>
          </button>
        </div>
        <div class="titlebar-right">
          <ViewSwitch />
          <WindowControls />
        </div>
        <div class="resizer" />
      </div>
    </div>
  );
}
