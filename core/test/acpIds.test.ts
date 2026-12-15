// A coding agent's chats as Talpy Den names them (core/src/agents/acp/ids.ts): chat ids safe in page routes, row keys
// and profile dirs; and the file of chats Talpy Den started (core/src/agents/acp/records.ts).

import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { acpId, type AcpAgentId } from "../src/agents";
import { CHAT_ID, chatIdOf, chatKeyOf, profileDirOf } from "../src/agents/acp/ids";
import { HERE, machineOf } from "../src/agents/acp/machine";
import { ChatRecords, RECORDS_FILE, RECORDS_PER_AGENT, TITLE_MAX, type ChatRecord } from "../src/agents/acp/records";
import { CHAT_ID as PAGE_CHAT_ID } from "../src/dashboardPages";

const GEMINI = acpId("gemini");
const OPENCODE = acpId("opencode");
const HASHED = /^x[0-9a-f]{40}$/;

// (each test's folder, removed once they've run: /tmp keeps none)
const roots: string[] = [];
const tempFile = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-acp-ids-"));
  roots.push(root);
  return path.join(root, "talpy-den", RECORDS_FILE);
};
test.after(() => {
  for (const root of roots) {
    try { fs.chmodSync(path.join(root, "talpy-den", RECORDS_FILE), 0o600); } catch { /* (none) */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const onDisk = (file: string): unknown => JSON.parse(fs.readFileSync(file, "utf8"));
// (run with a common umask, 022, which leaves a file's 0644 and a folder's 0755 as they are: modes are checked under it)
const withUmask = (run: () => void) => {
  const umask = process.umask(0o022);
  try {
    run();
  } finally {
    process.umask(umask);
  }
};

function rec(sessionId: string, lastAt: number, o: Partial<ChatRecord> = {}): ChatRecord {
  return { machine: "", agent: GEMINI, sessionId, chatId: chatIdOf(sessionId), cwd: "/home/u/proj", title: `Chat ${sessionId}`,
           startedAt: Math.max(0, lastAt - 5), lastAt, ...o };
}

// ── ids ──

test("unsafe session ids become x and 40 hex digits, stable and distinct; a safe one stays", () => {
  const unsafe = "sess/1:2 x";
  const long = "a".repeat(200);
  const one = chatIdOf(unsafe);
  const two = chatIdOf(long);
  assert.match(one, HASHED);
  assert.match(two, HASHED);
  assert.equal(chatIdOf(unsafe), one, "the same id each call");
  assert.equal(chatIdOf(long), two);
  assert.notEqual(one, two);
  assert.equal(chatIdOf("ses_ABC-12"), "ses_ABC-12");
  // (the edges: 80 safe characters stay, 81 don't; an empty id, a newline, a dot, non-ASCII are hashed)
  const edges = ["b".repeat(80), "b".repeat(81), "", "line\nbreak", "a.b", "café", "../x", "x?y=1#z"];
  assert.equal(chatIdOf(edges[0]), edges[0]);
  for (const id of edges.slice(1)) assert.match(chatIdOf(id), HASHED, JSON.stringify(id));
  for (const id of [unsafe, long, "ses_ABC-12", ...edges]) assert.match(chatIdOf(id), PAGE_CHAT_ID, JSON.stringify(id));
});

test("ids.ts's CHAT_ID is the dashboard pages' own", () => {
  assert.equal(CHAT_ID.source, PAGE_CHAT_ID.source);
  assert.equal(CHAT_ID.flags, PAGE_CHAT_ID.flags);
});

test("a chat's profile dir is its agent; its row key names the machine, the agent and the session", () => {
  assert.equal(profileDirOf(GEMINI), "acp:gemini");
  assert.equal(chatKeyOf(HERE, GEMINI, "sess/1:2 x"), "acp||acp:gemini|sess/1:2 x");
  assert.equal(chatKeyOf(machineOf("podman:box@lab"), OPENCODE, "ses_1"), "acp|podman:box@lab|acp:opencode|ses_1");
});

// ── records ──

test("records survive a new ChatRecords on the same file, in a folder made for them, 0600", () => {
  const file = tempFile();
  const one = new ChatRecords(file);
  assert.deepEqual(one.all(), [], "no file: none");
  const a = rec("sess/1:2 x", 1000);
  const b = rec("ses_2", 2000, { machine: "lab", title: null });
  withUmask(() => one.put(a));
  one.put(b);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.deepEqual(new ChatRecords(file).all(), [b, a], "newest first");
  assert.deepEqual(one.all(), [b, a]);
  assert.deepEqual(one.bySessionId("", GEMINI, "sess/1:2 x"), a);
  assert.deepEqual(one.byChatId("", GEMINI, a.chatId), a);
  assert.deepEqual(one.byChatId("lab", GEMINI, "ses_2"), b);
  assert.equal(one.bySessionId("lab", GEMINI, "sess/1:2 x"), undefined, "another machine's");
  assert.equal(one.bySessionId("", OPENCODE, "sess/1:2 x"), undefined, "another agent's");
  assert.equal(one.byChatId("", GEMINI, "sess/1:2 x"), undefined, "a session id isn't its chat id");

  // (a put of the same chat replaces it; a remove takes it away, from the file too)
  one.put({ ...a, title: "Renamed", lastAt: 3000 });
  assert.deepEqual(new ChatRecords(file).all().map((r) => [r.sessionId, r.title]), [["sess/1:2 x", "Renamed"], ["ses_2", null]]);
  one.remove("lab", GEMINI, "ses_2");
  one.remove("lab", GEMINI, "no such chat");
  assert.deepEqual(new ChatRecords(file).all().map((r) => r.sessionId), ["sess/1:2 x"]);
  assert.equal(one.byChatId("lab", GEMINI, "ses_2"), undefined);
});

test("what a lookup gives is a copy", () => {
  const records = new ChatRecords(tempFile());
  records.put(rec("ses_1", 1000));
  records.all()[0].title = "changed";
  records.bySessionId("", GEMINI, "ses_1")!.title = "changed";
  assert.equal(records.byChatId("", GEMINI, "ses_1")!.title, "Chat ses_1");
});

test("a record holds the listed fields only, its title cut to TITLE_MAX characters", () => {
  const file = tempFile();
  const records = new ChatRecords(file);
  records.put({ ...rec("ses_1", 1000, { title: "t".repeat(5000) }), text: "what was said" } as ChatRecord);
  records.put(rec("ses_2", 2000, { title: "a".repeat(TITLE_MAX - 1) + "\u{1F600}" })); // (an emoji across the cut)
  const kept = onDisk(file) as Record<string, unknown>[];
  assert.deepEqual(Object.keys(kept[1]).sort(), ["agent", "chatId", "cwd", "lastAt", "machine", "sessionId", "startedAt", "title"]);
  assert.ok(!fs.readFileSync(file, "utf8").includes("what was said"));
  assert.equal(records.bySessionId("", GEMINI, "ses_1")!.title, "t".repeat(TITLE_MAX));
  assert.equal(records.bySessionId("", GEMINI, "ses_2")!.title, "a".repeat(TITLE_MAX - 1), "no half of a character kept");
  assert.equal(new ChatRecords(file).bySessionId("", GEMINI, "ses_1")!.title, "t".repeat(TITLE_MAX));
});

test("a record that isn't one isn't kept", () => {
  const file = tempFile();
  const lines: string[] = [];
  const records = new ChatRecords(file, (m) => lines.push(m));
  records.put(rec("ses_1", 1000, { chatId: "not/its-chat-id" }));
  records.put(rec("ses_2", 1000, { agent: "gemini" as AcpAgentId }));
  records.put(rec("s".repeat(5000), 1000));
  records.put(rec("ses_3", Number.NaN));
  assert.deepEqual(records.all(), []);
  assert.equal(fs.existsSync(file), false, "nothing written");
  assert.equal(lines.length, 4);
  assert.ok(lines.every((l) => !l.includes("ses_")), "the log names no chat");
});

test(`${RECORDS_PER_AGENT} records are kept per machine and agent, the newest`, () => {
  const file = tempFile();
  const many = Array.from({ length: RECORDS_PER_AGENT + 5 }, (_, i) => rec(`ses_${i}`, 100 + i));
  const others = [rec("lab_1", 1, { machine: "lab" }), rec("lab_2", 2, { machine: "lab" }),
                  rec("oc_1", 1, { agent: OPENCODE }), rec("oc_2", 2, { agent: OPENCODE })];
  write(file, JSON.stringify([...others, ...many]));
  const records = new ChatRecords(file);
  const geminiHere = () => records.all().filter((r) => r.machine === "" && r.agent === GEMINI).map((r) => r.sessionId);
  assert.equal(geminiHere().length, RECORDS_PER_AGENT);
  for (let i = 0; i < 5; i++) assert.equal(records.bySessionId("", GEMINI, `ses_${i}`), undefined, `ses_${i}: of the oldest`);
  assert.equal(records.all().length, RECORDS_PER_AGENT + 4, "other machines' and agents' records kept");

  records.put(rec("ses_new", 10_000));
  assert.equal(geminiHere().length, RECORDS_PER_AGENT);
  assert.equal(geminiHere()[0], "ses_new");
  assert.equal(records.bySessionId("", GEMINI, "ses_5"), undefined, "the oldest went");
  records.put(rec("ses_old", 0));
  assert.equal(records.bySessionId("", GEMINI, "ses_old"), undefined, "older than all kept: not kept");
  assert.equal((onDisk(file) as unknown[]).length, RECORDS_PER_AGENT + 4);
});

test("a write is a temp file, made 0600, renamed over the file", (t) => {
  const file = tempFile();
  write(file, "[]");
  fs.chmodSync(file, 0o644);
  const nodeFs = require("node:fs") as typeof fs;
  const rename = nodeFs.renameSync;
  const renamed: string[] = [];
  const spy = t.mock.method(nodeFs, "renameSync", ((from: string, to: string) => {
    renamed.push(`${path.dirname(from) === path.dirname(file)}:${path.basename(from).startsWith(".")}:${to === file}:${(fs.statSync(from).mode & 0o777).toString(8)}`);
    rename(from, to);
  }) as never);
  const records = new ChatRecords(file);
  withUmask(() => records.put(rec("ses_1", 1000)));
  spy.mock.restore();
  assert.deepEqual(renamed, ["true:true:true:600"], "a temp file beside it, 0600, renamed over the file");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, "a wider file is made 0600");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [RECORDS_FILE], "no temp file is left");
});

test("a write that fails leaves the file and the records as they were", (t) => {
  const file = tempFile();
  const lines: string[] = [];
  const records = new ChatRecords(file, (m) => lines.push(m));
  records.put(rec("ses_1", 1000));
  const before = fs.readFileSync(file, "utf8");
  const nodeFs = require("node:fs") as typeof fs;
  t.mock.method(nodeFs, "renameSync", (() => { throw new Error("disk says no"); }) as never);
  assert.doesNotThrow(() => records.put(rec("ses_2", 2000)));
  assert.doesNotThrow(() => records.remove("", GEMINI, "ses_1"));
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.deepEqual(records.all().map((r) => r.sessionId), ["ses_1"]);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [RECORDS_FILE], "no temp file is left");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /disk says no/);
});

