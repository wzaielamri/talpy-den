// Made-up data for the demo mode (trying the view without a coding agent), for
// the webview's dev harness and for the pictures in the READMEs. Nothing here is
// real: the accounts, folders, hosts and chats are invented, times are relative
// to now. Each agent's chats show only what a real one's row can say: Claude's as
// talpy_den.py lists them, the others' as agents/acp/status.ts does.

import { NOTHING_SET, type AgentOptions } from "./agentOptions";
import { cantDeleteText } from "./oldChats";
import type { HostProjects, Limits, LimitAccount, LimitHistory, LimitPeriod, ProjectsData, WeekLane, WeekNumbers, WeekProject, Agent, AgentRow, ChatStats, Group, HostState, PermsData, ServerRow, Session, Status, ViewState, WeekChat, WeekGrant, WorkflowAgent, WeekDay, WeekRecap, WeekSpan, WeekTipChat } from "./types";

const MIN = 60000;
const HOUR = 60 * MIN;
const HOME = "/home/alice";

// The demo's coding agents besides Claude (acp:server-…: a model server of yours, its chats run through OpenCode)
const NAMES = {
  "acp:gemini": "Gemini CLI", "acp:codex-acp": "Codex", "acp:goose": "goose", "acp:github-copilot-cli": "GitHub Copilot",
  "acp:server-0123456789abcdef": "Work models (OpenCode)",
} as const;
type Other = keyof typeof NAMES;
export const DEMO_HOST = "build-server"; // (the one that answers)

// Its Agents page: the agents added, each with the model its chats here run on, and the model server; ready on both machines
const pick = (model: string): AgentOptions => ({ models: [{ value: "", label: "Default model", detail: model }, { value: model, label: model }], efforts: [], modes: [] });
export const DEMO_AGENTS: readonly (Pick<AgentRow, "id" | "name" | "signedIn" | "options"> & { found: string })[] = [
  { id: "codex-acp", name: "Codex", found: "/usr/local/bin/codex-acp", signedIn: true, options: pick("GPT-5-Codex") },
  { id: "gemini", name: "Gemini CLI", found: "/usr/local/bin/gemini", signedIn: null, options: pick("Gemini 3 Pro") },
  { id: "github-copilot-cli", name: "GitHub Copilot", found: "/usr/local/bin/copilot", signedIn: null, options: pick("GPT-5") },
  { id: "goose", name: "goose", found: "/usr/local/bin/goose", signedIn: null, options: pick("gpt-oss-120b") },
];
export const DEMO_SERVER: Readonly<ServerRow> = { id: "0123456789abcdef", name: "Work models", url: "https://models.example.com/v1", key: "stored", models: ["qwen3-coder", "gpt-oss-120b"], problem: "",
  agent: "server-0123456789abcdef", options: pick("qwen3-coder"), starts: NOTHING_SET, starred: [] };

function session(now: number, partial: Partial<Session> & Pick<Session, "key" | "name" | "state">): Session {
  return {
    profileDir: ".claude",
    sessionId: partial.key,
    chatId: partial.key,
    pid: 4242,
    cwd: "/home/alice/projects/webapp",
    cwdShort: "~/projects/webapp",
    profile: "personal",
    kind: "interactive",
    entrypoint: "cli",
    reason: "",
    waitingFor: "",
    detail: "",
    since: now - 5 * MIN,
    startedAt: now - HOUR,
    context: 34,
    contextLeft: 65,
    model: "Opus",
    costUsd: 1.42,
    agents: null,
    shared: null,
    jobId: null,
    jobSessionId: null,
    openCommand: "echo 'Demo mode: nothing to open'",
    stopCommand: null,
    ...partial,
  };
}

function agents(now: number): Session["agents"] {
  const tree: Agent[] = [
    {
      id: "a1", parent: null, depth: 0, type: "Explore", description: "Find the date parsing code", status: "done",
      activity: "parseIsoWeek() in src/date/week.ts", started: now - 9 * MIN, updated: now - 6 * MIN, model: "Haiku 4.5",
      task: "Find where ISO week dates are parsed and why week 53 can land in the wrong year. Read only; list the files and functions involved.",
      steps: ["Grep: isoWeek", "Read: parse.ts", "Read: week.ts", "Grep: getFullYear"],
      report: "parseIsoWeek() in src/date/week.ts\n\n• It takes the year from the week's Monday, so week 53 of 2026 lands in 2027.\n• parse.ts calls it for every \"YYYY-Www\" string.\n• Tests: test/date.test.ts covers weeks 1–52 only.",
      toolCalls: 7, tokens: 182_400, context: 38_200,
    },
    {
      id: "a2", parent: null, depth: 0, type: "general-purpose", description: "Write tests for the parser", status: "running",
      activity: "Running the date tests", started: now - 4 * MIN, updated: now - 10000, model: "Sonnet 4.5",
      task: "Add tests for ISO week 53 (2020, 2026) and the years around it to test/date.test.ts, then run them.",
      steps: ["Read: date.test.ts", "Agent: Look for existing fixtures", "Edit: date.test.ts", "Bash: npm test -- date"],
      report: "", toolCalls: 5, tokens: 96_300, context: 41_800,
      running: [{ line: "Bash: npm test -- date", since: now - 70000 }],
    },
    {
      id: "a3", parent: "a2", depth: 1, type: "Explore", description: "Look for existing fixtures", status: "running",
      activity: "Reading weeks.json", started: now - 2 * MIN, updated: now - 5000,
      task: "Are there fixtures with ISO week dates under test/fixtures?", steps: ["Glob: test/fixtures/**", "Read: weeks.json"],
      report: "", toolCalls: 2, tokens: null,
    },
  ];
  return { running: 2, done: 1, stopped: 0, total: 3, tree };
}

// A workflow it runs (Claude Code's Workflow tool), in its second phase: two builders done, a reviewer at work
export function demoWorkflows(now: number): Session["workflows"] {
  const agent = (id: string, label: string, phase: string, status: string, activity: string, started: number, updated: number,
                 context: number, more: Partial<WorkflowAgent> = {}): WorkflowAgent => ({
    id, parent: null, depth: 0, type: "", description: label, phase, status, activity, started, updated, model: "Sonnet 5.5",
    steps: [], running: [], context, ...more,
  });
  return {
    running: 1, total: 1,
    runs: [{
      id: "wf_demo-0001-aa", name: "week-53-sweep", description: "Find every place that numbers ISO weeks, fix each one, then review the fixes",
      state: "running", startedAt: now - 77 * MIN, endedAt: null, updatedAt: now - 8000, tokens: 911_500,
      done: 2, failed: 0, total: 3, phase: "Review",
      phases: [
        { title: "Build", detail: "one fixer per module, one after another", state: "done", done: 2, failed: 0, running: 0, total: 2 },
        { title: "Review", detail: "a read-only reviewer for every fix", state: "running", done: 0, failed: 0, running: 1, total: 1 },
        { title: "Fix", detail: "one fixer applies the confirmed findings", state: "waiting", done: 0, failed: 0, running: 0, total: 0 },
      ],
      agents: [
        agent("w1", "build:parser", "Build", "done", "Fixed parseIsoWeek() and its two callers", now - 77 * MIN, now - 52 * MIN, 312_400,
              { steps: ["Read: week.ts", "Edit: week.ts", "Bash: npm test -- date"] }),
        agent("w2", "build:reports", "Build", "done", "The weekly report numbers weeks with parseIsoWeek() now", now - 52 * MIN, now - 21 * MIN, 401_700,
              { steps: ["Grep: getWeek", "Edit: report.ts", "Bash: npm test -- report"] }),
        agent("w3", "review:parser", "Review", "running", "Running the date tests", now - 20 * MIN, now - 8000, 197_400,
              { steps: ["Read: week.ts", "Grep: weeksInYear", "Bash: npm test -- date"], running: [{ line: "Bash: npm test -- date", since: now - 40_000 }] }),
      ],
      agentsLeft: 0,
    }],
  };
}

function chatStats(now: number, prompts: number, minutes: number, tools: [string, number][], total: number): ChatStats {
  return {
    prompts,
    toolCalls: tools.reduce((n, [, c]) => n + c, 0),
    tools,
    tokens: { input: Math.round(total * 0.004), output: Math.round(total / 30), cacheRead: Math.round(total * 0.9), cacheWrite: Math.round(total * 0.06), total },
    workedMs: minutes * MIN,
    startedAt: now - 3 * HOUR,
    lastAt: now - 20000,
  };
}

// The one Claude account of the demo, signed in on this computer and on build-server
const CLAUDE_ID = "demo-personal";
const ACCOUNT = {
  id: CLAUDE_ID, name: "personal", plan: "Max", title: "personal · Max", profiles: ["personal"], profileKeys: [".claude"],
  chatProfile: ".claude", shareProfile: null, sharedHere: [], homeChatCommand: "echo 'Demo mode'",
};

// When its Opus limit of the week resets
const opusBack = (now: number): number => now + 38 * MIN;

