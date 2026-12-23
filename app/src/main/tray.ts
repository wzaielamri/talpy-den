// The app's tray icon: its part of VS Code's status bar item (vscode/src/statusBar.ts), as the session's WindowPort
// (core/src/ports.ts: the window outside its pages), and what the shell reads the window's view from (shell.ts
// ViewSource; the command menu's `when`). A panel's icon shows no text, so it follows the item as closely as
// it can:
// - the icon: Talpy in the pose for view.status.overall, the glyph VS Code's item shows (build/tray/<pose>-<light|dark>.png,
//   and -2x.png at twice the scale, drawn by build/trayIcons.mjs from vscode/media/talpy-glyphs.woff; at work, the
//   Plasma widget's own glyph), the -dark glyph on a dark panel, the -light one on a light one. Its colour, by the
//   setting trayIcon (Appearance): Plain, the panel's own text colour, as the icons beside it: the panel's
//   colours are the core's to read (core/src/platform/linux/panelColors.ts: on KDE the Plasma style's, which can be dark
//   over light apps; GNOME's top bar dark), the glyph painted in the panel's exact text colour where that's
//   known and isn't Breeze's or Breeze Dark's, which they're drawn in (tinted); where the panel isn't known, by the apps'
//   theme (nativeTheme), as before. Colored (the default), the state's colour, as the widget's panel icon
//   (main.qml stateColor): at work
//   the style's focus colour (blue), a chat that needs you its neutral one (orange), your turn its positive one (green),
//   none running its inactive text (grey); a colour the panel doesn't give, Breeze's (stateColor). Set again only when it
//   changes (as the tooltip and the menu: each is a D-Bus signal to the panel);
// - while a chat works (the overall state working), Talpy glances around as the widget's does, slowly: its three poses
//   (ahead, left, right: GLANCE, the widget's working glyph held still at three moments of its loop), one every 1.5 s
//   (GLANCE_MS), each step one picture set. Its timer runs only while it glances: the icon in a tray the desktop shows,
//   the state working, the screen not locked (the app's LockWatch: nobody sees it then), and not while the icon blinks
//   (the blink's rhythm wins, on the pose it's at, and the glance goes on after it); stopped, Talpy keeps the pose he's
//   at, and the next state's pose takes over. With Talpy still (the view's context talpyDen.talpyLevel "still") he
//   never glances: the state's look, ahead at work;
// - on it, as on the widget's panel icon (trayBadge.ts): a badge with the count of the chats that need you (red), else of
//   those that finished since you last looked (green), the view's badge (the Activity Bar's in VS Code); and it blinks
//   (every 450 ms, Talpy whole or a fifth) while a chat that began to need you hasn't been seen (view.blink.unseen: the
//   core's, cleared as you look at the dashboard), and three times when one finishes unseen (view.blink.finishes, the
//   core's count of them, grows; not the badge's count, which also changes as a chat goes back to work or a host's
//   check fails), unless the setting trayBlink is off. Its timer runs only while it blinks, with the icon in a tray;
//   each step sets one picture, and the last one leaves Talpy whole;
// - every picture (a pose in a colour, with its badge, dimmed) is made once, at both scales, and kept while the panel's
//   colours, the apps' theme and the setting stay (made anew after a change of one of them): a step of the glance or
//   the blink only sets a picture it has;
// - the tooltip: VS Code's hover as plain text, a line for each of its paragraphs: "Talpy Den" ("Talpy Den (demo
//   data)"), the item's lines (the chats' summary; each account's usage, by name; a host not reachable), then the
//   account Claude runs on (with two accounts or more). No bold title, no rule and no link (Change the default
//   account…): a tooltip has none;
// - a click (StatusNotifierItem's Activate: KDE's left click) brings the dashboard up, as VS Code's item opens the
//   view; with the dashboard shown and focused, it hides it, as Plasma's widget closes its popup; it and each menu item's
//   click note the activation token the tray's host gives with it (pageWindow.ts activationGiven: on GNOME, a window
//   it brings up comes up where it is); a click that brings up none (the click that hides the dashboard; Refresh, Show
//   Hidden … Again, a level, the usage page, Quit) hands it to the app's focused window (pageWindow.ts
//   focusedTakesToken: GNOME's loading cursor ends), and so does a Default Claude Account item, whose question comes up in
//   the focused page, or brings the dashboard up, which then takes it;
// - its menu (Linux shows it on a right click), the Plasma widget's right-click menu's items: Open Talpy
//   Den; Go to the Chat That Needs You, only while one does (view.context["talpyDen.needsYou"], as VS Code's view menu
//   shows it); the chats (below); New Chat… and Find a Chat…; then Refresh, and Show Hidden Chats/Plans/Memories/
//   Projects Again (n), each only while some are hidden (view.menu.hidden); then More, a submenu (the
//   widget lists these flat): Games, a submenu of its own as in the dashboard's … menu, with Play Peekaboo with
//   Talpy, Run with Talpy and Dig with Talpy (view.menu.games: with the pets shown and Talpy playful), Talpy's level as
//   radio items, Playful, Quiet and Still, the one now checked,
//   under a heading of its own (view.menu.level: with the pets shown), and Open Usage Page on claude.ai, always (so More
//   is never empty); then Default Claude Account, the accounts as radio items, the default one
//   checked (view.menu.accounts: when more than one can be the default), under a heading that's an item of its own
//   (Electron's Linux menus send no separator's label); then Open Settings and Quit Talpy Den. VS Code's commands'
//   words, each running what its command runs ({call: "nextChat"}, "newChat", "findChat", "refresh", "showHidden",
//   "play", which shows the dashboard first; a level {call: "setTalpyLevel"}, the usage page {call:
//   "openUsagePage"}, an account {call: "makeDefault"}, which asks first as the app's Default Claude Account… does;
//   Open Settings: the app's host's openSettings, which shows the dashboard with its settings). Electron marks a check
//   or radio item as it's clicked, so the menu is made again from the view after one: it shows what the core says,
//   never a switch that was refused or cancelled.
//   After Go to the Chat That Needs You, the chats that need you, then those at work, ten at most (view.chats):
//   "name — waiting" or "name — working", a click running {call: "openChat"}; each with its colour as a dot: the
//   icon dot-<color>-<light|dark>.png (and -2x) where the panel draws a menu item's icon (trayMenuIcons: KDE), else a
//   "● " before the name; no colour, no dot. The dots follow the apps' dark or light (nativeTheme), never VS Code's
//   theme: the menu is drawn in the desktop's colour scheme (Plasma's tray menus are the apps' kind of menu, not the
//   panel's), not in the panel's colours.
//   Made again only when its items change (Electron's Linux tray takes a changed menu only through setContextMenu): the
//   chats' ids, names, states and colours, whether one needs you, view.menu, the apps' theme; never on a timer.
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
import type { LockState } from "../../../core/src/platform/linux/lock";
import type { PanelColors, PanelState } from "../../../core/src/platform/linux/panelColors";
import { type TrayState, trayMenuIcons } from "../../../core/src/platform/linux/trayWatch";
import type { StatusBarView, TrayChat, TrayMenuView, WindowPort, WindowView } from "../../../core/src/ports";
import type { SessionCall } from "../../../core/src/session";
import { HIDDEN_NOUNS } from "../../../core/src/shared/model";
import { type ChatColor, type GameName, type Overall, TALPY_LEVELS, type TalpyLevel } from "../../../core/src/shared/types";
import type { AppPages } from "./dashboard";
import { activationGiven, focusedTakesToken } from "./pageWindow";
import { badgeFile, badgeFill, BLINK_MS, dimmed, PULSES, rgbOf, trayBadge, withBadge } from "./trayBadge";

