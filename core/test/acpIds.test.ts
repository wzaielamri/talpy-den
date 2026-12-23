// A coding agent's chats as Talpy Den names them (core/src/agents/acp/ids.ts): chat ids safe in page routes, row keys
// and profile dirs; and the file of chats Talpy Den started (core/src/agents/acp/records.ts).

import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { acpId, type AcpAgentId } from "../src/agents";
import { CHAT_ID, chatIdOf, chatKeyOf, profileDirOf, toolKey } from "../src/agents/acp/ids";
import { HERE, machineOf } from "../src/agents/acp/machine";
import { ChatRecords, RECORDS_FILE, RECORDS_FILE_MAX, RECORDS_MAX, RECORDS_PER_AGENT, recordsPath, TITLE_MAX, type ChatRecord } from "../src/agents/acp/records";
import { HOST_NAME } from "../src/agents/claudeCode/remoteHost";
import { ACP_PROFILE_DIR, CHAT_ID as PAGE_CHAT_ID } from "../src/dashboardPages";
import { chatIdKey, hiddenIdOf } from "../src/shared/model";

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
  // ("-" first: a flag on the helpers' command lines, talpy_den.py valid_id; "-" after the first is kept)
  const edges = ["b".repeat(80), "b".repeat(81), "", "line\nbreak", "a.b", "café", "../x", "x?y=1#z", "-abc", "--mark"];
  assert.equal(chatIdOf("a-b"), "a-b");
  assert.equal(chatIdOf(edges[0]), edges[0]);
  for (const id of edges.slice(1)) assert.match(chatIdOf(id), HASHED, JSON.stringify(id));
  for (const id of [unsafe, long, "ses_ABC-12", ...edges]) assert.match(chatIdOf(id), PAGE_CHAT_ID, JSON.stringify(id));
});

test("ids.ts's CHAT_ID is the dashboard pages' own", () => {
  assert.equal(CHAT_ID.source, PAGE_CHAT_ID.source);
  assert.equal(CHAT_ID.flags, PAGE_CHAT_ID.flags);
});

