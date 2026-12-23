// Agents on an SSH host or in a container: the ACP host (core/src/agents/acp/host.ts) starts one through remote.py's
// --agent-line (the real one, run by the core's Backend) and the Python tests' stand-in ssh (support/fakeSsh.ts),
// which runs the fake agent here, in a home of its own. A connection that goes (ssh's exit 255) stops a chat at work,
// saying so, and the next message starts the agent there again and loads the chat before it goes (one that went
// without a word left the agent running there: that line ends it first, a core restarted between too, as the file
// every core shares says so); a line there that can't start says why, one that keeps no record there is logged; an
// agent's own keys come from the login's ~/.profile there, by name; a key of Talpy Den's goes on the line's input alone; a Copilot
// CLI chat VS Code may have open there is asked about first; and a sign-in terminal there finds the agent as a start
// does.

import * as assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { acpId } from "../src/agents";
import { Backend } from "../src/agents/claudeCode/backend";
import { AcpHost, NOT_OPENED_VS_CODE, VS_CODE_QUESTION, VS_CODE_UNSURE, type SharedQuestion } from "../src/agents/acp/host";
import { computerId, ENTRIES_MAX, ENTRIES_PER_MACHINE, ENTRY_MAX, KEPT_DAYS, LEFT_DIR, LeftThere, machineHash, ownerHere } from "../src/agents/acp/left";
import { startOf } from "../src/processStart";
import { AGENT_LINE_MS, AGENT_MARK, AGENT_PATH, ENDED_MAX, machineOf, runLine, SHELL_VARS, type MachineDeps } from "../src/agents/acp/machine";
import { AgentSearch } from "../src/agents/acp/offers";
import { registryAgent, type Launch } from "../src/agents/acp/registry";
import { findAgents } from "../src/agents/acp/find";
import { chatKeyOf } from "../src/agents/acp/ids";
import { acpGroups } from "../src/agents/acp/status";
import { shellQuote } from "../src/shared/model";
import type { FakeScenario } from "./support/fakeAcpAgent";
import { fakeSsh } from "./support/fakeSsh";
import { repoPath } from "./support/repo";

const FAKE = join(__dirname, "fake-acp-agent.js");
const CODE = repoPath("package", "contents", "code");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-remote-"));
const hosts: AcpHost[] = [];
const GEMINI = acpId("gemini");
const COPILOT = acpId("github-copilot-cli");
const LAB = machineOf("lab");

after(() => {
  for (const h of hosts) h.dispose();
  for (let n = 1; n <= made; n++) {
    const file = join(root, `record-${n}.jsonl`);
    if (!existsSync(file)) continue;
    for (const pid of recordOf(file).pids) if (alive(pid)) process.kill(pid, "SIGKILL");
  }
  rmSync(root, { recursive: true, force: true });
});

let made = 0;
interface Written { file: string; record: string }

function scenario(s: Omit<FakeScenario, "record">): Written {
  const n = ++made;
  const file = join(root, `scenario-${n}.json`);
  const record = join(root, `record-${n}.jsonl`);
  writeFileSync(file, JSON.stringify({ ...s, record }));
  return { file, record };
}

function recordOf(file: string): { pids: number[]; envs: any[]; got: Record<string, any>[] } {
  if (!existsSync(file)) return { pids: [], envs: [], got: [] };
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const of = (key: string) => lines.filter((l) => key in l).map((l) => l[key]);
  return { pids: of("pid"), envs: of("env"), got: of("got") };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Whether pid runs (a zombie, ended, doesn't)
function running(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

async function until(what: () => boolean, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail(`not within ${ms} ms`);
    await sleep(10);
  }
}

function launchOf(w: Written): Launch {
  return { kind: "custom", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: w.file }, needsYes: false, shown: "fake" };
}

let places = 0;

// A host of the test's own, its agents on "lab" through the stand-in ssh: remote.py through the core's Backend, both
// with the stand-in's environment
function hostOn(mode = "drop", idleMs?: number) {
  const s = fakeSsh(join(root, `place-${++places}`), mode);
  const helpers = new Backend(CODE, () => "python3", s.env);
  const h = new AcpHost({
    env: s.env,
    backendJson: (argv, ms) => helpers.helperJson(argv, ms),
    stateDir: join(root, `state-${places}`),
    log: () => undefined,
    ...(idleMs ? { idleMs } : {}),
  });
  hosts.push(h);
  return { h, s };
}

const replies = (h: AcpHost, key: string) => h.chat(key)!.state.entries.flatMap((e) => (e.kind === "reply" ? [e.text] : []));
const methods = (w: Written) => recordOf(w.record).got.map((m) => m.method).filter((m) => typeof m === "string");

test("a chat on a host: started through ssh there, its reply, its group under the host; a connection lost mid-turn says so, and the next message starts the agent there again and loads the chat first", async () => {
  const { h, s } = hostOn();
  const hold = join(root, "hold-1");
  const w = scenario({
    sessionId: "lab-1",
    loadSession: true,
    history: [{ you: "Hi" }, { say: "Hello from lab." }],
    turns: [[{ say: "Hello from lab." }], [{ say: "On it." }, { untilFile: hold }], [{ say: "Back." }]],
  });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => h.chat(r.key)!.state.state === "idle" && replies(h, r.key).length === 1);
  assert.deepEqual(replies(h, r.key), ["Hello from lab."]);
  assert.deepEqual(s.calls().map(([host]) => host), ["lab"], "through ssh, to lab");
  assert.match(s.calls()[0][1], /fake-acp-agent\.js/);
  // its group: under lab, not this computer
  assert.deepEqual(acpGroups(h.chats(), [], new Map(), "lab", Date.now()).map((g) => [g.host, g.sessions.map((x) => x.key)]), [["lab", [r.key]]]);
  assert.deepEqual(acpGroups(h.chats(), [], new Map(), "", Date.now()), []);

  // the connection goes mid-turn
  assert.equal((await h.send(r.key, "Go on")).ok, true);
  await until(() => replies(h, r.key).includes("On it."));
  const first = recordOf(w.record).pids[0];
  process.kill(s.pid(), "SIGUSR1");
  await until(() => h.chat(r.key)!.state.state === "stopped");
  assert.equal(h.chat(r.key)!.state.stoppedWhy, "The connection to lab was lost.");
  assert.equal(h.chat(r.key)!.process, "gone");
  await until(() => !alive(first)); // (its input ended there: it ends on that, or is ended)

  // the next message: the agent there again (a new ssh), the chat loaded, then the message
  const sent = await h.send(r.key, "Again");
  assert.equal(sent.ok, true, sent.message);
  await until(() => h.chat(r.key)!.state.state === "idle" && replies(h, r.key).at(-1) === "Hello from lab." && recordOf(w.record).got.some((m) => m.method === "session/prompt" && m.params.prompt[0].text === "Again"));
  assert.equal(recordOf(w.record).pids.length, 2);
  assert.equal(s.calls().length, 2);
  const all = methods(w);
  assert.deepEqual(all.slice(all.lastIndexOf("initialize")), ["initialize", "session/load", "session/prompt"]);
  assert.equal(h.chat(r.key)!.state.stoppedWhy, null);
});

