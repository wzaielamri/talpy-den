// The status check's long-running Python worker (core/src/agents/claudeCode/worker.ts, package/contents/code/
// worker.py): one Python per (python, code folder) answers the checks over its stdin and stdout, instead of a
// Python started for each. Real python3 (skipped without one), in the test environment (support/modes.ts: a
// made-up home, its own XDG folders, a claude that fails first on PATH, in process.env and so in every run's
// env). The code folder is the repository's for the first test; for the others a copy of worker.py and poll.py
// beside a stand-in talpy_den.py whose main sleeps, exits, crashes or answers who it is, by its options.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, mock, test } from "node:test";
import { Backend, type RunResult } from "../src/agents/claudeCode/backend";
import { pythonOn, WorkerPool, type WorkerRun } from "../src/agents/claudeCode/worker";
import { helpers, sleep, testEnvironment, until } from "./support/modes";
import { repoPath } from "./support/repo";

const CODE = repoPath("package", "contents", "code");
const PYTHON = "python3";
const STOPPED: RunResult = { code: null, stdout: "", stderr: "the Python worker stopped" };
const skip = {
  skip: (process.platform !== "linux" && "processes are looked at through /proc")
    || (spawnSync(PYTHON, ["-I", "-c", "pass"]).status !== 0 && "no python3"),
};

// The stand-in for talpy_den.py: main(argv) as the worker calls it, main() as poll.py does
const STUB = `import json, os, signal, sys, time

def main(argv=None):
    args = sys.argv[1:] if argv is None else list(argv)
    what = args[0] if args else ""
    if what == "sleep":
        time.sleep(float(args[1]))
    elif what == "stubborn":  # (a hang that SIGTERM doesn't end)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        time.sleep(float(args[1]))
    elif what == "exit":
        sys.exit(int(args[1]))
    elif what == "crash":
        os._exit(3)
    elif what == "note":  # (a line in a file for each run, and a moment for others to come in)
        with open(args[1], "a") as f:
            f.write("ran\\n")
        time.sleep(0.3)
    via = os.path.basename(getattr(sys.modules["__main__"], "__file__", "") or "")
    sys.stdout.write(json.dumps({"pid": os.getpid(), "via": via, "argv": args, "home": os.environ.get("HOME")}) + "\\n")
`;

interface Said { pid: number; via: string; argv: string[]; home: string }

// A code folder of the test's own: the real worker.py and poll.py, the stand-in talpy_den.py, its compiled code in
// the data folder already (unless compiled: false), as after a first check (a worker that compiles it is replaced
// once, after its first answer)
function stubCode(options: { compiled?: boolean } = {}): string {
  const dir = fs.mkdtempSync(path.join(testEnvironment().root, "code-"));
  for (const name of ["worker.py", "poll.py"]) fs.copyFileSync(path.join(CODE, name), path.join(dir, name));
  fs.writeFileSync(path.join(dir, "talpy_den.py"), STUB);
  if (options.compiled !== false) spawnSync(PYTHON, ["-I", path.join(dir, "poll.py")], { env: process.env });
  return dir;
}

const check = (argv: string[], timeoutMs = 30000): WorkerRun => ({ argv, env: process.env, timeoutMs });
const said = (r: RunResult): Said => {
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout) as Said;
};

