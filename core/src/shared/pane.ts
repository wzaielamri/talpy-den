// The chat tab (core/src/chatPanes.ts, webview/chat.tsx): one chat's conversation
// as the widget's pane.py reads it, a box to reply, what it asks while it
// waits for a permission, and its review (what it changed, Undo, Commit,
// Mark Reviewed). Shared by the extension and the tab's page.

import { afterTurnWaits, agentNameOf, clockText, dateText, duration, formatTokens, hostWhere, shortLine, showControls } from "./model";
import { type AgentUsage, answersFrom, ownAnswer, type Agent, type Answers, type AskShown, type Decision, type PermissionAsk, type Question, type QueuedTask, type RecentChat,
         type ChatCost, type Review, type Session, type SessionState, type Status } from "./types";
import { ACP_CAPABILITIES, CLAUDE_CODE, isAcp, type AgentId, type Capabilities } from "../agents";
import type { Bookmark } from "../../../package/contents/ui/bookmarks.mjs";
import type { ChatAct, ChatMenuFacts } from "./chatMenu";
import type { DialogHostMessage, DialogPageMessage } from "./dialogs";
import { costNote, fromNote, SIDE_COST_TIP, SIDE_FROM_TIP, SIDE_MIN_WIDTH, sideWarm, type Side, type SidePart } from "../../../package/contents/ui/sides.mjs";
import { plainOf as plainText, type FindHit } from "../../../package/contents/ui/find.mjs";

// A chat Find a Chat found, opened in Talpy Chat: its find bar (Ctrl+F) open on words, at the match in the message
// with that key (a reply of Claude's the search found them in; read back to it if it's further back than what's
// shown), else at the newest match (found.ts wordsToFind)
export interface ChatFind {
  words: string;
  key?: string;
}

// What came of a message (or a new chat's start) sent from Talpy Chat: went, to the chat itself;
// ask: its terminal takes no text, you choose; warn: it went, but message says what's wrong
// How a message goes (pane.py HOWS): auto, the way the chat takes one; background, woken there; copy, the clipboard;
// enter, Enter in the tab (auto, but a terminal that takes no text gets the copy); panel, into VS Code's Claude panel,
// where a chat that isn't open opens again
// (takeover: a chat open in VS Code's Claude panel, Claude there stopped and the chat itself going on here)
export type SendHow = "auto" | "background" | "copy" | "enter" | "panel" | "takeover";

export interface SendResult {
  ok: boolean;
  message: string;
  ask?: boolean | "panel"; // (you choose how it goes: "panel", a chat that isn't open, last open in VS Code's Claude panel)
  went?: boolean;
  warn?: boolean;
  maybe?: boolean; // (not ok, but Claude may still take it, once it reads its terminal again)
  tell?: boolean; // (it went, and the line under the box says how: a copy the tab follows now, a chat taken over from its panel)
}

// A chat started or woken in the background without Talpy Den's permission hook (pane.py's
// "hooked": false, "hookWhy"): what it asks waits in its own prompt (Plasma's words too)
export function unhookedText(why: unknown): string {
  return `It went, but Talpy Chat can't answer what it asks (${typeof why === "string" && why ? why : "no permission hook"}): answer its prompts in a terminal.`;
}

// One item of a chat's conversation (pane.py: conversation_items)
export interface PaneItem {
  kind: "you" | "claude" | "tool" | "note" | "made";
  key: string; // the same in the next answer, while it's listed
  text?: string; // you, claude (markdown), note
  thinking?: boolean; // claude: a line Claude Code wrote while Claude thought, summing it up (thinking shown as updates), not its reply: dimmed, in italics, after ∴ (key "<its reply's>/thinking")
  name?: string; // tool: its name, e.g. "Bash"; claude: another coding agent's reply, the agent's name ("Gemini CLI")
  line?: string; // tool: one line, e.g. "Bash: npm test"
  status?: "ok" | "error" | "open"; // tool: how it went ("open": no result yet)
  input?: string; // tool: what it ran or changed
  output?: string; // tool: what came back
  summary?: string; // tool: what came of it, in a line ("3 lines", "1 failed", …)
  diff?: string[]; // tool: an edit's change (unified lines, @@ at the file's line numbers when known)
  toolKind?: string; // tool: another coding agent's kind of step ("read", "edit", "execute", … "other")
  locations?: { path: string; line?: number }[]; // tool: another coding agent's files it works on (line: 1-based)
  error?: boolean; // note: an API error (a usage limit…)
  at: number | null;
  sending?: boolean; // you: the tab's own, your message on its way (PendingSent)
  until?: number; // you: the tab's own, held till then (ms): sent while Claude works, Edit / ✕ / Send Now meanwhile
  queued?: boolean; // you: waiting in Claude's queue, till it takes it in at its next step (pane.py)
  pictures?: string[]; // you: the pictures in it, their files (pane.py prompt_pictures)
  thumbs?: { path: string; src: string }[]; // you: those the tab can show, with their address in it (the extension's)
  asked?: Asked; // tool: a question or a plan Claude asked; {state: "denied"}: a call you denied with a note
  answered?: "question" | "plan" | "permission"; // you: your answer to the call before it (key "<tool id>/answer")
  answers?: { header: string; question: string; answer: string; notes: string }[]; // you: a question's, each answered
  command?: { shell?: boolean; output?: string; error?: boolean }; // you: a command you ran (/compact, !ls: pane.py commands.py), what it printed (ANSI colours kept: ansi.mjs)
  of?: string; // made: the key of the step or the reply it's under
  made?: Made; // made: what it is (pane.py made.py); its text is its name, or "Plan: " and its title
  names?: Named[]; // claude: the documents and PDFs it only names: no line of theirs till the name is clicked
  // (a subagent's own conversation, the agent panel's: pane.py --agent)
  task?: boolean; // you: its task, the main chat's words (its first prompt)
  from?: "main"; // you: a message of the main chat's (SendMessage), not yours
  report?: boolean; // claude: what it handed back to the main chat
}

// What a chat made, under the step that made it or the reply that names it (pane.py made.py; another
// agent's: agents/acp/made.ts): a picture, a plan (Markdown), a page (HTML), a video or another file (a
// PDF). Folded, only its name and size; unfolded, the file as it is now (a picture Claude read: what
// it saw, from the transcript; one another agent sent as its bytes: those, in memory; "step"), asked for then (madeAsk)
export interface Made {
  path: string; // where it is (on its SSH host, for a host's chat); "": nowhere, a picture sent as its bytes
  type: "picture" | "plan" | "page" | "file";
  video?: boolean; // a file it can play (pane.py's type for it is "file": the desktop widget's Talpy Chat only opens it)
  name: string;
  short?: string[]; // how a text writes it but by its whole path: from the chat's folder, from the home folder (~/…)
  size: number | null; // bytes, when known
  gone?: boolean; // made by a step, not there now
  step?: string; // a Read's tool call: what Claude saw is in the transcript (pane.py --made --step); a sent picture's id (ChatReader.picture)
}

// A document or a PDF that's there and a reply only names (made.py placed: names), as its line would have it; title: a plan's
export interface Named {
  path: string;
  size: number | null;
  short?: string[];
  title?: string;
}

// Its line, as those of the files with one are, the same object for the same file of an answer
const NAME_LINES = new WeakMap<Named, PaneItem>();
export function nameLine(reply: PaneItem, n: Named): PaneItem {
  const had = NAME_LINES.get(n);
  if (had) return had;
  const name = n.path.slice(n.path.lastIndexOf("/") + 1), type = /\.pdf$/i.test(name) ? "file" : /\.html?$/i.test(name) ? "page" : "plan";
  const line: PaneItem = { kind: "made", key: `${reply.key}/name/${n.path}`, of: reply.key, at: reply.at, text: n.title ? `Plan: ${n.title}` : name,
                           made: { path: n.path, type, name, size: n.size, ...(n.short ? { short: n.short } : {}) } };
  NAME_LINES.set(n, line);
  return line;
}

