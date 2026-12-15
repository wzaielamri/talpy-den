// One coding agent's chat as the core keeps it, in memory: its state built from the agent's session/update
// notifications (version-neutral: an update is an upsert by id, as ACP v2 has them), your messages, and how each turn
// ended. items.ts makes Talpy Chat's items of it.
// - Bounded: the newest MAX_ENTRIES entries (once older ones are dropped, a note first says so; a dropped step leaves
//   `tools` too), each text cut at MAX_TEXT with "… (cut)", a step's diffs and locations to MAX_LIST each, its raw
//   input kept as it came only while its JSON fits in MAX_TEXT. An update costs little: a chunk goes on the last
//   entry or starts one, a step is found by its id, nothing walks the entries.
// - The agent's words, titles and paths are kept as plain text, as it sent them: nothing here reads them as HTML.
// - A chunk goes on the last entry while it's the same message: the same messageId, or none on either (thinking
//   after a reply's text starts the next reply, so the chat reads in order). Another messageId, or anything else
//   between, starts a new one. Your own message (turnStarted) is never added to by the agent's chunks.
// - A step's update changes only what it carries. Its content, as the SDK has it, replaces the step's: its texts
//   are the step's whole output so far; its diffs replace the step's when it has any (a text after an edit keeps
//   the edit's change, for the chat and the Review tab).
// - Unknown kinds of update, and those 2.0.0 doesn't show (plan_update, plan_removed, subagent_update,
//   session_message, session_message_chunk, compaction_summary_chunk), leave the state as it was.

import type * as acp from "@agentclientprotocol/sdk";
import type { ChatConfigOption } from "../../shared/pane";

export type { ChatConfigOption };

// starting: till its session/new or session/load answers (the host makes it idle, or working with a prompt);
// waiting: an ask of the agent's is open (the host's); stopped: its process ended mid-chat (stoppedWhy says how);
// closed: it left the list
export type TurnState = "starting" | "idle" | "working" | "waiting" | "stopped" | "closed";

export interface AcpToolCall {
  id: string;
  title: string;
  kind: string; // ACP's ToolKind ("read", "edit", "execute", …), "other" when it sent none
  status: "pending" | "in_progress" | "completed" | "failed";
  input?: unknown; // its rawInput
  output: string; // the text of its content
  diffs: { path: string; oldText: string | null; newText: string }[]; // oldText null: a new file
  locations: { path: string; line?: number }[];
}

// messageId: the agent's id of the message the chunks came with, null when it sent none; your own message from
// turnStarted has none at all
export type AcpEntry =
  | { kind: "you"; id: string; text: string; at: number; messageId?: string | null }
  | { kind: "reply"; id: string; text: string; thinking: string; at: number; messageId?: string | null }
  | { kind: "tool"; id: string; at: number } // its step's id; the step itself is in tools
  | { kind: "note"; id: string; text: string; error?: boolean; at: number };

export interface AcpChatState {
  sessionId: string;
  cwd: string;
  title: string | null;
  state: TurnState;
  stoppedWhy: string | null;
  entries: AcpEntry[];
  tools: Map<string, AcpToolCall>;
  plan: { content: string; status: string }[];
  commands: { name: string; description: string; hint?: string }[];
  mode: string | null;
  modes: { id: string; name: string }[];
  config: ChatConfigOption[];
  usage: { used: number; size: number; cost?: { amount: number; currency: string } } | null;
  startedAt: number;
  lastAt: number;
}

export const MAX_ENTRIES = 2000, MAX_TEXT = 64 * 1024;
export const CUT = "… (cut)";
export const EARLIER = "Earlier messages aren't kept here.";
const MAX_LIST = 100; // of a step's diffs, and of its locations
const INPUT_FIELD = 4096; // of a field of a raw input whose JSON doesn't fit in MAX_TEXT
const EARLIER_ID = "acp-earlier";
const TURN_FAILED = "The agent's turn ended with an error.";

// The notes a turn's end adds (end_turn: none; "error": the error's message)
const STOP_NOTES: Partial<Record<acp.StopReason, { text: string; error: boolean }>> = {
  refusal: { text: "The agent refused this request.", error: true },
  max_tokens: { text: "The reply hit the agent's output limit.", error: true },
  max_turn_requests: { text: "The agent stopped after too many steps in one turn.", error: true },
  cancelled: { text: "Stopped.", error: false },
};

// Entry ids: distinct in the core's process (a step's is its toolCallId)
let lastId = 0;
function nextId(): string {
  return `acp-${++lastId}`;
}

