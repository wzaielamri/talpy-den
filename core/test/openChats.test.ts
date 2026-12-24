// The dashboard lists every chat Talpy Chat has open (ViewState.open), as VS Code's Open Editors lists every editor:
// one Claude doesn't run gets a row of its own, Not running (model.ts openRows), out of Recent and ★ Starred chats
// meanwhile; Hide and Delete close its Talpy Chat too (ChatPanes.close: its window or tab, and its tile, which the
// dashboard's page closes: closeTile).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import type { Actions } from "../src/actions";
import type { Backend } from "../src/agents/claudeCode/backend";
import { runChatAct, type ChatActDeps } from "../src/chatActs";
import { ChatPanes } from "../src/chatPanes";
import { Dashboard } from "../src/dashboard";
import { Emitter } from "../src/events";
import { DashboardPages } from "../src/dashboardPages";
import type { Notifier } from "../src/notify";
import { chatMenu, chatMenuFacts } from "../src/shared/chatMenu";
import { demoState } from "../src/shared/demo";
import { canHide, NOT_RUNNING, openListed, openRows, recentPage, stateText, withoutListed } from "../src/shared/model";
import type { ChatRef, Group, OpenChat, RecentChat, Session, ViewState } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { FakeEditor, fakePorts, type FakeSurface, FakeSurfaces, FakeTerminals } from "./support/fakePorts";

const NOW = 1_800_000_000_000;
const tick = () => new Promise((r) => setTimeout(r, 10));
const until = async (what: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; !what() && Date.now() < end;) await tick();
};

const account = (id: string, p: Partial<Group> = {}): Group => ({
  id, name: id, plan: "Max", title: `${id} · Max`, profiles: [id], profileKeys: [`.claude-${id}`], sessions: [], chatProfile: `.claude-${id}`,
  shareProfile: id, limits: null, projects: [], sharedHere: [], recent: [], ...p,
}) as Group;
const line = (id: string, p: Partial<RecentChat> = {}): RecentChat => ({
  key: `.claude-work/${id}/recent`, sessionId: id, name: `Chat ${id}`, cwd: `/home/me/${id}`, cwdShort: `~/${id}`, lastActive: NOW - 3_600_000,
  profile: "work", profileDir: ".claude-work", shared: false, ...p,
});
const row = (id: string, p: Partial<Session> = {}): Session => ({
  key: `.claude-work/${id}/live`, profileDir: ".claude-work", sessionId: id, chatId: id, pid: 7, name: `Chat ${id}`, cwd: "/w", cwdShort: "~/w",
  profile: "work", kind: "interactive", entrypoint: "cli", state: "idle", reason: "", waitingFor: "", detail: "", since: null, startedAt: null,
  context: null, model: null, costUsd: null, agents: null, shared: null, jobId: null, jobSessionId: null, ...p,
});
const opened = (id: string, p: Partial<OpenChat> = {}): OpenChat => ({
  host: "", chatId: id, key: `.claude-work/${id}/open`, name: `Chat ${id}`, cwd: `/home/me/${id}`, cwdShort: `~/${id}`, profileDir: ".claude-work", ...p,
});

