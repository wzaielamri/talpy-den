// What a window shows of Talpy Den outside its pages, worked out from the state (no vscode): the status bar
// item's text and hover, the badge, the context keys its menus show by, the plans folders, and Talpy Chat's empty
// view. (How VS Code renders them, its icon font and its Markdown hover: vscode/test/statusBar.test.ts.)
//
// The status bar shows Talpy, held still in the panel icon's pose for the state, from the extension's own icon
// font. Its spinner ($(loading~spin)) had VS Code redraw the window 60 times a second while a chat worked:
// about 8% of a core, under other windows too (measured 2026-11-02).

import assert from "node:assert/strict";
import * as fs from "node:fs";
import { test } from "node:test";
import type { AccountShown } from "../src/accountSwitch";
import type { WindowFolder } from "../src/host";
import { settingsOf } from "../src/settings";
import { demoState } from "./support/claudeState";
import { statusBarText } from "../src/shared/model";
import type { Group, SessionState, ViewState } from "../src/shared/types";
import { statusBarView, trayChats, windowView } from "../src/windowView";
import { FakeHost } from "./fakeHost";
import { repoPath } from "./support/repo";

const NOW = 1_800_000_000_000;

function withStates(state: ViewState, to: SessionState[]): ViewState {
  const copy: ViewState = JSON.parse(JSON.stringify(state));
  let i = 0;
  for (const g of copy.status?.groups ?? []) {
    const n = Math.max(0, Math.min(g.sessions.length, to.length - i));
    g.sessions = g.sessions.slice(0, n).map((s) => ({ ...s, state: to[i++] }));
  }
  copy.hosts = [];
  return copy;
}

// A window's settings, none set, and no CLAUDE_CONFIG_DIR in its environment (whatever the tests run with)
function windowSettings() {
  const fake = new FakeHost();
  delete fake.environment.variables.CLAUDE_CONFIG_DIR;
  return { fake, settings: settingsOf(fake) };
}

test("the status bar shows Talpy still, never a spinner", () => {
  const text = (state: ViewState) => statusBarText(statusBarView(state, null, true));
  assert.match(text(withStates(demoState(NOW), ["working", "working", "idle"])), /^\$\(talpy-den-working\) 2( · \d+%)?$/);
  assert.match(text(withStates(demoState(NOW), ["waiting", "working"])), /^\$\(talpy-den-waiting\) 1( · \d+%)?$/);
  assert.match(text(withStates(demoState(NOW), [])), /^\$\(talpy-den-(idle|none)\)( \d+%)?$/);
  for (const file of [["windowView.ts"], ["shared", "model.ts"]]) // (the item's view, and its text)
    assert.doesNotMatch(fs.readFileSync(repoPath("core", "src", ...file), "utf8"), /~spin/);
});

// This computer's check failed and only its other agents' chats are listed (Status.agentsOnly): the hover says why, as
// it did without them; and, while the icon counts a chat (an agent's, an SSH host's), the summary of what it counts
test("the status bar's hover says why this computer's status is unavailable, then the chats its icon counts", () => {
  const state = withStates(demoState(NOW), ["waiting"]);
  const failed = { ...state, hosts: [], errorText: "Talpy Den's check failed.", status: { ...state.status!, agentsOnly: true } };
  const view = statusBarView(failed, null, true);
  assert.deepEqual([view.count, view.lines[0], view.lines[1]], [1, "Talpy Den's check failed.", "1 needs input"]);
  const none = withStates(demoState(NOW), []);
  assert.deepEqual(statusBarView({ ...none, hosts: [], errorText: "Talpy Den's check failed.", status: { ...none.status!, agentsOnly: true } }, null, true).lines,
                   ["Talpy Den's check failed."], "none counted: why alone");
  // (no status here at all, an SSH host's chat at work)
  const host = withStates(demoState(NOW), ["working"]);
  const onHost = { ...host, status: null, errorText: "Talpy Den's check failed.", hosts: [{ name: "lab", ok: true, error: "", result: host.status }] } as unknown as ViewState;
  assert.deepEqual(statusBarView(onHost, null, true).lines.slice(0, 2), ["Talpy Den's check failed.", "1 working"]);
  assert.notDeepEqual(statusBarView({ ...failed, status: state.status }, null, true).lines[0], "Talpy Den's check failed.", "its check's answer: its chats");
});

