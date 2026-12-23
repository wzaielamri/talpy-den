// Feeds the webview demo data, the way the extension would: a state after
// "ready", then a new one every few seconds with the story moved on.

import "../webview/main";
import { demoHostProjects, demoLimits, demoPerms, demoProjects, demoState, demoWeek } from "../../core/src/shared/demo";
import { withOthers } from "./weekMix";
import { limitsAsked } from "../webview/util/stores";
import type { AgentId } from "../../core/src/agents";
import { CHAT_COLORS, type ChatColor, type HostMessage, type WebviewMessage } from "../../core/src/shared/types";
import { CHAT_STATES, machineKeyOf } from "../../core/src/shared/machine";
import { projectKey, setFilter, setFocus, setTab, toggleAgentDetail, toggleAgents, toggleProject, toggleRecent, toggleStarred, toggleWorkflows, uiState, workflowRunKey } from "../webview/util/ui";
import { rowKeyOf } from "../webview/util/chat";
import { agentDetailKey } from "../../core/src/shared/model";
import { askMove } from "../webview/components/MoveAsk";
import { chosenFor, newChatForm } from "./newChatForm";
import { tellStory } from "./story";
import { runNote } from "../../core/src/shared/newChat";

// (GitHub Copilot's plan usage, as agentlimits.py reads it)
const copilotLimits = (at: number) => ({ updatedAt: at - 240_000, windows: [
  { key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: 35, used: 524.4, total: 1500, resetsAt: at + 9.3 * 86400_000, reset: false }] });

const params = new URLSearchParams(location.search);
let phase = Number(params.get("phase")) || 0;

function send(message: HostMessage): void {
  window.postMessage(message, "*");
}

// ?run=1: Talpy's Run starts once the page shows (its best 340 m); ?dig=1: Deep Dig (its best 212 m)
if (params.get("run") === "1") {
  setTimeout(() => {
    send({ type: "gameBest", game: "run", best: 340 });
    send({ type: "playWithTalpy", game: "run" });
  }, 600);
}
if (params.get("dig") === "1") {
  setTimeout(() => {
    send({ type: "gameBest", game: "dig", best: 212 });
    send({ type: "playWithTalpy", game: "dig" });
  }, 600);
}

