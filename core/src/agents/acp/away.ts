// "Since you last looked" for a coding agent's chat, from the chat in memory (chat.ts's state): what turns.py's Away
// says of Claude's, by its rules (a test reads its limits there). How far a window showed a chat is kept with its state
// alone, never written: a chat closed or opened again (its history replayed into a new state, each entry with the time
// it came) has none, and what was replayed is never what it did meanwhile: only a message you sent from here (one with
// no message id of the agent's) starts "since your last message".
// - A reply the window showed as it was being written counts when more of it came since.
// - No tests passed or failed: an agent says a command's step ended, not what came of its tests.

import { shortLine } from "../../shared/model";
import { lastSaid } from "../../shared/continueWith";
import type { Away, PaneItem } from "../../shared/pane";
import { EARLIER_ID, type AcpChatState, type AcpEntry } from "./chat";
import { filesOf, toolKey } from "./items";
import { fileLabel } from "./status";

export const AWAY_CAPS = Object.freeze({ AWAY_MIN_MS: 60_000, AWAY_STEPS: 3, AWAY_FILES: 8 });
const FILE_CHARS = 200;
const SAID_CHARS = 1600; // of what you asked last and of its reply (continueWith.ts's Recap shows less)

interface Looked { at: number; id: string; chars: number } // (when a window last showed it, its newest entry then)
const LOOKED = new WeakMap<AcpChatState, Looked>();

/** No window shows the chat from now on */
export function lookedAway(s: AcpChatState, now: number): void {
  const last = s.entries.at(-1);
  LOOKED.set(s, { at: now, id: last?.id ?? "", chars: last?.kind === "reply" ? last.text.length : 0 });
}

/** What the chat did since a window last showed it, or since your last message when that's later; null: nothing to tell.
 * home: this computer's home folder, for its files' names (null: another machine's) */
export function awayOf(s: AcpChatState, home: string | null, now: number): Away | null {
  const looked = LOOKED.get(s);
  const list = s.entries;
  let prompt = 0;
  for (let i = list.length - 1; i >= 0 && !prompt; i--) {
    const e = list[i];
    if (e.kind === "you" && e.messageId === undefined) prompt = e.at;
  }
  const seen = looked?.at ?? 0;
  const since = Math.max(seen, prompt), from = seen >= prompt ? "seen" : "you";
  if (since <= 0 || now - since < AWAY_CAPS.AWAY_MIN_MS) return null;
  let first = list.length;
  while (first > 0 && list[first - 1].at > since) first--;
  const before = list[first - 1];
  if (from === "seen" && before?.kind === "reply" && before.id === looked!.id && before.text.length > looked!.chars) first--;

  let steps = 0, replies = 0, key = "", stepKey = "";
  const files = new Set<string>(); // (the newest last)
  for (const e of list.slice(first)) {
    if (e.kind === "reply" && /\S/.test(e.text)) {
      replies++;
      key ||= e.id;
      stepKey ||= e.id;
    } else if (e.kind === "tool") {
      steps++;
      stepKey ||= toolKey(e.id);
      const t = s.tools.get(e.id);
      for (const f of t ? filesOf(t, s.cwd) : []) {
        files.delete(f);
        files.add(f);
      }
    }
  }
  if (!(steps || replies) || (from === "you" && steps < AWAY_CAPS.AWAY_STEPS && !files.size)) return null;
  return {
    from, since, key, stepKey, steps, replies, test: null,
    files: [...files].slice(-AWAY_CAPS.AWAY_FILES).map((f) => shortLine(fileLabel(f, s.cwd, home), FILE_CHARS)),
    fileCount: files.size,
    asks: asksSomething(s) ? "question" : "",
    partial: first <= 1 && list[0].id === EARLIER_ID, // (what came before the entries kept may be since then too)
    last: saidLast(list),
  };
}

// (from the whole chat: its page may hold none of it, after a long task, or an older part)
function saidLast(list: readonly AcpEntry[]): { ask: string; reply: string } {
  const { ask, reply } = lastSaid(list.flatMap((e): PaneItem[] =>
    e.kind === "you" ? [{ kind: "you", key: e.id, text: e.text, at: e.at }] : e.kind === "reply" ? [{ kind: "claude", key: e.id, text: e.text, at: e.at }] : []));
  return { ask: ask.slice(0, SAID_CHARS), reply: reply.slice(0, SAID_CHARS) };
}

// Its turn over with a question: the last paragraph of its last reply has a sentence that ends with a question mark
// (replies.py ends_with_question)
function asksSomething(s: AcpChatState): boolean {
  const reply = s.state === "idle" && (s.ended === null || s.ended === "end_turn") ? lastReplyOf(s)?.text : undefined;
  return !!reply && /[?？؟](?:\s|$)/.test(reply.trimEnd().split(/\n\s*\n/).at(-1)!.replace(/[*_`)\]]+/g, ""));
}

/** The agent's last reply since your last message (or your answer to its form), its steps and notes after it left out */
export function lastReplyOf(st: AcpChatState): Extract<AcpEntry, { kind: "reply" }> | null {
  for (let i = st.entries.length - 1; i >= 0; i--) {
    const e = st.entries[i];
    if (e.kind === "you" || e.kind === "form") return null;
    if (e.kind === "reply" && e.text.trim()) return e;
  }
  return null;
}
