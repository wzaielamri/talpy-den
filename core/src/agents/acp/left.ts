// The agent processes on hosts and in containers whose end there the core hasn't seen (by their lines' tokens,
// remote.py's: each names its record there), so the next start there ends them first (remote.py's --end): a
// connection that went without a word may leave one running there, with its keys, as sshd there hasn't noticed.
// - One file in Talpy Den's state folder, $XDG_STATE_HOME/talpy-den/agents-left.json (0600, its folder made 0700; each
//   write a temp file renamed over it, the file read again first: updateObjectFile), shared by every core that runs
//   agents (the app's service, a VS Code window's own), so a host let go of, a core restarted, or one that crashed
//   forgets none. It holds machines, tokens and owners (a core's pid and start time, its boot, pid namespace and
//   computer's name), never a key: a token is no secret (it shows in ps here and there).
// - A line's token is written before its line starts (begin), as this core's and in flight; it's lost once its ssh
//   (or engine) exits 255 or by a signal (its end there wasn't seen), and goes once it exits with the remote's own
//   status (done), or once a start that named it worked (ended).
// - Ended by the next start on its machine (of): any core's lost ones; those in flight whose core no longer runs (it
//   crashed or was killed); this core's own in flight whose process here is gone. Never one in flight of another
//   core that runs: that core's line may still work. A core it can't tell about (another computer's, another pid
//   namespace's) runs, as far as this one knows.
// - Kept: ENTRIES_PER_MACHINE a machine (the newest), MACHINES_MAX machines, KEPT_DAYS days (by then sshd there has
//   ended what a connection that went left). A file larger than LEFT_FILE_MAX, or that isn't one, holds none (a write
//   replaces it); one that can't be written: the lost ones are kept here, in memory, its cause logged once.

import * as fs from "node:fs";
import { hostname } from "node:os";
import { readObjectFile, updateObjectFile } from "../../app/stateFile";
import { ENDED_MAX, TOKEN } from "./machine";

export const LEFT_FILE = "agents-left.json";
export const LEFT_FILE_MAX = 256 * 1024;
export const ENTRIES_PER_MACHINE = 64;
export const MACHINES_MAX = 64;
export const KEPT_DAYS = 7;
const KEPT_MS = KEPT_DAYS * 24 * 3600 * 1000;
const MACHINE_MAX = 1024; // a machine's ident, its longest

export interface Owner {
  pid: number;
  start: string; // its start time (/proc/PID/stat's 22nd field), "" where it can't be known
  boot: string; // /proc/sys/kernel/random/boot_id
  ns: string; // its pid namespace (/proc/PID/ns/pid's link)
  host: string; // the computer's name
}

export interface LeftLine {
  machine: string;
  token: string;
  owner: Owner;
  at: number; // ms since the epoch: when it started, or was lost
  lost?: true;
}

// (the tokens of this process's lines whose process here runs: any host's of this core's)
const running = new Set<string>();

const readText = (file: string): string => {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
};

/** A process's start time (/proc/PID/stat's 22nd field); null when there's none (gone, or a zombie) */
export function startOf(pid: number | "self"): string | null {
  const stat = readText(`/proc/${pid}/stat`);
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return stat && fields[0] !== "Z" && fields[0] !== "X" && /^\d+$/.test(fields[19] ?? "") ? fields[19] : null;
}

let me: Owner | undefined;
/** This core's own */
export function ownerHere(): Owner {
  if (me) return me;
  let ns = "";
  try {
    ns = fs.readlinkSync("/proc/self/ns/pid");
  } catch {
    /* (not Linux: can't be told) */
  }
  return (me = { pid: process.pid, start: startOf("self") ?? "", boot: readText("/proc/sys/kernel/random/boot_id"), ns, host: hostname() });
}

const sameOwner = (a: Owner, b: Owner): boolean => a.pid === b.pid && a.start === b.start && a.boot === b.boot && a.ns === b.ns && a.host === b.host;

/** Whether the core o may run: false only when it's known not to (this computer, and it was before its last boot, or
 * no process of its pid and start time runs) */