test("an agent left on a host by a connection that went ends there: once its input ended there, SIGTERM, then SIGKILL", async () => {
  const { h, s } = hostOn();
  // (it ignores SIGTERM and its input's end: only SIGKILL ends it)
  const w = scenario({ ignoreTerm: true, turns: [[{ say: "Hi." }]] });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => replies(h, r.key).includes("Hi."));
  const there = recordOf(w.record).pids[0];
  process.kill(s.pid(), "SIGUSR1");
  await until(() => h.chat(r.key)!.process === "gone");
  assert.ok(alive(there), "the stand-in ends nothing there");
  await until(() => !alive(there));
});

test("an agent a connection that went without a word left on a host runs on there, as sshd there hasn't noticed, till the next message: that ends it there before its new one starts; one runs then", async () => {
  const { h, s } = hostOn();
  // (it ignores SIGTERM and its input's end: only SIGKILL ends it)
  const w = scenario({ ignoreTerm: true, loadSession: true, history: [{ you: "Hi" }, { say: "Hi." }], turns: [[{ say: "Hi." }]] });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => replies(h, r.key).includes("Hi."));
  const [first] = recordOf(w.record).pids;
  const token = /td_t=([0-9a-f]{32});/.exec(s.calls()[0][1])?.[1];
  assert.ok(token, "its line's token");
  process.kill(s.pid(), "SIGUSR2");
  await until(() => h.chat(r.key)!.process === "gone");
  await sleep(2500);
  assert.ok(running(first), "nothing there noticed: it runs on");
  const sent = await h.send(r.key, "Again");
  assert.equal(sent.ok, true, sent.message);
  await until(() => recordOf(w.record).pids.length === 2);
  const second = recordOf(w.record).pids[1];
  assert.ok(!running(first), "ended there before the new one started");
  assert.deepEqual(recordOf(w.record).pids.filter(running), [second]);
  assert.match(s.calls()[1][1], new RegExp(`for td_e in ${token};`), "the next line named it");
  await until(() => recordOf(w.record).got.some((m) => m.method === "session/prompt" && m.params.prompt[0].text === "Again"));
  assert.deepEqual(recordOf(w.record).pids.filter(running), [second]);
});

test("an agent's line there that says why it can't start: the start fails with that", async () => {
  // (a host with no sleep on its PATH: the guard of an agent there would have no wait)
  const s = fakeSsh(join(root, `place-${++places}`), "");
  const tools = join(root, `tools-${places}`);
  mkdirSync(tools);
  for (const tool of ["bash", "sh", "cat", "rm", "mkdir", "chmod"]) symlinkSync(execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim(), join(tools, tool));
  const env = { ...s.env, FAKE_PATH: tools };
  const helpers = new Backend(CODE, () => "python3", env);
  const h = new AcpHost({ env, backendJson: (argv, ms) => helpers.helperJson(argv, ms), stateDir: join(root, `state-${places}`), log: () => undefined });
  hosts.push(h);
  const w = scenario({ turns: [[{ say: "Hi." }]] });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.equal(r.ok, false);
  assert.match(r.ok ? "" : r.message, /^Gemini CLI didn't start\. The command sleep wasn't found on lab\. Talpy Den needs it there to run an agent\.\nCommand: /);
  assert.ok(!(r.ok ? "" : r.message).includes(AGENT_MARK) && !(r.ok ? "" : r.message).includes("It printed"));
  assert.deepEqual(recordOf(w.record).pids, [], "its agent never started");
});

