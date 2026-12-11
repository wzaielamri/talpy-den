// The app's global shortcut, as the Plasma widget's keyboard shortcut: the setting Shortcut key
// (Notifications; Ctrl+Alt+Shift+C unless set, VS Code's key for Go to the Chat That Needs You; "" none) registered
// with Electron's globalShortcut once the dashboard has first shown and the app's first start is over, its summary
// closed (main.ts: at once for a start that shows it, done already; for one in the tray, the autostart entry's at login,
// once you bring it up: Plasma's question isn't asked at login; and never over setup's questions), and again as the
// setting changes, unregistered as it quits.
// On X11 that grabs the key from the X server (one another app holds: register says false). On Wayland Electron asks
// the desktop's GlobalShortcuts portal, which takes the key only as the one it would like (seen with KDE's own portal,
// 6.8, on a nested KWin): Plasma asks once (Global Shortcuts Requested) and keeps the shortcut under the app's id, as
// "Talpy Den shortcut: Ctrl+Alt+Shift+C" (namedShortcuts) in System Settings → Shortcuts → Talpy Den, where
// its key is changed; at the next starts Electron finds it listed and binds nothing anew, so nothing is asked; another
// key in the setting is a shortcut of its own, asked for anew, the first one kept beside it. GNOME 48 and later ask
// too (Add Keyboard Shortcuts), again at each start till it's added, a Cancel forgotten: so there the setting is none
// unless set (schema.ts specIn: an explicit choice of a key asks, a fresh install never does), and a shortcut GNOME
// keeps already, added at a start of an earlier version, is written to the setting as the first start is over
// (keepGnomeShortcut), so it stays bound and asks nothing. The portal needs the app's identity, an installed desktop
// file of its name (the rpm's), so `npm start` on a computer without the rpm gets no shortcut there; and a key the
// portal doesn't bind says nothing: only a key X11 or Electron refuses is said, once, in the log.
// A press does what the core says (core/src/app/shortcut.ts shortcutAct, by Shortcut goes to chat and Shortcut opens
// Talpy Chat): the session's nextChat through the tray's runner (a failure said as the tray's items' are), or the
// dashboard shown or hidden as a tray click does.

import { runProcess } from "../../../core/src/agents/claudeCode/backend";
import { APP_ID } from "../../../core/src/app/firstStart";
import { specOf } from "../../../core/src/app/schema";
import type { SettingsFile } from "../../../core/src/app/settingsFile";
import type { StateFile } from "../../../core/src/app/stateFile";
import { gnomeKeptKeys, shortcutAct } from "../../../core/src/app/shortcut";
import type { Disposable, Event } from "../../../core/src/events";
import type { SessionCall } from "../../../core/src/session";
import type { Settings } from "../../../core/src/settings";
import { type DashboardToggle, toggleDashboard } from "./tray";

// Electron's globalShortcut, as the app uses it (register: false for a key another app has, on X11; it throws for one
// it can't read)
export interface GlobalShortcutLike { register(key: string, fn: () => void): boolean; unregisterAll(): void }

// On Wayland, Electron names a shortcut it gives the desktop's portal "<the app's name> shortcut: <key>", from the
// name as register is called, and the desktop shows that in its question and its list of shortcuts. The app's name is
// its package's, "talpy-den" (the tray item's id, the keyring's entry and the user agent are made from it), so it's
// the app's own name for that call alone, and the package's again right after. The shortcut's id is the key and a
// kept UUID, not the name: a shortcut the desktop has already isn't asked for again (it keeps the text it was given)
export function namedShortcuts(gs: GlobalShortcutLike, app: { getName(): string; setName(name: string): void }, name: string): GlobalShortcutLike {
  return {
    register(key, fn) {
      const own = app.getName();
      app.setName(name);
      try {
        return gs.register(key, fn);
      } finally {
        app.setName(own);
      }
    },
    unregisterAll: () => gs.unregisterAll(),
  };
}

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

// GNOME with Wayland (main.ts desktop.gnomeWayland; schema.ts specIn): Shortcut key unset is none there, so a fresh
// start asks GNOME nothing. A shortcut GNOME keeps already (kept: its keys, gnomeShortcutKeys), added at a start of an
// earlier version, which bound Ctrl+Alt+Shift+C unasked, stays bound: its key is written to the setting (Ctrl+Alt+Shift+C
// first), the same key Electron binds again under the same id, which GNOME doesn't ask about. Else the log says how to
// turn it on. Once only (GNOME_CHECKED_KEY in the app's state, set once GNOME answered or the setting was set already):
// the field cleared later on the page is unset there (none is the default), and stays so. Run once the first start is
// over, before the first bind; it never throws
export const GNOME_CHECKED_KEY = "app.gnomeShortcutChecked";

export async function keepGnomeShortcut(o: { settings: Pick<SettingsFile, "inspect" | "update">; state: Pick<StateFile, "get" | "update">;
                                              kept: () => Promise<string[]>; log: (level: "info" | "warn", m: string) => void }): Promise<void> {
  if (o.state.get<unknown>(GNOME_CHECKED_KEY, false) === true) return;
  const checked = () => o.state.update(GNOME_CHECKED_KEY, true).catch(() => undefined); // (not kept: checked again next start)
  if (o.settings.inspect("shortcutKey") !== undefined) return checked();
  let keys: string[];
  try {
    keys = await o.kept();
  } catch {
    return; // (GNOME not asked: next start)
  }
  if (!keys.length) {
    o.log("info", "The global shortcut is off: on GNOME with Wayland, enter a key in Settings → Notifications → Shortcut key to turn it on");
    return checked();
  }
  const first = String(specOf("shortcutKey")?.default);
  const key = keys.includes(first) ? first : keys[0];
  try {
    await o.settings.update("shortcutKey", key);
    o.log("info", `The global shortcut ${key}, which GNOME keeps for Talpy Den, is now set in Settings → Notifications → Shortcut key`);
    await checked();
  } catch (error) {
    o.log("warn", `The global shortcut ${key}, which GNOME keeps for Talpy Den, couldn't be set: ${(error as Error).message}`);
  }
}

// The keys of Talpy Den's global shortcuts GNOME keeps (GNOME 48 and later; none before, where gsettings has no such
// schema, or where it fails)
export async function gnomeShortcutKeys(env: Readonly<NodeJS.ProcessEnv>): Promise<string[]> {
  const r = await runProcess("gsettings", ["get", `org.gnome.settings-daemon.global-shortcuts.application:/org/gnome/settings-daemon/global-shortcuts/${APP_ID}/`,
                                           "shortcuts"], { timeoutMs: 5000, env });
  return r.code === 0 ? gnomeKeptKeys(r.stdout) : [];
}