// "2 KB", as a made file's folded line says it (Plasma's MadeLine.qml: the same rule)
export function madeSize(bytes: number | null | undefined): string {
  if (bytes == null || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// The folded line: "icon.svg · 2 KB", "Plan: Ship it · 3 KB", "shot.png · not there any more"
export function madeLine(it: Pick<PaneItem, "text" | "made">): string {
  const m = it.made;
  const size = madeSize(m?.size);
  return [it.text ?? m?.name ?? "", m?.gone ? "not there anymore" : size].filter(Boolean).join(" · ");
}

// What unfolding it asks the extension for (null: nothing to read: one gone)
export function madeAsk(m: Made): { path: string; step?: string } | null {
  if (m.step) return { path: m.path, step: m.step };
  return m.gone ? null : { path: m.path };
}

// The files and Read steps a conversation shows as made, or opens from their name in a reply: the only ones its tab may
// ask for (the extension's check, before pane.py's own)
export function madeOf(items: readonly PaneItem[] | undefined): { paths: Set<string>; steps: Set<string> } {
  const out = { paths: new Set<string>(), steps: new Set<string>() };
  for (const it of items ?? []) {
    for (const n of it.names ?? []) if (typeof n.path === "string" && n.path) out.paths.add(n.path);
    if (it.kind !== "made" || !it.made || typeof it.made.path !== "string") continue;
    if (it.made.path) out.paths.add(it.made.path);
    if (it.made.step) out.steps.add(it.made.step);
  }
  return out;
}

// What Claude asked (pane.py asked_of): its questions, each with the options
// you picked, or its plan; and how you answered ("open": not yet; "failed":
// the call failed, nothing was asked)
export interface Asked {
  state: "open" | "answered" | "declined" | "chat" | "approved" | "keep" | "denied" | "failed";
  questions?: (Question & { picked: string[] })[];
  plan?: string; // Markdown
  title?: string;
}

// Is it a question or a plan to show as Claude's, in Chat and Steps: once
// you answered it (or as your answer to it goes: answering)
export function askedShows(it: PaneItem, answering = false): boolean {
  const a = it.asked;
  if (!a || (!a.questions && a.plan === undefined)) return false;
  return a.state === "open" ? answering : a.state !== "failed" && a.state !== "denied";
}

export interface Conversation {
  ok: boolean;
  message?: string;
  unchanged?: boolean; // as in the last answer (--if-changed)
  missing?: boolean; // no transcript: the chat hasn't started yet, or it's gone
  chatId?: string;
  profileDir?: string;
  name?: string;
  cwd?: string;
  items?: PaneItem[];
  more?: boolean; // there are older items
  // the past view (this place's): the items are those around a message further back (chatRead.ts), its key, and
  // whether there are newer ones before the newest part; the rest is the newest part's
  past?: { key: string; later: boolean };
  stamp?: string;
  mode?: string | null;
  // (talpyDen.suggestReplies: pane.py --suggest) how its last turn ended (null: mid-turn, or a
  // message waiting in Claude's queue), whether the transcript says it's over, and its question as chips
  ended?: TurnEnded | null;
  over?: boolean;
  asks?: Asks | null;
  predicted?: string | null; // Claude's own guess at your reply to its question (a background chat's: its first chip)
  context?: ContextLeft | null; // how full its context is (null: not known)
  turn?: TurnSoFar | null; // Claude's turn so far, while it's going on
  shells?: BackgroundShell[]; // the shells it runs in the background now
  options?: ChatOptions; // the model and effort it uses now (/model and /effort's lists mark them)
  // its bookmarks (pane.py: a chat that has had one) and their version, which only grows (adoptable)
  bookmarks?: Bookmark[];
  bookmarksV?: number;
  // its side questions (pane.py: a chat that has had one; the extension's sidesOf) and their version,
  // which only grows (newerSides)
  sides?: Side[];
  sidesV?: number;
  // (--reach KEY: read far enough back to show that message) the limit read for, which the tab takes
  // before the stamp is compared (stampFresher), the key, and whether it's here now (in the newest
  // part, or the past view around it), not in the chat any more (gone), or couldn't be read (failed,
  // reachError says why). "far" (further back than the newest part) is pane.py's: the core shows the
  // past view around it instead
  limit?: number;
  reach?: string;
  reached?: "here" | "far" | "gone" | "failed";
  reachError?: string;
  // (--away: the first read of a window that shows the chat, again or for the first time) what it did
  // since a Talpy Chat window last showed it, or since your last message; null: nothing to tell
  away?: Away | null;
  recap?: { text: string; at: number } | null; // Claude's own recap, written when you came back to its terminal (none after it)
  // the coding agent whose chat it is (none: Claude Code), its name and icon (data:image/svg+xml;base64,…, drawn only
  // as an <img>), what it can do, and another agent's own chat settings (its model, mode, … pickers)
  agent?: AgentId;
  agentName?: string;
  agentIcon?: string | null;
  capabilities?: Readonly<Capabilities>;
  configOptions?: ChatConfigOption[];
  // (another agent's chat) its own / command that sums up the chat to make room, where it has one: Compact Now's
  compact?: CompactBy | null;
  // (another agent's chat) what it asks you now, as its row has it (its PermissionAsk, the agent's own choices); and
  // whether it closed (its conversation as it was then). Not asks and ended: those are how a Claude turn ended
  permissions?: PermissionAsk[];
  closed?: boolean;
  // (another agent's chat its host hasn't had since Talpy Den started, ok false) it's closed: its page says so, with its
  // title (name, when Talpy Den knows it) and a Reopen ({type: "reopen"}) that opens it as Recent chats does; message:
  // CLOSED_CHAT, or why the last Reopen didn't open it
  reopen?: boolean;
}

// What another agent's chat that's closed says (Conversation.reopen), when nothing else is to be said
export const CLOSED_CHAT = "This chat is closed.";

// One of another coding agent's chat settings (ACP's session config options): a list to pick from (its model, its
// mode, how hard it thinks: category "model", "mode", "thought_level", …) or a switch; value: what it's set to now
export interface ChatConfigOption {
  id: string;
  name: string;
  category?: string;
  type: "select" | "boolean";
  value: string | boolean;
  options?: { value: string; name: string; description?: string }[]; // select: its choices
}

// Since you last looked (pane.py --conversation --away: turns.Away; Plasma AwayLine.qml: the same words
// and rules): one line over the bottom of the conversation when its window shows a chat that went on
// without you. A click goes to where you left; scrolling, sending or × closes it
export interface Away {
  from: "seen" | "you";   // since a Talpy Chat window last showed it, or since your last message (later)
  since: number;          // ms, on the clock of the computer the chat runs on
  key: string;            // Claude's first reply since: where you left, on the Chat tab ("": none yet)
  stepKey: string;        // the first item since, on Steps
  steps: number;
  replies: number;
  files: string[];        // the newest few it changed, relative to the chat's folder
  fileCount: number;
  test: { command: string; ok: boolean } | null;   // its newest test run since
  asks: "question" | "";  // the question its turn ended with (a prompt it waits on: its row's state, awayParts)
  partial: boolean;       // what was read starts after then: the counts are "at least" (12+ steps)
  last?: { ask: string; reply: string };   // another agent's chat's: what you asked last and its last reply to that, the start of each (Recap)
}
export function awayHead(a: Away): string {
  return a.from === "seen" ? "Since you last looked" : "Since your last message";
}
// (waiting: it waits on a prompt now, as its row says: the ask box shows)
export function awayParts(a: Away, waiting = false): string[] {
  const plus = a.partial ? "+" : "";
  const count = (n: number, one: string, many: string) => `${n}${plus} ${n === 1 && !plus ? one : many}`;
  const parts: string[] = [];
  if (a.steps) parts.push(count(a.steps, "step", "steps"));
  else if (a.replies) parts.push(count(a.replies, "reply", "replies"));
  if (a.fileCount) parts.push(count(a.fileCount, "file changed", "files changed"));
  if (a.test) parts.push(a.test.ok ? "tests passed" : "tests failed");
  if (waiting) parts.push("it waits for your answer");
  else if (a.asks === "question") parts.push("it asks you something");
  return parts;
}
// (when: the time it's since, as a message's time shows: timeText)
export function awayTip(a: Away, when: string): string {
  const lines = [a.from === "seen" ? `Since a Talpy Chat window last showed this chat, at ${when}` : `Since your last message, at ${when}`];
  if (a.fileCount) {
    lines.push("", "Files changed:", ...a.files.map((f) => `  ${f}`));
    if (a.fileCount > a.files.length) lines.push(`  and ${a.fileCount - a.files.length} more`);
  }
  if (a.test) lines.push("", `Tests ${a.test.ok ? "passed" : "failed"}: ${a.test.command}`);
  lines.push("", "Click to go to where you left. Scrolling or × closes it.");
  return lines.join("\n");
}
// Claude's recap on the line (Plasma AwayLine.qml the same): its own, written when you came back to its
// terminal after then (no request), else what a /recap you ran from the line's Recap printed (the newest
// /recap not there when you clicked: before)
export const RECAP_BUTTON = "Recap";
export const RECAP_TIP = "Claude's recap of what happened (its /recap): one small request on your plan";
export const RECAP_HEAD = "Claude's recap:";
export function awayRecap(a: Away, recap: { text: string; at: number } | null | undefined, items: readonly PaneItem[],
                          before: ReadonlySet<string> | null): string {
  if (before)
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.kind === "you" && (it.text ?? "").trim() === "/recap" && !before.has(String(it.key)) && it.command?.output)
        return it.command.output.replace(/\x1b\[[0-9;]*m/g, "").trim();
    }
  return recap && recap.at > a.since ? recap.text : "";
}
// Where a click goes: Claude's first reply since (the Chat tab), the first step or reply since (Steps)
export function awayTarget(a: Away, steps: boolean): string {
  return steps ? a.stepKey || a.key : a.key;
}
// New since …: the thin line in the conversation above where that click goes, from when the line above
// shows till, once you've seen it, you've been at the newest part a while, send a message or hide it (the widget's newsince.mjs, as
// Plasma's NewSinceLine.qml: see there)
export { NEW_SINCE_READ_MS, NEW_SINCE_SEEN_MS, NEW_SINCE_TIP, newSinceAfterHide, newSinceAfterSend, newSinceInView, newSinceKey, newSinceLooking, newSinceOf, newSinceReading, newSinceSeen, newSinceSeenOn, newSinceText, type NewSince } from "../../../package/contents/ui/newsince.mjs";
// The newest item time a window shows of a chat (pane.py --seen: how far a window showed it)
export function shownUpTo(items: readonly { at?: number }[] | undefined, was: number): number {
  let up = was;
  for (const it of items ?? []) if (typeof it.at === "number" && it.at > up) up = it.at;
  return up;
}

// One file a chat changed (pane.py: chat_review)
export interface ReviewFile {
  label: string;
  path: string;
  added: number | null;
  removed: number | null;
  diff: string[];
  created: boolean;
  deleted: boolean;
  binary: boolean;
  unknown: boolean; // no earlier version is kept: it can't be undone
  now?: string[]; // unknown: its first lines as they are now
}

export interface ReviewAnswer {
  ok: boolean;
  message: string; // the commit message it suggests (or why it failed)
  files: ReviewFile[];
  tests: Review["tests"];
  editedAt: number | null;
  repos: string[];
  reviewedAt?: number | null;
  unshown?: number; // how many more it changed than files has (pane.py REVIEW_FILES): Undo and Commit leave them alone
  leftOut?: string; // an SSH host's or a container's: what of its answer was left out, in words with its name (answers.py)
}

// The chat as the tab shows it: its row now (or what the tab was opened with)
export interface PaneChat {
  host: string;
  chatId: string;
  sessionId: string;
  profileDir: string;
  name: string;
  cwd: string;
  state: SessionState;
  // the state its bar and its tile show: a chat you put aside (Mark as Done, Snooze) as done or idle, as its row
  // (shared/model.ts shownState); its state stays what it is, so what it asks can still be answered
  shown?: SessionState;
  reason?: string; // its row's reason (stateClass: a failed chat in the failed colour, as its row; a tile's frame)
  stateText: string;
  ago?: string; // one no Claude runs (a recent or starred chat): how long since it was last active, as its Not running row says it ("1h 0m")
  notRunning?: boolean; // no Claude runs it: its bar's and its tile's state muted, as its Not running row
  stateShort?: string; // the same without how long ("Working"): the header's while the working line says the turn's own time
  route: Session["reply"] | "vscodeTerminal"; // vscodeTerminal: one of this window's terminals (it types it in)
  busy: boolean; // working or waiting
  atWork: boolean; // working, its turn not over (only a background command after it isn't): a message waits a moment
  turnOver?: boolean; // working only on what it runs in the background after its turn (its row's, talpy_den.turn_over: turnWaits)
  bgStop: boolean; // a background chat Stop can interrupt (its row's: the Claude Code versions that was checked on)
  remoteControl?: string; // its claude.ai/code page while Remote Control is on, else "" (its row's)
  remoteSwitch?: boolean; // Talpy Den can turn its Remote Control on and off (its row's)
  remoteCan?: boolean; // …now (remoteSwitchCan: no prompt or dialog of Claude's open in it)
  watchTrouble?: string; // an SSH host's chat: why its host's watcher can't watch it now ("check": it couldn't be reached)
  activity: string; // what it does now
  permission: PermissionAsk | null;
  changes: number; // files it changed
  reviewPending: boolean;
  reviewed: boolean; // its changes since its last edit marked reviewed, whether it works now or not (the Reviewed ✓ button)
  review: Review | null;
  // a reply waiting for its turn to end (refused: why its chat's service didn't take it; retryAt: when it's tried again;
  // back: Cancel puts it back in the box; count: how many wait, more than one: Cancel takes them all)
  queued: { id: string; prompt: string; error: string; refused?: string; retryAt?: number; back?: boolean; count?: number } | null;
  canMove: boolean; // runs in a terminal, on the account Claude Code is on: it can move to a Claude Code panel
  where: ChatWhere;
  terminalApp: string; // the terminal it runs in, by name (Konsole, kitty…), or ""
  attached: Session["attached"]; // a background session shown in a terminal too
  // what its row in the list says of it too: shared, its permission mode, its plan, its subagents
  profile: string;
  account?: string; // whose it is, with the account it goes on with ("Claude (work)"), as its row's tag says it; "" with only one agent or account in all
  shared: Session["shared"];
  apart?: string[]; // accounts whose copy of it doesn't follow it any more (its row's)
  alsoOn?: string[]; // the other accounts Claude has it open on (its row's)
  mode: string;
  modeSwitch: boolean; // a click on its mode tag picks another (modeSwitch: a background chat's)
  plan: { title: string } | null;
  agents: Session["agents"];
  workflows?: Session["workflows"]; // its workflow runs (a line each under the header, beside its subagents' and tasks')
  tasks: Session["tasks"]; // its task list (the strip under the header), or null
  // A new chat (New Chat… in a Talpy Chat tab), till your first message starts it in the background:
  // its account, folder, the plan it carries out, and the model, effort and mode it starts with (its ⚙ line)
  fresh?: NewChat | null;
  starting?: boolean; // your first message started it, and it isn't listed yet: "Starting…"
  menu: ChatMenuFacts; // what its ⋯ offers (its row's, chatMenuFacts; bare where no list shows it; a new chat's: nothing)
  // another coding agent's chat (its row's): the agent, its name and its icon (data:image/svg+xml;base64,…, drawn only as
  // an <img>), so its page says whose it is before its conversation is read; none for Claude's
  agent?: AgentId;
  agentName?: string;
  agentIcon?: string | null;
  // its agent's models you starred and those used last, newest first, for its bar's model menu (another agent's chat, a
  // new chat of Claude's)
  models?: { starred: string[]; recent: string[] };
  usage?: AgentUsage; // (how much of its plan is used, where its machine says it)
}

export interface NewChat {
  account: string;
  folder: string; // as shown (~/repos/x)
  plan: string; // the title of the plan it carries out, or ""
  model: string;
  effort: string;
  mode: string;
}

// A new chat's ⚙ line: the model, effort and permission mode it starts with (the same words as
// Plasma's; "": Claude's own default). CHAT_EFFORTS is /effort's list too, where ultracode is a
// toggle of its own (pickerItems); a new chat starts with one of NEW_CHAT_EFFORTS
export const CHAT_MODELS: [string, string][] = [["opus", "Opus"], ["sonnet", "Sonnet"], ["fable", "Fable"], ["haiku", "Haiku"], ["", "Default model"]];
export const CHAT_EFFORTS: [string, string][] = [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Extra high"], ["max", "Max"], ["", "Default effort"]];
// Claude's ultracode (an effort of its own: Extra high, with ultracode on; claude --effort ultracode,
// and /effort's toggle here)
export const ULTRACODE = "ultracode";
export const ULTRACODE_DETAIL = "Extra high effort, with ultracode on";
// The efforts a new chat can start with (the New Chat dialog, the ⚙ line, the
// newChatEffort setting): /effort's, and Ultracode right after Max
export const NEW_CHAT_EFFORTS: [string, string][] = [...CHAT_EFFORTS.slice(0, -1), [ULTRACODE, "Ultracode"], ...CHAT_EFFORTS.slice(-1)];
// An effort as a line of options says it: "Extra high effort", "Ultracode", "Default effort"
export function effortWords(value: string, label: string): string {
  return value && value !== ULTRACODE ? `${label} effort` : label;
}

// Where a chat runs (the tag under its name, the same words as the rows'):
// a background session, closed (no process: a reply goes on in the
// background), a Claude Code panel, tmux, a terminal of VS Code (this
// window's or another's) or another terminal
export type ChatWhere = "new" | "background" | "closed" | "claude" | "tmux" | "vscode" | "terminal";

export function chatWhere(s: Pick<Session, "pid" | "kind" | "entrypoint" | "tmux" | "vscodeTerminal" | "terminalApp"> | undefined, terminalHere: boolean): ChatWhere {
  if (!s || !s.pid) return "closed";
  if (s.kind === "bg") return "background";
  if (s.entrypoint === "claude-vscode") return "claude";
  if (s.tmux) return "tmux";
  return terminalHere || s.vscodeTerminal || s.terminalApp === "VS Code" ? "vscode" : "terminal";
}

// A background session shown in a terminal too (claude attach): its second tag
export function attachedTag(attached: Session["attached"]): { tag: string; title: string } | null {
  if (!attached) return null;
  const tag = attached.in === "tmux" ? "Tmux" : attached.in === "vscode" ? "VS Code terminal" : "Terminal";
  return { tag, title: attached.app ? `Shown in a terminal too (${attached.app}): claude attach.` : "Shown in a terminal too: claude attach." };
}

// Its tag, and what the tag says on hover (terminalApp: the terminal's name; account: a new chat's)
// Remote Control: claude.ai/code and the Claude app show a chat that has it on and take your
// messages for it; its row's remoteControl is its page there (talpy_den.remote_control_link), and
// a background chat's is turned on and off from here (its row's remoteSwitch). Plasma main.qml:
// the same words. (only a claude.ai/code session's page is opened: a host's row says what it says)
export function remoteControlPage(link: unknown): string {
  return typeof link === "string" && /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9_-]{1,100}$/.test(link) ? link : "";
}
export const REMOTE_CONTROL_TAG = "Remote Control";
export const REMOTE_CONTROL_TIP = "Remote Control is on\nclaude.ai/code and the Claude app show this chat and take your messages for it; it still runs here. Click to open it on claude.ai/code.";
// (also while Claude works: typed, /remote-control runs at once; and while a chat waits for your reply to
// what it asked, its prompt free. Not while a prompt or dialog of Claude's is open (its row's waitingFor:
// a permission, a question): that dialog takes every key, Enter would answer it (checked live))
export function remoteSwitchCan(s: { waitingFor?: string | null } | null | undefined): boolean {
  return !!s && !s.waitingFor;
}
export function remoteSwitchTitle(on: boolean, can: boolean): string {
  return (on
    ? "Turn Off Remote Control\nDisconnects it from claude.ai/code and the Claude app, as Disconnect in Claude's /remote-control. The chat goes on here."
    : "Turn On Remote Control\nShows this chat on claude.ai/code and in the Claude app, to read and answer it from your phone or a browser; Claude still runs here (Claude's /remote-control). Keep this computer awake.")
    + (can ? "" : "\n\nOnce its prompt is answered: Claude's dialog takes every key till then.");
}

export function whereTag(where: ChatWhere, terminalApp = "", account = ""): { tag: string; title: string } {
  switch (where) {
    case "new":
      return { tag: "New", title: `Not started yet: your first message starts it in the background, on ${account}.` };
    case "background":
      return { tag: "Background", title: "A background chat: Claude's background service runs it, with no terminal of its own. Open in a Terminal shows it in one too (claude attach)." };
    case "closed":
      return { tag: "Not open", title: "No terminal or panel has it open: a reply goes on with it in the background." };
    case "claude":
      return { tag: "Claude Code panel", title: "It runs in a Claude Code panel in VS Code (the Claude Code extension)." };
    case "tmux":
      return { tag: "Tmux", title: "It runs in a tmux pane." };
    case "vscode":
      return { tag: "VS Code terminal", title: "It runs in a terminal of VS Code." };
    default:
      return { tag: "Terminal", title: terminalApp ? `It runs in a terminal (${terminalApp}).` : "It runs in a terminal." };
  }
}

// What a chat's page starts with (webview/chat.tsx's window.CLAUDE_CHAT, in this order): the tab it shows first,
// whether its chat is this computer's (local), its text size, side by side changes, font and suggested replies as the
// settings say, the side questions panel as kept (open, its pick, its width beside the chat), the prompt's box as tall as
// you made it (askHeight; not there: its automatic height), and whether it's a new chat (fresh); tile: the app's
// chat area's (the chat in a tile of the dashboard's page, beside its own window if that's open too), else
// not there (VS Code's tab, the app's chat window); column: the conversation in a readable column (talpyDen.chatWidth
// "column"), else not there (it fills the view); still: Talpy still (talpyDen.talpyLevel "still": his working line's
// glyph shows his state without moving), else not there; kept: where its page was as the chat moved to another place
// (VS Code: Open in Editor Tab, Move to Side Bar), else not there; agent: whose chat it is, another coding agent's (its id,
// name and icon: the page names it before its chat is read), else not there (Claude's). Core/src/ports.ts's
// (PaneSurfaces.open)
export interface ChatPage {
  tab: "chat" | "review";
  local: boolean;
  scale: number;
  split: boolean;
  font: string;
  suggest: boolean;
  side: { open: boolean; pick: SidePick; width?: number };
  askHeight?: number;
  fresh: boolean;
  tile?: boolean;
  full?: boolean; // (a tile's: made now, it takes the place of the chat of the tile you were in last, area.ts fullTile; else beside the others)
  column?: boolean;
  still?: boolean;
  hour12?: boolean; // times on the 12-hour clock (talpyDen.clock "12h"), else not there
  kept?: PageKept;
  agent?: PageAgent;
}
export type PageAgent = Pick<PaneChat, "agent" | "agentName" | "agentIcon">;

// Where a chat's page is, as it last said (VS Code's: the page says it as it changes, "keep"; the window keeps it, and a
// page that loads again starts there): what's in its box, the tab it shows (Chat or Steps), and the message at the top
// of its list, so many pixels below the list's top (top), or null: at the list's end, following it
export interface PageKept {
  draft: string;
  may?: MayHaveGone;
  tab: "chat" | "steps";
  top: { key: string; at: number } | null;
}

const KEPT_DRAFT_MAX = 100_000; // (as a message may be)

// Words in a chat's box of a message nobody knows the end of (it may have gone, or still go): what's said about it over
// the box, and the keys of what the chat showed last as that was learned (lastKeys; none: its conversation isn't read yet)
export interface MayHaveGone {
  text: string;
  message: string;
  known?: string[];
}
const KNOWN_KEYS = 20;

// What's in a chat's box, as its page, its other place and the window say it to each other
export interface Draft {
  text: string;
  may?: MayHaveGone;
}

function mayHaveGoneOf(v: unknown): MayHaveGone | undefined {
  const m = (v ?? {}) as { text?: unknown; message?: unknown; known?: unknown };
  if (typeof m.text !== "string" || !m.text || m.text.length > KEPT_DRAFT_MAX
      || typeof m.message !== "string" || !m.message || m.message.length > 2000) return undefined;
  if (m.known === undefined) return { text: m.text, message: m.message };
  if (!Array.isArray(m.known) || m.known.length > KNOWN_KEYS || !m.known.every((k) => typeof k === "string" && k.length <= 200)) return undefined;
  return { text: m.text, message: m.message, known: m.known };
}

// A box's Draft as a page said it (checked), null when it isn't one
export function draftOf(v: unknown): Draft | null {
  const d = (v ?? {}) as { text?: unknown; may?: unknown };
  if (typeof d.text !== "string") return null;
  const may = mayHaveGoneOf(d.may);
  return { text: d.text, ...(may && { may }) };
}

// A page's PageKept as it said it (checked: a page's message), null when it isn't one
export function pageKeptOf(v: unknown): PageKept | null {
  if (!v || typeof v !== "object") return null;
  const k = v as { draft?: unknown; tab?: unknown; top?: unknown };
  if (typeof k.draft !== "string" || k.draft.length > KEPT_DRAFT_MAX || (k.tab !== "chat" && k.tab !== "steps")) return null;
  const may = mayHaveGoneOf((v as { may?: unknown }).may);
  const kept: Omit<PageKept, "top"> = { draft: k.draft, tab: k.tab, ...(may && { may }) };
  if (k.top === null) return { ...kept, top: null };
  const top = k.top as { key?: unknown; at?: unknown } | undefined;
  if (!top || typeof top !== "object" || typeof top.key !== "string" || !top.key || top.key.length > 200
      || typeof top.at !== "number" || !Number.isFinite(top.at)) return null;
  return { ...kept, top: { key: top.key, at: top.at } };
}

// extension -> tab
export type PaneHostMessage =
  | { type: "chat"; chat: PaneChat }
  | { type: "conversation"; answer: Conversation }
  | { type: "away"; away: Away | null } // since you last looked: the answer of the read that asked (--away)
  // the find bar's matches in what the page doesn't show (findAll's, its id): before its first item, after its last
  | { type: "findAll"; id: number; before: FindHit[]; after: FindHit[]; done: boolean }
  | { type: "prefill"; text: string } // a new chat's box filled in, not sent (Continue in a New Chat's note)
  // your words back in the box, before what's typed there, and why (message; "": none): another agent's message
  // taken back (Cancel), handed back (it didn't go: a Stop, a failed turn, the agent's end), a note that didn't go
  // (maybe: it may have gone all the same, as message says: that stays over the box as long as the words are in it)
  | { type: "putBack"; text: string; message: string; maybe?: boolean }
  | { type: "focusReply"; asking: boolean } // the chat opened, or its tab brought up again: the cursor in its reply box, or (asking: it asks you something) out of it
  | { type: "review"; answer: ReviewAnswer | null; error: string }
  // ask: its terminal takes no text: choose; id: the message it's for (send); went: it went into the chat
  // itself (typed in, or on in the background: not VS Code's input or the clipboard)
  | { type: "result"; kind: string; ok: boolean; message: string; ask?: boolean | "panel"; id?: number; went?: boolean; how?: string; warn?: boolean; maybe?: boolean; tell?: boolean } // how: an "options" result's (now, next), an "agentRelay"'s "later"
  | { type: "textSize"; scale: number } // talpyDen.chatTextScale
  | { type: "font"; family: string } // talpyDen.chatFont, as a CSS font-family ("": VS Code's own)
  | { type: "diffLayout"; split: boolean } // talpyDen.diffSideBySide
  | { type: "chatWidth"; column: boolean } // talpyDen.chatWidth: a readable column (column), else the whole width
  | { type: "still"; on: boolean } // talpyDen.talpyLevel "still": Talpy's glyph on the working line holds still
  | { type: "clock"; hour12: boolean } // talpyDen.clock: times on the 12-hour clock, or the 24-hour one
  | { type: "askHeight"; height: number } // the prompt's box as tall as you made it in another chat (0: its automatic height)
  | { type: "picked"; paths: string[] } // files picked to attach (+), attached as dropped ones
  | { type: "picture"; id: string; path: string; error: string } // a pasted picture, saved (path: where the chat opens it)
  | { type: "file"; id: string; path: string } // a file dropped on the tab: named in the reply (@path)
  | { type: "offers"; offers: Offers | null } // what the reply box offers as you type (pane.py --complete; null: it couldn't be read)
  | { type: "startWith"; text: string } // a new chat's task: sent as its first message, as if you typed it
  | { type: "suggest"; on: boolean } // talpyDen.suggestReplies
  | { type: "replies"; replies: UsualReplies | null } // your usual replies (pane.py --replies)
  // dictating: "starting" (the microphone, not recording yet), "recording", "writing", "model" (downloading one), "setup" (setting it up), "" (done:
  // text written down, or why not); offerModel: whisper is there but no speech model (engine: which
  // one), offerSetup: nothing writes it down yet (setupMb: what setting up downloads); the tab asks
  // before either
  | { type: "dictation"; state: "" | "starting" | "recording" | "writing" | "model" | "setup"; text?: string; message?: string; offerModel?: boolean;
      engine?: string; offerSetup?: boolean; setupMb?: number; ok?: boolean } // ok: message says it worked (set up, downloaded)
  | { type: "visible"; visible: boolean } // the tab shown or hidden (its working Talpy moves only while shown)
  // an answer to what the chat asks (from the tab, its row or a notification): on its way (shown at once
  // as yours: PendingAnswer), then whether it went
  | { type: "answering"; id: number; ask: PermissionAsk; decision: Decision; note: string; answers?: Answers }
  | { type: "answered"; id: number; ok: boolean }
  | { type: "copied"; id: number; ok: boolean; message: string } // a copyItem on the clipboard (ok), or why not
  // a made file unfolded (madeAsk; pane.py --made): a picture as a data: URL (src), a plan's or a page's
  // first lines (text; cut: there's more), a PDF's bytes, a part after the other (data: base64, from byte at of size;
  // more: another comes), or why not (gone: not there any more; big: too big to show)
  | { type: "made"; id: number; ok: boolean; sound?: boolean; src?: string; text?: string; cut?: boolean; data?: string; at?: number; size?: number; more?: boolean; message?: string; gone?: boolean; big?: boolean }
  // a bookmark kept or taken away (pane.py --bookmark, the page's id): the chat's whole list and its
  // version, or why not (the page undoes it)
  | { type: "bookmarks"; id: number; chatId: string; ok: boolean; message: string; bookmarks: Bookmark[]; bookmarksV: number }
  // a side question asked (sideAsk) or removed (sideRemove), the page's id: pane.py's answer (side: the question
  // with its answer, or why none came), the chat's whole list and its version (sideAnswerOf)
  | { type: "side"; kind: "ask" | "remove" | "fold"; id: number; chatId: string; ok: boolean; message: string; side?: Side; sides: Side[]; sidesV: number }
  // where a part from that message starts (sidePart; pane.py --side-question --part): part null, the whole chat
  // (that message is before the chat was compacted); not ok: why (missing: the chat isn't there any more)
  | { type: "side"; kind: "part"; id: number; chatId: string; ok: boolean; message: string; part: SidePart | null; missing?: boolean }
  | { type: "key"; key: string } // a key's command (talpyDen.chat.*, package.json): an id of keys.mjs's table
  | { type: "agent"; answer: AgentConversation } // the agent panel's subagent: its conversation, as it changes (pane.py --agent)
  | { type: "agentShow"; agentId: string } // open the agent panel on that subagent (the dashboard's, a card's Open Its Chat)
  | { type: "goTo"; key: string } // to this message (openOriginal's, in the chat it opened)
  | ({ type: "findWords" } & ChatFind) // its find bar open on these words, at that match (a chat Find a Chat found)
  | { type: "chatActDone"; id: number; ok: boolean } // (a chatAct's, by its id: whether its action took; a switch that didn't flips back)
  // (the app's: what you typed in the chat's box in its other place, its window or its tile: one draft for both;
  // never the core's, AppChats passes it on)
  | ({ type: "draftChanged" } & Draft)
  | DialogHostMessage; // (a dialog to draw, for a host with none of its own: shared/dialogs.ts)

// tab -> extension
export type PaneMessage =
  | { type: "ready" }
  | { type: "focus"; on: boolean } // the page has the focus or lost it (the side bar's view: which chat its keys are for)
  | { type: "more" } // older items too
  | { type: "send"; text: string; how: SendHow; afterTurn: boolean; id?: number } // id: shown at once (PendingSent)
  | { type: "hold"; id: number; text: string; how: SendHow } // held a moment (PendingSent "held"): goes even if the tab closes meanwhile
  | { type: "unhold"; id: number } // a held one taken back (Edit, Cancel)
  | { type: "unqueue" } // the reply waiting for the turn to end
  | { type: "stopAndSend"; prompt: string } // another agent's turn stopped, and that reply (PaneChat.queued's words) sent as it ends
  | { type: "answer"; decision: Decision; note: string; answers?: Answers; shown: AskShown | null } // shown: the prompt you answer
  | { type: "review"; again?: boolean } // its review (again: Compare Again, never the one kept)
  | { type: "diff"; path: string } // a file's change in VS Code's diff editor ("*": every file, in its changes view)
  | { type: "undo"; path: string; shown?: string[] } // "*": all of them; shown: those Review shows, and no other is touched
  | { type: "commit"; message: string; shown?: string[] }
  | { type: "reviewed"; on: boolean }
  | { type: "openWindow" }
  | { type: "reopen" } // Reopen, on another agent's chat that's closed (Conversation.reopen): opened as Recent chats opens it
  | { type: "handoff"; text: string } // Continue in a New Chat: a new chat in its folder, the handoff note in its box
  | { type: "stop" } // Stop on its working line: what Claude does now (stopOf)
  | { type: "remoteControl"; on: boolean } // Remote Control on or off (a background chat's)
  | { type: "openRemoteControl" } // its page on claude.ai/code
  | { type: "chatOptions"; model: string; effort: string; mode: string } // a new chat's ⚙ line (kept for the next new chat)
  | { type: "openPlan" } // the plan it made
  | { type: "openAgentRun"; agentId: string } // a subagent's whole run, in the Markdown preview (the agent panel's head)
  // the agent panel (Open Its Chat): open on that subagent, its conversation read while it shows; closed; your words
  // for it, which the main chat is asked to pass on (agentRelayText; answered with result "agentRelay" and its id, how
  // "later" when they wait for the turn's end)
  | { type: "agentOpen"; agentId: string }
  | { type: "agentClose" }
  | { type: "agentRelay"; agentId: string; text: string; id?: number }
  | { type: "moveToClaudeCode" } // Claude quits in its terminal, the chat reopens in a Claude Code panel (asks first)
  | { type: "chatAct"; act: ChatAct; id?: number } // an item of the chat's menu, the ⋯ in its header (shared/chatMenu.ts): for this chat (id: answered with chatActDone)
  | { type: "copy"; text: string } // a code block of a reply, to the clipboard
  | { type: "closeChat" } // Close Chat, in the ⋯ of the chat in VS Code's side bar view: New Chat in its place (its surface's own, chatPane.ts)
  | { type: "paste" } // the right-click menu's Paste in the reply box: VS Code's paste, as Ctrl+V (a picture too)
  // Copy on a message, or Ctrl+Shift+C: its text (copyText), all of it: one shown cut (copyCut) is
  // read whole from the transcript first; answered with copied once it's on the clipboard
  | { type: "copyItem"; id: number; key: string; text: string }
  // a message bookmarked (on) or its bookmark taken away: written in click order, answered with
  // bookmarks (id); kind, at and text: what the bookmark keeps of it (entryOf)
  | { type: "bookmark"; id: number; key: string; on: boolean; kind: "you" | "claude"; at: number; text: string }
  | { type: "openOriginal"; chat: string; key: string } // a bookmark's message only the chat this one is a copy of has: that chat, there
  | { type: "reach"; key: string } // the chat read far enough back to show that message (a bookmark further back than what's shown)
  | { type: "later" } // Show Later (the past view's): newer items too
  // the find bar's words searched in the whole chat (chatFind.ts): in what's before first (the first item the page
  // shows, when there's more before it) and after last (the past view's last); no query: the bar closed
  | { type: "findAll"; id: number; query: string; steps?: boolean; first?: string; last?: string }
  | { type: "latest" } // back at the newest (↓ Latest, the past view's Back to Latest): read further back, it's read as at first again
  // a side question about the chat (pane.py --side-question, answered with side, id): several at once,
  // each on its own (from: about the part from that message's turn on, --from); one removed, or all of them
  // ("all"); where a part from a message starts (--part, Ask from Here); the panel's pick, whether it's open and its width
// beside the chat (its edge dragged: px, 0 its usual one), kept
  | { type: "sideAsk"; id: number; text: string; pick: SidePick; from?: string }
  | { type: "sideRemove"; id: number; side: string }
  | { type: "sideFold"; id: number; side: string; on: boolean }
  | { type: "sidePart"; id: number; key: string }
  | { type: "sidePrefs"; open?: boolean; pick?: SidePick; width?: number }
  // (the prompt's upper edge dragged: the most its box takes, for every chat's prompts; 0: its automatic height)
  | { type: "askHeight"; height: number }
  | { type: "openPicture"; path: string } // a picture of yours, in VS Code's image viewer
  | { type: "made"; id: number; path: string; step?: string } // a made file unfolded (madeAsk): answered with "made"
  | { type: "madeOff"; id: number } // a PDF folded before all of it came
  // a made file opened (this computer's): a picture in VS Code's image viewer (the app: the system's), a plan in its
  // editor, a page or another file in your browser or the app for it; a picture of an SSH host's chat, or one Claude
  // saw (step) that isn't here any more, from its copy here (pane.py --made --as-file)
  | { type: "openMade"; path: string; step?: string }
  // a picture saved as… (the host's save dialog, in your Downloads folder with its name), copied there; a picture of
  // an SSH host's chat from its copy here, as openMade. Said under the box: "result" saveMade
  | { type: "saveMade"; path: string; step?: string }
  | { type: "textSize"; scale: number } // A− / A+: talpyDen.chatTextScale
  | { type: "diffLayout"; split: boolean } // side by side or one after the other: talpyDen.diffSideBySide
  | { type: "chatWidth"; column: boolean } // the ⋯'s Readable Column: talpyDen.chatWidth
  | { type: "pickFiles" } // + : files to attach, from VS Code's file dialog (answered with "picked")
  | { type: "picture"; id: string; mime: string; data: string } // pasted in the reply (base64): saved, an SSH host's copied there
  | { type: "attach"; id: string; path: string } // a file dropped from VS Code's Explorer: a picture saved as one, a file named
  | { type: "screenshot"; id: string } // a region of the screen you pick, as a picture
  | { type: "complete" } // what the reply box offers (answered with "offers")
  | { type: "typeIn"; text: string } // a command for Claude's own panel: in its terminal, typed in or on the clipboard (commandRun "terminal")
  | { type: "openPermissions" } // /permissions: Talpy Den's Permissions tab (commandRun "page")
  | { type: "setOptions"; model?: string; effort?: string } // /model, /effort: for this chat alone (commandRun "picker"; result "options")
  // another agent's setting (its configOptions' id), for this chat (result "options", its id seq); model: it's its model
  | { type: "setOption"; id: string; value: string | boolean; seq?: number; model?: boolean }
  | { type: "starModel"; model: string; on: boolean } // a model of its agent starred in its bar's menu, or not any more
  | { type: "replies" } // your usual replies (answered with "replies")
  | { type: "hideReply"; text: string } // a chip's Don't suggest this
  | { type: "dictate"; action: "toggle" | "cancel" | "getModel" | "setup" } // the microphone (answered with "dictation")
  // (the app's: what's in its box, 150 ms after the last key, at once on a send or a clear, for the chat's other place:
  // its window, its tile. AppChats passes it on, never to the core)
  | ({ type: "draftChanged" } & Draft)
  // (VS Code's: where the page is now, as it changes: its box, its tab, its place in the conversation. Its surface keeps it,
  // for the page it loads in another place: never the core's, chatPane.ts)
  | { type: "keep"; place: PageKept }
  | DialogPageMessage; // (a dialog the page drew for a host with none of its own: the host's, never the chat's)

// Talpy Chat's keys (keys.mjs): each a command (VS Code: package.json binds its key while a chat tab has the focus; the
// app: the page takes the key itself), and what it tells the tab in front to do (its onKey's id: {type: "key"})
export const CHAT_KEYS: Record<string, string> = {
  "talpyDen.chat.sendNow": "sendNow",
  "talpyDen.chat.sendWhenTurnEnds": "sendLater",
  "talpyDen.chat.sendInBackground": "sendBackground",
  "talpyDen.chat.clear": "clear",
  "talpyDen.chat.stop": "stop",
  "talpyDen.chat.reply1": "chip1",
  "talpyDen.chat.reply2": "chip2",
  "talpyDen.chat.reply3": "chip3",
  "talpyDen.chat.reply4": "chip4",
  "talpyDen.chat.allow": "allow",
  "talpyDen.chat.alwaysAllow": "always",
  "talpyDen.chat.deny": "deny",
  "talpyDen.chat.previousPrompt": "promptUp",
  "talpyDen.chat.nextPrompt": "promptDown",
  "talpyDen.chat.showChat": "tabChat",
  "talpyDen.chat.showSteps": "tabSteps",
  "talpyDen.chat.showReview": "tabReview",
  "talpyDen.chat.toggleTasks": "tasks",
  "talpyDen.chat.copyLastReply": "copyLast",
  "talpyDen.chat.find": "find",
  "talpyDen.chat.foldAll": "fold",
  "talpyDen.chat.toggleBookmark": "bookmark",
  "talpyDen.chat.bookmarks": "bookmarks",
  "talpyDen.chat.previousBookmark": "bookmarkUp",
  "talpyDen.chat.nextBookmark": "bookmarkDown",
  "talpyDen.chat.openWindow": "openWindow",
  "talpyDen.chat.keys": "help",
};

// What the reply box offers as you type (pane.py --complete): / at the start
// Claude's commands, yours and the project's, and skills; @ the project's
// files; ↑ / ↓ your past prompts in its folder (newest first)
export interface Offers {
  commands: CommandOffer[];
  files: string[];
  history: string[];
  typed?: Record<string, { run: CommandKind; runArgs?: CommandKind; why?: string; of?: string }>; // names not listed (aliases, Claude's other panels)
}

// How Talpy Chat runs a command (pane.py commands.py, as checked live on Claude Code 2.1.318):
// "here" (sent as it is: it runs, what it prints shows under it), "page" (Talpy Den's own page for
// it: /permissions, the Permissions tab), "picker" (Talpy Chat's own list: /model and /effort for
// the chat alone, pane.py --set-options; a chat in a terminal opens Claude's own there), "terminal"
// (it needs Claude's own panel or dialog, where a background chat would sit unseen: opened in the
// chat's terminal, typed in for you there or on the clipboard, to press Enter there)
export type CommandKind = "here" | "page" | "picker" | "terminal";
export interface CommandOffer {
  name: string;
  about: string;
  kind: string; // "Claude", "yours", "project", "your skill"…
  run?: CommandKind;
  runArgs?: CommandKind; // with an argument, when other (/export FILE)
  why?: string; // why it opens in the terminal
}
export interface CommandRun {
  run: CommandKind | "off"; // off: it can't run on this chat (why)
  name: string; // "/config", or "!" for a shell command
  why: string;
  arg?: string; // the picker's: what follows the name ("" for none: the list)
}

// A command in the box (Plasma ChatPane commandRun: the same rule and words): how it runs on
// this chat, or null for a message (or one Talpy Chat doesn't know: sent as it is). A shell
// command (! in Claude's prompt) runs only where Claude's prompt takes it: not in a new chat nor
// one that isn't running (claude --resume reads it as a message), and in a terminal that takes no
// text it's pasted there. On a chat open in VS Code's Claude panel, which takes no text from
// outside, every command goes into the panel's input (on the clipboard, the panel opened: you
// press Enter there), never taking the chat over: a background chat's prompt would read ! as a
// message, open /config where nobody sees it, and make /model your default for every new chat
export function commandRun(text: string, offers: Offers | null, chat: Pick<PaneChat, "where" | "route"> | null | undefined): CommandRun | null {
  const t = text.trim();
  const where = chat?.where, route = chat?.route;
  if (/^![^!]/.test(t)) {
    if (where === "new")
      return { run: "off", name: "!", why: "A new chat starts in the background, where Claude reads ! as a message: start it first, then run the command in its terminal." };
    if (where === "closed")
      return { run: "off", name: "!", why: "A chat that isn't running reads ! as a message, not as a shell command: open it in its terminal to run it there." };
    return { run: route === "terminal" || route === "vscode" ? "terminal" : "here", name: "!", why: "" };
  }
  const m = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(t);
  if (!m) return null;
  // (the list's kinds unread, they couldn't be: these three never go as a message all the same)
  const c: { run?: CommandKind; runArgs?: CommandKind; why?: string; of?: string } | null = offers
    ? offers.commands.find((x) => x.name === "/" + m[1]) ?? offers.typed?.[m[1]] ?? null
    : ["model", "effort"].includes(m[1]) ? { run: "picker", why: `saves it as your default ${m[1]} for every new chat` }
    : m[1] === "config" ? { run: "terminal", why: "needs Claude's own screen" } : null;
  if (!c?.run) return null;
  let run: CommandKind = m[2]?.trim() && c.runArgs ? c.runArgs : c.run;
  const name = c.of || "/" + m[1];
  // Talpy Chat's own list (/model, /effort): for a background or closed chat alone (pane.py
  // --set-options); a new one has its ⚙ line; one in a terminal opens Claude's own there
  if (run === "picker") {
    if (where === "new")
      return { run: "off", name, why: `Pick its ${m[1] === "effort" ? "effort" : "model"} on the ⚙ line above: it starts with it.` };
    if (where !== "background" && where !== "closed") run = "terminal";
  }
  if (route === "vscode" && run === "here") run = "terminal"; // (its Claude Code panel's input: you press Enter there)
  if (run === "terminal" && where === "new")
    return { run: "off", name, why: `${name} ${c.why ?? ""}: start the chat first, then it opens in its terminal.` };
  return { run, name, why: c.why ?? "", ...(run === "picker" ? { arg: (m[2] ?? "").trim() } : {}) };
}

// Talpy Chat's model and effort list (commandRun "picker"): /model or /effort and what follows
export function pickerOf(text: string): { kind: "model" | "effort"; value: string } | null {
  const m = /^\/(model|effort)(?:\s+(\S*))?\s*$/.exec(text.trim());
  return m ? { kind: m[1] as "model" | "effort", value: m[2] ?? "" } : null;
}

// What a pick is called ("Sonnet", "Medium effort", "Default model")
export function pickLabel(kind: "model" | "effort", value: string): string {
  const v = value.toLowerCase();
  if (v === "" || v === "default") return kind === "model" ? "Default model" : "Default effort";
  if (kind === "effort" && v === ULTRACODE) return "Ultracode, with Extra high effort";
  const known = (kind === "model" ? CHAT_MODELS : CHAT_EFFORTS).find(([k]) => k === v);
  if (kind === "effort") return `${known ? known[1] : value} effort`;
  return known ? known[1] : value;
}

// What a chat uses now (pane.py --conversation's "options", chatpick.options_now): what Claude
// wakes it with, else what you picked for its next message (next), else what it last ran on (its
// last reply's model, e.g. "claude-opus-5-5"); "" is Claude's default, null not known
export interface ChatOptions {
  model: string | null;
  effort: string | null; // xhigh when ultracode is on
  ultracode: boolean;
  next: boolean;
}

// A model as the list names it: its alias for a full name ("claude-opus-5-5[1m]": "opus")
export function modelKey(model: string): string {
  const m = model.toLowerCase();
  return CHAT_MODELS.find(([k]) => k && m.includes(k))?.[0] ?? m;
}

// What the chat uses once a pick is set (how: "now", or "next": from its next message)
export function withPick(now: ChatOptions | null, kind: "model" | "effort", value: string, how: string): ChatOptions {
  const was = now ?? { model: null, effort: null, ultracode: false, next: false };
  const v = value.toLowerCase() === "default" ? "" : value.toLowerCase();
  const next = how === "next";
  return kind === "model" ? { ...was, model: v, next } : { ...was, effort: v === ULTRACODE ? "xhigh" : v, ultracode: v === ULTRACODE, next };
}

// "Opus · Extra high effort, with ultracode" (null: nothing known)
export function nowText(now: ChatOptions | null | undefined): string | null {
  if (!now || (now.model === null && now.effort === null)) return null;
  const words = [now.model === null ? "" : pickLabel("model", modelKey(now.model)),
    now.effort === null ? "" : pickLabel("effort", now.effort) + (now.ultracode ? ", with ultracode" : "")];
  return words.filter(Boolean).join(" · ");
}

// The list for /model or /effort as you type its name (suggestFor): each with what it sets, the one
// the chat uses now marked (✓, "now" or "from your next message"); /effort's also turns ultracode
// on or off
export function pickerItems(kind: "model" | "effort", q: string, now?: ChatOptions | null): Suggestion[] {
  const query = q.toLowerCase();
  const on = !!now?.ultracode;
  const rows: { v: string; label: string; insert: string; toggle?: boolean }[] =
    (kind === "model" ? CHAT_MODELS : CHAT_EFFORTS).map(([v, label]) => ({ v, label, insert: `/${kind} ${v || "default"}` }));
  if (kind === "effort")
    rows.splice(rows.length - 1, 0, { v: ULTRACODE, label: on ? "Turn Ultracode Off" : "Turn Ultracode On", insert: `/effort ${on ? "xhigh" : ULTRACODE}`, toggle: true });
  const used = (v: string) => !!now && (kind === "model" ? now.model !== null && modelKey(now.model) === v : now.effort !== null && now.effort === v);
  return rows
    .filter((r) => !query || (r.v || "default").startsWith(query) || r.label.toLowerCase().split(/[\s']+/).some((w) => w.startsWith(query)))
    .map((r) => {
      const mark = !r.toggle && used(r.v);
      const about = [mark ? (now!.next ? "from your next message" : "now") + (kind === "effort" && on ? ", with ultracode" : "") : "",
        r.toggle ? (on ? "Extra high effort stays" : "with Extra high effort") : "", "for this chat alone"];
      return { text: r.label, about: about.filter(Boolean).join(" · "), insert: r.insert, run: true, ...(mark ? { now: true } : {}) };
    });
}

// What the line under the box says of a command (null: what it says of any message, routeHint)
export function commandHint(ran: CommandRun | null, route: PaneChat["route"] | undefined, host = "", now?: ChatOptions | null): string | null {
  if (!ran) return null;
  const where = host ? ` (${hostWhere(host)})` : "";
  if (ran.run === "off") return ran.why;
  if (ran.run === "page") return "Enter opens Talpy Den's Permissions tab: what Claude may do without asking, in every chat.";
  if (ran.run === "picker") {
    const p = pickerOf(ran.name);
    const words = p?.kind === "effort" ? "effort level" : "model";
    const kind = p?.kind ?? "model";
    const exact = !!ran.arg && pickerItems(kind, "", now).some((s) => s.insert === `/${kind} ${ran.arg!.toLowerCase()}`);
    const named = !ran.arg ? "" : exact || !pickerItems(kind, ran.arg, now).length ? pickLabel(kind, ran.arg) : "";
    const used = nowText(now);
    return (used ? `${now!.next ? "From your next message" : "Now"}: ${used}. ` : "")
      + (named ? `Enter: ${named} for this chat alone` : ran.arg ? `Enter: the ${words} picked in the list, for this chat alone`
      : `Enter lists the ${words}s: for this chat alone`)
      + ` (in its terminal, Claude's ${ran.name} would also make it your default for every new chat).${where}`;
  }
  if (ran.run === "terminal" && route === "vscode")
    return `Its Claude Code panel takes no text from outside: Enter copies ${ran.name === "!" ? "the command" : ran.name} and opens the panel, to paste it there and press Enter.${where}`;
  if (ran.run === "terminal" && ran.name === "!")
    return `Its terminal takes no text from outside: Enter copies the command and opens its terminal, to paste it there.${where}`;
  if (ran.run === "terminal")
    return (route === "tmux" ? `${ran.name} ${ran.why}: Enter types it into its tmux pane, for you to press Enter there.`
      : route === "vscodeTerminal" ? `${ran.name} ${ran.why}: Enter types it into its terminal in this window, for you to press Enter there.`
      : `${ran.name} ${ran.why}: Enter opens the chat's terminal, with the command on the clipboard to paste there.`) + where;
  if (ran.name === "!") return `A shell command, as Claude's ! mode: it runs in the chat's folder, then Claude answers what it printed.${where}`;
  return null;
}

// A command's look in the / list, on this chat: where it opens (tag), greyed with why (off)
export function commandOffer(c: CommandOffer, offers: Offers, chat: Pick<PaneChat, "where" | "route"> | null | undefined): { tag: string; off: boolean; tip: string; about: string } {
  const ran = commandRun(c.name, offers, chat) ?? { run: "here" as const, name: c.name, why: "" };
  const about = c.about + (c.kind === "Claude" ? "" : ` · ${c.kind}`);
  if (ran.run === "off") return { tag: "", off: true, tip: ran.why, about: ran.why };
  if (ran.run === "terminal" && chat?.route === "vscode")
    return { tag: "", off: false, tip: `${c.name} goes into its Claude Code panel's input: on the clipboard, to paste there and press Enter.`, about };
  if (ran.run === "terminal") return { tag: "Terminal", off: false, tip: `${c.name} ${ran.why}: it opens in the chat's terminal, typed in for you there.`, about };
  if (ran.run === "page") return { tag: "Talpy Den", off: false, tip: "Opens Talpy Den's Permissions tab: what Claude may do without asking, in every chat.", about };
  if (ran.run === "picker") return { tag: "", off: false, tip: `For this chat alone: in its terminal, Claude's ${c.name} would also make it your default for every new chat.`, about: about + " · this chat" };
  return { tag: "", off: false, tip: "", about };
}

export interface Suggestion {
  text: string;
  about: string;
  insert: string;
  tag?: string; // a command that runs elsewhere: "Terminal", "Talpy Den" (commandOffer)
  off?: boolean; // one that can't run on this chat: greyed, about says why
  tip?: string;
  run?: boolean; // taken, it runs at once (a model or effort of the picker's list)
  now?: boolean; // the picker's: what the chat uses now (✓)
}

// For the text before the cursor: where the word being completed starts and
// what fits it (at most 8: commands that start with it first, files whose
// name starts with it first, then shorter paths); none for a word you closed
// the list for (dismissed)
export function suggestFor(before: string, offers: Offers | null, dismissed = "", chat?: Pick<PaneChat, "where" | "route"> | null,
                           now?: ChatOptions | null): { start: number; items: Suggestion[]; token: string } {
  // (/model or /effort and a space, on a chat Talpy Chat sets them for: its own list of them)
  const pick = /^\/(model|effort)\s+(\S*)$/.exec(before);
  if (pick && before !== dismissed && commandRun("/" + pick[1], offers, chat)?.run === "picker")
    return { start: 0, items: pickerItems(pick[1] as "model" | "effort", pick[2], now), token: before };
  const command = /^\/([^\s]*)$/.exec(before);
  const file = /(^|\s)@("?)([^\s"]*)$/.exec(before);
  const token = command ? before : file ? before.slice(before.length - file[0].length + file[1].length) : "";
  if (!token || token === dismissed || !offers) return { start: -1, items: [], token };
  const q = (command ? command[1] : file![3]).toLowerCase();
  let items: Suggestion[];
  if (command) {
    const starts = (n: string) => (n.toLowerCase().startsWith("/" + q) ? 0 : 1);
    items = offers.commands.filter((c) => c.name.toLowerCase().includes(q)).sort((a, b) => starts(a.name) - starts(b.name)).slice(0, 8)
      .map((c) => ({ text: c.name, insert: c.name + " ", ...commandOffer(c, offers, chat) }));
  } else {
    const rank = (f: string) => {
      const base = f.slice(f.lastIndexOf("/") + 1).toLowerCase();
      return base.startsWith(q) ? 0 : base.includes(q) ? 1 : 2;
    };
    items = offers.files.filter((f) => f.toLowerCase().includes(q)).slice(0, 400)
      .sort((a, b) => rank(a) - rank(b) || a.length - b.length)
      .map((f) => ({ text: "@" + f, about: "", insert: fileMention(f) + " " }));
  }
  return { start: before.length - token.length, items: items.slice(0, 8), token };
}

// A file named in a reply as Claude's prompt names one (@path; quoted with spaces)
export function fileMention(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`;
}

// The files a message names so, in order: each as written, then (where punctuation follows it: "see @src/app.ts.") without
// it; the first MENTIONS_MAX of them (an agent sends messages too)
export function fileMentions(text: string): string[][] {
  const out: string[][] = [];
  for (const m of text.matchAll(/(?:^|[\s([{])@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    const name = m[1] ?? m[2];
    let end = name.length;
    while (!m[1] && end && ".,;:!?)]}'’".includes(name[end - 1])) end--;
    out.push(end && end < name.length ? [name, name.slice(0, end)] : [name]);
    if (out.length === MENTIONS_MAX) break;
  }
  return out;
}
const MENTIONS_MAX = 1000;

// The paths of file:// links (a drop's text/uri-list)
export function droppedPaths(uriList: string): string[] {
  return uriList.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("file://"))
    .map((l) => { try { return decodeURIComponent(new URL(l).pathname); } catch { return ""; } }).filter(Boolean);
}

// The pictures Claude takes, pasted into a reply
export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

// The pictures a text names ([Image: /path], pasted in), each once
export function picturesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\[Image: (\/[^\]\n]+)\]/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

// text without the picture at path
export function withoutPicture(text: string, path: string): string {
  const token = `[Image: ${path}]`;
  return text.split(token + " ").join("").split(token).join("");
}

// Zoom (talpyDen.zoom): the app's windows' (Electron's zoom: text and controls), VS Code's dashboard's text; its
// steps for Ctrl+= and Ctrl+- (Ctrl+0: 1), as a browser's
export const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
export function zoomOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(2, Math.max(0.8, value)) : 1;
}
export function zoomStep(value: unknown, step: -1 | 0 | 1): number {
  if (step === 0) return 1;
  const now = zoomOf(value);
  const next = step > 0 ? ZOOMS.find((z) => z > now + 0.001) : [...ZOOMS].reverse().find((z) => z < now - 0.001);
  return next ?? now;
}

// The tab's text size, times VS Code's font size (talpyDen.chatTextScale)
export const TEXT_SCALES = [0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
export function textScale(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(2, Math.max(0.8, value)) : 1.15;
}

// Claude's questions a waiting chat asks ([] for a permission prompt)
export function questionsOf(ask: PermissionAsk | null | undefined): Question[] {
  return ask?.questions ?? [];
}

// One question with one answer: its options, to be buttons (at most 4, as Claude asks); else []
export function oneChoice(ask: PermissionAsk | null | undefined): Question["options"] {
  const qs = questionsOf(ask);
  return qs.length === 1 && !qs[0].multiSelect ? qs[0].options.slice(0, 4) : [];
}

const ANSWERS_MAX = 16;
const ANSWER_CHARS = 10_000;

// Answers a page sent, if they are answers ({question: [strings]}, not too many), else null
export function answersOf(x: unknown): Answers | null {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
  const entries = Object.entries(x as Record<string, unknown>);
  if (!entries.length || entries.length > ANSWERS_MAX) return null;
  for (const [, v] of entries)
    if (!Array.isArray(v) || v.length > ANSWERS_MAX || !v.every((a) => typeof a === "string" && a.length <= ANSWER_CHARS)) return null;
  return answersFrom(entries as [string, string[]][]);
}

const ASK_ID_CHARS = 200;
const ASK_LINE_CHARS = 2000;

// Whether what's asked is a change to its file (Claude's editing tools, talpy_den.EDIT_TOOLS): another tool's file (a
// Read's, an MCP tool's upload) is only one of the things it's asked with
const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
export function asksChange(p: Pick<PermissionAsk, "tool" | "file">): boolean {
  return !!p.file && EDIT_TOOLS.has(p.tool);
}
// What it asks with when there's no command or change to show, a "key: value" line each: its file first, where that
// isn't what it changes
export function askArgs(p: Pick<PermissionAsk, "tool" | "file" | "args">): string[] {
  return [...(p.file && !asksChange(p) ? [`file: ${p.file}`] : []), ...(p.args ?? [])];
}

// Another agent's plan to approve: its step's title, said before the plan's words wherever it can be approved ("": a
// tool's name alone, "ExitPlanMode"; one a line can't show is among its args, whole)
export function planTitleOf(p: Pick<PermissionAsk, "answer" | "plan" | "line" | "args">): string {
  return p.answer === "acp" && p.plan && !/^[\w.:-]*$/.test(p.line) && !p.args?.[0]?.startsWith("title: ") ? p.line : "";
}
// A plan's lines with words, its Markdown's marks out: all of them but a first one that only says "Plan"
export function planLines(plan: string): string[] {
  const all = plainText(plan).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l);
  return all.length > 1 && /^(?:the )?plan[\s:.!…-]*$/i.test(all[0]) ? all.slice(1) : all;
}
// Whether those lines leave out more of it than marks: where a link goes, what's beside a code block's language, that
// words are struck out. By its letters and digits, but a list's numbers and that language: whatever drops some counts
const PLAN_MARKS = /^[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|(?:`{3,}|~{3,})[ \t]*[\w+#.-]*[ \t]*$)/gm;
export function planLeavesOut(plan: string): boolean {
  const letters = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "");
  const words = plan.replace(PLAN_MARKS, "");
  return words.includes("~~") || letters(words) !== letters(plainText(plan));
}

// The prompt a notification, row or tab shows, as its answer names it (null: none)
export function shownAsk(p: PermissionAsk | null | undefined): AskShown | null {
  if (!p) return null;
  return { request: p.request ?? null, toolUse: p.toolUse ?? null, line: p.line ?? "", ...(p.key ? { key: p.key } : {}) };
}

// What a page says it showed: an AskShown, else null
export function askShownOf(x: unknown): AskShown | null {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
  const { request, toolUse, line, key } = x as Record<string, unknown>;
  const id = (v: unknown) => v === null || (typeof v === "string" && v.length > 0 && v.length <= ASK_ID_CHARS);
  if (!id(request) || !id(toolUse) || typeof line !== "string" || line.length > ASK_LINE_CHARS) return null;
  if (key !== undefined && !(typeof key === "string" && key.length > 0 && key.length <= ASK_ID_CHARS)) return null;
  return { request: request as string | null, toolUse: toolUse as string | null, line, ...(key ? { key: key as string } : {}) };
}

// Is what the chat asks now the prompt that was shown? By its tool use when
// both know it, else by the hook's request when both have one, else (shown
// one way, asked now the other: through its hook, or in its transcript) by
// its key, the exact call (talpy_den.ask_key). Never by its line, which two
// calls can share ("Edit: config.py"): with neither, it's not the same
export function sameAsk(shown: AskShown, now: PermissionAsk): boolean {
  // (another agent's: each ask its own, by its id, though two can be of one step)
  if (now.answer === "acp") return !!shown.request && shown.request === now.request;
  const toolUse = now.toolUse ?? null;
  if (shown.toolUse && toolUse) return shown.toolUse === toolUse;
  if (shown.request && now.request) return shown.request === now.request;
  return !!shown.key && shown.key === now.key;
}

// The key of a chat's mark in status.reviewed
export function reviewKey(chatId: string, host?: string): string {
  return host ? `${host}|${chatId}` : chatId;
}

// Finished, changed files, not marked reviewed since (0: marked not
// reviewed); what chats changed before the widget first looked isn't to review
export function reviewPending(
  item: { review?: Review | null; state?: SessionState; chatId?: string; sessionId: string },
  status: Status | null | undefined,
  host?: string,
): boolean {
  if (!item.review?.editedAt || item.state === "working" || item.state === "waiting") return false;
  return !reviewSeen(item, status, host);
}

// Its changes since its last edit marked reviewed (or older than what's to
// review at all), whether it works now or not
export function reviewSeen(
  item: { review?: Review | null; chatId?: string; sessionId: string },
  status: Status | null | undefined,
  host?: string,
): boolean {
  const edited = item.review?.editedAt;
  if (!edited) return true;
  const mark = status?.reviewed?.[reviewKey(item.chatId || item.sessionId, host)];
  const seen = mark === 0 ? 0 : Math.max(mark ?? 0, status?.reviewedSince ?? 0);
  return seen >= edited;
}

// Your messages waiting for a chat's turn to end (pane.py --send --after-turn), in the order they go; the first
export function queuedReplies(status: Status | null | undefined, chatId: string, host?: string): QueuedTask[] {
  return status?.queue?.filter((t) => t.afterTurn && t.chat === chatId && (t.host || "") === (host || "")) ?? [];
}
export function queuedReply(status: Status | null | undefined, chatId: string, host?: string): QueuedTask | null {
  return queuedReplies(status, chatId, host)[0] ?? null;
}

// The tests badge: "Tests ✓", "Tests ✗" or "Not tested" (since the last edit)
export function testsText(review: Review | null | undefined): { text: string; title: string; ok: boolean | null } | null {
  if (!review) return null;
  const run = review.tests;
  if (!run) return { text: "Not tested", title: "Claude ran no test command (pytest, npm test, cargo test, …) after it last changed a file.", ok: null };
  return run.ok
    ? { text: "Tests", title: `Tests passed after its last edit: ${run.command}`, ok: true }
    : { text: "Tests", title: `Tests failed after its last edit: ${run.command}`, ok: false };
}

// Your message, at once: the chat tab shows it as you send it (as being sent,
// then as yours) till the conversation has it, as the Plasma pane does
export interface PendingSent {
  id: number;
  text: string;
  at: number; // ms, when you sent it
  state: "held" | "sending" | "sent"; // held: sent while Claude works, a moment to take it back (HOLD_MS)
  sentAt: number; // ms, when pane.py said it went
  known: string[]; // the keys of your prompts shown then: the one this becomes is another
  until?: number; // held: when it goes to Claude (ms)
  how?: SendHow; // held: how it's sent then
}

// Your answer, at once: as you answer what a chat asks (in the tab, its row or
// a notification), the tab shows it as yours till the conversation has it
export interface PendingAnswer {
  id: number;
  text: string; // as the conversation will have it (answerText)
  answered: NonNullable<PaneItem["answered"]>;
  at: number; // ms, when you answered
  for: string; // the key of the call it answers ("": not known)
  known: string[]; // the keys of your answers listed then: the one this becomes is another
  state: "sending" | "sent";
  sentAt: number; // ms, when pane.py said it went
}

// One question's answer as Claude's dialog sends it (pane.py answer_text):
// the option chosen or what you typed; several, ", " between them (one with
// ", " or a quote in it quoted)
export function joinAnswer(values: string[], multi: boolean): string {
  const given = values.map((v) => v.trim()).filter(Boolean);
  if (!multi) return given[0] ?? "";
  return given.map((v) => (v.includes(", ") || v.includes('"') ? JSON.stringify(v) : v)).join(", ");
}

// What your answer to a prompt says, as the conversation will have it
// (pane.py your_answer): the options you picked or what you typed, one line a
// question when there are several ("Header: answer"); Approved the plan, or
// Keep planning and your note; a Deny's or a Decline's note. "": nothing of
// yours to show (an Allow, a Deny or a Decline without a note)
export function answerText(ask: Pick<PermissionAsk, "questions" | "plan">, decision: Decision, note: string, answers?: Answers): string {
  const said = note.trim();
  if (ask.plan) {
    if (decision === "approve" || decision === "approve-edits") return "Approved the plan";
    return decision === "keep" || decision === "deny" ? "Keep planning" + (said ? "\n" + said : "") : "";
  }
  if (decision === "answer" && answers) {
    const given = (ask.questions ?? []).map((q) => ({ q, text: joinAnswer(ownAnswer(answers, q.question) ?? [], q.multiSelect) })).filter((a) => a.text);
    return given.map((a) => (given.length > 1 ? `${a.q.header || a.q.question}: ` : "") + a.text).join("\n");
  }
  return decision === "deny" ? said : "";
}

// What kind of answer it is (PaneItem answered)
export function answerKind(ask: Pick<PermissionAsk, "questions" | "plan">): NonNullable<PaneItem["answered"]> {
  return ask.plan ? "plan" : ask.questions?.length ? "question" : "permission";
}

// The call an answer is to: the one it asks about (its tool use), else its
// tool's newest call that has no result yet ("": none listed)
export function answerFor(items: PaneItem[], ask: Pick<PermissionAsk, "tool" | "toolUse">): string {
  if (ask.toolUse && items.some((it) => it.key === ask.toolUse)) return ask.toolUse;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "tool" && it.status === "open" && it.name === ask.tool) return it.key;
  }
  return "";
}

// The ids of the answers the conversation has now: its call's answer (or
// its call has a result, with nothing of yours to show), or, for one whose
// call isn't known, an answer of yours that wasn't there; or one that went
// 30 s ago (it went: the conversation just doesn't show it)
export function answersTaken(items: PaneItem[], pending: PendingAnswer[], now: number): Set<number> {
  const done = new Set<number>();
  for (const p of pending) {
    const found = p.for
      ? items.some((it) => it.key === `${p.for}/answer` || (it.key === p.for && it.status !== "open"))
      : items.some((it) => !!it.answered && !p.known.includes(String(it.key)));
    if (found || (p.state === "sent" && now - p.sentAt > 30000)) done.add(p.id);
  }
  return done;
}

// How long a message sent while Claude works waits, queued, to be taken back
// (Edit, Cancel, ↑ in an empty box), as ↑ does in Claude's terminal
export const HOLD_MS = 5000;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

// The ids of the ones the conversation has now: a prompt of yours that wasn't
// there when you sent it, with its words (or the start of them, cut with …);
// or, after a moment, any new one of this computer's chat (local: Claude can
// have changed its words, a picture's say); or one that went 30 s ago (it
// went: the conversation just doesn't show it)
export function pendingTaken(items: PaneItem[], pending: PendingSent[], now: number, local: boolean): Set<number> {
  const claimed = new Set<string>();
  const done = new Set<number>();
  for (const p of pending) {
    if (p.state === "held") continue; // (not sent yet: nothing in the conversation is it)
    const want = squash(p.text);
    const bare = want.startsWith("!") ? squash(want.slice(1)) : ""; // (a shell command waits in Claude's queue without its !)
    const found = items.find((it) => {
      const key = String(it.key);
      if (it.kind !== "you" || it.answered || p.known.includes(key) || claimed.has(key)) return false;
      const said = squash(it.text ?? "");
      const cut = said.endsWith("…") ? said.slice(0, -1).trim() : "";
      return said === want || (bare !== "" && said === bare) || (cut !== "" && want.startsWith(cut))
        || (local && p.state === "sent" && now - p.sentAt > 3000 && (it.at ?? 0) >= p.at - 2000);
    });
    if (found) claimed.add(String(found.key));
    if (found || (p.state === "sent" && now - p.sentAt > 30000)) done.add(p.id);
  }
  return done;
}

// The keys of the last things a conversation shows
export function lastKeys(items: PaneItem[]): string[] {
  return items.slice(-KNOWN_KEYS).map((it) => String(it.key));
}

// What becomes of a message that may have gone and its words in the box (was: the box as they were put in it):
// "changed", the box has other words now: the line about it goes; "there", the conversation has it (as pendingTaken finds
// one, after what it showed last then; your answer's words too) and the box still has its words alone: both go; "", they stay
export function mayAfter(items: PaneItem[], may: MayHaveGone, was: string, box: string): "" | "changed" | "there" {
  if (box !== was) return "changed";
  const known = may.known;
  if (!known || box.trim() !== may.text.trim()) return "";
  const from = Math.max(-1, ...items.map((it, i) => (known.includes(String(it.key)) ? i : -1)));
  if (known.length && from < 0) return "";   // (a view further back)
  const since = items.slice(from + 1).map((it) => (it.answered ? { ...it, answered: undefined, text: (it.text ?? "").replace(/^Keep planning\n/, "") } : it));
  return pendingTaken(since, [{ id: 0, text: may.text, at: 0, state: "sending", sentAt: 0, known: [] }], 0, false).size ? "there" : "";
}

// What ↑ / ↓ go through in the reply box: your prompts, newest first, each
// once. This chat's own first: the ones you just sent (not those held, still
// in their band to take back), then the conversation's; then your past prompts
// in its folder (Claude's prompt history, history.jsonl, which has only some
// of the messages sent from outside its terminal, and is read once a minute)
export function promptHistory(items: PaneItem[], pending: PendingSent[], past: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string | undefined) => {
    const text = (t ?? "").trim();
    const key = squash(text);
    if (text && !seen.has(key)) {
      seen.add(key);
      out.push(text);
    }
  };
  for (let i = pending.length - 1; i >= 0; i--) if (pending[i].state !== "held") add(pending[i].text);
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "you" && !items[i].answered) add(items[i].text);
  for (const t of past) add(t);
  return out;
}