test("the processes there whose end wasn't seen, a file each in a folder every core shares (0700, each 0600): written before each line starts; lost ones ended by any core's next start there, and those of a core that no longer runs; never another running core's in flight", () => {
  const dir = join(root, "left-state", LEFT_DIR);
  const left = new LeftThere(dir);
  const t = (n: number) => n.toString(16).padStart(32, "0");
  const fileOf = (machine: string, token: string) => join(dir, `${machineHash(machine)}-${token}`);
  const linesThere = (machine = "lab") => new LeftThere(dir).lines(machine);
  const keysOf = (machine: string, token: string) => Object.keys(JSON.parse(readFileSync(fileOf(machine, token), "utf8"))).sort();
  // this core's: in flight while its process here runs; lost, or gone without a word, ended next
  left.begin("lab", t(1));
  assert.deepEqual([statSync(dir).mode & 0o777, statSync(fileOf("lab", t(1))).mode & 0o777], [0o700, 0o600]);
  assert.deepEqual(linesThere().map((l) => [l.machine, l.token, l.owner, !!l.lost]), [["lab", t(1), ownerHere(), false]]);
  assert.deepEqual(keysOf("lab", t(1)), ["at", "machine", "owner"], "no key, no more");
  assert.deepEqual(left.of("lab"), [], "its process runs");
  left.lost("lab", t(1));
  assert.deepEqual(keysOf("lab", t(1)), ["at", "lost", "machine", "owner"]);
  assert.deepEqual(new LeftThere(dir).of("lab"), [t(1)], "lost: read again by another (a core restarted)");
  assert.deepEqual(left.of("docker:web"), []);
  left.ended("lab", [t(1)]);
  assert.deepEqual([left.of("lab"), readdirSync(dir)], [[], []]);
  left.begin("lab", t(2));
  left.done("lab", t(2));
  assert.deepEqual(readdirSync(dir), [], "its end seen there");
  // another core's: one that runs (a process of yours here), one that ended (a crash), one of another computer's
  const other = spawn("sleep", ["30"]);
  const gone = spawn("sleep", ["30"]);
  const at = Date.now() - 1000;
  const put = (l: { machine: string; token: string; owner: object; at: number; lost?: true }) => {
    writeFileSync(fileOf(l.machine, l.token), JSON.stringify({ machine: l.machine, owner: l.owner, at: l.at, ...(l.lost ? { lost: true } : {}) }), { mode: 0o600 });
    utimesSync(fileOf(l.machine, l.token), new Date(l.at), new Date(l.at));
  };
  try {
    const owner = (pid: number) => ({ ...ownerHere(), pid, start: startOf(pid)! });
    const runs = owner(other.pid!);
    const crashed = owner(gone.pid!);
    gone.kill("SIGKILL");
    execFileSync("sh", ["-c", `while [ -e /proc/${gone.pid}/stat ] && ! grep -q '^[^)]*) Z' /proc/${gone.pid}/stat 2>/dev/null; do :; done`]);
    put({ machine: "lab", token: t(3), owner: runs, at });
    put({ machine: "lab", token: t(4), owner: runs, at: at + 1, lost: true });
    put({ machine: "lab", token: t(5), owner: crashed, at: at + 2 });
    put({ machine: "lab", token: t(6), owner: { ...runs, computer: "f".repeat(32), pid: 1 }, at: at + 3 });
    put({ machine: "lab", token: t(7), owner: { ...runs, boot: "a-boot-before" }, at: at + 4 });
    put({ machine: "lab", token: t(8), owner: ownerHere(), at: at + 5 }); // (this core's, its process here gone)
    put({ machine: "lab", token: t(9), owner: runs, at: Date.now() - (KEPT_DAYS + 1) * 24 * 3600 * 1000, lost: true });
    // files that aren't one: each skipped, the others still count
    writeFileSync(join(dir, "notes"), "not a token's");
    writeFileSync(fileOf("lab", t(10)), "not JSON");
    writeFileSync(fileOf("lab", t(11)), JSON.stringify({ machine: "lab", owner: runs, at, lost: true, pad: "x".repeat(ENTRY_MAX) }));
    writeFileSync(join(root, "left-elsewhere"), JSON.stringify({ machine: "lab", owner: runs, at, lost: true }));
    symlinkSync(join(root, "left-elsewhere"), fileOf("lab", t(12)));
    mkdirSync(fileOf("lab", t(13)));
    writeFileSync(fileOf("lab", t(14)), JSON.stringify({ machine: "web", owner: runs, at, lost: true })); // (another machine's, by its name)
    assert.deepEqual(new LeftThere(dir).of("lab"), [t(4), t(5), t(7), t(8)]);
    assert.equal(left.of("lab").includes(t(3)), false, "another core's line that runs: never ended");
    assert.equal(left.of("lab").includes(t(6)), false, "another computer's: it may run");
  } finally {
    other.kill("SIGKILL");
    gone.kill("SIGKILL");
  }
  // the newest ENDED_MAX a start ends; ENTRIES_PER_MACHINE kept a machine, its oldest removed, none of another's
  rmSync(dir, { recursive: true, force: true });
  const many = new LeftThere(dir);
  many.lost("lab", t(1));
  for (let n = 10; n < 10 + ENTRIES_PER_MACHINE + 3; n++) many.lost("box", t(n));
  assert.equal(linesThere("box").length, ENTRIES_PER_MACHINE);
  assert.equal(existsSync(fileOf("box", t(12))), false, "the oldest removed");
  assert.deepEqual(new LeftThere(dir).of("box"), Array.from({ length: ENDED_MAX }, (_, i) => t(10 + ENTRIES_PER_MACHINE + 3 - ENDED_MAX + i)));
  assert.deepEqual(new LeftThere(dir).of("lab"), [t(1)]);
  // a fresh lost written over the oldest by another core after this one's trim listed it: kept, not removed with the
  // file it replaced
  const fresh = JSON.stringify({ machine: "box", owner: ownerHere(), at: Date.now(), lost: true }) + "\n";
  const oldest = fileOf("box", t(13));
  const nodeFs = require("node:fs") as typeof import("node:fs");
  const open = nodeFs.openSync;
  let replaced = false;
  const hook = (file: unknown, ...rest: unknown[]) => {
    if (file === oldest && !replaced) {
      replaced = true;
      writeFileSync(`${oldest}.new`, fresh);
      nodeFs.renameSync(`${oldest}.new`, oldest);
    }
    return (open as (...a: unknown[]) => number)(file, ...rest);
  };
  nodeFs.openSync = hook as typeof nodeFs.openSync;
  try {
    many.lost("box", t(95));
  } finally {
    nodeFs.openSync = open;
  }
  assert.equal(replaced, true, "(the trim read it)");
  assert.equal(readFileSync(oldest, "utf8"), fresh);
  rmSync(oldest);
  // a temp file of a writer that ended (it crashed between its write and its rename) goes with a core's first write;
  // one of a writer that runs stays
  const temp = (pid: number) => join(dir, `.${machineHash("box")}-${t(5)}.${pid}.${"0".repeat(12)}.tmp`);
  writeFileSync(temp(2 ** 22 + 1), "{}");
  writeFileSync(temp(process.ppid), "{}");
  new LeftThere(dir).lost("box", t(96));
  assert.deepEqual([existsSync(temp(2 ** 22 + 1)), existsSync(temp(process.ppid))], [false, true]);
  rmSync(temp(process.ppid));
  // one past KEPT_DAYS goes with the next write
  const days = Date.now() - (KEPT_DAYS + 1) * 24 * 3600 * 1000;
  put({ machine: "web", token: t(98), owner: ownerHere(), at: days, lost: true });
  many.lost("web", t(97));
  assert.deepEqual([existsSync(fileOf("web", t(98))), new LeftThere(dir).of("web")], [false, [t(97)]]);
  // ENTRIES_MAX in all: a write removes the oldest past it, whatever their machine
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { mode: 0o700 });
  const old = Date.now() - 3600 * 1000;
  put({ machine: "lab", token: t(1), owner: ownerHere(), at: old - 1, lost: true });
  for (let n = 0; n < ENTRIES_MAX - 1; n++) put({ machine: `m-${n % 31}`, token: t(1000 + n), owner: ownerHere(), at: old + n, lost: true });
  assert.deepEqual(new LeftThere(dir).of("lab"), [t(1)], "at the cap: all kept");
  many.lost("box", t(99));
  assert.equal(readdirSync(dir).length, ENTRIES_MAX);
  assert.deepEqual(new LeftThere(dir).of("box"), [t(99)]);
  assert.deepEqual(new LeftThere(dir).of("lab"), [], "the oldest removed");
  assert.equal(new LeftThere(dir).lines("m-0").length, (ENTRIES_MAX - 1) / 31, "another machine's all kept");
  // the caps never remove a line in flight whose core may run (its lost, written next, could be undone): another
  // core's that runs, this core's whose process runs; past the cap by as many; past twice the cap, the oldest of
  // those too
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { mode: 0o700 });
  const live = spawn("sleep", ["30"]);
  try {
    const runs = { ...ownerHere(), pid: live.pid!, start: startOf(live.pid!)! };
    const dead = { ...ownerHere(), pid: 2 ** 22 + 1, start: "1" };
    put({ machine: "box", token: t(500), owner: runs, at: old });
    many.begin("box", t(501));
    utimesSync(fileOf("box", t(501)), new Date(old + 1), new Date(old + 1));
    put({ machine: "box", token: t(502), owner: dead, at: old + 2 });
    for (let n = 3; n < ENTRIES_PER_MACHINE; n++) put({ machine: "box", token: t(500 + n), owner: dead, at: old + n, lost: true });
    for (let n = 0; n < 3; n++) many.lost("box", t(600 + n));
    assert.deepEqual([t(500), t(501), t(502), t(503)].map((x) => existsSync(fileOf("box", x))), [true, true, false, true]);
    assert.equal(new LeftThere(dir).lines("box").length, ENTRIES_PER_MACHINE + 2, "past the cap by the two that run");
    many.done("box", t(501));
    for (let n = 0; n < 2 * ENTRIES_PER_MACHINE + 2; n++) put({ machine: "web", token: t(800 + n), owner: runs, at: old + n });
    many.lost("web", t(799));
    assert.equal(new LeftThere(dir).lines("web").length, 2 * ENTRIES_PER_MACHINE, "past twice the cap: the oldest go");
    assert.deepEqual([t(800), t(802), t(803), t(799)].map((x) => existsSync(fileOf("web", x))), [false, false, true, true]);
  } finally {
    live.kill("SIGKILL");
  }
});

