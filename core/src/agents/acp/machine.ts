// Where a coding agent runs: this computer, or an SSH host or a container as remote.py names them (its place():
// "lab", "docker:web", "podman:box@lab"), and the command line that starts one there, its stdin and stdout piped
// (ACP over stdio), no terminal. A host's and a container's line is remote.py's --agent-line: ssh -T, or the
// engine's exec -i (over ssh for a host's container), as Talpy Den's other work there goes.

import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { absolutePath } from "../../platform/linux/searchPath";
import { hostWhere, shellQuote } from "../../shared/model";
import { commandLine, nodeDir } from "./registry";

export type Machine = { kind: "here" } | { kind: "remote"; ident: string }; // ident: an SSH host or a container id as remote.py's place() reads it

export const HERE: Machine = Object.freeze({ kind: "here" });

/** A machine as a key: "" here, else its ident */
export function machineKey(m: Machine): string {
  return m.kind === "here" ? "" : m.ident;
}

export function machineOf(key: string): Machine {
  return key ? { kind: "remote", ident: key } : HERE;
}

// What a machine's lines need: this process's env (the agent's here; ssh's or the engine's for one there), and
// Backend.json (claudeCode/backend.ts) for remote.py
export interface MachineDeps {
  env: Readonly<NodeJS.ProcessEnv>;
  backendJson(argv: string[], timeoutMs: number): Promise<unknown>;
}

// remote.py's AGENT_MARK: a line the sh of an agent's line there prints before the agent starts, why it can't (its
// start fails with the rest of it)
export const AGENT_MARK = "@@talpy-den-agent@@";
// remote.py's AGENT_NOTE: a line that sh prints before the agent starts, of what the core logs ("no-records": no
// folder there is only yours, so no record of the agent is kept there)
export const AGENT_NOTE = "@@talpy-den-note@@";

// An agent process's token there (remote.py's AGENT_TOKEN: it names that process's record there), and how many a line
// ends first, at most (AGENT_ENDED_MAX); left.ts keeps those whose end wasn't seen
export const TOKEN = /^[0-9a-f]{32}$/;
export const ENDED_MAX = 16;
// remote.py's AGENT_END_WAIT and a second: how much longer a start that ends those first may take there
export const END_WAIT_MS = 11000;

// remote.py's worst for an agent's line: a container's state and user asked (CONTAINER_STATE_TIMEOUT, 15 s), and 10 s to
// spare for Python (and ssh, for a host's container) to start
export const AGENT_LINE_MS = 25000;

// Folders under HOME that agents and Node get installed in, in the order they come after PATH: agents' installers'
// (npm's user prefix, Bun's, OpenCode's), then Node's version managers' (Volta's, fnm's default, each nvm version's:
// their own PATH is set in ~/.bashrc, which Talpy Den's service never reads; nvm's versions newest first, by number,
// so a node or npx by name is the newest). An agent is looked for there after PATH, and runs with them after PATH
// (its node, npx). remote.py's AGENT_DIRS is the same list, for a host and a container (a test keeps the two equal).
export const AGENT_DIRS: readonly string[] = Object.freeze([
  ".local/bin",
  ".npm-global/bin",
  ".bun/bin",
  ".opencode/bin",
  ".volta/bin",
  ".local/share/fnm/aliases/default/bin",
  ".nvm/versions/node/*/bin",
]);

// remote.py's AGENT_PATH, the same (a test keeps the two equal): first in a command's sh on a host or in a container,
// so a command there is found as an agent's start finds it (a sign-in's terminal there), with no SSH agent's socket and
// no X display a shared connection may carry: the PATH the login sets in ~/.profile (read in a subshell, its output
// dropped), then AGENT_DIRS there, nvm's versions newest first
const NVM_VERSIONS = AGENT_DIRS[AGENT_DIRS.length - 1].split("/*/")[0];
// (its PATH part alone: what an install's terminal on this computer runs first, so npm and the like are found as an
// agent's start finds them there; your own variables kept)
const DIRS_PATH =
  "for td_dir in" + AGENT_DIRS.slice(0, -1).map((d) => ' "$HOME"/' + d).join("") + "; do " +
  '[ -d "$td_dir" ] && PATH=$PATH:$td_dir; done; ' +
  'for td_v in $(ls -1 "$HOME"/' + NVM_VERSIONS + " 2>/dev/null | grep -E '^v[0-9]+\\.[0-9]+\\.[0-9]+$' " +
  "| sort -t. -k1.2,1nr -k2,2nr -k3,3nr); do " +
  'td_dir="$HOME"/' + NVM_VERSIONS + '/$td_v/bin; [ -d "$td_dir" ] && PATH=$PATH:$td_dir; done; ' +
  "export PATH; ";
export const LOGIN_PATH =
  'td_login=$(. ~/.profile >/dev/null 2>&1 </dev/null; printf %s "$PATH"); ' +
  '[ -n "$td_login" ] && PATH=$td_login; ' + DIRS_PATH;
