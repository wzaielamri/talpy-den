// The app's tray icon: its part of VS Code's status bar item (vscode/src/statusBar.ts), as the session's WindowPort
// (core/src/ports.ts: the window outside its pages), and what the shell reads the window's view from (shell.ts
// ViewSource; the command menu's `when`, Task 12). A panel's icon shows no text, so it follows the item as closely as
// it can:
// - the icon: Talpy, held still in the pose for view.status.overall, the glyph VS Code's item shows
//   (build/tray/<overall>-<light|dark>.png, and -2x.png at twice the scale, drawn by build/trayIcons.mjs from
//   vscode/media/talpy-glyphs.woff),
//   in the panel's text colour for the system's theme (nativeTheme), set again only when it changes (as the tooltip
//   and the menu: each is a D-Bus signal to the panel);
// - the tooltip: the item's label (the chats' summary, and with two accounts or more the one Claude runs on), then the
//   lines of its hover after the summary the label begins with (each account's usage, by name; a host not
//   reachable), then "(demo data)" as its hover says it. No link: a tooltip has none;
// - a click (StatusNotifierItem's Activate: KDE's left click) brings the dashboard up, as VS Code's item opens the
//   view; with the dashboard shown and focused, it hides it, as Plasma's widget closes its popup;
// - its menu (Linux shows it on a right click): Open Talpy Den; Go to the Chat That Needs You, only while one does
//   (view.context["talpyDen.needsYou"], as VS Code's view menu shows it); New Chat… and Find a Chat…; then Open
//   Settings and Quit Talpy Den. VS Code's commands' words, each running what its command runs ({call: "nextChat"},
//   "newChat", "findChat"; Open Settings: the app's host's openSettings, which shows the dashboard with its settings).
//   Made again only when its items change (Electron's Linux tray takes a changed menu only through setContextMenu).
// Plasma's whole right-click menu (Default Account, the games) is release 3b's.
// On Chromium's headless platform (the smoke tests') no icon is made: there's no display and no panel there, and GTK,
// which Electron falls back to when no StatusNotifierItem host answers (no session bus), can't start there and ends
// the app. The view is kept all the same.

import * as path from "node:path";
import { app, Menu, type MenuItemConstructorOptions, nativeImage, type NativeImage, nativeTheme, Tray } from "electron";
import { type Disposable, Emitter } from "../../../core/src/events";
import type { StatusBarView, WindowPort, WindowView } from "../../../core/src/ports";
import type { SessionCall } from "../../../core/src/session";
import type { Overall } from "../../../core/src/shared/types";
import type { AppPages } from "./dashboard";

export interface AppTrayOptions {
  pages: AppPages; // the dashboard
  run: (call: SessionCall) => void; // the session's
  quit: () => void; // the app's Quit (quitApp)
  setUpUsageBars: () => void; // Set Up Plan Usage Bars… (core/src/usageBars.ts)
  openSettings: () => void; // the app's Open Settings (its host's)
  iconDir: string; // the icons' folder (dist/tray)
  log?: (m: string) => void;
}

// The tooltip for the item's view: its label, then its hover's lines after the summary (the label's), "(demo data)"
export function trayTip(status: StatusBarView): string {
  return [status.label, ...status.lines.slice(1), ...(status.demo ? ["(demo data)"] : [])].join("\n");
}

// Quit (the tray's; the command menu's, Task 12): the session ends first (its connection closed), then the app quits
// (its windows closed: the dashboard's too, as AppPages.quitting lets it)
export function quitApp(session: Disposable): void {
  session.dispose();
  app.quit();
}

export class AppTray implements WindowPort, Disposable {
  view: WindowView | undefined; // the last shown
  private readonly tray: Tray | undefined; // (none on the headless platform)
  private icon = ""; // (the icon's file, as set)
  private tip = ""; // (the tooltip, as set)
  private menuItems = ""; // (what the menu's items were made from)
  private missing = false; // (an icon file not there: said once)
  private disposed = false;
  private readonly changed = new Emitter<void>();
  readonly onDidChangeView = this.changed.event;
  private readonly themed = () => this.setIcon();

  constructor(private readonly o: AppTrayOptions) {
    if (app.commandLine.getSwitchValue("ozone-platform") === "headless") return;
    this.tray = new Tray(this.image("none"));
    this.icon = this.iconFile("none");
    this.tray.setToolTip((this.tip = "Talpy Den"));
    this.tray.on("click", () => this.clicked());
    nativeTheme.on("updated", this.themed);
    this.setMenu(false);
  }

  show(view: WindowView): void {
    if (this.disposed) return;
    this.view = view;
    if (this.tray) {
      this.setIcon();
      const tip = trayTip(view.status);
      if (tip !== this.tip) this.tray.setToolTip((this.tip = tip));
      this.setMenu(view.context["talpyDen.needsYou"] === true);
    }
    this.changed.fire(undefined);
  }

  setUpUsageBars(): void {
    this.o.setUpUsageBars();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    nativeTheme.off("updated", this.themed);
    this.tray?.destroy();
    this.changed.dispose();
  }

  // The dashboard shown and focused: hidden; else brought up (made, restored, shown, focused)
  private clicked(): void {
    const pages = this.o.pages;
    if (pages.visible && pages.focused) pages.hide();
    else void pages.show();
  }

  private iconFile(overall: Overall): string {
    return path.join(this.o.iconDir, `${overall}-${nativeTheme.shouldUseDarkColors ? "dark" : "light"}.png`);
  }

  // The icon, with its 44 px one (<name>-2x.png) as the image at twice the scale (nativeImage would take a
  // <name>@2x.png by itself, a name the public check reads as an email address)
  private image(overall: Overall): NativeImage {
    const file = this.iconFile(overall);
    const image = nativeImage.createFromPath(file);
    const double = nativeImage.createFromPath(file.replace(/\.png$/, "-2x.png"));
    if (!image.isEmpty() && !double.isEmpty()) image.addRepresentation({ scaleFactor: 2, dataURL: double.toDataURL() });
    if ((image.isEmpty() || double.isEmpty()) && !this.missing) {
      this.missing = true;
      this.o.log?.(`The tray's icon ${path.basename(file)} isn't there, or its -2x one (${this.o.iconDir})`);
    }
    return image;
  }

  private setIcon(): void {
    if (this.disposed || !this.tray) return;
    const overall = this.view?.status.overall ?? "none";
    const file = this.iconFile(overall);
    if (file === this.icon) return;
    this.icon = file;
    this.tray.setImage(this.image(overall));
  }

  private setMenu(needsYou: boolean): void {
    const made = String(needsYou);
    if (!this.tray || made === this.menuItems) return;
    this.menuItems = made;
    const run = (call: SessionCall) => () => this.o.run(call);
    const items: MenuItemConstructorOptions[] = [
      { label: "Open Talpy Den", click: () => void this.o.pages.show() },
      ...(needsYou ? [{ label: "Go to the Chat That Needs You", click: run({ call: "nextChat" }) }] : []),
      { label: "New Chat…", click: run({ call: "newChat" }) },
      { label: "Find a Chat…", click: run({ call: "findChat" }) },
      { type: "separator" },
      { label: "Open Settings", click: () => this.o.openSettings() },
      { label: "Quit Talpy Den", click: () => this.o.quit() },
    ];
    this.tray.setContextMenu(Menu.buildFromTemplate(items));
  }
}
