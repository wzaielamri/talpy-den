// The app's toolbar, in the dashboard's header (Header.tsx; VS Code's page never draws it: its view's title bar has
// these): VS Code's view title buttons, as the host tells them (appCommands, which main.tsx keeps in util/appCommands.ts:
// core/src/app/commands.ts viewTitle), each its command's icon, its title as its tooltip and name with the app's key
// for it after it, as VS Code's ("Open Settings (Ctrl+,)"), in VS Code's order (Find a Chat…, the SSH hosts, Refresh,
// Open Settings); then More Actions... (VS Code's …), its menu VS Code's view menu: its groups in order, a line between
// them, each command shown by its when, then the app's way to its command menu, Command Palette... (VS Code's gear
// menu's words, with its key). A button or an item runs its command through the host (appCommand), as VS Code's view
// title runs it; a submenu of VS Code's (Games, Talpy's level) opens beside it, the level picked checked. The menu's keys are VS Code's, and those it acts on are its own while it's open (util/popupKeys.ts:
// they reach none of the page's listeners; the rest go on, Ctrl+Shift+P and Ctrl+, too): ↑ ↓ move round its items,
// Home and End to the first and the last, Enter and Space run one, Escape or Tab (or a press elsewhere) closes it; the
// keyboard then goes back where it was before it opened (the …), as VS Code gives it back, before the item runs. The
// menu is components/ContextMenu.tsx, VS Code's context menu drawn once for the pages; it opens under the …, kept inside
// the window (its end at the …'s, else at the window's edge; what doesn't fit under it scrolls).

import { useRef, useState } from "preact/hooks";
import type { AppCommandItem, AppPageMessage } from "../../../core/src/shared/app";
import { bindingsOf } from "../../vendor/keys.mjs";
import { commandsTold, openCommandMenu } from "../util/appCommands";
import { appKeyOf, keyParts, titleAndKey } from "../util/commandMenu";
import { useActionBar } from "../util/actionBar";
import { CODICONS } from "../util/dialogs";
import { Icon } from "../util/icons";
import { useStore } from "../util/store";
import { ContextMenu, type MenuEntry } from "./ContextMenu";
import { areaView } from "../area/areaStore";
import { ViewSwitch } from "../area/ViewSwitch";
import { titleBar } from "../util/shell";

const SWITCH = "talpyDen.app.switchView";
// (Find a Chat: the title bar's search box, where the window has the app's own title bar: TitleBar.tsx)
const FIND = "talpyDen.findChat";

// VS Code's words: the … button's tooltip (its toolbar's), and its gear menu's way to the command palette
const MORE_ACTIONS = "More Actions...";
const COMMAND_PALETTE = "Command Palette...";
// (after it, the app's About: VS Code's Help menu's About, which shows the version)
const ABOUT = "talpyDen.app.about";
const PALETTE_KEY = keyParts(bindingsOf("commands", "app")[0] ?? "").join("+");
// (the toolbar's name: VS Code's for a view's actions, "{0} actions", with the view's title)
const TOOLBAR_LABEL = "Talpy Den actions";

export function AppToolbar({ post }: { post: (m: AppPageMessage) => void }) {
  const told = useStore(commandsTold);
  const view = useStore(areaView);
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  // (VS Code's view title is an ActionBar: one Tab stop, ← → round, Home End, a press taking no focus; the final
  // review's 4b Minor 5, as the tile's frame: util/actionBar.ts)
  const bar = useActionBar();

  if (!told) return null;
  const run = (id: string) => post({ type: "appCommand", id });
  // (a submenu (Games, Talpy's level) runs nothing itself; a level's item is a radio, the one picked checked)
  const entryOf = (c: AppCommandItem): MenuEntry => c.submenu
    ? { id: c.id, label: c.title, submenu: c.submenu.map(entryOf), run: () => undefined }
    : { id: c.id, label: c.title, ...(c.checked !== undefined ? { checked: c.checked, radio: true } : {}), run: () => run(c.id) };
  // Closed: the keyboard goes back where it was (ContextMenu gives it back; the … button's own press toggles it)
  const close = () => {
    setOpen(false);
    if (more.current?.isConnected) more.current.focus();
  };
  // (Switch Dashboard and Chat Area: the view switch's three buttons, at the toolbar's end, the window's top right while
  // the dashboard is alone; with the chat area shown they're the area's bar's: area/ViewSwitch.tsx. In a window with its
  // own title bar they're the bar's, always: components/TitleBar.tsx)
  return (
    <>
    <div class="header-actions app-toolbar" role="toolbar" aria-label={TOOLBAR_LABEL} ref={bar.ref} {...bar.props}>
      {told.toolbar.filter((c) => c.id !== SWITCH && !(titleBar && c.id === FIND)).map((c) => {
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
      {open && more.current ? (
        <ContextMenu label={MORE_ACTIONS} at={{ under: more.current }} onClose={() => setOpen(false)}
          groups={[...told.menu.map((group) => group.map(entryOf)),
            [{ id: "", label: COMMAND_PALETTE, key: PALETTE_KEY, run: openCommandMenu },
             { id: ABOUT, label: "About Talpy Den", run: () => run(ABOUT) }]]} />
      ) : null}
    </div>
    {view === "dashboard" && !titleBar && told.toolbar.some((c) => c.id === SWITCH) ? <ViewSwitch /> : null}
    </>
  );
}