function personal(now: number, phase: number): Group {
  const parserState = phase % 6 === 5 ? "idle" : "working";
  return {
    ...ACCOUNT,
    sessions: [
      session(now, {
        key: "demo-1",
        name: "Fix the date parser",
        state: parserState,
        since: now - (parserState === "working" ? 7 : 1) * MIN,
        agents: parserState === "working" ? agents(now) : null,
        workflows: parserState === "working" ? demoWorkflows(now) : null,
        context: 62,
        contextLeft: 36,
        model: "Sonnet",
        peek:
          parserState === "working"
            ? { activity: "Running the parser tests", prompt: "The date parser breaks on ISO weeks; fix it and add tests.", reply: "Found it: week 53 wraps to the next year. Fixing the year rollover now.", replyLine: "Found it: week 53 wraps to the next year. Fixing the year rollover now.", at: now - 20000, mode: "auto" }
            : {
                activity: "", prompt: "The date parser breaks on ISO weeks; fix it and add tests.", reply: "Fixed: ISO week 53 no longer rolls over into the next year.\n\n• parseIsoWeek() takes the year from the week's Thursday\n• 12 new tests in date.test.ts, all passing\n\nWant me to open a pull request?", replyLine: "Fixed: ISO week 53 no longer rolls over into the next year.", at: now - 60000, mode: "auto",
                recap: { text: "You asked me to fix ISO week parsing; it's fixed, with 12 new tests that pass. Next step: tell me whether to open a pull request.", at: now - 30000 },
              },
        changes: { count: 3, files: ["src/date/parse.ts", "src/date/week.ts", "test/date.test.ts"] },
        stats: chatStats(now, 4, 38, [["Bash", 41], ["Read", 18], ["Edit", 9], ["Grep", 6], ["Agent", 3]], 18_400_000),
        tasks: {
          done: parserState === "working" ? 2 : 4,
          total: 4,
          current: parserState === "working" ? "Writing tests for week 53" : "",
          items: [
            { subject: "Reproduce the week-53 bug", status: "completed" },
            { subject: "Fix the year rollover", status: "completed" },
            { subject: "Write tests for week 53", status: parserState === "working" ? "in_progress" : "completed" },
            { subject: "Run the whole test suite", status: parserState === "working" ? "pending" : "completed" },
          ],
        },
      }),
    ],
    limits: {
      updatedAt: now - 3 * MIN,
      windows: [
        {
          key: "five_hour",
          label: "5h",
          pct: 63,
          resetsAt: now + 2 * HOUR + 14 * MIN,
          reset: false,
          forecast: { evenPct: 55, rate: 24, atReset: 116, fullAt: now + HOUR + 32 * MIN, basis: "hour" },
        },
        {
          key: "seven_day",
          label: "7d",
          pct: 41,
          resetsAt: now + 3 * 24 * HOUR,
          reset: false,
          forecast: { evenPct: 57, rate: 0.4, atReset: 70, fullAt: null, basis: "window" },
        },
        { key: "seven_day_opus", label: "7d Opus", pct: 100, resetsAt: opusBack(now), reset: false },
      ],
    },
    projects: [
      { path: "/home/alice/projects/webapp", short: "~/projects/webapp", newChatCommand: "echo 'Demo mode'" },
      { path: "/home/alice/projects/api-server", short: "~/projects/api-server", newChatCommand: "echo 'Demo mode'" },
      { path: "/home/alice", short: "~", newChatCommand: "echo 'Demo mode'" },
    ],
    recentCount: 2,
    recent: [
      { key: "demo-r1", sessionId: "demo-r1", name: "Explain the build pipeline", cwd: "/home/alice/projects/webapp", cwdShort: "~/projects/webapp", lastActive: now - 5 * HOUR, profile: "personal", profileDir: ".claude", shared: false, openCommand: "echo 'Demo mode'" },
      { key: "demo-r2", sessionId: "demo-r2", name: "Rename the config module", cwd: "/home/alice/projects/api-server", cwdShort: "~/projects/api-server", lastActive: now - 26 * HOUR, profile: "personal", profileDir: ".claude", shared: false, openCommand: "echo 'Demo mode'" },
    ],
    plans: [
      {
        key: "demo-plan-1", slug: "brave-green-otter", title: "One config module", path: "/home/alice/.claude/plans/brave-green-otter.md",
        profileDir: ".claude", profile: "personal", updatedAt: now - 27 * HOUR, shared: false, chatId: "demo-r2", chatProfileDir: ".claude",
        cwd: "/home/alice/projects/api-server", cwdShort: "~/projects/api-server", openCommand: "echo 'Demo mode'",
      },
      {
        key: "demo-plan-2", slug: "quiet-amber-heron", title: "Move the settings page to the new router", path: "/home/alice/.claude/plans/quiet-amber-heron.md",
        profileDir: ".claude", profile: "personal", updatedAt: now - 3 * 24 * HOUR, shared: false, chatId: null, chatProfileDir: null,
        cwd: "", cwdShort: "",
      },
    ],
    memories: [
      {
        key: "demo-mem-1", name: "test-command", description: "Run the tests with npm test -- --runInBand: the parallel run is flaky on this machine",
        type: "project", path: "/home/alice/.claude/projects/-home-alice-projects-webapp/memory/test-command.md",
        folder: "/home/alice/projects/webapp", folderShort: "~/projects/webapp", folderGone: false, profileDir: ".claude", profile: "personal", updatedAt: now - 4 * HOUR,
      },
      {
        key: "demo-mem-2", name: "short-commit-messages", description: "Commit messages: one short line in the present tense, no body",
        type: "feedback", path: "/home/alice/.claude/projects/-home-alice-projects-api-server/memory/short-commit-messages.md",
        folder: "/home/alice/projects/api-server", folderShort: "~/projects/api-server", folderGone: false, profileDir: ".claude", profile: "personal", updatedAt: now - 2 * 24 * HOUR,
      },
    ],
    instructions: [
      {
        key: ".claude/CLAUDE.md/memory", name: "CLAUDE.md", description: "Your instructions for every chat on this account", type: "account",
        path: "/home/alice/.claude/CLAUDE.md", folder: "", folderShort: "", folderGone: false, profileDir: ".claude", profile: "personal", updatedAt: now - 9 * 24 * HOUR,
      },
    ],
  };
}

// Two more chats of Claude's, for the harness and the tests of what only its chats show: one that asks for a permission
// (its prompt relayed by the hook, a plan it made), and a background one that's done
export function demoClaudeChats(now: number): Session[] {
  return [
    session(now, {
      key: "demo-c1",
      name: "Tag the release",
      state: "waiting",
      reason: "permission",
      waitingFor: "permission prompt",
      detail: "Wants to run: git tag v2.0.0",
      cwd: "/home/alice/projects/api-server",
      cwdShort: "~/projects/api-server",
      since: now - 2 * MIN,
      context: 18,
      contextLeft: 81,
      model: "Sonnet",
      peek: { activity: "Running git tag v2.0.0", prompt: "Write the release notes for 2.0 and tag it.", reply: "The notes are in CHANGELOG.md. Tagging v2.0.0 next.", replyLine: "The notes are in CHANGELOG.md. Tagging v2.0.0 next.", at: now - 2 * MIN, mode: "acceptEdits" },
      plan: { slug: "brave-green-otter", title: "One config module", path: "/home/alice/.claude/plans/brave-green-otter.md", updatedAt: now - 2 * HOUR, edited: true },
      changes: { count: 1, files: ["CHANGELOG.md"] },
      stats: chatStats(now, 2, 6, [["Bash", 7], ["Read", 4], ["Write", 1]], 2_100_000),
      reply: "tmux",
      permission: { tool: "Bash", line: "Bash: git tag v2.0.0", command: "git tag v2.0.0", file: "", diff: [],
                    always: "Bash(git tag v2.0.0) in this project (.claude/settings.local.json)", request: "demo-request", answer: "hook" },
    }),
    session(now, {
      key: "demo-c2",
      name: "Nightly dependency check",
      state: "done",
      kind: "bg",
      pid: null,
      jobId: "demo-job",
      cwd: "/home/alice/notes",
      cwdShort: "~/notes",
      since: now - 3 * HOUR,
      context: 9,
      contextLeft: 91,
      detail: "All dependencies are up to date",
      changes: { count: 2, files: ["package.json", "package-lock.json"] },
      review: { editedAt: now - 3 * HOUR - 5 * MIN, tests: { command: "npm test", ok: true, at: now - 3 * HOUR - 2 * MIN } },
    }),
  ];
}

// Another agent's chat, as its row has it (agents/acp/status.ts sessionOf): no process or subagents of its own to
// show; the model and the context where its agent tells them, a task list where it sends its plan, the files its edits
// changed; once its turn ends it's idle. said: the last exchange, and at work the step it's on
function other(now: number, agent: Other, folder: string, said: { prompt: string; reply: string; step?: string }, partial: Partial<Session> & Pick<Session, "key" | "name" | "state">): Session {
  const lines = said.reply.split("\n");
  return {
    ...session(now, partial), profileDir: agent, agent, agentName: NAMES[agent], profile: NAMES[agent], pid: null, kind: "chat", entrypoint: "acp",
    cwd: HOME + folder, cwdShort: "~" + folder, contextLeft: null, model: null, costUsd: null, openCommand: null,
    detail: (partial.state !== "idle" && said.step) || lines[lines.length - 1],
    peek: { activity: (partial.state === "working" && said.step) || "", prompt: said.prompt, reply: said.reply, replyLine: lines[0], at: now - MIN },
    ...(partial.state === "idle" ? { turnEnd: true as const } : {}), ...partial,
  };
}

// Its group on a machine (host: "" this computer): its chats, those it lists besides, your instructions for it
function group(now: number, agent: Other, host: string, sessions: Session[], more: { recent?: [id: string, name: string, folder: string, hours: number][]; instructions?: string; limits?: Limits } = {}): Group {
  const name = NAMES[agent];
  const recent = (more.recent ?? []).map(([id, title, folder, hours]) => ({
    key: id, sessionId: id, name: title, cwd: HOME + folder, cwdShort: "~" + folder, lastActive: now - hours * HOUR, profile: name, profileDir: agent, shared: false }));
  return {
    id: `${agent}@${host}`, agent, agentName: name, name, plan: null, title: name, profiles: [], profileKeys: [], sessions, limits: more.limits ?? null,
    chatProfile: agent, shareProfile: null, projects: [], sharedHere: [], recent, recentCount: recent.length, plans: [], memories: [],
    instructions: more.instructions ? [{
      key: `${agent}|/instructions`, name: more.instructions.split("/").pop()!, description: `Your instructions for every chat with ${name}`, type: "account", path: HOME + more.instructions,
      folder: "", folderShort: "", folderGone: false, profileDir: agent, profile: name, updatedAt: now - 6 * 24 * HOUR }] : [],
    ...(agent === "acp:github-copilot-cli" ? { cantDelete: cantDeleteText("github-copilot-cli", name) } : {}),
  };
}

