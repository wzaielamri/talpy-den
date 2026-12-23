import assert from "node:assert/strict";
import { test } from "node:test";
import { demoState } from "../src/shared/demo";
import { costLine, costText, dayLabel, hasPeek, recapText, recapTitle } from "../src/shared/model";
import type { ChatStats } from "../src/shared/types";

const NOW = new Date(2026, 9, 18, 15, 0).getTime();
const MIN = 60000;

test("days read as local weekdays and dates", () => {
  assert.equal(dayLabel("2026-10-15"), "Thu 15 Oct");
  assert.equal(dayLabel("2026-10-18"), "Sun 18 Oct");
});

const recap: ChatStats = {
  prompts: 3,
  toolCalls: 278,
  tools: [["Bash", 236], ["Read", 23], ["Write", 5], ["Agent", 4], ["Edit", 4]],
  tokens: { input: 536, output: 248_717, cacheRead: 84_294_022, cacheWrite: 711_117, total: 85_254_392 },
  workedMs: 51 * MIN,
  startedAt: NOW - 62 * MIN,
  lastAt: NOW - 2 * MIN,
};

test("a chat's recap: prompts, time worked, tool calls, tokens, cost", () => {
  assert.equal(recapText(recap), "3 prompts · worked 51m · 278 tool calls (Bash 236, Read 23, Write 5) · 85.3M tokens (248.7k out)");
  assert.equal(recapText(recap, 12.4), "3 prompts · worked 51m · 278 tool calls (Bash 236, Read 23, Write 5) · 85.3M tokens (248.7k out) · $12.40 at API prices");
  assert.equal(recapText({ ...recap, prompts: 1, toolCalls: 0, tools: [], workedMs: 0, tokens: { ...recap.tokens, total: 0 } }), "1 prompt");
  const title = recapTitle(recap, NOW);
  assert.match(title, /^Started 13:58\nLast activity 14:58 \(2m ago\)\nClaude worked 51m/);
  assert.match(title, /input 536 · output 248\.7k · cache read 84\.3M · cache write 711\.1k$/);
  assert.match(recapTitle({ ...recap, startedAt: NOW - 30 * 3600000 }, NOW), /^Started Sat 17 Oct 09:00\n/);
});

test("a recap alone is something to unfold", () => {
  assert.equal(hasPeek({ peek: null, tasks: null, changes: null, stats: recap }), true);
  assert.equal(hasPeek({ peek: null, tasks: null, changes: null, stats: null }), false);
});

test("the demo has recaps", () => {
  const groups = demoState(NOW).status!.groups;
  assert.ok(groups[0].sessions.some((s) => s.stats));
});

// What another agent says a chat cost so far: its currency's own sign or code, a unit of its own after the number
test("another agent's cost of a chat, in what it counts it in", () => {
  const cases: [number, string, string][] = [[0.42, "USD", "$0.42"], [0.004, "usd", "<$0.01"], [1234.5, "EUR", "\u20ac1,234.50"], [0.3, "JPY", "<\u00a51"],
                                             [1.2, "CHF", "CHF\u00a01.20"], [12.5, "credits", "12.5 credits"], [0.001, "credits", "<0.01 credits"]];
  for (const [amount, currency, said] of cases) assert.equal(costText({ amount, currency }), said);
  assert.equal(costLine({ amount: 0.42, currency: "USD" }, "OpenCode"), "This chat cost $0.42 so far, as OpenCode counts it.");
});
