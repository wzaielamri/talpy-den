// Talpy Chat reading a coding agent's chat (core/src/agents/acp/read.ts): the conversation its places get, from the
// ACP host's chat in memory, as Claude's chats come from pane.py: the newest page of items (Show Earlier, a bookmark
// further back and the past view page through the rest), each item cut as pane.py cuts Claude's, sent again as the
// chat changes (once per tick at most, nothing when nothing changed, nothing while no place shows it); the host told
// that a window shows it; the Review tab's files from its changes.

import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type * as acp from "@agentclientprotocol/sdk";
import { ACP_CAPABILITIES, type AcpAgentId } from "../src/agents";
import { AWAY_CAPS, awayOf } from "../src/agents/acp/away";
import { addNote, applyUpdate, MAX_LIST, newChatState, turnEnded, turnStarted, type AcpChatState } from "../src/agents/acp/chat";
import type { AcpAsk, AcpChatView, AcpHost, HostEvent } from "../src/agents/acp/host";
import { chatIdOf, chatKeyOf } from "../src/agents/acp/ids";
import { ASK_DIFF_LINES, ASK_LINE_CHARS, toPaneItems } from "../src/agents/acp/items";
import { HERE } from "../src/agents/acp/machine";
import { AcpRead, acpReadOf, PANE_CAPS, REVIEW_CAPS, TICK_MS } from "../src/agents/acp/read";
import { permissionOf, sessionOf } from "../src/agents/acp/status";
import { LIMIT, LIMIT_MAX, PAST_ABOVE, PAST_PAGE, type ReadPlace } from "../src/chatRead";
import { Emitter } from "../src/events";
import { type Away, contextUsed, LINK_CHARS, linkParts, linkShown, type PaneItem } from "../src/shared/pane";
import { askHead } from "../src/transitions";

const T0 = 1_765_000_000_000;
const GEMINI: AcpAgentId = "acp:gemini";
const NAME = "Gemini CLI";
const ICON = "data:image/svg+xml;base64,PHN2Zy8+";
const DEPS = { agentName: NAME, agentIcon: ICON, capabilities: ACP_CAPABILITIES };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The ACP host as AcpRead uses it: its chats' views, their changed events, and who shows which
class FakeHost {
  private readonly emitter = new Emitter<HostEvent>();
  readonly events = this.emitter.event;
  readonly views = new Map<string, AcpChatView>();
  readonly shows: string[] = [];
  released = 0;
  chat(key: string): AcpChatView | undefined {
    const v = this.views.get(key);
    return v && { ...v, asks: [...v.asks] };
  }
  chats(): AcpChatView[] {
    return [...this.views.values()];
  }
  showing(key: string) {
    this.shows.push(key);
    let done = false;
    return { dispose: () => void (done || ((done = true), this.released++)) };
  }
  changed(key: string): void {
    this.emitter.fire({ type: "changed", chatKey: key });
  }
  get host(): AcpHost {
    return this as unknown as AcpHost;
  }
}

function viewOf(build: (s: AcpChatState) => void = () => undefined, sessionId = "s-1", asks: AcpAsk[] = []): AcpChatView {
  const state = newChatState(sessionId, "/home/u/proj", T0);
  build(state);
  state.state = state.state === "starting" ? "idle" : state.state;
  return { key: chatKeyOf(HERE, GEMINI, sessionId), machine: HERE, agent: GEMINI, chatId: chatIdOf(sessionId), state, asks, queued: [], handedBack: 0, process: "running", offers: null };
}

// A place that shows the chat (a pane: its window's, its tile's)
class Place implements ReadPlace {
  visible = true;
  reading = true;
  readonly profileDir = GEMINI;
  readonly startedAt = 0;
  readonly shown: Record<string, any>[] = [];
  show(answer: Record<string, any>): void {
    this.shown.push(answer);
  }
  readonly aways: Away[] = [];
  away(a: unknown): void {
    this.aways.push(a as Away);
  }
  get last(): Record<string, any> {
    return this.shown[this.shown.length - 1];
  }
}

function said(text: string, messageId?: string): acp.SessionUpdate {
  return { sessionUpdate: "agent_message_chunk", content: { type: "text", text }, ...(messageId ? { messageId } : {}) };
}

// A chat with n messages of yours, each answered
function longChat(n: number): (s: AcpChatState) => void {
  return (s) => {
    for (let i = 0; i < n; i++) {
      turnStarted(s, `question ${i}`, T0 + 2 * i);
      applyUpdate(s, said(`answer ${i}`, `m${i}`), T0 + 2 * i + 1);
      s.state = "idle";
    }
  };
}

function setup(view = viewOf()) {
  const fake = new FakeHost();
  fake.views.set(view.key, view);
  const read = new AcpRead(fake.host, view.key, DEPS);
  return { fake, view, read };
}

