import assert from "node:assert/strict";
import { test } from "node:test";
import { demoProjects } from "../src/shared/demo";
import { demoState } from "./support/claudeState";
import { chatMenuFacts } from "../src/shared/chatMenu";
import { CHAT_COLORS, type ChatMark, type Group, type HostState, type LimitWindow, type RecentChat, type Session, type Status, type ViewState } from "../src/shared/types";
import {
  chatsGoOn,
  highUsage,
  chatIdKey,
  chatMark,
  markIdOf,
  placeKeyOf,
  placeOfKey,
  clockText,
  dateText,
  chatsNeedingYou,
  colorName,
  colorShown,
  colorVar,
  focusNeedsText,
  findProjectChat,
  movedText,
  findProjectMemory,
  findProjectPlan,
  folderIn,
  groupOfProfile,
  listedChats,
  moreText,
  moreTitle,
  pagedTitle,
  pageSizeOf,
  openChatsByProject,
  projectLists,
  recentPage,
  accountNameProblem,
  agentDetailKey,
  agentRunTitle,
  agentSummary,
  nextBest,
  agentFirstStartText,
  agentStatusText,
  ranFor,
  agentContextText,
  allGroups,
  claudeCodeGroup,
  countStates,
  findChatRef,
  focusLists,
  duration,
  formatTokens,
  moveTargets,
  headlineText,
  heroWaiting,
  checkAnswered,
  hereChecked,
  heroMood,
  limitReset,
  machineStatus,
  overallState,
  panelWindow,
  tooltipLines,
  petKeyOf,
  planUsageText,
  resetText,
  setClock,
  shareAccounts,
  shareUsage,
  dashboardState,
  runsHere,
  shellQuote,
  toLocalClock,
  stateText,
  summaryParts,
  summaryText,
  usageBarsWanted,
  usageCameIn,
  USAGE_WAIT_MS,
  shortLine,
} from "../src/shared/model";

const NOW = 1_800_000_000_000;

test("hosts' accounts come after this computer's, marked with their host", () => {
  const s = demoState(NOW);
  const groups = allGroups(s.status, s.hosts);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].host, undefined);
  assert.equal(groups[1].host, "build-server");
});

test("counts, overall state, headline and mood follow the most urgent chat", () => {
  const s = demoState(NOW);
  const groups = allGroups(s.status, s.hosts);
  const counts = countStates(groups);
  assert.deepEqual(counts, { waiting: 1, working: 2, idle: 0, done: 1, limit: 1 }); // (the idle one waits for its usage limit)
  assert.equal(overallState(groups, counts), "waiting");
  assert.equal(headlineText(s, counts), "1 chat needs you");
  assert.equal(heroMood(s, "waiting", groups), "needs");
  assert.equal(heroMood(s, "working", groups), "agents"); // a demo chat runs subagents
  assert.equal(summaryText(counts), "1 needs input · 2 working · 1 at the usage limit · 1 done");
  // (narrow: each count with its state's dot, the most urgent first; a usage limit's red, as its rows')
  assert.deepEqual(summaryParts(counts).map((p) => [p.state, p.n]), [["waiting", 1], ["working", 2], ["failed", 1], ["done", 1]]);
  assert.equal(heroMood({ status: null, errorText: "" }, "none", []), "loading");
  assert.equal(heroMood({ status: null, errorText: "broken" }, "none", []), "error");
});

test("the focus view lists what waits for you, what finished that you haven't opened and what works; the rest counted", () => {
  const s = demoState(NOW);
  const groups = allGroups(s.status, s.hosts);
  const lists = focusLists(groups);
  assert.deepEqual(lists.needs.map((i) => i.session.state), ["waiting"]);
  assert.equal(lists.working.length, 2);
  assert.ok(lists.working.every((i, k) => k === 0 || (lists.working[k - 1].session.since ?? 0) <= (i.session.since ?? 0)));
  assert.equal(lists.rest.limit, 1);
  assert.equal(lists.needs.length + lists.working.length + lists.finished.length + lists.rest.idle + lists.rest.done + lists.rest.limit,
    countStates(groups).waiting + countStates(groups).working + countStates(groups).idle + countStates(groups).done + countStates(groups).limit);
  // a chat that finished a turn you haven't opened is listed (a failed one
  // too, as in the widget), however long ago; once opened, it's only counted
  const g = groups.find((x) => x.sessions.some((y) => y.state === "done"))!;
  const done = g.sessions.find((x) => x.state === "done")!;
  const unopened = focusLists(groups, [petKeyOf(done, g.host)]);
  assert.deepEqual(unopened.finished.map((i) => i.session), [done]);
  assert.equal(unopened.rest.done, lists.rest.done - 1);
  assert.deepEqual(focusLists(groups, ["ssh:gone|.claude/nothing"]).finished, []);
  // a chat listed twice (a shared chat) counts once
  const twice = focusLists([...groups, groups[0]]);
  assert.equal(twice.needs.length + twice.working.length, lists.needs.length + lists.working.length);
  assert.deepEqual(countStates([...groups, groups[0]]), countStates(groups));
  // open on two accounts, by its most urgent row
  const open = groups.flatMap((x) => x.sessions).find((x) => x.state === "waiting")!;
  const other = { ...groups[0], id: "other", host: undefined, sessions: [{ ...open, profileDir: ".claude-other", state: "working" as const }] };
  assert.deepEqual(countStates([other, { ...other, sessions: [open] }]), { waiting: 1, working: 0, idle: 0, done: 0, limit: 0 });
});

// Before this computer's check answers, or while it fails, the dashboard lists its other agents' chats alone
// (Status.agentsOnly): that's no answer of the check's, so Claude's headline, mood and summary say as before what
// they said without one; a host's chats are an answer
test("this computer's agents' chats alone aren't its check's answer: still Status unavailable, or still looking", () => {
  const base = demoState(NOW).status!;
  const waiting = { ...base.groups[0].sessions[0], state: "waiting" as const, entrypoint: "acp" };
  const status: Status = { ...base, agentsOnly: true, groups: [{ ...base.groups[0], id: "acp:gemini@", agent: "acp:gemini", sessions: [waiting] }] };
  const groups = allGroups(status, []);
  const counts = countStates(groups);
  assert.deepEqual([hereChecked(status), checkAnswered(status, groups), hereChecked(base), hereChecked(null)], [false, false, true, false]);
  assert.equal(headlineText({ status, errorText: "Talpy Den's check failed." }, counts), "Status unavailable");
  assert.equal(heroMood({ status, errorText: "Talpy Den's check failed." }, "waiting", groups), "error");
  assert.equal(headlineText({ status, errorText: "" }, counts), "Looking for your chats…");
  assert.equal(heroMood({ status, errorText: "" }, "waiting", groups), "loading");
  // (a host answered: its chats count, as before)
  const withHost = [...groups, { ...base.groups[0], host: "lab" }];
  assert.equal(checkAnswered(status, withHost), true);
  assert.equal(headlineText({ status, errorText: "Talpy Den's check failed." }, countStates(withHost), true), "2 chats need you");
  assert.equal(heroMood({ status, errorText: "Talpy Den's check failed." }, "waiting", withHost), "needs");
  // the hero's headline is a button to the chat that waits longest only once a check answered (it says so then)
  assert.deepEqual([heroWaiting(status, groups), heroWaiting(status, withHost)?.session.key], [null, waiting.key]);
});

