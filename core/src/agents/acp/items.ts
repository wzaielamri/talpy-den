// A coding agent's chat (chat.ts's state) as Talpy Chat's items, and its changes as the Review tab's, file by file.
// - Your message → "you"; the agent's reply → "claude" (the item's kind keeps its internal name; its name is the
//   agent's), its thinking an item of its own before it (thinking: true, key "<its reply's>/thinking"); a step →
//   "tool"; a note → "note". Keys are the entries' ids; a step's is toolKey(its toolCallId), apart from the others
//   whatever id the agent gave it (an ask finds its step through the state's `tools`).
// - A step's changes are unified diff lines: per file "--- a/<path>" and "+++ b/<path>" (the path in the chat's
//   folder; a file elsewhere by its own path), then each hunk's "@@" line (at the file's line numbers: a long
//   change's kept part starts at its `from`) and its lines (jsdiff, CONTEXT lines around), DIFF_CUT after a change
//   not all kept, moreChanges(n) after a step's last when it had more changes than were kept. A side over
//   DIFF_SIDE_LINES lines shows as the whole part replaced; a change of more than DIFF_EDITS lines (too slow to
//   compare: jsdiff's time grows with their square) as what differs replaced, CONTEXT alike lines around it. jsdiff's
//   "\ No newline at end of file" shows only where the two sides end differently (an agent's change is often a
//   snippet without a last newline: then it would only clutter).
// - Each step's lines and input text are made once: kept per diffs list and per input, which the reducer replaces,
//   never changes. The lines are shared between calls: read only.

import { structuredPatch } from "diff";
import type { PaneItem } from "../../shared/pane";
import { CONTEXT, cut, differing, type AcpChatState, type AcpDiff, type AcpToolCall } from "./chat";

export const INPUT_CHARS = 2048; // of a step's input, as JSON
export const DIFF_SIDE_LINES = 5000;
export const DIFF_EDITS = 500;
export const DIFF_CUT = "\\ … (cut)"; // (codeview.mjs draws a line it doesn't know as a note)
const NO_NEWLINE = "\\ No newline at end of file";

/** The note after a step's changes, or a chat's, when there were more changes than were kept (a file changed in two
 * steps counts twice) */
export function moreChanges(n: number): string {
  return `\\ … and ${n} more ${n === 1 ? "change" : "changes"} not shown`;
}

const STATUS = { pending: "open", in_progress: "open", completed: "ok", failed: "error" } as const;

const STEP_LINES = new WeakMap<AcpDiff[], string[]>();
const INPUT_TEXT = new WeakMap<object, string>();

/** A step's item key: its toolCallId, apart from the keys of the chat's other items */
export function toolKey(toolCallId: string): string {
  return `tool/${toolCallId}`;
}

export function toPaneItems(s: AcpChatState, agentName: string): PaneItem[] {
  const items: PaneItem[] = [];
  for (const e of s.entries) {
    switch (e.kind) {
      case "you":
        items.push({ kind: "you", key: e.id, text: e.text, at: e.at });
        break;
      case "reply":
        if (/\S/.test(e.thinking)) items.push({ kind: "claude", key: `${e.id}/thinking`, name: agentName, text: e.thinking, thinking: true, at: e.at });
        if (/\S/.test(e.text)) items.push({ kind: "claude", key: e.id, name: agentName, text: e.text, at: e.at });
        break;
      case "tool": {
        const t = s.tools.get(e.id);
        if (t) items.push(toolItem(t, s.cwd, e.at));
        break;
      }
      case "note":
        items.push(e.error ? { kind: "note", key: e.id, text: e.text, error: true, at: e.at } : { kind: "note", key: e.id, text: e.text, at: e.at });
        break;
    }
  }
  return items;
}

/** What the chat changed, per file, from the steps that completed (a failed or a refused one changed nothing); hunk
 * lines only, as the Review tab reads them. A step whose old text is the file's text so far goes on from it, so a
 * file's whole texts give one change, from its first old text (nothing, for a new file) to its last new text; any
 * other change (a snippet, a long change's part) shows as its own hunks, in turn. A file back as it was isn't listed.
 * Changes past a step's MAX_LIST, not kept, are counted last: path "", and moreChanges(n) its one line. */
export function reviewOf(s: AcpChatState): { path: string; diff: string[] }[] {
  const files = new Map<string, { was: string; now: string; from: number; cut: boolean; whole: boolean }[]>();
  let more = 0;
  for (const e of s.entries) {
    const t = e.kind === "tool" ? s.tools.get(e.id) : undefined;
    if (t?.status !== "completed") continue;
    more += t.moreDiffs ?? 0;
    for (const d of t.diffs) {
      let parts = files.get(d.path);
      if (!parts) files.set(d.path, (parts = []));
      const whole = d.from === undefined && !d.cut;
      const last = parts[parts.length - 1];
      if (whole && last?.whole && d.oldText === last.now) last.now = d.newText;
      else parts.push({ was: d.oldText ?? "", now: d.newText, from: d.from ?? 0, cut: !!d.cut, whole });
    }
  }
  const out: { path: string; diff: string[] }[] = [];
  for (const [path, parts] of files) {
    const diff = parts.flatMap((p) => changeLines(path, p.was, p.now, p.from, p.cut));
    if (diff.length) out.push({ path, diff });
  }
  if (more) out.push({ path: "", diff: [moreChanges(more)] });
  return out;
}