// Two cores whose lines to one host end at once (a shared connection went): each core's mark is its own file, so
// neither undoes the other's
test("the processes there whose end wasn't seen: two cores marking theirs lost at the same instant undo none of each other's", async () => {
  const dir = join(root, "left-two", LEFT_DIR);
  const run = (who: string) => new Promise<[string, string][]>((done, fail) => {
    const p = spawn(process.execPath, [join(__dirname, "left-writer.js"), dir, who, "40", "3"], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d));
    p.on("exit", (code) => (code === 0 ? done(JSON.parse(out)) : fail(new Error(`left-writer ${who}: ${code}`))));
  });
  const written = (await Promise.all([run("a"), run("b"), run("a"), run("b")])).flat();
  assert.equal(written.length, 160); // (each machine's under ENTRIES_PER_MACHINE)
  const there = new LeftThere(dir);
  const undone = written.filter(([machine, token]) => !there.lines(machine).some((l) => l.token === token && l.lost));
  assert.deepEqual(undone, [], "every mark kept");
  assert.equal(readdirSync(dir).length, 160, "no temp file left");
});

test("a core's computer: a hash of /etc/machine-id, else of D-Bus's, else of its name", () => {
  const dir = join(root, "machine-ids");
  mkdirSync(dir);
  const id = (n: number) => n.toString(16).padStart(32, "0");
  const file = (name: string, text: string) => (writeFileSync(join(dir, name), text), join(dir, name));
  const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);
  const etc = file("etc", `${id(1)}\n`);
  const dbus = file("dbus", id(2));
  const missing = join(dir, "missing");
  assert.equal(computerId([etc, dbus]), hash(`talpy-den machine ${id(1)}`));
  assert.equal(computerId([missing, dbus]), hash(`talpy-den machine ${id(2)}`));
  assert.equal(computerId([file("empty", ""), dbus]), hash(`talpy-den machine ${id(2)}`));
  assert.equal(computerId([missing, file("odd", "not an id")]), hash(`talpy-den name ${hostname()}`));
  assert.notEqual(computerId([etc]), computerId([dbus]), "two computers of one name differ");
  assert.equal(ownerHere().computer, computerId());
});

