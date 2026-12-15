// A gdbus monitor of the session bus, each line it prints followed (lock.ts LockWatch: the screen saver's signals;
// trayWatch.ts TrayWatch: the bus's own, for the tray's watcher). Through gdbus: the core has no D-Bus library.
// - It runs under util-linux's setpriv --pdeathsig TERM when both are on PATH and that setpriv takes it, so it ends
//   with its process even when that's killed (the core's systemd unit leaves it be: KillMode=process); else gdbus
//   itself. One under setpriv that ends before it printed anything (setpriv couldn't run it so): gdbus itself in its
//   place.
// - failed: it couldn't start (no gdbus); ended: it ended while followed (the bus went). Neither once it's stopped.
// - A line longer than LINE_MAX isn't a signal anyone here follows: dropped.

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { helperEnv } from "../../agents/claudeCode/backend";

const LINE_MAX = 64 * 1024;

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

// The monitor's command line for watched (gdbus's arguments: "monitor", …): under setpriv --pdeathsig TERM when it can,
// else gdbus itself
export function gdbusMonitorCommand(gdbus: string, searchPath: string, watched: string[]): string[] {
  return underPdeathsig([gdbus, ...watched], searchPath);
}

// argv under setpriv --pdeathsig TERM (its command by the path searchPath finds it at), so it ends with this process
// even when that's killed, when setpriv and the command are on searchPath (or the command is named by a path) and that
// setpriv takes it; else argv itself (the coding agents' processes run so too: agents/acp/process.ts)
export function underPdeathsig(argv: string[], searchPath: string): string[] {
  const [command, ...args] = argv;
  const setpriv = onPath("setpriv", searchPath);
  const found = command.includes("/") ? command : onPath(command, searchPath);
  return setpriv && found && takesPdeathsig(setpriv) ? [setpriv, "--pdeathsig", "TERM", found, ...args] : argv;
}

export interface MonitorFollower {
  line(text: string): void; // each line it prints
  failed(why: string): void; // it couldn't start ("no gdbus", "gdbus didn't start")
  ended(): void; // it ended while followed
}

// gdbus monitor with watched (its arguments after "monitor"'s: "--session", "--dest", …), followed. env: its
// environment and PATH (none: the process's, as it is now), as the helpers get it (helperEnv: no VSCODE_ or ELECTRON_
// variable, as the core runs with ELECTRON_RUN_AS_NODE)
export function followMonitor(gdbus: string, watched: string[], follower: MonitorFollower, base?: Readonly<NodeJS.ProcessEnv>): { stop(): void } {
  const env = helperEnv(base ?? process.env);
  const command = gdbusMonitorCommand(gdbus, env.PATH ?? "", ["monitor", ...watched]);
  let stopped = false;
  let current: ReturnType<typeof spawn>;
  const watch = ([file, ...args]: string[], bare?: string[]): void => {
    const monitor = spawn(file, args, { stdio: ["ignore", "pipe", "ignore"], env });
    current = monitor;
    let printed = false;
    let line = "";
    monitor.stdout!.setEncoding("utf8").on("data", (data: string) => {
      printed = true;
      line += data;
      for (let nl = line.indexOf("\n"); nl >= 0; nl = line.indexOf("\n")) {
        const text = line.slice(0, nl);
        line = line.slice(nl + 1);
        if (!stopped) follower.line(text);
      }
      if (line.length > LINE_MAX) line = "";
    });
    let replaced = false;
    const instead = (): boolean => {
      if (!bare || printed || replaced || stopped) return false;
      replaced = true;
      watch(bare);
      return true;
    };
    monitor.on("error", (err: NodeJS.ErrnoException) => {
      if (instead() || stopped) return;
      follower.failed(err.code === "ENOENT" ? "no gdbus" : "gdbus didn't start");
    });
    monitor.on("exit", () => {
      if (stopped || monitor !== current || instead()) return;
      follower.ended();
    });
  };
  watch(command, command[0] === gdbus ? undefined : command.slice(3));
  return {
    stop(): void {
      stopped = true;
      current.kill("SIGTERM");
    },
  };
}
