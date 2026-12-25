// The coding agents' chats as the dashboard lists them (agents/acp/status.ts): a row per open chat in the shape of
// Claude Code's (Session), its state, words and ask as the rows, notifications and pets read them; a group per agent
// on each machine (Group), with its registry name, its recent chats and what it can do.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ACP_CAPABILITIES, type AcpAgentId } from "../src/agents";
import { applyUpdate, newChatState, turnEnded, turnStarted, type AcpChatState } from "../src/agents/acp/chat";
import { noticeChoices } from "../src/agents/acp/askNotice";
import { AcpHost, type AcpAsk, type AcpChatView, type AgentOffers } from "../src/agents/acp/host";
import { chatIdOf, chatKeyOf, toolKey } from "../src/agents/acp/ids";
import { reviewOf } from "../src/agents/acp/items";
import { HERE, machineOf, type Machine } from "../src/agents/acp/machine";
import type { ChatRecord } from "../src/agents/acp/records";
import type { Launch } from "../src/agents/acp/registry";
import { acpGroups, agentMarksOn, keptName, LISTED_MAX, listedChats, permissionOf, sessionOf } from "../src/agents/acp/status";
import { chatIdKey, hasPeek, notRunningTip, openRows, peekLine } from "../src/shared/model";
import { askChoices, askChoiceTip, noteLabel } from "../src/shared/pane";
import { groupOfLine } from "../src/shared/projects";
import type { OpenChat, Session } from "../src/shared/types";
import { askHead, askText, TransitionTracker } from "../src/transitions";
import type { FakeScenario } from "./support/fakeAcpAgent";

const NOW = 1_800_000_000_000;
const GEMINI: AcpAgentId = "acp:gemini";
const CODEX: AcpAgentId = "acp:codex-acp";
// (the fake agent, test/support/fakeAcpAgent.ts, and a temp folder for its scenarios and the hosts' state)
const FAKE = join(__dirname, "fake-acp-agent.js");
const root = mkdtempSync(join(os.tmpdir(), "talpy-den-acp-status-"));
after(() => rmSync(root, { recursive: true, force: true }));

const offers = (image: boolean): AgentOffers =>
  ({ load: true, resume: false, list: true, close: false, delete: false, title: false, image, authStatus: false, logout: false, authMethods: [], agentInfo: null });

function chatOf(o: { agent?: AcpAgentId; machine?: Machine; sessionId?: string; cwd?: string; state?: AcpChatState["state"]; asks?: AcpAsk[];
                     image?: boolean; at?: number; build?: (s: AcpChatState) => void } = {}): AcpChatView {
  const agent = o.agent ?? GEMINI;
  const machine = o.machine ?? HERE;
  const sessionId = o.sessionId ?? "s-1";
  const state = newChatState(sessionId, o.cwd ?? `${os.homedir()}/src/parser`, o.at ?? NOW - 60_000);
  o.build?.(state);
  if (o.state) state.state = o.state;
  return { key: chatKeyOf(machine, agent, sessionId), machine, agent, chatId: chatIdOf(sessionId), state, asks: o.asks ?? [], queued: [], handedBack: 0,
           process: "running", offers: o.image === undefined ? null : offers(o.image) };
}

const askOf = (o: Partial<AcpAsk> = {}): AcpAsk => ({
  id: "ask-1", chatKey: "", toolCallId: "call-1", title: "Run npm test", kind: "execute",
  options: [
    { id: "always", label: "Always Allow", kind: "allow_always" },
    { id: "once", label: "Allow", kind: "allow_once" },
    { id: "no", label: "Reject", kind: "reject_once" },
  ],
  diff: [], command: "npm test", at: NOW - 5000, ...o,
});

test("a chat's row: its state as Claude's rows have theirs, an ask's kind in waitingFor", () => {
  const states: [AcpChatState["state"], AcpAsk[], string, string, string][] = [
    ["starting", [], "idle", "", ""],
    ["working", [], "working", "", ""],
    ["waiting", [askOf()], "waiting", "permission", "permission prompt"],
    ["waiting", [askOf({ options: [], questions: [{ question: "Which branch?", header: "Branch", multiSelect: false, options: [], other: true, preset: "main", required: true }] })],
     "waiting", "question", "question"],
    ["idle", [], "idle", "", ""],
  ];
  for (const [state, asks, shown, reason, waitingFor] of states) {
    const s = sessionOf(chatOf({ state, asks }), NOW);
    assert.deepEqual([s.state, s.reason, s.waitingFor], [shown, reason, waitingFor], state);
    assert.equal(!!s.permission, state === "waiting", state);
  }
  // (a chat that stopped: failed, why in its detail; never "finished")
  const stopped = sessionOf(chatOf({ build: (st) => (st.stoppedWhy = "Gemini CLI's process ended."), state: "stopped" }), NOW);
  assert.deepEqual([stopped.state, stopped.reason, stopped.detail], ["idle", "failed", "Gemini CLI's process ended."]);
});

