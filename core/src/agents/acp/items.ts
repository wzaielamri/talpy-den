// A coding agent's chat (chat.ts's state) as Talpy Chat's items, and its changes as the Review tab's, file by file.
// - Your message → "you"; the agent's reply → "claude" (the item's kind keeps its internal name; its name is the
//   agent's), its thinking an item of its own before it (thinking: true, key "<its reply's>/thinking"); a step →
//   "tool"; a note → "note"; a form you answered → what was asked, as Claude's answered question is ("tool" with
//   asked), and your answer under it ("you", answered, key "<its>/answer"). Keys are the entries' ids; a step's is toolKey(its toolCallId), apart from the others
//   whatever id the agent gave it (an ask finds its step through the state's `tools`).
// - What a reply or a step made or names (made.ts's lines) and the pictures it sent as their bytes ("made", key "<its>/picture/<n>",
//   its step the picture's id) come right after it, a picture also where the reply has no words; what a reply only names
//   is in its own item (names).
// - A step's changes are unified diff lines as Claude's edits have theirs (no "---"/"+++" lines, which the chat's diff
//   draws as a line taken out and one added): each hunk's "@@" line (at the file's line numbers: a long change's kept
//   part starts at its `from`) and its lines (jsdiff, CONTEXT lines around), DIFF_CUT after a change not all kept,
//   moreChanges(n) after a step's last when it had more changes than were kept. A step that changes several files
//   names each before its lines (fileLine: the path in the chat's folder, a file elsewhere by its own path). A side
//   over DIFF_SIDE_LINES lines shows as the whole part replaced; a change of more than DIFF_EDITS lines (too slow to
//   compare: jsdiff's time grows with their square) as what differs replaced, CONTEXT alike lines around it. jsdiff's
//   "\ No newline at end of file" shows only where the two sides end differently (an agent's change is often a
//   snippet without a last newline: then it would only clutter), as NO_NEWLINE.
// - Notes in the lines (DIFF_CUT, moreChanges, NO_NEWLINE, a file's name) are lines that start with none of a diff's
//   marks, as Claude's "… (12 more lines)": the chat's diff (codeview.mjs diffRows) draws each as a note.
// - Each step's lines and input text are made once: kept per diffs list and per input, which the reducer replaces,
//   never changes. The lines are shared between calls: read only.

import { posix } from "node:path";
import { structuredPatch } from "diff";
import { showLines } from "../../shared/model";
import type { PaneItem } from "../../shared/pane";
import { CONTEXT, cut, differing, LINE_CHARS, plainPrinted, TERMINAL_MARKS, type AcpChatState, type AcpDiff, type AcpPicture, type AcpToolCall } from "./chat";
import { toolKey } from "./ids";
import type { AcpMade } from "./made";

export { toolKey };

export const INPUT_CHARS = 2048; // of a step's input, as JSON
export const DIFF_SIDE_LINES = 5000;
export const DIFF_EDITS = 500;
export const DIFF_CUT = "… (cut)"; // (codeview.mjs draws a line it doesn't know as a note)
export const NO_NEWLINE = "No newline at end of file";
const JSDIFF_NO_NEWLINE = "\\ No newline at end of file";

/** The note after a step's changes, or a chat's, when there were more changes than were kept (a file changed in two
 * steps counts twice) */
export function moreChanges(n: number): string {
  return `… and ${n} more ${n === 1 ? "change" : "changes"} not shown`;
}

const STATUS = { pending: "open", in_progress: "open", completed: "ok", failed: "error" } as const;

const STEP_LINES = new WeakMap<AcpDiff[], string[]>();
const INPUT_TEXT = new WeakMap<object, string>();

/** An answered form's first line, so its first question never reads as the agent's words: the message it came with,
 * else (none, or one of its questions' own words) who asked, as its title said while it waited */
export function formLead(said: string, questions: readonly { question: string }[], agentName: string): string {
  if (said && !questions.some((q) => q.question === said)) return said;
  return questions.length > 1 ? `${agentName} asked you ${questions.length} questions:` : `${agentName} asked you:`;
}

