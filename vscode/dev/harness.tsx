// Feeds the webview demo data, the way the extension would: a state after
// "ready", then a new one every few seconds with the story moved on.

import "../webview/main";
import { demoHostProjects, demoLimits, demoPerms, demoProjects, demoState, demoWeek } from "../../core/src/shared/demo";
import { limitsAsked } from "../webview/util/stores";
import type { HostMessage } from "../../core/src/shared/types";
import { projectKey, setFocus, setTab, toggleAgentDetail, toggleAgents, toggleProject, toggleRecent, toggleStarred, uiState } from "../webview/util/ui";
import { rowKeyOf } from "../webview/util/chat";
import { agentDetailKey } from "../../core/src/shared/model";
import { askMove } from "../webview/components/MoveAsk";
import type { NewChatAccount, NewChatFolder, NewChatForm, NewChatPlaceOffer } from "../../core/src/shared/newChat";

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
  // ?reopenIn=talpyChat: where recent chats reopen (the Open in switch's half that's on)
  const reopenIn = params.get("reopenIn");
  if (reopenIn === "talpyChat" || reopenIn === "claudeCode" || reopenIn === "terminal") state.settings.reopenIn = reopenIn;
  // ?rules=0: the Recap tab's rule suggestions left out (the recapRules setting)
  if (params.get("rules") === "0") state.settings.recapRules = false;
  // ?loggedOut=1: the last account isn't logged in (Log in…)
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
  if (params.get("rc") === "1" && bg)
    Object.assign(bg, { pid: 4242, bgStop: true, remoteSwitch: true, remoteControl: "https://claude.ai/code/session_01DemoRemoteControl" });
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
  if (params.get("open") === "1" && first && !uiState.get().recent[first.id]) toggleRecent(first.id);
  // ?agents=1: the subagents of this computer's chat that has some, its running agent unfolded (Running now)
  const withAgents = params.get("agents") === "1" ? first?.sessions.find((s) => s.agents?.tree.length) : undefined;
  if (withAgents) {
    const key = rowKeyOf(withAgents);
    if (!uiState.get().agents[key]) toggleAgents(key);
    const busy = withAgents.agents!.tree.find((a) => a.running?.length);
    if (busy && !uiState.get().agentDetail[agentDetailKey(key, busy.id)]) toggleAgentDetail(agentDetailKey(key, busy.id));
  }
  if (params.get("stars") === "1" && params.get("open") === "1" && first)
    for (const fold of ["|chats", "|plans"]) if (!uiState.get().starred[first.id + fold]) toggleStarred(first.id + fold);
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
  // ?live=1: live mode: the first chat at work does a step (an edit, with its lines)
  if (params.get("live") === "1") {
    const working = groups.flatMap((g) => g.sessions).find((s) => s.state === "working" && s.pid);
    const at = Date.now() + 60000;
    if (working)
      state.live = { [working.sessionId]: { sessionId: working.sessionId, pid: working.pid, state: "working", doing: "Edit: parser.py", at,
        steps: [{ id: "t1", tool: "Edit", text: "Edit: parser.py", at, end: at, ok: true, add: 12, del: 3 }], agents: [] } };
  }
  send({ type: "state", state });
}

