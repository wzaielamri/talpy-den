// The app's tray icon: its part of VS Code's status bar item (vscode/src/statusBar.ts), as the session's WindowPort
// (core/src/ports.ts: the window outside its pages), and what the shell reads the window's view from (shell.ts
// ViewSource; the command menu's `when`, Task 12). A panel's icon shows no text, so it follows the item as closely as
// it can:
// - the icon: Talpy, held still in the pose for view.status.overall, the glyph VS Code's item shows
//   (build/tray/<overall>-<light|dark>.png, and -2x.png at twice the scale, drawn by build/trayIcons.mjs from
//   vscode/media/talpy-glyphs.woff), in the panel's own text colour, as the Plasma widget's panel icon is: the panel's
//   colours are the core's to read (core/src/platform/linux/panelColors.ts: on KDE the Plasma style's, which can be dark
//   over light apps, release 4; GNOME's top bar dark), the -dark glyph on a dark panel, the -light one on a light one,
//   either one painted in the panel's exact text colour where that's known and isn't Breeze's or Breeze Dark's, which
//   they're drawn in (tinted); where the panel isn't known, by the apps' theme (nativeTheme), as before. Set again only
//   when it changes (as the tooltip and the menu: each is a D-Bus signal to the panel);
// - on it, as on the widget's panel icon (trayBadge.ts): a badge with the count of the chats that need you (red), else of
//   those that finished since you last looked (green), the view's badge (the Activity Bar's in VS Code); and it blinks
//   (every 450 ms, Talpy whole or a fifth) while a chat that began to need you hasn't been seen (view.blink.unseen: the
//   core's, cleared as you look at the dashboard), and three times when one finishes unseen (view.blink.finishes, the
//   core's count of them, grows; not the badge's count, which also changes as a chat goes back to work or a host's
//   check fails), unless the setting trayBlink is off. Its timer runs only while it blinks, with the icon in a tray;
//   each step sets one picture, made once (kept for the panel's colours it was made in), and the last one leaves
//   Talpy whole;
// - the tooltip: VS Code's hover as plain text, a line for each of its paragraphs: "Talpy Den" ("Talpy Den (demo
//   data)"), the item's lines (the chats' summary; each account's usage, by name; a host not reachable), then the
//   account Claude runs on (with two accounts or more). No bold title, no rule and no link (Change the default
//   account…): a tooltip has none;
// - a click (StatusNotifierItem's Activate: KDE's left click) brings the dashboard up, as VS Code's item opens the
//   view; with the dashboard shown and focused, it hides it, as Plasma's widget closes its popup;
// - its menu (Linux shows it on a right click): Open Talpy Den; Go to the Chat That Needs You, only while one does
//   (view.context["talpyDen.needsYou"], as VS Code's view menu shows it); New Chat… and Find a Chat…; then Open
//   Settings and Quit Talpy Den. VS Code's commands' words, each running what its command runs ({call: "nextChat"},
//   "newChat", "findChat"; Open Settings: the app's host's openSettings, which shows the dashboard with its settings).
//   After Go to the Chat That Needs You, the chats that need you, then those at work, ten at most (view.chats; Q14):
//   "name — waiting" or "name — working", a click running {call: "openChat"}; each with its colour as a dot: the
//   icon dot-<color>-<light|dark>.png (and -2x) where the panel draws a menu item's icon (trayMenuIcons: KDE), else a
//   "● " before the name; no colour, no dot. The dots follow the apps' dark or light (nativeTheme), never VS Code's
//   theme: the menu is drawn in the desktop's colour scheme (Plasma's tray menus are the apps' kind of menu, not the
//   panel's), not in the panel's colours.
//   Made again only when its items change (Electron's Linux tray takes a changed menu only through setContextMenu): the
//   chats' ids, names, states and colours, whether one needs you, the apps' theme; never on a timer.
// Plasma's whole right-click menu (Default Account, the games) is release 3b's.
// The icon is made once the desktop has a tray (watcher: a StatusNotifierItem watcher on the session bus), also one
// that comes after the app started, and kept as it goes (Chromium registers it with the next watcher by itself).
// Without one, Electron would fall back to GTK's XEmbed icon, which no Wayland desktop and no GNOME since 3.26 shows.
// Closing the dashboard hides it (AppPages); then the core says whether the desktop has a tray now (closing: core's
// dashboardCloses): with none, the dashboard closes for real (the other windows stay; starting the app again makes it
// again), and the app quits when its last window closes (lastClosing: lastWindowCloses), the session first. With a
// tray, no window left quits nothing: the app stays in the tray.
// On Chromium's headless platform (the smoke tests') no icon is made at all: there's no display and no panel there, and
// GTK can't start there and would end the app. The view is kept all the same.

