// One chat's state from its agent's session/update notifications (core/src/agents/acp/chat.ts): messages merged
// chunk by chunk, steps and their changes, the notes a turn's end adds, and the bounds a long chat or a huge output
// keeps to.

import * as assert from "node:assert/strict";
import { test } from "node:test";
import type * as acp from "@agentclientprotocol/sdk";
import {
  ABOUT_CHARS,
  addNote,
  applyUpdate,
  askCame,
  COMMANDS_CHARS,
  configOptionsOf,
  differing,
  fileOf,
  formAnswered,
  ID_CHARS,
  KIND_CHARS,
  LINE_CHARS,
  CHAT_CHARS,
  MAX_ENTRIES,
  MAX_LIST,
  MAX_TEXT,
  NAME_CHARS,
  newChatState,
  OPTIONS_CHARS,
  PICTURE_MAX,
  PICTURES_COUNT,
  PICTURES_EACH,
  PICTURES_MAX,
  STEP_DIFF_CHARS,
  SVG_MAX,
  turnEnded,
  turnStarted,
  type AcpChatState,
} from "../src/agents/acp/chat";

const T0 = 1_765_000_000_000;
type ChunkKind = "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk";

function chunk(kind: ChunkKind, text: string, messageId?: string): acp.SessionUpdate {
  return { sessionUpdate: kind, content: { type: "text", text }, ...(messageId ? { messageId } : {}) };
}

function fresh(): AcpChatState {
  return newChatState("sess-1", "/home/u/proj", T0);
}

function apply(s: AcpChatState, ...updates: acp.SessionUpdate[]): AcpChatState {
  let at = s.lastAt;
  for (const u of updates) applyUpdate(s, u, ++at);
  return s;
}

test("a new chat starts empty, starting", () => {
  const s = fresh();
  assert.equal(s.sessionId, "sess-1");
  assert.equal(s.cwd, "/home/u/proj");
  assert.equal(s.state, "starting");
  assert.equal(s.title, null);
  assert.equal(s.stoppedWhy, null);
  assert.deepEqual(s.entries, []);
  assert.equal(s.tools.size, 0);
  assert.equal(s.droppedTools.size, 0);
  assert.equal(s.startedAt, T0);
  assert.equal(s.lastAt, T0);
});

test("chunks with one messageId merge into one reply, its thinking beside its text", () => {
  const s = apply(
    fresh(),
    chunk("agent_thought_chunk", "Looking at ", "m1"),
    chunk("agent_thought_chunk", "the tests.", "m1"),
    chunk("agent_message_chunk", "All ", "m1"),
    chunk("agent_message_chunk", "pass.", "m1"),
  );
  assert.equal(s.entries.length, 1);
  const r = s.entries[0];
  assert.ok(r.kind === "reply");
  assert.equal(r.text, "All pass.");
  assert.equal(r.thinking, "Looking at the tests.");
  assert.equal(r.at, T0 + 1);
  assert.equal(s.lastAt, T0, "opening: its history replayed isn't a use of it");
  // (a new messageId is a new message)
  s.state = "working";
  apply(s, chunk("agent_message_chunk", "Next.", "m2"));
  assert.equal(s.lastAt, s.entries[1].at);
  assert.equal(s.entries.length, 2);
  assert.ok(s.entries[1].kind === "reply" && s.entries[1].text === "Next.");
  assert.notEqual(s.entries[0].id, s.entries[1].id);
});

test("chunks without a messageId go on the last message while nothing else came after", () => {
  const s = apply(fresh(), chunk("user_message_chunk", "Fix "), chunk("user_message_chunk", "the build"));
  apply(s, chunk("agent_message_chunk", "On "), chunk("agent_message_chunk", "it."));
  assert.deepEqual(s.entries.map((e) => [e.kind, "text" in e ? e.text : ""]), [["you", "Fix the build"], ["reply", "On it."]]);
  // a step in between: the next words are a reply of their own, after it
  apply(s, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Run tests" }, chunk("agent_message_chunk", "Done."));
  assert.deepEqual(s.entries.map((e) => e.kind), ["you", "reply", "tool", "reply"]);
  // thinking after a reply's text starts the next reply, so the chat reads in order
  apply(s, chunk("agent_thought_chunk", "Anything else?"));
  assert.equal(s.entries.length, 5);
  const last = s.entries[4];
  assert.ok(last.kind === "reply" && last.thinking === "Anything else?" && last.text === "");
});

// A plan, an ask or a form you answered between the agent's words: those after it start a reply of their own, never
// run on from those before ("…a few details.Pushed.")
test("the agent's words after a plan, an ask or an answered form start a reply of their own", () => {
  const s = apply(fresh(), chunk("agent_message_chunk", "First the plan."));
  apply(s, { sessionUpdate: "plan", entries: [{ content: "Push", status: "pending", priority: "medium" }] }, chunk("agent_message_chunk", "Planned."));
  askCame(s);
  apply(s, chunk("agent_message_chunk", "Asked."), chunk("agent_message_chunk", " Still asked."));
  apply(s, chunk("agent_message_chunk", "Before I push, a few details."));
  formAnswered(s, [{ question: "Branch", header: "", multiSelect: false, options: [{ label: "main", description: "" }] }], { Branch: ["main"] }, s.lastAt + 1);
  apply(s, chunk("agent_message_chunk", "Pushed."));
  assert.deepEqual(s.entries.map((e) => [e.kind, e.kind === "reply" ? e.text : ""]), [
    ["reply", "First the plan."], ["reply", "Planned."], ["reply", "Asked. Still asked.Before I push, a few details."], ["form", ""], ["reply", "Pushed."],
  ]);
  const form = s.entries[3];
  assert.ok(form.kind === "form");
  assert.deepEqual([form.state, form.questions[0].picked, form.answer], ["answered", ["main"], "main"]);
});

test("your own message isn't added to by the agent's chunks; while it works, its echo of it is dropped", () => {
  const s = fresh();
  turnStarted(s, "hi there", T0 + 5);
  assert.equal(s.state, "working");
  assert.equal(s.lastAt, T0 + 5);
  assert.deepEqual(s.entries.map((e) => e.kind), ["you"]);
  // (an agent repeating the prompt as it takes it, in pieces)
  apply(s, chunk("user_message_chunk", "hi "), chunk("user_message_chunk", "there"));
  assert.deepEqual(s.entries.map((e) => [e.kind, "text" in e ? e.text : ""]), [["you", "hi there"]]);
  // more than the prompt: a message of its own, not added to yours
  apply(s, chunk("user_message_chunk", "and more"));
  assert.deepEqual(s.entries.map((e) => [e.kind, "text" in e ? e.text : ""]), [["you", "hi there"], ["you", "and more"]]);
  // the file it names, given back as a link, or as the text an agent makes of one: nothing added, at work or read back
  const link = { type: "resource_link" as const, uri: "file:///w/app/src/a%20b.ts", name: "a b.ts" };
  const named = newChatState("s", "/w/app", T0);
  turnStarted(named, 'See @"src/a b.ts".', T0);
  applyUpdate(named, { sessionUpdate: "user_message_chunk", content: { type: "text", text: 'See @"src/a b.ts".' } }, T0);
  applyUpdate(named, { sessionUpdate: "user_message_chunk", content: link }, T0);
  applyUpdate(named, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "[@a b.ts](file:///w/app/src/a%20b.ts)" } }, T0);
  assert.deepEqual(named.entries.map((e) => "text" in e && e.text), ['See @"src/a b.ts".']);
  applyUpdate(named, { sessionUpdate: "user_message_chunk", content: { ...link, uri: "file:///w/app/other.ts" } }, T0);
  assert.equal(named.entries.length, 2, "a file it doesn't name shows by its address");
  // read back with an id for each message, a link in one part with its words: a message's own words, nothing of the
  // one before it
  const back = newChatState("s", "/w/app", T0);
  const part = (messageId: string, text: string) => applyUpdate(back, { sessionUpdate: "user_message_chunk", messageId, content: { type: "text", text } }, T0);
  part("a", "See @app/(auth)/page.tsx[@page.tsx](file:///w/app/app/(auth)/page.tsx)");
  part("a", "[@page.tsx](file:///w/app/app/(auth)/page.tsx)");
  part("b", "/w/app/app/(auth)/page.tsx");
  assert.deepEqual(back.entries.map((e) => "text" in e && e.text), ["See @app/(auth)/page.tsx", "/w/app/app/(auth)/page.tsx"]);
  // the same words when it isn't at work on yours (a history read back): kept
  const idle = fresh();
  turnStarted(idle, "hi", T0 + 1);
  turnEnded(idle, "end_turn", null, T0 + 2);
  apply(idle, chunk("user_message_chunk", "hi"));
  assert.deepEqual(idle.entries.map((e) => [e.kind, "text" in e ? e.text : ""]), [["you", "hi"], ["you", "hi"]]);
});

