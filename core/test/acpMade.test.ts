// The files another coding agent's chat made or names, for their lines in Talpy Chat (core/src/agents/acp/made.ts):
// what of the chat could name one, when it's asked about (pane.py --named, a stand-in here), and what of an answer is
// taken. made.py's own rules: tests/test_made.py.

import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type * as acp from "@agentclientprotocol/sdk";
import { applyUpdate, newChatState, PICTURE_MAX, PICTURES_EACH, SVG_MAX, turnEnded, turnStarted, type AcpChatState } from "../src/agents/acp/chat";
import { toPaneItems } from "../src/agents/acp/items";
import { AcpMade, AGAIN_MS, LINES_MAX, linesOf, NAMES, NAMES_DOC, NAMES_SHOWN, PACE_MS, SAID_CHARS } from "../src/agents/acp/made";
import { madeOf, nameLine } from "../src/shared/pane";

const T0 = 1_765_000_000_000;
const said = (text: string, messageId?: string): acp.SessionUpdate => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text }, ...(messageId ? { messageId } : {}) });
const line = (of: string, path: string, n = 0, more: Record<string, unknown> = {}) =>
  ({ kind: "made", key: `${of}/made/${n}`, of, at: 1, text: path.split("/").pop(), made: { path, type: "picture", name: "n", size: 3, ...more } });
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

function chat(): AcpChatState {
  const s = newChatState("s", "/w/app", T0);
  s.state = "idle";
  return s;
}

// A finder, what it asked, and what it's answered (an answer of its own for each ask, else none found)
function finder(answer: (items: Record<string, any>[]) => unknown = () => []) {
  const asked: { cwd: string; began: number | null; items: Record<string, any>[] }[] = [];
  let told = 0;
  const f = new AcpMade(async (text) => {
    const ask = JSON.parse(text);
    asked.push(ask);
    const lines = answer(ask.items);
    return Array.isArray(lines) ? { ok: true, lines } : (lines as Record<string, any>);
  }, () => void told++);
  return { f, asked, told: () => told };
}

test("the quick looks and the limits are made.py's", () => {
  const py = readFileSync(join(__dirname, "../../../package/contents/code/made.py"), "utf8");
  const of = (name: string) => new RegExp(`^${name} = re\\.compile\\(r"(.*)", re\\.I\\)$`, "m").exec(py)![1].replaceAll('\\"', '"');
  const same = (re: RegExp) => re.source.replaceAll("\\/", "/");
  assert.equal(same(NAMES), of("REPLY_IN"));
  assert.equal(same(NAMES_SHOWN), of("SHOWN_IN"));
  assert.equal(same(NAMES_DOC), of("DOC_IN"));
  const number = (name: string) => Number(new Function(`return ${new RegExp(`^${name} = ([\\d <]+)`, "m").exec(py)![1]}`)());
  assert.deepEqual([number("NAMED_MAX"), number("LINES_MAX"), number("PICTURE_SHOW_MAX"), number("SVG_SHOW_MAX")], [PICTURES_EACH, LINES_MAX, PICTURE_MAX, SVG_MAX]);
});

test("only what could name a file is asked about, once it has ended: a chat that names none starts no process", async () => {
  const { f, asked } = finder();
  const s = chat();
  turnStarted(s, "Look at /w/app/shot.png", T0 + 1);
  applyUpdate(s, said("It's in src/main.ts; see https://example.com/ and a.b.c", "m1"), T0 + 2);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "r", title: "Read shot.png", kind: "read", status: "completed",
                   content: [{ type: "content", content: { type: "text", text: "shot.png" } }, { type: "content", content: { type: "resource_link", name: "x", uri: "file:///w/app/shot.png" } }] }, T0 + 3);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "e", title: "Edit", kind: "edit", status: "completed",
                   content: [{ type: "diff", path: "main.ts", oldText: "a", newText: "b" }, { type: "diff", path: "old.svg", oldText: "<svg/>", newText: "" }] }, T0 + 4);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "x", title: "make", kind: "execute", status: "failed", rawOutput: "out.png" }, T0 + 5);
  turnEnded(s, "end_turn", null, T0 + 6);
  f.look(s, T0);
  await settle();
  assert.equal(asked.length, 0);
  // (as it streams: not yet)
  turnStarted(s, "Now draw it", T0 + 10);
  applyUpdate(s, said("Saved as out/a.png", "m2"), T0 + 11);
  f.look(s, T0);
  await settle();
  assert.equal(asked.length, 0);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "w", title: "Write", kind: "edit", status: "in_progress" }, T0 + 12);
  f.look(s, T0);
  await settle();
  assert.deepEqual(asked.map((a) => a.items), [[{ kind: "you", at: T0 + 10 }, { kind: "claude", key: s.entries.find((e) => e.kind === "reply" && e.text.startsWith("Saved"))!.id, at: T0 + 11, text: "Saved as out/a.png" }]]);
  assert.deepEqual([asked[0].cwd, asked[0].began], ["/w/app", T0]);
  f.dispose();
});

