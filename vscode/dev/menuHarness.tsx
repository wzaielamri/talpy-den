// ContextMenu (webview/components/ContextMenu.tsx) on its own, with every kind of row it draws (Pinned with a colour's
// dot, as Filter by Color's), for the app's
// test/contextMenu.test.ts (and to look at: dev/menuHarness.html, bundle first with node esbuild.mjs --harness). The page
// keeps what it saw in window.seen: the rows that ran (`ran`), how often the menu asked to close (`closed`), and the
// keys that reached the page's own listener (`keys`). window.openMenu(at) opens it; "before" is the button whose
// focus the menu gives back; window.menuChange("more") adds rows to its first group, ("drop") takes its first row out.
// window.openMenu(at, "snooze") opens one with a submenu instead (the chat menu's Mark as done and Snooze).

import "../webview/styles.css";
import { render } from "preact";
import { useState } from "preact/hooks";
import { ContextMenu, type MenuAt, type MenuEntry, type MenuPalette } from "../webview/components/ContextMenu";

interface Seen { ran: string[]; closed: number; keys: string[] }
declare global {
  interface Window { seen: Seen; openMenu(at: MenuAt | "under", kind?: "snooze"): void; menuChange(kind: "more" | "drop"): void }
}
window.seen = { ran: [], closed: 0, keys: [] };
window.addEventListener("keydown", (e) => window.seen.keys.push(e.key));

function Harness() {
  const [at, setAt] = useState<MenuAt | null>(null);
  const [snooze, setSnooze] = useState(false);
  const [chosen, setChosen] = useState("none");
  const [more, setMore] = useState(0);
  const [dropped, setDropped] = useState(false);
  window.openMenu = (to, kind) => {
    setSnooze(kind === "snooze");
    setAt(to === "under" ? { under: document.getElementById("before")! } : to);
  };
  window.menuChange = (kind) => (kind === "more" ? setMore((n) => n + 8) : setDropped(true));
  const ran = (id: string) => () => window.seen.ran.push(id);
  const extra = Array.from({ length: more }, (_, i) => ({ id: `more-${i}`, label: `More ${i + 1}`, run: ran(`more-${i}`) }));
  const groups: (MenuEntry | MenuPalette)[][] = snooze ? [
    [
      { id: "done", label: "Mark as done", run: ran("done") },
      { id: "snooze", label: "Snooze", run: ran("snooze"), submenu: [
        { id: "1h", label: "For 1 hour", run: ran("1h") },
        { id: "3h", label: "For 3 hours", run: ran("3h") },
        { id: "tomorrow", label: "Until tomorrow, 09:00", run: ran("tomorrow") },
        { id: "change", label: "Until it changes", run: ran("change") },
      ] },
    ],
    [{ id: "star", label: "Star", checked: false, keepOpen: true, run: ran("star") }],
  ] : [
    [
      ...(dropped ? [] : [{ id: "plain", label: "Rename", key: "F2", run: ran("plain") }]),
      { id: "on", label: "Pinned", checked: true, dot: { id: "red", color: "#f14c4c" }, run: ran("on") },
      { id: "off", label: "Notify me", checked: false, keepOpen: true, run: ran("off") },
      { id: "dead", label: "Disabled one", disabled: true, run: ran("dead") },
      ...extra,
    ],
    [{
      label: "Color",
      palette: [
        { id: "none", label: "No colour", color: null, checked: chosen === "none", run: () => { setChosen("none"); ran("none")(); } },
        { id: "red", label: "Red", color: "#f14c4c", checked: chosen === "red", run: () => { setChosen("red"); ran("red")(); } },
        { id: "blue", label: "Blue", color: "#3794ff", checked: chosen === "blue", run: () => { setChosen("blue"); ran("blue")(); } },
      ],
    }],
    [{ id: "last", label: "Delete", run: ran("last") }],
  ];
  return (
    <div>
      <button id="before" type="button">before</button>
      {at ? <ContextMenu label="Chat menu" at={at} onClose={() => { window.seen.closed++; setAt(null); }} groups={groups} /> : null}
    </div>
  );
}

render(<Harness />, document.body);
