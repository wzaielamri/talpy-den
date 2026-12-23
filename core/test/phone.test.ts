// What goes to your phone, and when (phone.ts): the Plasma widget's words and rules (main.qml toPhone, alertWaiting,
// turnEnded), and its sends one at a time. Who sends (the app's session that notifies, never in the demo):
// dashboard.core.test.ts.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionBus } from "../src/platform/linux/dbus";
import { pingPhones } from "../src/platform/linux/kdeConnect";
import { Phone, phoneFinishedText, phoneTexts, phoneWaitingText, type PhoneRules } from "../src/phone";
import { demoState } from "../src/shared/demo";
import type { Session, SessionState } from "../src/shared/types";
import { TransitionTracker, type Changes, type Finished } from "../src/transitions";

const NOW = 1_800_000_000_000;
const MIN = 60000;
const LIMIT = { kind: "limit" as const, window: "five_hour", text: "You've hit your session limit · resets 4am (UTC)", at: NOW };
const LOGIN = { kind: "login" as const, window: null, text: "Login expired · Please run /login", at: NOW };
const RULES: PhoneRules = { on: true, finished: true, away: true, minMs: 30000 };

const chat = (name: string, more: Partial<Session> = {}): Session => ({
  ...demoState(NOW).status!.groups[0].sessions[0], key: name, chatId: name, sessionId: name, name, state: "idle",
  detail: "", reason: "", stopped: null, permission: null, overlaps: [], cwdShort: "~/src/parser", ...more,
});
const finished = (s: Session, took: number, stop: Finished["stop"] = "", more: Partial<Finished> = {}): Finished =>
  ({ id: s.key, session: s, took, at: NOW, stop, ...more });
const changes = (more: Partial<Changes>): Changes => ({ notices: [], petEvents: [], sound: "", finished: [], ...more });

test("the texts are the widget's", () => {
  assert.equal(phoneWaitingText(chat("fix parser", { detail: "Bash: npm test" })), "Claude: fix parser needs you (Bash: npm test) · ~/src/parser");
  assert.equal(phoneWaitingText(chat("fix parser")), "Claude: fix parser needs you · ~/src/parser");
  assert.equal(phoneWaitingText(chat("fix parser"), "lab"), "Claude: fix parser · lab needs you · ~/src/parser");
  const done = chat("fix parser", { detail: "All 12 tests pass" });
  assert.equal(phoneFinishedText(finished(done, 3 * MIN)), "Claude: fix parser finished (All 12 tests pass) · took 3m");
  assert.equal(phoneFinishedText(finished(chat("fix parser"), 3 * MIN, "", { host: "lab" })), "Claude: fix parser · lab finished · took 3m");
  assert.equal(phoneFinishedText(finished(chat("fix parser", { reason: "failed" }), 75 * MIN)), "Claude: fix parser failed · took 1h 15m");
  assert.equal(phoneFinishedText(finished(chat("fix parser", { reason: "stopped" }), MIN)), "Claude: fix parser was stopped · took 1m");
  assert.equal(phoneFinishedText(finished(chat("fix parser", { stopped: LIMIT, detail: "Running tests" }), 2 * MIN, "limit")),
               "Claude: fix parser hit the usage limit (You've hit your session limit · resets 4am (UTC)) · took 2m");
  assert.equal(phoneFinishedText(finished(chat("fix parser", { stopped: LOGIN }), 2 * MIN, "login")),
               "Claude: fix parser stopped, the login expired (Login expired · Please run /login) · took 2m");
  const network = { ...LOGIN, kind: "network" as const, text: "API Error: 403 Attention Required! | Cloudflare" };
  assert.equal(phoneFinishedText(finished(chat("fix parser", { stopped: network }), 2 * MIN, "network")),
               "Claude: fix parser stopped, the network blocked it (API Error: 403 Attention Required! | Cloudflare) · took 2m");
});

// (a NUL can't be in a program's arguments: such a text wouldn't go at all, and Node's message quotes it)
test("a text's control characters go as spaces", () => {
  assert.equal(phoneWaitingText(chat("fix\u0000parser", { detail: "Bash: a\nb\tc" })), "Claude: fix parser needs you (Bash: a b c) · ~/src/parser");
  assert.equal(phoneFinishedText(finished(chat("fix\u001bparser\u007f"), 3 * MIN)), "Claude: fix parser  finished · took 3m");
});

