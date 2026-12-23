// The menus of a chat's view (its right-click menu, a suggested reply's, the context tag's, the side questions' model):
// the pages' own menu (components/ContextMenu.tsx: its look, its keys, the keyboard back where it was once it closes), in
// a layer over the page, at the window's coordinates: a view holds what's fixed in it (its root's layout containment), so
// a menu there would sit under the tiles drawn after it and be cut at the area's edge. A press on it leaves what you
// selected in the conversation selected.

import { render } from "preact";
import type { JSX } from "preact";
import { useLayoutEffect, useMemo } from "preact/hooks";
import { ContextMenu } from "../components/ContextMenu";

let layer: HTMLElement | null = null;
export function ViewMenu(p: Parameters<typeof ContextMenu>[0]): JSX.Element | null {
  const host = useMemo(() => document.createElement("div"), []);
  useLayoutEffect(() => {
    if (!layer?.isConnected) {
      layer = document.createElement("div");
      layer.className = "chat-popups";
      layer.addEventListener("contextmenu", (e) => e.preventDefault());   // (a right-click on it opens no other)
      layer.addEventListener("mousedown", (e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      });
      document.body.appendChild(layer);
    }
    layer.appendChild(host);
    return () => {
      render(null, host);
      host.remove();
    };
  }, []);
  useLayoutEffect(() => render(<ContextMenu {...p} />, host));   // (as the view draws: what it offers now)
  return null;
}