import * as path from "node:path";
import { app, BrowserWindow, Menu, type MenuItemConstructorOptions, nativeImage, type NativeImage, nativeTheme, Tray } from "electron";
import type { DashboardClose, LastWindowClose } from "../../../core/src/app/trayHost";
import { type Disposable, Emitter } from "../../../core/src/events";
import type { PanelState } from "../../../core/src/platform/linux/panelColors";
import { type TrayState, trayMenuIcons } from "../../../core/src/platform/linux/trayWatch";
import type { StatusBarView, TrayChat, WindowPort, WindowView } from "../../../core/src/ports";
import type { SessionCall } from "../../../core/src/session";
import type { ChatColor, Overall } from "../../../core/src/shared/types";
import type { AppPages } from "./dashboard";
import { badgeFile, badgeFill, BLINK_MS, dimmed, PULSES, rgbOf, trayBadge, withBadge } from "./trayBadge";

export interface AppTrayOptions {
  pages: AppPages; // the dashboard
  run: (call: SessionCall, label: string) => void; // the session's (label: the item's, for a failure to name it)
  quit: () => void; // the app's Quit (quitApp)
  setUpUsageBars: () => void; // Set Up Plan Usage Bars… (core/src/usageBars.ts)
  openSettings: () => void; // the app's Open Settings (its host's)
  watcher: TrayState; // whether the desktop has a tray (core/src/platform/linux/trayWatch.ts TrayWatch)
  closing: () => Promise<DashboardClose>; // what closing the dashboard does now (core/src/app/trayHost.ts dashboardCloses)
  lastClosing: () => Promise<LastWindowClose>; // what no window left does now (trayHost.ts lastWindowCloses)
  iconDir: string; // the icons' folder (dist/tray)
  panel?: PanelState; // the panel's colours (core/src/platform/linux/panelColors.ts PanelWatch); none known: the apps' (nativeTheme)
  env?: Readonly<NodeJS.ProcessEnv>; // the app's environment (XDG_CURRENT_DESKTOP: whether the panel draws menu icons); default: the process's
  log?: (m: string) => void;
}

// The tooltip for the item's view: VS Code's hover (statusBar.ts), a line for each of its paragraphs: "Talpy Den" ("(demo
// data)"), the item's lines, the account Claude runs on
export function trayTip(status: StatusBarView): string {
  return ["Talpy Den" + (status.demo ? " (demo data)" : ""), ...status.lines, ...(status.account ? [status.account.tip] : [])].join("\n");
}

// The colour the glyphs are drawn in for each (build/trayIcons.mjs COLOURS: Breeze's panel text, Breeze Dark's)
const DRAWN: Readonly<Record<"light" | "dark", string>> = { light: "#232629", dark: "#fcfcfc" };

