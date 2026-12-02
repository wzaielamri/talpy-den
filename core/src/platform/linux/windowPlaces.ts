// The app's windows come back where they were, on Plasma's Wayland (release 4; the owner, after the tray hid the
// dashboard and brought it back elsewhere: "isn't it more intuitive to bring it back exactly where it was?").
// - Why KWin: a window the app hides (the dashboard to the tray; show()'s re-map for focus, app/src/main/pageWindow.ts)
//   is gone for KWin, as Chromium ends a window's toplevel as it hides it on Wayland and makes a new one as it shows
//   it, which KWin places as a new window. A window can't place itself on Wayland (Electron's place is always 0,0
//   there), KWin can: as the widget's chat pane is put beside its popup (jump.py's KWIN_PLACE_SCRIPT), a KWin script
//   puts the app's windows back. Not on X11, where Electron places its windows itself and a shown window keeps its
//   place, nor on GNOME (no KWin): placesWanted.
// - The script (PLACES_SCRIPT): when one of the app's windows goes (KWin's windowRemoved, as it hides or closes), it
//   keeps where KWin had it: its frame, its screen (by name), maximized, its tile, on all desktops or all activities,
//   kept above or below; as one comes (windowAdded, before it's drawn), it puts it back there: moved, not resized
//   (the app may have resized it meanwhile: a view switch while the dashboard was hidden), and then kept inside its
//   screen's work area as fitScreen does (app/src/main/windows.ts); maximized, it's maximized on that screen again
//   (Chromium asks for maximized itself as it shows a window it had maximized: restored, it goes to its screen's
//   corner, as KWin never saw it otherwise; a place to restore it to, given to KWin's setMaximize, isn't taken by a
//   window maximized already); tiled, put in its tile again (one on that screen). A screen that's gone, or a place
//   no longer on it: KWin places it as it would. Its desktop and activity are the ones you're on (it shows where you
//   brought it up), unless it was on all of them. No timer and no polling: it works on KWin's own signals. What a
//   nested KWin 6.8 (kwin_wayland --virtual) showed with Electron 45: a hidden window is KWin's windowRemoved (its
//   frame still there), a shown one windowAdded at KWin's own place, and the move there lands before it's drawn.
// - Whose windows: the app's process's (its pid: the Electron main process holds the Wayland connection) whose app id
//   (desktop file name, or resource class) is the app's. The dashboard is the one titled as the dashboard is; a chat
//   window, one whose title ends as a chat window's does. A chat window has no key KWin could see but its title,
//   which changes with the chat's name, and the app can't tell the script which chat a window is: so a chat window is
//   put back only when it comes back at once, the same title (show()'s re-map for focus: the app hides and shows
//   it), CHAT_BACK_MS at most after it went; one closed and opened again later is placed by KWin.
// - KWinPlaces: loaded once as the app starts, through gdbus (the core has no D-Bus library), as jump.py loads its
//   scripts: unloadScript (one of an app that ended without unloading it; its answer also says KWin's scripting is
//   there), loadScript of the script's file, then its run. The file is written once into a private folder and kept
//   while the script is loaded (KWin reads it as it runs it, on a thread of its own), removed as the app quits, when
//   the script is unloaded (a gdbus call that outlives the app's exit). KWin that comes back (org.kde.KWin's owner
//   changed, told by the bus's NameOwnerChanged that the tray's watch follows: owners) gets it loaded again (Electron
//   45 leaves as its compositor goes, "Lost connection to Wayland compositor", as the nested KWin showed: so only a
//   KWin that comes back under an app still running). No gdbus, no session bus, or no KWin scripting: said once, and
//   the windows are placed as new ones.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { helperEnv, runProcess } from "../../agents/claudeCode/backend";
import type { Disposable, Event } from "../../events";
import { isKde } from "./desktop";
import { gvariantString } from "./notifications";
import { privateDir } from "./runtime";

export const PLACES_NAME = "talpy-den-app-places"; // (the script's name in KWin)
export const KWIN = "org.kde.KWin";
export const CHAT_BACK_MS = 2000; // (a chat window that comes back this long at most after it went: put back)
const CALL_MS = 5000;

// The app's windows, as the script knows them: the app's pid and id (its desktop file's name), the dashboard's title
// and the end of a chat window's
export interface PlacesWant { pid: number; id: string; dashboard: string; chat: string }