function sendState(): void {
  const state = demoState(Date.now(), phase);
  // ?digest=1: the card that sums up what happened while you were away
  if (params.get("digest") === "1")
    state.digest = {
      title: "While you were away (1h 12m)",
      lines: ["Needs you: Release notes for 2.0 (waiting 22m)", "Finished: Fix the date parser, Nightly dependency check", "5h limit reset"],
      at: Date.now(),
      first: { key: "demo-2", sessionId: "demo-2", profileDir: ".claude", name: "Release notes for 2.0" },
    };
  // ?said=fail or done: what the last action came to
  if (params.get("said") === "fail") state.actionError = "Couldn't delete the plan: it changed meanwhile";
  if (params.get("said") === "done") state.actionInfo = "Moved the plan to ~/projects/webapp/.claude/plans";
  // ?reopenIn=talpyChat: where recent chats reopen (the Open in switch's half that's on)
  const reopenIn = params.get("reopenIn");
  if (reopenIn === "talpyChat" || reopenIn === "claudeCode" || reopenIn === "terminal") state.settings.reopenIn = reopenIn;
  // ?states=2,2,1,1,1: so many chats here that need input, work, are idle, at the usage limit and done, no others
  if (params.get("states") && state.status) {
    const all = [...state.status.groups, ...state.hosts.flatMap((h) => h.result?.groups ?? [])];
    const chats = all.flatMap((g) => g.sessions), at = (want: string) => chats.find((c) => (want === "limit" ? c.stopped : c.state === want && !c.stopped)) ?? chats[0];
    const [here] = state.status.groups;
    const made = params.get("states")!.split(",").flatMap((n, i) => Array.from({ length: Number(n) }, (_, k) => {
      const want = ["waiting", "working", "idle", "limit", "done"][i], id = `demo-${want}-${k}`;
      return { ...at(want), key: id, sessionId: id, chatId: id, overlaps: [], ...(want === "idle" ? { state: "idle" as const, stopped: null, detail: "", activity: "" } : {}) };
    }));
    for (const g of all) g.sessions = [];
    here.sessions = made;
  }
  // ?rules=0: the Recap tab's rule suggestions left out (the recapRules setting)
  if (params.get("rules") === "0") state.settings.recapRules = false;
  // ?loading=1: each SSH host being checked (its spinner)
  if (params.get("loading") === "1") state.hosts = state.hosts.map((h) => ({ ...h, loading: true }));
  // ?loggedOut=1: the last account isn't logged in (Log In…)
  const groups = state.status?.groups ?? [];
  if (params.get("loggedOut") === "1" && groups.length)
    groups[groups.length - 1] = { ...groups[groups.length - 1], loggedOut: true, loginCommand: "claude auth login", limits: null };
  // ?default=1: a second account here, and the first one marked the default
  if (params.get("default") === "1" && groups.length)
    groups.splice(1, 0, { ...groups[0], id: "demo-second", name: "work", title: "work · Team", plan: "Team", defaultHere: false, sessions: [] }),
      (groups[0] = { ...groups[0], defaultHere: true });
  // ?stopped=1: two chats here a usage limit stopped, one queued to go on that keeps going
  const hostStopped = state.hosts.flatMap((h) => h.result?.groups ?? []).flatMap((g) => g.sessions).find((s) => s.stopped);
  if (params.get("stopped") === "1" && hostStopped && groups.length && state.status) {
    const copy = (id: string, name: string) => ({ ...hostStopped, key: id, sessionId: id, chatId: id, name, overlaps: [] });
    const later = copy("demo-stopped-2", "Port the importer");
    groups[0].sessions.push(copy("demo-stopped-1", "Migrate the schema"), later);
    state.status.keep = [{ chat: later.chatId, profile: ".claude", name: later.name, since: Date.now(), wentOnAt: null, tries: 0, note: "", error: "" }];
    state.status.queue = [...(state.status.queue ?? []), {
      id: "q-later", host: "", profile: ".claude", account: groups[0].title, folder: later.cwd, folderShort: later.cwdShort, prompt: "",
      plan: null, planProfile: null, planTitle: "", startAt: (later.stopped?.resetsAt ?? Date.now()) + 60000, createdAt: Date.now(),
      error: "", due: false, chat: later.chatId, name: later.name, scheduled: false,
    }];
  }
  // ?unseen=1: a chat that keeps going on an SSH host that isn't shown, its go-on queued, and a go-on
  // in a container on it that couldn't reach it (UnseenLines)
  if (params.get("unseen") === "1" && state.status) {
    const kept = { chat: "demo-unseen-1", profile: ".claude", host: "gpu-lab", name: "Train the ranker", since: Date.now(), wentOnAt: null, tries: 0, note: "", error: "" };
    state.status.keep = [...(state.status.keep ?? []), kept];
    const task = { profile: ".claude", account: "gpu-lab · Max", folder: "/srv/app", folderShort: "/srv/app", prompt: "", plan: null,
      planProfile: null, planTitle: "", createdAt: Date.now(), due: false, scheduled: false };
    state.status.queue = [...(state.status.queue ?? []),
      { ...task, id: "q-unseen-1", host: "gpu-lab", startAt: Date.now() + 50 * 60_000, error: "", chat: kept.chat, name: kept.name },
      { ...task, id: "q-unseen-2", host: "docker:web@gpu-lab", startAt: Date.now() - 60_000, chat: "demo-unseen-2", name: "Fix the parser",
        error: "Can't reach gpu-lab: Connection timed out. It starts once web on gpu-lab answers again" }];
  }
  // ?rc=1: the background chat running, its turn over, with Remote Control on (its tag, its switch on hover)
  const bg = groups.flatMap((g) => g.sessions).find((s) => s.kind === "bg");
  if ((params.get("rc") === "1" || params.get("tags") === "1") && bg)
    Object.assign(bg, { pid: 4242, bgStop: true, remoteSwitch: true, remoteControl: "https://claude.ai/code/session_01DemoRemoteControl" });
  // ?tags=1: that chat idle, shared between two accounts that can share (a second one, work, with no chats) and keeping
  // going: its tags a click acts on side by side (Shared opens Share or Move to Another Account…)
  if (params.get("tags") === "1" && bg && state.status && groups[0]) {
    const work = { ...groups[0], id: "demo-work", name: "work", title: "work · Max", profiles: ["work"], profileKeys: [".claude-work"], chatProfile: ".claude-work",
                   shareProfile: "work", sessions: [], recent: [], projects: [], sharedHere: [] };
    state.status.canShare = true;
    state.status.groups = [{ ...groups[0], shareProfile: groups[0].profiles?.[0] ?? groups[0].id }, work];
    Object.assign(bg, { state: "idle", chatId: bg.sessionId, shared: { profiles: [groups[0].profiles?.[0] ?? groups[0].id, "work"], openIn: null } });
    state.status.keep = [...(state.status.keep ?? []),
      { chat: bg.sessionId, profile: bg.profileDir, name: bg.name, since: Date.now(), wentOnAt: null, tries: 0, note: "", error: "" }];
  }
  // ?one=1: one account on this computer alone, no other machine (no tags, no headings); ?stale=1: the first host's check
  // failed, its last answer still shown
  if (params.get("one") === "1") Object.assign(state, { hosts: [] });
  if (params.get("stale") === "1" && state.hosts[0]) state.hosts = [{ ...state.hosts[0], ok: false, error: "ssh: connect to host: Connection timed out" }, ...state.hosts.slice(1)];
  // ?agent=1: another coding agent here too, with a chat that asks something and a recent one; ?agent=mix: three of them,
  // with a chat each (the READMEs' pictures)
  const mixed = params.get("agent") === "mix";
  if ((mixed || params.get("agent") === "1") && state.status && groups[0]) {
    const at = Date.now(), one = groups[0], agent = "acp:github-copilot-cli" as AgentId;
    const chat = { ...one.sessions[0], key: "gc/1", profileDir: agent, agent, sessionId: "gc-1", chatId: "gc-1", name: "Fix the login page", cwd: "/home/alice/projects/webapp", cwdShort: "~/projects/webapp",
      profile: "", kind: "chat", entrypoint: "acp", state: "waiting" as const, reason: "permission", waitingFor: "", detail: "", since: at - 90_000, startedAt: at - 600_000, model: "gpt-5", effort: null, context: 32, contextLeft: null,
      agents: null, workflows: null, tasks: null, changes: null, plan: null, shared: null, overlaps: [], stopped: null, permission: null, starred: false, peek: null, pid: 1 };
    state.status.groups = [...state.status.groups, { ...one, id: agent, agent, agentName: "GitHub Copilot", name: "GitHub Copilot", title: "GitHub Copilot", plan: null, limits: copilotLimits(at), limitsLogin: "octocat", profiles: [], profileKeys: [], sessions: [chat as typeof one.sessions[0]],
      recent: [{ ...one.recent[0], key: "gc/2", profileDir: agent, sessionId: "gc-2", name: "Tidy the README", lastActive: at - 7_200_000, recap: null, stopped: null, starred: false }], recentCount: 1, starred: [], plans: [], starredPlans: [], memories: [],
      instructions: [{ ...one.instructions![0], key: "gc/instructions", name: "copilot-instructions.md", path: "/home/alice/.copilot/copilot-instructions.md", profileDir: agent, profile: "GitHub Copilot", updatedAt: 0, missing: true }] }];
    // (mix: Codex's and Gemini CLI's too, in place of Claude's finished one)
    if (mixed) {
      const other = (id: string, name: string, session: object, recentName: string) => {
        const by = `acp:${id}` as AgentId;
        return { ...one, id: by, agent: by, agentName: name, name, title: name, plan: null, limits: null, profiles: [], profileKeys: [], recentCount: 1, starred: [], plans: [], starredPlans: [], memories: [], instructions: [],
                 sessions: [{ ...chat, key: `${id}/1`, profileDir: by, agent: by, sessionId: `${id}-1`, chatId: `${id}-1`, reason: "", ...session } as typeof one.sessions[0]],
                 recent: [{ ...one.recent[0], key: `${id}/2`, profileDir: by, sessionId: `${id}-2`, name: recentName, lastActive: at - 10_800_000, recap: null, stopped: null, starred: false }] };
      };
      one.sessions = one.sessions.filter((s) => s.state !== "done");
      state.status.groups.push(
        other("codex-acp", "Codex", { name: "Speed up the search index", cwd: "/home/alice/projects/api-server", cwdShort: "~/projects/api-server", state: "working", since: at - 260_000, model: "gpt-5-codex", context: 48, detail: "Running the benchmarks" }, "Split the config loader"),
        other("gemini", "Gemini CLI", { name: "Translate the settings page", cwd: "/home/alice/projects/docs-site", cwdShort: "~/projects/docs-site", state: "done", since: at - 1_500_000, model: "gemini-3-pro", context: 21, detail: "Added French and Spanish" }, "Check the broken links"));
    }
  }
  // ?stars=1: a chat at work, a recent chat and a plan starred, and an old chat and plan under Starred
  const first = groups[0];
  if (params.get("stars") === "1" && first) {
    const DAY = 86400_000;
    if (first.sessions[0]) first.sessions[0].starred = true;
    const recent = first.recent?.[0];
    if (recent) {
      recent.starred = true;
      first.starred = [
        { ...recent, key: recent.key + "|starred" },
        { ...recent, key: "demo-old|starred", sessionId: "demo-old", name: "Rate limiter design", lastActive: Date.now() - 9 * DAY, stopped: null, recap: null },
      ];
    }
    const plan = first.plans?.[0];
    if (plan) {
      plan.starred = true;
      first.starredPlans = [
        { ...plan, key: plan.key + "|starred" },
        { ...plan, key: "demo-old-plan|starred", slug: "old-plan", title: "Cache the API answers", updatedAt: Date.now() - 9 * DAY, chatId: null },
      ];
    }
  }
  // ?many=1: lists shown a page at a time: 10 of 23 recent chats here, 7 starred ones
  if (params.get("many") === "1" && first?.recent?.[0]) {
    const r = first.recent[0];
    const names = ["Bump the lockfile", "Why is CI slow", "Draft the 2.1 roadmap", "Split the parser module", "Port the importer", "Add retries to the client",
                   "Fix the flaky upload test", "Rename the settings keys", "Tidy the README", "Profile the startup"];
    first.recent = names.map((name, i) => ({ ...r, key: `many-${i}`, sessionId: `many-${i}`, name, lastActive: Date.now() - (i + 1) * 3_600_000 }));
    first.recentCount = 23;
    first.starred = names.slice(0, 7).map((name, i) => ({ ...r, key: `many-${i}|starred`, sessionId: `many-s${i}`, name, starred: true,
                                                          lastActive: Date.now() - (i + 9) * 86_400_000 }));
  }
  // (?open=1: Recent chats unfolded; with ?stars=1 the starred lists too)
  const here = machineKeyOf(undefined);
  if (params.get("open") === "1" && !uiState.get().recent[here]) toggleRecent(here);
  // ?agents=1: the subagents of this computer's chat that has some, its running agent unfolded (Running now); ?agents=many:
  // 14 more that ended before them (the 5 newest listed, the running one counted: "Show N Earlier Agents" for the others)
  const withAgents = params.get("agents") === "1" || params.get("agents") === "many" ? first?.sessions.find((s) => s.agents?.tree.length) : undefined;
  if (withAgents) {
    const key = rowKeyOf(withAgents);
    if (params.get("agents") === "many") {
      const at = Date.now();
      const older = Array.from({ length: 14 }, (_, i) => ({ id: `e${i}`, parent: null, depth: 0, type: "Explore", description: `Check module-${i + 1}`,
        status: "done", activity: "", started: at - (40 - i) * 60_000, updated: at - (39 - i) * 60_000 }));
      const agents = withAgents.agents!;
      withAgents.agents = { ...agents, tree: [...older, ...agents.tree], done: agents.done + 14, total: agents.total + 14 };
    }
    if (!uiState.get().agents[key]) toggleAgents(key);
    const busy = withAgents.agents!.tree.find((a) => a.running?.length);
    if (busy && !uiState.get().agentDetail[agentDetailKey(key, busy.id)]) toggleAgentDetail(agentDetailKey(key, busy.id));
  }
  // ?workflows=1: the workflows of this computer's chat that runs one shown (its Workflow tag pressed); =open: its run
  // unfolded too, its phases and their agents
  const withWorkflow = params.get("workflows") ? first?.sessions.find((s) => s.workflows?.running) : undefined;
  if (withWorkflow) {
    const key = rowKeyOf(withWorkflow);
    if (!uiState.get().workflows[key]) toggleWorkflows(key);
    const run = workflowRunKey(key, withWorkflow.workflows!.runs[0].id);
    if (params.get("workflows") === "open" && !uiState.get().workflows[run]) toggleWorkflows(run);
  }
  if (params.get("stars") === "1" && params.get("open") === "1")
    for (const fold of ["|chats", "|plans", "|instructions"]) if (!uiState.get().starred[here + fold]) toggleStarred(here + fold);
  // ?filter=waiting,working: the filter's states ticked; ?of=acp:gemini,claude|work its agents, ?on=build-server its
  // machines (@: this computer), ?colored=red its colours
  const ticked = (name: string) => params.get(name)?.split(",") ?? [];
  if (["filter", "of", "on", "colored"].some((x) => params.get(x)))
    setFilter({ states: CHAT_STATES.filter((x) => ticked("filter").includes(x)), agents: ticked("of"), machines: ticked("on").map((x) => (x === "@" ? "" : x)),
                colors: CHAT_COLORS.filter((x) => ticked("colored").includes(x)) });
  // ?run=1, ?dig=1: no chat needs you (else he shows his sign, not the game)
  if (params.get("run") === "1" || params.get("dig") === "1")
    for (const s of groups.flatMap((g) => g.sessions).filter((s) => s.state === "waiting")) {
      s.state = "idle";
      s.permission = null;
    }
  // ?held=1: chats you put aside while they needed you (the core's holds): the one that waits marked done, another
  // that waits snoozed till two hours from now, and a third that waits, not put aside
  if (params.get("held") === "1") {
    const all = groups.flatMap((g) => g.sessions);
    const waits = all.find((s) => s.state === "waiting");
    const others = all.filter((s) => s !== waits && s.state !== "working").slice(0, 2);
    const hold = (kind: "done" | "snooze", until: number | null) => ({ kind, at: Date.now() - 4 * 60_000, until, said: "00000000", ask: null });
    if (waits) waits.held = hold("done", null);
    if (others[0]) Object.assign(others[0], { state: "waiting", detail: "Shall I fast-forward main to this branch?", permission: null, stopped: null,
                                               held: hold("snooze", Date.now() + 2 * 3_600_000) });
    if (others[1]) Object.assign(others[1], { state: "waiting", detail: "Which branch should I merge into?", permission: null, stopped: null });
  }
  // ?question=1: the chat that waits asks Claude's questions instead of a permission
  const waiting = groups.flatMap((g) => g.sessions).find((s) => s.state === "waiting" && s.permission);
  if (params.get("question") === "1" && waiting?.permission)
    waiting.permission = { ...waiting.permission, tool: "AskUserQuestion", line: "Which changelog style?", command: "", file: "", diff: [], always: "",
      questions: [{ question: "Which changelog style should the 2.0 notes use?", header: "Style", multiSelect: false,
                    options: [{ label: "Keep a Changelog (Recommended)", description: "Added / Changed / Fixed sections" },
                              { label: "One paragraph per feature", description: "As the 1.x notes" }] }] };
  // ?banner=0: without the "Demo data" line, for the README's screenshots
  if (params.get("banner") === "0") state.demo = false;
  // ?colors=1: more of the demo's chats given a colour in their menu (the demo gives two: blue, the host's green), Black
  // and White among them, a recent chat's line too; ?colors=red,black,…: those, in that order, over the same chats
  const colors = params.get("colors");
  if (colors && state.status) {
    const given = (colors === "1" ? "white,black,yellow,red,magenta" : colors).split(",") as ChatColor[];
    const chats = [{ chat: "demo-2" }, { chat: "demo-3" }, { chat: "demo-5", host: "build-server" }, { chat: "demo-r1" }, { chat: "demo-r2" }];
    const marks = state.status.marks ?? [];
    chats.slice(0, given.length).forEach((c, i) => {
      const had = marks.find((m) => m.chat === c.chat && (m.host ?? "") === (c.host ?? ""));
      if (had) had.color = given[i];
      else marks.push({ ...c, color: given[i] });
    });
    state.status.marks = marks;
  }
  // ?keep=1: the first chat at work keeps going (after each usage limit), and one gave up
  if (params.get("keep") === "1" && state.status) {
    const chats = groups.flatMap((g) => g.sessions);
    const working = chats.find((s) => s.state === "working");
    const other = chats.find((s) => s !== working && s.state !== "working");
    const kept = (chat: string, error = "") => ({ chat, profile: ".claude", name: "", since: Date.now(), wentOnAt: null, tries: 0, note: "", error });
    state.status.keep = [
      ...(working ? [kept(working.chatId || working.sessionId)] : []),
      ...(other ? [kept(other.chatId || other.sessionId, "Gave up after 5 tries: it didn't go on")] : []),
    ];
  }
  // ?hereHidden=1: This Computer hidden (Hide This Computer): of this computer only its chats that run or wait for you,
  // as dashboardState sends them, a Gemini CLI chat at work among them
  if (params.get("hereHidden") === "1" && state.status && first) {
    const working = groups.flatMap((g) => g.sessions).find((s) => s.state === "working");
    const agent: AgentId = "acp:gemini";
    if (working)
      state.status.groups.push({ ...first, id: `${agent}@`, agent, agentName: "Gemini CLI", name: "Gemini CLI", title: "Gemini CLI", plan: null, profiles: [],
        profileKeys: [], limits: null, sessions: [{ ...working, key: "gemini-1", sessionId: "gemini-1", chatId: "gemini-1", agent, agentName: "Gemini CLI",
          profile: "Gemini CLI", profileDir: agent, name: "Fix the login redirect", pid: null, peek: null, agents: null, workflows: null, changes: null, tasks: null }] });
    state.status.groups = state.status.groups.map((g) => ({ ...g, sessions: g.sessions.filter((s) => s.state === "working" || s.state === "waiting") }));
    state.thisComputerHidden = true;
  }
  // ?live=1: live mode: the first chat at work does a step (an edit, with its lines)
  if (params.get("live") === "1") {
    const working = groups.flatMap((g) => g.sessions).find((s) => s.state === "working" && s.pid);
    const at = Date.now() + 60000;
    if (working)
      state.live = { [working.sessionId]: { sessionId: working.sessionId, pid: working.pid, state: "working", doing: "Edit: parser.py", at,
        steps: [{ id: "t1", tool: "Edit", text: "Edit: parser.py", at, end: at, ok: true, add: 12, del: 3 }], agents: [] } };
  }
  // ?quiet=1: no chat running anywhere (No chats running); ?unavailable=1: no status yet, and why (Status unavailable)
  if (params.get("quiet") === "1")
    for (const g of [...groups, ...state.hosts.flatMap((h) => h.result?.groups ?? [])]) g.sessions = [];
  if (params.get("unavailable") === "1") Object.assign(state, { status: null, hosts: [], errorText: "Couldn't read this computer's chats." });
  // ?windows=1: as Dashboard.state() has it there (nothing checked, no chat to start)
  if (params.get("windows") === "1")
    Object.assign(state, { status: null, hosts: [], onWindows: true, platformNote: "Talpy Den doesn't run on Windows yet: its checks need Linux or macOS, so nothing is checked and nothing shows here." });
  // ?empty=1: nothing yet, no chats, agents, accounts nor other machines
  if (params.get("empty") === "1") Object.assign(state, { hosts: [], usageRest: [], status: { ...state.status, groups: [] } });
  // ?container=stopped: the last machine a stopped container
  if (params.get("container") === "stopped" && state.hosts.length) {
    const h = state.hosts[state.hosts.length - 1];
    Object.assign(h, { name: "docker:api-db", ok: false, error: "", login: false, stopped: true, updatedAt: Date.now() - 7_200_000 });
  }
  send({ type: "state", state });
}

