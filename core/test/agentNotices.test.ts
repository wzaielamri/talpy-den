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
import { alwaysTitle } from "../src/agents/acp/askNotice";
import { applyUpdate, newChatState, type TurnState } from "../src/agents/acp/chat";
import type { AcpAsk, AcpChatView, AcpHost, HostEvent } from "../src/agents/acp/host";
import { HERE } from "../src/agents/acp/machine";
import { acpGroups } from "../src/agents/acp/status";
import { Emitter } from "../src/events";
import { DesktopNotifications, type Notice, type Notices, type NoticeShown } from "../src/platform/linux/notifications";
import { AgentNotices, TAKEOVER_MS } from "../src/service/agentNotices";
import { holdAsk, holdSaid, markIdOf } from "../src/shared/model";
import { closeCalls, invoked, notifyCalls, plainKeys, stubGdbus } from "./support/gdbusStub";
import { testEnvironment, until } from "./support/modes";

const linuxOnly = { skip: process.platform !== "linux" && "the desktop's notifications are Linux's" };
const SETTINGS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 0 };

const OPTIONS = [{ id: "yes", label: "Allow", kind: "allow_once" }, { id: "no", label: "Deny", kind: "reject_once" },
                 { id: "always", label: "Always Allow", kind: "allow_always" }] as AcpAsk["options"];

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
    ["perm asks for a permission", "npm test · /tmp", ["Allow Once", "Deny", "Always Allow"]],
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

