// Chats a usage limit stopped, Claude's recaps, permission modes and plans:
// how the model reads the backend's new fields, and the notices when a limit
// resets.
import assert from "node:assert/strict";
import { test } from "node:test";
import { demoState } from "./support/claudeState";
import {
  countStates,
  findPlan,
  moveTargets,
  hasPeek,
  headlineText,
  modeText,
  peekLine,
  stateText,
  stopText,
  summaryText,
  toLocalClock,
} from "../src/shared/model";
import type { Group, Session, Status, Stop } from "../src/shared/types";
import { mergeChanges, TransitionTracker } from "../src/transitions";

const NOW = 1_800_000_000_000;
const MIN = 60000;
const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30 };

function limit(over = false, resetsAt: number | null = NOW + 41 * MIN): Stop {
  return { kind: "limit", window: "five_hour", text: "You've hit your session limit · resets 4:10pm", at: NOW - 10 * MIN, resetsAt, over };
}

function chat(partial: Partial<Session>): Session {
  const base = demoState(NOW).status!.groups[0].sessions[0];
  return { ...base, key: "c1", sessionId: "c1", chatId: "c1", state: "idle", agents: null, tasks: null, ...partial };
}

function account(id: string, shareProfile: string, pct: number | null, profileKeys = [shareProfile]): Group {
  const g = demoState(NOW).status!.groups[0];
  return {
    ...g,
    id,
    title: id,
    shareProfile,
    profileKeys,
    limits: pct === null ? null : { updatedAt: NOW, windows: [{ key: "five_hour", label: "5h", pct, resetsAt: NOW + 3600000, reset: false }] },
  };
}

test("a chat a usage limit stopped: its state, its line, when the limit resets", () => {
  const s = chat({ stopped: limit() });
  assert.equal(stateText(s, NOW), "Limit · resets in 41m");
  assert.deepEqual(peekLine(s), { kind: "stopped", text: "You've hit your session limit · resets 4:10pm" });
  assert.equal(stateText(chat({ stopped: limit(false, NOW + 30000) }), NOW), "Limit · resets in <1m");
  assert.equal(stateText(chat({ stopped: limit(false, null) }), NOW), "Hit a usage limit");
  const freed = chat({ stopped: limit(true, null) });
  assert.equal(stateText(freed, NOW), "Limit reset · go on");
  assert.equal(stateText({ ...freed, stopped: { ...freed.stopped!, moved: true } }, NOW), "Moved · go on");
  assert.match(peekLine(freed)!.text, /has reset/);
  assert.equal(stateText(chat({ stopped: { kind: "login", window: null, text: "Login expired · Please run /login", at: NOW } }), NOW), "Login expired");
  assert.match(stopText({ kind: "login", window: null, text: "", at: null }), /login expired/i);
});

test("a chat the network blocked, or a Claude Code too old for its model: not a usage limit, nor the login", () => {
  const network: Stop = { kind: "network", window: null, text: "API Error: 403 Attention Required! | Cloudflare", at: NOW, resetsAt: null, over: false };
  assert.equal(stateText(chat({ stopped: network }), NOW), "Network blocked");
  assert.deepEqual(peekLine(chat({ stopped: network })), { kind: "stopped",
    text: "Blocked before it reached Anthropic (Cloudflare 403): a VPN or network issue, not your login. Tell it to go on later; Keep Going retries it." });
  const old = (text: string): Stop => ({ kind: "update", window: null, text, at: NOW, resetsAt: null, over: false });
  const model = old("API Error: Claude Code 2.1.168 does not support this model; version 2.1.280 or newer is required");
  assert.equal(stateText(chat({ stopped: model }), NOW), "Needs a Claude update");
  assert.equal(stopText(model), "Claude Code is too old for this model (it needs 2.1.280 or newer): update it (claude update), then tell it to go on.");
  assert.equal(stopText(old("API Error: 400 Claude Code version 2.1.280 or newer is required. Run 'claude update'")),
               "Claude Code is too old for this model (it needs 2.1.280 or newer): update it (claude update), then tell it to go on.");
  assert.equal(stopText(old("API Error: refused")), "Claude Code is too old for this model: update it (claude update), then tell it to go on.");
  assert.equal(stopText(old("API Error: Claude Code 2.1.168 is older than the minimum version required by your organization's policy")),
               "Claude Code is older than your organization allows: update it (claude update), then tell it to go on.");
  // (neither waits for a usage limit)
  assert.deepEqual(countStates([{ ...demoState(NOW).status!.groups[0], sessions: [chat({ stopped: network }), chat({ key: "c2", chatId: "c2", stopped: model })] }]),
                   { waiting: 0, working: 0, idle: 2, done: 0, limit: 0 });
});