test("Suggest replies: the question its last reply ends with, once its turn is over: worked out once a reply, none for one stopped, or off", async () => {
  const asked: string[] = [];
  let on = true;
  const YES = { kind: "yesno" as const, choices: [{ label: "Yes", send: "Yes", recommended: false }] };
  const view = viewOf((s) => {
    turnStarted(s, "Fix the build", T0 + 1);
    applyUpdate(s, said("Fixed. Shall I", "m1"), T0 + 2);
    s.state = "working";
  });
  const fake = new FakeHost();
  fake.views.set(view.key, view);
  const read = new AcpRead(fake.host, view.key, { ...DEPS, suggest: () => on, asks: async (reply) => (asked.push(reply), YES) });
  const place = new Place();
  read.join(place);
  const chips = () => [place.last.ended, place.last.over, place.last.asks];
  const NONE = [undefined, undefined, undefined], ASKED = ["asked", true, YES];
  const told = async () => (fake.changed(view.key), await wait(TICK_MS + 20));
  applyUpdate(view.state, said(" commit it?", "m1"), T0 + 3);
  await told();
  assert.deepEqual([asked, chips()], [[], NONE], "streaming: nothing read of it");
  turnEnded(view.state, "end_turn", null, T0 + 4);
  await told();
  assert.deepEqual([asked, chips()], [["Fixed. Shall I commit it?"], ASKED]);
  addNote(view.state, "Saved", false, T0 + 5);
  await told();
  assert.deepEqual([asked.length, chips()], [1, ASKED], "once");
  // your message on its way, a turn you stopped, a reply that asks nothing at its end, the setting off
  view.queued = ["Yes"];
  await told();
  assert.deepEqual(chips(), NONE);
  view.queued = [];
  view.state.ended = "cancelled";
  await told();
  assert.deepEqual(chips(), NONE);
  turnStarted(view.state, "Yes", T0 + 6);
  await told();
  assert.deepEqual(chips(), NONE);
  applyUpdate(view.state, said("Shall I?\n\nI did: it's in.", "m2"), T0 + 7);
  turnEnded(view.state, "end_turn", null, T0 + 8);
  await told();
  assert.deepEqual([asked.length, chips()], [1, NONE]);
  applyUpdate(view.state, said("\n\nAnything else?", "m2"), T0 + 9);
  on = false;
  await told();
  assert.deepEqual([asked.length, chips()], [1, NONE], "off");
  on = true;
  await read.readWhole();
  await told();
  assert.deepEqual([asked.length, chips()], [2, ASKED]);
  read.leave(place);
  read.dispose();
});

test("its places get the chat as a conversation: its items as toPaneItems makes them, its agent, settings, asks and context", () => {
  const ask: AcpAsk = { id: "ask-1", chatKey: "", toolCallId: "t1", title: "Run npm test", kind: "execute", diff: [], command: "npm test", at: T0 + 9,
                        options: [{ id: "once", label: "Allow", kind: "allow_once" }, { id: "no", label: "Reject", kind: "reject_once" }] };
  const view = viewOf((s) => {
    turnStarted(s, "Fix the build\nand the tests", T0 + 1);
    applyUpdate(s, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Looking." }, messageId: "m1" }, T0 + 2);
    applyUpdate(s, said("Running the tests.", "m1"), T0 + 3);
    applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "t1", title: "npm test", kind: "execute", status: "pending", rawInput: { command: "npm test" } }, T0 + 4);
    applyUpdate(s, { sessionUpdate: "current_mode_update", currentModeId: "code" }, T0 + 5);
    applyUpdate(s, { sessionUpdate: "config_option_update", configOptions: [
      { id: "model", name: "Model", category: "model", type: "select", currentValue: "pro", options: [{ value: "pro", name: "Gemini Pro" }, { value: "flash", name: "Flash" }] },
    ] }, T0 + 6);
    applyUpdate(s, { sessionUpdate: "usage_update", used: 50_000, size: 200_000, cost: { amount: 0.42, currency: "USD" } }, T0 + 7);
    applyUpdate(s, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "compress", description: "Sums up", input: { hint: "what to keep" } }] }, T0 + 7);
    s.state = "waiting";
  }, "s-1", [ask]);
  const { read } = setup(view);
  const place = new Place();
  read.join(place);
  assert.equal(place.shown.length, 1, "at once, as it joins");
  const c = place.last;
  assert.deepEqual(c.items, toPaneItems(view.state, NAME));
  assert.deepEqual(
    { ...c, items: undefined },
    {
      ok: true, chatId: "s-1", profileDir: GEMINI, name: "Fix the build", cwd: "/home/u/proj", items: undefined, more: false,
      agent: GEMINI, agentName: NAME, agentIcon: ICON, capabilities: ACP_CAPABILITIES, mode: "code",
      configOptions: view.state.config, closed: false, permissions: [permissionOf(ask)],
      context: { used: 50_000, window: 200_000, compactAt: 200_000, left: 75, near: false, cost: { amount: 0.42, currency: "USD" } },
      compact: { command: "/compress", hint: "what to keep" },
      options: { model: "pro", effort: null, ultracode: false, next: false },
    },
  );
  // (its context reads as its row's: 25% used)
  assert.equal(contextUsed(c.context), sessionOf(view, T0).context);
  read.dispose();
});

test("its name: the agent's title, else your first message's first line, one line, its unseen characters left out", () => {
  const { fake, view, read } = setup(viewOf((s) => turnStarted(s, "\n  Fix\u202e the\tbuild \u200b\nsecond line", T0 + 1)));
  const place = new Place();
  read.join(place);
  assert.equal(place.last.name, "Fix the build");
  applyUpdate(view.state, { sessionUpdate: "session_info_update", title: "Build\nfix\u0007" }, T0 + 2);
  read.readWhole();
  assert.equal(place.last.name, "Build fix");
  assert.equal(place.last.name, sessionOf(fake.chat(view.key)!, T0).name, "as its row names it");
  read.dispose();
});

