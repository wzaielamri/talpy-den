// The files a coding agent's chat made or names, for their lines in Talpy Chat: the same lines, by the same rules, as
// Claude's chats have, since the same code finds them (made.py lines_of: pane.py --named, where the chat runs). Here:
// what of the chat in memory (chat.ts) could name one, and when that's asked.
// - A reply once it has ended (never as it streams) and a step that went through, each by a quick look at its words
//   first (NAMES, NAMES_DOC: what made.py's own first look finds, or more), so a chat that names no such file starts no process.
//   Between two that could name one, only how many steps there were: a reply after a step has its own line.
//   The chat is gone through again only once there's such a one more, never for each piece of a reply or an output (whatOf).
// - A turn at a time (made.py shows a file once a turn), again when it has something new: one ask at a time, the next
//   after PACE_MS at least and four times as long as the last one took. Nobody looking: none (read.ts asks look only then).
//   Shown again after AGAIN_MS: every turn's files looked at anew (one may be gone).
// - An agent isn't trusted, nor is a host: what's asked is capped (SAID_CHARS), and of the answer only a line of a reply or
//   a step asked about, with a whole path of a kind that's shown, LINES_MAX of a chat (the newest), and as many of those
//   only a name opens. A page may ask for a file only by such a line (AcpRead.made), and it's checked again as it's read
//   (made.py show).
// - What its history replayed has no time: its commands' files count as new from when the chat began, where that's known.

import { posix } from "node:path";
import { showControls } from "../../shared/model";
import type { Made, Named, PaneItem } from "../../shared/pane";
import type { AcpChatState, AcpEntry, AcpToolCall } from "./chat";
import { toolKey } from "./ids";
import { filesOf } from "./items";

export const LINES_MAX = 200; // (made.py's)
export const PACE_MS = 1000;
export const AGAIN_MS = 10_000;
const FAILED_MS = 60_000; // (an ask that failed, its host away say: again after that)
export const SAID_CHARS = 1 << 20; // of one ask's words, the newest first
const LOOK_CHARS = 8 << 20; // (of a chat's words looked at in one go, the newest first: the rest at the next)
const HEAD_CHARS = 4096; // (of a plan's text: its heading)

const SHOWN = "png|jpe?g|gif|webp|svg|mp4|m4v|webm|mov|mkv";
export const NAMES = new RegExp(`\\.(?:${SHOWN}|pdf)(?![\\w-])`, "i"); // (made.py REPLY_IN)
export const NAMES_SHOWN = new RegExp(`\\.(?:${SHOWN})(?![\\w-])`, "i"); // (a command's output: SHOWN_IN)
export const NAMES_DOC = /\.(?:md|markdown|html?)(?![\w-])/i; // (DOC_IN: whatever path it's named by)
const KINDS: readonly [Made["type"], RegExp][] = [["picture", /\.(?:png|jpe?g|gif|webp|svg)$/i], ["page", /\.html?$/i], ["plan", /\.(?:md|markdown)$/i], ["file", /\.(?:pdf|mp4|m4v|webm|mov|mkv)$/i]];
const VIDEO = /\.(?:mp4|m4v|webm|mov|mkv)$/i;
const NAMED = /\.(?:md|markdown|html?|pdf)$/i; // (what opens from its name alone)
const EDITED = /\.(?:png|jpe?g|gif|webp|svg|html?|md|markdown)$/i; // (what an edit makes that's shown, there or once a reply names it: made.py edited)
const LOOKS: ReadonlySet<string> = new Set(["read", "search", "fetch"]); // (ACP's kinds of a step whose links are what it looked at, not files it hands over)

// What's asked of one entry, or of the steps between two that name nothing: made.py lines_of's item
type Said = { kind: "you"; at: number | null } | { kind: "steps"; n: number } | Naming;
type Naming = { kind: "claude"; key: string; at: number | null; text: string; files?: string[] }
  | { kind: "tool"; key: string; at: number | null; edited?: { path: string; text?: string }[]; output?: string; files?: string[] };

// A turn's entries that could name a file, from your message (or the chat's start) on: first, its first entry's id; mark,
// what they are now
interface Turn { first: string; at: number | null; mark: string; items: Said[] }