test("a chat that waits for its limit doesn't count as your turn, nor as done", () => {
  const stopped = chat({ stopped: limit() });
  const g = { ...demoState(NOW).status!.groups[0], sessions: [stopped, chat({ key: "c2", chatId: "c2" }), { ...stopped, key: "c3", chatId: "c3", state: "done" as const }] };
  const counts = countStates([g]);
  assert.deepEqual(counts, { waiting: 0, working: 0, idle: 1, done: 0, limit: 2 });
  assert.equal(summaryText(counts), "1 idle · 2 at the usage limit");
  assert.equal(headlineText({ status: demoState(NOW).status, errorText: "" }, counts), "Your turn in 1 chat");
  assert.equal(headlineText({ status: demoState(NOW).status, errorText: "" }, { ...counts, idle: 0 }), "2 chats wait for their usage limit");
  // once the limit reset, it's your turn again
  assert.equal(countStates([{ ...g, sessions: [chat({ stopped: limit(true, null) })] }]).idle, 1);
});

test("Claude's recap is the line of an idle chat, after what stopped it and a job's result", () => {
  const recap = { text: "You asked me to fix it; it's fixed.\nNext step: say whether to open a pull request.", at: NOW };
  const peek = { activity: "", prompt: "fix it", reply: "Fixed.", replyLine: "Fixed.", at: NOW, recap };
  assert.deepEqual(peekLine(chat({ peek })), { kind: "recap", text: "Recap: You asked me to fix it; it's fixed." });
  assert.equal(peekLine(chat({ peek, stopped: limit() }))!.kind, "stopped");
  assert.equal(peekLine(chat({ peek, state: "done", detail: "All good" }))!.kind, "result");
  assert.equal(peekLine(chat({ peek: { ...peek, recap: null } }))!.kind, "reply");
  assert.ok(hasPeek({ peek: { ...peek, prompt: "", reply: "" }, tasks: null, changes: null }));
});

test("where a chat can move: the most room first by each account's fullest limit, unknown ones, full ones, those not signed in last", () => {
  const week = (g: Group, key: string, pct: number) => ({ ...g, limits: { ...g.limits!, windows: [...g.limits!.windows, { key, label: "7d", pct, resetsAt: null, reset: false }] } });
  const roomy = account("personal", ".claude-personal", 40);
  const weekly = week(account("spare", ".claude-spare", 10), "seven_day", 80);
  const opus = week(account("opus", ".claude-opus", 20), "seven_day_opus", 100);
  const unknown = account("new", ".claude-new", null);
  const out = { ...account("out", ".claude-out", 0), loggedOut: true };
  const told = (model: string | null) => moveTargets({ model }, [out, opus, unknown, weekly, roomy]).map((t) => [t.group.title, t.fullest?.key, t.fullest?.pct]);
  assert.deepEqual(told("Opus 4.5"), [["personal", "five_hour", 40], ["spare", "seven_day", 80], ["new", undefined, undefined], ["opus", "seven_day_opus", 100], ["out", "five_hour", 0]]);
  assert.deepEqual(told("Sonnet 5")[0], ["opus", "five_hour", 20], "a weekly limit of another model's doesn't count");
  assert.deepEqual(told(null).map((t) => t[0]), told("Opus 4.5").map((t) => t[0]), "a model not known: every limit counts");
});

