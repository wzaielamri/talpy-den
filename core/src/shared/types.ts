// What vendor/code/talpy_den.py prints (its collect(), plus the --remote
// additions), and the messages between the extension and its webview.

import type { AgentId, Capabilities } from "../agents";
import type { SettingAction } from "../app/schema";
import type { AgentOptions, OptionKind, StartsWith } from "./agentOptions";
import type { ChatAct } from "./chatMenu";
import type { AgentsRun, CleanupRun, OldChatsChoice, StoredRow, StoredUnused } from "./oldChats";
import type { DialogHostMessage, DialogPageMessage } from "./dialogs";

export type SessionState = "waiting" | "working" | "idle" | "done";

export interface Agent {
  id: string;
  parent: string | null;
  depth: number;
  type: string;
  description: string;
  background?: boolean;
  status: string; // running | done | stopped | failed
  activity: string;
  started: number | null; // when its current run began (a resumed agent: the message that resumed it)
  firstStarted?: number | null; // its first start, only when a resume began a later run
  updated: number | null;
  model?: string | null; // e.g. "Haiku 4.5", from its replies
  task?: string; // what it was asked to do (plain text, may have newlines)
  steps?: string[]; // its last tool calls, oldest first, e.g. "Bash: npm test"
  report?: string; // what it handed back (plain text); "" until it's done
  toolCalls?: number | null; // tool calls so far
  tokens?: number | null; // tokens processed so far, every request's
  // its calls with no result yet, oldest first (only while it runs): the exact
  // call ("Bash: npm test") and when it was made. Older backends leave it out.
  running?: { line: string; since: number | null }[];
  context?: number | null; // its context now (its newest reply's request, both ways), in tokens
}

// A workflow run's phase (talpy_den.py: workflow_phases): the script's own, in its order, then any other its agents name
export interface WorkflowPhase {
  title: string;
  detail: string; // what the script says of it ("" for none)
  state: string; // waiting (no agent started yet) | running | done | failed | stopped
  done: number;
  failed: number;
  running: number;
  total: number; // its agents started
}

// One of a workflow's agents: as a subagent of the chat's own (no task or report: its whole run has them), in a phase
export type WorkflowAgent = Agent & { phase: string };

// A chat's workflow run (Claude Code's Workflow tool: a script that starts subagents in phases; talpy_den.py:
// WorkflowCache.session_workflows), counted as Claude Code's own line under its prompt counts it
export interface WorkflowRun {
  id: string; // its run id (wf_…)
  name: string; // its script's meta.name (its run id when the script is gone)
  description: string;
  state: string; // running | done | failed | stopped
  startedAt: number | null;
  endedAt: number | null; // null while it runs
  updatedAt: number | null; // its newest step
  tokens: number | null; // each agent's newest request (both ways), summed; Claude's own count once it ended
  done: number; // its agents done, of total started (Claude's "2/3")
  failed: number;
  total: number;
  phase: string; // the phase it's on (the last it got to, once it ended)
  phases: WorkflowPhase[];
  agents: WorkflowAgent[]; // every running one, then the newest (agentsLeft: how many more there are)
  agentsLeft: number;
}

export interface Workflows {
  running: number;
  total: number;
  runs: WorkflowRun[]; // the running ones first, then those that ended, newest first
}

export interface SharedInfo {
  profiles: string[];
  openIn: string | null;
  stoppedCopies?: string[];
  forkOf?: string;
  movedHere?: boolean;
}

// What a chat is doing, from the end of its transcript
export interface Peek {
  activity: string; // its newest step in words, e.g. "Running the tests"; "" once its reply is finished
  prompt: string; // your last prompt
  reply: string; // its agent's last reply (up to 1500 characters, several lines)
  replyLine: string; // its first line
  at: number | null;
  // Claude's recap of the chat, while nothing was said after it (Claude Code
  // writes one when you come back to a chat after a while). Older backends leave it out.
  recap?: { text: string; at: number | null } | null;
  mode?: string | null; // its permission mode: default, plan, auto, acceptEdits, bypassPermissions, dontAsk
  ultracode?: boolean; // ultracode is on (/effort's ultracode; older backends leave it out)
  slug?: string | null; // its plan's name, <config>/plans/<slug>.md
  stopped?: Stop | null; // (as read; the row's own `stopped` says when the limit resets)
}

// A step of a chat, as the live hook noted it (the widget's live_hook.py)
export interface LiveStep {
  id: string | null; // the tool call's id
  tool: string;
  text: string; // e.g. "Edit: parser.py", "Bash: pytest"
  intent?: string; // the same in words ("Editing parser.py"): the view's doing (older hooks leave it out)
  at: number;
  end: number | null; // when it ended (null: it runs)
  ok: boolean | null;
  add?: number; // the lines an edit added and removed
  del?: number;
  agent?: string; // a subagent's step: its type
  error?: string;
}

// What a running chat does now, step by step (live mode: the live hook's
// ~/.cache/talpy-den/live/<session id>.json; a row carries it at each
// check, and the extension follows the files in between)
export interface LiveView {
  sessionId?: string; // (the files have them; a row's view doesn't)
  pid?: number | null;
  state: "working" | "waiting" | "idle" | "ended" | string;
  doing: string; // its step now ("" between turns)
  asks?: "permission" | "question" | "plan" | "input" | null;
  at: number; // its newest event
  turnAt?: number | null;
  steps: LiveStep[];
  agents: { id: string; type: string; at: number; doing: string }[];
  said?: string; // the first line of what Claude said last
  saidAt?: number | null;
  failed?: string; // the API error that ended the turn
  event?: string;
}

// What stopped a chat: a usage limit (window: the plan window it hit, e.g.
// "five_hour", when Claude named it), an expired login, the network (the
// request was blocked before it reached Anthropic's API: a VPN or network
// issue, not the login) or a Claude Code too old for the model (update)
export interface Stop {
  kind: "limit" | "login" | "network" | "update";
  window: string | null;
  text: string; // Claude's message, e.g. "You've hit your session limit · resets 7:10pm (UTC)"
  at: number | null;
  resetsAt?: number | null; // when that limit resets
  over?: boolean; // it has reset since: the chat can go on
  moved?: boolean; // (over) it was another account's, before you moved the chat here
}

// Another chat with a process that changed some of the same files as this one
export interface Overlap {
  key: string; // its row
  name: string;
  sessionId: string;
  chatId?: string; // the chat (sessionId, unless that's a session it was resumed in)
  profileDir: string;
  count: number;
  files: string[]; // relative to this chat's folder, at most 8
}

// A background task waiting for its account's usage limit to reset
// (talpy_den.py: queued_tasks); an SSH host's starts from here, over ssh
export interface QueuedTask {
  id: string;
  host: string; // "" for this computer
  profile: string;
  account: string;
  folder: string;
  folderShort: string;
  prompt: string;
  plan: string | null;
  planProfile: string | null;
  planTitle: string;
  startAt: number;
  createdAt: number;
  error: string; // why it didn't start (it waits for you then)
  due: boolean;
  // a chat's go-on that waits for the chat's background commands to finish
  // (jump.py go_on_waits): what the queue says, and the go-on's own time
  // (they're ended GO_ON_WAIT_MS after it)
  waits?: string;
  dueAt?: number;
  chat?: string | null; // goes on with this chat (one a usage limit stopped) instead
  name?: string; // that chat's name
  scheduled?: boolean; // it starts at a time you picked, not when a limit resets
  why?: string; // a chat's go-on: "retry" (its turn broke off) or "cap" (the usage cap stopped it), else ""
  model?: string | null; // a new chat's model and effort (claude --model, --effort)
  effort?: string | null;
  // a reply for when the chat's turn ends (pane.py --send --after-turn):
  // sent once Claude's turn is over (afterTurnWaits), the way `how` says
  afterTurn?: boolean;
  how?: string;
  session?: string | null;
  // a reply whose chat's background service refused it while the chat ran something in the
  // background: why (and how often in a row); it's tried again at startAt (jump.py start_queued)
  refused?: string;
  refusals?: number;
}

// A chat that keeps going until you switch it off: after every usage
// limit that stops it, it goes on by itself (talpy_den.py: look_after_kept)
export interface KeptChat {
  chat: string;
  profile: string;
  host?: string; // an SSH host's or a container's ("" or missing: this computer's); kept here, it goes on from here
  name: string;
  since: number;
  wentOnAt: number | null; // when it last went on by itself
  tries: number; // how often it went on again after a go-on that didn't take, or a turn that broke off
  note: string; // why it can't go on right now (open in a Claude Code panel, its login expired)
  error: string; // it gave up: why
}

// The colours a chat can have (chatColors.ts: their names and values), in their order: one you give it in its menu, else
// one it gets by itself. A chat may still have black or white, which older versions offered too (talpy_den.py's
// MARK_COLORS has them all)
export const CHAT_COLORS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"] as const;
export type ChatColor = (typeof CHAT_COLORS)[number] | "black" | "white";
// ...and as they show: black and white as one gray
export type ShownColor = (typeof CHAT_COLORS)[number] | "gray";

// A chat's colour and Notify me (talpy_den.py: marked_chats; jump.py --mark changes them): marks.json's entries as
// this computer's status lists them (a host's chat with its host), each under the id it goes on under now;
// notify false: Notify me is off, the chat never notifies (missing: on)
export interface ChatMark {
  chat: string;
  host?: string; // an SSH host's or a container's ("" or missing: this computer's); kept here, as its star
  color?: ChatColor;
  notify?: false;
  hold?: ChatHold; // you put it aside while it needed you (its menu's Mark as Done, Snooze)
}

// A chat that needed you, put aside by you (its menu's Mark as Done and Snooze; talpy_den.py change_mark's hold): it
// doesn't count as needing you (the badge, the tray, Focus, the status item, notifications) while it waits as it did
// then, until it changes (it goes on, it asks something else) or, snoozed, until its time comes (model.ts holdNow)
export interface ChatHold {
  kind: "done" | "snooze";
  at: number; // when you put it aside
  until: number | null; // a snooze's end (null: until it changes; a chat marked done always)
  said: string; // what it had said then, as holdSaid hashes it (its last prompt and reply): another is a change
  ask: string | null; // the prompt it asked then (its permission's tool use), if it asked one: another is a change
}

// The plan a chat made (talpy_den.py: plan_of)
export interface ChatPlan {
  slug: string;
  title: string;
  path: string; // on the machine the chat is on
  updatedAt: number;
  edited?: boolean; // changed since its chat last did anything: by you (talpy_den.py: plan_edited)
}