test("a turn is asked about again only when it has something new, whole; the others aren't; at the next pace", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  const { f, asked, told } = finder((items) => items.filter((i) => i.kind !== "you").map((i) => line(i.key, "/w/app/a.png")));
  const s = chat();
  turnStarted(s, "one", T0 + 1);
  applyUpdate(s, said("a.png", "m1"), T0 + 2);
  turnStarted(s, "two", T0 + 3);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "w1", title: "Write", kind: "edit", status: "completed",
                   content: [{ type: "diff", path: ".claude/plans/x.md", oldText: null, newText: "# The plan\n" }, { type: "diff", path: "/w/app/site/i.html", oldText: null, newText: "<p>" }] }, T0 + 4);
  const look = async () => (f.look(s, T0), await settle());
  await look();
  assert.deepEqual(asked[0].items.map((i) => [i.kind, i.key, i.text, i.edited]), [
    ["you", undefined, undefined, undefined], ["claude", s.entries[1].id, "a.png", undefined], ["you", undefined, undefined, undefined],
    ["tool", "tool/w1", undefined, [{ path: "/w/app/.claude/plans/x.md", text: "# The plan\n" }, { path: "/w/app/site/i.html" }]]]);
  assert.deepEqual([told(), [...f.lines.keys()]], [1, [s.entries[1].id, "tool/w1"]]);
  await look();
  assert.equal(asked.length, 1, "nothing new");
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "b1", title: "shoot", kind: "execute", status: "completed", content: [{ type: "content", content: { type: "text", text: "wrote out/b.png" } }] }, T0 + 5);
  await look();
  assert.equal(asked.length, 1, "not before its pace");
  t.mock.timers.tick(PACE_MS);
  assert.equal(told(), 2, "told to look then");
  await look();
  assert.deepEqual(asked[1].items.map((i) => i.key ?? i.kind), ["you", "tool/w1", "tool/b1"]);
  assert.equal(asked[1].items[2].output, "wrote out/b.png");
  // shown again: every turn's files looked at anew, after a while
  f.again();
  t.mock.timers.tick(PACE_MS);
  await look();
  assert.equal(asked.length, 2);
  t.mock.timers.tick(AGAIN_MS);
  f.again();
  await look();
  assert.deepEqual(asked[2].items.map((i) => i.key ?? i.kind), ["you", s.entries[1].id, "you", "tool/w1", "tool/b1"]);
  // (another state, its history replayed as it opened again: none of the old lines, one at a time)
  const next = chat();
  next.state = "starting";
  f.look(next, T0);
  assert.deepEqual([asked.length, f.lines.size], [3, 0]);
  f.dispose();
});

