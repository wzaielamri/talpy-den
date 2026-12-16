// What reorders or hides text (UNSEEN_CHARS: a right-to-left override, an isolate, a zero-width space, a control) in
// the page's code (a diff's, a file's, a reply's code block), a file asked to change or what a tool printed, drawn as
// its escape (\u202e) in a frame of its own, as VS Code's editor marks them: an inline-block (.cv-unseen), a bidi
// paragraph of its own, so the character reorders nothing around it. It stays in the page after its escape (CSS
// ::before, never copied), so text copied is as it was. Left as they are: a tab, a line break, \r (a CRLF file's line
// end); a joiner or direction mark (ZWJ, ZWNJ, LRM, RLM) between two characters past ASCII, which an emoji's sequence,
// Persian, an Indic conjunct or right-to-left prose need (VS Code's own rule for them)

import type { ComponentChildren } from "preact";
import { showControls, UNSEEN_CHARS } from "../../../core/src/shared/model";

const LAYOUT = new Set(["\t", "\n", "\r"]);
const JOINERS = new Set(["\u200c", "\u200d", "\u200e", "\u200f"]);
const EACH = new RegExp(UNSEEN_CHARS.source, "gu");

// Where text has what's to be framed: their indices, in order (one pass over it; most text has none: [])
export function unseenAt(text: string): number[] {
  if (text.search(UNSEEN_CHARS) < 0) return [];
  const at: number[] = [];
  EACH.lastIndex = 0;
  for (let m = EACH.exec(text); m; m = EACH.exec(text)) {
    const c = m[0], i = m.index;
    if (!LAYOUT.has(c) && !(JOINERS.has(c) && text.charCodeAt(i - 1) > 0x7f && text.charCodeAt(i + 1) > 0x7f)) at.push(i);
  }
  return at;
}

// text[from, to) with what's at (unseenAt's: a joiner's neighbours are read in all of text, a line whose runs are
// drawn one by one) framed
export function withEscapes(text: string, from = 0, to = text.length, at = unseenAt(text)): ComponentChildren {
  let k = 0, hi = at.length; // (the first at or past from)
  while (k < hi) {
    const mid = (k + hi) >> 1;
    if (at[mid] < from) k = mid + 1;
    else hi = mid;
  }
  if (k === at.length || at[k] >= to) return text.slice(from, to);
  const out: ComponentChildren[] = [];
  let plain = from;
  for (; k < at.length && at[k] < to; k++) {
    const i = at[k], c = String.fromCodePoint(text.codePointAt(i)!);
    if (i > plain) out.push(text.slice(plain, i));
    const code = c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
    out.push(<span key={i} class="cv-unseen" data-esc={showControls(c)} title={`The character U+${code} is invisible.`}>{c}</span>);
    plain = i + c.length;
  }
  if (plain < to) out.push(text.slice(plain, to));
  return out.length === 1 ? out[0] : out;
}

// A character of two code units isn't cut: i moved off its second half (back to its start, or on past its end)
export function wholeAt(text: string, i: number, back: boolean): number {
  const second = i > 0 && i < text.length && (text.charCodeAt(i) & 0xfc00) === 0xdc00 && (text.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  return second ? (back ? i - 1 : i + 1) : i;
}
