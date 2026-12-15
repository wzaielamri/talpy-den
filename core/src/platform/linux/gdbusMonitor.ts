// A gdbus monitor of the session bus, each line it prints followed (lock.ts LockWatch: the screen saver's signals;
// trayWatch.ts TrayWatch: the bus's own, for the tray's watcher). Through gdbus: the core has no D-Bus library.
// - It runs under util-linux's setpriv --pdeathsig TERM when both are on PATH and that setpriv takes it, so it ends
//   with its process even when that's killed (the core's systemd unit leaves it be: KillMode=process); else gdbus
//   itself. One under setpriv that ends before it printed anything (setpriv couldn't run it so): gdbus itself in its
//   place.
// - failed: it couldn't start (no gdbus); ended: it ended while followed (the bus went). Neither once it's stopped.
// - A line longer than LINE_MAX isn't a signal anyone here follows: dropped.

import { spawn } from "node:child_process";
import { helperEnv } from "../../agents/claudeCode/backend";
import { underPdeathsig } from "./pdeathsig";

const LINE_MAX = 64 * 1024;

// The monitor's command line for watched (gdbus's arguments: "monitor", …): under setpriv --pdeathsig TERM when it can
// (pdeathsig.ts), else gdbus itself
export function gdbusMonitorCommand(gdbus: string, searchPath: string, watched: string[]): string[] {
  return underPdeathsig([gdbus, ...watched], searchPath);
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