setTimeout(() => {
  sendState();
  send({ type: "visible", visible: true });
  // ?week=1: the Week tab, its days there from the start (a screenshot doesn't wait)
  // (?span=day or all: the Recap tab starts on it)
  const asked = params.get("span");
  const span = asked === "day" || asked === "month" || asked === "all" ? asked : "week";
  if (params.get("week") === "1") send({ type: "week", back: 0, account: "", span, recap: demoWeek(Date.now(), 0, "", span), error: "" });
  // (the tab picks its span as it appears: the chip of the one asked for, clicked as you would)
  if (params.get("week") === "1" && span !== "week")
    setTimeout(() => [...document.querySelectorAll<HTMLButtonElement>(".week-spans .chip")]
      .find((b) => b.textContent === ({ day: "Day", month: "Month", all: "Overall" } as const)[span])?.click(), 300);
  // &limits=1: Your plan's limits over time read at once (Overall's last section: a screenshot doesn't wait to scroll there)
  if (params.get("limits") === "1") {
    limitsAsked.set("|0");
    send({ type: "limits", account: "", data: demoLimits(Date.now()), error: "" });
  }
  if (params.get("perms") === "1") send({ type: "perms", data: demoPerms(Date.now()), error: "" });
  // ?tab=projects: that tab (&project=webapp: that project opened)
  if (params.get("tab") === "projects") {
    setTab("projects");
    send({ type: "projects", data: demoProjects(Date.now()), error: "", hosts: demoHostProjects(Date.now()) });   // (at once: a screenshot doesn't wait)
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

setInterval(() => {
  phase += 1;
  sendState();
}, 4000);

setTimeout(() => send({ type: "petEvent", kind: "done", text: "Fix the date parser is done!", key: "demo-1" }), 2000);

// ?dialog=newchat: the app's New chat dialog, on this computer's work account of three, two of them on a host (&accounts=1:
// that one alone; &folders=0: no folder known yet; &host=1: on the host's account, whose folders are typed, with
// none yet; &plan=1: a plan it carries out; &menu=folder|account|model|effort|mode|later: that menu open; &limit=1: the
// account at its usage limit). Its answer goes to the console (the core's Choose a folder… answers a made-up folder)
if (params.get("dialog") === "newchat")
  setTimeout(() => {
    const noFolders = params.get("folders") === "0";
    const folder = (path: string, extra: Partial<NewChatFolder> = {}): NewChatFolder =>
      ({ path, short: path.replace(/^\/home\/alice/, "~"), talpy: "", background: true, ...extra });
    const places: NewChatPlaceOffer[] = [
      { place: "talpy", hint: "Your first message there starts it, in the background", task: "It starts in the background, Talpy Chat open on it" },
      { place: "terminal", hint: "Claude in your terminal app", task: "It starts at once, in your terminal app" },
      { place: "panel", hint: "Claude Code's chat tab in VS Code", task: "Claude Code's chat tab in VS Code, the task typed in for you to send" },
    ];
    const here: NewChatAccount = {
      label: "work · Team", where: "", machine: "This computer",
      folders: noFolders ? [] : [
        folder("/home/alice/projects/webapp"), folder("/home/alice/projects/api"),
        folder("/home/alice/Documents/notes", { talpy: "Opens in a terminal: Claude doesn't trust this folder yet", background: false }),
        folder("/home/alice/projects/talpy-den-display"),
      ],
      home: { path: "/home/alice", short: "~", talpy: "Opens in a terminal, where Claude asks whether to trust it", background: false },
      other: "choose", homeDir: "/home/alice", otherTalpy: "", otherBackground: true,
      places, off: [], blocked: "", needsTask: "", limit: params.get("limit") === "1" ? "in 1h 12m, at 14:00" : "", later: true,
    };
    const host: NewChatAccount = {
      label: "work · Team", where: "on gpu-lab", machine: "gpu-lab", folders: [],
      home: { path: "", short: "~", talpy: "Opens in a terminal: Claude may not trust this folder yet", background: false },
      other: "type", homeDir: "/home/alice", otherTalpy: "Opens in a terminal: Claude may not trust this folder yet", otherBackground: false,
      places: places.slice(0, 2), off: [], blocked: "", needsTask: "", limit: "", later: true,
    };
    const accounts = params.get("accounts") === "1" ? [here]
      : [here, { ...here, label: "personal · Pro", limit: "" }, host, { ...host, label: "build · Max", where: "in web on gpu-lab", machine: "web on gpu-lab",
                                                                          places: places.slice(1, 2), off: ["Talpy Chat isn't offered: web on gpu-lab is stopped"] }];
    const plan = params.get("plan") === "1";
    const form: NewChatForm = {
      title: plan ? "Carry out “Split the parser in two”" : "New chat", plan, task: "",
      taskHint: plan ? "Anything to add? (optional: the plan is its first message)" : "What should Claude do? (optional)",
      accounts, account: params.get("host") === "1" ? 2 : 0, fixed: plan, place: "talpy",
      model: "opus", effort: "xhigh", mode: "auto",
      models: [["opus", "Opus"], ["sonnet", "Sonnet"], ["fable", "Fable"], ["haiku", "Haiku"], ["", "Claude's default model"]].map(([value, label]) => ({ value, label })),
      efforts: [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high"], ["max", "Max"], ["", "Claude's default effort"]].map(([value, label]) => ({ value, label })),
      modes: [
        ["default", "Manual", "asks you before it edits files or runs commands"],
        ["acceptEdits", "Accept edits", "edits files without asking; other actions still ask you"],
        ["plan", "Plan mode", "looks around and writes a plan, changes nothing until you approve it"],
        ["auto", "Auto mode", "goes ahead with what it judges safe, asks you about the rest"],
        ["dontAsk", "Don't ask", "what isn't allowed already is refused, without asking you"],
        ["bypassPermissions", "Bypass permissions", "runs everything without asking"],
        ["", "Claude's default mode", "the one your Claude settings start chats in"],
      ].map(([value, label, detail]) => ({ value, label, detail })),
    };
    send({ type: "dialog", dialog: { kind: "newChat", id: 1, form } } as never);
    window.addEventListener("harness-post", (event) => {
      const m = (event as CustomEvent).detail as { type: string; id?: number };
      if (m.type === "dialogChoose") send({ type: "dialogUpdate", id: 1, chosen: "/home/alice/projects/new-thing" } as never);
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
      send({ type: "dialog", dialog: { kind: "input", id: 1, title: "New chat on work · Max", prompt: "What should Claude do? The chat starts with it.",
        placeHolder: "e.g. Fix the flaky test in tests/test_jump.py", validates: false } });
    else
      send({ type: "dialog", dialog: { kind: "pick", id: 1, many, live: false, version: 1, title: many ? "Show Claude on SSH hosts" : "New chat on work · Max",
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
          { label: "$(sparkle) Start with a task…", description: "say what Claude should do: it starts right away, also in the background" },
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

// The Recap tab asks for its days, the Permissions tab for what it shows: the made-up ones
window.addEventListener("harness-post", (event) => {
  const m = (event as CustomEvent).detail as { type: string; back?: number; account?: string; span?: "day" | "week" | "all" };
  if (m.type === "perms") send({ type: "perms", data: demoPerms(Date.now()), error: "" });
  if (m.type === "projects") send({ type: "projects", data: demoProjects(Date.now()), error: "", hosts: demoHostProjects(Date.now()) });
  if (m.type === "limits") send({ type: "limits", account: m.account ?? "", data: demoLimits(Date.now(), m.account ?? ""), error: "" });
  // (Move to project…: a made-up answer, as jump.py --move-plan --describe gives one)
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
  const account = m.account ?? "";
  const span = m.span ?? "week";
  send({ type: "week", back, account, span, recap: demoWeek(Date.now(), back, account, span), error: "" });
});