test("a step goes pending → in_progress → completed, each update changing only what it carries", () => {
  const s = apply(fresh(), {
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "npm test",
    kind: "execute",
    status: "pending",
    rawInput: { command: "npm test" },
    locations: [{ path: "/home/u/proj/package.json", line: 3 }],
  });
  assert.deepEqual(s.entries.map((e) => [e.kind, e.id]), [["tool", "t1"]]);
  const t = s.tools.get("t1")!;
  assert.deepEqual({ ...t }, {
    id: "t1",
    title: "npm test",
    kind: "execute",
    status: "pending",
    input: { command: "npm test" },
    output: "",
    diffs: [],
    locations: [{ path: "/home/u/proj/package.json", line: 3 }],
    chars: t.chars,
  });
  apply(s, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress" });
  assert.equal(t.status, "in_progress");
  assert.equal(t.title, "npm test");
  assert.deepEqual(t.input, { command: "npm test" });
  apply(s, {
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    content: [{ type: "content", content: { type: "text", text: "1 passing" } }],
  });
  assert.equal(t.output, "1 passing");
  // (the SDK: an update's content replaces the step's content, so its texts are all of the output so far)
  apply(s, {
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "completed",
    content: [
      { type: "content", content: { type: "text", text: "1 passing" } },
      { type: "content", content: { type: "text", text: "2 passing" } },
    ],
    locations: null,
  });
  assert.equal(t.status, "completed");
  assert.equal(t.output, "1 passing\n2 passing");
  assert.deepEqual(t.locations, [{ path: "/home/u/proj/package.json", line: 3 }]);
  assert.equal(s.entries.length, 1);
});

test("a diff update records the file's path, old text and new text", () => {
  const s = apply(
    fresh(),
    { sessionUpdate: "tool_call", toolCallId: "e1", title: "Edit f.txt", kind: "edit", status: "pending" },
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "e1",
      content: [
        { type: "diff", path: "/home/u/proj/f.txt", oldText: "a\nb\n", newText: "a\nc\n" },
        { type: "diff", path: "/home/u/proj/new.txt", newText: "new\n" },
      ],
    },
  );
  const t = s.tools.get("e1")!;
  assert.deepEqual(t.diffs, [
    { path: "/home/u/proj/f.txt", oldText: "a\nb\n", newText: "a\nc\n" },
    { path: "/home/u/proj/new.txt", oldText: null, newText: "new\n" },
  ]);
  // (an update with text only keeps the step's changes: the Review tab still has them)
  apply(s, {
    sessionUpdate: "tool_call_update",
    toolCallId: "e1",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "Edited 2 files" } }],
  });
  assert.equal(t.output, "Edited 2 files");
  assert.equal(t.diffs.length, 2);
});

test("a command's output sent beside its step's content, in _meta as terminals have it, is added up as it comes", () => {
  // (one agent's: a terminal in its content, each piece under terminal_output_delta, its end content of the terminal alone)
  const piece = (id: string, meta: Record<string, unknown>, more: Partial<acp.ToolCallUpdate> = {}): acp.SessionUpdate =>
    ({ sessionUpdate: "tool_call_update", toolCallId: id, _meta: meta, ...more });
  const terminal: acp.ToolCallContent[] = [{ type: "terminal", terminalId: "c1" }];
  const s = apply(fresh(),
    { sessionUpdate: "tool_call", toolCallId: "c1", title: "npm test", kind: "execute", status: "in_progress", content: terminal, _meta: { terminal_info: { cwd: "/home/u/proj", terminal_id: "c1" } } },
    piece("c1", { terminal_output_delta: { data: "\x1b[32mok\x1b[0m 1\n", terminal_id: "c1" } }),
    piece("c1", { terminal_output_delta: { data: "10%\r100%\r\n", terminal_id: "c1" } }, { content: terminal }));
  const t = s.tools.get("c1")!;
  assert.match(t.output, /ok.* 1\n10%/s);
  apply(s, piece("c1", { terminal_output_delta: { data: "not ok 2", terminal_id: "c1" }, terminal_exit: { exit_code: 1, signal: null, terminal_id: "c1" } }, { status: "failed", content: terminal }));
  assert.equal(t.output, "Exit code 1\nok 1\n100%\nnot ok 2");
  assert.ok(s.chars >= t.output.length);
  // (more of it after its end: the code still first, once)
  apply(s, piece("c1", { terminal_output_delta: { data: "\nlast" } }), piece("c1", {}, { content: terminal }));
  assert.equal(t.output, "Exit code 1\nok 1\n100%\nnot ok 2\nlast");
  // (another's: terminal_output, a replayed command's whole output as it ends; one that ended well says no code)
  apply(s, piece("c2", { terminal_output: { data: "3 passing\n", terminal_id: "c2" }, terminal_exit: { exit_code: 0 } }, { status: "completed" }));
  assert.equal(s.tools.get("c2")!.output, "3 passing\n");
  // (anything else under those names: nothing)
  apply(s, piece("c3", { terminal_output: { data: 3 }, terminal_output_delta: "x", terminal_exit: null }, { status: "completed" }));
  assert.equal(s.tools.get("c3")!.output, "");
  // (bounded as content is)
  for (let i = 0; i < 9; i++) apply(s, piece("c4", { terminal_output: { data: "z".repeat(10_000) } }));
  assert.equal(s.tools.get("c4")!.output.length, MAX_TEXT);
  // (its code said before its end, and however much it printed)
  apply(s, piece("c4", { terminal_exit: { exit_code: 3 } }), piece("c4", {}, { status: "failed" }));
  assert.ok(s.tools.get("c4")!.output.startsWith("Exit code 3\nzzz"));
});

