// Signing in to a coding agent: what its initialize answer offers (authMethods), as the actions Talpy Den shows on the
// agent's group, and what it says of its sign-in (auth/status), for display only. Talpy Den never stores an agent's
// login: each agent keeps its own, as it would in a terminal; nor a key: an env action only says what to set.
// - An agent's own method (authenticate {methodId}: the agent signs in itself, its browser opening) here; on a host or
//   in a container its browser would open there, so it's the agent's own command in a terminal there instead, one
//   for all of them ("Sign in on lab in a terminal"; a container's: "in web"): its command without its ACP arguments
//   (its sign-in asks there), or, where nothing comes off (an ACP adapter, your own command), a login shell there to
//   sign in by hand.
// - A terminal method: the agent's command with the method's arguments, the launch's environment and the method's
//   (which wins: ACP's terminal auth), run in a terminal on the machine. Never a chat's environment overrides (a
//   model server's key): only the launch's.
// - An env_var method (not in ACP's stable schema; some agents send it): the variables to set.
// - auth/status: the agent's state (signed in, not, or not known) and its account's label (the one in use: its email,
//   else its name, else its label). The label is for display only: never logged, never in a message that may be.
// An agent's strings (a method's name, an account's) are made one line and cut.

import type * as acp from "@agentclientprotocol/sdk";
import { hostWhere, UNSEEN_CHARS } from "../../shared/model";
import { cut, isId, LINE_CHARS, MAX_LIST } from "./chat";
import type { Machine } from "./machine";
import { commandLine, type Launch } from "./registry";

// agent: the agent signs in itself (authenticate {methodId}: it opens the browser); terminal: its command with the
// method's arguments, run in a terminal on the machine, then the agent starts again; env: a variable to set first
// (Talpy Den never stores it)
export type AuthAction =
  | { kind: "agent"; methodId: string; label: string }
  | { kind: "terminal"; methodId: string; label: string; argv: string[]; env: Record<string, string>; shown: string }
  | { kind: "env"; methodId: string; label: string; vars: string[] };

// What an agent says of its sign-in: signed in (or none needed), not, or not known (null); the account in use's label,
// for display only (never logged)
export interface AuthState {
  signedIn: boolean | null;
  label: string | null;
}

// A link an agent asks to open as it signs in (an elicitation of no chat: its device code's page), its message with it;
// over, once that sign-in ended (done, timed out): an Open after it opens nothing
export interface SignInLink {
  message: string;
  url: string;
  over?: Promise<unknown>;
}

export const UNKNOWN_AUTH: Readonly<AuthState> = Object.freeze({ signedIn: null, label: null });

// A variable's name, as a shell's `env NAME=value` takes it
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// A login shell on the machine, to sign in by hand there
const LOGIN_SHELL: readonly string[] = ["sh", "-c", 'exec "${SHELL:-/bin/sh}" -l'];

/** The ways to sign in an agent's initialize answer offers, in its order, as actions for a launch of it on machine;
 * read defensively: a method that isn't one (no id, arguments that aren't words, a variable's name that isn't one, a
 * type Talpy Den doesn't know) is left out */
export function authActions(init: acp.InitializeResponse, launch: Launch, machine: Machine): AuthAction[] {
  const methods = objectOf(init)?.authMethods;
  if (!Array.isArray(methods)) return [];
  const out: AuthAction[] = [];
  let there = false; // (an agent's own method on a host or in a container: one terminal for them all)
  for (const m of methods.slice(0, MAX_LIST)) {
    const method = objectOf(m);
    // (its id goes back to the agent: one too long is left out, never cut)
    if (!method || !isId(method.id) || !method.id) continue;
    const id: string = method.id;
    const label = oneLine(typeof method.name === "string" && oneLine(method.name) ? method.name : id);
    const type = method.type ?? "agent"; // (none: the agent's own, as ACP has it)
    if (type === "agent") {
      if (machine.kind === "here") out.push({ kind: "agent", methodId: id, label });
      else if (!there) {
        there = true;
        out.push(terminalOf(id, `Sign in ${hostWhere(machine.ident)} in a terminal`, ownCli(launch) ?? [...LOGIN_SHELL], { ...launch.env }));
      }
    } else if (type === "terminal") {
      const args = method.args === undefined ? [] : wordsOf(method.args);
      const env = method.env === undefined ? {} : envOf(method.env);
      if (args && env) out.push(terminalOf(id, label, [...launch.argv, ...args], { ...launch.env, ...env }));
    } else if (type === "env_var") {
      const vars = Array.isArray(method.vars) ? method.vars.slice(0, MAX_LIST).map((v: unknown) => objectOf(v)?.name) : [];
      const names = [...new Set(vars.filter((n: unknown): n is string => typeof n === "string" && ENV_NAME.test(n)))];
      if (names.length) out.push({ kind: "env", methodId: id, label, vars: names });
    }
  }
  return out;
}

