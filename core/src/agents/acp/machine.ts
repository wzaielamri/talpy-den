// Where a coding agent runs: this computer, or an SSH host or a container as remote.py names them (its place():
// "lab", "docker:web", "podman:box@lab"), and the command line that starts one there, its stdin and stdout piped
// (ACP over stdio), no terminal. A host's and a container's line is remote.py's --agent-line: ssh -T, or the
// engine's exec -i (over ssh for a host's container), as Talpy Den's other work there goes.

import { commandDir, commandLine } from "./registry";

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

const LINE_MS = 15000;

/** The argv that runs `argv` with env's overrides on m, stdin/stdout piped, no tty, as commandLine says (a command
 * named by its path with its folder first on PATH). Here: argv itself, in this process's env with the overrides. On
 * a host or in a container the overrides go into the command there (`env K=V …`, remote.py's --agent-line runs it
 * on the PATH an agent is found on there), which is in ssh's (or the engine's) argv here and sh's there, so in `ps`
 * on both: they're for settings that aren't secret (OLLAMA_HOST). A secret, such as a model server's key, never goes
 * this way. */
export async function runLine(
  m: Machine,
  argv: string[],
  env: Record<string, string>,
  deps: MachineDeps,
): Promise<{ file: string; args: string[]; env: NodeJS.ProcessEnv }> {
  if (!argv.length) throw new Error("No command to run.");
  if (m.kind === "here") {
    const dir = commandDir(argv);
    const path = dir ? { PATH: deps.env.PATH ? `${dir}:${deps.env.PATH}` : dir } : {};
    return { file: argv[0], args: argv.slice(1), env: { ...deps.env, ...path, ...env } };
  }
  const r = (await deps.backendJson(["remote.py", "--agent-line", m.ident, commandLine(argv, env)], LINE_MS)) as Answer;
  const line: unknown = r?.argv;
  if (!Array.isArray(line) || !line.length || !line.every((w) => typeof w === "string")) {
    throw new Error(answerError(r, m.ident));
  }
  return { file: line[0], args: line.slice(1), env: { ...deps.env } };
}

type Answer = Record<string, unknown> | null | undefined;

/** Why remote.py gave no answer for ident: its own message, else that it gave none */
export function answerError(r: Answer, ident: string): string {
  const said = r?.message || r?.error;
  return typeof said === "string" && said ? said : `${ident}: no answer from the SSH helper`;
}
