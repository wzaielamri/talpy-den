// What Find a Chat lists (actions.ts: findChat), from each source's answer:
// this computer first, then the SSH hosts shown. Under each source, the
// folders, plans, memories and chats it found, each kind under a heading you
// pick to fold or unfold it. Chats show at first; the rest too when no chat
// has the words. With SSH hosts shown, each source has a heading of its own.
// A source that hasn't answered yet (null) has a line saying it's searching.
// Each source's second search, of Claude's replies (replies: its answer, null
// while it searches), adds the chats it found after the ones found directly,
// under Chats: REPLIES_SHOWN of them, the rest behind a line you pick to
// unfold them (all of them when no chat was found directly).

import type { FindAnswer } from "./backend";
import type { ChatFind } from "../../shared/pane";
import type { FoundChat } from "../../shared/types";
import { hostLabel } from "../../shared/model";

export type FoundKind = "projects" | "plans" | "memories" | "chats";

// depth: how far in it's drawn: a machine's heading (and a machine still searching) 0; under it, the kinds (0 with no
// machine headings, this computer alone); what's under a kind one more (a small indentation)
export type FoundLine = (
  // a heading: picking it folds or unfolds what's under it; level: a machine's (its title the machine, about what it
  // found), a kind of thing found, or the chats found in Claude's replies past the first ones (a line in Chats)
  | { fold: string; title: string; about?: string; open: boolean; level: "source" | "kind" | "more" }
  | { kind: FoundKind; source: number; index: number } // one thing found: answers[source], its kind, index
  | { kind: "replies"; source: number; index: number } // a chat found in Claude's replies: replies[source].results[index]
  | { note: string; warning: boolean; detail?: string } // (detail: the line under it)
  | { searching: string } // a source not answered yet
) & { depth: number };

/** "<host>/<kind>" -> unfolded, as you picked it ("" is this computer, kind "source" the whole source, "replies" the
 * chats found in Claude's replies past the first REPLIES_SHOWN) */
export type Folds = ReadonlyMap<string, boolean>;

/** Each source's answer of the search of Claude's replies: null while it searches, undefined when it wasn't asked */
export type RepliesAnswers = readonly (FindAnswer | null | undefined)[];

// (the chats found in Claude's replies shown under the ones found directly; the rest behind a line)
export const REPLIES_SHOWN = 3;
const REPLIES_SEARCHING = "Searching Claude's replies…";
// Nothing found, and under it what was searched (short: the list cuts a long line off)
const NOTHING = "Nothing with all of these words";
const SEARCHED = "Searched: names, folders, prompts, replies, plans, memories";
// (where Claude's replies weren't all searched: their line says why)
const SEARCHED_DIRECT = "Searched: names, folders, prompts, plans, memories";
// (with no Claude: what's known of another agent's chats, agents/acp/rows.ts find)
const SEARCHED_NAMES = "Searched: names, folders, messages in open chats";
const OPEN_ONES = "Agents other than Claude: messages in open chats only";
const REPLIES_PARTIAL = "Not all of Claude's replies were searched yet: search again to continue";

// (what a source's search of Claude's replies has to say: it failed, or it ran out of time)
function repliesNote(inReplies: FindAnswer | null | undefined): { note: string; warning: boolean } | null {
  if (inReplies && !inReplies.ok) return { note: `Couldn't search Claude's replies: ${inReplies.message}`, warning: true };
  if (inReplies?.partial) return { note: REPLIES_PARTIAL, warning: false };
  return null;
}

// (the indices of a source's chats found in Claude's replies, but those found directly too)
function replyChats(answer: FindAnswer, replies: FindAnswer | null | undefined): number[] {
  if (!replies?.ok) return [];
  const direct = new Set(answer.results.map((c) => c.sessionId));
  return replies.results.flatMap((c, i) => (direct.has(c.sessionId) ? [] : [i]));
}