export function toPaneItems(s: AcpChatState, agentName: string, made?: Pick<AcpMade, "lines" | "names"> | null): PaneItem[] {
  const items: PaneItem[] = [];
  const under = (key: string, at: number, pictures: readonly string[] | undefined) => {
    pictures?.forEach((id, n) => {
      const p = s.pictures.get(id);
      if (p) items.push(pictureLine(key, n, id, p, at));
    });
    const lines = made?.lines.get(key);
    if (lines) items.push(...lines);
  };
  for (const e of s.entries) {
    switch (e.kind) {
      case "you":
        items.push({ kind: "you", key: e.id, text: e.text, at: e.at });
        break;
      case "reply":
        if (/\S/.test(e.thinking)) items.push({ kind: "claude", key: `${e.id}/thinking`, name: agentName, text: e.thinking, thinking: true, at: e.at });
        const names = made?.names.get(e.id);
        if (/\S/.test(e.text)) items.push({ kind: "claude", key: e.id, name: agentName, text: e.text, at: e.at, ...(names ? { names } : {}) });
        under(e.id, e.at, e.pictures);
        break;
      case "tool": {
        const t = s.tools.get(e.id);
        if (!t) break;
        items.push(toolItem(t, s.cwd, e.at));
        under(toolKey(t.id), e.at, t.pictures);
        break;
      }
      case "note":
        items.push(e.error ? { kind: "note", key: e.id, text: e.text, error: true, at: e.at } : { kind: "note", key: e.id, text: e.text, at: e.at });
        break;
      case "form":
        // (as an answered question of Claude's: its card, the form's own words first (formLead), your answer right under it)
        items.push({ kind: "tool", key: e.id, status: "ok", asked: { state: e.state, questions: e.questions, title: formLead(e.said, e.questions, agentName) }, at: e.at });
        if (e.answer) items.push({ kind: "you", key: `${e.id}/answer`, text: e.answer, answered: "question", at: e.at });
        break;
    }
  }
  return items;
}

// A picture's line: as one a file has, with no path; what it shows is the state's own, by its id (read.ts picture)
function pictureLine(of: string, n: number, id: string, p: AcpPicture, at: number): PaneItem {
  return { kind: "made", key: `${of}/picture/${n}`, of, at, text: p.name,
           made: { path: "", type: "picture", name: p.name, size: p.size, ...(p.data === null ? { gone: true } : { step: id }) } };
}

/** What the chat changed, per file, from the steps that completed (a failed or a refused one changed nothing); hunk
 * lines only, as the Review tab reads them. A step whose old text is the file's text so far goes on from it, so a
 * file's whole texts give one change, from its first old text (nothing, for a new file) to its last new text; any
 * other change (a snippet, a long change's part) shows as its own hunks, in turn. A file back as it was isn't listed.
 * created: the chat made it (its first change has no old text). Changes past a step's MAX_LIST, not kept, are counted
 * (notShown: moreChanges(n) says it after the file's lines) under the step's own last file that's listed; none of its
 * files listed (all back as they were): under its last file, listed for that alone. Never a file without its path: the
 * Review tab lists files by their paths. */
export function reviewOf(s: AcpChatState): ReviewedFile[] {
  const { files, more } = partsOf(s);
  const out: ReviewedFile[] = [];
  for (const [path, file] of files) {
    const diff = file.parts.flatMap((p) => changeLines(path, p.was, p.now, p.from, p.cut));
    if (diff.length) out.push(file.created ? { path, diff, created: true } : { path, diff });
  }
  if (!more.length) return out;
  const listed = new Map(out.map((f) => [f.path, f]));
  for (const { paths, n } of more) {
    let under: ReviewedFile | undefined;
    for (let i = paths.length - 1; i >= 0 && !under; i--) under = listed.get(paths[i]);
    if (!under) {
      const path = paths[paths.length - 1];
      listed.set(path, (under = { path, diff: [] }));
      out.push(under);
    }
    under.notShown = (under.notShown ?? 0) + n;
  }
  return out;
}

/** The files reviewOf lists, by their paths alone (nothing is compared but a file's whole texts), in its order: a row's
 * ±N, which opens the Review tab */
export function reviewedPaths(s: AcpChatState): string[] {
  const { files, more } = partsOf(s);
  const out = new Set([...files].filter(([, f]) => f.parts.some((p) => p.cut || p.was !== p.now)).map(([path]) => path));
  for (const { paths } of more) if (!paths.some((p) => out.has(p))) out.add(paths[paths.length - 1]);
  return [...out];
}

