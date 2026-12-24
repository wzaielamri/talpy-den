// The other agents' chats deleted (core/src/agents/acp/deleteChats.ts): which of the old ones go, what one you picked
// takes, and that only what's gone from its store counts. The agents' host is a real one with the fake agent
// (test/support/fakeAcpAgent.ts); cleanup.py is a stand-in that knows a few chats: its own tests are Python's.

import * as assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AcpAgentId } from "../src/agents";
import { ChatDeleter } from "../src/agents/acp/deleteChats";
import { AcpHost } from "../src/agents/acp/host";
import { chatIdOf } from "../src/agents/acp/ids";
import { HERE } from "../src/agents/acp/machine";
import type { FakeScenario } from "./support/fakeAcpAgent";
import { repoPath } from "./support/repo";

const FAKE = join(__dirname, "fake-acp-agent.js");
const root = mkdtempSync(join(tmpdir(), "talpy-den-delete-chats-"));
const hosts: AcpHost[] = [];
after(() => {
  for (const h of hosts) h.dispose();
  rmSync(root, { recursive: true, force: true });
});
const until = async (what: () => boolean): Promise<void> => {
  for (const end = Date.now() + 10000; !what(); await new Promise((done) => setTimeout(done, 10))) if (Date.now() > end) assert.fail("not within 10 s");
};
const valueOf = (args: string[], name: string): string => (args.includes(name) ? args[args.indexOf(name) + 1] : "");

const QWEN: AcpAgentId = "acp:qwen-code";
interface Old { agent: string; ids: string[]; cant?: string; unread?: string }

let made = 0;
// A machine with old chats; why: those cleanup.py wouldn't have deleted; keeps: the ids
// the agent says it deleted, and didn't; stops: why cleanup.py stops at its second call of a kind (not at a last look,
// which has no --days). keep: writes one of the files that say what's kept
function world(old: Old[], o: { why?: Record<string, string>; scenario?: Partial<FakeScenario>; added?: AcpAgentId[]; keeps?: string[]; stops?: string } = {}) {
  const dir = join(root, String(++made)), state = join(dir, "state");
  mkdirSync(state, { recursive: true });
  const keep = (name: string) => writeFileSync(join(state, name), "{}");
  keep("stars.json");
  const stamp = () => Object.fromEntries(["stars.json", "keep.json"].map((n) => [n, String(statSync(join(state, n), { bigint: true, throwIfNoEntry: false })?.mtimeNs ?? "")]));
  const host = new AcpHost({ env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson: async () => null, stateDir: state, log: () => undefined });
  hosts.push(host);
  const record = join(dir, "record.jsonl"), scenario = join(dir, "scenario.json");
  writeFileSync(scenario, JSON.stringify({ record, delete: "", close: true, turns: [[{ say: "Hi" }, { untilFile: join(dir, "go") }]], ...o.scenario }));
  const launch = { kind: "custom" as const, argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: scenario }, needsYes: false, shown: "fake" };
  // (what the agent was asked to delete, in order, with what the request says of its folder)
  const asked = (): { id: string; cwd?: string }[] => (existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [])
    .filter((l) => l.got?.method === "session/delete").map((l) => ({ id: l.got.params.sessionId, cwd: l.got.params._meta?.cwd }));
  const why: Record<string, string> = { ...o.why }, calls: string[][] = [], forgotten: string[] = [], open: string[] = [], filesGone = new Set<string>();
  const isGone = (id: string) => filesGone.has(id) || asked().some((a) => chatIdOf(a.id) === id && !(o.keeps ?? []).includes(a.id) && !o.scenario?.delete);
  const cleanup = async (args: string[]): Promise<Record<string, any> | null> => {
    calls.push(args);
    if (args[0] === "--others")
      return { ok: true, agents: old.map((a) => ({ agent: a.agent, name: a.agent === "qwen-code" ? "Qwen Code" : a.agent, chats: a.ids.length, bytes: 10 * a.ids.length, cant: a.cant, unread: a.unread, ids: a.ids.map((id) => [id, "/work"]) })) };
    if (o.stops && args.includes("--days") && calls.filter((c) => c[0] === args[0]).length > 1) return { ok: false, message: `OSError: ${o.stops}` };
    const opened = valueOf(args, "--open").split(",");
    const whyOf = (id: string) => (opened.includes(id) ? "open" : why[id]);
    if (args[0] === "--free") {
      const ids = valueOf(args, "--chats").split(","), there = ids.filter((id) => !isGone(id));
      return { ok: true, gone: ids.filter(isGone), free: there.filter((id) => !whyOf(id)), why: Object.fromEntries(there.filter(whyOf).map((id) => [id, whyOf(id)])),
               bytes: Object.fromEntries(there.map((id) => [id, 10])), stamp: stamp() };
    }
    const ids = args.includes("--chats") ? valueOf(args, "--chats").split(",") : old.find((a) => a.agent === args[1])!.ids.map(chatIdOf);
    const left = ids.filter((id) => !isGone(id)), going = left.filter((id) => !whyOf(id)).slice(0, 2);
    going.forEach((id) => filesGone.add(id));
    return { ok: true, chats: going.length, bytes: 10 * going.length, gone: going, why: Object.fromEntries(left.filter((id) => whyOf(id) && !opened.includes(id)).map((id) => [id, whyOf(id)])),
             more: left.some((id) => !whyOf(id) && !filesGone.has(id)) };
  };
  const deleter = new ChatDeleter({
    cleanup, state, agents: () => host, agentsIfMade: () => host, launch: async () => launch, added: () => o.added ?? [QWEN], open: () => [...open, ...host.openThere("")],
    chatOf: (_machine, _agent, chatId) => old.flatMap((a) => a.ids).filter((id) => chatIdOf(id) === chatId).map((sessionId) => ({ sessionId, cwd: "/work", title: "", lastAt: 0 }))[0] ?? null,
    forget: (_machine, store, ids) => void forgotten.push(...ids.map((id) => `${store} ${id}`)),
  });
  const start = async (text?: string) => {
    const r = await host.start({ machine: HERE, agent: QWEN, cwd: root, launch, ...(text ? { text } : {}) });
    assert.ok(r.ok, r.ok ? "" : r.message);
    if (text) await until(() => host.chat(r.key)?.state.state === "working");
    return host.chat(r.key)!;
  };
  return { host, deleter, calls, why, forgotten, open, asked, start, launch, keep };
}

