import assert from "node:assert/strict";
import { test } from "node:test";
import { demoState } from "./support/claudeState";
import {
  allGroups,
  changesTag,
  changesTitle,
  chatsNeedingYou,
  clockText,
  forecastTitle,
  forecastWarning,
  hasPeek,
  nextChatIndex,
  peekLine,
  peekTitle,
  tasksTitle,
  trackKey,
} from "../src/shared/model";
import type { LimitWindow, Session } from "../src/shared/types";

const NOW = 1_800_000_000_000;
const MIN = 60000;
const HOUR = 60 * MIN;

function chat(partial: Partial<Session>): Session {
  return { ...demoState(NOW).status!.groups[0].sessions[0], peek: null, tasks: null, changes: null, stats: null, detail: "", ...partial };
}

const peek = { activity: "Bash: npm test", prompt: "fix it", reply: "Fixed.\n\nMore.", replyLine: "Fixed.", at: NOW };

test("the peek line says what a chat does, needs or said last", () => {
  assert.deepEqual(peekLine(chat({ state: "working", peek })), { kind: "activity", text: "▸ Bash: npm test" });
  const tasks = { done: 1, total: 3, current: "Writing tests", items: [] };
  assert.deepEqual(peekLine(chat({ state: "working", peek: { ...peek, activity: "" }, tasks })), { kind: "activity", text: "▸ Writing tests" });
  assert.equal(peekLine(chat({ state: "working" })), null);
  assert.deepEqual(peekLine(chat({ state: "waiting", detail: "approve Bash: rm x", peek })), { kind: "needs", text: "approve Bash: rm x" });
  assert.deepEqual(peekLine(chat({ state: "waiting", peek })), { kind: "needs", text: "Bash: npm test" });
  assert.deepEqual(peekLine(chat({ state: "waiting", reason: "question" })), { kind: "needs", text: "Has a question for you" });
  assert.deepEqual(peekLine(chat({ state: "idle", peek })), { kind: "reply", text: "Claude: Fixed." });
  assert.deepEqual(peekLine(chat({ state: "done", detail: "All tests pass", peek })), { kind: "result", text: "All tests pass" });
  assert.deepEqual(peekLine(chat({ state: "done", peek })), { kind: "reply", text: "Claude: Fixed." });
  assert.equal(hasPeek(chat({ peek })), true);
  assert.equal(hasPeek(chat({ peek: { ...peek, prompt: "", reply: "" } })), false);
  assert.equal(hasPeek(chat({ changes: { count: 1, files: ["a.ts"] } })), true);
});

// (what a click on the line shows or hides: what the peek holds, your last prompt and its reply only where it has
// them, as an agent's chat with its plan alone has the tasks only)
test("the peek line's tooltip names what it unfolds, the reply as the chat's agent's", () => {
  const tasks = { done: 1, total: 2, current: "Fix", items: [{ subject: "Find", status: "completed" }, { subject: "Fix", status: "in_progress" }] };
  const changes = { count: 2, files: ["a.ts", "b.ts"] };
  assert.equal(peekTitle(chat({ peek }), "Claude", false), "Click to show your last prompt and Claude's reply.");
  assert.equal(peekTitle(chat({ peek, tasks }), "Claude", true), "Click to hide your last prompt, Claude's reply and the tasks.");
  assert.equal(peekTitle(chat({ peek, tasks, changes }), "Claude", false), "Click to show your last prompt, Claude's reply, the tasks and the changed files.");
  assert.equal(peekTitle(chat({ peek, changes }), "Claude", false), "Click to show your last prompt, Claude's reply and the changed files.");
  assert.equal(peekTitle(chat({ tasks }), "Gemini CLI", false), "Click to show the tasks.");
  assert.equal(peekTitle(chat({ tasks, changes }), "Gemini CLI", false), "Click to show the tasks and the changed files.");
  assert.equal(peekTitle(chat({ peek: { ...peek, prompt: "", reply: "" }, changes }), "Claude", false), "Click to show the changed files.");
  // (each part only where the panel shows it: a recap as Claude's recap, a prompt without its reply, a task list
  // with no items left out)
  const recap = { text: "Fixed the flaky test.", at: NOW };
  assert.equal(peekTitle(chat({ peek: { ...peek, prompt: "", reply: "", recap } }), "Claude", false), "Click to show Claude's recap.");
  assert.equal(peekTitle(chat({ peek: { ...peek, prompt: "", reply: "", recap }, changes }), "Claude", true), "Click to hide Claude's recap and the changed files.");
  assert.equal(peekTitle(chat({ peek: { ...peek, recap } }), "Claude", false), "Click to show Claude's recap, your last prompt and Claude's reply.");
  assert.equal(peekTitle(chat({ peek: { ...peek, reply: "" } }), "Claude", false), "Click to show your last prompt.");
  assert.equal(peekTitle(chat({ peek: { ...peek, prompt: "" } }), "Gemini CLI", false), "Click to show Gemini CLI's reply.");
  const none = { done: 0, total: 2, current: "", items: [] };
  assert.equal(peekTitle(chat({ peek, tasks: none }), "Claude", false), "Click to show your last prompt and Claude's reply.");
  assert.equal(peekTitle(chat({ tasks: none, changes }), "Claude", false), "Click to show the changed files.");
  assert.equal(peekTitle(chat({ tasks: none }), "Claude", false), "Click to show the chat's numbers.");
});