export class AcpMade {
  /** The lines found, by the key of the item each is under (items.ts toPaneItems) */
  readonly lines = new Map<string, PaneItem[]>();
  /** The documents and PDFs each reply only names, by its key (items.ts: its names) */
  readonly names = new Map<string, Named[]>();
  private state: AcpChatState | null = null; // (the state they're of: one replayed anew is another)
  private readonly looked = new Map<string, { mark: string; keys: string[] }>(); // (each turn as last asked about, by its first entry)
  private quick = new WeakMap<AcpEntry | AcpToolCall, { mark: string; said: Naming | null }>();
  private found: { of: string; turns: Turn[] } | null = null; // (its turns, and what the chat had as they were found: whatOf)
  private asking = false;
  private notBefore = 0;
  private askedAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  // ask: pane.py --named's answer for this JSON, where the chat runs. changed: there's something new to show, or to look at
  constructor(private readonly ask: (said: string) => Promise<Record<string, any>>, private readonly changed: () => void) {}

  /** The chat as it is now, for a place that shows it: what has something new asked about, once that may be */
  look(s: AcpChatState, began: number | null): void {
    if (this.disposed) return;
    if (this.state !== s) {
      this.state = s;
      this.lines.clear();
      this.names.clear();
      this.looked.clear();
      this.found = null;
    }
    if (this.asking || s.state === "starting") return;
    const of = whatOf(s, began);
    let turns = this.found?.of === of ? this.found.turns : null, more = false;
    if (!turns) {
      ({ turns, more } = this.turnsOf(s, began));
      this.found = more ? null : { of, turns };
    }
    const due = turns.filter((t) => this.looked.get(t.first)?.mark !== t.mark);
    if (!due.length) return;
    const wait = this.notBefore - Date.now();
    if (wait > 0) this.later(wait);
    else void this.go(s, began, due, more);
  }