test("old chats their agent deletes: asked one by one with their folder, counted and forgotten once their store has them no more", async () => {
  const w = world([{ agent: "qwen-code", ids: ["a", "b", "c", "d"] }], { why: { [chatIdOf("b")]: "starred" }, keeps: ["c"] });
  const run = await w.deleter.old("", 90, 7);
  assert.deepEqual(run, { ok: true, agents: [{ agent: "qwen-code", name: "Qwen Code", chats: 2, bytes: 20, stay: { starred: 1, refused: 1 } }] });
  assert.deepEqual(w.asked(), ["a", "c", "d"].map((id) => ({ id, cwd: "/work" })), "a starred one isn't asked for");
  assert.deepEqual(w.forgotten, [`qwen-code ${chatIdOf("a")}`, `qwen-code ${chatIdOf("d")}`]);
  assert.deepEqual([...new Set(w.calls.map((c) => valueOf(c, "--choice")))], ["7"], "each goes by the choice the run began with");
  assert.ok(!w.calls.some((c) => c.includes("--daily")));
  // (the daily run says so with each, and tells whose longer choice it went by)
  const daily = world([{ agent: "qwen-code", ids: ["a"] }, { agent: "gemini", ids: ["g"] }]), cleanup = daily.deleter["p"].cleanup;
  daily.deleter["p"].cleanup = async (args: string[], ms: number) => ({ ...(await cleanup(args, ms)), ...(args[0] === "--others" ? { longer: { days: 365, by: "there" } } : {}) });
  assert.deepEqual((await daily.deleter.old("", 90, 7, true)).longer, { days: 365, by: "there" });
  assert.deepEqual([daily.calls.length, daily.calls.every((c) => c.includes("--daily"))], [4, true]);
});

