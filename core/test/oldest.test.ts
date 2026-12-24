// Allow and Deny the Oldest Prompt (oldest.ts): whose prompt they answer, and with what. Claude's alone: pane.py's
// tests (test_pane.py), the command run by a session: session.core.test.ts.

import assert from "node:assert/strict";
import { test } from "node:test";
import { answerOldest, oldestAsk } from "../src/oldest";
import { demoState } from "../src/shared/demo";
import type { ChatRef, Group, PermissionAsk } from "../src/shared/types";

const NOW = 1_800_000_000_000;
const base = demoState(NOW).status!.groups[0];
const group = (...rows: object[]): Group => ({ ...base, sessions: rows.map((r) => ({ ...base.sessions[0], held: undefined, permission: null, ...r })) }) as Group;
const options: PermissionAsk["options"] = [{ id: "all", label: "Always", kind: "allow_always" }, { id: "y", label: "Yes, run it", kind: "allow_once" }, { id: "n", label: "No", kind: "reject_once" }];
const asks = (name: string, ago: number, more: object = {}, choices = options) => ({
  name, key: name, chatId: name, sessionId: name, entrypoint: "acp", agent: "acp:gemini", agentName: "Gemini CLI", state: "waiting", reason: "permission", since: NOW - ago,
  permission: { tool: "execute", line: `Run ${name}`, command: name, file: "", diff: [], always: "", request: `ask-${name}`, answer: "acp", options: choices }, ...more,
});
const HOLD = { kind: "snooze", at: NOW, until: null, said: "00000001", ask: null };

function run(ask: ReturnType<typeof oldestAsk>, decision: "allow" | "deny", claude: Record<string, unknown> = { ok: false, none: true, message: "No chat waits for a permission" }) {
  const args: string[][] = [], answered: [string, string | null, string?][] = [], opened: ChatRef[] = [];
  const agents = { answer: (id: string, option: string | null, _answers: unknown, of: ChatRef) => (answered.push([id, option, `${of.host}/${of.chatId}`]), { ok: true, message: "" }) };
  const done = answerOldest(ask, decision, { pane: async (a) => (args.push(a), claude), agents: agents as never, open: (c) => void opened.push(c) });
  return done.then((said) => ({ said, args, answered, opened }));
}

test("the chat that has waited longest is answered, whatever its agent, with its own plain choice", async () => {
  const agents = new Map([["", [group(asks("a", 60_000))]], ["lab", [group(asks("b", 90_000), asks("aside", 200_000, { held: HOLD }))]]]);
  const ask = oldestAsk([group({ held: HOLD, permission: { request: "r-held" } }, { permission: { request: "r-2" } })], agents, NOW);
  const allow = await run(ask, "allow");
  assert.deepEqual(allow.args, [["--oldest", "allow", "--before", String(NOW - 90_000), "--skip", "r-held"]], "Claude's only where it has waited longer, none put aside");
  assert.deepEqual([allow.answered, allow.said, allow.opened], [[["ask-b", "y", "lab/b"]], { ok: true, message: "b: Yes, run it · Run b" }, []]);
  assert.deepEqual((await run(ask, "deny")).answered, [["ask-b", "n", "lab/b"]]);
  // Claude's has waited longer: answered there, the agent's left (one that failed to go, too)
  for (const claude of [{ ok: true, message: "fix: Allowed" }, { ok: false, message: "It asks something else now" }]) {
    const r = await run(ask, "allow", claude);
    assert.deepEqual([r.answered, r.said], [[], claude]);
  }
});

test("an agent's prompt with no single choice of the kind is opened to look at, never answered", async () => {
  for (const choices of [options!.filter((o) => o.kind !== "allow_once"), [...options!, { id: "y2", label: "Yes, in a sandbox", kind: "allow_once" as const }]]) {
    const r = await run(oldestAsk([], new Map([["lab", [group(asks("b", 90_000, {}, choices))]]]), NOW), "allow");
    assert.deepEqual([r.answered, r.opened.map((c) => [c.name, c.host]), r.said.ok], [[], [["b", "lab"]], false]);
    assert.match(r.said.message, /^b has waited longest, but Gemini CLI offers no single choice/);
  }
});

test("a prompt that just came and a question are said, not answered", async () => {
  const of = (...rows: object[]) => oldestAsk([], new Map([["", [group(...rows)]]]), NOW);
  const question = asks("q", 90_000, { reason: "question" });
  assert.deepEqual((await run(of(asks("new", 500), question), "allow")).said, { ok: false, message: "A prompt just came: look at it first" });
  // (it waited behind another of its chat's prompts, answered a moment ago: its row shows it only since)
  const behind = (ago: number) => asks("b", 90_000, { permission: { ...asks("b", 0).permission, frontAt: NOW - ago } });
  assert.deepEqual((await run(of(behind(500)), "allow")).said, { ok: false, message: "A prompt just came: look at it first" });
  assert.deepEqual((await run(of(behind(5000)), "allow")).answered, [["ask-b", "y", "undefined/b"]]);
  assert.deepEqual((await run(of(question), "allow")).said, { ok: false, message: "A question waits: answer it in its chat" });
  assert.deepEqual((await run(of(), "allow")).said, { ok: false, message: "No chat waits for a permission" });
  assert.deepEqual((await run(of(question, asks("a", 5000)), "allow")).answered, [["ask-a", "y", "undefined/a"]]);
});