// One of an account's plans (talpy_den.py: account_plans)
export interface PlanItem extends ChatPlan {
  key: string;
  profileDir: string; // the profile whose plans/ it's in
  profile: string;
  shared: boolean; // linked into another profile's plans/ too
  chatId: string | null; // the chat that made it, where it's still there
  chatProfileDir: string | null;
  cwd: string; // that chat's folder
  cwdShort: string;
  openCommand?: string | null; // --remote: reopens that chat there
  starred?: boolean; // you starred it (older backends leave it out)
  // In its project's own plans folder (Claude's plansDirectory, or its
  // .claude/plans), not the account's: every account has it, so it isn't
  // shared; cwd is that project. Older backends leave it out.
  inProject?: boolean;
  projectFolder?: string; // the folder the chat that made it started in ("": not known)
}

// One of Claude's memories on an account (talpy_den.py: account_memories):
// a note it keeps in <config>/projects/<folder>/memory
export interface Memory {
  key: string;
  name: string;
  description: string;
  type: string; // user, feedback, project, reference ("" when it doesn't say)
  path: string; // on the machine the account is on
  folder: string; // the project folder it's for (its chats' folder, read back, when that's gone)
  folderShort: string;
  folderGone: boolean; // that folder isn't there any more (renamed, moved or deleted)
  profileDir: string;
  profile: string;
  updatedAt: number;
  file?: string; // instructions: which file it is on its machine's disk, the same for accounts that share one
  missing?: boolean; // instructions that aren't there yet: path is where a new file goes
  instead?: string; // ... and what the agent reads without them ("~/.claude/CLAUDE.md")
}

// Where an agent's own instructions are on a machine (talpy_den.py agent_files): agent, its id in the ACP registry, or
// claude-code with the account's folder (profileDir), of one that has no CLAUDE.md
export interface AgentFile {
  agent: string;
  profileDir?: string;
  name: string;
  path: string;
  updatedAt: number | null; // null: there's none yet
  file?: string;
  instead?: string;
}

// The files a chat changed (labels relative to its folder)
export interface ChangeSummary {
  count: number;
  files: string[];
}

export type TaskStatus = "pending" | "in_progress" | "completed";

// A chat's task list (Claude's TaskCreate/TaskUpdate)
export interface TaskProgress {
  done: number;
  total: number;
  current: string; // what it's on now, e.g. "Running the tests"
  items: { subject: string; status: TaskStatus | string }[];
}

export interface Session {
  key: string;
  profileDir: string;
  sessionId: string;
  chatId: string;
  cleared?: boolean; // a background chat on the conversation it went on in after a /clear: its sessionId is still its first
  starred?: boolean; // you starred it: once it isn't listed, it stays under Starred
  agent?: AgentId; // which coding agent; absent means "claude-code"
  agentName?: string; // its name, as the core has it (absent: agentNameOf's)
  agentIcon?: string | null; // its icon's data URL (drawn only as an <img>); null or absent: none, or Talpy's for Claude
  pid: number | null;
  name: string;
  cwd: string;
  cwdShort: string;
  profile: string;
  kind: string; // interactive | bg | job | chat
  entrypoint: string;
  state: SessionState;
  reason: string;
  waitingFor: string;
  detail: string;
  since: number | null;
  startedAt: number | null;
  context: number | null;
  contextLeft?: number | null; // % left before Claude compacts it (talpy_den.context_left), as Talpy Chat's header says it
  contextNear?: boolean;
  model: string | null;
  effort?: string | null; // reasoning effort, from the status line (low … max)
  costUsd: number | null;
  cost?: ChatCost | null; // another agent's chat, where it says one
  agents: { running: number; done: number; stopped: number; failed?: number; total: number; tree: Agent[] } | null;
  // its workflow runs: the running ones, and those that ended while finished background jobs stay listed. Their
  // agents aren't in agents: each run counts its own. Older backends leave it out.
  workflows?: Workflows | null;
  shared: SharedInfo | null;
  apart?: string[]; // accounts with a copy of this chat that doesn't follow it any more (Claude wrote its file anew): it can be joined
  alsoOn?: string[]; // the other accounts Claude has it open on now: both write its file
  movedAt?: number; // when you moved it to this account, till it's used on another again
  jobId: string | null;
  jobSessionId: string | null;
  tmux?: boolean; // runs in a tmux pane: a working one can be interrupted (Ctrl+C)
  // working on what it runs in the background alone, Claude's own turn over (talpy_den.turn_over):
  // a reply queued for when the turn ends goes now (afterTurnWaits); older backends leave it out
  turnOver?: boolean;
  bgStop?: boolean; // a live background session Talpy Chat's Stop can interrupt (Esc through Claude's background service)
  remoteControl?: string | null; // the claude.ai/code page of a live chat with Remote Control on (talpy_den.remote_control_link)
  remoteSwitch?: boolean; // a live background session Talpy Den can turn Remote Control on and off in
  remoteRisk?: string | null; // …its Claude Code's version, when Remote Control can lose messages there (talpy_den.remote_risk)
  hooked?: boolean; // a background chat whose prompts Talpy Den's permission hook answers (Talpy Chat's, or the one for every chat)
  peek?: Peek | null;
  changes?: ChangeSummary | null;
  tasks?: TaskProgress | null;
  stats?: ChatStats | null;
  plan?: ChatPlan | null; // the plan it made
  stopped?: Stop | null; // a usage limit (or an expired login) stopped it
  // another agent's chat (agents/acp/status.ts) whose last turn ended, nothing since: one that waited and goes idle so
  // ended its turn (told as its end, transitions.ts), never an ask of no turn answered
  turnEnd?: true;
  // other chats with a process that changed some of the same files
  overlaps?: Overlap[] | null;
  // --remote: shell commands, run on the machine the session is on
  openCommand?: string | null;
  stopCommand?: string | null;
  terminalCommand?: string | null; // --remote: a VS Code chat's, resumed in a terminal there instead
  // --remote: the process of the VS Code terminal it runs in (that terminal's
  // processId, on the machine the session is on), if it does
  vscodeTerminal?: number | null;
  terminalApp?: string | null; // the terminal it runs in otherwise, by name (Konsole, kitty…)
  attached?: { in: "terminal" | "tmux" | "vscode"; app: string } | null; // a background session shown in a terminal too (claude attach)
  movedFrom?: { id: string; at: number | null } | null; // Claude moved it to the background under a new id: the id it had, when
  // you put it aside while it waits as it did then (the core's, from its mark: Dashboard's holds), so it doesn't count as
  // needing you: shown done or snoozed (model.ts shownState); none otherwise
  held?: ChatHold | null;
  // How it takes a message from the chat tab (talpy_den.py: reply_route);
  // older backends leave these out
  reply?: ReplyRoute;
  review?: Review | null; // it changed files: its last edit, and tests since
  permission?: PermissionAsk | null; // what it asks while it waits for a permission
  live?: LiveView | null; // what it does now, step by step (live mode)
  workingOn?: string; // a working background chat: what it's on, in Claude's own words (older backends leave it out)
  // not a chat Claude runs: listed because Talpy Chat has it open (model.ts openRows, the dashboard page's; never the
  // backend's), "Not running", till its Talpy Chat closes or Claude runs it again
  notRunning?: boolean;
  closed?: boolean; // (such a row of another agent's chat its agent doesn't have open: OpenChat.closed)
}

// "tmux": typed into its pane; "vscode": its Claude Code panel's input;
// "background": claude --bg --resume (no process, or a background session);
// "terminal": a terminal that takes no text from outside
export type ReplyRoute = "tmux" | "vscode" | "background" | "terminal";

// What another agent says its chat cost so far, as it counts it (ACP's: an ISO 4217 code, or a unit of its own)
export interface ChatCost {
  amount: number;
  currency: string;
}

// A chat that changed files: when it last edited one, and the newest test run
// after that (talpy_den.py: TestsCache.review)
export interface Review {
  editedAt: number | null;
  tests: { command: string; ok: boolean; at: number | null } | null;
}