test("a chat open in Talpy Den stays, one opened since the last look too", async () => {
  const w = world([{ agent: "qwen-code", ids: ["a", "b"] }], { scenario: { sessionId: "a" } });
  await w.start(); // (a)
  const ask = w.deleter["p"].cleanup;
  w.deleter["p"].cleanup = async (args: string[], ms: number) => {
    const r = await ask(args, ms);
    if (args[0] === "--free") w.open.push(chatIdOf("b")); // (opened as the look's answer comes)
    return r;
  };
  const run = await w.deleter.old("", 90, 7);
  assert.deepEqual([run.agents[0].chats, run.agents[0].stay, w.asked()], [0, { open: 2 }, []]);
});

test("a look too old as the agent is ready is made again before it's asked", async () => {
  const w = world([{ agent: "qwen-code", ids: ["a"] }], { scenario: { initDelayMs: 2300 } });
  const run = await w.deleter.old("", 90, 7);
  assert.equal(run.agents[0].chats, 1);
  assert.deepEqual(w.calls.map((c) => c[0]), ["--others", "--free", "--free", "--free"], "looked at, again once it ran, and whether it's gone");
});

test("what's kept changed since the look: it's looked at again before the next chat is asked for", async () => {
  const w = world([{ agent: "qwen-code", ids: ["a", "b", "c"] }]), host = w.deleter["p"].agents()!;
  const real = host.deleteSession.bind(host);
  host.deleteSession = async (...args: Parameters<AcpHost["deleteSession"]>) => {
    const r = await real(...args);
    if (w.asked().length === 1) { // (one starred, and the first file of its kind, as the first is deleted)
      w.why[chatIdOf("b")] = "kept";
      w.keep("keep.json");
    }
    return r;
  };
  const run = await w.deleter.old("", 90, 7);
  assert.deepEqual([w.asked().map((a) => a.id), run.agents[0].chats, run.agents[0].stay], [["a", "c"], 2, { kept: 1 }]);
  // (one you delete yourself too; a look that doesn't say what it went by isn't one)
  const one = world([{ agent: "qwen-code", ids: ["a"] }]), cleanup = one.deleter["p"].cleanup;
  one.deleter["p"].cleanup = async (args: string[], ms: number) => ({ ...(await cleanup(args, ms)), stamp: undefined });
  assert.deepEqual([await one.deleter.one({ machine: "", agent: QWEN, chatId: chatIdOf("a") }), one.asked()], [{ ok: false, message: "Qwen Code didn't answer in time." }, []]);
});

test("a run that's stopped says what its agent deleted till then, and that's forgotten", async () => {
  const ids = Array.from({ length: 30 }, (_, i) => `s${i}`);
  const w = world([{ agent: "qwen-code", ids }], { stops: "The Old chats setting was changed", keeps: ["s1"] });
  const run = await w.deleter.old("", 90, 7);
  assert.deepEqual([run.ok, run.message, run.agents], [false, "The Old chats setting was changed", [{ agent: "qwen-code", name: "Qwen Code", chats: 24, bytes: 240, stay: { refused: 1 } }]]);
  assert.deepEqual([w.asked().length, w.forgotten.length], [25, 24]);
  // (one that's asked for and never answered: its store says whether it went)
  const late = world([{ agent: "qwen-code", ids: ["a", "b", "c"] }]), ask = late.host.deleteSession.bind(late.host);
  late.host.deleteSession = async (...a: Parameters<typeof ask>) => {
    await ask(...a);
    if (a[3] === "b") throw new Error("Qwen Code didn't answer.");
    return { ok: true };
  };
  assert.deepEqual((await late.deleter.old("", 90, 7)).agents, [{ agent: "qwen-code", name: "Qwen Code", chats: 2, bytes: 20, problem: "Qwen Code didn't answer." }]);
  assert.deepEqual([late.asked().length, late.forgotten.length], [2, 2]);
});

