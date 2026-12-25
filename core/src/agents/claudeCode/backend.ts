// Runs the widget's Python backend (vendor/code): talpy_den.py for this
// computer, remote.py for SSH hosts, jump.py for actions, notify_sound.py for
// sounds. Every call is a plain argument list (no shell).

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { isComparison, type Comparison } from "../../comparisons";
import { agentUmask } from "../../platform/linux/agentUmask";
import { absolutePath, onPath } from "../../platform/linux/searchPath";
import { applePython, NO_PYTHON_ON_MAC } from "../../platform/mac/tools";
import { hostLabel, onHour12, shellQuote } from "../../shared/model";
import type { ProjectFolder } from "../../shared/projects";
import type { ContainerInfo, ContainerNote, FoundChat, FoundMemory, FoundPlan, FoundProject, HostProjects, LimitHistory, MoveAnswer, PermsData, ProjectRow, ProjectsData, Status, WeekRecap } from "../../shared/types";
import type { WorkerPool } from "./worker";

export const REMOTE_MARK = "@@talpy-den@@";
export const KILL_GRACE_MS = 3000; // a helper asked to end (SIGTERM) and still there after this: SIGKILL
const PIPE_GRACE_MS = 1000; // a helper's output, read after it exited

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  spawnError?: NodeJS.ErrnoException;
  timedOut?: boolean;
}

export interface SshHost {
  name: string;
  hostname: string;
  user: string;
  port: string;
  jump: string;
}

// An SSH host's containers as it listed them last, or why it couldn't
export interface HostContainers {
  containers?: ContainerInfo[];
  notes?: ContainerNote[];
  at?: number;
  error?: string;
}

export interface HostList {
  hosts: SshHost[];
  containers: ContainerInfo[];
  notes: ContainerNote[];
  hostContainers: Record<string, HostContainers>;
}

// How long Find a Chat's search of Claude's replies may take: its first reads every transcript (remote.py gives a
// host's 170 s)
const FIND_REPLIES_MS = 180000;

// What's said when nobody knows whether a helper did it, as it took too long or ended without an answer: sent again, it
// could go twice (pane.py says it of a host itself: MAY_HAVE)
const ANSWER_MAY_HAVE = "your answer may have arrived, so look at the chat before you answer again";
const START_MAY_HAVE = "the chat may have started, so look for it in the list before you send it again";
const MAY_HAVE: ReadonlyMap<string, string> = new Map([
  ["--start", START_MAY_HAVE], ["--new-chat", START_MAY_HAVE], ["--task", START_MAY_HAVE],
  ["--send", "your message may have been sent, so look at the chat before you send it again"],
  ["--answer", ANSWER_MAY_HAVE], ["--keys", ANSWER_MAY_HAVE], ["--oldest", ANSWER_MAY_HAVE],
  ["--continue-chat", "it may have gone on, so look at the chat before you start it again"],
  ["--trust-folder", "the folder may be trusted now, so look at it again before you start a chat in it"],
]);
/** What a queued task does (--start-queued): a reply, a chat's go-on or a new chat */
export type QueuedAs = "--send" | "--continue-chat" | "--start";
// (a new chat's in the background alone: in a terminal, or VS Code, you see whether it opened)
const mayHave = (args: string[]): string | undefined => ((args[0] === "--new-chat" || args[0] === "--task") && !args.includes("--bg") ? undefined : MAY_HAVE.get(args[0]));

// (talpy_den.py --remote's answer: the JSON after its mark, or what went wrong)
function afterMark(run: RunResult): Record<string, any> {
  const mark = run.stdout.lastIndexOf("\n" + REMOTE_MARK);
  try {
    if (mark >= 0) return JSON.parse(run.stdout.slice(mark + 1 + REMOTE_MARK.length));
  } catch {
    // (below)
  }
  return { ok: false, message: run.timedOut ? "timed out" : noPaths(run.spawnError?.message ?? lastLine(run.stderr)) || "no answer" };
}

// What the search found: chats, and the project folders, plans and memories with the words
export interface FindAnswer {
  ok: boolean;
  results: FoundChat[];
  more: boolean;
  message: string;
  projects: FoundProject[];
  plans: FoundPlan[];
  memories: FoundMemory[];
  partial?: boolean; // (the search of Claude's replies: not every chat's replies read in its time; the next goes on)
  leftOut?: string; // what of a machine's answer was left out, in words with its name (answers.py)
}