// The Recap of made-up chats, with another agent's turns in it where the page has one (?agent=1; those alone when only
// they were asked for)
function recapOf(back: number, accounts: string[], span: "day" | "week" | "month" | "all") {
  const others = accounts.filter((id) => id.startsWith("acp:")).length, claudes = accounts.length - others;
  const recap = demoWeek(Date.now(), back, claudes === 1 ? accounts.find((id) => !id.startsWith("acp:")) : "", span);
  return params.get("agent") === "1" && (others || !accounts.length) ? withOthers(recap, others > 0 && !claudes) : recap;
}

// ?story=1: four coding agents' chats that go on as they're told and answered (story.ts), nothing by itself
const story = params.get("story") === "1";
if (story) setTimeout(() => tellStory(send), 0);

if (!story) setTimeout(() => {
  sendState();
  send({ type: "visible", visible: true });
  // ?week=1: the Week tab, its days there from the start (a screenshot doesn't wait)
  // (?span=day or all: the Recap tab starts on it)
  const asked = params.get("span");
  const span = asked === "day" || asked === "month" || asked === "all" ? asked : "week";
  if (params.get("week") === "1") send({ type: "week", back: 0, accounts: [], machines: [], span, recap: recapOf(0, [], span), error: "" });
  // (the tab picks its span as it appears: the chip of the one asked for, clicked as you would)
  if (params.get("week") === "1" && span !== "week")
    setTimeout(() => [...document.querySelectorAll<HTMLButtonElement>(".week-spans .chip")]
      .find((b) => b.textContent === ({ day: "Day", month: "Month", all: "Overall" } as const)[span])?.click(), 300);
  // &limits=1: Your plan's limits over time read at once (Overall's last section: a screenshot doesn't wait to scroll there)
  if (params.get("limits") === "1") {
    limitsAsked.set("|0");
    send({ type: "limits", account: "", data: demoLimits(Date.now()), error: "" });
  }
  if (params.get("perms") === "1") sendPerms();
  if (params.get("tab") === "perms") setTab("perms");   // (?tab=perms: the Permissions tab)
  // ?tab=projects: that tab (&project=webapp: that project opened)
  if (params.get("tab") === "projects") {
    setTab("projects");
    send({ type: "projects", ...projectsOf() });   // (at once: a screenshot doesn't wait)
  }
  const project = demoProjects(Date.now()).projects.find((p) => p.name === params.get("project"));
  if (project && !uiState.get().projects[project.path]) toggleProject(project.path);
  // (&project=ranking: build-server's, opened)
  for (const h of demoHostProjects(Date.now()))
    for (const p of h.projects)
      if (p.name === params.get("project") && !uiState.get().projects[projectKey(p.path, h.host)]) toggleProject(projectKey(p.path, h.host));
  // ?drop=webapp: a plan of the plans whose chat is gone dropped on that project: its question
  const dropOn = demoProjects(Date.now()).projects.find((p) => p.name === params.get("drop"));
  const gone = demoProjects(Date.now()).projects.find((p) => !p.path)?.plans[0];
  if (dropOn && gone) setTimeout(() => askMove("drop|" + dropOn.path, { groupId: "", id: gone.key, folder: dropOn.path }, false), 0);
  // ?focus=1: the focus view
  if (params.get("focus") === "1") setFocus(true);
  // ?scroll=N: to see the top stay put over the list
  const scroll = Number(params.get("scroll"));
  if (scroll) setTimeout(() => window.scrollTo(0, scroll), 300);
}, 0);

