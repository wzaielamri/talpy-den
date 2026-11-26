// The real Talpy Den core for the tests that need one (coreClient.test.ts, parity.test.ts), the test environment
// it runs in, and the extension activated as VS Code does it.
//
// - The core is out/test/talpy-den-core.js, of this very build (esbuild.mjs). It runs under
//   ../core/test/support/activate.py, which stands in for systemd's socket activation, on a runtime folder (0700)
//   of the test's own: core/test/support/coreProcess.ts's startCore, newRuntime and process helpers, as core's own
//   tests run it.
// - The test environment is core/test/support/modes.ts's: a made-up home with three made-up chats
//   (tools/bench/fake_chats.py), its own XDG folders, and a claude that fails, first on PATH. Ahead of it on PATH: a
//   gdbus of the test's own (the screen is never locked) and an ssh that fails (a Remote-SSH window's host is never
//   dialled).
// - The owner's core is never reached: each test gives its own XDG_RUNTIME_DIR or TALPY_DEN_CORE=off. A core is
//   killed by its pid only, and so is an activate.py.

import * as fs from "node:fs";
import * as path from "node:path";
import type { TestContext } from "node:test";
import * as vscode from "vscode";
import { ACTIVATE, alive, childrenOf, descendants, newRuntime, skip, startCore as startCoreProcess, startOf } from "../../core/test/support/coreProcess";
import { testEnvironment, until } from "../../core/test/support/modes";
import { activate, deactivate } from "../src/extension";

// (the core's process helpers are core/test/support/coreProcess.ts's, as core's own tests use them: the final review's
// deferred item, these files had their own copies)
export { alive, newRuntime, skip, startOf };

const stub = vscode as unknown as typeof import("./vscode-stub");

export const EXT = vscode.Uri.file(path.resolve("."));
export const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));

// The test environment, and the stubs first on PATH (for this process and the cores alike). gdbus's GetActive
// answers "not locked"; its monitor prints gdbus's first line, then waits for its parent (the core) to end. (core's
// coreTestEnvironment puts the same gdbus first as a runtime folder is made; the ssh is this file's)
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

// ---------------------------------------------------------------- the core

export interface Core {
  runtime: string;
  out: string[]; // what activate.py said: listening, started <pid>, exited <code>
  journal: string[]; // what the cores wrote (their stderr), a line each
  pid(): number | undefined; // the core running now
  kill(): number; // the core running now killed (SIGKILL, by its pid), its pid
  stop(): Promise<void>; // activate.py stopped, its core with it, and their helpers ended (at the latest when the test ends)
}

// The real core under activate.py (core's startCore), on a runtime folder of its own (listening once this resolves),
// in this process's environment (the test environment) with a short idle grace. Stopped when the test is done (core's
// startCore does it), or before by stop(): SIGTERM to its activate.py (by pid: the child of this process that runs it
// on this socket), which ends its core; SIGKILL 10 s on; the helpers of its cores waited for, by pid
export async function startCore(t: TestContext): Promise<Core> {
  const runtime = newRuntime();
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_RUNTIME_DIR: runtime, TALPY_DEN_CORE_IDLE_GRACE_MS: "300" };
  delete env.NODE_TEST_CONTEXT;
  const core = await startCoreProcess(t, { runtime, env });
  const activator = childrenOf(process.pid).find((c) => c.cmd.includes(ACTIVATE) && c.cmd.includes(core.socket))?.pid;
  const stop = async () => {
    if (activator === undefined || !alive(activator)) return;
    const helpers = new Map(descendants(activator).map((pid) => [pid, startOf(pid)] as const));
    process.kill(activator, "SIGTERM");
    const timer = setTimeout(() => alive(activator) && process.kill(activator, "SIGKILL"), 10000);
    await core.ended;
    clearTimeout(timer);
    const running = () => [...helpers].filter(([pid, start]) => start !== undefined && alive(pid) && startOf(pid) === start).map(([pid]) => pid);
    await until(() => !running().length, 15000);
    for (const pid of running()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // (gone)
      }
    }
  };
  return { runtime, out: core.out, journal: core.journal, pid: core.core, kill: () => core.kill("SIGKILL"), stop };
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
