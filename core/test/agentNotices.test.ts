// The core's own notifications of its agents' chats while no window is there (core/src/service/agentNotices.ts): the
// chats that wait as it starts taken over from the window that told of them, a moment later (a window that reloads is
// back by then: nothing shown), each told once, with the agent's choices answering through the agents' host; a link's
// or a form's ask told with no buttons (only a window shows those); each withdrawn once its chat no longer waits, and
// the rest as a window comes, on the desktop too (its close outlives the notifications' end: a stand-in gdbus hears
// it); a chat that fails while it waits told so, that notification left open

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { acpId } from "../src/agents";
import { applyUpdate, newChatState, type TurnState } from "../src/agents/acp/chat";
import type { AcpAsk, AcpChatView, AcpHost, HostEvent } from "../src/agents/acp/host";
import { HERE } from "../src/agents/acp/machine";
import { acpGroups } from "../src/agents/acp/status";
import { Emitter } from "../src/events";
import { DesktopNotifications, type Notice, type Notices, type NoticeShown } from "../src/platform/linux/notifications";
import { AgentNotices, TAKEOVER_MS } from "../src/service/agentNotices";
import { holdAsk, holdSaid, markIdOf } from "../src/shared/model";
import { closeCalls, notifyCalls, stubGdbus } from "./support/gdbusStub";
import { until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "the desktop's notifications are Linux's" };
const SETTINGS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 0 };
const invoked = (id: number, key: string) => `/org/freedesktop/Notifications: org.freedesktop.Notifications.ActionInvoked (uint32 ${id}, '${key}')\n`;

const OPTIONS = [{ id: "yes", label: "Allow", kind: "allow_once" }, { id: "no", label: "Deny", kind: "reject_once" },
                 { id: "always", label: "Always allow", kind: "allow_always" }] as AcpAsk["options"];

// (made at one moment, its ask too: an ask a millisecond newer than the chat's last change made a turn that ended with
// no change after it seem to end before it began)
function chatOf(key: string, state: TurnState, ask?: Partial<AcpAsk>): AcpChatView {
  const at = Date.now();
  const st = newChatState(key, "/tmp", at);
  st.state = state;
  st.title = key;
  const asks = ask ? [{ id: `ask-${key}`, chatKey: key, toolCallId: null, title: "Run the tests", kind: "execute", options: OPTIONS, diff: [], command: "npm test",
                        at, ...ask }] : [];
  return { key, machine: HERE, agent: acpId("gemini"), chatId: key, state: st, asks, queued: [], handedBack: 0, process: "running", offers: null };
}

test("the chats that wait as it starts are told once, a moment later, their buttons answering through the agents' host", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = new Emitter<HostEvent>();
  const views = [
    chatOf("perm", "waiting", {}),
    chatOf("link", "waiting", { command: "", url: "https://example.org/sign-in", options: [{ id: "open", label: "Open", kind: "allow_once" }, { id: "no", label: "Decline", kind: "reject_once" }] }),
    chatOf("form", "waiting", { command: "", options: [], questions: [{ question: "Which branch?", header: "", options: [{ label: "main", description: "" }], multiSelect: false, other: true, preset: null,
                                                             required: true }] as AcpAsk["questions"] }),
    chatOf("busy", "working"),
  ];
  const answered: [string, string | null][] = [];
  const host = {
    events: events.event,
    chats: () => views,
    chat: (key: string) => views.find((v) => v.key === key),
    answer: (id: string, option: string | null) => (answered.push([id, option]), { ok: true, message: "" }),
  } as unknown as AcpHost;
  const shown: { n: Notice; answer: (a: NoticeShown) => void }[] = [];
  const closed: string[] = [];
  let ended = 0;
  const notices: Notices = {
    show: (n) => new Promise((answer) => void shown.push({ n, answer })),
    close: (key) => void closed.push(key),
    inlineReply: async () => false,
    dispose: () => void ended++,
  };
  const told = new AgentNotices(host, notices, SETTINGS);
  assert.equal(shown.length, 0, "not at once: a window that reloads is back first");
  t.mock.timers.tick(TAKEOVER_MS - 1);
  assert.equal(shown.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(shown.map(({ n }) => [n.summary, n.body, n.actions]).sort(), [
    ["form asks you", "Which branch? · /tmp", []],
    ["link asks for a permission", "Run the tests · Opens example.org · /tmp", []],
    ["perm asks for a permission", "npm test · /tmp", ["Allow", "Deny", "Always allow"]],
  ], "each waiting one taken over, in a window's words; a link's and a form's with no buttons");
  const perm = shown.find(({ n }) => n.summary.startsWith("perm"))!;
  // (told once: another chat's change tells them again nothing)
  views[3].state.state = "idle";
  events.fire({ type: "changed", chatKey: "busy" });
  assert.equal(shown.length, 4, "only the turn that ended");
  assert.match(shown[3].n.summary, /^busy finished/);
  // Allow, from the notification: through the agents' host; the chat at work again, its notification withdrawn
  perm.answer(0);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(answered, [["ask-perm", "yes"]]);
  views[0] = { ...views[0], asks: [], state: { ...views[0].state, state: "working" } };
  events.fire({ type: "changed", chatKey: "perm" });
  assert.deepEqual(closed, [perm.n.key], "withdrawn once it no longer waits");
  // a window comes: the ones still waiting closed (their buttons would answer nothing), its own notifier tells now
  told.dispose();
  assert.deepEqual([closed.slice(1).sort(), ended], [shown.filter((s) => s !== perm && /asks/.test(s.n.summary)).map((s) => s.n.key).sort(), 1]);
});