// What a chat waiting for a permission asks (talpy_den.py: note_permissions)
export interface PermissionAsk {
  tool: string;
  line: string; // e.g. "Bash: npm publish"
  // the exact call it asks about (talpy_den.ask_key: its tool and input), the same whether the hook relayed it or the
  // transcript has it, which two calls with one line never share; older backends leave it out
  key?: string;
  command: string; // a Bash command, or ""
  file: string; // the file it would change, or ""
  diff: string[]; // the change, as unified diff lines
  // what it asks with when there's no command or change to show (an MCP
  // tool's, a page's), and what a command asks for beside it (to run outside
  // the sandbox): "key: value" lines; older backends leave it out
  args?: string[];
  // A link an agent asks to open: its whole address, as its chat's page shows it under args' "Opens <host>"
  // (shared/pane.ts linkShown); its notification and a row show the host only. Claude's and others leave it out
  link?: string;
  always: string; // what Always Allow lets through, and where, or "" (nothing to remember): "Bash(git push:*) in this project (.claude/settings.local.json)"
  // the Always Allow button's words when it changes the chat's mode ("Allow All Edits": accept edits mode), else ""; older backends leave it out
  alwaysLabel?: string;
  // Claude's multiple-choice questions (its AskUserQuestion tool), answered
  // with "answer"; older backends leave it out
  questions?: Question[];
  // A chat leaving plan mode (ExitPlanMode): its plan, approved with "approve"
  // or "approve-edits", or planned on with "keep" (a note: what to change);
  // older backends leave it out
  plan?: PlanAsk | null;
  request: string | null; // the hook's request, which the extension can answer
  // the id of the tool use it asks about (pane.py --keys --expect checks it's
  // still the one asked), or null; older backends leave it out
  toolUse?: string | null;
  // how it can be answered from here ("": only in the chat; "acp": another coding agent's ask, answered through the
  // agents' host by its request, the ask's id, with one of its options)
  answer: "hook" | "keys" | "acp" | "";
  // An agent's ask (answer "acp"): its choices, by the agent's names for them; Claude's have none. whole: all of a name
  // that a button can't show whole
  options?: { id: string; label: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always"; whole?: string }[];
  frontAt?: number; // an agent's ask that came behind another of its chat's: since when its row shows it
}

// The prompt an answer is to (shared/pane.ts: shownAsk): its hook request,
// its tool use, its line and its key, as the notification, row or tab showed
// them. An answer goes only to that prompt, never to one that came after it.
export interface AskShown {
  request: string | null;
  toolUse: string | null;
  line: string;
  key?: string; // (PermissionAsk.key, when its backend gave one)
}

export interface PlanAsk {
  text: string; // Markdown
  cut: boolean; // longer than shown
  file: string; // its plan file
  title: string;
}

// One of Claude's questions (talpy_den.py: question_view): pick one of
// its options, or several for a multiSelect one, or answer in your own words
export interface Question {
  question: string;
  header: string; // a short label, e.g. "Database"
  multiSelect: boolean;
  options: { label: string; description: string }[];
  // An agent's form's (agents/acp/forms.ts FormQuestion); Claude's have none: description, its field's, shown under
  // the question (its title) where it says something else; other, words of your own (a field without choices);
  // preset, its default; required, it must be answered; minLength, the characters a required field of your own words
  // needs at least (its schema's; none: its answer may be empty, as the agent's form takes it). A field's pattern
  // isn't here: the agent checks its own, Talpy Den never runs an agent's regular expression
  description?: string;
  other?: boolean;
  preset?: string | null;
  required?: boolean;
  minLength?: number;
}

// Answers to Claude's questions: {question: [the labels chosen, or what you typed]}
export type Answers = Record<string, string[]>;
// A question's answer, its own only: never what Object.prototype has for a question asked as "constructor" or
// "hasOwnProperty" (answers made with answersFrom hold a "__proto__" one as their own too)
export function ownAnswer(answers: Answers | null | undefined, question: string): string[] | undefined {
  return answers && Object.hasOwn(answers, question) ? answers[question] : undefined;
}
// Answers from [question, values] pairs, each its own (an assignment of "__proto__" would set the prototype instead)
export function answersFrom(pairs: Iterable<readonly [string, string[]]>): Answers {
  return Object.fromEntries(pairs);
}

// A chat's numbers (talpy_den.py: stats_summary): your prompts, its tool
// calls by name, tokens (subagents included), how long Claude worked
export interface ChatStats {
  prompts: number;
  toolCalls: number;
  tools: [string, number][]; // most used first, at most 5
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  workedMs: number; // each turn from your prompt to its last step
  startedAt: number | null;
  lastAt: number | null;
}

// Where a plan window is heading at your pace
export interface Forecast {
  evenPct: number; // where an even pace through the window would be by now
  rate: number; // percent per hour
  atReset: number; // where it would be when the window resets
  fullAt: number | null; // when it would run out, if that's before it resets
  basis: "hour" | "window"; // the last hour's pace, or the window's so far
}

export interface LimitWindow {
  key: string;
  label: string;
  pct: number;
  resetsAt: number | null;
  reset: boolean;
  forecast?: Forecast | null;
  // Of an agent whose plan counts in something: how much of it is used, of how much ("AI credits")
  used?: number;
  total?: number;
  unit?: string;
}

export interface Limits {
  updatedAt: number;
  windows: LimitWindow[];
}

// How much of another agent's plan is used, for its card and its chats' headers: its fullest limit, the login it's of
export interface AgentUsage { window: LimitWindow; login: string; updatedAt: number }

export interface Project {
  path: string;
  short: string;
  newChatCommand?: string;
  trusted?: boolean; // Claude trusts the folder: a task can start there in the background
  lastUsed?: number; // when a chat there last had a message (older backends leave it out)
}

export interface RecentChat {
  key: string;
  sessionId: string;
  name: string;
  cwd: string;
  cwdShort: string;
  lastActive: number;
  profile: string;
  profileDir: string;
  shared: boolean;
  sharedOn?: string[]; // the accounts it's shared between, by name (older backends leave it out)
  apart?: string[]; // as a session's
  movedAt?: number; // as a session's
  openCommand?: string | null;
  recap?: { text: string; at: number | null } | null;
  stopped?: Stop | null;
  starred?: boolean; // you starred it
  model?: string | null; // the model of its last reply, by its id (older backends leave it out)
  changes?: ChangeSummary | null; // the files it changed (older backends leave it out)
  review?: Review | null;
}

// A chat "Find a Chat" found (talpy_den.py: find_chats)
export interface FoundChat {
  key: string;
  sessionId: string;
  name: string;
  cwd: string;
  cwdShort: string;
  lastActive: number;
  profile: string;
  profileDir: string;
  groupId: string;
  account: string; // e.g. "work · Team"
  shared: boolean;
  match: string; // the prompt of yours that has the words, around them ("" when the name or folder did); inReplies: Claude's reply
  openCommand?: string | null; // an SSH host's: reopens it there
  inReplies?: boolean; // found by the search of Claude's replies (talpy_den.py --find-replies), its match from one of them
  replyKey?: string; // inReplies: that reply's key in Talpy Chat (pane.py's), to go to it
}

// What the search found besides chats (talpy_den.py: find_more)
export interface FoundProject {
  folder: string;
  folderShort: string;
  lastActive: number;
  chats: number;
  profile: string;
  profileDir: string;
  groupId: string;
  account: string;
}

export interface FoundPlan {
  key: string;
  slug: string;
  title: string;
  path: string;
  profile: string;
  profileDir: string;
  groupId: string;
  account: string;
  updatedAt: number;
}

export type FoundMemory = Memory & { groupId: string; account: string };

export interface SharedPointer {
  key: string;
  sessionId: string;
  name: string;
  cwdShort: string;
  state: SessionState;
  reason: string;
  since: number | null;
  profile: string;
  profileDir: string;
  copy: boolean;
  stoppedHere: boolean;
  openCommand?: string | null;
}

// An account. (The backend's token totals and last days, its tokens and stats, are the Plasma widget's and
// GNOME's: the core's status runs ask for neither, --no-tokens; the Recap tab has the tokens.)
export interface Group {
  id: string;
  agent?: AgentId; // which coding agent this account is of; absent means "claude-code"
  earlierAgents?: AgentId[]; // a model server's whose address you changed: the agents its chats from before go by (ofAgent)
  agentName?: string; // its name, as the core has it (absent: agentNameOf's)
  agentIcon?: string | null; // its icon's data URL (drawn only as an <img>); null or absent: none, or Talpy's for Claude
  capabilities?: Readonly<Capabilities>; // what it can do, as the core has it (absent: capabilitiesOf's)
  noHistory?: true; // its agent said it can't give an earlier chat's messages: Continue With… has nothing of a closed one
  cantDelete?: string; // why none of its chats can be deleted from here (another agent's: Delete This Chat… greyed)
  name: string;
  plan: string | null;
  title: string;
  profiles: string[];
  profileKeys: string[];
  sessions: Session[];
  limits: Limits | null;
  chatProfile: string;
  shareProfile: string | null;
  projects: Project[];
  sharedHere: SharedPointer[];
  recent: RecentChat[]; // the first of them (the status lists a page more than show)
  recentCount?: number; // how many there are in all, for "Show N More". Older backends leave it out.
  starred?: RecentChat[]; // the chats you starred that aren't listed, newest first, however old. Older backends leave it out.
  plans?: PlanItem[]; // newest first. Older backends leave it out.
  starredPlans?: PlanItem[]; // the plans you starred, newest first, however old
  memories?: Memory[]; // newest first. Older backends leave it out.
  instructions?: Memory[]; // its CLAUDE.md, or another agent's own file (type "account"): your instructions for every chat with it. Older backends leave it out.
  homeChatCommand?: string;
  // VS Code's Claude runs on this account (the backend's view of it; an SSH
  // host's: what its VS Code server's settings say, else its ~/.claude)
  vscodeHere?: boolean;
  // plain `claude` runs on it (~/.claude, or the one it links to), and the
  // default account (VS Code's Claude's where VS Code is, else plain claude's;
  // listed first). Older backends leave them out.
  plainHere?: boolean;
  defaultHere?: boolean;
  // On an SSH host: the CLAUDE_CONFIG_DIR VS Code's Claude there needs to run
  // on this account (null: none, a plain ~/.claude). Older backends leave it out.
  configDir?: string | null;
  // Not logged in to an account (a new one, or logged out): loginCommand runs
  // Claude's own login on it (`claude auth login`). Older backends leave them out.
  loggedOut?: boolean;
  noLogin?: boolean; // (with loggedOut: its chats start all the same, on an API key, Bedrock or Vertex…)
  loginCommand?: string | null;
  // Set by the extension for an SSH host's accounts
  host?: string;
  // Set by shareUsage: its plan usage shows on another machine's copy of
  // the account (or no host's shows), or comes from that host
  limitsHidden?: boolean;
  limitsFrom?: string;
  limitsLogin?: string; // another agent's: the login its limits are of (GitHub's, for Copilot: gh's there)
  usageFetchAt?: number | null; // when a fetch of its plan usage started (talpy_den.py usage_fetches)
  // With limitsHidden: the account's numbers all the same (the newest of its
  // machines'), for what weighs them (moveTargets, limitReset)
  accountLimits?: Limits | null;
  // One of its plan windows is at the usage cap (talpyDen.usageCap): until
  // it resets, queued tasks wait. Older backends leave it out. held: the cap
  // of the copy that looks after the chats that keep going holds that window
  // (talpy_den.py note_held_caps), whatever this window's own cap
  cap?: { pct: number; label: string; key: string; resetsAt: number; held?: boolean } | null;
  // An account you hid (accounts.py --hide) that shows all the same: chats of it are in the list
  hidden?: boolean;
  // Another coding agent's on an SSH host or in a container that isn't answering: a line under its head that says so
  note?: string;
}

export interface Status {
  ok: true;
  generatedAt: number;
  overall: string;
  counts: Counts;
  groups: Group[];
  // The accounts you hid (Claude Accounts → Hide), left out of groups (and of
  // what shows), without their lists, for Make Default. Older backends leave it out.
  hiddenGroups?: Group[];
  dismissed: number; // chats hidden (Hide This Chat)
  hiddenPlans?: number; // plans, memories and projects hidden (Hide This Plan…), left out of their lists
  hiddenMemories?: number;
  hiddenProjects?: number;
  changed?: Record<string, string[]>; // row key -> the files it changed (--changed-files: the dashboard takes it off, for its agents' overlaps)
  canShare: boolean;
  errors: string[];
  host?: string;
  home?: string; // an SSH host's or a container's: your home folder there (older backends leave it out)
  claude?: string;
  // Whether the claude command is on this machine (missing when unsure); hooks: whether a hook
  // given to one chat runs (false where managed settings let only their own run); bundled: the one found is the claude
  // that comes with VS Code's Claude Code extension (there was no claude command; older backends leave it out)
  cli?: { installed: boolean; hooks?: boolean; bundled?: boolean };
  // VS Code on this machine, the account a new chat in its Claude would be on (its label), and whether its Claude Code
  // extension is installed (claudeCode: anthropic.claude-code among its extensions); an SSH host's says nothing of it
  // (installed and claudeCode null). Older backends leave it out, and claudeCode too.
  vscode?: { installed: boolean | null; on: string | null; claudeCode?: boolean | null };
  homeId?: string; // which home folder it is: a container that shares this computer's answers the same
  queue?: QueuedTask[]; // this computer's status only: tasks waiting for a usage limit
  keep?: KeptChat[]; // this computer's status only: the chats that keep going
  marks?: ChatMark[]; // this computer's status only (an SSH host's chats are kept here too, as keep): colours, Notify me
  // this computer's status only: another coding agent's chats you starred (an SSH host's too, by its host) and hid (when),
  // by its profile and id ("acp:<agent>|<chat id>", shared/model.ts markIdOf); the core lists those chats (agents/acp/status.ts
  // agentMarksOn). Older backends leave them out
  agentFiles?: AgentFile[]; // the other agents' instructions on this machine (core: agents/instructions.ts puts them in their groups)
  agentStars?: { chat: string; host: string }[];
  agentHidden?: Record<string, number>;
  moved?: Record<string, string>; // chat id -> the id it goes on under: chats Claude moved to the background under a new id
  // this computer's status only: chats marked reviewed ("[host|]chat id" ->
  // when; 0: marked not reviewed), and since when chats are to review at all
  reviewed?: Record<string, number>;
  reviewedSince?: number;
  liveHook?: boolean; // live mode is on: rows' "live" follow each step
  // accounts.py --default can point something at one of its accounts there (VS Code's Claude, or plain claude where
  // ~/.claude is a link): the tray's Default Account radios. Older backends leave it out
  canDefault?: boolean;
  // Not this computer's check's: its other agents' chats alone, listed before that check answers (or while it fails)
  agentsOnly?: boolean;
  leftOut?: string; // an SSH host's or a container's: what of its answer was left out, in words with its name (answers.py)
}

export interface Counts {
  waiting: number;
  working: number;
  idle: number;
  done: number;
  limit: number; // a usage limit stopped them (idle or done): they wait for it, not for you
}

// The state the whole window shows (the status bar item's Talpy, the tray's icon: model.ts overallState); a value too,
// so a test can go through them all (the app's tray icons, one for each)
export const OVERALLS = ["waiting", "working", "idle", "none"] as const;
export type Overall = typeof OVERALLS[number];

// One SSH host as the extension sees it
export interface HostState {
  name: string;
  loading: boolean;
  ok: boolean;
  error: string;
  result: Status | null; // the last good answer, kept (dimmed) after an error
  updatedAt: number;
  current: boolean; // the host this VS Code window is connected to
  // It wants a password (or a passphrase, a code, its host key confirmed):
  // Log In… opens a terminal where ssh asks for it (remote.py --login-here)
  login?: boolean;
  loggedIn?: boolean; // the checks go through a connection you logged in with: Disconnect closes it
  unreachable?: boolean; // its last check got no connection to it (or no answer in time): nothing gets there now
  // A container's: stopped (Start; it isn't checked until Start or Refresh),
  // gone, and its engine and image or dev container folder (· on its host)
  stopped?: boolean;
  gone?: boolean;
  detail?: string;
  cached?: boolean; // result is its last answer before this start (remote.py --last), until its first check answers
}

// A Docker, Podman or nerdctl container as remote.py lists it (--hosts, --containers)
export interface ContainerInfo {
  id: string; // docker:NAME, podman:NAME, nerdctl:NAME; ENGINE:NAME@HOST on an SSH host
  engine: string;
  name: string;
  image: string;
  state: string;
  running: boolean;
  activeAt: number | null; // started, stopped or made last
  folder: string; // its dev container's project folder (VS Code's Dev Containers)
  folderShort: string;
  devcontainer: boolean;
  configFile?: string; // its dev container's config file (devcontainer.json)
  sharesHome: boolean; // your home folder is mounted in it (Toolbox, Distrobox…)
  viaDocker?: boolean; // the docker command reaches it (Docker's, or Podman's for a docker that is Podman)
  cid?: string; // the engine's id of it
  host?: string;
}

// An engine that couldn't list its containers, and why ("Docker isn't running.")
export interface ContainerNote {
  engine?: string;
  message: string;
}

// How lively Talpy is (talpyDen.talpyLevel): playful, his tricks, props, jokes, cookies and games; quiet, only what the
// chats do, with calm moves (Playful Talpy off, before there were levels); still, no move and no frame at all, his
// look alone following the chats (the pets cost nothing while nothing changes)
export type TalpyLevel = "playful" | "quiet" | "still";
export const TALPY_LEVELS: readonly TalpyLevel[] = ["playful", "quiet", "still"];

// How times read (talpyDen.clock): on the 24-hour clock ("14:05") or the 12-hour one ("2:05 PM")
export type Clock = "24h" | "12h";

export interface ViewSettings {
  showPet: boolean;
  clock?: Clock; // (none: 24h)
  talpyLevel?: TalpyLevel; // (none: playful)
  chatPets: number;
  recentChats: number;
  reopenIn: ReopenIn; // where a chat that isn't running opens as itself: Click opens' value (settings.ts reopenIn)
  recapCurrency?: string; // the Recap tab's amounts: "USD", "EUR", …
  recapRules?: boolean; // the Permissions tab suggests rules for the permission prompts you answered
  clickOpensPane?: boolean; // a click on a chat opens its tab (else the chat itself): Click opens is Talpy Chat
  clickOpens?: ReopenIn; // talpyDen.clickOpens, what a click on a chat opens (none: older cores', as clickOpensPane says)
  zoom?: number; // talpyDen.zoom (none: 1): VS Code's views' text; the app's windows' zoom is the app's (windows.ts setAppZoom)
  showContainers?: boolean; // containers are in the hosts picker (talpyDen.showContainers)
  // VS Code's window with Talpy Chat's view in the side bar (1.106 or later): where a chat opens by default
  // (talpyDen.chatPlace): a chat's menu has Open In ▸ Side Bar and Editor Tab, that one marked Default; else not there
  chatPlace?: "sideBar" | "tab";
  // The app's Open chats in (talpyDen.chatOpensIn): where Talpy Chat opens a chat you click; the app's alone, else not there
  chatOpensIn?: ChatsOpenIn;
}

// The app's Open chats in: "full", the chat area, in place of the chat of the tile you were in last (its default, as VS
// Code opens a file in the editor group you were in); "area", the chat area, beside the chats there (side by side);
// "window", a window of its own
export type ChatsOpenIn = "full" | "area" | "window";
export const CHATS_OPEN_IN: readonly ChatsOpenIn[] = ["full", "area", "window"];

// Where chats open (Click opens: talpyDen.clickOpens): Talpy Chat (in the background, in its tab), a terminal, a Claude Code panel
export type ReopenIn = "talpyChat" | "terminal" | "claudeCode";

// Plan usage on SSH hosts' accounts (shareUsage): once per account, on every host, or on none
export type SshUsage = "once" | "none";

// The Claude Code extension in this window: whether it's there, and the
// account (profile key) it runs on for this computer's chats
export interface ClaudeCodeInfo {
  available: boolean;
  profileKey: string | null;
}

// What happened while you were away (away.ts), as a card at the top of the view
export interface DigestCard {
  title: string; // "While you were away (1h 12m)"
  lines: string[]; // "Needs you: Deploy (waiting 22m)", "Finished: a, b", …
  at: number;
  first: ChatRef | null; // the chat waiting longest, to open
}

// Everything the webview draws
export interface ViewState {
  status: Status | null;
  errorText: string; // why this computer's status is missing or partial
  hosts: HostState[];
  settings: ViewSettings;
  demo: boolean;
  platformNote: string; // e.g. local sessions need Linux
  onWindows?: true; // VS Code on Windows: nothing is checked, and no chat can be started yet (New Chat… isn't offered)
  claudeCode: ClaudeCodeInfo;
  actionError: string;
  actionInfo: string;
  digest?: DigestCard | null;
  now: number;
  live?: Record<string, LiveView>; // this computer's running chats by session id (live mode), newest
  finished?: string[]; // the chats that finished a turn you haven't opened yet (petKeyOf), newest first
  open?: OpenChat[]; // the chats Talpy Chat has open in this window (its windows, tabs, side bar, tiles): each is listed
  // Hide This Computer, while an SSH host or a container shows (Dashboard.thisComputerHidden): the dashboard's pages get
  // only the chats of this computer that run (model.ts dashboardState); none: it shows
  thisComputerHidden?: boolean;
}

// A chat Talpy Chat has open (ChatPanes): the dashboard lists it, a row of its own when Claude doesn't run it
// (model.ts openRows). key: that row's, when no Recent or Starred line has it ("<profile>/<chat id>/open")
export interface OpenChat {
  host: string; // "" for this computer
  chatId: string;
  key: string;
  name: string;
  cwd: string;
  cwdShort: string;
  profileDir: string;
  openCommand?: string | null; // an SSH host's: what reopens it there (the one its Talpy Chat opened with, while its id is that one's)
  closed?: boolean; // another agent's chat its agent doesn't have open (its page has Reopen): only the agent has its messages
}

export type PetEventKind = "waiting" | "done" | "failed" | "stopped" | "limit" | "reset" | "oops";

// The Recap tab: your last 7 days with your agents (the widget's week.py, read
// from Claude's transcripts and the log of the other agents' turns when the tab
// asks, never in the status checks). What only Claude tells (an amount, tokens)
// is null where only other agents worked; others: some of them did
export interface WeekDay {
  to?: string; // (Overall's rows: 7 days, from day to this one)
  day: string; // "2026-10-24"
  start: number; // its local midnight
  end: number; // the next one
  you: [number, number][]; // when you were at it
  work: [number, number, number][]; // when agents worked: [from, to, chats at once]
  wait: [number, number][]; // when it waited for your answer (and no chat worked)
  limits: number[]; // when a usage limit stopped a chat
  youMs: number;
  workedMs: number;
  busyMs: number;
  waitMs: number;
  prompts: number;
  cost: number | null;
  tokenTotal: number | null; // all tokens: input, output, cache reads and writes
  others?: boolean;
  chats: WeekChat[]; // the day's chats, what was worked on most first
  weekShare?: WeekShare[]; // how much of each account's week it used, as the readings of its plan rose then
}

// A share of an account's week (Your plan): its points ("28": 28% of the week)
export interface WeekShare {
  account: string;
  pct: number;
}

export interface WeekNumbers {
  youMs: number;
  workedMs: number; // Claude's own count of its turns, and the other agents' turns less their waits, all chats added up
  busyMs: number; // that on the clock: chats at once count once
  waitMs: number; // agents waiting for your answers
  prompts: number;
  cost: number; // $ at API prices
  tokenTotal: number; // all tokens: input, output, cache reads and writes
}

// A period before, as these days are compared with it: null for what isn't known of it whole (every agent's, where it
// began before the other agents' turns were kept and these days count some)
export type WeekBefore = { [K in keyof WeekNumbers]: number | null };

export interface WeekSum extends Omit<WeekNumbers, "cost" | "tokenTotal"> {
  cost: number | null;
  tokenTotal: number | null;
  turns: number;
  limits: number; // times your plan ran out (one full window, however many chats it stopped)
  limitStops?: number; // the chats those stopped (one stopped in two of them: twice)
  chats: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number; webSearches: number };
}

