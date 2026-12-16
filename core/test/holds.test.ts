// Chats you put aside while they needed you (the chat menu's Mark as done and Snooze; holds.ts, model.ts shownState,
// needsYou, holdNow): while the chat waits as it did then, it counts as done or snoozed everywhere (the counts, the
// chat that needs you, Focus, the status item's state, notifications), its session's own state kept; once it changes
// or its snooze ends, it needs you again and its mark is cleared (that hold only), with no new sound.

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, test } from "node:test";
import type { Backend } from "../src/agents/claudeCode/backend";
import { Dashboard } from "../src/dashboard";
import { applyHolds, holdKey } from "../src/holds";
import type { Notifier } from "../src/notify";
import { chatMenu, isChatAct, type ChatMenuFacts } from "../src/shared/chatMenu";
import { demoState } from "../src/shared/demo";
import { chatsNeedingYou, clockText, countStates, firstWaiting, focusLists, holdNow, holdSaid, needsYou, overallState, peekLine, shownState, snoozeUntil,
         stateText } from "../src/shared/model";
import type { ChatHold, ChatMark, Group, HostState, Session, Status } from "../src/shared/types";
import type { Changes } from "../src/transitions";
import { FakeHost } from "./fakeHost";
import { FakeEditor } from "./support/fakePorts";

const NOW = 1_800_000_000_000;
const MIN = 60_000;

const saved = { HOME: process.env.HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME };
let home = "";
before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-holds-"));
  process.env.HOME = home;
  process.env.XDG_CACHE_HOME = path.join(home, ".cache");
});
after(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(home, { recursive: true, force: true });
});

const base = demoState(NOW).status!;
const row = (id: string, state: Session["state"], more: Partial<Session> = {}): Session => ({
  ...base.groups[0].sessions[0], key: `.claude/${id}/live`, chatId: id, sessionId: id, name: id, state, since: NOW - 10 * MIN, reason: "",
  detail: state === "waiting" ? "Shall I fast-forward main?" : "", stopped: null, permission: null, overlaps: [], pid: 4242,
  peek: { activity: "", prompt: "Merge it", reply: "Shall I fast-forward main?", replyLine: "Shall I fast-forward main?", at: NOW - 10 * MIN },
  ...more,
});
const groupOf = (sessions: Session[], more: Partial<Group> = {}): Group => ({ ...base.groups[0], sessions, ...more });
const holdOf = (s: Session, kind: ChatHold["kind"], until: number | null = null, at = NOW - MIN): ChatHold =>
  ({ kind, at, until, said: holdSaid(s), ask: s.permission?.toolUse ?? null });
const statusOf = (at: number, sessions: Session[], marks: ChatMark[] = []): Status =>
  ({ ...structuredClone(base), generatedAt: at, queue: [], keep: [], groups: [groupOf(sessions)], marks });

test("a chat you put aside counts as it shows: done or snoozed, not needing you; its own state kept", () => {
  const asks = row("asks", "waiting");
  const done = { ...row("done-by-you", "waiting"), held: holdOf(row("done-by-you", "waiting"), "done") };
  const later = { ...row("later", "waiting"), held: holdOf(row("later", "waiting"), "snooze", NOW + 2 * 3_600_000) };
  const groups = [groupOf([asks, done, later])];
  assert.deepEqual(countStates(groups), { waiting: 1, working: 0, idle: 1, done: 1, limit: 0 });
  assert.deepEqual([shownState(done), shownState(later), done.state, later.state], ["done", "idle", "waiting", "waiting"]);
  assert.deepEqual([needsYou(asks), needsYou(done), needsYou(later)], [true, false, false]);
  assert.deepEqual(chatsNeedingYou(groups, new Map()).map((c) => c.session.name), ["asks"], "the chat that needs you");
  assert.equal(firstWaiting(groups)?.session.name, "asks");
  assert.deepEqual(focusLists(groups).needs.map((i) => i.session.name), ["asks"], "Focus");
  assert.deepEqual(focusLists(groups).rest, { idle: 1, done: 1, limit: 0 });
  // none needs you: the window's state is idle, not waiting (the status item, the tray's icon)
  const aside = [groupOf([done, later])];
  assert.equal(overallState(aside, countStates(aside)), "idle");
  // its words: marked done (since you marked it), snoozed till when; what it asked, as what it said last
  assert.equal(stateText(done, NOW), "Marked done · 1m");
  assert.equal(stateText(later, NOW), `Snoozed till ${clockText(NOW + 2 * 3_600_000)}`);
  assert.equal(stateText({ ...later, held: { ...later.held!, until: null } }, NOW), "Snoozed until it changes");
  assert.deepEqual(peekLine(done), { kind: "result", text: "Shall I fast-forward main?" });
  assert.deepEqual(peekLine(asks)?.kind, "needs");
});

