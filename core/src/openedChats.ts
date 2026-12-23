// When you last had each chat in front of you: opened, or shown in the window you use as it began to need you or
// finished. The app and every VS Code window share it (opened.json in the cache folder), so that as you come back to one
// of them, "While you were away" says nothing of a chat you've been at in another (Dashboard.cameBack). Unlike how far a
// window showed a chat (seen.json: a chat in a window nobody looks at moves on there too), this says you were there.
// Chat ids and times only, the newest KEPT; a chat deleted, its mark goes (talpy_den.py forget_seen).

import * as fs from "node:fs";
import * as path from "node:path";
import { readPlain, writeOver } from "./cacheFile";
import { cacheDir } from "./settings";
import { markIdOf } from "./shared/model";

const KEPT = 500;
const MAX_BYTES = 256 * 1024;

const keyOf = (chat: string, host: string | null | undefined): string => (host ? `${host}|${chat}` : chat); // (as review_key)

export function openedKey(chat: Parameters<typeof markIdOf>[0], host: string | null | undefined): string {
  return keyOf(markIdOf(chat), host);
}

/** Whether you've opened chat (its markIdOf) of host at at or since, by marks (OpenedChats.all) */
export function openedSince(marks: ReadonlyMap<string, number>, chat: string, host: string | null | undefined, at: number): boolean {
  return (marks.get(keyOf(chat, host)) ?? 0) >= at;
}

export class OpenedChats {
  private readonly file: string;
  private own = new Map<string, number>(); // (what this window couldn't write there)

  constructor(env: Readonly<NodeJS.ProcessEnv>) {
    this.file = path.join(cacheDir(env), "opened.json");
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
    const kept = [...marks].sort((a, b) => b[1] - a[1]).slice(0, KEPT);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      writeOver(this.file, JSON.stringify({ chats: Object.fromEntries(kept) }));
      this.own.clear();
    } catch {
      this.own = new Map(kept); // (each window knows its own then)
    }
  }

  /** The marks, every window's: when each chat was last in front of you, by its key */
  all(): Map<string, number> {
    const marks = new Map(this.own);
    try {
      const chats = JSON.parse(readPlain(this.file, MAX_BYTES) ?? "null")?.chats;
      if (chats && typeof chats === "object" && !Array.isArray(chats))
        for (const [key, at] of Object.entries(chats)) if (typeof at === "number" && at > (marks.get(key) ?? 0)) marks.set(key, at);
    } catch {
      // (not as written: this window's own)
    }
    return marks;
  }
}