// (a prompt's command with a right-to-left override: written out, as on its row)
test("what hides or reorders text in what a chat asks goes as its escape", () => {
  assert.equal(phoneWaitingText(chat("fix parser", { detail: "Bash: rm x \u202e# tset" })), "Claude: fix parser needs you (Bash: rm x \\u202e# tset) · ~/src/parser");
});

test("nothing while not away, or with the setting off", () => {
  const s = chat("fix parser");
  const some = changes({ alerts: [{ id: s.key, session: s }], finished: [finished(s, 5 * MIN)] });
  assert.equal(phoneTexts(some, RULES).length, 2);
  assert.deepEqual(phoneTexts(some, { ...RULES, away: false }), [], "not away (long enough)");
  assert.deepEqual(phoneTexts(some, { ...RULES, on: false }), [], "Phone while away off, Phone finished on");
});

test("a finished turn only with phoneFinished and long enough", () => {
  const waits = chat("waits", { detail: "Bash: ls" });
  const list = [finished(chat("long"), 30000), finished(chat("short"), 29999), finished(chat("cut", { stopped: LIMIT }), 5000, "limit"),
                finished(chat("limit", { stopped: LIMIT }), MIN, "limit")];
  const c = changes({ alerts: [{ id: waits.key, session: waits, host: "lab" }], finished: list });
  assert.deepEqual(phoneTexts(c, { ...RULES, finished: false }), ["Claude: waits · lab needs you (Bash: ls) · ~/src/parser"]);
  assert.deepEqual(phoneTexts(c, RULES), ["Claude: waits · lab needs you (Bash: ls) · ~/src/parser", "Claude: long finished · took 1m",
                                         `Claude: limit hit the usage limit (${LIMIT.text}) · took 1m`],
                   "a turn shorter than Notify done min seconds isn't sent, one a limit stopped neither (the widget's long)");
});

test("a chat with Notify me off: nothing", () => {
  const rows = (at: number, list: [string, SessionState, object?][]) => {
    const g = demoState(NOW).status!.groups[0];
    return [{ ...g, sessions: list.map(([name, state, more]) => ({ ...chat(name), state, since: at, ...more })) }];
  };
  const texts = (quiet: (chat: string) => boolean) => {
    const t = new TransitionTracker();
    const opts = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30, quiet };
    t.track("", rows(NOW, [["waits", "working"], ["done", "working"], ["stopped", "working"]]), NOW, undefined, opts);
    const c = t.track("", rows(NOW + 2 * MIN, [["waits", "waiting"], ["done", "idle"], ["stopped", "idle", { stopped: LIMIT }]]),
                      NOW + 2 * MIN, undefined, opts);
    return phoneTexts(c, RULES);
  };
  assert.deepEqual(texts(() => false).length, 3, "Notify me on: each one");
  assert.deepEqual(texts(() => true), [], "waiting, finished or stopped: none");
});

