// Children that must not outlive this process (the coding agents' processes, agents/acp/process.ts): each one still
// running as this process exits gets SIGKILL then, from a process "exit" listener (kill(2) is synchronous, so it goes
// on a crash's exit too: main.ts crashed, then process.exit). Their own end is SIGTERM first, with SIGKILL a while on
// from a timer, which dies with this process; then nothing else would end one that ignores SIGTERM and its stdin's end:
// the core's unit leaves its children be (KillMode=process), and setpriv's pdeathsig signal is TERM too.
// The service's stop waits for them (allEnded) within its bound, so one that ends on SIGTERM ends as it means to.
// Nothing here is loaded with anything else: the core's stop reads it with no agent ever started.

import type { ChildProcess } from "node:child_process";

const running = new Set<ChildProcess>();
const waiters = new Set<() => void>();
let listening = false;

/** child gets SIGKILL should it still run as this process exits */
export function killAtExit(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  running.add(child);
  child.once("exit", () => {
    running.delete(child);
    if (!running.size) for (const done of [...waiters]) done();
  });
  if (listening) return;
  listening = true;
  process.on("exit", () => {
    for (const c of running) {
      try {
        c.kill("SIGKILL");
      } catch {
        // (gone meanwhile)
      }
    }
  });
}

/** Done once none of them runs any more (at once, with none), or after ms */
export function allEnded(ms: number): Promise<void> {
  if (!running.size) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    waiters.add(done);
  });
}