// One item, not two: with two or more accounts it names the one VS Code's
// Claude runs on, its 5-hour usage next to it; the hover links to switching
test("the status bar item names VS Code's Claude's account, with its usage, and links to switching it", () => {
  const state = withStates(demoState(NOW), ["waiting", "working"]);
  const own = state.status!.groups.find((g) => g.profileKeys.includes(".claude") && g.limits?.windows.length)!;
  assert.ok(own, "VS Code's Claude's account in the demo, with usage");
  const other: Group = { ...own, id: "work", name: "work", title: "work · Team", profileKeys: [".claude-work"], sessions: [], limits: null };
  state.status!.groups.push(other);
  const pct = `${Math.round(own.limits!.windows[0].pct)}%`;
  const shown: AccountShown = { name: own.name, group: own, tip: `VS Code's Claude runs on ${own.title}.`, link: "Change the Default Account…" };
  const bar = (s: ViewState, account: AccountShown | null) => statusBarView(s, account, true);
  let view = bar(state, shown);
  assert.equal(statusBarText(view), `$(talpy-den-waiting) 1 · ${own.name} ${pct}`);
  assert.deepEqual(view.account, { tip: `VS Code's Claude runs on ${own.title}.`, link: "Change the Default Account…" }, "the hover's one link");
  assert.equal(view.label, `Talpy Den: ${view.lines[0]}. VS Code's Claude runs on ${own.title}.`);
  // nothing working: Talpy, the account and its usage
  view = bar({ ...state, status: { ...state.status!, groups: state.status!.groups.map((g) => ({ ...g, sessions: [] })) } }, shown);
  assert.match(statusBarText(view), new RegExp(`^\\$\\(talpy-den-(idle|none)\\) ${own.name} \\d+%$`));
  // the usage shown is another account's (VS Code's has no numbers): it says whose
  assert.equal(statusBarText(bar(state, { ...shown, name: other.name, group: other })), `$(talpy-den-waiting) 1 · ${other.name} · ${own.name} ${pct}`);
  // one account: nothing to tell apart, no name, no link
  view = bar(state, null);
  assert.equal(statusBarText(view), `$(talpy-den-waiting) 1 · ${pct}`);
  assert.equal(view.account, undefined);
  // (and no usage where the settings say not to show it)
  assert.equal(statusBarText(statusBarView(state, null, false)), "$(talpy-den-waiting) 1");
});

// The account the item names and the usage next to it are one account's, whenever that account has numbers: the
// app names plain claude's account, which can be another than the one VS Code's Claude runs on (~/.claude a folder,
// VS Code on work); the usage is then plain claude's account's, not VS Code's. In VS Code the two are one account, and
// its words stay as they were (the test above)
test("the status item's usage is the named account's own, also where VS Code's Claude runs on another", () => {
  const state = withStates(demoState(NOW), ["waiting", "working"]);
  const vscodes = state.status!.groups.find((g) => g.profileKeys.includes(".claude") && g.limits?.windows.length)!;
  assert.equal(state.claudeCode.profileKey, ".claude", "VS Code's Claude runs on the demo's own account");
  const plain: Group = {
    ...vscodes, id: "work", name: "work", title: "work · Team", profileKeys: [".claude-work"], sessions: [],
    limits: { ...vscodes.limits!, windows: vscodes.limits!.windows.map((w) => ({ ...w, pct: 17 })) },
  };
  state.status!.groups.push(plain);
  const named: AccountShown = { name: plain.name, group: plain, tip: `Plain claude runs on ${plain.title} (~/.claude), the default account.`, link: "Change the Default Account…" };
  const view = statusBarView(state, named, true);
  assert.equal(statusBarText(view), "$(talpy-den-waiting) 1 · work 17%");
  assert.equal(view.label, `Talpy Den: ${view.lines[0]}. ${named.tip}`);
  // (with no numbers of its own, the usage is another account's, and says whose: as before)
  plain.limits = null;
  const bare = statusBarView(state, named, true);
  assert.equal(statusBarText(bare), `$(talpy-den-waiting) 1 · work · ${vscodes.name} ${Math.round(vscodes.limits!.windows[0].pct)}%`);
});

