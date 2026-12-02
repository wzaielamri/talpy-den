// A chat's workflows (Claude Code's Workflow tool, talpy_den.py: WorkflowCache): the counts their lines and tags show,
// which runs get a line of their own, the subagents at work (a chat's own and its workflows', none twice), a host's
// times on this computer's clock, and when a folded line has to be drawn again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { demoState, demoWorkflows } from "../src/shared/demo";
import {
  agentsRunning, toLocalClock, WORKFLOW_FRESH_MS, workflowAgentsRunning, workflowCount, workflowElapsed, workflowEndText,
  workflowLineKey, workflowRatio, workflowsShown, workflowTag,
} from "../src/shared/model";
import type { Group, Session, Status, WorkflowRun, Workflows } from "../src/shared/types";

const NOW = 1_800_000_000_000;
const MIN = 60000;

function run(partial: Partial<WorkflowRun> = {}): WorkflowRun {
  return { ...demoWorkflows(NOW)!.runs[0], ...partial };
}

function runs(...list: WorkflowRun[]): Workflows {
  return { running: list.filter((r) => r.state === "running").length, total: list.length, runs: list };
}

test("a run's count, bar and time are Claude Code's line's: its agents done of those started", () => {
  const r = run();
  assert.equal(workflowCount(r), "2/3");
  assert.equal(workflowRatio(r), 2 / 3);
  assert.equal(workflowElapsed(r, NOW), "1h 17m");
  assert.equal(workflowCount(run({ done: 0, total: 0 })), "", "none started yet: no count");
  assert.equal(workflowRatio(run({ done: 0, total: 0, state: "done" })), 1, "(one that ended done with none: full)");
  assert.equal(workflowElapsed(run({ startedAt: NOW - 30_000 }), NOW), "<1m");
  // one that ended: how long it ran, not how long ago it started
  assert.equal(workflowElapsed(run({ state: "done", startedAt: NOW - 90 * MIN, endedAt: NOW - 60 * MIN }), NOW), "30m");
  assert.deepEqual(["running", "done", "failed", "stopped"].map((state) => workflowEndText({ state })), ["", "done", "failed", "stopped"]);
});

test("a row's tag shows its running workflows only, their agents summed", () => {
  assert.equal(workflowTag(null), null);
  assert.equal(workflowTag(runs(run({ state: "done", endedAt: NOW }))), null, "none running: no tag");
  assert.equal(workflowTag(runs(run(), run({ id: "b", state: "done", done: 9, total: 9 })))?.text, "Workflow 2/3");
  assert.equal(workflowTag(runs(run(), run({ id: "b", done: 1, total: 4 })))?.text, "Workflows 3/7");
  assert.equal(workflowTag(runs(run({ done: 0, total: 0 })))?.text, "Workflow", "(none started yet)");
});

test("those running and those that just ended get a line each, the others go under the Earlier line", () => {
  const live = run(), fresh = run({ id: "fresh", state: "done", endedAt: NOW - WORKFLOW_FRESH_MS + MIN });
  const old = run({ id: "old", state: "failed", endedAt: NOW - WORKFLOW_FRESH_MS - MIN });
  const shown = workflowsShown(runs(live, fresh, old), NOW);
  assert.deepEqual(shown.live.map((r) => r.id), [live.id, "fresh"]);
  assert.deepEqual(shown.earlier.map((r) => r.id), ["old"]);
  assert.deepEqual(workflowsShown(undefined, NOW), { live: [], earlier: [] });
});

test("the subagents at work: a chat's own and its workflows', none counted twice", () => {
  const group = demoState(NOW).status!.groups[0];
  const chat = (partial: Partial<Session>): Session => ({ ...group.sessions[0], state: "working", agents: null, workflows: null, ...partial });
  const own = { running: 2, done: 1, stopped: 0, total: 3, tree: [] };
  // (its phases count every agent at work, also those its list leaves out)
  const big = run({ phases: [{ title: "Build", detail: "", state: "running", done: 3, failed: 0, running: 4, total: 7 }], agentsLeft: 30 });
  assert.equal(workflowAgentsRunning(runs(big, run({ id: "ended", state: "stopped" }))), 4, "a run that ended has none at work");
  const groups: Group[] = [{ ...group, sessions: [chat({ agents: own, workflows: runs(big) }), chat({ key: "x", workflows: runs(run()) }),
                                                 chat({ key: "y", state: "done", agents: own, workflows: runs(big) })] }];
  assert.equal(agentsRunning(groups), 2 + 4 + 1, "its own 2 and its workflow's 4, the other chat's 1; a chat that's done none");
});

test("a host's workflow times on this computer's clock", () => {
  const status = demoState(NOW).status!;
  const s = status.groups[0].sessions.find((x) => x.workflows)!;
  const was = s.workflows!.runs[0];
  const shifted = toLocalClock(status as Status, 60 * MIN).groups[0].sessions.find((x) => x.key === s.key)!.workflows!.runs[0];
  assert.equal(shifted.startedAt, was.startedAt! + 60 * MIN);
  assert.equal(shifted.updatedAt, was.updatedAt! + 60 * MIN);
  assert.equal(shifted.endedAt, null, "(none: still none)");
  assert.equal(shifted.agents[2].started, was.agents[2].started! + 60 * MIN);
});

test("a folded line is drawn again only when what it shows changes", () => {
  const r = run();
  const key = workflowLineKey(r, NOW);
  assert.equal(workflowLineKey({ ...r, updatedAt: NOW, agents: [] }, NOW + 20_000), key, "an agent's step, a few seconds on: the same");
  assert.notEqual(workflowLineKey(r, NOW + 2 * MIN), key, "its time, a minute on");
  assert.notEqual(workflowLineKey({ ...r, done: 3 }, NOW), key);
  assert.notEqual(workflowLineKey({ ...r, phase: "Fix" }, NOW), key);
  assert.notEqual(workflowLineKey({ ...r, state: "done", endedAt: NOW }, NOW), key);
});