export interface WeekProject {
  name: string;
  path: string; // this computer's short ("~/repos/app")
  folder?: string; // the whole folder (as the Projects tab's rows; an older week.py leaves it out)
  host: string;
  workedMs: number;
  cost: number | null;
  others?: boolean;
  prompts: number;
  chats: WeekChat[]; // its chats worked on most, each with what it got done
  chatCount: number; // all of them
  // What got done (an older week.py sends none): its commits, the files Claude's edits changed and their lines
  commitCount?: number;
  files?: number;
  linesAdded?: number;
  linesRemoved?: number;
  // Its share of each account's week, an estimate (its part of the account's amount at API prices,
  // times the week these days used: none where the readings don't cover them), and whose chats it has
  weekShare?: WeekShare[];
  accounts?: string[];
}

export interface WeekChat {
  name: string;
  chatId: string;
  host: string;
  profileDir: string;
  folder: string; // short, e.g. "~/repos/app"
  cwd?: string; // where it started
  agent?: string; // (another agent's: its id, "acp:gemini"; none: Claude's)
  workedMs: number;
  cost: number | null;
  prompts: number;
  startedAt?: number; // (a turn: when it started and ended)
  endedAt?: number;
  resumes?: number; // (a chat come back to after its cache expired: how often)
  // What it got done (a project's chats in What got done): its commits, the
  // newest first ([hash, or "" when git printed none; subject], a few of
  // commitCount), the files its edits changed and their lines, Claude's
  // recap of that work, its review now (on this computer's clock)
  commits?: [string, string][];
  commitCount?: number;
  files?: number;
  linesAdded?: number;
  linesRemoved?: number;
  recap?: { text: string; at: number } | null;
  review?: Review | null;
  weekShare?: WeekShare[]; // (What got done's chats: as its project's)
}