test("a hold holds while the chat waits as it did; it goes on, says or asks something new: changed; a snooze's time: ended", () => {
  const s = row("c1", "waiting", { permission: { tool: "Bash", line: "Bash: git push", command: "git push", file: "", diff: [], always: "", request: null, toolUse: "toolu_01A", answer: "hook" } });
  const hold = holdOf(s, "snooze", NOW + MIN);
  assert.equal(holdNow(hold, s, NOW), "on");
  assert.equal(holdNow(hold, { ...s, permission: { ...s.permission!, request: "r2" } }, NOW), "on", "the hook's request came later: the same ask");
  assert.equal(holdNow(hold, { ...s, state: "working" }, NOW), "changed", "answered: it went on");
  assert.equal(holdNow(hold, { ...s, state: "done" }, NOW), "changed", "its turn ended");
  assert.equal(holdNow(hold, { ...s, detail: "Shall I push too?" }, NOW), "changed", "it asks something else");
  assert.equal(holdNow(hold, { ...s, peek: { ...s.peek!, replyLine: "Done. Shall I push?" } }, NOW), "changed", "it said something new");
  assert.equal(holdNow(hold, { ...s, permission: { ...s.permission!, toolUse: "toolu_01B" } }, NOW), "changed", "another permission");
  assert.equal(holdNow(hold, s, NOW + MIN), "ended", "its time came");
  assert.equal(holdNow({ ...hold, kind: "done", until: null }, s, NOW + 30 * 24 * 60 * MIN), "on", "marked done: no time ends it");
  // Snooze's choices: in 1 hour, in 3 hours, tomorrow at 9:00 here, until it changes
  const at = new Date(2026, 11, 2, 14, 30);
  assert.equal(snoozeUntil("1h", at), at.getTime() + 3_600_000);
  assert.equal(snoozeUntil("3h", at), at.getTime() + 3 * 3_600_000);
  assert.equal(snoozeUntil("tomorrow", at), new Date(2026, 11, 3, 9, 0).getTime());
  assert.equal(snoozeUntil("change", at), null);
});

// What a chat had said, as a word: the backend hashes it the same way (talpy_den.py hold_said, for the jobs file), so
// these vectors are asserted to the same values in tests/test_talpy_den.py (HoldPortTests): over UTF-16 code units
// (an emoji is two, a lone surrogate one), a missing peek or field as ""
const HOLD_SAID_VECTORS: [Pick<Session, "detail" | "peek">, string][] = [
  [{ peek: null, detail: "" }, "878f5675"],
  [{ peek: { activity: "", prompt: "Merge it", reply: "", replyLine: "Shall I fast-forward main?", at: null }, detail: "Shall I fast-forward main?" }, "ffc9e192"],
  [{ peek: { activity: "", prompt: "Café crème, s’il vous plaît", reply: "", replyLine: "Voilà: déjà fait", at: null }, detail: "" }, "9c56a05b"],
  [{ peek: { activity: "", prompt: "Ship it 🚀", reply: "", replyLine: "Done ✅", at: null }, detail: "Bash: rm -rf build 🧹" }, "516f1a33"],
  [{ detail: "Allow Bash?" }, "ef956509"],
  [{ peek: { activity: "", prompt: "\ud83d", reply: "", replyLine: "", at: null }, detail: "" }, "a6f612a4"],
];