export interface Answer {
  ok: boolean;
  message: string;
  command?: string; // jump.py --print-command: the shell command to run instead
  file?: string; // --agent-run --no-open: the file it saved
  how?: "resumed" | "typed" | "clipboard"; // --plan-feedback: how it reaches the chat
  text?: string; // --plan-feedback --print-command: the feedback, to paste or type in
  profile?: string; // (and the account whose Claude has the chat open)
  question?: string; // --delete-chat|plan|memory --describe: what to ask before it deletes
  ask?: "vscode"; // --remote-vscode: a container's, asked first (message: the question)
  path?: string; // --pick-folder: the folder, as it's written (short), and whether Claude trusts it
  short?: string;
  trusted?: boolean;
  trustQuestion?: string; // (one Claude doesn't trust yet, whose trust it can keep: what to ask before --trust-folder)
  // --start-queued: a chat's go-on waits for its background commands (what the
  // queue says), or ended them to go on; notify: say so (once, as it starts
  // waiting, and when it ends them)
  waits?: string;
  ended?: string[];
  notify?: boolean;
  // --start-queued: a reply for when its chat's turn ends, back in the queue where it was: its turn
  // ran after all (turnRuns), or its background service refused it while the chat ran something in
  // the background (refused: why; it's tried again later, at its startAt); or it isn't known whether it went (maybe)
  turnRuns?: boolean;
  refused?: string;
  maybe?: boolean;
  devices?: PhoneDevice[]; // --phone-devices: the phones KDE Connect paired
  on?: Holder[]; // --who: the accounts that have a chat
}

// An account that has a chat (sharing.py who_has): its profile's key and name, whether you hid it, which of the chat's
// files it has (copy), whether that one and the others' are one chat again before it's kept on one account (joins:
// copies that came apart), and whether it has its plan
export interface Holder { profile: string; name: string; hidden: boolean; copy: number; joins?: boolean; plan: boolean }

// The accounts of a helper's answer: each one that is one
function holders(list: unknown[]): Holder[] {
  return list.flatMap((h) => {
    const x = h && typeof h === "object" ? (h as Record<string, unknown>) : {};
    return typeof x.profile === "string" && typeof x.name === "string"
      ? [{ profile: x.profile, name: x.name, hidden: x.hidden === true, copy: Number(x.copy) || 0, joins: x.joins === true, plan: x.plan === true }] : [];
  });
}

// A phone KDE Connect paired (jump.py --phone-devices): its id, its name, and whether it's reachable now
export interface PhoneDevice { id: string; name: string; reachable: boolean }

// Your own words for pane.py, by the flag that takes each (pane.py STDIN_TEXTS): on its stdin (Backend.pane)
export type PaneTexts = Partial<Record<"--text" | "--note" | "--answers" | "--message" | "--shown", string>>;
export type ActionTexts = Partial<Record<"--prompt" | "--comments" | "--phone" | "--said" | "--ask" | "--run-in-terminal", string>>; // (jump.py's STDIN_TEXTS)

// The phones of a helper's answer: each one that is one, with only what a phone has
function phoneDevices(list: unknown[]): PhoneDevice[] {
  const out: PhoneDevice[] = [];
  for (const d of list) {
    const p = d && typeof d === "object" ? (d as Record<string, unknown>) : null;
    if (p && typeof p.id === "string" && p.id && typeof p.name === "string" && typeof p.reachable === "boolean")
      out.push({ id: p.id, name: p.name, reachable: p.reachable });
  }
  return out;
}

// The environment for helpers: the window's (base), without VS Code's own
// variables, which would leak into the terminals and programs they start; but
// the two that say where VS Code's extensions are (the backend's
// vscode_extension_folders reads them, as VS Code's environment service does).
// Its PATH is base's absolute folders alone (searchPath.ts): a helper started by
// name, and what it starts by name (claude, git), is never one in the working folder.
// Your own PATH, as it was, goes along in TALPY_DEN_USER_PATH where it isn't that
// already (base's own when base is a helper's environment already): a terminal or
// app a helper opens for you gets it back (jump.py user_env), so what runs there
// finds programs as you would. Your own umask too, in TALPY_DEN_USER_UMASK, under the core service (its own is
// 0077, agentUmask.ts). No agent gets either (sessionEnv: TALPY_…)
const KEPT_VSCODE = new Set(["VSCODE_EXTENSIONS", "VSCODE_PORTABLE"]);
export function helperEnv(base: Readonly<NodeJS.ProcessEnv>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if ((k.startsWith("VSCODE_") && !KEPT_VSCODE.has(k)) || k.startsWith("ELECTRON_") || k === "APPLICATION_INSIGHTS_NO_DIAGNOSTIC_CHANNEL") continue;
    env[k] = v;
  }
  env.PATH = absolutePath(base.PATH, base.HOME);
  if (env.TALPY_DEN_USER_PATH === undefined && base.PATH !== undefined && base.PATH !== env.PATH) env.TALPY_DEN_USER_PATH = base.PATH;
  // (under the core service, whose umask is 0077, yours goes along: what a helper starts for you, Claude included, gets
  // it back, talpy_den.py your_umask)
  const mask = agentUmask();
  if (mask !== null) env.TALPY_DEN_USER_UMASK = mask.toString(8).padStart(4, "0");
  return env;
}

