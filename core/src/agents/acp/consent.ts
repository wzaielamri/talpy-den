// Your yeses to the agent commands Talpy Den asks about before it runs them: a package runner's launch (npx, uvx: they
// fetch the agent's package and run it), for an agent at a version; environment overrides that change how programs
// start (RISKY_ENV: PATH, LD_PRELOAD, NODE_OPTIONS, a proxy…), by name; and a found command that may not be the agent
// (find.ts askFirst: a name other programs use too, or found outside the agents' folders), for an agent at that path.
// Your own command with no such override needs none. One small file in Talpy Den's state folder,
// $XDG_STATE_HOME/talpy-den/agent-consent.json, 0600 ({"yes": [{agent, version, kind, env, path?}]}), read at each
// question: another core's yes counts at once. A file that can't be read, or isn't one of these, holds no yes (a yes
// is never assumed); a yes written over it replaces it.

import { createHash } from "node:crypto";
import type { Launch } from "./registry";
import { readObjectFile, updateObjectFile } from "../../app/stateFile";

export { CONSENT_FILE } from "./recordsPath";
export const RISKY_ENV = /^(PATH|LD_.*|DYLD_.*|NODE_OPTIONS|PYTHON.*|.*_PROXY|.*_proxy)$/;
const KEPT = 500; // yeses kept, the newest

interface Yes {
  agent: string; // the registry id
  version: string;
  kind: Launch["kind"];
  env: string[]; // the environment overrides' names it covers
  path?: string; // a found command's (kind "own"): the path its yes is for, whatever the agent's version
}

/** A yes as the Permissions tab lists it: id, made of all it's for (never its place in the file) */
export interface ListedYes extends Readonly<Yes> {
  readonly id: string;
}

function idOf(y: Yes): string {
  return createHash("sha256").update(JSON.stringify([y.agent, y.version, y.kind, y.env, y.path ?? null])).digest("hex").slice(0, 12);
}

const KINDS: readonly string[] = ["own", "npx", "uvx", "custom"];

// The yeses a file's object holds (anything else in it isn't one)
function yesesOf(values: Record<string, unknown>): Yes[] {
  const list = values.yes;
  if (!Array.isArray(list)) return [];
  return list.flatMap((v) => {
    if (!v || typeof v !== "object") return [];
    const { agent, version, kind, env, path } = v as Record<string, unknown>;
    if (typeof agent !== "string" || typeof version !== "string" || typeof kind !== "string" || !KINDS.includes(kind)) return [];
    const names = Array.isArray(env) ? env.filter((e): e is string => typeof e === "string") : [];
    return [{ agent, version, kind: kind as Launch["kind"], env: names, ...(kind === "own" && typeof path === "string" && path ? { path } : {}) }];
  });
}

export class Consent {
  constructor(private readonly file: string) {}

  /** Whether a launch of this kind of the agent at this version, with these environment overrides, may run: one that
   * needs no yes (an installed or your own command, no risky override), or one your yes covers (the same agent,
   * version and kind, and each risky override's name) */
  allowed(agentId: string, version: string, kind: Launch["kind"], envKeys: string[]): boolean {
    const risky = envKeys.filter((k) => RISKY_ENV.test(k));
    if (kind !== "npx" && kind !== "uvx" && !risky.length) return true;
    const read = readObjectFile(this.file);
    if (read.problem !== null) return false;
    const yes = yesesOf(read.values).find((y) => y.agent === agentId && y.version === version && y.kind === kind && !y.path);
    return !!yes && risky.every((k) => yes.env.includes(k));
  }

  /** Whether the agent's command found at path may start (find.ts askFirst's: your yes to it there) */
  commandAllowed(agentId: string, path: string): boolean {
    const read = readObjectFile(this.file);
    return read.problem === null && yesesOf(read.values).some((y) => y.agent === agentId && y.kind === "own" && y.path === path);
  }

  /** Your yes to the agent's command found at path, kept. Throws when the file can't be written */
  allowCommand(agentId: string, path: string): void {
    this.change((yeses) => [...yeses.filter((y) => !(y.agent === agentId && y.kind === "own" && y.path === path)),
      { agent: agentId, version: "", kind: "own", env: [], path }]);
  }

  /** Your yes to it, kept (with the names of overrides a yes to it had before). Throws when the file can't be written */
  allow(agentId: string, version: string, kind: Launch["kind"], envKeys: string[]): void {
    this.change((yeses) => {
      const same = (y: Yes) => y.agent === agentId && y.version === version && y.kind === kind && !y.path;
      const env = [...new Set([...(yeses.find(same)?.env ?? []), ...envKeys])].sort();
      return [...yeses.filter((y) => !same(y)), { agent: agentId, version, kind, env }];
    });
  }

  /** Your yes to the agent's launch of this kind (npx, uvx) taken back, at any version: its other yeses (a command
   * found, environment overrides of its other launches) kept. Throws when the file can't be written */
  revokeLaunch(agentId: string, kind: "npx" | "uvx"): void {
    this.change((yeses) => yeses.filter((y) => !(y.agent === agentId && y.kind === kind && !y.path)));
  }

  /** Your yeses that let something start, as they were given: not one that covers nothing Talpy Den asks about (your own
   * command with no risky override) */
  list(): ListedYes[] {
    const read = readObjectFile(this.file);
    if (read.problem !== null) return [];
    return yesesOf(read.values)
      .filter((y) => y.path || y.kind === "npx" || y.kind === "uvx" || y.env.some((k) => RISKY_ENV.test(k)))
      .map((y) => ({ ...y, id: idOf(y) }));
  }

  /** The yes of this id (list's) taken back, the others kept; false: there's none (any more), nothing written. Throws
   * when the file can't be written */
  revoke(id: string): boolean {
    if (!this.list().some((y) => y.id === id)) return false;
    this.change((yeses) => yeses.filter((y) => idOf(y) !== id));
    return true;
  }

  private change(apply: (yeses: Yes[]) => Yes[]): void {
    // (a file that isn't one of these holds no yes: written over)
    updateObjectFile(this.file, (current) => ({ ...current, yes: apply(yesesOf(current)).slice(-KEPT) }), () => undefined);
  }
}
