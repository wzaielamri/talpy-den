// What each act of the chat menu does (chatActs.ts runChatAct, the same for a row's message and a chat pane's): the
// action the row's button ran, once, for the chat by its id and host; a colour and Notify me through jump.py --mark;
// Rename by /rename sent after the turn, Move to Another Account by a pick of the machine's other accounts, then the
// hand-over. A chat's name is for display only: what runs goes by its id.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountSwitch } from "../src/accountSwitch";
import { Actions } from "../src/actions";
import { turnStarted } from "../src/agents/acp/chat";
import { sessionOf } from "../src/agents/acp/status";
import type { AcpAgentId } from "../src/agents";
import { nameServerAgents } from "../src/agents/info";
import type { Answer, Backend } from "../src/agents/claudeCode/backend";
import { paneAsked } from "../src/actions";
import { runChatAct, type ChatActDeps } from "../src/chatActs";
import { ChatPanes, renameRun } from "../src/chatPanes";
import type { Dashboard } from "../src/dashboard";
import { queueGoOn } from "../src/dashboardPages";
import { chatMenu, chatMenuFacts, type ChatAct } from "../src/shared/chatMenu";
import { chatRefOf, holdSaid, markIdOf } from "../src/shared/model";
import type { ChatRef, Group, RecentChat, Session, ViewState } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { askOf, FakeAgents } from "./support/fakeAgents";
import { FakeEditor, FakeSurfaces, FakeTerminals } from "./support/fakePorts";

const NOW = 1_800_000_000_000;

const account = (id: string, five: number | null, p: Partial<Group> = {}): Group => ({
  id, name: id, plan: "Max", title: `${id} · Max`, profiles: [id], profileKeys: [`.claude-${id}`], sessions: [], chatProfile: `.claude-${id}`, shareProfile: id,
  limits: five === null ? null : { updatedAt: NOW, windows: [{ key: "five_hour", label: "5-hour", pct: five, resetsAt: NOW + 3_600_000, reset: false }] },
  projects: [], sharedHere: [], recent: [], ...p,
}) as Group;
const limit = { kind: "limit" as const, window: "five_hour", text: "You've hit your session limit", at: NOW - 60_000, resetsAt: NOW + 3_600_000 };
const session = (p: Partial<Session> = {}): Session => ({
  key: ".claude-personal/c1/live", profileDir: ".claude-personal", sessionId: "c1", chatId: "c1", pid: null, name: "Fix it", cwd: "/w/app", cwdShort: "~/app",
  profile: "personal", kind: "chat", entrypoint: "", state: "done", reason: "", waitingFor: "", detail: "", since: null, startedAt: null, context: null,
  model: null, costUsd: null, agents: null, shared: null, jobId: null, jobSessionId: null, ...p,
});
const stateOf = (groups: Group[], more: Partial<ViewState> = {}): ViewState => ({
  status: { ok: true, generatedAt: NOW, overall: "idle", counts: { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 }, groups, dismissed: 0,
            canShare: true, errors: [], cli: { installed: true } },
  errorText: "", hosts: [], settings: { showPet: true, chatPets: 3, recentChats: 5, reopenIn: "terminal", clickOpensPane: true },
  demo: false, platformNote: "", claudeCode: { available: false, profileKey: null }, actionError: "", actionInfo: "", now: NOW, ...more,
});

// A dashboard over state (no visible page: an action's failure is a message too); its errors and the checks asked for
function dashOf(state: ViewState) {
  const errors: string[] = [];
  const dash = {
    demo: false, currentHost: undefined, state: () => state, opened() {}, isVisible: () => true, setActionError: (m: string) => void errors.push(m),
    setActionInfo() {}, refresh: async () => undefined, pollHost: async () => undefined, hostCheckedAt: () => undefined,
    claudeCodeInfo: () => ({ available: false, profileKey: null }), moreRecentChat: () => null, moreChat: () => null, openChat: () => null, agentChatOf: () => null, answeringHosts: () => [], agentFolders: () => [], lookAtAgentFolders: async () => undefined,
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false,
  } as unknown as Dashboard;
  return { dash, errors };
}