// A glyph's pixels in another colour, its shape (its alpha) as it is: Electron's bitmap (nativeImage's toBitmap, BGRA,
// each colour premultiplied by its alpha, as Chromium keeps it), and rgb the colour
export function tintBitmap(bitmap: Buffer, rgb: readonly [number, number, number]): Buffer {
  const out = Buffer.from(bitmap);
  for (let i = 0; i + 3 < out.length; i += 4) {
    const a = out[i + 3];
    out[i] = Math.round((rgb[2] * a) / 255);
    out[i + 1] = Math.round((rgb[1] * a) / 255);
    out[i + 2] = Math.round((rgb[0] * a) / 255);
  }
  return out;
}

// Quit (the tray's; the command menu's, Task 12): the session ends first (its connection closed), then the app quits
// (its windows closed: the dashboard's too, as AppPages.quitting lets it)
export function quitApp(session: Disposable): void {
  session.dispose();
  app.quit();
}

// A chat's name as a menu label: at most 60 characters, ending with "…"; each "&" doubled (Electron's Linux menus take
// one as a mnemonic marker: "R&D" would show "RD")
export function menuName(name: string): string {
  const chars = [...name.replace(/\s+/g, " ").trim()];
  return (chars.length > 60 ? chars.slice(0, 59).join("").trimEnd() + "…" : chars.join("")).replace(/&/g, "&&");
}

export class AppTray implements WindowPort, Disposable {
  private shown: WindowView | undefined; // (the last view)
  private tray: Tray | undefined; // (once the desktop has a tray; never on the headless platform)
  private icon = ""; // (the icon's file, and its colour where it's painted, as set)
  private tip = ""; // (the tooltip, as set)
  private menuItems = ""; // (what the menu's items were made from)
  private missing = false; // (an icon file not there: said once)
  private pictures = new Map<string, NativeImage>(); // (the icons made with a badge or dimmed, by what they show)
  private picturesLook = ""; // (the panel's look they were made for: made anew for another)
  private pulses = 0; // (the blink's steps left for a chat that finished: the widget's pulses)
  private finishesBefore = 0; // (the turns finished unseen, as last shown: view.blink.finishes)
  private dim = false; // (the blink's step: Talpy at a fifth)
  private blinkTimer: NodeJS.Timeout | undefined;
  private disposed = false;
  private readonly changed = new Emitter<void>();
  private readonly listening: { dispose(): void }[] = [];
  readonly onDidChangeView = this.changed.event;
  private readonly themed = () => {
    this.setIcon();
    this.setMenu();
  };

  private readonly allClosed = () => void this.lastClosed();

  constructor(private readonly o: AppTrayOptions) {
    this.listening.push(o.pages.onDidAskClose(() => void this.closed()));
    app.on("window-all-closed", this.allClosed);
    if (app.commandLine.getSwitchValue("ozone-platform") === "headless") return;
    this.listening.push(o.watcher.onDidChange(() => {
      this.make();
      this.blink();
    }));
    if (o.panel) this.listening.push(o.panel.onDidChange(() => this.setIcon()));
    this.make();
  }

  // The last view shown (the command menu's `when` reads its context, through AppShell.view)
  get view(): WindowView | undefined {
    return this.shown;
  }

  show(view: WindowView): void {
    if (this.disposed) return;
    // (a chat finished unseen: three blinks, from Talpy whole (a step more from a dimmed one, so the third shows); none
    // left unseen, you looked: what's left of them stops)
    const finishes = view.blink?.finishes ?? 0;
    if (finishes > this.finishesBefore) this.pulses = PULSES + (this.dim ? 1 : 0);
    else if (!view.badge.finished && !view.blink?.unseen) this.pulses = 0;
    this.finishesBefore = finishes;
    this.shown = view;
    this.paint();
    this.blink();
    this.changed.fire(undefined);
  }

