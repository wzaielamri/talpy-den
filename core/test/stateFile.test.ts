import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { mock, test } from "node:test";
import { StateFile, statePath } from "../src/app/stateFile";

// (each test's folder, removed once they've run: /tmp keeps none)
const roots: string[] = [];
const tempFile = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-state-"));
  roots.push(root);
  return path.join(root, "talpy-den", "app-state.json");
};
test.after(() => {
  for (const root of roots) {
    try { fs.chmodSync(path.join(root, "talpy-den", "app-state.json"), 0o600); } catch { /* (none) */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
const noLog = () => undefined;
// (a pid no process has: above any pid_max)
const DEAD_PID = 2147483646;

test("statePath is under XDG_STATE_HOME, else ~/.local/state", () => {
  assert.equal(statePath({ XDG_STATE_HOME: "/x/state" }), "/x/state/talpy-den/app-state.json");
  assert.equal(statePath({}), path.join(os.homedir(), ".local", "state", "talpy-den", "app-state.json"));
  assert.equal(statePath({ XDG_STATE_HOME: "relative" }), path.join(os.homedir(), ".local", "state", "talpy-den", "app-state.json"));
});

test("values survive a new StateFile on the same file", async () => {
  const file = tempFile();
  const one = new StateFile(file, noLog);
  assert.equal(one.get("talpyDen.runBest", 0), 0);
  await one.update("talpyDen.runBest", 12);
  await one.update("talpyDen.sideQuestions.open", true);
  const two = new StateFile(file, noLog);
  assert.equal(two.get("talpyDen.runBest", 0), 12);
  assert.equal(two.get("talpyDen.sideQuestions.open", false), true);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  await two.update("talpyDen.runBest", undefined);
  assert.equal(new StateFile(file, noLog).get("talpyDen.runBest", -1), -1);
});

test("keys lists what's kept", async () => {
  const state = new StateFile(tempFile(), noLog);
  assert.equal(state.keys().length, 0);
  await state.update("a", 1);
  await state.update("b", "two");
  assert.equal(state.keys().join(","), "a,b");
});

test("a write is a temp file renamed over it", async (t) => {
  const file = tempFile();
  const state = new StateFile(file, noLog);
  await state.update("a", 1);
  const before = fs.readFileSync(file, "utf8");
  const real = fs.renameSync;
  const nodeFs = require("node:fs") as typeof fs;
  const renamed: string[] = [];
  const spy = t.mock.method(nodeFs, "renameSync", ((from: string, to: string) => {
    renamed.push(`${path.basename(from).startsWith(".")}:${to === file}`);
    throw new Error("disk says no");
  }) as never);
  await assert.rejects(state.update("a", 2), /disk says no/);
  assert.equal(spy.mock.callCount(), 1);
  assert.equal(renamed[0], "true:true", "a temp file, renamed over the file");
  spy.mock.restore();
  assert.equal(fs.readFileSync(file, "utf8"), before, "the file is as it was");
  assert.equal(state.get("a", 0), 1, "and so is what it reads");
  assert.equal(fs.readdirSync(path.dirname(file)).join(","), "app-state.json", "no temp file is left");
  assert.equal(typeof real, "function");
  mock.reset();
});

test("a state file that isn't JSON starts with none, saying so", () => {
  const file = tempFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{nope");
  const lines: string[] = [];
  const state = new StateFile(file, (m) => lines.push(m));
  assert.equal(state.keys().length, 0);
  assert.equal(lines.length, 1);
});

test("two instances each writing a different key both keep both", async () => {
  const file = tempFile();
  const one = new StateFile(file, noLog);
  const two = new StateFile(file, noLog);
  await one.update("a", 1);
  await two.update("b", 2);   // (two read the file before one wrote)
  await one.update("c", 3);
  assert.equal(new StateFile(file, noLog).keys().join(","), "a,b,c");
  assert.equal(two.keys().join(","), "a,b", "what a writer holds is what it merged");
  assert.equal(one.get("b", 0), 2);
});

test("a write meets a change made just before its rename", async () => {
  const file = tempFile();
  const state = new StateFile(file, noLog);
  await state.update("a", 1);
  const nodeFs = require("node:fs") as typeof fs;
  const realWrite = nodeFs.writeFileSync;
  let once = true;
  // (another writer's rename lands while the temp file is being written)
  const spy = mock.method(nodeFs, "writeFileSync", ((f: string, ...rest: unknown[]) => {
    const result = (realWrite as (...a: unknown[]) => unknown)(f, ...rest);
    if (once && path.basename(String(f)).endsWith(".tmp")) {
      once = false;
      realWrite(file, JSON.stringify({ a: 1, other: true }));
    }
    return result;
  }) as never);
  try {
    await state.update("b", 2);
  } finally {
    spy.mock.restore();
  }
  assert.equal(new StateFile(file, noLog).keys().join(","), "a,other,b");
  assert.equal(fs.readdirSync(path.dirname(file)).join(","), "app-state.json");
});

test("a corrupt state file is copied before it's written over, and the copy is logged once", async () => {
  const file = tempFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{nope");
  const lines: string[] = [];
  const state = new StateFile(file, (m) => lines.push(m));
  await state.update("a", 1);
  await state.update("b", 2);
  const copies = fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith("app-state.json.bad-"));
  assert.equal(copies.length, 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(file), copies[0]), "utf8"), "{nope");
  assert.equal(fs.statSync(path.join(path.dirname(file), copies[0])).mode & 0o777, 0o600);
  assert.equal(lines.filter((l) => l.includes("kept a copy")).length, 1);
  assert.equal(new StateFile(file, noLog).keys().join(","), "a,b");
});

test("an existing folder keeps its mode", async () => {
  const file = tempFile();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
  fs.chmodSync(path.dirname(file), 0o755);
  await new StateFile(file, noLog).update("a", 1);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o755);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("a state file that can't be read is never written over: the write refuses, and the file is as it was", async () => {
  const file = tempFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ "app.setUp": true, "ui.area": { tiles: 1 } }));
  fs.chmodSync(file, 0o000);
  const lines: string[] = [];
  const state = new StateFile(file, (m) => lines.push(m));
  assert.equal(state.keys().length, 0);
  assert.ok(lines[0]?.includes("can't be read"), lines[0]);
  assert.ok(!/a write keeps a copy/.test(lines[0] ?? ""), "the log promises no copy it can't keep");
  await assert.rejects(state.update("app.recentCommands", ["x"]), /can't be read/);
  fs.chmodSync(file, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { "app.setUp": true, "ui.area": { tiles: 1 } });
  assert.equal(fs.readdirSync(path.dirname(file)).join(","), "app-state.json", "no copy and no temp file");
});

test("each distinct broken text gets its own copy, not one a run", async () => {
  const file = tempFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{nope");
  const lines: string[] = [];
  const state = new StateFile(file, (m) => lines.push(m));
  await state.update("a", 1);
  fs.writeFileSync(file, "{broken again");
  await state.update("b", 2);
  const copies = fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith("app-state.json.bad-")).sort();
  assert.equal(copies.length, 2);
  assert.deepEqual(copies.map((c) => fs.readFileSync(path.join(path.dirname(file), c), "utf8")).sort(), ["{broken again", "{nope"]);
  assert.equal(lines.filter((l) => l.includes("kept a copy")).length, 2);
});

test("a file that keeps changing under a write isn't written over: the write gives up and the other writer's change stays", async () => {
  const file = tempFile();
  const state = new StateFile(file, noLog);
  await state.update("a", 1);
  const nodeFs = require("node:fs") as typeof fs;
  const realWrite = nodeFs.writeFileSync;
  let n = 0;
  // (another writer's rename lands while each temp file is written)
  const spy = mock.method(nodeFs, "writeFileSync", ((f: string, ...rest: unknown[]) => {
    const result = (realWrite as (...a: unknown[]) => unknown)(f, ...rest);
    if (path.basename(String(f)).endsWith(".tmp")) realWrite(file, JSON.stringify({ a: 1, other: ++n }));
    return result;
  }) as never);
  try {
    await assert.rejects(state.update("b", 2), /kept changing/);
  } finally {
    spy.mock.restore();
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { a: 1, other: n }, "the other writer's last change");
  assert.equal(fs.readdirSync(path.dirname(file)).join(","), "app-state.json", "no temp file is left");
  assert.equal(state.get("b", 0), 0);
});

test("a temp file a crashed writer left is swept at the next write; a live writer's is left", async () => {
  const file = tempFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const dead = path.join(path.dirname(file), `.app-state.json.${DEAD_PID}.abc123.tmp`);
  const live = path.join(path.dirname(file), `.app-state.json.${process.ppid}.def456.tmp`);
  const other = path.join(path.dirname(file), `.other.json.${DEAD_PID}.abc123.tmp`);
  for (const f of [dead, live, other]) fs.writeFileSync(f, "{}");
  await new StateFile(file, noLog).update("a", 1);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), [".app-state.json." + process.ppid + ".def456.tmp", ".other.json." + DEAD_PID + ".abc123.tmp", "app-state.json"]);
});