test("an agent a connection left on a host is ended by the next start there after a restart of the core: the state folder says so", async () => {
  const { h, s } = hostOn();
  const w = scenario({ sessionId: "lab-again", ignoreTerm: true, loadSession: true, history: [{ you: "Hi" }, { say: "Hi." }], turns: [[{ say: "Hi." }]] });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => replies(h, r.key).includes("Hi."));
  const [first] = recordOf(w.record).pids;
  const token = /td_t=([0-9a-f]{32});/.exec(s.calls()[0][1])![1];
  const stateDir = join(root, `state-${places}`);
  const linesThere = () => new LeftThere(join(stateDir, LEFT_DIR)).lines("lab");
  assert.deepEqual(linesThere().map((l) => [l.machine, l.token, !!l.lost]), [["lab", token, false]], "written before it started");
  process.kill(s.pid(), "SIGUSR2");
  await until(() => h.chat(r.key)!.process === "gone");
  h.dispose();
  assert.ok(running(first), "nothing there noticed: it runs on");
  // the core again: a new host, nothing in memory
  const helpers = new Backend(CODE, () => "python3", s.env);
  const h2 = new AcpHost({ env: s.env, backendJson: (argv, ms) => helpers.helperJson(argv, ms), stateDir, log: () => undefined });
  hosts.push(h2);
  const opened = await h2.open(LAB, GEMINI, "lab-again", "/srv/app", launchOf(w));
  assert.ok(opened.ok, opened.ok ? "" : opened.message);
  assert.equal(recordOf(w.record).pids.length, 2);
  const second = recordOf(w.record).pids[1];
  assert.ok(!running(first), "ended there before the new one started");
  assert.deepEqual(recordOf(w.record).pids.filter(running), [second]);
  assert.match(s.calls()[1][1], new RegExp(`for td_e in ${token};`));
  assert.equal(linesThere().some((l) => l.token === token), false, "forgotten once ended");
});