test("a step that ends without words of its own has its rawOutput's; a command that sent only its newest piece, the whole", () => {
  const end = (id: string, rawOutput: unknown, more: Partial<acp.ToolCallUpdate> = {}): acp.SessionUpdate =>
    ({ sessionUpdate: "tool_call_update", toolCallId: id, status: "completed", rawOutput, ...more });
  const text = (t: string): acp.ToolCallContent[] => [{ type: "content", content: { type: "text", text: t } }];
  const s = fresh();
  const said = (id: string, rawOutput: unknown, more: Partial<acp.ToolCallUpdate> = {}): string => {
    apply(s, end(id, rawOutput, more));
    return s.tools.get(id)!.output;
  };
  assert.equal(said("a", "User approved the plan."), "User approved the plan.");
  assert.equal(said("b", { formatted_output: "2 files", exit_code: 0 }), "2 files");
  assert.equal(said("c", { stdout: "out", stderr: "err" }), "out\nerr");
  assert.equal(said("d", { result: { content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] }, error: null }), "one\ntwo");
  assert.equal(said("e", { result: null, error: { message: "No such server" } }, { status: "failed" }), "No such server");
  assert.equal(said("f", { exit_code: 2 }, { status: "failed" }), "Exit code 2");
  assert.equal(said("f2", { formatted_output: "make: *** [all] Error 2", exit_code: 2 }, { status: "failed" }), "Exit code 2\nmake: *** [all] Error 2");
  assert.equal(said("f3", { exit_code: 2 }, { status: "failed", content: text("boom") }), "Exit code 2\nboom");
  assert.equal(said("f4", { exit_code: 2 }, { status: "failed", content: text("Exit code 2\nboom") }), "Exit code 2\nboom");
  // (a picture kept as one in a step's content is, once where both have it; what isn't drawn is said to be there; an
  // address that isn't text: nothing)
  const shot = { type: "image" as const, mimeType: "image/png", data: PNG }, pictures = (id: string) => s.tools.get(id)!.pictures?.length ?? 0;
  assert.deepEqual([said("s1", { result: { content: [shot] } }), pictures("s1")], ["", 1]);
  assert.deepEqual([said("s1", { result: { content: [shot] } }), pictures("s1")], ["", 1], "said again");
  assert.deepEqual([said("s2", { result: { content: [{ type: "text", text: "Shot taken" }, shot] } }), pictures("s2")], ["Shot taken", 1]);
  assert.deepEqual([said("s5", { content: [shot] }, { content: [{ type: "content", content: shot }] }), pictures("s5")], ["", 1]);
  assert.deepEqual([said("s6", [{ type: "image" }, { type: "image", data: "AAAA" }]), pictures("s6")], ["(A picture that can't be shown here)\n(A picture that can't be shown here)", 0]);
  assert.equal(said("s3", [{ type: "audio", data: "" }, { type: "resource", resource: { uri: "file:///w/a.txt", text: "x" } }, { type: "resource_link", uri: "https://example.org/a" }]),
               "(A sound, not played here yet)\nfile:///w/a.txt\nhttps://example.org/a");
  assert.equal(said("s4", [{ type: "resource", resource: { uri: 3 } }, { type: "resource_link" }, { type: "resource" }]), "");
  assert.equal(said("g", { changed: true }), "");
  assert.equal(said("h", "y".repeat(MAX_TEXT + 9)).length, MAX_TEXT);
  // (its own words stay; a change needs none, unless it failed)
  assert.equal(said("i", "raw, and longer than its own", { content: text("its own") }), "its own");
  const diff: acp.ToolCallContent[] = [{ type: "diff", path: "/home/u/proj/a.txt", oldText: "a", newText: "b" }];
  assert.equal(said("j", "done", { content: diff }), "");
  assert.equal(said("k", "It changed since", { content: diff, status: "failed" }), "It changed since");
  // (each update of a command its newest piece alone: its end has them all)
  apply(s, { sessionUpdate: "tool_call", toolCallId: "v", title: "make", kind: "execute", status: "in_progress", content: text("cc a.c\n") },
    { sessionUpdate: "tool_call_update", toolCallId: "v", content: text("cc b.c\n") });
  assert.equal(said("v", { stdout: "cc a.c\ncc b.c\n", stderr: "" }), "cc a.c\ncc b.c\n");
});

const b64 = (bytes: string | Buffer) => Buffer.from(bytes as string, typeof bytes === "string" ? "latin1" : undefined).toString("base64");
const PNG = b64("\x89PNG\r\n\x1a\nrest of it"), SVG = b64('<?xml version="1.0"?>\n<!-- a logo -->\n<svg xmlns="http://www.w3.org/2000/svg"/>');
const reply = (content: acp.ContentBlock): acp.SessionUpdate => ({ sessionUpdate: "agent_message_chunk", content });
const image = (data: string, mimeType = "image/png"): acp.ContentBlock => ({ type: "image", data, mimeType });

test("a sound, a file's bytes or a picture that can't be shown: a line in words, never dropped unsaid", () => {
  const s = apply(fresh(), reply(image("AAAA")));
  const r = s.entries[0];
  assert.ok(r.kind === "reply");
  assert.equal(r.text.trim(), "(A picture that can't be shown here)");
  apply(s, chunk("agent_message_chunk", "Here it is."), reply({ type: "audio", data: "AAAA", mimeType: "audio/wav" }));
  assert.equal(r.text, "(A picture that can't be shown here)\n\nHere it is.\n\n(A sound, not played here yet)\n\n");
  // (in a step too, beside its words; a link by its address, unless that is the file itself)
  apply(s, { sessionUpdate: "tool_call", toolCallId: "p", title: "Read a.png", content: [
    { type: "content", content: { type: "text", text: "a.png" } }, { type: "content", content: image("AAAA") },
    { type: "content", content: { type: "resource_link", name: "a", uri: "https://example.com/a.pdf" } },
    { type: "content", content: { type: "resource_link", name: "b", uri: `data:application/pdf;base64,${"A".repeat(99)}` } }] });
  assert.equal(s.tools.get("p")!.output, "a.png\n(A picture that can't be shown here)\nhttps://example.com/a.pdf\n(A file, not shown here yet)");
  // (your own, repeated by the agent as it takes your message: nothing new)
  turnStarted(s, "look at this", s.lastAt + 1);
  const before = s.entries.length;
  apply(s, chunk("user_message_chunk", "look at this"), { sessionUpdate: "user_message_chunk", content: image(PNG) });
  assert.deepEqual([s.entries.length, s.pictures.size], [before, 0]);
});