  /** Shown again after nobody saw it: its files looked at anew */
  again(): void {
    if (Date.now() - this.askedAt < AGAIN_MS) return;
    for (const t of this.looked.values()) t.mark = "";
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private later(ms: number): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      if (!this.disposed) this.changed();
    }, ms);
  }

  // The newest turns first, whole ones, as many as fit (one that doesn't alone: its newest entries)
  private async go(s: AcpChatState, began: number | null, due: Turn[], more: boolean): Promise<void> {
    const items: Said[] = [], asked: { turn: Turn; keys: string[] }[] = [];
    let left = SAID_CHARS;
    for (const turn of due.reverse()) {
      const size = turn.items.reduce((n, it) => n + sizeOf(it), 0);
      if (size > left && asked.length) break;
      const fits = size <= left ? turn.items : turn.items.filter((_, i) => turn.items.slice(i).reduce((n, it) => n + sizeOf(it), 0) <= left);
      left -= Math.min(size, left);
      items.unshift({ kind: "you", at: turn.at }, ...fits);
      asked.push({ turn, keys: fits.flatMap((it) => ("key" in it ? [it.key] : [])) });
    }
    const from = Date.now();
    this.asking = true;
    let answer: Record<string, any> = {};
    try {
      answer = await this.ask(JSON.stringify({ cwd: s.cwd, began, items }));
    } catch {
      // (no answer: as one that failed)
    }
    this.asking = false;
    if (this.disposed) return;
    this.askedAt = Date.now();
    const ok = answer.ok === true && Array.isArray(answer.lines);
    this.notBefore = this.askedAt + (ok ? Math.max(PACE_MS, 4 * (this.askedAt - from)) : FAILED_MS);
    if (this.state !== s) return this.changed();
    if (ok) {
      for (const { turn, keys } of asked) {
        for (const k of this.looked.get(turn.first)?.keys ?? []) this.lines.delete(k), this.names.delete(k);
        this.looked.set(turn.first, { mark: turn.mark, keys });
      }
      const at = new Map(s.entries.map((e) => [e.kind === "tool" ? toolKey(e.id) : e.id, e.at]));
      const keys = new Set(asked.flatMap((a) => a.keys));
      for (const [key, lines] of linesOf(answer.lines, keys, at)) this.lines.set(key, lines);
      for (const [key, names] of namesOf(answer.names, keys)) this.names.set(key, names);
      newest(this.lines, at);
      newest(this.names, at);
    }
    this.changed();
    if (more || asked.length < due.length) this.later(this.notBefore - Date.now());
  }

  // The turns that could name a file; more: not all of its words were looked at yet (LOOK_CHARS)
  private turnsOf(s: AcpChatState, began: number | null): { turns: Turn[]; more: boolean } {
    const turns: Turn[] = [];
    const last = s.entries.at(-1);
    let left = LOOK_CHARS, more = false;
    let items: Said[] = [], marks: string[] = [], steps = 0;
    for (let i = s.entries.length - 1; i >= 0; i--) {
      const e = s.entries[i];
      let named = false;
      const replayed = e.at <= s.historyTill;
      const ended = e !== last || endedReply(s);
      const of = e.kind === "tool" ? s.tools.get(e.id) : e.kind === "reply" && ended ? e : undefined;
      if (of && left > 0) {
        const mark = "text" in of ? `${of.text.length}|${of.files?.length ?? 0}` : `${of.status}|${of.chars}|${of.files?.length ?? 0}`;
        let q = this.quick.get(of);
        if (q?.mark !== mark) {
          left -= "text" in of ? of.text.length : of.output.length;
          this.quick.set(of, (q = { mark, said: "text" in of ? replySaid(e.id, of) : stepSaid(of, s.cwd) }));
        }
        if (q.said) {
          if (steps && items.length) items.unshift({ kind: "steps", n: steps });
          steps = 0;
          const said = q.said.kind === "tool" && replayed && began === null ? { ...q.said, output: undefined } : q.said;
          items.unshift({ ...said, at: replayed ? began : e.at });
          marks.unshift(`${e.id}:${mark}`);
          named = true;
        }
      } else if (of) more = true;
      if (!named && (e.kind === "tool" || e.kind === "form")) steps++;
      if (e.kind !== "you" && i > 0) continue;
      if (items.length) turns.unshift({ first: e.id, at: replayed ? began : e.at, mark: marks.join(" "), items });
      items = [];
      marks = [];
      steps = 0;
    }
    return { turns, more };
  }
}

// LINES_MAX of them, the newest; none of an entry the chat let go
function newest(of: Map<string, unknown[]>, at: ReadonlyMap<string, number>): void {
  let left = LINES_MAX;
  for (const key of [...at.keys()].reverse()) {
    const lines = of.get(key);
    if (!lines) continue;
    if (lines.length > left) of.delete(key);
    left = Math.max(0, left - lines.length);
  }
  for (const key of of.keys()) if (!at.has(key)) of.delete(key);
}

// What of a chat could name a file, by what changes with it: its entries, the last one's words once it has ended, its
// steps that went through, and what of it is its history
function whatOf(s: AcpChatState, began: number | null): string {
  const last = s.entries.at(-1);
  const said = last?.kind === "reply" && endedReply(s) ? `${last.text.length}|${last.files?.length ?? 0}` : "";
  return `${s.entries.length} ${last?.id} ${said} ${s.finished} ${s.historyTill} ${began}`;
}

// The last entry, a reply, has ended: nothing is added to it
const endedReply = (s: AcpChatState) => s.apart || s.state !== "working";

function replySaid(key: string, r: { text: string; files?: string[] }): Naming | null {
  const names = NAMES.test(r.text) || NAMES_DOC.test(r.text);
  const files = shownFiles(r.files);
  return names || files.length ? { kind: "claude", key, at: null, text: names ? r.text : "", ...(files.length ? { files } : {}) } : null;
}