export function mayRun(o: Owner): boolean {
  const here = ownerHere();
  if (o.host !== here.host) return true;
  if (o.boot && here.boot && o.boot !== here.boot) return false;
  if (o.ns !== here.ns) return true;
  const start = startOf(o.pid);
  if (start !== null) return !o.start || start === o.start;
  if (here.start) return false; // (/proc says: there's no such process)
  try {
    process.kill(o.pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const isOwner = (v: unknown): v is Owner => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Number.isSafeInteger(o.pid) && (o.pid as number) > 0 && [o.start, o.boot, o.ns, o.host].every((s) => typeof s === "string" && s.length <= 256);
};

/** The lines a file's object holds (anything else in it isn't one): the newest ENTRIES_PER_MACHINE a machine, of the
 * newest MACHINES_MAX machines, none older than KEPT_DAYS; oldest first */
export function linesOf(values: Record<string, unknown>, now = Date.now()): LeftLine[] {
  const list = Array.isArray(values.left) ? values.left : [];
  const seen = new Set<string>();
  const lines: LeftLine[] = [];
  for (const v of list) {
    if (!v || typeof v !== "object") continue;
    const { machine, token, owner, at, lost } = v as Record<string, unknown>;
    if (typeof machine !== "string" || !machine || machine.length > MACHINE_MAX || typeof token !== "string" || !TOKEN.test(token)
        || !isOwner(owner) || typeof at !== "number" || !Number.isFinite(at) || now - at > KEPT_MS || seen.has(token)) continue;
    seen.add(token);
    const { pid, start, boot, ns, host } = owner;
    lines.push({ machine, token, owner: { pid, start, boot, ns, host }, at, ...(lost === true ? { lost: true as const } : {}) });
  }
  lines.sort((a, b) => a.at - b.at);
  const perMachine = new Map<string, LeftLine[]>();
  for (const l of lines) perMachine.set(l.machine, [...(perMachine.get(l.machine) ?? []), l]);
  const machines = [...perMachine.entries()].sort((a, b) => b[1].at(-1)!.at - a[1].at(-1)!.at).slice(0, MACHINES_MAX);
  return machines.flatMap(([, ls]) => ls.slice(-ENTRIES_PER_MACHINE)).sort((a, b) => a.at - b.at);
}

export class LeftThere {
  private readonly kept = new Map<string, Map<string, number>>(); // (lost ones, by machine: token -> at, for a file that can't be written)
  private logged = false;

  /** file: none, in memory only (tests) */
  constructor(private readonly file?: string, private readonly log: (m: string) => void = () => undefined, private readonly now: () => number = Date.now) {}

  /** The tokens to end on ident, oldest first, the newest ENDED_MAX: those lost (any core's), those in flight whose
   * core no longer runs, and this core's own in flight whose process here is gone */
  of(ident: string): string[] {
    const here = ownerHere();
    const ends = new Map<string, number>(this.kept.get(ident) ?? []);
    for (const l of this.read()) {
      if (l.machine !== ident) continue;
      const own = sameOwner(l.owner, here);
      if (l.lost || (own ? !running.has(l.token) : !mayRun(l.owner))) ends.set(l.token, Math.min(l.at, ends.get(l.token) ?? l.at));
    }
    return [...ends.entries()].sort((a, b) => a[1] - b[1]).map(([t]) => t).slice(-ENDED_MAX);
  }

  /** A line there is about to start: its token, this core's, in flight */
  begin(ident: string, token: string): void {
    if (!TOKEN.test(token)) return;
    running.add(token);
    this.change((ls) => [...ls.filter((l) => l.token !== token), { machine: ident, token, owner: ownerHere(), at: this.now() }]);
  }

  /** Its end there wasn't seen (its ssh, or engine, exited 255 or by a signal) */
  lost(ident: string, token: string): void {
    if (!TOKEN.test(token)) return;
    running.delete(token);
    const mine = this.kept.get(ident) ?? new Map<string, number>();
    mine.delete(token);
    mine.set(token, this.now());
    this.kept.set(ident, new Map([...mine].slice(-ENDED_MAX)));
    const owner = this.read().find((l) => l.token === token)?.owner ?? ownerHere();
    this.change((ls) => [...ls.filter((l) => l.token !== token), { machine: ident, token, owner, at: this.now(), lost: true }]);
  }

  /** Its end there was seen (the line's own status), or it never started */
  done(ident: string, token: string): void {
    running.delete(token);
    this.forget(ident, [token]);
  }

  /** Those ended there: a start that named them worked */
  ended(ident: string, tokens: readonly string[]): void {
    this.forget(ident, tokens);
  }

  private forget(ident: string, tokens: readonly string[]): void {
    const mine = this.kept.get(ident);
    for (const t of tokens) mine?.delete(t);
    if (mine && !mine.size) this.kept.delete(ident);
    if (this.read().some((l) => tokens.includes(l.token))) this.change((ls) => ls.filter((l) => !tokens.includes(l.token)));
  }

  private read(): LeftLine[] {
    if (!this.file) return [];
    try {
      if (fs.statSync(this.file).size > LEFT_FILE_MAX) return [];
    } catch {
      return [];
    }
    const r = readObjectFile(this.file);
    return r.problem === null ? linesOf(r.values, this.now()) : [];
  }

  private change(apply: (lines: LeftLine[]) => LeftLine[]): void {
    if (!this.file) return;
    try {
      updateObjectFile(this.file, (current) => {
        const large = (() => {
          try {
            return fs.statSync(this.file!).size > LEFT_FILE_MAX;
          } catch {
            return false;
          }
        })();
        return { left: linesOf({ left: apply(large ? [] : linesOf(current, this.now())) }, this.now()) };
      }, () => undefined);
      this.logged = false;
    } catch (error) {
      if (this.logged) return;
      this.logged = true;
      const code = (error as NodeJS.ErrnoException).code;
      // (no path: the log is the agents' host's)
      this.log(`agents: the record of agents left on hosts and in containers can't be written${code && /^[A-Z0-9_]{1,32}$/.test(code) ? ` (${code})` : ""}; those this core lost are kept in its memory`);
    }
  }
}
