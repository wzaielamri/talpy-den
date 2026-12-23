// Claude's replies, rendered: the Markdown it writes (headings, lists, code
// blocks, tables, quotes, bold, italics, strikethrough, inline code, links),
// made into elements here, never into HTML text, so nothing in a reply can
// run or load anything in the page. What isn't understood shows as written.
// A code block has its language, its colors (codeview.mjs, as the widget's)
// and a Copy button (onCopy).

import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { fenceLanguage, highlight } from "../../vendor/codeview.mjs";
import { countingBudget, escapedWith, frameBudget, REORDERS, unmarkedNote, unseenAt, withEscapes, type FrameBudget } from "./escapes";
import { directionOf } from "./textDirection";

// A code block's Copy: framed thin while the pointer is on it (.md-copy:hover),
// and Copied for a moment after a click, as in the Plasma pane
function CopyButton({ onClick }: { onClick: () => void }) {
  const [copied, setCopied] = useState(0); // (clicks: another click keeps it a moment more)
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(0), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      class={copied ? "md-copy copied" : "md-copy"}
      title="Copy this code"
      onClick={() => {
        onClick();
        setCopied((n) => n + 1);
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

// A code block's text in its language's colors (.cv-kw…; as written for one without), what reorders or hides its text
// framed from budget, the reply's (util/escapes.tsx; copied as it is: onCopy has the block's own text)
function colored(text: string, lang: string, budget: FrameBudget): ComponentChildren {
  const kind = fenceLanguage(lang);
  if (!kind || text.length > 200000 || budget.counted !== undefined) return escapedWith(text, budget); // (counted: no colors)
  const state = {};
  return text.split("\n").map((line, n) => {
    const unseen = unseenAt(line);
    let at = 0;
    return [
      n ? "\n" : "",
      ...highlight(line, kind, state).map(([k, t], i) => {
        const shown = unseen.length ? withEscapes(line, at, at + t.length, unseen, budget) : t;
        at += t.length;
        return k ? <span key={`${n}.${i}`} class={`cv-${k}`}>{shown}</span> : shown;
      }),
    ];
  });
}

// Each line is read in a time that grows with its length alone: no pattern here can search a line again from each of
// its characters (an agent's reply, or a page it read, can hold a line made for that: 20,000 characters of one took
// half a second of the page each time it was drawn). A heading's words and a table's rule are read by string
// operations; a list item's words to the line's end, a line separator too (s); a line longer than LONG_LINE (the most
// a reply's item holds: agents/acp/read.ts TEXT_CHARS) is drawn as it is, as plain text
const FENCE = /^(\s*)(```+|~~~+)\s*([^\s`]*)/;
const HEADING = /^#{1,6}(?=\s)/;
const BULLET = /^(\s*)([-*+])\s+(.*)$/s;
const NUMBERED = /^(\s*)(\d{1,9})[.)]\s+(.*)$/s;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const RULE_CELL = /^:?-{2,}:?$/;
export const LONG_LINE = 20000;
const SAFE_LINK = /^(https?:|mailto:)/i;
// A link's address as it's opened: a mailto: one to its addresses only (its
// ?attach=… would put a file of yours in the mail, ?body=… write it); as markdown.mjs
const linkHref = (url: string): string => (/^mailto:/i.test(url) ? url.split("?")[0] : url);
const WORD = /\w/;
const MARK = /[^\w\s]/;

// A heading: one to six #, a space, its words (a closing run of # left out, only after a space: C# stays); else null
export function headingOf(line: string): { level: number; text: string } | null {
  const marks = HEADING.exec(line);
  if (!marks) return null;
  const text = line.slice(marks[0].length).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  const closed = end < text.length && end > 0 && /\s/.test(text[end - 1]);
  return { level: marks[0].length, text: closed ? text.slice(0, end).trimEnd() : text };
}

// A table's rule (|---|:--:|): each cell between its | two or more -, with a : at either end or not; the first and the
// last | as you like
export function tableRule(line: string): boolean {
  const parts = line.split("|");
  if (parts.length > 1 && !parts[0].trim()) parts.shift();
  if (parts.length > 1 && !parts[parts.length - 1].trim()) parts.pop();
  return parts.every((c) => RULE_CELL.test(c.trim()));
}

// Whether the marks around m (a **, __, *, _ or ~~ match ending at end) make
// emphasis, as in CommonMark: a closing mark comes after text and isn't
// written \*, no mark sits between punctuation and a word (f(*args, **kw)
// stays as written), and _ or __ only at words' edges (snake_case_names)
function emphasis(text: string, m: RegExpExecArray, end: number): boolean {
  const d = m[2] !== undefined || m[3] !== undefined || m[8] !== undefined ? 2 : 1;
  const before = m.index > 0 ? text[m.index - 1] : " ";
  const after = end < text.length ? text[end] : " ";
  const last = text[end - d - 1];
  if (last === "\\" || (MARK.test(text[m.index + d]) && WORD.test(before)) || (MARK.test(last) && WORD.test(after))) return false;
  return (m[3] === undefined && m[5] === undefined) || !(WORD.test(before) || WORD.test(after));
}

// Inline Markdown: `code`, **bold**, *italics* / _italics_, ~~struck~~, [links](url), bare web addresses; inline code
// framed from budget (its reply's: all of a reply's code shares one), set apart (isolated: .md-isolated) only when it
// holds a hidden character, as other code has nothing in it that could reorder the words around it
export function inline(text: string, key = "i", budget = frameBudget()): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const pattern =
    /`([^`]+)`|\*\*(\S(?:(?:(?!\*\*).)*?\S)?)\*\*|__(\S(?:(?:(?!__).)*?\S)?)__|\*([^*\s](?:[^*]*?[^*\s])?)\*|_([^_\s](?:[^_]*?[^_\s])?)_|\[([^\][]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|~~(\S(?:(?:(?!~~).)*?\S)?)~~|(https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))*(?:[^\s<>().,;:!?'"]|\([^\s<>()]*\)))|\\([\\`*_{}\[\]()#+\-.!|~<>])/g;
  let last = 0;
  let n = 0;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m[1] === undefined && m[6] === undefined && m[9] === undefined && m[10] === undefined && !emphasis(text, m, pattern.lastIndex)) {
      pattern.lastIndex = m.index + 1; // (snake_case_names, *.py and *.js stay as they are)
      continue;
    }
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined) {
      const at = unseenAt(m[1]);
      out.push(<code key={k} class={at.length ? "md-isolated" : undefined}>{withEscapes(m[1], 0, m[1].length, at, budget)}</code>);
    }
    else if (m[2] !== undefined || m[3] !== undefined) out.push(<strong key={k}>{inline(m[2] ?? m[3], k, budget)}</strong>);
    else if (m[4] !== undefined || m[5] !== undefined) out.push(<em key={k}>{inline(m[4] ?? m[5], k, budget)}</em>);
    else if (m[6] !== undefined) {
      const href = linkHref(m[7]);
      out.push(SAFE_LINK.test(href) ? <a key={k} href={href} title={href}>{inline(m[6], k, budget)}</a> : <span key={k}>{inline(m[6], k, budget)}</span>);
    } else if (m[8] !== undefined) out.push(<s key={k}>{inline(m[8], k, budget)}</s>);
    else if (m[9] !== undefined) out.push(<a key={k} href={m[9]} title={m[9]}>{m[9]}</a>);
    else out.push(m[10]); // (\*, \_, \| …: the mark itself)
    last = pattern.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// A table line's cells: split at each | but one written \|, a | in its cell