test("what a chat had said, as a word: the same as the backend's (shared vectors)", () => {
  for (const [s, said] of HOLD_SAID_VECTORS) assert.equal(holdSaid(s), said, JSON.stringify(s));
});

test("holds go on the rows as the status comes in: by chat (a moved chat's new id), the stale ones to clear, the next end", () => {
  const asks = row("asks", "waiting");
  const done = row("done-by-you", "waiting");
  const later = row("later", "waiting");
  const moved = row("new-id", "waiting", { sessionId: "new-id", movedFrom: { id: "old-id", at: NOW - 5 * MIN } });
  const answered = row("answered", "working");
  const marks: ChatMark[] = [
    { chat: "done-by-you", hold: holdOf(done, "done") },
    { chat: "later", hold: holdOf(later, "snooze", NOW + 3 * MIN) },
    { chat: "new-id", hold: holdOf(moved, "done") }, // (talpy_den.py lists a moved chat's mark under its new id)
    { chat: "answered", hold: holdOf(row("answered", "waiting"), "done") },
    { chat: "asks", host: "lab", hold: holdOf(asks, "done") }, // (a host's chat of that id is another chat)
  ];
  const groups = [groupOf([asks, done, later, moved, answered])];
  const { stale, next } = applyHolds(groups, "", marks, NOW, new Set());
  assert.deepEqual(groups[0].sessions.map((s) => [s.name, s.held?.kind ?? null]),
                   [["asks", null], ["done-by-you", "done"], ["later", "snooze"], ["new-id", "done"], ["answered", null]]);
  assert.deepEqual(stale, [{ chat: "answered", host: "", at: NOW - MIN }], "answered since: its mark to clear");
  assert.equal(next, NOW + 3 * MIN, "the snooze's end");
  // rows put aside go after the ones that need you
  const order = [groupOf([done, asks])];
  applyHolds(order, "", marks, NOW, new Set());
  assert.deepEqual(order[0].sessions.map((s) => s.name), ["asks", "done-by-you"]);
  // its time come: ended, its row needs you again; one asked to be cleared holds no more, whatever the status lists
  const again = applyHolds(groups, "", marks, NOW + 3 * MIN, new Set([holdKey("done-by-you", "", NOW - MIN)]));
  assert.deepEqual(groups[0].sessions.filter((s) => s.held).map((s) => s.name), ["new-id"]);
  assert.deepEqual(again.stale.map((s) => s.chat), ["later", "answered"]);
  // an SSH host's, by its host; a host's answer that failed (kept to show) clears nothing
  const there = [groupOf([row("asks", "waiting")])];
  assert.deepEqual(applyHolds(there, "lab", marks, NOW, new Set()).stale, []);
  assert.equal(there[0].sessions[0].held?.kind, "done");
  assert.deepEqual(applyHolds([groupOf([row("asks", "working")])], "lab", marks, NOW, new Set(), false).stale, []);
});

