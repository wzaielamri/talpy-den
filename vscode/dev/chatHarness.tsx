// Feeds the chat tab's page made-up data, the way core/src/chatPanes.ts would: the
// chat, its conversation, and its review when the page asks for it.

import "../webview/chat";
import { options } from "preact";
import { demoWorkflows } from "../../core/src/shared/demo";
import { heldText, shownState } from "../../core/src/shared/model";
import type { Agent, ChatColor, ChatHold, WorkflowRun } from "../../core/src/shared/types";
import { entryOf, unhookedText, type Asks, type Bookmark, type Conversation, type PaneChat, type PaneHostMessage, type PaneItem, type ReviewAnswer, type Side, type UsualReplies } from "../../core/src/shared/pane";
import type { AgentConversation, AgentFacts } from "../../core/src/shared/pane";
import { ACP_CAPABILITIES, type AgentId } from "../../core/src/agents";
import { formOf } from "../../core/src/agents/acp/forms";

const params = new URLSearchParams(location.search);
const now = Date.now();
const ask = params.get("ask");
// ?idle=1: Claude's turn over, nothing at work (with ?route=vscode: a chat open idle in VS Code's Claude panel)
const idle = params.get("idle") === "1";
const route = params.get("route");
// ?ask=question: Claude's questions, answered through the hook
const questions = [
  { question: "Which weeks should the fix cover?", header: "Weeks", multiSelect: false,
    options: [{ label: "ISO weeks only (Recommended)", description: "Week 1 holds the year's first Thursday; 52 or 53 weeks." },
              { label: "US weeks too", description: "Weeks start on Sunday; a setting picks the rule." }] },
  { question: "Which tests should run after the fix?", header: "Tests", multiSelect: true,
    options: [{ label: "Parser tests", description: "npm test -- parser" }, { label: "All unit tests", description: "" },
              { label: "End-to-end", description: "Slow: about 4 minutes" }] },
];

// ?clock=-5: the chat's host is so many minutes off this computer's clock (its items' times)
const clockOff = Number(params.get("clock") ?? 0) * 60_000;
function send(message: PaneHostMessage): void {
  if (clockOff && message.type === "conversation" && message.answer.items)
    message = { ...message, answer: { ...message.answer, items: message.answer.items.map((it) => (it.at ? { ...it, at: it.at + clockOff } : it)) } };
  window.postMessage(message, "*");
}

const chat: PaneChat = {
  host: params.get("host") ?? "", // ?host=lab: an SSH host's chat
  // ?host=lab&watch=fail: its host's watcher keeps failing (the host tag in the warning colour, its tooltip says why)
  watchTrouble: params.get("watch") === "fail" ? "lab: Connection closed by remote host" : "",
  chatId: "demo-chat",
  sessionId: "demo-chat",
  profileDir: ".claude",
  name: "Fix the date parser",
  cwd: "/home/alice/projects/webapp",
  state: ask ? "waiting" : idle ? "idle" : "working",
  stateText: ask ? "Needs input · 1m" : idle ? "Idle · 2m" : "Working · 6m",
  stateShort: ask ? "Needs input" : idle ? "Idle" : "Working",
  // ?route=terminal|vscode: a terminal outside VS Code, or VS Code's Claude panel (else tmux)
  route: route === "terminal" ? "terminal" : route === "vscode" ? "vscode" : "tmux",
  canMove: route === "terminal",
  busy: !idle,
  atWork: !ask && !idle,
  bgStop: params.get("bgStop") !== "0", // ?where=background&bgStop=0: a Claude Code version Stop doesn't know
  // ?rc=1|0: Remote Control on (its tag, its switch pressed) or off (the switch), for a background chat
  remoteControl: params.get("rc") === "1" ? "https://claude.ai/code/session_01DemoRemoteControl" : "",
  remoteSwitch: params.get("rc") === "1" || params.get("rc") === "0",
  remoteCan: !ask,   // (a prompt or question open: Claude's dialog takes the keys)
  activity: "Running the parser tests",
  permission: ask === "question"
    ? { tool: "AskUserQuestion", line: questions[0].question, command: "", file: "", diff: [], always: "", questions,
        request: "1-abcdef02", answer: "hook" }
    : ask
    ? {
        tool: "Edit",
        line: "Edit: src/parse.ts",
        command: "",
        file: "src/parse.ts",
        diff: ["@@ -12,3 +12,3 @@", "   const week = isoWeek(date);", "-  if (week > 52) return 1;", "+  if (week > weeksInYear(date)) return 1;", "   return week;"],
        always: ask === "hook" ? "Edit(src/**)" : "",
        request: ask === "hook" ? "1-abcdef01" : null,
        answer: ask === "none" ? "" : (ask as "hook" | "keys"),
      }
    : null,
  changes: 2,
  reviewPending: false,
  reviewed: true,
  review: { editedAt: now - 60_000, tests: { command: "npm test -- parser", ok: true, at: now - 30_000 } },
  queued: params.get("queued") === "1" ? { id: "q1", prompt: "Then update the changelog.", error: "" } : null,
  // ?where=background|closed|claude|vscode|terminal: where it runs (else tmux)
  where: (params.get("where") as PaneChat["where"] | null) ?? (route === "terminal" ? "terminal" : route === "vscode" ? "claude" : "tmux"),
  terminalApp: params.get("where") === "terminal" || params.get("route") === "terminal" ? "Konsole" : "",
  attached: params.get("where") === "background" ? { in: "terminal", app: "Konsole" } : null,
  profile: "work",
  shared: params.get("shared") === "1" || params.get("tags") === "1" ? { profiles: ["work", "personal"], forkOf: null } as unknown as PaneChat["shared"] : null,
  mode: "auto",
  modeSwitch: false,
  plan: { title: "Fix the week numbers" },
  // (?agents=0: none; ?agents=one: one of them runs)
  agents: params.get("agents") === "0" ? null : {
    running: 2, done: 2, stopped: 0, total: 4,
    tree: [
      { id: "a1", parent: null, depth: 0, type: "Explore", description: "Find where weeks are computed", status: "done", activity: "", started: now - 380_000, updated: now - 330_000 },
      { id: "a2", parent: null, depth: 0, type: "general-purpose", description: "Check the other date helpers", status: "running", activity: "Searching for weeksInYear", started: now - 200_000, updated: now - 5_000,
        model: "Sonnet 5.5", task: "Check whether the other date helpers in src/dates.ts cap weeks at 52 too.", steps: ["Read: dates.ts", "Grep: weeksInYear"], toolCalls: 6, tokens: 41_200 },
      { id: "a4", parent: "a2", depth: 1, type: "Explore", description: "Read the calendar module", status: "running", activity: "Reading calendar.ts", started: now - 60_000, updated: now - 3_000 },
      { id: "a3", parent: null, depth: 0, type: "Explore", description: "Look for week tests", status: "done", activity: "", started: now - 380_000, updated: now - 300_000 },
    ],
  },
  // ?tasks=0: no task list (the strip shows its subagents' line alone, or after its workflows); ?tasks=open: its line unfolded
  tasks: params.get("tasks") === "0" ? null : {
    done: 2, total: 4, current: "Running the parser tests",
    items: [
      { subject: "Find why week 53 becomes week 1", status: "completed" },
      { subject: "Fix isoWeek for long years", status: "completed" },
      { subject: "Run the parser tests", status: "in_progress" },
      { subject: "Add a test for 2026-12-31", status: "pending" },
    ],
  },
  // its header's ⋯: the menu of a chat at work in tmux (?color=red: one it was given)
  menu: {
    ref: { key: "demo-chat", sessionId: "demo-chat", chatId: "demo-chat", profileDir: ".claude", name: "Fix the date parser", kind: "interactive", pid: 4242,
           state: ask ? "waiting" : "working", tmux: true },
    fresh: false, color: (params.get("color") as ChatColor | null) ?? null, notify: true, starred: false, keep: ask ? "none" : "off", kept: null, goOnAt: null,
    place: "Switch to the terminal running this chat", rename: true, continueWith: "", share: false, moveAccount: false, moveToClaudeCode: false, remote: null,
    remoteCan: !ask, stop: "Interrupt or Stop This Chat…", working: !ask, hide: false, remove: false,
  },
};
// ?tags=1: shared (it can move to another account) and keeping going: the header's tags a click acts on
if (params.get("tags") === "1")
  Object.assign(chat.menu, { moveAccount: true, keep: "on", kept: { chat: "demo-chat", profile: ".claude", name: "Fix the date parser", since: now, wentOnAt: null, tries: 0, note: "", error: "" } });
// ?wf=1: a workflow at work (Claude Code's Workflow tool: its line between the tasks' and the subagents'; with the
// harness's tasks and subagents, the strip's three kinds of line); ?wf=all: with one that ended a
// minute ago, one that failed and one stopped, both long ago (under "2 earlier workflows"); ?wf=open: the one at work
// unfolded (its phases and agents), its running agent too; ?wf=many: 50 agents in its phases (the newest 40 listed;
// &phases=open: its done phase's agents shown too)
const wf = params.get("wf");
if (wf) {
  const run = demoWorkflows(now)!.runs[0];
  const runs: WorkflowRun[] = [run];
  if (wf === "all" || wf === "open")
    runs.push(
      { ...run, id: "wf_done", name: "release-notes", description: "Write the release notes from the merged pull requests", state: "done",
        startedAt: now - 30 * 60_000, endedAt: now - 60_000, tokens: 402_300, done: 4, total: 4, phase: "Write",
        phases: [{ title: "Gather", detail: "", state: "done", done: 3, failed: 0, running: 0, total: 3 },
                 { title: "Write", detail: "", state: "done", done: 1, failed: 0, running: 0, total: 1 }], agents: [] },
      { ...run, id: "wf_failed", name: "flaky-tests-hunt", description: "", state: "failed", startedAt: now - 5 * 3600_000,
        endedAt: now - 4 * 3600_000, tokens: 1_204_000, done: 5, failed: 1, total: 6, phase: "Check",
        phases: [{ title: "Run", detail: "", state: "done", done: 5, failed: 0, running: 0, total: 5 },
                 { title: "Check", detail: "", state: "failed", done: 0, failed: 1, running: 0, total: 1 }], agents: [] },
      { ...run, id: "wf_stopped", name: "dependency-bumps", description: "", state: "stopped", startedAt: now - 9 * 3600_000,
        endedAt: now - 8 * 3600_000, tokens: 88_100, done: 1, failed: 0, total: 2, phase: "Bump",
        phases: [{ title: "Bump", detail: "", state: "stopped", done: 1, failed: 0, running: 0, total: 2 }], agents: [] },
    );
  if (wf === "many") {
    const agents = Array.from({ length: 40 }, (_, i) => ({ ...run.agents[i % 2], id: `m${i}`, description: `check:module-${i + 1}`,
      phase: i < 30 ? "Build" : "Review", status: i < 37 ? "done" : "running", started: now - (50 - i) * 60_000 }));
    Object.assign(run, { agents, agentsLeft: 10, done: 47, total: 50, phases: [
      { ...run.phases[0], done: 40, total: 40 }, { ...run.phases[1], done: 7, running: 3, total: 10 }, run.phases[2]] });
  }
  chat.workflows = { running: 1, total: runs.length, runs };
  if (wf === "many" && params.get("phases") === "open")
    setTimeout(() => {
      document.querySelector<HTMLButtonElement>(".wf-running")?.click();
      setTimeout(() => document.querySelector<HTMLButtonElement>(".wfp-done .wf-phase-line")?.click(), 100);
    }, 700);
  if (wf === "open")
    setTimeout(() => {
      document.querySelector<HTMLButtonElement>(".wf-running")?.click();
      setTimeout(() => document.querySelector<HTMLButtonElement>(".wf-tree .ag-running .agent-head")?.click(), 100);
    }, 700);
}