test("a chat Talpy Chat has open that Claude doesn't run is a row of its account, Not running, out of its Recent and Starred chats", () => {
  const work = account("work", {
    sessions: [row("run")],
    recent: [line("old"), line("other")], recentCount: 12,
    starred: [line("star", { starred: true })],
  });
  const personal = account("personal");
  const groups = [work, personal];
  const open = [opened("run"), opened("old"), opened("star"), opened("far", { name: "Far one", profileDir: ".claude-personal" }), opened("lab", { host: "lab" })];
  const rows = openRows(open, groups, work, undefined);
  // (the running one has its own row; the host's isn't this computer's; the one on another profile is that account's)
  assert.deepEqual(rows.map((s) => [s.chatId, s.key, s.name, s.cwdShort, s.notRunning, s.pid, s.kind, s.state, s.since]), [
    ["old", ".claude-work/old/recent", "Chat old", "~/old", true, null, "chat", "idle", NOW - 3_600_000],
    ["star", ".claude-work/star/recent", "Chat star", "~/star", true, null, "chat", "idle", NOW - 3_600_000],
  ]);
  assert.equal(rows[1].starred, true);
  assert.deepEqual(openRows(open, groups, personal, undefined).map((s) => [s.chatId, s.key, s.name, s.since]), [["far", ".claude-work/far/open", "Far one", null]]);
  assert.deepEqual(openRows(open, groups, work, "lab").map((s) => s.chatId), ["lab"], "a host's, with its accounts (here, the same)");
  // (a host's reopens with the command its Talpy Chat opened with, where no line has one)
  const labOpen = [opened("lab", { host: "lab", openCommand: "ssh -t lab claude --resume lab" })];
  assert.deepEqual(openRows(labOpen, groups, work, "lab").map((s) => s.openCommand), ["ssh -t lab claude --resume lab"]);
  // each listed once: out of Recent chats (its count one less each) and ★ Starred chats
  const listed = openListed(open, groups, undefined);
  assert.deepEqual([...listed].sort(), ["far", "old", "star"]);
  const less = withoutListed(work, null, listed);
  assert.deepEqual(less.group.recent.map((c) => c.sessionId), ["other"]);
  assert.equal(less.group.recentCount, 11);
  assert.deepEqual(less.group.starred!.map((c) => c.sessionId), []);
  // (what a bigger check listed too: a page asks again for as many more as it leaves out)
  const more = { recent: [line("old"), line("other"), line("third"), line("far")], asked: 4 };
  const both = withoutListed(work, more, listed);
  assert.deepEqual(both.more!.recent.map((c) => c.sessionId), ["other", "third"]);
  assert.equal(both.more!.asked, 2);
  // (how many of its Recent lines it leaves out, what the next page asks more for: not the machine's open count)
  assert.deepEqual([less.gone, both.gone, listed.size], [1, 2, 3]);
  assert.deepEqual(recentPage(both.group, both.more, 1, 5).all.map((c) => c.sessionId), ["other", "third"]);
  assert.equal(withoutListed(work, more, new Set()).group, work, "nothing open: as it was");
});

// A claude-acp chat has the id of the Claude chat it is, and Claude's Recent chats list that id too: each open one is
// its own kind's row, by its profile and id, in its own group (Claude's accounts, or its agent's), never the other's
test("a claude-acp chat open in Talpy Chat is its agent's row, never the Claude chat of its id; and the other way round", () => {
  const claude = account("work", { recent: [line("twin"), line("other")] });
  const acpLine = (id: string): RecentChat => line(id, { key: `acp||acp:claude-acp|${id}/recent`, profileDir: "acp:claude-acp", profile: "" });
  const agent = { ...account("acp:claude-acp"), agent: "acp:claude-acp", agentName: "Claude Agent", chatProfile: "acp:claude-acp", profileKeys: ["acp:claude-acp"], recent: [acpLine("twin")] } as Group;
  const groups = [claude, agent];
  const acpOpen = opened("twin", { key: "acp||acp:claude-acp|twin/open", profileDir: "acp:claude-acp" });
  assert.deepEqual(openRows([acpOpen], groups, claude, undefined), [], "not the Claude chat's row");
  assert.deepEqual(openRows([acpOpen], groups, agent, undefined).map((s) => [s.chatId, s.profileDir, s.key, s.agent, s.agentName]), [["twin", "acp:claude-acp", "acp||acp:claude-acp|twin/recent", "acp:claude-acp", "Claude Agent"]], "its agent's, as a running one's row is");
  const listed = openListed([acpOpen], groups, undefined);
  assert.deepEqual(withoutListed(claude, null, listed).group.recent.map((c) => c.sessionId), ["twin", "other"], "Claude's line stays");
  assert.deepEqual(withoutListed(agent, null, listed).group.recent.map((c) => c.sessionId), [], "the agent's goes: its row lists it");
  // (the Claude chat open: Claude's row, though its twin runs)
  const running = { ...agent, sessions: [row("twin", { profileDir: "acp:claude-acp", key: "acp||acp:claude-acp|twin" })], recent: [] } as Group;
  const claudeOpen = opened("twin");
  assert.deepEqual(openRows([claudeOpen], [claude, running], claude, undefined).map((s) => [s.chatId, s.profileDir]), [["twin", ".claude-work"]]);
  assert.deepEqual(openRows([claudeOpen], [claude, running], running, undefined), []);
  // (both open: one row each)
  assert.equal(openRows([acpOpen, claudeOpen], groups, claude, undefined).length + openRows([acpOpen, claudeOpen], groups, agent, undefined).length, 2);
});

