// A helper process that ends with the core: run under util-linux's setpriv --pdeathsig TERM when setpriv is on PATH
// and takes it, so it gets SIGTERM when the core's process goes, even when that's killed (the core's systemd unit
// leaves its children be: KillMode=process). The gdbus monitors (gdbusMonitor.ts) and the coding agents' processes
// (agents/acp/process.ts) run so.

import { spawnSync } from "node:child_process";
import { FALLBACK_PATH, onPath } from "./searchPath";

// Whether a setpriv takes --pdeathsig (util-linux 2.33 and later): setpriv --pdeathsig TERM true (true by its path, on
// searchPath or else the C library's default one: never one setpriv would find in the working folder), run once per
// setpriv
const pdeathsigWorks = new Map<string, boolean>();
function takesPdeathsig(setpriv: string, searchPath: string): boolean {
  let works = pdeathsigWorks.get(setpriv);
  if (works === undefined) {
    const yes = onPath("true", searchPath) ?? onPath("true", FALLBACK_PATH);
    works = !!yes && spawnSync(setpriv, ["--pdeathsig", "TERM", yes], { stdio: "ignore", timeout: 2000 }).status === 0;
    pdeathsigWorks.set(setpriv, works);
  }
  return works;
}

// argv under setpriv --pdeathsig TERM (its command by the path searchPath finds it at) when setpriv and the command
// are on searchPath (or the command is named by a path) and that setpriv takes it; else argv itself
export function underPdeathsig(argv: string[], searchPath: string): string[] {
  const [command, ...args] = argv;
  const setpriv = onPath("setpriv", searchPath);
  const found = command.includes("/") ? command : onPath(command, searchPath);
  return setpriv && found && takesPdeathsig(setpriv, searchPath) ? [setpriv, "--pdeathsig", "TERM", found, ...args] : argv;
}