// (?still=1: the demo stays as it starts, its chats' states never moving on)
if (params.get("still") !== "1" && !story)
  setInterval(() => {
    phase += 1;
    sendState();
  }, 4000);

if (!story) setTimeout(() => send({ type: "petEvent", kind: "done", text: "Fix the date parser is done!", key: "demo-1" }), 2000);

// ?dialog=newchat: the app's New Chat dialog over the dashboard (its form: dev/newChatForm.ts, which says what &folders=0,
// &host=1, &accounts=1, &plan=1 and &limit=1 change; &menu=folder|account|model|effort|mode|later: that menu open). Its
// answer goes to the console; Choose a folder… picks a made-up folder
if (params.get("dialog") === "newchat")
  setTimeout(() => {
    send({ type: "dialog", dialog: { kind: "newChat", id: 1, form: newChatForm(params) } } as never);
    window.addEventListener("harness-post", (event) => {
      const m = (event as CustomEvent).detail as WebviewMessage;
      if (m.type === "dialogChoose") send({ type: "dialogUpdate", id: 1, chosen: chosenFor(m.entry, params) } as never);
    });
    const menu = params.get("menu");
    if (menu) setTimeout(() => (document.querySelector(`.new-chat [data-menu="${menu}"]`) as HTMLElement | null)?.click(), 200);
  }, 300);