// Is a conversation's stamp ("<size>:<time>/<length>") one to show, after the
// one shown (current)? Not one read for another length (Show Earlier
// meanwhile), nor one read before it (a transcript only grows): the watcher's
// answer and a read's can cross
export function stampFresher(next: unknown, current: string, limit: number): boolean {
  const a = String(next ?? "").split("/");
  if (a.length > 1 && a[1] !== String(limit)) return false;
  if (!current) return true;
  const b = current.split("/");
  return a[1] !== b[1] || Number(a[0].split(":")[0]) >= Number(b[0].split(":")[0]);
}

// Your text with each picture it names ([Image: /path]) as [Image #1],
// [Image #2]…, as Claude's terminal writes them (its picture under it)
export function numberedPictures(text: string): string {
  const seen = new Map<string, number>();
  return text.replace(/\[Image: (\/[^\]\n]+)\]/g, (_all, p: string) => {
    if (!seen.has(p)) seen.set(p, seen.size + 1);
    return `[Image #${seen.get(p)}]`;
  });
}

// What a code block's Copy puts on the clipboard: its text, without the "! "
// of a command Claude means for its prompt in a terminal (where a line that
// starts with ! runs in the chat's shell) when each of its lines has one. The
// pane shows it as written; pasted in a shell, ! is "not" (the command runs,
// its exit status turned round, and a && after it goes the other way).
export function clipboardCode(code: string): string {
  const lines = code.split("\n");
  const filled = lines.filter((line) => line.trim() !== "");
  if (filled.length === 0 || !filled.every((line) => /^!\s+\S/.test(line))) return code;
  return lines.map((line) => line.replace(/^!\s+/, "")).join("\n");
}