// The other agents here. GitHub Copilot's chat asks to run a command, goes on, and is done; the others stay as they are
function others(now: number, phase: number): Group[] {
  const login = (["waiting", "waiting", "working", "working", "idle"] as const)[phase % 5];
  return [
    group(now, "acp:gemini", "", [
      other(now, "acp:gemini", "/projects/api-server", { prompt: "Write the release notes for 2.0.", reply: "The notes for 2.0 are in CHANGELOG.md." },
        { key: "demo-3", name: "Release notes for 2.0", state: "idle", since: now - 25 * MIN, startedAt: now - 3 * HOUR, context: 21, model: "Gemini 3 Pro", changes: { count: 1, files: ["CHANGELOG.md"] } }),
    ], { recent: [["demo-r5", "Check the broken links", "/projects/docs-site", 9]], instructions: "/.gemini/GEMINI.md" }),
    group(now, "acp:codex-acp", "", [], { recent: [["demo-r4", "Split the config loader", "/projects/api-server", 3]], instructions: "/.codex/AGENTS.md" }),
    group(now, "acp:goose", "", [
      other(now, "acp:goose", "/projects/search", { prompt: "Search takes a second on the big index. Make it faster.", reply: "The index reads every shard. I'm measuring that first.", step: "shell · npm run bench" },
        { key: "demo-7", name: "Speed up the search index", state: "working", since: now - 4 * MIN, startedAt: now - 50 * MIN, context: 48, model: "gpt-oss-120b" }),
    ]),
    group(now, "acp:github-copilot-cli", "", [
      other(now, "acp:github-copilot-cli", "/projects/webapp", { prompt: "The login page forgets the account. Fix it.", step: "npm test -- login",
        reply: login === "idle" ? "The login page remembers the account now, and its tests pass." : "Found it: the form is cleared before the account is saved. Fixed; now the tests." }, {
        key: "demo-2", name: "Fix the login page", state: login, since: now - (login === "waiting" ? 2 : 1) * MIN, startedAt: now - 40 * MIN, context: 32, model: "GPT-5",
        changes: { count: 2, files: ["src/login/form.ts", "src/login/session.ts"] },
        ...(login === "waiting" ? {
          reason: "permission", waitingFor: "permission prompt",
          permission: { tool: "execute", line: "npm test -- login", key: "demo-ask", command: "npm test -- login", file: "", diff: [], always: "", request: "demo-ask", toolUse: null, answer: "acp",
            options: [{ id: "once", label: "Allow Once", kind: "allow_once" }, { id: "always", label: "Always Allow", kind: "allow_always" }, { id: "no", label: "Deny", kind: "reject_once" }] },
        } : {}),
      }),
    ], {
      recent: [["demo-gc1", "Label the login form's fields", "/projects/webapp", 2]],
      limits: { updatedAt: now - 4 * MIN, windows: [{ key: "premium_interactions", label: "AI credits", unit: "AI credits", pct: 35, used: 524.4, total: 1500, resetsAt: now + 9.3 * 24 * HOUR, reset: false }] },
    }),
    group(now, "acp:server-0123456789abcdef", "", [
      other(now, "acp:server-0123456789abcdef", "/projects/webapp", { prompt: "Rename the settings keys to camelCase.", reply: "Renamed 23 keys; the old names still work." },
        { key: "demo-8", name: "Rename the settings keys", state: "idle", since: now - 38 * MIN, startedAt: now - 45 * MIN, context: 17, model: "qwen3-coder",
          changes: { count: 5, files: ["config/defaults.json", "src/settings/keys.ts", "src/settings/migrate.ts", "src/settings/read.ts", "test/settings.test.ts"] } }),
    ]),
  ];
}

// build-server: Codex's chat, which finishes and starts again, and one of Claude's, stopped by the week's Opus limit; both change train.py
function buildServer(now: number, phase: number): Status {
  const state = phase % 5 < 3 ? "working" : "idle";
  const ranking = "/experiments/ranking";
  const limits = personal(now, phase).limits;
  const over = (key: string, name: string, profileDir: string) => [{ key, name, sessionId: key, profileDir, count: 1, files: ["train.py"] }];
  const status: Status = {
    ok: true,
    generatedAt: now,
    overall: state,
    counts: { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 },
    dismissed: 0,
    canShare: false,
    errors: [],
    host: "build-server",
    groups: [
      {
        ...ACCOUNT,
        sessions: [
          session(now, {
            overlaps: over("demo-4", "Train the ranking model", "acp:codex-acp"),
            key: "demo-5",
            name: "Evaluate on the holdout set",
            state: "idle",
            cwd: HOME + ranking,
            cwdShort: "~" + ranking,
            since: now - 18 * MIN,
            startedAt: now - 30 * MIN,
            context: 41,
            contextLeft: 58,
            model: "Opus",
            peek: { activity: "", prompt: "Evaluate the new model on the holdout set.", reply: "", replyLine: "", at: now - 18 * MIN },
            stopped: { kind: "limit", window: "seven_day_opus", text: "You've hit your Opus limit · resets 2:40pm", at: now - 18 * MIN, resetsAt: opusBack(now), over: false },
          }),
        ],
        limits: null, // (the account's usage once: with this computer's, as shareUsage has it)
        limitsHidden: true,
        accountLimits: limits,
        projects: [{ path: HOME + ranking, short: "~" + ranking, newChatCommand: "echo 'Demo mode'" }],
        recent: [],
      },
      group(now, "acp:codex-acp", "build-server", [
        other(now, "acp:codex-acp", ranking, { prompt: "Train the ranking model on the new click data.", step: "python train.py --epochs 20",
          reply: state === "working" ? "The click data is read. Training for 20 epochs now." : "Done: NDCG is 0.431 on validation, up from 0.398." }, {
          key: "demo-4",
          name: "Train the ranking model",
          state,
          since: now - (state === "working" ? 24 : 2) * MIN,
          startedAt: now - HOUR,
          context: 57,
          model: "GPT-5-Codex",
          changes: { count: 1, files: ["train.py"] },
          tasks: {
            done: state === "working" ? 2 : 4,
            total: 4,
            current: state === "working" ? "Train for 20 epochs" : "",
            items: [
              { subject: "Read the new click data", status: "completed" },
              { subject: "Set the learning rate", status: "completed" },
              { subject: "Train for 20 epochs", status: state === "working" ? "in_progress" : "completed" },
              { subject: "Compare with the last model", status: state === "working" ? "pending" : "completed" },
            ],
          },
          overlaps: over("demo-5", "Evaluate on the holdout set", ".claude"),
        }),
      ]),
    ],
  };
  return counted(status);
}

// How many chats of a machine are in each state, and what comes first of it
function counted(status: Status): Status {
  const counts: Status["counts"] = { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 };
  for (const s of status.groups.flatMap((g) => g.sessions)) counts[s.stopped ? "limit" : (s.state as "idle")] += 1;
  const overall = (["waiting", "working", "idle", "done"] as const).find((x) => counts[x]) ?? "idle";
  return { ...status, counts, overall };
}

// phase moves the story on: GitHub Copilot's chat asks and goes on, Codex's on the host finishes and starts again, Claude's is idle a while
export function demoState(now: number, phase = 0): ViewState {
  const status: Status = {
    ok: true,
    generatedAt: now,
    overall: "waiting",
    counts: { waiting: 0, working: 0, idle: 0, done: 0, limit: 0 },
    groups: [personal(now, phase), ...others(now, phase)],
    dismissed: 0,
    canShare: false,
    errors: [],
    reviewed: {},
    reviewedSince: now - 24 * HOUR,
    // two chats coloured, a host's too: kept here, as its star (another agent's by its agent and id, chats.ts markIdOf)
    marks: [{ chat: "demo-1", color: "blue" }, { chat: "acp:codex-acp|demo-4", host: "build-server", color: "green" }],
    queue: [],
  };
  const hosts: HostState[] = [
    { name: "build-server", loading: false, ok: true, error: "", result: buildServer(now, phase), updatedAt: now - 12000, current: true },
    { name: "gpu-box", loading: false, ok: false, error: "Can't reach gpu-box: Connection timed out", result: null, updatedAt: 0, current: false },
  ];
  return {
    status: counted(status),
    errorText: "",
    hosts,
    settings: { showPet: true, chatPets: 5, recentChats: 5, reopenIn: "terminal" },
    demo: true,
    platformNote: "",
    claudeCode: { available: true, profileKey: ".claude" },
    actionError: "",
    actionInfo: "",
    now,
  };
}