// ?dialog=1: the dialogs a page draws for a host with none of its own (DialogLayer: the app's), as the core's Dialogs
// posts them: New Chat's pick list, a modal message over it, two toasts and a status message (&many=1: a list of many
// to tick, alone; &input=1: an input box, alone). Their answers go to the console, as the page posts them
if (params.get("dialog") === "1")
  setTimeout(() => {
    const many = params.get("many") === "1";
    const input = params.get("input") === "1";
    if (input)
      send({ type: "dialog", dialog: { kind: "input", id: 1, title: "New Chat on work · Max", prompt: "What should Claude do? The chat starts with it.",
        placeHolder: "e.g. Fix the flaky test in tests/test_parser.py", validates: false } });
    else
      send({ type: "dialog", dialog: { kind: "pick", id: 1, many, live: false, version: 1, title: many ? "Show SSH Hosts" : "New Chat on work · Max",
        placeHolder: many ? "Key-based login and python3 needed there; nothing is installed" : "Where the chat runs, and in which folder",
        matchOnDescription: true, items: many ? [
          { label: "SSH hosts", separator: true },
          { label: "gpu-lab", icon: "server", description: "alice@gpu-lab.example.org", picked: true },
          { label: "build-server", icon: "server", description: "ci@build.example.org via bastion" },
          { label: "Containers on this computer", separator: true },
          { label: "web", icon: "package", description: "node:22 · running" },
        ] : [
          { label: "In Talpy Chat", separator: true },
          { label: "$(folder-opened) ~/projects/webapp", description: "the newest chat's folder", detail: "Talpy Chat, in the background" },
          { label: "$(folder) ~/projects/api" },
          { label: "$(sparkle) Start with a Task…", description: "say what Claude should do: it starts right away, also in the background" },
          { label: "In a terminal", separator: true },
          { label: "$(terminal) ~/projects/webapp", description: "in Konsole" },
          { label: "$(info) No folder Claude trusts there yet", description: "start a chat in one in a terminal once" },
        ] } });
    if (many || input) return;
    send({ type: "dialog", dialog: { kind: "message", id: 2, level: "warning", text: "Move “Release notes for 2.0” to a Claude Code panel?", modal: true,
      detail: "Claude quits in its terminal, and the chat opens again in a Claude Code panel.\n\nIt keeps going after usage limits.", actions: ["Move", "Move and keep the terminal"] } });
    send({ type: "dialog", dialog: { kind: "message", id: 3, level: "info", text: "Talpy Chat isn't Claude's own panel: a chat runs in the background, and you answer its prompts here.", modal: false, actions: [] } });
    send({ type: "dialog", dialog: { kind: "message", id: 4, level: "error", text: "Couldn't list the Claude accounts on gpu-lab: Connection timed out", modal: false, actions: ["Retry", "Show Log"] } });
    send({ type: "dialog", dialog: { kind: "status", id: 5, text: "$(check) The card is copied: paste it anywhere", ms: 60_000 } });
  }, 300);

