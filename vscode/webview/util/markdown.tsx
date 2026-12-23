// Claude's replies, rendered: the Markdown it writes (headings, lists, code
// blocks, tables, quotes, bold, italics, strikethrough, inline code, links),
// made into elements here, never into HTML text, so nothing in a reply can
// run or load anything in the page. What isn't understood shows as written.
// A code block has its language, its colors (codeview.mjs, as the widget's)
// and a Copy button (onCopy).

import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { fenceLanguage, highlight } from "../../vendor/codeview.mjs";
import { fenceEnds, fenceOf, QUOTES_MAX, tableRule } from "../../vendor/find.mjs";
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
      title="Copy This Code"
      onClick={() => {
        onClick();
        setCopied((n) => n + 1);
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

// A done task's check: icons.tsx's (check), drawn here: the doc tab's page has this file, and none of the icons
const Check = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 8.5l3 3 7-7" />
  </svg>
);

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
const HEADING = /^#{1,6}(?=\s)/;
const BULLET = /^(\s*)([-*+])\s+(.*)$/s;
const NUMBERED = /^(\s*)(\d{1,9})[.)]\s+(.*)$/s;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TASK = /^\[([ xX])\]\s+/;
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

// (a code block's line, a table's rule: find.mjs's, so Ctrl+F reads a reply as it's drawn)
export { tableRule };

// A paragraph's lines, or a list item's, as one: a space between two, a line break where one ends with two spaces (\n)
// or a \ (\r, in its place: in code it's a \ still; inline draws both)
function joined(lines: readonly string[]): string {
  let text = "";
  lines.forEach((l, i) => {
    const said = l.trim(), breaks = i < lines.length - 1 && (l.endsWith("  ") || l.endsWith("\\"));
    text += breaks && said.endsWith("\\") ? said.slice(0, -1) + "\r" : said + (i === lines.length - 1 ? "" : breaks ? "\n" : " ");
  });
  return text;
}

// Whether the marks around m (a ***, **, __, *, _ or ~~ match ending at end) make
// emphasis, as in CommonMark: a closing mark comes after text and isn't
// written \*, no mark sits between punctuation and a word (f(*args, **kw)
// stays as written), and _ or __ only at words' edges (snake_case_names)
function emphasis(text: string, m: RegExpExecArray, end: number): boolean {
  const g = m.groups!;
  const d = g.both !== undefined ? 3 : g.bold !== undefined || g.bold_ !== undefined || g.struck !== undefined ? 2 : 1;
  const before = m.index > 0 ? text[m.index - 1] : " ";
  const after = end < text.length ? text[end] : " ";
  const last = text[end - d - 1];
  if (last === "\\" || (MARK.test(text[m.index + d]) && WORD.test(before)) || (MARK.test(last) && WORD.test(after))) return false;
  return (g.bold_ === undefined && g.slant_ === undefined) || !(WORD.test(before) || WORD.test(after));
}

// Code in a line as it's shown: its lines' ends a space (joined), and without the one space at each end that keeps a
// backtick of its own apart from the marks (`` `a` ``)
function codeWords(code: string | undefined): string | undefined {
  const said = code?.replace(/\r/g, "\\ ").replace(/\n/g, " ");
  return said && said.startsWith(" ") && said.endsWith(" ") && said.trim() ? said.slice(1, -1) : said;
}