// Running, not a zombie (Node reaps its children)
function alive(pid: number): boolean {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

// Each test's pools and what they logged; disposed once it's done, and their Pythons gone
const pools: WorkerPool[] = [];
// (shareMs: 0 unless a test says otherwise: each check runs, as the tests count them)
function pool(options: { maxRequests?: number; shareMs?: number; retireIdleMs?: number } = {}): { pool: WorkerPool; log: string[] } {
  testEnvironment();
  const log: string[] = [];
  const made = new WorkerPool({ shareMs: 0, ...options, log: (m) => log.push(m) });
  pools.push(made);
  return { pool: made, log };
}
afterEach(async () => {
  for (const p of pools.splice(0)) p.dispose();
  await until(() => !helpers(true).length, 10000);
});

const count = (log: string[], what: RegExp) => log.filter((l) => what.test(l)).length;

test("a check through the worker answers as a spawned one does", skip, async () => {
  const { pool: workers, log } = pool();
  const spawned = new Backend(CODE, () => PYTHON);
  const through = new Backend(CODE, () => PYTHON, process.env, workers);
  const args = ["--done-hours", "24", "--recent", "10", "--plans", "0", "--memories", "0"];
  const before = await spawned.status(args);
  const after = await through.status(args);
  assert.equal(after.error, undefined);
  assert.ok(before.status && after.status);
  assert.ok(after.status.groups.length);
  assert.deepEqual(after.status.groups, before.status.groups);
  assert.equal(count(log, /worker started/), 1, log.join("\n"));
  // the search too
  const found = await through.find("Bench");
  assert.equal(found.ok, true, found.message);
  assert.deepEqual(found, await spawned.find("Bench"));
  assert.equal(count(log, /worker started/), 1, "one worker for both");
  assert.equal(helpers().length, 1, "the worker stays, waiting for the next check");
});

test("the worker starts once for many checks", skip, async () => {
  const { pool: workers, log } = pool();
  const code = stubCode();
  const answers: Said[] = [];
  for (let i = 0; i < 5; i++) answers.push(said(await workers.run(PYTHON, code, check(["hello", String(i)]))));
  assert.equal(new Set(answers.map((a) => a.pid)).size, 1);
  assert.deepEqual(answers.map((a) => a.via), Array(5).fill("worker.py"));
  assert.deepEqual(answers.map((a) => a.argv[1]), ["0", "1", "2", "3", "4"]);
  assert.equal(answers[0].home, process.env.HOME);
  assert.equal(count(log, /worker started/), 1);
  assert.deepEqual(helpers(), [answers[0].pid]);
  // (nothing written beside the code: the compiled code goes to the data folder)
  assert.deepEqual(fs.readdirSync(code).sort(), ["poll.py", "talpy_den.py", "worker.py"]);
});

test("identical checks in flight share one answer", skip, async () => {
  const { pool: workers } = pool();
  const code = stubCode();
  const notes = path.join(code, "notes");
  const ran = () => fs.readFileSync(notes, "utf8").split("\n").filter(Boolean).length;
  const same = check(["note", notes]);
  const [a, b, c] = await Promise.all([
    workers.run(PYTHON, code, same),
    workers.run(PYTHON, code, { ...same, env: { ...same.env } }),
    workers.run(PYTHON, code, check(["note", notes, "other"])),
  ]);
  assert.equal(a, b, "one answer for both");
  assert.notEqual(said(a).argv.length, said(c).argv.length);
  assert.equal(ran(), 2);
  // once answered, the same check runs again
  said(await workers.run(PYTHON, code, same));
  assert.equal(ran(), 3);
});

test("a check that hangs times out, and the next runs on a new worker", skip, async () => {
  const { pool: workers, log } = pool();
  const code = stubCode();
  const first = said(await workers.run(PYTHON, code, check(["hello"]))).pid;
  const hung = workers.run(PYTHON, code, check(["stubborn", "30"], 300));
  const next = workers.run(PYTHON, code, check(["hello"]));
  const timedOut = await hung;
  assert.equal(timedOut.timedOut, true);
  assert.equal(timedOut.code, null);
  const second = said(await next).pid;
  assert.notEqual(second, first);
  // the next check didn't wait for the hung worker, which ignores SIGTERM: SIGKILL ends it, 3 s on
  assert.ok(alive(first), "the hung worker is still ending");
  assert.ok(await until(() => !alive(first), 6000), "ended by SIGKILL");
  assert.equal(count(log, /restarted/), 1, log.join("\n"));
  assert.deepEqual(helpers(), [second]);
});

test("a worker that dies mid-check fails that check only", skip, async () => {
  const { pool: workers, log } = pool();
  const code = stubCode();
  const first = said(await workers.run(PYTHON, code, check(["hello"]))).pid;
  const crashed = workers.run(PYTHON, code, check(["crash"]));
  const next = workers.run(PYTHON, code, check(["hello"]));
  assert.deepEqual(await crashed, STOPPED);
  const second = said(await next);
  assert.notEqual(second.pid, first);
  assert.equal(second.via, "worker.py");
  assert.equal(count(log, /restarted/), 1);
  // a check's own exit isn't the worker's: its code comes back, and the worker goes on
  const exited = await workers.run(PYTHON, code, check(["exit", "4"]));
  assert.deepEqual([exited.code, exited.stdout], [4, ""]);
  assert.equal(said(await workers.run(PYTHON, code, check(["hello"]))).pid, second.pid);
});

test("three crashes in a minute: checks spawn Python again", skip, async () => {
  const { pool: workers, log } = pool();
  const code = stubCode();
  for (let i = 0; i < 3; i++) assert.deepEqual(await workers.run(PYTHON, code, check(["crash"])), STOPPED);
  const a = said(await workers.run(PYTHON, code, check(["hello"])));
  const b = said(await workers.run(PYTHON, code, check(["hello"])));
  assert.deepEqual([a.via, b.via], ["poll.py", "poll.py"]);
  assert.notEqual(a.pid, b.pid);
  // a spawned Python's crash is its own exit code, as before the worker
  assert.equal((await workers.run(PYTHON, code, check(["crash"]))).code, 3);
  assert.equal(count(log, /fell back/), 1, log.join("\n"));
  assert.deepEqual(helpers(), []);
  // ten minutes on, the worker again
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    mock.timers.tick(10 * 60000 + 1);
    assert.equal(said(await workers.run(PYTHON, code, check(["hello"]))).via, "worker.py");
  } finally {
    mock.timers.reset();
  }
});

