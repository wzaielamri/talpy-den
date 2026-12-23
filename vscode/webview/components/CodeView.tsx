// Code and changes in a chat's tab, as the widget's pane shows them (the
// parsing is the widget's codeview.mjs, vendored): a diff with line numbers,
// + and −, tinted lines, the changed words marked and syntax colors, one
// line after the other or side by side (before | after) where the tab is
// wide enough; a file's lines as they are; a tool call's details (a command
// and what it printed, a file read's numbered lines, else what it was asked).

import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { changed, diffRows, highlight, language, pairs, readLines, splitRows, type DiffRow } from "../../vendor/codeview.mjs";
import type { PaneItem } from "../../../core/src/shared/pane";
import { escapedWith, frameBudget, unmarkedNote, unseenAt, wholeAt, withEscapes, type FrameBudget } from "../util/escapes";
import { I, Icon } from "../util/icons";

const TAB = "    ";
const SGR = /\x1b\[[0-9;]*m/g;

// A line of code as colored spans, mark [start, end) set off (never in the middle of a character of two code units),
// what reorders or hides its text framed (util/escapes.tsx) from budget: its view's, shared by its lines (a file's, a
// diff's, a step's: called as a function as they're made, in their order); none: its own, its note after it
export function Code({ text, lang, state, mark, budget }: { text: string; lang: string; state: { block?: boolean }; mark?: [number, number] | null;
                                                           budget?: FrameBudget }) {
  const line = text.replace(/\t/g, TAB);
  const runs = highlight(line, lang, state);
  const unseen = unseenAt(line), frames = unseen.length ? budget ?? frameBudget(line) : null;
  const part = (a: number, b: number) => (frames ? withEscapes(line, a, b, unseen, frames) : line.slice(a, b));
  const m = mark ? [wholeAt(line, mark[0], true), wholeAt(line, mark[1], false)] : null;
  const out: ComponentChildren[] = [];
  let at = 0;
  runs.forEach(([kind, s], i) => {
    const cls = kind ? `cv-${kind}` : undefined;
    const end = at + s.length;
    if (m && m[0] < end && m[1] > at) {
      const a = Math.max(at, m[0]), b = Math.min(end, m[1]);
      out.push(<span key={i} class={cls}>{part(at, a)}<mark class="cv-word">{part(a, b)}</mark>{part(b, end)}</span>);
    } else {
      out.push(cls ? <span key={i} class={cls}>{part(at, end)}</span> : part(at, end));
    }
    at = end;
  });
  if (!budget && frames?.unmarked) out.push(unmarkedNote(frames.unmarked));
  return <>{out.length ? out : " "}</>;
}

// The marks of changed words: {row index: [start, end)}
function marksOf(rows: DiffRow[]): Record<number, [number, number]> {
  const pair = pairs(rows);
  const out: Record<number, [number, number]> = {};
  for (const k of Object.keys(pair)) {
    const i = Number(k), r = rows[i], o = rows[pair[i]];
    const del = r.kind === "del";
    const c = del ? changed(r.text.replace(/\t/g, TAB), o.text.replace(/\t/g, TAB)) : changed(o.text.replace(/\t/g, TAB), r.text.replace(/\t/g, TAB));
    if (c) out[i] = del ? [c[0], c[1]] : [c[0], c[2]];
  }
  return out;
}

// The rows a folded diff shows: max of them from just before its first change
function shown(rows: DiffRow[], max: number): { rows: DiffRow[]; more: number } {
  if (!max || rows.length <= max) return { rows, more: 0 };
  const first = rows.findIndex((r) => r.kind === "add" || r.kind === "del");
  const start = Math.max(0, Math.min(first - 1, rows.length - max));
  const kept = rows.slice(start, start + max);
  return { rows: kept, more: rows.slice(start + max).filter((r) => r.kind !== "hunk").length };
}

// (guess: the width it's thought to have before it's measured, so its first drawing is likely the right one)
function useWidth(guess = 0): [{ current: HTMLDivElement | null }, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(guess);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return [ref, width];
}

// A diff (its unified lines). split: side by side where there's room (about
// 2 × 48 characters) and the change has both sides; onSplit: the switch in
// its corner (every diff follows it); width: what it's thought to be as it's first drawn (the Review tab's: the
// tab's), so a big one is drawn once, not one after the other and then side by side. Its rows are made again only
// for other lines or another layout: its width measured, or the tab drawn again, draws none of them
export function Diff({ lines, path = "", max = 0, split = false, onSplit, width: guess = 0 }: {
  lines: string[];
  path?: string;
  max?: number;
  split?: boolean;
  onSplit?: (split: boolean) => void;
  width?: number;
}) {
  const [ref, width] = useWidth(guess);
  // (worked out again only for other lines, not when the tab is redrawn)
  const { all, marks, index } = useMemo(() => {
    const rows = diffRows(lines);
    return { all: rows, marks: marksOf(rows), index: new Map(rows.map((r, i) => [r, i])) };
  }, [lines]);
  const lang = language(path);
  const twoSided = lines.some((l) => l.startsWith("-")) && lines.some((l) => l.startsWith("+"));
  const sideBySide = split && twoSided && width > 2 * 48 * 7.2;
  const rows = useMemo(() => diffBody(all, marks, index, max, lang, sideBySide), [all, max, lang, sideBySide]);
  return (
    <div class={`cv${sideBySide ? " cv-split" : ""}`} ref={ref}>
      {onSplit && twoSided ? (
        <button type="button" class="cv-switch" aria-label={split ? "One After the Other" : "Side by Side"}
          title={split ? "One After the Other: changes as removed and added lines, one after the other." : "Side by Side: changes as before | after, where the tab is wide enough."}
          onClick={(e) => { e.stopPropagation(); onSplit(!split); }}>
          <Icon name={split ? I.aboveBelow : I.sideBySide} />
        </button>
      ) : null}
      {rows}
    </div>
  );
}

// A diff's rows, one after the other or side by side (Diff's, made once for each layout), "… 12 more", and how many
// more hidden characters its rows have than are marked (one budget for them all: its notes, such as a file's name
// before its lines, framed as its other rows)
export function diffBody(all: DiffRow[], marks: Record<number, [number, number]>, index: Map<DiffRow, number>, max: number, lang: string,
                         sideBySide: boolean): ComponentChildren {
  const cut = shown(all, max);
  const left = {}, right = {}, one = {};
  const budget = frameBudget(cut.rows.map((r) => r.text));
  const no = (n: number | null) => <span class="cv-no">{n ?? ""}</span>;
  const more = cut.more ? <div class="cv-note">… {cut.more} more</div> : null;
  const rows = sideBySide
    ? splitRows(cut.rows).map((p, i) => {
        const r = (p.left ?? p.right)!;
        if (r.kind === "hunk") return i > 0 || r.text ? <div key={i} class="cv-hunk cv-wide">{i > 0 ? "⋯ " : ""}{escapedWith(r.text, budget)}</div> : null;
        if (r.kind === "note") return <div key={i} class="cv-note cv-wide">{escapedWith(r.text, budget)}</div>;
        const side = (s: DiffRow | null, st: object, which: "old" | "new") =>
          s ? (
            <div class={`cv-half ${s.kind}`}>
              {no(s[which])}
              <span class="cv-code">{Code({ text: s.text, lang, state: st, mark: marks[index.get(s) ?? -1], budget })}</span>
            </div>
          ) : <div class="cv-half cv-empty" />;
        return <div key={i} class="cv-pair">{side(p.left, left, "old")}{side(p.right, right, "new")}</div>;
      })
    : cut.rows.map((r, i) => {
        if (r.kind === "hunk") return i > 0 || r.text ? <div key={i} class="cv-hunk">{i > 0 ? "⋯ " : ""}{escapedWith(r.text, budget)}</div> : null;
        if (r.kind === "note") return <div key={i} class="cv-note">{escapedWith(r.text, budget)}</div>;
        return (
          <div key={i} class={`cv-row ${r.kind}`}>
            {no(r.kind === "del" ? r.old : r.new)}
            <span class="cv-mark">{r.kind === "add" ? "+" : r.kind === "del" ? "−" : " "}</span>
            <span class="cv-code">{Code({ text: r.text, lang, state: one, mark: marks[index.get(r) ?? -1], budget })}</span>
          </div>
        );
      });
  return (
    <>
      {rows}
      {more}
      {unmarkedNote(budget.unmarked, true)}
    </>
  );
}

// A file's lines as they are, numbered from 1 (a "… (N more lines)" note last)
export function Listing({ lines, path = "", max = 0 }: { lines: string[]; path?: string; max?: number }) {
  const lang = language(path), st = {};
  const shownLines = max && lines.length > max ? lines.slice(0, max) : lines;
  const budget = frameBudget(shownLines);
  const rows = shownLines.map((l, i) =>
    /^… \(\d+ more lines\)$/.test(l) ? <div key={i} class="cv-note">{l}</div> : (
      <div key={i} class="cv-row cv-plain"><span class="cv-no">{i + 1}</span><span class="cv-code">{Code({ text: l, lang, state: st, budget })}</span></div>
    ));
  return (
    <div class="cv">
      {rows}
      {max && lines.length > max ? <div class="cv-note">… {lines.length - max} more</div> : null}
      {unmarkedNote(budget.unmarked, true)}
    </div>
  );
}

// A tool call's details, unfolded (one budget of frames for all it shows, its note last)
export function ToolDetail({ item, path }: { item: PaneItem; path: string }) {
  const name = item.name ?? "", input = item.input ?? "";
  const output = (item.output ?? "").replace(SGR, ""); // (its colours taken out, SGR, as a command's output never shows them as text)
  const bad = item.status === "error";
  const read = name === "Read" && !bad ? readLines(item.output ?? "") : null; // (a file read: its lines alone shown)
  const budget = frameBudget(read ? read.filter((l) => l.no !== null).map((l) => l.text) : [input, output]);
  const outOf = () => (output ? <div class={`cv-out${bad ? " bad" : ""}`}>{escapedWith(output, budget)}</div> : null);
  if (name === "Bash" && input.startsWith("$ ")) {
    const st = {};
    const lines = input.slice(2).split("\n").map((l, k) => (
      <div key={k} class="cv-cmd"><span class="cv-prompt">{k ? "  " : "$ "}</span>{Code({ text: l, lang: "sh", state: st, budget })}</div>
    ));
    const out = outOf();
    return (
      <div class="pane-tool-detail cv-detail">
        {lines}
        {out}
        {unmarkedNote(budget.unmarked, true)}
      </div>
    );
  }
  if (read) {
    const lang = language(path), st = {};
    const lines = read.map((l, i) => (
      <div key={i} class="cv-row cv-plain"><span class="cv-no">{l.no ?? ""}</span>
        <span class="cv-code">{l.no === null ? <span class="cv-note">{l.text}</span> : Code({ text: l.text, lang, state: st, budget })}</span>
      </div>
    ));
    return (
      <div class="pane-tool-detail cv-detail">
        <div class="cv">{lines}</div>
        {unmarkedNote(budget.unmarked, true)}
      </div>
    );
  }
  const fields = input.split("\n").filter((l) => l !== "").map((l, i) => {
    const k = /^([\w-]{1,40}): (.*)$/.exec(l);
    return <div key={i} class="cv-field">{k ? <><span class="cv-name">{k[1]}</span>{"  "}{escapedWith(k[2], budget)}</> : escapedWith(l, budget)}</div>;
  });
  const out = outOf();
  return (
    <div class="pane-tool-detail cv-detail">
      {fields}
      {out}
      {unmarkedNote(budget.unmarked, true)}
    </div>
  );
}