// How a reply reaches the chat, in a sentence (busy: Claude at work there; one open in VS Code's Claude panel is taken
// over only once it's idle there)
export function routeHint(route: PaneChat["route"], hasProcess: boolean, kind: string, host: string, asks: ReplyAnswer = "", busy = false): string {
  const where = host ? ` (${hostWhere(host)})` : "";
  if (asks) return answerHint(asks) + where;
  switch (route) {
    case "tmux":
      return `Typed into its tmux pane.${where}`;
    case "vscodeTerminal":
      return "Typed into its terminal in this window.";
    case "vscode":
      if (busy)
        return `Claude works in its Claude Code panel, which takes no text from outside: Enter copies your message and opens the panel; Send When This Turn Ends takes the chat over here once Claude's idle there.${where}`;
      return `Its Claude Code panel takes no text from outside: take it over here (Claude stops there and this chat goes on here), continue it as a copy (the panel keeps the original), or copy your message and open the panel.${where}`;
    case "terminal":
      return `Its terminal takes no text from outside: send it, and Claude there quits and the chat goes on in the background, or copy it and open its terminal.${where}`;
    default:
      return hasProcess && kind === "bg"
        ? `Goes into the background chat as it runs, as if you typed it there.${where}`
        : `The chat goes on in the background with your message.${where}`;
  }
}