// ?ask=keys&held=done|snooze: the chat that waits, put aside (its menu's Mark as Done, Snooze for 2 hours 4 minutes
// ago): its bar says it as its row does (chatPanes.ts: shown, stateText)
const heldOf = params.get("held");
if (heldOf === "done" || heldOf === "snooze") {
  const hold: ChatHold = { kind: heldOf, at: now - 4 * 60_000, until: heldOf === "snooze" ? now + 2 * 3_600_000 : null, said: "00000000", ask: null };
  Object.assign(chat, { shown: shownState({ state: chat.state, held: hold }), stateText: heldText(hold, now), stateShort: heldText(hold, now) });
}

// ?agents=one: one subagent runs (with ?tasks=0 the strip's line says its task, then the call it's on)
if (params.get("agents") === "one" && chat.agents) {
  const tree = chat.agents.tree.filter((a) => a.id !== "a4");
  chat.agents = { ...chat.agents, tree, running: 1, total: tree.length };
}
// ?agents=many: 14 more that ended before them, the oldest first as the status lists them (one with one it started):
// the 5 newest listed (the running one and 4 that ended), "Show 12 Earlier Agents" for the others
if (params.get("agents") === "many" && chat.agents) {
  const older: Agent[] = Array.from({ length: 14 }, (_, i) => ({ id: `e${i}`, parent: null, depth: 0, type: "Explore", description: `Check module-${i + 1}`,
    status: i === 3 ? "failed" : "done", activity: "", started: now - (40 - i) * 60_000, updated: now - (39 - i) * 60_000 }));
  older.splice(6, 0, { ...older[5], id: "e5a", parent: "e5", depth: 1, description: "Read module-6's tests", started: now - 34 * 60_000 });
  const tree = [...older, ...chat.agents.tree];
  chat.agents = { ...chat.agents, tree, done: tree.length - 3, failed: 1, total: tree.length };
}
// ?agents=deep: the running one started 8 (7 more that ended): its own 5 newest listed under it, the running one
// counted, "Show 3 Earlier Agents" under them
if (params.get("agents") === "deep" && chat.agents) {
  const kids: Agent[] = Array.from({ length: 7 }, (_, i) => ({ id: `k${i}`, parent: "a2", depth: 1, type: "Explore", description: `Read part ${i + 1} of the calendar`,
    status: "done", activity: "", started: now - (190 - i * 10) * 1000, updated: now - (180 - i * 10) * 1000 }));
  const tree = chat.agents.tree.flatMap((a) => (a.id === "a2" ? [a, ...kids] : [a]));
  chat.agents = { ...chat.agents, tree, done: chat.agents.done + 7, total: tree.length };
}

const items: PaneItem[] = [
  { kind: "you", key: "u1", text: "Week 53 dates come out as week 1. Find out why and fix it, with a test.", at: now - 400_000 },
  { kind: "claude", key: "m1", text: "I'll look at how **week numbers** are computed in `src/parse.ts` first.", at: now - 390_000 },
  { kind: "tool", key: "t1", name: "Read", line: "Read: parse.ts", status: "ok", input: "file_path: /home/alice/projects/webapp/src/parse.ts", output: "     1\timport { isoWeek } from './dates';\n     2\t\n     3\texport function parse(text: string) {\n     4\t  const date = new Date(text); // UTC\n     5\t  return { date, week: isoWeek(date) };\n     6\t}", summary: "6 lines", at: now - 380_000 },
  { kind: "tool", key: "t2", name: "Bash", line: "Bash: npm test -- parser", status: "error", input: "$ npm test -- parser", output: "FAIL src/parse.test.ts\n  ✕ week 53 of 2026 (4 ms)", summary: "FAIL src/parse.test.ts … +1 line", at: now - 300_000 },
  { kind: "claude", key: "m2/thinking", thinking: true, text: "The test fails at the year's last week, so `isoWeek` is where to look.", at: now - 210_000 },
  {
    kind: "claude",
    key: "m2",
    text: "Found it: `isoWeek` caps weeks at 52.\n\n## What changes\n\n1. Use `weeksInYear(date)` instead of `52`\n2. Add a test for 2026-12-31\n\n```ts\nif (week > weeksInYear(date)) return 1;\n```\n\nSee [the ISO week rules](https://en.wikipedia.org/wiki/ISO_week_date).",
    at: now - 200_000,
  },
  { kind: "tool", key: "t3", name: "Edit", line: "Edit: parse.ts", status: "ok", input: "/home/alice/projects/webapp/src/parse.ts\n-  if (week > 52) return 1;\n+  if (week > weeksInYear(date)) return 1;", output: "", summary: "2 lines added, 1 removed", at: now - 100_000,
    diff: ["@@ -10,5 +10,6 @@ export function isoWeek(date: Date)", "   const start = startOfIsoYear(date);", "   const week = Math.floor((date - start) / WEEK) + 1;",
           "-  if (week > 52) return 1;", "+  if (week > weeksInYear(date)) return 1;", "+  // (a year has 53 weeks when it starts or ends on a Thursday)", "   return week;", " }"] },
  { kind: "tool", key: "t5", name: "Write", line: "Write: parse.test.ts", status: "ok", input: "", output: "", summary: "5 lines", at: now - 95_000,
    diff: ["@@ -0,0 +1,5 @@", "+import { parse } from './parse';", "+", "+test('week 53 of 2026', () => {", "+  expect(parse('2026-12-31').week).toBe(53);", "+});"] },
  { kind: "note", key: "n1", text: "Interrupted", at: now - 90_000 },
  { kind: "you", key: "u2", text: "Go on, and run the parser tests again.", at: now - 80_000 },
  { kind: "tool", key: "t4", name: "Bash", line: "Bash: npm test -- parser", status: "open", input: "$ npm test -- parser", output: "", at: now - 10_000 },
];

// ?agent=acp:gemini: another coding agent's chat (Gemini CLI's, as the core's agents' host reads it: agents/acp/read.ts):
// at work, asking a permission with four choices of its own (&ask=form: a form of its own instead, its questions and
// its answers' checks the core's own, forms.ts, its words for it (&said=html: words that look like HTML); &ask=allowonly:
// a permission with no No of its own, only its Stop; &ask=plan: a plan of its own to approve; &ask=none: nothing),
// its plan as the task strip, its replies and steps (a diff, a step whose title is HTML, drawn as text), its model,
// mode and a switch of its own as pickers (&pictures=1: it takes pictures), its context's numbers alone (&compact=1: it has
// a / command to sum the chat up; &compact=hint: one that takes what to keep). ?agent=acp:github-copilot-cli: GitHub Copilot's,
// the plain agent icon, its own models and modes, a permission with three choices; ?agent=acp:codex-acp: Codex's, the same
// with its own four settings
const agentId = params.get("agent") as AgentId | null;
const copilot = agentId === "acp:github-copilot-cli";
const codex = agentId === "acp:codex-acp";
const agentName = copilot ? "GitHub Copilot" : codex ? "Codex" : "Gemini CLI";
const agentIcon = copilot || codex ? null : "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M8 1l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#4285f4"/></svg>');
// (&models=long: a list worth searching, one of them starred, two used last)
const manyModels = params.get("models") === "long" ? Array.from({ length: 22 }, (_, i) => ({ value: `example-${i + 1}`, name: `Example ${i + 1}` })) : [];
const agentCompact = params.get("compact") === "hint" ? { command: "/compress", hint: "what the summary must keep" } : params.has("compact") ? { command: "/compact" } : null;
let agentOptions: Conversation["configOptions"] = copilot ? [
  { id: "model", name: "Model", category: "model", type: "select", value: "gpt-5", options: [{ value: "gpt-5", name: "GPT-5" }, { value: "gpt-5-mini", name: "GPT-5 mini" }] },
  { id: "mode", name: "Mode", category: "mode", type: "select", value: "agent", options: [{ value: "agent", name: "Agent" }, { value: "plan", name: "Plan" }] },
] : codex ? [
  { id: "mode", name: "Mode", category: "mode", type: "select", value: "workspace-write",
    options: [{ value: "read-only", name: "Read-only" }, { value: "workspace-write", name: "Workspace access" }, { value: "agent", name: "Auto review" }, { value: "agent-full-access", name: "Full access" }] },
  { id: "model", name: "Model", category: "model", type: "select", value: "gpt-5-codex", options: [{ value: "gpt-5-codex", name: "GPT-5-Codex" }, { value: "gpt-5", name: "GPT-5" }] },
  { id: "reasoning_effort", name: "Reasoning effort", category: "thought_level", type: "select", value: "medium",
    options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }] },
  { id: "collaboration_mode", name: "Collaboration mode", category: "collaboration_mode", type: "select", value: "default", options: [{ value: "default", name: "Default" }, { value: "plan", name: "Plan" }] },
] : [
  { id: "model", name: "Model", category: "model", type: "select", value: "gemini-3-pro",
    options: [{ value: "gemini-3-pro", name: "Gemini 3 Pro" }, { value: "gemini-3-flash", name: "Gemini 3 Flash" }, ...manyModels] },
  { id: "sandbox", name: "Sandbox", category: "other", type: "boolean", value: true },
  { id: "mode", name: "Approval mode", category: "mode", type: "select", value: "default",
    options: [{ value: "default", name: "Ask first" }, { value: "auto_edit", name: "Accept edits" }, { value: "yolo", name: "Allow everything" }] },
];
// (its form as the agent asks it: a pattern for its branch, which nothing here checks, and a length the core does.
// &fields=proto: three in its pull request's place, named as Object.prototype's members, "__proto__" an own key as the
// agent's JSON has it)
const protoFields = () => (params.get("fields") === "proto"
  ? Object.fromEntries(["constructor", "__proto__", "hasOwnProperty"].map((k) => [k, { type: "string", title: k, description: k }]))
  : { pullRequest: { type: "boolean", title: "Pull request", description: "Open a pull request?", default: true } });
const agentForm = formOf({ type: "object", required: ["branch"], properties: {
  branch: { type: "string", title: "Branch", description: "Which branch should the fix go on?", default: "fix/week-53", pattern: "^[a-z0-9/._-]+$", maxLength: 40 },
  ...protoFields(),
} })!;
// (a permission of its own, with four choices)
const agentRunAsk = (request: string, allowOnly = false) => ({
  tool: "execute", line: "npm test -- parser", key: request, command: "npm test -- parser", file: "", diff: [], always: "", request, toolUse: "tool/t9", answer: "acp" as const,
  options: [{ id: "proceed_once", label: "Allow Once", kind: "allow_once" as const }, { id: "proceed_always", label: copilot ? "Always Allow" : codex ? "Allow for Session" : "Always allow npm", kind: "allow_always" as const },
            // (&always=long: one whose button can't say it all)
            ...(params.get("always") === "long" ? [{ id: "prefix", label: "Yes, and don't ask again for commands t…", kind: "allow_always" as const,
                                                      whole: "Yes, and don't ask again for commands that start with `npm`" }] : []),
            ...(allowOnly ? [] : copilot || codex ? [{ id: "cancel", label: "Deny", kind: "reject_once" as const }] : [{ id: "cancel", label: "Reject", kind: "reject_once" as const }, { id: "cancel_always", label: "Always reject", kind: "reject_always" as const }])] });