test("a chat moves between the accounts of its own machine: this computer's or its SSH host's", () => {
  const s = demoState(NOW);
  const host = s.hosts[0];
  assert.equal(machineStatus(s), s.status);
  assert.equal(machineStatus(s, host.name), host.result);
  assert.equal(machineStatus(s, "nowhere"), undefined);
  const two = (status: typeof s.status) => ({
    ...status!,
    canShare: true,
    groups: [{ ...status!.groups[0], shareProfile: ".claude" }, { ...status!.groups[0], id: "w", shareProfile: ".claude-work" }],
  });
  const shared = { ...s, hosts: [{ ...host, result: two(host.result) }] };
  assert.deepEqual(shareAccounts(machineStatus(shared, host.name)).map((g) => g.shareProfile), [".claude", ".claude-work"]);
  assert.deepEqual(shareAccounts(machineStatus(shared)), []); // the demo's own computer can't share
  assert.deepEqual(shareAccounts({ ...two(host.result), canShare: false }), []);
  assert.deepEqual(shareAccounts(null), []);
});

test("finished jobs without a process don't count as running", () => {
  const s = demoState(NOW);
  const g = { ...s.status!.groups[0], sessions: s.status!.groups[0].sessions.filter((x) => x.state === "done") };
  const counts = countStates([g]);
  assert.equal(overallState([g], counts), "none");
  assert.equal(headlineText(s, counts), "1 finished chat to look at");
});

test("the status bar shows the 5-hour usage of the account with an active chat", () => {
  const s = demoState(NOW);
  const best = panelWindow(allGroups(s.status, s.hosts));
  assert.equal(best?.window.key, "five_hour");
  assert.equal(best?.group.id, "demo-personal"); // active, and fresher than the host's
});

// An account with its 5-hour usage as of updatedAt (and an active chat)
function account(id: string, pct: number, updatedAt: number, extra: Partial<Group> = {}): Group {
  return { id, name: id, title: id, plan: null, profiles: [id], profileKeys: [`.claude-${id}`], sessions: [],
           limits: { updatedAt, windows: [{ key: "five_hour", label: "5h", pct, resetsAt: NOW + 3600_000, reset: false }] },
           chatProfile: `.claude-${id}`, shareProfile: null, projects: [], sharedHere: [], recent: [], ...extra } as Group;
}

function machine(groups: Group[]): Status {
  return { ok: true, generatedAt: NOW, overall: "none", counts: { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 }, groups, dismissed: 0, canShare: false, errors: [] };
}

function host(name: string, groups: Group[], current = false): HostState {
  return { name, loading: false, ok: true, error: "", result: machine(groups), updatedAt: NOW, current };
}

test("a plan window at 90% or more is said once, whichever agent's it is, and not once it has reset", () => {
  const windows = (...w: object[]) => ({ limits: { updatedAt: NOW, windows: w.map((x) => ({ resetsAt: NOW + 3600_000, reset: false, ...x })) as LimitWindow[] } });
  const copilot = { id: "gc", agent: "acp:github-copilot-cli", agentName: "GitHub Copilot", name: "GitHub Copilot" } as Partial<Group>;
  const said = (...groups: Group[]) => highUsage(groups, NOW).map((w) => w.text);
  assert.deepEqual(said(
    account("work", 0, NOW, windows({ key: "five_hour", label: "5h", pct: 92.4 }, { key: "seven_day_opus", label: "7d Opus", pct: 100 }, { key: "seven_day", label: "7d", pct: 89 })),
    account("gc", 0, NOW, { ...copilot, ...windows({ key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: 95 }) }),
    account("work", 91, NOW, { host: "lab" }),
  ), ["Claude: 92% of the 5-hour limit used", "Claude: 100% of the 7-day Opus limit used", "GitHub Copilot: 95% of the AI credits used"], "the same account on a host isn't said again");
  // (what Copilot counts, on a plan of premium requests or of chat messages alone)
  assert.deepEqual([["Requests", "premium requests"], ["Messages", "chat messages"]].flatMap(([label, unit]) => said(account("gc", 0, NOW, { ...copilot, ...windows({ key: "chat", label, unit, pct: 95 }) }))),
    ["GitHub Copilot: 95% of the premium requests used", "GitHub Copilot: 95% of the chat messages used"]);
  // (the same warning once a host's other account gives this one its name: it isn't said a second time)
  const work = account("work", 92, NOW), keys = (...groups: Group[]) => highUsage(groups, NOW).map((w) => [w.key, w.text]);
  const [[alone, short]] = keys(work), [[named, long]] = keys(work, account("team", 10, NOW, { host: "lab" }));
  assert.deepEqual([alone === named, short, long], [true, "Claude: 92% of the 5-hour limit used", "Claude (work): 92% of the 5-hour limit used"]);
  assert.deepEqual(said(account("work", 0, NOW, windows({ key: "five_hour", label: "5h", pct: 95, reset: true }, { key: "seven_day", label: "7d", pct: 95, resetsAt: NOW - 1 }))), []);
});

test("an account on this computer and on hosts shows its plan usage once, the newest numbers", () => {
  const status = machine([account("work", 80, NOW - 60_000), account("personal", 40, NOW - 9 * 60_000)]);
  const hosts = [host("lab", [account("work", 70, NOW - 3600_000), account("personal", 55, NOW - 30_000)]),
                 host("gpu", [account("team", 10, NOW), account("work", 90, NOW - 120_000)])];
  const shown = shareUsage(status, hosts, "once");
  const [work, personal] = shown.status!.groups;
  assert.equal(work.limits!.windows[0].pct, 80); // its own, the newest
  assert.equal(work.limitsFrom, undefined);
  assert.equal(personal.limits!.windows[0].pct, 55); // lab's, newer than its own
  assert.equal(personal.limitsFrom, "lab");
  const [labWork, labPersonal] = shown.hosts[0].result!.groups;
  assert.ok(labWork.limitsHidden && labWork.limits === null);
  assert.ok(labPersonal.limitsHidden && labPersonal.limits === null);
  const [team, gpuWork] = shown.hosts[1].result!.groups;
  assert.equal(team.limits!.windows[0].pct, 10); // only on gpu: shown there
  assert.ok(!team.limitsHidden);
  assert.ok(gpuWork.limitsHidden);
  assert.equal(status.groups[1].limits!.windows[0].pct, 40); // (the answers themselves stay as they were)
});