test("a corrupt, empty or non-array file reads as empty, and is replaced at the next put", () => {
  for (const text of ["{nope", "", "{}", "null", "\"text\"", "[1, 2"]) {
    const file = tempFile();
    write(file, text);
    const lines: string[] = [];
    const records = new ChatRecords(file, (m) => lines.push(m));
    assert.deepEqual(records.all(), [], JSON.stringify(text));
    assert.equal(records.bySessionId("", GEMINI, "ses_1"), undefined);
    assert.equal(records.byChatId("", GEMINI, "ses_1"), undefined);
    assert.equal(lines.length, 1, JSON.stringify(text));
    records.put(rec("ses_1", 1000));
    assert.deepEqual(onDisk(file), [rec("ses_1", 1000)], JSON.stringify(text));
  }
});

test("a partly invalid file keeps its valid records", () => {
  const file = tempFile();
  const good = [rec("ses_1", 1000), rec("sess/2", 2000, { machine: "lab", title: null })];
  const { chatId: _, ...noChatId } = rec("ses_x", 1);
  write(file, JSON.stringify([
    good[0], null, 7, "ses_1", [], noChatId,
    rec("ses_a", 1, { agent: "gemini" as AcpAgentId }),
    rec("ses_b", 1, { chatId: "sess/2" }),
    rec("ses_c", 1, { lastAt: -1 }),
    rec("ses_d", 1, { title: 5 as unknown as string }),
    rec("ses_e", 1, { machine: 3 as unknown as string }),
    rec("", 1),
    { ...good[1], text: "what was said" },
    rec("ses_1", 500), // (the same chat, older: the newer kept)
  ]));
  const records = new ChatRecords(file);
  assert.deepEqual(records.all(), [good[1], good[0]]);
});

