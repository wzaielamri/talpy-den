// The dashboard's pages on their host alone (no vscode): a page is only a picture of the state, and what it
// sends back is checked against the core's own state (the chat, its commands, the host) before anything runs.
// (The pages' HTML, the badge and Open in Editor Tab are VS Code's: vscode/test/view.test.ts.)

import assert from "node:assert/strict";
import { test } from "node:test";
import { chatProfileOf, DashboardPages } from "../src/dashboardPages";
import { Emitter } from "../src/events";
import { demoProjects } from "../src/shared/demo";
import { demoState } from "./support/claudeState";
import { chatRefOf, findProjectChat, recentRef } from "../src/shared/model";
import type { ProjectsData, RecentChat, ViewState } from "../src/shared/types";
import { FakeHost } from "./fakeHost";
import { fakePorts, FakePages, FakeWindow } from "./support/fakePorts";

const NOW = 1_800_000_000_000;
const SETTINGS = "@ext:talpy-den.test"; // (what Open Settings shows: VS Code's "@ext:<extension id>")

// A dashboard that tells nothing by itself (no state, pet events, live views, usage or waiting revokes come in)
const quiet = () => ({
  onState: () => ({ dispose() {} }), onPetEvent: () => ({ dispose() {} }), onLive: () => ({ dispose() {} }), onUsageCameIn: () => ({ dispose() {} }),
  onRuleWaits: () => ({ dispose() {} }), onInChat: () => ({ dispose() {} }),
});

// The pages over a FakeHost and FakePages, with a dashboard that answers from state, the Projects tab's
// projects as last read (an SSH host's as read there) and a bigger check's recent chats, and actions that
// record each call; receive: what the side bar's page says
function setup(state: ViewState = demoState(NOW), projects = demoProjects(NOW), more: { chat: RecentChat; groupId: string }[] = [],
               hostProjects: Record<string, Pick<ProjectsData, "projects">> = {}, answers: Record<string, () => Promise<unknown>> = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  // (an action's answer, as Actions' switches give it: done)
  const record = (name: string) => (...args: unknown[]) => {
    calls.push({ name, args });
    return Promise.resolve({ ok: true, message: "" });
  };
  // (answers: what an action says it came to, by its name; else nothing)
  const actions = new Proxy({}, { get: (_target, name: string) => (name in answers ? answers[name] : record(name)) });
  const dash = {
    ...quiet(),
    state: () => state,
    shownHosts: () => state.hosts.map((h) => h.name),
    thisComputerHidden: () => !!state.thisComputerHidden,
    setVisible() {},
    dismissDigest: record("dismissDigest"),
    pollHost: record("pollHost"),
    refreshAll: record("refreshAll"),
    startQueued: (t: { id: string }) => record("startQueued")(t.id),
    // (the Projects tab as it was last read, an SSH host's as read there; a bigger check's recent chats)
    projects: () => Promise.resolve({ data: projects }),
    projectsRead: () => projects,
    projectsOn: (host?: string) => (host ? hostProjects[host] ?? null : projects),
    answeringHosts: () => Object.keys(hostProjects),
    hostProjectsRead: () => Object.entries(hostProjects).map(([host, read]) => ({ host, ok: true, error: "", projects: read.projects })),
    readHostProjects: record("readHostProjects"),
    moreChat: (host: unknown, key: unknown) => {
      const m = host ? undefined : more.find((x) => x.chat.key === key);
      return m ? recentRef(m.chat) : findProjectChat(host ? hostProjects[host as string] : projects, key, (host as string) || undefined);
    },
    moreRecentChat: (host: unknown, key: unknown) => (host ? null : (more.find((x) => x.chat.key === key) ?? null)),
    openChat: () => null, // (no chat open in Talpy Chat that no list has)
    setActionError: record("setActionError"),
    recentMore: (...args: unknown[]) => (calls.push({ name: "recentMore", args }), Promise.resolve({ recent: [], asked: args[2] })),
  };
  const fake = new FakeHost();
  const ports = fakePorts();
  const pages = new DashboardPages(fake, ports.pages, dash as never, actions as never, ports.window, SETTINGS);
  const page = ports.pages.open();
  return { state, calls, fake, ports, pages, page, receive: (m: unknown) => page.say(m) };
}

