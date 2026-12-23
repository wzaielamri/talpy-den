// Continue With… (the chat menu, every agent's chats): what a new chat, with any agent, is told of the chat it goes on
// from. Talpy Den puts it together from the chat's own messages, with no agent asked: it works at a usage limit and with
// an agent that's gone, and the old chat stays as it is. You read it, and can change it, before it's sent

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

// The new chat's first message; "" for a chat with nothing said in it yet
export function continueBrief(c: ContinuedChat): string {
  const asks = c.items.filter((it) => it.kind === "you" && !it.command && !it.answered && !it.queued && (it.text ?? "").trim()).map((it) => it.text!);
  const reply = c.items.filter((it) => it.kind === "claude" && !it.thinking && (it.text ?? "").trim()).at(-1)?.text ?? "";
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

// The files a Claude chat's edits changed, each once, from its folder on (an edit's step has its file first: pane.py
// tool_input_text)
const EDITS: readonly string[] = ["Edit", "MultiEdit", "Write", "NotebookEdit"];
export function editedFiles(items: readonly PaneItem[], cwd: string): string[] {
  const dir = cwd.endsWith("/") ? cwd : `${cwd}/`;
  const files = items.flatMap((it) => (it.kind === "tool" && it.status === "ok" && EDITS.includes(it.name ?? "") ? [(it.input ?? "").split("\n", 1)[0].trim()] : []));
  return [...new Set(files.filter(Boolean).map((f) => (f.startsWith(dir) ? f.slice(dir.length) : f)))];
}
