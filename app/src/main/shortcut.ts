// The app's global shortcut (release 3b), as the Plasma widget's keyboard shortcut: the setting Shortcut key
// (Notifications; Ctrl+Alt+Shift+C unless set, VS Code's key for Go to the Chat That Needs You; "" none) registered
// with Electron's globalShortcut once the dashboard has first shown and the app's first start is over, its summary
// closed (main.ts: at once for a start that shows it, done already; for one in the tray, the autostart entry's at login,
// once you bring it up: Plasma's question isn't asked at login; and never over setup's questions), and again as the
// setting changes, unregistered as it quits.
// On X11 that grabs the key from the X server (one another app holds: register says false). On Wayland Electron asks
// the desktop's GlobalShortcuts portal, which takes the key only as the one it would like (seen with KDE's own portal,
// 6.8, on a nested KWin): Plasma asks once (Global Shortcuts Requested) and keeps the shortcut under the app's id, as
// "talpy-den shortcut: Ctrl+Alt+Shift+C" (Electron's name for it) in System Settings → Shortcuts → Talpy Den, where
// its key is changed; at the next starts Electron finds it listed and binds nothing anew, so nothing is asked; another
// key in the setting is a shortcut of its own, asked for anew, the first one kept beside it. GNOME 48 and later ask
// too, again at each start while it isn't answered (GNOME 51, the fresh-machine check). The portal needs the app's
// identity, an installed desktop file of its name (the rpm's), so `npm start` on
// a computer without the rpm gets no shortcut there; and a key the portal doesn't bind says nothing: only a key X11 or
// Electron refuses is said, once, in the log.
// A press does what the core says (core/src/app/shortcut.ts shortcutAct, by Shortcut goes to chat and Shortcut opens
// Talpy Chat): the session's nextChat through the tray's runner (a failure said as the tray's items' are), or the
// dashboard shown or hidden as a tray click does.

import { shortcutAct } from "../../../core/src/app/shortcut";
import type { Disposable, Event } from "../../../core/src/events";
import type { SessionCall } from "../../../core/src/session";
import type { Settings } from "../../../core/src/settings";
import { type DashboardToggle, toggleDashboard } from "./tray";

// Electron's globalShortcut, as the app uses it (register: false for a key another app has, on X11; it throws for one
// it can't read)
export interface GlobalShortcutLike { register(key: string, fn: () => void): boolean; unregisterAll(): void }

export interface AppShortcutOptions {
  gs: GlobalShortcutLike;
  key: () => string; // the setting's key now ("": none)
  onDidChange: Event<void>; // the setting changed (its key read again: a bind only when it's another)
  press: () => void;
  log: (m: string) => void;
  // (the first bind waits for this, once: the dashboard first shown. On Plasma's Wayland the first bind asks, Global
  // Shortcuts Requested, which a start in the tray would bring up unasked at login; none: at once)
  after?: Event<void>;
}

export class AppShortcut implements Disposable {
  private bound: string | undefined; // (the key registered: "" none; undefined before the first)
  private readonly said = new Set<string>(); // (the keys that couldn't be taken, said once each)
  private readonly listening: Disposable;
  private waiting: Disposable | undefined; // (till the first bind may come: o.after)
  private disposed = false;

  constructor(private readonly o: AppShortcutOptions) {
    this.listening = o.onDidChange(() => this.bind());
    if (!o.after) {
      this.bind();
      return;
    }
    this.waiting = o.after(() => {
      this.waiting?.dispose();
      this.waiting = undefined;
      this.bind();
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listening.dispose();
    this.waiting?.dispose();
    if (this.bound) this.o.gs.unregisterAll();
  }

  // The setting's key registered, the one before unregistered first; the same key again binds nothing anew (on
  // Wayland each bind is a portal's request). Nothing before the first bind may come (o.after)
  private bind(): void {
    if (this.disposed || this.waiting) return;
    const key = this.o.key();
    if (key === this.bound) return;
    if (this.bound) this.o.gs.unregisterAll();
    this.bound = key;
    if (!key) return;
    let taken = false;
    try {
      taken = this.o.gs.register(key, () => this.o.press());
    } catch {
      // (Electron couldn't read it: said as one not taken; the settings file takes none such, acceleratorProblem)
    }
    if (taken || this.said.has(key)) return;
    this.said.add(key);
    this.o.log(`The global shortcut ${key} couldn't be taken: another app has it, or the desktop refused it. Pick another in Settings → Notifications → Shortcut key`);
  }
}

// What a press does, as the settings are now: the session's call through the tray's runner (run: the tray's, label
// the tray's item's, for a failure where no command is that call), or the dashboard as a tray click
export function shortcutPress(o: { settings: Pick<Settings, "shortcutGoesToChat" | "shortcutTalpyChat">; run: (call: SessionCall, label: string) => void;
                                   pages: DashboardToggle }): () => void {
  return () => {
    const act = shortcutAct(o.settings.shortcutGoesToChat(), o.settings.shortcutTalpyChat());
    if ("show" in act) toggleDashboard(o.pages);
    else o.run(act, "Go to the Chat That Needs You");
  };
}