test("a chat's row: its key, ids, agent, folder, words and numbers", () => {
  const c = chatOf({
    sessionId: "sess/1:2 x",
    build: (st) => {
      st.title = "Fix the parser";
      turnStarted(st, "fix it", NOW - 30_000);
      applyUpdate(st, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Looking at it.\nFound the bug\n\n" } }, NOW - 20_000);
      st.usage = { used: 33_000, size: 200_000, cost: { amount: 0.42, currency: "USD" } };
      st.config = [{ id: "model", name: "Model", category: "model", type: "select", value: "pro", options: [{ value: "pro", name: "Gemini 3 Pro" }] }];
    },
    state: "working",
  });
  const s = sessionOf(c, NOW);
  assert.equal(s.key, chatKeyOf(HERE, GEMINI, "sess/1:2 x"));
  assert.equal(s.chatId, chatIdOf("sess/1:2 x"));
  assert.equal(s.sessionId, s.chatId, "the route-safe id: the agent's own is in the key");
  assert.deepEqual([s.profileDir, s.agent, s.agentName, s.profile, s.kind, s.entrypoint, s.pid], [GEMINI, GEMINI, "Gemini CLI", "Gemini CLI", "chat", "acp", null]);
  assert.equal(s.name, "Fix the parser");
  assert.equal(s.cwdShort, "~/src/parser");
  assert.equal(s.detail, "Found the bug", "the reply's latest line");
  assert.deepEqual([s.since, s.startedAt], [NOW - 30_000, NOW - 60_000], "at work since your message");
  assert.deepEqual([s.context, s.model, s.costUsd], [17, "Gemini 3 Pro", 0.42]);
  assert.deepEqual([s.agents, s.shared, s.jobId, s.jobSessionId], [null, null, null, null]);
  // a step after the reply: its title; a cost in another currency: none
  applyUpdate(c.state, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read src/parse.ts", kind: "read", status: "in_progress" }, NOW - 10_000);
  c.state.usage = { used: 1, size: 0, cost: { amount: 3, currency: "EUR" } };
  const later = sessionOf(c, NOW);
  assert.deepEqual([later.detail, later.context, later.costUsd, later.cost], ["Read src/parse.ts", null, null, { amount: 3, currency: "EUR" }]);
  c.state.usage = { used: 1, size: 0, cost: { amount: 0, currency: "USD" } };
  assert.equal(sessionOf(c, NOW).cost, null, "nothing (a plan's, a model of your own): not said");
});

test("a chat's row has its last exchange, as Claude's: your message, the reply since it, and its newest step at work", () => {
  const c = chatOf({
    build: (st) => {
      turnStarted(st, "fix it", NOW - 60_000);
      applyUpdate(st, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "An older reply" } }, NOW - 50_000);
      turnStarted(st, "Add a test\nfor week 53", NOW - 40_000);
      applyUpdate(st, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "I'll read it first." } }, NOW - 30_000);
      applyUpdate(st, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read src/parse.ts", kind: "read", status: "completed" }, NOW - 20_000);
    },
    state: "working",
  });
  const working = sessionOf(c, NOW);
  assert.deepEqual([working.peek?.activity, working.peek?.prompt, working.peek?.reply], ["Read src/parse.ts", "Add a test for week 53", "I'll read it first."]);
  assert.deepEqual(peekLine(working), { kind: "activity", text: "▸ Read src/parse.ts" });
  applyUpdate(c.state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "### Done\n\n**All 41 tests** pass\u202e now." } }, NOW - 10_000);
  c.state.state = "idle";
  const idle = sessionOf(c, NOW);
  assert.deepEqual([idle.peek?.activity, idle.peek?.reply, idle.peek?.replyLine], ["", "Done\n\nAll 41 tests pass\\u202e now.", "Done"]);
  assert.deepEqual(peekLine(idle), { kind: "reply", text: "Gemini CLI: Done" });
  assert.ok(hasPeek(idle), "a click unfolds it");
  // a long one is cut, and a chat with nothing said has none
  applyUpdate(c.state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: " more".repeat(5000) } }, NOW - 5000);
  assert.equal(sessionOf(c, NOW).peek?.reply.length, 1500);
  assert.equal(sessionOf(chatOf({ state: "idle" }), NOW).peek, null);
});

test("a chat Talpy Chat has open that nothing runs says whose it is", () => {
  assert.match(notRunningTip({ agent: GEMINI, agentName: "Gemini CLI" }), /^Gemini CLI isn't running this chat\. .* your next message there continues it\. Closing/);
  assert.match(notRunningTip({}), /^Claude isn't running this chat\. .* continues it in the background\. Closing/);
});

test("a turn that failed says why on its row, before what was said last", () => {
  const c = chatOf({ build: (st) => {
    turnStarted(st, "fix it", NOW - 60_000);
    applyUpdate(st, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "On it." } }, NOW - 50_000);
    st.stoppedWhy = "Gemini CLI's process ended.";
  }, state: "stopped" });
  assert.deepEqual(peekLine(sessionOf(c, NOW)), { kind: "stopped", text: "Gemini CLI's process ended." });
});

test("a chat's row has the files its finished steps changed, as its Review tab lists them, found again only once one ends", () => {
  const cwd = `${os.homedir()}/src/parser`;
  const c = chatOf({ build: (st) => turnStarted(st, "fix it", NOW), state: "working" });
  const edit = (id: string, status: "in_progress" | "completed" | "failed", path: string, oldText: string | null, newText: string) =>
    applyUpdate(c.state, { sessionUpdate: "tool_call_update", toolCallId: id, status, content: [{ type: "diff", path, oldText, newText }] }, NOW);
  assert.equal(sessionOf(c, NOW).changes, null);
  edit("e1", "in_progress", `${cwd}/src/lex.ts`, "a\n", "b\n");
  assert.equal(sessionOf(c, NOW).changes, null, "not before its step ends");
  edit("e1", "completed", `${cwd}/src/lex.ts`, "a\n", "b\n");
  edit("e2", "completed", "/etc/hosts.d/a", null, "x\n");
  edit("e3", "failed", `${cwd}/README.md`, "a\n", "b\n");
  const made = sessionOf(c, NOW).changes;
  assert.deepEqual(made, { count: 2, files: ["/etc/hosts.d/a", "src/lex.ts"] });
  assert.equal(made!.count, reviewOf(c.state).length);
  applyUpdate(c.state, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } }, NOW);
  assert.equal(sessionOf(c, NOW).changes, made, "the same, not looked for again");
  // (a file back as it was isn't one)
  edit("e4", "completed", `${cwd}/src/lex.ts`, "b\n", "a\n");
  assert.deepEqual(sessionOf(c, NOW).changes, { count: 1, files: ["/etc/hosts.d/a"] });
  assert.equal(reviewOf(c.state).length, 1);
});