// signal: once aborted, the helper ends (SIGTERM, then SIGKILL if it's still there after a bit: end) and its
// answer is what it gave by then (never spawn's own signal: Node's AbortError would answer while the helper still runs)
export function runProcess(
  command: string,
  args: string[],
  opts: { input?: string; timeoutMs?: number; cwd?: string; env?: Readonly<NodeJS.ProcessEnv>; signal?: AbortSignal } = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    // (env: the window's environment; none given, the process's)
    const child = spawn(command, args, { cwd: opts.cwd, env: helperEnv(opts.env ?? process.env), stdio: ["pipe", "pipe", "pipe"] });
    // Too slow: SIGTERM first, so remote.py can end the ssh it runs (SIGKILL
    // would leave that behind), and SIGKILL if it's still there after a bit
    let killer: NodeJS.Timeout | undefined;
    let drained: NodeJS.Timeout | undefined;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          if (child.exitCode !== null || child.signalCode !== null) return; // (it exited: its output is coming)
          timedOut = true;
          child.kill("SIGTERM");
          killer = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
        }, opts.timeoutMs)
      : undefined;
    // Ended by whoever asked (signal): as when it takes too long, SIGTERM first, then SIGKILL
    const end = () => {
      if (child.exitCode !== null || child.signalCode !== null || killer) return;
      child.kill("SIGTERM");
      killer = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
    };
    if (opts.signal?.aborted) end();
    else opts.signal?.addEventListener("abort", end, { once: true });
    const done = (result: RunResult) => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener("abort", end);
      if (timer) clearTimeout(timer);
      if (killer) clearTimeout(killer);
      if (drained) clearTimeout(drained);
      resolve(result);
    };
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    child.on("error", (err: NodeJS.ErrnoException) => done({ code: null, stdout, stderr, spawnError: err }));
    child.on("close", (code) => done({ code, stdout, stderr, timedOut }));
    // Exited, but a process it left behind still holds its output open: what
    // came within a moment is its answer, however long that one runs
    child.on("exit", (code) => {
      drained = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        done({ code, stdout, stderr, timedOut });
      }, PIPE_GRACE_MS);
    });
    child.stdin.on("error", () => undefined); // the child may exit before reading
    child.stdin.end(opts.input ?? "");
  });
}

// (a Mac without a Python: the answer of a check that wasn't started)
const noPython = (): RunResult => ({ code: null, stdout: "", stderr: "", spawnError: new Error(NO_PYTHON_ON_MAC) });

function lastLine(text: string): string {
  const lines = text.trim().split("\n");
  return lines[lines.length - 1] || "";
}

