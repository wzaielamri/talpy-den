// What a page of the app's draws for its window when the window has no frame of the desktop's (the Title bar setting's
// "Talpy Den's own": app/src/main/titleBar.ts): the dashboard's bar (components/TitleBar.tsx) and a chat window's
// (Talpy Chat's bar as its title bar: chat/ChatView.tsx) both have these, after VS Code 1.149's custom title bar on Linux
// (as installed: out/vs/workbench/workbench.desktop.main.js and .css, its native title bar part). Talpy Chat's page loads
// this, never env.ts: the way to the window is given (followWindow).
// - The window's buttons (WindowControls), VS Code's custom window controls (its window.controlsStyle "custom": the app
//   has no Window Controls Overlay, titleBar.ts says why): Minimize (codicon chrome-minimize), Maximize or Restore
//   (chrome-maximize, chrome-restore while maximized) and Close (chrome-close), each 46 px wide, the bar's height, its
//   glyph 16 px in the bar's text colour; hovered #ffffff1a (#0000001a on a light theme), Close hovered #e81123e6 with
//   a white glyph, as VS Code's (styles.css .window-controls-container). They take no focus and are no Tab stop (VS
//   Code's are no buttons at all); each asks the window (windowAct), as VS Code's ask its native host.
// - How the window is (windowState): as the page began (its config's titleBar, util/shell.ts), then as the app tells it
//   once each change (appWindow: focused, maximized), and as <html>'s classes say it (window-inactive, window-maximized):
//   the bars' dimming and their resizers go by those, so a change of the focus draws no view again; the max/restore
//   button alone draws by the state.
// - The bar's menu for the desktop's right-click on its drag region (the app says where: appWindowMenu), opened by the
//   part that has the bar now (onWindowMenu); the window's items in it (windowItems: Minimize, Maximize or Restore, Close)
//   after the place's own.

import type { JSX } from "preact";
import { render } from "preact";
import type { TitleBarStart, WindowAct, WindowPageMessage } from "../../../core/src/shared/app";
import { onHostMessage } from "../util/hostMessages";
import { WindowGlyph, type WindowGlyphName } from "../util/icons";
import { titleBar } from "../util/shell";
import { createStore, type Store, useStore } from "../util/store";
import { ContextMenu, type MenuAt, type MenuEntry, type MenuPalette } from "./ContextMenu";

// VS Code's title bar's height on Linux (its Bwe: with the command centre or the overlay), the bars' here
export const TITLE_BAR_H = 35;

// The words of the window's buttons and its menu's items (VS Code's custom controls have none; KDE's Breeze buttons'
// tooltips)
export const WINDOW_WORDS: Readonly<Record<WindowAct, string>> = { minimize: "Minimize", maximize: "Maximize", unmaximize: "Restore", close: "Close" };

// How the window is, as the page began and as the app tells it since
export const windowState: Store<TitleBarStart> = createStore<TitleBarStart>(titleBar ?? { focused: true, maximized: false });

let post: ((m: WindowPageMessage) => void) | null = null;
let menuOpener: ((at: { x: number; y: number }) => void) | null = null;

// The page's way to its window, and the app's word of it (main.tsx, chat.tsx: a page whose window draws its own bar,
// once, before it says it's ready): its state, and where the desktop's right-click on the bar's drag region was
export function followWindow(to: (m: WindowPageMessage) => void): void {
  if (post) return;
  post = to;
  const html = document.documentElement.classList;
  const classes = () => {
    const now = windowState.get();
    html.toggle("window-inactive", !now.focused);
    html.toggle("window-maximized", now.maximized);
  };
  classes();
  windowState.subscribe(classes);
  onHostMessage((message) => {
    const m = message as { type?: unknown; focused?: unknown; maximized?: unknown; x?: unknown; y?: unknown } | null;
    if (!m || typeof m !== "object") return;
    if (m.type === "appWindow") {
      const now = windowState.get();
      const next = { focused: m.focused === true, maximized: m.maximized === true };
      if (next.focused !== now.focused || next.maximized !== now.maximized) windowState.set(next);
    } else if (m.type === "appWindowMenu" && typeof m.x === "number" && typeof m.y === "number") {
      menuOpener?.({ x: m.x, y: m.y });
    }
  });
}

// Who opens the bar's menu for the desktop's right-click (the dashboard's bar; a chat window's view): the last one
export function onWindowMenu(open: (at: { x: number; y: number }) => void): () => void {
  menuOpener = open;
  return () => {
    if (menuOpener === open) menuOpener = null;
  };
}

// The window does it (its buttons, its menu)
export function windowAct(act: WindowAct): void {
  post?.({ type: "windowAct", act });
}

// The window's items for the bar's menu: Minimize, Maximize or Restore, Close (closeKey: the window's own key for it, a
// chat window's Ctrl+W)
export function windowItems(closeKey?: string): MenuEntry[] {
  const max = windowState.get().maximized ? "unmaximize" : "maximize";
  return [
    { id: "window:minimize", label: WINDOW_WORDS.minimize, run: () => windowAct("minimize") },
    { id: `window:${max}`, label: WINDOW_WORDS[max], run: () => windowAct(max) },
    { id: "window:close", label: WINDOW_WORDS.close, ...(closeKey ? { key: closeKey } : {}), run: () => windowAct("close") },
  ];
}

// A menu of the bar's own (not the chat menu: chat/ChatView.tsx opens that), in a layer of its own over the page, drawn
// only while it's open
let layer: HTMLElement | null = null;
export function openBarMenu(at: MenuAt, label: string, groups: (MenuEntry | MenuPalette)[][]): void {
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "titlebar-menu-layer";
    layer.addEventListener("contextmenu", (e) => e.preventDefault()); // (a right-click on the menu opens no other)
    document.body.appendChild(layer);
  }
  const into = layer;
  render(null, into); // (one at a time: a menu open closes as the next opens)
  render(<ContextMenu label={label} at={at} groups={groups} onClose={() => render(null, into)} />, into);
}

const GLYPH: Readonly<Record<WindowAct, WindowGlyphName>> = { minimize: "chromeMinimize", maximize: "chromeMaximize", unmaximize: "chromeRestore", close: "chromeClose" };

// The window's buttons (VS Code's .window-controls-container of .window-icon's)
export function WindowControls(): JSX.Element {
  const { maximized } = useStore(windowState);
  const acts: WindowAct[] = ["minimize", maximized ? "unmaximize" : "maximize", "close"];
  return (
    <div class="window-controls-container">
      {acts.map((act) => (
        <button key={act === "unmaximize" ? "maximize" : act} type="button" tabIndex={-1} title={WINDOW_WORDS[act]} aria-label={WINDOW_WORDS[act]}
          class={`window-icon window-${act === "minimize" || act === "close" ? act : "max-restore"}`}
          onMouseDown={(e) => e.preventDefault() /* (no focus taken, as VS Code's take none) */} onClick={() => windowAct(act)}>
          <WindowGlyph name={GLYPH[act]} />
        </button>
      ))}
    </div>
  );
}