// The status lists another agent's chats starred or hidden by their profile and id (talpy_den.py AGENT_CHAT, as the core
// keeps them: chatIdKey): its rule is the dashboard pages' profile and chat id, "|" between
test("talpy_den.py's AGENT_CHAT is the dashboard pages' agent profile and chat id, as chatIdKey joins them", () => {
  const py = fs.readFileSync(path.join(__dirname, "../../../package/contents/code/talpy_den.py"), "utf8");
  const m = /^AGENT_CHAT = re\.compile\(r"(.*)"\)/m.exec(py);
  assert.ok(m, "talpy_den.py's AGENT_CHAT");
  const bare = (r: RegExp) => (assert.equal(r.flags, ""), r.source.replace(/^\^/, "").replace(/\$$/, ""));
  assert.equal(m![1], `${bare(ACP_PROFILE_DIR)}\\|${bare(PAGE_CHAT_ID)}`);
  assert.equal(chatIdKey("acp:gemini", "g1"), "acp:gemini|g1");
  // (its Hide on a host or in a container: its machine after an "@", as an SSH host's name is, HOST_NAME)
  const hidden = /^AGENT_HIDDEN = re\.compile\(AGENT_CHAT\.pattern \+ r"\(\?:@(.*)\)\?"\)$/m.exec(py);
  assert.ok(hidden, "talpy_den.py's AGENT_HIDDEN");
  assert.equal(hidden![1].replace("{0,252}", "*"), bare(HOST_NAME));
  assert.equal(hiddenIdOf("acp:gemini|g1", "podman:web@lab"), "acp:gemini|g1@podman:web@lab");
  assert.equal(hiddenIdOf("acp:gemini|g1", ""), "acp:gemini|g1");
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

// How a chat's agent started, kept so it opens again so: a launch's kind, words and overrides (never a model server's:
// its agent's id names the server); one that isn't one, or past the cap, left out, the record kept
test("a record keeps how its chat's agent started; a launch that isn't one is left out, the record kept", () => {
  const file = tempFile();
  const records = new ChatRecords(file);
  const ollama = { kind: "own" as const, argv: ["/home/u/.local/bin/goose", "acp"], env: { GOOSE_PROVIDER: "ollama", GOOSE_MODEL: "qwen3", OLLAMA_HOST: "http://127.0.0.1:11434" } };
  records.put(rec("ses_1", 1000, { launch: ollama }));
  records.put(rec("ses_2", 2000, { launch: { kind: "npx", argv: ["npx", "-y", "pkg@1"], env: {} } }));
  records.put(rec("ses_3", 3000, { agent: acpId("server-" + "a".repeat(64)), launch: ollama }));
  for (const [n, odd] of [[4, { kind: "sh", argv: ["x"], env: {} }], [5, { kind: "own", argv: [], env: {} }], [6, { kind: "own", argv: ["x"], env: { "A=B": "1" } }],
                          [7, { kind: "own", argv: ["x", 1], env: {} }], [8, { kind: "own", argv: ["x".repeat(5000)], env: {} }], [9, "own"]] as const) {
    records.put(rec(`ses_${n}`, 4000 + n, { launch: odd as unknown as ChatRecord["launch"] }));
  }
  const again = new ChatRecords(file);
  assert.deepEqual(again.bySessionId("", GEMINI, "ses_1")!.launch, ollama);
  assert.deepEqual(again.launchOf("", GEMINI, "ses_1"), ollama);
  assert.equal(again.bySessionId("", acpId("server-" + "a".repeat(64)), "ses_3")!.launch, undefined, "a model server's: none");
  for (let n = 4; n <= 9; n++) {
    assert.ok(again.bySessionId("", GEMINI, `ses_${n}`), `ses_${n} kept`);
    assert.equal(again.bySessionId("", GEMINI, `ses_${n}`)!.launch, undefined, `ses_${n}'s launch left out`);
  }
  // (with no chat: the agent's newest chat's that has one)
  assert.deepEqual(again.launchOf("", GEMINI), { kind: "npx", argv: ["npx", "-y", "pkg@1"], env: {} });
  assert.equal(again.launchOf("lab", GEMINI), undefined);
  // (a copy)
  again.launchOf("", GEMINI, "ses_1")!.argv.push("--more");
  again.all()[0].launch?.argv.push("--more");
  assert.deepEqual(again.launchOf("", GEMINI, "ses_1"), ollama);
});

test("a record that isn't one isn't kept", () => {
  const file = tempFile();
  const lines: string[] = [];
  const records = new ChatRecords(file, { log: (m) => lines.push(m) });
  records.put(rec("ses_1", 1000, { chatId: "not/its-chat-id" }));
  records.put(rec("ses_2", 1000, { agent: "gemini" as AcpAgentId }));
  records.put(rec("s".repeat(5000), 1000));
  records.put(rec("ses_3", Number.NaN));
  assert.deepEqual(records.all(), []);
  assert.equal(fs.existsSync(file), false, "nothing written");
  assert.equal(lines.length, 1, "logged once");
  assert.ok(lines.every((l) => !l.includes("ses_")), "the log names no chat");
});

test("recordsPath is under XDG_STATE_HOME, else ~/.local/state", () => {
  assert.equal(recordsPath({ XDG_STATE_HOME: "/x/state" }), "/x/state/talpy-den/agent-chats.json");
  assert.equal(recordsPath({ HOME: "/home/u" }), "/home/u/.local/state/talpy-den/agent-chats.json");
  assert.equal(recordsPath({ XDG_STATE_HOME: "relative", HOME: "/home/u" }), "/home/u/.local/state/talpy-den/agent-chats.json");
  assert.equal(recordsPath({}), path.join(os.homedir(), ".local", "state", "talpy-den", "agent-chats.json"));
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

test(`${RECORDS_MAX} records are kept in all, the newest`, () => {
  const file = tempFile();
  const agents = 11; // (190 records each, under RECORDS_PER_AGENT: 2,090 in all)
  const all = Array.from({ length: agents * 190 }, (_, i) => rec(`ses_${i}`, 1000 + i, { agent: acpId(`agent-${i % agents}`) }));
  write(file, JSON.stringify(all));
  const records = new ChatRecords(file);
  assert.equal(records.all().length, RECORDS_MAX);
  assert.equal(records.all().at(-1)!.lastAt, 1000 + all.length - RECORDS_MAX, "the oldest went");
  records.put(rec("ses_new", 100_000));
  const kept = onDisk(file) as ChatRecord[];
  assert.equal(kept.length, RECORDS_MAX);
  assert.equal(kept[0].sessionId, "ses_new");
});

test("a file larger than 2 MB isn't read: it's none, and is replaced at the next put", (t) => {
  const file = tempFile();
  write(file, `[${" ".repeat(RECORDS_FILE_MAX)}]`);
  const nodeFs = require("node:fs") as typeof fs;
  const read = t.mock.method(nodeFs, "readFileSync");
  const lines: string[] = [];
  const records = new ChatRecords(file, { log: (m) => lines.push(m) });
  assert.deepEqual(records.all(), []);
  records.put(rec("ses_1", 1000));
  assert.equal(read.mock.callCount(), 0, "not read");
  t.mock.restoreAll();
  assert.deepEqual(onDisk(file), [rec("ses_1", 1000)]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /larger than 2 MB/);
});

test("a write keeps the newest records that fit in 2 MB", () => {
  const file = tempFile();
  const longCwd = (i: number) => "/" + String(i).padStart(4095, "d"); // (the longest a record holds: 4,096)
  // (480 records of about 4.2 kB, in five agents' groups: the file just under 2 MB)
  const big = Array.from({ length: 480 }, (_, i) => rec(`ses_${i}`, 1000 + i, { agent: acpId(`agent-${i % 5}`), cwd: longCwd(i) }));
  write(file, JSON.stringify(big));
  assert.ok(fs.statSync(file).size < RECORDS_FILE_MAX);
  const lines: string[] = [];
  const records = new ChatRecords(file, { log: (m) => lines.push(m) });
  assert.equal(records.all().length, 480);
  // (and 8 records of about 12.4 kB: each text the longest a record holds)
  const newId = (i: number) => `new_${i}_`.padEnd(4096, "n");
  for (let i = 0; i < 8; i++) records.put(rec(newId(i), 10_000 + i, { machine: "m".padEnd(4096, "m"), cwd: longCwd(i) }));
  const size = fs.statSync(file).size;
  assert.ok(size <= RECORDS_FILE_MAX, `${size} bytes`);
  const again = new ChatRecords(file, { log: (m) => lines.push(m) }).all();
  assert.ok(again.length < 488, `${again.length}: the oldest went`);
  assert.deepEqual(again.slice(0, 8).map((r) => r.sessionId), Array.from({ length: 8 }, (_, i) => newId(7 - i)));
  assert.equal(again.find((r) => r.sessionId === "ses_0"), undefined);
  assert.deepEqual(lines, [], "the file it wrote reads well");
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
  const fsync = t.mock.method(nodeFs, "fsyncSync");
  const records = new ChatRecords(file);
  withUmask(() => records.put(rec("ses_1", 1000)));
  spy.mock.restore();
  assert.deepEqual(renamed, ["true:true:true:600"], "a temp file beside it, 0600, renamed over the file");
  assert.equal(fsync.mock.callCount(), 1, "flushed to the disk before its rename");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, "a wider file is made 0600");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [RECORDS_FILE], "no temp file is left");
});

test("a write that fails leaves the file as it was, keeps its changes here and for the next write, and logs once", (t) => {
  const file = tempFile();
  const lines: string[] = [];
  const records = new ChatRecords(file, { log: (m) => lines.push(m) });
  records.put(rec("ses_1", 1000));
  const before = fs.readFileSync(file, "utf8");
  const nodeFs = require("node:fs") as typeof fs;
  const spy = t.mock.method(nodeFs, "renameSync", (() => { throw Object.assign(new Error("disk says no"), { code: "EROFS" }); }) as never);
  assert.doesNotThrow(() => records.put(rec("ses_2", 2000)));
  assert.doesNotThrow(() => records.remove("", GEMINI, "ses_1"));
  assert.doesNotThrow(() => records.put(rec("ses_3", 3000)));
  spy.mock.restore();
  assert.equal(fs.readFileSync(file, "utf8"), before, "the file is as it was");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [RECORDS_FILE], "no temp file is left");
  assert.deepEqual(records.all().map((r) => r.sessionId), ["ses_3", "ses_2"], "the changes are kept here");
  assert.equal(records.bySessionId("", GEMINI, "ses_1"), undefined);
  assert.equal(records.byChatId("", GEMINI, "ses_2")!.sessionId, "ses_2");
  assert.equal(lines.length, 1, "logged once");
  assert.match(lines[0], /disk says no/);
  records.put(rec("ses_4", 4000));
  assert.deepEqual(new ChatRecords(file).all().map((r) => r.sessionId), ["ses_4", "ses_3", "ses_2"], "the next write takes them along");
});

test("a corrupt, empty or non-array file reads as empty, and is replaced at the next put", () => {
  for (const text of ["{nope", "", "{}", "null", "\"text\"", "[1, 2"]) {
    const file = tempFile();
    write(file, text);
    const lines: string[] = [];
    const records = new ChatRecords(file, { log: (m) => lines.push(m) });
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

test("an unreadable file reads as none and isn't written over; changes wait here till it can be", (t) => {
  if (process.getuid?.() === 0) return t.skip("root reads any file");
  const file = tempFile();
  write(file, JSON.stringify([rec("ses_1", 1000)]));
  fs.chmodSync(file, 0o000);
  let now = 0;
  const lines: string[] = [];
  const records = new ChatRecords(file, { log: (m) => lines.push(m), now: () => now });
  assert.deepEqual(records.all(), []);
  records.put(rec("ses_2", 2000));
  records.put(rec("ses_3", 3000));
  assert.deepEqual(records.all().map((r) => r.sessionId), ["ses_3", "ses_2"], "kept here");
  assert.equal(lines.length, 1, "logged once");
  fs.chmodSync(file, 0o600);
  assert.deepEqual(onDisk(file), [rec("ses_1", 1000)], "not written over");
  now += 2000;
  assert.deepEqual(records.all().map((r) => r.sessionId), ["ses_3", "ses_2", "ses_1"], "read once it can be");
  records.put(rec("ses_4", 4000));
  assert.deepEqual((onDisk(file) as ChatRecord[]).map((r) => r.sessionId), ["ses_4", "ses_3", "ses_2", "ses_1"]);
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

test("a chat another core removed doesn't come back with this one's next put", () => {
  const file = tempFile();
  const one = new ChatRecords(file, { now: () => 0 });
  one.put(rec("ses_x", 1000));
  const two = new ChatRecords(file);
  two.remove("", GEMINI, "ses_x");
  assert.ok(one.bySessionId("", GEMINI, "ses_x"), "(one hasn't looked at the file since)");
  one.put(rec("ses_y", 2000));
  assert.deepEqual((onDisk(file) as ChatRecord[]).map((r) => r.sessionId), ["ses_y"]);
  assert.deepEqual(one.all().map((r) => r.sessionId), ["ses_y"]);
});

// A change this core couldn't write yet (its file unwritable): another core's record of that chat that's newer (its
// last activity after the change was made) is kept, not the stale change
test("a change not written yet doesn't override another core's newer record of that chat", (t) => {
  const file = tempFile();
  let now = 5000;
  const one = new ChatRecords(file, { now: () => now });
  one.put(rec("ses_1", 1000));
  one.put(rec("ses_2", 1000));
  const nodeFs = require("node:fs") as typeof fs;
  const rename = t.mock.method(nodeFs, "renameSync", (() => { throw Object.assign(new Error("disk says no"), { code: "EROFS" }); }) as never);
  one.put(rec("ses_1", 2000, { title: "stale" }));
  one.remove("", GEMINI, "ses_2");
  rename.mock.restore();
  const two = new ChatRecords(file);
  two.put(rec("ses_1", 3000, { title: "newer" }));
  two.put(rec("ses_2", 6000, { title: "back at work" }));
  now += 2000;
  assert.deepEqual(one.all().map((r) => [r.sessionId, r.title]), [["ses_2", "back at work"], ["ses_1", "newer"]]);
  one.put(rec("ses_3", 7000));
  assert.deepEqual((onDisk(file) as ChatRecord[]).map((r) => [r.sessionId, r.title]), [["ses_3", "Chat ses_3"], ["ses_2", "back at work"], ["ses_1", "newer"]]);
});

// (the file unwritable for good: what waits for it keeps to what a write would keep)
test("changes waiting for a file that can't be written keep to what the file would keep", (t) => {
  const file = tempFile();
  const records = new ChatRecords(file);
  const nodeFs = require("node:fs") as typeof fs;
  t.mock.method(nodeFs, "renameSync", (() => { throw Object.assign(new Error("disk says no"), { code: "EROFS" }); }) as never);
  for (let i = 0; i < RECORDS_PER_AGENT + 50; i++) records.put(rec(`ses_${i}`, 1000 + i));
  assert.equal((records as unknown as { pending: Map<string, unknown> }).pending.size, RECORDS_PER_AGENT);
  assert.equal(records.all().length, RECORDS_PER_AGENT);
});

test("a file whose close fails is still read: nothing here throws", (t) => {
  const file = tempFile();
  write(file, JSON.stringify([rec("ses_1", 1000)]));
  const nodeFs = require("node:fs") as typeof fs;
  const close = t.mock.method(nodeFs, "closeSync", (() => { throw Object.assign(new Error("bad descriptor"), { code: "EBADF" }); }) as never);
  let records!: ChatRecords;
  assert.doesNotThrow(() => (records = new ChatRecords(file)));
  close.mock.restore();
  assert.deepEqual(records.all().map((r) => r.sessionId), ["ses_1"]);
});

test("a remove of a chat that isn't there writes nothing", (t) => {
  const file = tempFile();
  const records = new ChatRecords(file);
  records.remove("", GEMINI, "ses_1");
  assert.equal(fs.existsSync(file), false, "no file made");
  records.put(rec("ses_1", 1000));
  const ino = fs.statSync(file).ino;
  const nodeFs = require("node:fs") as typeof fs;
  const rename = t.mock.method(nodeFs, "renameSync");
  records.remove("lab", GEMINI, "ses_1");
  records.remove("", OPENCODE, "ses_1");
  records.remove("", GEMINI, "ses_2");
  assert.equal(rename.mock.callCount(), 0);
  assert.equal(fs.statSync(file).ino, ino);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [RECORDS_FILE]);
});

test("lookups see another core's writes, looking at the file at most once in 2 s", (t) => {
  const file = tempFile();
  let now = 1_000_000;
  const one = new ChatRecords(file, { now: () => now });
  const two = new ChatRecords(file, { now: () => now });
  one.put(rec("ses_1", 1000));
  const nodeFs = require("node:fs") as typeof fs;
  const stat = t.mock.method(nodeFs, "statSync");
  const open = t.mock.method(nodeFs, "openSync");
  for (let i = 0; i < 100; i++) assert.equal(two.bySessionId("", GEMINI, "ses_1"), undefined);
  now += 1999;
  assert.deepEqual(two.all(), []);
  assert.equal(stat.mock.callCount(), 0, "not looked at within 2 s");
  now += 1;
  assert.deepEqual(two.bySessionId("", GEMINI, "ses_1"), rec("ses_1", 1000));
  assert.deepEqual(two.byChatId("", GEMINI, "ses_1"), rec("ses_1", 1000));
  assert.equal(stat.mock.callCount(), 1, "one look");
  assert.equal(open.mock.callCount(), 1, "and one read");
  now += 2000;
  two.all();
  assert.equal(stat.mock.callCount(), 2);
  assert.equal(open.mock.callCount(), 1, "unchanged: not read again");
  one.remove("", GEMINI, "ses_1");
  now += 2000;
  assert.deepEqual(two.all(), [], "a removal seen too");
});

// (another core writes the file while this one's temp file is flushed: `times` of this one's writes, at most)
function othersWriteDuring(t: TestContext, other: ChatRecords, times: number) {
  const nodeFs = require("node:fs") as typeof fs;
  const fsync = nodeFs.fsyncSync;
  let left = times;
  let inOther = false;
  t.mock.method(nodeFs, "fsyncSync", ((fd: number) => {
    fsync(fd);
    if (left === 0 || inOther) return;
    inOther = true;
    other.put(rec(`other_${times - left--}`, 500));
    inOther = false;
  }) as never);
  return () => times - left;
}

test("a write that meets another core's write before its rename makes its change again on that", (t) => {
  const file = tempFile();
  const one = new ChatRecords(file);
  const two = new ChatRecords(file);
  othersWriteDuring(t, two, 1);
  one.put(rec("ses_1", 1000));
  t.mock.restoreAll();
  assert.deepEqual(new ChatRecords(file).all().map((r) => r.sessionId), ["ses_1", "other_0"]);
  assert.deepEqual(one.all().map((r) => r.sessionId), ["ses_1", "other_0"]);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [RECORDS_FILE], "no temp file is left");
});

test("a write that keeps meeting another core's writes gives up, logging once, and keeps its change for the next", (t) => {
  const file = tempFile();
  const lines: string[] = [];
  const one = new ChatRecords(file, { log: (m) => lines.push(m) });
  const two = new ChatRecords(file);
  const written = othersWriteDuring(t, two, 100);
  one.put(rec("ses_1", 1000));
  t.mock.restoreAll();
  assert.ok(written() > 1 && written() < 100, `${written()} tries`);
  assert.equal(new ChatRecords(file).bySessionId("", GEMINI, "ses_1"), undefined, "not written");
  assert.ok(one.bySessionId("", GEMINI, "ses_1"), "kept here");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /kept changing/);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [RECORDS_FILE], "no temp file is left");
  one.put(rec("ses_2", 2000));
  const kept = new ChatRecords(file).all().map((r) => r.sessionId);
  assert.deepEqual(kept.slice(0, 2), ["ses_2", "ses_1"]);
  assert.equal(kept.length, 2 + written(), "and the other core's records");
});

test("a step's key is no other line's, whatever id its agent gives it", () => {
  assert.equal(toolKey("call-1"), "tool/call-1");
  // (its first file's line, what it printed, your answer to it: "<its key>/made/0", "<its key>/out", "<its key>/answer")
  for (const mark of ["/made/0", "/picture/0", "/out", "/answer"]) assert.notEqual(toolKey(`t1${mark}`), toolKey("t1") + mark);
  assert.notEqual(toolKey("t1/x"), toolKey("t1%2Fx"));
});