// Whether a helper that ended without an answer ended before anything of its own ran, by Python's words: its file isn't
// there, or it or one it needs can't be read as Python (no call of a function on the way there)
function neverRan(r: RunResult): boolean {
  const calls = r.stderr.match(/^ +File "(?!<frozen)[^\n]*/gm);
  return (r.code === 2 && r.stderr.includes("can't open file")) || (!!calls && calls.every((line) => !/, in (?!<module>)/.test(line)));
}

// words with each path in them (in quotes, or up to a blank) as its last part alone
const noPaths = (words: string): string => words.replace(/(['"])(?:~|\w:)?[\\/][^'"]*[\\/]([^'"\\/]*)\1/g, "$1$2$1")
  .replace(/(?<![\w.:/])(?:~|\w:)?[\\/](?:[^\s'":,\\/]+[\\/])+([^\s'":,\\/]*)/g, "$1");

// A terminal's command line for a command in a container (remote.py --attach), run by python with the backend
// in codeDir; forwarding false (an agent's sign-in): --attach-agent, its ssh to the container's host forwards nothing
export function attachCommandLine(python: string, codeDir: string, host: string, command: string, forwarding = true): string {
  return [python, "-I", path.join(codeDir, "remote.py"), forwarding ? "--attach" : "--attach-agent", host, command].map(shellQuote).join(" ");
}

// What week.py --projects says of the folders asked about (--also): the project each is in; an older one says nothing
export interface ProjectFolders {
  folders?: Record<string, ProjectFolder>;
}
const alsoFolders = (folders: readonly string[]): string[] => folders.flatMap((f) => ["--also", f]);

export interface HistoryStatus { keep: boolean; deletedChats: number; planWindows: number; agentTurns: number; oldAgentTurns: number; claude: boolean }

export class Backend {
  private pythonChecked = "";

  // codeDir: the backend's folder (VS Code's: <extension>/vendor/code); env: the window's environment, its
  // helpers run with (HostServices.environment.variables); workers: the Python workers the status check and the
  // search run in (none: a Python started for each)
  constructor(
    readonly codeDir: string,
    private python: () => string,
    private readonly env: Readonly<NodeJS.ProcessEnv> = process.env,
    private readonly workers?: WorkerPool,
  ) {}

  private script(name: string): string {
    return path.join(this.codeDir, name);
  }

  // poll.py runs talpy_den.py with its compiled code cached (in the
  // widget's cache folder); a widget vendored before it came has none
  private statusScript?: string;
  private pollScript(): string {
    if (this.statusScript === undefined) {
      const poll = this.script("poll.py");
      this.statusScript = fs.existsSync(poll) ? poll : this.script("talpy_den.py");
    }
    return this.statusScript;
  }

  // talpy_den.py with argv (through poll.py): in a worker's Python when there are workers and the backend has
  // worker.py (a widget vendored before it came has none), else in a Python of its own; the same answer either way
  private hasWorker?: boolean;
  // (platform: a test's own)
  platform: NodeJS.Platform = process.platform;
  // Python with args, or why it isn't started: every start but a worker's goes through here (talpyDen looks first)
  private run(args: string[], opts: Parameters<typeof runProcess>[2]): Promise<RunResult> {
    return this.standIn() ? Promise.resolve(noPython()) : runProcess(this.python(), args, opts);
  }

  // Whether Python here is Apple's stand-in for one (platform/mac/tools.ts)
  private standIn(): boolean {
    if (this.platform !== "darwin") return false;
    const python = this.python();
    return applePython(python.includes("/") ? python : onPath(python, absolutePath(this.env.PATH, this.env.HOME)) ?? "", undefined, this.env);
  }

  // (notBefore: WorkerRun's, a check asked for a reason)
  private talpyDen(argv: string[], timeoutMs: number, notBefore = 0): Promise<RunResult> {
    if (this.standIn()) return Promise.resolve(noPython());
    if (this.workers && this.pollScript() === this.script("poll.py")) {
      this.hasWorker ??= fs.existsSync(this.script("worker.py"));
      if (this.hasWorker) return this.workers.run(this.python(), this.codeDir, { argv, env: this.env, timeoutMs, notBefore });
    }
    return this.run(["-I", this.pollScript(), ...argv], { timeoutMs, env: this.env });
  }

  // Why Python can't be used, or "" when it can (checked once per path)
  async checkPython(): Promise<string> {
    const python = this.python();
    if (this.pythonChecked === python) return "";
    if (this.standIn()) return NO_PYTHON_ON_MAC;
    const r = await runProcess(python, ["-I", "-c", "import sys; sys.exit(0 if sys.version_info >= (3, 7) else 3)"], {
      timeoutMs: 15000,
      env: this.env,
    });
    if (r.spawnError)
      return `Can't run "${python}" (${r.spawnError.code ?? r.spawnError.message}). Install Python 3.7 or newer, or set talpyDen.pythonPath.`;
    if (r.code === 3) return `"${python}" is older than Python 3.7; set talpyDen.pythonPath to a newer one.`;
    if (r.code !== 0) return `"${python}" doesn't work: ${lastLine(r.stderr) || `exit ${r.code}`}`;
    this.pythonChecked = python;
    return "";
  }

  // This computer's status. Run in --remote mode too: then every row carries
  // the shell command that opens it, which the extension runs in a terminal.
  // notBefore: a check asked for a reason (a chat changed, an action, Refresh): no answer of an identical check
  // that started before then (WorkerRun's); 0, a paced check
  async status(args: string[], notBefore = 0): Promise<{ status?: Status; error?: string }> {
    // (--local: VS Code's account is this computer's VS Code's, not a VS Code server's)
    const r = await this.talpyDen(["--remote", "--local", ...args], 60000, notBefore);
    if (r.spawnError) return { error: `Can't run Python: ${r.spawnError.message}` };
    if (r.timedOut) return { error: "The status check took longer than a minute." };
    // The JSON is the one line after the marker; a chat's prompt or reply
    // inside it may mention the marker too, so only one at a line start counts
    const mark = r.stdout.lastIndexOf("\n" + REMOTE_MARK);
    if (mark < 0) return { error: `Status script failed: ${lastLine(r.stderr) || "no output"}` };
    try {
      const parsed = JSON.parse(r.stdout.slice(mark + 1 + REMOTE_MARK.length));
      if (!parsed.ok) return { error: `Status unavailable: ${parsed.error}` };
      return { status: parsed as Status };
    } catch {
      return { error: "The status script's answer couldn't be read." };
    }
  }

  // Refresh: Claude Code fetches the plan usage of every account whose numbers
  // are over a minute old, chat at work or not (talpy_den.py --fetch-usage):
  // the profiles it was started for
  async fetchUsage(args: string[]): Promise<string[]> {
    const r = await this.json(["talpy_den.py", "--fetch-usage", ...args], 30000);
    return r?.ok && Array.isArray(r.started) ? r.started.map(String) : [];
  }

  // How much of another agent's plan is used, on this computer or host (agentlimits.py): its whole answer
  async agentLimits(agent: string, host?: string): Promise<Record<string, any> | null> {
    return this.json(["agentlimits.py", "--agent", agent, ...(host ? ["--on", host] : [])], host ? 75000 : 25000);
  }

  // The hosts with a name of their own in ~/.ssh/config, this computer's
  // containers (containerArgs: --container-days, --picked, or
  // --no-containers) and the SSH hosts' container lists as last fetched
  async hostList(containerArgs: string[]): Promise<HostList | null> {
    const r = await this.json(["remote.py", "--hosts", ...containerArgs], 15000);
    if (!r || !r.ok) return null;
    return {
      hosts: Array.isArray(r.hosts) ? (r.hosts as SshHost[]) : [],
      containers: Array.isArray(r.containers) ? (r.containers as ContainerInfo[]) : [],
      notes: Array.isArray(r.notes) ? (r.notes as ContainerNote[]) : [],
      hostContainers: r.hostContainers && typeof r.hostContainers === "object" ? (r.hostContainers as Record<string, HostContainers>) : {},
    };
  }

  async sshHosts(): Promise<SshHost[]> {
    return (await this.hostList(["--no-containers"]))?.hosts ?? [];
  }

  // An SSH host's containers, listed there (remote.py --containers)
  async hostContainers(host: string, containerArgs: string[]): Promise<HostContainers> {
    const r = await this.json(["remote.py", "--containers", host, ...containerArgs], 70000);
    if (!r || !r.ok) return { error: String(r?.error || r?.message || "no answer") };
    return {
      containers: Array.isArray(r.containers) ? (r.containers as ContainerInfo[]) : [],
      notes: Array.isArray(r.notes) ? (r.notes as ContainerNote[]) : [],
      at: typeof r.at === "number" ? r.at : Date.now(),
    };
  }

  // Each host's and container's last answer, kept from its last check (remote.py --last)
  async lastAnswers(hosts: string[]): Promise<Record<string, { at: number; offset: number; answer: { ok: boolean; result?: Status } }>> {
    if (!hosts.length) return {};
    const r = await this.json(["remote.py", "--last", ...hosts], 15000);
    return r && r.ok && r.last && typeof r.last === "object" ? r.last : {};
  }

  // login: the host wants a password (or a passphrase, a code, its host key
  // confirmed); loggedIn: the check went through a connection you logged in with;
  // unreachable: no connection to it (or no answer in time); a container's: stopped (Start), gone
  async hostStatus(host: string, args: string[]): Promise<{ ok: boolean; result?: Status; error?: string; login?: boolean; loggedIn?: boolean; unreachable?: boolean; stopped?: boolean; gone?: boolean }> {
    const r = await this.json(["remote.py", "--status", host, ...args], 70000);
    if (!r) return { ok: false, error: `${hostLabel(host)}: no answer from the SSH helper` };
    if (r.ok && r.result) return { ok: true, result: r.result as Status, loggedIn: !!r.loggedIn };
    return { ok: false, error: String(r.error || r.message || "no answer"), login: !!r.login, unreachable: !!r.unreachable, stopped: !!r.stopped, gone: !!r.gone };
  }

  // The chats with every word of query (talpy_den.py --find; an SSH
  // host's through remote.py, each with the command that reopens it there)
  async find(query: string, host?: string, extra: string[] = []): Promise<FindAnswer> {
    let r: Record<string, any> | null;
    if (host) r = await this.json(["remote.py", "--find", host, "-"], 60000, query);   // (the words on stdin: not in ps)
    // --remote: each with the command that reopens it, as for the status
    else r = afterMark(await this.talpyDen(["--find", query, "--remote", ...extra], 60000));
    return this.foundAnswer(r, host);
  }

  // Find a Chat's second search, of Claude's replies: the chats find doesn't find whose other words are in one of
  // Claude's replies (talpy_den.py --find-replies; an SSH host's through remote.py), ended at once when signal aborts
  // (words typed on, Find a Chat closed). Its first run reads every transcript (then only what they added), hence
  // its time (what it read by then: "partial", as when it's out of time here); never a worker's (one stopped mid-search
  // would be lost to the checks). The words on stdin, not in the process list
  async findReplies(query: string, host?: string, extra: string[] = [], signal?: AbortSignal): Promise<FindAnswer> {
    let r: Record<string, any> | null;
    if (host) r = await this.json(["remote.py", "--find-replies", host, "-"], FIND_REPLIES_MS, query, signal);
    else {
      const run = await this.run(["-I", this.pollScript(), "--find-replies", "-", "--remote", ...extra],
                                 { input: query, timeoutMs: FIND_REPLIES_MS, env: this.env, signal });
      r = run.timedOut ? { ok: false, message: "timed out" } : afterMark(run);
    }
    if (r && !r.ok && r.message === "timed out") r = { ok: true, results: [], more: false, partial: true };
    return this.foundAnswer(r, host);
  }

  // (a search's answer, an SSH host's times on this computer's clock)
  private foundAnswer(r: Record<string, any> | null, host?: string): FindAnswer {
    if (!r || !r.ok) return { ok: false, results: [], more: false, message: String(r?.message ?? r?.error ?? "no answer"), projects: [], plans: [], memories: [] };
    // an SSH host's times on this computer's clock (as toLocalClock puts its status)
    const offset = host && typeof r.generatedAt === "number" ? Date.now() - r.generatedAt : 0;
    const list = <T>(v: unknown, key: string): T[] =>
      Array.isArray(v) ? v.map((x) => (Math.abs(offset) < 5000 || typeof x?.[key] !== "number" ? x : { ...x, [key]: x[key] + offset })) : [];
    return {
      ok: true, results: list<FoundChat>(r.results, "lastActive"), more: !!r.more, message: "",
      projects: list<FoundProject>(r.projects, "lastActive"), plans: list<FoundPlan>(r.plans, "updatedAt"), memories: list<FoundMemory>(r.memories, "updatedAt"),
      ...(r.partial ? { partial: true } : {}), ...(typeof r.leftOut === "string" ? { leftOut: r.leftOut } : {}),
    };
  }

  // The Recap tab's recap (week.py): read from the chats' transcripts (only
  // what they added since it last ran), and only when the tab asks
  async week(args: string[]): Promise<{ recap?: WeekRecap; error?: string }> {
    const r = await this.json(["week.py", ...args], 180000);
    if (!r || !r.ok) return { error: String(r?.error ?? r?.message ?? "no answer") };
    return { recap: r as WeekRecap };
  }

  // The Recap's How your limits changed (week.py --limits): read only while it's unfolded
  async limits(args: string[]): Promise<{ data?: LimitHistory; error?: string }> {
    const r = await this.json(["week.py", "--limits", ...args], 180000);
    if (!r || !r.ok) return { error: String(r?.error ?? r?.message ?? "no answer") };
    return { data: r as LimitHistory };
  }

  // The Monday recap (week.py --monday-recap): due once a week for whichever copy asks first
  // Whether the Recap keeps its history, how many chats Claude deleted are in it and how many of the
  // plan's windows that ended are kept with it, and the other agents' turns (old: those that go with the
  // history off); claude: this computer has Claude (week.py --history-status)
  async historyStatus(): Promise<HistoryStatus | null> {
    const r = await this.json(["week.py", "--history-status"], 60000);
    return r?.ok && typeof r.keep === "boolean"
      ? { keep: r.keep, deletedChats: Number(r.deletedChats) || 0, planWindows: Number(r.planWindows) || 0, agentTurns: Number(r.agentTurns) || 0, oldAgentTurns: Number(r.oldAgentTurns) || 0, claude: r.claude !== false }
      : null;
  }

  // Old chats (cleanup.py: the setting, what's stored, a run): its answer as it is (oldChats.ts reads it)
  cleanup(args: string[], timeoutMs = 30000): Promise<Record<string, any> | null> {
    return this.json(["cleanup.py", ...args], timeoutMs);
  }

  async mondayRecap(args: string[]): Promise<Record<string, any> | null> {
    return this.json(["week.py", "--monday-recap", ...args], 180000);
  }

  // The Projects tab's data (week.py --projects); folders: those other agents' chats ran in, whose projects it says too
  async projects(args: string[], folders: readonly string[] = []): Promise<{ data?: ProjectsData & ProjectFolders; error?: string }> {
    const r = await this.json(["week.py", "--projects", ...args, ...alsoFolders(folders)], 180000);
    if (r?.ok && Array.isArray(r.projects)) return { data: r as ProjectsData & ProjectFolders };
    return { error: String(r?.error ?? r?.message ?? "the helper gave no answer") };
  }

  // An SSH host's (or a container's) projects, read there (week.py --projects --on HOST)
  async hostProjects(host: string, folders: readonly string[] = []): Promise<{ data?: Omit<HostProjects, "busy"> & ProjectFolders; error?: string }> {
    const argv = ["week.py", "--projects", "--on", host];
    const r = await this.json([...argv, ...alsoFolders(folders)], 180000);
    if (r?.ok && Array.isArray(r.projects))
      return { data: { host, ok: true, error: String(r.error ?? ""), projects: r.projects as ProjectRow[], hidden: Number(r.hidden) || 0,
                       hiddenPaths: Array.isArray(r.hiddenPaths) ? r.hiddenPaths.filter((p: unknown) => typeof p === "string") : [],
                       ...(r.folders && typeof r.folders === "object" ? { folders: r.folders as Record<string, ProjectFolder> } : {}) } };
    return { error: String(r?.error ?? r?.message ?? "the helper gave no answer") };
  }

  // The Permissions tab's data (week.py --permissions)
  async perms(args: string[]): Promise<{ data?: PermsData; error?: string }> {
    const r = await this.json(["week.py", "--permissions", ...args], 180000);
    if (!r || !r.ok) return { error: String(r?.error ?? r?.message ?? "no answer") };
    return { data: r as PermsData };
  }

  // jump.py / remote.py actions; they print {"ok": bool, "message": str}. texts: your own words (a new chat's task, comments
  // on a plan) and a chat's, on its stdin (--stdin-texts), never in its command line, which every user of the computer
  // can read
  async action(scriptName: "jump.py" | "remote.py" | "talpy_den.py" | "week.py", args: string[], timeoutMs = 90000, texts?: ActionTexts,
               as?: QueuedAs): Promise<Answer> {
    const r = await this.withTexts([scriptName, ...args], timeoutMs, texts, undefined, as);
    if (!r) return { ok: false, message: "the helper gave no answer" };
    return {
      ok: !!r.ok,
      message: String(r.message ?? r.error ?? ""),
      ...(typeof r.command === "string" ? { command: r.command } : {}),
      ...(typeof r.file === "string" ? { file: r.file } : {}),
      ...(r.how === "resumed" || r.how === "typed" || r.how === "clipboard" ? { how: r.how } : {}),
      ...(typeof r.text === "string" ? { text: r.text } : {}),
      ...(typeof r.question === "string" ? { question: r.question } : {}),
      ...(r.ask === "vscode" ? { ask: r.ask } : {}),
      ...(typeof r.path === "string" ? { path: r.path } : {}),
      ...(typeof r.short === "string" ? { short: r.short } : {}),
      ...(typeof r.trusted === "boolean" ? { trusted: r.trusted } : {}),
      ...(typeof r.trustQuestion === "string" ? { trustQuestion: r.trustQuestion } : {}),
      ...(typeof r.waits === "string" ? { waits: r.waits } : {}),
      ...(Array.isArray(r.ended) ? { ended: r.ended.filter((e: unknown) => typeof e === "string") } : {}),
      ...(typeof r.notify === "boolean" ? { notify: r.notify } : {}),
      ...(r.turnRuns === true ? { turnRuns: true } : {}),
      ...(typeof r.refused === "string" ? { refused: r.refused } : {}),
      ...(r.maybe ? { maybe: true } : {}),
      ...(Array.isArray(r.devices) ? { devices: phoneDevices(r.devices) } : {}),
      ...(Array.isArray(r.on) ? { on: holders(r.on) } : {}),
    };
  }

  // Where a plan would go (--move-plan … --describe): what the question before it moves is made of
  async describeMove(scriptName: "jump.py" | "remote.py", args: string[]): Promise<{ answer: MoveAnswer | null; message: string }> {
    const r = await this.json([scriptName, ...args], 90000);
    if (!r?.ok) return { answer: null, message: String(r?.message ?? "the helper gave no answer") };
    const text = (v: unknown): string => (typeof v === "string" ? v : "");
    const choices = (Array.isArray(r.choices) ? r.choices : []).map((c) => ({ path: text(c?.path), short: text(c?.short) })).filter((c) => c.path);
    return { message: "", answer: {
      title: text(r.title), slug: text(r.slug), back: r.back === true, project: text(r.project), projectShort: text(r.projectShort), target: text(r.target),
      targetShort: text(r.targetShort), setting: text(r.setting), settingsFile: text(r.settingsFile), git: typeof r.git === "boolean" ? r.git : null,
      exists: r.exists === true, free: text(r.free), account: text(r.account), lost: r.lost === true, choices, default: text(r.default) } };
  }

  // accounts.py (the accounts on this computer, or host's through remote.py
  // --accounts): its whole answer
  async accounts(args: string[], host?: string, timeoutMs = 90000): Promise<Record<string, any>> {
    const argv = host ? ["remote.py", "--accounts", host, ...args] : ["accounts.py", ...args];
    return (await this.json(argv, timeoutMs)) ?? { ok: false, message: "the helper gave no answer" };
  }

  // The chat tab's helper (pane.py): a chat's conversation, a reply to it,
  // an answer to its permission prompt, its review; its whole answer (signal:
  // aborted, the helper ends: a tab's wait for news when the tab goes).
  // texts: your own words (a message, a note, a question's answers, a
  // commit's message), on its stdin (--stdin-texts), never in its command
  // line, which every user of the computer can read
  async pane(args: string[], timeoutMs = 90000, signal?: AbortSignal, texts?: PaneTexts): Promise<Record<string, any>> {
    return (await this.withTexts(["pane.py", ...args], timeoutMs, texts, signal)) ?? { ok: false, message: "the helper gave no answer" };
  }

  // A picture pasted in a chat's tab (base64 of type mime), saved where the
  // widget keeps pasted pictures (jump.py --save-image): its file, or why not
  async saveImage(mime: string, data: string): Promise<{ path?: string; message: string }> {
    const r = await this.json(["jump.py", "--save-image", mime], 30000, data);
    return r?.ok && typeof r.path === "string" ? { path: r.path, message: "" } : { message: String(r?.message ?? "the helper gave no answer") };
  }

  // A region of the screen you pick (jump.py --screenshot), saved as a picture; a
  // file dropped on a reply (jump.py --attach): a picture saved as one, a file named where it is
  async screenshot(): Promise<{ path?: string; message: string }> {
    const r = await this.json(["jump.py", "--screenshot"], 300000);
    return r?.ok && typeof r.path === "string" ? { path: r.path, message: "" } : { message: String(r?.message ?? "the helper gave no answer") };
  }

  // Dictation (dictate.py): --status, --start ID, --stop ID [--language L], --cancel ID, --get-model NAME
  async dictate(args: string[], timeoutMs = 30000): Promise<Record<string, any>> {
    return (await this.json(["dictate.py", ...args], timeoutMs)) ?? { ok: false, message: "the helper gave no answer" };
  }

  async attach(path: string): Promise<{ path?: string; picture?: boolean; message: string }> {
    const r = await this.json(["jump.py", "--attach", path], 30000);
    return r?.ok && typeof r.path === "string" ? { path: r.path, picture: r.picture === true, message: "" }
      : { message: String(r?.message ?? "the helper gave no answer") };
  }

  // A PNG to the clipboard (jump.py --copy-image)
  async copyImage(path: string): Promise<{ ok: boolean; message: string }> {
    const r = await this.json(["jump.py", "--copy-image", path], 15000);
    return { ok: !!r?.ok, message: String(r?.message ?? "the helper gave no answer") };
  }

  // Talpy Chat's watcher of an SSH host or a container (remote.py --watch HOST --as NAME): what changed
  // there, the moment it does (hostWatch.ts)
  async watchHost(args: string[], timeoutMs: number, signal?: AbortSignal): Promise<Record<string, any>> {
    return (await this.json(args, timeoutMs, undefined, signal)) ?? { ok: false, message: "the helper gave no answer" };
  }

  // That picture copied to an SSH host (remote.py --put-image): the copy's path there
  async putImage(host: string, path: string): Promise<{ path?: string; message: string }> {
    const r = await this.json(["remote.py", "--put-image", host, path], 120000);
    return r?.ok && typeof r.path === "string" ? { path: r.path, message: "" } : { message: String(r?.message ?? "the helper gave no answer") };
  }

  // What a chat changed (jump.py --changes --list): the files, with copies of
  // what they were before it (or before its last turn)
  async changes(chatId: string, profileDir: string, turn: boolean, extra: string[] = []): Promise<{ message: string; comparison?: Comparison }> {
    const args = ["jump.py", "--changes", chatId, ...(profileDir ? ["--profile", profileDir] : []), ...(turn ? ["--turn"] : []), "--list", ...extra];
    const r = await this.json(args, 60000);
    if (!r) return { message: "the helper gave no answer" };
    const message = String(r.message ?? r.error ?? "");
    return r.ok && isComparison(r.comparison) ? { message, comparison: r.comparison } : { message: message || "no answer" };
  }

  // theme: the sound theme when the desktop keeps it elsewhere (GNOME)
  sound(sound: string, volume: number, theme?: string): void {
    const args = ["-I", this.script("notify_sound.py"), sound, "--volume", String(volume)];
    if (theme) args.push("--theme", theme);
    void this.run(args, { timeoutMs: 30000, env: this.env });
  }

  /** A helper's JSON answer (its last line), as the ACP host asks remote.py where a host's or a container's agent
   * runs and what's installed there (MachineDeps.backendJson) */
  helperJson(argv: string[], timeoutMs: number): Promise<Record<string, any> | null> {
    return this.json(argv, timeoutMs);
  }

  // (talpy_den.py's stdin_texts)
  private withTexts(argv: string[], timeoutMs: number, texts?: Readonly<Record<string, string>>, signal?: AbortSignal, as?: QueuedAs): Promise<Record<string, any> | null> {
    const given = texts && Object.keys(texts).length ? JSON.stringify(texts) : undefined;
    return this.json(given ? [...argv, "--stdin-texts"] : argv, timeoutMs, given, signal, as);
  }

  private async json(argv: string[], timeoutMs: number, input?: string, signal?: AbortSignal, as?: QueuedAs): Promise<Record<string, any> | null> {
    const [name, ...args] = argv;
    // (the Clock setting's 12-hour clock: the times in a helper's words, "it starts at 2:30 PM")
    const env = onHour12() ? { ...this.env, TALPY_DEN_CLOCK: "12h" } : this.env;
    const r = await this.run(["-I", this.script(name), ...args], { timeoutMs, input, env, signal });
    if (r.spawnError) return { ok: false, message: noPaths(r.spawnError.message) };
    const may = mayHave(as ? [as] : args);
    if (r.timedOut) return may ? { ok: false, maybe: true, message: `It took too long: ${may}` } : { ok: false, message: "timed out" };
    try {
      return JSON.parse(r.stdout.trim().split("\n").pop() || "");
    } catch {
      const why = noPaths(lastLine(r.stderr));
      return may && !neverRan(r) ? { ok: false, maybe: true, message: `${why || "Talpy Den's helper gave no answer"}: ${may}` } : { ok: false, message: why || "the helper gave no answer" };
    }
  }
}