if (agentId) {
  const asks = params.get("ask") ?? "permission";
  const permission = asks === "none" ? null : asks === "form"
    ? { tool: "tool", line: params.get("said") === "html" ? "Pick a branch <img src=x onerror=alert(1)> for the fix" : "The fix is ready to commit. Where should it go?",
        command: "", file: "", diff: [], always: "", request: "ask-form", answer: "acp" as const, options: [], questions: agentForm.questions }
    : asks === "plan" ? { ...agentRunAsk("ask-1"), tool: "switch_mode", line: "Implement this plan?", command: "",
        plan: { title: "Week 53 in the date parser", file: "", cut: false, text: "# Week 53 in the date parser\n\n1. Use `weeksInYear(date)` in `isoWeek`, not 52\n2. Add a test for 2026-12-31\n3. Run the parser tests\n\nNothing else that reads a week changes." },
        options: [{ id: "yes", label: "Yes, implement this plan", kind: "allow_once" as const },
                  { id: "no", label: "No, and tell Gemini CLI what to do diffe…", whole: "No, and tell Gemini CLI what to do differently", kind: "reject_once" as const }] }
    : agentRunAsk("ask-1", asks === "allowonly");
  Object.assign(chat, {
    profileDir: agentId, agent: agentId, agentName, agentIcon, profile: agentName, state: permission ? "waiting" : "working",
    stateText: permission ? "Needs input · 1m" : "Working · 6m", stateShort: permission ? "Needs input" : "Working", route: "background", canMove: false,
    busy: true, atWork: !permission, bgStop: false, remoteControl: "", remoteSwitch: false, remoteCan: false, activity: "Running the parser tests",
    permission, where: "closed", terminalApp: "", attached: null, shared: null, mode: "", modeSwitch: false, plan: null, agents: null, workflows: null,
    changes: 0, reviewPending: false, reviewed: true, review: null,
    tasks: { done: 1, total: 3, current: "Fix isoWeek for long years", items: [
      { subject: "Find why week 53 becomes week 1", status: "completed" }, { subject: "Fix isoWeek for long years", status: "in_progress" },
      { subject: "Add a test for 2026-12-31", status: "pending" }] },
    menu: { ...chat.menu, ref: { ...chat.menu.ref, profileDir: agentId, pid: null, kind: "chat", tmux: false }, keep: "none", goOnAt: null, place: "", rename: true,
            share: false, moveAccount: false, moveToClaudeCode: false, remote: null, remoteCan: false, stop: permission ? null : "Interrupt This Chat", go: [] },
    // (&usage=1: how much of its plan is used, as GitHub Copilot's says)
    ...(params.get("usage") === "1" ? { usage: { login: "octocat", updatedAt: Date.now() - 240_000, window: { key: "premium_interactions", label: "AI credits", unit: "AI credits",
      pct: 72, used: 1080, total: 1500, resetsAt: Date.now() + 9.3 * 86400_000, reset: false } } } : {}),
  });
  items.splice(0, items.length,
    { kind: "you", key: "u1", text: "Week 53 dates come out as week 1. Find out why and fix it, with a test.", at: now - 400_000 },
    { kind: "claude", key: "m1", name: agentName, text: "I'll look at how **week numbers** are computed in `src/parse.ts` first.", at: now - 390_000 },
    { kind: "tool", key: "t1", name: "Read src/parse.ts", line: "Read src/parse.ts", status: "ok", input: "", output: "", at: now - 380_000 },
    { kind: "tool", key: "t2", name: "<img src=x onerror=alert(1)>", line: "<img src=x onerror=alert(1)>", status: "ok", input: "", output: "", at: now - 370_000 },
    { kind: "claude", key: "m2", name: agentName, text: "Found it: `isoWeek` caps weeks at 52. I'll use `weeksInYear(date)` instead.", at: now - 200_000 },
    { kind: "tool", key: "t3", name: "Edit src/parse.ts", line: "Edit src/parse.ts", status: "ok", input: "", output: "", summary: "1 line added, 1 removed", at: now - 100_000,
      diff: ["@@ -12,3 +12,3 @@", "   const week = isoWeek(date);", "-  if (week > 52) return 1;", "+  if (week > weeksInYear(date)) return 1;", "   return week;"] },
    { kind: "tool", key: "t9", name: "npm test -- parser", line: "npm test -- parser", status: "open", input: "", output: "", at: now - 10_000 },
  );
}

const review: ReviewAnswer = {
  ok: true,
  message: "Fix the date parser\n\nWeek 53 dates came out as week 1: isoWeek capped weeks at 52.",
  files: [
    { label: "src/parse.ts", path: "/home/alice/projects/webapp/src/parse.ts", added: 1, removed: 1, created: false, deleted: false, binary: false, unknown: false,
      diff: ["@@ -12,3 +12,3 @@", "   const week = isoWeek(date);", "-  if (week > 52) return 1;", "+  if (week > weeksInYear(date)) return 1;", "   return week;"] },
    { label: "src/parse.test.ts", path: "/home/alice/projects/webapp/src/parse.test.ts", added: 6, removed: 0, created: true, deleted: false, binary: false, unknown: false,
      diff: ["@@ -0,0 +1,6 @@", "+import { parse } from './parse';", "+", "+test('week 53 of 2026', () => {", "+  expect(parse('2026-12-31').week).toBe(53);", "+});", "+"] },
    { label: "~/notes/dates.md", path: "/home/alice/notes/dates.md", added: null, removed: null, created: false, deleted: false, binary: false, unknown: true,
      diff: [], now: ["# Dates", "", "- ISO weeks: week 1 holds the first Thursday", "- 2026 has 53 weeks"] },
  ],
  tests: { command: "npm test -- parser", ok: true, at: now - 30_000 },
  editedAt: now - 60_000,
  repos: ["/home/alice/projects/webapp"],
};

// ?tasks=open: the tasks unfolded (their line clicked); ?agents=open: its subagents unfolded (their line clicked), the
// first running one's details too; both: both
const unfold = [params.get("tasks") === "open" ? ".pane-tasks:not(.pane-agents) > .pane-tasks-line" : "",
                params.get("agents") === "open" ? ".pane-agents > .pane-tasks-line" : ""].filter(Boolean);
if (unfold.length)
  setTimeout(() => {
    for (const it of unfold) document.querySelector<HTMLButtonElement>(it)?.click();
    if (params.get("agents") === "open") setTimeout(() => document.querySelector<HTMLButtonElement>(".pane-agents .ag-running .agent-head")?.click(), 100);
  }, 700);

// ?open=1: every tool call unfolded (clicked once the conversation shows; with ?bookmarks: their list)
if (params.get("open") === "1" && !params.get("bookmarks"))
  setTimeout(() => document.querySelectorAll<HTMLButtonElement>(".pane-tool-line").forEach((b, i) => setTimeout(() => b.click(), 60 * i)), 900);

// ?pics=1: your last message with two pictures (thumbnails; ?pics=big: the first one opened big)
if (params.get("pics")) {
  const pic = "/home/alice/.cache/talpy-den/images/20261103-162501.png";
  items.push({ kind: "you", key: "p1", text: `[Image: ${pic}] [Image: ${pic.replace("01.png", "14.png")}] the badge looks cut off here`, at: now,
               thumbs: [{ path: pic, src: "../media/icon.png" }, { path: pic.replace("01.png", "14.png"), src: "../media/talpy.svg" }] });
  if (params.get("pics") === "big")
    setTimeout(() => document.querySelector<HTMLButtonElement>(".pane-you-pic")?.click(), 900);
}

// ?queue=1: a message in Claude's queue, and one sent while it works (held: Edit / ✕ / Send Now)
if (params.get("queue") === "1") {
  items.push({ kind: "you", key: "q1", text: "Also check week 1 of 2027.", queued: true, at: now });
  setTimeout(() => {
    const box = document.querySelector<HTMLTextAreaElement>(".pane-reply");
    if (!box) return;
    box.focus();
    box.value = "And run the whole suite after.";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    setTimeout(() => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })), 50);
  }, 600);
}

// ?answers=1: your answers in the chat: one question, several (a multi-select, what you typed, a note), a
// plan approved and one kept planning, a Deny with a note, a question declined; ?answers=open: unfolded
if (params.get("answers")) {
  const picked = (q: (typeof questions)[number], labels: string[]) => ({ ...q, picked: labels });
  const plan = "# Fix the week numbers\n\n1. Make `isoWeek` count 53 weeks in a long year.\n2. Add a test for 2026-12-31.";
  items.splice(0, items.length,
    { kind: "you", key: "u1", text: "Week 53 dates come out as week 1. Find out why and fix it, with a test.", at: now - 400_000 },
    { kind: "tool", key: "a1", name: "AskUserQuestion", line: "AskUserQuestion: Which weeks should the fix cover?", status: "ok", summary: "Answered", at: now - 390_000,
      asked: { state: "answered", questions: [picked(questions[0], ["ISO weeks only (Recommended)"])] } },
    { kind: "you", key: "a1/answer", text: "ISO weeks only (Recommended)", answered: "question", at: now - 385_000 },
    { kind: "claude", key: "m1", text: "ISO weeks it is. Two more things before I start:", at: now - 380_000 },
    { kind: "tool", key: "a2", name: "AskUserQuestion", line: "AskUserQuestion: Which tests should run after the fix?", status: "ok", summary: "Answered", at: now - 370_000,
      asked: { state: "answered", questions: [picked(questions[1], ["Parser tests", "All unit tests"]),
                                              { question: "Anything else to keep in mind?", header: "Notes", multiSelect: false, options: [{ label: "No", description: "" }], picked: [] }] } },
    { kind: "you", key: "a2/answer", text: "Tests: Parser tests, All unit tests\nskip the slow ones today\nNotes: keep the old week helper for the reports", answered: "question", at: now - 365_000 },
    { kind: "tool", key: "p1", name: "ExitPlanMode", line: "ExitPlanMode", status: "error", summary: "Keep planning", at: now - 300_000,
      asked: { state: "keep", plan, title: "Fix the week numbers" } },
    { kind: "you", key: "p1/answer", text: "Keep planning\nalso cover week 1 of 2027", answered: "plan", at: now - 295_000 },
    { kind: "tool", key: "p2", name: "ExitPlanMode", line: "ExitPlanMode", status: "ok", summary: "Approved", at: now - 200_000,
      asked: { state: "approved", plan: plan + "\n3. Check week 1 of 2027.", title: "Fix the week numbers" } },
    { kind: "you", key: "p2/answer", text: "Approved the plan", answered: "plan", at: now - 195_000 },
    { kind: "tool", key: "e1", name: "Edit", line: "Edit: dates.ts", status: "error", summary: "Denied", at: now - 120_000, asked: { state: "denied" },
      input: "/home/alice/projects/webapp/src/dates.ts", output: "", diff: ["@@ -3,1 +3,1 @@", "-export const WEEKS = 52;", "+export const WEEKS = 53;"] },
    { kind: "you", key: "e1/answer", text: "Don't change the constant: the reports use it", answered: "permission", at: now - 115_000 },
    { kind: "tool", key: "a3", name: "AskUserQuestion", line: "AskUserQuestion: Should I also fix the US weeks?", status: "error", summary: "Declined", at: now - 60_000,
      asked: { state: "declined", questions: [{ question: "Should I also fix the US weeks?", header: "US weeks", multiSelect: false,
                                                 options: [{ label: "Yes", description: "" }, { label: "No", description: "" }], picked: [] }] } },
    { kind: "claude", key: "m2", text: "All right: only ISO weeks. Running the parser tests now.", at: now - 50_000 },
  );
  if (params.get("answers") === "open")
    setTimeout(() => document.querySelectorAll<HTMLButtonElement>(".pane-asked-toggle").forEach((b) => b.click()), 900);
}