/** The PATH an agent is looked for on on this computer (find.ts searchHere), as a sh's: Talpy Den's own (path: its folders
 * by their whole path), then AGENT_DIRS; ~/.profile's part in neither */
export const ownPath = (path: string): string => `PATH=${shellQuote(path.split(":").filter((d) => isAbsolute(d)).join(":"))}; ${DIRS_PATH}`;
export const AGENT_PATH = "unset SSH_AUTH_SOCK DISPLAY XAUTHORITY; " + LOGIN_PATH;

/** A command for the terminal of a VS Code window's own host or container, which opens in the window's folder: in a
 * subshell (the terminal's own shell stays where it is, with its variables) that starts in the home folder, as an
 * agent's process and ssh's line do (npx runs a package's copy in the folder it's in, and reads its .npmrc), on
 * AGENT_PATH */
export function lineInWindow(command: string): string {
  return `(cd || exit; ${AGENT_PATH}${command})`;
}

/** AGENT_DIRS under home that are there, in order (one with a `*`: each version there, vX.Y.Z, newest first) */
export async function agentDirs(home: string): Promise<string[]> {
  const each = await Promise.all(
    AGENT_DIRS.map(async (d) => {
      const star = d.indexOf("*");
      if (star < 0) return [join(home, d)];
      const parent = join(home, d.slice(0, star));
      const names = await readdir(parent).catch(() => [] as string[]);
      return newestFirst(names).map((name) => join(parent, name, d.slice(star + 1)));
    }),
  );
  const dirs = each.flat();
  const there = await Promise.all(dirs.map((d) => stat(d).then((s) => s.isDirectory(), () => false)));
  return dirs.filter((_, i) => there[i]);
}

/** The names that are versions (vX.Y.Z), newest first, by number (remote.py's AGENT_PATH sorts them the same) */
function newestFirst(names: string[]): string[] {
  const version = (n: string) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(n)?.slice(1).map(Number);
  return names
    .map((n) => [n, version(n)] as const)
    .filter((x): x is readonly [string, number[]] => !!x[1])
    .sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])
    .map(([n]) => n);
}

/** The home folder of env (its HOME, else this process's) */
export function homeOf(env: Readonly<NodeJS.ProcessEnv>): string {
  return env.HOME && isAbsolute(env.HOME) ? env.HOME : homedir();
}

// An agent's own keys, by name (the variables its sign-in methods name), that a line on a host or in a container reads
// from the login's ~/.profile there: at most remote.py's AGENT_VARS_MAX, each a variable's name
const PROFILE_VARS_MAX = 16;
const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// The shell's own variables, which an agent's key never names, nor the line's own (td_*): the line sets and unsets
// those (remote.py AGENT_SHELL_VARS, the same list)
export const SHELL_VARS: readonly string[] = ["PATH", "HOME", "IFS", "ENV", "PS1", "PS2", "PS3", "PS4", "OPTIND", "PWD", "OLDPWD", "SHELL", "CDPATH"];
const keyName = (n: string) => VAR_NAME.test(n) && !n.startsWith("td_") && !SHELL_VARS.includes(n);

/** What a line has besides argv and its overrides: profileVars, an agent's own keys there by name (a host's and a
 * container's: remote.py's --agent-line reads them from ~/.profile there, never on a command line); secretEnv, a key
 * of Talpy Den's own (a model server's): here in the agent's environment, there on the line's input; config, a file
 * the agent reads there (OpenCode's config for a model server: the line writes it in
 * ~/.local/state/talpy-den/agents, from its input; here its caller writes it) */
export interface LineMore {
  profileVars?: readonly string[];
  secretEnv?: Readonly<Record<string, string>>;
  ended?: readonly string[]; // (the tokens of processes there to end first: left.ts LeftThere's)
  config?: { name: string; text: string };
}

// A key's variable remote.py --stdin-env takes (its AGENT_STDIN_ENV), and a config file's name in
// ~/.local/state/talpy-den/agents (its AGENT_CONFIG_PATH's)
const KEY_NAME = /^[A-Z_][A-Z0-9_]*$/;
const CONFIG_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const NOT_FOR_STDIN: readonly string[] = ["SSH_AUTH_SOCK", "DISPLAY", "XAUTHORITY"]; // (remote.py's AGENT_UNSET)