test("Notify waiting off: the chats that wait aren't told", () => {
  const events = new Emitter<HostEvent>();
  const host = { events: events.event, chats: () => [chatOf("perm", "waiting", {})], answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const shown: Notice[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  new AgentNotices(host, notices, { ...SETTINGS, notifyWaiting: false }, Date.now, 0).dispose();
  assert.deepEqual(shown, []);
});

// A window that comes within the moment (VS Code's window reloading): the chats that wait aren't told at all, and one
// that no longer waits by the moment's end isn't either; a turn that ends meanwhile is told at once (no window does)
test("a window within the moment: the chats that wait aren't told; a turn's end meanwhile is, at once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = new Emitter<HostEvent>();
  const views = [chatOf("perm", "waiting", {}), chatOf("other", "waiting", {}), chatOf("busy", "working")];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const shown: Notice[] = [];
  const closed: string[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: (key) => void closed.push(key), inlineReply: async () => false, dispose: () => undefined };
  const told = new AgentNotices(host, notices, SETTINGS);
  views[2].state.state = "idle";
  events.fire({ type: "changed", chatKey: "busy" });
  assert.deepEqual(shown.map((n) => n.summary), ["busy finished"], "told at once");
  views[1] = { ...views[1], asks: [], state: { ...views[1].state, state: "working" } }; // (no longer waits)
  events.fire({ type: "changed", chatKey: "other" });
  t.mock.timers.tick(TAKEOVER_MS);
  assert.deepEqual(shown.map((n) => n.summary), ["busy finished", "perm asks for a permission"], "only the one that still waits");
  told.dispose();
  // again, the window coming within the moment
  const again: Notice[] = [];
  const told2 = new AgentNotices(host, { ...notices, show: async (n) => (again.push(n), null) }, SETTINGS);
  told2.dispose();
  t.mock.timers.tick(TAKEOVER_MS);
  assert.deepEqual(again, [], "nothing: the window that came tells from now on");
});

// The process of a chat that waits ends (its turn failed): told so, in place of the wait's notification (one key), and
// that one stays: it isn't withdrawn as the wait's would be
test("a chat that fails while it waits: told it failed, that notification left open", () => {
  const events = new Emitter<HostEvent>();
  const views = [chatOf("perm", "waiting", {})];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const shown: Notice[] = [];
  const closed: string[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: (key) => void closed.push(key), inlineReply: async () => false, dispose: () => undefined };
  const told = new AgentNotices(host, notices, SETTINGS, Date.now, 0);
  assert.deepEqual(shown.map((n) => n.summary), ["perm asks for a permission"]);
  views[0] = { ...views[0], asks: [], state: { ...views[0].state, state: "stopped", stoppedWhy: "Gemini CLI's process ended." } };
  events.fire({ type: "changed", chatKey: "perm" });
  assert.deepEqual(shown.map((n) => [n.summary, n.key]), [["perm asks for a permission", shown[0].key], ["perm failed", shown[0].key]]);
  assert.deepEqual(closed, [], "the failed one, in the wait's place, left open");
  told.dispose();
  assert.deepEqual(closed, [], "nothing waits: nothing to close");
});

// A chat answered (it no longer waits) as a window comes: its notification's close, on its way as the notifications end
// right after, still reaches the desktop (a stand-in gdbus, as below)
test("a wait's notification withdrawn as a window comes: its close still reaches the desktop", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined, path.join(stub.bin, "gdbus"));
  const events = new Emitter<HostEvent>();
  const views = [chatOf("perm", "waiting", {})];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const told = new AgentNotices(host, notes, SETTINGS, Date.now, 0);
  try {
    assert.ok(await until(() => (notes as unknown as { open: Map<number, unknown> }).open.size === 1, 10000), "shown");
    views[0] = { ...views[0], asks: [], state: { ...views[0].state, state: "working" } }; // (answered)
    events.fire({ type: "changed", chatKey: "perm" });
    told.dispose(); // (a window came, as the close is on its way)
    assert.ok(await until(() => closeCalls(stub).length === 1, 10000), "CloseNotification reached the server");
    assert.deepEqual(closeCalls(stub), ["uint32 7"]);
  } finally {
    told.dispose();
    notes.dispose();
  }
});