test("task and changed-file tooltips list them", () => {
  const t = { done: 1, total: 3, current: "Testing", items: [
    { subject: "Write", status: "completed" }, { subject: "Test", status: "in_progress" }, { subject: "Ship", status: "pending" }] };
  assert.equal(tasksTitle(t), "Tasks: 1 of 3 done · now: Testing\n✓ Write\n▸ Test\n○ Ship");
  const c = { count: 14, files: ["a.ts", "b.ts"] };
  assert.match(changesTitle(c), /^14 files changed:\na\.ts\nb\.ts\n…and 12 more\nClick to review them in Talpy Chat: .*VS Code's changes view\.$/);
  assert.match(changesTitle({ count: 1, files: ["a.ts"] }), /^1 file changed:\na\.ts\n/);
  assert.equal(changesTag(c), "±14");
  // (a host's chat: reviewed in Talpy Chat too, its files compared there; not marked reviewed yet: said)
  assert.doesNotMatch(changesTitle(c, "lab"), /VS Code/);
  // (another agent's: no undo or commit from here)
  assert.match(changesTitle(c, "lab", false, true), /…and 12 more\nClick to review them in Talpy Chat: each file's changes in this chat\.$/);
  assert.match(changesTitle(c, "lab", true), /\nNot marked reviewed yet \(the Review tab's Mark Reviewed\)\.$/);
});

function win(partial: Partial<LimitWindow>): LimitWindow {
  return { key: "five_hour", label: "5h", pct: 60, resetsAt: NOW + 2 * HOUR, reset: false, forecast: null, ...partial };
}

test("the forecast warns when the pace runs out before the reset", () => {
  const fast = win({ forecast: { evenPct: 60, rate: 30, atReset: 120, fullAt: NOW + 80 * MIN, basis: "hour" } });
  assert.equal(forecastWarning(fast, NOW), "5h full in 1h 20m at this pace, 40m before it resets");
  assert.equal(
    forecastTitle(fast, NOW),
    `Your pace over the last hour: 30.0% an hour.\nAt this pace it runs out at ${clockText(NOW + 80 * MIN)}, 40m before it resets.\nAn even pace through the window would be at 60% by now (the mark).`,
  );
  const slow = win({ forecast: { evenPct: 60, rate: 5.25, atReset: 70.5, fullAt: null, basis: "window" } });
  assert.equal(forecastWarning(slow, NOW), "");
  assert.match(forecastTitle(slow, NOW), /^Your pace in this window so far: 5\.3% an hour\.\nAt this pace: about 71% when it resets \(the faded part of the bar\)\.\n/);
  // a full window: nothing about where it would be
  assert.equal(forecastTitle(win({ pct: 100, forecast: slow.forecast }), NOW).split("\n").length, 2);
  assert.equal(forecastWarning(win({ reset: true, forecast: fast.forecast }), NOW), "");
  assert.equal(forecastTitle(win({}), NOW), "");
});

test("the shortcut goes to the chat waiting longest, then to finished ones you haven't seen", () => {
  const s = demoState(NOW);
  const groups = allGroups(s.status, s.hosts);
  const g = groups[0];
  const waiting = g.sessions.find((x) => x.state === "waiting")!,
    done = g.sessions.find((x) => x.state === "done")!;
  const extra: Session[] = [
    { ...waiting, key: "w-old", sessionId: "w-old", chatId: "w-old", name: "older wait", since: NOW - 20 * MIN },
    { ...done, key: "f-1", sessionId: "f-1", chatId: "f-1", name: "finished first", state: "done" },
    { ...done, key: "f-2", sessionId: "f-2", chatId: "f-2", name: "finished last", state: "idle" },
  ];
  groups[0] = { ...g, sessions: [...g.sessions, ...extra] };
  const host = groups[1];
  const unseen = new Map([
    [trackKey(extra[1]), NOW - 5 * MIN],
    [trackKey(extra[2]), NOW - MIN],
    ["gone|x", NOW],
  ]);
  const list = chatsNeedingYou(groups, unseen);
  assert.deepEqual(list.map((c) => c.session.name), ["older wait", "Release notes for 2.0", "finished last", "finished first"]);
  assert.equal(trackKey(host.sessions[0], host.host), `ssh:build-server|${host.sessions[0].profileDir}/demo-4`);
  assert.equal(nextChatIndex(list, null, NOW), 0);
  assert.equal(nextChatIndex(list, { id: list[0].id, at: NOW - 10000 }, NOW), 1);
  assert.equal(nextChatIndex(list, { id: list[3].id, at: NOW - 10000 }, NOW), 0, "round and round");
  assert.equal(nextChatIndex(list, { id: list[1].id, at: NOW - 60000 }, NOW), 0, "a while later: from the top");
  assert.equal(nextChatIndex([], null, NOW), -1);
  // the last one opened is seen, off the list: on to the first the round hasn't gone to, else the top again
  const left = list.filter((c) => c !== list[2]), last = { id: list[2].id, at: NOW - 10000 };
  assert.equal(nextChatIndex(left, last, NOW, undefined, new Set(list.slice(0, 3).map((c) => c.id))), 2);
  assert.equal(nextChatIndex(left, last, NOW, undefined, new Set(list.map((c) => c.id))), 0);
});
