// The status check's long-running Python worker (package/contents/code/worker.py): one Python that runs
// talpy_den.py's main() for each check, asked over its stdin and stdout, instead of a Python started for each
// check every 2 s (most of what a check cost). PythonWorker is one such process; WorkerPool keeps one per
// (python, code folder), started at its first check, and the checks' order, and falls back to a Python per
// check when its workers keep stopping.
//
// The wire is JSON lines: {"ready": true, "pid": N} first, then for each request {"id", "argv", "env"} the
// answer {"id", "code", "stdout", "stderr"}. The worker's stderr (what a program it starts writes there, a
// traceback) is read and dropped: never logged, since a line of it could carry a chat's words. The log gets
// only that a worker started, restarted or fell back.

import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Disposable } from "../../events";
import { helperEnv, KILL_GRACE_MS, runProcess, type RunResult } from "./backend";

// argv: talpy_den.py's options; env: the window's environment, the check runs in; timeoutMs: how long it may take;
// notBefore: a check asked for a reason (a chat changed, an action, Refresh) takes no answer, kept or in flight,
// of an identical check that started before then (ms since 1970; 0 or none, a paced check: any)
export interface WorkerRun { argv: string[]; env: NodeJS.ProcessEnv; timeoutMs: number; notBefore?: number }

const STOPPED = "the Python worker stopped";
const NOT_STARTED = "the Python worker didn't start";
const MAX_REQUESTS = 1800; // checks a worker answers before it's replaced (an hour of checks every 2 s)
const CRASHES = 3; // a pair's workers stopping this many times within CRASH_WINDOW_MS...
const CRASH_WINDOW_MS = 60000;
const FALLBACK_MS = 10 * 60000; // ...have its checks start a Python each for this long
const PIPE_GRACE_MS = 1000; // its answer, read after it exited
const SHARE_MS = 1000; // an identical check just answered (another window's, the same request and environment): its answer, this long
const RETIRE_IDLE_MS = 60000; // a code folder's worker of another python, unused this long: it ends

const stopped = (): RunResult => ({ code: null, stdout: "", stderr: STOPPED });

// One `python -I <codeDir>/worker.py`, started at once, in env (its first check's: the window's, so poll.py's cache
// is where that window's own Python would keep it; helperEnv: without VS Code's own variables); each check runs in
// its own env. One check at a time (the pool queues them): a check asked of a busy or ended worker gets "stopped".
export class PythonWorker implements Disposable {
  private readonly child: ChildProcess;
  private current?: { id: number; resolve: (r: RunResult) => void; timer?: NodeJS.Timeout };
  private lastId = 0;
  private line = "";
  private ending = false; // asked to end (timed out, replaced, disposed)
  private exited = false;
  private outClosed = false;
  private spawnError?: NodeJS.ErrnoException;
  private killer?: NodeJS.Timeout;
  private drained?: NodeJS.Timeout;
  compiled = false; // (its ready line: it compiled talpy_den.py as it started, worker.py's COMPILED)

  constructor(python: string, codeDir: string, private readonly log: (m: string) => void, env: Readonly<NodeJS.ProcessEnv> = process.env) {
    this.child = spawn(python, ["-I", path.join(codeDir, "worker.py")], { env: helperEnv(env), stdio: ["pipe", "pipe", "pipe"] });
    this.child.stdout!.setEncoding("utf8").on("data", (d: string) => this.read(d));
    this.child.stdout!.on("close", () => ((this.outClosed = true), this.gone()));
    this.child.stderr!.resume(); // (drained, never read)
    this.child.stdin!.on("error", () => undefined); // (it may have exited)
    this.child.on("error", (err: NodeJS.ErrnoException) => {
      // (couldn't start: the check gets the spawn error, as runProcess gives it)
      this.spawnError = err;
      this.exited = this.outClosed = true;
      this.gone();
    });
    this.child.on("exit", () => {
      this.exited = true;
      // (a process it left behind holds no wire, but in case: what came within a moment is all)
      this.drained = setTimeout(() => this.child.stdout!.destroy(), PIPE_GRACE_MS);
      this.gone();
    });
  }