test("a picture an agent sends as its bytes is kept beside the words, its type by its bytes, whatever the agent says", () => {
  const kept = (c: acp.ContentBlock) => {
    const s = apply(fresh(), reply(c));
    const [p] = [...s.pictures.values()];
    return p ? [p.name, p.mime, p.data, p.size] : (s.entries[0] as { text: string }).text.trim();
  };
  assert.deepEqual(kept(image(PNG, "text/html")), ["picture-1.png", "image/png", PNG, 18]);
  assert.deepEqual(kept(image(b64("\xff\xd8\xff\xe0"), "")), ["picture-1.jpg", "image/jpeg", b64("\xff\xd8\xff\xe0"), 4]);
  assert.equal(kept(image(b64("GIF89a...")))[1], "image/gif");
  assert.equal(kept(image(b64("RIFF....WEBPVP8 ")))[1], "image/webp");
  assert.equal(kept(image(SVG))[1], "image/svg+xml");
  assert.deepEqual(kept({ type: "resource", resource: { uri: "shot://1", mimeType: "image/png", blob: PNG } })[2], PNG);
  assert.deepEqual(kept({ type: "resource_link", name: "x", uri: `data:image/png;base64,${PNG}` })[2], PNG);
  // (a page, a program, words, broken base64, one that would end the address it's shown by)
  for (const data of [b64("<html><script>alert(1)</script></html>"), b64("\x7fELF"), b64("hello <svg "), "", "!!!!", `${PNG}"onerror="x`, PNG.slice(0, -1)])
    assert.equal(kept(image(data, "image/png")), "(A picture that can't be shown here)", data);
  assert.equal(kept(image(PNG.replace(/=*$/, "") + "A".repeat(PICTURE_MAX * 1.5))), "(A picture, too big to show here)");
  assert.equal(kept(image(b64(`<svg>${" ".repeat(SVG_MAX)}</svg>`))), "(A picture, too big to show here)");
  // (among words: its own place is a paragraph's end; a step's stays the same as its content comes again)
  const s = apply(fresh(), chunk("agent_message_chunk", "Before:"), reply(image(PNG)), chunk("agent_message_chunk", "after."));
  assert.equal((s.entries[0] as { text: string }).text, "Before:\n\nafter.");
  const step = (...pictures: string[]): acp.SessionUpdate => ({ sessionUpdate: "tool_call_update", toolCallId: "t", content: pictures.map((d) => ({ type: "content", content: image(d) })) });
  apply(s, step(PNG));
  const id = s.tools.get("t")!.pictures![0];
  apply(s, step(PNG, SVG));
  assert.deepEqual([s.tools.get("t")!.pictures!.length, s.tools.get("t")!.pictures![0], s.pictures.size], [2, id, 3]);
  apply(s, step(SVG));
  assert.deepEqual([s.tools.get("t")!.pictures!.length, s.pictures.size, s.pictures.has(id)], [1, 2, false]);
});

test("a chat's pictures are bounded: so many of a reply, their bytes together, their count; gone with their entry", () => {
  const s = apply(fresh(), ...Array.from({ length: PICTURES_EACH + 2 }, () => reply(image(PNG))));
  const r = s.entries[0];
  assert.ok(r.kind === "reply");
  assert.deepEqual([r.pictures!.length, r.text.match(/can't be shown/g)!.length], [PICTURES_EACH, 2]);
  const big = b64(Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(PICTURE_MAX - 8)]));
  const t = fresh();
  for (let i = 0; i < 6; i++) apply(t, chunk("agent_message_chunk", `${i}`, `m${i}`), { ...reply(image(big)), messageId: `m${i}` } as acp.SessionUpdate);
  assert.deepEqual([...t.pictures.values()].map((p) => p.data === null), [true, true, false, false, false, false]);
  assert.ok([...t.pictures.values()].reduce((n, p) => n + (p.data ? p.size : 0), 0) <= PICTURES_MAX);
  const many = fresh();
  for (let i = 0; i < PICTURES_COUNT + 5; i++) apply(many, { ...reply(image(PNG)), messageId: `m${i}` } as acp.SessionUpdate);
  assert.equal(many.pictures.size, PICTURES_COUNT);
  for (let i = 0; i < MAX_ENTRIES; i++) turnStarted(many, "x", T0 + i);
  assert.equal(many.pictures.size, 0, "gone with the entries that had them");
});

test("a file: address is a path of the chat's machine only as it plainly is one, decoded once", () => {
  assert.deepEqual(["file:///home/u/a.pdf", "file://localhost/home/u/my%20report.pdf", "FILE:///home/u/%C3%BC.md", "file:///home/u/100%25.md"].map(fileOf),
                   ["/home/u/a.pdf", "/home/u/my report.pdf", "/home/u/ü.md", "/home/u/100%.md"]);
  for (const uri of ["file://other.example/home/u/a.pdf", "file:/home/u/a.pdf", "https://example.com/a.pdf", "smb://box/a.pdf", "vscode://file/home/u/a.pdf",
                     "javascript:alert(1)//a.pdf", "/home/u/a.pdf", "file:///home/u/..%2f..%2fetc/passwd.md", "file:///home/u/%2e%2e%2fkeys.pdf", "file:///home/u/a%00.pdf",
                     "file:///home/u/a%0a.pdf", "file:///home/u/%E2%80%AEfdp.md", "file:///home/u/%ff.pdf", "file:///home/u//a.pdf", "file:///home/u/dir/", "file:///",
                     "file:\\\\\\box\\a.pdf", "file://u@/a.pdf", `file:///${"a".repeat(20000)}.pdf`, ""])
    assert.equal(fileOf(uri), null, uri.slice(0, 60));
  // (escapes it has twice stay as they are: no second decoding)
  assert.equal(fileOf("file:///home/u/%252e%252e%252fkeys.pdf"), "/home/u/%2e%2e%2fkeys.pdf");
});

test("a file a reply hands over is named in it by its path, and kept once; any other link by its address", () => {
  const link = (uri: string): acp.ContentBlock => ({ type: "resource_link", name: "x", uri });
  const s = apply(fresh(), chunk("agent_message_chunk", "Here: "), reply(link("file:///w/my%20report.pdf")), chunk("agent_message_chunk", " and "),
                  reply(link("file:///w/my%20report.pdf")), reply(link("file:///w/a%60b.md")), reply(link("https://example.com/")));
  const r = s.entries[0];
  assert.ok(r.kind === "reply");
  assert.equal(r.text, "Here: `/w/my report.pdf` and `/w/my report.pdf`file:///w/a%60b.mdhttps://example.com/");
  assert.deepEqual(r.files, ["/w/my report.pdf"]);
  apply(s, { sessionUpdate: "tool_call", toolCallId: "t", title: "Export", content: [{ type: "content", content: link("file:///w/a.pdf") }] });
  assert.deepEqual([s.tools.get("t")!.output, s.tools.get("t")!.files], ["/w/a.pdf", ["/w/a.pdf"]]);
  apply(s, { sessionUpdate: "tool_call_update", toolCallId: "t", content: [] });
  assert.equal(s.tools.get("t")!.files, undefined);
  // (the same link given back with your message, whose words name it: nothing of yours, and no file of the chat's)
  apply(s, chunk("user_message_chunk", "Look at @/w/a.pdf"), { sessionUpdate: "user_message_chunk", content: link("file:///w/a.pdf") }, reply(link("file:///w/a.pdf")));
  assert.deepEqual(s.entries.slice(-2).map((e) => (e.kind === "you" ? e.text : e.kind === "reply" ? [e.text, e.files] : "")), ["Look at @/w/a.pdf", ["`/w/a.pdf`", ["/w/a.pdf"]]]);
});

test("an update for a step not seen yet makes it; a second tool_call for one step adds no entry", () => {
  const s = apply(fresh(), { sessionUpdate: "tool_call_update", toolCallId: "late", status: "in_progress" });
  assert.deepEqual(s.entries.map((e) => [e.kind, e.id]), [["tool", "late"]]);
  const t = s.tools.get("late")!;
  assert.equal(t.title, "");
  assert.equal(t.kind, "other");
  assert.equal(t.status, "in_progress");
  apply(s, { sessionUpdate: "tool_call", toolCallId: "late", title: "Read a.ts", kind: "read", status: "completed" });
  assert.equal(s.entries.length, 1);
  assert.equal(t.title, "Read a.ts");
  assert.equal(t.kind, "read");
  assert.equal(t.status, "completed");
});

test("an unknown update kind, or one ignored in 2.0.0, leaves the state as it was", () => {
  const s = apply(fresh(), chunk("agent_message_chunk", "hello", "m1"), { sessionUpdate: "tool_call", toolCallId: "t1", title: "ls" });
  const before = structuredClone(s);
  const ignored = [
    { sessionUpdate: "something_new", text: "x" },
    { sessionUpdate: "plan_update", plan: { type: "markdown", planId: "p", content: "# Plan" } },
    { sessionUpdate: "plan_removed", planId: "p" },
    { sessionUpdate: "subagent_update" },
    { sessionUpdate: "session_message" },
    { sessionUpdate: "session_message_chunk" },
    { sessionUpdate: "compaction_summary_chunk", compactionId: "c", content: { type: "text", text: "sum" } },
  ];
  for (const u of ignored) applyUpdate(s, u as unknown as acp.SessionUpdate, T0 + 999);
  assert.deepEqual(s, before);
});

test("plan, commands, mode, config options, title and usage", () => {
  const s = apply(
    fresh(),
    {
      sessionUpdate: "plan",
      entries: [
        { content: "Read the code", priority: "high", status: "completed" },
        { content: "Fix it", priority: "medium", status: "in_progress" },
      ],
    },
    {
      sessionUpdate: "available_commands_update",
      availableCommands: [
        { name: "init", description: "Write AGENTS.md" },
        { name: "review", description: "Review changes", input: { hint: "what to review" } },
      ],
    },
    { sessionUpdate: "current_mode_update", currentModeId: "plan" },
    {
      sessionUpdate: "config_option_update",
      configOptions: [
        {
          type: "select",
          id: "model",
          name: "Model",
          category: "model",
          currentValue: "pro",
          options: [{ group: "g", name: "Gemini", options: [{ value: "pro", name: "2.5 Pro", description: "Best" }, { value: "flash", name: "Flash" }] }],
        },
        { type: "boolean", id: "web", name: "Web search", currentValue: true },
      ],
    },
    { sessionUpdate: "session_info_update", title: "Fix the build" },
    { sessionUpdate: "usage_update", used: 1200, size: 200000, cost: { amount: 0.25, currency: "USD" } },
  );
  assert.deepEqual(s.plan, [{ content: "Read the code", status: "completed" }, { content: "Fix it", status: "in_progress" }]);
  assert.deepEqual(s.commands, [{ name: "init", description: "Write AGENTS.md" }, { name: "review", description: "Review changes", hint: "what to review" }]);
  assert.equal(s.mode, "plan");
  assert.deepEqual(s.config, [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      value: "pro",
      options: [{ value: "pro", name: "2.5 Pro", description: "Best" }, { value: "flash", name: "Flash" }],
    },
    { id: "web", name: "Web search", type: "boolean", value: true },
  ]);
  assert.equal(s.title, "Fix the build");
  assert.deepEqual(s.usage, { used: 1200, size: 200000, cost: { amount: 0.25, currency: "USD" } });
  apply(s, { sessionUpdate: "usage_update", used: 5, size: 10 }, { sessionUpdate: "session_info_update", updatedAt: "2026-12-15T10:00:00Z" });
  assert.deepEqual(s.usage, { used: 5, size: 10, cost: { amount: 0.25, currency: "USD" } }, "the whole chat's cost: it stands till the agent says another");
  apply(s, { sessionUpdate: "usage_update", used: 5, size: 10, cost: { amount: 12.5, currency: `cre\u202edits\n${"x".repeat(1000)}` } });
  assert.deepEqual([s.usage!.cost!.currency.startsWith("cre\\u202edits"), s.usage!.cost!.currency.length], [true, 64], "a unit of its own: one line, cut");
  assert.equal(s.title, "Fix the build"); // (no title in the update: the name stays)
  assert.deepEqual(s.entries, []);
});

