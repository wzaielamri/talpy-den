// "While you were away": when you come back to VS Code after a while, one
// notification sums up what happened meanwhile (chats that finished or
// failed, chats waiting for you, limits that reset) instead of one
// notification per chat. Away means no VS Code window was in use: each window
// notes when it was last in use in a small file in the cache folder, so
// coming back to another window than the one you left isn't an absence.

import * as fs from "node:fs";
import * as path from "node:path";
import { readNote, writeOver } from "./cacheFile";
import type { Disposable } from "./events";
import type { HostServices } from "./host";
import { cacheDir } from "./settings";
import { duration, hostLabel, markIdOf, needsYou, trackKey } from "./shared/model";
import type { Group, Session, Stop } from "./shared/types";
import type { Changes, PetEvent } from "./transitions";

const MARK_EVERY_MS = 15000; // a window in use notes it this often
const LISTED = 4; // chats named per line, then "+N" (as Plasma's and GNOME's summary)

export interface Digest {
  away: number; // how long, ms
  title: string; // "While you were away (1h 12m)"
  lines: string[];
  message: string; // all of it on one line, for a notification
  first: { session: Session; host?: string } | null; // the chat waiting longest, to open
  without(gone: (chat: Told) => boolean): Digest | null; // the same, those chats left out; null: nothing is left
}

// A chat a digest names: its row as tracked (id), itself as Talpy Den's marks have it (chat: markIdOf), and since when it
// needs you (waits), or when it ended
export interface Told {
  id: string;
  chat: string;
  host?: string;
  at: number;
  waits: boolean;
}

interface Happened {
  at: number;
  id: string;
  chat: string;
  host?: string;
  kind: "finished" | "failed" | "stopped" | Stop["kind"];
  name: string;
}

function names(list: string[]): string {
  const more = list.length - LISTED;
  return list.slice(0, LISTED).join(", ") + (more > 0 ? ` +${more}` : "");
}

// The digest of an absence, or null when nothing happened that you'd want to hear about. leftOut: a chat (of host, an SSH
// host's) it says nothing of: Notify me is off for it, or you've opened it since at (when it began to need you, or ended)
export function digestOf(away: number, happened: Happened[], resets: string[], groups: Group[], now: number,
                         leftOut?: (chatId: string, host: string | undefined, at: number) => boolean): Digest | null {
  const waiting: Waiting[] = [];
  for (const g of groups)
    for (const s of g.sessions) if (needsYou(s) && !leftOut?.(markIdOf(s), g.host, s.since ?? now)) waiting.push({ session: s, host: g.host });
  waiting.sort((a, b) => (a.session.since ?? now) - (b.session.since ?? now));
  return summedUp(away, waiting, leftOut ? happened.filter((h) => !leftOut(h.chat, h.host, h.at)) : happened, resets, now);
}

interface Waiting { session: Session; host?: string }

function summedUp(away: number, waiting: Waiting[], happened: Happened[], resets: string[], now: number): Digest | null {
  // each chat once, as it last ended (a usage limit that showed a poll after
  // its turn ended comes after the "finished")
  const last = new Map<string, Happened>();
  for (const h of happened) last.set(h.id, h);
  const ended = (kind: Happened["kind"]) => [...last.values()].filter((h) => h.kind === kind).map((h) => h.name);
  const finished = ended("finished");
  const failed = ended("failed");
  const stopped = ended("stopped");
  const limited = ended("limit");
  const loggedOut = ended("login");
  const blocked = ended("network");
  const old = ended("update");
  if (!waiting.length && !finished.length && !failed.length && !stopped.length && !limited.length && !loggedOut.length
      && !blocked.length && !old.length)
    return null;
  const parts: string[] = [];
  if (waiting.length) {
    // (a line each for the first three, with its host, as Plasma's)
    for (const w of waiting.slice(0, 3))
      parts.push(`Needs you: ${w.session.name}${w.host ? ` · ${hostLabel(w.host)}` : ""} (waiting ${duration(now - (w.session.since ?? now))})`);
    const rest = waiting.length - 3;
    if (rest > 0) parts.push(`+${rest} more ${rest === 1 ? "needs" : "need"} you`);
  }
  if (finished.length) parts.push(`Finished: ${names(finished)}`);
  if (failed.length) parts.push(`Failed: ${names(failed)}`);
  if (stopped.length) parts.push(`Stopped: ${names(stopped)}`);
  if (limited.length) parts.push(`Hit the usage limit: ${names(limited)}`);
  if (loggedOut.length) parts.push(`Login expired: ${names(loggedOut)}`);
  if (blocked.length) parts.push(`Network blocked: ${names(blocked)}`);
  if (old.length) parts.push(`Needs a Claude update: ${names(old)}`);
  for (const r of [...new Set(resets)]) parts.push(r);
  const title = `While you were away (${duration(away)})`;
  return { away, title, lines: parts, message: `${title}: ${parts.join(" · ")}`, first: waiting[0] ?? null,
    without: (gone) => summedUp(
      away,
      waiting.filter((w) => !gone({ id: trackKey(w.session, w.host), chat: markIdOf(w.session), host: w.host, at: w.session.since ?? now, waits: true })),
      happened.filter((h) => !gone({ id: h.id, chat: h.chat, host: h.host, at: h.at, waits: false })), resets, now) };
}

