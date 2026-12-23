// Which chats you've been at, and which are open, for every window of the app and VS Code alike: two notes in Talpy Den's
// state folder (settings.ts stateDir), chat ids and times only.
// - opened.json: when you last had each chat in front of you: opened, or shown in the window you use as it began to need
//   you or finished. As you come back to one window, "While you were away" says nothing of a chat you've been at in
//   another (Dashboard.cameBack). Unlike how far a window showed a chat (seen.json: a chat in a window nobody looks at
//   moves on there too), this says you were there. The newest KEPT; a chat deleted, its mark goes (talpy_den.py forget_seen).
//   A mark that isn't there a moment later is written again: another window may have written over it.
// - open-chats/<pid>-<word>.json: the chats Talpy Chat has open in a process's windows, a file each so that none is written
//   over another's (two containers' processes may have one pid): as one opens or closes, and once an hour, since a process
//   that ends says no more. What an ended one had is taken over by the next that begins. One that can't be written, on a
//   full disk, is left empty: what's open isn't known then.
// No chat of either is deleted as an old one, whichever agent's, while it's open or was within the days kept: cleanup.py
// reads them right before each (talpy_den.py opened_on), and deletes nothing while one can't be read.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { readPlain, writeOver } from "./cacheFile";
import { startOf } from "./processStart";
import { stateDir } from "./settings";
import { markIdOf } from "./shared/model";

const KEPT = 5000;
const WAS_KEPT = 2000;
const MAX_BYTES = 4 * 1024 * 1024;
const AGAIN_MS = 3600_000;
const SOON_MS = 60_000; // (a note that couldn't be written)
const CHECK_MS = 1000;

const keyOf = (chat: string, host: string | null | undefined): string => (host ? `${host}|${chat}` : chat); // (as review_key)
const timesOf = (v: unknown): [string, number][] =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number") : [];
const newest = (marks: ReadonlyMap<string, number>, most: number) => [...marks].sort((a, b) => b[1] - a[1]).slice(0, most);

export function openedKey(chat: Parameters<typeof markIdOf>[0], host: string | null | undefined): string {
  return keyOf(markIdOf(chat), host);
}

/** Whether you've opened chat (its markIdOf) of host at at or since, by marks (OpenedChats.all) */
export function openedSince(marks: ReadonlyMap<string, number>, chat: string, host: string | null | undefined, at: number): boolean {
  return (marks.get(keyOf(chat, host)) ?? 0) >= at;
}