export function newChatState(sessionId: string, cwd: string, now: number): AcpChatState {
  return {
    sessionId,
    cwd,
    title: null,
    state: "starting",
    stoppedWhy: null,
    entries: [],
    tools: new Map(),
    plan: [],
    commands: [],
    mode: null,
    modes: [],
    config: [],
    usage: null,
    startedAt: now,
    lastAt: now,
  };
}

/** One session/update into the chat's state, in place */
export function applyUpdate(s: AcpChatState, u: acp.SessionUpdate, now: number): void {
  switch (u.sessionUpdate) {
    case "user_message_chunk":
      said(s, "you", u, now);
      break;
    case "agent_message_chunk":
      said(s, "reply", u, now);
      break;
    case "agent_thought_chunk":
      said(s, "thinking", u, now);
      break;
    case "tool_call":
    case "tool_call_update":
      step(s, u, now);
      break;
    case "plan":
      s.plan = u.entries.map((e) => ({ content: e.content, status: e.status }));
      break;
    case "available_commands_update":
      s.commands = u.availableCommands.map((c) =>
        c.input?.hint ? { name: c.name, description: c.description, hint: c.input.hint } : { name: c.name, description: c.description });
      break;
    case "current_mode_update":
      s.mode = u.currentModeId;
      break;
    case "config_option_update":
      s.config = configOptionsOf(u.configOptions);
      break;
    case "session_info_update":
      if (u.title !== undefined) s.title = u.title ? cut(u.title) : null; // (null: cleared)
      break;
    case "usage_update":
      s.usage = u.cost
        ? { used: u.used, size: u.size, cost: { amount: u.cost.amount, currency: u.cost.currency } }
        : { used: u.used, size: u.size };
      break;
    case "notice":
      addNote(s, noticeText(u.title, u.description), u.severity === "error", now);
      break;
    case "compaction_update":
      if (u.status === "completed") addNote(s, "Context compacted", false, now);
      break;
    default:
      return; // (unknown, or not shown in 2.0.0)
  }
  s.lastAt = now;
}

/** You sent a prompt: your message, and the agent at work */
export function turnStarted(s: AcpChatState, text: string, now: number): void {
  push(s, { kind: "you", id: nextId(), text: cut(text), at: now });
  s.state = "working";
  s.stoppedWhy = null;
  s.lastAt = now;
}

/** The prompt's answer: its stop reason as a note ("error": the request failed, message says why; end_turn: none),
 * and the chat idle again (a chat stopped or closed meanwhile stays so) */
export function turnEnded(s: AcpChatState, stop: acp.StopReason | "error", message: string | null, now: number): void {
  const note = stop === "error" ? { text: message || TURN_FAILED, error: true } : STOP_NOTES[stop];
  if (note) addNote(s, note.text, note.error, now);
  if (s.state !== "stopped" && s.state !== "closed") s.state = "idle";
  s.lastAt = now;
}

/** A line of the chat's own (Talpy Den's, or the agent's notice) */
export function addNote(s: AcpChatState, text: string, error: boolean, now: number): void {
  const id = nextId();
  push(s, error ? { kind: "note", id, text: cut(text), error: true, at: now } : { kind: "note", id, text: cut(text), at: now });
  s.lastAt = now;
}

/** An agent's session config options (session/new's, session/load's, config_option_update's) as the chat keeps them:
 * a select's groups flattened to their choices */
export function configOptionsOf(list: readonly acp.SessionConfigOption[] | null | undefined): ChatConfigOption[] {
  const out: ChatConfigOption[] = [];
  for (const o of list ?? []) {
    const base = o.category ? { id: o.id, name: o.name, category: o.category } : { id: o.id, name: o.name };
    if (o.type === "boolean") out.push({ ...base, type: "boolean", value: o.currentValue });
    else if (o.type === "select") {
      const all = o.options as readonly (acp.SessionConfigSelectOption | acp.SessionConfigSelectGroup)[];
      const choices = all.flatMap((c) => ("group" in c ? c.options : [c]));
      const options = choices.map((c) => (c.description ? { value: c.value, name: c.name, description: c.description } : { value: c.value, name: c.name }));
      out.push({ ...base, type: "select", value: o.currentValue, options });
    }
  }
  return out;
}

/** text cut to max characters, the last of them "… (cut)" (never half a character) */
export function cut(text: string, max = MAX_TEXT): string {
  if (text.length <= max) return text;
  let end = max - CUT.length;
  const c = text.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return text.slice(0, end) + CUT;
}