test("after maxRequests the worker is replaced", skip, async () => {
  const { pool: workers, log } = pool({ maxRequests: 3 });
  const code = stubCode();
  const pids: number[] = [];
  for (let i = 0; i < 7; i++) pids.push(said(await workers.run(PYTHON, code, check(["hello"]))).pid);
  assert.deepEqual(pids.map((p) => pids.indexOf(p)), [0, 0, 0, 3, 3, 3, 6]);
  assert.equal(count(log, /restarted/), 2, log.join("\n"));
  assert.ok(await until(() => !alive(pids[0]) && !alive(pids[3]), 5000), "the replaced ones ended");
});

test("a worker that can't be spawned fails its check and holds nothing", skip, async () => {
  const { pool: workers } = pool();
  const code = stubCode();
  // (a path spawn refuses at once, with no process started)
  const unusable = `${PYTHON}\0`;
  const notStarted: RunResult = { code: null, stdout: "", stderr: "the Python worker didn't start" };
  assert.deepEqual(await workers.run(unusable, code, check(["hello"])), notStarted);
  // the same check again isn't held by the first one's
  assert.deepEqual(await workers.run(unusable, code, check(["hello"])), notStarted);
  assert.deepEqual(helpers(true), []);
  // and the code folder's own Python is fine
  assert.equal(said(await workers.run(PYTHON, code, check(["hello"]))).via, "worker.py");
});

