// Children that must not outlive this process (the coding agents' processes, agents/acp/process.ts): each one still
// running as this process exits gets SIGKILL then, from a process "exit" listener (kill(2) is synchronous, so it goes
// on a crash's exit too: main.ts crashed, then process.exit). Their own end is SIGTERM first, with SIGKILL a while on
// from a timer, which dies with this process; then nothing else would end one that ignores SIGTERM and its stdin's end:
// the core's unit leaves its children be (KillMode=process), and setpriv's pdeathsig signal is TERM too.
// A child that leads a process group of its own (an agent here: a package runner's npx, or OpenCode, runs the agent
// as its own child) gets it for the whole group, kept till its caller says the group ended.
// The service's stop waits for them (allEnded) within its bound, so one that ends on SIGTERM ends as it means to.
// Nothing here is loaded with anything else: the core's stop reads it with no agent ever started.

import type { ChildProcess } from "node:child_process";

// (each one to end as this process exits: a child, or the process group it leads)
interface Kept { kill(): void }
const running = new Set<Kept>();
const waiters = new Set<() => void>();
let listening = false;

/** A child kept for this process's exit, till release (its process group: once it's ended) */
export interface AtExit { release(): void }

/** child gets SIGKILL should it still run as this process exits. group: the child leads a process group of its own
 * (spawned detached), and all of it gets SIGKILL then, till release (the caller's, once the group ended: what the
 * child started in it may run on after the child itself exited); else the child alone, till it exits */
export function killAtExit(child: ChildProcess, group = false): AtExit {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return { release: () => undefined };
  const pid = child.pid;
  const kept: Kept = {
    kill: () => {
      try {
        if (group) process.kill(-pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // (gone meanwhile)
      }
    },
  };
  running.add(kept);
  const release = () => {
    if (running.delete(kept) && !running.size) for (const done of [...waiters]) done();
  };
  if (!group) child.once("exit", release);
  if (!listening) {
    listening = true;
    process.on("exit", () => {
      for (const k of running) k.kill();
    });
  }
  return { release };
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