export interface WeekModel {
  model: string; // "Opus 5.5"
  cost: number;
  tokens: number;
  requests: number;
  share: number; // of the cost, 0-1
  guessed?: boolean; // no list price yet: priced as pricedAs (the newest of its family), or not at all
  pricedAs?: string | null;
  before?: number | null; // its share the period before, 0-1 (null: not compared; an older week.py sends none)
}

// Where the usage went, weighed as Claude Code's /usage weighs it (week.py
// usage_mix): "subagents", "long_context" (requests over 150k of context),
// "effort:xhigh" (each level; "effort:" what has no level noted); pct and
// before in points of the period's usage (before null: not compared)
export interface WeekMix {
  key: string;
  pct: number;
  before: number | null;
}

// A chat a tip names (what acts on it: its name opens it; Stop, Keep going
// where the chat list offers it): count, the number the tip says of it
// (week.ts tipChatFigure writes it)
export interface WeekTipChat {
  name: string;
  chatId: string;
  host: string;
  profileDir: string;
  folder: string;
  cwd: string;
  count: number;
}

// What would use less of your plan: Claude Code's /usage rules (pct: the
// share of the week's usage it touches), coming back to chats after their
// cache expired (key "cold", pct: its share of the amount at API prices), how
// long Claude waited for you, the limits hit
export interface WeekTip {
  key: string;
  pct: number | null;
  title: string;
  detail: string;
  command: string; // e.g. "/compact", or ""
  before?: number | null; // its share the period before (null: not compared, or no share)
  chats?: WeekTipChat[]; // the chats it acts on: ran 8 hours or more, over 150k of context, come back to cold, stopped by a limit
  more?: number; // and how many more
}

// A plan window now, and how it filled up (the widget's usage history)
export interface WeekPlanWindow {
  key: string; // "five_hour", "seven_day", …
  label: string; // "5h", "7d", …
  resetsAt: number | null;
  reset?: boolean; // past its reset: at 0%, nothing filled yet
  pct: number;
  points: [number, number][]; // [ms, percent used]
}

// Your plan (week.py plan_use): what the days shown meant for an account's
// plan. readings: this computer keeps readings of its windows (an SSH host's
// account: none here); since: when its readings of the week begin; covered:
// they cover these days whole (else weeks counts from since); weeks: the
// points of each weekly window used ("seven_day": 66 is 66% of the week);
// fiveFull of fiveUsed 5-hour windows ran full; ranOut: the times the plan
// ran out, stopping chats; heldMs: how long that held chats (on the clock)
export interface WeekPlanUse {
  account: string;
  name: string;
  plan?: string | null;
  readings: boolean;
  since: number | null;
  covered: boolean;
  weeks: Record<string, number>; // (several weekly windows: added up)
  // each weekly window these days touch, oldest first: the points of it they
  // used, how full it got by their end, whether it's going on (an older week.py sends none)
  weekly?: { from: number; until: number; pct: number; full: number; now: boolean }[];
  fiveFull: number;
  fiveUsed: number;
  ranOut: number;
  stopped: number;
  heldMs: number;
}

// A rule that would have let permission prompts you answered go without
// asking: kind "dir" (permissions.additionalDirectories), "edits"
// (defaultMode acceptEdits), "allow" (a permissions.allow rule); it goes
// into project/.claude/settings.local.json
export interface WeekRule {
  kind: "dir" | "edits" | "allow";
  value: string;
  project: string;
  count: number;
  waitMs: number;
  example: string;
  id: string;
  state: "new" | "allowed" | "added"; // added: by the Recap tab, it can take it back
  title: string;
  change: string; // what allowing it changes, in words
}

// A permission you gave: a rule or mode that lets chats on this computer go
// without asking (week.py's granted list): kind "allow" (a permissions.allow
// rule), "dir" (permissions.additionalDirectories), "mode" (a defaultMode
// that skips prompts), in your user settings or a folder's .claude settings
export interface WeekGrant {
  id: string;
  kind: "allow" | "dir" | "mode" | "flag" | "mcp" | "trust" | AgentRuleKind;
  folder?: string; // (what .claude.json keeps per folder: its trust, the tools and servers approved there)
  value: string;
  title: string;
  place: string; // whose chats it lets through
  where: string; // the file, from ~
  shared: boolean; // a folder's settings.json (shared through git) or the administrator's: not changed here
  managed?: boolean; // the administrator's (/etc/claude-code)
  added: boolean; // the Recap tab's Allow put it there
  change: string; // what revoking it does, in words
  agent?: AgentId; // another agent's: a rule of its own list, or your yes to start it (kind "start"); none: Claude's
  agentName?: string;
  account?: string[]; // the names of the Claude accounts it's for; none: every account's (a folder's settings, the administrator's)
}

// Another agent's: a rule of GitHub Copilot's own list by what it allows (week.py: copilot_permissions; "other": a kind
// Talpy Den doesn't know), and your yes in Talpy Den to start an agent ("start")
export type AgentRuleKind = "commands" | "read" | "write" | "memory" | "tool" | "extension" | "other" | "start";

// A rule of Copilot's that's revoked once its chats on that machine are done (chats: how many still work), and how
// one that waited, or that was revoked while a Copilot ran, went
export interface RuleWait {
  id: string;
  host: string;
  chats: number;
}
export interface RuleNote {
  id: string;
  host: string;
  ok: boolean;
  message: string;
}

// The Permissions tab (week.py --permissions): the prompts you answered in
// the last 7 days on this computer, with the rules that would have let them
// through, and the permissions you gave
export interface PermsData {
  ok: true;
  generatedAt: number;
  from: string;
  to: string;
  prompts: WeekRecap["prompts"] | null; // (null: this computer hidden)
  granted: WeekGrant[];
  agentNotes?: string[]; // what of an agent's own list isn't listed, and why
  yeses?: WeekGrant[]; // your yeses in Talpy Den to start an agent: they count on every machine
  hosts?: { host: string; ok: boolean; error: string; prompts?: WeekRecap["prompts"]; granted?: WeekGrant[]; agentNotes?: string[] }[]; // the SSH hosts shown, as listed there
}

// What the Recap tab shows: a day, the last 7 days (or 7 before), or everything kept
export type WeekSpan = "day" | "week" | "month" | "all";

// The Projects tab (week.py --projects): each project (a git repository, else
// a folder), newest first, with all its chats, plans and memories, each with
// the account it's on (this computer's; an SSH host's: week.py --projects --on
// HOST, read there, HostProjects), and the other coding agents' chats in it
// (projects.ts withAgentChats: only chats are theirs, with the agent's name as account)
export interface ProjectsData {
  ok: true;
  generatedAt: number;
  projects: ProjectRow[];
  hidden?: number; // how many projects you hid
  hiddenPaths?: string[]; // their folders (an open chat in one shows in no other project)
}

export interface ProjectRow {
  name: string;
  path: string; // "": the plans whose chat is gone (their folder isn't known), last
  short: string;
  gone?: boolean; // its folder isn't there any more
  lastAt: number;
  accounts: string[]; // the names of the accounts and agents it has something of
  chatCount: number;
  chats: (RecentChat & { account: string })[]; // newest first, all of them
  plans: (PlanItem & { account: string })[];
  memories: (Memory & { account: string })[];
  recap: { text: string; at: number | null } | null; // Claude's last recap of it
  newChatCommand?: string | null; // an SSH host's: a new chat in its folder there, on its newest chat's account (its chats and plans have their openCommand)
}

// An SSH host's (or a container's) projects, as read there; after a read that
// failed, the ones read before with its error; busy: a read is on its way
export interface HostProjects {
  host: string;
  ok: boolean;
  error: string;
  projects: ProjectRow[];
  hidden?: number;
  hiddenPaths?: string[];
  busy?: boolean;
}

export interface WeekLane {
  key: string;
  id: string;
  host: string;
  name: string;
  profileDir?: string;
  project: string;
  parts: [number, number, "w" | "y" | "p"][];
  workedMs: number;
  waitedMs: number;
  agent?: string; // (as a WeekChat's)
  claudeMs?: number; // what was worked on the chat that day, by Claude's own count of it (another agent's: its turns less their waits)
  cost?: number | null; // and its cost
}