test("a notice is a note; a finished compaction notes it", () => {
  const s = apply(
    fresh(),
    { sessionUpdate: "notice", severity: "warning", title: "Rate limited", description: "Retrying in 5 s." },
    { sessionUpdate: "notice", severity: "error", title: "Quota used up." },
    { sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" },
    { sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" },
  );
  assert.deepEqual(s.entries.map((e) => (e.kind === "note" ? [e.text, !!e.error] : null)), [
    ["Rate limited: Retrying in 5 s.", false],
    ["Quota used up.", true],
    ["Context compacted", false],
  ]);
});

test("how a turn ended: a note for each stop reason but end_turn, and the chat idle", () => {
  const notes: [acp.StopReason | "error", string | null, string | null, boolean][] = [
    ["end_turn", null, null, false],
    ["refusal", null, "The agent refused this request.", true],
    ["max_tokens", null, "The reply hit the agent's output limit.", true],
    ["max_turn_requests", null, "The agent stopped after too many steps in one turn.", true],
    ["cancelled", null, "Stopped.", false],
    ["error", "Internal error: model overloaded", "Internal error: model overloaded", true],
    ["error", null, "The agent's turn ended with an error.", true],
  ];
  for (const [stop, message, text, error] of notes) {
    const s = fresh();
    turnStarted(s, "go", T0 + 1);
    turnEnded(s, stop, message, T0 + 2);
    assert.equal(s.state, "idle", stop);
    assert.equal(s.lastAt, T0 + 2);
    const last = s.entries[s.entries.length - 1];
    if (text === null) assert.equal(last.kind, "you", stop);
    else assert.deepEqual(last.kind === "note" ? [last.text, !!last.error] : null, [text, error], stop);
  }
  // a chat whose process ended meanwhile stays stopped, saying why, till your next message
  const s = fresh();
  turnStarted(s, "go", T0 + 1);
  s.state = "stopped";
  s.stoppedWhy = "The agent crashed.";
  turnEnded(s, "error", "Connection closed", T0 + 2);
  assert.equal(s.state, "stopped");
  assert.equal(s.stoppedWhy, "The agent crashed.");
  turnStarted(s, "again", T0 + 3);
  assert.equal(s.state, "working");
  assert.equal(s.stoppedWhy, null);
});

test("a turn's end with an Object.prototype name for its stop reason adds no note and doesn't throw", () => {
  for (const stop of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"]) {
    const s = fresh();
    turnStarted(s, "go", T0 + 1);
    turnEnded(s, stop as acp.StopReason, null, T0 + 2);
    assert.deepEqual([s.state, s.entries.map((e) => e.kind)], ["idle", ["you"]], stop);
  }
});

test("bounds: the newest MAX_ENTRIES entries are kept, a note first says earlier ones aren't", () => {
  const s = fresh();
  for (let i = 0; i < 5000; i++) applyUpdate(s, chunk("agent_message_chunk", `reply ${i}`, `m${i}`), T0 + i);
  assert.equal(s.entries.length, MAX_ENTRIES);
  const first = s.entries[0];
  assert.ok(first.kind === "note");
  assert.equal(first.text, "Earlier messages aren't kept here.");
  const second = s.entries[1];
  assert.ok(second.kind === "reply" && second.text === `reply ${5000 - MAX_ENTRIES + 1}`);
  const last = s.entries[MAX_ENTRIES - 1];
  assert.ok(last.kind === "reply" && last.text === "reply 4999");
  // (one note, however many more are dropped; ids stay distinct)
  addNote(s, "one more", false, T0 + 6000);
  assert.equal(s.entries.length, MAX_ENTRIES);
  assert.equal(s.entries.filter((e) => e.kind === "note" && e.text === first.text).length, 1);
  assert.equal(new Set(s.entries.map((e) => e.id)).size, MAX_ENTRIES);
});

test("bounds: a dropped step leaves the tools map too", () => {
  const s = fresh();
  for (let i = 0; i < MAX_ENTRIES + 50; i++) applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: `t${i}`, title: `step ${i}` }, T0 + i);
  assert.equal(s.entries.length, MAX_ENTRIES);
  assert.equal(s.tools.size, MAX_ENTRIES - 1);
  assert.ok(!s.tools.has("t0") && !s.tools.has("t50") && s.tools.has("t51"));
  assert.deepEqual([...s.tools.keys()].sort(), s.entries.filter((e) => e.kind === "tool").map((e) => e.id).sort());
  // a late update for a dropped step doesn't bring it back, nameless, at the end
  const ids = s.entries.map((e) => e.id);
  applyUpdate(s, { sessionUpdate: "tool_call_update", toolCallId: "t0", status: "completed" }, T0 + 9000);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "t50", title: "step 50 again" }, T0 + 9001);
  assert.deepEqual(s.entries.map((e) => e.id), ids);
  assert.ok(!s.tools.has("t0") && !s.tools.has("t50"));
  // (the dropped ones it remembers are bounded too: the newest MAX_ENTRIES)
  for (let i = MAX_ENTRIES + 50; i < 2 * MAX_ENTRIES + 100; i++) applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: `t${i}`, title: `step ${i}` }, T0 + i);
  assert.equal(s.droppedTools.size, MAX_ENTRIES);
  assert.ok(!s.droppedTools.has("t0") && s.droppedTools.has(`t${2 * MAX_ENTRIES + 100 - MAX_ENTRIES}`));
});