test("permission modes as their tags say them", () => {
  assert.equal(modeText("plan"), "Plan mode");
  assert.equal(modeText("bypassPermissions"), "Bypass permissions");
  assert.equal(modeText("default"), "Manual mode");
  assert.equal(modeText(undefined), "");
  assert.equal(modeText("somethingNew"), "somethingNew");
});

test("a plan the page names is the extension's own, found by account and key", () => {
  const state = demoState(NOW);
  const found = findPlan(state.status, state.hosts, undefined, "demo-personal", "demo-plan-1");
  assert.equal(found?.plan.title, "Release 2.0");
  assert.equal(found?.group.id, "demo-personal");
  assert.equal(findPlan(state.status, state.hosts, undefined, "demo-personal", "nope"), null);
  assert.equal(findPlan(state.status, state.hosts, "build-server", "demo-personal", "demo-plan-1"), null);
  assert.equal(findPlan(state.status, state.hosts, 7, "demo-personal", "demo-plan-1"), null);
});

test("a host's stops, recaps and plans come onto this computer's clock", () => {
  const g = demoState(NOW).status!.groups[0];
  const status: Status = {
    ...demoState(NOW).status!,
    groups: [
      {
        ...g,
        sessions: [chat({ stopped: limit(), peek: { activity: "", prompt: "", reply: "", replyLine: "", at: NOW, recap: { text: "r", at: NOW } } })],
        recent: [{ ...g.recent[0], stopped: limit(), recap: { text: "r", at: NOW } }],
      },
    ],
  };
  const shifted = toLocalClock(status, 60000).groups[0];
  assert.equal(shifted.sessions[0].stopped!.resetsAt, NOW + 41 * MIN + 60000);
  assert.equal(shifted.sessions[0].peek!.recap!.at, NOW + 60000);
  assert.equal(shifted.recent[0].stopped!.at, NOW - 10 * MIN + 60000);
  assert.equal(shifted.plans![0].updatedAt, g.plans![0].updatedAt + 60000);
});

test("a notice when the limit that stopped chats resets: once, per account", () => {
  const t = new TransitionTracker();
  const g = (over: boolean) => [{ ...demoState(NOW).status!.groups[0], sessions: [chat({ name: "Parser", stopped: limit(over, over ? null : NOW + MIN) })] }];
  assert.deepEqual(t.limitResets("", g(false), undefined, OPTS).notices, []); // the first poll only learns
  assert.deepEqual(t.limitResets("", g(false), undefined, OPTS).notices, []);
  const freed = t.limitResets("", g(true), undefined, OPTS);
  assert.equal(freed.notices.length, 1);
  assert.equal(freed.notices[0].title, "personal: the usage limit reset");
  assert.equal(freed.notices[0].body, "Parser can go on");
  assert.equal(freed.notices[0].kind, "reset"); // (its own kind: no Reply… to the first chat only)
  assert.equal(freed.sound, "done");
  assert.deepEqual(freed.petEvents.map((e) => e.kind), ["reset"]);
  assert.deepEqual(t.limitResets("", g(true), undefined, OPTS).notices, []); // once
  // with "finished" notifications off: the pet cheers, no notice
  const quiet = new TransitionTracker();
  quiet.limitResets("ssh:lab", g(false), "lab", OPTS);
  const r = quiet.limitResets("ssh:lab", g(true), "lab", { ...OPTS, notifyDone: false });
  assert.deepEqual([r.notices.length, r.petEvents.length], [0, 1]);
  // merged with the other changes of a poll: the more urgent sound wins
  assert.equal(mergeChanges({ notices: [], petEvents: [], sound: "waiting", finished: [] }, freed).sound, "waiting");
});