test("an agent's words in a row: one line, its unseen characters left out, at most 120 characters", () => {
  const c = chatOf({
    build: (st) => {
      st.title = "Fix\u202e the\nparser\x1b[31m " + "x".repeat(300);
      applyUpdate(st, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Run\u200b\tthis\r\nnow", kind: "execute", status: "pending" }, NOW);
    },
    state: "idle",
  });
  const s = sessionOf(c, NOW);
  assert.ok(s.name.startsWith("Fix the parser[31m xxx"), s.name);
  assert.equal(s.name.length, 120);
  assert.ok(s.name.endsWith("…"));
  assert.equal(s.detail, "Run this now");
  // no title: your first message's line, else the folder's name
  const untitled = sessionOf(chatOf({ build: (st) => turnStarted(st, "\n  add a test\nfor it", NOW), state: "idle" }), NOW);
  assert.equal(untitled.name, "add a test");
  assert.equal(sessionOf(chatOf({ state: "idle" }), NOW).name, "parser");
});

test("an ask as a row's permission: the agent's choices, answered through the host", () => {
  const p = permissionOf(askOf({ command: "rm -rf build\necho \x1b[2Jdone\u202e", diff: ["--- a", "+++ b"], title: "Clean\nup\u202e" }));
  assert.deepEqual(p, {
    tool: "execute",
    line: "Clean up",
    key: "ask-1",
    command: "rm -rf build\necho \\x1b[2Jdone\\u202e",
    file: "",
    diff: ["--- a", "+++ b"],
    always: "",
    request: "ask-1",
    toolUse: toolKey("call-1"),
    answer: "acp",
    options: [
      { id: "always", label: "Always Allow", kind: "allow_always" },
      { id: "once", label: "Allow Once", kind: "allow_once" },
      { id: "no", label: "Deny", kind: "reject_once" },
    ],
  });
  // what it's asked with, its unseen characters written out; its notification: all of it, or its start and no Always
  // Allow (askHead), a command's and its arguments' lines together
  const mcp = permissionOf(askOf({ command: "", title: "slack: send_message", args: ["channel: #other", "text: a\nb\u202e"] }));
  assert.deepEqual([mcp.command, mcp.args, askHead(mcp)], ["", ["channel: #other", "text: a\nb\\u202e"], { text: "channel: #other · text: a b\\u202e", cut: false }]);
  assert.equal(askText({ permission: mcp } as Session), "slack: send_message · channel: #other · text: a b\\u202e");
  assert.deepEqual(askHead(permissionOf(askOf({ command: "create", args: ["path: /x"] }))), { text: "create\npath: /x", cut: false });
  assert.deepEqual(askHead(permissionOf(askOf({ command: "create", args: ["a: 1", "b: 2", "c: 3"] }))), { text: "create\na: 1\nb: 2 … 1 more line: Open to read it all", cut: true });
  // one wording for every agent where its words say no more than Claude's; one that says more, or two that would say the
  // same, as the agent names them
  const said = (...options: [string, AcpAsk["options"][number]["kind"]][]) => permissionOf(askOf({ options: options.map(([label, kind], i) => ({ id: `o${i}`, label, kind })) })).options!.map((o) => o.label);
  assert.deepEqual(said(["Yes", "allow_once"], ["Allow always", "allow_always"], ["No", "reject_once"], ["Never", "reject_always"]), ["Allow Once", "Always Allow", "Deny", "Always Deny"]);
  assert.deepEqual(said(["Allow for this session", "allow_always"], ["No, and tell it what to do", "reject_once"]), ["Allow for this session", "No, and tell it what to do"]);
  assert.deepEqual(said(["Allow", "allow_once"], ["Yes", "allow_once"], ["Reject", "reject_once"]), ["Allow", "Yes", "Deny"]);
  // one a button can't show whole: all of it beside, for its tooltip and Talpy Chat (what it lets through stands at its
  // end); a notification has no such always choice, whose button is all it could show
  const [npm, once] = ["Yes, and don't ask again for commands that start with `git\u202e`", "Yes, but only for this one command, this time"];
  const long = permissionOf(askOf({ options: [{ id: "a", label: npm, kind: "allow_always" }, { id: "o", label: once, kind: "allow_once" }, { id: "n", label: "No", kind: "reject_once" }] }));
  assert.deepEqual(long.options, [
    { id: "a", label: "Yes, and don't ask again for commands t…", kind: "allow_always", whole: npm.replace("\u202e", "\\u202e") },
    { id: "o", label: "Yes, but only for this one command, thi…", kind: "allow_once", whole: once },
    { id: "n", label: "Deny", kind: "reject_once" },
  ]);
  assert.deepEqual(askChoices(long).map(askChoiceTip), [`${npm.replace("\u202e", "\\u202e")}: from now on, without asking`, once, "Deny, with a note"]);
  assert.deepEqual(noticeChoices(long).map((o) => o.id), ["n"]);
  // (a plan or a command it can't show whole, as Claude's: its No alone)
  const three: AcpAsk["options"] = [{ id: "a", label: "Yes, and don't ask", kind: "allow_always" }, { id: "o", label: "Yes", kind: "allow_once" }, { id: "n", label: "No", kind: "reject_once" }];
  const kept = (more: Partial<AcpAsk>) => noticeChoices(permissionOf(askOf({ options: three, ...more }))).map((o) => o.id);
  assert.deepEqual([kept({ command: "", plan: "# Fix a typo\nRun [it](https://example.org/x.sh)" }), kept({ command: "", plan: "# Fix a typo" }), kept({ command: "a\nb\nc\nd" })],
                   [["n"], ["a", "o", "n"], ["n"]]);
  assert.deepEqual([noteLabel("Deny"), noteLabel(long.options![0].label)], ["Deny…", "Yes, and don't ask again for commands t…"], "a No's button: one …");
  // no kind, no step, an empty or odd label: its kind's words
  const bare = permissionOf(askOf({ kind: null, toolCallId: null, options: [{ id: "y", label: " \u200b", kind: "allow_once" }, { id: "n", label: "No\nway", kind: "reject_always" }] }));
  assert.deepEqual([bare.tool, bare.toolUse, bare.options], ["tool", null, [{ id: "y", label: "Allow Once", kind: "allow_once" }, { id: "n", label: "No way", kind: "reject_always" }]]);
  // the kinds' own names (goose's), and one that says more
  const named = ["allow_always", "allow_once", "reject_once", "always_deny", "allow_for_session"].map((label, i) =>
    ({ id: label, label, kind: (["allow_always", "allow_once", "reject_once", "reject_always", "allow_always"] as const)[i] }));
  assert.deepEqual(permissionOf(askOf({ options: named })).options!.map((o) => o.label), ["Always Allow", "Allow Once", "Deny", "Always Deny", "allow_for_session"]);
  // a form's questions as they are (your answers go back keyed by their words); a link's host shown on its own (the
  // whole address can lead with a familiar name), as the URL parser writes it
  const questions = [{ question: "Which branch?", header: "Branch", multiSelect: false, options: [{ label: "main", description: "" }], other: false, preset: "main", required: true }];
  const form = permissionOf(askOf({ options: [], questions, kind: null, command: "" }));
  assert.deepEqual(form.questions, questions);
  assert.notEqual(form.questions![0], questions[0], "a copy");
  const link = permissionOf(askOf({ options: [{ id: "open", label: "Open", kind: "allow_once" }], url: "https://example.com/login", kind: null, command: "" }));
  assert.deepEqual([link.args, link.options], [["Opens example.com"], [{ id: "open", label: "Open Link", kind: "allow_once" }]]);
  assert.deepEqual(permissionOf(askOf({ options: [], url: "https://bücher.example:8443/x?token=sk-1", kind: null, command: "" })).args, ["Opens xn--bcher-kva.example:8443"]);
});

test("one group per agent on the machine: its registry name, the featured agents' order, its chats and what it can do", () => {
  const lab = machineOf("lab");
  const chats = [
    chatOf({ agent: CODEX, sessionId: "c1", state: "idle" }),
    chatOf({ agent: GEMINI, sessionId: "g1", state: "idle", at: NOW - 10_000 }),
    chatOf({ agent: GEMINI, sessionId: "g2", state: "waiting", asks: [askOf()], image: true }),
    chatOf({ agent: GEMINI, sessionId: "g3", state: "working", at: NOW - 50_000 }),
    chatOf({ agent: GEMINI, sessionId: "closed", state: "closed" }),
    chatOf({ agent: GEMINI, sessionId: "l1", machine: lab, state: "idle" }),
  ];
  const groups = acpGroups(chats, [], new Map(), "", NOW);
  assert.deepEqual(groups.map((g) => [g.id, g.name, g.title, g.agent, g.agentName]),
                   [["acp:codex-acp@", "Codex", "Codex", CODEX, "Codex"], ["acp:gemini@", "Gemini CLI", "Gemini CLI", GEMINI, "Gemini CLI"]]);
  const [codex, gemini] = groups;
  assert.deepEqual(gemini.sessions.map((s) => s.chatId), ["g2", "g3", "g1"], "waiting first, then by start; a closed chat not listed");
  assert.equal(gemini.host, undefined);
  assert.ok(!("host" in gemini), "this computer's: no host");
  assert.deepEqual(gemini.capabilities, { ...ACP_CAPABILITIES, pictures: true }, "its process takes pictures");
  const named = (process: AcpChatView["process"]) => acpGroups([{ ...chatOf({}), offers: { ...offers(false), title: true }, process }], [], new Map(), "", NOW)[0].capabilities!.names;
  assert.deepEqual([named("running"), named("gone")], [true, false], "it keeps the names you give its chats, while it runs");
  assert.equal(codex.capabilities, ACP_CAPABILITIES);
  assert.deepEqual([gemini.plan, gemini.limits, gemini.profiles, gemini.profileKeys, gemini.chatProfile, gemini.shareProfile, gemini.projects, gemini.sharedHere],
                   [null, null, [], [], "", null, [], []]);
  const there = acpGroups(chats, [], new Map(), "lab", NOW);
  assert.deepEqual(there.map((g) => [g.id, g.host, g.sessions.map((s) => s.chatId)]), [["acp:gemini@lab", "lab", ["l1"]]]);
  assert.deepEqual(acpGroups(chats, [], new Map(), "docker:web", NOW), [], "no chat, record or agent added there: none");
});

test("an agent's recent chats: its own list and Talpy Den's records, the open ones left out, newest first", () => {
  const record = (sessionId: string, lastAt: number, more: Partial<ChatRecord> = {}): ChatRecord =>
    ({ machine: "", agent: GEMINI, sessionId, chatId: chatIdOf(sessionId), cwd: "/work/api", title: `chat ${sessionId}`, startedAt: lastAt - 1000, lastAt, ...more });
  const records = [record("open", NOW - 1000), record("r1", NOW - 5000), record("r2", NOW - 9000, { title: null }), record("lab1", NOW, { machine: "lab" }),
                   record("x1", NOW - 3000, { agent: CODEX })];
  const listed = listedChats("", GEMINI, [{ sessionId: "r1", cwd: "/work/api", title: "Its own title", updatedAt: NOW - 4000 },
                                          { sessionId: "a1", cwd: "/work/web", title: null, updatedAt: NOW - 2000 }]);
  const groups = acpGroups([chatOf({ sessionId: "open", state: "idle" })], records, new Map([[GEMINI, listed]]), "", NOW, { recentMax: 3 });
  const gemini = groups.find((g) => g.agent === GEMINI)!;
  assert.deepEqual(gemini.recent.map((r) => [r.sessionId, r.name, r.lastActive]),
                   [["a1", "web", NOW - 2000], ["r1", "Its own title", NOW - 4000], ["r2", "api", NOW - 9000]]);
  assert.equal(gemini.recentCount, 3);
  assert.deepEqual(gemini.recent[1], { key: chatKeyOf(HERE, GEMINI, "r1"), sessionId: "r1", name: "Its own title", cwd: "/work/api", cwdShort: "/work/api",
                                       lastActive: NOW - 4000, profile: "Gemini CLI", profileDir: GEMINI, shared: false });
  assert.deepEqual(groups.map((g) => g.agent), [CODEX, GEMINI], "a record alone makes its agent's group");
  assert.equal(acpGroups([], records, new Map(), "", NOW, { recentMax: 1 })[0].recent.length, 1);
  // an agent you added, with nothing yet: its group, empty
  assert.deepEqual(acpGroups([], [], new Map(), "", NOW, { enabled: ["acp:opencode"] }).map((g) => [g.id, g.name, g.sessions.length, g.recent.length]),
                   [["acp:opencode@", "OpenCode", 0, 0]]);
});

// A model server whose address you changed: its chats so far keep the agent they started with (their stars, marks and
// OpenCode sessions go by it), and are listed in the server's one group, whose agent is the server as it's listed now
test("a model server at a new address: one group, its earlier chats in it with the agent they have, stars too; found again by that agent", () => {
  const [was, now] = ["a", "b"].map((c) => `acp:server-${c.repeat(64)}` as AcpAgentId);
  const record = (sessionId: string, agent: AcpAgentId, lastAt: number): ChatRecord =>
    ({ machine: "", agent, sessionId, chatId: chatIdOf(sessionId), cwd: "/work/api", title: sessionId, startedAt: lastAt, lastAt });
  const listed = listedChats("", now, [{ sessionId: "r1", cwd: "/work/api", title: "Listed", updatedAt: NOW - 3000 }]);
  const of = (agent: AcpAgentId) => (agent === was ? now : agent);
  const groups = acpGroups([chatOf({ agent: was, sessionId: "open", state: "idle" })], [record("r1", was, NOW - 4000), record("r2", now, NOW - 1000)],
    new Map([[now, listed]]), "", NOW, { of, stars: new Set([chatIdKey(was, "r1")]) });
  assert.deepEqual(groups.map((g) => [g.id, g.agent, g.earlierAgents]), [[`${now}@`, now, [was]]]);
  const [g] = groups;
  assert.deepEqual(g.sessions.map((x) => [x.chatId, x.profileDir]), [["open", was]]);
  assert.deepEqual(g.recent.map((r) => [r.sessionId, r.name, r.profileDir, !!r.starred]), [["r2", "r2", now, false], ["r1", "Listed", was, true]]);
  assert.equal(groupOfLine(groups, { profileDir: was, account: "" }), g);
  assert.equal(openRows([{ profileDir: was, chatId: "r1", name: "", cwd: "", cwdShort: "", key: "k" } as OpenChat], groups, g, undefined).length, 1);
  assert.ok(!("earlierAgents" in acpGroups([], [record("r2", now, NOW)], new Map(), "", NOW, { of })[0]), "none: not said");
});

// OpenCode has one store: it lists the chats with your model servers beside its own, which it can't go on with (it
// doesn't have the server's models), and to a server's agent its own chats
test("OpenCode's chats and your model servers': each listed by the agent it was started with, one open with neither again", () => {
  const [one, two] = ["a", "b"].map((c) => `acp:server-${c.repeat(64)}` as AcpAgentId);
  const OPENCODE = "acp:opencode" as AcpAgentId;
  const record = (sessionId: string, agent: AcpAgentId, startedAt = NOW - 9000): ChatRecord =>
    ({ machine: "", agent, sessionId, chatId: chatIdOf(sessionId), cwd: "/work/api", title: sessionId, startedAt, lastAt: NOW - 5000 });
  const all = ["terminal", "plain", "first", "second", "open"].map((sessionId, i) => ({ sessionId, cwd: "/work/api", title: sessionId, updatedAt: NOW - 1000 * i }));
  const recents = new Map([OPENCODE, one, two].map((a) => [a, listedChats("", a, all)]));
  // (opened with OpenCode once, a server's chat has a record of it too: not one it started)
  const records = [record("plain", OPENCODE), record("first", one), record("first", OPENCODE, 0), record("second", two), record("open", one)];
  const lists = (chats: AcpChatView[]) => Object.fromEntries(acpGroups(chats, records, recents, "", NOW).map((g) => [g.agent, g.recent.map((r) => r.name)]));
  assert.deepEqual(lists([chatOf({ agent: one, sessionId: "open", state: "idle" })]), { [OPENCODE]: ["terminal", "plain"], [one]: ["first"], [two]: ["second"] });
  assert.deepEqual(lists([chatOf({ agent: OPENCODE, sessionId: "open", state: "idle" })])[one], ["first"], "open with OpenCode: not its server's recent one too");
});

test("a row's model the agent doesn't list: a model server's without Talpy Den's name for the server", () => {
  const value = `talpy-${"a".repeat(64)}/vendor/qwen3-coder`;
  const chat = chatOf({ agent: "acp:opencode" as AcpAgentId, state: "idle",
    build: (s) => (s.config = [{ id: "model", name: "Model", category: "model", type: "select", value, options: [{ value: "opencode/x", name: "X" }] }]) });
  assert.equal(acpGroups([chat], [], new Map(), "", NOW)[0].sessions[0].model, "vendor/qwen3-coder");
});

// The fake agent's own list of its chats (session/list): one started in its own terminal, one Talpy Den started (its
// record too): its group's recent chats hold both, each once, newest first, each by its own session (the one
// elsewhere's id isn't route-safe: its line's id is Talpy Den's, its key the agent's)
// The name you give a chat (Rename…): its row's and its recent line's, before the agent's title and its own list's
test("a chat you renamed: your name on its row and its recent line, before the agent's", () => {
  const chat = chatOf({ build: (st) => ((st.title = "Its own title"), (st.yourName = "Parser fix")) });
  assert.equal(sessionOf(chat, NOW).name, "Parser fix");
  assert.equal(keptName(chat.state), "Its own title", "its record's title stays the agent's");
  const record = (sessionId: string, more: Partial<ChatRecord>): ChatRecord =>
    ({ machine: "", agent: GEMINI, sessionId, chatId: chatIdOf(sessionId), cwd: "/work/api", title: "Its title", startedAt: 1, lastAt: NOW - 5000, ...more });
  const listed = listedChats("", GEMINI, [{ sessionId: "r1", cwd: "/work/api", title: "Its own title", updatedAt: NOW - 4000 }]);
  const [group] = acpGroups([], [record("r1", { yours: "Docs" }), record("r2", { yours: "Tests" }), record("r3", {})], new Map([[GEMINI, listed]]), "", NOW, {});
  assert.deepEqual(group.recent.map((r) => [r.sessionId, r.name, r.lastActive]), [["r1", "Docs", NOW - 4000], ["r2", "Tests", NOW - 5000], ["r3", "Its title", NOW - 5000]]);
  assert.equal(listed[0].name, "Its own title", "the agent's list as it was");
});

test("an agent's own list: a chat started in its terminal and one started here, each once in its recent chats, newest first", async () => {
  const file = join(root, "list.json");
  const scenario: FakeScenario = {
    list: [{ sessionId: "here-1", cwd: "/work/api", title: "Started here", updatedAt: new Date(NOW - 60_000).toISOString() },
           { sessionId: "term 2", cwd: "/work/web", title: "Started in its terminal", updatedAt: new Date(NOW - 1000).toISOString() }],
    turns: [[]],
  };
  writeFileSync(file, JSON.stringify(scenario));
  const launch: Launch = { kind: "custom", argv: [process.execPath, FAKE], env: { FAKE_ACP_SCENARIO: file }, needsYes: false, shown: "fake" } as Launch;
  const host = new AcpHost({ env: { PATH: process.env.PATH ?? "", HOME: root }, backendJson: async () => null, stateDir: join(root, "state"),
                             log: () => undefined, openExternal: async () => true });
  try {
    const listed = await host.listSessions(HERE, GEMINI, launch);
    const record: ChatRecord = { machine: "", agent: GEMINI, sessionId: "here-1", chatId: "here-1", cwd: "/work/api", title: "Started here",
                                 startedAt: NOW - 90_000, lastAt: NOW - 60_000 };
    const [gemini] = acpGroups([], [record], new Map([[GEMINI, listedChats("", GEMINI, listed)]]), "", NOW);
    assert.deepEqual(gemini.recent.map((r) => [r.key, r.sessionId, r.name, r.lastActive]), [
      [chatKeyOf(HERE, GEMINI, "term 2"), chatIdOf("term 2"), "Started in its terminal", NOW - 1000],
      [chatKeyOf(HERE, GEMINI, "here-1"), "here-1", "Started here", NOW - 60_000],
    ]);
    assert.equal(gemini.recentCount, 2);
  } finally {
    host.dispose();
  }
});

// An agent's own list as recent chats: its LISTED_MAX newest (one with no time last), newest first
test("an agent's own list: its newest chats only, newest first, one with no time last", () => {
  const many = Array.from({ length: LISTED_MAX + 10 }, (_, n) => ({ sessionId: `s${n}`, cwd: "/w", title: null, updatedAt: NOW - n * 1000 }));
  const listed = listedChats("", GEMINI, [{ sessionId: "untimed", cwd: "/w", title: null, updatedAt: null }, ...many.reverse()]);
  assert.equal(listed.length, LISTED_MAX);
  assert.deepEqual(listed.slice(0, 2).map((r) => r.sessionId), ["s0", "s1"]);
  assert.equal(listed.at(-1)!.sessionId, `s${LISTED_MAX - 1}`);
  assert.deepEqual(listedChats("", GEMINI, [{ sessionId: "untimed", cwd: "/w", title: null, updatedAt: null }, many[0]]).map((r) => r.sessionId),
                   [many[0].sessionId, "untimed"]);
});

// Your stars on an agent's recent chats (stars: by chatIdKey): each starred line marked, and under ★ Starred chats however
// far down Recent chats it is, as Claude's accounts list theirs; a chat open in a row isn't there
test("an agent's starred chats: marked in Recent chats and listed under ★ Starred chats however old; an open one isn't", () => {
  const record = (sessionId: string, lastAt: number): ChatRecord =>
    ({ machine: "", agent: GEMINI, sessionId, chatId: chatIdOf(sessionId), cwd: "/work/api", title: sessionId, startedAt: lastAt - 1000, lastAt });
  const listed = listedChats("", GEMINI, [{ sessionId: "old/one", cwd: "/work/web", title: "Old", updatedAt: NOW - 90_000 }]);
  const stars = new Set([`${GEMINI}|${chatIdOf("old/one")}`, `${GEMINI}|open`, `${GEMINI}|r1`, "r2"]);
  const [gemini] = acpGroups([chatOf({ sessionId: "open", state: "idle" })], [record("r1", NOW - 1000), record("r2", NOW - 2000), record("open", NOW)],
                             new Map([[GEMINI, listed]]), "", NOW, { recentMax: 1, stars });
  assert.deepEqual(gemini.recent.map((r) => [r.sessionId, !!r.starred]), [["r1", true]]);
  assert.deepEqual(gemini.starred?.map((r) => [r.key, r.sessionId, r.starred]),
                   [[chatKeyOf(HERE, GEMINI, "r1"), "r1", true], [chatKeyOf(HERE, GEMINI, "old/one"), chatIdOf("old/one"), true]]);
  assert.deepEqual(acpGroups([], [record("r1", NOW)], new Map(), "", NOW)[0].starred, [], "none starred");
});

// Another agent's chats you starred or hid, as this computer's status lists them (agentStars, agentHidden: by its
// profile and id, "acp:<agent>|<id>"; a claude-acp chat has the id of the Claude chat it is, whose star and Hide are by
// its id alone): its rows and recent lines starred, an idle row hidden while it's as it was then (one that
// asks or works never is; one that took a turn since comes back), each machine's by its own (a star's host)
test("an agent's chats starred or hidden here: by its profile and id, a host's by its host; a hidden one back once it changes", () => {
  const CLAUDE: AcpAgentId = "acp:claude-acp";
  const rested = (sessionId: string, at: number, machine = "") => {
    const c = chatOf({ agent: CLAUDE, sessionId, state: "idle", ...(machine ? { machine: machineOf(machine) } : {}) });
    c.state.restAt = at;
    c.state.lastAt = NOW; // (its title, its usage since: no turn)
    return c;
  };
  const idle = rested("w1", NOW - 9000), since = rested("t1", NOW - 1000);
  const asks = chatOf({ agent: CLAUDE, sessionId: "q1", state: "waiting", asks: [askOf({ at: NOW - 9000 })] });
  const works = chatOf({ agent: CLAUDE, sessionId: "k1", state: "working" });
  const record = (sessionId: string): ChatRecord =>
    ({ machine: "", agent: CLAUDE, sessionId, chatId: chatIdOf(sessionId), cwd: "/work/api", title: sessionId, startedAt: NOW - 9000, lastAt: NOW - 8000 });
  const made = () => acpGroups([idle, since, asks, works], [record("r1"), record("r2")], new Map(), "", NOW);
  const hiddenAt = NOW - 5000;
  const status = {
    agentStars: [{ chat: "acp:claude-acp|w1", host: "" }, { chat: "acp:claude-acp|r1", host: "" }, { chat: "acp:claude-acp|r2", host: "lab" },
                 { chat: "k1", host: "" }],   // (the Claude chat k1's: not this one's)
    agentHidden: { "acp:claude-acp|w1": hiddenAt, "acp:claude-acp|k1": hiddenAt, "acp:claude-acp|q1": hiddenAt, "acp:claude-acp|t1": hiddenAt, w1: hiddenAt },
  };
  const groups = made();
  assert.equal(agentMarksOn(groups, "", status), 1, "one row hidden");
  const [claude] = groups;
  assert.deepEqual(claude.sessions.map((s) => [s.chatId, !!s.starred]), [["q1", false], ["k1", false], ["t1", false]],
                   "w1 hidden (idle as it was); q1 still asking, k1 at work and t1 with a turn since: listed");
  assert.deepEqual(claude.recent.map((r) => [r.sessionId, !!r.starred]), [["r1", true], ["r2", false], ["w1", true]],
                   "the hidden one among the recent chats meanwhile");
  assert.deepEqual(claude.starred!.map((r) => r.sessionId), ["w1"], "and, starred, under Starred chats");
  // on host lab: its own stars
  const there = acpGroups([], [{ ...record("r2"), machine: "lab" }], new Map(), "lab", NOW);
  assert.equal(agentMarksOn(there, "lab", status), 0);
  assert.deepEqual(there[0].recent.map((r) => [r.sessionId, !!r.starred]), [["r2", true]]);
  // and its own Hide (its machine after "@"): one of the same id here isn't hidden there, nor one there here
  const onLab = (sessionId: string) => rested(sessionId, NOW - 9000, "lab");
  const labGroups = () => acpGroups([onLab("w1"), onLab("h1")], [], new Map(), "lab", NOW);
  const labHidden = { agentHidden: { "acp:claude-acp|w1": hiddenAt, "acp:claude-acp|h1@lab": hiddenAt, "acp:claude-acp|w1@build-server": hiddenAt } };
  const lab = labGroups();
  assert.equal(agentMarksOn(lab, "lab", labHidden), 1);
  assert.deepEqual(lab[0].sessions.map((s) => s.chatId), ["w1"]);
  const mine = made();
  assert.equal(agentMarksOn(mine, "", { agentHidden: { "acp:claude-acp|w1@lab": hiddenAt } }), 0, "here: not by a host's");
  // nothing listed: as made; a starred row shows its star
  const plain = made();
  assert.equal(agentMarksOn(plain, "", null), 0);
  assert.equal(plain[0].sessions.length, 4);
  const starred = made();
  agentMarksOn(starred, "", { agentStars: status.agentStars });
  assert.equal(starred[0].sessions.find((s) => s.chatId === "w1")?.starred, true);
});

// A chat's turn is the one you start with a message: an open, a reopen (its start from its record) or
// a failed open is none, and raises nothing; a chat that stops while at work failed, never finished
test("an agent's chat in the tracker: a reopen or a failed open raises nothing; a stop at work failed", () => {
  const t = new TransitionTracker();
  const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30 };
  const track = (at: number, ...chats: AcpChatView[]) => t.track("acp:", acpGroups(chats, [], new Map(), "", at), at, undefined, OPTS);
  const quietNow = (r: ReturnType<typeof track>, why: string) =>
    assert.deepEqual([r.notices, r.petEvents, r.finished, r.sound], [[], [], [], ""], why);
  const stoppedAt = (at: number) => (st: AcpChatState) => {
    st.state = "stopped";
    st.stoppedWhy = "Gemini CLI's process ended.";
    st.lastAt = st.restAt = at;
  };
  const OLD = NOW - 3 * 3600_000;
  track(NOW, chatOf({ sessionId: "a", state: "idle", at: OLD }), chatOf({ sessionId: "b", state: "idle", at: OLD }));
  quietNow(track(NOW + 1000, chatOf({ sessionId: "a", state: "starting", at: OLD }), chatOf({ sessionId: "b", state: "starting", at: OLD })),
           "reopened, its start hours ago");
  quietNow(track(NOW + 2000, chatOf({ sessionId: "a", state: "idle", at: OLD }), chatOf({ sessionId: "b", build: stoppedAt(NOW + 2000), at: OLD })),
           "open again; the other's open failed");
  quietNow(track(NOW + 3000, chatOf({ sessionId: "a", build: stoppedAt(NOW + 3000), at: OLD })), "stopped while idle");

  // working (your message) → its process ended: failed
  const work = (st: AcpChatState) => turnStarted(st, "fix it", NOW + 10_000);
  track(NOW + 10_000, chatOf({ sessionId: "c", build: work, at: OLD }));
  const failed = track(NOW + 70_000, chatOf({ sessionId: "c", build: (st) => (work(st), stoppedAt(NOW + 70_000)(st)), at: OLD }));
  assert.deepEqual(failed.notices.map((n) => [n.kind, n.title, n.body]), [["done", "fix it failed", "Gemini CLI's process ended. · Took 1m · ~/src/parser"]]);
  assert.deepEqual([failed.sound, failed.petEvents.map((e) => [e.kind, e.text]), failed.finished.length], ["failed", [["failed", "fix it failed…"]], 1]);

  // waiting on you → its process ended: failed too
  const ask = askOf({ at: NOW + 120_000 });
  track(NOW + 100_000, chatOf({ sessionId: "d", build: (st) => turnStarted(st, "go", NOW + 100_000), at: OLD }));
  track(NOW + 120_000, chatOf({ sessionId: "d", build: (st) => (turnStarted(st, "go", NOW + 100_000), (st.state = "waiting")), asks: [ask], at: OLD }));
  const gone = track(NOW + 160_000, chatOf({ sessionId: "d", build: (st) => (turnStarted(st, "go", NOW + 100_000), stoppedAt(NOW + 160_000)(st)), at: OLD }));
  assert.deepEqual(gone.notices.map((n) => [n.kind, n.title]), [["done", "go failed"]]);
});