export interface WeekRecap {
  ok: true;
  generatedAt: number;
  span?: WeekSpan; // (a widget older than the spans sends none: week)
  first?: string | null; // the first day with a chat kept
  back: number; // days (span day) or weeks before today's
  backMax: number;
  account: string; // an account's id, or "" for all
  // Claude's accounts, and each other agent with a chat in these days (agent: true, its id "acp:gemini")
  accounts: { id: string; name: string; plan: string | null; hosts: string[]; agent?: boolean }[];
  // Whether other agents, and Claude, did something in these days, and since when the other agents' turns are kept
  // ("2026-12-22", null: none yet). An older week.py sends none: Claude's alone
  othersIn?: boolean;
  claudeIn?: boolean;
  othersFrom?: string | null;
  // Each agent's part of these days, whichever are picked, the one that worked most first ("claude": Claude Code, every
  // account's; "acp:gemini"); those with none left out
  agents?: { id: string; name: string; workedMs: number; prompts: number }[];
  from: string;
  to: string;
  days: WeekDay[];
  sum: WeekSum;
  previous: WeekBefore | null; // the day or 7 days before (none for everything, nor when beforeKept is false)
  beforeKept?: boolean; // false: the period before begins before the first chat kept, so it isn't compared
  sameTime?: boolean; // (today isn't over: previous and the trend's are up to this time of day)
  trend: ((WeekBefore & { start: number }) | null)[]; // the 5 weeks up to these days (null: older than what's kept, even partly)
  projects: WeekProject[]; // (What got done)
  // The Day view: a lane per chat, its stretches [from, to, w (worked) | y (waited for you) | p (paused)]
  lanes?: WeekLane[];
  models: WeekModel[];
  usageMix?: WeekMix[]; // (Where the usage went: an older week.py sends none)
  spend: {
    cold: { count: number; cost: number; chats: WeekChat[] }; // coming back after a chat's cache expired
  };
  work: {
    toolCalls: number;
    commands: number;
    edits: number;
    files: number;
    linesAdded: number;
    linesRemoved: number;
    subagents: number;
    compactions: number;
    webSearches: number;
    webFetches: number;
  };
  workBefore?: WeekRecap["work"] | null; // the period before's (none when it isn't compared: beforeKept)
  plan: { account: string; name: string; windows: WeekPlanWindow[] }[]; // (this computer's accounts' windows now: today's Day only)
  planUse?: WeekPlanUse[]; // (Your plan: an account each; an older week.py sends none)
  prompts: { answered: number; refused: number; waitMs: number; byTool: [string, number][]; rules: WeekRule[] };
  tips: WeekTip[];
  tooLittle?: boolean; // too little in these days for tips (an older week.py sends none)
  prices: { asOf: string; guessed: string[]; guessedCost?: number }; // (guessedCost: how much of the amount is at a guessed price)
  // rate: per US dollar; kept: at the rates this version came with (none newer could be fetched)
  currency?: { code: string; rate: number; date: string; error: string; kept?: boolean };
  sources: { host: string; ok: boolean; error: string }[]; // (error of one that's ok: what of its answer was left out)
  machine?: string | null; // the one machine shown ("" this computer); none: all of them
}

// The Recap's Your plan's limits over time (week.py --limits): how full each
// week got, the changes of the limits, and how much a full window of each
// account's plan holds, at API prices
export interface LimitChange {
  kind: "change" | "same" | "new" | "few" | "rough" | "limits"; // (few, rough: one of the two weeks too unsure to compare)
  pct?: number; // (change, same) the newest week against the one before, in %
  against?: number | null; // when that week began
  // (limits: the first week since the plan's limits changed) how many times
  // what it held it holds now, when they changed, the plans before and after
  factor?: number | null;
  at?: number;
  from?: string | null;
  to?: string | null;
}

// When the plan's limits changed: a reading that went down (or up) with
// nothing used, or the plan of its windows
export interface LimitEvent {
  at: number;
  factors: Record<string, number>; // window key: how many times what it held it holds since
  from: string | null;
  to: string | null;
}

export interface LimitTokens {
  output: number;
  input: number;
  cacheRead: number;
}

export interface LimitPeriod {
  from: number;
  until: number;
  plan: string | null; // with its tier: "Max 20×", "Team · standard seat"
  // the upper end of its 5-hour windows (week.py upper_size: lo–hi, the range
  // it rests on; scaled: none measured since the limits changed, the one
  // before times the change; rough: from fewer than 3 windows, or ones too
  // far apart, for one number: shown as lo–hi)
  fiveHour: { cost: number; n: number; lo: number; hi: number; scaled?: number; rough?: boolean } | null;
  // seven_day, seven_day_opus, … (rough: its readings tell sizes from lo to hi, too far apart)
  weeks: Record<string, { cost: number; pct: number; partial?: boolean; countedFrom?: number; scaled?: number; rough?: boolean; lo?: number; hi?: number }>;
  share: { pct: number; how: "sizes" | "measured"; measured: number | null; rough?: boolean } | null; // a full 5-hour window, in % of the week (a week's)
  fill: { wallMs: number; workMs: number } | null; // a full 5-hour window at your pace: your time, Claude's work
  tokens: { fresh: number; output: number; cacheRead: number } | null; // what filled one
  costs?: { fresh: number; output: number; cacheRead: number } | null; // and those tokens' API price, by kind (an older week.py: none)
}

export interface LimitAccount {
  id: string;
  name: string;
  plan: string | null;
  periods: (LimitPeriod & { era: number })[]; // oldest first (a week the limits changed in: two)
  windows: { start: number; at: number; pct: number; full: number; plan: string | null; era: number }[]; // each 5-hour window measured
  events: LimitEvent[]; // the changes of its limits, oldest first
  changes: Record<string, LimitChange | null>; // fiveHour, share, seven_day, seven_day_opus, …
  // what a window holds now: one estimate, from every window since the limits
  // last changed (the sizes, the share, the tokens and the costs agree)
  now: {
    fiveHour: LimitPeriod["fiveHour"];
    share: LimitShare | null;
    fill: LimitPeriod["fill"];
    tokens: LimitPeriod["tokens"]; // (what fills a 5-hour window, in your mix)
    costs?: LimitPeriod["costs"];
    // (how: "share": the 5-hour window over its share of the week; "readings": from its own weeks)
    weeks: Record<string, { cost: number; n?: number; pct?: number; scaled?: number; rough?: boolean; lo?: number; hi?: number; how?: "share" | "readings" } | null>;
  };
  equivalents: { model: string; fiveHour: LimitTokens | null; week: LimitTokens | null } | null;
  eras?: LimitEra[]; // each stretch of the same limits, oldest first (an older week.py sends none)
  weeks?: LimitWeek[]; // how full each week got, oldest first
  since?: number; // its first reading kept
}

// A full 5-hour window's share of the week: from the readings themselves (how
// far the week's reading moved while one filled: n windows), or from the two sizes
export interface LimitShare {
  pct: number;
  how: "readings" | "sizes" | "measured";
  n?: number;
  measured?: number | null;
  rough?: boolean;
  scaled?: number;
}

// A stretch of the same limits, with what a 5-hour window held in it (the chart's scales)
export interface LimitEra {
  from: number;
  until: number;
  plan: string | null;
  fiveHour: LimitPeriod["fiveHour"];
}

// How full a week (the plan's weekly window) got: its readings' highest
// (100 when it ran out), when it ran out, its 5-hour windows that ran full
export interface LimitWeek {
  from: number;
  until: number;
  pct: number;
  ranOutAt: number | null;
  fiveFull: number;
  fiveUsed: number;
  now: boolean;
  countedFrom?: number; // the weekly limit began during it: pct counts from then (its 5-hour windows are all of the week's)
}

export interface LimitHistory {
  ok: true;
  generatedAt: number;
  since: number | null; // the first reading kept
  accounts: LimitAccount[];
  currency?: WeekRecap["currency"];
}

export interface ChatRef {
  host?: string;
  key: string;
  sessionId: string;
  chatId?: string;
  profileDir: string;
  name: string;
  entrypoint?: string;
  pid?: number | null;
  cwd?: string;
  kind?: string;
  state?: SessionState;
  reason?: string; // its row's ("background shell": only a command it started still runs)
  tmux?: boolean;
  jobId?: string | null;
  bgStop?: boolean; // a background chat at work Stop's Esc can interrupt (its row's)
  remoteControl?: string | null; // its claude.ai/code page while Remote Control is on (its row's)
  remoteSwitch?: boolean; // Talpy Den can turn its Remote Control on and off (its row's)
  remoteRisk?: string | null; // its Claude Code's version, when Remote Control can lose messages there (its row's)
  openCommand?: string | null;
  stopCommand?: string | null;
  terminalCommand?: string | null;
  vscodeTerminal?: number | null;
  shared?: boolean;
  plan?: { slug: string; path: string } | null; // the plan it made
  original?: boolean; // the chat of this id itself, also when Claude made a copy it goes on under (Talpy Chat shows it as it is)
}

// Another coding agent's ask answered with one of its own choices (Decision "pick"): its id, as Answers[ACP_OPTION][0]
export const ACP_OPTION = "option";

// "answer": Claude's questions, with Answers; approve / approve-edits / keep: a plan (ExitPlanMode); "pick": one of another
// coding agent's own choices, by its id (Answers[ACP_OPTION])
export type Decision = "allow" | "always" | "deny" | "answer" | "approve" | "approve-edits" | "keep" | "pick";
export const DECISIONS: readonly Decision[] = ["allow", "always", "deny", "answer", "approve", "approve-edits", "keep", "pick"];
export function isDecision(d: unknown): d is Decision {
  return typeof d === "string" && (DECISIONS as readonly string[]).includes(d);
}

// A chat, or an account's plan or memory (by its key, as the extension knows it), to delete
export type DeleteTarget = { kind: "chat" | "plan" | "memory"; chat?: ChatRef; groupId?: string; host?: string; id?: string };

// A plan to move into a project's own plans folder (folder: the project; none:
// the chat's own), or back to its account (back): by its key, as the extension knows it
export type MoveTarget = { groupId: string; host?: string; id: string; folder?: string; back?: boolean };

// What Move to Project… would do (jump.py --move-plan --describe): where the
// plan goes, and what the question says
export interface MoveAnswer {
  title: string;
  slug: string;
  back: boolean;
  project: string; // the project it goes to ("": none picked yet)
  projectShort: string;
  target: string; // the file it becomes
  targetShort: string;
  setting: string; // where the project's plansDirectory comes from ("local", "project", "user"); "": none, so "Keep this project's new plans there too" is offered
  settingsFile: string; // the settings.local.json that would name it
  git: boolean | null; // git would show it there (null: not a repository)
  exists: boolean; // another plan of that name is there: keep both (free) or replace
  free: string;
  account: string;
  lost: boolean; // (back) the project's chats look for it in the project's folder
  choices: { path: string; short: string }[]; // the projects it can go to, the chat's own first
  default: string;
}