export interface AppTrayOptions {
  pages: AppPages; // the dashboard
  run: (call: SessionCall, label: string) => void; // the session's (label: the item's, for a failure to name it)
  quit: () => void; // the app's Quit (quitApp; asking first while agents' chats work: trayHost.ts quitWithAgents)
  // the app quitting as its last window closes (none: quit): asks nothing where the agents' chats keep running in the
  // core service, as Quit's Keep Running leaves them; asks as Quit does where they'd end with the app (its own core)
  lastQuit?: () => void;
  setUpUsageBars: () => void; // Set Up Claude's Plan Usage Bars… (core/src/usageBars.ts)
  openSettings: () => void; // the app's Open Settings (its host's)
  watcher: TrayState; // whether the desktop has a tray (core/src/platform/linux/trayWatch.ts TrayWatch)
  closing: () => Promise<DashboardClose>; // what closing the dashboard does now (core/src/app/trayHost.ts dashboardCloses)
  lastClosing: () => Promise<LastWindowClose>; // what no window left does now (trayHost.ts lastWindowCloses)
  iconDir: string; // the icons' folder (dist/tray)
  panel?: PanelState; // the panel's colours (core/src/platform/linux/panelColors.ts PanelWatch); none known: the apps' (nativeTheme)
  style?: () => TrayIconStyle; // the setting trayIcon, as it is now (restyle(): it changed); none: plain (main.ts always gives it)
  lock?: LockState; // whether the screen is locked (the app's LockWatch): Talpy doesn't glance then; none: never
  env?: Readonly<NodeJS.ProcessEnv>; // the app's environment (XDG_CURRENT_DESKTOP: whether the panel draws menu icons); default: the process's
  log?: (m: string) => void;
}

