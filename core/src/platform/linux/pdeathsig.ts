// A helper process that ends with the core: run under util-linux's setpriv --pdeathsig TERM when setpriv is on PATH
// and takes it, so it gets SIGTERM when the core's process goes, even when that's killed (the core's systemd unit
// leaves its children be: KillMode=process). The gdbus monitors (gdbusMonitor.ts) and the coding agents' processes
// (agents/acp/process.ts) run so.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

// An executable file named name in one of PATH's folders (absolute ones), or undefined
export function onPath(name: string, searchPath: string): string | undefined {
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

// argv under setpriv --pdeathsig TERM (its command by the path searchPath finds it at) when setpriv and the command
// are on searchPath (or the command is named by a path) and that setpriv takes it; else argv itself
export function underPdeathsig(argv: string[], searchPath: string): string[] {
  const [command, ...args] = argv;
  const setpriv = onPath("setpriv", searchPath);
  const found = command.includes("/") ? command : onPath(command, searchPath);
  return setpriv && found && takesPdeathsig(setpriv) ? [setpriv, "--pdeathsig", "TERM", found, ...args] : argv;
}