// ?dialog=setup: VS Code's New Chat… where an agent is offered and none can start (core agents/newChat.ts first), as
// the dialog layer draws a pick list: Claude's first pick, Set Up Another Agent… last, apart (&step=2: the agents it lists;
// &step=3: one's ways in on this computer). The words are the core's, as its tests pin them; it stays open when the
// window loses the focus, for pictures of a window that isn't shown
if (params.get("dialog") === "setup")
  setTimeout(() => {
    const step = params.get("step") ?? "1";
    const items = step === "2" ? [{ label: "Gemini CLI" }, { label: "Codex" }, { label: "goose" }, { label: "GitHub Copilot" }]
      : step === "3" ? [
        { label: "This computer", separator: true },
        { label: "Gemini CLI isn't installed on this computer." },
        { label: "$(terminal) Install…", description: "Opens a terminal with its maker's install command, which runs when you press Enter." },
        { label: "$(play) Run with npx", description: runNote("Gemini CLI", "0.73.0", "npx") },
        { label: "$(refresh) Check Again" },
      ] : [
        { label: "$(sparkle) Start with a Task…", description: "say what Claude should do: it starts right away, also in the background" },
        { label: "In Talpy Chat", separator: true },
        { label: "$(folder) ~/projects/webapp", description: "your first message there starts it, in the background" },
        { label: "$(folder-opened) Choose a Folder…" },
        { label: "In a terminal", separator: true },
        { label: "$(folder) ~/projects/webapp" },
        { label: "", separator: true },
        { label: "$(code) Set Up Another Agent…", description: "Gemini CLI, Codex and 2 more" },
      ];
    const placeHolder = step === "2" ? "Set up which agent?" : step === "3" ? "New chat with Gemini CLI in…" : "New chat on work · Max in…";
    // (the ways in open on Install…, the line saying why passed over, as the core sets its list's cursor)
    send({ type: "dialog", dialog: { kind: "pick", id: 1, many: false, live: false, version: 1, placeHolder, matchOnDescription: true, ignoreFocusOut: true,
      ...(step === "3" ? { active: [2] } : {}), items } });
  }, 300);

