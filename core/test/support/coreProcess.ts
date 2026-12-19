// Talpy Den's core as a process for the tests that need the real one (service.test.ts, coreClient.test.ts):
// out/test/talpy-den-core.js (core/esbuild.mjs bundles it beside the tests) under activate.py, the tests' stand-in
// for systemd's socket activation (an Accept=no socket), on a runtime folder (0700) of the test's own, in the test
// environment (modes.ts testEnvironment: a made-up home with three made-up chats, its own XDG folders, no session
// bus, a claude that fails first on PATH) with a gdbus of the tests' own first on PATH too. So nothing reaches the
// user's systemd, session bus, ~/.claude* or runtime folder. A core, an activate.py and their helpers are ended by
// pid only.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { TestContext } from "node:test";
import { type TestEnvironment, testEnvironment, until } from "./modes";
import { repoPath } from "./repo";

export const skip = {
  skip: (process.platform !== "linux" && "the core service is Linux's")
    || (spawnSync("python3", ["-I", "-c", "pass"]).status !== 0 && "no python3"),
};

export const CORE = path.join(__dirname, "talpy-den-core.js"); // (beside the test's bundle: out/test)
export const ACTIVATE = repoPath("core", "test", "support", "activate.py");

// The test environment, and the stub gdbus first on PATH (for the test's windows and the cores alike), once per test
// file: GetActive answers not locked; its monitor prints gdbus's first line, then waits for its parent (the core) to
// end
let stubbed = false;
export function coreTestEnvironment(): TestEnvironment {
  const environment = testEnvironment();
  if (stubbed) return environment;
  stubbed = true;
  const stubs = path.join(environment.root, "core-bin");
  fs.mkdirSync(stubs, { recursive: true });
  fs.writeFileSync(path.join(stubs, "gdbus"), [
    "#!/bin/sh",
    'case "$1" in',
    '  call) echo "(false,)" ;;',
    "  monitor) echo 'Monitoring signals on object /ScreenSaver owned by org.freedesktop.ScreenSaver'",
    '           exec tail --pid="$PPID" -f /dev/null ;;',
    "  *) exit 1 ;;",
    "esac",
  ].join("\n") + "\n", { mode: 0o755 });
  process.env.PATH = [stubs, process.env.PATH ?? ""].join(path.delimiter);
  return environment;
}

// A runtime folder of a test's own, private (0700) as a real one is, unless mode says otherwise; nothing in it yet
let runtimes = 0;
export function newRuntime(mode = 0o700): string {
  const runtime = path.join(coreTestEnvironment().root, `run-${++runtimes}`);
  fs.mkdirSync(runtime);
  fs.chmodSync(runtime, mode);
  return runtime;
}

// The core's environment: the test environment, its runtime folder (undefined: none), TALPY_PROBE=service (a
// window's has its own, so a test's probe tells them apart) and what's given; not the test runner's own variables
export function coreEnv(runtime: string | undefined, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, TALPY_PROBE: "service", ...more };
  delete env.NODE_TEST_CONTEXT;
  if (runtime === undefined) delete env.XDG_RUNTIME_DIR;
  else env.XDG_RUNTIME_DIR = runtime;
  return env;
}

// What a process is: running, or gone (a zombie counts as gone)
export function alive(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

// A process's children that run: their pids and command lines
export function childrenOf(pid: number): { pid: number; cmd: string }[] {
  return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).flatMap((p) => {
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (Number(ppid) !== pid || state === "Z") return [];
      return [{ pid: Number(p), cmd: fs.readFileSync(`/proc/${p}/cmdline`, "utf8").split("\0").join(" ") }];
    } catch {
      return []; // (gone meanwhile)
    }
  });
}

// A process's descendants, its children's too
export function descendants(pid: number): number[] {
  const children = childrenOf(pid).map((c) => c.pid);
  return [...children, ...children.flatMap(descendants)];
}

// When a process started (in clock ticks since boot): with its pid, it names that process and no later one
export function startOf(pid: number): string | undefined {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}

export interface CoreProcess {
  socket: string;
  folder: string; // (the socket's)
  out: string[]; // what activate.py said: listening, started <pid>, exited <code>
  journal: string[]; // what the cores wrote (their stderr), a line each
  core(): number | undefined; // the core running now
  kill(signal: NodeJS.Signals): number; // the core running now killed (its pid)
  ended: Promise<number | null>; // activate.py's exit code
}

// activate.py on <runtime>/talpy-den/core.sock (or socket), starting the bundled core in env (coreEnv(runtime)
// unless given); listening once this resolves. Stopped when the test is done (SIGTERM, which ends its core; SIGKILL
// if it's still there 10 s on), and the helpers of its cores waited for, so none writes into the test environment
// once it's removed: those of a core the test killed, and those of the one stopped at the end (command: what it
// starts instead of the core)
export async function startCore(t: TestContext, options: { runtime?: string; socket?: string; mode?: string; env?: NodeJS.ProcessEnv; command?: string[] } = {}): Promise<CoreProcess> {
  const runtime = options.runtime ?? newRuntime();
  const socket = options.socket ?? path.join(runtime, "talpy-den", "core.sock");
  const folder = path.dirname(socket);
  // (--parent: it ends with this process, should that exit or be killed before the test is done)
  const proc: ChildProcess = spawn("python3", ["-I", ACTIVATE, socket, ...(options.mode ? ["--mode", options.mode] : []), "--parent", String(process.pid), "--",
    ...(options.command ?? [process.execPath, CORE])], { env: options.env ?? coreEnv(runtime), stdio: ["ignore", "pipe", "pipe"] });
  const out: string[] = [];
  const journal: string[] = [];
  const lines = (into: string[]) => {
    let rest = "";
    return (chunk: Buffer) => {
      rest += chunk.toString("utf8");
      const all = rest.split("\n");
      rest = all.pop()!;
      into.push(...all);
    };
  };
  proc.stdout!.on("data", lines(out));
  proc.stderr!.on("data", lines(journal));
  const ended = new Promise<number | null>((done) => proc.on("exit", (code) => done(code)));
  const helpers = new Map<number, string | undefined>(); // (pid: its start, so a pid used again isn't taken for it)
  const note = (pids: number[]) => pids.forEach((pid) => helpers.set(pid, startOf(pid)));
  const running = () => [...helpers].filter(([pid, start]) => start !== undefined && alive(pid) && startOf(pid) === start).map(([pid]) => pid);
  t.after(async () => {
    note(descendants(proc.pid!));
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGTERM");
      const timer = setTimeout(() => proc.kill("SIGKILL"), 10000);
      await ended;
      clearTimeout(timer);
    }
    await until(() => !running().length, 15000);
    for (const pid of running()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // (gone)
      }
    }
  });
  const core = () => {
    const last = out.filter((l) => l.startsWith("started ") || l.startsWith("exited ")).at(-1);
    return last?.startsWith("started ") ? Number(last.slice("started ".length)) : undefined;
  };
  const kill = (signal: NodeJS.Signals) => {
    const pid = core()!;
    note(descendants(pid));
    process.kill(pid, signal);
    return pid;
  };
  assert.ok(await until(() => out.includes("listening") || proc.exitCode !== null, 10000), "activate.py listens");
  assert.ok(out.includes("listening"), `activate.py: ${journal.join(" | ")}`);
  return { socket, folder, out, journal, core, kill, ended };
}