// A chat that needs you: the item on the warning colour; otherwise a 5-hour usage of 90% or more in the error
// colour. The hover: the summary and each account's limits, or why there's no status; the demo says it's one
test("the status bar's colours, and its hover's lines", () => {
  const waiting = statusBarView(withStates(demoState(NOW), ["waiting", "working"]), null, true);
  assert.deepEqual([waiting.overall, waiting.count, waiting.warning, waiting.usageHigh, waiting.demo], ["waiting", 1, true, false, true]);
  const high = demoState(NOW);
  high.status!.groups[0].limits!.windows[0].pct = 93;
  const working = statusBarView(withStates(high, ["working"]), null, true);
  assert.deepEqual([working.overall, working.warning, working.usageHigh, working.tail], ["working", false, true, "93%"]);
  assert.equal(statusBarView(withStates(high, ["working"]), null, false).usageHigh, false, "no usage shown: no colour for it");
  assert.equal(statusBarView(withStates(high, ["waiting"]), null, true).usageHigh, false, "the warning colour first");
  assert.deepEqual(working.lines.slice(1), ["personal · Max: 5h 93% · 7d 41%"]);
  const none = statusBarView({ ...demoState(NOW), status: null, hosts: [], demo: false, errorText: "Couldn't read the chats: no python3" }, null, true);
  assert.deepEqual([none.overall, none.count, none.demo, none.lines, none.label],
    ["none", 0, false, ["Couldn't read the chats: no python3"], "Talpy Den: Couldn't read the chats: no python3"]);
});

// (Go to the Chat That Needs You shows in the view's ⋯ menu only while one does; Show Hidden … Again only when
// something of that kind is hidden here or on a host shown)
test("needsYou and hidden.<kind> follow the state", () => {
  const { settings } = windowSettings();
  const context = (state: ViewState) => windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), []).context;
  assert.deepEqual(context(withStates(demoState(NOW), ["waiting", "working"])), {
    "talpyDen.needsYou": true, "talpyDen.talpyLevel": "playful", "talpyDen.hidden.chats": false, "talpyDen.hidden.plans": false,
    "talpyDen.hidden.memories": false, "talpyDen.hidden.projects": false, "talpyDen.canHideThisComputer": false,
    "talpyDen.thisComputerHidden": false, "talpyDen.planFolders": [], "talpyDen.noClaude": false,
  });
  const hidden = withStates(demoState(NOW), ["working"]);
  hidden.status!.dismissed = 2;
  const host = structuredClone(demoState(NOW).hosts[0]);
  host.result = { ...host.result!, groups: [], hiddenProjects: 1 };
  hidden.hosts = [host];
  assert.deepEqual(context(hidden), {
    "talpyDen.needsYou": false, "talpyDen.talpyLevel": "playful", "talpyDen.hidden.chats": true, "talpyDen.hidden.plans": false,
    "talpyDen.hidden.memories": false, "talpyDen.hidden.projects": true, "talpyDen.canHideThisComputer": false,
    "talpyDen.thisComputerHidden": false, "talpyDen.planFolders": [], "talpyDen.noClaude": false,
  });
});