test("an agent a connection that went without a word left on a host is ended by New Chat…'s search there, before any message: its watcher asked to, once; a later search finds it gone and forgets it, and a phantom's", async () => {
  const { h, s } = hostOn();
  // (it ignores SIGTERM and its input's end: its watcher's SIGKILL ends it)
  const w = scenario({ sessionId: "lab-search", ignoreTerm: true, loadSession: true, history: [{ you: "Hi" }, { say: "Hi." }], turns: [[{ say: "Hi." }]] });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => replies(h, r.key).includes("Hi."));
  const [first] = recordOf(w.record).pids;
  const token = /td_t=([0-9a-f]{32});/.exec(s.calls()[0][1])![1];
  const ssh = s.pid(); // (its line's: a search's ssh is the last then)
  const helpers = new Backend(CODE, () => "python3", s.env);
  const left = new LeftThere(join(root, `state-${places}`, LEFT_DIR));
  const deps = { env: s.env, backendJson: (argv: string[], ms: number) => helpers.helperJson(argv, ms), left };
  // a search while it runs: nothing to end, the answer kept
  await findAgents(LAB, [registryAgent("gemini")!], deps);
  assert.equal(s.calls().length, 2);
  assert.doesNotMatch(s.calls()[1][1], /\.end/);
  process.kill(ssh, "SIGUSR2");
  await until(() => h.chat(r.key)!.process === "gone");
  assert.ok(running(first), "nothing there noticed: it runs on");
  assert.ok(existsSync(join(s.home, ".local/state/talpy-den/agents", token)), "its record there");
  // New Chat… opened: lab searched again, its watcher asked to end it
  const search = new AgentSearch([GEMINI], undefined, ["lab"], { ...deps, signedOut: () => false });
  await until(() => !search.busy);
  assert.equal(s.calls().length, 3, "searched again, though kept");
  assert.match(s.calls()[2][1], new RegExp(`for td_e in ${token};`));
  await until(() => !running(first), 10000);
  assert.equal(recordOf(w.record).pids.length, 1, "before any message");
  assert.deepEqual(left.of("lab"), [token], "its record was there: kept");
  // New Chat… again, after the end: asked about already, not searched again
  const again = new AgentSearch([GEMINI], undefined, ["lab"], { ...deps, signedOut: () => false });
  await until(() => !again.busy);
  assert.equal(s.calls().length, 3, "not searched again");
  // a phantom (a line that never reached there, as a connection that failed leaves): searched once more, both said
  // gone there (no record: the watcher removed its own, a second on at most), both forgotten
  await until(() => !existsSync(join(s.home, ".local/state/talpy-den/agents", token)), 5000);
  const phantom = "f".repeat(32);
  left.lost("lab", phantom);
  const third = new AgentSearch([GEMINI], undefined, ["lab"], { ...deps, signedOut: () => false });
  await until(() => !third.busy);
  assert.equal(s.calls().length, 4);
  assert.match(s.calls()[3][1], new RegExp(`for td_e in ${token} ${phantom};`));
  assert.deepEqual([left.of("lab"), new LeftThere(join(root, `state-${places}`, LEFT_DIR)).lines("lab")], [[], []]);
  const fourth = new AgentSearch([GEMINI], undefined, ["lab"], { ...deps, signedOut: () => false });
  await until(() => !fourth.busy);
  assert.equal(s.calls().length, 4, "none left: kept");
  // the next message: it starts, one runs
  const sent = await h.send(r.key, "Again");
  assert.equal(sent.ok, true, sent.message);
  await until(() => recordOf(w.record).pids.length === 2);
  assert.deepEqual(recordOf(w.record).pids.filter(running), [recordOf(w.record).pids[1]]);
});

test("an agent on a host where no folder is only yours: it starts, and the log says no record of it is kept there", async () => {
  const s = fakeSsh(join(root, `place-${++places}`), "");
  mkdirSync(join(root, `elsewhere-${places}`));
  symlinkSync(join(root, `elsewhere-${places}`), join(s.home, ".local"));
  const helpers = new Backend(CODE, () => "python3", s.env);
  const logged: string[] = [];
  const h = new AcpHost({ env: s.env, backendJson: (argv, ms) => helpers.helperJson(argv, ms), stateDir: join(root, `state-${places}`), log: (m) => void logged.push(m) });
  hosts.push(h);
  const w = scenario({ turns: [[{ say: "Hi." }]] });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => replies(h, r.key).includes("Hi."));
  assert.ok(logged.some((m) => /^acp:gemini on lab: no folder there is only yours, so no record of it is kept: it ends there only once its connection's end is seen$/.test(m)), logged.join("\n"));
  assert.ok(!logged.some((m) => m.includes(s.home)), "no path");
});

test("a container's lost connection says so with the container's name", async () => {
  const s = fakeSsh(join(root, `place-${++places}`));
  const hold = join(root, "hold-2");
  const w = scenario({ turns: [[{ say: "On it." }, { untilFile: hold }]] });
  // (remote.py's line for a container on lab: the engine's exec over ssh; the stand-in runs the fake there)
  const command = `FAKE_ACP_SCENARIO=${shellQuote(w.file)} exec ${shellQuote(process.execPath)} ${shellQuote(FAKE)}`;
  const h = new AcpHost({ env: s.env, backendJson: async () => ({ argv: ["ssh", "-T", "lab", command] }), stateDir: join(root, "state-web"), log: () => undefined });
  hosts.push(h);
  const r = await h.start({ machine: machineOf("docker:web@lab"), agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => replies(h, r.key).includes("On it."));
  process.kill(s.pid(), "SIGUSR1");
  await until(() => h.chat(r.key)!.state.state === "stopped");
  assert.equal(h.chat(r.key)!.state.stoppedWhy, "The connection to web on lab was lost.");
});

test("an agent's own keys on a host come from the login's ~/.profile there, by name: a start it refuses for a sign-in starts it again with them, once", async () => {
  const { h, s } = hostOn("");
  const key = `sk-it's a "key" $(id)`;
  writeFileSync(join(s.home, ".profile"), `GEMINI_API_KEY='${key.replace(/'/g, "'\\''")}'\nexport GEMINI_API_KEY\n`);
  const methodsOffered = [{ id: "gemini-api-key", name: "Use a Gemini API key", type: "env_var", vars: [{ name: "GEMINI_API_KEY" }] }];
  const w = scenario({ needsAuth: true, authEnv: "GEMINI_API_KEY", authMethods: methodsOffered, recordEnv: ["GEMINI_API_KEY"], turns: [[{ say: "Signed in." }]] });
  const r = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w), text: "Hi" });
  assert.ok(r.ok, r.ok ? "" : r.message);
  await until(() => replies(h, r.key).includes("Signed in."));
  assert.deepEqual(recordOf(w.record).envs, [{ GEMINI_API_KEY: null }, { GEMINI_API_KEY: key }], "again, with its key");
  const calls = s.calls();
  assert.equal(calls.length, 2);
  assert.ok(!calls[0][1].includes("GEMINI_API_KEY"), "none named the first time");
  assert.ok(calls[1][1].includes("GEMINI_API_KEY"), "named the second");
  for (const [, command] of calls) assert.ok(!command.includes("sk-it"), "its value never on a command line");
  // the next chat: with it at once
  const again = await h.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w) });
  assert.ok(again.ok);
  assert.equal(recordOf(w.record).pids.length, 2, "the same process");

  // a process of its own after the last one ended for being idle: named from its start, no second one
  const { h: h3, s: s3 } = hostOn("", 300);
  writeFileSync(join(s3.home, ".profile"), `GEMINI_API_KEY='${key.replace(/'/g, "'\\''")}'\nexport GEMINI_API_KEY\n`);
  // (one that can load its chats: an agent that can't keeps its process past its idle time)
  const w3 = scenario({ needsAuth: true, authEnv: "GEMINI_API_KEY", authMethods: methodsOffered, recordEnv: ["GEMINI_API_KEY"], loadSession: true, turns: [[{ say: "Signed in." }]] });
  const r3 = await h3.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w3), text: "Hi" });
  assert.ok(r3.ok, r3.ok ? "" : r3.message);
  await until(() => replies(h3, r3.key).includes("Signed in."));
  await until(() => h3.chat(r3.key)!.process === "gone");
  const r4 = await h3.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w3) });
  assert.ok(r4.ok, r4.ok ? "" : r4.message);
  assert.deepEqual(recordOf(w3.record).envs, [{ GEMINI_API_KEY: null }, { GEMINI_API_KEY: key }, { GEMINI_API_KEY: key }]);
  assert.equal(s3.calls().length, 3);
  assert.ok(s3.calls()[2][1].includes("GEMINI_API_KEY"), "named at once");

  // one the profile doesn't set: started again once, then the sign-in's ways, where to set it said
  const { h: h2, s: s2 } = hostOn("");
  const w2 = scenario({ needsAuth: true, authEnv: "GEMINI_API_KEY", authMethods: methodsOffered, turns: [[]] });
  const r2 = await h2.start({ machine: LAB, agent: GEMINI, cwd: "/srv/app", launch: launchOf(w2) });
  assert.equal(r2.ok, false);
  assert.equal(r2.ok ? "" : r2.message, "Sign in to Gemini CLI first.");
  const ways = r2.ok ? [] : r2.signIn ?? [];
  assert.deepEqual(ways.map((a) => a.kind), ["env"]);
  assert.equal(recordOf(w2.record).pids.length, 2);
  assert.equal(s2.calls().length, 2);
  assert.deepEqual(await h2.signIn(LAB, GEMINI, ways[0]), { ok: true, message: "Set GEMINI_API_KEY in ~/.profile on lab, then start a chat again." });
});

