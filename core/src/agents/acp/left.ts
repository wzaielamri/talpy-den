// The agent processes on hosts and in containers whose end there the core hasn't seen (by their lines' tokens,
// remote.py's: each names its record there), so the next start there ends them first (remote.py's --end), and New
// Chat…'s search there asks their watchers to (--agent-which's --end): a connection that went without a word may leave
// one running there, with its keys, as sshd there hasn't noticed.
// - One small file a token, in a folder of Talpy Den's state folder, $XDG_STATE_HOME/talpy-den/agents-left (made
//   0700; each file 0600), shared by every core that runs agents (the app's service, a VS Code window's own), so a
//   host let go of, a core restarted, or one that crashed forgets none. A file is named by its machine (a hash of its
//   ident) and its token, and is only ever written whole (a temp file renamed over it) or removed: no core rewrites
//   another's, so two cores writing at once lose nothing. It holds the machine, the core whose line it is (its pid and
//   start time, its boot, its pid namespace, and its computer: a hash of /etc/machine-id, else of D-Bus's, else of its
//   name) and when; never a key: a token is no secret (it shows in ps here and there).
// - A line's token is written before its line starts (begin), as this core's and in flight; it's lost once its ssh
//   (or engine) exits 255 or by a signal (its end there wasn't seen), and goes once it exits with the remote's own
//   status (done), or once a start that named it worked, or a search there found no record of it in a folder that's
//   yours alone (ended).
// - Ended by the next start on its machine (of): any core's lost ones; those in flight whose core no longer runs (it
//   crashed or was killed); this core's own in flight whose process here is gone. Never one in flight of another
//   core that runs: that core's line may still work. A core it can't tell about (another computer's, another pid
//   namespace's) runs, as far as this one knows.
// - Kept: the newest ENTRIES_PER_MACHINE files a machine and ENTRIES_MAX in all (by when each was written; a write
//   removes the oldest past them), but for one in flight whose core may run (its own lost or done writes it next: one
//   removed then could undo its lost), so past them by as many lines as run then; past twice either, the oldest go
//   whatever they are. None older than KEPT_DAYS (by then sshd there has ended what a connection that went left). A
//   file that isn't one (larger than ENTRY_MAX, not a plain file, not JSON) is skipped: the others still count. One
//   that can't be written: the lost ones are kept here, in memory, its cause logged once.

import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { ENDED_MAX, TOKEN } from "./machine";

export const LEFT_DIR = "agents-left";
export const ENTRY_MAX = 4096; // bytes, a file's
export const ENTRIES_PER_MACHINE = 64;
export const ENTRIES_MAX = 1024;
export const KEPT_DAYS = 7;
const KEPT_MS = KEPT_DAYS * 24 * 3600 * 1000;
const MACHINE_MAX = 1024; // a machine's ident, its longest
const NAME = /^([0-9a-f]{16})-([0-9a-f]{32})$/; // (a file's: its machine's hash, its token)
const TEMP = /^\.[0-9a-f]{16}-[0-9a-f]{32}\.(\d+)\.[0-9a-f]{12}\.tmp$/;

export interface Owner {
  pid: number;
  start: string; // its start time (/proc/PID/stat's 22nd field), "" where it can't be known
  boot: string; // /proc/sys/kernel/random/boot_id
  ns: string; // its pid namespace (/proc/PID/ns/pid's link)
  computer: string; // computerId()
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

/** This computer, as a core's owner names it: a hash of its machine id (/etc/machine-id, else D-Bus's), else of its
 * name (the id itself isn't kept) */
export function computerId(files = ["/etc/machine-id", "/var/lib/dbus/machine-id"]): string {
  const id = files.map(readText).find((t) => /^[0-9a-f]{32}$/.test(t));
  return createHash("sha256").update(id ? `talpy-den machine ${id}` : `talpy-den name ${hostname()}`).digest("hex").slice(0, 32);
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
  return (me = { pid: process.pid, start: startOf("self") ?? "", boot: readText("/proc/sys/kernel/random/boot_id"), ns, computer: computerId() });
}

const sameOwner = (a: Owner, b: Owner): boolean => a.pid === b.pid && a.start === b.start && a.boot === b.boot && a.ns === b.ns && a.computer === b.computer;

/** Whether the core o may run: false only when it's known not to (this computer, and it was before its last boot, or
 * no process of its pid and start time runs) */
export function mayRun(o: Owner): boolean {
  const here = ownerHere();
  if (o.computer !== here.computer) return true;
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
  return Number.isSafeInteger(o.pid) && (o.pid as number) > 0 && [o.start, o.boot, o.ns, o.computer].every((s) => typeof s === "string" && s.length <= 256);
};

/** A machine's files' prefix: a hash of its ident */
export const machineHash = (machine: string): string => createHash("sha256").update(machine).digest("hex").slice(0, 16);

/** A file's text as a line of token's (null: it isn't one, or it's older than KEPT_DAYS) */
export function lineOf(token: string, text: string, now = Date.now()): LeftLine | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const { machine, owner, at, lost } = v as Record<string, unknown>;
  if (typeof machine !== "string" || !machine || machine.length > MACHINE_MAX || !TOKEN.test(token) || !isOwner(owner)
      || typeof at !== "number" || !Number.isFinite(at) || now - at > KEPT_MS) return null;
  const { pid, start, boot, ns, computer } = owner;
  return { machine, token, owner: { pid, start, boot, ns, computer }, at, ...(lost === true ? { lost: true as const } : {}) };
}

