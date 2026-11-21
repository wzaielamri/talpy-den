// The real Talpy Den core for the tests that need one (coreClient.test.ts, parity.test.ts), the test environment
// it runs in, and the extension activated as VS Code does it.
//
// - The core is out/test/talpy-den-core.js, of this very build (esbuild.mjs). It runs under
//   ../core/test/support/activate.py, which stands in for systemd's socket activation, on a runtime folder (0700)
//   of the test's own.
// - The test environment is core/test/support/modes.ts's: a made-up home with three made-up chats
//   (tools/bench/fake_chats.py), its own XDG folders, and a claude that fails, first on PATH. Ahead of it on PATH: a
//   gdbus of the test's own (the screen is never locked) and an ssh that fails (a Remote-SSH window's host is never
//   dialled).
// - The owner's core is never reached: each test gives its own XDG_RUNTIME_DIR or TALPY_DEN_CORE=off. A core is
//   killed by its pid only, and so is an activate.py.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { TestContext } from "node:test";
import * as vscode from "vscode";
import { testEnvironment, until } from "../../core/test/support/modes";
import { repoPath } from "../../core/test/support/repo";
import { activate, deactivate } from "../src/extension";

const stub = vscode as unknown as typeof import("./vscode-stub");

export const skip = {
  skip: (process.platform !== "linux" && "the core service is Linux's")
    || (spawnSync("python3", ["-I", "-c", "pass"]).status !== 0 && "no python3"),
};

const CORE = path.join(__dirname, "talpy-den-core.js");
const ACTIVATE = repoPath("core", "test", "support", "activate.py");
export const EXT = vscode.Uri.file(path.resolve("."));
export const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));

// The test environment, and the stubs first on PATH (for this process and the cores alike). gdbus's GetActive
// answers "not locked"; its monitor prints gdbus's first line, then waits for its parent (the core) to end
export const environment = testEnvironment();
const stubs = path.join(environment.root, "client-bin");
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
fs.writeFileSync(path.join(stubs, "ssh"), '#!/bin/sh\necho "a test never dials a host (realCore.ts)" >&2\nexit 255\n', { mode: 0o755 });
process.env.PATH = [stubs, process.env.PATH ?? ""].join(path.delimiter);
delete process.env.TALPY_DEN_CORE; // (each test says what it wants)

// A runtime folder of a test's own, private (0700) as a real one is, unless mode says otherwise
let runtimes = 0;
export function newRuntime(mode = 0o700): string {
  const runtime = path.join(environment.root, `run-${++runtimes}`);
  fs.mkdirSync(runtime);
  fs.chmodSync(runtime, mode);
  return runtime;
}

// ---------------------------------------------------------------- processes

export function alive(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3) !== "Z";
  } catch {
    return false;
  }
}

// When a process started (clock ticks since boot): with its pid, it names that process and no later one
export function startOf(pid: number): string | undefined {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  } catch {
    return undefined;
  }
}

function descendants(pid: number): number[] {
  const children = fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).flatMap((p) => {
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return Number(ppid) === pid && state !== "Z" ? [Number(p)] : [];
    } catch {
      return []; // (gone meanwhile)
    }
  });
  return [...children, ...children.flatMap(descendants)];
}

export interface Core {
  runtime: string;
  out: string[]; // what activate.py said: listening, started <pid>, exited <code>
  journal: string[]; // what the cores wrote (their stderr), a line each
  pid(): number | undefined; // the core running now
  kill(): number; // the core running now killed (SIGKILL, by its pid), its pid
  stop(): Promise<void>; // activate.py stopped, its core with it, and their helpers ended (at the latest when the test ends)
}

// The real core under activate.py, on a runtime folder of its own (listening once this resolves), in this
// process's environment (the test environment) with a short idle grace. Stopped by stop() or when the test is done
// (SIGTERM, which ends its core; SIGKILL 10 s on), and the helpers of its cores waited for (none then writes into
// the test environment once it's removed), by pid
export async function startCore(t: TestContext): Promise<Core> {
  const runtime = newRuntime();
  const socket = path.join(runtime, "talpy-den", "core.sock");
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_RUNTIME_DIR: runtime, TALPY_DEN_CORE_IDLE_GRACE_MS: "300" };
  delete env.NODE_TEST_CONTEXT;
  const proc: ChildProcess = spawn("python3", ["-I", ACTIVATE, socket, "--", process.execPath, CORE], { env, stdio: ["ignore", "pipe", "pipe"] });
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
  const ended = new Promise<void>((done) => proc.on("exit", () => done()));
  const helpers = new Map<number, string | undefined>();
  const note = (pids: number[]) => pids.forEach((pid) => helpers.set(pid, startOf(pid)));
  const running = () => [...helpers].filter(([pid, start]) => start !== undefined && alive(pid) && startOf(pid) === start).map(([pid]) => pid);
  const stop = async () => {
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
  };
  t.after(stop);
  const pid = () => {
    const last = out.filter((l) => l.startsWith("started ") || l.startsWith("exited ")).at(-1);
    return last?.startsWith("started ") ? Number(last.slice("started ".length)) : undefined;
  };
  const kill = () => {
    const core = pid()!;
    note(descendants(core));
    process.kill(core, "SIGKILL");
    return core;
  };
  assert.ok(await until(() => out.includes("listening") || proc.exitCode !== null, 10000), "activate.py listens");
  assert.ok(out.includes("listening"), `activate.py: ${journal.join(" | ")}`);
  return { runtime, out, journal, pid, kill, stop };
}

// ---------------------------------------------------------------- the extension

// The extension activated as VS Code does it, in this process's environment with what's given (XDG_RUNTIME_DIR:
// runtime; TALPY_DEN_CORE: off, else unset), its log's lines into log. What's returned deactivates it and disposes
// its subscriptions, and puts the environment back (at once, or when the test ends)
export function activated(t: TestContext, use: { runtime: string; off?: boolean }, log: string[]): () => void {
  const saved = { runtime: process.env.XDG_RUNTIME_DIR, off: process.env.TALPY_DEN_CORE };
  process.env.XDG_RUNTIME_DIR = use.runtime;
  if (use.off) process.env.TALPY_DEN_CORE = "off";
  else delete process.env.TALPY_DEN_CORE;
  const window = stub.window as unknown as Record<string, unknown>;
  const make = window.createOutputChannel;
  const line = (m: string) => void log.push(m);
  window.createOutputChannel = () => ({ info: line, warn: line, error: line, debug() {}, trace() {}, show() {}, appendLine() {}, dispose() {} });
  const subscriptions: { dispose(): void }[] = [];
  activate({
    subscriptions, extensionPath: path.resolve("."), extensionUri: EXT, globalState: stub.memento({ settingsCarriedOver: true }),
    extension: { packageJSON: manifest, id: "test.talpy-den" },
  } as unknown as vscode.ExtensionContext);
  window.createOutputChannel = make;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    deactivate();
    for (const s of subscriptions) s.dispose();
    process.env.XDG_RUNTIME_DIR = saved.runtime;
    if (saved.off === undefined) delete process.env.TALPY_DEN_CORE;
    else process.env.TALPY_DEN_CORE = saved.off;
  };
  t.after(end);
  return end;
}