// A claude-acp chat has the id of the Claude chat it is: each is put aside by its own mark (the agent's under its profile
// and id), so a hold of one never holds the other, nor is its mark cleared as the other changes
test("holds of an agent's chat and its Claude twin of one id: each by its own mark", () => {
  const claude = row("c1", "waiting");
  const agent = row("c1", "waiting", { key: "acp||acp:claude-acp|c1", profileDir: "acp:claude-acp", agent: "acp:claude-acp", entrypoint: "acp", pid: null });
  const claudeOnly: ChatMark[] = [{ chat: "c1", hold: holdOf(claude, "done") }];
  const agentOnly: ChatMark[] = [{ chat: "acp:claude-acp|c1", hold: holdOf(agent, "done") }];
  const held = (marks: ChatMark[]) => {
    const groups = [groupOf([{ ...agent }], { id: "acp:claude-acp@", agent: "acp:claude-acp" } as Partial<Group>), groupOf([{ ...claude }])];
    const { stale } = applyHolds(groups, "", marks, NOW, new Set());
    return [groups.map((g) => g.sessions[0].held?.kind ?? null), stale];
  };
  assert.deepEqual(held(claudeOnly), [[null, "done"], []]);
  assert.deepEqual(held(agentOnly), [["done", null], []]);
  // (the agent's chat goes on: its own mark to clear, by its profile and id)
  const groups = [groupOf([{ ...agent, state: "working" as const }], { agent: "acp:claude-acp" } as Partial<Group>), groupOf([{ ...claude }])];
  assert.deepEqual(applyHolds(groups, "", [...claudeOnly, ...agentOnly], NOW, new Set()).stale, [{ chat: "acp:claude-acp|c1", host: "", at: NOW - MIN }]);
  assert.equal(groups[1].sessions[0].held?.kind, "done", "the Claude chat's hold holds");
});