// Hide This Computer in the view's ⋯ menu only while an SSH host or a container shows and this computer does too (not
// in the demo); Show This Computer while it's hidden. Hidden, what's hidden on this computer has no Show Hidden … Again
test("canHideThisComputer and thisComputerHidden follow the state; hidden, this computer's hidden things don't count", () => {
  const { settings } = windowSettings();
  const context = (state: ViewState) => windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), []).context;
  const keys = (state: ViewState) => {
    const c = context(state);
    return [c["talpyDen.canHideThisComputer"], c["talpyDen.thisComputerHidden"], c["talpyDen.hidden.chats"]];
  };
  const real: ViewState = { ...withStates(demoState(NOW), ["working"]), demo: false };
  real.status!.dismissed = 2;
  assert.deepEqual(keys(real), [false, false, true], "no host shown: nothing to hide it for");
  const host = structuredClone(demoState(NOW).hosts[0]);
  host.result = { ...host.result!, groups: [] };
  const withHost: ViewState = { ...real, hosts: [host] };
  assert.deepEqual(keys(withHost), [true, false, true]);
  assert.deepEqual(keys({ ...withHost, thisComputerHidden: true }), [false, true, false], "its 2 hidden chats aren't offered");
  assert.deepEqual(keys({ ...withHost, demo: true }), [false, false, true], "not in the demo");
});

// Set Up Claude's Plan Usage Bars… in the view's menu (talpyDen.usageBarsWanted): said once the window's machine's status is
// known, by usageBarsWanted at the status's time (an SSH host's in its window); not for the demo's made-up accounts
test("usageBarsWanted says whether an account of the window's machine has no plan usage or old numbers", () => {
  const { settings, fake } = windowSettings();
  const real = (state: ViewState): ViewState => ({ ...state, demo: false });
  const said = (state: ViewState, host?: string) => windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), [], host).context["talpyDen.usageBarsWanted"];
  const state = real(withStates(demoState(NOW), ["working"]));
  const status = state.status!;
  const fresh = status.groups.map((g) => ({ ...g, plan: "Pro", loggedOut: false, limitsHidden: false, usageFetchAt: null,
    limits: { updatedAt: status.generatedAt - 60_000, windows: [{ key: "five_hour", label: "5h", pct: 10, resetsAt: NOW, reset: false }] } }) as Group);
  assert.equal(said({ ...state, status: { ...status, groups: fresh } }), false);
  const none = fresh.map((g, i) => (i === 0 ? { ...g, limits: null } : g));
  assert.equal(said({ ...state, status: { ...status, groups: none } }), true, "an account with none");
  // old while a chat works: by the setting's minutes
  const old = fresh.map((g) => ({ ...g, limits: { ...g.limits!, updatedAt: status.generatedAt - 8 * 60_000 } }));
  assert.equal(said({ ...state, status: { ...status, groups: old } }), true, "8 minutes old while a chat works");
  fake.set("usageRefreshMinutes", 10);
  assert.equal(said({ ...state, status: { ...status, groups: old } }), false, "under the setting's 10");
  fake.set("usageRefreshMinutes", undefined);
  // not said before the status, nor for the demo
  assert.equal("talpyDen.usageBarsWanted" in windowView({ ...state, status: null }, { finished: 0, waiting: 0 }, null, settings, new Set(), []).context, false);
  assert.equal(said({ ...state, demo: true, status: { ...status, groups: none } }), undefined);
  // an SSH host's window: the host's accounts
  const host = { name: "lab", result: { ...status, groups: none } } as unknown as ViewState["hosts"][number];
  assert.equal(said({ ...state, status: { ...status, groups: fresh }, hosts: [host] }, "lab"), true);
});

// Whether the window's machine has Claude at all (talpyDen.claudeHere: the app's first start asks nothing about Claude's
// with none): an account, one you hid, or its command, not signed in yet
test("claudeHere says whether the machine has a Claude account, a hidden one or its command", () => {
  const { settings } = windowSettings();
  const state = { ...withStates(demoState(NOW), []), demo: false };
  const said = (more: object) => windowView({ ...state, status: { ...state.status!, groups: [], hiddenGroups: [], cli: { ...state.status!.cli!, installed: false }, ...more } },
    { finished: 0, waiting: 0 }, null, settings, new Set(), []).context["talpyDen.claudeHere"];
  assert.deepEqual([said({}), said({ groups: state.status!.groups }), said({ hiddenGroups: [state.status!.groups[0]] }), said({ cli: { ...state.status!.cli!, installed: true } })],
                   [false, true, true, true]);
});