// (in What got done: what each got done, Claude's recap of it, its review now)
const DEMO_CHATS: WeekChat[] = [
  { name: "Fix the date parser", chatId: "demo-1", host: "", profileDir: ".claude", folder: "~/projects/webapp", cwd: "/home/alice/projects/webapp", workedMs: 2.4 * HOUR, cost: 29.9, prompts: 11,
    commits: [["4e1c9a2", "Parse ISO week 53 in the right year"], ["9b07d3f", "Tests for weeks 52, 53 and 1"]], commitCount: 2, files: 4, linesAdded: 310, linesRemoved: 40,
    recap: { text: "You asked for a fix of the date parser; it's fixed, with tests for week 53. Next step: decide whether the old parser can go.", at: 0 },
    review: { editedAt: Date.now() - 2 * HOUR, tests: { command: "npm test -- date", ok: true, at: Date.now() - HOUR } },
    weekShare: [{ account: CLAUDE_ID, pct: 18 }] },
  { name: "Rename the config module", chatId: "demo-r2", host: "", profileDir: ".claude", folder: "~/projects/api-server", cwd: "/home/alice/projects/api-server", workedMs: 3.2 * HOUR, cost: 41.2, prompts: 14,
    commits: [["c51f0be", "One config module"], ["77a2e19", "The old names still work, with a warning"], ["", "Move the callers over"]],
    commitCount: 5, files: 9, linesAdded: 640, linesRemoved: 210,
    recap: { text: "You asked for one config module; it's in, and the old names still work. Next step: take them out after the release.", at: 0 }, review: null,
    weekShare: [{ account: CLAUDE_ID, pct: 9 }] },
  { name: "Evaluate on the holdout set", chatId: "demo-5", host: "build-server", profileDir: ".claude", folder: "~/experiments/ranking", workedMs: 1.6 * HOUR, cost: 17.3, prompts: 6,
    commits: [["e0d4b61", "Holdout set: leave out the bots' sessions"]], commitCount: 1, files: 3, linesAdded: 40, linesRemoved: 12, recap: null, review: null,
    weekShare: [{ account: CLAUDE_ID, pct: 6 }] },
  { name: "Sign-in page", chatId: "demo-r6", host: "", profileDir: ".claude", folder: "~/projects/webapp", cwd: "/home/alice/projects/webapp", workedMs: 1.9 * HOUR, cost: 22.4, prompts: 9,
    commits: [["2f8a6c1", "Sign-in page: remember the last account"], ["b93e07d", "Sign-in page: keyboard focus on the first field"], ["5d1e2aa", "Sign-in page"]],
    commitCount: 12, files: 208, linesAdded: 4500, linesRemoved: 1150,
    recap: { text: "You asked for a new sign-in page; it's done and remembers the last account. Next step: try it on a phone.", at: 0 },
    review: { editedAt: Date.now() - 30 * MIN, tests: null }, weekShare: [{ account: CLAUDE_ID, pct: 7 }] },
];

// A chat a Recap tip names (this computer's or build-server's, as the demo's chat list has it)
function tipChat(chatId: string, name: string, cwd: string, count: number, host = ""): WeekTipChat {
  return { name, chatId, host, profileDir: ".claude", folder: host ? cwd : cwd.replace("/home/alice", "~"), cwd, count };
}

const TOKENS_PER_DOLLAR = 1_853_000; // (a made-up week's tokens, about the breakdown below)

// The Day view's lanes: a few made-up chats through the day (starts: its midnight)
function demoLanes(start: number): WeekLane[] {
  const h = 3_600_000;
  const at = (hours: number) => start + Math.round(hours * h);
  const lane = (id: string, name: string, project: string, parts: [number, number, "w" | "y" | "p"][], host = ""): WeekLane => ({
    key: host + "|" + id, id, host, name, project, profileDir: ".claude",
    parts: parts.map(([a, b, k]) => [at(a), at(b), k] as [number, number, "w" | "y" | "p"]),
    workedMs: parts.filter((p) => p[2] === "w").reduce((n, p) => n + (p[1] - p[0]) * h, 0),
    waitedMs: parts.filter((p) => p[2] === "y").reduce((n, p) => n + (p[1] - p[0]) * h, 0),
    // (Claude's own count, a little over the clock's where subagents helped; about $9 an hour)
    claudeMs: Math.round(parts.filter((p) => p[2] === "w").reduce((n, p) => n + (p[1] - p[0]) * h, 0) * 1.1),
    cost: Math.round(parts.filter((p) => p[2] === "w").reduce((n, p) => n + (p[1] - p[0]) * 9, 0) * 100) / 100,
  });
  return [
    lane("demo-1", "Fix the date parser", "webapp", [[9, 9.6, "w"], [9.6, 10.4, "y"], [10.4, 11.2, "w"], [14, 15.1, "w"]]),
    lane("demo-r2", "Rename the config module", "api-server", [[9.5, 9.8, "w"], [9.8, 9.9, "y"], [9.9, 10.5, "w"], [16, 16.3, "y"]]),
    lane("demo-5", "Evaluate on the holdout set", "ranking", [[10, 12.5, "w"], [12.5, 13.5, "p"], [13.5, 17, "w"]], "build-server"),
    lane("demo-r1", "Explain the build pipeline", "webapp", [[11, 11.3, "w"]]),
  ];
}

// Today's Day's Your plan: the account's windows now (as its usage bars), how they filled up
function demoPlanNow(now: number): WeekRecap["plan"] {
  const fill = (from: number, until: number, top: number): [number, number][] =>
    Array.from({ length: 13 }, (_, k) => [from + ((Math.min(now, until) - from) * k) / 12, Math.round((top * k) / 12)] as [number, number]);
  return [
    { account: CLAUDE_ID, name: "personal", windows: [
      { key: "five_hour", label: "5h", resetsAt: now + 2 * HOUR + 14 * MIN, pct: 63, points: fill(now - 2 * HOUR - 46 * MIN, now + 2 * HOUR + 14 * MIN, 63) },
      { key: "seven_day", label: "7d", resetsAt: now + 3 * 86400000, pct: 41, points: fill(now - 4 * 86400000, now + 3 * 86400000, 41) },
    ] },
  ];
}