test("sends go one at a time, in order; a failure is logged once, never the text", async () => {
  const sent: [string, string][] = [];
  const logged: string[] = [];
  const answers: ((r: { ok: boolean; message: string }) => void)[] = [];
  let running = 0;
  let most = 0;
  const phone = new Phone((text, device) => {
    sent.push([text, device]);
    most = Math.max(most, ++running);
    return new Promise((resolve) => answers.push((r) => (running--, resolve(r))));
  }, (m) => logged.push(m));
  const answer = async (r: { ok: boolean; message: string }) => {
    answers.shift()!(r);
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  phone.tell(["text-1", "text-2"], "abc");
  phone.tell(["text-3"], "");
  assert.deepEqual(sent, [["text-1", "abc"]], "one at a time");
  await answer({ ok: false, message: "Pixel isn't reachable (is it on the same network?)" });
  await answer({ ok: false, message: "Pixel isn't reachable (is it on the same network?)" });
  await answer({ ok: false, message: "jump.py: couldn't send text-3" });
  assert.deepEqual(sent, [["text-1", "abc"], ["text-2", "abc"], ["text-3", ""]], "in order, each with its phone");
  assert.equal(most, 1);
  assert.deepEqual(logged, ["phone: Pixel isn't reachable (is it on the same network?)", "phone: KDE Connect couldn't send it"],
                   "once per failure, and never what was sent (a failure that says it isn't logged as it says it)");
  phone.tell(["text-4"], "");
  await answer({ ok: true, message: "Sent to Pixel" });
  phone.tell(["text-5"], "");
  await answer({ ok: false, message: "Pixel isn't reachable (is it on the same network?)" });
  assert.equal(logged.length, 3, "after one that went, a failure is said again");
  assert.ok(logged.every((m) => !m.includes("text-")));
  phone.tell(["text-6"], "");
  phone.dispose();
  phone.tell(["text-7"], "");
  await answer({ ok: true, message: "Sent to Pixel" });
  assert.deepEqual(sent.map(([text]) => text), ["text-1", "text-2", "text-3", "text-4", "text-5", "text-6"], "disposed: nothing more");
  // (a phone KDE Connect takes long to answer, while many chats change: the newest 20 wait, not every one since)
  const slow = new Phone((text) => (sent.push([text, ""]), new Promise((resolve) => answers.push(resolve))), () => undefined);
  sent.length = 0;
  slow.tell(["sent first"], "");
  slow.tell(Array.from({ length: 30 }, (_, i) => `slow-${i}`), "");
  while (answers.length) await answer({ ok: true, message: "Sent" });
  assert.deepEqual(sent.map(([text]) => text), ["sent first", ...Array.from({ length: 20 }, (_, i) => `slow-${i + 10}`)]);
});

// A send that throws (spawn refuses an argument: Node's message quotes it, escaped, so includes() can't find the text
// in it): logged as KDE Connect couldn't send it, never what it says
test("a send that throws is logged without its message", async () => {
  const logged: string[] = [];
  const phone = new Phone(async (text) => {
    throw new Error(`The argument 'args[2]' must be a string without null bytes. Received '${text.replace(/\0/g, "\\x00")}'`);
  }, (m) => logged.push(m));
  phone.tell(["Claude: fix\0parser needs you"], "");
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(logged, ["phone: KDE Connect couldn't send it"]);
});

// A chat's name, what it asks, its reply's line: what a program's command line says can be read by every user of the
// computer, so the text goes over the session bus itself, to the phones jump.py names (their ids say nothing)
test("a text goes to KDE Connect over the session bus, to each phone it's for", async () => {
  const calls: unknown[][] = [];
  let closed = 0;
  const phone = (id: string, name: string) => ({ id, name, reachable: true });
  const connect = (answers: (id: string) => boolean) => (async () => ({
    call: async (dest: string, path: string, iface: string, member: string, signature: string, body: unknown[]) => {
      calls.push([dest, path, iface, member, signature, body]);
      if (path.includes("broken")) throw new Error("no answer to sendPing");
      return { type: answers(path) ? "return" : "error" };
    },
    dispose: () => void closed++,
  })) as unknown as typeof SessionBus.connect;
  const text = "Claude: fix parser needs you (Bash: npm test) · ~/src/parser";
  const targets = async () => ({ ok: true, message: "", devices: [phone("a1", "Pixel"), phone("broken", "Tablet"), phone("b2", "Old phone")] });
  assert.deepEqual(await pingPhones(text, targets, {}, connect((p) => !p.includes("b2"))), { ok: true, message: "Sent to Pixel" });
  assert.deepEqual(calls[0], ["org.kde.kdeconnect", "/modules/kdeconnect/devices/a1/ping", "org.kde.kdeconnect.device.ping", "sendPing", "s", [text]]);
  assert.equal(calls.length, 3);
  assert.deepEqual(await pingPhones(text, targets, {}, connect(() => false)), { ok: false, message: "KDE Connect couldn't send it" });
  const none = { ok: false, message: "No paired phone is reachable through KDE Connect right now" };
  assert.deepEqual(await pingPhones(text, async () => none, {}, connect(() => true)), none);
  assert.equal(closed, 3, "each connection closed");
  assert.equal(await pingPhones(text, async () => assert.fail("asked"), {}, async () => null), null, "no session bus: the caller's other way");
});