// What happened while this window wasn't in use
export class AwayTracker {
  private sinceMs: number | null = null;
  private happened: Happened[] = [];
  private resets: { at: number; text: string }[] = [];

  get since(): number | null {
    return this.sinceMs;
  }

  leave(now: number): void {
    if (this.sinceMs !== null) return;
    this.sinceMs = now;
    this.happened = [];
    this.resets = [];
  }

  // (agents: another agent's chats are held for the digest too, where the window leads: notify.ts handle; elsewhere
  // they're told at once, never again here)
  note(changes: Pick<Changes, "finished">, resets: PetEvent[], now: number, agents = false): void {
    if (this.sinceMs === null) return;
    for (const f of changes.finished) {
      if (f.quiet) continue; // (Notify me off: not in the digest)
      if (f.session.entrypoint === "acp" && !agents) continue;
      const kind =
        f.stop || (f.session.reason === "failed" ? "failed" : f.session.reason === "stopped" ? "stopped" : "finished");
      this.happened.push({ at: f.at, id: f.id, chat: markIdOf(f.session), host: f.host, kind, name: f.session.name });
    }
    for (const r of resets) if (r.kind === "reset") this.resets.push({ at: now, text: r.text.replace(/!+$/, "") });
  }

  // Back: the digest of the absence, counted from when any VS Code window was
  // last in use (lastUse), if it lasted at least minMs and something happened
  // (leftOut: a chat it says nothing of, digestOf)
  back(now: number, lastUse: number, groups: Group[], minMs: number, leftOut?: (chatId: string, host: string | undefined, at: number) => boolean): Digest | null {
    const since = Math.max(this.sinceMs ?? now, lastUse);
    const happened = this.happened.filter((h) => h.at >= since);
    const resets = this.resets.filter((r) => r.at >= since).map((r) => r.text);
    this.sinceMs = null;
    this.happened = [];
    this.resets = [];
    if (now - since < minMs) return null;
    return digestOf(now - since, happened, resets, groups, now, leftOut);
  }
}

// Follows this window's use and tells onBack when you come back to it. VS Code's windows share their marks of use
// (vscode-active.json); the app's session neither writes one nor reads theirs: its
// away is the screen locked, theirs no VS Code window in use, and the app in use (unlocked) mustn't keep VS Code from
// holding finished chats for its digest
export class AwayWatch implements Disposable {
  readonly tracker = new AwayTracker();
  private markFile: string;
  private readonly shared: boolean; // (VS Code's: its marks are shared with its other windows)
  private timer?: NodeJS.Timeout;
  private subscription: Disposable;

  constructor(host: HostServices, private onBack: (now: number, lastUse: number) => void) {
    this.markFile = path.join(cacheDir(host.environment.variables), "vscode-active.json");
    this.shared = host.environment.client !== "app";
    // Started in the background (unfocused) isn't being away from it: you
    // haven't used this window yet, so there's nothing to sum up later
    if (host.focus.inUse) this.inUse();
    this.subscription = host.focus.onDidChangeUse((inUse) => {
      if (inUse) {
        if (this.tracker.since === null) {
          if (!this.timer) this.inUse(); // the first use of this window
          return;
        }
        const lastUse = this.lastUse();
        this.inUse();
        this.onBack(Date.now(), lastUse);
      } else if (this.tracker.since === null) {
        this.mark();
        clearInterval(this.timer);
        this.tracker.leave(Date.now());
      }
    });
  }

  dispose(): void {
    clearInterval(this.timer);
    this.subscription.dispose();
  }

  // Away long enough that notifications of finished chats wait for the digest
  holding(now: number, minMs: number): boolean {
    const since = this.tracker.since;
    return since !== null && now - Math.max(since, this.lastUse()) >= minMs;
  }

  private inUse(): void {
    this.mark();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.mark(), MARK_EVERY_MS);
  }

  private mark(): void {
    if (!this.shared) return;
    try {
      fs.mkdirSync(path.dirname(this.markFile), { recursive: true, mode: 0o700 });
      writeOver(this.markFile, JSON.stringify({ pid: process.pid, at: Date.now() }));
    } catch {
      // without it, each window counts only its own use
    }
  }

  // When any VS Code window was last in use (0 when unknown; the app's session: none but its own, which since counts)
  private lastUse(): number {
    if (!this.shared) return 0;
    try {
      const { at } = readNote(this.markFile);
      return typeof at === "number" ? at : 0;
    } catch {
      return 0;
    }
  }
}