// The Recap tab's recap of made-up days, Claude's chats alone: mornings and
// afternoons of work, a second chat at once now and then, one long wait for your
// answer, two usage limits, the rules the permission prompts you answered ask for
export function demoClaudeWeek(now: number, back = 0, span: WeekSpan = "week"): WeekRecap {
  if (span === "month") {
    // the last 30 days: the made-up weeks back to back, a row per 7 days (newest first)
    const weeks = [4, 3, 2, 1, 0].map((b) => demoClaudeWeek(now, b + 5 * back));
    const days = weeks.flatMap((w) => w.days).slice(-30);
    const rows: WeekDay[] = weeks.map((w) => ({
      ...w.days[0], to: w.to, you: [], work: [], wait: [], limits: [], end: w.days[w.days.length - 1].end,
      youMs: w.sum.youMs, workedMs: w.sum.workedMs, busyMs: w.sum.busyMs, waitMs: w.sum.waitMs, prompts: w.sum.prompts, cost: w.sum.cost,
      tokenTotal: w.sum.tokenTotal, chats: DEMO_CHATS.slice(0, 3),
    })).reverse();
    const add = (key: keyof WeekNumbers) => days.reduce((t, d) => t + (d[key] || 0), 0);
    const numbers = (k: number): WeekNumbers => ({ youMs: add("youMs") * k, workedMs: add("workedMs") * k, busyMs: add("busyMs") * k,
      waitMs: add("waitMs") * k, prompts: Math.round(add("prompts") * k), cost: add("cost") * k, tokenTotal: Math.round(add("tokenTotal") * k) });
    const week = weeks[weeks.length - 1];
    const sum = { ...week.sum, ...numbers(1), turns: week.sum.turns * 4, chats: week.sum.chats * 3 };
    const start = days[0].start;
    // (Your plan: each weekly window on its own, the first only partly in these days)
    const weekly = (pcts: number[]) => pcts.map((pct, i) => ({ from: now - (33 - 7 * i) * 86400000, until: now - (26 - 7 * i) * 86400000, pct,
      full: pct, now: i === pcts.length - 1 }));
    return { ...week, span, back, backMax: 2, first: days[0].day, from: days[0].day, to: days[days.length - 1].day, days: rows, sum,
      planUse: (week.planUse ?? []).map((u) => ({ ...u, weeks: { seven_day: 316 }, fiveFull: u.fiveFull * 4, fiveUsed: u.fiveUsed * 4,
        weekly: weekly([22, 100, 64, 100, 30]) })),
      previous: numbers(0.86), prices: { ...week.prices, guessedCost: sum.cost * 0.05 },
      trend: [0.7, 0.78, 0.81, 0.86].map((k, i) => ({ ...numbers(k), start: start - (4 - i) * 30 * 86400000 })).concat([{ ...numbers(1), start }]) };
  }
  if (span !== "week") {
    // a day: today's (or the one back days before) out of the made-up week;
    // everything: that week and the one before, a row each
    const week = demoClaudeWeek(now, span === "day" ? Math.floor(back / 7) : 0);
    if (span === "day") {
      const i = Math.max(0, week.days.length - 1 - (back % 7));
      const d = week.days[i];
      const dayBefore = week.days[i - 1] ?? d;
      // (the day's own numbers, not the week's: its tiles, projects and models a day's share of the week's)
      const k = week.sum.cost ? (d.cost ?? 0) / week.sum.cost : 0;
      const numbersOf = (x: WeekDay) => ({ youMs: x.youMs, workedMs: x.workedMs, busyMs: x.busyMs, waitMs: x.waitMs, prompts: x.prompts, cost: x.cost, tokenTotal: x.tokenTotal });
      const tokens = week.sum.tokens;
      return { ...week, span, back, backMax: 13, first: week.days[0].day, from: d.day, to: d.day, days: [d], trend: week.trend.slice(-5),
               sum: { ...week.sum, ...numbersOf(d), turns: Math.round(week.sum.turns * k), chats: Math.min(week.sum.chats, 4),
                      tokens: tokens && { ...tokens, input: Math.round(tokens.input * k), output: Math.round(tokens.output * k), cacheRead: Math.round(tokens.cacheRead * k),
                                          cacheWrite5m: Math.round(tokens.cacheWrite5m * k), cacheWrite1h: Math.round(tokens.cacheWrite1h * k) } },
               previous: numbersOf(dayBefore),
               projects: week.projects.map((p) => ({ ...p, workedMs: p.workedMs * k, cost: (p.cost ?? 0) * k, prompts: Math.round(p.prompts * k) })),
               models: week.models.map((m) => ({ ...m, cost: m.cost * k, tokens: Math.round(m.tokens * k), requests: Math.round(m.requests * k) })),
               plan: back === 0 ? demoPlanNow(now) : [],
               lanes: demoLanes(d.start), planUse: (week.planUse ?? []).map((u) => ({ ...u, weeks: { seven_day: Math.round((u.weeks.seven_day ?? 0) / 6) },
                 fiveFull: Math.min(1, u.fiveFull), fiveUsed: 2, ranOut: Math.min(1, u.ranOut), stopped: Math.min(2, u.stopped), heldMs: u.heldMs / 2 })) };
    }
    const before = demoClaudeWeek(now, 1);
    const row = (w: WeekRecap): WeekDay => ({
      ...w.days[0], to: w.to, you: [], work: [], wait: [], limits: [], end: w.days[w.days.length - 1].end,
      youMs: w.sum.youMs, workedMs: w.sum.workedMs, busyMs: w.sum.busyMs, waitMs: w.sum.waitMs, prompts: w.sum.prompts, cost: w.sum.cost,
      tokenTotal: w.sum.tokenTotal,
      chats: DEMO_CHATS.slice(0, 3),
    });
    const sum = { ...week.sum, youMs: week.sum.youMs + before.sum.youMs, workedMs: week.sum.workedMs + before.sum.workedMs,
      prompts: week.sum.prompts + before.sum.prompts, cost: (week.sum.cost ?? 0) + (before.sum.cost ?? 0),
      tokenTotal: (week.sum.tokenTotal ?? 0) + (before.sum.tokenTotal ?? 0) };
    return { ...week, span, back: 0, backMax: 0, first: before.from, from: before.from, previous: null, workBefore: null, trend: [],
      days: [row(week), row(before)], sum, projects: week.projects.map((p) => ({ ...p, weekShare: [] })),
      planUse: (week.planUse ?? []).map((u) => ({ ...u, since: now - 9 * 86400000, covered: false, weeks: { seven_day: 118 }, fiveFull: 5, fiveUsed: 21,
        // (each week on its own: the one the readings began in, a whole one, this one so far)
        weekly: [{ from: now - 12 * 86400000, until: now - 5 * 86400000, pct: 22, full: 64, now: false },
                 { from: now - 5 * 86400000, until: now + 2 * 86400000, pct: 96, full: 96, now: true }] })) };
  }
  const today = new Date(now);
  const midnight = (offset: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7 * back - offset).getTime();
  const isoDay = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const days: WeekDay[] = [];
  for (let i = 6; i >= 0; i--) {
    const start = midnight(i);
    const end = midnight(i - 1);
    const weekend = [0, 6].includes(new Date(start).getDay());
    const h = (x: number) => start + x * HOUR;
    const blocks: [number, number, number][] = weekend
      ? [[10.5, 11.2, 1]]
      : [[9.1, 9.9, 1], [10.2, 11.6, 1], [11.6, 12.1, 2], [14, 15.3, 1], [15.3, 15.8, 2], [16.4, 17.5, 1]];
    const work = blocks.map(([a, b, n]) => [h(a), h(b), n] as [number, number, number]).filter((w) => w[0] < now);
    const you: [number, number][] = (weekend ? [[10.4, 11.3]] : [[8.9, 10.4], [11.3, 12.4], [13.8, 14.6], [15.1, 16.1], [17.2, 17.6]])
      .map(([a, b]) => [h(a), h(b)] as [number, number]).filter((y) => y[0] < now);
    const wait: [number, number][] = !weekend && i === 2 ? [[h(18.2), h(21.5)]] : [];
    const limits = !weekend && i === 3 ? [h(11.4), h(15.6)].filter((t) => t < now) : [];
    const workedMs = work.reduce((sum, [a, b, n]) => sum + (Math.min(b, now) - a) * n, 0);
    days.push({
      day: isoDay(start), start, end, you, work: work.map(([a, b, n]) => [a, Math.min(b, now), n]), wait, limits,
      youMs: you.reduce((sum, [a, b]) => sum + Math.min(b, now) - a, 0), workedMs,
      busyMs: workedMs * 0.85, waitMs: wait.reduce((sum, [a, b]) => sum + b - a, 0),
      prompts: weekend ? 4 : 31, cost: weekend ? 9 : 64,
      tokenTotal: (weekend ? 9 : 64) * TOKENS_PER_DOLLAR,
      chats: work.length ? DEMO_CHATS.slice(0, weekend ? 1 : 3).map((c, k) => ({ ...c, workedMs: workedMs / (k + 2), cost: (c.cost ?? 0) / 5 })) : [],
      weekShare: [{ account: CLAUDE_ID, pct: weekend ? 2 : 13 }],
    });
  }
  const total = (key: "youMs" | "workedMs" | "busyMs" | "waitMs" | "prompts" | "cost" | "tokenTotal") => days.reduce((sum, d) => sum + (d[key] ?? 0), 0);
  const cost = total("cost");
  const week = (k: number) => ({
    youMs: total("youMs") * k, workedMs: total("workedMs") * k, busyMs: total("busyMs") * k, waitMs: total("waitMs") * k,
    prompts: Math.round(total("prompts") * k), cost: cost * k, tokenTotal: total("tokenTotal") * k, start: days[0].start - 7 * 86400000 * Math.round(1 / k),
  });
  return {
    ok: true,
    generatedAt: now,
    span: "week",
    back,
    backMax: 4,
    account: "",
    accounts: [{ id: CLAUDE_ID, name: "personal", plan: "Max", hosts: ["", "build-server"] }],
    from: days[0].day,
    to: days[6].day,
    days,
    sum: {
      youMs: total("youMs"), workedMs: total("workedMs"), busyMs: total("busyMs"), waitMs: total("waitMs"),
      prompts: total("prompts"), cost, tokenTotal: total("tokenTotal"), turns: 212, limits: 2, limitStops: 5, chats: 23,
      tokens: { input: 41_200, output: 2_310_000, cacheRead: 612_000_000, cacheWrite5m: 2_100_000, cacheWrite1h: 9_800_000, webSearches: 3 },
    },
    previous: { youMs: total("youMs") * 0.8, workedMs: total("workedMs") * 0.7, busyMs: 0, waitMs: 0, prompts: total("prompts") - 18, cost: cost * 0.75,
      tokenTotal: total("tokenTotal") * 0.75 },
    // (What got done: each with its chats, what each got done)
    projects: [
      { name: "webapp", path: "~/projects/webapp", folder: "/home/alice/projects/webapp", host: "", workedMs: total("workedMs") * 0.55, cost: cost * 0.55, prompts: 92, chats: [DEMO_CHATS[0], DEMO_CHATS[3]], chatCount: 11,
        commitCount: 14, files: 212, linesAdded: 4810, linesRemoved: 1190, accounts: [CLAUDE_ID], weekShare: [{ account: CLAUDE_ID, pct: 44 }] },
      { name: "api-server", path: "~/projects/api-server", folder: "/home/alice/projects/api-server", host: "", workedMs: total("workedMs") * 0.25, cost: cost * 0.27, prompts: 41, chats: [DEMO_CHATS[1]], chatCount: 6,
        commitCount: 5, files: 9, linesAdded: 640, linesRemoved: 210, accounts: [CLAUDE_ID], weekShare: [{ account: CLAUDE_ID, pct: 20 }] },
      { name: "ranking", path: "~/experiments/ranking", folder: "/home/alice/experiments/ranking", host: "build-server", workedMs: total("workedMs") * 0.15, cost: cost * 0.14, prompts: 17, chats: [DEMO_CHATS[2]], chatCount: 4,
        commitCount: 1, files: 3, linesAdded: 40, linesRemoved: 12, accounts: [CLAUDE_ID], weekShare: [{ account: CLAUDE_ID, pct: 11 }] },
      { name: "~", path: "~", folder: "/home/alice", host: "", workedMs: total("workedMs") * 0.05, cost: cost * 0.04, prompts: 9, chats: [], chatCount: 2, commitCount: 0, files: 0,
        accounts: [CLAUDE_ID], weekShare: [{ account: CLAUDE_ID, pct: 4 }] },
    ],
    models: [
      { model: "Opus 5.5", cost: cost * 0.88, tokens: 560_000_000, requests: 2750, share: 0.88, before: back >= 3 ? null : 0.91 },
      { model: "Sonnet 5.5", cost: cost * 0.07, tokens: 35_000_000, requests: 410, share: 0.07, before: back >= 3 ? null : 0.09 },
      // (a model newer than the price list: priced as its family's newest, marked)
      { model: "Fable 5.3", cost: cost * 0.05, tokens: 30_000_000, requests: 150, share: 0.05, guessed: true, pricedAs: "Fable 5.2",
        before: back >= 3 ? null : 0 },
    ],
    // (Where the usage went, weighed as /usage weighs it: each with its share the week before)
    usageMix: [
      { key: "subagents", pct: 31, before: back >= 3 ? null : 24 },
      { key: "long_context", pct: 41, before: back >= 3 ? null : 52 },
      { key: "effort:xhigh", pct: 71, before: back >= 3 ? null : 58 },
      { key: "effort:max", pct: 22, before: back >= 3 ? null : 39 },
      { key: "effort:medium", pct: 7, before: back >= 3 ? null : 3 },
    ],
    trend: back >= 3 ? [null, null, week(0.5), week(0.75), week(1)] : [week(0.4), week(0.55), week(0.6), week(0.75), week(1)],
    spend: {
      // (a tenth of the amount and more: its tip shows)
      cold: { count: 5, cost: Math.round(cost * 11) / 100, chats: [{ ...DEMO_CHATS[1], resumes: 3, cost: Math.round(cost * 7) / 100 }] },
    },
    work: {
      toolCalls: 3184, commands: 1410, edits: 699, files: 143, linesAdded: 9412, linesRemoved: 2210, subagents: 21, compactions: 3, webSearches: 6, webFetches: 9,
    },
    workBefore: back >= 3 ? null : {
      toolCalls: 2410, commands: 1102, edits: 512, files: 98, linesAdded: 6120, linesRemoved: 1630, subagents: 12, compactions: 2, webSearches: 4, webFetches: 3,
    },
    // (Your plan: each account's week these days, its full 5-hour windows, its run-outs and how long they held chats)
    planUse: [
      { account: CLAUDE_ID, name: "personal", plan: "Max", readings: true, since: now - 60 * 86400000, covered: true,
        weeks: { seven_day: 79, seven_day_opus: 100 }, fiveFull: 3, fiveUsed: 12, ranOut: 2, stopped: 5, heldMs: 4 * HOUR + 10 * MIN },
    ],
    // (the windows now: week.py sends them on today's Day only)
    plan: [],
    prompts: {
      answered: 148, refused: 2, waitMs: 3.3 * HOUR, byTool: [["Bash", 81], ["Edit", 39], ["Read", 24], ["WebFetch", 4]],
      rules: [
        { kind: "dir", value: "/home/alice/projects/shared-ui", project: "/home/alice/projects/webapp", count: 24, waitMs: 2.1 * HOUR,
          example: "~/projects/shared-ui/src/button.tsx", id: "a1b2c3d4e5f6", state: "new", title: "Let chats in webapp use ~/projects/shared-ui (read; edit too when they accept edits)",
          change: "adds ~/projects/shared-ui to permissions.additionalDirectories in ~/projects/webapp/.claude/settings.local.json" },
        { kind: "allow", value: "Bash(git status *)", project: "/home/alice/projects/date-parser", count: 11, waitMs: 14 * MIN,
          example: "git status --short", id: "0f1e2d3c4b5a", state: "added", title: "Allow “git status” in date-parser",
          change: "adds Bash(git status *) to permissions.allow in ~/projects/date-parser/.claude/settings.local.json" },
      ],
    },
    // (the chats the tips act on, as the demo's chat list has them: Fix the date parser here, at work; on
    // build-server Evaluate on the holdout set, a usage limit stopped; with the harness's ?stopped=1 Port the
    // importer keeps going)
    tips: [
      { key: "long_context", pct: 41, before: back >= 3 ? null : 52, title: "Start fresh when you switch tasks",
        detail: "1,812 requests carried over 150k tokens of context", command: "/clear",
        chats: [tipChat("demo-1", "Fix the date parser", "/home/alice/projects/webapp", 1311),
                tipChat("demo-5", "Evaluate on the holdout set", "/home/alice/experiments/ranking", 204, "build-server")], more: 3 },
      { key: "max_effort", pct: 22, before: back >= 3 ? null : 39, title: "Save max effort for hard tasks", detail: "", command: "/effort xhigh" },
      { key: "long_running", pct: 18, before: back >= 3 ? null : 11, title: "Stop chats you no longer need", detail: "2 ran for 8 hours or more", command: "",
        chats: [tipChat("demo-5", "Evaluate on the holdout set", "/home/alice/experiments/ranking", 11, "build-server"),
                tipChat("demo-1", "Fix the date parser", "/home/alice/projects/webapp", 9)], more: 0 },
      { key: "cold", pct: 11, before: back >= 3 ? null : 6, title: "Come back within the hour, or start fresh",
        detail: "you came back to chats after their cache had expired 5 times", command: "",
        chats: [tipChat("demo-r2", "Rename the config module", "/home/alice/projects/api-server", 3)], more: 1 },
      { key: "waits", pct: null, before: null, title: "Let Claude go on without asking", detail: "it waited 3h 18m for your answers, 9 times · auto mode, or allow what you always allow", command: "/permissions" },
      { key: "limits", pct: null, before: null, title: "Let chats go on after a usage limit", detail: "your plan ran out 2 times (5 chats stopped)", command: "",
        chats: [tipChat("demo-5", "Evaluate on the holdout set", "/home/alice/experiments/ranking", 2, "build-server"),
                tipChat("demo-1", "Fix the date parser", "/home/alice/projects/webapp", 1),
                tipChat("demo-stopped-2", "Port the importer", "/home/alice/projects/webapp", 1)], more: 2 },
    ],
    prices: { asOf: "2026-11-18", guessed: ["Fable 5.3"], guessedCost: cost * 0.05 },
    sources: [{ host: "", ok: true, error: "" }, { host: "build-server", ok: true, error: "" }],
  };
}