test("an unreadable file reads as empty and isn't written over", (t) => {
  if (process.getuid?.() === 0) return t.skip("root reads any file");
  const file = tempFile();
  write(file, JSON.stringify([rec("ses_1", 1000)]));
  fs.chmodSync(file, 0o000);
  const lines: string[] = [];
  const records = new ChatRecords(file, (m) => lines.push(m));
  assert.deepEqual(records.all(), []);
  records.put(rec("ses_2", 2000));
  fs.chmodSync(file, 0o600);
  assert.deepEqual(onDisk(file), [rec("ses_1", 1000)]);
  assert.equal(lines.length, 2);
});

test("two ChatRecords on one file keep each other's records", () => {
  const file = tempFile();
  const one = new ChatRecords(file);
  const two = new ChatRecords(file);
  one.put(rec("ses_1", 1000));
  two.put(rec("ses_2", 2000)); // (two read the file before one wrote)
  assert.deepEqual(new ChatRecords(file).all().map((r) => r.sessionId), ["ses_2", "ses_1"]);
  assert.deepEqual(two.all().map((r) => r.sessionId), ["ses_2", "ses_1"], "what a writer holds is what it merged");
  one.remove("", GEMINI, "ses_1");
  assert.deepEqual(new ChatRecords(file).all().map((r) => r.sessionId), ["ses_2"]);
  assert.deepEqual(one.all().map((r) => r.sessionId), ["ses_2"]);
});