// a + b, cut at MAX_TEXT; a text cut already takes nothing more
function append(a: string, b: string): string {
  if (a.length + b.length <= MAX_TEXT) return a + b;
  return a.length >= MAX_TEXT - 1 && a.endsWith(CUT) ? a : cut(a + b);
}

// An entry at the end, the oldest dropped past MAX_ENTRIES (and their steps with them), the note first
function push(s: AcpChatState, e: AcpEntry): void {
  const list = s.entries;
  list.push(e);
  if (list.length <= MAX_ENTRIES) return;
  const noted = list[0].kind === "note" && list[0].id === EARLIER_ID;
  const gone = list.splice(noted ? 1 : 0, list.length - MAX_ENTRIES + (noted ? 0 : 1));
  for (const g of gone) if (g.kind === "tool") s.tools.delete(g.id);
  if (!noted) list.unshift({ kind: "note", id: EARLIER_ID, text: EARLIER, at: gone[0].at });
}

// A chunk's words: its text; a link or a resource by its address; a picture or a sound adds none
function chunkText(c: acp.ContentBlock): string {
  switch (c.type) {
    case "text":
      return c.text;
    case "resource_link":
      return c.uri;
    case "resource":
      return c.resource.uri;
    default:
      return "";
  }
}

function said(s: AcpChatState, as: "you" | "reply" | "thinking", u: acp.ContentChunk, now: number): void {
  const text = chunkText(u.content);
  if (!text) return;
  const messageId = u.messageId ?? null;
  const last = s.entries[s.entries.length - 1];
  if (as === "you") {
    if (last?.kind === "you" && last.messageId === messageId) last.text = append(last.text, text);
    else push(s, { kind: "you", id: nextId(), text: cut(text), at: now, messageId });
    return;
  }
  let r = last?.kind === "reply" && last.messageId === messageId && (as === "reply" || messageId !== null || !last.text) ? last : null;
  if (!r) {
    r = { kind: "reply", id: nextId(), text: "", thinking: "", at: now, messageId };
    push(s, r);
  }
  if (as === "reply") r.text = append(r.text, text);
  else r.thinking = append(r.thinking, text);
}

function step(s: AcpChatState, u: acp.ToolCall | acp.ToolCallUpdate, now: number): void {
  let t = s.tools.get(u.toolCallId);
  if (!t) {
    t = { id: u.toolCallId, title: "", kind: "other", status: "pending", output: "", diffs: [], locations: [] };
    s.tools.set(t.id, t);
    push(s, { kind: "tool", id: t.id, at: now });
  }
  if (u.title != null) t.title = cut(u.title);
  if (u.kind != null) t.kind = u.kind;
  if (u.status != null) t.status = u.status;
  if (u.rawInput !== undefined) t.input = keptInput(u.rawInput);
  if (u.locations != null)
    t.locations = u.locations.slice(0, MAX_LIST).map((l) => (l.line != null ? { path: l.path, line: l.line } : { path: l.path }));
  if (u.content != null) {
    const texts: string[] = [];
    const diffs: AcpToolCall["diffs"] = [];
    for (const c of u.content) {
      if (c.type === "content" && c.content.type === "text") texts.push(c.content.text);
      else if (c.type === "diff" && diffs.length < MAX_LIST)
        diffs.push({ path: c.path, oldText: c.oldText == null ? null : cut(c.oldText), newText: cut(c.newText) });
    }
    t.output = cut(texts.join("\n"));
    if (diffs.length) t.diffs = diffs;
  }
}

// A raw input as kept: as it came while its JSON fits in MAX_TEXT; else (a write's whole file, say) its fields, each
// cut to INPUT_FIELD (one that isn't a string or a number as its JSON), as many as fit in MAX_TEXT
function keptInput(raw: unknown): unknown {
  const json = JSON.stringify(raw);
  if (json === undefined || json.length <= MAX_TEXT) return raw;
  if (typeof raw === "string") return cut(raw);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return cut(json);
  const kept: Record<string, unknown> = {};
  let left = MAX_TEXT;
  for (const [k, v] of Object.entries(raw)) {
    const x = typeof v === "string" ? cut(v, INPUT_FIELD) : v !== null && typeof v === "object" ? cut(JSON.stringify(v), INPUT_FIELD) : v;
    left -= k.length + (typeof x === "string" ? x.length : 16);
    if (left < 0) break;
    kept[k] = x;
  }
  return kept;
}

// "Rate limited: Retrying in 5 s.", "Quota used up."
function noticeText(title: string, description: string | null | undefined): string {
  if (!description) return title;
  return /[.:!?]$/.test(title) ? `${title} ${description}` : `${title}: ${description}`;
}
