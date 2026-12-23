// Which chats you've been at, and which are open, for every window of the app and VS Code alike: two notes in Talpy Den's
// state folder (settings.ts stateDir), chat ids and times only.
// - opened.json: when you last had each chat in front of you: opened, or shown in the window you use as it began to need
//   you or finished. As you come back to one window, "While you were away" says nothing of a chat you've been at in
//   another (Dashboard.cameBack). Unlike how far a window showed a chat (seen.json: a chat in a window nobody looks at
//   moves on there too), this says you were there. The newest KEPT; a chat deleted, its mark goes (talpy_den.py forget_seen).
// - open-chats/<pid>.json: the chats Talpy Chat has open in a process's windows, a file each so that none is written over
//   another's: as one opens or closes, and once an hour, since a process that ends says no more. What an ended one had is
//   taken over by the next that begins.
// No chat of either is deleted as an old one, whichever agent's, while it's open or was within the days kept: cleanup.py
// reads them right before each (talpy_den.py opened_on), and deletes nothing while one can't be read.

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
  private own = new Map<string, number>(); // (what this window couldn't write there)

  constructor(env: Readonly<NodeJS.ProcessEnv>) {
    this.file = path.join(stateDir(env), "opened.json");
  }

  /** The chats of these keys (openedKey) are in front of you at at; a mark only moves on */
  note(keys: readonly string[], at: number): void {
    const marks = this.all();
    let moved = false;
    for (const key of keys) {
      if ((marks.get(key) ?? 0) >= at) continue;
      marks.set(key, at);
      moved = true;
    }
    if (!moved) return;
    const kept = newest(marks, KEPT);
    try {
      if (noteIn(this.file) === null) throw new Error("not as written"); // (left as it is: its marks may still be read by hand)
      writeNote(this.file, { chats: Object.fromEntries(kept) });
      this.own.clear();
    } catch {
      this.own = new Map(kept); // (each window knows its own then)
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
    clearInterval(this.again);
    this.again = now.size ? setInterval(() => this.write(), AGAIN_MS).unref() : undefined;
  }

  private open(): string[] {
    return [...new Set([...this.by.values()].flat())];
  }

  private write(): void {
    this.was = new Map(newest(this.was ?? new Map(), WAS_KEPT));
    try {
      writeNote(path.join(this.folder, `${process.pid}.json`),
        { pid: process.pid, start: startOf("self"), at: Date.now(), open: this.open(), was: Object.fromEntries(this.was) });
      for (const file of this.taken.splice(0)) fs.rmSync(file, { force: true });
    } catch {
      // (it's tried again with the next change, and in an hour)
    }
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
      const pid = Number(/^(\d+)\.json$/.exec(name)?.[1]);
      const file = path.join(this.folder, name), note = pid ? noteIn(file) : null;
      if (!note || !Array.isArray(note.open) || typeof note.at !== "number" || (pid !== process.pid && runs(pid, note.start))) continue;
      const at = note.at;
      for (const [key, last] of [...timesOf(note.was), ...note.open.map((k): [string, number] => [String(k), at])])
        if (last > (was.get(key) ?? 0)) was.set(key, last);
      if (pid !== process.pid) this.taken.push(file);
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