/** The variables the agent's ways to sign in name (its env actions'), each once, in their order: its own keys, which a
 * start of it on a host or in a container reads from ~/.profile there */
export function keyNamesOf(actions: readonly AuthAction[]): string[] {
  return [...new Set(actions.flatMap((a) => (a.kind === "env" ? a.vars : [])))];
}

/** What an auth/status answer (or an auth/status_update) says, read defensively; null when it isn't one */
export function authStateOf(r: unknown): AuthState | null {
  const answer = objectOf(r);
  if (!answer) return null;
  const state = answer.state;
  const signedIn = state === "authenticated" || state === "not_required" ? true : state === "unauthenticated" ? false : null;
  const accounts = (Array.isArray(answer.accounts) ? answer.accounts.slice(0, MAX_LIST) : []).flatMap((a: unknown) => {
    const account = objectOf(a);
    return account ? [account] : [];
  });
  const account = accounts.find((a) => a.active === true) ?? accounts[0];
  const shown = account ? [account.email, account.name, account.label].find((v) => typeof v === "string" && oneLine(v)) : undefined;
  return { signedIn, label: typeof shown === "string" ? oneLine(shown) : null };
}

function terminalOf(methodId: string, label: string, argv: string[], env: Record<string, string>): Extract<AuthAction, { kind: "terminal" }> {
  return { kind: "terminal", methodId, label, argv, env, shown: commandLine(argv, env) };
}

// Where an agent keeps an API key itself, by the agent and its way to sign in with one, as its own docs and source have
// it (nothing says so over ACP): what to do, said before that way is taken; own: in its own command, which a terminal
// can open
const KEY_STEPS: Readonly<Record<string, { methodId: string; how: string; own: boolean }>> = {
  "acp:gemini": { methodId: "gemini-api-key", own: true,
    how: "Run gemini in a terminal once, type /auth, choose Use Gemini API key and paste it. Gemini CLI keeps it in your keychain, and Talpy Den's chats use it. Or set GEMINI_API_KEY" },
  "acp:codex-acp": { methodId: "api-key", own: false,
    how: "Codex can keep a key itself: in a terminal, pipe it to codex login --with-api-key, and Talpy Den's chats use it. Or set CODEX_API_KEY or OPENAI_API_KEY" },
};

/** What to do first for an agent's sign-in with an API key, and its own command in a terminal, where the key goes there
 * (launchOf: how it starts); undefined: another way to sign in, or an agent whose own place for a key isn't known */
export function keyStepOf(agent: string, a: AuthAction, launchOf: () => Launch | undefined): { how: string; own: Extract<AuthAction, { kind: "terminal" }> | null } | undefined {
  const step = Object.hasOwn(KEY_STEPS, agent) ? KEY_STEPS[agent] : undefined;
  if (!step || a.kind !== "agent" || a.methodId !== step.methodId) return undefined;
  const launch = step.own ? launchOf() : undefined, argv = launch && ownCli(launch);
  return { how: step.how, own: launch && argv ? terminalOf(a.methodId, a.label, argv, { ...launch.env }) : null };
}

// The agent's own command without its ACP arguments (its own command alone; a package runner's run of its package),
// null when nothing comes off (an ACP adapter, whose command speaks only ACP; your own command, whose arguments
// aren't known)
function ownCli(launch: Launch): string[] | null {
  const keep = launch.kind === "own" ? 1 : launch.kind === "npx" ? 3 : launch.kind === "uvx" ? 2 : launch.argv.length;
  return launch.argv.length > keep ? launch.argv.slice(0, keep) : null;
}

// Words, or null when any isn't one
function wordsOf(v: unknown): string[] | null {
  return Array.isArray(v) && v.length <= MAX_LIST && v.every((w) => typeof w === "string") ? [...v] : null;
}

// Variables (names a shell takes, values words), or null
function envOf(v: unknown): Record<string, string> | null {
  const env = objectOf(v);
  if (!env) return null;
  const entries = Object.entries(env);
  return entries.length <= MAX_LIST && entries.every(([k, value]) => ENV_NAME.test(k) && typeof value === "string") ? Object.fromEntries(entries) : null;
}

// An agent's string as one line: what breaks a line, or reorders, hides or blanks out text (UNSEEN_CHARS), a space;
// spaces made one; cut
function oneLine(s: string): string {
  return cut(s.replace(UNSEEN_CHARS, " ").replace(/\s+/g, " ").trim(), LINE_CHARS);
}

function objectOf(v: unknown): Record<string, any> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : null;
}