test("a Not running row says so, can be hidden and deleted, and reopens where its Recent line would", () => {
  const work = account("work", { recent: [line("old")] });
  const state = { ...demoState(NOW), status: { ...demoState(NOW).status!, groups: [work] }, hosts: [] } as ViewState;
  const [s] = openRows([opened("old")], [work], work, undefined);
  assert.equal(stateText(s, NOW), `${NOT_RUNNING} · 1h 0m`);
  assert.equal(stateText({ ...s, stopped: { kind: "limit", window: "five_hour", text: "", at: NOW - 60_000, resetsAt: NOW + 7_200_000 } }, NOW),
    "Limit · resets in 2h 0m", "a usage limit says more");
  assert.equal(canHide(s), true);
  // another agent's idle chat too (nothing else takes it off the list), not while it works or asks
  const agents = { ...s, notRunning: undefined, profileDir: "acp:gemini", state: "idle" as const };
  assert.deepEqual((["idle", "working", "waiting"] as const).map((state) => canHide({ ...agents, pid: null, state })), [true, false, false]);
  const facts = chatMenuFacts({ session: s }, work, undefined, state);
  assert.deepEqual([facts.hide, facts.remove, facts.notRunning, facts.stop, facts.rename], [true, true, true, null, true]);
  const items = chatMenu(facts, "row", "vscode").flat().map((i) => i.id);
  assert.ok(items.includes("hide") && items.includes("delete"), items.join());
  // where it reopens (Open In ▸'s second group, what a click opens): as its Recent line's, with Claude Code here too
  const code = { ...state, claudeCode: { available: true, profileKey: ".claude-work" } } as ViewState;
  const lineFacts = chatMenuFacts({ recent: line("old") }, work, undefined, code);
  const rowFacts = chatMenuFacts({ session: s }, work, undefined, code);
  assert.deepEqual([rowFacts.go, rowFacts.clicks], [lineFacts.go, lineFacts.clicks]);
  assert.deepEqual(rowFacts.go!.map((g) => g.act), ["terminal", "claudeCode"]);
});

test("Hide: a row of Claude's is hidden and its Talpy Chat closes; a Not running one just closes there", async () => {
  const calls: string[] = [];
  const closed: ChatRef[] = [];
  const running = row("run", { pid: null, state: "done" });
  const state = { ...demoState(NOW), status: { ...demoState(NOW).status!, groups: [account("work", { sessions: [running] })] }, hosts: [] } as ViewState;
  const dash = { state: () => state } as never;
  const actions = new Proxy({}, { get: (_t, name: string) => (name === "demoOnly" ? () => false : async () => void calls.push(name)) }) as unknown as Actions;
  const panes = { close: (c: ChatRef) => void closed.push(c) } as unknown as ChatPanes;
  const deps: ChatActDeps = { actions, panes, dash, queueContinue: async () => ({ ok: true, message: "" }) };
  const listedChat = { key: running.key, sessionId: "run", chatId: "run", profileDir: ".claude-work", name: "Chat run" } as ChatRef;
  await runChatAct(deps, listedChat, { act: "hide" });
  assert.deepEqual([calls, closed], [["dismiss"], [listedChat]]);
  const notRunning = { key: ".claude-work/old/recent", sessionId: "old", chatId: "old", profileDir: ".claude-work", name: "Chat old" } as ChatRef;
  calls.length = 0;
  closed.length = 0;
  await runChatAct(deps, notRunning, { act: "hide" });
  assert.deepEqual([calls, closed], [[], [notRunning]], "nothing hidden (Show hidden chats again has nothing new), its Talpy Chat closed");
});