export class LeftThere {
  private readonly kept = new Map<string, Map<string, number>>(); // (lost ones, by machine: token -> at, for a folder that can't be written)
  private logged = false;
  private swept = false;

  /** dir: the folder (LEFT_DIR in the state folder); none, in memory only (tests) */
  constructor(private readonly dir?: string, private readonly log: (m: string) => void = () => undefined, private readonly now: () => number = Date.now) {}

  /** The tokens to end on ident, oldest first, the newest ENDED_MAX: those lost (any core's), those in flight whose
   * core no longer runs, and this core's own in flight whose process here is gone */
  of(ident: string): string[] {
    const here = ownerHere();
    const ends = new Map<string, number>(this.kept.get(ident) ?? []);
    for (const l of this.lines(ident)) {
      const own = sameOwner(l.owner, here);
      if (l.lost || (own ? !running.has(l.token) : !mayRun(l.owner))) ends.set(l.token, Math.min(l.at, ends.get(l.token) ?? l.at));
    }
    return [...ends.entries()].sort((a, b) => a[1] - b[1]).map(([t]) => t).slice(-ENDED_MAX);
  }

  /** The lines on ident the folder holds (its newest files, twice ENTRIES_PER_MACHINE at most), oldest first */
  lines(ident: string): LeftLine[] {
    if (!this.dir) return [];
    const out: LeftLine[] = [];
    for (const { name, token } of this.newest(machineHash(ident)).slice(-2 * ENTRIES_PER_MACHINE)) {
      const l = this.readLine(name, token);
      if (l && l.machine === ident) out.push(l);
    }
    return out.sort((a, b) => a.at - b.at);
  }

  /** A line there is about to start: its token, this core's, in flight */
  begin(ident: string, token: string): void {
    if (!TOKEN.test(token)) return;
    running.add(token);
    this.write({ machine: ident, token, owner: ownerHere(), at: this.now() });
  }

  /** Its end there wasn't seen (its ssh, or engine, exited 255 or by a signal) */
  lost(ident: string, token: string): void {
    if (!TOKEN.test(token)) return;
    running.delete(token);
    const mine = this.kept.get(ident) ?? new Map<string, number>();
    mine.delete(token);
    mine.set(token, this.now());
    this.kept.set(ident, new Map([...mine].slice(-ENDED_MAX)));
    const owner = this.dir ? this.readLine(`${machineHash(ident)}-${token}`, token)?.owner ?? ownerHere() : ownerHere();
    this.write({ machine: ident, token, owner, at: this.now(), lost: true });
  }

  /** Its end there was seen (the line's own status), or it never started */
  done(ident: string, token: string): void {
    running.delete(token);
    this.forget(ident, [token]);
  }

  /** Those ended there: a start that named them worked, or a search there found no record of theirs */
  ended(ident: string, tokens: readonly string[]): void {
    this.forget(ident, tokens);
  }

  private forget(ident: string, tokens: readonly string[]): void {
    const mine = this.kept.get(ident);
    for (const t of tokens) mine?.delete(t);
    if (mine && !mine.size) this.kept.delete(ident);
    if (!this.dir) return;
    for (const t of tokens) {
      if (!TOKEN.test(t)) continue;
      try {
        fs.unlinkSync(join(this.dir, `${machineHash(ident)}-${t}`));
      } catch {
        /* (not there: another core's start ended it first) */
      }
    }
  }