  // Running and taking checks: not exited, not asked to end
  get alive(): boolean {
    return !this.exited && !this.ending;
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  run(r: WorkerRun): Promise<RunResult> {
    if (this.spawnError) return Promise.resolve({ code: null, stdout: "", stderr: "", spawnError: this.spawnError });
    if (!this.alive || this.current) return Promise.resolve(stopped());
    return new Promise((resolve) => {
      const id = ++this.lastId;
      // Too slow: the worker ends (SIGTERM, then SIGKILL), and the pool's next check goes to a new one
      const timer = r.timeoutMs
        ? setTimeout(() => {
            if (this.current?.id !== id) return;
            this.settle({ code: null, stdout: "", stderr: "", timedOut: true });
            this.end();
          }, r.timeoutMs)
        : undefined;
      this.current = { id, resolve, timer };
      this.child.stdin!.write(JSON.stringify({ id, argv: r.argv, env: helperEnv(r.env) }) + "\n");
    });
  }

  // Its check in flight, if any, stopped; the process ended
  dispose(): void {
    this.settle(stopped());
    this.end();
  }

  // Input closed (an idle worker exits on that), SIGTERM (a busy one), SIGKILL if it's still there after
  // KILL_GRACE_MS
  private end(): void {
    if (this.ending || this.exited) return;
    this.ending = true;
    this.child.stdin!.end();
    this.child.kill("SIGTERM");
    this.killer = setTimeout(() => this.child.kill("SIGKILL"), KILL_GRACE_MS);
  }

  private read(data: string): void {
    this.line += data;
    for (let nl = this.line.indexOf("\n"); nl >= 0; nl = this.line.indexOf("\n")) {
      const text = this.line.slice(0, nl);
      this.line = this.line.slice(nl + 1);
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(text);
      } catch {
        continue; // (only worker.py writes here: not a line of it)
      }
      if (m?.ready === true) {
        this.compiled = m.compiled === true;
        this.log(`The Python worker started (pid ${this.child.pid})`);
      }
      else if (this.current && m?.id === this.current.id)
        this.settle({
          code: typeof m.code === "number" ? m.code : null,
          stdout: typeof m.stdout === "string" ? m.stdout : "",
          stderr: typeof m.stderr === "string" ? m.stderr : "",
          timedOut: false,
        });
    }
  }

  private settle(result: RunResult): void {
    const current = this.current;
    if (!current) return;
    this.current = undefined;
    if (current.timer) clearTimeout(current.timer);
    current.resolve(result);
  }

  // Exited (or never started): once its answers are read, a check still waiting has stopped with it
  private gone(): void {
    if (!this.exited) return;
    if (this.killer) clearTimeout(this.killer);
    if (!this.outClosed) return;
    if (this.drained) clearTimeout(this.drained);
    if (this.spawnError) this.settle({ code: null, stdout: "", stderr: "", spawnError: this.spawnError });
    else this.settle(stopped());
  }
}

// A check on its way: its answer, and when it started (undefined: still waiting its turn, so it starts later)
interface Flight { answer: Promise<RunResult>; startedAt?: number }

interface Job { run: WorkerRun; resolve: (r: RunResult) => void; flight: Flight }

// python as the run's PATH finds it (a name: its first executable file there; a path, absolute or not, as it is;
// none found: the name, whose spawn then fails as runProcess's would), so a worker is the window's python, keyed
// by where it is, never the core's own PATH's
// Each check asks: what was found is kept per (name, PATH) for PYTHON_ON_FRESH_MS, so a check every 2 s doesn't
// look through PATH each time
const PYTHON_ON_FRESH_MS = 60000;
const pythonsFound = new Map<string, { python: string; at: number }>();
export function pythonOn(python: string, env: Readonly<NodeJS.ProcessEnv>): string {
  if (!python || python.includes("/")) return python;
  const key = JSON.stringify([python, env.PATH ?? ""]);
  const now = Date.now();
  const known = pythonsFound.get(key);
  if (known && now - known.at < PYTHON_ON_FRESH_MS) return known.python;
  for (const [k, v] of pythonsFound) if (now - v.at >= PYTHON_ON_FRESH_MS) pythonsFound.delete(k);
  const found = findOnPath(python, env.PATH ?? "");
  pythonsFound.set(key, { python: found, at: now });
  return found;
}

function findOnPath(python: string, searchPath: string): string {
  for (const dir of searchPath.split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue; // (a relative entry: relative to what? never the core's own folder)
    const file = path.join(dir, python);
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      }
    } catch {
      // (not there, or not executable: the next)
    }
  }
  return python;
}