test("100 changes within a tick send one conversation, with the last of them", async () => {
  const { fake, view, read } = setup();
  const place = new Place();
  read.join(place);
  assert.equal(place.shown.length, 1);
  for (let i = 0; i < 100; i++) {
    applyUpdate(view.state, said(`${i} `, "m1"), T0 + 10 + i);
    fake.changed(view.key);
  }
  fake.changed("acp||acp:gemini|another"); // (another chat's: not this one's)
  assert.equal(place.shown.length, 1, "not at once");
  await wait(TICK_MS + 30);
  assert.equal(place.shown.length, 2, "one conversation for the 100");
  assert.ok(place.last.items[0].text.startsWith("0 1 2 ") && place.last.items[0].text.trimEnd().endsWith(" 99"));
  read.dispose();
});

test("nothing new: nothing sent; nobody looking: nothing made, till a place shows it again", async () => {
  const { fake, view, read } = setup();
  const place = new Place();
  read.join(place);
  fake.changed(view.key); // (its process started, say: what the conversation shows is the same)
  await wait(TICK_MS + 30);
  assert.equal(place.shown.length, 1, "the same conversation isn't sent again");
  // (a change before the newest item: sent too)
  turnStarted(view.state, "first", T0 + 10);
  turnStarted(view.state, "second", T0 + 11);
  fake.changed(view.key);
  await wait(TICK_MS + 30);
  view.state.entries[0] = { ...view.state.entries[0], text: "first, edited" } as typeof view.state.entries[0];
  fake.changed(view.key);
  await wait(TICK_MS + 30);
  assert.deepEqual([place.shown.length, place.last.items[0].text], [3, "first, edited"]);
  place.visible = false;
  read.viewChanged(place);
  applyUpdate(view.state, said("while hidden"), T0 + 20);
  fake.changed(view.key);
  await wait(TICK_MS + 30);
  assert.equal(place.shown.length, 3, "hidden: nothing made or sent");
  place.visible = true;
  read.viewChanged(place);
  assert.equal(place.shown.length, 4, "shown again: at once");
  assert.equal(place.last.items.at(-1).text, "while hidden");
  read.dispose();
});

const MIN = 60_000;
function edits(id: string, paths: string[], status: acp.ToolCallStatus = "completed"): acp.SessionUpdate {
  return { sessionUpdate: "tool_call", toolCallId: id, title: `Edit ${id}`, kind: "edit", status, content: paths.map((path) => ({ type: "diff" as const, path, oldText: "a", newText: "b" })) };
}

test("Since you last looked: what it did from when a window last showed it, told as one does again; nothing within a minute, nor to a second window", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const { view, read } = setup(viewOf((s) => {
    turnStarted(s, "Fix the parser", T0 - 1000);
    applyUpdate(s, said("Reading", "m1"), T0 - 500);
  }));
  const place = new Place(), other = new Place();
  const shows = (p: Place, on: boolean, at: number) => {
    t.mock.timers.setTime(at);
    p.visible = on;
    read.viewChanged(p);
  };
  const s = view.state;
  read.join(place);
  shows(place, false, T0);
  applyUpdate(s, edits("e0", ["/home/u/proj/early.ts"]), T0 + 1000);
  shows(place, true, T0 + 30_000);
  assert.deepEqual(place.aways, [], "less than a minute after: nothing to tell");
  applyUpdate(s, said("Now the parser", "m2"), T0 + 31_000);
  shows(place, false, T0 + MIN);
  applyUpdate(s, said(", and its tests.", "m2"), T0 + MIN + 1000);
  applyUpdate(s, edits("e1", ["src/parse.ts", "/etc/lab.conf"]), T0 + MIN + 2000);
  applyUpdate(s, edits("e2", ["/home/u/proj/no.ts"], "failed"), T0 + MIN + 3000);
  applyUpdate(s, edits("e3", ["/home/u/proj/src/parse.ts"]), T0 + MIN + 4000);
  applyUpdate(s, said("Fixed.\n\nShall I **commit it?**", "m3"), T0 + MIN + 5000);
  turnEnded(s, "end_turn", null, T0 + MIN + 6000);
  shows(place, true, T0 + 3 * MIN);
  const keys = place.last.items.map((it: PaneItem) => it.key);
  assert.deepEqual(place.aways, [{ from: "seen", since: T0 + MIN, key: keys[3], stepKey: keys[3], steps: 3, replies: 2, test: null,
    files: ["/etc/lab.conf", "src/parse.ts"], fileCount: 2, asks: "question", partial: false,
    last: { ask: "Fix the parser", reply: "Fixed.\n\nShall I **commit it?**" } }], "the reply it was writing went on: from it on");
  read.join(other);
  assert.deepEqual(other.aways, [], "shown while another window shows it");
  read.leave(other);
  shows(place, false, T0 + 4 * MIN);
  shows(place, true, T0 + 9 * MIN);
  assert.equal(place.aways.length, 1, "nothing done meanwhile");
  read.dispose();
});

