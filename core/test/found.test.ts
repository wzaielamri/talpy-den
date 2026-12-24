import assert from "node:assert/strict";
import { test } from "node:test";
import type { FindAnswer } from "../src/agents/claudeCode/backend";
import { allShown, foundLines, showAll, wordsToFind, type FoundLine } from "../src/agents/claudeCode/found";
import type { FoundChat } from "../src/shared/types";

// only how many of each kind matters here
function answer(chats: number, rest: { projects?: number; plans?: number; memories?: number; more?: boolean; error?: string } = {}): FindAnswer {
  const some = (n = 0) => Array.from({ length: n }, (_, i) => ({ i }));
  return {
    ok: !rest.error,
    message: rest.error ?? "",
    more: !!rest.more,
    results: some(chats),
    projects: some(rest.projects),
    plans: some(rest.plans),
    memories: some(rest.memories),
  } as unknown as FindAnswer;
}

// a line as text: "▾ Chats (2)", "chats 0", "note: …"
function text(line: FoundLine): string {
  if ("fold" in line) return `${line.open ? "▾" : "▸"} ${line.title}${line.about ? ` · ${line.about}` : ""}`;
  if ("note" in line) return `${line.warning ? "warning" : "note"}: ${line.note}${line.detail ? ` · ${line.detail}` : ""}`;
  if ("searching" in line) return `… ${line.searching}`;
  return `${line.kind} ${line.source ? `@${line.source} ` : ""}${line.index}`;
}

test("the chats show at first; folders, plans and memories fold under their headings", () => {
  const lines = foundLines([answer(2, { plans: 3, memories: 1 })], [], new Map()).map(text);
  assert.deepEqual(lines, ["▸ Plans (3)", "▸ Memories (1)", "▾ Chats (2)", "chats 0", "chats 1"]);
});

test("with no chat found, everything shows", () => {
  const lines = foundLines([answer(0, { projects: 1, memories: 2 })], [], new Map()).map(text);
  assert.deepEqual(lines, ["▾ Folders (1)", "projects 0", "▾ Memories (2)", "memories 0", "memories 1"]);
});

test("a heading you picked stays as you left it", () => {
  const folds = new Map([["/memories", true], ["/chats", false]]);
  const lines = foundLines([answer(1, { memories: 1 })], [], folds).map(text);
  assert.deepEqual(lines, ["▾ Memories (1)", "memories 0", "▸ Chats (1)"]);
});

test("more chats than listed: the heading and a note say so", () => {
  const lines = foundLines([answer(1, { more: true })], [], new Map()).map(text);
  assert.deepEqual(lines, ["▾ Chats (1+)", "chats 0", "note: More chats have these words: add a word to narrow it down"]);
  const folded = foundLines([answer(1, { more: true })], [], new Map([["/chats", false]])).map(text);
  assert.deepEqual(folded, ["▸ Chats (1+)"]);
});

test("what a host's answer left out is said under its heading", () => {
  const left = "lab: 1 chat is left out, as Talpy Den can't read it.";
  const answers = [answer(1), { ...answer(1), leftOut: left }];
  assert.deepEqual(foundLines(answers, ["lab"], new Map(), [undefined, { ...answer(0), leftOut: left }]).map(text).slice(-4),
                   ["▾ lab · 1 chat", `note: ${left}`, "▾ Chats (1)", "chats @1 0"]);
});

test("with SSH hosts shown, each source folds under its own heading", () => {
  const answers = [answer(1, { plans: 1 }), answer(0, { error: "Couldn't reach lab" }), answer(2)];
  const hosts = ["lab", "gpu"];
  assert.deepEqual(foundLines(answers, hosts, new Map()).map(text), [
    "▾ This computer · 1 chat, 1 plan",
    "▸ Plans (1)",
    "▾ Chats (1)",
    "chats 0",
    "▾ lab",
    "warning: Couldn't reach lab",
    "▾ gpu · 2 chats",
    "▾ Chats (2)",
    "chats @2 0",
    "chats @2 1",
  ]);
  const folded = foundLines(answers, hosts, new Map([["/source", false], ["gpu/chats", false]])).map(text);
  assert.deepEqual(folded, ["▸ This computer · 1 chat, 1 plan", "▾ lab", "warning: Couldn't reach lab", "▾ gpu · 2 chats", "▸ Chats (2)"]);
});

// Each source as it answers: this computer's at once, a host still searching says so on a line of its own (nothing to
// fold, nor to say nothing was found, till every one answered)
test("a host that hasn't answered yet has a line saying it's searching", () => {
  const hosts = ["lab", "gpu"];
  assert.deepEqual(foundLines([answer(1), null, answer(0)], hosts, new Map()).map(text), [
    "▾ This computer · 1 chat",
    "▾ Chats (1)",
    "chats 0",
    "… lab · searching…",
    "▾ gpu · 0 chats",
  ]);
  assert.deepEqual(foundLines([answer(0), null], ["lab"], new Map()).map(text), ["▾ This computer · 0 chats", "… lab · searching…"], "nothing found yet: not said");
  assert.deepEqual(foundLines([null], [], new Map()).map(text), ["… This computer · searching…"]);
  assert.deepEqual([allShown([answer(1), null], ["lab"], new Map()), [...showAll([answer(1), null], ["lab"], new Map(), true).keys()]],
                   [true, ["/source", "/chats"]]);
});