// Open Usage Page on claude.ai, in the menus, is left out with Claude on no machine shown (talpyDen.noClaude), known
// once a check has answered
test("noClaude: no machine shown has Claude", () => {
  const { settings } = windowSettings();
  const state = { ...withStates(demoState(NOW), []), demo: false };
  const none = { ...state.status!, groups: [], hiddenGroups: [], cli: { ...state.status!.cli!, installed: false } };
  const said = (status: ViewState["status"], ...hosts: object[]) => windowView({ ...state, status, hosts: hosts.map((result) => ({ name: "lab", result })) as unknown as ViewState["hosts"] },
    { finished: 0, waiting: 0 }, null, settings, new Set(), []).context["talpyDen.noClaude"];
  assert.deepEqual([said(none), said(state.status), said(none, none), said(none, state.status!)], [true, false, true, false]);
  assert.deepEqual([said(null), said({ ...none, agentsOnly: true })], [false, false], "not known yet");
});

// The Activity Bar badge: the chats that need you, then the ones that finished unseen (the view's own badgeOf)
test("the badge counts the chats that need you and those that finished unseen", () => {
  const { settings } = windowSettings();
  assert.deepEqual(windowView(withStates(demoState(NOW), ["waiting", "working"]), { finished: 3, waiting: 0 }, null, settings, new Set(), []).badge, { waiting: 1, finished: 3 });
  assert.deepEqual(windowView(withStates(demoState(NOW), []), { finished: 0, waiting: 0 }, null, settings, new Set(), []).badge, { waiting: 0, finished: 0 });
});

// The app's tray icon blinks for the chats that began to need you unseen, unless its setting (trayBlink) is off
test("the tray's blink: the chats that began to need you unseen, and whether it's on", () => {
  const { fake, settings } = windowSettings();
  const state = withStates(demoState(NOW), ["waiting", "waiting"]);
  assert.deepEqual(windowView(state, { finished: 0, waiting: 2, finishes: 3 }, null, settings, new Set(), []).blink, { unseen: 2, finishes: 3, on: true });
  fake.values.set("trayBlink", false);
  assert.deepEqual(windowView(state, { finished: 0, waiting: 2 }, null, settings, new Set(), []).blink, { unseen: 2, finishes: 0, on: false });
});

// Send Feedback's button on a plan's file: plans in ~/.claude*, in talpyDen.extraConfigDirs' folders (and the
// window's CLAUDE_CONFIG_DIR) and in the projects' plans folders listed; their files take comments too
test("planFolders lists the plans folders of the extra config dirs and the projects", () => {
  const { fake, settings } = windowSettings();
  fake.values.set("extraConfigDirs", ["/data/claude-alt", "/data/claude-alt"]);
  const plans = new Set(["/w/app/.claude/plans/a.md", "/w/app/.claude/plans/b.md", "/w/api/docs/plans/c.md"]);
  let view = windowView(demoState(NOW), { finished: 0, waiting: 0 }, null, settings, plans, []);
  assert.deepEqual(view.context["talpyDen.planFolders"], ["/data/claude-alt/plans", "/w/app/.claude/plans", "/w/api/docs/plans"]);
  assert.deepEqual(view.planFiles, ["/w/app/.claude/plans/a.md", "/w/app/.claude/plans/b.md", "/w/api/docs/plans/c.md"]);
  fake.environment.variables.CLAUDE_CONFIG_DIR = "/data/claude-own";
  view = windowView(demoState(NOW), { finished: 0, waiting: 0 }, null, settings, new Set(), []);
  assert.deepEqual(view.context["talpyDen.planFolders"], ["/data/claude-own/plans", "/data/claude-alt/plans"]);
  assert.deepEqual(view.planFiles, []);
});

