// What reorders or hides text (UNSEEN_CHARS: a right-to-left override, an isolate, a zero-width space, a control) in
// the page's code (a diff's, a file's, a reply's code block or inline code), a command or file asked about, a step's
// arguments or what a tool printed, drawn as its escape (\u202e) in a frame of its own, as VS Code's editor marks
// them: an inline-block (.cv-unseen), a bidi paragraph of its own, so the character reorders nothing around it. The
// character stays in the frame after its escape (CSS ::before, never copied), so text copied is as it was, but isn't
// drawn (.cv-raw: a control would show as a box beside its escape). Left as they are: a tab, a line break, \r (a CRLF
// file's line end); a joiner or direction mark (ZWJ, ZWNJ, LRM, RLM) between two visible letters past ASCII, which an
// emoji's sequence, Persian, an Indic conjunct or right-to-left prose need (VS Code's own rule for them). One place (a
// reply, a file's lines, a diff, a step's details, a command) frames FRAMES_MAX of them at most, what reorders text
// first: the rest stay as they are (what reorders text, a direction mark too, in a span of its own: .cv-apart, an
// inline-block as a frame is), so it's drawn at once and copied, quoted and found as written, and a note says how many
// more aren't marked (an agent's reply can be made dense with them)

import type { ComponentChildren } from "preact";
import { showControls, UNSEEN_CHARS } from "../../../core/src/shared/model";

const LAYOUT = new Set(["\t", "\n", "\r"]);
const JOINERS = new Set(["\u200c", "\u200d", "\u200e", "\u200f"]);
const EACH = new RegExp(UNSEEN_CHARS.source, "gu");
const ONE = new RegExp(`^(?:${UNSEEN_CHARS.source})$`, "u");
const SPACE = /\s/u;
export const REORDERS = /[\u202a-\u202e\u2066-\u2069]/g; // (overrides, embeddings, isolates)
export const FRAMES_MAX = 200;

// The frames one place has left to draw (left), those of them kept for what reorders text (kept: as many as it draws,
// so they're framed before any other counts; text: what it draws, or how many of them), and the hidden characters it
// left unmarked (unmarked). counted: a budget that frames nothing, only counts what reorders text in what's drawn with
// it (a reply is drawn so first, as which of its text is drawn as code is known only by drawing it)
export interface FrameBudget { left: number; kept: number; unmarked: number; counted?: number }
export function frameBudget(text: string | readonly string[] | number = ""): FrameBudget {
  let reorders = typeof text === "number" ? text : 0;
  if (typeof text !== "number") for (const t of typeof text === "string" ? [text] : text) reorders += t.match(REORDERS)?.length ?? 0;
  return { left: FRAMES_MAX, kept: Math.min(reorders, FRAMES_MAX), unmarked: 0 };
}
export function countingBudget(): FrameBudget {
  return { left: 0, kept: 0, unmarked: 0, counted: 0 };
}
const reordersText = (u: number) => (u >= 0x202a && u <= 0x202e) || (u >= 0x2066 && u <= 0x2069);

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
// drawn one by one) framed, as long as budget lasts (the place's: one of text's own, with its note, when none is given)
export function withEscapes(text: string, from = 0, to = text.length, at = unseenAt(text), budget?: FrameBudget): ComponentChildren {
  let k = 0, hi = at.length; // (the first at or past from)
  while (k < hi) {
    const mid = (k + hi) >> 1;
    if (at[mid] < from) k = mid + 1;
    else hi = mid;
  }
  if (k === at.length || at[k] >= to) return text.slice(from, to);
  if (budget?.counted !== undefined) {
    for (; k < at.length && at[k] < to; k++) if (reordersText(text.charCodeAt(at[k]))) budget.counted++;
    return text.slice(from, to);
  }
  const b = budget ?? frameBudget(text.slice(from, to));
  const out: ComponentChildren[] = [];
  let plain = from;
  for (; k < at.length && at[k] < to; k++) {
    const i = at[k], c = String.fromCodePoint(text.codePointAt(i)!);
    const u = c.charCodeAt(0), reorders = reordersText(u);
    if (reorders && b.kept > 0) b.kept--;
    else if (b.left <= b.kept) {
      b.unmarked++;
      if (!reorders && u !== 0x200e && u !== 0x200f && u !== 0x061c) continue; // (left as it is, in the text around it)
      // (what reorders text or marks a direction (LRM, RLM, ALM), set apart in a span of its own, a bidi paragraph of
      // its own, so it reorders nothing around it, an isolate's end none it's in: cheaper than a frame)
      if (i > plain) out.push(text.slice(plain, i));
      out.push(<span key={i} class="cv-apart">{c}</span>);
      plain = i + c.length;
      continue;
    }
    b.left--;
    if (i > plain) out.push(text.slice(plain, i));
    const code = c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
    out.push(<span key={i} class="cv-unseen" data-esc={showControls(c)} title={`The character U+${code} is invisible.`}><span class="cv-raw">{c}</span></span>);
    plain = i + c.length;
  }
  if (plain < to) out.push(text.slice(plain, to));
  if (!budget && b.unmarked) out.push(unmarkedNote(b.unmarked));
  return out.length === 1 ? out[0] : out;
}

// All of text, framed as long as a place's budget lasts (its parts share it)
export function escapedWith(text: string, budget: FrameBudget): ComponentChildren {
  return withEscapes(text, 0, text.length, unseenAt(text), budget);
}

// How many more hidden characters a place has that aren't marked (n; none: nothing), drawn (CSS ::before) but never
// copied nor found; block: a line of its own
export function unmarkedNote(n: number, block = false): ComponentChildren {
  if (!n) return null;
  const note = `${n.toLocaleString("en-US")} more hidden ${n === 1 ? "character isn't" : "characters aren't"} marked`;
  const tip = `Only the first ${FRAMES_MAX} hidden characters here are drawn as their escapes. Copied text keeps them all.`;
  return block ? <div key="unmarked" class="cv-unmarked block" data-note={note} title={tip} />
    : <span key="unmarked" class="cv-unmarked" data-note={note} title={tip} />;
}

// A character of two code units isn't cut: i moved off its second half (back to its start, or on past its end)
export function wholeAt(text: string, i: number, back: boolean): number {
  const second = i > 0 && i < text.length && (text.charCodeAt(i) & 0xfc00) === 0xdc00 && (text.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  return second ? (back ? i - 1 : i + 1) : i;
}