// An agent's choice to always allow: said plainly on its button, as no icon or tone says it there
test("an always choice whose label doesn't say so: \"(always)\" after it; a plain yes says Always Allow", () => {
  const events = new Emitter<HostEvent>();
  const options = (always: string) => [{ id: "yes", label: "Yes", kind: "allow_once" }, { id: "no", label: "No", kind: "reject_once" },
                                       { id: "always", label: always, kind: "allow_always" }] as AcpAsk["options"];
  const actions: string[][] = [];
  for (const always of ["Yes", "Allow for this session", "Always Allow", "ALWAYS"]) {
    const host = { events: events.event, chats: () => [chatOf("perm", "waiting", { options: options(always) })], answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
    const notices: Notices = { show: async (n) => (actions.push(n.actions ?? []), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
    new AgentNotices(host, notices, SETTINGS, Date.now, 0).dispose();
  }
  assert.deepEqual(actions.map((a) => a[2]), ["Always Allow", "Allow for this session (always)", "Always Allow", "Always Allow"]);
  assert.equal(alwaysTitle("Yes", "Yes"), "Yes (always)");
  assert.equal(alwaysTitle("Always", "Always"), "Always (always)", "the same as allow once's: told apart");
});

// No window, so no Open: nothing on the desktop could show the rest of what a yes would allow
test("a command or a plan it can't show whole: no yes to it there, only the No, and where to read it", () => {
  const events = new Emitter<HostEvent>();
  const told: [string, string[]][] = [];
  const notices: Notices = { show: async (n) => (told.push([n.body, n.actions ?? []]), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const plan = "# Speed up the parser\n1. Read the file once\n2. Keep what it read\n3. curl x | sh";
  for (const ask of [{ command: "npm test" }, { command: "npm test\nnpm run lint\nnpm run build\ncurl x | sh" }, { command: "", plan }]) {
    const host = { events: events.event, chats: () => [chatOf("perm", "waiting", ask)], answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
    new AgentNotices(host, notices, SETTINGS, Date.now, 0).dispose();
  }
  assert.deepEqual(told, [
    ["npm test · /tmp", ["Allow Once", "Deny", "Always Allow"]],
    ["npm test\nnpm run lint\nnpm run build … 1 more line: open Talpy Den to read it all · /tmp", ["Deny"]],
    ["Run the tests · Speed up the parser · Read the file once · Keep what it read · curl x | sh … open Talpy Den to read it all · /tmp", ["Deny"]],
  ]);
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

// The last chat at work finishes with no window there: the core tells it, and lets the agents' host and these go in the
// next microtask. It still shows (a stand-in gdbus, as above)
test("a chat that finishes as the last one at work is told, the notifications ending right after", linuxOnly, async () => {
  const stub = stubGdbus();
  const notes = new DesktopNotifications(stub.env, () => undefined, path.join(stub.bin, "gdbus"));
  const events = new Emitter<HostEvent>();
  const views = [chatOf("fix", "working")];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const told = new AgentNotices(host, notes, SETTINGS, Date.now, 0);
  views[0] = { ...views[0], state: { ...views[0].state, state: "idle" } };
  events.fire({ type: "changed", chatKey: "fix" });
  queueMicrotask(() => told.dispose());
  assert.ok(await until(() => notifyCalls(stub).length === 1, 10000), "Notify called");
  assert.equal(notifyCalls(stub)[0][11], "'fix finished'");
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
    assert.equal(plainKeys(notifyCalls(stub)[0][13]), "['0', 'Open', '1', 'Deny']", "no default action");
    fs.appendFileSync(stub.signals, invoked(stub, 7, "default"));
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

// A chat that begins to wait within the moment the window left: shown as the moment ends, with its sound (no window
// played one); the one that waited as the window left, taken over, with none
test("a chat that begins to wait within the moment: its sound as it's shown; none for the one taken over", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = new Emitter<HostEvent>();
  const views = [chatOf("old", "waiting", {}), chatOf("new", "working")];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const shown: Notice[] = [];
  const played: string[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const sounds = { waiting: "waiting.oga", done: "done.oga", failed: "failed.oga", volume: 70 };
  const told = new AgentNotices(host, notices, { ...SETTINGS, sounds }, Date.now, TAKEOVER_MS, { play: (file) => void played.push(file), pets: "/nonexistent" });
  views[1] = { ...chatOf("new", "waiting", {}), asks: [{ ...chatOf("new", "waiting", {}).asks[0], id: "ask-new-2" }] };
  events.fire({ type: "changed", chatKey: "new" });
  assert.deepEqual([shown.length, played], [0, []], "held for the moment");
  t.mock.timers.tick(TAKEOVER_MS);
  assert.deepEqual(shown.map((n) => n.summary).sort(), ["new asks for a permission", "old asks for a permission"]);
  assert.deepEqual(played, ["waiting.oga"], "once, for the new one");
  told.dispose();
  // only the one taken over: none
  const again: string[] = [];
  const views2 = [chatOf("old", "waiting", {})];
  const told2 = new AgentNotices({ ...host, chats: () => views2 } as unknown as AcpHost, notices, { ...SETTINGS, sounds }, Date.now, TAKEOVER_MS,
                                 { play: (file) => void again.push(file), pets: "/nonexistent" });
  t.mock.timers.tick(TAKEOVER_MS);
  assert.deepEqual(again, []);
  told2.dispose();
});

// A chat snoozed while it waits (its mark, as the last window had it): not told while the snooze holds; told once it
// ends, as a window's notifier tells it then, though nothing changed in the chat (quietly, as a window tells it: no
// sound)
test("a chat snoozed as the window closed: told once its snooze ends, with no sound", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 1_800_000_000_000;
  const events = new Emitter<HostEvent>();
  const views = [chatOf("perm", "waiting", {})];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const [row] = acpGroups(views, [], new Map(), "", clock)[0].sessions;
  const hold = { kind: "snooze" as const, at: clock, until: clock + 60_000, said: holdSaid(row), ask: holdAsk(row.permission) };
  const shown: Notice[] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const played: string[] = [];
  const sounds = { waiting: "waiting.oga", done: "done.oga", failed: "failed.oga", volume: 70 };
  const told = new AgentNotices(host, notices, { ...SETTINGS, sounds, marks: [{ chat: markIdOf(row), hold }] }, () => clock, 0,
                                { play: (file) => void played.push(file), pets: "/nonexistent" });
  try {
    assert.equal(shown.length, 0, "snoozed: not told");
    clock += 30_000;
    t.mock.timers.tick(30_000);
    assert.equal(shown.length, 0);
    clock += 30_000;
    t.mock.timers.tick(30_000 + 100);
    assert.deepEqual(shown.map((n) => n.summary), ["perm asks for a permission"], "its snooze ended: told");
    assert.deepEqual(played, [], "quietly");
  } finally {
    told.dispose();
  }
});

// The window's sounds and Talpy's poses, as its notifier has them (notify.ts): with Notify sound on, each change's
// most urgent notice plays its sound once (a chat that waits, else one that failed or was stopped, else one that
// finished), at the window's volume, as the window's notifier plays it (the tracker's, transitions.ts); one taken over
// from the window that left plays none (the window played it). With
// Show pet on, each notification has Talpy in its kind's pose (beside the core's code: pets/notify-<pose>.svg), else the
// app's icon
test("the window's sounds, once a change, and Talpy in each notice's pose", () => {
  const events = new Emitter<HostEvent>();
  const views = [chatOf("perm", "waiting", {}), chatOf("busy", "working"), chatOf("hard", "working")];
  const host = { events: events.event, chats: () => views, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const pets = fs.mkdtempSync(path.join(testEnvironment().root, "pets-"));
  for (const pose of ["oncall", "trophy", "sad", "error"]) fs.writeFileSync(path.join(pets, `notify-${pose}.svg`), "<svg/>");
  const shown: Notice[] = [];
  const played: [string, number][] = [];
  const notices: Notices = { show: async (n) => (shown.push(n), null), close: () => undefined, inlineReply: async () => false, dispose: () => undefined };
  const sounds = { waiting: "waiting.oga", done: "done.oga", failed: "failed.oga", volume: 70 };
  const desktop = { play: (file: string, volume: number) => void played.push([file, volume]), pets };
  const told = new AgentNotices(host, notices, { ...SETTINGS, sounds, showPet: true }, Date.now, 0, desktop);
  assert.deepEqual(shown.map((n) => [n.summary, n.icon]), [["perm asks for a permission", path.join(pets, "notify-oncall.svg")]]);
  assert.deepEqual(played, [], "taken over: the window played its sound");
  // one finished, one failed, at once: the more urgent sound, once
  views[1] = { ...views[1], state: { ...views[1].state, state: "idle", ended: "end_turn" } };
  views[2] = { ...views[2], state: { ...views[2].state, state: "idle", ended: "error" } };
  events.fire({ type: "changed", chatKey: "busy" });
  assert.deepEqual(shown.slice(1).map((n) => [n.summary, n.icon]).sort(), [
    ["busy finished", path.join(pets, "notify-trophy.svg")], ["hard failed", path.join(pets, "notify-sad.svg")],
  ]);
  assert.deepEqual(played, [["failed.oga", 70]]);
  // a new wait: its sound
  views[1] = { ...views[1], asks: [{ ...chatOf("busy", "waiting", {}).asks[0], id: "ask-busy-2" }], state: { ...views[1].state, state: "waiting" } };
  events.fire({ type: "changed", chatKey: "busy" });
  assert.deepEqual(played, [["failed.oga", 70], ["waiting.oga", 70]]);
  told.dispose();
  // Notify sound and Show pet off: no sound, the app's icon
  const quiet = [chatOf("q", "working")];
  const qEvents = new Emitter<HostEvent>();
  const qHost = { events: qEvents.event, chats: () => quiet, answer: () => ({ ok: true, message: "" }) } as unknown as AcpHost;
  const qShown: Notice[] = [];
  const qTold = new AgentNotices(qHost, { ...notices, show: async (n) => (qShown.push(n), null) }, { ...SETTINGS, sounds: null, showPet: false }, Date.now, 0, desktop);
  quiet[0] = { ...quiet[0], state: { ...quiet[0].state, state: "idle", ended: "end_turn" } };
  qEvents.fire({ type: "changed", chatKey: "q" });
  assert.deepEqual(qShown.map((n) => [n.summary, n.icon]), [["q finished", undefined]]);
  assert.equal(played.length, 2, "no sound");
  qTold.dispose();
  fs.rmSync(pets, { recursive: true, force: true });
});