// A code folder checked with another python (talpyDen.pythonPath changed, or two windows with different ones): the
// first python's worker stays while it's used, and ends once it has gone unused for retireIdleMs (60 s), at the
// other's next check
test("a worker for a Python no longer used ends once it's been idle a while", skip, async () => {
  const { pool: workers } = pool({ retireIdleMs: 800 });
  const code = stubCode();
  // (the same Python at another path)
  const other = path.join(fs.mkdtempSync(path.join(testEnvironment().root, "other-")), "python3");
  fs.symlinkSync(spawnSync(PYTHON, ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).stdout.trim(), other);
  // two windows, each with its own: neither retires the other's
  const pids = { one: new Set<number>(), two: new Set<number>() };
  for (let i = 0; i < 3; i++) {
    pids.one.add(said(await workers.run(PYTHON, code, check(["hello"]))).pid);
    pids.two.add(said(await workers.run(other, code, check(["hello"]))).pid);
  }
  assert.deepEqual([pids.one.size, pids.two.size], [1, 1], "each kept its worker");
  const [one] = pids.one;
  const [two] = pids.two;
  assert.notEqual(one, two);
  assert.deepEqual(helpers().sort(), [one, two].sort());
  // the first stops being used: its worker ends at the other's next check once it's been idle long enough
  await sleep(300);
  said(await workers.run(other, code, check(["hello"])));
  assert.ok(alive(one), "not idle long enough yet");
  await sleep(700);
  said(await workers.run(other, code, check(["hello"])));
  assert.ok(await until(() => !alive(one), 5000), "then it ends");
  assert.deepEqual(helpers(), [two]);
});

// Each window checks the same thing on the shared worker every few seconds: an identical check (the same request,
// the same environment) that has just been answered is answered the same for a second, without running again
test("an identical check just answered is answered the same for a second", skip, async () => {
  const { pool: workers } = pool({ shareMs: 1000 });
  const code = stubCode();
  const notes = path.join(code, "notes");
  const ran = () => fs.readFileSync(notes, "utf8").split("\n").filter(Boolean).length;
  const same = check(["note", notes]);
  const first = await workers.run(PYTHON, code, same);
  const second = await workers.run(PYTHON, code, { ...same, env: { ...same.env } });
  assert.equal(second.stdout, first.stdout, "the same answer");
  assert.equal(ran(), 1, "run once");
  await workers.run(PYTHON, code, { ...same, env: { ...same.env, TALPY_PROBE: "another window" } });
  assert.equal(ran(), 2, "another environment: run");
  await sleep(1100);
  await workers.run(PYTHON, code, same);
  assert.equal(ran(), 3, "a second on: run again");
});

// A worker that had to compile talpy_den.py as it started (its compiled code missing or stale in the data folder)
// is much bigger than one that didn't (58 MB against 21): it's replaced once, after its first answer
test("a worker that compiled talpy_den is replaced once, after its first answer", skip, async () => {
  const { pool: workers, log } = pool();
  const code = stubCode({ compiled: false });
  const pids: number[] = [];
  for (let i = 0; i < 4; i++) pids.push(said(await workers.run(PYTHON, code, check(["hello", String(i)]))).pid);
  assert.notEqual(pids[1], pids[0], "replaced after its first answer");
  assert.deepEqual(pids.slice(1), [pids[1], pids[1], pids[1]], "once");
  assert.equal(count(log, /restarted \(once, after it compiled talpy_den\.py\)/), 1, log.join("\n"));
  assert.ok(await until(() => !alive(pids[0]), 5000), "the first one ended");
});

test("dispose leaves no Python behind", skip, async () => {
  const { pool: workers } = pool();
  const code = stubCode();
  const other = stubCode();
  said(await workers.run(PYTHON, code, check(["hello"])));
  said(await workers.run(PYTHON, other, check(["hello"])));
  // one worker busy (and deaf to SIGTERM) with a check waiting behind it, the other's hung one still ending
  const busy = workers.run(PYTHON, code, check(["stubborn", "30"]));
  const waiting = workers.run(PYTHON, code, check(["hello"]));
  const hung = await workers.run(PYTHON, other, check(["stubborn", "30"], 300));
  assert.equal(hung.timedOut, true);
  await sleep(200);
  assert.equal(helpers().length, 2);
  workers.dispose();
  assert.deepEqual(await busy, STOPPED);
  assert.deepEqual(await waiting, STOPPED);
  assert.ok(await until(() => !helpers(true).length, 6000), "no Python left");
  // and none started after
  assert.deepEqual(await workers.run(PYTHON, code, check(["hello"])), STOPPED);
  assert.deepEqual(helpers(true), []);
});