// The other agents' chats of the week, as week.py counts them (--agents): their time and your prompts, never an amount,
// tokens or commits, which only Claude's tell
const OTHER_CHATS: (WeekChat & { project: string })[] = ([
  ["demo-4", "Train the ranking model", "acp:codex-acp", "/experiments/ranking", "build-server", 7.1, 9],
  ["demo-7", "Speed up the search index", "acp:goose", "/projects/search", "", 3.6, 8],
  ["demo-2", "Fix the login page", "acp:github-copilot-cli", "/projects/webapp", "", 2.7, 9],
  ["demo-3", "Release notes for 2.0", "acp:gemini", "/projects/api-server", "", 1.9, 6],
  ["demo-gc1", "Label the login form's fields", "acp:github-copilot-cli", "/projects/webapp", "", 1.4, 3],
  ["demo-r4", "Split the config loader", "acp:codex-acp", "/projects/api-server", "", 1.3, 3],
  ["demo-8", "Rename the settings keys", "acp:server-0123456789abcdef", "/projects/webapp", "", 1, 2],
] as [string, string, Other, string, string, number, number][]).map(([chatId, name, agent, folder, host, hours, prompts]) => ({
  name, chatId, agent, host, profileDir: agent, folder: "~" + folder, cwd: HOME + folder, project: folder.split("/").pop()!, workedMs: hours * HOUR, cost: null, prompts }));
const sumOf = (xs: readonly number[]): number => xs.reduce((n, x) => n + x, 0);

// A recap with the turns of these other agents beside Claude's (alone: only theirs, nothing only Claude tells)
function withOthers(r: WeekRecap, agents: readonly string[], alone: boolean): WeekRecap {
  const chats = OTHER_CHATS.filter((c) => agents.includes(c.agent!));
  const part = sumOf(chats.map((c) => c.workedMs)) / sumOf(OTHER_CHATS.map((c) => c.workedMs));
  // (theirs run beside every second stretch of Claude's; a row of a whole week has no stretches)
  const days: WeekDay[] = r.days.map((d, i) => {
    const beside = d.work.filter((_, k) => k % 2 === 1);
    const workedMs = part * (d.to ? d.workedMs * 0.55 : sumOf(beside.map(([a, b]) => b - a)));
    const prompts = Math.round((workedMs / HOUR) * 2);
    const theirs = !workedMs ? [] : [0, 1, 2].slice(0, chats.length).map((k) => ({ ...chats[(i + k) % chats.length], workedMs: workedMs * [0.5, 0.3, 0.2][k], prompts: Math.ceil(prompts / (k + 2)) }));
    const both = { ...d, workedMs: d.workedMs + workedMs, prompts: d.prompts + prompts, work: d.work.map(([a, b, n], k) => [a, b, k % 2 ? n + 1 : n] as [number, number, number]),
      chats: [...theirs, ...d.chats].sort((a, b) => b.workedMs - a.workedMs), ...(workedMs ? { others: true } : {}) };
    return !alone ? both : { ...both, workedMs, busyMs: workedMs, prompts, work: beside.map(([a, b]) => [a, b, 1] as [number, number, number]), wait: [], waitMs: 0, limits: [],
      you: workedMs ? d.you : [], youMs: workedMs ? d.youMs : 0, cost: null, tokenTotal: null, weekShare: [], chats: theirs };
  });
  const sum = (key: "youMs" | "workedMs" | "prompts") => sumOf(days.map((d) => d[key] ?? 0));
  const more = { workedMs: sum("workedMs"), prompts: sum("prompts") };
  const before = <B extends { workedMs: number | null; prompts: number | null }>(b: B): B =>
    ({ ...b, workedMs: (b.workedMs ?? 0) * (1 + 0.55 * part), prompts: Math.round((b.prompts ?? 0) * (1 + 0.2 * part)) });
  const projects: WeekProject[] = alone ? [] : r.projects.map((p) => ({ ...p }));
  const scale = r.sum.workedMs ? (more.workedMs - (alone ? 0 : r.sum.workedMs)) / part / sumOf(OTHER_CHATS.map((c) => c.workedMs)) : 0;
  for (const c of chats) {
    let p = projects.find((x) => x.name === c.project && x.host === c.host);
    if (!p) projects.push(p = { name: c.project, path: c.folder, folder: c.cwd!, host: c.host, workedMs: 0, cost: null, prompts: 0, chats: [], chatCount: 0, commitCount: 0, files: 0, linesAdded: 0, linesRemoved: 0, accounts: [], weekShare: [] });
    Object.assign(p, { others: true, workedMs: p.workedMs + c.workedMs * scale, prompts: p.prompts + Math.round(c.prompts * scale), chatCount: (p.chatCount ?? 0) + 1,
      chats: [...p.chats, { ...c, workedMs: c.workedMs * scale }], accounts: [...new Set([...(p.accounts ?? []), c.agent!])] });
  }
  projects.sort((a, b) => b.workedMs - a.workedMs);
  const parts: Record<string, [number, number, "w" | "y"][]> = {
    "demo-4": [[9.2, 12.1, "w"], [13.4, 16.8, "w"]], "demo-7": [[10.1, 11.4, "w"], [11.4, 11.6, "y"], [11.6, 12.2, "w"]], "demo-2": [[14.1, 14.9, "w"], [14.9, 15.2, "y"], [15.2, 15.7, "w"]], "demo-3": [[16.1, 17, "w"]] };
  const start = r.days[r.days.length - 1]?.start ?? 0;
  const lanes: WeekLane[] | undefined = r.lanes && [...(alone ? [] : r.lanes), ...chats.filter((c) => parts[c.chatId]).map((c): WeekLane => {
    const own = parts[c.chatId], ms = (k: string) => sumOf(own.filter((x) => x[2] === k).map(([a, b]) => (b - a) * HOUR));
    return { key: `${c.host}|${c.agent}|${c.chatId}`, id: c.chatId, host: c.host, name: c.name, profileDir: c.profileDir, agent: c.agent, project: c.project,
      parts: own.map(([a, b, k]) => [start + a * HOUR, start + b * HOUR, k]), workedMs: ms("w"), waitedMs: ms("y"), claudeMs: ms("w"), cost: null };
  })];
  const all: WeekRecap = {
    ...r, days, projects, ...(lanes ? { lanes } : {}),
    sum: { ...r.sum, ...more, turns: more.prompts, chats: (alone ? 0 : r.sum.chats) + chats.length },
    previous: r.previous && before(r.previous),
    trend: r.trend.map((w, i) => w && (i === r.trend.length - 1 ? { ...w, ...more } : before(w))),
  };
  if (!alone) return all;
  return { ...all, previous: null, trend: [], models: [], usageMix: [], tips: [], tooLittle: true, plan: [], planUse: [], work: { ...r.work, toolCalls: 0 }, workBefore: null,
    sum: { ...all.sum, youMs: sum("youMs"), busyMs: more.workedMs, waitMs: 0, cost: null, tokenTotal: null, limits: 0, limitStops: 0 } };
}