// Hide This Computer: an account on this computer and on a host shows its usage on the host's, this computer's
// account (its running chats' head, if any) then names where the numbers are
test("this computer hidden: an account it shares with a host shows its usage there", () => {
  const status = machine([account("work", 80, NOW)]);
  const hosts = [host("lab", [account("work", 70, NOW - 3600_000)])];
  const shown = shareUsage(status, hosts, "once", true);
  const labWork = shown.hosts[0].result!.groups[0];
  assert.ok(!labWork.limitsHidden);
  assert.deepEqual([labWork.limits!.windows[0].pct, labWork.limitsFrom], [80, ""], "this computer's newer numbers, on lab");
  assert.ok(shareUsage(status, hosts, "once").hosts[0].result!.groups[0].limitsHidden, "shown: on this computer's, as before");
  // once: this computer's copy has no numbers of its own then, as a host's copy; the status bar's account
  // still finds them by its id ("work 80%")
  const here = shown.status!.groups[0];
  assert.deepEqual([here.limits, here.limitsHidden, here.accountLimits?.windows[0].pct], [null, true, 80]);
  const groups = allGroups(shown.status, shown.hosts);
  assert.deepEqual(tooltipLines(groups, countStates(groups), shown.hosts).slice(1), ["lab: work: 5h 80%"]);
  // a machine that couldn't be checked: why, as the dashboard has it
  const down = (name: string, why: Partial<HostState>) => ({ name, ok: false, error: "x", result: null, ...why }) as HostState;
  assert.deepEqual(tooltipLines([], countStates([]), [down("docker:web", { stopped: true }), down("lab", { login: true }), down("far", { unreachable: true }), down("old", {})]).slice(1),
                   ["web: stopped", "lab: log in to check it", "far: not reachable", "old: couldn't be checked"]);
  assert.equal(panelWindow(groups, here.id)?.window.pct, 80);
  // (no usage on hosts: this computer's copy shows it, as when shown)
  const none = shareUsage(status, hosts, "none", true);
  assert.deepEqual([none.status!.groups[0].limits?.windows[0].pct, none.hosts[0].result!.groups[0].limitsHidden], [80, true]);
});

// The chats of this computer that still show while it's hidden: open in Claude (a process), at work or waiting, or
// finished with a turn you haven't opened; the pages get those alone, the dashboard's state stays whole
test("this computer hidden: its pages get the chats that run alone, with nothing else of it", () => {
  const chat = (id: string, extra: Partial<Session>) => ({ sessionId: id, chatId: id, key: id, profileDir: ".claude-work", pid: null, state: "idle", ...extra }) as Session;
  const open = chat("open", { pid: 42 }), busy = chat("busy", { state: "working" }), asks = chat("asks", { state: "waiting" });
  const done = chat("done", { state: "done" }), seen = chat("seen", { state: "done" }), idle = chat("idle", {});
  // (a background chat whose turn was broken off, an expired login or a limit a Keep going chat waits out)
  const cut = chat("cut", { state: "done", stopped: { kind: "login", text: "", at: NOW } as Session["stopped"] });
  const kept = chat("kept", { state: "idle", stopped: { kind: "limit", window: "five_hour", text: "", at: NOW, resetsAt: NOW + 3600_000 } as Session["stopped"] });
  const finished = new Set([".claude-work/done"]);
  assert.deepEqual([open, busy, asks, done, cut, kept, seen, idle].map((s) => runsHere(s, finished)), [true, true, true, true, true, true, false, false]);
  const recent = [{ key: "r" }] as unknown as RecentChat[];
  const work = account("work", 50, NOW, { sessions: [open, seen, done, cut], recent, plans: [{}] as never, memories: [{}] as never });
  const personal = account("personal", 20, NOW, { sessions: [idle], recent });
  const state = { ...demoState(NOW), status: { ...machine([work, personal]), dismissed: 3, hiddenPlans: 1 }, finished: [...finished] };
  assert.equal(dashboardState(state), state, "shown: the state itself");
  const hidden = { ...state, thisComputerHidden: true };
  const sent = dashboardState(hidden);
  // (every account stays, personal with no row, so a row's menu and its account tag see both)
  assert.deepEqual(sent.status!.groups.map((g) => [g.id, g.sessions.map((s) => s.chatId)]), [["work", ["open", "done", "cut"]], ["personal", []]]);
  for (const g of sent.status!.groups) assert.deepEqual([g.recent, g.plans, g.memories, g.starred], [[], [], [], []]);
  assert.deepEqual([sent.status!.dismissed, sent.status!.hiddenPlans], [0, 0], "nothing of it to show again");
  assert.equal(hidden.status.groups[0].sessions.length, 4, "the dashboard's own state as it was");
  assert.equal(sent.hosts, hidden.hosts);
});

// A row that stays under This computer keeps its menu's account items: Share or move… and Move to another
// account… go by the accounts of its machine, which the page still has
test("this computer hidden: a row's menu still offers Share or move… and Move to Another Account…", () => {
  const base = demoState(NOW);
  const [g0] = base.status!.groups;
  const done = { ...g0.sessions[0], sessionId: "c1", chatId: "c1", key: "k-c1", pid: null, state: "done" } as Session;
  const state: ViewState = {
    ...base, demo: false, thisComputerHidden: true, finished: [`${done.profileDir ?? ""}/c1`],
    status: { ...base.status!, canShare: true, groups: [{ ...g0, shareProfile: "a", sessions: [done] }, { ...g0, id: "other", name: "other", shareProfile: "b", sessions: [] }] },
  };
  const page = dashboardState(state);
  const row = page.status!.groups[0];
  const facts = chatMenuFacts({ session: row.sessions[0] }, row, undefined, page);
  assert.deepEqual([facts.share, facts.moveAccount], [true, true]);
});

test("an account on two hosts only shows its usage on the first, with the other's newer numbers", () => {
  const hosts = [host("lab", [account("team", 10, NOW - 600_000)]), host("gpu", [account("team", 30, NOW)])];
  const shown = shareUsage(null, hosts, "once");
  assert.equal(shown.hosts[0].result!.groups[0].limits!.windows[0].pct, 30);
  assert.equal(shown.hosts[0].result!.groups[0].limitsFrom, "gpu");
  assert.ok(shown.hosts[1].result!.groups[0].limitsHidden);
});

// Refresh's fetch of the plan usage: the Recap reads again once every
// account fetched for it has numbers from after, or the fetch's minute is over
test("Refresh's plan usage: the Recap reads again once it came in", () => {
  const asked = 100_000;
  const work = (fetchAt: number | null, updatedAt: number | null) =>
    ({ id: "w", usageFetchAt: fetchAt, limits: updatedAt ? { updatedAt, windows: [] } : null }) as unknown as Group;
  assert.equal(usageCameIn([work(null, 90_000)], asked, asked + 2000), false); // (its fetch not yet in the status)
  assert.equal(usageCameIn([work(asked + 500, 90_000)], asked, asked + 5000), false);
  assert.equal(usageCameIn([work(asked + 500, null)], asked, asked + 5000), false);
  assert.equal(usageCameIn([work(asked + 500, asked + 3000)], asked, asked + 5000), true);
  const other = (fetchAt: number, updatedAt: number | null) => ({ ...work(fetchAt, updatedAt), id: "p" }) as Group;
  assert.equal(usageCameIn([work(asked + 500, asked + 3000), other(asked + 600, 1)], asked, asked + 5000), false);
  assert.equal(usageCameIn([work(asked + 500, asked + 3000), other(asked - 30_000, null)], asked, asked + 5000), true); // (fetched before)
  assert.equal(usageCameIn([work(asked + 500, 90_000)], asked, asked + USAGE_WAIT_MS + 1), true);
});