// ?made=1: what a chat made under its steps and its reply (a picture it wrote, a big one, one it read, a plan, a
// page, one gone, a PDF); ?made=open: each unfolded (a page's source too); &host=lab: an SSH host's (the big picture
// can't be brought here: its Open and Save As… say why); a picture's Save As… answers as the core does.
// ?made=video&video=ADDRESS: the videos a chat made, one that plays (from ADDRESS) and one no player here can
// &agent=acp:gemini: another agent's chat, its files the same lines, and a picture it sent as its bytes
// A PDF has three pages (their text in the browser's own fonts), its bytes in two parts, as the core sends a big one's
function madePdf(): string {
  const sheets = ["The report", "By week", "By month"].map((title) => [`BT /F1 24 Tf 64 720 Td (${title}) Tj ET`,
    ...Array.from({ length: 28 }, (_, i) => `BT /F2 11 Tf 64 ${680 - i * 20} Td (${i + 1}. 2026 has 53 weeks, so its last four days are in week 53, not in week 1 of 2027.) Tj ET`)].join("\n"));
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", `<</Type/Pages/Count ${sheets.length}/Kids[${sheets.map((_, i) => `${5 + 2 * i} 0 R`).join(" ")}]>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ...sheets.flatMap((s, i) => [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${6 + 2 * i} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`])];
  let text = "%PDF-1.7\n";
  const at = objects.map((o, i) => [text.length, (text += `${i + 1} 0 obj\n${o}\nendobj\n`)][0] as number);
  const xref = text.length;
  return `${text}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`
    + `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
}
const madeSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#2aa198"/>'
  + '<path d="M18 34l9 9 19-21" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round"/></svg>';
const madeFiles: Record<string, { src?: string; sound?: boolean; text?: string; cut?: boolean } | { ok: false; message: string; big?: boolean }> = {
  "/home/alice/projects/webapp/media/curves.png": params.get("host")
    ? { ok: false, big: true, message: "It's too big to show here (a file of 41 MB)" } : { src: "../media/icon.png" },
  "/home/alice/projects/webapp/media/badge.svg": { src: "data:image/svg+xml;base64," + btoa(madeSvg) },
  "/tmp/shots/week53.png": { src: "../media/icon.png" },
  "": { src: "../media/icon.png" }, // (a picture an agent sent)
  "/home/alice/projects/webapp/media/weeks.mp4": { src: params.get("video") ?? "", sound: true },
  "/home/alice/projects/webapp/media/weeks.avif.mkv": { src: "data:video/x-matroska;base64,AAAA" },
  "/home/alice/projects/webapp/docs/week-53.md": { text: "# Week 53\n\n`isoWeek` counted 52 weeks in every year. **2026 has 53**, so its last four days came out as week 1.\n\n| Date | Before | Now |\n| --- | --- | --- |\n| 2026-12-27 | 52 | 52 |\n| 2026-12-31 | 1 | 53 |\n| 2027-01-04 | 1 | 1 |\n\n- The report's table has a row for week 53\n- The badge is drawn from the same number" },
  "/home/alice/.claude/plans/brave-otter.md": { text: "# Fix the week numbers\n\n1. Make `isoWeek` count 53 weeks in a long year.\n2. Add a test for **2026-12-31**.\n3. Check week 1 of 2027." },
  "/home/alice/projects/webapp/report/weeks.html": { text: "<!doctype html>\n<title>Weeks</title>\n<table>\n  <tr><td>2026-W53</td><td>ok</td></tr>\n</table>", cut: true },
};
if (params.get("made")) {
  const made = (key: string, path: string, type: "picture" | "plan" | "page" | "file", size: number | null, more: object = {}, text?: string): PaneItem =>
    ({ kind: "made", key, of: key.split("/made/")[0], at: now - 100_000, text: text ?? path.split("/").pop(),
       made: { path, type, name: path.split("/").pop()!, size, short: [chat.cwd + "/", "/home/alice/"].flatMap((at, n) => (path.startsWith(at) ? [(n ? "~/" : "") + path.slice(at.length)] : [])), ...more } });
  items.splice(0, items.length,
    { kind: "you", key: "u1", text: "Draw a badge for week 53, check how the report looks, and write down the plan.", at: now - 400_000 },
    { kind: "tool", key: "w1", name: "Write", line: "Write: badge.svg", status: "ok", summary: "1 line", at: now - 390_000, diff: [] },
    made("w1/made/0", "/home/alice/projects/webapp/media/badge.svg", "picture", 241),
    made("w1/made/1", "/home/alice/projects/webapp/media/curves.png", "picture", 41_900_000),
    { kind: "tool", key: "p1", name: "Write", line: "Write: brave-otter.md", status: "ok", summary: "6 lines", at: now - 380_000, diff: [] },
    made("p1/made/0", "/home/alice/.claude/plans/brave-otter.md", "plan", 3172, {}, "Plan: Fix the week numbers"),
    { kind: "tool", key: "e1", name: "Edit", line: "Edit: weeks.html", status: "ok", summary: "2 lines added, 1 removed", at: now - 370_000, diff: [] },
    made("e1/made/0", "/home/alice/projects/webapp/report/weeks.html", "page", 18_400),
    { kind: "tool", key: "r1", name: "Read", line: "Read: week53.png", status: "ok", summary: "", at: now - 360_000 },
    made("r1/made/0", "/tmp/shots/week53.png", "picture", 41_532, { step: "r1" }),
    { kind: "tool", key: "r2", name: "Read", line: "Read: spec.pdf", status: "ok", summary: "", at: now - 350_000 },
    made("r2/made/0", "/home/alice/projects/webapp/docs/spec.pdf", "file", 242_891),
    { kind: "claude", key: "m1", text: "The badge is in `media/badge.svg`, and the old one, `/tmp/old-badge.png`, is gone now. The plan to read first: `~/.claude/plans/brave-otter.md`.", at: now - 300_000 },
    made("m1/made/0", "/tmp/old-badge.png", "picture", 3_880, { gone: true }),
    made("m1/made/1", "/home/alice/.claude/plans/brave-otter.md", "plan", 3172, {}, "Plan: Fix the week numbers"),
  );
  if (agentId)
    items.splice(0, items.length,
      { kind: "you", key: "u1", text: "Draw the badge for week 53, and write up what changes in the report.", at: now - 400_000 },
      { kind: "tool", key: "t1", name: "Write media/badge.svg", line: "Write media/badge.svg", status: "ok", input: "", output: "", at: now - 390_000 },
      made("t1/made/0", "/home/alice/projects/webapp/media/badge.svg", "picture", 241),
      { kind: "claude", key: "m1", name: agentName, text: "The badge as I see it now:", at: now - 360_000 },
      { ...made("m1/picture/0", "", "picture", 41_532, { step: "acp-9", name: "picture-1.png" }, "picture-1.png"), of: "m1" },
      { kind: "claude", key: "m2", name: agentName, text: "What changes is in `docs/week-53.md`, the whole report in `out/report.pdf`, and `out/weeks.html` has the table.", at: now - 300_000 },
      made("m2/made/0", "/home/alice/projects/webapp/docs/week-53.md", "plan", 1_872),
      made("m2/made/1", "/home/alice/projects/webapp/out/report.pdf", "file", 242_891),
      made("m2/made/2", "/home/alice/projects/webapp/out/weeks.html", "page", 18_400),
      { kind: "claude", key: "m3", name: agentName, text: "Shall I replace the old badge in the header too?", at: now - 200_000 });
  if (params.get("made") === "video")
    items.splice(1, items.length,
      { kind: "tool", key: "v1", name: "Bash", line: "Bash: npm run record", status: "ok", summary: "", at: now - 390_000 },
      made("v1/made/0", "/home/alice/projects/webapp/media/weeks.mp4", "file", 6_623_087, { video: true }),
      made("v1/made/1", "/home/alice/projects/webapp/media/weeks.avif.mkv", "file", 1_204_000, { video: true }),
      { kind: "claude", key: "m2", text: "Recorded: the report going from week 52 to week 53, in `media/weeks.mp4`.", at: now - 300_000 },
    );
  if (params.get("made") === "open")
    setTimeout(() => {
      document.querySelectorAll<HTMLButtonElement>(".pane-made-line").forEach((b) => b.click());
      setTimeout(() => document.querySelectorAll<HTMLButtonElement>(".pane-made-tools button[aria-pressed]").forEach((b) => b.click()), 200);
    }, 900);
}

// ?words=long (with ?ask=… or ?agent=…): a long command to run, more than its box shows
if (params.get("words") === "long" && chat.permission && !chat.permission.questions?.length) {
  const command = ["set -euo pipefail", "for package in parser calendar reports; do", "  npm run build --workspace \"$package\"", "  npm test --workspace \"$package\" -- --run --reporter=dot",
    "done", ...["2026-12-31", "2027-01-01", "2032-12-31"].map((d) => `node scripts/check-week.mjs --date ${d} --expect "$(date -d ${d} +%G-W%V)" --verbose`),
    "npx eslint src test --max-warnings 0", "git add -A", "git commit -m \"Count week 53 in long years\"", "rm -rf build/cache", "git push origin fix/week-53"].join("\n");
  Object.assign(chat.permission, { tool: agentId ? "execute" : "Bash", line: agentId ? "set -euo pipefail" : "Bash: set -euo pipefail", command, file: "", diff: [] });
}

// ?ask=question&answering=1: your answer shows at once, as yours, under the question, till the conversation has it
if (ask === "question" && params.get("answering") === "1") {
  items.push({ kind: "tool", key: "aq", name: "AskUserQuestion", line: "AskUserQuestion: Which weeks should the fix cover?", status: "open", at: now - 5_000,
               asked: { state: "open", questions: questions.map((q) => ({ ...q, picked: [] })) } });
  setTimeout(() => send({ type: "answering", id: 1, ask: chat.permission!, decision: "answer", note: "",
                          answers: { [questions[0].question]: ["US weeks too"], [questions[1].question]: ["Parser tests", "End-to-end"] } }), 800);
}

// what the page sends, answered as the extension would
// ?type=TEXT: typed into the reply box (to see what it offers)
const typed = params.get("type");
if (typed)
  setTimeout(() => {
    const box = document.querySelector<HTMLTextAreaElement>(".pane-reply");
    if (!box) return;
    box.focus();
    box.dispatchEvent(new FocusEvent("focus"));   // (a headless browser's window never has the focus)
    box.value = typed;
    box.setSelectionRange(typed.length, typed.length);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }, 300);

// ?new=1: a new chat's tab (New Chat… in a Talpy Chat tab), empty, with its ⚙ line (&effort=ultracode: the effort
// it starts with); ?new=task: its task sent as its first message at once, Starting… till it's listed
const fresh = params.get("new");
if (fresh)
  Object.assign(chat, { chatId: "new-1", sessionId: "", name: "New chat in ~/repos/app", cwd: "/home/alice/repos/app", state: "done",
                        stateText: "new", route: "background", busy: false, atWork: false, permission: null, changes: 0, where: "new",
                        attached: null, mode: "", plan: null, agents: null, tasks: null, queued: null, canMove: false,
                        fresh: { account: "work · Team", folder: "~/repos/app", plan: "", model: "opus", effort: params.get("effort") ?? "xhigh", mode: "default" },
                        menu: { ...chat.menu, fresh: true } });

// ?chips=yesno|options|either|limit: its turn over, with suggested replies (Claude's question's,
// then your usual ones); ?chipmenu=1: a chip's right-click menu; with ?type=co: what you type
// completed in grey
const chipsOf = params.get("chips");
const asks: Record<string, Asks> = {
  yesno: { kind: "yesno", choices: [{ label: "Yes", send: "Yes", recommended: false }, { label: "No", send: "No", recommended: false }] },
  options: { kind: "options", choices: [
    { label: "1 · Run the linter first", send: "1. Run the linter first", recommended: false },
    { label: "2 · Start the rename on a branch", send: "2. Start the rename on a branch", recommended: true },
    { label: "3 · Leave it as it is", send: "3. Leave it as it is", recommended: false }] },
  either: { kind: "either", choices: [{ label: "Fix the parser first", send: "Fix the parser first", recommended: false },
                                      { label: "Update the tests", send: "Update the tests", recommended: false }] },
};
const usual: UsualReplies = { chips: { asked: ["yes please", "go"], limit: ["continue"], stopped: ["go on"] },
                              ranked: ["continue", "commit and push", "go on", "yes please", "go"] };
const turnEnd: Partial<Conversation> = chipsOf === "limit" ? { ended: "limit", over: true, asks: null }
  : chipsOf ? { ended: "asked", over: true, asks: asks[chipsOf] ?? null, predicted: params.get("predicted") } : {};
if (chipsOf)
  Object.assign(chat, { state: "done", stateText: "done 1 min ago", busy: false, atWork: false, permission: null, queued: null, activity: "" });
// how full its context is (?context=near: close to Claude compacting it; ?context=0: not known), and
// Claude's turn so far on the working line (?turn=new: its first seconds; ?turn=0: not known)
const contextOf = params.get("context");
turnEnd.context = contextOf === "0" ? null : contextOf === "near"
  ? { used: 952000, window: 1000000, compactAt: 967000, left: 2, near: true }
  : /^\d+$/.test(contextOf ?? "")   // (?context=78: that much used)
    ? { used: Math.round(9670 * Number(contextOf)), window: 1000000, compactAt: 967000, left: 100 - Number(contextOf), near: false }
    : { used: 300000, window: 1000000, compactAt: 967000, left: 69, near: false };
const turnOf = params.get("turn");
turnEnd.turn = turnOf === "0" ? null : turnOf === "new" ? { startedAt: Date.now() - 7000, steps: 1 } : { startedAt: Date.now() - 252000, steps: 12 };
// ?ctxmenu=1: the context tag's menu, open (Compact Now, Continue in a New Chat)
if (params.get("ctxmenu") === "1")
  setTimeout(() => document.querySelector<HTMLButtonElement>(".pane-ctx")?.click(), 400);
if (params.get("chipmenu") === "1")
  setTimeout(() => {
    const all = document.querySelectorAll<HTMLButtonElement>(".pane-chip");
    const last = all[all.length - 1];
    if (!last) return;
    const r = last.getBoundingClientRect();
    last.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.bottom + 2 }));
  }, 400);

let nextAsked = false;   // (?next=1 or soon: the next prompt asked once)
// The conversation as the core reads it (again: as another agent's chat changes, its settings say their values now)
const conversationNow = () => ({ type: "conversation" as const, answer: { ok: true, items: fresh ? [] : items, more: !fresh, stamp: "1", ...turnEnd, ...marksOf(), ...sidesOfHarness(),
      // (?recap=1: Claude's own recap, written when you came back: Since you last looked shows it)
      recap: params.get("recap") === "1" ? { text: "You asked to fix the week numbers in the date parser. It's fixed, the parser tests pass, and the next step is to decide whether to merge.", at: now } : null,
      // (what /model and /effort's lists mark: ?ultracode for a chat with it on)
      options: { model: "claude-opus-5-5", effort: params.has("ultracode") ? "xhigh" : "high", ultracode: params.has("ultracode"), next: false },
      // (?agent=acp:gemini: Gemini CLI's, as the core reads another agent's chat)
      ...(agentId ? { agent: agentId, agentName, agentIcon, configOptions: agentOptions, compact: agentCompact, permissions: chat.permission ? [chat.permission] : [], closed: false,
                      capabilities: { ...ACP_CAPABILITIES, pictures: params.get("pictures") === "1" }, options: undefined, recap: null } : {}) } });
window.addEventListener("harness-post", (e: Event) => {
  const m = (e as CustomEvent).detail as { type: string };
  if (m.type === "ready" && params.get("unread") === "1") return;   // (?unread=1: its chat never comes)
  if (m.type === "ready") {
    send({ type: "chat", chat });
    const first = () => send(conversationNow());
    // ?findWords=…(&findKey=…): opened by Find a Chat, as a pane made for it says it at ready (chatPanes.ts): the box's
    // focus, the words found, then the conversation, once it's read
    const findWords = params.get("findWords");
    if (findWords) {
      send({ type: "focusReply", asking: false });
      send({ type: "findWords", words: findWords, ...(params.get("findKey") ? { key: params.get("findKey")! } : {}) });
      setTimeout(first, 300);
    } else first();
    if (fresh === "task") setTimeout(() => send({ type: "startWith", text: "Fix the flaky date test in tests/parser.test.ts" }), 100);
    // ?away=seen|you|long: Since you last looked (pane.py --away), as the tab's first read answers it
    const awayOf = params.get("away");
    if (awayOf) send({ type: "away", away: {
      from: awayOf === "you" ? "you" : "seen", since: now - 2 * 3600_000, key: "m1", stepKey: "t1", steps: awayOf === "long" ? 128 : 12,
      replies: 3, files: ["src/parse.ts", "tests/parser.test.ts", "docs/dates.md"], fileCount: awayOf === "long" ? 14 : 3,
      test: agentId ? null : { command: "npm test -- parser", ok: awayOf !== "long" }, asks: awayOf === "long" ? "" : "question", partial: awayOf === "long" } });
    const tab = params.get("tab");   // ?tab=steps
    if (tab) send({ type: "result", kind: "tab:" + tab, ok: true, message: "" });
    settleMarks();
  } else if (m.type === "made") {   // (pane.py --made: a moment later, as reading it takes)
    const a = m as unknown as { id: number; path: string };
    const f = madeFiles[a.path];
    if (a.path.endsWith(".pdf")) {
      const pdf = madePdf(), half = 3000;
      for (const at of [0, half])
        setTimeout(() => send({ type: "made", id: a.id, ok: true, size: pdf.length, at, data: btoa(pdf.slice(at, at + (at ? pdf.length : half))), ...(at ? {} : { more: true }) }), 120 + at / 100);
    } else setTimeout(() => send(f && !("ok" in f) ? { type: "made", id: a.id, ok: true, ...f }
                                           : f ? { type: "made", id: a.id, ...f }
                                           : { type: "made", id: a.id, ok: false, message: "It isn't there anymore", gone: true }), 120);
  } else if (m.type === "saveMade") {   // (the save dialog, then: saved, under the box)
    const name = (m as unknown as { path: string }).path.split("/").pop();
    setTimeout(() => send({ type: "result", kind: "saveMade", ok: true, message: `Saved as ~/Downloads/${name}` }), 300);
  } else if (m.type === "picture" && params.get("picture") === "wait") {
    // (?picture=wait: a pasted picture still on its way: whoever drives the page says when it's there)
  } else if (m.type === "picture") {
    const id = (m as unknown as { id: string }).id;
    setTimeout(() => send({ type: "picture", id, path: `/home/alice/.cache/talpy-den/images/20261026-1015${id.slice(-2)}.png`, error: "" }), 200);
  } else if (m.type === "review") {
    send({ type: "review", answer: review, error: "" });
  } else if (m.type === "stop" && agentId && params.get("stop") !== "fail") {
    // (another agent's: its turn ends, what it asked cancelled; &restart=1: a moment later it works again, as on your next
    // message: its Stop is a Stop again, not still Stopping…)
    setTimeout(() => send({ type: "chat", chat: { ...chat, state: "idle", stateText: "Idle · now", stateShort: "Idle", busy: false, atWork: false, permission: null } }), 300);
    if (params.get("restart") === "1")
      setTimeout(() => send({ type: "chat", chat: { ...chat, state: "working", stateText: "Working · now", stateShort: "Working", busy: true, atWork: true, permission: null } }), 900);
    setTimeout(() => send({ type: "result", kind: "stop", ok: true, message: "" }), 300);
  } else if (m.type === "stop") {
    // (?stop=fail: it says why not, and Stop is back)
    setTimeout(() => send({ type: "result", kind: "stop", ok: params.get("stop") !== "fail",
                            message: params.get("stop") === "fail" ? "Claude's background service didn't answer" : "Stopped" }), 1500);
  } else if (m.type === "replies") {
    send({ type: "replies", replies: agentId ? null : usual });
  } else if (m.type === "complete" && agentId) {   // (another agent's own commands, as its driver offers them)
    send({ type: "offers", offers: {
      commands: [{ name: "/memory", about: "Show what <b>Gemini</b> remembers about this project", kind: agentName, run: "here" },
                 { name: "/stats", about: "Usage of this session", kind: agentName, run: "here" }],
      files: ["src/parse.ts", "tests/parser.test.ts"], history: ["Fix the date parser"], typed: {} } });
  } else if (m.type === "starModel") {   // (the settings have it: the chat says so)
    const { model, on } = m as unknown as { model: string; on: boolean };
    chat.models = { recent: chat.models?.recent ?? [], starred: [...(chat.models?.starred ?? []).filter((x) => x !== model), ...(on ? [model] : [])] };
    setTimeout(() => send({ type: "chat", chat }), 50);
  } else if (m.type === "setOption" && agentId) {   // (its driver's: the conversation has the new value next)
    // (&option=keep: it takes the pick and keeps its value, the conversation saying the same as before)
    const o = m as unknown as { id: string; value: string | boolean; seq?: number };
    if (params.get("option") !== "keep") agentOptions = agentOptions!.map((x) => (x.id === o.id ? { ...x, value: o.value } : x));
    setTimeout(() => send({ type: "result", kind: "options", ok: true, message: "", ...(o.seq ? { id: o.seq } : {}) }), 200);
    setTimeout(() => send(conversationNow()), 400);
  } else if (m.type === "answer" && (agentId || params.has("next") || params.has("answer"))) {
    // (&answer=fail: it isn't asking that any more. Another agent's form: your answers as the core takes them, forms.ts,
    // its own checks saying why not)
    const a = m as unknown as { decision?: string; answers?: Record<string, string[]> };
    const made = agentId && a.decision === "answer" && chat.permission?.questions?.length ? agentForm.content(a.answers ?? {}) : null;
    const refused = made && "message" in made ? made.message : "";
    const fail = params.get("answer") === "fail" || !!refused;
    const why = refused || `${agentId ? agentName : "Claude"} isn't asking that anymore`;
    // (&next=soon: as an agent that runs its steps one after the other does it, a fast command between two asks)
    const [took, gone, asks] = params.get("next") === "soon" ? [10, 20, 60] : [300, 350, 900];
    setTimeout(() => send({ type: "result", kind: "answer", ok: !fail, message: fail ? why : "" }), took);
    // (?next=1: answered, the chat goes on and asks its next thing a moment later: a key pressed for the first never
    // answers the next; another agent's form asked so is that form asked again, with its own defaults)
    if (!fail && params.has("next") && !nextAsked && chat.permission) {
      nextAsked = true;
      const next = { ...chat.permission, tool: agentId ? "execute" : "Bash", line: agentId ? "rm -rf build" : "Bash: rm -rf build", command: "rm -rf build",
                     file: "", diff: [], request: "ask-next", key: "ask-next", toolUse: null };
      setTimeout(() => send({ type: "chat", chat: { ...chat, state: "working", busy: true, atWork: true, permission: null } }), gone);
      setTimeout(() => send({ type: "chat", chat: { ...chat, state: "waiting", permission: next } }), asks);
    }
  } else if (m.type === "complete" && params.get("offers") === "wait") {
    // (?offers=wait: a host's commands, not read yet: whoever drives the page sends them, or none)
  } else if (m.type === "complete") {
    send({ type: "offers", offers: {
      commands: [{ name: "/compact", about: "Free up context by summarizing the conversation so far", kind: "Claude", run: "here" },
                 { name: "/config", about: "Open settings", kind: "Claude", run: "terminal", why: "opens Claude's settings panel" },
                 { name: "/context", about: "Show how full the context is", kind: "Claude", run: "here" },
                 { name: "/copy", about: "Copy Claude's last response", kind: "Claude", run: "terminal", why: "copies where Claude runs" },
                 { name: "/effort", about: "Set the effort level", kind: "Claude", run: "picker", why: "saves it as your default effort for every new chat" },
                 { name: "/model", about: "Set the model", kind: "Claude", run: "picker", why: "saves it as your default model for every new chat" },
                 { name: "/permissions", about: "What Claude may do without asking", kind: "Claude", run: "page" },
                 { name: "/release", about: "Cut a release", kind: "project", run: "here" }],
      files: ["src/parser.ts", "src/parse_date.ts", "tests/parser.test.ts", "README.md"],
      history: ["Fix the date parser", "Run the tests again"],
      typed: { settings: { run: "terminal", of: "/config", why: "opens Claude's settings panel" } },
    } });
  } else if (m.type === "copyItem") {
    // (a reply shown cut is read whole first: a moment; ?copy=fail: it couldn't be)
    const c = m as unknown as { id: number; text: string };
    setTimeout(() => send({ type: "copied", id: c.id, ok: params.get("copy") !== "fail",
                            message: params.get("copy") === "fail" ? "Couldn't copy all of it: That message isn't in the chat anymore" : "" }),
               c.text.endsWith("\n…") ? 300 : 0);
  } else if (m.type === "bookmark") {
    // (kept, or ?mark=fail: it couldn't be: the page undoes it and says why)
    const b = m as unknown as { id: number; key: string; on: boolean; kind: "you" | "claude"; at: number; text: string };
    const fail = params.get("mark") === "fail";
    if (!fail) {
      marks = marks.filter((x) => x.key !== b.key);
      if (b.on) marks = [...marks, { key: b.key, kind: b.kind, at: b.at, text: b.text, made: Date.now() }].sort((x, y) => x.at - y.at || x.made - y.made);
      marksV += 1;
    }
    setTimeout(() => send({ type: "bookmarks", id: b.id, chatId: chat.chatId, ok: !fail, message: fail ? "No space left on device" : "",
                            bookmarks: marks, bookmarksV: marksV }), 150);
  } else if (m.type === "reach") {
    // (a bookmark further back than what's shown: "gone…" keys aren't in the chat any more; "far…" ones further back
    // than the newest part, shown in the past view around them (the core's, chatRead.ts); others are read in, at the
    // top, the find bar's match further back too (FAR_FIND, with its words); in the past view, one in the newest part
    // ends it)
    const key = (m as unknown as { key: string }).key;
    if (key.startsWith("far") && key !== FAR_FIND) {
      const was = marks.find((x) => x.key === key);
      pastItems = pastAround(key, was?.text ?? "A message from long ago", was?.at ?? now - 30 * 86_400_000);
      pastLater = 2;
      setTimeout(() => send({ type: "conversation", answer: { ok: true, items: [...pastItems], more: true, past: { key, later: true },
        stamp: `p${Date.now()}`, ...turnEnd, ...marksOf(), reach: key, reached: "here" } }), 400);
      return;
    }
    if (pastItems.length && items.some((it) => it.key === key)) {
      pastItems = [];
      setTimeout(() => send({ type: "conversation", answer: { ok: true, items: [...items], more: true, stamp: `r${Date.now()}`, ...turnEnd,
        ...marksOf(), reach: key, reached: "here" } }), 100);
      return;
    }
    const reached = key.startsWith("gone") ? "gone" : "here";
    if (reached === "here" && !items.some((it) => it.key === key)) {
      const was = marks.find((x) => x.key === key);
      items.unshift({ kind: was?.kind ?? "you", key, text: was?.text ?? (key === FAR_FIND ? FAR_FIND_TEXT : "An earlier message"), at: was?.at ?? now - 3 * 86_400_000 });
    }
    setTimeout(() => send({ type: "conversation", answer: { ok: true, items: [...items], more: true,
      stamp: `r${Date.now()}`, ...turnEnd, ...marksOf(), limit: 240, reach: key, reached } }), 400);
  } else if (m.type === "more") {
    // (Show Earlier: ?earlier=N more made-up messages before the first, read a moment later, as pane.py reads further
    // back; each click N more, till ?earlierAll (default 3) clicks, then no Show Earlier; &earlierCode=1: some with a
    // code block, &earlierPics=1: some with a picture of yours)
    const n = Number(params.get("earlier") ?? 0), all = Number(params.get("earlierAll") ?? 3);
    if (!n) return;
    earlierReads += 1;
    const first = items[0]?.at ?? now;
    items.unshift(...Array.from({ length: n }, (_, i): PaneItem => {
      const k = `E${earlierReads}-${i}`, at = first - (n - i) * 60_000;
      if (i % 2 === 0) return { kind: "you", key: k, text: `Earlier ${earlierReads}.${i}: and what about the weeks of the year before?`, at,
                                ...(params.get("earlierPics") && i % 4 === 0 ? { thumbs: [{ path: `/home/alice/.cache/talpy-den/images/e${i}.png`, src: pictureOf(i) }] } : {}) };
      return { kind: "claude", key: k, text: `Earlier reply ${earlierReads}.${i}: the year before had **53 weeks** too.\n\n- one\n- two`
        + (params.get("earlierCode") && i % 3 === 1 ? "\n\n```ts\nconst week = isoWeek(date);\nif (week > weeksInYear(date)) return 1;\nreturn week;\n```" : ""), at };
    }));
    setTimeout(() => send({ type: "conversation", answer: { ok: true, items: [...items], more: earlierReads < all, stamp: `e${earlierReads}`, ...turnEnd, ...marksOf() } }),
               Number(params.get("earlierMs") ?? 300));
  } else if (m.type === "findAll") {
    // (the core's search of what the page doesn't show, chatFind.ts: FAR_FIND_TEXT further back than what it shows,
    // read in at the top when it's gone to, as a bookmark further back is)
    const f = m as unknown as { id: number; query: string };
    if (!f.query) return;
    const before = FAR_FIND_TEXT.toLowerCase().includes(f.query.toLowerCase()) && !items.some((it) => it.key === FAR_FIND)
      ? [{ key: FAR_FIND, n: 0, hidden: false }] : [];
    setTimeout(() => send({ type: "findAll", id: f.id, before, after: [], done: true }), 150);
  } else if (m.type === "later" && pastItems.length) {
    // (Show Later in the past view: four more after its last, twice, then it reaches the newest part's start)
    const last = pastItems.at(-1)!;
    pastLater -= 1;
    pastItems.push(...Array.from({ length: 4 }, (_, i): PaneItem => ({ kind: i % 2 ? "claude" : "you", key: `${last.key}+${i}`,
      text: i % 2 ? `A later reply (${i}): the reader keeps its own tests now.` : `A later message (${i}): and the checker?`, at: (last.at ?? now) + (i + 1) * 60_000 })));
    setTimeout(() => send({ type: "conversation", answer: { ok: true, items: [...pastItems], more: true,
      past: { key: pastItems[0].key, later: pastLater > 0 }, stamp: `l${Date.now()}`, ...turnEnd, ...marksOf() } }), 300);
  } else if (m.type === "latest" && pastItems.length) {
    pastItems = [];
    send({ type: "conversation", answer: { ok: true, items: [...items], more: true, stamp: `n${Date.now()}`, ...turnEnd, ...marksOf() } });
  } else if (m.type === "typeIn") {
    setTimeout(() => send({ type: "result", kind: "typein", ok: true, message: "It's in the clipboard. Paste it into its terminal" }), 300);
  } else if (m.type === "send" && params.get("unhooked") === "1") {
    // (?new=task&unhooked=1: a new chat on an SSH host that started without Talpy Den's permission hook there)
    const s = m as unknown as { id?: number };
    setTimeout(() => send({ type: "result", kind: "send", ok: true, went: true, warn: true, id: s.id,
                            message: unhookedText("Talpy Den couldn't put its permission hook in place: others may write in /srv/shared/talpy-den") }), 600);
  } else if (m.type === "send" && route === "vscode") {
    // (?route=vscode: a chat open in VS Code's Claude panel, answered as chatPanes.ts does, &sendMs=N later (600):
    // Take Over Here and Continue as a Copy went, and say how; the others are in the clipboard for the panel)
    const s = m as unknown as { id?: number; how: string };
    const said = s.how === "takeover" ? "Sent: Claude in its Claude Code panel was stopped, and the chat goes on here (1a2b3c4d)."
      : s.how === "background" ? "Sent: it goes on here as a copy (1a2b3c4d). Its Claude Code panel keeps the original." : "";
    setTimeout(() => send(said ? { type: "result", kind: "send", ok: true, went: true, tell: true, id: s.id, message: said }
      : { type: "result", kind: "send", ok: true, id: s.id, message: "The chat is open in VS Code's Claude panel: your message is in the clipboard" }),
      Number(params.get("sendMs") ?? 600));
  } else if (m.type === "setOptions") {   // (pane.py --set-options: an idle background chat woken again with them)
    const o = m as unknown as { model?: string; effort?: string };
    setTimeout(() => send({ type: "result", kind: "options", ok: true,
                            message: `${o.model ? o.model[0].toUpperCase() + o.model.slice(1) : `${o.effort} effort`} for this chat from now on` }), 600);
  }
});