// The tooltip for the item's view: VS Code's hover (statusBar.ts), a line for each of its paragraphs: "Talpy Den" ("(demo
// data)"), the item's lines, the account Claude runs on
export function trayTip(status: StatusBarView): string {
  return ["Talpy Den" + (status.demo ? " (demo data)" : ""), ...status.lines, ...(status.account ? [status.account.tip] : [])].join("\n");
}

const PICTURES_MAX = 64; // (pictures kept: a look's poses, badges and dimmed ones are far fewer)

// The menu's items with no view yet: none hidden, no pets known, no account to pick
const NO_MENU: TrayMenuView = { hidden: [], games: [], level: null, accounts: [] };

// The games' items, by VS Code's commands' titles (talpyDen.playPeekaboo, runWithTalpy, digWithTalpy)
const GAME_TITLES: Readonly<Record<GameName, string>> = { peekaboo: "Play Peekaboo with Talpy", run: "Run with Talpy", dig: "Dig with Talpy" };
// (VS Code's commands' words for Talpy's levels)
const LEVEL_TITLES: Readonly<Record<TalpyLevel, string>> = { playful: "Playful", quiet: "Quiet", still: "Still" };

// The colour the glyphs are drawn in for each (build/trayIcons.mjs COLOURS: Breeze's panel text, Breeze Dark's)
const DRAWN: Readonly<Record<"light" | "dark", string>> = { light: "#232629", dark: "#fcfcfc" };

// The setting trayIcon: Colored (the default), the state's; Plain, the panel's text colour
export type TrayIconStyle = "plain" | "colored";
export function trayIconOf(value: unknown): TrayIconStyle {
  return value === "plain" ? "plain" : "colored";
}

// Talpy still (talpyDen.talpyLevel, as the view's context says it): no glance
const still = (view: WindowView | undefined): boolean => view?.context["talpyDen.talpyLevel"] === "still";

// The glance while a chat works: its poses, in turn (build/trayIcons.mjs GLANCE: ahead, left, right), one each GLANCE_MS
export const GLANCE = ["working", "working-glance-1", "working-glance-2"] as const;
export const GLANCE_MS = 1500;

// Breeze's state colours, where the panel's aren't known (Breeze's and Breeze Dark's [Colors:Window]: DecorationFocus,
// ForegroundNeutral, ForegroundPositive; ForegroundInactive, which differs)
export const BREEZE_STATE = { focus: "#3daee9", neutral: "#f67400", positive: "#27ae60", disabled: { light: "#707d8a", dark: "#a1a9b1" } } as const;

// The Colored icon's colour for a state, as the widget's stateColor: at work the focus colour (blue), a chat that needs
// you the neutral one (orange), your turn the positive one (green), none running the inactive text (grey); the panel's
// where it gives them (#rrggbb), else Breeze's (dark: the panel's a dark one)
export function stateColor(overall: Overall, panel: PanelColors | undefined, dark: boolean): string {
  const given = (c: string | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : undefined);
  switch (overall) {
    case "working": return given(panel?.focus) ?? BREEZE_STATE.focus;
    case "waiting": return given(panel?.neutral) ?? BREEZE_STATE.neutral;
    case "idle": return given(panel?.positive) ?? BREEZE_STATE.positive;
    default: return given(panel?.disabled) ?? BREEZE_STATE.disabled[dark ? "dark" : "light"];
  }
}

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