// Each step as large as it's kept, 2000 of them held some 2.5 GB: the core, with every agent's chats, ran out of memory
test("bounds: what a chat's entries hold together stays under CHAT_CHARS, the oldest dropped first, the note first", () => {
  const s = fresh();
  const big = (i: number, n = MAX_TEXT) => String.fromCharCode(97 + (i % 26)).repeat(n);
  const held = () => s.entries.slice(1).reduce((n, e) => n + (e.kind === "tool" ? s.tools.get(e.id)!.title.length + s.tools.get(e.id)!.output.length : "text" in e ? e.text.length : 0), 0);
  const large = (i: number): acp.SessionUpdate => ({ sessionUpdate: "tool_call", toolCallId: `t${i}`, title: big(i), rawInput: { command: big(i, 60_000) },
    content: [{ type: "content", content: { type: "text", text: big(i) } }] });
  turnStarted(s, "go", T0);
  for (let i = 0; i < 600; i++) applyUpdate(s, large(i), T0 + i);
  assert.ok(s.chars <= CHAT_CHARS && s.chars > CHAT_CHARS - 4 * MAX_TEXT, String(s.chars));
  assert.ok(held() <= s.chars);
  assert.deepEqual(s.entries.slice(0, 1).map((e) => e.kind === "note" && e.text), ["Earlier messages aren't kept here."]);
  assert.ok(s.entries.length > 300 && s.entries.length < 400, String(s.entries.length));
  assert.equal(s.tools.size, s.entries.length - 1);
  assert.ok(s.tools.has("t599") && !s.tools.has("t0") && s.droppedTools.has("t0"));
  // a dropped step's later update doesn't bring it back; a kept one's counts as what it has now
  const before = s.entries.length;
  applyUpdate(s, large(0), T0 + 700);
  assert.equal(s.entries.length, before);
  const was = s.chars;
  applyUpdate(s, { sessionUpdate: "tool_call_update", toolCallId: "t599", title: "Done", rawInput: null, content: [] }, T0 + 701);
  assert.equal(s.tools.get("t599")!.output, "");
  assert.equal(s.chars, was - (MAX_TEXT - 4) - MAX_TEXT - (60_000 + "command".length + 32));
  // replies count as they grow, chunk by chunk
  for (let i = 0; i < 1200; i++) for (let k = 0; k < 2; k++) applyUpdate(s, chunk("agent_message_chunk", big(i, MAX_TEXT / 2), `m${i}`), T0 + 800 + i);
  assert.ok(s.chars <= CHAT_CHARS && held() <= CHAT_CHARS);
  assert.equal(s.tools.size, 0, "older than the replies");
  assert.equal(s.entries.filter((e) => e.kind === "note").length, 1);
});

test("bounds: an input of thousands of empty lists or objects counts as the memory it takes, not as its few characters", () => {
  const s = fresh();
  for (let i = 0; i < 300; i++)
    applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: `t${i}`, title: "x", rawInput: { x: Array.from({ length: 20_000 }, () => ({})) } }, T0 + i);
  assert.ok(s.chars <= CHAT_CHARS && s.entries.length < 130, `${s.entries.length}`);
  assert.ok(s.tools.has("t299"));
});

test("bounds: a 1 MB tool output and a long reply are cut to MAX_TEXT, ending … (cut)", () => {
  const s = apply(fresh(), { sessionUpdate: "tool_call", toolCallId: "big", title: "cat big.log" });
  const mb = "x".repeat(1024 * 1024);
  apply(s, { sessionUpdate: "tool_call_update", toolCallId: "big", content: [{ type: "content", content: { type: "text", text: mb } }] });
  const out = s.tools.get("big")!.output;
  assert.equal(out.length, MAX_TEXT);
  assert.ok(out.endsWith("… (cut)"));
  assert.ok(out.startsWith("xxxx"));
  // a reply that grows past it chunk by chunk is cut once, and stays so
  const piece = "y".repeat(10_000);
  for (let i = 0; i < 20; i++) apply(s, chunk("agent_message_chunk", piece, "long"));
  const r = s.entries[s.entries.length - 1];
  assert.ok(r.kind === "reply");
  assert.equal(r.text.length, MAX_TEXT);
  assert.ok(r.text.endsWith("… (cut)"));
  assert.equal(r.text.indexOf("… (cut)"), MAX_TEXT - "… (cut)".length);
  // a raw input too, by its fields; a change past MAX_TEXT keeps what differs (chat.ts keptDiff: acpItems.test.ts)
  const huge = "line\n".repeat(30_000);
  apply(s, {
    sessionUpdate: "tool_call",
    toolCallId: "w",
    title: "Write",
    rawInput: { path: "/home/u/proj/a.txt", content: huge },
    content: [{ type: "diff", path: "/home/u/proj/a.txt", oldText: huge, newText: huge + "end\n" }],
  });
  const w = s.tools.get("w")!;
  assert.deepEqual(w.diffs, [{ path: "/home/u/proj/a.txt", oldText: "line\nline\nline\n", newText: "line\nline\nline\nend\n", from: 29_997 }]);
  const input = w.input as { path: string; content: string };
  assert.equal(input.path, "/home/u/proj/a.txt");
  assert.ok(input.content.length < MAX_TEXT && input.content.endsWith("… (cut)"));
  // (an input that fits is kept as it came)
  const small = { command: "ls", args: ["-l"] };
  apply(s, { sessionUpdate: "tool_call", toolCallId: "s", title: "ls", rawInput: small });
  assert.equal(s.tools.get("s")!.input, small);
});

test("bounds: a text cut where a character would be split takes nothing more", () => {
  // (the cut steps back over the emoji's first half: MAX_TEXT - 1 long, ending … (cut))
  const s = apply(fresh(), chunk("agent_message_chunk", "y".repeat(MAX_TEXT - "… (cut)".length - 1) + "😀" + "y".repeat(100), "m"));
  const r = s.entries[0];
  assert.ok(r.kind === "reply");
  assert.equal(r.text.length, MAX_TEXT - 1);
  assert.ok(r.text.endsWith("y… (cut)"));
  const was = r.text;
  apply(s, chunk("agent_message_chunk", "z", "m"), chunk("agent_message_chunk", "z", "m"));
  assert.equal(r.text, was);
});