// A window comes (or the core stops): the waiting notification the core showed is closed on the desktop. Through the
// desktop's notifications as they are (a stand-in gdbus, by the path they're given: never the session bus), whose end
// right after would cut a close still on its way off
test("a window comes: the core's waiting notification is closed on the desktop, its close outliving the notifications' end", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined, path.join(stub.bin, "gdbus"));
  const events = new Emitter<HostEvent>();
  const host = { events: events.event, chats: () => [chatOf("perm", "waiting", {})], answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const told = new AgentNotices(host, notes, SETTINGS, Date.now, 0);
  try {
    assert.ok(await until(() => (notes as unknown as { open: Map<number, unknown> }).open.size === 1, 10000), "shown");
    told.dispose();
    assert.ok(await until(() => closeCalls(stub).length === 1, 10000), "CloseNotification reached the server");
    assert.deepEqual(closeCalls(stub), ["uint32 7"]);
  } finally {
    told.dispose();
    notes.dispose();
  }
});

// An agent's option called Open is one of its buttons, never the click on the notification itself: the core's own
// notifications have no Open of Talpy Den's (no window to show the chat in), so no default action at all; a click on
// the notification (a server that sends one all the same) answers nothing. Through the desktop's notifications as they
// are, a stand-in gdbus by their path
test("an agent's option called Open is a button, never the click on the notification", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined, path.join(stub.bin, "gdbus"));
  const events = new Emitter<HostEvent>();
  const options = [{ id: "go", label: "Open", kind: "allow_once" }, { id: "no", label: "Deny", kind: "reject_once" }] as AcpAsk["options"];
  const views = [chatOf("perm", "waiting", { options })];
  const answered: [string, string | null][] = [];
  const host = {
    events: events.event, chats: () => views,
    answer: (id: string, option: string | null) => (answered.push([id, option]), { ok: true, message: "" }),
  } as unknown as AcpHost;
  const told = new AgentNotices(host, notes, SETTINGS, Date.now, 0);
  try {
    assert.ok(await until(() => notifyCalls(stub).length === 1, 10000), "shown");
    assert.equal(notifyCalls(stub)[0][13], "['0', 'Open', '1', 'Deny']", "no default action");
    fs.appendFileSync(stub.signals, invoked(7, "default"));
    assert.ok(await until(() => !(notes as unknown as { open: Map<number, unknown> }).open.size, 10000), "answered");
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(answered, [], "nothing allowed");
  } finally {
    told.dispose();
    notes.dispose();
  }
});

// A snoozed chat's prompt isn't counted as told while the snooze holds, whatever checks it meanwhile (another chat's
// turn ending, the timer's early end past 24.8 days): its snooze's end tells it
for (const [name, len, between] of [["another chat ends its turn meanwhile", 60_000, "turn"], ["a snooze of 40 days, checked at 24.8", 40 * 86_400_000, "timer"]] as const) {
  test(`a chat snoozed as the window closed is told at its snooze's end: ${name}`, (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let clock = 1_800_000_000_000;
    const events = new Emitter<HostEvent>();
    const perm = chatOf("perm", "waiting", {});
    const busy = chatOf("busy", "working");
    const views = [perm, busy];
    const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
    const [row] = acpGroups([perm], [], new Map(), "", clock)[0].sessions;
    const hold = { kind: "snooze" as const, at: clock, until: clock + len, said: holdSaid(row), ask: holdAsk(row.permission) };
    const shown: Notice[] = [];
    const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
    const told = new AgentNotices(host, notices, { ...SETTINGS, marks: [{ chat: markIdOf(row), hold }] }, () => clock, 0);
    const step = (ms: number) => {
      clock += ms;
      t.mock.timers.tick(ms);
    };
    try {
      if (between === "turn") {
        step(30_000);
        busy.state.state = "idle";
        events.fire({ type: "changed", chatKey: "busy" });
      } else step(2 ** 31 - 1);
      assert.ok(!shown.some((n) => n.summary.startsWith("perm")), "snoozed: not told");
      step(hold.until + 100 - clock);
      assert.ok(shown.some((n) => n.summary === "perm asks for a permission"), JSON.stringify(shown.map((n) => n.summary)));
    } finally {
      told.dispose();
    }
  });
}