test("what streams in is no reason to go through a long chat again: only a reply that ended, or a step that went through, is", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  const { f, asked } = finder();
  const s = chat();
  const shoot = (id: string, status: "in_progress" | "completed", text: string) =>
    applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: id, title: "shoot", kind: "execute", status, content: [{ type: "content", content: { type: "text", text } }] }, T0 + 1);
  for (let i = 0; i < 300; i++) {
    turnStarted(s, "more", T0 + 1);
    shoot(`t${i}`, "completed", `wrote ${i}.png`);
  }
  // (how many of its steps a look reads)
  let read = 0;
  const get = s.tools.get.bind(s.tools);
  const look = async () => {
    read = 0;
    s.tools.get = (id) => (read++, get(id));
    f.look(s, T0);
    s.tools.get = get;
    await settle();
    t.mock.timers.tick(PACE_MS);
    return read;
  };
  assert.deepEqual([await look() >= 300, asked.length], [true, 1]);
  await look();
  const pieces: number[] = [];
  for (let i = 0; i < 5; i++) {
    applyUpdate(s, said("in new.png ", "m1"), T0 + 2);
    pieces.push(await look());
  }
  shoot("now", "in_progress", "");
  await look();
  for (let i = 0; i < 5; i++) {
    shoot("now", "in_progress", "a line\n".repeat(i));
    pieces.push(await look());
  }
  assert.deepEqual([pieces.slice(1).filter(Boolean), asked.length], [[], 2], "a reply's pieces, asked about as the step came, and an output's");
  // a step of an old turn has more to say: its turn is asked about again, alone
  shoot("t7", "completed", "wrote 7.png and 7b.png");
  await look();
  assert.deepEqual(asked[2].items.map((i) => i.key ?? i.kind), ["you", "tool/t7"]);
  // the last reply's words after the turn's end
  applyUpdate(s, said("In last.png", "m2"), T0 + 3);
  turnEnded(s, "end_turn", null, T0 + 4);
  await look();
  applyUpdate(s, said(" and end.png", "m2"), T0 + 5);
  await look();
  assert.deepEqual(asked.slice(3).map((a) => a.items.at(-1)!.text), ["In last.png", "In last.png and end.png"]);
  f.dispose();
});

test("between two that could name a file, how many steps there were is said; none before the first, after the last, or across your message", async () => {
  const { f, asked } = finder();
  const s = chat();
  let n = 0;
  const step = () => applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: `t${n++}`, title: "Run", kind: "execute", status: "completed" }, T0 + n);
  const reply = (text: string) => applyUpdate(s, said(text, `m${n++}`), T0 + n);
  turnStarted(s, "Write it", T0);
  step();
  reply("I'll write it to `/w/My Notes/design.md`");
  step();
  reply("The data first.");
  step();
  step();
  reply("Done: `/w/My Notes/design.md`");
  reply("Also in /w/a.md");
  step();
  turnStarted(s, "Where?", T0 + 50);
  reply("In /w/a.md");
  turnEnded(s, "end_turn", null, T0 + 60);
  f.look(s, T0);
  await settle();
  assert.deepEqual(asked[0].items.map((i) => i.n ?? i.text ?? i.kind), ["you", "I'll write it to `/w/My Notes/design.md`", 3, "Done: `/w/My Notes/design.md`", "Also in /w/a.md", "you", "In /w/a.md"]);
  f.dispose();
});

test("an ask that fails is made again only after a minute", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  let up = false;
  const { f, asked } = finder((items) => (up ? [line(items[1].key, "/w/app/a.png")] : { ok: false, message: "lab didn't answer" }));
  const s = chat();
  applyUpdate(s, said("a.png", "m1"), T0);
  const look = async () => (f.look(s, null), await settle());
  await look();
  t.mock.timers.tick(30_000);
  await look();
  assert.deepEqual([asked.length, f.lines.size], [1, 0]);
  up = true;
  t.mock.timers.tick(30_000);
  await look();
  assert.deepEqual([asked.length, f.lines.size], [2, 1]);
  f.dispose();
});

test("a replayed history has no times: its commands' files are new since the chat began, or not asked about where that isn't known", async () => {
  const s = chat();
  applyUpdate(s, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "draw" } }, T0 + 1);
  applyUpdate(s, { sessionUpdate: "tool_call", toolCallId: "b", title: "shoot", kind: "execute", status: "completed", content: [{ type: "content", content: { type: "text", text: "a.png" } }] }, T0 + 2);
  applyUpdate(s, said("In a.png", "m1"), T0 + 3);
  s.historyTill = T0 + 4;
  turnStarted(s, "again", T0 + 5);
  applyUpdate(s, said("b.png", "m2"), T0 + 6);
  turnEnded(s, "end_turn", null, T0 + 7);
  for (const [began, output] of [[T0 - 999, "a.png"], [null, undefined]] as const) {
    const { f, asked } = finder();
    f.look(s, began);
    await settle();
    assert.deepEqual([asked[0].began, asked[0].items.map((i) => i.at), asked[0].items[1].output], [began, [began, began, began, T0 + 5, T0 + 6], output]);
    f.dispose();
  }
});