test("since your last message, where no window showed it: three steps or a file changed, not its reply alone; never what a reopened chat replays", () => {
  const ago = T0 + 5 * MIN;
  const reply = viewOf((s) => {
    turnStarted(s, "Fix it", T0);
    applyUpdate(s, said("Fixed", "m1"), T0 + 1);
  }).state;
  assert.equal(awayOf(reply, null, ago), null);
  applyUpdate(reply, edits("e1", ["src/a.ts"]), T0 + 2);
  assert.deepEqual([awayOf(reply, null, ago)?.from, awayOf(reply, null, ago)?.steps], ["you", 1]);
  const opened = viewOf((s) => {
    applyUpdate(s, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Fix it" } }, T0);
    for (let i = 0; i < 5; i++) applyUpdate(s, edits(`e${i}`, ["src/a.ts"]), T0 + 1 + i);
  }).state;
  assert.equal(awayOf(opened, null, ago), null);
});

test("where you left a long chat, further back than a page: read back to it", () => {
  const { read, view } = setup(viewOf((s) => {
    turnStarted(s, "Fix them all", T0);
    for (let i = 0; i < LIMIT + 20; i++) applyUpdate(s, edits(`e${i}`, [`src/${i}.ts`]), T0 + 1 + i);
  }));
  const place = new Place();
  read.join(place);
  assert.deepEqual([place.aways[0].steps, place.aways[0].fileCount, place.aways[0].files.length], [LIMIT + 20, LIMIT + 20, AWAY_CAPS.AWAY_FILES]);
  assert.ok(place.last.items.some((it: PaneItem) => it.key === place.aways[0].stepKey), view.key);
  read.dispose();
});

// (its Recap: from the whole chat, what its page starts after too)
test("what you asked last and the reply to it, before a long task's steps, come with where you left", () => {
  const state = viewOf((s) => {
    turnStarted(s, "Fix them all", T0);
    applyUpdate(s, said("On it: file by file.", "m1"), T0 + 1);
    for (let i = 0; i < LIMIT + 20; i++) applyUpdate(s, edits(`e${i}`, [`src/${i}.ts`]), T0 + 2 + i);
  }).state;
  assert.deepEqual(awayOf(state, null, T0 + 5 * MIN)!.last, { ask: "Fix them all", reply: "On it: file by file." });
  turnEnded(state, "end_turn", null, T0 + MIN);
  turnStarted(state, "/compact", T0 + 2 * MIN);
  for (let i = 0; i < 3; i++) applyUpdate(state, edits(`c${i}`, []), T0 + 2 * MIN + i + 1);
  assert.deepEqual(awayOf(state, null, T0 + 5 * MIN)!.last, { ask: "Fix them all", reply: "On it: file by file." });
});

test("a chat longer than a page: the newest page, and Show Earlier brings the rest", async () => {
  const { view, read } = setup(viewOf(longChat(150))); // (300 items)
  const all = toPaneItems(view.state, NAME);
  assert.equal(all.length, 300);
  const place = new Place();
  read.join(place);
  assert.deepEqual([place.last.items.length, place.last.more], [LIMIT, true]);
  assert.deepEqual(place.last.items, all.slice(-LIMIT));
  await read.more(place);
  assert.deepEqual([place.last.items.length, place.last.more], [2 * LIMIT, true], "twice as far back");
  await read.more(place);
  assert.deepEqual([place.last.items.length, place.last.more], [300, false], "all of it");
  assert.deepEqual(place.last.items, all);
  // back at the newest: a page again
  await read.latest(place);
  assert.deepEqual([place.last.items.length, place.last.more], [LIMIT, true]);
  read.dispose();
});

test("past LIMIT_MAX items: Show Earlier opens the past view, Show Later goes back toward the newest", async () => {
  // (2,000 entries kept, each reply with its thinking: 4,000 items and the note that earlier ones aren't kept)
  const { view, read } = setup(viewOf((s) => {
    for (let i = 0; i < 2000; i++) {
      applyUpdate(s, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: `thinking ${i}` }, messageId: `m${i}` }, T0 + i);
      applyUpdate(s, said(`reply ${i}`, `m${i}`), T0 + i);
    }
  }));
  const all = toPaneItems(view.state, NAME);
  assert.equal(all.length, 4000);
  const place = new Place();
  read.join(place);
  while (place.last.items.length < LIMIT_MAX) await read.more(place);
  assert.deepEqual([place.last.items.length, place.last.more, place.last.past], [LIMIT_MAX, true, undefined]);
  const first = place.last.items[0].key;
  await read.more(place);
  const past = place.last;
  const at = all.findIndex((it) => it.key === first);
  assert.equal(past.items[0].key, all[at - PAST_PAGE].key, "PAST_PAGE more before what it showed");
  assert.ok(past.items.length <= LIMIT_MAX);
  assert.deepEqual([past.more, past.past], [true, { key: first, later: true }]);
  await read.later(place);
  assert.ok(place.last.items.at(-1).key !== past.items.at(-1).key, "further toward the newest");
  // a bookmark in the newest part: back there, where to go told
  await read.reach(place, all.at(-3)!.key);
  assert.deepEqual([place.last.past, place.last.reach, place.last.reached], [undefined, all.at(-3)!.key, "here"]);
  read.dispose();
});