  // The files whose names are of prefix (all: ""), oldest first, by when each was written (ino: which file it was then)
  private newest(prefix: string): { name: string; token: string; at: number; ino: number }[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.dir!);
    } catch {
      return [];
    }
    const out: { name: string; token: string; at: number; ino: number }[] = [];
    for (const name of names) {
      const m = NAME.exec(name);
      if (!m || (prefix && m[1] !== prefix)) continue;
      try {
        const s = fs.lstatSync(join(this.dir!, name));
        out.push({ name, token: m[2], at: s.mtimeMs, ino: s.ino });
      } catch {
        /* (gone meanwhile) */
      }
    }
    return out.sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : 1));
  }

  // A file as a line: a plain file (never through a link, never a pipe's wait) of at most ENTRY_MAX bytes
  private readLine(name: string, token: string): LeftLine | null {
    let fd: number | undefined;
    try {
      fd = fs.openSync(join(this.dir!, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const s = fs.fstatSync(fd);
      if (!s.isFile() || s.size > ENTRY_MAX) return null;
      return lineOf(token, fs.readFileSync(fd, "utf8"), this.now());
    } catch {
      return null;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  // A line's file written whole: a temp file of its own (0600) renamed over it; then those past the caps removed
  private write(l: LeftLine): void {
    if (!this.dir) return;
    const name = `${machineHash(l.machine)}-${l.token}`;
    const temp = join(this.dir, `.${name}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      this.sweep();
      fs.writeFileSync(temp, JSON.stringify({ machine: l.machine, owner: l.owner, at: l.at, ...(l.lost ? { lost: true } : {}) }) + "\n", { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, join(this.dir, name));
      this.logged = false;
    } catch (error) {
      try { fs.rmSync(temp, { force: true }); } catch { /* (nothing more to do) */ }
      if (this.logged) return;
      this.logged = true;
      const code = (error as NodeJS.ErrnoException).code;
      // (no path: the log is the agents' host's)
      this.log(`agents: the record of agents left on hosts and in containers can't be written${code && /^[A-Z0-9_]{1,32}$/.test(code) ? ` (${code})` : ""}; those this core lost are kept in its memory`);
      return;
    }
    this.trim(machineHash(l.machine));
  }

  // Those past the caps, the oldest: any older than KEPT_DAYS, a machine's past ENTRIES_PER_MACHINE, all past
  // ENTRIES_MAX (cut). Each only while it's still the file it was when listed: one another core wrote over it since (a
  // fresh lost, say) is that core's to keep
  private trim(prefix: string): void {
    const old = this.now() - KEPT_MS;
    const files = this.newest("");
    const gone = new Set(files.filter((f) => f.at < old).map((f) => f.name));
    const all = files.filter((f) => !gone.has(f.name));
    this.cut(all.filter((f) => f.name.startsWith(prefix + "-")), ENTRIES_PER_MACHINE, gone);
    this.cut(all.filter((f) => !gone.has(f.name)), ENTRIES_MAX, gone);
    const listed = new Map(files.map((f) => [f.name, f]));
    for (const name of gone) {
      try {
        const file = join(this.dir!, name);
        const now = fs.lstatSync(file);
        if (now.ino === listed.get(name)?.ino && now.mtimeMs === listed.get(name)?.at) fs.unlinkSync(file);
      } catch {
        /* (another core's trim took it) */
      }
    }
  }

  // Of files (oldest first), the oldest past max into gone, but for one in flight whose core may run (this core's own
  // while its process here runs): its own lost or done writes it next (one removed meanwhile could undo its lost), so
  // it stays, past max (by as many lines as run then); past twice max, the oldest of those too
  private cut(files: { name: string; token: string }[], max: number, gone: Set<string>): void {
    const kept: string[] = [];
    for (const f of files.slice(0, Math.max(0, files.length - max))) {
      const l = this.readLine(f.name, f.token);
      if (l && !l.lost && (sameOwner(l.owner, ownerHere()) ? running.has(l.token) : mayRun(l.owner))) kept.push(f.name);
      else gone.add(f.name);
    }
    for (const name of kept.slice(0, Math.max(0, kept.length - max))) gone.add(name);
  }

  // The temp files a writer that has ended left (it crashed between its write and its rename), once
  private sweep(): void {
    if (this.swept) return;
    this.swept = true;
    for (const name of fs.readdirSync(this.dir!)) {
      const m = TEMP.exec(name);
      if (!m || Number(m[1]) === process.pid) continue;
      let alive = true;
      try {
        process.kill(Number(m[1]), 0);
      } catch (error) {
        alive = (error as NodeJS.ErrnoException).code === "EPERM";
      }
      if (!alive) try { fs.rmSync(join(this.dir!, name), { force: true }); } catch { /* (another sweep took it) */ }
    }
  }
}