// webview -> extension
export type WebviewMessage =
  | { type: "ready" }
  | { type: "focus"; on: true } // VS Code's page got the keyboard (which page a dialog shows in: vscode/src/pageDialogs.ts; never the core's)
  | { type: "shareCard"; how: "save" | "copy"; name: string; png: string } // the Recap's card (base64 PNG)
  | { type: "open"; chat: ChatRef }
  | { type: "openPane"; chat: ChatRef; tab?: "chat" | "review"; tile?: boolean; restore?: boolean } // the chat's tab: its conversation, a reply box, its review (tile: in a tile of the app's chat area; restore: a tile the page keeps, asked for again, not brought up if it's there)
  | { type: "openWindow"; chat: ChatRef } // its own terminal or Claude Code panel, whatever a click does
  | { type: "answerPermission"; chat: ChatRef; decision: Decision; note?: string; answers?: Answers; shown: AskShown | null } // what a waiting chat asks (shown: the prompt you answer)
  | { type: "openInClaudeCode"; chat: ChatRef }
  | { type: "moveToClaudeCode"; chat: ChatRef } // a chat in a terminal: Claude quits there, the chat reopens in a Claude Code panel
  | { type: "stop"; chat: ChatRef }
  | { type: "dismiss"; chat: ChatRef }
  | { type: "hide"; kind: "plans" | "memories" | "projects"; groupId?: string; host?: string; id: string } // id: the plan's or memory's key, a project's folder
  | ({ type: "delete" } & DeleteTarget) // to the Trash (the line asked first: deleteDescribe)
  | ({ type: "deleteDescribe"; key: string } & DeleteTarget) // what Delete would do, for the question on the line (key: the line's)
  | ({ type: "moveDescribe"; key: string } & MoveTarget) // what Move to Project… would do, for the question (key: the line's or the card's)
  | ({ type: "movePlan"; keepThere: boolean; ifExists?: "keep" | "replace" } & MoveTarget) // (the question was answered: Move, Keep both, Replace)
  | { type: "share"; chat: ChatRef }
  | { type: "zoom"; step: -1 | 0 | 1 } // the app's dashboard's Ctrl+=, Ctrl+- and Ctrl+0: talpyDen.zoom a step
  | { type: "compareChanges"; chat: ChatRef; turn: boolean }
  | { type: "openAgentRun"; chat: ChatRef; agentId: string }
  | { type: "openAgentChat"; chat: ChatRef; agentId: string } // a subagent's Open Its Chat: its chat's Talpy Chat, its agent panel open
  | { type: "dismissDigest" }
  | { type: "newChat"; groupId?: string; host?: string }
  | { type: "addAgent" }
  | { type: "openSettings"; key?: "oldChats" } // (Talpy Den: Open Settings; key: that setting)
  | { type: "handOver"; chat: ChatRef; profile: string }
  | { type: "openPlan"; chat?: ChatRef; groupId?: string; host?: string; plan?: string; edit?: boolean } // a chat's plan, or an account's (edit: its file, to change it)
  | { type: "sendPlanFeedback"; chat?: ChatRef; groupId?: string; host?: string; plan?: string } // your changes and comments, to the chat that made it
  | { type: "openMemory"; groupId: string; host?: string; memory: string; edit?: boolean } // to read, or (edit) its file
  | { type: "carryOutPlan"; groupId: string; host?: string; plan: string }
  | { type: "continuePlanChat"; groupId: string; host?: string; plan: string }
  | { type: "sharePlan"; groupId: string; host?: string; plan: string }
  | { type: "findChat" }
  | { type: "startQueued"; id: string; now?: boolean }
  | { type: "openOverlap"; chat: ChatRef } // the first other chat changing the same files
  | { type: "unqueue"; id: string }
  | { type: "queueContinue"; chat: ChatRef; keep?: boolean } // go on by itself once the limit resets (keep: and after every later limit, until switched off)
  | { type: "keepGoing"; chat: ChatRef; on: boolean } // keep going after each usage limit (or not any more)
  | { type: "remoteControl"; chat: ChatRef; on: boolean } // Remote Control on or off in a background chat
  | { type: "openRemoteControl"; chat: ChatRef } // its page on claude.ai/code
  | { type: "star"; chat?: ChatRef; groupId?: string; host?: string; plan?: string; on: boolean } // a chat or an account's plan: starred, or not any more
  | { type: "chatAct"; chat: ChatRef; act: ChatAct; id?: number } // an item of the chat's menu (its ⋯, a right-click on its row): shared/chatMenu.ts (id: answered with chatActDone)
  | { type: "loginHost"; host: string }
  | { type: "startContainer"; host: string }
  | { type: "disconnectHost"; host: string }
  | { type: "login"; groupId: string; host?: string }
  | { type: "refresh"; host?: string }
  | { type: "showRemoved"; host?: string }
  | { type: "showHidden"; host: string } // an SSH host's eye button: which kind to show again
  | { type: "hideHost"; host: string }
  | { type: "showHost"; host: string } // (one with chats that keep going, or tasks queued, while it isn't shown)
  | { type: "hideThisComputer" } // the This computer heading's struck-out eye (Hide This Computer)
  | { type: "showThisComputer" } // its eye while it's hidden (Show This Computer)
  | { type: "keepOff"; chatId: string; host: string } // (a chat of a host that isn't shown: it has no row)
  | { type: "pickHosts" }
  | { type: "setupUsageBars" }
  | { type: "openUsagePage" }
  | { type: "week"; back: number; accounts: string[]; span?: WeekSpan; machines: string[] } // the Recap tab wants these days' recap (weekAsked: the ids and machines the filter keeps, none: all)
  | { type: "limits"; account: string } // the Recap's How your limits changed, unfolded (week.py --limits)
  | { type: "openWeekChat"; chatId: string; profileDir: string; name: string; cwd?: string } // one of the week's chats here
  | { type: "weekRule"; allow: boolean; kind: string; value: string; project: string; id: string; host?: string } // allow a rule the tab offers, or take one back (on an SSH host shown, if host)
  | { type: "weekRevoke"; id: string; host?: string; agent?: string; cancel?: true } // take a permission you gave out of its file (agent: another agent's; cancel: not any more, one that waits)
  | { type: "perms" } // the Permissions tab wants what it shows
  | { type: "projects"; shown?: boolean } // the Projects tab wants its projects (week.py --projects); shown false: it's gone
  | { type: "recentMore"; groupId: string; host?: string; count: number } // an account's first count recent chats, past the status
  // another agent's own list of its chats, as you look at them: its Recent chats opened, or open as the window shows
  | { type: "agentChats"; groupId: string; host?: string }
  | { type: "newChatIn"; path: string; short?: string; profileDir: string; host?: string } // + of a project: New Chat on its machine, in its folder (short: it from ~, week.py's; profileDir: its newest chat's account; host: an SSH host's project)
  | { type: "copy"; text: string } // a tip's command, to the clipboard
  | { type: "gameBest"; game: ScoredGame; best: number } // a scored game went further than its best (metres)
  // (the app's settings page, a row the core fills in: load as the page shows it, its choices or its value; run, one of
  // its buttons; set, a system row's switch. VS Code's page never posts it: core/src/settingRows.ts)
  | { type: "settingRow"; key: string; act: "load" }
  | { type: "settingRow"; key: string; act: "run"; id: SettingAction["id"] }
  | { type: "settingRow"; key: string; act: "set"; value: boolean }
  // (the app's settings page's Accounts section, on this computer (host null) or an SSH host or container shown: load,
  // the accounts there; an act on one of them, by its key; add, a new one. VS Code's page never posts it:
  // core/src/accounts.ts)
  | { type: "accountsPage"; act: "load"; host: string | null }
  | { type: "accountsPage"; act: AccountAct; host: string | null; key: string }
  | { type: "accountsPage"; act: "add"; host: string | null; add: AccountAdd }
  // (the stored chats under the Old chats setting, on this computer (host null) or a host shown: load, each agent's
  // numbers there; delete, what hasn't been used for days, asked first; apply, the choice made for Claude's chats alone,
  // for every agent's, asked first: core/src/oldChats.ts)
  | { type: "storedChats"; act: "load"; host: string | null }
  | { type: "storedChats"; act: "delete"; host: string | null; days: number }
  | { type: "storedChats"; act: "apply"; host: null }
  // (the app's settings page's Agents section, on this computer (host null) or a host or container shown: load, the
  // agents there as last found, then found again; refresh, found again now; an act on one agent, by its registry id
  // (install: Claude Code's too); command, your own command for it (this computer's; [] none); installOpenCode, Talpy
  // Den's copy of OpenCode installed there for your model servers (asked first). By an agent's settings' key (agents.ts
  // agentKeyOf: Claude's, a registry agent's, a model server's): default, New Chat starts with it ("": with the one used
  // last); startsWith, what its new chats start with; star, one of its models starred or not; newChat, New Chat… on it
  // there (account: the Claude account just added, by its folder's name). In VS Code its Agents tab posts it, never the
  // dashboard: core/src/agents/agentsPage.ts)
  | { type: "agentsPage"; act: "load" | "refresh"; host: string | null }
  | { type: "agentsPage"; act: "installOpenCode"; host: string | null }
  | { type: "agentsPage"; act: AgentAct; host: string | null; agent: string }
  | { type: "agentsPage"; act: "command"; host: null; agent: string; argv: string[] }
  | { type: "agentsPage"; act: "default"; host: string | null; key: string }
  | { type: "agentsPage"; act: "newChat"; host: string | null; key: string; account?: string }
  | { type: "agentsPage"; act: "startsWith"; host: string | null; key: string; kind: OptionKind; value: string }
  | { type: "agentsPage"; act: "star"; host: string | null; key: string; model: string; on: boolean }
  // (its model servers: load, yours and the local ones found, with their models; refresh, their models again; add,
  // edit (key: a new one; null: the one kept; "": none) and remove one of yours (by its id); local, where the local
  // ones answer; sweep, the keys of servers no longer listed deleted from the keyring (asked first). A key is only ever
  // sent this way, never back)
  | { type: "agentServers"; act: "load" | "refresh" }
  | { type: "agentServers"; act: "sweep" }
  | { type: "agentServers"; act: "add"; name: string; url: string; key: string }
  | { type: "agentServers"; act: "edit"; id: string; name: string; url: string; key: string | null }
  | { type: "agentServers"; act: "remove"; id: string }
  | { type: "agentServers"; act: "local"; local: LocalAddresses }
  | DialogPageMessage; // (a dialog the page drew for a host with none of its own: the host's, never the dashboard's)

// A choice the core gives a setting's drop-down (a phone KDE Connect paired: its id, and its name as it shows)
export interface SettingChoice { value: string; label: string }

// One Claude account, as accounts.py --list says (this computer's, or an SSH host's through remote.py --accounts)
export interface AccountInfo {
  key: string; // its profile folder's name (.claude-NAME)
  label: string;
  folder: string; // ~/.claude-NAME
  main: boolean; // plain claude runs on it (~/.claude, or what ~/.claude links to)
  account: string | null; // the account's display name
  plan: string | null;
  loggedIn: boolean;
  checked: boolean; // loggedIn, method and email are Claude's own answer
  method: string | null;
  email: string | null;
  chats: number; // running on it now
  vscode: boolean; // VS Code's Claude runs on it
  default: boolean; // the default account (listed first; VS Code's Claude and plain claude run on it)
  commandName: string | null; // claude-NAME
  command: boolean; // ~/.local/bin/claude-NAME is there (made by Talpy Den)
  notRemovable: string; // why it can't be removed, or ""
  handOver?: string; // what Remove moves to the other accounts first (they link to it), in a sentence, or ""
  hidden?: boolean; // left out of what Talpy Den shows (--hide; never the default). Older backends leave it out.
}

