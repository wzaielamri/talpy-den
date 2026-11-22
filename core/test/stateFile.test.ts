import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { mock, test } from "node:test";
import { StateFile, statePath } from "../src/app/stateFile";

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-state-")), "talpy-den", "app-state.json");
const noLog = () => undefined;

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