// ?bookmarks=KEY,KEY…: those messages bookmarked (a key not in the chat: one further back than what's
// shown; "far…" ones further back than the newest part, gone to in the past view, "gone…" ones not in
// the chat any more, as a read for them finds); &open=1: their list open (not the steps unfolded); with
// ?width=1500 (or &wide=1) beside the chat; &mark=fail: keeping one fails (it's undone); &go=KEY: that
// one clicked in the list (&then=later|latest: the past view's Show Later or Back to Latest clicked after);
// ?long=N: N more made-up messages first, to go up and down in
let marks: Bookmark[] = [];
const FAR_FIND = "far-find", FAR_FIND_TEXT = "An earlier message about the lighthouse";   // (find in the whole chat)
let marksV = 0;
let earlierReads = 0;
let pastItems: PaneItem[] = [], pastLater = 0;   // (the past view's items, and how many Show Later clicks it has)
// (made-up items around a message far back, as pane.py --slice reads them: two before it, a few after)
function pastAround(key: string, text: string, at: number): PaneItem[] {
  const say = (i: number, you: boolean, words: string): PaneItem => ({ kind: you ? "you" : "claude", key: `${key}~${i}`, text: words, at: at + i * 60_000 });
  return [say(-2, true, "Where should the parser's checks live?"), say(-1, false, "In the parser for now: one module reads, the same one checks."),
    { kind: "you", key, text, at }, say(1, false, "Agreed: **a reader and a checker**, each with its own tests.\n\n- the reader turns text into dates\n- the checker says which weeks are right"),
    say(2, true, "Start with the reader."), say(3, false, "The reader is in `src/read.ts` now, with 14 tests.")];
}
// (a made-up picture of yours, a tall one: a picture's height settles only once it's decoded)
function pictureOf(i: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="hsl(${(i * 47) % 360} 60% 60%)"/></svg>`;
  return "data:image/svg+xml;base64," + btoa(svg);
}
const marked = (params.get("bookmarks") ?? "").split(",").filter(Boolean);
const extra = Number(params.get("long") ?? 0);
if (extra > 0)
  items.unshift(...Array.from({ length: extra }, (_, i): PaneItem => i % 2
    ? { kind: "claude", key: `L${i}`, text: `Step ${i}: the parser reads each date's week again and checks it against the calendar, then **writes** what it found.\n\n- one\n- two`, at: now - 3_600_000 + i * 1000 }
    : { kind: "you", key: `L${i}`, text: `Message ${i}: look at the week numbers once more.`, at: now - 3_600_000 + i * 1000 }));