// A step that went through: the files its edits left there, those a command says it made, those it hands over
function stepSaid(t: AcpToolCall, cwd: string): Naming | null {
  if (t.status !== "completed") return null;
  const whole = new Map(t.diffs.filter((d) => d.from === undefined && !d.cut).map((d) => [posix.resolve(cwd || "/", d.path), d]));
  const edited = (t.diffs.length || t.kind === "edit" ? [...new Set(filesOf(t, cwd))] : []).filter((f) => EDITED.test(f))
    .filter((f) => !(whole.get(f)?.newText === "" && whole.get(f)?.oldText)) // (taken away)
    .map((f) => (/\.(?:md|markdown)$/i.test(f) && whole.has(f) ? { path: f, text: whole.get(f)!.newText.slice(0, HEAD_CHARS) } : { path: f }));
  const files = LOOKS.has(t.kind) ? [] : shownFiles(t.files);
  const output = t.kind === "execute" && NAMES_SHOWN.test(t.output) ? t.output : undefined;
  if (!edited.length && !files.length && output === undefined) return null;
  return { kind: "tool", key: toolKey(t.id), at: null, ...(edited.length ? { edited } : {}), ...(output !== undefined ? { output } : {}), ...(files.length ? { files } : {}) };
}

function shownFiles(files: readonly string[] | undefined): string[] {
  return (files ?? []).filter((f) => KINDS.some(([, ends]) => ends.test(f)));
}

function sizeOf(it: Said): number {
  if (!("key" in it)) return 0;
  const files = (it.files ?? []).reduce((n, f) => n + f.length, 0);
  return files + (it.kind === "claude" ? it.text.length : (it.output?.length ?? 0) + (it.edited ?? []).reduce((n, e) => n + e.path.length + (e.text?.length ?? 0), 0));
}

/** pane.py --named's lines as items, by the item each is under: only of keys (those asked about; at: when each was), each
 * line's file by its whole path, its kind by the path's ending, never as the answer says it */
export function linesOf(lines: unknown[], keys: ReadonlySet<string>, at: ReadonlyMap<string, number>): Map<string, PaneItem[]> {
  const out = new Map<string, PaneItem[]>();
  for (const l of lines.slice(-LINES_MAX)) {
    const { key, of, text, made } = (typeof l === "object" && l !== null ? l : {}) as Record<string, any>;
    if (typeof of !== "string" || !keys.has(of) || typeof key !== "string" || !key.startsWith(`${of}/made/`) || !/^\d{1,3}$/.test(key.slice(of.length + 6))) continue;
    const file = fileOf(made), type = file && KINDS.find(([, ends]) => ends.test(file.path))?.[0];
    const had = out.get(of) ?? [];
    if (!file || !type || had.some((it) => it.key === key)) continue;
    const { path, ...more } = file;
    const name = posix.basename(path);
    const title = type === "plan" && typeof text === "string" && text.startsWith("Plan: ") && text.length <= 200 ? text : name;
    had.push({
      kind: "made", key, of, at: at.get(of) ?? null, text: showControls(title),
      made: { path, type, name, ...more, ...(VIDEO.test(path) ? { video: true } : {}), ...(made.gone === true ? { gone: true } : {}) },
    });
    out.set(of, had);
  }
  return out;
}

/** Its names, as those: documents and PDFs alone, by the reply that names each */
export function namesOf(names: unknown, keys: ReadonlySet<string>): Map<string, Named[]> {
  const out = new Map<string, Named[]>();
  for (const n of Array.isArray(names) ? names.slice(-LINES_MAX) : []) {
    const file = fileOf(n);
    if (!file || !keys.has(n.of) || !NAMED.test(file.path)) continue;
    const title = typeof n.title === "string" && n.title.length <= 200 && { title: showControls(n.title) };
    out.set(n.of, [...(out.get(n.of) ?? []), { ...file, ...title }]);
  }
  return out;
}

// A file as an answer has it: its whole path, its size, and how a text writes it (an end of its path, from the home folder
// or the chat's, or from a folder above that)
function fileOf(v: any): Named | null {
  const path: unknown = v?.path;
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 4096 || path.includes("\0") || posix.normalize(path) !== path) return null;
  const short = (Array.isArray(v.short) ? v.short : []).filter((s: unknown) => typeof s === "string" && path.endsWith(`/${s.replace(/^(?:~\/|(?:\.\.\/)+)/, "")}`)).slice(0, 2);
  return { path, size: Number.isSafeInteger(v.size) && v.size >= 0 ? v.size : null, ...(short.length ? { short } : {}) };
}