// The global shortcut's press with Shortcut goes to chat off (shortcut.ts), as the widget's popup opens and closes, and
// a tray click (AppTray.make, its token handed over first): the dashboard shown and focused, hidden; else brought up
// (made, restored, shown, focused)
export type DashboardToggle = Pick<AppPages, "visible" | "focused" | "hide" | "show">;
export function toggleDashboard(pages: DashboardToggle): void {
  if (pages.visible && pages.focused) pages.hide();
  else void pages.show();
}

// A menu's items, each click first noting the activation token the tray's host gives with it (pageWindow.ts
// activationGiven: a window brought up by it comes up where it is, on GNOME), its submenus' too
export function clicksGiveActivation(items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return items.map((item) => {
    const click = item.click;
    return {
      ...item,
      ...(click ? { click: (...args: Parameters<typeof click>) => { activationGiven(); click(...args); } } : {}),
      ...(Array.isArray(item.submenu) ? { submenu: clicksGiveActivation(item.submenu) } : {}),
    };
  });
}

// Quit (the tray's; the command menu's): the session ends first (its connection closed), then the app quits
// (its windows closed: the dashboard's too, as AppPages.quitting lets it)
export function quitApp(session: Disposable): void {
  // (on GNOME, a tray click's token taken first: pageWindow.ts)
  focusedTakesToken(() => {
    session.dispose();
    app.quit();
  });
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
  private pictures = new Map<string, NativeImage>(); // (every picture made, by what it shows: made anew for another look)
  private glanceStep = 0; // (the glance's pose now: GLANCE's)
  private glanceTimer: NodeJS.Timeout | undefined;
  private style: TrayIconStyle; // (the setting trayIcon, read as the tray's made and as it changes: restyle)
  private pulses = 0; // (the blink's steps left for a chat that finished: the widget's pulses)
  private finishesBefore = 0; // (the turns finished unseen, as last shown: view.blink.finishes)
  private dim = false; // (the blink's step: Talpy at a fifth)
  private blinkTimer: NodeJS.Timeout | undefined;
  private remake: NodeJS.Immediate | undefined; // (the menu made again after a check or radio item's click)
  private disposed = false;
  private readonly changed = new Emitter<void>();
  private readonly listening: { dispose(): void }[] = [];
  readonly onDidChangeView = this.changed.event;
  private readonly themed = () => {
    this.pictures.clear();
    this.setIcon();
    this.setMenu();
  };

  private readonly allClosed = () => void this.lastClosed();

  constructor(private readonly o: AppTrayOptions) {
    this.style = o.style?.() ?? "plain";
    this.listening.push(o.pages.onDidAskClose(() => void this.closed()));
    app.on("window-all-closed", this.allClosed);
    if (app.commandLine.getSwitchValue("ozone-platform") === "headless") return;
    this.listening.push(o.watcher.onDidChange(() => {
      this.make();
      this.blink();
    }));
    if (o.panel) this.listening.push(o.panel.onDidChange(() => this.restyle()));
    if (o.lock) this.listening.push(o.lock.onDidChange(() => this.glance()));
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
    if (view.status.overall !== "working" || still(view)) this.glanceStep = 0; // (the next glance starts ahead; still: ahead)
    this.shown = view;
    this.paint();
    this.blink();
    this.changed.fire(undefined);
  }

  // The icon's look changed (the setting trayIcon, the panel's colours): its pictures made anew as they're shown
  restyle(): void {
    if (this.disposed) return;
    this.style = this.o.style?.() ?? "plain";
    this.pictures.clear();
    this.setIcon();
  }

  setUpUsageBars(): void {
    this.o.setUpUsageBars();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearInterval(this.blinkTimer);
    this.blinkTimer = undefined;
    clearInterval(this.glanceTimer);
    this.glanceTimer = undefined;
    if (this.remake) clearImmediate(this.remake);
    this.remake = undefined;
    this.pictures.clear();
    for (const d of this.listening) d.dispose();
    app.off("window-all-closed", this.allClosed);
    nativeTheme.off("updated", this.themed);
    this.tray?.destroy();
    this.changed.dispose();
  }

  // The icon, made once the desktop has a tray (kept when it goes: Chromium registers it with the next one)
  private make(): void {
    if (this.disposed || this.tray || !this.o.watcher.shown) return;
    this.tray = new Tray(this.picture(this.noneKey(), "none", this.look("none"), undefined, false));
    this.icon = this.noneKey();
    // (hiding the dashboard brings up no window: the click's token to it first, as the menu's items that bring up none
    // hand theirs, see above)
    this.tray.on("click", () => {
      activationGiven();
      const pages = this.o.pages;
      if (pages.visible && pages.focused) focusedTakesToken(() => pages.hide());
      else void pages.show();
    });
    nativeTheme.on("updated", this.themed);
    this.paint();
    this.blink();
  }

  // (the picture of Talpy asleep, as the icon starts)
  private noneKey(): string {
    const look = this.look("none");
    return `none-${look.theme}${look.tint ? ` ${look.tint}` : ""}`;
  }

  // The blink's timer, as the view says: running while the icon blinks (a chat that began to need you not seen yet, or
  // the steps left of one that finished; blinking on, the icon in a tray the desktop shows), else stopped, Talpy whole
  // again and the steps left dropped
  private blink(): void {
    const view = this.shown;
    const on = !this.disposed && !!this.tray && this.o.watcher.shown && !!view?.blink?.on && (view.blink.unseen > 0 || this.pulses > 0);
    if (on) {
      this.blinkTimer ??= setInterval(() => this.beat(), BLINK_MS);
      this.glance();
      return;
    }
    this.pulses = 0;
    if (this.blinkTimer) clearInterval(this.blinkTimer);
    this.blinkTimer = undefined;
    if (this.dim) {
      this.dim = false;
      this.setIcon();
    }
    this.glance();
  }

  // The glance's timer, as it should be now: running while Talpy glances (a chat at work, the icon in a tray the desktop
  // shows, the screen not locked, no blink: its rhythm wins), else stopped, the pose kept
  private glance(): void {
    const on = !this.disposed && !!this.tray && this.o.watcher.shown && this.shown?.status.overall === "working" && !still(this.shown)
      && !this.o.lock?.locked && !this.blinkTimer;
    if (!on) {
      clearInterval(this.glanceTimer);
      this.glanceTimer = undefined;
      return;
    }
    this.glanceTimer ??= setInterval(() => {
      this.glanceStep = (this.glanceStep + 1) % GLANCE.length;
      this.setIcon();
    }, GLANCE_MS);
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

  // No window of the app's left: it quits when the desktop has no tray to live in (the session first: lastQuit). Unless
  // a window came while the bus was asked (the app started again: its dashboard made again)
  private async lastClosed(): Promise<void> {
    const what = await this.o.lastClosing();
    if (what === "quit" && !this.disposed && !BrowserWindow.getAllWindows().length && !this.o.pages.window) (this.o.lastQuit ?? this.o.quit)();
  }

  // How the icon is drawn for a state: the glyph for a dark panel or a light one, and the colour to paint it in, if any:
  // Colored, the state's; Plain, the panel's text colour where that's known and isn't the one it's drawn in
  private look(overall: Overall): { theme: "light" | "dark"; tint?: string } {
    const panel = this.o.panel?.colors;
    const theme = panel ? (panel.dark ? "dark" : "light") : nativeTheme.shouldUseDarkColors ? "dark" : "light";
    if (this.style === "colored") return { theme, tint: stateColor(overall, panel, theme === "dark") };
    const text = panel?.text?.toLowerCase();
    return text && /^#[0-9a-f]{6}$/.test(text) && text !== DRAWN[theme] ? { theme, tint: text } : { theme };
  }

  // The icon as it is now: the state's pose (at work, the glance's), its look, its badge, dimmed or whole. Set only when
  // it changed, from the pictures made once
  private setIcon(): void {
    if (this.disposed || !this.tray) return;
    const overall = this.shown?.status.overall ?? "none";
    const pose = overall === "working" ? GLANCE[this.glanceStep] : overall;
    const look = this.look(overall);
    const badge = this.shown ? trayBadge(this.shown.badge) : undefined;
    const fill = badge ? badgeFill(badge.urgent, this.o.panel?.colors) : "";
    const key = `${pose}-${look.theme}${look.tint ? ` ${look.tint}` : ""}${badge ? ` badge-${badge.label} ${fill}` : ""}${this.dim ? " dimmed" : ""}`;
    if (key === this.icon) return;
    this.icon = key;
    this.tray.setImage(this.picture(key, pose, look, badge && { label: badge.label, fill }, this.dim));
  }

  // A picture: the pose's glyph (<pose>-<theme>.png; its 44 px one, <pose>-<theme>-2x.png, as the image at twice the scale:
  // nativeImage would take a <name>@2x.png by itself, a name the public check reads as an email address), painted in the
  // look's colour where it has one (tintBitmap), at a fifth when dimmed, the badge on it (not dimmed: the widget dims its
  // icon, not the badge). Made once for what it shows (key), kept till the look changes. One with nothing on it is the
  // file's own image
  private picture(key: string, pose: string, look: { theme: "light" | "dark"; tint?: string }, badge: { label: string; fill: string } | undefined,
                  dim: boolean): NativeImage {
    const kept = this.pictures.get(key);
    if (kept) return kept;
    const file = path.join(this.o.iconDir, `${pose}-${look.theme}.png`);
    const tint = look.tint ? rgbOf(look.tint) : undefined;
    const at = (scale: 1 | 2): NativeImage | undefined => {
      const from = nativeImage.createFromPath(scale === 1 ? file : file.replace(/\.png$/, "-2x.png"));
      if (from.isEmpty()) return undefined;
      if (!tint && !dim && !badge) return from;
      const { width, height } = from.getSize();
      let bitmap = from.toBitmap();
      if (tint) bitmap = tintBitmap(bitmap, tint);
      if (dim) bitmap = dimmed(bitmap);
      if (badge) {
        const label = nativeImage.createFromPath(path.join(this.o.iconDir, badgeFile(badge.label, scale === 2)));
        if (!label.isEmpty()) {
          const size = label.getSize();
          bitmap = withBadge(bitmap, width, label.toBitmap(), size.width, size.height, rgbOf(badge.fill), scale);
        } else this.say(`The tray's badge ${badgeFile(badge.label, scale === 2)} isn't there (${this.o.iconDir})`);
      }
      return nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 });
    };
    const [one, two] = [at(1), at(2)];
    if (!one || !two) this.say(`The tray's icon ${path.basename(file)} isn't there, or its -2x one (${this.o.iconDir})`);
    const image = one ?? nativeImage.createFromPath(file);
    if (one && two) image.addRepresentation({ scaleFactor: 2, dataURL: two.toDataURL() });
    // (a look's pictures are few: the poses, the badge's labels, dimmed or not; a bound all the same)
    if (this.pictures.size >= PICTURES_MAX) this.pictures.clear();
    this.pictures.set(key, image);
    return image;
  }

  // (a file not there: said once)
  private say(m: string): void {
    if (this.missing) return;
    this.missing = true;
    this.o.log?.(m);
  }

  private setMenu(): void {
    if (!this.tray) return;
    const view = this.shown;
    const made = JSON.stringify([view?.context["talpyDen.needsYou"] === true,
                                 (view?.chats ?? []).map((c) => [c.ref.key, c.ref.sessionId, c.ref.chatId, c.ref.host, c.name, c.state, c.color]),
                                 view?.menu ?? NO_MENU, this.dark()]);
    if (made === this.menuItems) return;
    this.menuItems = made;
    this.tray.setContextMenu(Menu.buildFromTemplate(clicksGiveActivation(this.menuTemplate(view))));
  }

  // The menu made again from the view, once the click that marked a check or radio item is done (not from inside it:
  // the panel's menu is still handing it over)
  private remade(): void {
    this.remake ??= setImmediate(() => {
      this.remake = undefined;
      if (this.disposed) return;
      this.menuItems = "";
      this.setMenu();
    });
  }

  // (the menu's: the apps' dark or light, which the desktop draws its menus in)
  private dark(): boolean {
    return nativeTheme.shouldUseDarkColors;
  }

  // A chat's dot as the menu item's icon (its 2x the image at twice the scale, as picture() has the icon's)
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

  // The menu's items for a view (by default the last one shown), each doing what VS Code's command of its name does (the
  // smoke test clicks them here, where no icon is made)
  menuTemplate(view: WindowView | undefined = this.shown): MenuItemConstructorOptions[] {
    const needsYou = view?.context["talpyDen.needsYou"] === true;
    const chats = view?.chats ?? [];
    const menu = view?.menu ?? NO_MENU;
    const item = (label: string, call: SessionCall): MenuItemConstructorOptions => ({ label, click: () => this.o.run(call, label) });
    // (an item that brings up no window: its click's token to the focused one, see above)
    const quiet = (label: string, call: SessionCall): MenuItemConstructorOptions => ({ label, click: () => {
      this.o.run(call, label);
      focusedTakesToken();
    } });
    // (a check or radio item, none bringing up a window: its call, then the menu made again from the view; said: its
    // name as it reads, for a failure)
    const marked = (said: string, call: SessionCall): MenuItemConstructorOptions["click"] => () => {
      this.o.run(call, said);
      this.remade();
      focusedTakesToken();
    };
    const separator = { type: "separator" as const };
    const icons = trayMenuIcons(this.o.env ?? process.env);
    // (a failure names it as it reads: its name, not the label's, whose & is doubled)
    const chatItem = (c: TrayChat): MenuItemConstructorOptions => {
      const said = `${menuName(c.name)} — ${c.state}`;
      return { ...item(`${c.name.replace(/\s+/g, " ").trim()} — ${c.state}`, { call: "openChat", chat: c.ref }),
               label: `${c.color && !icons ? "● " : ""}${said}`, ...(c.color && icons ? { icon: this.dot(c.color) } : {}) };
    };
    // More: the games (a Games submenu, as the … menu's) and Talpy's level (with the pets shown), then the usage page
    // (while a machine shown has Claude, as the … menu has it); left out with nothing in it
    const level = menu.level;
    const pets: MenuItemConstructorOptions[] = [
      ...(menu.games.length ? [{ label: "Games", submenu: menu.games.map((game) => item(GAME_TITLES[game], { call: "play", game })) }] : []),
      ...(level === null ? [] : [
        ...(menu.games.length ? [separator] : []), { label: "Talpy", enabled: false },
        ...TALPY_LEVELS.map((l) => ({ label: LEVEL_TITLES[l], type: "radio" as const, checked: l === level,
                                      click: marked(LEVEL_TITLES[l], { call: "setTalpyLevel", level: l }) }))]),
    ];
    const usage = view?.context["talpyDen.noClaude"] === true ? [] : [quiet("Open Usage Page on claude.ai", { call: "openUsagePage" })];
    const more = [...pets, ...(pets.length && usage.length ? [separator] : []), ...usage];
    // Default Claude Account: a heading, then each account (its & doubled, as a chat's name), the default one checked
    const accounts: MenuItemConstructorOptions[] = menu.accounts.length
      ? [separator, { label: "Default Claude Account", enabled: false },
         ...menu.accounts.map((a) => ({ label: menuName(a.title), type: "radio" as const, checked: a.isDefault,
                                        click: marked(a.title, { call: "makeDefault", profile: a.profile }) }))]
      : [];
    return [
      { label: "Open Talpy Den", click: () => void this.o.pages.show() },
      ...(needsYou ? [item("Go to the Chat That Needs You", { call: "nextChat" })] : []),
      ...(chats.length ? [separator, ...chats.map(chatItem), separator] : []),
      item("New Chat…", { call: "newChat" }),
      item("Find a Chat…", { call: "findChat" }),
      separator,
      quiet("Refresh", { call: "refresh" }),
      // (on one computer it brings up no window; on several, a pick list in the focused page, or the dashboard brought
      // up for it, which takes the click's token: focusedTakesToken leaves it to that show)
      ...menu.hidden.map((h) => quiet(`Show Hidden ${HIDDEN_NOUNS[h.kind][2]} Again (${h.count})`, { call: "showHidden", kind: h.kind })),
      ...(more.length ? [separator, { label: "More", submenu: more }] : []),
      ...accounts,
      separator,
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