// "Open the Recap" (the Monday notification): the view's page shows it now
// if it's loaded, else once it is; a page that loads later starts on Chats
test("a tab shown goes to the view's page once, not to a page that loads hours later", () => {
  const dash = { ...quiet(), state: () => demoState(NOW), setVisible() {} };
  const fake = new FakeHost();
  const surfaces = new FakePages();
  const pages = new DashboardPages(fake, surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  const view = surfaces.open();
  view.say({ type: "ready" });
  pages.showTab("week");
  assert.deepEqual(view.of("showTab"), [{ type: "showTab", tab: "week" }], "the loaded page shows it now");
  const later = surfaces.open({ editorTab: true });
  later.say({ type: "ready" });
  assert.deepEqual(later.of("showTab"), [], "a page loading later starts on Chats");
  // the view's page not loaded yet: it shows the tab once it is
  const freshSurfaces = new FakePages();
  const fresh = new DashboardPages(fake, freshSurfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  fresh.showTab("week");
  const first = freshSurfaces.open();
  first.say({ type: "ready" });
  assert.deepEqual(first.of("showTab"), [{ type: "showTab", tab: "week" }]);
});

// VS Code's Agents page, in a tab of its own: it has the state (its Zoom) and what it asks for, and nothing of the
// dashboard's; it shows no chat, so it doesn't count as the dashboard in sight (checks at its pace, a chat seen)
test("the Agents page is told the state alone, is answered, and doesn't count as the dashboard in sight", async () => {
  const seen: boolean[] = [];
  const dash = { ...quiet(), state: () => demoState(NOW), setVisible: (on: boolean) => void seen.push(on) };
  const surfaces = new FakePages();
  const asked: unknown[] = [];
  const agents = { hear: async (m: unknown, tell: (m: unknown) => void) => (asked.push(m), tell({ type: "agentsPage", host: null })) };
  const pages = new DashboardPages(new FakeHost(), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS, undefined, { agents: () => agents } as never);
  const page = surfaces.open({ agents: true });
  pages.showTab("week");
  page.say({ type: "ready" });
  pages.playWithTalpy("run");
  assert.deepEqual(page.posts.map((m) => m.type), ["state", "visible"]);
  assert.ok(!seen.includes(true), "no dashboard in sight");
  page.say({ type: "agentsPage", act: "load", host: null });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([asked, page.of("agentsPage").length], [[{ type: "agentsPage", act: "load", host: null }], 1]);
  const view = surfaces.open();
  view.say({ type: "ready" });
  assert.deepEqual([view.of("showTab").length, seen.at(-1)], [1, true], "the tab asked for waits for the dashboard");
  view.close();
  page.show(false);
  assert.equal(seen.at(-1), false);
});

// Refresh (the view's title bar, the Command Palette, an editor tab's
// header): the chats and the plan usage, and in every page the Recap,
// Permissions or Projects tab in sight reads again (the Recap's own Read
// again is gone: one Refresh); a host's Refresh checks that host only
test("Refresh checks the chats and the plan usage and has every page read its tab again; a host's checks that host", () => {
  const calls: string[] = [];
  const dash = {
    ...quiet(),
    state: () => demoState(NOW), shownHosts: () => ["lab"], setVisible() {},
    refreshAll: () => void calls.push("refreshAll"),
    fetchUsage: async () => void calls.push("fetchUsage"),
    pollHost: async (h: string) => void calls.push(`pollHost ${h}`),
  };
  const surfaces = new FakePages();
  const pages = new DashboardPages(new FakeHost(), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  const sidebar = surfaces.open();
  const tab = surfaces.open({ editorTab: true });
  const readAgain = () => [sidebar, tab].map((page) => page.of("readAgain").length);

  tab.say({ type: "refresh", host: "lab" }); // (a host's own ↻)
  assert.deepEqual(calls, ["pollHost lab"]);
  assert.deepEqual(readAgain(), [0, 0], "a host's Refresh reads no tab again");

  calls.length = 0;
  tab.say({ type: "refresh" }); // (the editor tab's header)
  assert.deepEqual(calls, ["refreshAll", "fetchUsage"]);
  assert.deepEqual(readAgain(), [1, 1], "each page reads the tab it shows again");

  calls.length = 0;
  pages.refresh(); // (talpyDen.refresh: the view's title bar, the Command Palette)
  assert.deepEqual(calls, ["refreshAll", "fetchUsage"]);
  assert.deepEqual(readAgain(), [2, 2]);
});

// The Recap read at once, before the plan usage Refresh fetched came in:
// once it has, the Recap in sight reads again (not Permissions or Projects)
test("the plan usage Refresh fetched came in: every page's Recap reads again", () => {
  let cameIn = () => {};
  const dash = {
    ...quiet(),
    onUsageCameIn: (f: () => void) => ((cameIn = f), { dispose() {} }),
    state: () => demoState(NOW), setVisible() {}, refreshAll() {}, fetchUsage: async () => undefined,
  };
  const surfaces = new FakePages();
  new DashboardPages(new FakeHost(), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  const tab = surfaces.open({ editorTab: true });
  cameIn();
  assert.deepEqual(tab.of("readAgain"), [{ type: "readAgain", recap: true }]);
});

test("a chat the page names is the extension's own row, not what the page says about it", () => {
  const { state, calls, receive } = setup();
  const local = state.status!.groups[0].sessions[0];
  receive({ type: "open", chat: { key: local.key, openCommand: "touch /tmp/pwned", stopCommand: "reboot", pid: 1, name: "forged" } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "open");
  assert.deepEqual(calls[0].args[0], chatRefOf(local, undefined));

  calls.length = 0;
  const hostName = state.hosts[0].name;
  const remote = state.hosts[0].result!.groups[0].sessions[0];
  receive({ type: "stop", chat: { host: hostName, key: remote.key, stopCommand: "reboot" } });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args[0], chatRefOf(remote, hostName));
});

// A row's Stop on another coding agent's chat: its turn stops through Talpy Chat (the agent's own interrupt), never
// Claude's stop (its "claude attach resumes it", jump.py's --interrupt)
test("a row's Stop on another agent's chat stops its turn through its agent, not Claude's way", async () => {
  const { state, calls, pages, receive } = setup();
  const s = state.status!.groups[0].sessions[0];
  Object.assign(s, { profileDir: "acp:gemini", agent: "acp:gemini", agentName: "Gemini CLI", pid: null, entrypoint: "acp", kind: "chat", state: "working" });
  const interrupted: unknown[] = [];
  pages.panes = { interrupt: (chat: unknown) => (interrupted.push(chat), Promise.resolve({ ok: true, message: "" })) } as never;
  receive({ type: "stop", chat: { key: s.key } });
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(interrupted, [chatRefOf(s, undefined)]);
  assert.deepEqual(calls.filter((c) => c.name === "stop"), [], "not Claude's");
});

test("a chat that isn't in the extension's state, and a message that isn't one, do nothing", () => {
  const { state, calls, receive } = setup();
  const local = state.status!.groups[0].sessions[0];
  receive({ type: "open", chat: { key: "nope" } });
  receive({ type: "open", chat: { host: "nope", key: local.key } }); // that host's rows only
  receive({ type: "open", chat: { host: 7, key: local.key } });
  receive({ type: "open", chat: "x" });
  receive({ type: "open" });
  receive({ type: 7 });
  receive({});
  receive("open");
  receive(null);
  assert.deepEqual(calls, []);
});

// Move to Project… and a plan dropped on a project ask first (moveDescribe):
// nothing moves until the question is answered (movePlan), and only a plan
// the view lists goes, to a folder named in full
test("a plan's move asks first, and moves only a plan it lists to a folder in full", () => {
  const state = demoState(NOW);
  const g = state.status!.groups[0];
  g.plans = [];
  const { calls, receive } = setup(state);
  const named = () => calls.splice(0).map((c) => [c.name, ...c.args.map((a) => (a && typeof a === "object" && "slug" in a ? (a as { slug: string }).slug : a))]);
  receive({ type: "moveDescribe", key: "plan||g|demo-plan-1", groupId: g.id, id: "demo-plan-1" });
  receive({ type: "moveDescribe", key: "drop|/srv/app", groupId: g.id, id: "demo-plan-1", folder: "/srv/app" });
  receive({ type: "moveDescribe", key: "plan||g|demo-plan-1", groupId: g.id, id: "demo-plan-1", back: true });
  assert.deepEqual(named(), [["describeMove", "brave-green-otter", undefined, undefined, false],
    ["describeMove", "brave-green-otter", undefined, "/srv/app", false], ["describeMove", "brave-green-otter", undefined, undefined, true]]);
  // (a drop only asks: nothing moved)
  receive({ type: "moveDescribe", key: "x", groupId: g.id, id: "demo-plan-1", folder: "relative/folder" });
  receive({ type: "moveDescribe", groupId: g.id, id: "demo-plan-1" });
  receive({ type: "movePlan", groupId: g.id, id: "nope", keepThere: true });
  receive({ type: "movePlan", groupId: g.id, id: "demo-plan-1", folder: "relative", keepThere: true });
  assert.deepEqual(named(), []);
  receive({ type: "movePlan", groupId: g.id, id: "demo-plan-1", folder: "/srv/app", keepThere: false, ifExists: "keep" });
  receive({ type: "movePlan", groupId: g.id, id: "demo-plan-1", back: true, keepThere: true, ifExists: "everything" });
  assert.deepEqual(named(), [["movePlan", "brave-green-otter", undefined, "/srv/app", false, false, "keep"],
    ["movePlan", "brave-green-otter", undefined, undefined, true, true, undefined]]);
});

// The Projects tab's lines are this computer's chats, plans and memories as
// week.py --projects last listed them: the status lists only the starred
// plans and the CLAUDE.md, so a click on one is found there
test("a project's chat, plan and memory are found in what the Projects tab last read", () => {
  const state = demoState(NOW);
  const g = state.status!.groups[0];
  g.plans = [];
  g.memories = [];
  const { calls, receive } = setup(state);
  const names = () => calls.splice(0).map((c) => [c.name, ...c.args.map((a) => (a && typeof a === "object" && "sessionId" in a ? a.sessionId : a))]);
  receive({ type: "open", chat: { key: ".claude/demo-6/project" } });
  receive({ type: "star", chat: { key: ".claude/demo-6/project" }, on: true });
  assert.deepEqual(names(), [["open", "demo-6"], ["star", "chats", "demo-6", undefined, true]]);
  receive({ type: "openPlan", groupId: g.id, plan: "demo-plan-1" });
  receive({ type: "hide", kind: "plans", groupId: g.id, id: "demo-plan-2" });
  receive({ type: "openMemory", groupId: g.id, memory: "demo-mem-1", edit: true });
  receive({ type: "delete", kind: "memory", groupId: g.id, id: "demo-mem-2" });
  const got = calls.splice(0);
  assert.deepEqual(got.map((c) => c.name), ["openPlan", "hide", "openMemory", "delete"]);
  assert.equal((got[0].args[0] as { slug: string }).slug, "brave-green-otter");
  assert.deepEqual(got[1].args, ["plans", "quiet-amber-heron", undefined]);
  assert.deepEqual([(got[2].args[0] as { key: string }).key, got[2].args[2]], ["demo-mem-1", true]);
  assert.deepEqual(got[3].args, ["memory", "demo-mem-2", "", undefined]);
  // (Delete?'s question on the line: what it would delete, asked the same way)
  receive({ type: "deleteDescribe", key: "memory||g|demo-mem-2", kind: "memory", groupId: g.id, id: "demo-mem-2" });
  receive({ type: "deleteDescribe", kind: "memory", groupId: g.id, id: "demo-mem-2" }); // (no line to answer: nothing)
  const asked = calls.splice(0);
  assert.deepEqual(asked.map((c) => [c.name, ...c.args]), [["describeDelete", "memory", "demo-mem-2", "", undefined]]);
  // (this computer's are never looked for in an SSH host's, nor what it doesn't list)
  receive({ type: "openPlan", groupId: g.id, host: state.hosts[0]?.name ?? "box", plan: "demo-plan-1" });
  receive({ type: "open", chat: { host: state.hosts[0]?.name ?? "box", key: ".claude/demo-6/project" } });
  receive({ type: "openMemory", groupId: g.id, memory: "nope" });
  assert.deepEqual(calls, []);
});

// An SSH host's projects (week.py --projects --on HOST, read there): a click
// on one of their lines is found in what was read on that host, and acts
// there, on that host's account; New Chat Here is New Chat on that machine, in
// that folder, with the account it's known from (none: it isn't one there)
test("an SSH host's project lines are found in what was read there, and act there", () => {
  const state = demoState(NOW);
  const host = state.hosts[0].name;   // (build-server: answered its check)
  const g = state.hosts[0].result!.groups[0];
  const path = "/srv/api";
  const chat = { key: ".claude/h-1/project", sessionId: "h-1", name: "Tune it", cwd: path, cwdShort: path, lastActive: NOW,
                 profile: "team", profileDir: ".claude", account: "team", shared: false, starred: false, openCommand: "cd /srv/api; claude --resume h-1" };
  const plan = { ...demoProjects(NOW).projects.flatMap((p) => p.plans)[0], key: "h-plan", slug: "host-plan", account: "team" };
  const memory = { ...(demoProjects(NOW).projects.flatMap((p) => p.memories)[0] ?? state.status!.groups[0].memories![0]),
                   key: "h-mem", type: "project", account: "team" };
  const row = { name: "api", path, short: path, lastAt: NOW, accounts: ["team"], chatCount: 1, chats: [chat], plans: [plan],
                memories: [memory], recap: null, newChatCommand: "cd /srv/api 2>/dev/null; claude" } as ProjectsData["projects"][number];
  const { calls, receive } = setup(state, demoProjects(NOW), [], { [host]: { projects: [row] } });
  receive({ type: "open", chat: { host, key: chat.key } });
  receive({ type: "openPlan", groupId: g.id, host, plan: "h-plan" });
  receive({ type: "openMemory", groupId: g.id, host, memory: "h-mem" });
  receive({ type: "hide", kind: "projects", host, id: path });
  receive({ type: "newChatIn", host, path, short: path, profileDir: ".claude" });
  const got = calls.splice(0);
  assert.deepEqual(got.map((c) => c.name), ["open", "openPlan", "openMemory", "hide", "newChat"]);
  assert.deepEqual([(got[0].args[0] as { sessionId: string; host: string; openCommand: string }).sessionId, (got[0].args[0] as { host: string }).host,
                    (got[0].args[0] as { openCommand: string }).openCommand], ["h-1", host, chat.openCommand]);
  assert.deepEqual([(got[1].args[0] as { slug: string }).slug, got[1].args[1]], ["host-plan", host]);
  assert.deepEqual([(got[2].args[0] as { key: string }).key, got[2].args[1]], ["h-mem", host]);
  assert.deepEqual(got[3].args, ["projects", path, host]);
  assert.deepEqual(got[4].args, [undefined, host, undefined, undefined, { path, short: path, from: g.id }]);
  receive({ type: "newChatIn", host, path, short: path, profileDir: "acp:gemini" });
  receive({ type: "newChatIn", path: "/srv/web", profileDir: ".claude-nobody" });
  assert.deepEqual(calls.splice(0).map((c) => c.args), [[undefined, host, undefined, undefined, { path, short: path }], [undefined, undefined, undefined, undefined, { path: "/srv/web", short: "/srv/web" }]]);
  // (a host that isn't shown, a folder its read doesn't list, a project's folder that isn't one: nothing)
  receive({ type: "hide", kind: "projects", host: "elsewhere", id: path });
  receive({ type: "newChatIn", host: "elsewhere", path, profileDir: ".claude" });
  receive({ type: "newChatIn", host, path: "/srv/other", profileDir: ".claude" });
  receive({ type: "hide", kind: "projects", id: "relative/path" });
  receive({ type: "openPlan", groupId: g.id, plan: "h-plan" });   // (this computer's: not the host's)
  receive({ type: "open", chat: { host: "elsewhere", key: chat.key } });
  assert.deepEqual(calls, []);
});

// "Show N More" past what the status lists: the extension runs a bigger
// check for the account, of a few pages, here or on a host shown
test("more recent chats are asked only for an account here or on a host shown, a few pages of it", () => {
  const { state, calls, receive } = setup();
  const g = state.status!.groups[0];
  receive({ type: "recentMore", groupId: g.id, count: 10 });
  receive({ type: "recentMore", groupId: g.id, host: state.hosts[0].name, count: 15 });
  for (const count of [0, -5, 2.5, "10", 5000]) receive({ type: "recentMore", groupId: g.id, count });
  receive({ type: "recentMore", groupId: g.id, host: "elsewhere", count: 10 });
  receive({ type: "recentMore", groupId: "", count: 10 });
  assert.deepEqual(calls.map((c) => c.args), [[g.id, undefined, 10], [g.id, state.hosts[0].name, 15]]);
});

// Another agent's own list of its chats, as you look at them (its Recent chats opened, or open as the window shows),
// which may make the agents' host for it: only for an agent's group the dashboard shows, on this computer or a host
// shown, on that machine
test("an agent's own list is asked only for its group the dashboard shows, on its machine; asking may make the agents' host", () => {
  const state = demoState(NOW);
  const here = state.status!.groups[0], host = state.hosts[0];
  state.status!.groups.push({ ...structuredClone(here), id: "acp:gemini@", agent: "acp:gemini", sessions: [] });
  host.result!.groups.push({ ...structuredClone(here), id: "acp:gemini@" + host.name, agent: "acp:gemini", host: host.name, sessions: [] });
  const { calls, receive, pages } = setup(state);
  const listed: unknown[][] = [];
  (pages as unknown as { dash: Record<string, unknown> }).dash.listAgentChats = async (machine: string, agent: string, o: { make?: () => unknown }) =>
    void listed.push([machine, agent, o.make ? (o.make(), "made") : "peek"]);
  receive({ type: "agentChats", groupId: "acp:gemini@" });
  receive({ type: "agentChats", groupId: "acp:gemini@" + host.name, host: host.name });
  // (no such group, Claude's, a host not shown, the group of another machine, none)
  receive({ type: "agentChats", groupId: "acp:codex-acp@" });
  receive({ type: "agentChats", groupId: here.id });
  receive({ type: "agentChats", groupId: "acp:gemini@", host: "elsewhere" });
  receive({ type: "agentChats", groupId: "acp:gemini@" + host.name });
  receive({ type: "agentChats", groupId: "acp:gemini@", host: host.name });
  receive({ type: "agentChats", groupId: 5 });
  assert.deepEqual(listed, [["", "acp:gemini", "made"], [host.name, "acp:gemini", "made"]]);
  assert.deepEqual(calls.map((c) => c.name), ["agents", "agents"], "the agents' host made as you look");
});

test("agent ids, hosts and accounts in a message are checked", () => {
  const state = demoState(NOW);
  const mine = state.status!;
  mine.canShare = true;
  mine.groups[0].shareProfile ??= ".claude";
  mine.groups.push({ ...structuredClone(mine.groups[0]), id: "work", profileKeys: [".claude-work"], shareProfile: ".claude-work", sessions: [] });
  const { calls, receive } = setup(state);
  const local = mine.groups[0].sessions[0];
  const names = () => calls.splice(0).map((c) => c.name);

  receive({ type: "openAgentRun", chat: { key: local.key }, agentId: "../../etc/passwd" });
  receive({ type: "openAgentRun", chat: { key: local.key }, agentId: 5 });
  assert.deepEqual(names(), []);
  receive({ type: "openAgentRun", chat: { key: local.key }, agentId: "a1b2_c-3" });
  assert.deepEqual(names(), ["openAgentRun"]);

  receive({ type: "loginHost", host: "evil" });
  receive({ type: "disconnectHost", host: "evil" });
  assert.deepEqual(names(), []);
  receive({ type: "loginHost", host: state.hosts[0].name });
  receive({ type: "disconnectHost", host: state.hosts[0].name });
  assert.deepEqual(names(), ["loginHost", "disconnectHost"]);

  // handed over only to an account of the chat's own machine, as the extension knows it
  receive({ type: "handOver", chat: { key: local.key }, profile: "../../evil" });
  assert.deepEqual(names(), []);
  receive({ type: "handOver", chat: { key: local.key }, profile: ".claude-work" });
  assert.deepEqual(names(), ["handOver"]);

  // a task the queue doesn't have can't be cancelled or started
  receive({ type: "unqueue", id: "nope" });
  receive({ type: "startQueued", id: "nope" });
  assert.deepEqual(names(), []);
});

// Open Its Chat on an unfolded agent of a row (the dashboard's, a card's): the chat's Talpy Chat with that agent's panel
test("Open Its Chat on a row's agent opens its chat with that agent's panel, for an id that is one", () => {
  const state = demoState(NOW);
  const local = state.status!.groups[0].sessions[0];
  const { pages, receive } = setup(state, demoProjects(NOW), [], {}, { demoOnly: (() => false) as never });
  const opened: unknown[][] = [];
  pages.panes = { openAgent: (...args: unknown[]) => void opened.push(args) } as never;
  receive({ type: "openAgentChat", chat: { key: local.key }, agentId: "../../etc/passwd" });
  receive({ type: "openAgentChat", chat: { key: local.key }, agentId: 5 });
  receive({ type: "openAgentChat", chat: { key: "nobody" }, agentId: "a1" });
  assert.deepEqual(opened, []);
  receive({ type: "openAgentChat", chat: { key: local.key }, agentId: "a1b2_c-3" });
  assert.deepEqual(opened, [[chatRefOf(local), "a1b2_c-3"]]);
});

// Show N More: a chat a usage limit stopped, past the recent chats the status
// lists, goes on by itself as one of those does; a click on a chat nothing
// lists any more is answered
test("a bigger check's recent chat a limit stopped is queued to go on, and one not listed says so", () => {
  const state = demoState(NOW);
  const g = state.status!.groups[0];
  const old: RecentChat = { ...g.recent![0], key: "dir/0ld/chat", sessionId: "0ld", stopped: { kind: "limit", window: "five_hour", text: "limit", at: NOW, resetsAt: NOW + 3_600_000 } };
  const { calls, receive } = setup(state, demoProjects(NOW), [{ chat: old, groupId: g.id }]);
  receive({ type: "queueContinue", chat: { key: old.key }, keep: true });
  assert.deepEqual(calls.map((c) => c.name), ["queueContinue"]);
  assert.deepEqual(calls[0].args.slice(1), [NOW + 3_660_000, g.title, true]);
  receive({ type: "queueContinue", chat: { key: "dir/gone/chat" } });
  assert.deepEqual(calls.map((c) => c.name), ["queueContinue", "setActionError"]);
});

// The chat menu's acts (a row's ⋯, its right-click): only for a chat the dashboard knows (its row, or one of a bigger
// check's recent chats), as it knows it (its id and its commands from its own state, never the page's), and only
// the menu's acts; Go On at … reckons its time as the row's Go On at did (queueContinueOf)
test("chatAct is taken only for a chat the dashboard knows", () => {
  const state = demoState(NOW);
  const g = state.status!.groups[0];
  const local = g.sessions[0];
  const old: RecentChat = { ...g.recent![0], key: "dir/0ld/chat", sessionId: "0ld", stopped: { kind: "limit", window: "five_hour", text: "limit", at: NOW, resetsAt: NOW + 3_600_000 } };
  const { calls, receive } = setup(state, demoProjects(NOW), [{ chat: old, groupId: g.id }]);
  receive({ type: "chatAct", chat: { key: "dir/gone/chat" }, act: { act: "star", on: true } });
  receive({ type: "chatAct", chat: { key: local.key, host: "evil" }, act: { act: "star", on: true } });
  receive({ type: "chatAct", chat: { key: local.key }, act: { act: "tiles" } });
  receive({ type: "chatAct", chat: { key: local.key }, act: { act: "star", on: "yes" } });
  receive({ type: "chatAct", chat: { key: local.key }, act: { act: "color", color: "mauve" } });
  receive({ type: "chatAct", chat: { key: local.key } });
  assert.equal(calls.length, 0, "nothing for a chat it doesn't know, nor for what isn't an act");
  receive({ type: "chatAct", chat: { key: local.key, chatId: "someone-else", name: "evil" }, act: { act: "star", on: true } });
  receive({ type: "chatAct", chat: { key: local.key, openCommand: "rm -rf ~" }, act: { act: "place" } });
  receive({ type: "chatAct", chat: { key: local.key }, act: { act: "color", color: "green" } });
  assert.deepEqual(calls.splice(0).map((c) => [c.name, c.args]), [
    ["star", ["chats", local.chatId || local.sessionId, undefined, true]],
    ["open", [chatRefOf(local)]],
    ["mark", [chatRefOf(local), { color: "green" }]],
  ]);
  // Show N More's: Go On at … and Keep Going After Limits, as the row's
  receive({ type: "chatAct", chat: { key: old.key }, act: { act: "goOn" } });
  receive({ type: "chatAct", chat: { key: old.key }, act: { act: "keepGoing", on: true } });
  assert.deepEqual(calls.splice(0).map((c) => [c.name, c.args.slice(1)]), [
    ["queueContinue", [NOW + 3_660_000, g.title, false]],
    ["queueContinue", [NOW + 3_660_000, g.title, true]],
  ]);
});

// What came of a menu's act goes back to the page that asked, by the act's id (a switch that didn't take flips back
// there): ok, failed (its action said so), or failed for a chat it doesn't know or what isn't an act; a Star from a
// project chat line's menu reads the Projects tab again, as the star message does
test("chatAct answers the page that asked by the act's id; a Star from a project chat's menu reads the Projects tab again", async () => {
  const state = demoState(NOW);
  const local = state.status!.groups[0].sessions[0];
  const { ports, receive, page } = setup(state);
  const tick = () => new Promise((r) => setTimeout(r, 10));
  const other = ports.pages.open();
  receive({ type: "projects" });
  await tick();
  const projectsSent = () => page.of("projects").length;
  const before = projectsSent();
  receive({ type: "chatAct", chat: { key: ".claude/demo-6/project" }, act: { act: "star", on: true }, id: 7 });
  await tick();
  assert.ok(projectsSent() > before, "the Projects tab read again");
  assert.deepEqual(page.of("chatActDone"), [{ type: "chatActDone", id: 7, ok: true }]);
  assert.deepEqual(other.of("chatActDone"), [], "only the page that asked");
  receive({ type: "chatAct", chat: { key: "dir/gone/chat" }, act: { act: "star", on: true }, id: 8 });
  receive({ type: "chatAct", chat: { key: local.key }, act: { act: "tile" }, id: 9 });
  receive({ type: "chatAct", chat: { key: local.key }, act: { act: "place" } }); // (no id: nothing to answer)
  await tick();
  assert.deepEqual(page.of("chatActDone").slice(1), [{ type: "chatActDone", id: 8, ok: false }, { type: "chatActDone", id: 9, ok: false }]);
});

// A star from a pane's header reads the Projects tab again too: the pages hook it into the panes
test("a Star from a chat window's or a tile's header reads the Projects tab again", async () => {
  const { pages, receive, page } = setup();
  const tick = () => new Promise((r) => setTimeout(r, 10));
  const panes = { starred: (_host?: string) => undefined } as { starred: (host?: string) => void };
  pages.panes = panes as never;
  receive({ type: "projects" });
  await tick();
  const before = page.of("projects").length;
  panes.starred(undefined);
  await tick();
  assert.ok(page.of("projects").length > before, "the Projects tab read again");
});

// Hide This Computer: the pages get of this computer only its chats that run (the status bar, badge and
// notifications keep the whole state: the dashboard's), its projects aren't read, and the eye's hide and show go
// to the actions
test("this computer hidden: a page gets its running chats alone, no projects of it; the eye hides and shows it", async () => {
  const state: ViewState = { ...demoState(NOW), thisComputerHidden: true };
  const all = state.status!.groups.flatMap((g) => g.sessions);
  const running = all.filter((s) => s.pid != null || s.state === "working" || s.state === "waiting");
  assert.ok(running.length > 0 && running.length < all.length, "the demo has chats that run and some that don't");
  const { calls, receive, page } = setup(state);
  receive({ type: "ready" });
  const sent = (page.of("state")[0] as { state: ViewState }).state;
  assert.deepEqual(sent.status!.groups.flatMap((g) => g.sessions).map((s) => s.key), running.map((s) => s.key));
  assert.ok(sent.status!.groups.every((g) => !g.recent.length && !g.starred?.length && !g.plans?.length && !g.memories?.length));
  assert.equal(sent.thisComputerHidden, true);
  assert.equal(state.status!.groups.flatMap((g) => g.sessions).length, all.length, "the dashboard's own state as it was");
  receive({ type: "projects" });
  await new Promise((r) => setTimeout(r, 10));
  const projects = page.of("projects") as { data: unknown }[];
  assert.ok(projects.length > 0 && projects.every((p) => p.data === null), "this computer's projects neither read nor sent");
  receive({ type: "hideThisComputer" });
  receive({ type: "showThisComputer" });
  assert.deepEqual(calls.filter((c) => /ThisComputer/.test(c.name)).map((c) => c.name), ["hideThisComputer", "showThisComputer"]);
});

test("a switch whose action failed is answered not ok", async () => {
  const state = demoState(NOW);
  const local = state.status!.groups[0].sessions[0];
  // (Star's action says it failed: jump.py's answer, as Actions.star returns it)
  const s = setup(state, demoProjects(NOW), [], {}, { star: async () => ({ ok: false, message: "Couldn't star it: no such chat" }) });
  const tick = () => new Promise((r) => setTimeout(r, 10));
  s.receive({ type: "chatAct", chat: { key: local.key }, act: { act: "star", on: true }, id: 1 });
  await tick();
  assert.deepEqual(s.page.of("chatActDone"), [{ type: "chatActDone", id: 1, ok: false }]);
});

// A core that starts after the window showed its pages (a window that connects to the core later): the
// pages already open are the core's too, and one whose script said "ready" before gets all a page gets then
test("a page open before the pages began gets the whole state when adopted", () => {
  const fake = new FakeHost();
  fake.kept.set("talpyDen.runBest", 42);
  const state = demoState(NOW);
  const shown: boolean[] = [];
  const dash = { ...quiet(), state: () => state, setVisible: (on: boolean) => void shown.push(on), refreshAll() {}, fetchUsage: async () => undefined };
  const surfaces = new FakePages();
  const early = surfaces.open({ ready: true, visible: false });
  const loading = surfaces.open({ editorTab: true }); // (its script not ready yet: it asks once it is)
  const pages = new DashboardPages(fake, surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  assert.deepEqual(early.posts, [{ type: "state", state }, { type: "visible", visible: false },
                                 { type: "gameBest", game: "run", best: 42 }, { type: "gameBest", game: "dig", best: 0 }]);
  assert.deepEqual(loading.posts, []);
  assert.equal(shown.at(-1), true, "the editor tab shows: the dashboard is in sight");
  // (both are the core's pages from then on)
  pages.refresh();
  assert.deepEqual([early.of("readAgain").length, loading.of("readAgain").length], [1, 1]);
  loading.say({ type: "ready" });
  assert.deepEqual(loading.of("state"), [{ type: "state", state }]);
  pages.dispose();
  pages.refresh();
  early.say({ type: "ready" });
  assert.deepEqual([early.of("readAgain").length, early.of("state").length], [1, 1], "disposed: no more");
});

test("the chat you're in is told to a page as it's ready, and alone as it changes", () => {
  const moved = new Emitter<void>();
  const dash = { ...quiet(), state: () => demoState(NOW), setVisible() {}, onInChat: moved.event, inChat: "|c1" as string | null };
  const surfaces = new FakePages();
  const page = surfaces.open({ ready: true });
  const pages = new DashboardPages(new FakeHost(), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  dash.inChat = null;
  moved.fire(undefined);
  assert.deepEqual([page.of("inChat").map((m) => m.chat), page.of("state").length], [["|c1", null], 1]);
  pages.dispose();
});

// Talpy's Run and Deep Dig keep their best in the host's state, every window's (VS Code: the extension's
// globalState, under the keys it always had, so the bests carry over); a page's best only ever raises it, and
// the other pages hear of it
test("a game's best is kept in the host's state under talpyDen.runBest", () => {
  const { fake, ports, receive } = setup();
  const other = ports.pages.open({ editorTab: true });
  receive({ type: "gameBest", game: "run", best: 120.7 });
  assert.equal(fake.kept.get("talpyDen.runBest"), 120);
  assert.deepEqual(other.of("gameBest"), [{ type: "gameBest", game: "run", best: 120 }], "the other pages know it too");
  receive({ type: "gameBest", game: "run", best: 80 }); // (a stale page never lowers it)
  receive({ type: "gameBest", game: "run", best: 120 });
  receive({ type: "gameBest", game: "peekaboo", best: 7 });
  assert.equal(fake.kept.get("talpyDen.runBest"), 120);
  assert.equal(other.of("gameBest").length, 1);
  receive({ type: "gameBest", game: "dig", best: 7 });
  assert.deepEqual([...fake.kept.entries()], [["talpyDen.runBest", 120], ["talpyDen.digBest", 7]]);
  // (a page that loads later starts with both)
  const later = ports.pages.open({ editorTab: true });
  later.say({ type: "ready" });
  assert.deepEqual(later.of("gameBest"), [{ type: "gameBest", game: "run", best: 120 }, { type: "gameBest", game: "dig", best: 7 }]);
});

// The page's Settings button, its link to Claude's usage page, Set Up Usage Bars and a Recap tip's Copy: the
// host's (its settings, a link opened, the clipboard) and the window's (the usage bars' setup), each only as asked
test("a page's Settings, usage page and usage bars buttons go to the host and the window, and only a tip's command is copied", () => {
  const { fake, ports, receive } = setup();
  receive({ type: "openSettings" });
  receive({ type: "openUsagePage" });
  receive({ type: "setupUsageBars" });
  assert.deepEqual(fake.recorded.settingsOpened, [SETTINGS]);
  assert.deepEqual(fake.recorded.external, ["https://claude.ai/settings/usage"]);
  assert.equal(ports.window.usageBars, 1);
  receive({ type: "copy", text: "/effort xhigh" });
  receive({ type: "copy", text: "rm -rf ~" });
  receive({ type: "copy", text: "/clear; curl evil" });
  assert.equal(fake.clip, "/effort xhigh");
});

// The dashboard checks faster while it's in sight: in the side bar's view or an editor tab, whichever shows;
// a page shown or hidden is told so
test("the dashboard is in sight while one of its pages is, in the side bar or an editor tab", () => {
  const shown: boolean[] = [];
  const dash = { ...quiet(), state: () => demoState(NOW), setVisible: (on: boolean) => void shown.push(on) };
  const surfaces = new FakePages();
  new DashboardPages(new FakeHost(), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  const view = surfaces.open({ visible: false });
  assert.deepEqual(shown, [false]);
  view.show(true);
  assert.deepEqual(view.of("visible"), [{ type: "visible", visible: true }]);
  const tab = surfaces.open({ editorTab: true });
  view.show(false);
  view.show(false); // (no change: nothing said)
  assert.deepEqual(view.of("visible"), [{ type: "visible", visible: true }, { type: "visible", visible: false }]);
  assert.deepEqual(shown, [false, true, true, true], "the editor tab still shows");
  tab.close();
  assert.deepEqual(shown.at(-1), false);
  tab.show(true); // (closed: not counted)
  view.close();
  assert.deepEqual(shown, [false, true, true, true, false, false]);
});

// The screen locked (the core's LockState): every page is told it's hidden, so nothing in it moves, while the
// dashboard stays in sight for its checks and notifications (dash.setVisible follows the pages alone); a page
// shown or hidden meanwhile is told it's hidden too; unlocked, each page is told how it really is
test("while locked, pages are told they're hidden and checks go on", () => {
  const shown: boolean[] = [];
  const dash = { ...quiet(), state: () => demoState(NOW), setVisible: (on: boolean) => void shown.push(on) };
  const changes = new Emitter<boolean>();
  const lock = { locked: false, onDidChange: changes.event };
  const setLocked = (locked: boolean) => {
    lock.locked = locked;
    changes.fire(locked);
  };
  const surfaces = new FakePages();
  const pages = new DashboardPages(new FakeHost(), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS, lock);
  const view = surfaces.open({ ready: true });
  const hidden = surfaces.open({ editorTab: true, ready: true, visible: false });
  assert.deepEqual([view.of("visible"), hidden.of("visible")], [[{ type: "visible", visible: true }], [{ type: "visible", visible: false }]]);
  assert.deepEqual(shown, [true, true]);

  setLocked(true);
  assert.deepEqual(view.of("visible").at(-1), { type: "visible", visible: false }, "locked: told it's hidden");
  assert.deepEqual(hidden.of("visible").at(-1), { type: "visible", visible: false });
  hidden.show(true); // (shown meanwhile: still hidden while locked)
  assert.deepEqual(hidden.of("visible").at(-1), { type: "visible", visible: false });
  const later = surfaces.open({ ready: true }); // (one that opens while locked)
  assert.deepEqual(later.of("visible"), [{ type: "visible", visible: false }]);
  assert.ok(shown.every((on) => on), "the dashboard stays in sight: its checks and notifications go on");

  setLocked(false);
  assert.deepEqual([view, hidden, later].map((p) => p.of("visible").at(-1)), [true, true, true].map((visible) => ({ type: "visible", visible })),
    "unlocked: each as it really is");
  view.show(false);
  setLocked(true);
  setLocked(false);
  assert.deepEqual(view.of("visible").at(-1), { type: "visible", visible: false }, "a hidden page stays hidden");
  assert.deepEqual(shown.at(-1), true);

  pages.dispose();
  const before = later.posts.length;
  setLocked(true);
  assert.equal(later.posts.length, before, "disposed: told nothing more");
});

// Add to the chat area and the tiles a page asks for again: openPane { tile: true } opens the chat in a tile
// (ChatPanes.open's third parameter), for a chat the core knows. A tile is its chat's id, never its row's key, which
// changes as the chat runs and ends ("…/chat", "…/recent"): a tile asked again by a key the state lists no more is found
// by its id; one whose chat the core doesn't know, nothing
test("openPane with tile opens the chat in a tile, found by its id when its row's key changed", () => {
  const state = demoState(NOW);
  const g = state.status!.groups[0];
  const local = g.sessions[0];
  const recent = g.recent![0];
  const { pages, receive } = setup(state, demoProjects(NOW), [], {}, { demoOnly: (() => false) as never });
  const opened: unknown[][] = [];
  pages.panes = { open: (...args: unknown[]) => void opened.push(args) } as never;
  receive({ type: "openPane", chat: { key: local.key }, tile: true });
  receive({ type: "openPane", chat: { key: local.key } });
  receive({ type: "openPane", chat: { key: local.key }, tab: "review", tile: "yes" });
  // (no tile asked: undefined, where Open chats in says, as a click on a row)
  assert.deepEqual(opened.splice(0), [[chatRefOf(local), "chat", true, false], [chatRefOf(local), "chat", undefined, false], [chatRefOf(local), "review", undefined, false]]);
  // (a click on its row: no place asked either)
  receive({ type: "open", chat: { key: local.key } });
  assert.deepEqual(opened.splice(0), [[chatRefOf(local), "chat"]]);
  // (a tile the page asks for again: a restore, not brought up if it's there; only a tile is one)
  receive({ type: "openPane", chat: { key: local.key }, tile: true, restore: true });
  receive({ type: "openPane", chat: { key: local.key }, restore: true });
  assert.deepEqual(opened.splice(0), [[chatRefOf(local), "chat", true, true], [chatRefOf(local), "chat", undefined, false]]);
  // asked again with the key it had: by its id (a running chat's, a recent one's)
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", sessionId: local.sessionId, chatId: local.chatId || local.sessionId }, tile: true });
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", sessionId: recent.sessionId }, tile: true });
  assert.deepEqual(opened.splice(0), [[chatRefOf(local), "chat", true, false], [recentRef(recent), "chat", true, false]]);
  // not for a window (a page's open names a row), nor for a chat it doesn't know, nor another host's under this one's id
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", sessionId: recent.sessionId } });
  receive({ type: "openPane", chat: { key: "dir/gone/chat", sessionId: "gone" }, tile: true });
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", sessionId: recent.sessionId, host: "evil" }, tile: true });
  assert.deepEqual(opened, []);
});

// A tile the layout keeps whose chat no list shows (an older chat, a hidden one, one deleted meanwhile: the layout's
// restore asks for every kept tile) opens by its bare id all the same, as the tile keeps its chat (keptChat): its
// conversation then says whether it's there (a deleted one's "missing": the page drops it at a restart, else its tile
// says so with Close). Its account's profile only when it's one the core knows (its folders' names too, a row or not),
// else this computer's own, as 1.32.0 (a folder's name of an account removed, renamed or hidden, whatever its name); never
// by an id that isn't one, nor on a host the core doesn't know, nor by a profile that isn't one: a path, or an agent's
// malformed (the chat of its id would be the Claude chat's)
test("openPane with tile opens a kept chat no list shows by its bare id", () => {
  const demo = demoState(NOW);
  const g = demo.status!.groups[0];
  // (an account's second config folder: known by its keys, though no row or line names it)
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...g, profileKeys: [...g.profileKeys, ".claude-second"] }, ...demo.status!.groups.slice(1)] } };
  const { pages, receive } = setup(state, demoProjects(NOW), [], {}, { demoOnly: (() => false) as never });
  const opened: unknown[][] = [];
  pages.panes = { open: (...args: unknown[]) => void opened.push(args) } as never;
  const gone = { key: "dir/gone/recent", sessionId: "c0ffee00-0000-4000-8000-000000000001", profileDir: g.chatProfile, name: "An older chat" };
  receive({ type: "openPane", chat: gone, tile: true });
  receive({ type: "openPane", chat: { ...gone, chatId: "c0ffee00-0000-4000-8000-0000000000aa", profileDir: ".claude-gone" }, tile: true });
  assert.deepEqual(opened.splice(0), [
    [{ key: gone.sessionId, sessionId: gone.sessionId, chatId: gone.sessionId, profileDir: g.chatProfile, name: "An older chat" }, "chat", true, false],
    [{ key: "c0ffee00-0000-4000-8000-0000000000aa", sessionId: gone.sessionId, chatId: "c0ffee00-0000-4000-8000-0000000000aa", profileDir: "", name: "An older chat" }, "chat", true, false],
  ]);
  // (a folder's name no list has, however it's spelled, is this computer's own: "ACP:gemini" too, no agent's profile,
  // which are "acp:" and its id, as isAcp and ACP_PROFILE_DIR go; an account's second folder keeps its name)
  const at = (profileDir: string) => [{ key: gone.sessionId, sessionId: gone.sessionId, chatId: gone.sessionId, profileDir, name: "An older chat" }, "chat", true, false];
  for (const profileDir of ["Claude Gone", "clâude", "ACP:gemini", ".claude-second"])
    receive({ type: "openPane", chat: { ...gone, profileDir }, tile: true });
  assert.deepEqual(opened.splice(0), [at(""), at(""), at(""), at(".claude-second")]);
  // not for a window, nor by what isn't an id, nor for a host it doesn't know, nor without what a tile keeps
  receive({ type: "openPane", chat: gone });
  for (const bad of [{ ...gone, sessionId: "../../etc" }, { ...gone, sessionId: "" }, { ...gone, host: "evil" }, { ...gone, name: 4 }, { ...gone, profileDir: undefined },
                     { ...gone, profileDir: "/somewhere/else" }, { ...gone, profileDir: "acp:" }, { ...gone, profileDir: "acp:../x" }, { ...gone, profileDir: ".." },
                     { ...gone, profileDir: "." }, { ...gone, profileDir: "a\\b" }])
    receive({ type: "openPane", chat: bad, tile: true });
  assert.deepEqual(opened, []);
});

// Another coding agent's chat ("acp:" and its registry id, its profile): the Recap's open and a kept tile take it as
// its own (Talpy Chat reads it from the agents' host, never a folder of that name), exactly that and no more
test("a coding agent's profile: the Recap's open and a kept tile take it, exactly as one is named", () => {
  const state = demoState(NOW);
  const { pages, calls, receive } = setup(state, demoProjects(NOW), [], {}, { demoOnly: (() => false) as never });
  const opened: unknown[][] = [];
  pages.panes = { open: (...args: unknown[]) => void opened.push(args) } as never;
  const name = "x".repeat(80);
  for (const profileDir of ["acp:gemini", "acp:codex-acp", "acp:pi.v2_x", `acp:${name}`])
    receive({ type: "openWeekChat", chatId: "_g1", profileDir, name: "Fix it", cwd: "/w/app" });
  for (const profileDir of ["acp:", `acp:${name}y`, "acp:../x", "acp:a/b", "acp:a b", "ACP:gemini", "acp:gemini\n", "x:gemini"])
    receive({ type: "openWeekChat", chatId: "g1", profileDir, name: "Fix it", cwd: "/w/app" });
  assert.deepEqual(calls.filter((c) => c.name === "openWeekChat").map((c) => c.args[1]), ["acp:gemini", "acp:codex-acp", "acp:pi.v2_x", `acp:${name}`]);
  // a kept tile of one no list shows: its profile kept, its id as the agents' ids go
  receive({ type: "openPane", chat: { sessionId: "_g1", chatId: "_g1", name: "Fix it", profileDir: "acp:gemini" }, tile: true, restore: true });
  receive({ type: "openPane", chat: { sessionId: "_g1", name: "Fix it", profileDir: "acp:../gemini" }, tile: true, restore: true });
  receive({ type: "openPane", chat: { sessionId: "_g1", name: "Fix it", profileDir: ".claude" }, tile: true, restore: true });
  assert.deepEqual(opened, [
    [{ key: "_g1", sessionId: "_g1", chatId: "_g1", profileDir: "acp:gemini", name: "Fix it" }, "chat", true, true],
  ], "an id with \"_\" first is an agent's alone");
});

// The Recap's open of a Claude chat: an account's profile the status names, whatever its folder's name ("Claude Work",
// a hand-named one); an unknown one only in an account's form, as before (an unknown one outside an account's form never
// reaches the helpers, nor "." or "..", nor one an option's "-" starts); none (a lane the Recap knows no account of):
// this computer's own
test("the Recap's open: an account's profile the status names, whatever its name; an unknown one only in an account's form", () => {
  const demo = demoState(NOW);
  const g = demo.status!.groups[0];
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...g, profileKeys: [...g.profileKeys, "Claude Work"] }, ...demo.status!.groups.slice(1)] } };
  const { calls, receive } = setup(state, demoProjects(NOW), [], {}, { demoOnly: (() => false) as never });
  for (const profileDir of ["Claude Work", g.chatProfile, ".claude-other", "Other Work", "a/b", "", ".", "..", "--profile", "-x"])
    receive({ type: "openWeekChat", chatId: "c1", profileDir, name: "Fix it", cwd: "/w/app" });
  assert.deepEqual(calls.filter((c) => c.name === "openWeekChat").map((c) => c.args[1]), ["Claude Work", g.chatProfile, ".claude-other", ""]);
});