function marksOf(): Partial<Conversation> {
  if (!marked.length) return {};
  if (!marksV) {
    marks = marked.map((key, i): Bookmark => {
      const it = items.find((x) => x.key === key);
      return it ? entryOf(it, now + i)
        : { key, kind: i % 2 ? "claude" : "you", at: now - (10 - i) * 86_400_000, made: now + i,
            text: key.startsWith("gone") ? "Run the old migration script again, then check the table sizes"
              : key.startsWith("far") ? "The first plan: split the parser into a reader and a checker, each with its own tests"
              : "Before the parser: how dates were read in the first version, and why it was replaced" };
    }).sort((a, b) => a.at - b.at || a.made - b.made);
    marksV = 1;
  }
  return { bookmarks: marks, bookmarksV: marksV };
}
function settleMarks(): void {
  marked.filter((k) => k.startsWith("gone")).forEach((key, i) => setTimeout(() => send({ type: "conversation", answer: {
    ok: true, items: [...items], more: true, stamp: `s${i}`, ...turnEnd, ...marksOf(), limit: 120, reach: key, reached: "gone" } }), 200 + 100 * i));
  if (marked.length && params.get("open") === "1") setTimeout(() => send({ type: "key", key: "bookmarks" }), 600);
  // &go=KEY: that one clicked in the list (a jump, a read further back, a copy…)
  const go = params.get("go");
  if (go) setTimeout(() => document.querySelector<HTMLButtonElement>(`.pane-bm[data-mark="${CSS.escape(go)}"] .pane-bm-go`)?.click(), 1000);
  const then = params.get("then");
  if (go && then) setTimeout(() => [...document.querySelectorAll<HTMLButtonElement>(".pane-past-end button")]
    .find((b) => b.textContent?.trim() === (then === "later" ? "Show Later" : "Back to Latest"))?.click(), 2000);
}