test("the chat menu: Mark as done and Snooze for a chat that needs you, then the way back", () => {
  const facts = (hold: ChatMenuFacts["hold"]): ChatMenuFacts => ({
    ref: { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude", name: "Fix it", kind: "chat", pid: null },
    fresh: false, color: null, notify: true, starred: false, keep: "none", kept: null, goOnAt: null, place: "", rename: false, share: false,
    moveAccount: false, moveToClaudeCode: false, remote: null, remoteCan: false, stop: null, working: false, hide: false, remove: false, hold,
  });
  const aside = (hold: ChatMenuFacts["hold"]) => chatMenu(facts(hold), "row", "app", NOW)[1];
  const needs = aside("needs");
  assert.deepEqual(needs.map((i) => [i.label, i.act ?? null]), [["Mark as done", { act: "hold", hold: "done" }], ["Snooze", null]]);
  assert.deepEqual(needs[1].items?.map((i) => [i.label, i.act]), [
    ["For 1 hour", { act: "hold", hold: "1h" }], ["For 3 hours", { act: "hold", hold: "3h" }],
    ["Until tomorrow, 09:00", { act: "hold", hold: "tomorrow" }], ["Until it changes", { act: "hold", hold: "change" }]]);
  assert.deepEqual(aside("done").map((i) => [i.label, i.act]), [["Mark as needing me", { act: "hold", hold: "none" }]]);
  assert.deepEqual(aside("snooze").map((i) => [i.label, i.act]), [["Unsnooze", { act: "hold", hold: "none" }]]);
  assert.equal(chatMenu(facts(null), "row", "app", NOW).flat().some((i) => i.id === "hold" || i.id === "snooze"), false, "none for the rest");
  for (const ok of ["done", "1h", "3h", "tomorrow", "change", "none"]) assert.ok(isChatAct({ act: "hold", hold: ok }), ok);
  for (const bad of ["later", "", 5, undefined]) assert.equal(isChatAct({ act: "hold", hold: bad }), false, String(bad));
});

// The Dashboard: the holds of the status that comes in (this computer's, an SSH host's by this computer's marks), no
// notification for a chat put aside, its mark cleared once it changes (that hold only: --held-at), and a snooze's end
// counted at once (one timer), with no sound
test("the dashboard: a chat put aside isn't the chat that needs you, nor notified; changed, its mark is cleared", async () => {
  const fake = new FakeHost();
  const told: Changes[] = [];
  const notifier = { handle: (c: Changes) => void told.push(c), isLeader: () => false } as unknown as Notifier;
  const ran: string[][] = [];
  const asks = row("asks", "working");
  const done = row("done-by-you", "waiting");
  const hold = holdOf(done, "done");
  const statuses = [
    statusOf(NOW, [asks, done], [{ chat: "done-by-you", hold }]),
    statusOf(NOW + MIN, [row("asks", "waiting"), done], [{ chat: "done-by-you", hold }]),
    statusOf(NOW + 2 * MIN, [row("asks", "waiting"), row("done-by-you", "waiting", { detail: "Shall I push too?" })], [{ chat: "done-by-you", hold }]),
  ];
  const backend = {
    status: async () => ({ status: statuses.shift() }),
    action: async (_script: string, args: string[]) => (ran.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir")), { ok: true, message: "" }),
  } as unknown as Backend;
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  try {
    await dash.refresh();
    await dash.refresh();
    assert.deepEqual(dash.needingYou().map((c) => c.session.name), ["asks"]);
    assert.equal(countStates(dash.state().status!.groups).waiting, 1);
    assert.deepEqual(told.flatMap((c) => c.notices).map((n) => n.session.name), ["asks"], "only the chat that needs you is told");
    assert.deepEqual(ran, []);
    // it asks something else: it needs you again, and its mark (that hold) is cleared, once
    await dash.refresh();
    assert.deepEqual(dash.needingYou().map((c) => c.session.name).sort(), ["asks", "done-by-you"]);
    assert.deepEqual(ran, [["--mark", "done-by-you", "--hold", "none", "--held-at", String(hold.at)]]);
  } finally {
    dash.dispose();
  }
});

test("the dashboard: a snooze's end counts the chat again at its time, with no sound; a host's chat by its marks here", async () => {
  const fake = new FakeHost();
  const told: Changes[] = [];
  const notifier = { handle: (c: Changes) => void told.push(c), isLeader: () => false } as unknown as Notifier;
  const ran: string[][] = [];
  const now = Date.now();
  const later = row("later", "waiting");
  const there = row("there", "waiting");
  const marks: ChatMark[] = [{ chat: "later", hold: holdOf(later, "snooze", now + 300) }, { chat: "there", host: "lab", hold: holdOf(there, "snooze", now + 60 * MIN) }];
  const backend = {
    status: async () => ({ status: statusOf(now, [later], marks) }),
    hostStatus: async () => ({ ok: true, result: statusOf(now, [there]) }),
    action: async (_script: string, args: string[]) => (ran.push(args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir")), { ok: true, message: "" }),
  } as unknown as Backend;
  fake.values.set("sshHosts", ["lab"]); // (a host picked: the view lists it)
  const dash = new Dashboard(fake, new FakeEditor(), backend, notifier);
  const priv = dash as unknown as { hosts: Map<string, HostState> };
  priv.hosts.set("lab", { name: "lab", loading: false, ok: true, error: "", result: null, updatedAt: now, current: false });
  const states: number[] = [];
  const sub = dash.onState((s) => void states.push(countStates(s.status?.groups ?? []).waiting));
  try {
    await dash.refresh();
    await dash.pollHost("lab");
    const lab = dash.state().hosts.find((h) => h.name === "lab")!;
    assert.equal(lab.result!.groups[0].sessions[0].held?.kind, "snooze", "the host's chat, by the mark kept here");
    assert.deepEqual(dash.needingYou(), []);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual(dash.needingYou().map((c) => c.session.name), ["later"], "its time came: it needs you again");
    assert.equal(states[states.length - 1], 1, "told at once");
    assert.deepEqual(told.flatMap((c) => c.notices), [], "no new notification");
    assert.deepEqual(told.map((c) => c.sound).filter((s) => s), [], "no sound");
    assert.deepEqual(ran, [["--mark", "later", "--hold", "none", "--held-at", String(marks[0].hold!.at)]]);
  } finally {
    sub.dispose();
    dash.dispose();
  }
});
