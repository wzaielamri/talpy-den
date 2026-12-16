// Whether the screen is locked, watched as the Plasma widget's LockWatch.qml watches it: org.freedesktop.ScreenSaver
// on the session bus (KDE's and GNOME's screen lockers both have it), its GetActive asked once, then its
// ActiveChanged signals followed, through gdbus (no D-Bus library: the core has no dependencies). While it's
// locked the dashboard's pages are told they're hidden, so nothing in them moves; checks and notifications go on
// (dashboardPages.ts).
//
// - The monitor starts first, then GetActive is asked: a change heard before its answer makes the answer old news.
// - No gdbus, no session bus, or nothing owns the name: never locked, and the log says so once. The monitor that
//   ends while watched (the bus went): unlocked from then on, said once too (pages that stayed hidden would be
//   worse than ones that move).
// - Only lifecycle notes are logged (no gdbus, it ended), never what gdbus printed.

import { type ChildProcess, execFile } from "node:child_process";
import { helperEnv } from "../../agents/claudeCode/backend";
import { type Disposable, Emitter, type Event } from "../../events";
import { followMonitor, gdbusMonitorCommand } from "./gdbusMonitor";

export interface LockState {
  readonly locked: boolean;
  readonly onDidChange: Event<boolean>; // (the new state, on each change)
}

const SCREENSAVER = ["--session", "--dest", "org.freedesktop.ScreenSaver", "--object-path", "/ScreenSaver"];
const GET_ACTIVE = ["call", ...SCREENSAVER, "--method", "org.freedesktop.ScreenSaver.GetActive"];
const ACTIVE_CHANGED = /\bActiveChanged \((true|false),\)/;
const ANSWER = /^\((true|false),\)$/;
const ASK_MS = 10000; // (GetActive that doesn't answer in this long: not known)

// The monitor's command line: gdbus monitor of the screen saver, under setpriv --pdeathsig TERM when it can, so it ends
// with the core even when the core is killed (gdbusMonitor.ts)
export function monitorCommand(gdbus: string, searchPath: string): string[] {
  return gdbusMonitorCommand(gdbus, searchPath, ["monitor", ...SCREENSAVER]);
}

export class LockWatch implements LockState, Disposable {
  private state = false;
  private told = false; // (a change came: GetActive's answer is old news)
  private said = false; // (that the lock isn't followed: said once)
  private disposed = false;
  private readonly changes = new Emitter<boolean>();
  private readonly monitor: { stop(): void };
  private readonly asking: ChildProcess;
  readonly onDidChange: Event<boolean> = this.changes.event;

  constructor(private readonly log: (m: string) => void, gdbus = "gdbus") {
    // (under setpriv when it can, gdbus found where PATH says now)
    this.monitor = followMonitor(gdbus, SCREENSAVER, {
      line: (text) => {
        const signal = ACTIVE_CHANGED.exec(text);
        if (!signal) return;
        this.told = true;
        this.set(signal[1] === "true");
      },
      failed: (why) => this.unknown(why),
      ended: () => {
        this.unknown("gdbus monitor ended");
        this.set(false);
      },
    });
    this.asking = execFile(gdbus, GET_ACTIVE, { timeout: ASK_MS, env: helperEnv(process.env) }, (err, stdout) => {
      if (this.disposed) return;
      const answer = ANSWER.exec(String(stdout).trim());
      if (err || !answer) {
        const missing = (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
        return this.unknown(missing ? "no gdbus" : "org.freedesktop.ScreenSaver didn't answer");
      }
      if (!this.told) this.set(answer[1] === "true");
    });
  }

  get locked(): boolean {
    return this.state;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.monitor.stop();
    this.asking.kill("SIGTERM");
    this.changes.dispose();
  }

  private set(locked: boolean): void {
    if (this.disposed || locked === this.state) return;
    this.state = locked;
    this.changes.fire(locked);
  }

  private unknown(why: string): void {
    if (this.said || this.disposed) return;
    this.said = true;
    this.log(`The screen's lock isn't followed (${why}): the pages move as if it weren't locked`);
  }
}