function cells(line: string): string[] {
  const out = [""];
  const t = line.trim().replace(/^\|/, "");
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "\\" && t[i + 1] === "|") out[out.length - 1] += t[++i];
    else if (t[i] === "|") out.push("");
    else out[out.length - 1] += t[i];
  }
  if (out.length > 1 && !out[out.length - 1].trim()) out.pop(); // (the line's closing |)
  return out.map((c) => c.trim());
}

type Item = { depth: number; ordered: boolean; start: number; text: string };

// List items as nested lists, as the Plasma pane shows them: a run of items
// at one depth (and of one kind) is an <ol>/<ul>, deeper items under an item
// a list of their own inside it
function lists(items: Item[], key: string, budget: FrameBudget): JSX.Element[] {
  const out: JSX.Element[] = [];
  for (let i = 0; i < items.length; ) {
    const from = i;
    const { depth, ordered, start } = items[i];
    const lis: JSX.Element[] = [];
    while (i < items.length && items[i].depth === depth && items[i].ordered === ordered) {
      const k = `${key}-${i}`;
      let j = i + 1;
      while (j < items.length && items[j].depth > depth) j++;
      lis.push(
        <li key={k}>
          {inline(items[i].text, k, budget)}
          {j > i + 1 ? lists(items.slice(i + 1, j), k, budget) : null}
        </li>,
      );
      i = j;
    }
    const l = `${key}.${out.length}`;
    const dir = directionOf(items[from].text);
    out.push(ordered ? <ol key={l} dir={dir} start={start}>{lis}</ol> : <ul key={l} dir={dir}>{lis}</ul>);
  }
  return out;
}