// ?dialog=find: Find a Chat's list as the core gives it (actions' findChat) for "parser": a machine's
// heading (its icon after the chevron), the kinds under it a step in, what's under a kind two, an SSH host's, each
// heading but the first under a line (an empty separator)
if (params.get("dialog") === "find")
  setTimeout(() => {
    const fold = (label: string, heading: 1 | 2, description?: string) => [
      { label: "", separator: true }, { label: `$(chevron-down) ${label}`, description, alwaysShow: true, heading, indent: heading === 2 ? 1 : undefined }];
    const row = (label: string, description: string, detail?: string) => ({ label, description, detail, alwaysShow: true, indent: 2 });
    const items = [
      ...fold("$(device-desktop) This computer", 1, "3 chats, 2 plans, 2 memories").slice(1),
      ...fold("Plans (2)", 2),
      row("$(checklist) Rewrite the parser's error messages", "work · 2d ago"),
      row("$(checklist) Parser speed-ups for big files", "work · 9d ago"),
      ...fold("Memories (2)", 2),
      row("$(note) The parser keeps comments as tokens", "work · ~/projects/webapp"),
      row("$(note) Run the parser tests with npm test -- parser", "work · every folder"),
      ...fold("Chats (3)", 2),
      row("Fix the parser", "work · ~/projects/webapp · 3h ago", "…the parser drops the last token when…"),
      row("Parser benchmarks", "work · ~/projects/bench · 1d ago"),
      row("Release notes for 2.0", "work · ~/projects/webapp · 5d ago", "…mention the parser fix in…"),
      ...fold("$(server) gpu-lab", 1, "1 chat"),
      ...fold("Chats (1)", 2),
      row("Train the parser model", "lab · ~/models · 6h ago"),
    ];
    send({ type: "dialog", dialog: { kind: "pick", id: 1, many: false, live: true, version: 1, title: "Find a Chat", buttons: [{ icon: "collapse-all", tooltip: "Fold all", index: 0 }],
      placeHolder: "Search chats, project folders, plans and memories", matchOnDescription: true, matchOnDetail: true, sortByLabel: false, items } });
  }, 300);