// Talpy Chat's panes over FakeSurfaces, on the demo's chats, with a dashboard that keeps what it's told is open
const panesSetup = (client: "app" | "vscode") => {
  const fake = new FakeHost({ client });
  fake.set("chatOpensIn", "window");
  const surfaces = new FakeSurfaces();
  const backend = { pane: async (args: string[]) => (args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" }) } as unknown as Backend;
  const state = demoState(NOW);
  const told: OpenChat[][] = [];
  const ins: (string | null)[] = []; // (the chat you're in, as told with it)
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), liveHook: false, moreRecentChat: () => null,
    setOpenChats: (o: OpenChat[], inChat: string | null) => void (told.push(o), ins.push(inChat)),
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  return { surfaces, panes, state, told, ins };
};

test("Talpy Chat tells the dashboard what it has open (a chat in a window and a tile once); Hide's close shuts its window and its tile", async () => {
  const { surfaces, panes, state, told } = panesSetup("app");
  const recent = state.status!.groups.flatMap((g) => g.recent)[0];
  const ref: ChatRef = { key: recent.key, sessionId: recent.sessionId, chatId: recent.sessionId, profileDir: recent.profileDir, name: recent.name, cwd: recent.cwd };
  const tiles: string[] = [];
  panes.closedTile = (key) => void tiles.push(key);
  try {
    panes.open(ref, "chat", false);
    panes.open(ref, "chat", true, true);
    await tick();
    assert.deepEqual(told.at(-1)!.map((o) => [o.host, o.chatId, o.name, o.cwd, o.profileDir]),
      [["", recent.sessionId, recent.name, recent.cwd, recent.profileDir]], "listed once");
    assert.equal(told.at(-1)![0].key, `${recent.profileDir}/${recent.sessionId}/open`);
    panes.close(ref);
    const [window, tile] = surfaces.opened;
    assert.deepEqual([window.disposed, tile.disposed], [true, false], "its window closes here; its tile is the page's to close");
    assert.deepEqual(tiles, [`|${recent.sessionId}`]);
    tile.dispose(); // (the page closed it: tileClose)
    await tick();
    assert.deepEqual(told.at(-1), [], "nothing open: nothing listed");
  } finally {
    panes.dispose();
  }
});

test("the chat you're in is the one that had the keyboard last, while it's on screen; another agent's chat too", async () => {
  const { surfaces, panes, state, ins } = panesSetup("app");
  const recent = state.status!.groups.flatMap((g) => g.recent)[0];
  const ref: ChatRef = { key: recent.key, sessionId: recent.sessionId, chatId: recent.sessionId, profileDir: recent.profileDir, name: recent.name, cwd: recent.cwd };
  const agent: ChatRef = { key: "acp||acp:gemini|g1", sessionId: "g1", chatId: "g1", profileDir: "acp:gemini", name: "Gemini", cwd: "/r" };
  try {
    panes.open(ref, "chat", false);
    panes.open(agent, "chat", false);
    await tick();
    const [a, b] = surfaces.opened;
    const [A, B] = [`|${recent.sessionId}`, "|acp:gemini|g1"];
    assert.equal(ins.at(-1), null, "opened, not gone into");
    const now = (then: () => void) => (then(), ins.at(-1));
    assert.equal(now(() => a.say({ type: "focus", on: true })), A);
    assert.equal(now(() => b.say({ type: "focus", on: true })), B);
    assert.equal(now(() => b.say({ type: "focus", on: false })), B, "the dashboard has the keyboard: still that one");
    assert.equal(now(() => (b.visible = false)), A, "out of sight");
    assert.equal(now(() => (b.visible = true)), B);
    assert.equal(now(() => b.dispose()), A);
    assert.equal(now(() => a.dispose()), null);
  } finally {
    panes.dispose();
  }
});

test("VS Code's side bar holds one chat: the one another replaces there isn't listed, told once in this process and across the connection; a closing window tells nothing", async () => {
  for (const later of [false, true]) {
    const { surfaces, panes, state, told } = panesSetup("vscode");
    surfaces.sideBar = true;
    const closeLater: (FakeSurface | undefined)[] = [];
    if (later) surfaces.closesSideLater = (was) => void closeLater.push(was);
    const [a, b] = state.status!.groups.flatMap((g) => g.recent).slice(0, 2);
    const ref = (r: RecentChat): ChatRef => ({ key: r.key, sessionId: r.sessionId, chatId: r.sessionId, profileDir: r.profileDir, name: r.name, cwd: r.cwd });
    // (what the page sees: Dashboard.setOpenChats tells it a list that changed)
    const seen = () => told.map((o) => o.map((x) => x.chatId)).filter((o, i, all) => i === 0 || o.join() !== all[i - 1].join());
    try {
      panes.open(ref(a), "chat");
      await tick();
      assert.deepEqual(seen(), [[a.sessionId]]);
      panes.open(ref(b), "chat");
      await tick();
      // (in this process the first closes as the second's surface is made: [] isn't told in between)
      assert.deepEqual(seen(), [[a.sessionId], [b.sessionId]], later ? "across the connection" : "in this process");
      closeLater.forEach((s) => s?.dispose()); // (the window's close, a moment later)
      await tick();
      assert.deepEqual(seen(), [[a.sessionId], [b.sessionId]], "nothing new when its close comes");
      // moved to a tab of its own (the side bar's view empty): listed still, once
      panes.openInTab(ref(b));
      await tick();
      assert.deepEqual(told.at(-1)!.map((x) => x.chatId), [b.sessionId]);
    } finally {
      const was = told.length;
      panes.dispose();
      assert.equal(told.length, was, "the window closing: nothing told");
    }
  }
});

test("the dashboard's state carries what Talpy Chat has open, told again only when it changed, and names an open chat by its row's key", () => {
  const notifier = { handle() {}, isLeader: () => true } as unknown as Notifier;
  const fake = new FakeHost(), home = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-open-"));
  fake.environment.variables = { HOME: home }; // (it notes what's open in the state folder: openedChats.ts)
  const dash = new Dashboard(fake, new FakeEditor(), {} as Backend, notifier);
  try {
    let told = 0;
    dash.onState(() => void told++);
    const open = [opened("old")];
    dash.setOpenChats(open);
    dash.setOpenChats([opened("old")]);
    assert.equal(told, 1);
    assert.deepEqual(dash.state().open, open);
    assert.deepEqual(dash.openChat(undefined, ".claude-work/old/open"),
      { key: ".claude-work/old/open", sessionId: "old", chatId: "old", profileDir: ".claude-work", name: "Chat old", cwd: "/home/me/old", kind: "chat", pid: null, openCommand: null });
    assert.equal(dash.openChat("lab", ".claude-work/old/open"), null, "another machine's isn't this one");
    // by its id (VS Code's chat tab): a Claude chat's, never a claude-acp chat open of that id
    const agent = { ...opened("old"), key: "acp||acp:claude-acp|old", profileDir: "acp:claude-acp" };
    dash.setOpenChats([agent, opened("old")]);
    assert.equal(dash.openChatById("", "old")?.key, ".claude-work/old/open");
    dash.setOpenChats([agent]);
    assert.equal(dash.openChatById("", "old"), null);
    dash.setOpenChats([]);
    assert.equal(dash.state().open, undefined);
    // the chat you're in: its own news, never the whole state
    told = 0;
    const ins: (string | null)[] = [];
    dash.onInChat(() => void ins.push(dash.inChat));
    for (const at of ["|old", "|old", null]) dash.setOpenChats([], at);
    assert.deepEqual([ins, told], [["|old", null], 0]);
  } finally {
    dash.dispose();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("the dashboard's page: a Not running row's acts reach its chat; Delete closes its Talpy Chat once it's deleted; a tile to close is told", async () => {
  const state = demoState(NOW);
  const calls: { name: string; args: unknown[] }[] = [];
  let deleted = true;
  const actions = new Proxy({}, {
    get: (_t, name: string) => name === "demoOnly" ? () => false
      : name === "delete" ? async (...args: unknown[]) => (calls.push({ name, args }), deleted)
      : async (...args: unknown[]) => (calls.push({ name, args }), { ok: true, message: "" }),
  });
  const ref: ChatRef = { key: ".claude-work/far/open", sessionId: "far", chatId: "far", profileDir: ".claude-work", name: "Far", kind: "chat", pid: null };
  const dash = {
    onState: () => ({ dispose() {} }), onPetEvent: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), onUsageCameIn: () => ({ dispose() {} }),
    onRuleWaits: () => ({ dispose() {} }), onInChat: () => ({ dispose() {} }),
    state: () => state, shownHosts: () => [], setVisible() {}, moreChat: () => null, moreRecentChat: () => null,
    openChat: (host: unknown, key: unknown) => (!host && key === ref.key ? ref : null),
  };
  const ports = fakePorts();
  const pages = new DashboardPages(new FakeHost(), ports.pages, dash as never, actions as never, ports.window, "@ext:talpy-den.test");
  const closed: ChatRef[] = [];
  const panes = { close: (c: ChatRef) => void closed.push(c) } as unknown as ChatPanes;
  pages.panes = panes;
  const page = ports.pages.open();
  try {
    page.say({ type: "chatAct", chat: { key: ref.key }, act: { act: "hide" }, id: 1 });
    await tick();
    assert.deepEqual(closed, [ref], "hidden: its Talpy Chat closes (no row of Claude's to hide)");
    assert.deepEqual(page.of("chatActDone"), [{ type: "chatActDone", id: 1, ok: true }]);
    closed.length = 0;
    page.say({ type: "delete", kind: "chat", chat: { key: ref.key } });
    await tick();
    assert.deepEqual([calls.filter((c) => c.name === "delete").map((c) => c.args), closed],
      [[["chat", "far", ".claude-work", undefined]], [ref]]);
    deleted = false; // (it couldn't be deleted: its Talpy Chat stays)
    closed.length = 0;
    page.say({ type: "delete", kind: "chat", chat: { key: ref.key } });
    await tick();
    assert.deepEqual(closed, []);
    panes.closedTile("|far");
    assert.deepEqual(page.of("closeTile"), [{ type: "closeTile", key: "|far" }]);
  } finally {
    pages.dispose();
  }
});

// A new chat started in Talpy Chat isn't a Not running row while it starts: it's told as open once a check lists its
// row (it runs: that row is its place in the list)
test("a chat started in Talpy Chat is told as open only once a check lists it", async () => {
  const NEW = "e0000000-0000-4000-8000-000000000001";
  const fake = new FakeHost({ client: "vscode" });
  const surfaces = new FakeSurfaces();
  const backend = {
    pane: async (args: string[]) => (args[0] === "--start" ? { ok: true, chat: NEW, profileDir: ".claude-work" }
      : args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" }),
  } as unknown as Backend;
  let state = demoState(NOW);
  const changed = new Emitter<void>();
  const told: OpenChat[][] = [];
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: changed.event, onLive: () => ({ dispose() {} }), liveHook: false, moreRecentChat: () => null,
    setOpenChats: (o: OpenChat[]) => void told.push(o),
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const panes = new ChatPanes(fake, backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
  const group = state.status!.groups[0];
  const openNow = () => (told.at(-1) ?? []).map((o) => o.chatId);
  try {
    panes.openNew(group, { path: "/home/alice/app", short: "~/app" });
    const surface = surfaces.opened[0];
    surface.say({ type: "ready" });
    await tick();
    surface.say({ type: "send", text: "Fix the tests", how: "auto", afterTurn: false });
    await until(() => surface.of("result").some((m) => m.kind === "send"), 2000);
    await tick();
    assert.deepEqual(openNow(), [], "started, not listed yet: not a Not running row");
    // the check lists it, running
    const row = { ...group.sessions.find((s) => s.state !== "waiting")!, key: `.claude-work/${NEW}/live`, sessionId: NEW, chatId: NEW, name: "Fix the tests" };
    state = { ...state, status: { ...state.status!, groups: [{ ...group, sessions: [row, ...group.sessions] }, ...state.status!.groups.slice(1)] } };
    changed.fire();
    await tick();
    assert.deepEqual(openNow(), [NEW], "its row listed: told as open (the dashboard lists it as its row)");
  } finally {
    panes.dispose();
  }
});

// ... and says Starting… only till a check lists it (or a minute went by: a host that doesn't answer): one that ends and
// drops off Recent chats, or that you hide, isn't running, as any other
test("a chat started in Talpy Chat doesn't go back to Starting… once it's off the lists", async () => {
  const NEW = "e0000000-0000-4000-8000-000000000002";
  const surfaces = new FakeSurfaces();
  const backend = {
    pane: async (args: string[]) => (args[0] === "--start" ? { ok: true, chat: NEW, profileDir: ".claude-work" }
      : args.includes("--wait") ? { ok: true, unchanged: true } : { ok: true, items: [], more: false, stamp: "s1" }),
  } as unknown as Backend;
  let state = demoState(NOW);
  const changed = new Emitter<void>();
  let told: OpenChat[] = [];
  const dash = {
    opened() {}, state: () => state, refresh: async () => undefined, pollHost: async () => undefined, setActionError() {}, setActionInfo() {},
    onState: changed.event, onLive: () => ({ dispose() {} }), liveHook: false, moreRecentChat: () => null, setOpenChats: (o: OpenChat[]) => void (told = o),
  } as unknown as Dashboard;
  const actions = { canMoveToClaudeCode: () => false, demoOnly: () => false } as unknown as Actions;
  const group = { ...state.status!.groups[0], sessions: [], recent: [], starred: [] } as Group;
  const lists = (recent: RecentChat[]) => {
    state = { ...state, status: { ...state.status!, groups: [{ ...group, recent }] } };
    changed.fire();
  };
  const real = Date.now;
  for (const listed of [true, false]) {
    lists([]);
    const panes = new ChatPanes(new FakeHost({ client: "vscode" }), backend, dash, surfaces, actions, new FakeTerminals(), new FakeEditor());
    try {
      panes.openNew(group, { path: "/home/alice/app", short: "~/app" });
      const surface = surfaces.opened.at(-1)!;
      const said = () => {
        const m = surface.of("chat").at(-1)!;
        return [m.chat.starting, m.chat.stateText, told.map((o) => o.chatId)];
      };
      surface.say({ type: "ready" });
      await tick();
      surface.say({ type: "send", text: "Fix the tests", how: "auto", afterTurn: false });
      await until(() => surface.of("result").some((m) => m.kind === "send"), 2000);
      lists([]);
      assert.deepEqual(said(), [true, "starting", []]);
      if (listed) lists([line(NEW)]);
      else Date.now = () => real() + 61_000;
      lists([]); // (five newer chats, or its host never answered)
      assert.deepEqual(said(), [false, NOT_RUNNING, [NEW]], listed ? "listed, then not" : "never listed");
    } finally {
      Date.now = real;
      panes.dispose();
    }
  }
});