// Talpy Chat's view with no chat in it: a new chat in each folder this window has open, on the default account
// of their machine (named when it has more), or any other; a Remote-SSH window's are the host's
test("the empty chat view offers the window's folders on its machine's default account", () => {
  const { settings } = windowSettings();
  const folders: WindowFolder[] = [
    { name: "talpy-den", path: "/home/me/repos/talpy-den", remote: false, uri: "file:///home/me/repos/talpy-den" },
    { name: "api", path: "/srv/api", remote: true, uri: "vscode-remote://ssh-remote%2Bbuild-server/srv/api" },
  ];
  const state = demoState(NOW);
  const personal = state.status!.groups[0];
  // one account here: not named
  assert.deepEqual(windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), folders).emptyChat,
    { folders: [{ uri: "file:///home/me/repos/talpy-den", name: "talpy-den", path: "/home/me/repos/talpy-den" }], account: undefined });
  // two: the default one, named
  state.status!.groups.push({ ...personal, id: "work", title: "work · Team", profileKeys: [".claude-work"], defaultHere: true, sessions: [] });
  assert.deepEqual(windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), folders).emptyChat.account, "work · Team");
  // a window on build-server: its folders there, on its account
  const remote = windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), folders, "build-server");
  assert.equal(remote.currentHost, "build-server");
  assert.deepEqual(remote.emptyChat, { folders: [{ uri: "vscode-remote://ssh-remote%2Bbuild-server/srv/api", name: "api", path: "build-server:/srv/api" }],
                                       account: undefined });
  // (no folder open: New Chat… only)
  assert.deepEqual(windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), []).emptyChat.folders, []);
});

// The tray's menu: the chats that need you (the one waiting longest first), then those at work, ten at most
test("the tray's chats: the ones that need you, then those at work, ten at most, each with its colour", () => {
  const { settings } = windowSettings();
  const chats = (state: ViewState) => windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), []).chats;
  const base = withStates(demoState(NOW), ["working", "waiting", "idle"]);
  base.status!.marks = []; // (the demo has some)
  const group = base.status!.groups.find((g) => g.sessions.length)!;
  const [a, b, c] = group.sessions;
  assert.deepEqual(chats(base).map((t) => [t.name, t.state, t.color]), [[b.name, "waiting", null], [a.name, "working", null]], "idle ones are left out");
  assert.equal(chats(base)[0].ref.key, b.key);
  // (colours: the marks')
  base.status!.marks = [{ chat: b.chatId || b.sessionId, color: "red" }];
  assert.deepEqual(chats(base).map((t) => t.color), ["red", null]);
  // (the one waiting longest first)
  const late = { ...b, key: "late", sessionId: "late", chatId: "late", name: "Late", since: 5000 };
  const early = { ...b, key: "early", sessionId: "early", chatId: "early", name: "Early", since: 1000 };
  group.sessions = [a, late, early];
  assert.deepEqual(chats(base).map((t) => t.name), ["Early", "Late", a.name]);
  // (ten at most: the ones that need you first)
  const many = (state: "waiting" | "working", n: number) =>
    Array.from({ length: n }, (_, i) => ({ ...a, key: `${state}${i}`, sessionId: `${state}${i}`, chatId: `${state}${i}`, name: `${state} ${i}`, state, since: i }));
  // (those at work: the one working longest first, as the Focus view)
  group.sessions = [{ ...a, name: "New", key: "n", sessionId: "n", chatId: "n", since: 900 }, { ...a, name: "Old", key: "o", sessionId: "o", chatId: "o", since: 100 }];
  assert.deepEqual(chats(base).map((t) => t.name), ["Old", "New"]);
  group.sessions = [...many("working", 8), ...many("waiting", 4)];
  const ten = chats(base);
  assert.deepEqual([ten.length, ten.filter((t) => t.state === "waiting").length, ten.slice(0, 4).every((t) => t.state === "waiting")], [10, 4, true]);
  assert.equal(trayChats(base, 3).length, 3);
  assert.deepEqual(chats(withStates(demoState(NOW), ["idle"])), []);
  // (a name of spaces alone: its id's start, as a chat with no name)
  group.sessions = [{ ...a, key: "blank", sessionId: "abcdef0123456789", chatId: "abcdef0123456789", name: "   " }];
  assert.deepEqual(chats(base).map((t) => t.name), ["abcdef01"]);
  void c;
});