test("a bookmark further back than shown: read back to it, its place told where to go; one gone said so", async () => {
  const { view, read } = setup(viewOf(longChat(150)));
  const all = toPaneItems(view.state, NAME);
  const [a, b] = [new Place(), new Place()];
  read.join(a);
  read.join(b);
  await read.reach(a, all[10].key);
  assert.deepEqual([a.last.reach, a.last.reached, a.last.items.length], [all[10].key, "here", 300]);
  assert.ok(a.last.items.some((it: PaneItem) => it.key === all[10].key));
  assert.equal(b.last.reach, undefined, "the other place: the conversation, without where to go");
  await read.reach(a, "acp-gone");
  assert.deepEqual([a.last.reach, a.last.reached], ["acp-gone", "gone"]);
  // (the items around a message, as the past view and a whole-chat search read them)
  const slice = await read.sliceOf(all[100].key, 2, 3);
  assert.deepEqual(slice, { ok: true, key: all[100].key, found: true, items: all.slice(98, 104), earlier: true, later: true });
  assert.deepEqual(await read.sliceOf("acp-gone", 2, 3), { ok: true, key: "acp-gone", found: false });
  read.dispose();
});

test("each item cut as pane.py cuts Claude's: words at 20,000 characters, a step's input and output at 24 lines, its change at 40", () => {
  const output = Array.from({ length: 100 }, (_, i) => `out ${i}`).join("\n");
  const was = Array.from({ length: 100 }, (_, i) => `a${i}`).join("\n") + "\n";
  const { read } = setup(viewOf((s) => {
    turnStarted(s, "y".repeat(30_000), T0 + 1);
    applyUpdate(s, said("x".repeat(50_000)), T0 + 2);
    applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "t1", title: "ls", status: "completed",
                     content: [{ type: "content", content: { type: "text", text: output } }] }, T0 + 3);
    applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "e1", title: "Edit", kind: "edit", status: "completed",
                     content: [{ type: "diff", path: "/home/u/proj/f.txt", oldText: was, newText: was.replace(/a/g, "b") }] }, T0 + 4);
  }));
  const place = new Place();
  read.join(place);
  const [you, reply, step, edit] = place.last.items as PaneItem[];
  assert.equal(you.text, "y".repeat(19_999) + "\n…");
  assert.equal(reply.text, "x".repeat(19_999) + "\n…");
  assert.equal(step.output, Array.from({ length: 24 }, (_, i) => `out ${i}`).join("\n") + "\n…");
  assert.equal(edit.diff!.length, 41);
  assert.equal(edit.diff![40], `… (${1 + 200 - 40} more lines)`);
  read.dispose();
});

test("the changes in one conversation: 600 lines in all, the newest whole, older ones a glimpse", () => {
  const was = Array.from({ length: 30 }, (_, i) => `a${i}`).join("\n") + "\n";
  const { read } = setup(viewOf((s) => {
    for (let i = 0; i < 20; i++)
      applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: `e${i}`, title: "Edit", kind: "edit", status: "completed",
                       content: [{ type: "diff", path: `/home/u/proj/f${i}.txt`, oldText: was, newText: was.replace(/a/g, "b") }] }, T0 + i);
  }));
  const place = new Place();
  read.join(place);
  const diffs = (place.last.items as PaneItem[]).map((it) => it.diff!);
  // (each change: 1 + 30 + 30 lines, its first 40 and the note; the newest 14 whole, 574 lines, the one before them the
  // 26 left, the older ones their first 6)
  assert.deepEqual(diffs.map((d) => d.length), [...Array(5).fill(7), 27, ...Array(14).fill(41)]);
  assert.deepEqual([diffs[0][6], diffs[5][26]], ["… (35 more lines)", "… (15 more lines)"]);
  read.dispose();
});

test("the host is told the chat shows while a place has it, till the last one leaves", () => {
  const { fake, view, read } = setup();
  const [a, b] = [new Place(), new Place()];
  read.join(a);
  read.join(b);
  assert.deepEqual(fake.shows, [view.key], "once for the read");
  read.leave(a);
  assert.equal(fake.released, 0);
  read.leave(b);
  assert.equal(fake.released, 1, "the last place gone: let go");
  assert.ok(read.empty);
  read.join(a);
  assert.deepEqual(fake.shows, [view.key, view.key]);
  read.dispose();
  assert.equal(fake.released, 2);
});

test("a chat that closed keeps its conversation, closed, with nothing asked; one the host never had: closed, to reopen", async () => {
  const ask: AcpAsk = { id: "ask-1", chatKey: "", toolCallId: null, title: "Go?", kind: null, diff: [], command: "", at: T0, options: [] };
  const { fake, view, read } = setup(viewOf((s) => turnStarted(s, "hello", T0 + 1), "s-1", [ask]));
  const place = new Place();
  read.join(place);
  assert.equal(place.last.permissions.length, 1);
  view.state.state = "closed";
  fake.views.delete(view.key);
  fake.changed(view.key);
  await wait(TICK_MS + 30);
  assert.deepEqual([place.last.ok, place.last.closed, place.last.permissions, place.last.items.length], [true, true, [], 1]);
  read.dispose();
  const none = new AcpRead(fake.host, "acp||acp:gemini|nope", DEPS);
  const other = new Place();
  none.join(other);
  assert.deepEqual(other.last, { ok: false, reopen: true, message: "This chat is closed." });
  none.dispose();
  // (with its title as Talpy Den knows it, as one line)
  const titled = new AcpRead(fake.host, "acp||acp:gemini|nope", { ...DEPS, title: () => "Fix the build\nand the tests" });
  const third = new Place();
  titled.join(third);
  assert.deepEqual(third.last, { ok: false, reopen: true, message: "This chat is closed.", name: "Fix the build and the tests" });
  titled.dispose();
});