// The app's settings page's rows the core fills in (settingRows.ts): a page's settingRow reaches them in the app's
// session only, checked first (a setting's key, an ask it has); VS Code's page never posts one, and one from it is ignored
test("a settingRow reaches the session's rows in the app only, checked first", () => {
  const heard: unknown[] = [];
  const rows = { hear: async (m: unknown) => void heard.push(m) };
  const dash = { ...quiet(), state: () => demoState(NOW), setVisible() {} };
  for (const client of ["app", "vscode"] as const) {
    const surfaces = new FakePages();
    new DashboardPages(new FakeHost({ client }), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS, undefined, { rows: rows as never });
    const page = surfaces.open();
    page.say({ type: "settingRow", key: "phoneDevice", act: "load" });
    page.say({ type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest", extra: "dropped" });
    page.say({ type: "settingRow", key: "keyboardAnswers", act: "set", value: true });
    for (const odd of [{ type: "settingRow", key: "noSuchSetting", act: "load" }, { type: "settingRow", key: "phoneDevice", act: "run", id: "elsewhere" },
      { type: "settingRow", key: "keyboardAnswers", act: "set", value: "yes" }, { type: "settingRow", key: "phoneDevice", act: "drop" }, { type: "settingRow" }])
      page.say(odd);
  }
  assert.deepEqual(heard, [
    { type: "settingRow", key: "phoneDevice", act: "load" },
    { type: "settingRow", key: "phoneDevice", act: "run", id: "phoneTest" },
    { type: "settingRow", key: "keyboardAnswers", act: "set", value: true },
  ], "the app's three, as the core takes them; nothing from VS Code's page");
  // (no rows: nothing, no throw)
  const surfaces = new FakePages();
  new DashboardPages(new FakeHost({ client: "app" }), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS);
  surfaces.open().say({ type: "settingRow", key: "phoneDevice", act: "load" });
});

// The Accounts section (accounts.ts page; the app's settings page, and VS Code's Agents page): a page's accountsPage reaches
// the accounts, checked first, and the answer goes to that page alone
test("an accountsPage reaches the accounts, checked first, answered to its page", () => {
  const heard: unknown[] = [];
  const accounts = { page: async (m: unknown, tell: (m: unknown) => void) => {
    heard.push(m);
    tell({ type: "accountsPage", host: null, on: [], accounts: null, linked: false, canDefault: false, canCheck: true, busy: false });
  } };
  const dash = { ...quiet(), state: () => demoState(NOW), setVisible() {} };
  const asking: ReturnType<FakePages["open"]>[] = [];
  const others: ReturnType<FakePages["open"]>[] = [];
  for (const client of ["app", "vscode"] as const) {
    const surfaces = new FakePages();
    new DashboardPages(new FakeHost({ client }), surfaces, dash as never, {} as never, new FakeWindow(), SETTINGS, undefined, { accounts: accounts as never });
    const page = surfaces.open();
    others.push(surfaces.open());
    asking.push(page);
    page.say({ type: "accountsPage", act: "load", host: null });
    page.say({ type: "accountsPage", act: "logout", host: "lab", key: ".claude-work", extra: "dropped" });
    for (const odd of [{ type: "accountsPage", act: "drop", host: null, key: ".claude" }, { type: "accountsPage", act: "load" }, { type: "accountsPage" }])
      page.say(odd);
  }
  const two = [{ type: "accountsPage", act: "load", host: null }, { type: "accountsPage", act: "logout", host: "lab", key: ".claude-work" }];
  assert.deepEqual(heard, [...two, ...two], "the two, as the core takes them");
  assert.deepEqual(asking.map((p) => p.of("accountsPage").length), [2, 2], "answered to the page that asked");
  assert.deepEqual(others.map((p) => p.of("accountsPage").length), [0, 0], "and to no other");
});

// A tile asked again for a claude-acp chat, or for the Claude chat of its id: each by the profile the tile keeps
test("openPane with tile: a claude-acp chat and the Claude chat of its id each open as their own", () => {
  const demo = demoState(NOW);
  const groups = demo.status!.groups;
  const claude = groups[0].sessions[0];
  const id = claude.chatId || claude.sessionId;
  const agent = { ...claude, key: `acp||acp:claude-acp|${id}`, profileDir: "acp:claude-acp", entrypoint: "acp", name: "Its agent's" };
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...groups[0], id: "acp:claude-acp", sessions: [agent], recent: [], starred: [] }, ...groups] } };
  const { pages, receive } = setup(state, demoProjects(NOW), [], {}, { demoOnly: (() => false) as never });
  const opened: unknown[][] = [];
  pages.panes = { open: (...args: unknown[]) => void opened.push(args) } as never;
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", name: "Kept name", sessionId: id, chatId: id, profileDir: "acp:claude-acp" }, tile: true });
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", name: "Kept name", sessionId: id, chatId: id, profileDir: claude.profileDir }, tile: true });
  // (none named: a Claude chat's, as before agents; the agent's listed first is never it)
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", name: "Kept name", sessionId: id, chatId: id }, tile: true });
  assert.deepEqual(opened.splice(0), [[chatRefOf(agent), "chat", true, false], [chatRefOf(claude), "chat", true, false], [chatRefOf(claude), "chat", true, false]]);
  // a folder's name no list has (its account removed, renamed, hidden): the Claude chat of that id, as 1.32.0
  for (const profileDir of ["Claude Gone", ".claude-nobody", "ACP:gemini"])
    receive({ type: "openPane", chat: { key: "dir/old-key/chat", name: "Kept name", sessionId: id, chatId: id, profileDir }, tile: true });
  assert.deepEqual(opened.splice(0), [[chatRefOf(claude), "chat", true, false], [chatRefOf(claude), "chat", true, false], [chatRefOf(claude), "chat", true, false]]);
  // a profile that isn't one (an agent's malformed, a path), or an id that isn't one: nothing, not even
  // the chat of that id no list shows (bareTileChat: a kept tile has its name), which would be the Claude chat's
  for (const profileDir of ["acp:../x", "acp:", "/somewhere/else", 7])
    receive({ type: "openPane", chat: { key: "dir/old-key/chat", name: "Kept name", sessionId: id, chatId: id, profileDir }, tile: true });
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", name: "Kept name", sessionId: `${id}/x`, chatId: `${id}/x`, profileDir: "acp:claude-acp" }, tile: true });
  receive({ type: "openPane", chat: { key: "dir/old-key/chat", name: "Kept name", sessionId: "../x", chatId: "../x" }, tile: true });
  assert.deepEqual(opened, []);
});

