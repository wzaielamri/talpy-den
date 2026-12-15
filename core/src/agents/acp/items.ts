// A coding agent's chat (chat.ts's state) as Talpy Chat's items, and its changes as the Review tab's, file by file.
// - Your message → "you"; the agent's reply → "claude" (the item's kind keeps its internal name; its name is the
//   agent's), its thinking an item of its own before it (thinking: true, key "<its reply's>/thinking"); a step →
//   "tool"; a note → "note". Keys are the entries' ids (a step's: its toolCallId).
// - A step's changes are unified diff lines: per file "--- a/<path>" and "+++ b/<path>" (the path in the chat's
//   folder; a file elsewhere by its own path), then each hunk's "@@" line and its lines (jsdiff, 3 lines of context).
//   A side over DIFF_SIDE_LINES lines, or a change of more than DIFF_EDITS lines (too slow to compare: jsdiff's time
//   grows with their square), shows as the whole file replaced. Each step's lines and input text are made once
//   (kept per diff and per input; the reducer replaces those, never changes them).

import { structuredPatch } from "diff";
import type { PaneItem } from "../../shared/pane";
import { cut, type AcpChatState, type AcpToolCall } from "./chat";

export const INPUT_CHARS = 2048; // of a step's input, as JSON
export const DIFF_SIDE_LINES = 5000;
export const DIFF_EDITS = 500;

const STATUS = { pending: "open", in_progress: "open", completed: "ok", failed: "error" } as const;

type Diff = AcpToolCall["diffs"][number];
const DIFF_LINES = new WeakMap<Diff, string[]>();
const INPUT_TEXT = new WeakMap<object, string>();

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

/** What the chat changed, per file: its first oldText (nothing, for a new file) against its last newText, from the
 * steps that completed (a failed or a refused one changed nothing); hunk lines only, as the Review tab reads them. A
 * file back as it was isn't listed. */
export function reviewOf(s: AcpChatState): { path: string; diff: string[] }[] {
  const files = new Map<string, { was: string; now: string }>();
  for (const e of s.entries) {
    const t = e.kind === "tool" ? s.tools.get(e.id) : undefined;
    if (t?.status !== "completed") continue;
    for (const d of t.diffs) {
      const f = files.get(d.path);
      if (f) f.now = d.newText;
      else files.set(d.path, { was: d.oldText ?? "", now: d.newText });
    }
  }
  const out: { path: string; diff: string[] }[] = [];
  for (const [path, f] of files) {
    const diff = hunkLines(path, f.was, f.now);
    if (diff.length) out.push({ path, diff });
  }
  return out;
}

function toolItem(t: AcpToolCall, cwd: string, at: number): PaneItem {
  const it: PaneItem = {
    kind: "tool",
    key: t.id,
    name: t.title,
    line: t.title,
    toolKind: t.kind,
    status: STATUS[t.status],
    output: t.output,
    diff: t.diffs.flatMap((d) => diffLines(d, cwd)),
    at,
  };
  if (t.input !== undefined) it.input = inputText(t.input);
  if (t.locations.length) it.locations = t.locations;
  return it;
}

function inputText(input: unknown): string {
  if (input === null || typeof input !== "object") return cut(JSON.stringify(input) ?? "", INPUT_CHARS);
  let text = INPUT_TEXT.get(input);
  if (text === undefined) INPUT_TEXT.set(input, (text = cut(JSON.stringify(input, null, 2), INPUT_CHARS)));
  return text;
}

// One file's change in a step: its headers and hunks (none when it's the same)
function diffLines(d: Diff, cwd: string): string[] {
  let lines = DIFF_LINES.get(d);
  if (!lines) {
    const hunks = hunkLines(d.path, d.oldText ?? "", d.newText);
    const [a, b] = headsOf(d.path, cwd);
    lines = hunks.length ? [`--- ${a}`, `+++ ${b}`, ...hunks] : [];
    DIFF_LINES.set(d, lines);
  }
  return lines;
}

// "a/src/x.ts" for a file in the chat's folder (or a relative path); "/etc/hosts" for one elsewhere
function headsOf(path: string, cwd: string): [string, string] {
  const dir = cwd.endsWith("/") ? cwd : `${cwd}/`;
  const rel = path.startsWith(dir) ? path.slice(dir.length) : path.startsWith("/") ? null : path;
  return rel === null ? [path, path] : [`a/${rel}`, `b/${rel}`];
}

function hunkLines(path: string, was: string, now: string): string[] {
  if (was === now) return [];
  if (!longer(was, DIFF_SIDE_LINES) && !longer(now, DIFF_SIDE_LINES)) {
    const patch = structuredPatch(path, path, was, now, "", "", { context: 3, maxEditLength: DIFF_EDITS });
    if (patch) return patch.hunks.flatMap((h) => [hunkHead(h.oldStart, h.oldLines, h.newStart, h.newLines), ...h.lines]);
  }
  const a = linesOf(was), b = linesOf(now);
  return [hunkHead(1, a.length, 1, b.length), ...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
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