// A (python, code folder)'s worker and its checks
interface Pair {
  python: string; // (where the first check's PATH found it: pythonOn)
  codeDir: string;
  env: NodeJS.ProcessEnv; // its workers start in this: its first check's
  worker?: PythonWorker;
  served: number; // checks its worker was given
  queue: Job[];
  busy: boolean;
  stops: number[]; // when its workers stopped on their own or timed out (the last minute's)
  fallbackUntil: number; // till then, a Python per check
  why?: string; // why its next worker is a restart
  retired: boolean; // its code folder's checks run with another python, and it went unused: its worker ends once idle
  usedAt: number; // its last check's time
  recycled: boolean; // a worker of its that compiled talpy_den was replaced (once)
}

// One worker per (python, code folder), started at its first check; checks in the order they came, one at a
// time. Identical checks (the same request in the same environment: several windows check the same thing) share
// one answer while it's in flight, and for shareMs (1 s) once it came, when it's a check's own answer; a check asked
// for a reason (notBefore) only one of a check that started since. A check that
// times out ends its worker; one that stops mid-check fails that check ("the Python worker stopped"); either way
// the next check starts a new one. Three such stops within a minute: that pair's checks each start a Python of
// their own (poll.py, as before the worker) for 10 minutes. After maxRequests checks a worker is replaced, and a
// worker that compiled talpy_den.py as it started is replaced once, after its first answer (it's much bigger).
// A code folder checked with another python (talpyDen.pythonPath changed, or two windows with different ones):
// the other python's worker ends once it has gone unused for retireIdleMs (60 s) and has nothing left to do.
export class WorkerPool implements Disposable {
  private readonly pairs = new Map<string, Pair>();
  private readonly inFlight = new Map<string, Flight>();
  private readonly answered = new Map<string, { result: RunResult; until: number; startedAt: number }>(); // (shared for shareMs)
  private readonly maxRequests: number;
  private readonly shareMs: number;
  private readonly retireIdleMs: number;
  private readonly log: (m: string) => void;
  private disposed = false;

  constructor(options: { maxRequests?: number; shareMs?: number; retireIdleMs?: number; log?: (m: string) => void } = {}) {
    this.maxRequests = options.maxRequests ?? MAX_REQUESTS;
    this.shareMs = options.shareMs ?? SHARE_MS;
    this.retireIdleMs = options.retireIdleMs ?? RETIRE_IDLE_MS;
    this.log = options.log ?? (() => undefined);
  }

  run(name: string, codeDir: string, r: WorkerRun): Promise<RunResult> {
    if (this.disposed) return Promise.resolve(stopped());
    const run: WorkerRun = { argv: [...r.argv], env: helperEnv(r.env), timeoutMs: r.timeoutMs };
    const notBefore = r.notBefore ?? 0;
    const python = pythonOn(name, run.env);
    const key = JSON.stringify([python, codeDir, run.argv, run.env]);
    // (one in flight that hasn't started yet starts after the reason: its answer is fresh enough)
    const shared = this.inFlight.get(key);
    if (shared && (shared.startedAt === undefined || shared.startedAt >= notBefore)) return shared.answer;
    const now = Date.now();
    const kept = this.answered.get(key);
    if (kept && now < kept.until && kept.startedAt >= notBefore) return Promise.resolve(kept.result);
    const pairKey = JSON.stringify([python, codeDir]);
    let pair = this.pairs.get(pairKey);
    if (!pair) {
      pair = { python, codeDir, env: run.env, served: 0, queue: [], busy: false, stops: [], fallbackUntil: 0, retired: false, usedAt: now, recycled: false };
      this.pairs.set(pairKey, pair);
    }
    pair.retired = false;
    pair.usedAt = now;
    for (const other of this.pairs.values()) {
      if (other === pair || other.codeDir !== codeDir || now - other.usedAt < this.retireIdleMs) continue;
      other.retired = true;
      this.prune(other);
    }
    const flight: Flight = { answer: Promise.resolve(stopped()) };
    flight.answer = new Promise<RunResult>((resolve) => pair.queue.push({ run, resolve, flight }));
    this.inFlight.set(key, flight);
    void flight.answer.then((result) => {
      if (this.inFlight.get(key) === flight) this.inFlight.delete(key);
      // (a check's own answer, its code what talpy_den.py exited with: kept a moment for the same check, unless a
      // newer one's is kept already)
      const startedAt = flight.startedAt ?? Date.now();
      if (this.shareMs > 0 && result.code !== null && !result.timedOut && !result.spawnError && !this.disposed) {
        for (const [k, v] of this.answered) if (Date.now() >= v.until) this.answered.delete(k);
        const newer = this.answered.get(key);
        if (!newer || newer.startedAt <= startedAt) this.answered.set(key, { result, until: Date.now() + this.shareMs, startedAt });
      }
    });
    this.next(pair);
    return flight.answer;
  }