test("nothing found anywhere says so; no answers yet, no lines", () => {
  const lines = foundLines([answer(0)], [], new Map()).map(text);
  assert.deepEqual(lines, ["note: Nothing with all of these words · Searched: names, folders, prompts, replies, plans, memories"]);
  assert.deepEqual(foundLines([], [], new Map()), []);
  // what was searched of another agent's chats: with no Claude, and beside Claude's
  const note = (who: { claude: boolean; others: boolean }) => foundLines([answer(0)], [], new Map(), [], who).map(text);
  assert.deepEqual(note({ claude: false, others: true }), ["note: Nothing with all of these words · Searched: names, folders, messages in open chats"]);
  assert.deepEqual(note({ claude: true, others: true }), [...lines, "note: Agents other than Claude: messages in open chats only"]);
});

// Claude's replies (the second search: findReplies), each source's: under Chats, after the chats found directly
function inReplies(n: number, more = false): FindAnswer {
  const results = Array.from({ length: n }, (_, i) => ({ sessionId: `r${i}` }));
  return { ok: true, message: "", more, results, projects: [], plans: [], memories: [] } as unknown as FindAnswer;
}

test("Claude's replies: three after the chats found directly, the rest folded behind a line that stays where it is", () => {
  assert.deepEqual(foundLines([answer(2)], [], new Map(), [inReplies(5)]).map(text), [
    "▾ Chats (7)", "chats 0", "chats 1", "replies 0", "replies 1", "replies 2", "▸ 2 more in Claude's replies"]);
  assert.deepEqual(foundLines([answer(2)], [], new Map([["/replies", true]]), [inReplies(5)]).map(text), [
    "▾ Chats (7)", "chats 0", "chats 1", "replies 0", "replies 1", "replies 2", "▾ 2 more in Claude's replies", "replies 3", "replies 4"]);
  // three or fewer: no line
  assert.deepEqual(foundLines([answer(1)], [], new Map(), [inReplies(3)]).map(text), ["▾ Chats (4)", "chats 0", "replies 0", "replies 1", "replies 2"]);
  // the Chats heading folded: none of them
  assert.deepEqual(foundLines([answer(1)], [], new Map([["/chats", false]]), [inReplies(5)]).map(text), ["▸ Chats (6)"]);
});

test("Claude's replies: all of them when no chat was found directly", () => {
  assert.deepEqual(foundLines([answer(0, { plans: 1 })], [], new Map(), [inReplies(5)]).map(text), [
    "▾ Plans (1)", "plans 0", "▾ Chats (5)", "replies 0", "replies 1", "replies 2", "replies 3", "replies 4"]);
});

test("Claude's replies being searched: a line at the end of the chats says so; nothing found is said once they're done", () => {
  assert.deepEqual(foundLines([answer(1)], [], new Map(), [null]).map(text), ["▾ Chats (1)", "chats 0", "… Searching Claude's replies…"]);
  assert.deepEqual(foundLines([answer(0, { plans: 1 })], [], new Map(), [null]).map(text), ["▾ Plans (1)", "plans 0", "… Searching Claude's replies…"]);
  assert.deepEqual(foundLines([answer(0)], [], new Map(), [null]).map(text), ["… Searching Claude's replies…"]);
  assert.deepEqual(foundLines([answer(0)], [], new Map(), [inReplies(0)]).map(text), ["note: Nothing with all of these words · Searched: names, folders, prompts, replies, plans, memories"]);
});

test("Claude's replies: more than listed, a chat found both ways once, a search that failed", () => {
  assert.deepEqual(foundLines([answer(1)], [], new Map([["/replies", true]]), [inReplies(5, true)]).map(text), [
    "▾ Chats (6+)", "chats 0", "replies 0", "replies 1", "replies 2", "▾ 2+ more in Claude's replies", "replies 3", "replies 4",
    "note: More chats have these words in Claude's replies: add a word to narrow it down"]);
  assert.deepEqual(foundLines([answer(0)], [], new Map(), [inReplies(2, true)]).map(text), [
    "▾ Chats (2+)", "replies 0", "replies 1", "note: More chats have these words in Claude's replies: add a word to narrow it down"]);
  const both = { ...answer(1), results: [{ sessionId: "r1" }] } as unknown as FindAnswer;
  assert.deepEqual(foundLines([both], [], new Map(), [inReplies(3)]).map(text), ["▾ Chats (3)", "chats 0", "replies 0", "replies 2"]);
  const failed = { ...inReplies(0), ok: false, message: "No space left on device" } as FindAnswer;
  assert.deepEqual(foundLines([answer(1)], [], new Map(), [failed]).map(text), ["▾ Chats (1)", "chats 0", "warning: Couldn't search Claude's replies: No space left on device"]);
});