// The Recap tab's recap of made-up days: every agent's, or those of the filter's (accounts: Claude's account's id, the
// other agents'; none: all)
export function demoWeek(now: number, back = 0, accounts: readonly string[] = [], span: WeekSpan = "week"): WeekRecap {
  const claude = demoClaudeWeek(now, back, span);
  const agents = accounts.length ? accounts.filter((id) => id in NAMES) : Object.keys(NAMES);
  const alone = accounts.length > 0 && agents.length === accounts.length;
  const r = agents.length ? withOthers(claude, agents, alone) : claude;
  const others = Object.entries(NAMES).map(([id, name]) => ({ id, name, plan: null, agent: true, hosts: [...new Set(OTHER_CHATS.filter((c) => c.agent === id).map((c) => c.host))] }));
  // (each agent's part, whichever are picked)
  const share = agents.length === Object.keys(NAMES).length && !alone ? r : withOthers(claude, Object.keys(NAMES), false);
  const theirs = sumOf(OTHER_CHATS.map((c) => c.workedMs)), extra = share.sum.workedMs - claude.sum.workedMs, asked = share.sum.prompts - claude.sum.prompts;
  const parts = [{ id: "claude", name: "Claude", workedMs: claude.sum.workedMs, prompts: claude.sum.prompts },
    ...Object.entries(NAMES).map(([id, name]) => {
      const part = sumOf(OTHER_CHATS.filter((c) => c.agent === id).map((c) => c.workedMs)) / theirs;
      return { id, name, workedMs: extra * part, prompts: Math.round(asked * part) };
    })].filter((a) => a.workedMs || a.prompts).sort((a, b) => b.workedMs - a.workedMs);
  return { ...r, agents: parts, accounts: [...r.accounts, ...others], othersIn: agents.length > 0, claudeIn: !alone, othersFrom: claude.from };
}

// A rule of GitHub Copilot's own list for ~/projects/webapp
function demoCopilot(id: string, kind: WeekGrant["kind"], value: string, title: string, what: string): WeekGrant {
  const where = "~/.copilot/permissions-config.json";
  return { id, kind, value, folder: "/home/alice/projects/webapp", title, place: "chats in ~/projects/webapp", where, shared: false, added: false,
    change: `takes ${what} out of GitHub Copilot's rules for ~/projects/webapp in ${where}`, agent: "acp:github-copilot-cli", agentName: "GitHub Copilot" };
}

// The Permissions tab of made-up settings: the week's prompts, and a rule in
// the user settings, two in folders' local settings, one shared through git;
// three of GitHub Copilot's own list, and a yes to start Gemini CLI with npx
export function demoPerms(now: number): PermsData {
  const week = demoClaudeWeek(now);
  return {
    ok: true, generatedAt: now, from: week.from, to: week.to, prompts: week.prompts,
    granted: [
      { id: "1a2b3c4d5e6f", kind: "allow", value: "Bash(npm test *)", title: "Run “npm test *”", place: "every chat of personal",
        where: "~/.claude/settings.json", shared: false, added: false, account: ["personal"],
        change: "takes Bash(npm test *) out of permissions.allow in ~/.claude/settings.json" },
      { id: "0f1e2d3c4b5a", kind: "allow", value: "Bash(git status *)", title: "Run “git status *”", place: "chats started in date-parser",
        where: "~/projects/date-parser/.claude/settings.local.json", shared: false, added: true,
        change: "takes Bash(git status *) out of permissions.allow in ~/projects/date-parser/.claude/settings.local.json" },
      { id: "6f5e4d3c2b1a", kind: "mode", value: "acceptEdits", title: "Accept file edits without asking", place: "chats started in webapp",
        where: "~/projects/webapp/.claude/settings.local.json", shared: false, added: false,
        change: "takes permissions.defaultMode (acceptEdits) out of ~/projects/webapp/.claude/settings.local.json" },
      { id: "a9b8c7d6e5f4", kind: "allow", value: "WebSearch", title: "WebSearch", place: "chats started in webapp (shared through git)",
        where: "~/projects/webapp/.claude/settings.json", shared: true, added: false,
        change: "takes WebSearch out of permissions.allow in ~/projects/webapp/.claude/settings.json" },
      { id: "7a6b5c4d3e2f", kind: "trust", value: "/home/alice/projects/webapp", folder: "/home/alice/projects/webapp",
        title: "Trusted folder: ~/projects/webapp", place: "for personal", where: "~/.claude.json", shared: false,
        added: false, change: "marks ~/projects/webapp untrusted in ~/.claude.json: Claude asks again before it works there", account: ["personal"] },
      demoCopilot("c0b1a2d3e4f5", "commands", "git status", "Run “git status”", "“git status”"),
      demoCopilot("c1b2a3d4e5f6", "commands", "npm test:*", "Run “npm test” with anything after it", "“npm test:*”"),
      demoCopilot("c2b3a4d5e6f7", "write", "", "Change and create files", "“Change and create files”"),
    ],
    yeses: [
      { id: "d0e1f2a3b4c5", kind: "start", value: "npx", title: "Run Gemini CLI with npx", place: "Talpy Den, on every machine (version 0.50.0)", where: "",
        shared: false, added: false, change: "makes Talpy Den ask you again before it starts Gemini CLI that way", agent: "acp:gemini", agentName: "Gemini CLI" },
    ],
    hosts: [
      { host: "build-server", ok: true, error: "", prompts: { answered: 0, refused: 0, waitMs: 0, byTool: [], rules: [] },
        granted: [{ id: "1b2c3d4e5f6a", kind: "flag", value: "skipDangerousModePermissionPrompt", folder: "",
          title: "Bypass permissions mode starts without its warning", place: "every chat of personal", where: "~/.claude/settings.json", account: ["personal"],
          shared: false, added: false, change: "sets skipDangerousModePermissionPrompt to false in ~/.claude/settings.json" }] },
    ],
  };
}


// The Projects tab: the demo's chats by project, every agent's
export function demoProjects(now: number): ProjectsData {
  const h = 3_600_000;
  const chat = (id: string, name: string, cwd: string, ago: number, agent?: Other) =>
    ({ key: agent ? `${agent}/${id}` : `.claude/${id}/project`, sessionId: id, name, cwd, cwdShort: cwd.replace(HOME, "~"), lastActive: now - ago, profile: agent ? NAMES[agent] : "personal",
       profileDir: agent ?? ".claude", account: agent ? NAMES[agent] : "personal", shared: false, starred: false });
  const local = personal(now, 0);
  const plans = (local.plans ?? []).map((p) => ({ ...p, account: "personal" }));
  const memories = (local.memories ?? []).map((m) => ({ ...m, account: "personal" }));
  const project = (name: string, ago: number, chats: ReturnType<typeof chat>[], recap: string | null = null, path = `${HOME}/projects/${name}`) => {
    const its = { plans: plans.filter((p) => p.cwd === path), memories: memories.filter((m) => m.folder === path) };
    return { name, path, short: path.replace(HOME, "~"), gone: false, lastAt: now - ago, accounts: [...new Set([...its.plans, ...its.memories, ...chats].map((x) => x.account))], chatCount: chats.length, chats,
             ...its, recap: recap ? { text: recap, at: now - ago } : null };
  };
  const [webapp, api, docs] = ["webapp", "api-server", "docs-site"].map((n) => `${HOME}/projects/${n}`);
  return {
    ok: true, generatedAt: now,
    projects: [
      project("webapp", 0.1 * h, [
        chat("demo-1", "Fix the date parser", webapp, 0.1 * h),
        chat("demo-2", "Fix the login page", webapp, 0.2 * h, "acp:github-copilot-cli"),
        chat("demo-8", "Rename the settings keys", webapp, 0.6 * h, "acp:server-0123456789abcdef"),
        chat("demo-gc1", "Label the login form's fields", webapp, 2 * h, "acp:github-copilot-cli"),
        chat("demo-r1", "Explain the build pipeline", `${webapp}/build`, 5 * h),
        chat("demo-6", "Nightly dependency check", webapp, 30 * h),
      ], "Fixed the date parser for ISO weeks; the tests pass. Next: decide whether the old parser can go."),
      project("search", 0.15 * h, [chat("demo-7", "Speed up the search index", `${HOME}/projects/search`, 0.15 * h, "acp:goose")]),
      project("api-server", 0.4 * h, [
        chat("demo-3", "Release notes for 2.0", api, 0.4 * h, "acp:gemini"),
        chat("demo-r4", "Split the config loader", api, 3 * h, "acp:codex-acp"),
        chat("demo-r2", "Rename the config module", `${api}/config`, 26 * h),
      ]),
      project("docs-site", 9 * h, [chat("demo-r5", "Check the broken links", docs, 9 * h, "acp:gemini"), chat("demo-gc2", "Check the links in the guide", docs, 28 * h, "acp:github-copilot-cli")]),
      project("notes", 50 * h, [chat("demo-9", "Sort the meeting notes", `${HOME}/notes`, 50 * h)], null, `${HOME}/notes`),
      project("", 72 * h, [], null, ""), // (the plans whose project isn't known)
    ],
  };
}

