// A chat area card's summary's parts (CardSummary.tsx), worked out here, pure: the conversation's last exchange (your
// last message, Claude's last reply, in the order they came) and what the chat is doing now, in its own words.

import { plainOf, type PaneChat, type PaneItem } from "../../../core/src/shared/pane";

// The last exchange: Claude's last reply (not a thinking line) and your last message, in the order they came (youAfter:
// you wrote after its reply, and it's on that now). Either can be missing (a new chat; a reply with nothing before it)
export interface CardExchange { you: PaneItem | null; reply: PaneItem | null; youAfter: boolean }
export function lastExchange(items: readonly PaneItem[]): CardExchange {
  let reply = -1;
  let you = -1;
  for (let i = items.length - 1; i >= 0 && (reply < 0 || you < 0); i--) {
    const it = items[i];
    if (reply < 0 && it.kind === "claude" && !it.thinking && (it.text ?? "").trim()) reply = i;
    if (you < 0 && it.kind === "you" && (it.text ?? "").trim()) you = i;
  }
  return { you: you >= 0 ? items[you] : null, reply: reply >= 0 ? items[reply] : null, youAfter: you > reply && reply >= 0 };
}

const QUESTION_MAX = 240;

// The question a reply ends with (its last line's last sentences that ask, as plain text: its Markdown's marks out), or
// "" when it ends with none: what a finished turn waits for you to answer
export function closingQuestion(markdown: string): string {
  const lines = plainOf(markdown).split("\n").map((l) => l.trim()).filter(Boolean);
  const last = (lines.at(-1) ?? "").replace(/^([-*+]|\d{1,9}[.)])\s+/, "");
  if (!last.endsWith("?")) return "";
  const parts = last.split(/(?<=[.!?])\s+/);
  let from = parts.length - 1;
  while (from > 0 && parts[from - 1].endsWith("?")) from--;
  const asked = parts.slice(from).join(" ");
  return asked.length > QUESTION_MAX ? `${asked.slice(0, QUESTION_MAX - 1).trimEnd()}…` : asked;
}

// What the chat does now, as the card says it under its last exchange: at work, what on (its row's words for it, else
// the step that's going); waiting for you, what it asks (Claude's question, the plan to approve, the tool it would run,
// or the question its reply ended with); a turn that's over and ended with a question, that question, and so a waiting
// chat you marked as done or snoozed (shown: it calls for nothing now). null: nothing to say (its frame and row say the
// rest)
export type NowTone = "working" | "waiting" | "asks";
export interface CardNow { tone: NowTone; label: string; text: string }
export function cardNow(chat: Pick<PaneChat, "state" | "shown" | "activity" | "permission"> | null, items: readonly PaneItem[], reply: PaneItem | null): CardNow | null {
  const asked = reply ? closingQuestion(reply.text ?? "") : "";
  if (chat?.state === "working") {
    const step = [...items].reverse().find((it) => it.kind === "tool" && it.status === "open")?.line ?? "";
    const text = chat.activity || step;
    return { tone: "working", label: text ? "Working on" : "Working", text };
  }
  if (chat?.state === "waiting") {
    const p = chat.permission;
    const text = p?.questions?.length ? p.questions[0].question : p?.plan ? "its plan, to approve or plan on" : p ? p.line : asked;
    if ((chat.shown ?? "waiting") === "waiting") return { tone: "waiting", label: "Waiting for you", text };
    return text ? { tone: "asks", label: "Asks you", text } : null;
  }
  return asked ? { tone: "asks", label: "Asks you", text: asked } : null;
}