// A turn that ends while its ask is still open goes from waiting to idle, as a window that makes its rows again after
// the change sees it: told as the turn's end, once (finished, failed, was stopped); an ask of no turn answered goes
// from waiting to idle too, and is no turn's end: nothing told
test("an agent's turn that ends with its ask open is told once, as it ended; an ask of no turn answered, nothing", () => {
  const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 0 };
  const asking = (st: AcpChatState) => (turnStarted(st, "fix it", NOW), (st.state = "waiting"));
  for (const [end, title] of [["end_turn", "fix it finished"], ["error", "fix it failed"], ["cancelled", "fix it was stopped"]] as const) {
    const t = new TransitionTracker();
    const track = (at: number, c: AcpChatView) => t.track("acp:", acpGroups([c], [], new Map(), "", at), at, undefined, OPTS);
    track(NOW, chatOf({ sessionId: "e", build: (st) => turnStarted(st, "fix it", NOW) }));
    track(NOW + 1000, chatOf({ sessionId: "e", build: asking, asks: [askOf()] }));
    const ended = track(NOW + 2000, chatOf({ sessionId: "e", build: (st) => (asking(st), turnEnded(st, end, end === "error" ? "The model is overloaded" : null, NOW + 2000)) }));
    assert.deepEqual(ended.notices.map((n) => n.title), [title], end);
    assert.equal(track(NOW + 3000, chatOf({ sessionId: "e", build: (st) => (asking(st), turnEnded(st, end, null, NOW + 2000)) })).notices.length, 0, `${end}: once`);
  }
  const t = new TransitionTracker();
  const track = (at: number, c: AcpChatView) => t.track("acp:", acpGroups([c], [], new Map(), "", at), at, undefined, OPTS);
  const idle = (st: AcpChatState) => (turnStarted(st, "fix it", NOW), turnEnded(st, "error", "The model is overloaded", NOW), (st.ended = null)); // (an ask of no turn since)
  track(NOW, chatOf({ sessionId: "f", build: idle }));
  assert.equal(track(NOW + 1000, chatOf({ sessionId: "f", build: (st) => (idle(st), (st.state = "waiting")), asks: [askOf()] })).notices.length, 1, "the ask");
  assert.deepEqual(track(NOW + 2000, chatOf({ sessionId: "f", build: idle })).notices, [], "answered: no turn ended");
});