// The demo's SSH host's projects (build-server's, as read there): its
// ranking experiments, with its two open chats and an older one of Claude's,
// and the commands that open them there
export function demoHostProjects(now: number): HostProjects[] {
  const h = 3_600_000;
  const path = "/home/alice/experiments/ranking";
  const chat = (id: string, name: string, ago: number) =>
    ({ key: `.claude/${id}/project`, sessionId: id, name, cwd: path, cwdShort: "~/experiments/ranking", lastActive: now - ago, profile: "personal",
       profileDir: ".claude", account: "personal", shared: false, starred: false, openCommand: "echo 'Demo mode'" });
  const codex = { ...chat("demo-4", "Train the ranking model", 0.1 * h), key: "acp:codex-acp/demo-4", profile: "Codex", profileDir: "acp:codex-acp", account: "Codex" };
  return [{
    host: "build-server", ok: true, error: "", hidden: 0, hiddenPaths: [],
    projects: [{
      name: "ranking", path, short: "~/experiments/ranking", gone: false, lastAt: now - 0.1 * h, accounts: ["personal", "Codex"], chatCount: 3,
      chats: [codex, chat("demo-5", "Evaluate on the holdout set", 0.3 * h),
              chat("demo-h1", "Clean the click data", 28 * h)],
      plans: [], memories: [], recap: { text: "Cleaned the click data: 3% of the sessions were bots. Next: train on what's left.", at: now - 28 * h },
      newChatCommand: "echo 'Demo mode'",
    }],
  }];
}

// The plan of a Claude account for its limits over time: its 5-hour windows' size each week, the week's (none:
// not known yet), an Opus limit of its own or none; changed: the week its limits changed in, from the plan before,
// which had a fifth of them; share: a full 5-hour window's share of the week, as the readings tell it, or none;
// rough: its windows far apart; fills: how full each week got, ranOut: the weeks that ran out
export interface DemoPlan { id: string; name: string; plan: string; five: number[]; week: (number | null)[]; opus: boolean; changed: number; before: string; share: number | null; rough: boolean; fills: number[]; ranOut: number[] }

// Your plan's limits over time in the demo: six weeks of its Claude account. Its
// limits grew about 5× in its third week (Pro before), its share of the week
// told by the readings, its weeks running full now and then
export const DEMO_PLAN: DemoPlan = { id: CLAUDE_ID, name: "personal", plan: "Max 5×", five: [176, 181, 178, 183, 179, 158], week: [1250, 1240, 1262, 1255, 1248, 1236], opus: true, changed: 2, before: "Pro",
  share: 17.4, rough: false, fills: [96, 64, 100, 71, 100, 38], ranOut: [2, 4] };
export function demoLimits(now: number, account = "", plans: readonly DemoPlan[] = [DEMO_PLAN]): LimitHistory {
  const day = 86400000;
  const reset = now + 2 * day;
  // (the middle of the largest third, of three at least: week.py upper_size)
  const upper = (sizes: number[], rough = false) => {
    const s = [...sizes].sort((p, q) => q - p);
    const top = s.slice(0, Math.max(3, Math.ceil(s.length / 3)));
    const mid = top.length % 2 ? top[(top.length - 1) / 2] : (top[top.length / 2 - 1] + top[top.length / 2]) / 2;
    return { cost: Math.round(mid * 100) / 100, n: s.length, lo: top[top.length - 1], hi: top.length >= 3 ? top[1] : top[0], ...(rough ? { rough: true } : {}) };
  };
  const make = ({ id, name, plan, five, week, opus, changed, before, share, rough, fills, ranOut }: DemoPlan): LimitAccount => {
    const periods: (LimitPeriod & { era: number })[] = five.map((size, i) => {
      const from = reset - (five.length - i) * 7 * day;
      const old = i < changed;
      const cost = old ? size / 5 : size;
      const w = week[i] && old ? week[i]! / 5 : week[i];
      return {
        from, until: from + 7 * day, plan: old ? before : plan, era: old ? 0 : changed >= 0 ? 1 : 0,
        fiveHour: { cost, n: 4 + (i % 3), lo: cost * 0.92, hi: cost * 1.07 },
        weeks: w ? { seven_day: { cost: w, pct: i === five.length - 1 ? 46 : 88 }, ...(opus ? { seven_day_opus: { cost: w * 0.8, pct: 51 } } : {}) } : {},
        share: w ? { pct: (cost / w) * 100, how: "sizes", measured: null } : null,
        fill: { wallMs: (2.2 + (i % 2) * 0.4) * 3600000, workMs: (3.5 + (i % 3) * 0.3) * 3600000 },
        tokens: { fresh: cost * 52000, output: cost * 10500, cacheRead: cost * 2.6e6 },
        costs: { fresh: cost * 0.29, output: cost * 0.21, cacheRead: cost * 0.5 }, // (those tokens at Opus 5.5's prices)
      };
    });
    // (the windows: most read about the size, some lower (use not seen here); far apart, many lower)
    const spread = rough ? [0.45, 1.6, 0.7, 1, 0.5, 0.8] : [0.94, 1.05, 1, 0.71, 1.03, 0.58];
    const windows = periods.flatMap((p, i) => [0.5, 1.6, 2.7, 3.9, 5.2].slice(0, 3 + (i % 3)).map((d, k) => {
      const start = p.from + d * day;
      const full = Math.round((p.fiveHour?.cost ?? 0) * spread[(k + i) % spread.length] * 100) / 100;
      return { start, at: start + 2 * 3600000, pct: 60 + k * 9, full, plan: p.plan, era: p.era };
    })).filter((w) => w.at < now);
    const eraCount = changed >= 0 ? 2 : 1;
    const changeAt = changed >= 0 ? periods[changed].from + 9 * 3600000 : 0;
    const eras = Array.from({ length: eraCount }, (_, k) => {
      const mine = windows.filter((w) => w.era === k).map((w) => w.full);
      return { from: k ? changeAt : periods[0].from, until: k || eraCount === 1 ? now : changeAt, plan: k || changed < 0 ? plan : before,
        fiveHour: mine.length ? upper(mine, rough && k === eraCount - 1) : null };
    });
    const fiveNow = eras[eras.length - 1].fiveHour!;
    const last = periods[periods.length - 1];
    const prev = periods[periods.length - 2];
    const ownWeek = last.weeks.seven_day ? { cost: last.weeks.seven_day.cost, n: 3, how: "readings" as const } : null;
    const weekNow = share ? { cost: Math.round((fiveNow.cost * 100) / share), n: fiveNow.n, lo: Math.round((fiveNow.lo * 100) / share),
      hi: Math.round((fiveNow.hi * 100) / share), how: "share" as const, ...(rough ? { rough: true } : {}) } : ownWeek;
    const k = fiveNow.cost / last.fiveHour!.cost; // (the tokens and costs of the same estimate)
    const pct = Math.round((last.fiveHour!.cost / prev.fiveHour!.cost - 1) * 100);
    const weeks = fills.map((f, i) => {
      const from = reset - (fills.length - i) * 7 * day;
      return { from, until: from + 7 * day, pct: ranOut.includes(i) ? 100 : f, ranOutAt: ranOut.includes(i) ? from + (5.4 - (i % 2)) * day : null,
        fiveFull: Math.round(f / 25), fiveUsed: 11 + (i % 4), now: i === fills.length - 1 };
    });
    return {
      id, name, plan, periods, windows,
      events: changed >= 0 ? [{ at: changeAt, factors: { five_hour: 5.1, seven_day: 4.9 }, from: before, to: plan }] : [],
      changes: {
        fiveHour: rough ? { kind: "rough", against: prev.from } : { kind: Math.abs(pct) >= 10 ? "change" : "same", pct, against: prev.from },
        share: rough ? { kind: "rough", against: prev.from } : { kind: "same", pct: -2, against: prev.from },
        seven_day: week.filter(Boolean).length > 1 ? { kind: "same", pct: -3, against: prev.from } : { kind: "new", against: prev.from },
        ...(opus ? { seven_day_opus: { kind: "same", pct: 1, against: prev.from } } : {}),
      },
      now: {
        fiveHour: fiveNow,
        share: share ? { pct: share, how: "readings", n: 9 } : ownWeek ? { pct: Math.round((fiveNow.cost / ownWeek.cost) * 1000) / 10, how: "sizes", rough: true } : null,
        fill: last.fill,
        tokens: { fresh: last.tokens!.fresh * k, output: last.tokens!.output * k, cacheRead: last.tokens!.cacheRead * k },
        costs: { fresh: last.costs!.fresh * k, output: last.costs!.output * k, cacheRead: last.costs!.cacheRead * k },
        weeks: { seven_day: weekNow, ...(opus ? { seven_day_opus: { cost: (weekNow?.cost ?? 0) * 0.8, n: 3, how: "readings" as const } } : {}) },
      },
      equivalents: { model: "Opus 5.5", fiveHour: { output: (fiveNow.cost / 20) * 1e6, input: (fiveNow.cost / 4) * 1e6, cacheRead: (fiveNow.cost / 0.2) * 1e6 },
        week: weekNow ? { output: (weekNow.cost / 20) * 1e6, input: (weekNow.cost / 4) * 1e6, cacheRead: (weekNow.cost / 0.2) * 1e6 } : null },
      eras, weeks, since: periods[0].from + 3600000,
    };
  };
  return { ok: true, generatedAt: now, since: reset - 6 * 7 * day, accounts: plans.filter((p) => !account || p.id === account).map(make) };
}