function toolItem(t: AcpToolCall, cwd: string, at: number): PaneItem {
  const it: PaneItem = {
    kind: "tool",
    key: toolKey(t.id),
    name: t.title,
    line: t.title,
    toolKind: t.kind,
    status: STATUS[t.status],
    output: t.output,
    diff: stepLines(t, cwd),
    at,
  };
  if (t.input !== undefined) it.input = inputText(t.input);
  if (t.locations.length) it.locations = t.locations;
  return it;
}

// A step's input as JSON, cut to INPUT_CHARS (a long string cut before it's made JSON)
function inputText(input: unknown): string {
  if (typeof input === "string") return cut(JSON.stringify(input.length > INPUT_CHARS ? input.slice(0, INPUT_CHARS) : input), INPUT_CHARS);
  if (input === null || typeof input !== "object") return cut(JSON.stringify(input) ?? "", INPUT_CHARS);
  let text = INPUT_TEXT.get(input);
  if (text === undefined) INPUT_TEXT.set(input, (text = cut(JSON.stringify(input, null, 2), INPUT_CHARS)));
  return text;
}

/** A step's changes as its item shows them: each file's headers and its lines (a file the same as it was: none), and
 * how many more changes it had (kept per diffs list: its count of more comes with it, in the same update). Shared
 * between calls: read only */
export function stepLines(t: AcpToolCall, cwd: string): string[] {
  let lines = STEP_LINES.get(t.diffs);
  if (!lines) {
    lines = t.diffs.flatMap((d) => {
      const change = changeLines(d.path, d.oldText ?? "", d.newText, d.from ?? 0, !!d.cut);
      if (!change.length) return [];
      const [a, b] = headsOf(d.path, cwd);
      return [`--- ${a}`, `+++ ${b}`, ...change];
    });
    if (t.moreDiffs) lines.push(moreChanges(t.moreDiffs));
    STEP_LINES.set(t.diffs, lines);
  }
  return lines;
}

// "a/src/x.ts" for a file in the chat's folder (or a relative path); "/etc/hosts" for one elsewhere
function headsOf(path: string, cwd: string): [string, string] {
  const dir = cwd.endsWith("/") ? cwd : `${cwd}/`;
  const rel = path.startsWith(dir) ? path.slice(dir.length) : path.startsWith("/") ? null : path;
  return rel === null ? [path, path] : [`a/${rel}`, `b/${rel}`];
}

// One change's hunks, at the file's lines (from: the lines before its kept part), DIFF_CUT after when not all of it
// is kept
function changeLines(path: string, was: string, now: string, from: number, wasCut: boolean): string[] {
  const lines = hunkLines(path, was, now, from);
  if (wasCut) lines.push(DIFF_CUT);
  return lines;
}

function hunkLines(path: string, was: string, now: string, from: number): string[] {
  if (was === now) return [];
  if (longer(was, DIFF_SIDE_LINES) || longer(now, DIFF_SIDE_LINES)) {
    const a = linesOf(was), b = linesOf(now);
    return [hunkHead(1 + from, a.length, 1 + from, b.length), ...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  }
  const patch = structuredPatch(path, path, was, now, "", "", { context: CONTEXT, maxEditLength: DIFF_EDITS });
  if (!patch) return replaced(was, now, from);
  const ends = was.endsWith("\n") === now.endsWith("\n"); // (both end alike: no "No newline" line)
  return patch.hunks.flatMap((h) => [
    hunkHead(h.oldStart + from, h.oldLines, h.newStart + from, h.newLines),
    ...(ends ? h.lines.filter((l) => l !== NO_NEWLINE) : h.lines),
  ]);
}

// A change too long to compare: what differs replaced, the CONTEXT alike lines before and after it around it
function replaced(was: string, now: string, from: number): string[] {
  const part = differing(was, now);
  const a = linesOf(part.a), b = linesOf(part.b);
  const at = 1 + from + part.from;
  return [
    hunkHead(at, a.length, at, b.length),
    ...a.slice(0, part.before).map((l) => ` ${l}`),
    ...a.slice(part.before, a.length - part.after).map((l) => `-${l}`),
    ...b.slice(part.before, b.length - part.after).map((l) => `+${l}`),
    ...a.slice(a.length - part.after).map((l) => ` ${l}`),
  ];
}

// "@@ -1,2 +1,2 @@"; an empty side starts at the line before (0 for an empty file), as unified diffs have it
function hunkHead(oldStart: number, oldLines: number, newStart: number, newLines: number): string {
  return `@@ -${oldLines ? oldStart : oldStart - 1},${oldLines} +${newLines ? newStart : newStart - 1},${newLines} @@`;
}

// Has text more than max lines (a last one without "\n" counts)
function longer(text: string, max: number): boolean {
  let n = text && !text.endsWith("\n") ? 1 : 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) if (++n > max) return true;
  return n > max;
}

function linesOf(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
}