test("plan usage on no host", () => {
  const status = machine([account("work", 80, NOW - 3600_000)]);
  const hosts = [host("lab", [account("work", 70, NOW), account("team", 10, NOW)])];
  const none = shareUsage(status, hosts, "none");
  assert.ok(none.hosts[0].result!.groups.every((g) => g.limitsHidden && g.limits === null));
  assert.equal(none.status!.groups[0].limits!.windows[0].pct, 70); // still the account's newest numbers
  assert.equal(none.status!.groups[0].limitsFrom, "lab");
});

test("where an account's usage is hidden, what weighs it still uses the account's numbers", () => {
  const status = machine([account("work", 100, NOW - 60_000), account("personal", 97, NOW)]);
  const lab = { ...machine([account("work", 100, NOW - 600_000, { shareProfile: ".claude-work" }),
                            account("personal", 96, NOW - 600_000, { shareProfile: ".claude-personal" })]), canShare: true };
  const hosts = [{ ...host("lab", []), result: lab }];
  for (const mode of ["once", "none"] as const) {
    const shown = shareUsage(status, hosts, mode);
    const [labWork, labPersonal] = shown.hosts[0].result!.groups;
    assert.ok(labWork.limitsHidden && labWork.limits === null && labPersonal.limitsHidden); // (not shown on lab)
    // (how full each is still says where a chat on lab has room, as on this computer)
    assert.deepEqual(moveTargets(undefined, shareAccounts(machineStatus({ ...shown }, "lab"))).map((t) => [t.group.title, t.fullest?.pct]), [["personal", 97], ["work", 100]]);
    // and a task on lab's work can wait for its limit
    assert.equal(limitReset(labWork, NOW)?.at, NOW + 3600_000);
  }
});

test("the status bar shows the usage of the account VS Code's Claude runs on, before an active one", () => {
  const busy = { state: "working" } as Session;
  const status = machine([account("work", 99, NOW - 600_000), account("personal", 79, NOW, { sessions: [busy] })]);
  const info = { available: true, profileKey: ".claude-work" };
  const groups = allGroups(status, []);
  assert.equal(panelWindow(groups, claudeCodeGroup(groups, [], info)?.id)?.group.id, "work");
  assert.equal(panelWindow(groups)?.group.id, "personal"); // (without one: the active account)
  assert.equal(panelWindow(groups, claudeCodeGroup(groups, [], { available: false, profileKey: null })?.id)?.group.id, "personal");
  // A Remote-SSH window: the host's account, its numbers wherever they show (shareUsage)
  const hosts = [host("lab", [account("personal", 60, NOW - 3600_000), account("work", 98, NOW - 900_000, { vscodeHere: true })], true)];
  const shown = shareUsage(status, hosts, "once");
  const all = allGroups(shown.status, shown.hosts);
  const mine = claudeCodeGroup(all, shown.hosts, info);
  assert.equal(mine?.host, "lab");
  assert.equal(panelWindow(all, mine?.id)?.window.pct, 99); // this computer's copy of work, the newer numbers
});

test("shellQuote quotes like Python's shlex.quote", () => {
  assert.equal(shellQuote(""), "''");
  assert.equal(shellQuote("/home/alice/projects"), "/home/alice/projects");
  assert.equal(shellQuote("a b"), "'a b'");
  assert.equal(shellQuote("it's"), "'it'\"'\"'s'");
});

test("formatting", () => {
  assert.equal(duration(59 * 60000), "59m");
  assert.equal(duration(61 * 60000), "1h 1m");
  assert.equal(duration(25 * 3600000), "1d 1h");
  assert.equal(formatTokens(1500), "1.5k");
  assert.equal(formatTokens(2_500_000), "2.5M");
  // the unit by what it rounds to
  assert.equal(formatTokens(999_949), "999.9k");
  assert.equal(formatTokens(999_960), "1.0M");
  assert.equal(formatTokens(999_960_000), "1.0B");
  assert.equal(stateText({ state: "done", reason: "failed", since: NOW - 120000 }, NOW), "Failed · 2m");
  const window = { key: "five_hour", label: "5h", pct: 99, reset: false };
  assert.equal(resetText({ ...window, resetsAt: NOW + 30000 }, NOW), "resets in <1m", "the last minute doesn't read 0m");
  assert.equal(resetText({ ...window, resetsAt: NOW + 90 * 60000 }, NOW), "resets in 1h 30m");
  assert.equal(resetText({ ...window, resetsAt: null }, NOW), "");
  assert.equal(resetText({ ...window, resetsAt: NOW - 1000, reset: true }, NOW), "reset");
  assert.equal(petKeyOf({ chatId: "c", sessionId: "s", key: "k" }, "build-server"), "ssh:build-server|/c");
  assert.equal(petKeyOf({ chatId: "c", sessionId: "s", key: "k", profileDir: ".claude-work" }), ".claude-work/c");
});

test("Talpy's Run: the best only ever grows, from whole metres", () => {
  assert.equal(nextBest(120, 340), 340);
  assert.equal(nextBest(340, 120), 340);
  assert.equal(nextBest(undefined, 50), 50);
  assert.equal(nextBest("x", -3), 0);
  assert.equal(nextBest(12.7, 12.2), 12);
});

