// Whether the desktop has a tray the app's icon can show in: a StatusNotifierItem host (Plasma's panel, GNOME's
// AppIndicator extension, …), whose watcher owns org.kde.StatusNotifierWatcher on the session bus. Electron's tray
// registers with that watcher; with none, Chromium falls back to GTK's old XEmbed icon, which no Wayland desktop and
// no GNOME since 3.26 shows, so the app's tray (app/src/main/tray.ts) makes its icon only while there's a watcher.
// - trayShown: the bus asked now (NameHasOwner), through gdbus. No gdbus, no session bus, no answer within ASK_MS, or
//   one that isn't (true,) or (false,): no tray.
// - TrayWatch: asked once, then followed through the bus's NameOwnerChanged for that name (gdbusMonitor.ts), so a
//   tray that comes after the app started (the app started before the panel) gets the icon then. Chromium registers an
//   icon it made with the next watcher by itself when the one there goes (checked on a private bus: a watcher
//   replaced, the icon registered with the new one), so a tray that goes and comes back needs nothing more.
//   The monitor starts first, then the bus is asked: a change heard before the answer makes the answer old news. No
//   gdbus, or the monitor ended: said once; the state stays as it was. The other names' owners it hears change are
//   told too (onDidChangeOwner: one monitor of the bus for the app; its KWin script follows KWin with it,
//   windowPlaces.ts).

import { runProcess } from "../../agents/claudeCode/backend";
import { type Disposable, Emitter, type Event } from "../../events";
import { followMonitor } from "./gdbusMonitor";
import type { OwnerChange } from "./windowPlaces";

export const WATCHER = "org.kde.StatusNotifierWatcher";
const BUS = ["--session", "--dest", "org.freedesktop.DBus", "--object-path", "/org/freedesktop/DBus"];
const HAS_OWNER = ["call", ...BUS, "--method", "org.freedesktop.DBus.NameHasOwner", WATCHER];
const ANSWER = /^\((true|false),\)$/;
const OWNER_CHANGED = /\bNameOwnerChanged \('([^']*)', '[^']*', '([^']*)'\)/;
const ASK_MS = 5000;

// Whether a tray shows the app's icon now. env: the app's environment (its PATH, its session bus)
export async function trayShown(env: Readonly<NodeJS.ProcessEnv>, gdbus = "gdbus"): Promise<boolean> {
  const r = await runProcess(gdbus, HAS_OWNER, { timeoutMs: ASK_MS, env });
  return r.code === 0 && ANSWER.exec(r.stdout.trim())?.[1] === "true";
}

// The tray's watcher, followed
export interface TrayState {
  readonly shown: boolean;
  readonly onDidChange: Event<boolean>; // (the new state, on each change)
}

export class TrayWatch implements TrayState, Disposable {
  private state = false;
  private told = false; // (a change came: the bus's answer is old news)
  private said = false;
  private disposed = false;
  private readonly changes = new Emitter<boolean>();
  private readonly owners = new Emitter<OwnerChange>();
  private readonly monitor: { stop(): void };
  readonly onDidChange: Event<boolean> = this.changes.event;
  readonly onDidChangeOwner: Event<OwnerChange> = this.owners.event; // (another well-known name's owner changed)

  constructor(private readonly log: (m: string) => void, env: NodeJS.ProcessEnv = process.env, gdbus = "gdbus") {
    this.monitor = followMonitor(gdbus, BUS, {
      line: (text) => {
        const changed = OWNER_CHANGED.exec(text);
        if (!changed || this.disposed) return;
        if (changed[1] !== WATCHER) {
          if (!changed[1].startsWith(":")) this.owners.fire({ name: changed[1], owner: changed[2] }); // (never a connection's own)
          return;
        }
        this.told = true;
        this.set(changed[2] !== "");
      },
      failed: (why) => this.unknown(why),
      ended: () => this.unknown("gdbus monitor ended"),
    }, env);
    void trayShown(env, gdbus).then((shown) => {
      if (!this.told) this.set(shown);
    });
  }

  get shown(): boolean {
    return this.state;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.monitor.stop();
    this.changes.dispose();
    this.owners.dispose();
  }

  private set(shown: boolean): void {
    if (this.disposed || shown === this.state) return;
    this.state = shown;
    this.changes.fire(shown);
  }

  private unknown(why: string): void {
    if (this.said || this.disposed) return;
    this.said = true;
    this.log(`The desktop's tray isn't followed (${why}): one that comes after the app started gets no icon`);
  }
}

// Whether the panel draws a menu item's icon: Plasma's does; GNOME's AppIndicator menu and the others' don't, so a
// chat's colour there is a ● in its label (app/src/main/tray.ts). env: the app's environment (XDG_CURRENT_DESKTOP:
// "KDE", "ubuntu:GNOME")
export function trayMenuIcons(env: Readonly<NodeJS.ProcessEnv>): boolean {
  return (env.XDG_CURRENT_DESKTOP ?? "").toLowerCase().split(":").includes("kde");
}