test("a key of Talpy Den's goes to an agent on a host or in a container on its line's input alone, never remote.py's argv; here it's in the agent's environment, never its command", async () => {
  const asked: string[][] = [];
  const d: MachineDeps = { env: { PATH: "/usr/bin", HOME: root }, backendJson: async (argv) => (asked.push(argv), { argv: ["ssh", "lab", "x"] }) };
  for (const m of [LAB, machineOf("docker:web"), machineOf("podman:box@lab")]) {
    const line = await runLine(m, ["gemini", "--acp"], {}, d, { secretEnv: { MODEL_KEY: "sk-secret" } });
    assert.equal(line.input, "sk-secret\n");
    assert.deepEqual(asked.at(-1)!.slice(-2), ["--stdin-env", "MODEL_KEY"]);
  }
  assert.ok(!JSON.stringify(asked).includes("sk-secret"));
  const here = await runLine({ kind: "here" }, ["gemini", "--acp"], { OLLAMA_HOST: "http://127.0.0.1:11434" }, d, { secretEnv: { MODEL_KEY: "sk-secret" } });
  assert.equal(here.env.MODEL_KEY, "sk-secret");
  assert.deepEqual([here.file, here.args], ["gemini", ["--acp"]]);
  // (no key: as before)
  const none = await runLine(LAB, ["gemini", "--acp"], {}, d, { secretEnv: {} });
  assert.equal(none.input, undefined);
  assert.deepEqual(asked.at(-1), ["remote.py", "--agent-line", "lab", "gemini --acp"]);
});