// A chat marked done as the window closed, which then says something new while it asks the same permission: the hold no
// longer holds, but its prompt was put aside as seen, so the core doesn't tell it (the window wouldn't either); another
// chat's turn ending is told as ever
test("a chat marked done that says something new, asking the same permission: the core doesn't tell it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const clock = 1_800_000_000_000;
  const events = new Emitter<HostEvent>();
  const perm = chatOf("perm", "waiting", {});
  const busy = chatOf("busy", "working");
  const views = [perm, busy];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const [row] = acpGroups([perm], [], new Map(), "", clock)[0].sessions;
  const hold = { kind: "done" as const, at: clock, until: null, said: holdSaid(row), ask: holdAsk(row.permission) };
  const shown: Notice[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const told = new AgentNotices(host, notices, { ...SETTINGS, marks: [{ chat: markIdOf(row), hold }] }, () => clock, 0);
  try {
    assert.deepEqual(shown.map((n) => n.summary), [], "marked done: not told");
    applyUpdate(perm.state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "One more thing first." }, messageId: "m9" }, clock);
    busy.state.state = "idle";
    events.fire({ type: "changed", chatKey: "busy" });
    assert.deepEqual(shown.map((n) => n.summary), ["busy finished"], "the same permission: not told");
  } finally {
    told.dispose();
  }
});

// A snooze that ends further out than a timer holds (24.8 days: a marks file edited by hand, a clock set back): checked
// again at the most a timer holds, not every millisecond (Node runs a longer one at once, with a warning each time)
test("a snooze ending in 40 days: the core checks again in 24.8 days, not every millisecond", async () => {
  const warned: string[] = [];
  const onWarning = (w: Error) => void (w.name === "TimeoutOverflowWarning" && warned.push(w.message));
  process.on("warning", onWarning);
  let clock = Date.now();
  let checks = 0;
  const views = [chatOf("perm", "waiting", {})];
  const host = { events: new Emitter<HostEvent>().event, chats: () => (checks++, views), answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const [row] = acpGroups(views, [], new Map(), "", clock)[0].sessions;
  const hold = { kind: "snooze" as const, at: clock, until: clock + 40 * 86_400_000, said: holdSaid(row), ask: holdAsk(row.permission) };
  const shown: Notice[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const told = new AgentNotices(host, notices, { ...SETTINGS, marks: [{ chat: markIdOf(row), hold }] }, () => clock, 0);
  try {
    await new Promise((r) => setTimeout(r, 50));
    const first = checks;
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual([checks - first, warned, shown.length], [0, [], 0], "no check again yet, nothing told");
  } finally {
    told.dispose();
    process.off("warning", onWarning);
  }
});

// A chat snoozed while it waits (its mark, as the last window had it): not told while the snooze holds; told once it
// ends, as a window's notifier tells it then, though nothing changed in the chat
test("a chat snoozed as the window closed: told once its snooze ends", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 1_800_000_000_000;
  const events = new Emitter<HostEvent>();
  const views = [chatOf("perm", "waiting", {})];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const [row] = acpGroups(views, [], new Map(), "", clock)[0].sessions;
  const hold = { kind: "snooze" as const, at: clock, until: clock + 60_000, said: holdSaid(row), ask: holdAsk(row.permission) };
  const shown: Notice[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const told = new AgentNotices(host, notices, { ...SETTINGS, marks: [{ chat: markIdOf(row), hold }] }, () => clock, 0);
  try {
    assert.equal(shown.length, 0, "snoozed: not told");
    clock += 30_000;
    t.mock.timers.tick(30_000);
    assert.equal(shown.length, 0);
    clock += 30_000;
    t.mock.timers.tick(30_000 + 100);
    assert.deepEqual(shown.map((n) => n.summary), ["perm asks for a permission"], "its snooze ended: told");
  } finally {
    told.dispose();
  }
});