// A Reopen that didn't open the chat: why, with its Reopen still there (Cancel on a question, the agent not installed,
// a start that failed), till the host has the chat; one trying again can't help (the agent can't reopen chats): why alone
test("a Reopen that failed says why beside its Reopen; one that can't ever work says why alone", async () => {
  const fake = new FakeHost();
  const read = new AcpRead(fake.host, "acp||acp:gemini|nope", { ...DEPS, title: () => "Fix the build" });
  const place = new Place();
  read.join(place);
  read.opening(Promise.resolve({ ok: false, message: "Gemini CLI isn't installed on this computer." }));
  await wait(10);
  assert.deepEqual(place.last, { ok: false, reopen: true, message: "Gemini CLI isn't installed on this computer.", name: "Fix the build" });
  read.opening(Promise.reject(new Error("It ended")));
  await wait(10);
  assert.deepEqual(place.last, { ok: false, reopen: true, message: "It ended", name: "Fix the build" });
  read.opening(Promise.resolve({ ok: false, message: "This agent can't reopen chats.", final: true }));
  await wait(10);
  assert.deepEqual(place.last, { ok: false, message: "This agent can't reopen chats." });
  read.dispose();
});

// A plan an agent asks to go on with: whole in its chat's page, its start in a row (every push has it) and in what a
// notification says; what hides or reorders its text written out
test("a plan to approve: the chat's page has all of it, a row its start, a notification its title and first lines", () => {
  const plan = `# Plan\n\n## Speed up the parser\u202e\n\n1. Read the file **once**\n${"2. Keep it\n".repeat(1000)}`;
  const ask: AcpAsk = { id: "ask-1", chatKey: "", toolCallId: "t1", title: "Implement this plan?", kind: "switch_mode", diff: [], command: "", at: T0, plan,
                        options: [{ id: "yes", label: "Yes, implement this plan", kind: "allow_once" }, { id: "no", label: "No", kind: "reject_once" }] };
  const { read } = setup(viewOf((s) => turnStarted(s, "hello", T0 + 1), "s-1", [ask]));
  const place = new Place();
  read.join(place);
  const whole = place.last.permissions[0].plan!, start = permissionOf(ask).plan!;
  assert.deepEqual([whole.text, whole.cut, whole.title], [plan.replace("\u202e", "\\u202e"), false, "Speed up the parser"]);
  assert.deepEqual([start.text.startsWith("# Plan\n\n## Speed up the parser\\u202e"), start.text.length < 4100, start.cut, start.title], [true, true, true, "Speed up the parser"]);
  assert.equal(permissionOf(ask).plan, start, "made once: each push makes every row again");
  const said = askHead(permissionOf(ask));
  assert.match(said.text, /^Implement this plan\? · Speed up the parser\S* · Read the file once · Keep it · .* … Open to read it all$/);
  assert.equal(said.cut, true, "more to it: no yes where nothing opens it");
  const short = { ...ask, plan: "## Fix it\nThe test first" };
  assert.deepEqual(askHead(permissionOf(short)), { text: "Implement this plan? · Fix it · The test first", cut: false });
  read.dispose();
});

// What a tool of the agent's own says as it asks: beside its title, cut in a row as an argument is, whole on the page
test("an ask with words of its own: a row and a notification have their start, the chat's page all of them", () => {
  const says = `Saved to: /work/plan.md\n\n${"Read it\u202e\n".repeat(400)}end`;
  const ask: AcpAsk = { id: "ask-1", chatKey: "", toolCallId: "t1", title: "ExitPlanMode", kind: "other", diff: [], command: "", at: T0, says,
                        options: [{ id: "yes", label: "Yes", kind: "allow_once" }, { id: "no", label: "No", kind: "reject_once" }] };
  const { read } = setup(viewOf((s) => turnStarted(s, "hello", T0 + 1), "s-1", [ask]));
  const place = new Place();
  read.join(place);
  const row = permissionOf(ask), page = place.last.permissions[0];
  assert.deepEqual([page.plan, page.args], [undefined, [`says: ${says.replaceAll("\u202e", "\\u202e")}`]]);
  assert.ok(row.args!.length === 1 && row.args![0].startsWith("says: Saved to: /work/plan.md\n") && row.args![0].length < 2000);
  assert.deepEqual([askHead(row).cut, /^says: Saved to: \/work\/plan\.md .*Open to read it all$/.test(askHead(row).text)], [true, true], askHead(row).text);
  read.dispose();
});