  setUpUsageBars(): void {
    this.o.setUpUsageBars();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.blinkTimer);
    this.blinkTimer = undefined;
    for (const d of this.listening) d.dispose();
    app.off("window-all-closed", this.allClosed);
    nativeTheme.off("updated", this.themed);
    this.tray?.destroy();
    this.changed.dispose();
  }

  // The icon, made once the desktop has a tray (kept when it goes: Chromium registers it with the next one)
  private make(): void {
    if (this.disposed || this.tray || !this.o.watcher.shown) return;
    this.tray = new Tray(this.image("none"));
    this.icon = this.iconKey("none");
    this.tray.on("click", () => this.clicked());
    nativeTheme.on("updated", this.themed);
    this.paint();
    this.blink();
  }

  // The blink's timer, as the view says: running while the icon blinks (a chat that began to need you not seen yet, or
  // the steps left of one that finished; blinking on, the icon in a tray the desktop shows), else stopped, Talpy whole
  // again and the steps left dropped
  private blink(): void {
    const view = this.shown;
    const on = !this.disposed && !!this.tray && this.o.watcher.shown && !!view?.blink?.on && (view.blink.unseen > 0 || this.pulses > 0);
    if (on) {
      this.blinkTimer ??= setInterval(() => this.beat(), BLINK_MS);
      return;
    }
    this.pulses = 0;
    if (this.blinkTimer) clearInterval(this.blinkTimer);
    this.blinkTimer = undefined;
    if (this.dim) {
      this.dim = false;
      this.setIcon();
    }
  }

  // A step of the blink: Talpy dimmed or whole (one picture set), a step of the pulses gone. Nothing left to blink for
  // (no chat that needs you unseen, no pulse left): whole, and it stops, never dimmed and whole again in one step
  private beat(): void {
    if (this.pulses > 0) this.pulses--;
    this.dim = (this.shown?.blink?.unseen ?? 0) > 0 || this.pulses > 0 ? !this.dim : false;
    this.setIcon();
    this.blink();
  }

  // The icon, its tooltip and its menu, as the last view has them
  private paint(): void {
    if (!this.tray) return;
    this.setIcon();
    const tip = this.shown ? trayTip(this.shown.status) : "Talpy Den";
    if (tip !== this.tip) this.tray.setToolTip((this.tip = tip));
    this.setMenu();
  }

  // The dashboard was closed (it's hidden): closed for real when the desktop has no tray to bring it back from
  private async closed(): Promise<void> {
    if ((await this.o.closing()) === "close" && !this.disposed) this.o.pages.closeWindow();
  }

  // No window of the app's left: it quits when the desktop has no tray to live in (the session first: quit). Unless a
  // window came while the bus was asked (the app started again: its dashboard made again)
  private async lastClosed(): Promise<void> {
    const what = await this.o.lastClosing();
    if (what === "quit" && !this.disposed && !BrowserWindow.getAllWindows().length && !this.o.pages.window) this.o.quit();
  }

  // The dashboard shown and focused: hidden; else brought up (made, restored, shown, focused)
  private clicked(): void {
    const pages = this.o.pages;
    if (pages.visible && pages.focused) pages.hide();
    else void pages.show();
  }

  // How the icon is drawn: the glyph for a dark panel or a light one, and the panel's text colour to paint it in where
  // that's known and isn't the one it's drawn in
  private look(): { theme: "light" | "dark"; tint?: string } {
    const panel = this.o.panel?.colors;
    if (!panel) return { theme: nativeTheme.shouldUseDarkColors ? "dark" : "light" };
    const theme = panel.dark ? "dark" : "light";
    const text = panel.text?.toLowerCase();
    return text && /^#[0-9a-f]{6}$/.test(text) && text !== DRAWN[theme] ? { theme, tint: text } : { theme };
  }

  private iconFile(overall: Overall, theme: "light" | "dark"): string {
    return path.join(this.o.iconDir, `${overall}-${theme}.png`);
  }

  // (what the icon set is: its file, and its colour where it's painted)
  private iconKey(overall: Overall): string {
    const look = this.look();
    return `${this.iconFile(overall, look.theme)}${look.tint ? ` ${look.tint}` : ""}`;
  }

  // The icon, with its 44 px one (<name>-2x.png) as the image at twice the scale (nativeImage would take a
  // <name>@2x.png by itself, a name the public check reads as an email address), each painted in the panel's colour
  // where it's to be (tintBitmap)
  private image(overall: Overall): NativeImage {
    const look = this.look();
    const file = this.iconFile(overall, look.theme);
    const plain = nativeImage.createFromPath(file);
    const double = nativeImage.createFromPath(file.replace(/\.png$/, "-2x.png"));
    const rgb = look.tint ? ([1, 3, 5].map((i) => parseInt(look.tint!.slice(i, i + 2), 16)) as [number, number, number]) : undefined;
    const paint = (from: NativeImage): NativeImage => {
      if (!rgb || from.isEmpty()) return from;
      const { width, height } = from.getSize();
      return nativeImage.createFromBitmap(tintBitmap(from.toBitmap(), rgb), { width, height, scaleFactor: 1 });
    };
    const image = paint(plain);
    if (!plain.isEmpty() && !double.isEmpty()) image.addRepresentation({ scaleFactor: 2, dataURL: paint(double).toDataURL() });
    if ((plain.isEmpty() || double.isEmpty()) && !this.missing) {
      this.missing = true;
      this.o.log?.(`The tray's icon ${path.basename(file)} isn't there, or its -2x one (${this.o.iconDir})`);
    }
    return image;
  }

  private setIcon(): void {
    if (this.disposed || !this.tray) return;
    const overall = this.shown?.status.overall ?? "none";
    const badge = this.shown ? trayBadge(this.shown.badge) : undefined;
    const fill = badge ? badgeFill(badge.urgent, this.o.panel?.colors) : "";
    const key = `${this.iconKey(overall)}${badge ? ` badge-${badge.label} ${fill}` : ""}${this.dim ? " dimmed" : ""}`;
    if (key === this.icon) return;
    this.icon = key;
    this.tray.setImage(badge || this.dim ? this.picture(key, overall, badge && { label: badge.label, fill }, this.dim) : this.image(overall));
  }

  // The icon with its badge, or dimmed (the blink's step), or both: Talpy's pose as image() has it (painted in the
  // panel's colour where it's to be), at a fifth when dimmed, the badge on it (not dimmed: the widget dims its icon, not
  // the badge); at both scales. Made once for what it shows (key), kept while the panel's look stays
  private picture(key: string, overall: Overall, badge: { label: string; fill: string } | undefined, dim: boolean): NativeImage {
    const look = this.look();
    const lookKey = `${look.theme} ${look.tint ?? ""}`;
    if (lookKey !== this.picturesLook) {
      this.pictures.clear();
      this.picturesLook = lookKey;
    }
    const kept = this.pictures.get(key);
    if (kept) return kept;
    const file = this.iconFile(overall, look.theme);
    const tint = look.tint ? rgbOf(look.tint) : undefined;
    const at = (scale: 1 | 2): NativeImage | undefined => {
      const pose = nativeImage.createFromPath(scale === 1 ? file : file.replace(/\.png$/, "-2x.png"));
      if (pose.isEmpty()) return undefined;
      const { width, height } = pose.getSize();
      let bitmap = pose.toBitmap();
      if (tint) bitmap = tintBitmap(bitmap, tint);
      if (dim) bitmap = dimmed(bitmap);
      if (badge) {
        const label = nativeImage.createFromPath(path.join(this.o.iconDir, badgeFile(badge.label, scale === 2)));
        if (!label.isEmpty()) {
          const size = label.getSize();
          bitmap = withBadge(bitmap, width, label.toBitmap(), size.width, size.height, rgbOf(badge.fill), scale);
        } else if (!this.missing) {
          this.missing = true;
          this.o.log?.(`The tray's badge ${badgeFile(badge.label, scale === 2)} isn't there (${this.o.iconDir})`);
        }
      }
      return nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 });
    };
    const [one, two] = [at(1), at(2)];
    if (!one || !two) return this.image(overall); // (an icon file not there: as image() has it, and says)
    one.addRepresentation({ scaleFactor: 2, dataURL: two.toDataURL() });
    this.pictures.set(key, one);
    return one;
  }

  private setMenu(): void {
    if (!this.tray) return;
    const needsYou = this.shown?.context["talpyDen.needsYou"] === true;
    const chats = this.shown?.chats ?? [];
    const made = JSON.stringify([needsYou, chats.map((c) => [c.ref.key, c.ref.sessionId, c.ref.chatId, c.ref.host, c.name, c.state, c.color]), this.dark()]);
    if (made === this.menuItems) return;
    this.menuItems = made;
    this.tray.setContextMenu(Menu.buildFromTemplate(this.menuTemplate(needsYou, chats)));
  }

  // (the menu's: the apps' dark or light, which the desktop draws its menus in)
  private dark(): boolean {
    return nativeTheme.shouldUseDarkColors;
  }

  // A chat's dot as the menu item's icon (its 2x the image at twice the scale, as image() has the icon's)
  private dot(color: ChatColor): NativeImage {
    const file = path.join(this.o.iconDir, `dot-${color}-${this.dark() ? "dark" : "light"}.png`);
    const image = nativeImage.createFromPath(file);
    const double = nativeImage.createFromPath(file.replace(/\.png$/, "-2x.png"));
    if (!image.isEmpty() && !double.isEmpty()) image.addRepresentation({ scaleFactor: 2, dataURL: double.toDataURL() });
    if ((image.isEmpty() || double.isEmpty()) && !this.missing) {
      this.missing = true;
      this.o.log?.(`The tray's icon ${path.basename(file)} isn't there, or its -2x one (${this.o.iconDir})`);
    }
    return image;
  }

  // The menu's items, each doing what VS Code's command of its name does (needsYou: a chat needs you; chats: those the
  // menu lists; the smoke test clicks them here, where no icon is made)
  menuTemplate(needsYou: boolean, chats: readonly TrayChat[] = []): MenuItemConstructorOptions[] {
    const item = (label: string, call: SessionCall): MenuItemConstructorOptions => ({ label, click: () => this.o.run(call, label) });
    const icons = trayMenuIcons(this.o.env ?? process.env);
    // (a failure names it as it reads: its name, not the label's, whose & is doubled)
    const chatItem = (c: TrayChat): MenuItemConstructorOptions => {
      const said = `${menuName(c.name)} — ${c.state}`;
      return { ...item(`${c.name.replace(/\s+/g, " ").trim()} — ${c.state}`, { call: "openChat", chat: c.ref }),
               label: `${c.color && !icons ? "● " : ""}${said}`, ...(c.color && icons ? { icon: this.dot(c.color) } : {}) };
    };
    return [
      { label: "Open Talpy Den", click: () => void this.o.pages.show() },
      ...(needsYou ? [item("Go to the Chat That Needs You", { call: "nextChat" })] : []),
      ...(chats.length ? [{ type: "separator" as const }, ...chats.map(chatItem), { type: "separator" as const }] : []),
      item("New Chat…", { call: "newChat" }),
      item("Find a Chat…", { call: "findChat" }),
      { type: "separator" },
      { label: "Open Settings", click: () => this.o.openSettings() },
      { label: "Quit Talpy Den", click: () => this.o.quit() },
    ];
  }
}

// The app's start (main.ts, once Electron is ready): one that throws is said in the log and in an error box (the log is
// in memory only), and the app exits, so its single-instance lock goes with it and the next start starts
export function startOrExit(start: () => void, o: { log(m: string): void; errorBox(title: string, text: string): void; exit(code: number): void }): void {
  try {
    start();
  } catch (error) {
    const why = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    o.log(`The app couldn't start: ${why}`);
    o.errorBox("Talpy Den couldn't start", why);
    o.exit(1);
  }
}
