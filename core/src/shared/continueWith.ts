// Continue With… (the chat menu, every agent's chats): what a new chat, with any agent, is told of the chat it goes on
// from. Talpy Den puts it together from the chat's own messages, with no agent asked: it works at a usage limit and with
// an agent that's gone, and the old chat stays as it is. You read it, and can change it, before it's sent. Since you
// last looked's Recap in a chat with any agent but Claude Code, which has its own, is made the same way (recapOf)

import type { PaneItem } from "./pane";
import { shortLine } from "./model";

export interface ContinuedChat {
  name: string;
  who: string; // whose it is, as its row says it: "Claude (work)", "GitHub Copilot"
  items: readonly PaneItem[]; // its conversation, the newest part of it
  more: boolean; // there are messages before those
  tasks: readonly { subject: string; status: string }[];
  files: readonly string[]; // the files it changed
  state: "working" | "stopped" | ""; // its last turn: still at work, broken off (a limit, an error, a sign-in), or over
}

const FIRST = 1500, ASK = 300, ASKS = 6, REPLY = 3000, TASKS = 30, FILES = 30;

// (cut at a word's end)
function clip(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.search(/\s\S*$/), max - 80)).trimEnd()} …`;
}

const isAsk = (it: PaneItem) => it.kind === "you" && !it.command && !it.answered && !it.queued && !!(it.text ?? "").trim();
const isReply = (it: PaneItem) => it.kind === "claude" && !it.thinking && !!(it.text ?? "").trim();
// (an agent's own / command that compacts, as a message of yours, and what the agent says to it: neither says what the
// chat is about. Claude's items have it as a command)
const COMPACTS = /^\s*\/(?:compact|compress)(?:\s|$)/;
function talk(items: readonly PaneItem[]): PaneItem[] {
  let compacts = false;
  return items.filter((it) => {
    if (it.kind === "you") compacts = !it.command && COMPACTS.test(it.text ?? "");
    return !compacts;
  });
}

/** What you asked last in a chat, and its last reply to that ("" each: none here) */
export function lastSaid(items: readonly PaneItem[]): { ask: string; reply: string } {
  const said = talk(items), ask = said.filter(isAsk).at(-1);
  return { ask: ask?.text ?? "", reply: said.slice(ask ? said.indexOf(ask) + 1 : 0).filter(isReply).at(-1)?.text ?? "" };
}

// The new chat's first message; "" for a chat with nothing said in it yet
export function continueBrief(c: ContinuedChat): string {
  const said = talk(c.items), asks = said.filter(isAsk).map((it) => it.text!);
  const reply = said.filter(isReply).at(-1)?.text ?? "";
  if (!asks.length && !reply) return "";
  // (its name first, alone: a chat is listed under its first message's first line till its agent names it. Without the
  // signs before it, which could make the message a command: "/review…", "!ls")
  const name = shortLine(c.name, 120).replace(/^[^\p{L}\p{N}]+/u, "");
  const parts = [...(name ? [name] : []), `Continue the work of another chat (${shortLine(c.who, 80)}), in this folder. A summary of that chat:`];
  if (asks.length) {
    const last = asks.slice(1).slice(-ASKS);
    const between = asks.length - 1 - last.length;
    parts.push(["What was asked:", ...(c.more ? ["(its earlier messages aren't in this summary)"] : []), `- ${clip(asks[0], FIRST)}`,
      ...(between ? [`(${between} more ${between === 1 ? "message" : "messages"})`] : []), ...last.map((t) => `- ${clip(t.replace(/\s+/g, " "), ASK)}`)].join("\n"));
  }
  if (c.tasks.length)
    parts.push(["Its task list:", ...c.tasks.slice(0, TASKS).map((t) => `- [${t.status === "completed" ? "x" : " "}] ${shortLine(t.subject, 200)}${t.status === "in_progress" ? " (begun)" : ""}`),
      ...(c.tasks.length > TASKS ? [`(${c.tasks.length - TASKS} more)`] : [])].join("\n"));
  if (c.files.length)
    parts.push(`Files it changed: ${c.files.slice(0, FILES).map((f) => shortLine(f, 200)).join(", ")}${c.files.length > FILES ? ` and ${c.files.length - FILES} more` : ""}`);
  if (reply) parts.push(`Its last reply:\n${clip(reply, REPLY)}`);
  parts.push((c.state === "working" ? "That chat was still at work then. " : c.state === "stopped" ? "Its last turn was broken off. " : "")
    + "First look at the files as they are now and at the changes that aren't committed, then go on with what's left.");
  return parts.join("\n\n");
}

// Since you last looked's Recap, a line each: what you asked last, how far its task list is, the files it changed since,
// and its last reply to that, as plain words. items: the chat's newest, as many as its page has (none in the past view);
// what isn't among them as away has it, from the whole chat (last)
export const OWN_RECAP_HEAD = "Recap";
export const OWN_RECAP_TIP = "From the chat's own messages: no agent is asked.";
const RECAP_ASK = 200, RECAP_REPLY = 400;
export interface RecapLine { head: string; text: string }
export function recapOf(items: readonly PaneItem[], tasks: { done: number; total: number; current: string } | null,
                        away: { files: readonly string[]; fileCount: number; last?: { ask: string; reply: string } }): RecapLine[] {
  const here = lastSaid(items), ask = here.ask || away.last?.ask, reply = here.reply || (here.ask ? "" : away.last?.reply);
  const more = away.fileCount - away.files.length;
  return [
    ...(ask ? [{ head: "You asked", text: clip(ask.replace(/\s+/g, " "), RECAP_ASK) }] : []),
    ...(tasks?.total ? [{ head: "Tasks", text: `${tasks.done} of ${tasks.total} done${tasks.current ? `, now: ${tasks.current}` : ""}` }] : []),
    ...(away.files.length ? [{ head: "Files changed", text: `${away.files.join(", ")}${more > 0 ? ` and ${more} more` : ""}` }] : []),
    { head: "Its last reply", text: reply ? clip(plain(reply), RECAP_REPLY) : "none yet: what it did is on the Steps tab" },
  ];
}
// (Markdown's marks left out, its lines as one)
function plain(md: string): string {
  return md.slice(0, 4 * RECAP_REPLY).replace(/^\s*```.*$/gm, " ").replace(/^\s*(?:#{1,6}|>)\s+/gm, "").replace(/\*\*|__|`/g, "")
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1").replace(/\s+/g, " ");
}

// The files a Claude chat's edits changed, each once, from its folder on (an edit's step has its file first: pane.py
// tool_input_text)
const EDITS: readonly string[] = ["Edit", "MultiEdit", "Write", "NotebookEdit"];
export function editedFiles(items: readonly PaneItem[], cwd: string): string[] {
  const dir = cwd.endsWith("/") ? cwd : `${cwd}/`;
  const files = items.flatMap((it) => (it.kind === "tool" && it.status === "ok" && EDITS.includes(it.name ?? "") ? [(it.input ?? "").split("\n", 1)[0].trim()] : []));
  return [...new Set(files.filter(Boolean).map((f) => (f.startsWith(dir) ? f.slice(dir.length) : f)))];
}