test("an unfolded subagent: its numbers, its open state's key, the run's tooltip", () => {
  assert.equal(agentSummary({ toolCalls: 12, tokens: 45_200 }), "12 tool calls · 45.2k tokens processed");
  assert.equal(agentSummary({ toolCalls: 1, tokens: 0 }), "1 tool call");
  assert.equal(agentSummary({ toolCalls: null, tokens: 1_300_000 }), "1.3M tokens processed");
  assert.equal(agentSummary({}), "");
  // its row: how long it runs and its context now (as Claude's agent list counts it)
  assert.equal(agentStatusText({ status: "running", started: 0 }, 17 * 60_000), "running · 17m");
  assert.equal(agentContextText({ context: 222_703 }), "222.7k tokens");
  assert.equal(agentStatusText({ status: "done", started: 0 }, 1), "done");
  assert.equal(agentFirstStartText({ started: 5, firstStarted: null }), "");
  assert.equal(agentFirstStartText({ started: 5, firstStarted: 5 }), "");
  assert.match(agentFirstStartText({ started: 5 * 3600_000, firstStarted: 1 * 3600_000 }), /^first started \d/);
  assert.equal(agentContextText({ context: null }), "");
  assert.equal(agentContextText({ context: 0 }), "");
  // how long a call has been running: whole minutes, "<1m" before the first
  assert.equal(ranFor(20_000), "for <1m");
  assert.equal(ranFor(130_000), "for 2m");
  assert.equal(agentDetailKey("lab|.claude/s1/live", "a1"), "lab|.claude/s1/live|a1");
  assert.match(agentRunTitle(), /as Markdown\. Claude Code itself can't open a subagent from outside\.$/);
  assert.match(agentRunTitle("lab"), /from outside\. Fetched from lab over ssh\.$/);
});

test("a chat the page names is looked up: its commands are the extension's own", () => {
  const state = demoState(NOW);
  const host = state.hosts[0];
  const s = host.result!.groups[0].sessions[0];
  const ref = findChatRef(state.status, state.hosts, host.name, s.key);
  assert.equal(ref?.openCommand ?? null, s.openCommand ?? null);
  assert.equal(findChatRef(state.status, state.hosts, host.name, "made-up"), null, "a chat it doesn't know");
  assert.equal(findChatRef(state.status, state.hosts, "elsewhere", s.key), null, "on a host it doesn't show");
  assert.equal(findChatRef(state.status, state.hosts, { evil: 1 }, s.key), null);
  const local = state.status!.groups[0].sessions[0];
  assert.equal(findChatRef(state.status, state.hosts, undefined, local.key)?.sessionId, local.sessionId);
});

test("a shared chat's pointer is the chat's own row (its tab, its window), else the pointer", () => {
  const state = demoState(NOW);
  const groups = state.status!.groups;
  const row = groups[0].sessions[0];
  row.chatId = "the-transcript"; // (continued with --resume: not its session id)
  const pointer = { key: `${row.key}/shared`, sessionId: row.sessionId, name: row.name, profileDir: row.profileDir, openCommand: "x" };
  groups[groups.length - 1].sharedHere = [pointer as never];
  const ref = findChatRef(state.status, state.hosts, undefined, pointer.key);
  assert.equal(ref?.key, row.key);
  assert.equal(ref?.chatId, "the-transcript");
  groups[0].sessions = groups[0].sessions.slice(1); // (gone from the list: the pointer still opens)
  assert.equal(findChatRef(state.status, state.hosts, undefined, pointer.key)?.key, pointer.key);
});

test("a host that didn't answer this time doesn't count; its clock is put right", () => {
  const state = demoState(NOW);
  const counted = allGroups(state.status, state.hosts).length;
  const stale = state.hosts.map((h) => ({ ...h, error: "timed out" }));
  assert.equal(allGroups(state.status, stale).length, counted - state.hosts.reduce((n, h) => n + (h.result?.groups.length ?? 0), 0));
  const result = state.hosts[0].result!;
  const shifted = toLocalClock(result, 60000);
  assert.equal(shifted.generatedAt, result.generatedAt + 60000);
  assert.equal(shifted.groups[0].sessions[0].since, (result.groups[0].sessions[0].since ?? 0) + 60000);
  assert.equal(toLocalClock(result, 2000), result, "a few seconds: just the network");
  const moved: Status = { ...result, groups: [{ ...result.groups[0], sessions: [{ ...result.groups[0].sessions[0], movedFrom: { id: "b", at: 700 } }] }] };
  assert.deepEqual(toLocalClock(moved, 60000).groups[0].sessions[0].movedFrom, { id: "b", at: 60700 });
});

test("a chat Claude moved to the background says so where it runs", () => {
  const at = new Date(2026, 10, 1, 16, 1).getTime();
  assert.equal(movedText({ movedFrom: { id: "b", at } }),
    `Moved to the background at ${clockText(at)}: Claude goes on with it under a new id.\n\n`);
  assert.equal(movedText({ movedFrom: { id: "b", at: null } }), "Moved to the background: Claude goes on with it under a new id.\n\n");
  assert.equal(movedText({}), "");
});

test("a host's memories come onto this computer's clock too, like its plans", () => {
  const memory = { key: "m", name: "m", description: "", type: "", path: "/m.md", folder: "", folderShort: "", folderGone: false, profileDir: ".claude", profile: "main", updatedAt: NOW - 60_000 };
  const result = machine([account("work", 10, NOW, { memories: [memory] })]);
  const local = toLocalClock(result, 2 * 3600_000); // the host's clock is 2 hours behind
  assert.equal(local.groups[0].memories![0].updatedAt, NOW - 60_000 + 2 * 3600_000);
  assert.equal(result.groups[0].memories![0].updatedAt, NOW - 60_000); // (the answer itself stays as it was)
});

test("a host's running calls, plan usage and instructions are on this computer's clock too", () => {
  const at = NOW - 60_000, off = 600_000, late = NOW + off;
  const agent = { started: at, firstStarted: at, updated: at, running: [{ line: "Bash: npm test", since: at }, { line: "Read: a.md", since: null }] };
  const g = account("work", 10, NOW, { usageFetchAt: at, cap: { pct: 90, label: "5-hour", key: "five_hour", resetsAt: NOW }, instructions: [{ key: "i", updatedAt: at }] as never });
  g.sessions = [{ ...demoState(NOW).status!.groups[0].sessions[0], agents: { tree: [agent] }, workflows: { runs: [{ agents: [agent] }] } } as never];
  const local = toLocalClock({ ...machine([g]), agentFiles: [{ agent: "codex-acp", name: "AGENTS.md", path: "/a", updatedAt: at }, { agent: "x", name: "y", path: "/y", updatedAt: null }] }, off);
  const { sessions: [s], usageFetchAt, cap, instructions } = local.groups[0];
  const put = { started: at + off, firstStarted: at + off, updated: at + off, running: [{ line: "Bash: npm test", since: at + off }, { line: "Read: a.md", since: null }] };
  assert.deepEqual([s.agents!.tree[0], s.workflows!.runs[0].agents[0]], [put, put]);
  assert.deepEqual([usageFetchAt, cap!.resetsAt, instructions![0].updatedAt, local.agentFiles!.map((f) => f.updatedAt)], [at + off, late, at + off, [at + off, null]]);
});

test("the headline's chat is the one that waits longest, over every account", () => {
  const [a] = demoState(NOW).status!.groups[0].sessions;
  const waits = (key: string, since: number): Session => ({ ...a, key, chatId: key, sessionId: key, state: "waiting", held: undefined, since });
  const groups = [account("work", 10, NOW), account("personal", 10, NOW)];
  groups[0].sessions = [waits("new", NOW - 60_000)];
  groups[1].sessions = [waits("less", NOW - 120_000), waits("old", NOW - 3_600_000)];
  assert.deepEqual([heroWaiting(machine(groups), groups)?.session.key, chatsNeedingYou(groups, new Map())[0].session.key], ["old", "old"]);
});

test("a new account's name: the backend's rule, and not one there already", () => {
  const folders = ["~/.claude", "~/.claude-work"];
  assert.equal(accountNameProblem("side", folders), "");
  assert.equal(accountNameProblem("my_Work-2", folders), "");
  assert.match(accountNameProblem("work", folders), /already/);
  assert.match(accountNameProblem("default", folders), /taken/);
  assert.match(accountNameProblem("main", folders), /~\/\.claude/);
  for (const bad of ["", "1st", "a b", "../x", "x".repeat(33)]) assert.notEqual(accountNameProblem(bad, folders), "", bad);
});

test("an account's plan usage line reads as in the widget", () => {
  const limits = (ago: number) => ({ updatedAt: NOW - ago, windows: [] }) as unknown as Parameters<typeof planUsageText>[0];
  assert.equal(planUsageText(limits(20_000), "", NOW), "Plan usage updated just now");
  assert.equal(planUsageText(limits(5 * 60_000), "", NOW), "Plan usage as of 5m ago");
  assert.equal(planUsageText(limits(20_000), "lab", NOW), "Plan usage updated just now, on lab");
  assert.equal(planUsageText(limits(5 * 60_000), "lab", NOW), "Plan usage as of 5m ago, on lab");
  assert.equal(planUsageText(limits(5 * 60_000), "docker:web@lab", NOW), "Plan usage as of 5m ago, in web on lab");
});

// Set Up Claude's Plan Usage Bars… is offered while a Claude plan account of the machine (logged in, its numbers shown here) has
// no plan usage, or numbers older than the usage refresh's minutes (5 when it's off) while a chat of it works; not
// while a fetch is on its way
test("the usage bars are wanted while an account's plan usage is missing, or old while it works", () => {
  const windows = [{ key: "five_hour", pct: 10 }];
  const account = (o: Partial<Group> = {}, ago = 60_000, working = false) => ({
    plan: "Pro", loggedOut: false, limits: { updatedAt: NOW - ago, windows }, usageFetchAt: null,
    sessions: working ? [{ state: "working" }] : [{ state: "idle" }], ...o,
  }) as unknown as Group;
  const wanted = (g: Group, refresh = 5) => usageBarsWanted([g], NOW, refresh);
  assert.equal(usageBarsWanted([], NOW, 5), false, "no account");
  assert.equal(wanted(account()), false, "fresh numbers");
  assert.equal(wanted(account({ limits: null })), true, "none");
  assert.equal(wanted(account({ limits: { updatedAt: NOW, windows: [] } })), true, "none in them");
  assert.equal(wanted(account({}, 6 * 60_000)), false, "old, but nothing works: nothing brings them up to date");
  assert.equal(wanted(account({}, 6 * 60_000, true)), true, "old while a chat works");
  assert.equal(wanted(account({}, 4 * 60_000, true)), false, "under the refresh's 5 minutes");
  assert.equal(wanted(account({}, 6 * 60_000, true), 10), false, "under its 10");
  assert.equal(wanted(account({}, 6 * 60_000, true), 0), true, "refresh off: 5");
  // a fetch on its way (its 70 s), and accounts it isn't for
  assert.equal(wanted(account({ limits: null, usageFetchAt: NOW - 30_000 })), false, "fetching");
  assert.equal(wanted(account({ limits: null, usageFetchAt: NOW - 90_000 })), true, "a fetch that brought none");
  assert.equal(wanted(account({ limits: null, plan: null })), false, "no Claude plan");
  assert.equal(wanted(account({ limits: null, loggedOut: true })), false, "logged out");
  assert.equal(wanted(account({ limits: null, limitsHidden: true })), false, "its numbers shown on another machine's copy");
  assert.equal(wanted(account({ limits: null, agent: "codex" as unknown as Group["agent"] })), false, "another agent's");
  assert.equal(usageBarsWanted([account(), account({ limits: null })], NOW, 5), true, "one of them");
});

// ---------------------------------------------------------------- lists a page at a time

const recentChat = (i: number) => ({ key: `p/c${i}/recent`, sessionId: `c${i}`, name: `chat ${i}`, cwd: "/w", cwdShort: "/w", lastActive: 1000 - i,
                                     profile: "p", profileDir: "p", shared: false });

test("Recent chats: a page at a time, the next one asked for before it's wanted, a check with fewer than asked is the end", () => {
  assert.equal(pageSizeOf(0), 5);
  assert.equal(pageSizeOf(3), 3);
  // (the status lists a page more than shows, and counts them all)
  const group = { recent: Array.from({ length: 10 }, (_, i) => recentChat(i)), recentCount: 23 };
  let page = recentPage(group, null, 1, 5);
  assert.deepEqual([page.shown, page.count, page.fetch], [5, 23, 0]);
  assert.equal(pagedTitle("Recent chats", page.shown, page.count), "Recent chats (5 of 23)");
  assert.equal(moreText(page.shown, page.count, 5), "Show 5 More");
  assert.equal(moreTitle(page.shown, page.count), "5 of 23 show. Folded again, the list shows its first ones again.");
  // two pages show: the third is asked for (a check that lists 15)
  page = recentPage(group, null, 2, 5);
  assert.deepEqual([page.shown, page.fetch], [10, 15]);
  // its answer: the first 15 again, each once
  const more = { recent: Array.from({ length: 15 }, (_, i) => recentChat(i)), asked: 15 };
  page = recentPage(group, more, 2, 5);
  assert.deepEqual([page.all.length, page.shown, page.fetch], [15, 10, 0]);
  page = recentPage(group, more, 3, 5);
  assert.deepEqual([page.shown, page.fetch], [15, 20]);
  // fewer than asked: that's all of them, whatever the count said
  page = recentPage(group, { recent: more.recent.slice(0, 13), asked: 20 }, 4, 5);
  assert.deepEqual([page.shown, page.count, page.fetch], [13, 13, 0]);
  assert.equal(pagedTitle("Recent chats", page.shown, page.count), "Recent chats (13)");
  assert.equal(moreText(18, 20, 5), "Show 2 More");
  // a page the status hasn't got yet isn't shown as empty lines
  page = recentPage({ recent: [recentChat(0)], recentCount: 9 }, null, 2, 5);
  assert.deepEqual([page.shown, page.count, page.fetch], [1, 9, 9]);
  // an older backend: no count, what it lists
  assert.equal(recentPage({ recent: [recentChat(0), recentChat(1)] }, null, 1, 5).count, 2);
});

test("an opened project: its chats but the running ones, plans and memories a page at a time, tagged when it's on several accounts", () => {
  const project = demoProjects(1_800_000_000_000).projects[0];
  const opened = projectLists(project, new Set(["demo-1"]), {}, 2);
  assert.deepEqual(opened.chats.map((c) => c.sessionId), ["demo-2", "demo-8", "demo-gc1", "demo-r1", "demo-6"]);
  assert.deepEqual([opened.chatsShown, opened.plansShown, opened.memoriesShown, opened.tagged], [2, 0, 1, true]);
  assert.equal(projectLists({ ...project, accounts: ["personal"] }, new Set(), {}, 2).tagged, false);
  const big = { ...project, chats: Array.from({ length: 7 }, (_, i) => ({ ...recentChat(i), account: "work" })) };
  const more = projectLists(big, new Set(), { chats: 2 }, 3);
  assert.deepEqual([more.chats.length, more.chatsShown, more.tagged], [7, 6, true]);
  assert.equal(pagedTitle("Chats", more.chatsShown, more.chats.length), "Chats (6 of 7)");
  // the chats listed now, under their account: not again in the project
  const groups = demoState(1_800_000_000_000).status!.groups;
  assert.ok(listedChats(groups).has(groups[0].sessions[0].sessionId));
});

test("an open chat shows in its closest project only, not also in the folders above it", () => {
  const chat = (key: string, cwd: string) => ({ key, cwd }) as Session;
  const projects = [{ path: "/h" }, { path: "/h/repos" }, { path: "/h/repos/app" }, { path: "/h/repos/app2" }];
  const open = openChatsByProject(projects, [chat("a", "/h/repos/app"), chat("b", "/h/repos/app/src"), chat("c", "/h/repos"),
    chat("d", "/h/notes"), chat("e", "/elsewhere"), chat("f", "/h/repos/app2")]);
  assert.deepEqual(Object.fromEntries([...open].map(([path, s]) => [path, s.map((x) => x.key)])),
    { "/h/repos/app": ["a", "b"], "/h/repos": ["c"], "/h": ["d"], "/h/repos/app2": ["f"] });
  // in a project you hid: in no other
  const hid = openChatsByProject([{ path: "/h" }, { path: "/h/secret" }], [chat("g", "/h/secret/x")]);
  assert.deepEqual([...hid.keys()], ["/h/secret"]);
});

test("a line's folder in a project: only the part below the project's, nothing for the project's own", () => {
  assert.equal(folderIn("/srv/repos/api/server", "/srv/repos/api", "~/repos/api/server"), "server");
  assert.equal(folderIn("/srv/repos/api", "/srv/repos/api", "~/repos/api"), "");
  assert.equal(folderIn("/srv/repos/api-v2", "/srv/repos/api", "~/repos/api-v2"), "~/repos/api-v2");
  assert.equal(folderIn("/srv/x", "", "~/x"), "~/x"); // (the plans whose chat is gone: no project folder)
  assert.equal(folderIn("", "/srv/repos/api", ""), "");
});

test("the Projects tab's chats, plans and memories are found by key, on the account of their folder", () => {
  const state = demoState(1_800_000_000_000);
  const data = demoProjects(1_800_000_000_000);
  assert.equal(findProjectChat(data, ".claude/demo-6/project")?.sessionId, "demo-6");
  assert.equal(findProjectChat(data, "nope"), null);
  assert.equal(findProjectChat(null, ".claude/demo-6/project"), null);
  assert.equal(findProjectPlan(data, state.status, "demo-plan-2")?.group.id, state.status!.groups[0].id);
  assert.equal(findProjectMemory(data, state.status, "demo-mem-1")?.memory.name, "test-command");
  assert.equal(findProjectMemory(data, state.status, 5), null);
  assert.equal(groupOfProfile(state.status, ".claude")?.id, state.status!.groups[0].id);
});

test("containers: ids, labels, the picker's lines and sections", async () => {
  const { containerOf, containerDescription, containerDetail, containerPlaces, hostLabel, hostWhere, unnamed } = await import("../src/shared/model");
  assert.deepEqual(containerOf("podman:web"), { engine: "podman", name: "web", host: "" });
  assert.deepEqual(containerOf("docker:api@user@lab"), { engine: "docker", name: "api", host: "user@lab" });
  assert.deepEqual([containerOf("lab"), containerOf("podman:-x"), containerOf("lxc:x")], [null, null, null]);
  assert.deepEqual([hostLabel("podman:web"), hostLabel("docker:api@lab"), hostLabel("lab")], ["web", "api on lab", "lab"]);
  assert.deepEqual([hostWhere("podman:web"), hostWhere("lab")], ["in web", "on lab"]);
  assert.deepEqual([unnamed("docker:api@lab", "api on lab: No space left"), unnamed("lab", "Can't reach lab: no route"), unnamed(undefined, "lab: x")],
                   ["No space left", "Can't reach lab: no route", "lab: x"]);
  const now = 10 * 86400000;
  const base = { state: "", folder: "", folderShort: "", devcontainer: false, sharesHome: false };
  const web = { ...base, id: "podman:web", engine: "podman", name: "web", image: "ubuntu:22.04", running: true, activeAt: now - 5000 };
  const old = { ...base, id: "podman:old", engine: "podman", name: "old", image: "node:20", running: false, activeAt: now - 3 * 86400000, sharesHome: true };
  const dev = { ...base, id: "docker:shop@lab", engine: "docker", name: "shop", image: "vsc-shop", running: false, activeAt: now - 3600000, folderShort: "~/shop" };
  assert.equal(containerDescription(web, now), "podman · ubuntu:22.04");
  assert.equal(containerDescription(old, now), "podman · node:20 · stopped 3 days ago · shares your home folder");
  assert.equal(containerDetail("docker:shop@lab", dev), "~/shop · on lab");
  assert.equal(containerDetail("podman:gone", null), "podman");
  const places = containerPlaces([web, old], [{ engine: "docker", message: "Docker isn't running." }],
    { lab: { containers: [dev] }, far: { containers: [] } }, ["lab"], ["podman:web", "podman:gone", "docker:x@far"], 30, now);
  assert.deepEqual(places.map((p) => p.title), ["Containers on this computer", "Containers on lab", "Containers on far"]);
  assert.deepEqual(places[0].items.map((i) => [i.id, i.picked]), [["podman:web", true], ["podman:old", false], ["podman:gone", true]]);
  assert.deepEqual(places[0].notes, ["Docker isn't running."]);
  assert.deepEqual(places[2].items.map((i) => i.label), ["x"]); // (not connected: only the one you picked, to unpick it)
  assert.equal(containerPlaces([], [], {}, [], [], 30, now)[0].empty, "none active in the last 30 days");
  assert.equal(containerPlaces([], [], {}, [], [], 0, now)[0].empty, "none running");
});

// A chat's colour and Notify me (jump.py --mark): this computer's status lists them all, an SSH host's chat's too
// (kept here, as its star), each under its id and host; none listed: no colour, and Notify me on
test("chatMark: a host's chat is looked up with its host; none means no colour and Notify me on", () => {
  const marks: ChatMark[] = [{ chat: "c1", color: "red" }, { chat: "c1", host: "box", notify: false }, { chat: "c2", host: "", color: "blue", notify: false }];
  const status = { marks };
  assert.deepEqual(chatMark(status, "c1"), { color: "red", notify: true });
  assert.deepEqual(chatMark(status, "c1", "box"), { color: null, notify: false });
  assert.deepEqual(chatMark(status, "c1", "lab"), { color: null, notify: true });
  assert.deepEqual(chatMark(status, "c2"), { color: "blue", notify: false });
  assert.deepEqual(chatMark(status, "c2", ""), { color: "blue", notify: false });
  assert.deepEqual(chatMark(status, "c3"), { color: null, notify: true });
  assert.deepEqual(chatMark({}, "c1"), { color: null, notify: true }, "an older backend's status lists none");
  assert.deepEqual(chatMark(null, "c1"), { color: null, notify: true });
  // VS Code's own colours, in its picker's order, with its words and its theme's terminal colours
  assert.deepEqual(CHAT_COLORS.map(colorName), ["Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White"]);
  assert.equal(colorVar("red"), "var(--vscode-terminal-ansiRed)");
  assert.equal(colorVar("white"), "var(--vscode-terminal-ansiWhite)");
});

// The dashboard's colour filter (Filter by Color, ui.colors): none picked shows every chat; picked, only the chats given
// one of them, an SSH host's chat by its id and its host (its mark is kept here, as its star)
test("colorShown: an empty filter shows all; red shows only red chats, a host's too", () => {
  const marks: ChatMark[] = [{ chat: "c1", color: "red" }, { chat: "c2", color: "blue" }, { chat: "c3", notify: false },
    { chat: "c1", host: "box", color: "green" }, { chat: "h1", host: "box", color: "red" }];
  const status = { marks };
  const chats: [string, string | undefined][] = [["c1", undefined], ["c2", undefined], ["c3", undefined], ["c4", undefined], ["c1", "box"], ["h1", "box"], ["h1", undefined]];
  for (const [id, host] of chats) assert.equal(colorShown(status, id, host, []), true, `${id} ${host ?? ""}: every chat`);
  assert.equal(colorShown(null, "c1", undefined, []), true, "no status yet: every chat");
  assert.equal(colorShown({}, "c1", undefined, []), true, "an older backend's status");
  assert.deepEqual(chats.filter(([id, host]) => colorShown(status, id, host, ["red"])), [["c1", undefined], ["h1", "box"]],
    "red: this computer's red chat and the host's, by their host (c1 on box is green, h1 here has none)");
  assert.deepEqual(chats.filter(([id, host]) => colorShown(status, id, host, ["red", "blue"])), [["c1", undefined], ["c2", undefined], ["h1", "box"]],
    "more than one colour at once");
  assert.equal(colorShown(status, "c3", undefined, ["red"]), false, "Notify me off alone is no colour");
  assert.equal(colorShown(status, "c1", "", ["red"]), true, "this computer's, its host empty");
  assert.equal(colorShown(null, "c1", undefined, ["red"]), false);
  assert.equal(colorShown({}, "c1", undefined, CHAT_COLORS), false, "every colour picked: still only the chats given one");
});

// The Focus view's heading; under a filter it never says nothing needs you: others may (the bar over it says how many)
test("the Focus view's heading, with and without a filter", () => {
  assert.deepEqual([0, 1, 3].map((n) => focusNeedsText(n)), ["Nothing needs you", "Needs you", "3 need you"]);
  assert.deepEqual([0, 1, 3].map((n) => focusNeedsText(n, true)), ["No matching chat needs you", "Needs you", "3 need you"]);
});

test("times are on the 24-hour clock and dates day first, whatever the system's language", () => {
  const at = new Date(2026, 11, 5, 14, 5).getTime();
  assert.equal(clockText(at), "14:05");
  assert.equal(clockText(new Date(2026, 11, 5, 9, 0).getTime()), "09:00");
  assert.equal(clockText(new Date(2026, 11, 5, 0, 30).getTime()), "00:30");
  assert.equal(dateText(at), "5 Dec");
  assert.equal(dateText(at, true), "Sat 5 Dec");
  // the Clock setting's 12-hour clock (dates stay day first)
  setClock("12h");
  try {
    assert.deepEqual([at, new Date(2026, 11, 5, 9, 0).getTime(), new Date(2026, 11, 5, 0, 30).getTime(), new Date(2026, 11, 5, 12, 0).getTime()]
      .map(clockText), ["2:05 PM", "9:00 AM", "12:30 AM", "12:00 PM"]);
    assert.equal(dateText(at, true), "Sat 5 Dec");
  } finally {
    setClock("24h");
  }
  assert.equal(clockText(at), "14:05");
});

// What Talpy Den keeps of a chat by its id: a Claude chat's id and place key as they always were (stars, colours, holds,
// drafts, window places and tiles kept before stay theirs); another coding agent's with its profile, so a claude-acp
// chat (the id of the Claude chat it is) keeps its own
test("a chat's keys: Claude's as they always were, another agent's with its profile", () => {
  const id = "3f6c2a1e-1b2c-4d5e-8f90-123456789abc";
  assert.equal(chatIdKey("/home/me/.claude", id), id);
  assert.equal(chatIdKey(".claude-work", id), id);
  assert.equal(chatIdKey("", id), id);
  assert.equal(chatIdKey(undefined, id), id);
  assert.equal(chatIdKey("acp:claude-acp", id), `acp:claude-acp|${id}`);
  assert.equal(markIdOf({ sessionId: "s", chatId: id, profileDir: ".claude" }), id);
  assert.equal(markIdOf({ sessionId: id, profileDir: "acp:claude-acp" }), `acp:claude-acp|${id}`);
  assert.equal(placeKeyOf("", ".claude", id), `|${id}`);
  assert.equal(placeKeyOf("lab", ".claude-work", id), `lab|${id}`);
  assert.equal(placeKeyOf("docker:web@lab", "", id), `docker:web@lab|${id}`);
  assert.equal(placeKeyOf("", "acp:claude-acp", id), `|acp:claude-acp|${id}`);
  assert.equal(placeKeyOf("lab", "acp:claude-acp", id), `lab|acp:claude-acp|${id}`);
  assert.notEqual(placeKeyOf("", "acp:claude-acp", id), placeKeyOf("", ".claude", id));
  for (const [host, profileDir] of [["", ".claude"], ["lab", ""], ["", "acp:claude-acp"], ["docker:web@lab", "acp:gemini"]])
    assert.deepEqual(placeOfKey(placeKeyOf(host, profileDir, id)), { host, chatId: id, ...(profileDir.startsWith("acp:") ? { profileDir } : {}) });
  assert.deepEqual(placeOfKey(id), { host: "", chatId: id }, "no host part: this computer's");
});

// A line of an agent's text whose start (4 × max) ends in half an emoji, or reads short once its hidden characters
// and spaces go: never half a character, and a cut tail still says so with "…"; one whose start has nothing to show
// is "", so a caller's own words stand in
test("shortLine: never half a character at the start's end, a cut tail always with …", () => {
  const emoji = "\u{1F600}";
  assert.equal(shortLine(`a${"\u200b".repeat(38)}${emoji}`, 10), "a…");
  assert.equal(shortLine(`a${" ".repeat(38)}${emoji}`, 10), "a…");
  assert.equal(shortLine(`Yes${"\u202e".repeat(156)}${emoji}`, 40), "Yes…", "a notification's button");
  assert.equal(shortLine(`ok${"\u200b".repeat(40)}dropped`, 10), "ok…");
  assert.equal(shortLine(`${"\u200b".repeat(40)}dropped`, 10), "", "nothing to show in its start");
  // a text of 4 × max at most: as it was
  assert.equal(shortLine(`Quota \u202edexiF\u202c for\u200b\nme`, 10), "Quota dex…");
  assert.equal(shortLine(`ab${emoji}cdefghij`, 4), "ab…");
  assert.equal(shortLine(" one \u2066 two ", 10), "one two");
});

// (each group names its agent, Claude's too: dashboard.ts withAgent)
test("Disconnect says what goes on for the chats there: Claude's in its background service, another agent's while Talpy Den runs", () => {
  const claude = { agent: "claude-code", sessions: [{}] } as unknown as Group;
  const codex = { agent: "acp:codex-acp", sessions: [{}] } as unknown as Group;
  const said = (groups: Group[]) => chatsGoOn(groups, "there");
  assert.equal(said([claude]), " Its chats go on there (Claude's background service runs them). What one asks waits there.");
  assert.equal(said([claude, { ...codex, sessions: [] }]), said([claude]), "none of Codex's open there");
  assert.equal(said([codex]), " Its chats go on while Talpy Den runs. What one asks waits there.");
  assert.equal(said([claude, codex]), " Its chats go on: Claude's in its background service there, the others while Talpy Den runs. What one asks waits there.");
  assert.equal(said([]), "");
});