// Stop on its working line (Plasma ChatPane canStop, the same rule and words): while Claude
// works on its turn, what it does now stops, as Esc in its terminal, and the chat stays and takes
// your next message. Where Talpy Chat reaches it: a terminal of this window (Ctrl+C typed in, as
// Interrupt does), tmux (Ctrl+C in its pane), or a background chat on a Claude Code version that
// was checked on (its row's bgStop: Esc through Claude's background service). Else no Stop, and
// elsewhere says where to stop it (the working line's tooltip); title: Stop's own
export function stopOf(chat: Pick<PaneChat, "state" | "atWork" | "where" | "route" | "bgStop"> | null | undefined): { can: boolean; title: string; elsewhere: string } {
  const no = { can: false, title: "", elsewhere: "" };
  if (!chat || chat.state !== "working" || !chat.atWork) return no;
  if (chat.route === "vscodeTerminal")
    return { ...no, can: true, title: "Stop what Claude is doing now, as Ctrl+C in its terminal: the chat stays open there and takes your next message." };
  if (chat.where === "tmux")
    return { ...no, can: true, title: "Stop what Claude is doing now, as Ctrl+C in its tmux pane: the chat stays open there and takes your next message." };
  if (chat.where === "background" && chat.bgStop)
    return { ...no, can: true, title: "Stop what Claude is doing now, as Esc in its terminal: the background chat stays and takes your next message." };
  return { ...no, elsewhere: chat.where === "claude" ? "To stop it: the stop button in its Claude Code panel."
    : chat.where === "background" ? "To stop it: open it in a terminal and press Esc there. Talpy Chat's Stop doesn't know the background chats of this Claude Code version yet."
    : "To stop it: press Esc in its terminal. Talpy Chat can't type into that terminal." };
}

// How full the chat's context is (pane.py: talpy_den.context_left), a tag in its header: what's
// left till Claude compacts the chat on its own (auto-compact), as Claude Code counts it; near: as
// Claude Code says it's close, in the warning colour. None when it can't be known (Plasma ChatPane:
// the same words)
export interface ContextLeft {
  used: number; // tokens Claude's last message read, cached or not
  window: number; // its model's context window
  compactAt: number; // where Claude compacts it
  left: number; // % till then
  near: boolean;
  cost?: ChatCost; // what another agent's chat cost so far, where it says
}
export function contextUsed(c: ContextLeft): number {   // (% of the way to where Claude compacts it)
  return Math.max(0, Math.min(100, 100 - c.left));
}
export function contextText(c: ContextLeft): string {
  return `Context ${contextUsed(c)}% used`;
}
// Its colour, as the rows' bars (model.ts usageLevel): the accent, the warning colour from 70%, the
// negative one from 90% or once Claude Code says it's close
export function contextLevel(c: ContextLeft): "high" | "medium" | "low" {
  const used = contextUsed(c);
  return c.near || used >= 90 ? "high" : used >= 70 ? "medium" : "low";
}
export function contextHint(c: ContextLeft): string {
  return `${formatTokens(c.used)} of its ${formatTokens(c.window)} tokens of context are used. Claude compacts the chat on its own at about ${formatTokens(c.compactAt)}: it sums up the conversation so far and goes on from that.` +
    (c.near ? " That's soon: run /compact now to say what it keeps, if you'd rather choose." : "");
}