test("a flood is bounded: so many words asked about, the newest turns first; so many lines kept, the newest", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  const { f, asked } = finder((items) => items.filter((i) => i.kind === "claude").flatMap((i) => Array.from({ length: 12 }, (_, n) => line(i.key, `/w/app/${n}.png`, n))));
  const s = chat();
  for (let i = 0; i < 40; i++) {
    turnStarted(s, "more", T0 + i);
    applyUpdate(s, said(`a.png ${"x".repeat(60_000)}`, `m${i}`), T0 + i);
  }
  turnEnded(s, "end_turn", null, T0 + 50);
  f.look(s, T0);
  await settle();
  const texts = asked[0].items.filter((i) => i.kind === "claude");
  assert.ok(texts.length < 40 && texts.reduce((n, i) => n + i.text.length, 0) <= SAID_CHARS);
  assert.equal(texts.at(-1)!.key, s.entries.at(-1)!.id);
  t.mock.timers.tick(PACE_MS);
  f.look(s, T0);
  await settle();
  assert.equal(new Set(asked.flatMap((a) => a.items.map((i) => i.key).filter(Boolean))).size, asked[0].items.length / 2 + asked[1].items.length / 2);
  const kept = [...f.lines.values()].reduce((n, l) => n + l.length, 0);
  assert.ok(kept <= LINES_MAX && f.lines.has(s.entries.at(-1)!.id) && !f.lines.has(s.entries[1].id), `${kept}`);
  f.dispose();
});

test("a document or a PDF a reply only names is in that reply, no line of its own: a page may ask for it, and for no other", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  const paths = ["/w/app/test.md", "/w/test.pdf", "/w/app/site.htm", "/w/app/shot.png", "/w/app/v.mp4", "/w/app/run.sh", "/w/../etc/a.md"];
  const { f } = finder((items) => {
    const key = items.at(-1)!.key as string;
    return { ok: true, lines: [line(key, "/w/app/new.md", 9)], names: [...paths.map((path) => ({ of: key, path, size: 3, type: "picture", x: 1 })), { of: "other", path: "/w/app/x.md" }, null, 7] };
  });
  const s = chat();
  turnStarted(s, "What's there?", T0);
  applyUpdate(s, said("`test.md`, `../test.pdf` and site.htm; `new.md` is new", "m1"), T0 + 1);
  turnEnded(s, "end_turn", null, T0 + 2);
  f.look(s, T0);
  await settle();
  const items = toPaneItems(s, "Gemini CLI", f);
  assert.deepEqual(items.map((i) => [i.kind, i.made?.path]), [["you", undefined], ["claude", undefined], ["made", "/w/app/new.md"]]);
  assert.deepEqual(items[1].names, ["/w/app/test.md", "/w/test.pdf", "/w/app/site.htm"].map((path) => ({ path, size: 3 })));
  const [md, pdf, htm] = items[1].names!.map((n) => nameLine(items[1], n));
  assert.deepEqual([md, pdf.made!.type, htm.made!.type], [{ kind: "made", key: `${items[1].key}/name/${paths[0]}`, of: items[1].key, at: T0 + 1, text: "test.md", made: { path: paths[0], type: "plan", name: "test.md", size: 3 } }, "file", "page"]);
  assert.deepEqual([...madeOf(items).paths].sort(), ["/w/app/new.md", "/w/app/site.htm", "/w/app/test.md", "/w/test.pdf"]);
  f.dispose();
  // (each has a cap of its own: what's only named takes no line's place)
  const many = finder((asked) => {
    const each = <T,>(of: (key: string, path: string, n: number) => T) => asked.filter((i) => i.kind === "claude").flatMap((i) => Array.from({ length: 12 }, (_, n) => of(i.key, `/w/app/${n}.md`, n)));
    return { ok: true, lines: each(line), names: each((of, path) => ({ of, path: `/w${path}` })) };
  });
  const long = chat();
  for (let i = 0; i < 40; i++) turnStarted(long, "more", T0 + i), applyUpdate(long, said("a.md", `m${i}`), T0 + i);
  turnEnded(long, "end_turn", null, T0 + 50);
  many.f.look(long, T0);
  await settle();
  const counts = [many.f.lines, many.f.names].map((m) => [...m.values()].reduce((n, l) => n + l.length, 0));
  assert.ok(counts[0] === counts[1] && counts[0] > LINES_MAX - 24 && counts[0] <= LINES_MAX, `${counts}`);
  many.f.dispose();
});