// A python named, not a path (talpyDen.pythonPath's default "python3"), is the one the check's PATH finds: the
// window's, never the core's
test("a python by name is found on the check's own PATH", () => {
  const root = fs.mkdtempSync(path.join(testEnvironment().root, "path-"));
  const [a, b, plain] = ["a", "b", "plain"].map((d) => path.join(root, d));
  for (const dir of [a, b, plain]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(a, "python9"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(b, "python9"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(plain, "python9"), "not a program\n", { mode: 0o644 });
  assert.equal(pythonOn("python9", { PATH: [plain, b, a].join(path.delimiter) }), path.join(b, "python9"), "the first executable one");
  assert.equal(pythonOn("python9", { PATH: ["relative", a].join(path.delimiter) }), path.join(a, "python9"), "(a relative entry skipped)");
  assert.equal(pythonOn("python9", { PATH: plain }), "python9", "none: the name, as spawn would fail on it");
  assert.equal(pythonOn("python9", {}), "python9");
  assert.equal(pythonOn("/opt/py/bin/python3", { PATH: a }), "/opt/py/bin/python3", "a path as it is");
  assert.equal(pythonOn("venv/bin/python", { PATH: a }), "venv/bin/python");
});

// A check asked for a reason (a chat changed, an action, Refresh) never takes the answer of an identical check that
// started before it, kept or still on its way; a paced check may
test("a check asked for a reason never takes an answer of a check started before it", skip, async () => {
  const { pool: workers } = pool({ shareMs: 5000 });
  const code = stubCode();
  const notes = path.join(code, "notes");
  const ran = () => fs.readFileSync(notes, "utf8").split("\n").filter(Boolean).length;
  const same = check(["note", notes]);
  const first = await workers.run(PYTHON, code, same);
  assert.equal(ran(), 1);
  assert.equal((await workers.run(PYTHON, code, same)).stdout, first.stdout, "paced: the kept answer");
  assert.equal(ran(), 1);
  await workers.run(PYTHON, code, { ...same, notBefore: Date.now() });
  assert.equal(ran(), 2, "for a reason: run again");
  // (one on its way that started before the reason isn't taken either; one asked after the reason, still waiting
  // its turn, is: another check, so nothing is kept of it yet)
  const other = check(["note", notes, "other"]);
  const paced = workers.run(PYTHON, code, other);
  assert.ok(await until(() => ran() === 3, 5000), "(it has started: it noted its run)");
  const reason = workers.run(PYTHON, code, { ...other, notBefore: Date.now() });
  const later = workers.run(PYTHON, code, { ...other, notBefore: Date.now() });
  const answers = await Promise.all([paced, reason, later]);
  assert.equal(ran(), 4, "the reason's own run, shared by the one asked after it");
  assert.equal(answers[1] === answers[2], true, "(one answer for the two asked for a reason)");
  assert.equal(answers[0] === answers[1], false);
});

// pythonOn looks through PATH once per (name, PATH) a minute, not at every check
test("a python's place on PATH is remembered for a minute", () => {
  const root = fs.mkdtempSync(path.join(testEnvironment().root, "path-memo-"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "python8"), "#!/bin/sh\n", { mode: 0o755 });
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    assert.equal(pythonOn("python8", { PATH: bin }), path.join(bin, "python8"));
    fs.rmSync(path.join(bin, "python8"));
    assert.equal(pythonOn("python8", { PATH: bin }), path.join(bin, "python8"), "remembered: PATH not looked through again");
    assert.equal(pythonOn("python8", { PATH: [bin, root].join(path.delimiter) }), "python8", "another PATH: looked through");
    mock.timers.tick(60001);
    assert.equal(pythonOn("python8", { PATH: bin }), "python8", "a minute on: looked through again");
  } finally {
    mock.timers.reset();
  }
});