// The context tag's menu (a click on it; Plasma CompactMenu.qml: the same words): its numbers, Compact
// now (Claude's /compact, with what it must keep), or when the turn ends while Claude works, and Continue
// in a new chat (Claude writes a handoff note here, then a new chat in the same folder opens with it in
// its box: sent only by you)
export const HANDOFF_PROMPT = "Write a handoff note for a new chat that will take over this work: what we're trying to do, " +
  "what's done, what's left, the files and decisions that matter, and anything to watch out for. Reply with the note alone.";
export const COMPACT_KEEP = "What it must keep (optional)";
export const BOX_IN_USE = "Your reply box has text: send it or clear it first.";
export const HANDOFF_CAPTION = "Claude writes a handoff note here, then a new chat in this folder opens with it in its box, for you to send.";
export function contextNumbers(c: ContextLeft): string {
  return `${formatTokens(c.used)} of ${formatTokens(c.window)} tokens used · Claude compacts on its own at about ${formatTokens(c.compactAt)}`;
}
export function compactCommand(keep: string, command = "/compact"): string {
  const k = keep.replace(/\s+/g, " ").trim();
  return k ? `${command} ${k}` : command;
}
// Another agent's own / command for it, by the ones its chat offers: its "compact", else its "compress"; null: neither,
// so its context tag says its numbers alone. hint: what it takes after it, in the agent's words (none: nothing)
export interface CompactBy {
  command: string;
  hint?: string;
}
export function compactBy(commands: readonly { name: string; hint?: string }[]): CompactBy | null {
  const c = commands.find((x) => x.name === "compact") ?? commands.find((x) => x.name === "compress");
  return c ? { command: `/${c.name}`, ...(c.hint ? { hint: c.hint } : {}) } : null;
}
export function compactByTip(name: string, by: CompactBy): string {
  return `${name} sums up the chat so far to make room (${by.command}).`;
}
// Its context tag's numbers (Claude's: contextHint, contextNumbers, which say where it compacts on its own)
export function agentContextHint(c: ContextLeft): string {
  return `${formatTokens(c.used)} of its ${formatTokens(c.window)} tokens of context are used.`;
}
export function compactLabel(waits: boolean): string {
  return waits ? "Compact When This Turn Ends" : "Compact Now";
}
// Whether a command the chat's menus type for you (Compact, Continue in a New Chat, Recap) goes for when its turn ends:
// while Claude works or asks you something. pane.py --after-turn then sends it at once if the turn is over (turn_runs),
// else queues it; never as the answer to what it asks (replyAnswers: a "/compact" denying its permission, as the note)
export function typedLater(chat: Pick<PaneChat, "state"> | null | undefined): boolean {
  return chat?.state === "working" || chat?.state === "waiting";
}
// …and whether it waits now (compactLabel's words): while Claude's own turn goes on or it asks you something, as a reply
// queued for the turn's end does (model.ts afterTurnWaits); not while only what it runs in the background goes on after
// its turn (turnOver: subagents, monitors, commands), where Claude takes it at its prompt at once, as in its terminal.
// A terminal that takes no text (this window's own too) waits for all of it. Plasma's ChatPane.qml turnWaits: the same
export function turnWaits(chat: Pick<PaneChat, "state" | "turnOver" | "route"> | null | undefined): boolean {
  return !!chat && afterTurnWaits({ state: chat.state, turnOver: chat.turnOver, reply: chat.route === "vscodeTerminal" ? "terminal" : chat.route });
}
// Claude's handoff note: its reply to the last handoff prompt in the conversation, once that turn is
// over (null: none asked, or not written yet)
export function handoffNote(items: readonly PaneItem[], over: boolean): string | null {
  let at = -1;
  for (let i = items.length - 1; i >= 0 && at < 0; i--)
    if (items[i].kind === "you" && (items[i].text ?? "").trim() === HANDOFF_PROMPT) at = i;
  if (at < 0 || !over) return null;
  const said = items.slice(at + 1).filter((it) => it.kind === "claude" && !it.thinking).map((it) => (it.text ?? "").trim()).filter(Boolean);
  return said.length ? said.join("\n\n") : null;
}
export function handoffDraft(name: string, note: string): string {
  return `Continuing from the chat “${name}”. Its handoff note:\n\n${note}`;
}

// Claude's turn so far (pane.py: talpy_den.TurnSoFar), at the working line's end while it works:
// the time since your message that started it, and its steps (tool calls) since. The time is
// shown to the second ("8m 12s", "1h 5m 7s"): tickIn says when it changes next
export interface TurnSoFar {
  startedAt: number; // ms
  steps: number;
}
// A shell a chat runs in the background now (pane.py --conversation "shells": shells.py), under
// Talpy Chat's working line while it works, so you see what it waits on and not only Working…: on
// the Chat tab a line for each (the first SHELL_LINES), its command's first line cut to fit, on the
// Steps tab the whole command, folded past SHELL_FOLD lines. Plasma ShellLines.qml: the same.
export interface BackgroundShell {
  id: string;
  command: string;
  description: string;
  started: number; // ms
}
export const SHELL_LINES = 3;
export const SHELL_FOLD = 6;
export function shellLine(s: BackgroundShell): string {
  return (s.command.split("\n").find((l) => l.trim() !== "") ?? "").trim() || s.description || "A background shell";
}
// (a long command on the Steps tab: its first SHELL_FOLD lines, and how many more; null: shown whole)
export function shellFold(command: string): { shown: string; more: number } | null {
  const lines = command.trimEnd().split("\n");
  return lines.length > SHELL_FOLD + 2 ? { shown: lines.slice(0, SHELL_FOLD).join("\n"), more: lines.length - SHELL_FOLD } : null;
}
// (its turn is over and a shell it ran goes on: Claude takes it up as it ends)
export function shellsWaiting(n: number): string {
  return n === 1 ? "Waiting on a background shell" : `Waiting on ${n} background shells`;
}
export function shellsMore(n: number): string {
  return `and ${n} more in the background (the Steps tab lists them)`;
}
export function turnTime(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m ${s % 60}s`;
}
export function turnText(t: TurnSoFar, now: number): string {
  const time = turnTime(now - t.startedAt);
  return t.steps > 0 ? `${time} · ${t.steps === 1 ? "1 step" : `${t.steps} steps`}` : time;
}
export function turnHint(t: TurnSoFar, now: number): string {
  return `Claude's turn so far: ${turnTime(now - t.startedAt)} since your message, ${t.steps === 1 ? "1 step" : `${t.steps} steps`} (its tool calls, in the Steps tab).`;
}
export function turnTickIn(t: TurnSoFar, now: number): number {
  return 1000 - (Math.max(0, now - t.startedAt) % 1000);
}

// Times in the conversation (Plasma ChatPane, the same words and rules): a line before the first
// item of each new day, none before the first item shown ("Today", "Yesterday", "Mon 3 Nov"; the
// year when it isn't this one), and a message's time on hover ("14:32"; "Yesterday 14:32",
// "Mon 3 Nov 14:32" for an earlier day). A day starts only with a later day than any before it (a
// message still in Claude's queue is listed last, with the time you sent it); items with no time
// start none
function dayStart(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
export function dayLabel(at: number, now: number): string {
  const d = new Date(at);
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  if (days <= 0) return "Today";   // (a host's clock a little ahead: today too)
  if (days === 1) return "Yesterday";
  return dateText(at, true) + (d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : "");
}
export function timeText(at: number, now: number): string {
  return dayStart(at) >= dayStart(now) ? clockText(at) : `${dayLabel(at, now)} ${clockText(at)}`;
}
// The keys of the items a day's line comes before, of those the tab shows (showsOn: on the Chat
// tab, a day with only tool calls has no line); Date is made once a day, not once an item
export function dayBreaks(items: readonly PaneItem[], steps: boolean): Set<string> {
  const out = new Set<string>();
  let end = 0;   // (when the latest day so far ends, ms)
  for (const it of items) {
    if (!it.at || it.at < end || !showsOn(it, steps)) continue;
    if (end) out.add(it.key);
    const d = new Date(it.at);
    end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  }
  return out;
}

// Copy, on a message's hover: Claude's reply as Markdown, as the transcript has it (not as it's
// shown), yours as you typed it (a command too: "/compact", "!ls"); nothing for other items
export function copyText(it: PaneItem): string {
  return it.kind === "claude" || it.kind === "you" ? it.text ?? "" : "";
}
// A text Talpy Chat keeps cut (pane.py's TEXT_CHARS: "…" on a line of its own at its end): Copy
// reads it whole from the transcript first (pane.py --reply-text), else it's copied as it is
export function copyCut(text: string): boolean {
  return text.endsWith("\n…");
}
// A thinking line's mark (∴, as in Claude Code's terminal), on hover (Plasma ChatPane: Claude's, the same words)
export function thinkingTip(who: string): string {
  return `${who}'s thinking${who === "Claude" ? ", as Claude Code sums it up" : ""} while ${who === "Claude" ? who : "it"} works: not its reply. It can tell what ${who} means to do as if it were done.`;
}

// Claude's last reply (Ctrl+Shift+C copies it; not a thinking line)
export function lastReply(items: readonly PaneItem[]): PaneItem | null {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "claude" && !items[i].thinking) return items[i];
  return null;
}

// A card's last lines (the last few lines of the chat, usually Claude's latest reply):
// Claude's last reply (lastReply) as plain text (its Markdown's marks and fences out, as find.mjs reads it: plainOf),
// its last CARD_LINES lines with words in them, "… " before the first of them when there were more. "": no reply yet
export const CARD_LINES = 4;
export function cardLines(items: readonly PaneItem[]): string {
  const lines = plainText(lastReply(items)?.text ?? "").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  const shown = lines.slice(-CARD_LINES);
  if (lines.length > CARD_LINES) shown[0] = `… ${shown[0].trimStart()}`;
  return shown.join("\n");
}

// Search (Ctrl+F) and folding (Show More / Show Less, Ctrl+O): the widget's find.mjs, so Plasma's
// Talpy Chat counts the same matches and folds the same texts (see there)
export { allIn, findCount, findIn, findParts, findStep, FOLD_LINES, FOLD_SHOWN, foldOf, lowOf, nthIn, plainOf, type FindHit, type Fold } from "../../../package/contents/ui/find.mjs";

// Bookmarks (Ctrl+D, the list, Alt+↑ / Alt+↓): the widget's bookmarks.mjs, so Plasma's Talpy Chat
// bookmarks the same messages and goes to the same one (see there)
// Quote in Reply (a selection's "Reply to This", the right-click menu): the widget's quote.mjs, as Plasma's; what's
// pressed has its words here, in title case as every button of these pages
export const QUOTE_BUTTON = "Reply to This";
export const QUOTE_MENU = "Quote in Reply";
export { barY, quoteOf, withQuote } from "../../../package/contents/ui/quote.mjs";
export { adoptable, BOOKMARKS_MAX, canBookmark, canReach, entryOf, keysOf, oneLine, SNIPPET_CHARS, snippetOf, stateOf, staysOpen, step as bookmarkStep, withBookmark, withoutBookmark, type Bookmark, type BookmarkState, type BookmarkStep } from "../../../package/contents/ui/bookmarks.mjs";
// Side questions (the side panel, "Explain This"): the widget's sides.mjs, as Plasma's, but for the names of what's pressed
export const SIDE_BUTTON = "Side Questions";
export const SIDE_TIP = "Side Questions: ask about this chat without adding to it";
export const EXPLAIN_BUTTON = "Explain This";
export const EXPLAIN_TIP = "Explain This: what you selected, asked as a side question (nothing is added to the chat)";
export const SIDE_CLEAR = "Remove All";
export const SIDE_COPY = "Copy Answer";
export const SIDE_QUOTE = QUOTE_MENU;           // (an answer, quoted in the chat's reply box)
export const SIDE_AGAIN = "Ask Again";          // (one with no answer: the same question again)
export const SIDE_FROM_MENU = "Ask from Here";
export const SIDE_WHOLE = "Whole Chat";         // (the x on the panel's from line: back to all of it)
export const SIDE_ASK_WHOLE = "Ask with the Whole Chat";
export const SIDE_FROM_GONE = "That message isn't in the chat anymore: side questions see all of it";
export { costNote, explainQuestion, newerSides, pickLabel as sidePickLabel, SIDE_ACTIONS, SIDE_CLEAR_ASK, SIDE_CLOSE, SIDE_COST_TIP, SIDE_EMPTY, SIDE_PENDING, SIDE_PICK_TIP, SIDE_PICKS, SIDE_PLACEHOLDER, SIDE_REMOVE, SIDE_TITLE, sideModelLabel, sideState, sideWarm, tokensText, WARM_MS, SIDE_FROM_TIP, SIDE_FROM_LINE, SIDE_FROM_SHOW, SIDE_FOLD_TIP, SIDE_UNFOLD_TIP, foldedLine, SIDE_WHOLE_TIP, SIDE_FROM_COMPACTED, fromNote, sideSaw, SIDE_MIN_WIDTH, SIDE_CHAT_ROOM, sideWidth, SIDE_RESIZE, SIDE_RESIZE_TIP, type Side, type SidePart } from "../../../package/contents/ui/sides.mjs";

// The panel sits beside the chat in a view at least this wide (px); narrower, it covers the chat
// under the tabs
export const SIDE_WIDE = 720;
export type SidePick = Side["pick"];
// A pick as the page or a setting says it: "" (the chat's own model), "sonnet" or "haiku"; null for
// anything else
export function sidePickOf(v: unknown): SidePick | null {
  return v === "" || v === "sonnet" || v === "haiku" ? v : null;
}
// The panel's width beside the chat as the page or the host's state says it (its edge dragged: px): a whole number from
// SIDE_MIN_WIDTH to 4000, else none (undefined: its usual width)
export function sideWidthOf(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= SIDE_MIN_WIDTH ? Math.min(4000, Math.round(v)) : undefined;
}

// The prompt's box under a chat (its upper edge dragged): the most it takes, px, as the page or the host's state says it;
// a whole number from 40 to 4000, else none (undefined: its automatic height)
export function askHeightOf(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 40 ? Math.min(4000, Math.round(v)) : undefined;
}
export const ASK_RESIZE = "Resize the prompt";
export const ASK_RESIZE_TIP = "Drag to make it taller or shorter; double-click: its automatic height";
export const ASK_MORE = "More Below";   // (over its buttons, where it ends before what it asks does)

// A conversation item's key a side question can be asked from (talpy_den.side_since_ok: a bookmark's
// key, "/" in it too, never a flag)
export function sideKeyOk(key: unknown): key is string {
  return typeof key === "string" && /^[A-Za-z0-9_.:@/-]{1,200}$/.test(key) && !key.startsWith("-");
}
// Ask from Here, Explain This: a key of what's in the chat (not yours on its way, held or answering,
// which have keys of this page's own till the transcript has them; one sent while Claude worked keeps its
// "queued-" key once Claude took it in)
export function fromKeyOk(key: unknown): key is string {
  return sideKeyOk(key) && !/^(pending|answer)-/.test(key);
}
// The part of a chat a side question sees (pane.py --part's, an answer's "from": side.part_of's), each
// field only as what it can be; null for one that isn't
export function sidePartOf(v: unknown): SidePart | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  if (!sideKeyOk(p.key)) return null;
  const num = (x: unknown) => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : 0);
  return { key: p.key, text: typeof p.text === "string" ? p.text : "", at: num(p.at), tokens: num(p.tokens), of: num(p.of) };
}

// A side question as pane.py gives it (--conversation's "sides", --side-question's "side" and
// "sides"), each field only as what it can be; null for one that isn't a side question. since: the
// message it was asked from; from: the part of the chat that answered it (none: all of it)
export function sideOf(v: unknown): Side | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Record<string, unknown>;
  if (typeof s.id !== "string" || !/^[0-9a-f]{12}$/.test(s.id) || typeof s.q !== "string" || !s.q.trim()) return null;
  const ms = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);
  const out: Side = { id: s.id, q: s.q, at: ms(s.at), pick: sidePickOf(s.pick) ?? "", model: typeof s.model === "string" ? s.model : "" };
  if (sideKeyOk(s.since)) out.since = s.since;
  if (s.folded === true) out.folded = true;
  const from = sidePartOf(s.from);
  if (from) out.from = from;
  if (s.pending === true) return { ...out, pending: true };
  if (ms(s.done)) out.done = ms(s.done);
  if (typeof s.a === "string" && s.a) {
    out.a = s.a;
    if (s.synthetic === true) out.synthetic = true;
  } else out.error = typeof s.error === "string" && s.error ? s.error : "Claude couldn't answer it";
  return out;
}
export function sidesOf(v: unknown): Side[] {
  return Array.isArray(v) ? v.map(sideOf).filter((s): s is Side => s !== null) : [];
}

// A side question this page asked, till pane.py's list has it (shown at once as on its way), or one
// that never got there (error: the helper said why); gone: removed while on its way; since: asked from
// that message on (--from)
export interface AskedSide {
  local: number;
  q: string;
  pick: SidePick;
  at: number;
  since?: string;
  error?: string;
  gone?: boolean;
}
// (pane.py's own item for a question this page asked is made a moment later on the same clock: the
// extension and pane.py run on this computer, a host's chat's questions are kept here too)
const SAME_ASK_MS = 2000;
// One shown: pane.py's, or this page's (local: its id here)
export type ShownSide = Side & { local?: number };