// A link an agent asks to open: its chat's page has the whole address under "Opens <host>", the host set off in it (an
// address can lead with a familiar name and send what it carries elsewhere); its notification still says the host only
test("a link ask: the chat's page has its whole address, its host set off; the notification the host only", () => {
  const url = "https://accounts.example.com/o/oauth2/auth?client_id=1&redirect_uri=https://evil.example/cb";
  const ask: AcpAsk = { id: "ask-1", chatKey: "", toolCallId: null, title: "Sign in", kind: null, diff: [], command: "", at: T0, url,
                        options: [{ id: "open", label: "Open", kind: "allow_once" }] };
  const { read } = setup(viewOf((s) => turnStarted(s, "hello", T0 + 1), "s-1", [ask]));
  const place = new Place();
  read.join(place);
  const p = place.last.permissions[0];
  assert.deepEqual([p.args, p.link], [["Opens accounts.example.com"], url]);
  assert.deepEqual(linkParts(p.link!), { before: "https://", host: "accounts.example.com", rest: "/o/oauth2/auth?client_id=1&redirect_uri=https://evil.example/cb" });
  assert.equal(askHead(p).text, "Opens accounts.example.com", "the notification: the host only");
  assert.equal(permissionOf(ask).link, undefined, "a row's: as it was");
  read.dispose();
  // what reorders or hides text as escapes; a long one cut; the host with its port; one with no scheme: as it is
  assert.equal(linkShown("https://a.example/\u202ex"), "https://a.example/\\u202ex");
  const long = linkShown("https://a.example/" + "x".repeat(LINK_CHARS));
  assert.deepEqual([long.length, long.endsWith("x…")], [LINK_CHARS, true]);
  assert.deepEqual(linkParts("http://[::1]:8080#top"), { before: "http://", host: "[::1]:8080", rest: "#top" });
  assert.deepEqual(linkParts("a.example"), { before: "", host: "", rest: "a.example" });
});

// The files it made or names, and the pictures it sends as their bytes: lines under what they're of (made.ts), and only
// what a place shows may be asked for
test("a file its reply names and a picture it sent get lines; only those may be unfolded, as long as they're shown", async () => {
  const PNG = "iVBORw0KGgoAAAA=";
  const view = viewOf((s) => {
    turnStarted(s, "Draw it", T0 + 1);
    applyUpdate(s, said("In out/shot.png.", "m1"), T0 + 2);
    applyUpdate(s, { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "image", mimeType: "image/png", data: PNG } }, T0 + 3);
  });
  view.began = T0;
  const fake = new FakeHost();
  fake.views.set(view.key, view);
  const asked: Record<string, any>[] = [];
  const reply = view.state.entries[1].id;
  const lines = [{ kind: "made", key: `${reply}/made/0`, of: reply, text: "shot.png", made: { path: "/home/u/proj/out/shot.png", type: "picture", name: "shot.png", size: 9 } },
                 { kind: "made", key: "other/made/0", of: "other", text: "id_rsa", made: { path: "/home/u/.ssh/id_rsa", type: "picture", name: "x", size: 9 } }];
  const read = new AcpRead(fake.host, view.key, { ...DEPS, named: async (text) => (asked.push(JSON.parse(text)), { ok: true, lines }) });
  const place = new Place();
  const told = async () => (fake.changed(view.key), await wait(TICK_MS + 20));
  read.join(place);
  await told();
  assert.equal(asked.length, 0, "as it writes: nothing asked");
  const sent = () => (place.last.items as PaneItem[]).filter((i) => i.kind === "made").map((i) => [i.key, i.of, i.made!.path, i.made!.name, i.made!.type]);
  turnEnded(view.state, "end_turn", null, T0 + 4);
  await told();
  await wait(TICK_MS + 20);
  assert.deepEqual([asked.length, asked[0].cwd, asked[0].began], [1, "/home/u/proj", T0]);
  const pictures = [...view.state.pictures.keys()];
  assert.deepEqual(sent().sort(), [[`${reply}/made/0`, reply, "/home/u/proj/out/shot.png", "shot.png", "picture"], [`${reply}/picture/0`, reply, "", "picture-1.png", "picture"]].sort());
  assert.deepEqual([[...read.made.paths], [...read.made.steps]], [["/home/u/proj/out/shot.png"], pictures]);
  assert.deepEqual([read.picture(pictures[0]), read.picture("nothing"), read.picture("__proto__")], [{ name: "picture-1.png", mime: "image/png", data: PNG }, null, null]);
  read.leave(place);
  read.dispose();
});