test("bounds: names, paths, kinds and lists are cut too", () => {
  const long = "n".repeat(MAX_TEXT * 2);
  const many = <T>(f: (i: number) => T) => Array.from({ length: MAX_LIST + 50 }, (_, i) => f(i));
  const s = apply(
    fresh(),
    { sessionUpdate: "plan", entries: many(() => ({ content: long, priority: "low" as const, status: "pending" as const })) },
    { sessionUpdate: "available_commands_update", availableCommands: many((i) => ({ name: `c${i}${long}`, description: long, input: { hint: long } })) },
    {
      sessionUpdate: "config_option_update",
      configOptions: [{
        type: "select",
        id: "model",
        name: long,
        category: long,
        currentValue: "m0",
        options: many((i) => ({ value: `m${i}`, name: long, description: long })),
      }],
    },
    {
      sessionUpdate: "tool_call",
      toolCallId: "t",
      title: "Read",
      kind: long as acp.ToolKind,
      locations: many(() => ({ path: long, line: 1 })),
      content: many(() => ({ type: "diff" as const, path: long, oldText: "a\n", newText: "b\n" })),
    },
  );
  assert.equal(s.plan.length, MAX_LIST);
  assert.equal(s.plan[0].content.length, LINE_CHARS);
  // (a name at NAME_CHARS, a description and a hint at ABOUT_CHARS; the commands' words together within COMMANDS_CHARS:
  // as many whole ones as fit)
  assert.equal(s.commands.length, Math.floor(COMMANDS_CHARS / (NAME_CHARS + 2 * ABOUT_CHARS)));
  assert.deepEqual([s.commands[0].name.length, s.commands[0].description.length, s.commands[0].hint!.length], [NAME_CHARS, ABOUT_CHARS, ABOUT_CHARS]);
  const o = s.config[0];
  // (the options' words together within OPTIONS_CHARS: here every choice fits; a model's go up to MODELS_MAX)
  assert.deepEqual([o.name.length, o.category!.length, o.options!.length], [NAME_CHARS, KIND_CHARS, MAX_LIST + 50]);
  assert.deepEqual([o.options![0].value, o.options![0].name.length, o.options![0].description!.length], ["m0", NAME_CHARS, ABOUT_CHARS]);
  const t = s.tools.get("t")!;
  assert.equal(t.kind.length, KIND_CHARS);
  assert.equal(t.locations.length, MAX_LIST);
  assert.equal(t.locations[0].path.length, LINE_CHARS);
  assert.equal(t.diffs.length, MAX_LIST);
  assert.equal(t.moreDiffs, 50); // (the files past it counted, not kept)
  assert.ok(t.diffs[0].path.length === LINE_CHARS && t.diffs[0].path.endsWith("… (cut)"));
});

// An id of the agent's goes back to it as it came, so one longer than ID_CHARS can't be cut: it's left out, with what it
// names (a 10 MB id never reaches a row, a push or the records file)
// (a mode it switched to whose id is refused: no longer the one it was in, so none shown, never the old one)
test("bounds: an id longer than ID_CHARS is left out with what it names: a mode, a step, a setting, a choice", () => {
  const long = "i".repeat(ID_CHARS + 1), longest = "i".repeat(ID_CHARS);
  const s = apply(
    fresh(),
    { sessionUpdate: "current_mode_update", currentModeId: "plan" },
    { sessionUpdate: "current_mode_update", currentModeId: long },
    { sessionUpdate: "tool_call", toolCallId: long, title: "Read" },
    { sessionUpdate: "tool_call", toolCallId: longest, title: "Write" },
    {
      sessionUpdate: "config_option_update",
      configOptions: [
        { type: "boolean", id: long, name: "Web", currentValue: true },
        { type: "select", id: "model", name: "Model", currentValue: "a", options: [{ value: "a", name: "A" }, { value: long, name: "Long" }] },
        { type: "select", id: "mode", name: "Mode", currentValue: long, options: [{ value: long, name: "Long" }] },
      ],
    },
  );
  assert.equal(s.mode, null, "not the old mode");
  assert.deepEqual([...s.tools.keys()], [longest]);
  assert.deepEqual(s.config, [{ id: "model", name: "Model", type: "select", value: "a", options: [{ value: "a", name: "A" }] }]);
});

// The answers to the client's own requests (session/new, load, resume, set_config_option) aren't checked by the SDK: an
// option whose id, value or choices aren't of their type is left out, never passed on to the page
test("config options of the wrong shape are left out: an id, a value or a choice's value of another type", () => {
  const options = configOptionsOf([
    { type: "boolean", id: 7, name: "Numbered", currentValue: true },
    { type: "boolean", id: "web", name: "Web", currentValue: "yes" },
    { type: "select", id: "model", name: "Model", currentValue: { pick: "a" }, options: [{ value: "a", name: "A" }] },
    { type: "select", id: "effort", name: "Effort", currentValue: "low", options: [{ value: "low", name: "Low" }, { value: 2, name: "Two" }] },
    { type: "select", id: "grouped", name: "Grouped", currentValue: "x", options: [{ group: "g", name: "G", options: [{ value: "x", name: "X" }, { value: null }] }] },
    { type: "select", id: "plain", name: "Plain", currentValue: "p", options: "p" },
    { type: "select", id: 5, name: "Five", currentValue: "p", options: [] },
    { type: "boolean", id: "nameless", currentValue: true },
    null,
    "model",
    { type: "boolean", id: "ok", name: "Fine", currentValue: false },
    { type: "select", id: "kept", name: "Kept", currentValue: "b", options: [{ value: "b" }, { value: "c", name: "C", description: 3 }] },
  ]);
  assert.deepEqual(options, [
    { id: "ok", name: "Fine", type: "boolean", value: false },
    { id: "kept", name: "Kept", type: "select", value: "b", options: [{ value: "b", name: "b" }, { value: "c", name: "C" }] },
  ]);
  assert.deepEqual([configOptionsOf(undefined), configOptionsOf(null), configOptionsOf({ id: "x" })], [[], [], []]);
});

// An agent's words for its settings, their choices and its / commands are drawn on the chat's bar and in the / list as
// a row's are: hidden characters written as escapes (a right-to-left override can't reorder the bar), spaces run
// together, a name cut at 60 characters and a description or hint at 200; ids and values as they came (they go back to
// the agent)
test("an agent's setting names, choices and / commands are cleaned as a row's words; ids and values kept as they came", () => {
  const rlo = "\u202e";
  const options = configOptionsOf([
    { type: "select", id: `model${rlo}`, name: `Mo${rlo}del  name`, currentValue: `big${rlo}`,
      options: [{ value: `big${rlo}`, name: `Big${rlo}`.padEnd(300, "g"), description: "d".repeat(500) }] },
    { type: "boolean", id: "web", name: "W".repeat(4000), currentValue: true },
    { type: "boolean", id: "blank", name: "\u200b", currentValue: false },
  ]);
  assert.deepEqual(options[0], {
    id: `model${rlo}`, name: "Mo\\u202edel name", type: "select", value: `big${rlo}`,
    options: [{ value: `big${rlo}`, name: `Big\\u202e${"g".repeat(50)}…`, description: `${"d".repeat(199)}…` }],
  });
  assert.equal(options[1].name, `${"W".repeat(59)}…`);
  assert.equal(options[2].name, "\\u200b", "a name of nothing to see: its escapes");
  const s = apply(fresh(), { sessionUpdate: "available_commands_update", availableCommands: [
    { name: `re${rlo}view`, description: `Reviews${rlo}`.padEnd(400, "."), input: { hint: "h".repeat(300) } },
    { name: "c".repeat(100), description: "" },
  ] });
  assert.deepEqual(s.commands, [
    { name: "re\\u202eview", description: `Reviews\\u202e${".".repeat(186)}…`, hint: `${"h".repeat(199)}…` },
    { name: `${"c".repeat(59)}…`, description: "" },
  ]);
});