// Block Markdown: the reply as paragraphs, headings, lists, code blocks, …; its code (blocks and inline) framed from one
// budget, what reorders text there first (a reply with any is drawn twice: first only to count it in what's drawn as
// code, never in its words), each block's note of what it leaves unmarked in its head, inline code's after the reply
export function Markdown({ text, onCopy }: { text: string; onCopy?: (code: string) => void }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let reorders = 0;
  if (text.search(REORDERS) >= 0) {
    const counting = countingBudget();
    blocksOf(lines, counting);
    reorders = counting.counted!;
  }
  return <div class="md">{blocksOf(lines, frameBudget(reorders), onCopy)}</div>;
}

// The reply's blocks, its code framed from budget
function blocksOf(lines: string[], budget: FrameBudget, onCopy?: (code: string) => void): JSX.Element[] {
  const blocks: JSX.Element[] = [];
  let inBlocks = 0; // (the hidden characters the code blocks left unmarked)
  let para: string[] = [];
  let list: Item[] | null = null;
  const flushPara = () => {
    if (para.length) {
      const text = para.join(" ");
      blocks.push(<p key={`p${blocks.length}`} dir={directionOf(text)}>{inline(text, `p${blocks.length}`, budget)}</p>);
    }
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(...lists(list, `l${blocks.length}`, budget));
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      flushPara();
      flushList();
      // (a block in a list item: its lines without the fence's indent)
      const body: string[] = [];
      for (i++; i < lines.length && !(lines[i].trim().startsWith(fence[2]) && !lines[i].trim().replace(/[`~]/g, "")); i++)
        body.push(lines[i].replace(/^[ \t]*/, (w) => w.slice(fence[1].length)));
      const code = body.join("\n");
      const before = budget.unmarked;
      const shown = colored(code, fence[3], budget);
      inBlocks += budget.unmarked - before;
      blocks.push(
        <div key={`c${blocks.length}`} class="md-codeblock">
          <div class="md-code-head">
            <span>{fence[3]}{unmarkedNote(budget.unmarked - before)}</span>
            {onCopy ? <CopyButton onClick={() => onCopy(code)} /> : null}
          </div>
          <pre class="md-code cv">
            <code>{shown}</code>
          </pre>
        </div>,
      );
      continue;
    }
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    if (line.length > LONG_LINE) {
      flushPara();
      flushList();
      blocks.push(<p key={`p${blocks.length}`} dir={directionOf(line)}>{line}</p>);
      continue;
    }
    const heading = headingOf(line);
    if (heading) {
      flushPara();
      flushList();
      const level = Math.min(6, heading.level + 2); // (smaller than the tab's own heading)
      const H = `h${level}` as "h3";
      blocks.push(<H key={`h${blocks.length}`} class={`md-heading md-h${heading.level}`} dir={directionOf(heading.text)}>{inline(heading.text, `h${blocks.length}`, budget)}</H>);
      continue;
    }
    if (RULE.test(line) && !para.length) {
      flushList();
      blocks.push(<hr key={`r${blocks.length}`} />);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && tableRule(lines[i + 1]) && lines[i + 1].includes("-")) {
      flushPara();
      flushList();
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
      i--;
      const t = blocks.length;
      blocks.push(
        <div key={`t${t}`} class="md-table">
          <table dir={directionOf(head.join(" "))}>
            <thead>
              <tr>{head.map((c, j) => <th key={j} dir={directionOf(c)}>{inline(c, `t${t}h${j}`, budget)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k}>{r.map((c, j) => <td key={j} dir={directionOf(c)}>{inline(c, `t${t}r${k}c${j}`, budget)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      flushPara();
      flushList();
      const body = [quote[1]];
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1])) body.push(QUOTE.exec(lines[++i])![1]);
      const text = body.join(" ");
      blocks.push(<blockquote key={`q${blocks.length}`} dir={directionOf(text)}>{inline(text, `q${blocks.length}`, budget)}</blockquote>);
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flushPara();
      const m = (bullet ?? numbered)!;
      const ordered = !!numbered;
      const depth = Math.floor(m[1].replace(/\t/g, "  ").length / 2);
      if (list && list[0].ordered !== ordered && depth === 0) flushList();
      (list ??= []).push({ depth, ordered, start: numbered ? Number(numbered[2]) : 1, text: m[3] });
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      // (a list item that goes on on the next line)
      list[list.length - 1].text += " " + line.trim();
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  flushPara();
  flushList();
  if (budget.unmarked > inBlocks) blocks.push(unmarkedNote(budget.unmarked - inBlocks, true) as JSX.Element);
  return blocks;
}