// ?commands=1: commands you ran in the conversation, with what they printed (Claude's colours)
if (params.get("commands") === "1") {
  const E = "\x1b";
  const grid = `${E}[1mFill level${E}[22m\n${E}[38;5;244m⛁ ⛁ ${E}[38;2;22;163;74m⛁ ${E}[38;2;215;119;87m⛁ ⛁ ${E}[38;5;246m⛶ ⛶ ⛶ ⛶ ⛶${E}[39m   Made-up model\n`
    + `${E}[38;5;246m⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶${E}[39m   12k/200k tokens (6%)\n\n${E}[38;2;22;163;74m⛁${E}[39m Tools: 8k tokens\n${E}[2mMore: /context all${E}[22m`;
  items.splice(0, items.length,
    { kind: "you", key: "c0", text: "Check the parser's cache and tidy it", at: now - 300_000 },
    { kind: "claude", key: "c1", text: "Done: the cache is tidy now.", at: now - 290_000 },
    { kind: "you", key: "c2", text: "/context", at: now - 280_000, command: { output: grid } },
    { kind: "you", key: "c3", text: "/model fable", at: now - 270_000, command: { output: "Set model to Fable and saved as your default" } },
    { kind: "you", key: "c4", text: "!ls src", at: now - 260_000, command: { shell: true, output: "cache.py\nparse.ts\nroutes" } },
    { kind: "claude", key: "c5", text: "`src` has the cache, the parser and the routes.", at: now - 250_000 },
    { kind: "you", key: "c6", text: "!cat nope.txt", at: now - 240_000, command: { shell: true, output: "cat: nope.txt: No such file or directory", error: true } },
    { kind: "you", key: "c7", text: "/compact", at: now - 230_000, command: {} },
    { kind: "note", key: "c8", text: "The conversation was compacted", at: now - 225_000 });
  Object.assign(chat, { state: "done", stateText: "done 1 min ago", busy: false, atWork: false, permission: null, queued: null, activity: "" });
}

// ?days=1: the conversation over three days: a line before each new day's first item (yesterday's
// before a tool call, which the Chat tab leaves out), none before the first
if (params.get("days") === "1") {
  const d = new Date(now);
  const at = (back: number, h: number, m: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, h, m).getTime();
  const times = [at(9, 10, 2), at(9, 10, 3), at(1, 23, 58), at(1, 23, 59), at(0, 0, 4), at(0, 0, 6), at(0, 0, 7), at(0, 0, 8), at(0, 9, 30), at(0, 9, 31)];
  items.forEach((it, i) => (it.at = times[i] ?? it.at));
}

// ?hover=KEY: the pointer on that message (its time and Copy at its top right); &copy=1: Copy clicked
const hover = params.get("hover");
if (hover)
  setTimeout(() => {
    const row = document.querySelector<HTMLElement>(`[data-key="${CSS.escape(hover)}"]`);
    row?.querySelector(".pane-you-text, .pane-body")?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    if (params.get("copy") === "1") setTimeout(() => document.querySelector<HTMLButtonElement>(".pane-hoverbar button")?.click(), 1600);
  }, 700);

// ?below=1: scrolled up to the top, then Claude goes on: "↓ 3 new" at the list's bottom; ?below=latest:
// only scrolled up, "↓ Latest"
if (params.get("below") === "1" || params.get("below") === "latest")
  setTimeout(() => {
    const list = document.querySelector<HTMLElement>(".pane-list");
    if (list) list.scrollTop = 0;
    if (params.get("below") === "1") setTimeout(() => send({ type: "conversation", answer: { ok: true, more: true, stamp: "2", items: [...items,
      { kind: "claude", key: "b1", text: "The parser tests pass now: **14 passed**.", at: Date.now() },
      { kind: "tool", key: "b2", name: "Bash", line: "Bash: npm test", status: "ok", summary: "120 passed", at: Date.now() },
      { kind: "claude", key: "b3", text: "And the whole suite too. Shall I commit?", at: Date.now() }] } }), 300);
  }, 700);

// ?diffs=1: the conversation's rows Preact diffs, counted by key (a row's element with its item's data-key) in
// window.harnessDiffs while that's a Map (the page's test puts one there): a component that bails out is still told
// to options.diffed, the rows under it aren't. The page is one bundle with this, so it's the page's Preact
if (params.get("diffs") === "1") {
  const was = options.diffed;
  options.diffed = (vnode) => {
    const rows = (window as unknown as { harnessDiffs?: Map<string, number> }).harnessDiffs;
    const key = rows && typeof vnode.type === "string" ? (vnode.props as { "data-key"?: unknown })["data-key"] : undefined;
    if (rows && key !== undefined) rows.set(String(key), (rows.get(String(key)) ?? 0) + 1);
    was?.(vnode);
  };
}
// A "harness-step" event: Claude takes a step, and the conversation comes again as the core sends it (each message a
// copy: every item a new object, the same content); its detail: kind "claude" (a reply, the default) or "tool" (a
// tool call, which the Chat tab leaves out); cap: only the last so many (the core reads a chat's last 120)
let stepN = 0;
window.addEventListener("harness-step", (e: Event) => {
  const d = ((e as CustomEvent).detail ?? {}) as { kind?: "claude" | "tool"; cap?: number };
  stepN += 1;
  const key = `S${stepN}`, at = Date.now();
  items.push(d.kind === "tool"
    ? { kind: "tool", key, name: "Bash", line: `Bash: npm test -- step ${stepN}`, status: "ok", input: "$ npm test", output: "ok", summary: "1 line", at }
    : { kind: "claude", key, text: `Step ${stepN}: the parser reads each date's **week** again.`, at });
  if (d.cap && items.length > d.cap) items.splice(0, items.length - d.cap);
  send({ type: "conversation", answer: { ok: true, items: [...items], more: true, stamp: key, ...turnEnd, ...marksOf() } });
});

// ?stop=1 (or fail): Stop clicked at once ("Stopping…")
if (params.get("stop")) setTimeout(() => document.querySelector<HTMLButtonElement>(".pane-stop")?.click(), 300);

// ?paste=1: a picture pasted into the reply, as Ctrl+V gives one (a browser
// leaves out the clipboard of a paste event a page makes: it's put on the event)
if (params.get("paste") === "1") {
  setTimeout(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 200;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#3d6fb6";
    g.fillRect(0, 0, 320, 200);
    g.fillStyle = "#d97757";
    g.fillRect(40, 40, 120, 80);
    canvas.toBlob((blob) => {
      const box = document.querySelector<HTMLTextAreaElement>(".pane-reply");
      if (!blob || !box) return;
      const data = new DataTransfer();
      data.items.add(new File([blob], "shot.png", { type: "image/png" }));
      box.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      box.dispatchEvent(event);
    });
  }, 100);
}

// ?keys=1: the list of keys (? in an empty box); ?key=ID: a key's command, as VS Code sends it (keys.mjs ids:
// sendNow, copyLast, tabSteps, tasks, promptUp, allow, chip1…), 900 ms after the page is up
if (params.get("keys") === "1") setTimeout(() => send({ type: "key", key: "help" }), 600);
const key = params.get("key");
if (key) setTimeout(() => key.split(",").forEach((k, i) => setTimeout(() => send({ type: "key", key: k }), i * 400)), 900);

// ?fold=1: long ones among them (a reply, a pasted log of yours, a command's output, a step's
// output): those read first fold, but Claude's last reply; &more=1: one more long reply comes in
// after (it doesn't fold: you watched it come); ?fold=all: then Ctrl+O (everything unfolded)
const fold = params.get("fold");
if (fold) {
  const lines = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${what} ${i + 1}: the parser reads the week of each date and checks it against the calendar.`).join("\n");
  items.splice(4, 0,
    { kind: "you", key: "f1", text: "Here's the log:\n" + lines(52, "log line"), at: now - 280_000 },
    { kind: "claude", key: "f2", text: "## What the log says\n\n" + lines(30, "- Point") + "\n\n```ts\n" + lines(20, "// step") + "\n```\n\nThat's all of it.", at: now - 270_000 },
    { kind: "you", key: "f3", text: "!cat weeks.txt", command: { shell: true, output: lines(60, "\x1b[32mweek\x1b[0m") }, at: now - 260_000 },
    { kind: "tool", key: "f4", name: "Read", line: "Read: weeks.ts", status: "ok", input: "file_path: /home/alice/projects/webapp/src/weeks.ts",
      output: Array.from({ length: 90 }, (_, i) => `${String(i + 1).padStart(6)}\texport const week${i + 1} = ${i + 1};`).join("\n"), summary: "90 lines", at: now - 250_000 });
  items.push({ kind: "claude", key: "f5", text: "## Done\n\n" + lines(45, "- Fixed"), at: now - 5_000 });
  if (params.get("more") === "1")
    setTimeout(() => send({ type: "conversation", answer: { ok: true, more: true, stamp: "2", items: [...items,
      { kind: "claude", key: "f6", text: "## And one more\n\n" + lines(50, "- Also"), at: Date.now() }] } }), 800);
  if (fold === "all") setTimeout(() => send({ type: "key", key: "fold" }), 900);
}