// Each file its finished steps changed: whether the chat made it, and its changes in turn (reviewOf); more: a step's
// files, and how many changes it had past those kept
interface Changed { created: boolean; parts: { was: string; now: string; from: number; cut: boolean; whole: boolean }[] }
function partsOf(s: AcpChatState): { files: Map<string, Changed>; more: { paths: string[]; n: number }[] } {
  const files = new Map<string, Changed>();
  const more: { paths: string[]; n: number }[] = [];
  for (const e of s.entries) {
    const t = e.kind === "tool" ? s.tools.get(e.id) : undefined;
    if (t?.status !== "completed") continue;
    for (const d of t.diffs) {
      let file = files.get(d.path);
      if (!file) files.set(d.path, (file = { created: d.oldText === null, parts: [] }));
      const parts = file.parts;
      const whole = d.from === undefined && !d.cut;
      const last = parts[parts.length - 1];
      if (whole && last?.whole && d.oldText === last.now) last.now = d.newText;
      else parts.push({ was: d.oldText ?? "", now: d.newText, from: d.from ?? 0, cut: !!d.cut, whole });
    }
    if (t.moreDiffs && t.diffs.length) more.push({ paths: t.diffs.map((d) => d.path), n: t.moreDiffs });
  }
  return { files, more };
}

/** The files its finished steps changed, whole paths: each change's, and where a step that edits, deletes or moves
 * says it worked when it names no change */
export function changedFiles(s: AcpChatState): Set<string> {
  const files = new Set<string>();
  for (const t of s.tools.values()) for (const f of filesOf(t, s.cwd)) files.add(f);
  return files;
}
/** A step's, as changedFiles has them; one that isn't finished, or failed: none */
export function filesOf(t: AcpToolCall, cwd: string): string[] {
  if (t.status !== "completed") return [];
  return (t.diffs.length ? t.diffs : CHANGES.has(t.kind) ? t.locations : []).map((f) => posix.resolve(cwd || "/", f.path));
}
const CHANGES: ReadonlySet<string> = new Set(["edit", "delete", "move"]); // (ACP's kinds of a step that changes files)

/** A file of the Review tab, as reviewOf makes it: its path, its hunk lines; created: the chat made it; notShown: how
 * many more changes its step had, past MAX_LIST (moreChanges says it, after its lines) */
export interface ReviewedFile {
  path: string;
  diff: string[];
  created?: true;
  notShown?: number;
}

// (its title, the line you read before you allow it: what reorders, hides or blanks out text written out, showLines;
// cut as every name is, before and after that, as each redraw makes it again: an ask about it has it whole)
function toolItem(t: AcpToolCall, cwd: string, at: number): PaneItem {
  const title = cut(showLines(cut(t.title, LINE_CHARS)), LINE_CHARS);
  const it: PaneItem = {
    kind: "tool",
    key: toolKey(t.id),
    name: title,
    line: title,
    toolKind: t.kind,
    status: STATUS[t.status],
    output: printedSoFar(t),
    diff: stepLines(t, cwd),
    at,
  };
  if (t.input !== undefined) it.input = inputText(t.input);
  if (t.locations.length) it.locations = t.locations;
  return it;
}

// Its output; what a command at work printed so far as a terminal would show it (chat.ts makes it so for good as it ends:
// a piece may end in the middle of an escape)
function printedSoFar(t: AcpToolCall): string {
  const ended = t.status === "completed" || t.status === "failed";
  return t.printed && !ended && TERMINAL_MARKS.test(t.output) ? plainPrinted(t.output) : t.output;
}

// A step's input as JSON, cut to INPUT_CHARS (a long string cut before it's made JSON)
function inputText(input: unknown): string {
  if (typeof input === "string") return cut(JSON.stringify(input.length > INPUT_CHARS ? input.slice(0, INPUT_CHARS) : input), INPUT_CHARS);
  if (input === null || typeof input !== "object") return cut(JSON.stringify(input) ?? "", INPUT_CHARS);
  let text = INPUT_TEXT.get(input);
  if (text === undefined) INPUT_TEXT.set(input, (text = cut(JSON.stringify(input, null, 2), INPUT_CHARS)));
  return text;
}

/** A step's changes as its item shows them: each file's lines (a file the same as it was: none), each named first
 * when it changes several (fileLine), and how many more changes it had (kept per diffs list: its count of more comes
 * with it, in the same update). Shared between calls: read only */