test("a look counts from when it was asked for, for longer on a host; one a clock set back makes is no look", async () => {
  const real = Date.now;
  // (its answer comes so late, the agent is asked so long after that)
  for (const [machine, late, then, goes] of [["", 1500, 0, true], ["", 2300, 0, false], ["", 1200, 1200, false], ["lab", 2300, 1200, true], ["lab", 10300, 0, false],
    ["lab", 500, 2300, false], ["", -5000, 0, false], ["lab", 500, -300, false]] as const) {
    const w = world([{ agent: "qwen-code", ids: ["a"] }]), cleanup = w.deleter["p"].cleanup, deleted: string[] = [];
    let later = 0;
    w.host.deleteSession = async (_m, _a, _l, id, _cwd, may) => ((later += then), may!() ? (deleted.push(id), { ok: true }) : { ok: false, why: "open" });
    w.deleter["p"].cleanup = async (args: string[], ms: number) => {
      const r = await cleanup(args, ms);
      if (args[0] === "--free" && args.includes("--days")) later += late; // (the machine has looked, and its answer is on its way)
      return r;
    };
    Date.now = () => real() + later;
    try {
      const run = (await w.deleter.old(machine, 90, 7)).agents[0];
      assert.deepEqual([deleted, run.problem], goes ? [["a"], undefined] : [[], "Qwen Code was in use, or didn't answer in time"], `${machine} ${late} ${then}`);
    } finally {
      Date.now = real;
    }
  }
});

test("a chat's own files are as they were when it was looked at, or it's looked at again", async () => {
  const w = world([{ agent: "qwen-code", ids: ["a", "b"] }]), cleanup = w.deleter["p"].cleanup;
  const file = (id: string) => join(w.deleter["p"].state, `${id}.jsonl`);
  for (const id of ["a", "b"]) writeFileSync(file(id), "{}");
  w.deleter["p"].cleanup = async (args: string[], ms: number) => {
    const r = await cleanup(args, ms);
    if (args[0] !== "--free") return r;
    const files = Object.fromEntries(["a", "b"].map((id) => [chatIdOf(id), { [file(id)]: String(statSync(file(id), { bigint: true }).mtimeNs) }]));
    if (!w.why[chatIdOf("b")]) { // (used once it was looked at)
      await new Promise((done) => setTimeout(done, 10));
      writeFileSync(file("b"), "{}\n{}");
      w.why[chatIdOf("b")] = "used";
    }
    return { ...r, files };
  };
  const run = await w.deleter.old("", 90, 7);
  assert.deepEqual([w.asked().map((a) => a.id), run.agents[0]], [["a"], { agent: "qwen-code", name: "Qwen Code", chats: 1, bytes: 10, stay: { used: 1 } }]);
});

// What says a chat may go is cleanup.py's Guard: it deletes the files' itself, and is asked right before an agent is
// (askedOf). Another way to delete a chat goes through these, not into this list
test("an agent is asked to delete a chat in one place", () => {
  const found: string[] = [];
  const look = (dir: string) => readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    if (e.isDirectory()) return look(join(dir, e.name));
    if (e.name.endsWith(".ts"))
      for (const m of readFileSync(join(dir, e.name), "utf8").matchAll(/\bdeleteSession\(|\bsession\.delete\b|"session\/delete"|"--delete(?:-chats)?"/g)) found.push(`${e.name} ${m[0]}`);
  });
  for (const part of ["core", "app", "vscode"]) look(repoPath(part, "src"));
  assert.deepEqual(found.sort(), ['deleteChats.ts "--delete-chats"', 'deleteChats.ts "--delete-chats"', "deleteChats.ts deleteSession(",
    "host.ts deleteSession(", "host.ts session.delete", 'oldChats.ts "--delete"']);
});

test("an agent that wasn't added isn't started; one that doesn't offer it, or whose chats can't be read, says so", async () => {
  const none = world([{ agent: "qwen-code", ids: ["a"], cant: "ask" }], { added: [] });
  assert.deepEqual([await none.deleter.old("", 90, 7), none.host.agentsThere(HERE)], [{ ok: true, agents: [] }, []]);
  const w = world([{ agent: "qwen-code", ids: ["a"] }, { agent: "goose", ids: [], unread: "locked" }], { scenario: { delete: undefined } });
  assert.deepEqual((await w.deleter.old("", 90, 7)).agents.map((a) => [a.chats, a.problem]), [
    [0, "This version of Qwen Code can't delete chats for another program."], [0, "The chats can't be read (locked)"]]);
});

