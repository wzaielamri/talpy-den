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

import { type ChildProcess, execFile, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { type Disposable, Emitter, type Event } from "../../events";

export interface LockState {
  readonly locked: boolean;
  readonly onDidChange: Event<boolean>; // (the new state, on each change)
}

const SCREENSAVER = ["--session", "--dest", "org.freedesktop.ScreenSaver", "--object-path", "/ScreenSaver"];
const GET_ACTIVE = ["call", ...SCREENSAVER, "--method", "org.freedesktop.ScreenSaver.GetActive"];
const ACTIVE_CHANGED = /\bActiveChanged \((true|false),\)/;
const ANSWER = /^\((true|false),\)$/;
const ASK_MS = 10000; // (GetActive that doesn't answer in this long: not known)
const LINE_MAX = 64 * 1024; // (a line of the monitor's longer than this isn't a signal of ours: dropped)

// An executable file named name in one of PATH's folders (absolute ones), or undefined
function onPath(name: string, searchPath: string): string | undefined {
  for (const dir of searchPath.split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      }
    } catch {
      // (not there, or not executable: the next)
    }
  }
  return undefined;
}

// Whether a setpriv takes --pdeathsig (util-linux 2.33 and later): setpriv --pdeathsig TERM true, run once per setpriv
const pdeathsigWorks = new Map<string, boolean>();
function takesPdeathsig(setpriv: string): boolean {
  let works = pdeathsigWorks.get(setpriv);
  if (works === undefined) {
    const r = spawnSync(setpriv, ["--pdeathsig", "TERM", "true"], { stdio: "ignore", timeout: 2000 });
    pdeathsigWorks.set(setpriv, (works = r.status === 0));
  }
  return works;
}

// The monitor's command line: gdbus monitor, under util-linux's setpriv --pdeathsig TERM when both are on PATH and
// that setpriv takes it, so it ends with the core even when the core is killed (systemd leaves it be:
// KillMode=process); else gdbus itself
export function monitorCommand(gdbus: string, searchPath: string): string[] {
  const watched = ["monitor", ...SCREENSAVER];
  const setpriv = onPath("setpriv", searchPath);
  const found = gdbus.includes("/") ? gdbus : onPath(gdbus, searchPath);
  return setpriv && found && takesPdeathsig(setpriv) ? [setpriv, "--pdeathsig", "TERM", found, ...watched] : [gdbus, ...watched];
}

export class LockWatch implements LockState, Disposable {
  private state = false;
  private told = false; // (a change came: GetActive's answer is old news)
  private said = false; // (that the lock isn't followed: said once)
  private disposed = false;
  private readonly changes = new Emitter<boolean>();
  private monitor!: ChildProcess;
  private readonly asking: ChildProcess;
  readonly onDidChange: Event<boolean> = this.changes.event;

  constructor(private readonly log: (m: string) => void, gdbus = "gdbus") {
    // (wrapped: under setpriv, gdbus found where PATH says now, which the bare one falls back to)
    const command = monitorCommand(gdbus, process.env.PATH ?? "");
    this.watch(command, command[0] === gdbus ? undefined : command.slice(3));
    this.asking = execFile(gdbus, GET_ACTIVE, { timeout: ASK_MS }, (err, stdout) => {
      if (this.disposed) return;
      const answer = ANSWER.exec(String(stdout).trim());
      if (err || !answer) {
        const missing = (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
        return this.unknown(missing ? "no gdbus" : "org.freedesktop.ScreenSaver didn't answer");
      }
      if (!this.told) this.set(answer[1] === "true");
    });
  }

  // The monitor, its signals followed. bare: given, it runs under setpriv, and if it ends before it printed anything
  // (setpriv couldn't run it so), gdbus itself (bare, its command) takes its place
  private watch([command, ...args]: string[], bare?: string[]): void {
    const monitor = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    this.monitor = monitor;
    let printed = false;
    let line = "";
    monitor.stdout!.setEncoding("utf8").on("data", (data: string) => {
      printed = true;
      line += data;
      for (let nl = line.indexOf("\n"); nl >= 0; nl = line.indexOf("\n")) {
        const signal = ACTIVE_CHANGED.exec(line.slice(0, nl));
        line = line.slice(nl + 1);
        if (signal) {
          this.told = true;
          this.set(signal[1] === "true");
        }
      }
      if (line.length > LINE_MAX) line = "";
    });
    let replaced = false;
    const instead = (): boolean => {
      if (!bare || printed || replaced || this.disposed) return false;
      replaced = true;
      this.watch(bare);
      return true;
    };
    monitor.on("error", (err: NodeJS.ErrnoException) => {
      if (instead()) return;
      this.unknown(err.code === "ENOENT" ? "no gdbus" : "gdbus didn't start");
    });
    monitor.on("exit", () => {
      if (this.disposed || monitor !== this.monitor || instead()) return;
      this.unknown("gdbus monitor ended");
      this.set(false);
    });
  }

  get locked(): boolean {
    return this.state;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.monitor.kill("SIGTERM");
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