  // The pair's waiting checks: the first to its worker (once it's free), or each to a Python of its own while
  // it falls back; then, retired and with nothing left, it goes
  private next(pair: Pair): void {
    while (!this.disposed && !pair.busy && pair.queue.length) {
      const job = pair.queue.shift()!;
      job.flight.startedAt = Date.now();
      if (Date.now() < pair.fallbackUntil) {
        // (a python spawn refuses at once rejects: the check gets the spawn error, as runProcess gives one)
        void runProcess(pair.python, ["-I", path.join(pair.codeDir, "poll.py"), ...job.run.argv], { timeoutMs: job.run.timeoutMs, env: job.run.env })
          .then(job.resolve, (err: NodeJS.ErrnoException) => job.resolve({ code: null, stdout: "", stderr: "", spawnError: err }));
        continue;
      }
      let worker: PythonWorker;
      try {
        worker = this.workerOf(pair);
      } catch {
        // (spawn refused the python at once, a path it can't take: this check fails, the next tries again)
        job.resolve({ code: null, stdout: "", stderr: NOT_STARTED });
        continue;
      }
      pair.busy = true;
      pair.served++;
      void worker.run(job.run).then((result) => {
        pair.busy = false;
        if (!worker.alive) this.stopped(pair, worker, result.timedOut ? "a check took too long" : "it stopped");
        else if (worker.compiled && !pair.recycled && pair.worker === worker) {
          // (compiling talpy_den.py left it much bigger: the next check starts one that finds it compiled)
          pair.recycled = true;
          worker.dispose();
          pair.worker = undefined;
          pair.why = "once, after it compiled talpy_den.py";
        }
        job.resolve(result);
        this.next(pair);
      });
    }
    this.prune(pair);
  }

  // A retired pair with nothing to do: its worker ended, the pair forgotten
  private prune(pair: Pair): void {
    if (!pair.retired || pair.busy || pair.queue.length) return;
    pair.worker?.dispose();
    pair.worker = undefined;
    const key = JSON.stringify([pair.python, pair.codeDir]);
    if (this.pairs.get(key) === pair) this.pairs.delete(key);
  }

  // The pair's worker: its own if it's still running and hasn't answered maxRequests checks, else a new one
  private workerOf(pair: Pair): PythonWorker {
    if (pair.worker && !pair.worker.alive) this.stopped(pair, pair.worker, "it stopped");
    if (pair.worker && pair.served >= this.maxRequests) {
      pair.worker.dispose();
      pair.worker = undefined;
      pair.why = `after ${pair.served} checks`;
    }
    if (!pair.worker) {
      if (pair.why) this.log(`The Python worker restarted (${pair.why})`);
      pair.why = undefined;
      pair.worker = new PythonWorker(pair.python, pair.codeDir, this.log, pair.env);
      pair.served = 0;
    }
    return pair.worker;
  }

  // The pair's worker stopped on its own or timed out: noted, and the third time within a minute, its checks
  // fall back
  private stopped(pair: Pair, worker: PythonWorker, why: string): void {
    if (this.disposed || pair.worker !== worker) return; // (noted already)
    pair.worker = undefined;
    worker.dispose(); // (one that timed out is ending already)
    const now = Date.now();
    pair.stops = [...pair.stops.filter((at) => now - at < CRASH_WINDOW_MS), now];
    pair.why = why;
    if (pair.stops.length < CRASHES) return;
    pair.stops = [];
    pair.fallbackUntil = now + FALLBACK_MS;
    pair.why = "after 10 minutes of a Python per check";
    this.log(`The Python worker fell back: it stopped ${CRASHES} times within a minute, so for 10 minutes each check starts a Python of its own`);
  }

  // Every worker ended, the checks in flight or waiting stopped; a check asked after gets "stopped" too
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.answered.clear();
    for (const pair of this.pairs.values()) {
      for (const job of pair.queue.splice(0)) job.resolve(stopped());
      pair.worker?.dispose();
      pair.worker = undefined;
    }
  }
}