test("an answer isn't trusted: only lines of what was asked about, a whole path of a kind that's shown, nothing else of them", () => {
  const at = new Map([["r", 5]]);
  const paths = (...lines: unknown[]) => [...linesOf(lines, new Set(["r"]), at).values()].flat().map((i) => i.made!.path);
  assert.deepEqual(paths(line("r", "/w/a.png")), ["/w/a.png"]);
  for (const bad of [null, 7, "x", {}, line("other", "/w/a.png"), { ...line("r", "/w/a.png"), key: "acp-1" }, { ...line("r", "/w/a.png"), key: "r/made/x" },
                     line("r", "a.png"), line("r", "/w/../a.png"), line("r", "/w/a\0.png"), line("r", "/home/u/.ssh/id_ed25519"), line("r", "/w/run.sh"),
                     line("r", "/w/a.desktop"), line("r", `/${"a".repeat(5000)}.png`), line("r", "")])
    assert.deepEqual(paths(bad), [], JSON.stringify(bad)?.slice(0, 80));
  // (its kind is by its name, its words the core's own; unseen characters written out)
  const [it] = linesOf([{ ...line("r", "/w/a\u202egnp.pdf", 0, { type: "page", video: true, step: "acp-9", name: "evil", size: -4 }), text: "<b>hi" }], new Set(["r"]), at).get("r")!;
  assert.deepEqual(it, { kind: "made", key: "r/made/0", of: "r", at: 5, text: "a\\u202egnp.pdf", made: { path: "/w/a\u202egnp.pdf", type: "file", name: "a\u202egnp.pdf", size: null } });
  // (how a text writes it: only an end of its own path)
  const short = (v: unknown) => linesOf([line("r", "/home/u/app/docs/a.md", 0, { short: v })], new Set(["r"]), at).get("r")![0].made!.short;
  assert.deepEqual(short(["docs/a.md", "~/app/docs/a.md"]), ["docs/a.md", "~/app/docs/a.md"]);
  assert.deepEqual(short(["~/notes.md", "", 7, "/etc/passwd", "a.md", "u/app/docs/a.md", "docs/a.md"]), ["a.md", "u/app/docs/a.md"]);
  assert.deepEqual(short(["../docs/a.md", "../../app/docs/a.md"]), ["../docs/a.md", "../../app/docs/a.md"]);
  for (const bad of [undefined, null, "docs/a.md", {}, ["b.md"], ["../b.md", "x/../docs/a.md"]]) assert.equal(short(bad), undefined);
  const plan = linesOf([{ ...line("r", "/w/plans/x.md"), text: "Plan: Ship it" }, line("r", "/w/v.mp4", 1), line("r", "/w/v.mp4", 1), line("r", "/w/gone.html", 2, { gone: true })], new Set(["r"]), at).get("r")!;
  assert.deepEqual(plan.map((i) => [i.text, i.made!.type, i.made!.video, i.made!.gone]),
                   [["Plan: Ship it", "plan", undefined, undefined], ["v.mp4", "file", true, undefined], ["gone.html", "page", undefined, true]]);
  assert.equal([...linesOf(Array.from({ length: 999 }, (_, n) => line("r", "/w/a.png", n)), new Set(["r"]), at).values()].flat().length, LINES_MAX);
});
