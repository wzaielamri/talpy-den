// What reorders or hides text (UNSEEN_CHARS: a right-to-left override, an isolate, a zero-width space, a control) in
// the page's code (a diff's, a file's, a reply's code block or inline code), a command or file asked about, a step's
// arguments or what a tool printed, drawn as its escape (\u202e) in a frame of its own, as VS Code's editor marks
// them: an inline-block (.cv-unseen), a bidi paragraph of its own, so the character reorders nothing around it. The
// character stays in the frame after its escape (CSS ::before, never copied), so text copied is as it was, but isn't
// drawn (.cv-raw: a control would show as a box beside its escape). Left as they are: a tab, a line break, \r (a CRLF
// file's line end); a joiner or direction mark (ZWJ, ZWNJ, LRM, RLM) between two visible letters past ASCII, which an
// emoji's sequence, Persian, an Indic conjunct or right-to-left prose need (VS Code's own rule for them). A text dense with them
// frames FRAMES_MAX and writes the rest's escapes in its text, so it's drawn at once (an agent's reply can be made so)

import type { ComponentChildren } from "preact";
import { showControls, UNSEEN_CHARS } from "../../../core/src/shared/model";

const LAYOUT = new Set(["\t", "\n", "\r"]);
const JOINERS = new Set(["\u200c", "\u200d", "\u200e", "\u200f"]);
const EACH = new RegExp(UNSEEN_CHARS.source, "gu");
const ONE = new RegExp(`^(?:${UNSEEN_CHARS.source})$`, "u");
const SPACE = /\s/u;
export const FRAMES_MAX = 200;

// The frames a text has left to draw (a code block's, shared by its lines and runs)
export interface FrameBudget { left: number }
export function frameBudget(): FrameBudget {
  return { left: FRAMES_MAX };
}

// Whether the character before (back) or at i is a visible letter past ASCII: not ASCII, not a space of any kind, not
// one of what's framed or left as layout (a joiner between two hidden characters or spaces joins nothing)
function letterAt(text: string, i: number, back: boolean): boolean {
  if (i < 0 || i >= text.length) return false;
  const second = back && i > 0 && (text.charCodeAt(i) & 0xfc00) === 0xdc00 && (text.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  const code = text.codePointAt(second ? i - 1 : i)!;
  if (code <= 0x7f) return false;
  const c = String.fromCodePoint(code);
  return !SPACE.test(c) && !ONE.test(c);
}

// Where text has what's to be framed: their indices, in order (one pass over it; most text has none: [])
export function unseenAt(text: string): number[] {
  if (text.search(UNSEEN_CHARS) < 0) return [];
  const at: number[] = [];
  EACH.lastIndex = 0;
  for (let m = EACH.exec(text); m; m = EACH.exec(text)) {
    const c = m[0], i = m.index;
    if (!LAYOUT.has(c) && !(JOINERS.has(c) && letterAt(text, i - 1, true) && letterAt(text, i + 1, false))) at.push(i);
  }
  return at;
}

// text[from, to) with what's at (unseenAt's: a joiner's neighbours are read in all of text, a line whose runs are
// drawn one by one) framed, as long as budget lasts; past it, their escapes written in the text
export function withEscapes(text: string, from = 0, to = text.length, at = unseenAt(text), budget = frameBudget()): ComponentChildren {
  let k = 0, hi = at.length; // (the first at or past from)
  while (k < hi) {
    const mid = (k + hi) >> 1;
    if (at[mid] < from) k = mid + 1;
    else hi = mid;
  }
  if (k === at.length || at[k] >= to) return text.slice(from, to);
  const out: ComponentChildren[] = [];
  let plain = from;
  let written: string[] | null = null; // (past the budget: the rest as one text, its escapes in it)
  for (; k < at.length && at[k] < to; k++) {
    const i = at[k], c = String.fromCodePoint(text.codePointAt(i)!);
    if (written) written.push(text.slice(plain, i), showControls(c));
    else {
      if (i > plain) out.push(text.slice(plain, i));
      if (budget.left > 0) {
        budget.left--;
        const code = c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
        out.push(<span key={i} class="cv-unseen" data-esc={showControls(c)} title={`The character U+${code} is invisible.`}><span class="cv-raw">{c}</span></span>);
      } else written = [showControls(c)];
    }
    plain = i + c.length;
  }
  if (written) out.push(written.join("") + text.slice(plain, to));
  else if (plain < to) out.push(text.slice(plain, to));
  return out.length === 1 ? out[0] : out;
}

// A character of two code units isn't cut: i moved off its second half (back to its start, or on past its end)
export function wholeAt(text: string, i: number, back: boolean): number {
  const second = i > 0 && i < text.length && (text.charCodeAt(i) & 0xfc00) === 0xdc00 && (text.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  return second ? (back ? i - 1 : i + 1) : i;
}