test("the Review tab's files: each changed file with its counts and lines, none without its path", () => {
  const files = Array.from({ length: MAX_LIST + 2 }, (_, i) => ({ type: "diff" as const, path: `/home/u/proj/f${i}.txt`, oldText: "a\n", newText: "b\n" }));
  const { read } = setup(viewOf((s) => {
    applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "e1", title: "Edit", kind: "edit", status: "completed",
                     content: [{ type: "diff", path: "/home/u/proj/src/a.ts", oldText: "x\ny\n", newText: "x\nz\nw\n" },
                               { type: "diff", path: "/home/u/proj/new.md", oldText: null, newText: "# New\n" },
                               { type: "diff", path: "/etc/hosts", oldText: "1\n", newText: "2\n" }] }, T0 + 1);
    applyUpdate(s, { sessionUpdate: "session_info_update", title: "Tidy the parser" }, T0 + 2);
  }));
  const r = read.review!();
  assert.deepEqual(r, {
    ok: true, message: "Tidy the parser", tests: null, editedAt: null, repos: [], reviewedAt: null,
    files: [
      { label: "src/a.ts", path: "/home/u/proj/src/a.ts", added: 2, removed: 1, diff: ["@@ -1,2 +1,3 @@", " x", "-y", "+z", "+w"], created: false, deleted: false, binary: false, unknown: false },
      { label: "new.md", path: "/home/u/proj/new.md", added: 1, removed: 0, diff: ["@@ -0,0 +1,1 @@", "+# New"], created: true, deleted: false, binary: false, unknown: false },
      { label: "/etc/hosts", path: "/etc/hosts", added: 1, removed: 1, diff: ["@@ -1,1 +1,1 @@", "-1", "+2"], created: false, deleted: false, binary: false, unknown: false },
    ],
  });
  // (changes past a step's list: said under its last file, never as a file of its own)
  const many = setup(viewOf((s) => applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "m", title: "Edit", status: "completed", content: files }, T0)));
  const listed = many.read.review!().files;
  assert.equal(listed.length, MAX_LIST);
  assert.ok(listed.every((f) => f.path && f.label));
  assert.equal(listed.at(-1)!.diff.at(-1), "… and 2 more changes not shown");
  // (a long change: its first 400 lines, as Claude's)
  const long = Array.from({ length: 500 }, (_, i) => `l${i}`).join("\n") + "\n";
  const big = setup(viewOf((s) => applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "b", title: "Write", status: "completed",
                                                   content: [{ type: "diff", path: "/home/u/proj/big.txt", oldText: null, newText: long }] }, T0)));
  const file = big.read.review!().files[0];
  assert.deepEqual([file.added, file.diff.length, file.diff.at(-1)], [500, 401, "… (101 more lines)"]);
  // (a long change of a step with more changes than kept: the count said after its lines cut, never among them)
  const longFiles = files.map((f, i) => (i === MAX_LIST - 1 ? { ...f, oldText: null, newText: long } : f));
  const both = setup(viewOf((s) => applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "l", title: "Edit", status: "completed", content: longFiles }, T0)));
  const last = both.read.review!().files.at(-1)!;
  assert.deepEqual(last.diff.slice(-2), ["… (101 more lines)", "… and 2 more changes not shown"]);
  for (const r of [read, many.read, big.read, both.read]) r.dispose();
});

// (as pane.py cuts Claude's: its values, read there, and talpy_den.py's for the Review tab)
test("each cap is pane.py's", () => {
  const code = join(__dirname, "../../../package/contents/code");
  const valueIn = (file: string, name: string) => Number(new RegExp(`^${name} = (\\d+)`, "m").exec(readFileSync(join(code, file), "utf8"))?.[1]);
  const { DIFF_LINE_CHARS, ...named } = PANE_CAPS;
  for (const [name, value] of Object.entries(named)) assert.equal(value, valueIn("pane.py", name), name);
  for (const [name, value] of Object.entries(REVIEW_CAPS)) assert.equal(value, valueIn("talpy_den.py", name), name);
  const { AWAY_MIN_MS, ...away } = AWAY_CAPS;
  for (const [name, value] of Object.entries(away)) assert.equal(value, valueIn("turns.py", name), name);
  assert.match(readFileSync(join(code, "turns.py"), "utf8"), new RegExp(`^AWAY_MIN_MS = ${AWAY_MIN_MS / 1000} \\* 1000 `, "m"));
  // (a diff line's characters: written in place there)
  assert.match(readFileSync(join(code, "pane.py"), "utf8"), new RegExp(`shown = \\[l\\[:${DIFF_LINE_CHARS}\\] for l in lines\\[:EDIT_DIFF_LINES\\]\\]`));
  // (an agent's ask is cut as Claude's: talpy_den.py's DIFF_LINES, each line as the chat's)
  assert.deepEqual([ASK_DIFF_LINES, ASK_LINE_CHARS], [REVIEW_CAPS.DIFF_LINES, DIFF_LINE_CHARS]);
});

test("an agent chat's read by its row's key, or found by its id; without the agents' host, why not", () => {
  const fake = new FakeHost();
  const view = viewOf(undefined, "sess/1 x"); // (an id not safe in a route: its chat id is its hash)
  fake.views.set(view.key, view);
  const place = new Place();
  for (const key of [view.key, `${GEMINI}/${view.chatId}/chat`]) { // (a row's key; the Recap's, which names no machine)
    const read = acpReadOf(fake.host, { host: "", profileDir: GEMINI, chatIdNow: view.chatId, chatKey: key });
    assert.ok(read instanceof AcpRead);
    assert.equal(read.chatKey, view.key);
    read.dispose();
  }
  // (a row of another machine with that key: never this computer's chat)
  const there = acpReadOf(fake.host, { host: "lab", profileDir: GEMINI, chatIdNow: view.chatId, chatKey: view.key });
  assert.ok(there instanceof AcpRead && there.chatKey !== view.key);
  there.dispose();
  const none = acpReadOf(undefined, { host: "", profileDir: GEMINI, chatIdNow: view.chatId, chatKey: view.key });
  none.join(place);
  assert.deepEqual(place.last, { ok: false, message: "Coding agents aren't available here." });
  none.dispose();
});

test("a note's words cut as a message's", () => {
  const { read } = setup(viewOf((s) => addNote(s, "e".repeat(30_000), true, T0)));
  const place = new Place();
  read.join(place);
  assert.equal(place.last.items[0].text.length, 20_001);
  read.dispose();
});