const KINDS: [FoundKind, string][] = [
  ["projects", "Folders"],
  ["plans", "Plans"],
  ["memories", "Memories"],
  ["chats", "Chats"],
];

function found(answer: FindAnswer, kind: FoundKind): readonly unknown[] {
  return kind === "chats" ? answer.results : answer[kind];
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function shown(folds: Folds, host: string, kind: FoundKind | "source", answer: FindAnswer): boolean {
  return folds.get(`${host}/${kind}`) ?? (kind === "source" || kind === "chats" || answer.results.length === 0);
}

function summary(answer: FindAnswer, replies: FindAnswer | null | undefined): string {
  const more = answer.more || (!!replies?.ok && replies.more);
  const parts = [count(answer.results.length + replyChats(answer, replies).length, "chat", "chats") + (more ? "+" : "")];
  if (answer.projects.length) parts.push(count(answer.projects.length, "folder", "folders"));
  if (answer.plans.length) parts.push(count(answer.plans.length, "plan", "plans"));
  if (answer.memories.length) parts.push(count(answer.memories.length, "memory", "memories"));
  return parts.join(", ");
}

/** The list's lines. who: whose chats there are to find, Claude's or other agents' (nothing found: what was searched) */
export function foundLines(answers: readonly (FindAnswer | null)[], hosts: readonly string[], folds: Folds, replies: RepliesAnswers = [],
                           who: { claude: boolean; others: boolean } = { claude: true, others: false }): FoundLine[] {
  const lines: FoundLine[] = [];
  if (!answers.length) return lines;
  const kinds = hosts.length ? 1 : 0; // (the kinds' depth: under their machine's heading)
  const under = kinds + 1; // (what's under a kind)
  answers.forEach((answer, source) => {
    const host = source ? hosts[source - 1] : "";
    if (!answer) {
      lines.push({ searching: `${host ? hostLabel(host) : "This computer"} · searching…`, depth: 0 });
      return;
    }
    const inReplies = replies[source];
    if (hosts.length) {
      const open = shown(folds, host, "source", answer);
      const title = host ? hostLabel(host) : "This computer";
      lines.push({ fold: `${host}/source`, title, ...(answer.ok ? { about: summary(answer, inReplies) } : {}), open, level: "source", depth: 0 });
      if (!open) return;
    }
    if (!answer.ok) lines.push({ note: answer.message, warning: true, depth: kinds });
    for (const note of new Set([answer.leftOut, inReplies?.leftOut])) if (note) lines.push({ note, warning: false, depth: kinds });
    for (const [kind, label] of KINDS) {
      const things = found(answer, kind);
      const extra = kind === "chats" ? replyChats(answer, inReplies) : [];
      const searching = kind === "chats" && inReplies === null;
      if (!things.length && !extra.length) {
        if (searching) lines.push({ searching: REPLIES_SEARCHING, depth: kinds });
        const note = kind === "chats" ? repliesNote(inReplies) : null;
        if (note) lines.push({ ...note, depth: kinds });
        continue;
      }
      const open = shown(folds, host, kind, answer);
      const more = kind === "chats" && answer.more;
      const moreInReplies = !!inReplies?.ok && inReplies.more;
      lines.push({ fold: `${host}/${kind}`, title: `${label} (${things.length + extra.length}${more || moreInReplies ? "+" : ""})`, open, level: "kind", depth: kinds });
      if (!open) continue;
      things.forEach((_, index) => lines.push({ kind, source, index, depth: under }));
      if (more) lines.push({ note: "More chats have these words: add a word to narrow it down", warning: false, depth: under });
      if (kind !== "chats") continue;
      // (Claude's replies: REPLIES_SHOWN of them after the chats found directly, the rest behind a line; all of them
      // when none was found directly)
      const first = things.length && extra.length > REPLIES_SHOWN ? REPLIES_SHOWN : extra.length;
      for (const index of extra.slice(0, first)) lines.push({ kind: "replies", source, index, depth: under });
      const unfolded = folds.get(`${host}/replies`) ?? false;
      if (first < extra.length) {
        lines.push({ fold: `${host}/replies`, title: `${extra.length - first}${moreInReplies ? "+" : ""} more in Claude's replies`, open: unfolded, level: "more", depth: under });
        if (unfolded) for (const index of extra.slice(first)) lines.push({ kind: "replies", source, index, depth: under });
      }
      if (moreInReplies && (first === extra.length || unfolded))
        lines.push({ note: "More chats have these words in Claude's replies: add a word to narrow it down", warning: false, depth: under });
      const note = repliesNote(inReplies);
      if (note) lines.push({ ...note, depth: under });
      if (searching) lines.push({ searching: REPLIES_SEARCHING, depth: under });
    }
  });
  const none = (answer: FindAnswer | null, source: number) =>
    !!answer && KINDS.every(([kind]) => !found(answer, kind).length) && replies[source] !== null && !replyChats(answer, replies[source]).length;
  if (answers.every(none)) {
    const detail = !who.claude ? SEARCHED_NAMES : replies.every((r) => !r || (r.ok && !r.partial)) ? SEARCHED : SEARCHED_DIRECT;
    lines.push({ note: NOTHING, detail, warning: false, depth: 0 });
    if (who.claude && who.others) lines.push({ note: OPEN_ONES, warning: false, depth: 0 });
  }
  return lines;
}

// (a source's chats found in Claude's replies past the first ones: behind a line to unfold, with chats found directly)
function repliesFolded(answer: FindAnswer, replies: FindAnswer | null | undefined): boolean {
  return answer.results.length > 0 && replyChats(answer, replies).length > REPLIES_SHOWN;
}

/** Is every source and every kind found unfolded (and every source's chats found in Claude's replies)? */
export function allShown(answers: readonly (FindAnswer | null)[], hosts: readonly string[], folds: Folds, replies: RepliesAnswers = []): boolean {
  return answers.every((answer, source) => {
    const host = source ? hosts[source - 1] : "";
    const chats = (kind: FoundKind) => kind === "chats" && replyChats(answer!, replies[source]).length > 0;
    return !answer || shown(folds, host, "source", answer)
      && KINDS.every(([kind]) => (!found(answer, kind).length && !chats(kind)) || shown(folds, host, kind, answer))
      && (!repliesFolded(answer, replies[source]) || folds.get(`${host}/replies`) === true);
  });
}

/** Unfold everything (the chats found in Claude's replies too), or fold every kind found (the sources stay open) */
export function showAll(answers: readonly (FindAnswer | null)[], hosts: readonly string[], folds: Folds, open: boolean, replies: RepliesAnswers = []): Map<string, boolean> {
  const next = new Map(folds);
  answers.forEach((answer, source) => {
    const host = source ? hosts[source - 1] : "";
    if (!answer) return;
    if (open) next.set(`${host}/source`, true);
    for (const [kind] of KINDS)
      if (found(answer, kind).length || (kind === "chats" && replyChats(answer, replies[source]).length)) next.set(`${host}/${kind}`, open);
    if (open && repliesFolded(answer, replies[source])) next.set(`${host}/replies`, true);
  });
  return next;
}

/** What a chat Find a Chat found shows in its find bar as it opens in Talpy Chat (the find bar matches what it's given
 * as it is, case aside): the words as typed where its match has them so, else the longest of them its match has; in
 * Claude's replies, that reply's key, to go to it. None where its name or folder had the words (no match to show) */
export function wordsToFind(query: string, found: FoundChat): ChatFind | undefined {
  const match = found.match.toLowerCase().split(/\s+/).join(" ");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const phrase = words.join(" ");
  const text = !match.trim() || !phrase ? undefined
    : match.includes(phrase) ? phrase : [...words].sort((a, b) => b.length - a.length).find((w) => match.includes(w));
  if (!text) return undefined;
  return found.replyKey ? { words: text, key: found.replyKey } : { words: text };
}