/** The argv that runs `argv` with env's overrides on m, stdin/stdout piped, no tty, as commandLine says (a command in
 * a Node version manager's folder: that folder first on PATH, registry.ts nodeDir). Here: argv itself, in this process's env (sessionEnv) with the
 * overrides and secretEnv, its PATH followed by agentDirs (as remote.py's --agent-line has it on a host: an npx under
 * nvm is found). On a host or in a container the overrides go into the command there (`env K=V …`, remote.py's
 * --agent-line runs it on the PATH an agent is found on there, with profileVars from the login there), which is in
 * ssh's (or the engine's) argv here and sh's there, so in `ps` on both: they're for settings that aren't secret
 * (OLLAMA_HOST). A secret, such as a model server's key, never goes this way: a line there with secretEnv (one key at
 * most) names its variable (--stdin-env), and input is what goes on the line's input first: the key's line, then the
 * config's (more.config: --config-file, its text one line of base64), which remote.py's sh reads before anything else
 * does, the key set in the agent's environment alone. A line there has a token (remote.py's: its record there), and
 * ends the processes of more.ended there before its agent starts. */
export async function runLine(
  m: Machine,
  argv: string[],
  env: Record<string, string>,
  deps: MachineDeps,
  more: LineMore = {},
): Promise<{ file: string; args: string[]; env: NodeJS.ProcessEnv; token?: string; input?: string }> {
  if (!argv.length) throw new Error("No command to run.");
  if (m.kind === "here") {
    const dir = nodeDir(argv);
    const onPath = (deps.env.PATH ?? "").split(":");
    const dirs = (await agentDirs(homeOf(deps.env))).filter((d) => d !== dir && !onPath.includes(d));
    const PATH = [dir, deps.env.PATH ?? "", ...dirs].filter(Boolean).join(":");
    const all: NodeJS.ProcessEnv = { ...sessionEnv(deps.env), ...(PATH ? { PATH } : {}), ...env, ...more.secretEnv };
    return { file: argv[0], args: argv.slice(1), env: { ...all, PATH: absolutePath(all.PATH, all.HOME) } };
  }
  const secret = Object.entries(more.secretEnv ?? {});
  const cant = `Talpy Den can't pass a key to an agent ${hostWhere(m.ident)}.`;
  if (secret.length > 1 || secret.some(([k, v]) => !KEY_NAME.test(k) || NOT_FOR_STDIN.includes(k) || /[\0\r\n]/.test(v))) throw new Error(cant);
  if (more.config && !CONFIG_NAME.test(more.config.name)) throw new Error(`Talpy Den can't pass the agent its settings ${hostWhere(m.ident)}.`);
  const vars = [...new Set(more.profileVars ?? [])].filter(keyName).slice(0, PROFILE_VARS_MAX);
  const ended = [...new Set(more.ended ?? [])].filter((t) => TOKEN.test(t)).slice(-ENDED_MAX);
  const input = [...secret.map(([, v]) => v), ...(more.config ? [Buffer.from(more.config.text, "utf8").toString("base64")] : [])];
  const r = (await deps.backendJson(
    ["remote.py", "--agent-line", m.ident, commandLine(argv, env), ...vars, ...(ended.length ? ["--end", ...ended] : []),
     ...(secret.length ? ["--stdin-env", secret[0][0]] : []), ...(more.config ? ["--config-file", `~/.local/state/talpy-den/agents/${more.config.name}`] : [])],
    AGENT_LINE_MS,
  )) as Answer;
  const line: unknown = r?.argv;
  if (!Array.isArray(line) || !line.length || !line.every((w) => typeof w === "string")) {
    throw new Error(answerError(r, m.ident));
  }
  const token = typeof r?.token === "string" && TOKEN.test(r.token) ? r.token : undefined;
  const out = { file: line[0], args: line.slice(1), env: { ...sessionEnv(deps.env), PATH: absolutePath(deps.env.PATH, deps.env.HOME) }, ...(token ? { token } : {}) };
  // (the key: not enumerable, so a line logged or inspected whole never shows it)
  if (input.length) Object.defineProperty(out, "input", { value: input.map((l) => l + "\n").join(""), enumerable: false });
  return out as typeof out & { input?: string };
}

// What an agent's process gets of env (the session's, as the core has it): all of it, as any program you run does (an
// agent reads its own keys, settings, PATH and proxies there), but Talpy Den's own variables (TALPY_…) and VS Code's
// and Electron's, the two helperEnv keeps for the Python helpers too (VSCODE_EXTENSIONS, VSCODE_PORTABLE). A model
// server's key is only ever an agent's override, its own: no agent gets another's.
const NOT_THE_SESSIONS = /^(TALPY_|VSCODE_|ELECTRON_)|^APPLICATION_INSIGHTS_NO_DIAGNOSTIC_CHANNEL$/;
function sessionEnv(env: Readonly<NodeJS.ProcessEnv>): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!NOT_THE_SESSIONS.test(k)) kept[k] = v;
  return kept;
}

type Answer = Record<string, unknown> | null | undefined;

/** Why remote.py gave no answer for ident: its own message, else that it gave none */
export function answerError(r: Answer, ident: string): string {
  const said = r?.message || r?.error;
  return typeof said === "string" && said ? said : `${ident}: no answer from the SSH helper`;
}