// The tray's menu, the Plasma widget's right-click items: Show Hidden … Again for each kind with some hidden
// (here or on a host shown), the games with the pets shown and Talpy playful, his level with the pets shown, and the Default Account radios as the widget's defaultChoices (canDefault, two accounts or more, each logged in
// with a folder of its own; listed when more than one is), never the demo's
test("the tray's menu: hidden counts, games with pets and playful, accounts only when more than one can be the default", () => {
  const { fake, settings } = windowSettings();
  const menu = (state: ViewState) => windowView(state, { finished: 0, waiting: 0 }, null, settings, new Set(), []).menu;
  // the demo: nothing hidden, the pets and their games, no account to pick (made up)
  assert.deepEqual(menu(demoState(NOW)), { hidden: [], games: ["peekaboo", "run", "dig"], level: "playful", accounts: [] });
  // (the pets' settings as the state has them, read when it was made: the settings aren't read again)
  const pets = (on: Partial<ViewState["settings"]>) => { const s = demoState(NOW); return { ...s, settings: { ...s.settings, ...on } }; };
  for (const level of ["quiet", "still"] as const) {
    assert.deepEqual([menu(pets({ talpyLevel: level })).games, menu(pets({ talpyLevel: level })).level], [[], level], `${level}: no games`);
  }
  assert.deepEqual([menu(pets({ showPet: false })).games, menu(pets({ showPet: false })).level], [[], null], "no pets: neither");
  fake.values.set("showPet", false);
  fake.values.set("talpyLevel", "still");
  assert.deepEqual(menu(demoState(NOW)), { hidden: [], games: ["peekaboo", "run", "dig"], level: "playful", accounts: [] }, "the state's, not the settings'");
  fake.values.delete("showPet");
  fake.values.delete("talpyLevel");
  // what's hidden, here and on a host shown, in the kinds' order; none of a kind: not listed
  const hidden = withStates(demoState(NOW), ["working"]);
  Object.assign(hidden.status!, { dismissed: 2, hiddenMemories: 1 });
  const host = structuredClone(demoState(NOW).hosts[0]);
  host.result = { ...host.result!, groups: [], dismissed: 1, hiddenProjects: 4 };
  hidden.hosts = [host];
  assert.deepEqual(menu(hidden).hidden, [{ kind: "chats", count: 3 }, { kind: "memories", count: 1 }, { kind: "projects", count: 4 }]);
  // two accounts that can be the default: both, the default one marked
  const two = withStates(demoState(NOW), ["working"]);
  two.demo = false;
  const personal = two.status!.groups[0];
  const work: Group = { ...personal, id: "work", name: "work", title: "work · Team", profileKeys: [".claude-work"], chatProfile: ".claude-work", defaultHere: true,
                        sessions: [] };
  two.status!.groups.push(work);
  two.status!.canDefault = true;
  assert.deepEqual(menu(two).accounts, [{ profile: ".claude", title: "personal · Max", isDefault: false }, { profile: ".claude-work", title: "work · Team", isDefault: true }]);
  // (nothing it could point elsewhere: none, as the widget's)
  two.status!.canDefault = false;
  assert.deepEqual(menu(two).accounts, []);
  two.status!.canDefault = true;
  // (one logged out, or with no folder of its own: left out, and the one left is none to pick)
  work.loggedOut = true;
  assert.deepEqual(menu(two).accounts, []);
  work.loggedOut = false;
  work.chatProfile = "";
  assert.deepEqual(menu(two).accounts, []);
  work.chatProfile = ".claude-work";
  // (the demo's made-up accounts: never)
  assert.deepEqual(menu({ ...two, demo: true }).accounts, []);
  // (a host's accounts aren't this computer's to make the default)
  const onHost = withStates(demoState(NOW), ["working"]);
  onHost.demo = false;
  onHost.status!.canDefault = true;
  const lab = structuredClone(demoState(NOW).hosts[0]);
  lab.result = { ...lab.result!, groups: [work] };
  onHost.hosts = [lab];
  assert.deepEqual(menu(onHost).accounts, []);
});
