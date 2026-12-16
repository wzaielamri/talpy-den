// Where a coding agent runs: this computer, or an SSH host or a container as remote.py names them (its place():
// "lab", "docker:web", "podman:box@lab"), and the command line that starts one there, its stdin and stdout piped
// (ACP over stdio), no terminal. A host's and a container's line is remote.py's --agent-line: ssh -T, or the
// engine's exec -i (over ssh for a host's container), as Talpy Den's other work there goes.

import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { absolutePath } from "../../platform/linux/searchPath";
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

// remote.py's worst: a container's user asked first (CONTAINER_STATE_TIMEOUT, 15 s), and 10 s to spare for Python
// (and ssh, for a host's container) to start
const LINE_MS = 25000;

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

/** The argv that runs `argv` with env's overrides on m, stdin/stdout piped, no tty, as commandLine says (a command
 * named by its path with its folder first on PATH). Here: argv itself, in this process's env (sessionEnv) with the
 * overrides, its PATH followed by agentDirs (as remote.py's --agent-line has it on a host: an npx under nvm is found). On a host or
 * in a container the overrides go into the command there (`env K=V …`, remote.py's --agent-line runs it on the PATH
 * an agent is found on there), which is in ssh's (or the engine's) argv here and sh's there, so in `ps` on both:
 * they're for settings that aren't secret (OLLAMA_HOST). A secret, such as a model server's key, never goes this
 * way. */
export async function runLine(
  m: Machine,
  argv: string[],
  env: Record<string, string>,
  deps: MachineDeps,
): Promise<{ file: string; args: string[]; env: NodeJS.ProcessEnv }> {
  if (!argv.length) throw new Error("No command to run.");
  if (m.kind === "here") {
    const dir = nodeDir(argv);
    const onPath = (deps.env.PATH ?? "").split(":");
    const more = (await agentDirs(homeOf(deps.env))).filter((d) => d !== dir && !onPath.includes(d));
    const PATH = [dir, deps.env.PATH ?? "", ...more].filter(Boolean).join(":");
    const all: NodeJS.ProcessEnv = { ...sessionEnv(deps.env), ...(PATH ? { PATH } : {}), ...env };
    return { file: argv[0], args: argv.slice(1), env: { ...all, PATH: absolutePath(all.PATH, all.HOME) } };
  }
  const r = (await deps.backendJson(["remote.py", "--agent-line", m.ident, commandLine(argv, env)], LINE_MS)) as Answer;
  const line: unknown = r?.argv;
  if (!Array.isArray(line) || !line.length || !line.every((w) => typeof w === "string")) {
    throw new Error(answerError(r, m.ident));
  }
  return { file: line[0], args: line.slice(1), env: { ...sessionEnv(deps.env), PATH: absolutePath(deps.env.PATH, deps.env.HOME) } };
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