// A turn the agent answered with an error: its row and its notification say the agent's error (one line, its control
// and reordering characters taken out, cut as a row's words are), not its last reply or step
test("an agent's failed turn says its error, as a row's words, not its last reply", () => {
  const t = new TransitionTracker();
  const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 0 };
  const track = (at: number, c: AcpChatView) => t.track("acp:", acpGroups([c], [], new Map(), "", at), at, undefined, OPTS);
  const replied = (st: AcpChatState) => {
    turnStarted(st, "fix it", NOW);
    applyUpdate(st, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Looking at the parser now" } }, NOW + 500);
  };
  track(NOW, chatOf({ sessionId: "g", build: replied }));
  const error = "Rate limit\u202e reached\u0007 for\nthis model: " + "x".repeat(300);
  const failed = track(NOW + 60_000, chatOf({ sessionId: "g", build: (st) => (replied(st), turnEnded(st, "error", error, NOW + 60_000)) }));
  const [notice] = failed.notices;
  assert.equal(notice?.title, "fix it failed");
  const said = notice.body.split(" · ")[0];
  assert.match(said, /^Rate limit reached for this model: x+…$/, "the agent's error, one line, its hidden characters gone");
  assert.equal([...said].length, 120, "cut as a row's words are");
  assert.equal(notice.session.detail, said, "the row says it too");
  // (one with no words of its own: Talpy Den's)
  const t2 = new TransitionTracker();
  t2.track("acp:", acpGroups([chatOf({ sessionId: "h", build: replied })], [], new Map(), "", NOW), NOW, undefined, OPTS);
  const plain = t2.track("acp:", acpGroups([chatOf({ sessionId: "h", build: (st) => (replied(st), turnEnded(st, "error", null, NOW + 60_000)) })], [], new Map(), "", NOW + 60_000),
                         NOW + 60_000, undefined, OPTS);
  assert.match(plain.notices[0].body, /^The agent's turn ended with an error\. · /);
});

// An agent can ask twice about one step (its tool call): each ask is its own (by its id), told as it comes
test("an agent's second ask about the same step is told too", () => {
  const t = new TransitionTracker();
  const OPTS = { notifyWaiting: true, notifyDone: true, notifyDoneMinSeconds: 30 };
  const asking = (at: number, ...asks: AcpAsk[]) => {
    const c = chatOf({ sessionId: "e", build: (st) => (turnStarted(st, "go", NOW), (st.state = asks.length ? "waiting" : "working")), asks });
    return t.track("acp:", acpGroups([c], [], new Map(), "", at), at, undefined, OPTS);
  };
  asking(NOW);
  assert.equal(asking(NOW + 1000, askOf({ id: "ask-1" })).notices.length, 1);
  assert.equal(asking(NOW + 2000, askOf({ id: "ask-1" })).notices.length, 0, "the same ask: told once");
  assert.equal(asking(NOW + 3000, askOf({ id: "ask-2" })).notices.length, 1, "another ask, same tool call");
  asking(NOW + 4000);
  assert.equal(asking(NOW + 5000, askOf({ id: "ask-3" })).notices.length, 1, "again within the minute: a new ask");
});

// An agent's plan (its plan updates): its row's task list, as Claude's tasks are (the row's peek, Talpy Chat's strip):
// each entry's words one line, the one it's on said and first, then what's open, then what's done; none without one
test("an agent's plan: its row's tasks, each entry one line, the one in progress said and first", () => {
  const s = sessionOf(chatOf({
    build: (st) => applyUpdate(st, { sessionUpdate: "plan", entries: [
      { content: "Find why week 53\nbecomes week 1", status: "completed", priority: "high" },
      { content: "Fix <b>isoWeek</b>", status: "in_progress", priority: "high" },
      { content: "Add a test", status: "pending", priority: "medium" },
    ] }, NOW),
    state: "working",
  }), NOW);
  assert.deepEqual(s.tasks, {
    done: 1, total: 3, current: "Fix <b>isoWeek</b>",
    items: [{ subject: "Fix <b>isoWeek</b>", status: "in_progress" }, { subject: "Add a test", status: "pending" },
            { subject: "Find why week 53 becomes week 1", status: "completed" }],
  });
  assert.equal(sessionOf(chatOf({ state: "idle" }), NOW).tasks, null);
});