test("an agent's keys go to remote.py by name, after its command; remote.py waits AGENT_LINE_MS", async () => {
  const calls: [string[], number][] = [];
  const d: MachineDeps = { env: { PATH: "/usr/bin" }, backendJson: async (argv, ms) => (calls.push([argv, ms]), { argv: ["ssh", "lab", "x"] }) };
  await runLine(LAB, ["gemini", "--acp"], {}, d, { profileVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"] });
  await runLine(LAB, ["gemini", "--acp"], {}, d, { profileVars: ["NOT A NAME", "OK_1"] });
  // (the line's own variables, and the shell's, never: the line sets and unsets those)
  await runLine(LAB, ["gemini", "--acp"], {}, d, { profileVars: ["td_a", "PATH", "IFS", "HOME", "ENV", "PS4", "CDPATH", "TD_A"] });
  const src = readFileSync(join(__dirname, "../../../package/contents/code/remote.py"), "utf8");
  const tuple = /^AGENT_SHELL_VARS = \(([^)]*)\)/m.exec(src)![1];
  assert.deepEqual([...tuple.matchAll(/"([^"]*)"/g)].map((m) => m[1]), [...SHELL_VARS], "remote.py's list");
  assert.deepEqual(calls, [
    [["remote.py", "--agent-line", "lab", "gemini --acp", "GEMINI_API_KEY", "GOOGLE_API_KEY"], AGENT_LINE_MS],
    [["remote.py", "--agent-line", "lab", "gemini --acp", "OK_1"], AGENT_LINE_MS],
    [["remote.py", "--agent-line", "lab", "gemini --acp", "TD_A"], AGENT_LINE_MS],
  ]);
  assert.equal(AGENT_LINE_MS, 25000);
});

// Copilot CLI's chats VS Code started (vscode.metadata.json in its store there), opened while VS Code's agent host
// runs there (an entry whose pid runs): asked first, as on this computer; when that can't be told there (no VS Code
// entries at all): asked too; a host that doesn't answer: not opened, saying so (its agent couldn't start there)
test("a Copilot CLI chat on a host VS Code started: asked first while VS Code runs there, or when that can't be told; a host nothing gets to says so, one that said nothing in time asks", async () => {
  const { h, s } = hostOn("");
  const store = join(s.home, ".copilot", "session-state");
  for (const id of ["vs-1", "vs-2"]) {
    mkdirSync(join(store, id), { recursive: true });
    writeFileSync(join(store, id, "vscode.metadata.json"), "{}");
  }
  const w = scenario({ loadSession: true, history: [{ say: "From VS Code." }], turns: [[]] });
  const asked: SharedQuestion[] = [];
  const ask = (yes: boolean) => async (q: SharedQuestion) => (asked.push(q), yes);
  // no VS Code agent host there at all: can't tell, asked so
  assert.deepEqual(await h.open(LAB, COPILOT, "vs-1", "/srv/app", launchOf(w), { ask: ask(false) }), { ok: false, message: NOT_OPENED_VS_CODE, replayed: false });
  assert.deepEqual(asked, [VS_CODE_UNSURE]);
  assert.deepEqual(VS_CODE_UNSURE, {
    text: "Talpy Den can't tell whether VS Code has this chat open.",
    detail: "It may have been started in VS Code. If you open it here while VS Code has it open, VS Code and Talpy Den would both write to it, which can damage the chat. Open it here only if it isn't open in VS Code.",
    go: "Open Here Anyway",
  });
  assert.deepEqual(recordOf(w.record).pids, [], "its agent never started");
  // VS Code's server there, its agent host running
  const entries = join(s.home, ".vscode-server", "data", "agent-host", "local-endpoint", "entries");
  mkdirSync(entries, { recursive: true });
  writeFileSync(join(entries, "1.json"), JSON.stringify({ pid: process.pid, connectionToken: "example-token" }));
  assert.equal((await h.open(LAB, COPILOT, "vs-1", "/srv/app", launchOf(w), { ask: ask(false) })).ok, false);
  assert.deepEqual(asked, [VS_CODE_UNSURE, VS_CODE_QUESTION]);
  const yes = await h.open(LAB, COPILOT, "vs-1", "/srv/app", launchOf(w), { ask: ask(true) });
  assert.equal(yes.ok, true, yes.message);
  assert.equal(asked.length, 3);
  // not VS Code's chat; VS Code's agent host gone: not asked
  assert.equal((await h.open(LAB, COPILOT, "cli-1", "/srv/app", launchOf(w), { ask: ask(false) })).ok, true);
  writeFileSync(join(entries, "1.json"), JSON.stringify({ pid: 2147483646 }));
  assert.equal((await h.open(LAB, COPILOT, "vs-2", "/srv/app", launchOf(w), { ask: ask(false) })).ok, true);
  assert.equal(asked.length, 3);
  assert.ok(h.chat(chatKeyOf(LAB, COPILOT, "vs-2")));
  // a host that doesn't answer: not asked, not opened, why said
  const { h: h2, s: s2 } = hostOn("unreachable");
  assert.deepEqual(await h2.open(LAB, COPILOT, "vs-9", "/srv/app", launchOf(w), { ask: ask(true) }),
    { ok: false, message: "Can't reach lab: ssh: connect to host x port 22: Connection timed out", replayed: false });
  assert.equal(asked.length, 3);
  assert.deepEqual(s2.calls().map(([host]) => host), ["lab"]);
  assert.equal(h2.chat(chatKeyOf(LAB, COPILOT, "vs-9")), undefined);
  // one that got there and said nothing in time: it can't be told, asked so (Cancel: not opened)
  const slow = { ok: false, error: "lab didn't answer within 20 s", message: "lab didn't answer within 20 s" };
  const h3 = new AcpHost({ env: s.env, backendJson: async (argv) => (argv[1] === "--copilot-vscode" ? slow : null), stateDir: join(root, "state-slow"), log: () => undefined });
  hosts.push(h3);
  assert.deepEqual(await h3.open(LAB, COPILOT, "vs-9", "/srv/app", launchOf(w), { ask: ask(false) }), { ok: false, message: NOT_OPENED_VS_CODE, replayed: false });
  assert.deepEqual(asked.slice(3), [VS_CODE_UNSURE]);
});

test("the sign-in terminal's line on a host finds agents as a start there does: remote.py's AGENT_PATH, the same", () => {
  const python = execFileSync("python3", ["-I", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import remote; sys.stdout.write(remote.AGENT_PATH)", CODE], { encoding: "utf8" });
  assert.equal(AGENT_PATH, python);
});