// The panel's list: the chat's side questions, oldest first, but those being removed, then the ones
// this page asked that its list doesn't have yet (each one's own item, once it's there, in its place:
// the same question, pick and message it was asked from; Ask with the whole chat's is another)
export function sidesShown(list: readonly Side[], asked: readonly AskedSide[], removing: ReadonlySet<string>): ShownSide[] {
  const twins = new Map<string, AskedSide>();
  const found = new Set<AskedSide>();
  for (const a of asked) {
    const twin = list.find((s) => !twins.has(s.id) && !removing.has(s.id) && s.q === a.q && s.pick === a.pick
                                 && (s.since ?? "") === (a.since ?? "") && s.at >= a.at - SAME_ASK_MS);
    if (!twin) continue;
    twins.set(twin.id, a);
    found.add(a);
  }
  const out: ShownSide[] = list.filter((s) => !removing.has(s.id) && !twins.get(s.id)?.gone);
  for (const a of asked)
    if (!a.gone && !found.has(a))
      out.push({ id: `local-${a.local}`, q: a.q, at: a.at, pick: a.pick, model: "", local: a.local, ...(a.since ? { since: a.since } : {}),
                 ...(a.error ? { done: a.at, error: a.error } : { pending: true }) });
  return out;
}

// The panel's line under the box (with the model pick): with a part of the chat picked (Ask from Here),
// where it starts and what it costs (fromNote, that part's own cache); else what the next question costs
// (costNote; used: the chat's context). Its tooltip with it
export function sideLine(part: SidePart | null, sides: readonly Side[], pick: SidePick, now: number, used: number): { text: string; tip: string } {
  return part ? { text: fromNote(part, sideWarm(sides as Side[], pick, now, part.key)), tip: SIDE_FROM_TIP }
    : { text: costNote(used, sideWarm(sides as Side[], pick, now, "")), tip: SIDE_COST_TIP };
}
// (Ask from Here's answer when side questions see all of the chat: sides.mjs SIDE_FROM_COMPACTED, SIDE_FROM_GONE)

// The answer to a side question asked or removed (pane.py --side-question), as the page gets it:
// each field only as what it can be
export function sideAnswerOf(kind: "ask" | "remove" | "fold", id: number, chatId: string, r: Record<string, unknown>): Extract<PaneHostMessage, { type: "side" }> {
  const side = sideOf(r.side);
  return { type: "side", kind, id, chatId, ok: r.ok === true,
           message: typeof r.message === "string" ? r.message : r.ok === true ? "" : "That didn't work",
           ...(side ? { side } : {}), sides: sidesOf(r.sides),
           sidesV: typeof r.sidesV === "number" && Number.isFinite(r.sidesV) && r.sidesV > 0 ? r.sidesV : 0 };
}
// pane.py --side-question --part's answer, as the page gets it: the part (null: the whole chat), or why not
export function sidePartAnswerOf(id: number, chatId: string, r: Record<string, unknown>): Extract<PaneHostMessage, { type: "side"; kind: "part" }> {
  const ok = r.ok === true;
  return { type: "side", kind: "part", id, chatId, ok, message: typeof r.message === "string" ? r.message : ok ? "" : "That didn't work",
           part: ok ? sidePartOf(r.part) : null, ...(!ok && r.missing === true ? { missing: true } : {}) };
}

// Does it show on that tab: Chat leaves out Claude's tool calls, but not a question or a plan you
// answered, nor a call you denied with a note (what a call made shows on both, under it)
export function showsOn(it: PaneItem, steps: boolean): boolean {
  return steps || it.kind !== "tool" || askedShows(it) || it.asked?.state === "denied";
}
// "↓ Latest" at the list's bottom whenever it isn't at its newest (a bookmark gone to, a search's
// match, scrolled up), "↓ 3 new" once something came in below meanwhile: what came in since you left
// its end (seen: the keys there then), after the last of those, that its tab shows (earlier ones, Show
// earlier's, are above; none of them left: nothing to tell). A click goes back to the newest, the
// chat read as at first (the host's "latest"); it's gone once you're there. Plasma NewBelow.qml
export function newBelow(seen: ReadonlySet<string>, items: readonly PaneItem[], steps: boolean): number {
  let n = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    if (seen.has(items[i].key)) return n;
    if (showsOn(items[i], steps)) n++;
  }
  return 0;
}
export function newText(n: number): string {
  return n > 0 ? `${n} new` : "Latest";
}
export function newHint(n: number): string {
  return n > 0 ? `${n === 1 ? "One new item" : `${n} new items`} below, since you scrolled up. Click to go back to the latest.`
    : "Back to the latest point of the chat";
}

// Suggested replies (Plasma ChatPane, the same rules and words): small chips above the box once
// Claude's turn is over, each sent only with a click. First the answers to the question Claude
// ended with (pane.py asks_of: its options, an either/or's halves, or Yes and No), then your
// usual replies after a turn that ended the same way (pane.py --replies: usual_replies)
export type TurnEnded = "asked" | "finished" | "limit" | "interrupted" | "failed" | "stopped";
export interface Asks {
  kind: "options" | "either" | "yesno";
  choices: { label: string; send: string; recommended: boolean }[];
}
export interface UsualReplies {
  chips: Partial<Record<TurnEnded, string[]>>; // how a turn ended -> what you usually reply then
  ranked: string[]; // every reply of yours, the most used first: what you type is completed from them
}
export interface ReplyChip {
  label: string;
  send: string;
  recommended: boolean; // (Claude says it would take this option)
  usual: boolean; // (one of your usual replies: "Don't suggest this" hides it)
  title: string;
  predicted?: boolean; // (Claude's own guess at your reply: Conversation.predicted)
}
export const CHIPS_MAX = 4;
export const CHIPS_IGNORED = 5; // turns in a row with chips and none used: none for CHIPS_REST_MS then
export const CHIPS_REST_MS = 30 * 60_000;
export const CHIPS_AFTER_SEND_MS = 15_000; // (just after you sent something, only the transcript says the turn is over)
const ENDED_AFTER: Record<TurnEnded, string> = {
  asked: "Claude's questions", finished: "a finished turn", limit: "a usage limit", interrupted: "an interruption",
  failed: "an error", stopped: "a chat that stopped",
};