// ?find=parser: the find bar with that typed in; &step=N: Enter N times (&back=1: Shift+Enter)
const findQuery = params.get("find");
if (findQuery !== null)
  setTimeout(() => {
    send({ type: "key", key: "find" });
    setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>(".pane-find-text");
      if (!input) return;
      input.value = findQuery;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const steps = Number(params.get("step") ?? 0);
      for (let i = 0; i < steps; i++)
        setTimeout(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: params.get("back") === "1", bubbles: true, cancelable: true })),
                   300 + i * 200);
    }, 200);
  }, 700);

// ?scroll=top: the list scrolled to its top once it's drawn (&by=N px down from there)
// ?menu=list|box: the right-click menu, on a reply of Claude's (a word of it selected) or on the reply box
const menuOn = params.get("menu");
if (menuOn)
  setTimeout(() => {
    const at = document.querySelector<HTMLElement>(menuOn === "box" ? ".pane-reply" : ".pane-claude[data-key]:not(.pane-asked) p");
    if (!at) return;
    if (menuOn === "list") {
      const range = document.createRange();
      range.selectNodeContents(at);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    }
    const r = at.getBoundingClientRect();
    at.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 8 }));
  }, 1500);

if (params.get("scroll") === "top")
  setTimeout(() => {
    const list = document.querySelector<HTMLElement>(".pane-list");
    if (list) list.scrollTop = Number(params.get("by") ?? 0);
  }, 1200);

// ?sides=1: the chat's side questions (one answered on Haiku, one on the chat's model with a quote and
// code, a stand-in Claude wrote, one with no answer, one on its way); &side=open: the panel open (kept
// so: dev/chat.html); a question asked is answered after ?sidewait=MS (1500), or fails with ?sidefail=1;
// ?sideask=TEXT: asked from the box; ?sidemenu=1: the model's menu open; ?sideclear=1: Remove all's
// question; ?sidehover=N: the pointer on the Nth (its actions); ?explain=1: a reply's words selected
// (Reply to This and Explain This by them), ?explain=go: Explain This clicked
let sides: Side[] = [];
let sidesV = 0;
let sideN = 0;
if (params.get("sides") === "1") {
  const at = (minutes: number) => now - minutes * 60_000;
  sides = [
    { id: "a00000000001", q: "Why does `isoWeek` cap weeks at 52?", at: at(42), pick: "haiku", model: "claude-haiku-4-5", done: at(41.9),
      a: "Because it was written for years with 52 weeks only. A year has **53** ISO weeks when it starts on a Thursday (or a leap year starting on a Wednesday), so the cap turns week 53 into week 1." },
    { id: "a00000000002", q: "Explain this part of the chat:\n\n> if (week > weeksInYear(date)) return 1;", at: at(20), pick: "", model: "claude-opus-5-5", done: at(19.8),
      a: "It wraps a week past the year's last one round to week 1 of the next year:\n\n```ts\nweeksInYear(new Date(\"2026-06-01\")) // 53\n```\n\nSo 2026-12-31 stays in week 53." },
    { id: "a00000000003", q: "Is Claude done with the tests?", at: at(9), pick: "sonnet", model: "claude-sonnet-4-5", done: at(8.9), synthetic: true,
      a: "No answer: the chat had nothing to say about that yet." },
    { id: "a00000000004", q: "Which file holds the calendar helpers?", at: at(5), pick: "", model: "", done: at(1), error: "No answer came: ask again" },
    { id: "a00000000005", q: "What does the parser do with time zones?", at: now - 4000, pick: "", model: "", pending: true },
  ];
  sidesV = 3;
}
function sidesOfHarness(): Partial<Conversation> {
  return sidesV ? { sides, sidesV } : {};
}
window.addEventListener("harness-post", (e: Event) => {
  const m = (e as CustomEvent).detail as { type: string; id: number; text?: string; pick?: Side["pick"]; side?: string };
  if (m.type === "sideAsk") {
    const id = `b${String(++sideN).padStart(11, "0")}`;
    const item: Side = { id, q: m.text ?? "", at: Date.now(), pick: m.pick ?? "", model: "", pending: true };
    sides = [...sides, item];
    sidesV += 1;
    setTimeout(() => {
      const fail = params.get("sidefail") === "1";
      const done: Side = fail ? { ...item, pending: undefined, done: Date.now(), error: "Claude's background service didn't answer" }
        : { ...item, pending: undefined, done: Date.now(), model: m.pick === "haiku" ? "claude-haiku-4-5" : m.pick === "sonnet" ? "claude-sonnet-4-5" : "claude-opus-5-5",
            a: `About that: **${(m.text ?? "").split("\n")[0].slice(0, 40)}**, the chat so far says the parser reads each date in UTC.` };
      sides = sides.map((s) => (s.id === id ? done : s));
      sidesV += 1;
      send({ type: "side", kind: "ask", id: m.id, chatId: chat.chatId, ok: !fail, message: fail ? done.error! : "", side: done, sides, sidesV });
    }, Number(params.get("sidewait") ?? 1500));
  } else if (m.type === "sideRemove") {
    sides = m.side === "all" ? [] : sides.filter((s) => s.id !== m.side);
    sidesV += 1;
    setTimeout(() => send({ type: "side", kind: "remove", id: m.id, chatId: chat.chatId, ok: true, message: "", sides, sidesV }), 150);
  }
});
const sideAsk = params.get("sideask");
if (sideAsk)
  setTimeout(() => {
    const box = document.querySelector<HTMLTextAreaElement>(".pane-side .pane-reply");
    if (!box) return;
    box.value = sideAsk;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    setTimeout(() => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })), 50);
  }, 700);
if (params.get("sidemenu") === "1") setTimeout(() => document.querySelector<HTMLButtonElement>(".pane-side-pick")?.click(), 700);
if (params.get("sideclear") === "1") setTimeout(() => document.querySelector<HTMLButtonElement>(".pane-side-head .btn")?.click(), 700);
const sideHover = params.get("sidehover");
if (sideHover) {
  const style = document.createElement("style");
  style.textContent = `.pane-side-item:nth-child(${Number(sideHover)}) .pane-side-acts { display: flex; }`;
  document.head.appendChild(style);
}
const explainOf = params.get("explain");
if (explainOf)
  setTimeout(() => {
    const code = document.querySelector<HTMLElement>('[data-key="m2"] .pane-body p');
    if (!code) return;
    const range = document.createRange();
    range.selectNodeContents(code);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    document.querySelector(".pane-list")?.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    if (explainOf === "go") setTimeout(() => document.querySelectorAll<HTMLButtonElement>(".pane-quote-btn")[1]?.click(), 200);
  }, 700);

// ?agentpanel=a2: the agent panel open on the running a2 (its box), =a1: on the done a1 (its report, no box), as Open its
// chat on the dashboard opens it (agentShow); its conversation (pane.py --conversation CHAT --agent ID) a moment after
// it asks, any agent's (a workflow's too); &agentmore=1: its older steps left out; &agentrelay=fail: your words didn't
// go (with ?ask=…: the main chat asks something, so they'd wait for its turn's end)
function agentConversation(id: string): AgentConversation {
  const listed = chat.agents?.tree.find((a) => a.id === id) ?? chat.workflows?.runs.flatMap((r) => r.agents).find((a) => a.id === id);
  if (!listed) return { ok: false, agentId: id, message: "Can't find that agent's transcript", missing: true };
  const at = (s: number) => (listed.started ?? now - 200_000) + s * 1000;
  const done = listed.status !== "running";
  const items: PaneItem[] = [
    { kind: "you", key: `${id}-task`, task: true, at: at(0),
      text: listed.task ?? `${listed.description}. Look through src/ and report what you find, with the file and line of each, and what a fix would change.` },
    { kind: "claude", key: `${id}-c1`, text: "I'll read the date helpers first, then look for every place that caps a week.", at: at(4) },
    { kind: "tool", key: `${id}-t1`, name: "Read", line: "Read: src/dates.ts", status: "ok", input: "file_path: /home/alice/projects/webapp/src/dates.ts",
      output: "    12\texport function weekOfYear(d: Date): number {\n    13\t  const w = isoWeek(d);\n    14\t  return w > 52 ? 1 : w;\n    15\t}", summary: "214 lines", at: at(6) },
    { kind: "tool", key: `${id}-t2`, name: "Grep", line: "Grep: weeksInYear", status: "ok", input: "pattern: weeksInYear", output: "src/dates.ts:31\nsrc/calendar.ts:88",
      summary: "2 files", at: at(9) },
    { kind: "claude", key: `${id}-c2`, text: "`weekOfYear` and `lastWeek` both stop at **52**. `weeksInYear` already knows about week 53, so they can use it.", at: at(20) },
    { kind: "you", key: `${id}-m1`, from: "main", text: "Also check src/calendar.ts: the week view uses its own helper.", at: at(60) },
    { kind: "tool", key: `${id}-t3`, name: "Read", line: "Read: src/calendar.ts", status: done ? "ok" : "open", input: "file_path: /home/alice/projects/webapp/src/calendar.ts",
      output: done ? "    88\t  const weeks = weeksInYear(year);" : "", summary: done ? "140 lines" : "", at: at(64) },
    ...(done ? [{ kind: "claude" as const, key: `${id}-r`, report: true, at: at(90),
      text: "Three helpers cap weeks at 52:\n\n- `weekOfYear` (src/dates.ts:14)\n- `lastWeek` (src/dates.ts:41)\n- `weekRows` (src/calendar.ts:96)\n\nEach can use `weeksInYear(date)` instead of 52; nothing else depends on the cap." }] : []),
  ];
  return { ok: true, agentId: id, items, more: params.get("agentmore") === "1",
           agent: { description: listed.description, name: "", type: listed.type, model: listed.model ?? null, status: listed.status as AgentFacts["status"],
                    activity: listed.activity, finished: done, started: listed.started, updated: listed.updated } };
}
window.addEventListener("harness-post", (e: Event) => {
  const m = (e as CustomEvent).detail as { type: string; agentId?: string; text?: string; id?: number };
  if (m.type === "ready" && params.get("agentpanel")) setTimeout(() => send({ type: "agentShow", agentId: params.get("agentpanel")! }), 50);
  else if (m.type === "agentOpen") {
    const answer = agentConversation(m.agentId ?? "");
    setTimeout(() => send({ type: "agent", answer }), 150);
  } else if (m.type === "agentRelay") {
    const fail = params.get("agentrelay") === "fail";
    setTimeout(() => send({ type: "result", kind: "agentRelay", ok: !fail,
                            message: fail ? "Claude's background service didn't answer" : ask ? "It's sent when this turn ends" : "Sent",
                            ...(!fail && ask ? { how: "later" } : {}), ...(typeof m.id === "number" ? { id: m.id } : {}) }), 300);
  }
});