// The Projects tab's data; ?one=1 (one account, no other machine): no other agent's chats and no hosts' projects either
function projectsOf() {
  const data = demoProjects(Date.now());
  if (params.get("one") !== "1") return { data, error: "", hosts: demoHostProjects(Date.now()) };
  const mine = data.projects.map((p) => ({ ...p, chats: p.chats.filter((c) => !c.profileDir.startsWith("acp:")), accounts: p.accounts.slice(0, 1) }));
  return { data: { ...data, projects: mine.filter((p) => p.chats.length || p.plans.length) }, error: "", hosts: [] };
}

// (&waits=1: a rule of GitHub Copilot's that waits for its chats to be done, and one that came back)
function sendPerms() {
  send({ type: "perms", data: permsOf(), error: "" });
  if (params.get("waits") === "1")
    send({ type: "ruleWaits", waits: [{ id: "c0b1a2d3e4f5", host: "", chats: 2 }], notes: [{ id: "c2b3a4d5e6f7", host: "", ok: false,
      message: "“Change and create files” came back: a GitHub Copilot that runs there wrote its list again. End it there, then revoke the rule again." }] });
}

// The Recap tab asks for its days, the Permissions tab for what it shows: the made-up ones (&permsLong=1: first, on
// the first machine listed, a rule with a long command of no spaces to break it at, as one a chat approved can be;
// &claudeOnly=1: one Claude account's alone, nothing of another agent's and no other machine)
function permsOf() {
  const data = demoPerms(Date.now());
  if (params.get("claudeOnly") === "1") return { ...data, granted: data.granted.filter((g) => !g.agent).map((g) => ({ ...g, account: g.account?.slice(0, 1) })), yeses: [], hosts: [] };
  if (params.get("permsLong") !== "1") return data;
  const value = "Bash(grep -n -E 'parseIsoWeek|weeksInYear|week 53|isoWeek' src/date/parse.ts src/date/week.ts src/date/format.ts test/date.test.ts)";
  const where = "~/projects/date-parser/.claude/settings.local.json";
  const long = { id: "9e8d7c6b5a4f", kind: "allow" as const, value, title: `Run “${value.slice(5, -1)}”`, place: "chats started in date-parser",
    where, shared: false, added: false, change: `takes ${value} out of permissions.allow in ${where}` };
  return { ...data, hosts: data.hosts?.map((h) => ({ ...h, granted: [long, ...(h.granted ?? [])] })) };
}

window.addEventListener("harness-post", (event) => {
  const m = (event as CustomEvent).detail as { type: string; back?: number; account?: string; accounts?: string[]; span?: "day" | "week" | "month" | "all"; machines?: string[] };
  if (m.type === "perms") sendPerms();
  if (m.type === "projects") send({ type: "projects", ...projectsOf() });
  if (m.type === "limits") send({ type: "limits", account: m.account ?? "", data: demoLimits(Date.now(), m.account ?? ""), error: "" });
  // (Delete…: a made-up answer, as jump.py --delete --describe gives one)
  if (m.type === "deleteDescribe")
    send({ type: "deleteAsk", key: (m as unknown as { key: string }).key, ok: true, question: "Move this chat, its side questions and its pictures to the Trash?", message: "" });
  // (Move to Project…: a made-up answer, as jump.py --move-plan --describe gives one)
  if (m.type === "moveDescribe") {
    const d = m as unknown as { key: string; folder?: string; back?: boolean };
    const folder = d.folder || "/home/alice/projects/webapp";
    const short = folder.replace(/^\/home\/[^/]+/, "~");
    send({ type: "moveAsk", key: d.key, ok: true, message: "", answer: {
      title: "Date parser rewrite", slug: "brave-green-otter", back: !!d.back, project: folder, projectShort: short,
      target: folder + "/.claude/plans/brave-green-otter.md", targetShort: short + "/.claude/plans/brave-green-otter.md",
      setting: "", settingsFile: short + "/.claude/settings.local.json", git: true, exists: false, free: "", account: "work",
      lost: false, choices: [{ path: folder, short }, { path: "/home/alice/projects/api", short: "~/projects/api" }], default: folder } });
  }
  if (m.type !== "week") return;
  const back = m.back ?? 0;
  const accounts = m.accounts ?? [];
  const span = m.span ?? "week";
  // (some machines': the demo's days, as they are)
  send({ type: "week", back, accounts, span, machines: m.machines ?? [], recap: recapOf(back, accounts, span), error: "" });
});