export function stepLines(t: AcpToolCall, cwd: string): string[] {
  let lines = STEP_LINES.get(t.diffs);
  if (!lines) {
    const changes = t.diffs.map((d) => ({ path: d.path, lines: changeLines(d.path, d.oldText ?? "", d.newText, d.from ?? 0, !!d.cut) }))
      .filter((c) => c.lines.length);
    lines = changes.length > 1 ? changes.flatMap((c) => [fileLine(c.path, cwd), ...c.lines]) : changes.flatMap((c) => c.lines);
    if (t.moreDiffs) lines.push(moreChanges(t.moreDiffs));
    STEP_LINES.set(t.diffs, lines);
  }
  return lines;
}

// An ask's change: its first ASK_DIFF_LINES lines, each ASK_LINE_CHARS at most (Claude's ask is cut at the same 400:
// talpy_den.py DIFF_LINES; the chat's lines at pane.py's DIFF_LINE_CHARS), then how many more; a line cut says how many
// more characters it had (what's past the cut is part of what you allow: never cut unsaid)
export const ASK_DIFF_LINES = 400, ASK_LINE_CHARS = 500;

/** A step's changes as an ask about it shows them (stepLines', cut: an ask goes to every window with every push).
 * Shared between calls: read only */
export function askLines(t: AcpToolCall, cwd: string): string[] {
  const lines = stepLines(t, cwd);
  if (lines.length <= ASK_DIFF_LINES && lines.every((l) => l.length <= ASK_LINE_CHARS)) return lines;
  const shown = lines.slice(0, ASK_DIFF_LINES).map((l) => (l.length > ASK_LINE_CHARS ? cutLine(l) : l));
  if (lines.length > ASK_DIFF_LINES) shown.push(`… (${lines.length - ASK_DIFF_LINES} more lines)`);
  return shown;
}

// A line cut at ASK_LINE_CHARS, never in the middle of a character (a surrogate pair's first half goes past the cut
// with its second), and how many more it had past the cut, as its length counts them
function cutLine(l: string): string {
  const high = l.charCodeAt(ASK_LINE_CHARS - 1);
  const at = high >= 0xd800 && high <= 0xdbff ? ASK_LINE_CHARS - 1 : ASK_LINE_CHARS;
  return `${l.slice(0, at)}… (${l.length - at} more characters)`;
}

// A file's name, a note before its lines: its path in the chat's folder (a relative one as it came), a file elsewhere
// by its own path; "./" first where it would read as a line of the change (taken out, added, alike, a hunk's)
function fileLine(path: string, cwd: string): string {
  const dir = cwd.endsWith("/") ? cwd : `${cwd}/`;
  const name = cwd && path.startsWith(dir) ? path.slice(dir.length) : path;
  return /^(?:[-+ ]|@@)/.test(name) ? `./${name}` : name;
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
    return [hunkHead(1 + from, a.length, 1 + from, b.length), ...a.map((l) => `-${l}`), ...unended(was, now), ...b.map((l) => `+${l}`), ...unended(now, was)];
  }
  const patch = structuredPatch(path, path, was, now, "", "", { context: CONTEXT, maxEditLength: DIFF_EDITS });
  if (!patch) return replaced(was, now, from);
  const ends = was.endsWith("\n") === now.endsWith("\n"); // (both end alike: no "No newline" line)
  return patch.hunks.flatMap((h) => [
    hunkHead(h.oldStart + from, h.oldLines, h.newStart + from, h.newLines),
    ...(ends ? h.lines.filter((l) => l !== JSDIFF_NO_NEWLINE) : h.lines.map((l) => (l === JSDIFF_NO_NEWLINE ? NO_NEWLINE : l))),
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
    ...(part.after ? [] : unended(was, now)),
    ...b.slice(part.before, b.length - part.after).map((l) => `+${l}`),
    ...(part.after ? [] : unended(now, was)),
    ...a.slice(a.length - part.after).map((l) => ` ${l}`),
  ];
}

// After a side's last line, where the two sides end differently: whether that side has no newline at its end (a
// last line taken out or put in as it is, but for that, would read the same on both sides)
function unended(side: string, other: string): string[] {
  return side && !side.endsWith("\n") && other.endsWith("\n") ? [NO_NEWLINE] : [];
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