// The real Actions over a FakeHost and a backend that records what it ran (without the --config-dir of the machine
// the tests run on)
function realActions(state: ViewState, answers: Partial<Answer>[] = []) {
  const fake = new FakeHost();
  const terminals = new FakeTerminals();
  const helpers: [string, string[]][] = [];
  // (the texts given on stdin after the rest)
  const ran = (script: string, args: string[], texts: Record<string, string | undefined> = {}) => {
    helpers.push([script, [...args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir"), ...Object.entries(texts).flatMap(([flag, text]) => (text === undefined ? [] : [flag, text]))]]);
    return { ok: true, message: "", ...answers.shift() };
  };
  const backend = {
    action: async (script: string, args: string[], _ms?: number, texts?: Record<string, string>) => ran(script, args, texts),
    pane: async (args: string[]) => ran("pane.py", args),
  } as unknown as Backend;
  const { dash, errors } = dashOf(state);
  const actions = new Actions(fake, terminals, new FakeEditor(), backend, dash, {} as AccountSwitch);
  const deps: ChatActDeps = { actions, panes: undefined, dash, queueContinue: (chat, keep) => queueGoOn(dash, actions, chat, keep) };
  return { fake, terminals, helpers, errors, actions, deps };
}

// Another coding agent's chat: what Claude Code's helpers do by a chat's id refused, each by its name (a claude-acp chat
// has the id of the Claude chat it is); Stop through Talpy Chat (as its own Stop); the rest as a Claude chat's
test("an agent's chat: Claude Code's acts refused by name, Stop through Talpy Chat", async () => {
  const calls: { name: string; args: unknown[] }[] = [];
  const record = (name: string) => (...args: unknown[]) => (calls.push({ name, args }), Promise.resolve({ ok: true, message: "" }));
  const actions = new Proxy({}, { get: (_t, name: string) => (name === "demoOnly" ? () => false : record(name)) }) as unknown as Actions;
  const panes = { open: record("panes.open"), rename: record("panes.rename"), interrupt: record("panes.interrupt") } as unknown as ChatPanes;
  const { dash, errors } = dashOf(stateOf([account("personal", 40)]));
  const deps: ChatActDeps = { actions, panes, dash, queueContinue: (chat, keep) => (calls.push({ name: "queueContinue", args: [chat, keep] }), Promise.resolve({ ok: true, message: "" })) };
  const chat = { key: "acp|lab|acp:claude-acp|c1", sessionId: "c1", chatId: "c1", profileDir: "acp:claude-acp", name: "Fix it", host: "lab", pid: null } as ChatRef;
  const refused: [ChatAct, string][] = [
    [{ act: "keepGoing", on: true }, "Keep Going After Limits"], [{ act: "goOn" }, "Go On at the Limit's Reset"],
    [{ act: "share" }, "Share or Move to Another Account"], [{ act: "moveAccount" }, "Move to Another Account"],
    [{ act: "moveToClaudeCode" }, "Move to a Claude Code Panel"], [{ act: "remoteControl", on: true }, "Remote Control"],
    [{ act: "pickMode" }, "Permission mode"],
  ];
  for (const [act, feature] of refused)
    assert.deepEqual(await runChatAct(deps, chat, act), { ok: false, message: `${feature} is available for Claude Code chats only.` }, JSON.stringify(act));
  assert.equal(calls.length, 0, "none of Claude's ran");
  assert.equal(errors.length, refused.length);
  assert.deepEqual(await runChatAct(deps, chat, { act: "stop" }), { ok: true, message: "" });
  assert.deepEqual(await runChatAct(deps, chat, { act: "window" }), { ok: true, message: "" });
  assert.deepEqual(calls.map((c) => c.name), ["panes.interrupt", "panes.open"]);
  assert.deepEqual(calls[0].args, [chat]);
});

// Every item an agent's chat's menu offers, run as a click on it runs (the real actions and Talpy Chat's panes): each
// does what it says and none is refused; Rename… asks the name and the agents' host keeps it
test("an agent's chat: every item of its menu works, Rename… among them, whichever agent it is", async () => {
  nameServerAgents([{ id: "lab", name: "Lab" }]);
  for (const [agent, name] of [["acp:gemini", "Gemini CLI"], ["acp:claude-acp", "Claude Agent"], ["acp:server-lab", "Lab (OpenCode)"]] as [AcpAgentId, string][])
    for (const client of ["app", "vscode"] as const)
      for (const turn of ["idle", "working", "waiting"] as const) {
        const agents = new FakeAgents({ agent, sessionId: "c1" });
        if (turn === "waiting") agents.view.asks = [askOf("a1", agents.key)];
        turnStarted(agents.state, "Fix it", NOW);
        agents.state.state = turn;
        const renamed: string[] = [];
        (agents.host as unknown as { rename: unknown }).rename = (chat: { agent: string; sessionId: string }, to: string) => void renamed.push(`${chat.agent}|${chat.sessionId}: ${to}`);
        const row = sessionOf(agents.view, NOW);
        const group = account(name, null, { agent, agentName: name, sessions: [row], profileKeys: [agent] } as Partial<Group>);
        const state = stateOf([account("personal", 40), account("work", 40), group]);
        const { fake, errors, actions, deps } = realActions(state);
        fake.environment.client = client;
        fake.answer.input = () => "Parser fix";
        const chats = new ChatPanes(fake, {} as Backend, deps.dash, new FakeSurfaces(), actions, new FakeTerminals(), new FakeEditor());
        Object.assign(actions, { panes: chats, agents: () => agents.host, agentsIfMade: () => agents.host, agentEnv: { PATH: "/nonexistent" }, agentFind: async () => ({}), agentLookMs: 1 });
        chats.agents = () => agents.host;
        try {
          const chat = chatRefOf(row);
          const offered = chatMenu(chatMenuFacts({ session: row }, group, undefined, state), "row", client, NOW).flat()
            .flatMap((i) => i.items ?? [i]).filter((i) => i.act && !i.disabled);
          assert.ok(["rename", "continueWith", "star", "notify"].every((id) => offered.some((i) => i.id === id)));
          for (const { act, label } of offered) {
            const r = runChatAct({ ...deps, panes: chats }, chat, act!);
            for (let i = 0; i < 200 && act!.act === "continueWith" && !fake.recorded.quickPicks.at(-1)?.shown && !fake.recorded.newChats.length; i++) await new Promise((done) => setTimeout(done, 5));
            fake.recorded.quickPicks.at(-1)?.hide();
            assert.deepEqual(await r, { ok: true, message: "" }, `${name}, ${client}, ${turn}: ${label}`);
          }
          assert.deepEqual(errors, [], `${name}, ${client}, ${turn}`);
          assert.deepEqual(fake.recorded.inputs.map((o) => [o.title, o.value]), [["Rename “Fix it”", "Fix it"]]);
          assert.match(fake.recorded.inputs[0].prompt!, new RegExp(name.replace(/[()]/g, "\\$&")));
          assert.deepEqual(renamed, [`${agent}|c1: Parser fix`]);
          assert.deepEqual(fake.recorded.messages, []);
        } finally {
          chats.dispose();
        }
      }
});

test("each act runs its action once, with the chat's id and host", async () => {
  const calls: { name: string; args: unknown[] }[] = [];
  const record = (name: string) => (...args: unknown[]) => (calls.push({ name, args }), Promise.resolve());
  const actions = new Proxy({}, { get: (_t, name: string) => (name === "demoOnly" ? () => false : record(name)) }) as unknown as Actions;
  const panes = { open: record("panes.open"), openInTab: record("panes.openInTab"), openInSideBar: record("panes.openInSideBar"), showTile: record("panes.showTile"), rename: record("panes.rename"),
                  showOpensInSetting: record("panes.showOpensInSetting"), close: record("panes.close"), tilesHere: true } as unknown as ChatPanes;
  const { dash } = dashOf(stateOf([account("personal", 40)]));
  const deps: ChatActDeps = { actions, panes, dash, queueContinue: (chat, keep) => (calls.push({ name: "queueContinue", args: [chat, keep] }), Promise.resolve({ ok: true, message: "" })) };
  const chat = { key: ".claude-personal/c1/live", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", host: "lab", pid: 7 } as ChatRef;
  const runs: [ChatAct, string, unknown[]][] = [
    [{ act: "color", color: "red" }, "mark", [chat, { color: "red" }]],
    [{ act: "color", color: null }, "mark", [chat, { color: null }]],
    [{ act: "notify", on: false }, "mark", [chat, { notify: false }]],
    [{ act: "star", on: true }, "star", ["chats", "c1", "lab", true]],
    [{ act: "keepGoing", on: true }, "keepGoing", [chat, true]],
    [{ act: "keepGoing", on: false }, "keepGoing", [chat, false]],
    [{ act: "window" }, "panes.open", [chat, "chat", false]], // (its own window, whatever Open chats in says)
    [{ act: "tab" }, "panes.openInTab", [chat]], // (VS Code's Open In ▸ Editor Tab)
    [{ act: "sideBar" }, "panes.openInSideBar", [chat]], // (VS Code's Open In ▸ Side Bar)
    [{ act: "tile" }, "panes.showTile", [chat, "chat", true, false]], // (Open In ▸ Chat Area, Side by Side: beside the others)
    [{ act: "full" }, "panes.showTile", [chat, "chat", true, true]], // (Open In ▸ Chat area: in place of the one you were in)
    [{ act: "defaultSetting" }, "panes.showOpensInSetting", []], // (Open In ▸ Change Default…: Settings at Click opens)
    [{ act: "place" }, "open", [chat]],
    [{ act: "terminal" }, "open", [chat, true, true]], // (Open In ▸ Terminal: where it runs; one that isn't running, reopened in one)
    [{ act: "claudeCode" }, "open", [chat, true, false]], // (Open In ▸ Claude Code Panel, where it runs)
    [{ act: "goOn" }, "queueContinue", [chat, false]],
    [{ act: "rename" }, "panes.rename", [chat]],
    [{ act: "share" }, "share", [chat]],
    [{ act: "moveAccount" }, "moveAccount", [chat]],
    [{ act: "continueWith" }, "continueWith", [chat]],
    [{ act: "moveToClaudeCode" }, "moveToClaudeCode", [chat]],
    [{ act: "remoteControl", on: true }, "remoteControl", [chat, true]],
    [{ act: "pickMode" }, "pickMode", [chat]],
    [{ act: "stop" }, "stop", [chat]],
    [{ act: "hide" }, "panes.close", [chat]], // (no row of Claude's lists it: nothing to hide, its Talpy Chat closes)
  ];
  for (const [act, name, args] of runs) {
    calls.length = 0;
    await runChatAct(deps, chat, act);
    assert.deepEqual(calls, [{ name, args }], JSON.stringify(act));
  }
  // at a usage limit with nothing queued, Keep going queues its go-on and keeps going after (as the row's Keep going)
  const stopped = session({ stopped: limit });
  const atLimit: ChatActDeps = { ...deps, dash: dashOf(stateOf([account("personal", 40, { sessions: [stopped] })])).dash };
  calls.length = 0;
  const ref = { ...chat, host: undefined, pid: null };
  await runChatAct(atLimit, ref, { act: "keepGoing", on: true });
  assert.deepEqual(calls, [{ name: "queueContinue", args: [ref, true] }]);
  // Open In ▸ Claude Code Panel for one that isn't running: reopened in a Claude Code panel
  calls.length = 0;
  await runChatAct(deps, { ...chat, pid: null }, { act: "claudeCode" });
  assert.deepEqual(calls, [{ name: "openInClaudeCode", args: [{ ...chat, pid: null }] }]);
  // the chat area's acts where there's none (VS Code): nothing, and it says it didn't take
  calls.length = 0;
  const noArea: ChatActDeps = { ...deps, panes: { ...panes, tilesHere: false } as unknown as ChatPanes };
  for (const act of [{ act: "tile" }, { act: "full" }] as ChatAct[])
    assert.deepEqual(await runChatAct(noArea, chat, act), { ok: false, message: "" }, JSON.stringify(act));
  assert.deepEqual(calls, []);
  // Change Default… opens Settings wherever (ChatPanes picks Click opens, with Chat Place or Open chats in where there are)
  for (const where of [noArea, { ...deps, panes: { ...panes, tilesHere: false, sideCan: true } as unknown as ChatPanes }]) {
    calls.length = 0;
    await runChatAct(where, chat, { act: "defaultSetting" });
    assert.deepEqual((calls as { name: string }[]).map((c) => c.name), ["panes.showOpensInSetting"]);
  }
});

// A tile dragged out of the window closes only when its window act took: a made-up chat's
// window isn't opened, and says it didn't take
test("the window act says it didn't take where it opens nothing (a made-up chat)", async () => {
  const opened: unknown[] = [];
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it" } as ChatRef;
  const { dash } = dashOf(stateOf([account("personal", 40)]));
  const run = (demo: boolean, panes: unknown) => runChatAct({
    actions: { demoOnly: () => demo } as unknown as Actions, panes: panes as ChatPanes, dash, queueContinue: () => Promise.resolve({ ok: true, message: "" }),
  }, chat, { act: "window" });
  const panes = { open: (...a: unknown[]) => void opened.push(a) };
  assert.deepEqual(await run(false, panes), { ok: true, message: "" });
  assert.equal(opened.length, 1);
  assert.deepEqual(await run(true, panes), { ok: false, message: "" });
  assert.deepEqual(await run(false, undefined), { ok: false, message: "" });
  assert.equal(opened.length, 1, "no window for a made-up chat");
});

test("color and notify are one jump.py --mark each", async () => {
  const { helpers, deps } = realActions(stateOf([account("personal", 40)]));
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", host: "lab" } as ChatRef;
  await runChatAct(deps, chat, { act: "color", color: "blue" });
  await runChatAct(deps, chat, { act: "notify", on: false });
  await runChatAct(deps, { ...chat, host: undefined }, { act: "color", color: null });
  assert.deepEqual(helpers, [
    ["jump.py", ["--mark", "c1", "--color", "blue", "--host", "lab"]],
    ["jump.py", ["--mark", "c1", "--notify", "off", "--host", "lab"]],
    ["jump.py", ["--mark", "c1", "--color", "none"]],
  ]);
});

// Mark as Done and Snooze put a chat that waits for you aside, with what it had said then (holdSaid) and
// the prompt it asks (its tool use), a snooze's end from this computer's clock; back with --hold none; a chat that
// doesn't wait (any more) is refused; hidden, a chat put aside loses its hold too
test("Mark as Done, Snooze and back are jump.py --mark --hold, for a chat that waits for you", async () => {
  const waits = session({ state: "waiting", detail: "Shall I push?", permission: { tool: "Bash", line: "Bash: git push", command: "git push", file: "",
    diff: [], always: "", request: null, toolUse: "toolu_01A", answer: "hook" } });
  const { helpers, deps, errors } = realActions(stateOf([account("personal", 40, { sessions: [waits] })]));
  const chat = { key: waits.key, sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it" } as ChatRef;
  const said = holdSaid(waits);
  const before = Date.now();
  await runChatAct(deps, chat, { act: "hold", hold: "done" });
  await runChatAct(deps, chat, { act: "hold", hold: "1h" });
  await runChatAct(deps, chat, { act: "hold", hold: "change" });
  await runChatAct(deps, chat, { act: "hold", hold: "none" });
  const until = Number(helpers[1][1][helpers[1][1].indexOf("--until") + 1]);
  assert.ok(until >= before + 3_600_000 && until <= Date.now() + 3_600_000, "an hour from now");
  assert.deepEqual(helpers, [
    ["jump.py", ["--mark", "c1", "--hold", "done", "--said", said, "--ask", "toolu_01A"]],
    ["jump.py", ["--mark", "c1", "--hold", "snooze", "--until", String(until), "--said", said, "--ask", "toolu_01A"]],
    ["jump.py", ["--mark", "c1", "--hold", "snooze", "--said", said, "--ask", "toolu_01A"]],
    ["jump.py", ["--mark", "c1", "--hold", "none"]],
  ]);
  // one that doesn't wait: nothing written, said why
  const idle = realActions(stateOf([account("personal", 40, { sessions: [session()] })]));
  assert.equal((await runChatAct(idle.deps, chat, { act: "hold", hold: "done" })).ok, false);
  assert.deepEqual(idle.helpers, []);
  assert.equal(idle.errors.length, 1);
  assert.deepEqual(errors, []);
  // hidden while put aside: its hold goes too
  const held = realActions(stateOf([account("personal", 40, { sessions: [{ ...waits, held: { kind: "done", at: NOW, until: null, said, ask: null } }] })]));
  await runChatAct(held.deps, chat, { act: "hide" });
  assert.deepEqual(held.helpers.map(([, args]) => args.slice(0, 1).concat(args.includes("--hold") ? ["--hold", args[args.indexOf("--hold") + 1]] : [])),
                   [["--dismiss"], ["--mark", "--hold", "none"]]);
});

// A claude-acp chat has the id of the Claude chat it is: its colour, Notify me, hold, star and Hide are its own, kept
// under its profile and id ("acp:claude|c1"), so neither marks nor hides the other; the Claude chat's as they always were
test("an agent's chat and its Claude twin of one id: each its own colour, Notify me, hold, star and Hide", async () => {
  const ask = { tool: "Bash", line: "Bash: git push", command: "git push", file: "", diff: [], always: "", request: null, toolUse: "toolu_01A", answer: "hook" as const };
  const claudeRow = session({ state: "waiting", permission: ask });
  const agentRow = session({ key: "acp||acp:claude|c1", profileDir: "acp:claude", agent: "acp:claude", entrypoint: "acp", state: "waiting",
                             permission: { ...ask, request: "a1", answer: "acp" as const } });
  const agents = account("Claude Agent", null, { agent: "acp:claude", sessions: [agentRow] } as Partial<Group>);
  const { helpers, deps } = realActions(stateOf([agents, account("personal", 40, { sessions: [claudeRow] })]));
  const agentChat = { key: agentRow.key, sessionId: "c1", chatId: "c1", profileDir: "acp:claude", name: "Fix it" } as ChatRef;
  const claudeChat = { key: claudeRow.key, sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it" } as ChatRef;
  const said = holdSaid(agentRow);
  for (const chat of [agentChat, { ...agentChat, host: "lab" }]) {
    await runChatAct(deps, chat, { act: "color", color: "blue" });
    await runChatAct(deps, chat, { act: "notify", on: false });
    await runChatAct(deps, chat, { act: "star", on: true });
  }
  await runChatAct(deps, agentChat, { act: "hold", hold: "done" });
  Object.assign(agentRow, { state: "idle", permission: null }); // (answered since: one that asks can't be hidden)
  await runChatAct(deps, agentChat, { act: "hide" });
  assert.deepEqual(helpers, [
    ["jump.py", ["--mark", "acp:claude|c1", "--color", "blue"]],
    ["jump.py", ["--mark", "acp:claude|c1", "--notify", "off"]],
    ["jump.py", ["--star", "acp:claude|c1"]],
    ["jump.py", ["--mark", "acp:claude|c1", "--color", "blue", "--host", "lab"]],
    ["jump.py", ["--mark", "acp:claude|c1", "--notify", "off", "--host", "lab"]],
    ["jump.py", ["--star", "acp:claude|c1", "--host", "lab"]],
    ["jump.py", ["--mark", "acp:claude|c1", "--hold", "done", "--said", said, "--ask", "a1"]],
    // (hidden here, by its profile and id: never the Claude chat's id, which would hide that one)
    ["jump.py", ["--dismiss", "acp:claude|c1"]],
  ]);
  // the Claude chat's, as they always were
  helpers.length = 0;
  await runChatAct(deps, claudeChat, { act: "color", color: "red" });
  await runChatAct(deps, claudeChat, { act: "star", on: true });
  await runChatAct(deps, claudeChat, { act: "hide" });
  assert.deepEqual(helpers, [
    ["jump.py", ["--mark", "c1", "--color", "red"]],
    ["jump.py", ["--star", "c1"]],
    ["jump.py", ["--dismiss", "c1"]],
  ]);
});

// An agent's chat's Hide and star are kept on this computer and listed in its status (agentHidden, agentStars), whatever
// the chat's host: this computer is checked after, as after its colour; a Claude chat's on a host, that host
test("an agent's chat on a host: its Hide (by its machine too) and star check this computer after; a Claude chat's, its host", async () => {
  const { actions, deps, helpers } = realActions(stateOf([account("personal", 40)]));
  const checked: string[] = [];
  Object.assign(deps.dash, { refresh: async () => void checked.push("here"), pollHost: async (host: string) => void checked.push(host) });
  const agentChat = { key: "acp|lab|acp:claude|c1", sessionId: "c1", chatId: "c1", profileDir: "acp:claude", name: "Fix it", host: "lab" } as ChatRef;
  const claudeChat = { key: ".claude-personal/c1/live", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", host: "lab" } as ChatRef;
  for (const chat of [agentChat, claudeChat]) {
    await actions.dismiss(chat);
    await actions.star("chats", markIdOf(chat), chat.host, true);
  }
  assert.deepEqual(checked, ["here", "here", "lab", "lab"]);
  // (kept here with its machine after "@", so the same id elsewhere stays shown; a container's too)
  await actions.dismiss({ ...agentChat, host: "podman:web@lab" });
  assert.deepEqual(helpers.filter(([, args]) => args[0] === "--dismiss"),
                   [["jump.py", ["--dismiss", "acp:claude|c1@lab"]], ["remote.py", ["--dismiss", "lab", "c1"]], ["jump.py", ["--dismiss", "acp:claude|c1@podman:web@lab"]]]);
});

// Hide from a menu opened before it asked: the chat stays, its Talpy Chat too
test("Hide on an agent's chat that asks or works by now: refused, nothing closed", async () => {
  for (const [state, ok] of [["waiting", false], ["working", false], ["idle", true]] as const) {
    const row = session({ key: "acp||acp:gemini|c1", profileDir: "acp:gemini", agent: "acp:gemini", state });
    const { deps, helpers } = realActions(stateOf([account("Gemini CLI", null, { agent: "acp:gemini", sessions: [row] } as Partial<Group>)]));
    const closed: string[] = [];
    const done = await runChatAct({ ...deps, panes: { close: (c: ChatRef) => void closed.push(c.key) } } as never, chatRefOf(row), { act: "hide" });
    assert.deepEqual([done.ok, helpers.length, closed.length], ok ? [true, 1, 1] : [false, 0, 0], state);
  }
});

// A row's key gone stale (the chat's row changed meanwhile): found by its id among its own kind's rows, so a claude-acp
// chat and the Claude chat it is (one id) never stand in for each other; here the twin waits, the chat itself doesn't
test("Mark as Done by a stale key: an agent's chat and its Claude twin of one id never stand in for each other", async () => {
  const ask = { tool: "Bash", line: "Bash: git push", command: "git push", file: "", diff: [], always: "", request: null, toolUse: "toolu_01A", answer: "hook" as const };
  const claudeRow = (state: Session["state"]) => session({ state, ...(state === "waiting" ? { permission: ask } : {}) });
  const agentRow = (state: Session["state"]) => session({ key: "acp||acp:claude|c1", profileDir: "acp:claude", agent: "acp:claude", state,
                                                          ...(state === "waiting" ? { permission: { ...ask, request: "a1", answer: "acp" as const } } : {}) });
  const agents = (row: Session) => account("Claude Agent", null, { agent: "acp:claude", sessions: [row] } as Partial<Group>);
  // (a Claude chat's: the agent's row, listed first, waits; its own doesn't)
  const claude = realActions(stateOf([agents(agentRow("waiting")), account("personal", 40, { sessions: [claudeRow("done")] })]));
  const claudeChat = { key: ".claude-personal/c1/old", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it" } as ChatRef;
  assert.equal((await runChatAct(claude.deps, claudeChat, { act: "hold", hold: "done" })).ok, false);
  assert.deepEqual(claude.helpers, []);
  // (an agent's: Claude's row, listed first, waits; its own doesn't)
  const agent = realActions(stateOf([account("personal", 40, { sessions: [claudeRow("waiting")] }), agents(agentRow("done"))]));
  const agentChat = { key: "acp||acp:claude|old", sessionId: "c1", chatId: "c1", profileDir: "acp:claude", name: "Fix it" } as ChatRef;
  assert.equal((await runChatAct(agent.deps, agentChat, { act: "hold", hold: "done" })).ok, false);
  assert.deepEqual(agent.helpers, []);
});

// Talpy Chat's panes over a FakeHost, with a backend whose pane.py answers --complete with offers (null: it fails)
// and records the messages sent
function panesOf(offers: Record<string, unknown> | null) {
  const fake = new FakeHost();
  const panes: string[][] = [];
  const backend = {
    // (your words after the arguments, as pane.py takes them in from its stdin: Backend.pane's texts)
    pane: async (args: string[], _ms?: number, _signal?: unknown, texts?: Record<string, string>) => {
      panes.push([...args.filter((a, i) => a !== "--config-dir" && args[i - 1] !== "--config-dir"), ...Object.entries(texts ?? {}).flat()]);
      if (args[0] === "--complete") return offers ? { ok: true, ...offers } : { ok: false, message: "it couldn't be read" };
      return { ok: true, how: "background", message: "Sent: it goes once its turn is over" };
    },
  } as unknown as Backend;
  const state = stateOf([account("personal", 40)]);
  const { dash } = dashOf(state);
  const actions = { canMoveToClaudeCode: () => false, open: async () => undefined } as unknown as Actions;
  return { fake, panes, chats: new ChatPanes(fake, backend, dash, new FakeSurfaces(), actions, new FakeTerminals(), new FakeEditor()) };
}

test("rename asks the name, then /rename goes after the turn; a route that can't take it says why and sends nothing", async () => {
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", kind: "chat", pid: null } as ChatRef;
  const here = panesOf({ commands: [{ name: "/rename", about: "Rename the chat", kind: "Claude", run: "here" }], files: [], history: [] });
  here.fake.answer.input = () => "  Parser fix  ";
  try {
    await here.chats.rename(chat);
    assert.deepEqual(here.fake.recorded.inputs.map((o) => [o.title, o.value, o.prompt]),
      [["Rename “Fix it”", "Fix it", "Claude Code keeps the name (/rename): every list shows it"]]);
    assert.deepEqual(here.panes.map((a) => a[0]), ["--complete", "--send"], "the commands read, then the message sent");
    const sent = here.panes[1];
    assert.equal(sent[sent.indexOf("--text") + 1], "/rename Parser fix");
    assert.equal(sent[1], "c1", "to the chat by its id");
    assert.equal(sent[sent.indexOf("--how") + 1], "auto");
    assert.ok(sent.includes("--after-turn"), "once its turn is over");
    assert.equal(here.fake.recorded.messages.filter((m) => m.level === "error").length, 0);
  } finally {
    here.chats.dispose();
  }
  // Escape: nothing
  const left = panesOf({ commands: [], files: [], history: [] });
  try {
    await left.chats.rename(chat);
    assert.deepEqual(left.panes, []);
  } finally {
    left.chats.dispose();
  }
  // the commands couldn't be read: it says so (not that its route can't take it), and nothing goes
  // (Talpy Den writes no name of its own)
  const unread = panesOf(null);
  unread.fake.answer.input = () => "Parser fix";
  try {
    await unread.chats.rename(chat);
    assert.deepEqual(unread.panes.map((a) => a[0]), ["--complete"]);
    assert.deepEqual(unread.fake.recorded.messages.map((m) => [m.level, m.text]),
      [["error", "Couldn't rename Fix it: its commands couldn't be read where it runs. Try again in a moment."]]);
  } finally {
    unread.chats.dispose();
  }
});

test("rename where /rename needs its terminal types it in there; an off answer says its own why", async () => {
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", kind: "chat", pid: null } as ChatRef;
  const there = panesOf({ commands: [{ name: "/rename", about: "Rename the chat", kind: "Claude", run: "terminal", why: "needs Claude's own screen" }], files: [], history: [] });
  there.fake.answer.input = () => "Parser fix";
  try {
    await there.chats.rename(chat);
    assert.deepEqual(there.panes.map((a) => a[0]), ["--complete", "--type-in"], "typed in for you to press Enter there, never sent");
    const typed = there.panes[1];
    assert.deepEqual([typed[1], typed[typed.indexOf("--text") + 1]], ["c1", "/rename Parser fix"]);
    assert.equal(there.fake.recorded.messages.filter((m) => m.level === "error").length, 0);
  } finally {
    there.chats.dispose();
  }
  // (commandRun's answers, as Rename takes them)
  assert.equal(renameRun({ run: "here", name: "/rename", why: "" }), "here");
  assert.equal(renameRun({ run: "terminal", name: "/rename", why: "needs Claude's own screen" }), "terminal");
  assert.deepEqual(renameRun({ run: "off", name: "/rename", why: "Start the chat first, then rename it." }), { why: "Start the chat first, then rename it." });
  assert.deepEqual(renameRun({ run: "off", name: "/rename", why: "" }), { why: "This chat can't take /rename where it runs" });
  assert.deepEqual(renameRun({ run: "picker", name: "/rename", why: "" }), { why: "This chat can't take /rename where it runs" });
  assert.deepEqual(renameRun(null), { why: "This chat can't take /rename where it runs" });
});

test("a switch's act says whether its action took; a failure says why", async () => {
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", host: "lab" } as ChatRef;
  const failing = realActions(stateOf([account("personal", 40)]), [{ ok: false, message: "jump.py: no such chat" }, { ok: true }]);
  assert.deepEqual(await runChatAct(failing.deps, chat, { act: "star", on: true }), { ok: false, message: "Couldn't star it: jump.py: no such chat" });
  assert.deepEqual(await runChatAct(failing.deps, chat, { act: "notify", on: false }), { ok: true, message: "" });
  assert.deepEqual(failing.errors, ["Couldn't star it: jump.py: no such chat"], "said on the error line too, as before");
  // a go-on that can't be queued (no limit stops it now): not ok, and why
  assert.deepEqual(await runChatAct(failing.deps, { ...chat, host: undefined }, { act: "goOn" }),
    { ok: false, message: "Couldn't queue it: that chat isn't listed anymore, or no usage limit stops it now." });
});

test("share or move to another account: the machine's other accounts to move it to, then sharing it; a pick hands over", async () => {
  const stopped = session({ stopped: limit });
  const personal = account("personal", 97, { sessions: [stopped] });
  const { fake, helpers, deps } = realActions(stateOf([personal, account("team", null), account("work", 10)]));
  fake.answer.pick = (items) => items.find((i) => i.label === "Move to team · Max");
  const chat = { key: stopped.key, sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", kind: "chat", pid: null } as ChatRef;
  await runChatAct(deps, chat, { act: "moveAccount" });
  assert.equal(fake.recorded.picks.length, 1);
  const { items, options } = fake.recorded.picks[0];
  assert.equal(options?.placeHolder, "Move or share “Fix it”");
  // the chat's own account left out; the most room first, by the fullest limit of each (moveTargets);
  // then, a chat no Claude has open, sharing it with all of them (Share… was an item of its own)
  assert.deepEqual(items.map((i) => [i.label, i.description, !!i.separator]),
    [["Move to work · Max", "5-hour limit 10% used", false], ["Move to team · Max", undefined, false], ["", undefined, true], ["Share with All Accounts", undefined, false]]);
  assert.deepEqual(helpers, [["jump.py", ["--continue", "c1", "--profile", "team", "--print-command"]]]);
  // the old Share… message goes there too: shared with all of them, nothing reopened
  fake.answer.pick = (items) => items.find((i) => i.label === "Share with All Accounts");
  await runChatAct(deps, chat, { act: "share" });
  assert.deepEqual(helpers[1], ["jump.py", ["--share", "c1", "--profile", ".claude-personal"]]);
  // a shared one: shared with those that haven't it, or kept on one that has, asked first, naming those that lose it, one
  // you hid too, and that its plan stays (no answer here: nothing unshared)
  const on = (...has: string[]) => ({ on: has.map((k) => ({ profile: `.claude-${k}`, name: k, hidden: k === "old", copy: 0, plan: true })) });
  const groups = [personal, account("team", null), account("work", 10)];
  const shared = realActions(stateOf(groups), [on("personal", "work", "old"), on("personal", "work", "old")] as unknown as Partial<Answer>[]);
  let offered: [string, string | undefined][] = [];
  shared.fake.answer.pick = (items) => {
    offered = items.map((i) => [i.label, i.description]);
    return items.find((i) => i.label.startsWith("Keep Only on work"));
  };
  await runChatAct(shared.deps, { ...chat, shared: true } as ChatRef, { act: "moveAccount" });
  assert.deepEqual(offered.slice(-3), [["Share with All Accounts", "adds team · Max"], ["Keep Only on personal · Max…", undefined], ["Keep Only on work · Max…", undefined]]);
  assert.deepEqual(shared.helpers, [["jump.py", ["--who", "c1"]], ["jump.py", ["--who", "c1"]]]);
  assert.equal(shared.fake.recorded.messages[0].options?.detail, "Removes it from personal · Max, old (hidden). Its plan stays there.");
  // (copies that came apart are one chat again before it's kept: who has the other one loses it too)
  const copies = [on("personal", "work", "old")].map((a) => ({ ...a, on: a.on!.map((h, i) => ({ ...h, copy: i, joins: i < 2 })) }));
  const joined = realActions(stateOf(groups), [...copies, ...copies] as unknown as Partial<Answer>[]);
  joined.fake.answer.pick = (items) => items.find((i) => i.label.startsWith("Keep Only on work"));
  await runChatAct(joined.deps, { ...chat, shared: true } as ChatRef, { act: "moveAccount" });
  assert.match(joined.fake.recorded.messages[0].options?.detail ?? "", /^Removes it from personal · Max\./);
  // (it couldn't be asked: each account offered, as before)
  const unasked = realActions(stateOf(groups), [{ ok: false }]);
  unasked.fake.answer.pick = (items) => ((offered = items.map((i) => [i.label, i.description])), undefined);
  await runChatAct(unasked.deps, { ...chat, shared: true } as ChatRef, { act: "moveAccount" });
  assert.deepEqual(offered.slice(-3).map(([l]) => l), ["Keep Only on personal · Max…", "Keep Only on team · Max…", "Keep Only on work · Max…"]);
  // running, idle in its terminal: the accounts alone, and Claude there quits first
  const idle = session({ pid: 4242, state: "idle" });
  const live = realActions(stateOf([account("personal", 97, { sessions: [idle] }), account("work", 10)]));
  live.fake.answer.pick = (items) => items[0];
  await runChatAct(live.deps, { ...chat, key: idle.key, pid: 4242 } as ChatRef, { act: "moveAccount" });
  assert.deepEqual(live.fake.recorded.picks[0].items.map((i) => i.label), ["Move to work · Max"]);
  assert.equal(live.fake.recorded.picks[0].options?.placeHolder, "Move “Fix it” to which account?");
  assert.deepEqual(live.helpers, [["jump.py", ["--continue", "c1", "--profile", "work", "--end-first", "--print-command"]]]);
  // Escape: nothing moves
  const none = realActions(stateOf([personal, account("work", 10)]));
  await runChatAct(none.deps, chat, { act: "moveAccount" });
  assert.deepEqual(none.helpers, []);
});

test("a moved chat opens where chats open, on the account it was moved to; a copy that came apart can be joined", async () => {
  const chat = { key: ".claude-personal/c1/live", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", kind: "bg", pid: null, jobId: "j1", cwd: "/w/app" } as ChatRef;
  const split = session({ apart: ["work"] });
  const groups = [account("personal", 97, { sessions: [split] }), account("work", 10)];
  const said = { ok: true, message: "Continuing it on work. Its plan came along; the older one on work is in the Trash.", command: "cd /w/app; claude --resume c1" };
  // Open in is a terminal: one of its own there
  const term = realActions(stateOf(groups), [said]);
  const infos: string[] = [];
  term.deps.dash.setActionInfo = (m: string) => void infos.push(m);
  await term.actions.handOver(chat, "work");
  assert.deepEqual(term.terminals.runs.map((r) => [r.name, r.command]), [["Fix it", said.command]]);
  assert.deepEqual(infos, ["Moved “Fix it” to work · Max. Its plan came along; the older one on work is in the Trash."]);
  // a Go On at … queued for it goes along, and goes on there
  const state = stateOf(groups);
  Object.assign(state.status!, { queue: [{ id: "q1", chat: "c1", startAt: Date.now() + 3_600_000 }] });
  const waits = realActions(state, [{ ...said, message: "Continuing it on work" }]);
  waits.deps.dash.setActionInfo = (m: string) => void infos.push(m);
  await waits.actions.handOver(chat, "work");
  assert.equal(infos[1], "Moved “Fix it” to work · Max. It goes on by itself there.");
  // Talpy Chat: its tab, a chat of work's that isn't running
  const talpy = realActions(stateOf(groups), [said]);
  const opened: ChatRef[] = [];
  talpy.actions.panes = { open: (c: ChatRef) => void opened.push(c) } as unknown as ChatPanes;
  talpy.fake.values.set("clickOpens", "talpyChat");
  await talpy.actions.handOver(chat, "work");
  assert.deepEqual(talpy.terminals.runs, []);
  assert.deepEqual(opened.map((c) => [c.chatId, c.profileDir, c.kind, c.pid, c.jobId]), [["c1", "work", "chat", null, undefined]]);
  // refused: nothing opens
  const refused = realActions(stateOf(groups), [{ ok: false, message: "It's open on personal." }]);
  await refused.actions.handOver(chat, "work");
  assert.deepEqual([refused.terminals.runs, refused.errors], [[], ["Couldn't continue it there: It's open on personal."]]);
  // the copy on work doesn't follow it any more: offered with the accounts
  const join = realActions(stateOf(groups));
  join.fake.answer.pick = (items) => items.find((i) => i.label === "Join with the Copy on work");
  await runChatAct(join.deps, chat, { act: "moveAccount" });
  assert.deepEqual(join.helpers, [["jump.py", ["--join", "c1"]]]);
});

test("a move turns Remote Control off first; one that won't go off moves all the same", async () => {
  const rc = session({ kind: "bg", pid: 4242, state: "idle", jobId: "j1", remoteSwitch: true, remoteControl: "https://claude.ai/code/session_1" });
  const chat = { key: rc.key, sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", kind: "bg", pid: 4242 } as ChatRef;
  const moved = ["jump.py", ["--continue", "c1", "--profile", "work", "--end-first", "--print-command"]];
  const off = ["pane.py", ["--remote-control", "c1", "--off", "--profile", ".claude-personal"]];
  const could = ["jump.py", ["--continue", "c1", "--profile", "work", "--describe"]];
  const { fake, helpers, deps } = realActions(stateOf([account("personal", 97, { sessions: [rc] }), account("work", 10)]));
  fake.answer.pick = (items) => items[0];
  await runChatAct(deps, chat, { act: "moveAccount" });
  assert.equal(fake.recorded.picks[0].options?.placeHolder, "Move “Fix it” to which account? (turns off Remote Control)");
  assert.deepEqual(helpers, [could, off, moved]);
  // It can't move: Remote Control stays on
  const cant = realActions(stateOf([account("personal", 97, { sessions: [rc] }), account("work", 10)]), [{ ok: false, message: "It's open in 2 places" }]);
  cant.fake.answer.pick = (items) => items[0];
  await runChatAct(cant.deps, chat, { act: "moveAccount" });
  assert.deepEqual([cant.helpers, cant.errors], [[could], ["Couldn't continue it there: It's open in 2 places"]]);
  // Remote Control won't go off: said in the log, and the chat moves (its process ending ends it)
  const stuck = realActions(stateOf([account("personal", 97, { sessions: [rc] }), account("work", 10)]), [{}, { ok: false, message: "Its prompt has text in it" }]);
  stuck.fake.answer.pick = (items) => items[0];
  await runChatAct(stuck.deps, chat, { act: "moveAccount" });
  assert.deepEqual(stuck.helpers, [could, off, moved]);
  assert.ok(stuck.fake.recorded.logs.some((l) => l.includes("Move to Another Account: Remote Control: Its prompt has text in it")), stuck.fake.recorded.logs.join("\n"));
  // Remote Control off already, or a chat no Claude has open: nothing typed
  const plain = realActions(stateOf([account("personal", 97, { sessions: [{ ...rc, remoteControl: null }] }), account("work", 10)]));
  plain.fake.answer.pick = (items) => items[0];
  await runChatAct(plain.deps, chat, { act: "moveAccount" });
  assert.deepEqual(plain.helpers, [moved]);
});

test("Remote Control on an older Claude Code, which can lose messages with it on, is asked about first", async () => {
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", remoteSwitch: true, remoteRisk: "2.1.337" } as unknown as ChatRef;
  const switched = (on: boolean) => ["pane.py", ["--remote-control", "c1", ...(on ? [] : ["--off"]), "--profile", ".claude-personal"]];
  const { fake, helpers, actions } = realActions(stateOf([account("personal", 40)]));
  assert.deepEqual(await actions.remoteControl(chat, true), { ok: true, message: "" });
  assert.deepEqual(fake.recorded.messages.map((m) => m.text), ["Turn on Remote Control for “Fix it”?"]);
  assert.match(fake.recorded.messages[0].options?.detail ?? "", /Claude Code 2\.1\.337\. Before version 2\.1\.346/);
  assert.deepEqual(helpers, [], "cancelled: nothing typed");
  fake.answer.message = () => "Turn On Anyway";
  await actions.remoteControl(chat, true);
  await actions.remoteControl(chat, false);   // (off: nothing to ask)
  await actions.remoteControl({ ...chat, remoteRisk: null }, true);
  assert.deepEqual(helpers, [switched(true), switched(false), switched(true)]);
  assert.equal(fake.recorded.messages.length, 2);
});

test("a background chat's mode tag picks its permission mode: Shift+Tab's modes, then pane.py by its id", async () => {
  const bg = session({ kind: "bg", pid: 4242, state: "working", jobId: "j1", bgStop: true, peek: { mode: "auto" } as Session["peek"] });
  const chat = { key: bg.key, sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", kind: "bg", pid: 4242 } as ChatRef;
  const set = (mode: string, host?: string) => ["pane.py", ["--set-options", "c1", "--permission-mode", mode, "--profile", ".claude-personal", ...(host ? ["--host", host] : [])]];
  const { fake, helpers, deps } = realActions(stateOf([account("personal", 40, { sessions: [bg] })]), [{ ok: true, message: "Switched to plan mode" }]);
  fake.answer.pick = (items) => items.find((i) => i.label === "Plan mode");
  assert.deepEqual(await runChatAct(deps, chat, { act: "pickMode" }), { ok: true, message: "" });
  const pick = fake.recorded.picks[0];
  // (not bypass permissions: Claude offers it only in a chat started with it allowed)
  assert.deepEqual(pick.items.map((i) => [i.label, i.description]), [["Manual mode", ""], ["Accept edits", ""], ["Plan mode", ""], ["Auto mode", "now"]]);
  assert.equal(pick.options?.title, "Permission mode of “Fix it”");
  assert.deepEqual(helpers, [set("plan")]);
  // the mode it's in, or Escape: nothing runs
  const same = realActions(stateOf([account("personal", 40, { sessions: [bg] })]));
  same.fake.answer.pick = (items) => items.find((i) => i.description === "now");
  await runChatAct(same.deps, chat, { act: "pickMode" });
  same.fake.answer.pick = () => undefined;
  await runChatAct(same.deps, chat, { act: "pickMode" });
  assert.deepEqual(same.helpers, []);
  // one at rest (no process): from its next message; an SSH host's goes there; what went wrong is said
  const parked = session({ kind: "bg", pid: null, state: "waiting", jobId: "j1" });
  const rest = realActions(stateOf([account("personal", 40, { sessions: [parked] })]), [{ ok: false, message: "Couldn't change its saved options" }]);
  rest.fake.answer.pick = (items) => items[0];
  const said = await runChatAct(rest.deps, { ...chat, pid: null, host: undefined }, { act: "pickMode" });
  assert.equal(rest.fake.recorded.picks[0].options?.placeHolder, "from its next message");
  assert.deepEqual(said, { ok: false, message: "Permission mode: Couldn't change its saved options" });
  assert.deepEqual(rest.errors, ["Permission mode: Couldn't change its saved options"]);
  assert.deepEqual(rest.helpers, [set("default")]);
  // a terminal's: Shift+Tab there, nothing asked or run
  const term = session({ kind: "chat", pid: 4242, state: "idle" });
  const there = realActions(stateOf([account("personal", 40, { sessions: [term] })]));
  assert.equal((await runChatAct(there.deps, { ...chat, kind: "chat" }, { act: "pickMode" })).ok, false);
  assert.deepEqual([there.fake.recorded.picks.length, there.helpers.length], [0, 0]);
});

test("a renamed chat (its name changed in the state) opens, resumes, queues and stars by its id, as before", async () => {
  // its row now says the name /rename gave it; another chat has the name it had
  const renamed = session({ name: "Parser fix", stopped: limit, openCommand: "cd /w/app; claude --resume c1" });
  const other: RecentChat = { key: ".claude-personal/c2/recent", sessionId: "c2", name: "Fix it", cwd: "/w/app", cwdShort: "~/app", lastActive: NOW,
                              profile: "personal", profileDir: ".claude-personal", shared: false };
  const { helpers, terminals, deps } = realActions(stateOf([account("personal", 40, { sessions: [renamed], recent: [other] })]));
  const chat = { key: renamed.key, sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Parser fix", kind: "chat", pid: null,
                 cwd: "/w/app", openCommand: renamed.openCommand } as ChatRef;
  await runChatAct(deps, chat, { act: "place" });
  await runChatAct(deps, chat, { act: "star", on: true });
  await runChatAct(deps, chat, { act: "goOn" });
  await runChatAct(deps, { ...chat, openCommand: null }, { act: "place" }); // (no command for it: jump.py --resume prints one)
  assert.deepEqual(terminals.runs.map((r) => [r.key, r.command]), [["|.claude-personal/c1/live", "cd /w/app; claude --resume c1"]]);
  assert.deepEqual(helpers.map(([script, args]) => [script, args.slice(0, 2)]), [
    ["jump.py", ["--star", "c1"]],
    ["jump.py", ["--queue-continue", "c1"]],
    ["jump.py", ["--resume", "c1"]],
  ]);
  // the name only ever goes as a name (the queue's line, the terminal's title), never as the chat
  for (const [, args] of helpers) for (const [i, a] of args.entries()) if (a === "Parser fix" || a === "Fix it") assert.equal(args[i - 1], "--name");
});

// What an action said of itself is read as it says it: anything that isn't an ActResult is no
// answer, not ok (a switch flips back), never taken as done
test("an action's answer that isn't an ActResult isn't taken as done", async () => {
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it" } as ChatRef;
  const { dash } = dashOf(stateOf([account("personal", 40)]));
  const said: unknown[] = [undefined, null, "done", { ok: "yes" }];
  const actions = { mark: async () => said.shift(), demoOnly: () => false } as unknown as Actions;
  const deps: ChatActDeps = { actions, panes: undefined, dash, queueContinue: async () => ({ ok: true, message: "" }) };
  for (let i = 0; i < 4; i++) assert.deepEqual(await runChatAct(deps, chat, { act: "notify", on: false }), { ok: false, message: "" }, String(i));
});

// An act from a pane's header (a chat window's, a tile's ⋯) that fails says why under that pane's box:
// with the dashboard out of sight, not in a message box too; one from elsewhere still is
test("a header act's failure isn't said in a message box too, with the dashboard out of sight", async () => {
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it" } as ChatRef;
  const r = realActions(stateOf([account("personal", 40)]), [{ ok: false, message: "jump.py: no such chat" }, { ok: false, message: "jump.py: no such chat" }]);
  (r.deps.dash as unknown as { isVisible: () => boolean }).isVisible = () => false;
  const fromPane = await paneAsked.run(true, () => runChatAct(r.deps, chat, { act: "star", on: true }));
  assert.deepEqual(fromPane, { ok: false, message: "Couldn't star it: jump.py: no such chat" });
  assert.equal(r.fake.recorded.messages.length, 0, "said under the pane's box alone");
  assert.equal(r.errors.length, 1, "and on the dashboard's line, as before");
  await runChatAct(r.deps, chat, { act: "star", on: true });
  assert.deepEqual(r.fake.recorded.messages.map((m) => m.text), ["Couldn't star it: jump.py: no such chat"], "from elsewhere: a message");
});

// Remote Control switched from a pane's header and failing says so as the row's does: "Remote
// Control: …"
test("Remote Control's failure from a pane says Remote Control: first, as the row's", async () => {
  const chat = { key: "k", sessionId: "c1", chatId: "c1", profileDir: ".claude-personal", name: "Fix it", remoteSwitch: true } as unknown as ChatRef;
  const r = realActions(stateOf([account("personal", 40)]));
  (r.actions as unknown as { backend: { pane: () => Promise<unknown> } }).backend.pane = async () => ({ ok: false, message: "Claude is waiting for you" });
  assert.deepEqual(await r.actions.remoteControl(chat, true, false), { ok: false, message: "Remote Control: Claude is waiting for you" });
  assert.equal(r.fake.recorded.messages.length, 0, "not said: the pane says it");
});