// A search of Claude's replies out of time says the next search goes on, not that it
// failed; and where Claude's replies weren't all searched, "nothing" doesn't claim they were
test("Claude's replies not all searched yet: a note to search again; nothing found says only what was searched", () => {
  const partial = { ...inReplies(1), partial: true } as FindAnswer;
  assert.deepEqual(foundLines([answer(1)], [], new Map(), [partial]).map(text), [
    "▾ Chats (2)", "chats 0", "replies 0", "note: Not all of Claude's replies were searched yet: search again to continue"]);
  const direct = "note: Nothing with all of these words · Searched: names, folders, prompts, plans, memories";
  assert.deepEqual(foundLines([answer(0)], [], new Map(), [{ ...inReplies(0), partial: true } as FindAnswer]).map(text), [
    "note: Not all of Claude's replies were searched yet: search again to continue", direct]);
  const failed = { ...inReplies(0), ok: false, message: "No space left on device" } as FindAnswer;
  assert.deepEqual(foundLines([answer(0)], [], new Map(), [failed]).map(text), ["warning: Couldn't search Claude's replies: No space left on device", direct]);
});

test("Claude's replies on each SSH host: under its own Chats, counted in its heading; unfold all unfolds them too", () => {
  const answers = [answer(1), answer(1)];
  const replies = [inReplies(4), inReplies(1)];
  const lines = foundLines(answers, ["lab"], new Map(), replies).map(text);
  assert.deepEqual(lines, ["▾ This computer · 5 chats", "▾ Chats (5)", "chats 0", "replies 0", "replies 1", "replies 2", "▸ 1 more in Claude's replies",
                           "▾ lab · 2 chats", "▾ Chats (2)", "chats @1 0", "replies @1 0"]);
  assert.equal(allShown(answers, ["lab"], new Map(), replies), false);
  const open = showAll(answers, ["lab"], new Map(), true, replies);
  assert.equal(allShown(answers, ["lab"], open, replies), true);
  assert.ok(foundLines(answers, ["lab"], open, replies).map(text).includes("▾ 1 more in Claude's replies"));
  // (the headings: each machine's and each kind's (the app draws them so); the line of the rest of Claude's replies
  // isn't one, a line in Chats)
  const levels = foundLines(answers, ["lab"], new Map(), replies).flatMap((l) => ("fold" in l ? [`${l.title}: ${l.level}`] : []));
  assert.deepEqual(levels, ["This computer: source", "Chats (5): kind", "1 more in Claude's replies: more", "lab: source", "Chats (2): kind"]);
});

test("unfold all shows every source and kind; fold all folds the kinds and leaves the sources open", () => {
  const answers = [answer(1, { plans: 1, memories: 1 }), answer(1)];
  const hosts = ["lab"];
  const start = new Map([["lab/source", false]]);
  assert.equal(allShown(answers, hosts, start), false);
  const open = showAll(answers, hosts, start, true);
  assert.equal(allShown(answers, hosts, open), true);
  assert.equal(foundLines(answers, hosts, open).filter((l) => "fold" in l && !l.open).length, 0);
  const folded = showAll(answers, hosts, open, false);
  assert.deepEqual(foundLines(answers, hosts, folded).map(text), [
    "▾ This computer · 1 chat, 1 plan, 1 memory",
    "▸ Plans (1)",
    "▸ Memories (1)",
    "▸ Chats (1)",
    "▾ lab · 1 chat",
    "▸ Chats (1)",
  ]);
  assert.equal(allShown(answers, hosts, folded), false);
  assert.equal(start.get("lab/source"), false, "the folds it was given stay as they were");
});

// A chat picked opens in Talpy Chat with its find bar on what its match has: the words as typed, else the longest one
// there (the find bar matches what it's given as one text); a reply's key to go to it; nothing for a name's match
test("what a chat found shows in its find bar: the words as typed in its match, else the longest one there", () => {
  const chat = (match: string, replyKey?: string) => ({ match, ...(replyKey ? { replyKey, inReplies: true } : {}) }) as FoundChat;
  assert.deepEqual(wordsToFind("release  Build", chat("…set LDFLAGS for the Release build.")), { words: "release build" });
  assert.deepEqual(wordsToFind("linker release", chat("I made the build for the release, and the linker is fine.", "m1")), { words: "release", key: "m1" });
  assert.deepEqual(wordsToFind("app linker", chat("the linker\n  crashed")), { words: "linker" }, "a word of the folder's not there");
  assert.equal(wordsToFind("parser", chat("")), undefined, "its name or folder had them");
  assert.equal(wordsToFind("   ", chat("the parser")), undefined);
  assert.equal(wordsToFind("zlib", chat("the parser")), undefined, "none of them in its match");
});