// What the Accounts section does to one account (accounts.ts act): Make Default, Log In…, Log Out…, Remove…, Hide,
// Show, and its claude-NAME command made or taken away
export type AccountAct = "default" | "login" | "logout" | "remove" | "hide" | "show" | "command" | "noCommand";
// An account the Add form adds: its name (~/.claude-NAME), the account its settings are shared with (its key; "":
// Claude's defaults, nothing shared), and whether it gets a claude-NAME command
export interface AccountAdd { name: string; shareFrom: string; command: boolean }
// A machine the Accounts section's "On:" offers: this computer (host null), or an SSH host or container shown
export interface AccountsOn { host: string | null; label: string; container: boolean }

// An act on an agent of the Agents section: add or remove it from New Chat (talpyDen.agents); sign in to it there;
// allow (revoke: take back) its npx or uvx launch; trust its command found there, which may be another program; open
// its install page; open a terminal there with its maker's install command (run when you press Enter there)
export type AgentAct = "add" | "remove" | "signIn" | "signOut" | "allow" | "revoke" | "trust" | "installPage" | "install";

// A coding agent as the Agents section and Add Agent… list it on a machine. name, description: the registry's, one line
// each; added: you added it, so New Chat offers it where it can start (talpyDen.agents); found: the path of its own command there ("" none), its
// hidden characters escaped; ask: found, but its name or folder says it may be another program, and you haven't
// trusted it (askWhy: which, in a sentence); command: your own command, shown (this computer's alone; "" none), and own its words, to edit (none
// where a word has a line break: that one is edited in the settings file); runner: its npx or uvx launch, the
// line it runs as the registry has it (its hidden characters, line breaks and tabs too, written as escapes), whether you
// allowed it and whether that runner is found there; install: how it's installed, its maker's install command
// ("command": Install…), else its install page ("page": Install Page), else neither (null); signedIn: as it last said
// there (null: not known); signOut: it can sign out there (its process there said so); ready: New Chat can start it there;
// installShown: its maker's install command, as the terminal shows it; for one added: what its chats there can start
// with, as it last said (options), what new ones start with (starts), its starred models, those its chats used last (recent)
export interface AgentRow {
  id: string; name: string; version: string; license: string; description: string; featured: boolean;
  added: boolean; found: string; ask: boolean; askWhy?: string; command: string; own: string[];
  runner: { kind: "npx" | "uvx"; shown: string; allowed: boolean; found: boolean } | null;
  install: "command" | "page" | null; installShown?: string; signedIn: boolean | null; signOut?: true; ready: boolean;
  adapted?: string; // (the agent's own program there, whose adapter isn't: Codex's `codex` without codex-acp)
  options?: AgentOptions; starts?: StartsWith; starred?: string[]; recent?: string[];
  usage?: AgentUsage; // (its plan's, where the machine says it)
}

// Where the local model servers answer (talpyDen.localModels)
export interface LocalAddresses { ollama: string; lmstudio: string; llamacpp: string }

// Your own OpenCode runs your model servers' chats only at OPENCODE_FLOOR or later, before OPENCODE_BEFORE: the versions
// whose config loading Talpy Den has read (an older one doesn't read the variables that turn a project's own config
// off). Raise either only once that version's has been read too
export const OPENCODE_FLOOR = "2.5.1";
export const OPENCODE_BEFORE = "3.0.0";

// Your own OpenCode on a machine as its last check at a start said: its version ("" when it didn't say one), whether
// your model servers' chats may use it, and why not ("your OpenCode 1.1.1 is older than 2.5.1")
export interface OwnOpenCode { version: string; usable: boolean; why: string }

// OpenCode on a machine, as the Agents section's Model servers part shows it: your own OpenCode's path (shown as found),
// Talpy Den's copy's ("" for none), Install Talpy Den's Copy running there, and what it last came to; checked: your own's
// version, once a chat's start there checked it (none before); update: the copy there is older than the one Talpy Den
// installs now
export interface OpenCodeThere { own: string; copy: string; installing: boolean; said?: string; checked?: OwnOpenCode; update?: true }

// A model server as the Agents section lists it: yours (talpyDen.modelServers: its id, the sha256 of its address) or
// a local one found (local: which; no id). key: "stored" once the keyring gave one, "none" for a local one, else what
// the keyring said (NO_KEY_FOUND, or why it couldn't be read); models: its model ids (null: not asked, or the list
// failed: problem says why); left: how many more it listed that aren't offered (their names have { or }); of yours, its
// agent's settings' key (agents.ts agentKeyOf) and what its new chats can and do start with, as an agent's
export interface ServerRow {
  id: string; name: string; url: string; local?: "ollama" | "lmstudio" | "llamacpp"; key: string; models: string[] | null; problem: string;
  left?: number;
  agent?: string; options?: AgentOptions; starts?: StartsWith; starred?: string[]; recent?: string[];
}

// The big Talpy's games (vendor/talpy/games.mjs): the scored ones keep a best
export type ScoredGame = "run" | "dig";
export type GameName = "peekaboo" | ScoredGame;

// extension -> webview
export type HostMessage =
  | { type: "state"; state: ViewState }
  | { type: "closeTile"; key: string } // (the app's: Hide or Delete closed the chat: its tile in the chat area too, "<host>|<chat id>")
  | { type: "showAgents"; add?: string } // (VS Code's Agents page asked for, by its window: add, with Add Agent… open on that machine, "" this computer)
  | { type: "showTab"; tab: "chats" | "week" | "perms" } // (the Monday recap's Open the Recap)
  | { type: "readAgain"; recap?: boolean } // (Refresh: the Recap, Permissions or Projects tab shown reads again; recap: only the Recap, as the plan usage Refresh fetched came in)
  | { type: "petEvent"; kind: PetEventKind; text: string; key: string }
  | { type: "playWithTalpy"; game?: GameName } // a game with the big Talpy (now, or once his stage shows); none: any
  | { type: "gameBest"; game: ScoredGame; best: number } // the big Talpy's best in a scored game, metres (as the page is ready, and when it grew)
  | { type: "visible"; visible: boolean }
  | { type: "live"; live: Record<string, LiveView> }
  // (the chat you're in, by its placeKeyOf: of those Talpy Chat has open on screen, the one that had the keyboard last;
  // null: none. As the page is ready, and by itself as it changes: the page marks its row)
  | { type: "inChat"; chat: string | null }
  | { type: "week"; back: number; accounts: string[]; span: WeekSpan; machines: string[]; recap: WeekRecap | null; error: string }
  | { type: "limits"; account: string; data: LimitHistory | null; error: string }
  | { type: "weekRule"; id: string; host: string; ok: boolean; message: string }
  | { type: "weekRevoke"; id: string; host: string; ok: boolean; message: string }
  | { type: "perms"; data: PermsData | null; error: string }
  | { type: "ruleWaits"; waits: RuleWait[]; notes: RuleNote[] } // (sent with each perms answer, and as they change)
  | { type: "deleteAsk"; key: string; ok: boolean; question: string; message: string } // (deleteDescribe's answer: the question, or why it can't)
  | { type: "moveAsk"; key: string; ok: boolean; answer: MoveAnswer | null; message: string } // (moveDescribe's answer)
  | { type: "projects"; data: ProjectsData | null; error: string; hosts?: HostProjects[] } // (hosts: the SSH hosts shown whose projects were read, or are being read)
  | { type: "recentMore"; groupId: string; host?: string; recent: RecentChat[]; asked: number } // (none: the check failed)
  | { type: "chatActDone"; id: number; ok: boolean } // (a chatAct's, by its id: whether its action took; a switch that didn't flips back)
  // (a row of the app's settings page the core fills in, all of it as it is now: its choices, a system row's value, what
  // its last ask came to, whether one runs: core/src/settingRows.ts)
  | { type: "settingRow"; key: string; choices?: SettingChoice[]; value?: boolean; said?: string; busy?: boolean }
  // (the stored chats: the machines it offers, each agent's chats on host as read last (null: not yet), what a limit
  // would delete there, the last cleanup (others: of the agents' besides Claude Code) and the setting (days: its custom
  // period; claudeOnly: it's for Claude's chats alone); reading: they're being read (the
  // numbers are the last ones); busy: a run you asked for goes on)
  | { type: "storedChats"; host: string | null; on: AccountsOn[]; rows: StoredRow[] | null; unused: StoredUnused[]; run: CleanupRun | null; others: AgentsRun | null;
      choice: OldChatsChoice; days: number; claudeOnly?: boolean; reading: boolean; busy: boolean; problem?: string }
  // (the app's settings page's Accounts section: the machines it offers, and the accounts on host as accounts.py said
  // them last (null: not listed yet, or the list failed: problem says why); linked: ~/.claude there is a link, so
  // plain claude follows the default; canDefault: Make Default can point something there; canCheck: Claude's own
  // login can run there; busy: an act runs (the list comes again once it's done); failed: an add or a sign-in is over,
  // why it didn't go ("": it did), which the page says itself: core/src/accounts.ts)
  | { type: "accountsPage"; host: string | null; on: AccountsOn[]; accounts: AccountInfo[] | null; linked: boolean; canDefault: boolean;
      canCheck: boolean; version: string; busy: boolean; problem?: string; failed?: string }
  // (the app's settings page's Agents section: the machines it offers, the agents on host (featured first, then the
  // registry's others by name), the agent New Chat starts with (newChatAgent: its settings' key; "": the one used last), what
  // Claude's new chats start with, its maker's install command and whether any machine shown has Claude (known), your model servers' names, still checked there (checking), an act under way (busy:
  // its agent's id; doing: what it does now, where that's said), the registry snapshot's version and date, what
  // the last act came to (said) and the agent it was on (saidOn: its row shows it), why the search failed (problem);
  // OpenCode there for your model servers (opencode: your own's path, else Talpy Den's copy's, as found; installing:
  // Install Talpy Den's Copy runs there; said: what it came to): core/src/agents/agentsPage.ts)
  | { type: "agentsPage"; host: string | null; on: AccountsOn[]; agents: AgentRow[]; newChatAgent: string; claude: { starts: StartsWith; starred: string[]; recent?: string[]; install: string; known?: boolean };
      servers: { key: string; name: string }[]; checking: boolean; busy: string | null; doing?: string;
      registry: { version: string; date: string }; said?: string; saidOn?: string; problem?: string; opencode: OpenCodeThere }
  // (its model servers: yours, then the local ones found; where those are looked for; keyring: the desktop keyring
  // can be reached; checking: their models are asked for; busy: an edit runs; asking: its question waits for your
  // answer (nothing runs meanwhile); kept: entries of the setting that aren't servers, kept as they are; orphans: keys
  // in the keyring of servers no longer listed, as last counted; said: what the last edit came to; ok: it's done, said
  // a note about it, not why it wasn't)
  | { type: "agentServers"; servers: ServerRow[]; local: ServerRow[]; addresses: LocalAddresses; keyring: boolean; checking: boolean;
      busy: boolean; asking?: boolean; kept: number; orphans: number; said?: string; ok?: true }
  | DialogHostMessage; // (a dialog to draw, for a host with none of its own: shared/dialogs.ts)
