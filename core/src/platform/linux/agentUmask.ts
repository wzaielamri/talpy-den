// The umask a coding agent started on this computer gets (agents/acp/process.ts sets it around that spawn alone), and
// what the Python helpers start for you: Claude Code, a terminal (claudeCode/backend.ts helperEnv tells them). The
// core service's unit has UMask=0077, which an agent mustn't take: the files it writes in your projects would be yours
// alone where your other programs' aren't. So the service's entry (service/main.ts) says as it starts that this process
// is the service (underCoreService): its agents get your systemd user manager's umask (the service's parent's) as it
// is, a 0077 you chose there included, or 022 when that can't be read. Any other core (the app's own, a VS Code
// window's own) runs under your session's umask already: null, the core's own, left alone.

import { readFileSync } from "node:fs";

let agentMask: number | null = null;

// A process's umask, as /proc says it; null when it can't be read
function umaskOf(pid: number): number | null {
  try {
    const m = /^Umask:\s*([0-7]+)$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
    return m ? parseInt(m[1], 8) : null;
  } catch {
    return null;
  }
}

/** This process is Talpy Den's core service (said once, as it starts; on false: a test's undoing it). parent: how the
 * user manager's umask is read (a test's own) */
export function underCoreService(on = true, parent: () => number | null = () => umaskOf(process.ppid)): void {
  agentMask = on ? parent() ?? 0o022 : null;
}

/** The umask an agent here starts under: null, the core's own (not the core service) */
export const agentUmask = (): number | null => agentMask;