// The profile a page or window names a chat by (a tile, the tray's chat): another agent's, as its ids go, or one of that
// machine's accounts' profiles (its folders' names, a row or not); none ("" or left out), or a folder's name no list has
// (an account removed, renamed, hidden: as 1.32.0 took it), is a Claude chat's (""); anything else, refused (null)
test("chatProfileOf: an agent's profile, a machine's account's, or a Claude chat's; nothing else", () => {
  const demo = demoState(NOW);
  const g = demo.status!.groups[0];
  // (an account's second folder, a row or not; one whose name has a "\\" in it, as a folder's may: the status's own)
  const state = { ...demo, status: { ...demo.status!, groups: [{ ...g, profileKeys: [...g.profileKeys, ".claude-second", "claude\\work"] }, ...demo.status!.groups.slice(1)] } };
  for (const [profile, host, want] of [
    ["claude\\work", "", "claude\\work"],
    [undefined, "", ""], ["", "", ""], ["acp:claude-acp", "", "acp:claude-acp"], ["acp:gemini", "build-box", "acp:gemini"], [g.chatProfile, "", g.chatProfile],
    [".claude-second", "", ".claude-second"], [".claude-nobody", "", ""], ["Claude Gone", "", ""], ["clâude", "", ""], ["ACP:gemini", "", ""],
    ["acp:../x", "", null], ["acp:", "", null], ["/somewhere/else", "", null], ["a\\b", "", null], ["..", "", null], [".", "", null], [7, "", null], [null, "", null],
  ] as [unknown, string, string | null][])
    assert.equal(chatProfileOf(state, host, profile), want, String(profile));
});