// The script KWin runs, with the app's windows' description in place of %WANT%
export const PLACES_SCRIPT = `\
// Talpy Den's app: its windows come back where they were (core/src/platform/linux/windowPlaces.ts)
const app = %WANT%;
let dashboard = null, chat = null;
function mine(w) {
    return w.normalWindow && w.pid === app.pid && (w.desktopFileName === app.id || w.resourceClass === app.id);
}
function captionOf(w) {
    return String(typeof w.captionNormal === "string" ? w.captionNormal : w.caption);
}
function isChat(caption) {
    return caption.length > app.chat.length && caption.slice(-app.chat.length) === app.chat;
}
function rect(g) {
    return {x: g.x, y: g.y, width: g.width, height: g.height};
}
function screenNamed(name) {
    const screens = workspace.screens;
    for (let i = 0; i < screens.length; i++)
        if (screens[i].name === name) return screens[i];
    return null;
}
function inside(r, s) {
    return r.x >= s.x && r.y >= s.y && r.x + r.width <= s.x + s.width && r.y + r.height <= s.y + s.height;
}
function gone(w) {
    if (!mine(w)) return;
    const caption = captionOf(w);
    const was = {frame: rect(w.frameGeometry), screen: w.output ? w.output.name : "", maximize: w.maximizeMode || 0,
                 fullScreen: !!w.fullScreen, tile: w.tile || null, onAllDesktops: !!w.onAllDesktops,
                 allActivities: !!w.activities && w.activities.length === 0, keepAbove: !!w.keepAbove,
                 keepBelow: !!w.keepBelow, caption: caption, at: Date.now()};
    if (caption === app.dashboard) dashboard = was;
    else if (isChat(caption)) chat = was;
}
function back(w) {
    if (!mine(w)) return;
    const caption = captionOf(w);
    let was = null;
    if (caption === app.dashboard) was = dashboard;
    else if (isChat(caption)) {
        if (chat && chat.caption === caption && Date.now() - chat.at <= app.chatMs) was = chat;
        chat = null;
    }
    const screen = was && screenNamed(was.screen);
    if (!screen) return;
    const area = workspace.clientArea(KWin.MaximizeArea, screen, workspace.currentDesktop), f = was.frame;
    if (f.x >= area.x + area.width || f.x + f.width <= area.x || f.y >= area.y + area.height || f.y + f.height <= area.y)
        return;
    if (was.onAllDesktops) w.onAllDesktops = true;
    if (was.allActivities) w.activities = [];
    if (was.keepAbove) w.keepAbove = true;
    if (was.keepBelow) w.keepBelow = true;
    if (was.maximize || was.fullScreen) {
        if (w.output !== screen) workspace.sendClientToScreen(w, screen);
        if (was.maximize && w.maximizeMode !== was.maximize)
            w.setMaximize((was.maximize & 1) === 1, (was.maximize & 2) === 2);
        return;
    }
    const now = w.frameGeometry;
    let x = f.x, y = f.y;
    if (now.width !== f.width || now.height !== f.height) {
        x = Math.max(area.x, Math.min(x, area.x + area.width - now.width));
        y = Math.max(area.y, Math.min(y, area.y + area.height - now.height));
    }
    if (x !== now.x || y !== now.y) w.frameGeometry = {x: x, y: y, width: now.width, height: now.height};
    try {
        if (was.tile && inside(rect(was.tile.absoluteGeometry), screen.geometry)) was.tile.manage(w);
    } catch (e) {
        // (a tile that's gone: the window where it was)
    }
}
workspace.windowRemoved.connect(gone);
workspace.windowAdded.connect(back);
`;

// The script for the app's windows (every character past ASCII escaped: the file is read as it is)
export function placesScript(want: PlacesWant): string {
  const json = JSON.stringify({ pid: want.pid, id: want.id, dashboard: want.dashboard, chat: want.chat, chatMs: CHAT_BACK_MS })
    .replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return PLACES_SCRIPT.replace("%WANT%", () => json);
}

// Whether the app's windows need KWin to come back where they were: on Plasma's Wayland only
export function placesWanted(wayland: boolean, env: Readonly<NodeJS.ProcessEnv>): boolean {
  return wayland && isKde(env);
}

// A bus name's owner changed (the bus's NameOwnerChanged): its new owner, "" once it has none
export interface OwnerChange { name: string; owner: string }

export interface PlacesOptions {
  want: PlacesWant;
  env: Readonly<NodeJS.ProcessEnv>; // (the app's: its PATH, its session bus, XDG_RUNTIME_DIR)
  log(m: string): void;
  owners?: Event<OwnerChange>; // (the bus's names' owners, as they change: KWin coming back)
  gdbus?: string;
  dir?: string; // (where the script's folder is made: XDG_RUNTIME_DIR when it's private, else the temporary folder)
}