// The config options are sent again with every change of them, and the commands with the chat: each list's words are
// bounded together, past MAX_LIST's count. A select over the budget keeps its value's choice, so its value still reads
test("bounds: the config options within OPTIONS_CHARS together, a select keeping its value's choice; the commands within COMMANDS_CHARS", () => {
  const name = "n".repeat(1000);
  const long = (i: number) => String(i).padEnd(1000, "v"); // (an id or a value: kept whole, so it counts in full)
  const many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
  const filler = (n: number) => many(n, (i) => ({ type: "select", id: long(i), name, currentValue: long(i), options: [{ value: long(i), name }] }));
  const options = configOptionsOf([
    ...filler(115),
    { type: "select", id: "model", name: "Model", currentValue: long(199), options: many(200, (i) => ({ value: long(i), name, description: name })) },
  ]);
  const size = (o: ReturnType<typeof configOptionsOf>[number]) =>
    o.id.length + o.name.length + (o.category?.length ?? 0) + (o.options ?? []).reduce((n, c) => n + c.value.length + c.name.length + (c.description?.length ?? 0), 0);
  const model = options.at(-1)!;
  assert.equal(model.id, "model");
  assert.ok(model.options!.some((c) => c.value === long(199)), "its value's choice kept");
  assert.ok(model.options!.length > 1 && model.options!.length < 200, "others while they fit");
  assert.ok(options.reduce((n, o) => n + size(o), 0) <= OPTIONS_CHARS);
  const fewer = configOptionsOf(filler(150));
  assert.ok(fewer.length < 150 && fewer.reduce((n, o) => n + size(o), 0) <= OPTIONS_CHARS);
  const s = apply(fresh(), { sessionUpdate: "available_commands_update",
    availableCommands: many(MAX_LIST, (i) => ({ name: `c${i}${name}`, description: name, input: { hint: name } })) as acp.AvailableCommand[] });
  assert.ok(s.commands.length < MAX_LIST && s.commands.reduce((n, c) => n + c.name.length + c.description.length + (c.hint?.length ?? 0), 0) <= COMMANDS_CHARS);
});

test("bounds: a step's changes keep to STEP_DIFF_CHARS together; past it, only their paths", () => {
  const side = (c: string) => `${c}\n`.repeat(MAX_TEXT / 2 - 10); // (just under MAX_TEXT)
  const s = apply(fresh(), {
    sessionUpdate: "tool_call",
    toolCallId: "e",
    title: "Edit 6 files",
    content: Array.from({ length: 6 }, (_, i) => ({ type: "diff" as const, path: `/home/u/proj/f${i}.txt`, oldText: side("a"), newText: side("b") })),
  });
  const kept = s.tools.get("e")!.diffs;
  assert.equal(kept.length, 6);
  const whole = Math.floor(STEP_DIFF_CHARS / (2 * side("a").length));
  assert.equal(whole, 2);
  kept.slice(0, whole).forEach((d, i) => assert.deepEqual(d, { path: `/home/u/proj/f${i}.txt`, oldText: side("a"), newText: side("b") }));
  kept.slice(whole).forEach((d, i) => assert.deepEqual(d, { path: `/home/u/proj/f${whole + i}.txt`, oldText: "", newText: "", cut: true }));
  const chars = kept.reduce((n, d) => n + (d.oldText?.length ?? 0) + d.newText.length, 0);
  assert.ok(chars <= STEP_DIFF_CHARS);
  // a change that changes nothing isn't kept, past the budget or not
  apply(s, {
    sessionUpdate: "tool_call_update",
    toolCallId: "e",
    content: [
      { type: "diff", path: "/home/u/proj/same.txt", oldText: side("s"), newText: side("s") },
      { type: "diff", path: "/home/u/proj/a.txt", oldText: "a\n", newText: "b\n" },
      { type: "diff", path: "/home/u/proj/empty.txt", newText: "" }, // (a new, empty file: kept)
    ],
  });
  assert.deepEqual(s.tools.get("e")!.diffs, [
    { path: "/home/u/proj/a.txt", oldText: "a\n", newText: "b\n" },
    { path: "/home/u/proj/empty.txt", oldText: null, newText: "" },
  ]);
});

test("what differs: the alike lines kept around it are whole lines, the same on both sides", () => {
  const pairs: [string, string][] = [
    ["t0\nl1\nl2\nt1\nt2\n", "t0\n  l1\n  l2\nt1\nt2\n"], // (text added at a line's start: the alike end starts mid-line in b)
    ["t0\nl1\nX\nY\nt1\nt2\n", "t0\nL1\nXY\nt1\nt2\n"], // (two lines joined)
    ["a\nb\nc\nd\ne\nf\ng\n", "a\nb\nc\nD\ne\nf\ng\n"],
    ["x\n", "y\nx\n"],
    ["a\nb", "a\nb\n"],
    ["", "new\n"],
  ];
  const lines = (t: string) => (t.endsWith("\n") ? t.slice(0, -1) : t).split("\n");
  for (const [a, b] of pairs) {
    const d = differing(a, b);
    const la = d.a ? lines(d.a) : [], lb = d.b ? lines(d.b) : [];
    assert.deepEqual(la.slice(0, d.before), lb.slice(0, d.before), JSON.stringify([a, b]));
    assert.deepEqual(la.slice(la.length - d.after), lb.slice(lb.length - d.after), JSON.stringify([a, b]));
    assert.ok(d.a.length === 0 || d.a.endsWith("\n") === a.endsWith("\n") || d.after === 0, JSON.stringify([a, b]));
    // (what's left out before and after is alike: the parts put back give the texts)
    const head = a.split("\n").slice(0, d.from).join("\n") + (d.from ? "\n" : "");
    assert.equal(head + d.a + a.slice(head.length + d.a.length), a);
    assert.equal(b.slice(0, head.length), head);
    assert.equal(b.slice(head.length + d.b.length), a.slice(head.length + d.a.length));
  }
  assert.deepEqual(differing("t0\nl1\nl2\nt1\nt2\n", "t0\n  l1\n  l2\nt1\nt2\n"), {
    a: "t0\nl1\nl2\nt1\nt2\n", b: "t0\n  l1\n  l2\nt1\nt2\n", from: 0, before: 1, after: 2,
  });
});

// Since when a chat is at rest: its last turn's end (or your message), never what the agent says of itself between
// turns, so a chat you hid stays hidden
test("a title, usage, commands or mode between turns leave the time the chat came to rest", () => {
  const s = newChatState("s1", "/work", T0);
  turnStarted(s, "hi", T0 + 10);
  turnEnded(s, "end_turn", null, T0 + 20);
  for (const u of [{ sessionUpdate: "session_info_update", title: "New" }, { sessionUpdate: "available_commands_update", availableCommands: [] },
                   { sessionUpdate: "usage_update", used: 1, size: 10 }, { sessionUpdate: "current_mode_update", currentModeId: "x" }]) applyUpdate(s, u as never, T0 + 50);
  assert.deepEqual([s.restAt, s.lastAt], [T0 + 20, T0 + 50]);
  turnStarted(s, "again", T0 + 60);
  assert.equal(s.restAt, T0 + 60);
});