// A note's object: null when it's there but isn't as written, undefined when there's none
function noteIn(file: string): Record<string, unknown> | null | undefined {
  const text = readPlain(file, MAX_BYTES);
  try {
    if (text === null) return fs.lstatSync(file, { throwIfNoEntry: false }) ? null : undefined;
    const found: unknown = JSON.parse(text);
    return found && typeof found === "object" && !Array.isArray(found) ? (found as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function writeNote(file: string, note: object): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeOver(file, JSON.stringify(note));
}

export class OpenedChats {
  private readonly file: string;
  private readonly own = new Map<string, number>(); // (this window's marks not seen there yet)
  private check: NodeJS.Timeout | undefined;

  constructor(env: Readonly<NodeJS.ProcessEnv>) {
    this.file = path.join(stateDir(env), "opened.json");
  }

  /** The chats of these keys (openedKey) are in front of you at at; a mark only moves on */
  note(keys: readonly string[], at: number): void {
    const marks = this.all(), moved = keys.filter((key) => (marks.get(key) ?? 0) < at);
    for (const key of moved) this.own.set(key, at);
    if (moved.length) this.write();
  }

  private write(): void {
    clearTimeout(this.check);
    const there = noteIn(this.file), marks = new Map(timesOf(there?.chats));
    for (const [key, at] of this.own) if ((marks.get(key) ?? 0) >= at) this.own.delete(key);
    if (!this.own.size || there === null) return; // (one that isn't as written is left as it is: each window knows its own then)
    const kept = new Map(newest(this.all(), KEPT));
    for (const key of this.own.keys()) if (!kept.has(key)) this.own.delete(key);
    try {
      writeNote(this.file, { chats: Object.fromEntries(kept) });
      this.check = setTimeout(() => this.write(), CHECK_MS).unref();
    } catch {
      // (tried again with the next mark)
    }
  }

  /** The marks, every window's: when each chat was last in front of you, by its key */
  all(): Map<string, number> {
    const marks = new Map(this.own);
    for (const [key, at] of timesOf(noteIn(this.file)?.chats)) if (at > (marks.get(key) ?? 0)) marks.set(key, at);
    return marks;
  }
}

/** This process's note of the chats open in its windows (openChatsIn: one for each state folder) */
export class OpenChats {
  private readonly by = new Map<object, readonly string[]>(); // (each window's)
  private was: Map<string, number> | null = null; // (when a chat not open any more was last; null: nothing was open here yet)
  private taken: string[] = []; // (the notes of processes that ended, taken over)
  private again: NodeJS.Timeout | undefined;
  private readonly name = `${process.pid}-${randomBytes(4).toString("hex")}.json`;

  constructor(private readonly folder: string) {}

  /** The chats (openedKey) a window has open now; none: it closed */
  set(window: object, keys: readonly string[]): void {
    const before = this.open();
    if (keys.length) this.by.set(window, keys);
    else this.by.delete(window);
    const now = new Set(this.open());
    if (before.length === now.size && before.every((k) => now.has(k))) return;
    this.was ??= this.takeOver();
    for (const key of before) if (!now.has(key)) this.was.set(key, Date.now());
    this.write();
  }

  private open(): string[] {
    return [...new Set([...this.by.values()].flat())];
  }

  private write(): void {
    this.was = new Map(newest(this.was ?? new Map(), WAS_KEPT));
    const file = path.join(this.folder, this.name), open = this.open();
    let next = open.length ? AGAIN_MS : 0;
    try {
      writeNote(file, { pid: process.pid, start: startOf("self"), at: Date.now(), open, was: Object.fromEntries(this.was) });
      for (const other of this.taken.splice(0)) fs.rmSync(other, { force: true });
    } catch {
      next = SOON_MS;
      try {
        fs.writeFileSync(file, "", { mode: 0o600 }); // (there's room for that on a full disk)
      } catch {
        // (nor that)
      }
    }
    clearTimeout(this.again);
    this.again = next ? setTimeout(() => this.write(), next).unref() : undefined;
  }

  // What the processes that ended had open: from when they last said so. One that can't be read stays there
  private takeOver(): Map<string, number> {
    const was = new Map<string, number>();
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.folder);
    } catch {
      // (none yet)
    }
    for (const name of names) {
      const pid = Number(/^(\d+)(-\w+)?\.json$/.exec(name)?.[1]);
      const file = path.join(this.folder, name), note = pid ? noteIn(file) : null;
      if (!note || !Array.isArray(note.open) || typeof note.at !== "number" || runs(pid, note.start)) continue;
      const at = note.at;
      for (const [key, last] of [...timesOf(note.was), ...note.open.map((k): [string, number] => [String(k), at])])
        if (last > (was.get(key) ?? 0)) was.set(key, last);
      this.taken.push(file);
    }
    return was;
  }
}

function runs(pid: number, start: unknown): boolean {
  if (startOf("self") !== null) return startOf(pid) === start;
  try { // (no /proc)
    return process.kill(pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

const folders = new Map<string, OpenChats>();
export function openChatsIn(env: Readonly<NodeJS.ProcessEnv>): OpenChats {
  const folder = path.join(stateDir(env), "open-chats");
  const there = folders.get(folder) ?? new OpenChats(folder);
  folders.set(folder, there);
  return there;
}