test("files' chats go in parts; what's kept can't be read any more: the whole run stops, with what it did", async () => {
  const files = ["a", "b", "c", "d", "e"];
  const w = world([{ agent: "gemini", ids: files }], { why: { [chatIdOf("c")]: "used" } });
  assert.deepEqual((await w.deleter.old("", 30, 7)).agents, [{ agent: "gemini", name: "gemini", chats: 4, bytes: 40, stay: { used: 1 } }]);
  assert.equal(w.forgotten.length, 4);
  const stops = world([{ agent: "gemini", ids: files }, { agent: "qwen-code", ids: ["q"] }], { stops: "stars.json can't be read" });
  assert.deepEqual(await stops.deleter.old("", 30, 7), { ok: false, message: "stars.json can't be read", agents: [{ agent: "gemini", name: "gemini", chats: 2, bytes: 20 }] });
  assert.deepEqual(stops.asked(), []);
  assert.ok([...w.calls, ...stops.calls].every((c) => valueOf(c, "--choice") === "7"));
});

test("one chat: asked first, one at work stopped and closed, then gone from its agent and the lists", async () => {
  const w = world([]);
  const mine = await w.start("Work");
  const chat = { machine: "", agent: QWEN, chatId: mine.chatId };
  assert.deepEqual(await w.deleter.describe(chat), { ok: true, message: "", question: "This chat is at work. Stop it and delete it for good? It goes from Qwen Code too, and can't be restored." });
  assert.deepEqual([w.asked(), !!w.host.chat(mine.key)], [[], true], "only asked");
  assert.deepEqual(await w.deleter.one(chat), { ok: true, message: "Chat deleted" });
  assert.deepEqual([w.asked().map((a) => a.id), w.host.chat(mine.key), w.forgotten], [[mine.state.sessionId], undefined, [`qwen-code ${mine.chatId}`]]);
});

test("one that isn't found: the question's look forgets nothing, and it's said to leave the lists, not to be deleted", async () => {
  const w = world([{ agent: "gemini", ids: ["g"] }, { agent: "qwen-code", ids: ["a"] }]);
  const cleanup = w.deleter["p"].cleanup;
  w.deleter["p"].cleanup = async (args: string[], ms: number) => (await cleanup(args, ms), { ok: true, chats: 0, gone: [valueOf(args, "--chats")], free: [], why: {} });
  for (const [agent, id, name] of [[QWEN, "a", "Qwen Code"], ["acp:gemini", "g", "Gemini CLI"]] as const) {
    const chat = { machine: "", agent, chatId: chatIdOf(id) };
    assert.equal((await w.deleter.describe(chat)).question, `Talpy Den didn't find this chat among ${name}'s. Remove it from the lists here?`);
    assert.deepEqual([w.calls.at(-1)!.includes("--look"), w.forgotten.length], [true, 0]);
    assert.deepEqual(await w.deleter.one(chat), { ok: true, message: `Removed from the lists here: the chat wasn't found among ${name}'s` });
    assert.deepEqual([w.calls.at(-1)!.includes("--look"), w.forgotten.splice(0).length], [false, 1]);
  }
});

test("one chat that can't be deleted says why, and nothing is asked", async () => {
  const w = world([{ agent: "qwen-code", ids: ["a"] }], { why: { [chatIdOf("a")]: "running" } });
  const chat = { machine: "", agent: QWEN, chatId: chatIdOf("a") };
  const why = "Qwen Code is running and may have this chat open. Quit it first.";
  assert.deepEqual([await w.deleter.describe(chat), await w.deleter.one(chat)], [{ ok: false, question: "", message: why }, { ok: false, message: why }]);
  const copilot = { ...chat, agent: "acp:github-copilot-cli" as const };
  const never = "Talpy Den can't delete GitHub Copilot's chats. To delete one, enter /session delete in Copilot.";
  assert.deepEqual([(await w.deleter.describe(copilot)).message, (await w.deleter.one(copilot)).message, w.asked()], [never, never, []]);
  delete w.why[chatIdOf("a")];
  const kept = world([{ agent: "qwen-code", ids: ["a"] }], { scenario: { delete: "in use" } });
  assert.deepEqual([await kept.deleter.one(chat), kept.forgotten], [{ ok: false, message: "Qwen Code didn't delete this chat." }, []]);
});

test("a model server's chat is OpenCode's: deleted there, by the agent it was made with", async () => {
  const w = world([{ agent: "opencode", ids: ["a"] }]);
  assert.equal((await w.deleter.one({ machine: "", agent: "acp:server-0123abcd", chatId: chatIdOf("a") })).ok, true);
  assert.deepEqual([w.calls[0].slice(0, 2), w.asked().length], [["--free", "opencode"], 1]);
});