// Inline Markdown: `code` (in two or three backticks too), **bold**, *italics* / _italics_, ***both***, ~~struck~~, [links](url "title"), <addresses> and
// bare ones, a line break (\n, \r: joined); inline code framed from budget (its reply's: all of a reply's code shares one),
// set apart (isolated: .md-isolated) only when it holds a hidden character, as other code has nothing in it that could
// reorder the words around it
export function inline(text: string, key = "i", budget = frameBudget()): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const pattern =
    /```(?!`)(?<code3>(?:[^`]|`{1,2}(?!`))+)```(?!`)|``(?!`)(?<code2>(?:[^`]|`(?!`))+)``(?!`)|`(?<code1>[^`]+)`|\*\*\*(?<both>[^*\s](?:[^*]*?[^*\s])?)\*\*\*|\*\*(?<bold>\S(?:(?:(?!\*\*).)*?\S)?)\*\*|__(?<bold_>\S(?:(?:(?!__).)*?\S)?)__|\*(?<slant>[^*\s](?:[^*]*?[^*\s])?)\*|_(?<slant_>[^_\s](?:[^_]*?[^_\s])?)_|\[(?<label>[^\][]+)\]\((?<to>(?:[^()\s]|\([^()\s]*\))+)(?:\s{1,9}(?:"[^"]{0,300}"|'[^']{0,300}'))?\)|~~(?<struck>\S(?:(?:(?!~~).)*?\S)?)~~|<(?<address>https?:\/\/[^\s<>]+)>|(?<bare>https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))*(?:[^\s<>().,;:!?'"]|\([^\s<>()]*\)))|\\(?<mark>[\\`*_{}\[\]()#+\-.!|~<>])/gs;
  let last = 0;
  let n = 0;
  const words = (t: string) => t.split(/[\n\r]/).forEach((s, i) => {
    if (i) out.push(<br key={`${key}-${n++}`} />);
    if (s) out.push(s);
  });
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const g = m.groups!, code = codeWords(g.code3 ?? g.code2 ?? g.code1);
    const plain = code ?? g.label ?? g.address ?? g.bare ?? g.mark;   // (the others' marks make emphasis or stay as written)
    if (plain === undefined && !emphasis(text, m, pattern.lastIndex)) {
      pattern.lastIndex = m.index + 1; // (snake_case_names, *.py and *.js stay as they are)
      continue;
    }
    if (m.index > last) words(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    const bold = g.bold ?? g.bold_, slant = g.slant ?? g.slant_, url = g.address ?? g.bare;
    if (code !== undefined) {
      const at = unseenAt(code);
      out.push(<code key={k} class={at.length ? "md-isolated" : undefined}>{withEscapes(code, 0, code.length, at, budget)}</code>);
    }
    else if (g.both !== undefined) out.push(<strong key={k}><em>{inline(g.both, k, budget)}</em></strong>);
    else if (bold !== undefined) out.push(<strong key={k}>{inline(bold, k, budget)}</strong>);
    else if (slant !== undefined) out.push(<em key={k}>{inline(slant, k, budget)}</em>);
    else if (g.label !== undefined) {
      const href = linkHref(g.to);
      out.push(SAFE_LINK.test(href) ? <a key={k} href={href} title={href}>{inline(g.label, k, budget)}</a> : <span key={k}>{inline(g.label, k, budget)}</span>);
    } else if (g.struck !== undefined) out.push(<s key={k}>{inline(g.struck, k, budget)}</s>);
    else if (url !== undefined) out.push(<a key={k} href={url} title={url}>{url}</a>);
    else out.push(g.mark); // (\*, \_, \| …: the mark itself)
    last = pattern.lastIndex;
  }
  if (last < text.length) words(text.slice(last));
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

// How a table's column is set, by its cell of the rule (:-:, --:): a class of its cells
function columns(rule: string): (string | undefined)[] {
  return cells(rule).map((c) => (!c.endsWith(":") ? undefined : c.startsWith(":") ? "md-mid" : "md-end"));
}

type Item = { depth: number; ordered: boolean; start: number; lines: string[] };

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
      // (a task's, - [x] or - [ ]: a box where the bullet would be, a check in it once it's done)
      const text = joined(items[i].lines), task = TASK.exec(text);
      lis.push(
        <li key={k} class={task ? "md-task" : undefined}>
          {task ? (
            <span class="md-check" role="img" aria-label={task[1] === " " ? "To do" : "Done"}>{task[1] === " " ? null : <Check />}</span>
          ) : null}
          {inline(task ? text.slice(task[0].length) : text, k, budget)}
          {j > i + 1 ? lists(items.slice(i + 1, j), k, budget) : null}
        </li>,
      );
      i = j;
    }
    const l = `${key}.${out.length}`;
    const dir = directionOf(joined(items[from].lines).replace(TASK, ""));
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
    blocksOf(lines, counting, { unmarked: 0 });
    reorders = counting.counted!;
  }
  const budget = frameBudget(reorders), inBlocks = { unmarked: 0 };
  const blocks = blocksOf(lines, budget, inBlocks, onCopy);
  if (budget.unmarked > inBlocks.unmarked) blocks.push(unmarkedNote(budget.unmarked - inBlocks.unmarked, true) as JSX.Element);
  return <div class="md">{blocks}</div>;
}

// The reply's blocks, or a quote's (depth: how many it's in), its code framed from budget; inBlocks: the hidden
// characters the code blocks left unmarked, each block's note says its own
function blocksOf(lines: string[], budget: FrameBudget, inBlocks: { unmarked: number }, onCopy?: (code: string) => void, depth = 0): JSX.Element[] {
  const blocks: JSX.Element[] = [];
  let para: string[] = [];
  let list: Item[] | null = null;
  const flushPara = () => {
    if (para.length) {
      const text = joined(para);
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
    const fence = fenceOf(line);
    if (fence) {
      flushPara();
      flushList();
      // (a block in a list item: its lines without the fence's indent)
      const body: string[] = [], indent = line.indexOf(fence);
      const lang = /^[^\s`]*/.exec(line.slice(indent + fence.length).trimStart())![0];
      for (i++; i < lines.length && !fenceEnds(lines[i], fence); i++) body.push(lines[i].replace(/^[ \t]*/, (w) => w.slice(indent)));
      const code = body.join("\n");
      const before = budget.unmarked;
      const shown = colored(code, lang, budget);
      inBlocks.unmarked += budget.unmarked - before;
      blocks.push(
        <div key={`c${blocks.length}`} class="md-codeblock">
          <div class="md-code-head">
            <span>{lang}{unmarkedNote(budget.unmarked - before)}</span>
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
    if (RULE.test(line)) {
      flushPara();
      flushList();
      blocks.push(<hr key={`r${blocks.length}`} />);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && lines[i + 1].includes("|") && tableRule(lines[i + 1])) {
      flushPara();
      flushList();
      const head = cells(line), set = columns(lines[i + 1]);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
      i--;
      const t = blocks.length;
      blocks.push(
        <div key={`t${t}`} class="md-table" dir={directionOf(head.join(" "))}>
          <table>
            <thead>
              <tr>{head.map((c, j) => <th key={j} class={set[j]} dir={directionOf(c)}>{inline(c, `t${t}h${j}`, budget)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k}>{r.map((c, j) => <td key={j} class={set[j]} dir={directionOf(c)}>{inline(c, `t${t}r${k}c${j}`, budget)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const quote = depth < QUOTES_MAX ? QUOTE.exec(line) : null;
    if (quote) {
      flushPara();
      flushList();
      const body = [quote[1]];
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1])) body.push(QUOTE.exec(lines[++i])![1]);
      blocks.push(<blockquote key={`q${blocks.length}`} dir={directionOf(body.join(" "))}>{blocksOf(body, budget, inBlocks, onCopy, depth + 1)}</blockquote>);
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
      (list ??= []).push({ depth, ordered, start: numbered ? Number(numbered[2]) : 1, lines: [m[3]] });
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      // (a list item that goes on on the next line)
      list[list.length - 1].lines.push(line);
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return blocks;
}
