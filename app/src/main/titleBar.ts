// The app's own title bar (release 4; the owner: "why the upper windowbar isnt also dark in dark mode?"): KDE draws a
// window's title bar from the desktop's colour scheme, which Electron can't give a palette on Wayland, so with the
// Title bar setting's "Talpy Den's own" (the default) the app's windows have no frame of the desktop's and their pages
// draw the bar, in the app's theme, as VS Code does on Linux. The setting's "The desktop's" gives them the desktop's
// frame back. What's taken from VS Code (1.149 as installed, /usr/share/code: out/mainImpl.js, the window's options;
// out/vs/workbench/workbench.desktop.main.js and .css, its title bar part):
// - The window's options (frameOptions): VS Code's for its custom title bar off macOS, `titleBarStyle: "hidden"` and
//   `frame: false`. Not its Window Controls Overlay (`titleBarOverlay`: Chromium drawing the window's buttons over the
//   page), which VS Code uses on Linux unless it's a snap under Wayland: Electron 45.4.1 crashes as such a window is made
//   on Chromium's headless platform, where the app's tests run, and it couldn't be seen to work under Wayland. So the
//   page draws the buttons, as VS Code's custom window controls do (`window.controlsStyle` "custom", its choice for a
//   snap under Wayland): vscode/webview/components/WindowControls.tsx.
// - A window's frame is fixed as it's made: a change of the setting is taken by the windows made after it
//   (setTitleBarStyle; the dashboard's: AppPages.restyled).
// - Its page is told how the window is (WindowState, once each change: VS Code's title bar part follows the host's
//   focus and the window's maximized state, its max/restore button and its resizer): focused (the window's focus, as
//   PageWindow has it, offscreen too) and maximized (its maximize and unmaximize events), and starts with it (its
//   config's titleBar, TitleBarStart: no wrong first frame); nothing while the window is hidden or minimized.
// - What its page asks (windowAct: its buttons, its menu's Minimize, Maximize, Restore and Close): the window does it,
//   as VS Code's native host's minimizeWindow, maximizeWindow, unmaximizeWindow and closeWindow; a close is the
//   window's close (the dashboard's hides it to the tray as its close always did; a chat window's closes it).
// - The desktop's right-click on the bar's drag region (Electron's system-context-menu, Linux's too: the region is the
//   window's caption, its press never reaches the page) opens the bar's own menu instead of the desktop's window menu,
//   as VS Code's title bar does on Windows (onDidTriggerWindowSystemContextMenu): the page is told where (the pointer
//   in the window, in the page's pixels) and draws it. A double-click there is the desktop's, as in VS Code on Linux
//   (it has no double-click of its own there but on macOS: handleTitleDoubleClick): Chromium's frame code does what the
//   desktop's double-click setting says (GTK's titlebar double-click action), maximize and restore by default.

import { type BrowserWindow, type BrowserWindowConstructorOptions, screen } from "electron";
import type { TitleBarStart, WindowAct, WindowHostMessage } from "../../../core/src/shared/app";

export type TitleBarStyle = "own" | "desktop";

// The setting's value as a style: anything but "desktop" is the app's own (its default)
export function titleBarOf(value: unknown): TitleBarStyle {
  return value === "desktop" ? "desktop" : "own";
}

// The window options for a style: VS Code's for its custom title bar on Linux; none for the desktop's
export function frameOptions(style: TitleBarStyle): Pick<BrowserWindowConstructorOptions, "frame" | "titleBarStyle"> {
  return style === "own" ? { titleBarStyle: "hidden", frame: false } : {};
}

// The style windows are made with now (main.ts sets it from the setting, before any window, and on each change)
let current: TitleBarStyle = "own";
export function setTitleBarStyle(style: TitleBarStyle): void {
  current = style;
}
export function titleBarStyle(): TitleBarStyle {
  return current;
}

// How a window with its own bar is, as its page is told it: send each change, once (told: what its page has now, its
// config's at its start); none while nobody sees the window (seen: PageWindow's visible, hidden or minimized), whose
// bar draws nothing then: what changed meanwhile is told as it's seen again. offscreen (the smoke tests' windows, never
// shown: windows.ts OFFSCREEN): what the window manager would do for the bar's buttons is said instead, as PageWindow's
// show() says it (minimized: its view told it is; maximized kept here), since Electron would show a window it
// maximizes or minimizes
export interface WindowStateOptions { offscreen?: boolean; minimized?(): void; seen?(): boolean }
export class WindowState {
  private told: TitleBarStart | undefined;
  private maximizedOffscreen = false;

  constructor(private readonly win: BrowserWindow, private readonly focused: () => boolean, private readonly send: (m: WindowHostMessage) => void,
              private readonly o: WindowStateOptions = {}) {
    // (Electron says each; on Wayland too: the compositor's configure)
    win.on("maximize", () => this.changed());
    win.on("unmaximize", () => this.changed());
  }

  // As the window is now (a page beginning starts with it: the told state is its)
  now(): TitleBarStart {
    const maximized = this.o.offscreen ? this.maximizedOffscreen : !this.win.isDestroyed() && this.win.isMaximized();
    return { focused: this.focused(), maximized };
  }

  // A page began with the state now (its config's): told from there
  started(): TitleBarStart {
    this.told = this.now();
    return this.told;
  }

  // The focus or the maximized state may have changed: the page told when it did, once it's seen
  changed(): void {
    if (this.win.isDestroyed() || this.o.seen?.() === false) return;
    const now = this.now();
    if (this.told && now.focused === this.told.focused && now.maximized === this.told.maximized) return;
    this.told = now;
    this.send({ type: "appWindow", ...now });
  }

  // What its page asked
  act(act: WindowAct): void {
    const win = this.win;
    if (win.isDestroyed()) return;
    if (this.o.offscreen && act !== "close") {
      if (act === "minimize") return this.o.minimized?.();
      this.maximizedOffscreen = act === "maximize";
      return this.changed();
    }
    if (act === "minimize") win.minimize();
    else if (act === "maximize") win.maximize();
    else if (act === "unmaximize") win.unmaximize();
    else win.close();
  }

  // The desktop's right-click on the bar's drag region: where the pointer is in the window (the window's content's
  // origin off the pointer's screen point; under Wayland both are the window's own: Electron's window is at 0,0 there),
  // inside it
  menuAt(): { x: number; y: number } {
    const pointer = screen.getCursorScreenPoint();
    const { x, y, width, height } = this.win.getContentBounds();
    return { x: Math.max(0, Math.min(width - 1, pointer.x - x)), y: Math.max(0, Math.min(height - 1, pointer.y - y)) };
  }
}