// A reply as replies are compared (pane.py reply_key): case, outer quotes, final punctuation and
// extra spaces left out
export function replyKey(text: string): string {
  const t = text.normalize("NFKC").toLowerCase().trim();
  let from = 0, to = t.length;
  while (from < to && /["'`“”‘’]/.test(t[from])) from++;
  while (to > from && /["'`“”‘’]/.test(t[to - 1])) to--;
  while (to > from && /[\s.!?,;:…。！？]/.test(t[to - 1])) to--;
  return t.slice(from, to).split(/\s+/).filter(Boolean).join(" ");
}

// Whether a chip from Claude's text may send it: never a shell command (a leading ! runs it in
// Claude's shell mode, with no permission prompt) nor a command (/): pane.py replies.is_reply
export function isReply(text: string): boolean {
  return !/^[!/]/.test(text.trim());
}

// The chips for a turn that's over: Claude's own guess at your reply (predicted: a background
// chat's), then Claude's question's (more options than fit: the ones it recommends, then the first
// ones, in their order), then your usual replies after a turn that ended so, each once and none you
// hid; at most CHIPS_MAX. Claude's guess and its question's choices are never a command (isReply). who: the agent that
// asked (another agent's chat has its question's alone)
export function chipsOf(asks: Asks | null | undefined, ended: TurnEnded | null | undefined, usual: UsualReplies | null | undefined,
                        hidden: ReadonlySet<string> = new Set(), predicted?: string | null, who = "Claude"): ReplyChip[] {
  const theirs = (words: string) => words.replace(/\bClaude\b/g, () => who);
  const said = (predicted ?? "").trim();
  const guess = isReply(said) ? said : "";
  const room = CHIPS_MAX - (guess ? 1 : 0);
  let choices = (asks?.choices ?? []).filter((c) => isReply(c.send));
  if (choices.length > room) {
    const marked = choices.filter((c) => c.recommended).slice(0, room);
    const rest = choices.filter((c) => !c.recommended).slice(0, room - marked.length);
    choices = choices.filter((c) => marked.includes(c) || rest.includes(c));
  }
  const out: ReplyChip[] = [];
  const seen = new Set<string>();
  const add = (label: string, send: string, recommended: boolean, usual: boolean, guessed = false) => {
    const n = out.length + 1;
    out.push({ label, send, recommended, usual, ...(guessed ? { predicted: true } : {}), title: guessed
      ? `Claude's own guess at your reply: sends “${send}” (Alt+${n}). Shift+click: put it in the box first, to add to it.`
      : usual
      ? `Your usual reply after ${ENDED_AFTER[ended!]}: sends “${send}” (Alt+${n}). Shift+click: put it in the box first, to add to it. Right-click: don't suggest it again.`
      : `${theirs("Answers Claude's question with")} “${send}” (Alt+${n}).${recommended ? theirs(" Claude recommends this one.") : ""} Shift+click: put it in the box first, to add to it.` });
    seen.add(replyKey(send));
  };
  if (guess) add(guess, guess, false, false, true);
  for (const c of choices) if (!seen.has(replyKey(c.send))) add(c.label, c.send, !!c.recommended, false);
  for (const t of (ended && usual?.chips?.[ended]) || []) {
    if (out.length >= CHIPS_MAX) break;
    const key = replyKey(t);
    if (!seen.has(key) && !hidden.has(key)) add(t, t, false, true);
  }
  return out;
}

// Whether the chips show: Suggest replies on, a chat that's going (not a new one), its turn over
// (the transcript says so, else the chat isn't at work and nothing went to it a moment ago), not
// asking for a permission, the box empty, nothing of yours on its way or queued, not backed off
export function chipsWanted(c: { on: boolean; fresh: boolean; ended: TurnEnded | null | undefined; over: boolean; state: string; text: string;
                                 pending: boolean; resting: boolean; sentAt: number }, now: number): boolean {
  if (!c.on || c.fresh || !c.ended || c.text.trim() !== "" || c.pending || c.resting || c.state === "waiting") return false;
  return c.over || (c.state !== "working" && now - c.sentAt > CHIPS_AFTER_SEND_MS);
}

// Backing off, as Claude Code does with its own suggestions: a message you sent after chips showed
// that turn (shown: those; typing hides them), none of them (typed or clicked), counts;
// CHIPS_IGNORED in a row, and there are none for CHIPS_REST_MS (restUntil: when they're back; 0: none now)
export function chipsAfterSend(ignored: number, shown: ReplyChip[], text: string, now: number): { ignored: number; restUntil: number } {
  if (!shown.length) return { ignored, restUntil: 0 };
  if (shown.some((c) => replyKey(c.send) === replyKey(text))) return { ignored: 0, restUntil: 0 };
  return ignored + 1 >= CHIPS_IGNORED ? { ignored: 0, restUntil: now + CHIPS_REST_MS } : { ignored: ignored + 1, restUntil: 0 };
}

// Completion as you type: the rest of the first of your usual replies (those after a turn that
// ended as this one did first) that starts with what you typed, in grey; "" for none. Not for a
// command, nor a text of several lines
export function completionOf(text: string, usual: UsualReplies | null | undefined, ended?: TurnEnded | null,
                             hidden: ReadonlySet<string> = new Set()): string {
  if (!usual || !text.trim() || text.includes("\n") || /^[/!]/.test(text)) return "";
  const low = text.toLowerCase();
  for (const r of [...((ended && usual.chips?.[ended]) || []), ...(usual.ranked ?? [])])
    if (r.length > text.length && r.toLowerCase().startsWith(low) && !hidden.has(replyKey(r))) return r.slice(text.length);
  return "";
}

// A new chat's line under the box (Plasma's routeHint for one, the same words)
export function newChatHint(fresh: NewChat, starting: boolean): string {
  return starting ? "The chat starts in the background with your message."
    : `Your first message starts the chat in the background, on ${fresh.account} in ${fresh.folder}: you answer what it asks here.`;
}

// A background chat that asks you something you can answer here: your reply
// answers it, as typing in its own prompt does, and never stops the chat
// (Plasma ChatPane replyAnswers): "deny" a permission, your words going to
// Claude with the No; "plan" keeps it planning, with them as what to change;
// "question" (one): they're your answer, in your own words; "decline"
// (several): declined, with them. "": your reply goes as routeHint says
export type ReplyAnswer = "" | "deny" | "plan" | "question" | "decline";
// (another agent's permission, with a No of its own: your words go with that No, as a note; its forms and links are
// answered in their own box)
export function replyAnswers(chat: Pick<PaneChat, "where" | "permission"> | null | undefined): ReplyAnswer {
  const p = chat?.permission;
  if (p?.answer === "acp") return !p.questions?.length && !!p.options?.some((o) => o.kind === "reject_once") ? "deny" : "";
  if (!p || chat.where !== "background" || (p.answer !== "hook" && p.answer !== "keys")) return "";
  const questions = p.questions ?? [];
  return questions.length > 1 ? "decline" : questions.length ? "question" : p.plan ? "plan" : "deny";
}
// Its Send button, and the line under the box
export const REPLY_ANSWERS: Record<Exclude<ReplyAnswer, "">, { send: string; hint: string }> = {
  deny: { send: "Deny with This Note", hint: "It's asking for a permission: your message denies it and goes to Claude with the No, as if you typed it in its prompt." },
  plan: { send: "Keep Planning with This Note", hint: "It's asking about its plan: your message keeps it planning and goes to Claude as what to change." },
  question: { send: "Send as Your Answer", hint: "It's asking you a question: your message is your answer, in your own words." },
  decline: { send: "Decline with This Note", hint: "It's asking you questions: your message declines them and goes to Claude with the No." },
};
// The line under the box while your reply answers what it asks (who: the agent whose chat it is)
export function answerHint(asks: Exclude<ReplyAnswer, "">, who = CLAUDE_CODE.name): string {
  return REPLY_ANSWERS[asks].hint.replace("Claude", who);
}

// A recent chat as a row the tab can show (it has no process: finished)
export function recentAsRow(c: RecentChat): Pick<Session, "sessionId" | "chatId" | "profileDir" | "name" | "cwd" | "state" | "pid" | "kind"> & {
  review?: Review | null;
  changes?: RecentChat["changes"];
} {
  return { sessionId: c.sessionId, chatId: c.sessionId, profileDir: c.profileDir, name: c.name, cwd: c.cwd, state: "done", pid: null,
           kind: "chat", review: c.review ?? null, changes: c.changes ?? null };
}

// A subagent's own chat, in Talpy Chat's side panel (the agent panel: its agents' list, a workflow's, the dashboard's and
// a card's Open Its Chat): its conversation as pane.py --conversation CHAT --agent ID reads it, live while it shows, and
// while it runs a box that asks the main chat to pass your words on. Claude Code takes no message for an agent from
// outside (its terminal's agent view hands one over in memory), so the main chat passes them on with SendMessage
export interface AgentFacts {
  description: string;
  name: string;
  type: string;
  model: string | null;
  status: "running" | "done" | "stopped" | "failed";
  activity: string;
  finished: boolean; // Claude Code says so (its meta file)
  started: number | null;
  updated: number | null;
}
export interface AgentConversation {
  ok: boolean;
  agentId: string;
  items?: PaneItem[];
  more?: boolean; // older steps aren't in it (its whole run, as Markdown, has them)
  agent?: AgentFacts;
  message?: string;
  missing?: boolean;
}
export const AGENT_OPEN_CHAT = "Open Its Chat";
export const AGENT_OPEN_CHAT_TIP = "Its own conversation in the side panel, live while it runs: what it was asked, each of its steps and its report.";
export const AGENT_MARKDOWN = "Open as Markdown";
export const AGENT_MARKDOWN_TIP = "Its whole run as a Markdown page: a copy you can keep, search or share";
export const AGENT_CLOSE = "Close Its Chat";
export const AGENT_TASK = "Its task";
export const AGENT_TASK_TIP = "What the main chat asked it to do";
export const AGENT_FROM_MAIN = "From the main chat";
export const AGENT_REPORT = "Its report";
export const AGENT_REPORT_TIP = "What it handed back to the main chat";
export const AGENT_EARLIER = "Its earlier steps aren't shown here: its whole run has them.";
export const AGENT_PLACEHOLDER = "Ask the main chat to pass this on…";
export const AGENT_RELAY_NOTE = "Claude Code can't write to a subagent from outside: the main chat passes your words on with SendMessage, which " +
  "costs it a turn, and the subagent sees them as the main chat's.";
export const AGENT_RELAY_WAITS = "The main chat asks you something: your words wait till its turn ends, never as the answer to what it asks, " +
  "and may reach the subagent only once it's done.";
export const AGENT_NOT_RUNNING = "It isn't running anymore: a message would start it again as a new run";

// What the main chat is asked (sent as your message to it, by its own way: agentRelay): your words word for word, for the
// agent it names, never to act on itself, nor to start one that finished again
const AGENT_RELAY_START = "Please pass this on to your subagent ";
export function agentRelayText(description: string, agentId: string, words: string): string {
  const name = description.replace(/\s+/g, " ").replace(/"/g, "'").trim() || "agent";
  return `${AGENT_RELAY_START}"${name}" (agent id ${agentId}) with SendMessage, word for word, and don't act on it ` +
    `yourself. If it has finished already, don't start it again: tell me so instead.\n\n${words.trim()}`;
}
// Whether a message waiting for the main chat's turn to end is your words for that agent (agentRelayText's)
export function isAgentRelay(prompt: string, agentId: string): boolean {
  return prompt.startsWith(AGENT_RELAY_START) && prompt.includes(`" (agent id ${agentId}) with SendMessage, word for word`);
}
// The panel's note on your words (what the main chat's send said of them, for a while): one saying they wait for its
// turn's end (waits) holds only while they may still wait there: not once the one message that waits is another (they
// went), and the queued line under the chat's box says what goes
export interface AgentRelayNote {
  text: string;
  ok: boolean;
  waits?: boolean;
}
export function agentRelayNote(note: AgentRelayNote | null, queued: { prompt: string; count?: number } | null | undefined,
                               agentId: string): AgentRelayNote | null {
  return note?.waits && queued && (queued.count ?? 1) < 2 && !isAgentRelay(queued.prompt, agentId) ? null : note;
}

// Whether your words for an agent wait for the main chat's turn to end (pane.py --after-turn, as Compact's do): only
// while it asks you something, so they're never the answer to what it asks. While it works they go at once, as the
// chat's own send does then: Claude takes them in at its next step, the soonest the agent can have them (its turn's end
// comes after a foreground agent's)
export function agentRelayWaits(chat: Pick<PaneChat, "state"> | null | undefined): boolean {
  return chat?.state === "waiting";
}
// The panel's foot, as the agent and the main chat are now: "send" (the box; your words go now), "waits" (the box, while
// the main chat asks something: for when its turn ends), or "ended" (no box: a message would start it again)
export type AgentFoot = "send" | "waits" | "ended";
export function agentFoot(status: AgentFacts["status"] | undefined, chat: Pick<PaneChat, "state"> | null | undefined): AgentFoot {
  if (status !== "running") return "ended";
  return agentRelayWaits(chat) ? "waits" : "send";
}
// The line where the box would be, once it ended
export function agentEndedText(status: AgentFacts["status"] | undefined): string {
  const how = status === "failed" ? "It ended on an error" : status === "stopped" ? "It was stopped" : "It finished";
  return `${how}. A message now would start it again as a new run, so there's no box here.`;
}

// One of the chat's subagents by its id: its own, or one of a workflow's (null: not listed now)
export function agentOf(chat: Pick<PaneChat, "agents" | "workflows"> | null | undefined, id: string): Agent | null {
  return chat?.agents?.tree.find((a) => a.id === id) ?? chat?.workflows?.runs.flatMap((r) => r.agents).find((a) => a.id === id) ?? null;
}

// The panel's head: its name (its description, else its type), what it is ("Explore · Haiku 5.5"), and its state with its
// time ("Running · 4m", "Done after 3m", "Stopped"): its row's while it's listed (live, as the dashboard's), else what
// its own read says, but stopped once its chat runs no more (chatGone: its file says it runs when its chat ended mid-run,
// as the dashboard marks it stopped then)
export function agentHead(facts: AgentFacts | undefined, row: Agent | null, now: number, chatGone = false): { title: string; kind: string; state: string; status: AgentFacts["status"] } {
  const type = row?.type || facts?.type || "";
  const model = row?.model || facts?.model || "";
  const read = (row?.status ?? facts?.status ?? "running") as AgentFacts["status"];
  const status = !row && chatGone && read === "running" ? "stopped" : read;
  const started = row?.started ?? facts?.started ?? null;
  const updated = row?.updated ?? facts?.updated ?? null;
  const title = row?.description || facts?.description || facts?.name || type || "Subagent";
  const state = status === "running" ? `Running${started ? ` · ${duration(now - started)}` : ""}`
    : status === "done" ? (started && updated && updated > started ? `Done after ${duration(updated - started)}` : "Done")
    : status === "failed" ? "Failed" : "Stopped";
  return { title, kind: [type, model].filter(Boolean).join(" · "), state, status };
}

// An agent panel's answer (pane.py --agent's), each field only as what it can be
export function agentAnswerOf(v: unknown): AgentConversation | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, any>;
  if (typeof r.agentId !== "string") return null;
  if (!r.ok) return { ok: false, agentId: r.agentId, message: typeof r.message === "string" ? r.message : "", ...(r.missing === true ? { missing: true } : {}) };
  const a = r.agent && typeof r.agent === "object" ? r.agent : {};
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  const ms = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null);
  const status = ["running", "done", "stopped", "failed"].includes(a.status) ? a.status : "running";
  return { ok: true, agentId: r.agentId, items: Array.isArray(r.items) ? r.items : [], more: r.more === true,
           agent: { description: str(a.description), name: str(a.name), type: str(a.type), model: str(a.model) || null, status,
                    activity: str(a.activity), finished: a.finished === true, started: ms(a.started), updated: ms(a.updated) } };
}

// ---------------------------------------------------------------- another coding agent's chat on the page

// Whose chat a page shows: Claude Code's, or another coding agent's (an "acp:" profile): its name (what the page calls
// the one who replies, "Gemini CLI"), its icon (a data:image/svg+xml;base64 URI, drawn only as an <img>; null: Talpy's
// head) and what it can do (its conversation's, else its kind's): the page hides what it can't do, and Claude Code's own
// parts (bookmarks, suggested replies, Recap, Rename, a Claude Code panel, its terminal) for another agent's
export interface ChatAgent {
  acp: boolean;
  name: string;
  icon: string | null;
  can: Readonly<Capabilities>;
}
const CLAUDE_CHAT: ChatAgent = Object.freeze({ acp: false, name: CLAUDE_CODE.name, icon: null, can: CLAUDE_CODE.capabilities });
export function chatAgentOf(chat: Pick<PaneChat, "profileDir" | "agent" | "agentName" | "agentIcon"> | null | undefined,
                            conv?: Pick<Conversation, "agent" | "agentName" | "agentIcon" | "capabilities"> | null): ChatAgent {
  const id = chat?.agent ?? conv?.agent ?? (chat?.profileDir as AgentId | undefined);
  if (!isAcp(id)) return CLAUDE_CHAT;
  return {
    acp: true,
    name: agentNameOf({ agent: id, agentName: chat?.agentName || conv?.agentName }),
    icon: agentIconSrc(chat?.agentIcon ?? conv?.agentIcon ?? null),
    can: conv?.capabilities ?? ACP_CAPABILITIES,
  };
}
// An agent's icon, only as the core gives it (a base64 SVG data URI, which an <img> draws without running anything in
// it), else none
export function agentIconSrc(icon: unknown): string | null {
  return typeof icon === "string" && icon.length < 200_000 && /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+=*$/.test(icon) ? icon : null;
}

// The tag under another agent's chat's name: whose chat it is (in place of where Claude runs it)
export function agentTag(name: string): { tag: string; title: string } {
  return { tag: name, title: `${name}'s chat: Talpy Den runs ${name} for it and shows its replies, steps and requests here.` };
}

// The line under the box of another agent's chat: where your message goes (at work, or waiting for your answer to what
// it asks: once its turn ends)
export function agentHint(name: string, host: string, state: string | undefined): string {
  const where = host ? ` (${hostWhere(host)})` : "";
  const said = state === "working" ? `${name} is working: your message is sent when its turn ends.`
    : state === "waiting" ? `${name} is waiting for your answer above. A message you send now goes once its turn ends.`
    : `Your message goes to ${name}.`;
  return said + where;
}
// While it asks a permission with a No of its own (no: that choice's name), your reply picks that No, then goes as your
// next message: the line under the box, and its send button's words (a No that's a sentence is said by the line alone)
export function agentAnswerHint(name: string, no: string, host: string): string {
  const where = host ? ` (${hostWhere(host)})` : "";
  return `${name} is asking for a permission: your message picks “${no}”, then goes to ${name} as your next message.${where}`;
}
export function agentAnswerSend(no: string): string {
  return `${no.length > 24 ? "Deny" : no} with This Note`;
}

// Stop on another agent's working line: what it does now stops (its turn cancelled), the chat stays and takes your next
// message
export function agentStopOf(chat: Pick<PaneChat, "state" | "atWork"> | null | undefined, name: string): { can: boolean; title: string; elsewhere: string } {
  return chat?.state === "working" && chat.atWork
    ? { can: true, title: agentStopTitle(name), elsewhere: "" }
    : { can: false, title: "", elsewhere: "" };
}
// (its chat menu's Stop says the same; waiting: it asks something, which is cancelled with its turn)
export function agentStopTitle(name: string, waiting = false): string {
  return waiting ? `Stop ${name}'s turn: what it asks is canceled, and the chat takes your next message.`
    : `Stop what ${name} is doing now: the chat stays and takes your next message.`;
}

// Stop and Send, on the message waiting for its turn to end
export function stopAndSendTitle(name: string, more: boolean): string {
  return `Stops what ${name} is doing and sends ${more ? "the first one" : "this"} now.`;
}

// Of another agent's setting's, choice's or / command's name as its chat shows it (agents/acp/chat.ts cleans them so)
export const OPTION_NAME_CHARS = 60;

// A setting's value its choices don't name, shown as a choice's name is: its hidden characters as escapes, one line of
// OPTION_NAME_CHARS at most (the value itself goes back to the agent as it came); a model server's model without the name
// Talpy Den gives the server in OpenCode (acp/opencode.ts providerOf)
export function optionValueText(value: string): string {
  return shortLine(showControls(value.replace(/^talpy-[0-9a-f]{64}\//, "")), OPTION_NAME_CHARS);
}

// Another agent's chat settings as its pickers: a list for each "select" with choices, model first, then mode, then
// thought_level, then the others in the agent's order; then a switch for each "boolean". Its labels are the agent's own
// names. (Claude's own lists, CHAT_MODELS and CHAT_EFFORTS, are for Claude's chats only)
const PICKER_ORDER = ["model", "mode", "thought_level"];
export function optionPickers(options: readonly ChatConfigOption[] | null | undefined): { selects: ChatConfigOption[]; toggles: ChatConfigOption[] } {
  const all = Array.isArray(options) ? options : [];
  const rank = (o: ChatConfigOption) => {
    const at = PICKER_ORDER.indexOf(o.category ?? "");
    return at < 0 ? PICKER_ORDER.length : at;
  };
  const selects = all.filter((o) => o.type === "select" && !!o.options?.length).map((o, i) => ({ o, i }))
    .sort((a, b) => rank(a.o) - rank(b.o) || a.i - b.i).map((x) => x.o);
  return { selects, toggles: all.filter((o) => o.type === "boolean") };
}

// Another agent's settings picked on its page, by the setting's id: each shown picked till the agent answers that pick
// (seq: the page's number for it, which the answer carries), then the agent's own value. was: the value it said as it
// was picked
export interface OptionPick { value: string | boolean; seq: number; was: string | boolean | undefined; answered: boolean }
export type OptionPicks = Readonly<Record<string, OptionPick>>;
const picksWithout = (picks: OptionPicks, ids: string[]): OptionPicks => Object.fromEntries(Object.entries(picks).filter(([id]) => !ids.includes(id)));
// The agent's answer to a pick (said: its settings' values as it last said them): not taken, its own value at once; taken,
// the pick shown till it says its value (at once where it said a new one already)
export function picksAnswered(picks: OptionPicks, seq: number, ok: boolean, said: ReadonlyMap<string, unknown>): OptionPicks {
  const id = Object.keys(picks).find((k) => picks[k].seq === seq);
  if (id === undefined) return picks;
  return !ok || said.get(id) !== picks[id].was ? picksWithout(picks, [id]) : { ...picks, [id]: { ...picks[id], answered: true } };
}
// What the agent says of its settings now: a pick it says, and one it answered, go (its own value shows)
export function picksSaid(picks: OptionPicks, said: ReadonlyMap<string, unknown>): OptionPicks {
  const gone = Object.keys(picks).filter((id) => picks[id].answered || said.get(id) === picks[id].value);
  return gone.length ? picksWithout(picks, gone) : picks;
}

// Another agent's ask (answer "acp"): a button for each of its choices, in its order, by its names; a No (reject kinds)
// looks as Deny does and takes a note. A link to open (its args' first line LINK_ARG and its host: linkLine), which has
// no No of its own, gets a Deny (it's cancelled); a permission with none gets none, as the agent asks it
export interface AskChoice {
  id: string; // its option's id ("": the Deny a link gets: decision "deny")
  label: string;
  kind: NonNullable<PermissionAsk["options"]>[number]["kind"];
  no: boolean;
  whole?: string; // (its name, where label is only its start)
}
export function askChoices(ask: Pick<PermissionAsk, "answer" | "options" | "questions" | "args"> | null | undefined): AskChoice[] {
  if (!ask || ask.answer !== "acp" || ask.questions?.length) return [];
  const choices = (ask.options ?? []).map((o): AskChoice => ({ id: o.id, label: o.label, kind: o.kind, no: o.kind.startsWith("reject"), ...(o.whole ? { whole: o.whole } : {}) }));
  const link = !!ask.args?.[0]?.startsWith(LINK_ARG);
  return link && choices.length && !choices.some((c) => c.no) ? [...choices, { id: "", label: "Deny", kind: "reject_once", no: true }] : choices;
}
export const LINK_ARG = "Opens ";   // (a link ask's first line: agents/acp/status.ts permissionOf)
// A link's line: the host it opens, on its own (the whole address can lead with a familiar name; a name in another
// script as the URL parser writes it, xn--…), as an ask and its notification show it
export function linkLine(url: string): string {
  try {
    return LINK_ARG + new URL(url).host;
  } catch {
    return LINK_ARG.trim();
  }
}
// A link ask's whole address as its chat's page shows it, under its LINK_ARG line (agents/acp/read.ts): what reorders
// or hides text written as escapes (showControls), cut at LINK_CHARS with "…". Its notification has the host only
export const LINK_CHARS = 2000;
export function linkShown(url: string): string {
  const shown = showControls(url);
  return shown.length > LINK_CHARS ? shown.slice(0, LINK_CHARS - 1) + "…" : shown;
}
// A link shown (linkShown) as what's before its host, its host (with its port) and the rest, so the page sets the host
// off; one with no scheme: all rest
export function linkParts(link: string): { before: string; host: string; rest: string } {
  const at = link.indexOf("://");
  if (at < 0) return { before: "", host: "", rest: link };
  let end = at + 3;
  while (end < link.length && !"/?#".includes(link[end])) end++;
  return { before: link.slice(0, at + 3), host: link.slice(at + 3, end), rest: link.slice(end) };
}
// An agent's choice's tooltip: its own words, all of them; a reject one's takes a note; an always-allow one's says what it
// grants, as its label (the agent's: "Yes", "OK, proceed") may not ("Yes: from now on, without asking")
export function askChoiceTip(c: Pick<AskChoice, "label" | "kind" | "no" | "whole">): string {
  const words = c.whole ?? c.label;
  return c.no ? `${words}, with a note` : c.kind === "allow_always" ? `${words}: from now on, without asking` : words;
}
// A No's button, which asks for your note first: its words with "…" after them, once (a long one's are cut with it)
export function noteLabel(label: string): string {
  return `${label.replace(/…$/, "")}…`;
}
// A required field of your own words in an agent's form that may go empty, as its form takes it (forms.ts): one whose
// schema asks for no characters (minLength). Claude's questions have none
export function emptyAnswerOk(q: Pick<Question, "other" | "options" | "required" | "minLength">): boolean {
  return q.other === true && q.options.length === 0 && q.required === true && !q.minLength;
}
// The choice a key picks: Enter and Alt+Y the first allow_once, Alt+A the first allow_always, Esc and Alt+N the first
// reject_once; none when it has no such choice
export function askChoiceFor(choices: readonly AskChoice[], key: "enter" | "allow" | "always" | "escape" | "deny"): AskChoice | null {
  const kind = key === "always" ? "allow_always" : key === "escape" || key === "deny" ? "reject_once" : "allow_once";
  return choices.find((c) => c.kind === kind) ?? null;
}
// How long a prompt shows before its buttons and plain Enter answer it (AskBox): a click or a key meant for the one
// before, or for something else just as it came, doesn't
export const ASK_SETTLE_MS = 600;
// Plain Enter as the chat page takes it for another agent's prompt: no modifier, not composing, and not a key held down
// (its repeats never answer)
export function askEnter(e: { key: string; repeat: boolean; isComposing: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }): boolean {
  return e.key === "Enter" && !e.repeat && !e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
}
// Whether a key pressed at `at` comes too soon for the prompt shown since shownAt: Enter, before the prompt showed
// ASK_SETTLE_MS (a fresh one's too; Alt+Y, Alt+A, Alt+N and Esc are keys of their own, as they were)
export function keyTooSoon(key: string, at: number, shownAt: number): boolean {
  return key === "enter" && at - shownAt < ASK_SETTLE_MS;
}

// Your words back in the box before what's in it (a message that didn't go, a note)
export function boxWith(back: string, box: string): string {
  return back + (box.trim() ? "\n" + box : "");
}
// The box once a message it kept till it went has gone (sent: the box's words as they went): they leave it; words typed
// after them meanwhile stay, and a box changed meanwhile, or one with no message known, stays as it is
export function boxAfterSend(box: string, sent: string): string {
  if (!sent || !box.startsWith(sent)) return box;
  return box.slice(sent.length).replace(/^\s+/, "");
}
// The prompt an ask box is for (AskBox askKey): a Deny note begun for one prompt goes when the chat asks the next. Its
// hook's request, else its tool use, else the exact call; its line, which two calls can share ("Edit: config.py"), only
// where an older backend gives none of these
export function askKeyOf(ask: Pick<PermissionAsk, "request" | "toolUse" | "key" | "line">): string {
  return ask.request || ask.toolUse || ask.key || ask.line;
}

// The box once what it asked is answered (said: your reply that answered it, typed in the box or a chip's; note: the
// ask's own note box's): answered, your reply leaves the box; answered but its note didn't go (warn), the box keeps it,
// or has it back (a chip's, or the note box's); not answered, the box as it is
export function boxAfterAnswer(box: string, said: string, note: string, r: { ok: boolean; warn?: boolean }): string {
  const words = said.trim();
  const has = !!words && box.trimStart().startsWith(words);
  if (!r.ok) return box;
  if (!r.warn) return has ? box.trimStart().slice(words.length).replace(/^\s+/, "") : box;
  const back = words || note.trim();
  return !back || has ? box : boxWith(back, box);
}