// The app's windows put back by KWin, on Plasma's Wayland (placesWanted); undefined elsewhere, where nothing's asked
export function startPlaces(wayland: boolean, o: PlacesOptions): KWinPlaces | undefined {
  return placesWanted(wayland, o.env) ? new KWinPlaces(o) : undefined;
}

export class KWinPlaces implements Disposable {
  private folder: string | undefined; // (the script's file's, once written)
  private loading = false;
  private again = false; // (KWin came back while it was loading: loaded once more after)
  private loaded = false; // (loaded and run in the KWin there is)
  private said = false;
  private disposed = false;
  private readonly following: Disposable | undefined;
  readonly done: Promise<void>; // (the first load finished, loaded or not: the tests')

  constructor(private readonly o: PlacesOptions) {
    this.following = o.owners?.((change) => {
      if (change.name !== KWIN || this.disposed) return;
      this.loaded = false; // (gone with the KWin it was loaded in)
      if (change.owner) void this.load();
    });
    this.done = this.load();
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  // Unloaded (a call that outlives the app's exit), its file removed
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.following?.dispose();
    if (this.loaded || this.loading) this.unloadLater();
    this.loaded = false;
    if (this.folder) fs.rmSync(this.folder, { recursive: true, force: true });
    this.folder = undefined;
  }

  // Loaded and run, one load at a time (one asked meanwhile: once more after)
  private async load(): Promise<void> {
    if (this.loading) {
      this.again = true;
      return;
    }
    this.loading = true;
    try {
      do {
        this.again = false;
        await this.loadOnce();
      } while (this.again && !this.disposed);
    } finally {
      this.loading = false;
    }
  }

  private async loadOnce(): Promise<void> {
    if (this.disposed) return;
    const cleared = await this.call("/Scripting", "org.kde.kwin.Scripting.unloadScript", gvariantString(PLACES_NAME));
    if (this.disposed) return;
    if (cleared.code !== 0) return this.cannot(cleared.spawnError ? "no gdbus" : "no KWin scripting on the session bus");
    const file = this.scriptFile();
    if (!file) return this.cannot("its script couldn't be written");
    const loaded = await this.call("/Scripting", "org.kde.kwin.Scripting.loadScript", gvariantString(file), gvariantString(PLACES_NAME));
    const id = /^\((-?\d+),\)$/.exec(loaded.stdout.trim())?.[1];
    if (this.disposed) return;
    if (loaded.code !== 0 || id === undefined || Number(id) < 0) return this.cannot("KWin didn't load its script");
    const ran = await this.call(`/Scripting/Script${id}`, "org.kde.kwin.Script.run");
    if (this.disposed) return;
    if (ran.code !== 0) return this.cannot("KWin didn't run its script");
    this.loaded = true;
  }

  private call(objectPath: string, method: string, ...args: string[]) {
    return runProcess(this.o.gdbus ?? "gdbus", ["call", "--session", "--dest", KWIN, "--object-path", objectPath, "--method", method, ...args],
      { timeoutMs: CALL_MS, env: this.o.env });
  }

  // The script's file, written once (mode 0600, in a folder of its own, 0700)
  private scriptFile(): string | undefined {
    try {
      if (!this.folder) {
        const runtime = this.o.env.XDG_RUNTIME_DIR;
        const base = this.o.dir ?? (runtime && path.isAbsolute(runtime) && privateDir(runtime) ? runtime : os.tmpdir());
        const folder = fs.mkdtempSync(path.join(base, "talpy-den-places-"));
        this.folder = folder;
        fs.writeFileSync(path.join(folder, "places.js"), placesScript(this.o.want), { mode: 0o600 });
      }
      return path.join(this.folder, "places.js");
    } catch {
      return undefined;
    }
  }

  // (the app quits: its exit doesn't wait for KWin's answer)
  private unloadLater(): void {
    try {
      const child = spawn(this.o.gdbus ?? "gdbus", ["call", "--session", "--dest", KWIN, "--object-path", "/Scripting", "--method",
        "org.kde.kwin.Scripting.unloadScript", gvariantString(PLACES_NAME)], { detached: true, stdio: "ignore", env: helperEnv(this.o.env) });
      child.on("error", () => undefined);
      child.unref();
    } catch {
      // (no gdbus: nothing was loaded)
    }
  }

  private cannot(why: string): void {
    if (this.said) return;
    this.said = true;
    this.o.log(`The app's windows aren't put back where they were by KWin (${why}): KWin places them as new ones`);
  }
}
