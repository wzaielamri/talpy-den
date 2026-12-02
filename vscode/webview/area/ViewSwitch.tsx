// The dashboard's window's view switch (the app's; release 4, the owner: in the chat area alone the switch was a tile's
// first button, and found only by chance): the dashboard alone, the dashboard and the chats, the chats alone, one button
// each, the one shown framed thin (a toggle that's on), each its name for its tooltip with Ctrl+B, which goes through
// them in turn (keys.mjs "area"). Always at the window's top right: in the window's own title bar (the Title bar
// setting's default: components/TitleBar.tsx), before the window's buttons; with the desktop's title bar, the dashboard
// alone, the last of its toolbar (components/AppToolbar.tsx), and with the chat area shown, the chat area's bar's
// (ChatArea.tsx AreaBar), across the top of the area, so it covers no tile's control. Its own action bar to the keys (util/actionBar.ts: one Tab stop, ← → between
// its buttons; a press takes no focus). A pick shows that view as Ctrl+B does (changeArea: main.tsx's showArea, Task 19b's
// switch: the dashboard kept as wide as it was drawn till the window's resize lands, no wrong frame), and the app keeps it.
// - The right-click menu (ViewMenu): on the chat area's ground (an empty area, between tiles), its bar, and the dashboard's
//   empty space (none of its rows, buttons, links, fields or pictures, nothing selected), the same three as one choice,
//   the view shown checked.
// - It draws only as the view changes (areaView: a layout drawn each frame, a sash's drag, draws none of it).

import { useEffect, useState } from "preact/hooks";
import type { AreaView } from "../../../core/src/shared/area";
import { withView } from "../../../core/src/shared/area";
import { ContextMenu } from "../components/ContextMenu";
import { useActionBar } from "../util/actionBar";
import { appKeyOf, keyParts } from "../util/commandMenu";
import { Icon, type IconName } from "../util/icons";
import { useStore } from "../util/store";
import { areaLayout, areaView, changeArea } from "./areaStore";

const SWITCH = "talpyDen.app.switchView";

// The views in the switch's order, each its name and icon (VS Code's layout icons' frame: util/icons.tsx)
export const VIEW_NAMES: Readonly<Record<AreaView, string>> = { dashboard: "Dashboard", both: "Dashboard and chats", area: "Chats" };
const VIEW_ICONS: Readonly<Record<AreaView, IconName>> = { dashboard: "viewDashboard", both: "sidebarLeft", area: "viewChats" };
const ORDER: readonly AreaView[] = ["dashboard", "both", "area"];
const LABEL = "View";

// A view's tooltip: its name, and the key that goes through the views
export function viewTip(view: AreaView): string {
  const key = appKeyOf(SWITCH, false);
  return key ? `${VIEW_NAMES[view]}\n${keyParts(key).join("+")}: the next view` : VIEW_NAMES[view];
}

// That view shown, as Ctrl+B shows the next one
export function showView(view: AreaView): void {
  const now = areaLayout.get();
  if (now.view !== view) changeArea(withView(now, view));
}

export function ViewSwitch() {
  const shown = useStore(areaView);
  const bar = useActionBar();
  return (
    <div class="view-switch" role="toolbar" aria-label={LABEL} ref={bar.ref} {...bar.props}>
      {ORDER.map((view) => (
        <button key={view} type="button" class="icon-btn view-switch-btn" title={viewTip(view)} aria-label={VIEW_NAMES[view]}
          aria-pressed={view === shown} data-view={view} onClick={() => showView(view)}>
          <Icon name={VIEW_ICONS[view]} />
        </button>
      ))}
    </div>
  );
}

// Where a right-click gives the views' menu: the chat area's own ground (not a tile: its frame and its chat have their
// own), its bar; the dashboard's empty space (no row, button, link, field or picture under the pointer). Not where
// something else took it (a row's chat menu: defaultPrevented), nor with text selected (yours to copy)
const NOT_EMPTY = "button, a, input, textarea, select, label, summary, [contenteditable], [role=button], [role=tab], [role=menu], [role=menuitem], "
  + "[role=dialog], li, .session, .recent-item, [data-row], canvas, svg, img, video, pre, code";
export function viewMenuHere(e: { target: EventTarget | null; defaultPrevented: boolean }, selected: boolean): boolean {
  if (e.defaultPrevented || selected) return false;
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return false;
  if (el.closest("#area")) return !el.closest(".area-tile, .monaco-menu, [role=menu]");
  if (!el.closest("#root")) return false;
  return !el.closest(NOT_EMPTY);
}

// The views' right-click menu, drawn only while it's open (a listener, nothing else, till then)
export function ViewMenu() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const opened = (e: MouseEvent) => {
      const sel = getSelection();
      if (!viewMenuHere(e, !!sel && !sel.isCollapsed)) return;
      e.preventDefault();
      setAt({ x: e.clientX, y: e.clientY });
    };
    addEventListener("contextmenu", opened);
    return () => removeEventListener("contextmenu", opened);
  }, []);
  if (!at) return null;
  const shown = areaLayout.get().view;
  return (
    <ContextMenu label={LABEL} at={at} onClose={() => setAt(null)}
      groups={[ORDER.map((view) => ({ id: `view-${view}`, label: VIEW_NAMES[view], checked: view === shown, run: () => showView(view) }))]} />
  );
}
