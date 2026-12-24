// One coding agent's chat as the core keeps it, in memory: its state built from the agent's session/update
// notifications (version-neutral: an update is an upsert by id, as ACP v2 has them), your messages, and how each turn
// ended. items.ts makes Talpy Chat's items of it.
// - Bounded: the newest MAX_ENTRIES entries, CHAT_CHARS of them together (once older ones are dropped, a note first
//   says so; a dropped step leaves `tools`, and its later updates are ignored), each text cut at MAX_TEXT with
//   "… (cut)" (a name, a path or a line at LINE_CHARS, a kind at KIND_CHARS), each list to MAX_LIST, a step's raw
//   input kept as it came only while its JSON fits in MAX_TEXT, all of a step's changes in STEP_DIFF_CHARS, the config
//   options in OPTIONS_CHARS and the commands in COMMANDS_CHARS. An id of the agent's longer than ID_CHARS is left
//   out, with what it names. An update costs little: a chunk goes on the last entry or starts one, a step is found by
//   its id, nothing walks the entries (what they hold together is counted as they change).
// - The agent's words, titles and paths are kept as plain text, as it sent them: nothing here reads them as HTML.
// - A chunk goes on the last entry while it's the same message: the same messageId, or none on either (thinking
//   after a reply's text starts the next reply, so the chat reads in order). Another messageId, or anything else
//   between (a step, a note, a form you answered, a plan or an ask of the agent's: apart), starts a new one, so the
//   words after it never run on from the words before. Your own message (turnStarted) is never added to by the agent's chunks; while it
//   works on it, chunks that only repeat it (an agent echoing the prompt) are dropped. The link of a file it names
//   (@src/app.ts) adds nothing to it, echoed or replayed.
// - A step's update changes only what it carries. Its content, as the SDK has it, replaces the step's: its texts
//   are the step's whole output so far; its diffs replace the step's when it has any (a text after an edit keeps
//   the edit's change, for the chat and the Review tab). Some agents send what a command prints beside the content, in
//   _meta as terminals have it (printed), or only as the step ends, in rawOutput (rawText): read where it's there,
//   never needed.
// - A change is kept whole while both its sides fit in MAX_TEXT. A longer one keeps only the lines that differ, with
//   CONTEXT lines around them, and the count of lines left out before them (`from`); still too long, it's cut at
//   whole lines (`cut`). So a change past the first MAX_TEXT of a file still shows, at its line, and a cut never
//   reads as a change. A change that changes nothing isn't kept; past MAX_LIST, only their count (`moreDiffs`).
// - A picture an agent sends as its bytes (its reply's, a step's) is kept beside the words (pictures), drawn as a line
//   under them: PNG, JPEG, GIF, WebP or SVG by its bytes, whatever type the agent says, of PICTURE_MAX (an SVG SVG_MAX),
//   PICTURES_EACH of a reply or a step, and PICTURES_MAX of a chat (past it the oldest let go of their bytes); any other
//   is said in words. A file on the chat's machine a reply hands over (a resource_link with a file: address, fileOf) is
//   named in it by its path, and kept in its files: agents/acp/made.ts finds what's shown of them.
// - What's kept of a longer text (a cut, a change's part) is a copy of its own (owned): it never keeps the whole
//   text alive.
// - Unknown kinds of update, and those 2.0.0 doesn't show (plan_update, plan_removed, subagent_update,
//   session_message, session_message_chunk, compaction_summary_chunk), leave the state as it was.

import type * as acp from "@agentclientprotocol/sdk";
import { shortLine, showControls, UNSEEN_CHARS } from "../../shared/model";
import { answerText, type ChatConfigOption, OPTION_NAME_CHARS } from "../../shared/pane";
import type { Answers, Question } from "../../shared/types";
import { isNamed, withoutLinks } from "./linksBack";

export type { ChatConfigOption };

// starting: till its session/new or session/load answers (the host makes it idle, or working with a prompt);
// waiting: an ask of the agent's is open (the host's); stopped: its process ended mid-chat (stoppedWhy says how);
// closed: it left the list
export type TurnState = "starting" | "idle" | "working" | "waiting" | "stopped" | "closed";

// A file a step changes. oldText null: a new file. from: the sides are a part of the texts the agent sent, the lines
// that differ and CONTEXT lines around them, from this line on (0-based: the count of lines left out before; none:
// the whole texts). cut: more of the change isn't kept (cut at whole lines, or past the step's STEP_DIFF_CHARS: no
// text at all)
export interface AcpDiff {
  path: string;
  oldText: string | null;
  newText: string;
  from?: number;
  cut?: boolean;
}

export interface AcpToolCall {
  id: string;
  title: string;
  kind: string; // ACP's ToolKind ("read", "edit", "execute", …), "other" when it sent none
  status: "pending" | "in_progress" | "completed" | "failed";
  input?: unknown; // its rawInput
  output: string; // the text of its content, or what it printed (printed)
  printed?: true; // its output came piece by piece in _meta: content with no text leaves it
  exit?: number; // the code its command ended with, whichever update said it
  exitSaid?: true; // ... that's the first line of its output (printed)
  diffs: AcpDiff[];
  moreDiffs?: number; // how many more changes its content had, past MAX_LIST: not kept
  locations: { path: string; line?: number }[];
  pictures?: string[]; // the pictures its content has (AcpChatState.pictures)
  files?: string[]; // the files its content hands over, whole paths (fileOf)
  chars: number; // of all of it (stepChars), in its chat's
}

// A picture an agent sent as its bytes: its type by them, base64 (null: let go, for PICTURES_MAX), its size in bytes
export interface AcpPicture {
  name: string; // "picture-2.png", as its line and Save As… name it
  mime: string;
  data: string | null;
  size: number;
}

// messageId: the agent's id of the message the chunks came with, null when it sent none; your own message from
// turnStarted has none at all, and echo: what the agent repeated of it so far (dropped)
export type AcpEntry =
  | { kind: "you"; id: string; text: string; at: number; messageId?: string | null; echo?: string }
  | { kind: "reply"; id: string; text: string; thinking: string; at: number; messageId?: string | null; pictures?: string[]; files?: string[] }
  | { kind: "tool"; id: string; at: number } // its step's id; the step itself is in tools
  | { kind: "note"; id: string; text: string; error?: boolean; at: number }
  // a form you answered or declined: its own words (said: its message, "" for none), its questions with what you
  // picked, and your answer as a message says it
  | { kind: "form"; id: string; state: "answered" | "declined"; said: string; questions: AnsweredQuestion[]; answer: string; at: number };

// A form's question as the chat keeps it once answered: picked, the choices you picked, or the words you typed
export type AnsweredQuestion = Pick<Question, "question" | "header" | "multiSelect" | "options" | "description"> & { picked: string[] };

export interface AcpChatState {
  sessionId: string;
  cwd: string;
  title: string | null; // the agent's
  yourName: string | null; // the name you gave it (Rename…), said before the agent's (status.ts nameOf)
  state: TurnState;
  stoppedWhy: string | null;
  ended: acp.StopReason | "error" | null; // how its last turn ended (turnEnded; null: one at work, none yet, or an ask of no turn since)
  entries: AcpEntry[];
  tools: Map<string, AcpToolCall>;
  droppedTools: Set<string>; // the steps whose entries were dropped (makeRoom): their updates are ignored
  pictures: Map<string, AcpPicture>; // the pictures its replies and steps have, by id, the oldest first
  picturesSent: number; // (how many it had so far: their names)
  historyTill: number; // its entries till then (ms) are its history, replayed as it opened: when they were isn't known (0: none)
  chars: number; // of its entries (but the note on earlier ones) and their steps together: CHAT_CHARS at most
  edits: number; // counts each time what its finished steps changed may be another: a step with a change that ended, or was dropped (status.ts changesOf)
  finished: number; // counts each word of a step that has gone through, its end's too: what it left may be another (made.ts)
  plan: { content: string; status: string }[];
  commands: { name: string; description: string; hint?: string }[];
  mode: string | null;
  modes: { id: string; name: string; description?: string }[]; // (its description: what the agent says it does)
  config: ChatConfigOption[];
  models: ChatConfigOption | null; // the list of models it has beside them, as one more (sessionModels)
  usage: { used: number; size: number; cost?: { amount: number; currency: string } } | null;
  startedAt: number;
  lastAt: number; // when it was last used: what its open replays or notes (starting) isn't a use
  restAt: number; // since when it's at rest while it is: its last turn's end, your message, an ask's answer; not what the agent says between turns
  apart: boolean; // a plan or an ask came since the last entry: the agent's next words start an entry of their own
}

export const MAX_ENTRIES = 2000, MAX_TEXT = 64 * 1024;
// Of a chat's entries and steps together: each is bounded, but 2000 of the largest would fill the core's memory, and
// every agent's chats there would end with it
export const CHAT_CHARS = 1024 * MAX_TEXT;
export const CUT = "… (cut)";
export const EARLIER = "Earlier messages aren't kept here.";
export const CONTEXT = 3; // lines around a change
export const MAX_LIST = 200; // of a step's diffs and locations, the plan, the commands, the config options and choices
export const MODELS_MAX = 1000; // of a model setting's choices (a model server may list hundreds)
export const LINE_CHARS = 4096; // of a path, a name, a command's description or hint, a plan's task
export const KIND_CHARS = 64; // of a step's kind
export const STEP_DIFF_CHARS = 4 * MAX_TEXT; // of all of a step's changes' sides together
// An id of the agent's (a session's, a mode's, a step's, a setting's or one of its choices', an ask's choice): one longer
// is left out, with what it names (an id goes back to the agent as it came: a cut one would name nothing)
export const ID_CHARS = 1024;
export const OPTIONS_CHARS = 4 * MAX_TEXT; // of the config options' ids, values, names and descriptions together
// Of a setting's, a choice's or a / command's name, and of a description or a hint, drawn on the chat's bar and in the /
// list as a row's words are (shownLine)
export const NAME_CHARS = OPTION_NAME_CHARS;
export const ABOUT_CHARS = 200;
export const COMMANDS_CHARS = MAX_TEXT; // of the commands' names, descriptions and hints together
// Of a picture's bytes (made.py's for a file: PICTURE_SHOW_MAX, SVG_SHOW_MAX), a reply's or a step's pictures and files
// (made.py NAMED_MAX), and a chat's pictures together, bytes and count
export const PICTURE_MAX = 8 << 20, SVG_MAX = 2 << 20, PICTURES_EACH = 12, PICTURES_MAX = 32 << 20, PICTURES_COUNT = 200;
const INPUT_FIELD = 4096; // of a field of a raw input whose JSON doesn't fit in MAX_TEXT
export const EARLIER_ID = "acp-earlier";
const TURN_FAILED = "The agent's turn ended with an error.";

// The notes a turn's end adds (end_turn: none; "error": the error's message)
const STOP_NOTES: Partial<Record<acp.StopReason, { text: string; error: boolean }>> = {
  refusal: { text: "The agent refused this request.", error: true },
  max_tokens: { text: "The reply hit the agent's output limit.", error: true },
  max_turn_requests: { text: "The agent stopped after too many steps in one turn.", error: true },
  cancelled: { text: "Stopped.", error: false },
};

// Entry ids: distinct in the core's process (a step's is its toolCallId; items.ts keys a step's item apart)
let lastId = 0;
function nextId(): string {
  return `acp-${++lastId}`;
}

export function newChatState(sessionId: string, cwd: string, now: number): AcpChatState {
  return {
    sessionId,
    cwd,
    title: null,
    yourName: null,
    state: "starting",
    stoppedWhy: null,
    ended: null,
    entries: [],
    tools: new Map(),
    droppedTools: new Set(),
    pictures: new Map(),
    picturesSent: 0,
    historyTill: 0,
    chars: 0,
    edits: 0,
    finished: 0,
    plan: [],
    commands: [],
    mode: null,
    modes: [],
    config: [],
    models: null,
    usage: null,
    startedAt: now,
    lastAt: now,
    restAt: now,
    apart: false,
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
      s.plan = u.entries.slice(0, MAX_LIST).map((e) => ({ content: cut(e.content, LINE_CHARS), status: e.status }));
      s.apart = true;
      break;
    case "available_commands_update":
      s.commands = commandsOf(u.availableCommands);
      break;
    case "current_mode_update":
      s.mode = isId(u.currentModeId) ? u.currentModeId : null; // (one refused: not the old one, which it left)
      break;
    case "config_option_update":
      s.config = configOptionsOf(u.configOptions);
      break;
    case "session_info_update":
      if (u.title !== undefined) s.title = u.title ? cut(u.title) : null; // (null: cleared)
      break;
    case "usage_update": {
      const before = s.usage?.cost;
      // (its cost is the whole chat's: one that isn't said again stands)
      s.usage = { used: u.used, size: u.size };
      if (u.cost) s.usage.cost = { amount: u.cost.amount, currency: shownLine(u.cost.currency, KIND_CHARS) };
      else if (before) s.usage.cost = before;
      break;
    }
    case "notice":
      addNote(s, noticeText(u.title, u.description), u.severity === "error", now);
      break;
    case "compaction_update":
      if (u.status === "completed") addNote(s, "Context compacted", false, now);
      break;
    default:
      return; // (unknown, or not shown in 2.0.0)
  }
  if (s.state !== "starting") s.lastAt = now;
}

const MODE_WORDS = /^\[MODE_UPDATE\] (\S+)$/;
/** Gemini CLI's update as the change of mode it is, where its text is only "[MODE_UPDATE] <mode>", of a mode the chat
 * has: how it says each change of its mode (a plan you allowed, a mode you picked). Anything else as it came */
export function modeSaid(s: AcpChatState, u: acp.SessionUpdate): acp.SessionUpdate {
  if (u.sessionUpdate !== "agent_message_chunk" || u.content?.type !== "text") return u;
  const mode = MODE_WORDS.exec(u.content.text)?.[1];
  return mode !== undefined && s.modes.some((m) => m.id === mode) ? { sessionUpdate: "current_mode_update", currentModeId: mode } : u;
}

/** You sent a prompt: your message, and the agent at work */
export function turnStarted(s: AcpChatState, text: string, now: number): void {
  push(s, { kind: "you", id: nextId(), text: cut(text), at: now });
  s.state = "working";
  s.stoppedWhy = null;
  s.ended = null;
  s.lastAt = s.restAt = now;
}

/** The prompt's answer: its stop reason as a note ("error": the request failed, message says why; end_turn: none), kept
 * (ended), and the chat idle again (a chat stopped or closed meanwhile stays so) */
export function turnEnded(s: AcpChatState, stop: acp.StopReason | "error", message: string | null, now: number): void {
  // (its own notes only: a name of Object.prototype's is none)
  const note = stop === "error" ? { text: message || TURN_FAILED, error: true } : Object.hasOwn(STOP_NOTES, stop) ? STOP_NOTES[stop] : undefined;
  if (note) addNote(s, note.text, note.error, now);
  s.ended = stop;
  if (s.state !== "stopped" && s.state !== "closed") s.state = "idle";
  s.lastAt = s.restAt = now;
}

/** A form you answered (answers: as its questions are keyed, checked already) or declined, kept in the chat where it
 * was asked: its own words (said, the message it came with, one line), its questions, what you picked of each, and your
 * answer's words (none for a declined one) */
export function formAnswered(s: AcpChatState, questions: readonly Question[], answers: Answers | null, now: number, said = ""): void {
  const kept = questions.map((q): AnsweredQuestion => {
    const picked = (answers && Object.hasOwn(answers, q.question) ? answers[q.question] : []).map((a) => cut(a, LINE_CHARS));
    const { question, header, multiSelect, options, description } = q;
    return { question, header, multiSelect, options, ...(description ? { description } : {}), picked };
  });
  const answer = answers ? cut(answerText({ questions: kept }, "answer", "", answers)) : "";
  push(s, { kind: "form", id: nextId(), state: answers ? "answered" : "declined", said: shortLine(said, LINE_CHARS), questions: kept, answer, at: now });
  s.lastAt = now;
}

/** An ask of the agent's came (it shows apart from the chat's entries): its next words start an entry of their own */
export function askCame(s: AcpChatState): void {
  s.apart = true;
}

/** A line of the chat's own (Talpy Den's, or the agent's notice) */
export function addNote(s: AcpChatState, text: string, error: boolean, now: number): void {
  const id = nextId();
  push(s, error ? { kind: "note", id, text: cut(text), error: true, at: now } : { kind: "note", id, text: cut(text), at: now });
  if (s.state !== "starting") s.lastAt = now;
}

/** An agent's session config options (config_option_update's, and those of the answers to session/new, load, resume
 * and set_config_option, which the SDK doesn't check) as the chat keeps them, read defensively. An option is kept
 * only when its id is one (a string, ID_CHARS at most) and its value fits its type: a boolean's a boolean; a select's
 * value, and each of its choices' values, strings (one of them another type: not kept), a choice whose value is longer
 * than an id left out. A select's groups are flattened to their choices; names and descriptions as a row's words
 * (shownLine: NAME_CHARS, ABOUT_CHARS); ids and values as they came (they go back to the agent). All of them together within OPTIONS_CHARS: an option is kept, with its
 * value's choice, while it fits (past it, none more), and a select's other choices while they do */
export function configOptionsOf(list: unknown): ChatConfigOption[] {
  const out: ChatConfigOption[] = [];
  let left = OPTIONS_CHARS;
  for (const item of Array.isArray(list) ? list.slice(0, MAX_LIST) : []) {
    const o = objectOf(item);
    if (!o || !isId(o.id) || typeof o.name !== "string") continue;
    const name = shownLine(o.name, NAME_CHARS) || shownLine(o.id, NAME_CHARS);
    const category = typeof o.category === "string" && o.category ? cut(o.category, KIND_CHARS) : "";
    const size = o.id.length + name.length + category.length;
    if (size > left) break;
    const base = category ? { id: o.id, name, category } : { id: o.id, name };
    if (o.type === "boolean") {
      if (typeof o.currentValue !== "boolean") continue;
      left -= size;
      out.push({ ...base, type: "boolean", value: o.currentValue });
    } else if (o.type === "select") {
      const value = o.currentValue;
      if (!isId(value) || !Array.isArray(o.options)) continue;
      const choices = o.options.flatMap((c: unknown) => {
        const group = objectOf(c);
        return group && Array.isArray(group.options) ? group.options : [c];
      }).slice(0, category === "model" || o.id === "model" ? MODELS_MAX : MAX_LIST);
      if (!choices.every((c: unknown) => typeof objectOf(c)?.value === "string")) continue;
      const all = (choices as Record<string, any>[]).filter((c) => isId(c.value)).map((c) => {
        const choice = { value: c.value as string, name: (typeof c.name === "string" && shownLine(c.name, NAME_CHARS)) || shownLine(c.value, NAME_CHARS) };
        const description = typeof c.description === "string" ? shownLine(c.description, ABOUT_CHARS) : "";
        return description ? { ...choice, description } : choice;
      });
      // (its value's choice first: with the option's own words, it must fit; then the others, while they do)
      const own = all.find((c) => c.value === value);
      const ownCost = own ? choiceChars(own) : 0;
      if (size + ownCost > left) break;
      let room = left - size - ownCost;
      const options = all.filter((c) => {
        if (c === own) return true;
        const cost = choiceChars(c);
        if (cost > room) return false;
        room -= cost;
        return true;
      });
      left = room;
      out.push({ ...base, type: "select", value, options });
    }
  }
  return out;
}

// The id of the mode picker made of an agent's session modes (modeOption): set through session/set_mode, not as one
// of its config options
export const MODE_OPTION = "session-mode";

// The id of the model picker made of the list of models an agent has beside its config options (sessionModels): set
// through session/set_model
export const MODEL_OPTION = "session-model";

/** Such a list ({availableModels, currentModelId}: how Gemini CLI offers its models) as a config option of the model
 * kind, kept as configOptionsOf keeps one; null for anything else */
export function sessionModels(models: unknown): ChatConfigOption | null {
  const m = objectOf(models);
  if (!Array.isArray(m?.availableModels)) return null;
  const options = m.availableModels.slice(0, MODELS_MAX).map((x: unknown) => {
    const model = objectOf(x);
    return { value: model?.modelId, name: model?.name, description: model?.description };
  });
  return configOptionsOf([{ id: MODEL_OPTION, name: "Model", category: "model", type: "select", currentValue: m.currentModelId, options }])[0] ?? null;
}

/** The option that says the chat's model: its config option of that kind, else its list of models (sessionModels) */
export function modelOption(s: Pick<AcpChatState, "config" | "models">): ChatConfigOption | null {
  return s.config.find((o) => o.category === "model") ?? (s.config.some((o) => o.id === "model" || o.id === MODEL_OPTION) ? null : s.models);
}

/** The chat's settings as its options bar shows them: its config options, its list of models before them (modelOption)
 * and its session modes after them, as one more list (MODE_OPTION, named Mode), each only where no config option is of
 * its kind (the newer way to say the same: that one then), nor of that id; its current mode one of them */
export function shownOptions(s: Pick<AcpChatState, "config" | "models" | "modes" | "mode">): ChatConfigOption[] {
  const model = s.models && modelOption(s) === s.models ? [s.models] : [];
  const mode = s.modes.length && s.modes.some((m) => m.id === s.mode) && !s.config.some((o) => o.category === "mode" || o.id === MODE_OPTION);
  if (!mode) return model.length ? [...model, ...s.config] : s.config;
  // (their descriptions too: New Chat tells by them a mode that asks nothing, asksNothing)
  const options = s.modes.map((m) => {
    const about = m.description ? shownLine(m.description, ABOUT_CHARS) : "";
    return { value: m.id, name: shownLine(m.name, NAME_CHARS) || shownLine(m.id, NAME_CHARS), ...(about ? { description: about } : {}) };
  });
  return [...model, ...s.config, { id: MODE_OPTION, name: "Mode", category: "mode", type: "select", value: s.mode!, options }];
}

function choiceChars(c: { value: string; name: string; description?: string }): number {
  return c.value.length + c.name.length + (c.description?.length ?? 0);
}

// The agent's / commands as the chat keeps them: names, descriptions and hints as a row's words (shownLine: NAME_CHARS,
// ABOUT_CHARS), MAX_LIST of them, together within COMMANDS_CHARS (past it, no more)
function commandsOf(list: readonly acp.AvailableCommand[]): AcpChatState["commands"] {
  const out: AcpChatState["commands"] = [];
  let left = COMMANDS_CHARS;
  for (const c of list.slice(0, MAX_LIST)) {
    const command = { name: shownLine(c.name, NAME_CHARS), description: shownLine(c.description, ABOUT_CHARS) };
    const hint = c.input?.hint ? shownLine(c.input.hint, ABOUT_CHARS) : "";
    const kept = hint ? { ...command, hint } : command;
    const size = command.name.length + command.description.length + hint.length;
    if (size > left) break;
    left -= size;
    out.push(kept);
  }
  return out;
}

/** An agent's name or description as one line of a row (status.ts rowText's): its hidden characters written as escapes
 * (showControls: a right-to-left override can't reorder what's drawn after it), spaces run together, cut at max with
 * "…"; anything but a string: "" */
function shownLine(text: unknown, max: number): string {
  return typeof text === "string" ? shortLine(showControls(text), max) : "";
}

/** Whether v is an id of the agent's Talpy Den takes: a string of at most ID_CHARS */
export function isId(v: unknown): v is string {
  return typeof v === "string" && v.length <= ID_CHARS;
}

function objectOf(v: unknown): Record<string, any> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : null;
}

/** text cut to max characters, the last of them "… (cut)" (never half a character) */
export function cut(text: string, max = MAX_TEXT): string {
  if (text.length <= max) return text;
  let end = max - CUT.length;
  const c = text.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return owned(text.slice(0, end) + CUT);
}

// A copy of text that holds nothing else, for a part kept of a longer text. V8 keeps a slice (13 characters or more)
// as a view on the whole text it came from, and a + b as a pair of both till something flattens it, so a kept part
// would keep its whole text alive: thirty 64 KB parts of 1.6 MB texts held 48 MB. (" " + text) is such a pair, and
// slice() flattens it into a string of its own first: the result holds that copy, one character longer, never the
// text's own source (the same thirty held 2.0 MB, at 0.03 ms a part; a Buffer round trip or a JSON one let go too,
// 3 and 4 times slower). Measured on Node 24. (A string JSON.parse gives back holds nothing of its source.)
function owned(text: string): string {
  return (" " + text).slice(1);
}

// a + b, cut at MAX_TEXT; a text cut already (MAX_TEXT long, or one less where the cut kept a character whole)
// takes nothing more
function append(a: string, b: string): string {
  if (a.length >= MAX_TEXT - 1 && a.endsWith(CUT)) return a;
  return a.length + b.length <= MAX_TEXT ? a + b : cut(a + b);
}

// An entry at the end (a step's counts as its step is filled in: step)
function push(s: AcpChatState, e: AcpEntry): void {
  s.entries.push(e);
  s.apart = false;
  s.chars += entryChars(s, e);
  makeRoom(s);
}

// The oldest entries dropped past MAX_ENTRIES or CHAT_CHARS (their steps with them, remembered), never the newest; the
// note first
function makeRoom(s: AcpChatState): void {
  if (s.entries.length <= MAX_ENTRIES && s.chars <= CHAT_CHARS) return;
  const list = s.entries;
  const noted = list[0].kind === "note" && list[0].id === EARLIER_ID;
  const from = noted ? 1 : 0;
  const most = MAX_ENTRIES - 1; // (beside the note)
  let to = from;
  while (to < list.length - 1 && (list.length - to > most || s.chars > CHAT_CHARS)) s.chars -= entryChars(s, list[to++]);
  if (to === from) return;
  const gone = list.splice(from, to - from);
  for (const g of gone) {
    for (const id of (g.kind === "tool" ? s.tools.get(g.id) : g.kind === "reply" ? g : undefined)?.pictures ?? []) s.pictures.delete(id);
    if (g.kind !== "tool") continue;
    if (s.tools.get(g.id)?.diffs.length) s.edits++;
    s.tools.delete(g.id);
    s.droppedTools.add(g.id);
    if (s.droppedTools.size > MAX_ENTRIES) s.droppedTools.delete(s.droppedTools.values().next().value!);
  }
  if (!noted) list.unshift({ kind: "note", id: EARLIER_ID, text: EARLIER, at: gone[0].at });
}

// An entry's characters, its step's too
function entryChars(s: AcpChatState, e: AcpEntry): number {
  switch (e.kind) {
    case "tool":
      return s.tools.get(e.id)?.chars ?? 0;
    case "reply":
      return e.text.length + e.thinking.length;
    case "form":
      return e.said.length + e.answer.length + valueChars(e.questions);
    default:
      return e.text.length;
  }
}

function stepChars(t: AcpToolCall): number {
  return t.title.length + t.output.length + valueChars(t.input) + valueChars(t.locations)
    + t.diffs.reduce((n, d) => n + d.path.length + (d.oldText?.length ?? 0) + d.newText.length, 0);
}

// The characters of a JSON value's texts and names, with what an object or a list costs besides (a list of empty ones
// takes far more memory than its JSON has characters)
const OBJECT_CHARS = 32;
function valueChars(value: unknown): number {
  let n = 0;
  const left = [value];
  while (left.length) {
    const v = left.pop();
    if (typeof v === "string") n += v.length;
    else if (Array.isArray(v)) {
      n += OBJECT_CHARS + v.length;
      for (const x of v) left.push(x);
    } else if (v !== null && typeof v === "object") {
      n += OBJECT_CHARS;
      for (const [k, x] of Object.entries(v)) {
        n += k.length;
        left.push(x);
      }
    }
  }
  return n;
}

// A chunk's words: its text; a link or a resource by its address; what isn't shown says so (unshown)
function chunkText(c: acp.ContentBlock): string {
  switch (c.type) {
    case "text":
      return c.text;
    case "resource_link":
      return unshown(c) || c.uri;
    case "resource":
      return unshown(c) || c.resource.uri;
    default:
      return unshown(c);
  }
}

// What an agent sent that isn't drawn here, said in words, so a reply that's only a sound isn't an empty one (a picture
// that can't be: keepPicture)
function unshown(c: acp.ContentBlock): string {
  if (c.type === "text") return "";
  if (c.type === "image") return NO_PICTURE;
  if (c.type === "audio") return "(A sound, not played here yet)";
  // (a file as its own address: all of its bytes)
  const uri = c.type === "resource_link" ? c.uri : c.type === "resource" ? c.resource.uri : "";
  return /^data:/i.test(uri) ? (/^data:image\//i.test(uri) ? NO_PICTURE : "(A file, not shown here yet)") : "";
}

const NO_PICTURE = "(A picture that can't be shown here)";
const BIG_PICTURE = "(A picture, too big to show here)";
const DATA_PICTURE = /^data:image\/[\w.+-]{1,64}(?:;[\w=.+-]{1,64})*;base64,/i;

// A chunk's picture, its bytes in base64: an image's, a resource's that says it's one, or an address that is one
// itself; null: it has none
function pictureData(c: acp.ContentBlock): string | null {
  if (c.type === "image") return c.data;
  if (c.type === "resource" && "blob" in c.resource && /^image\//i.test(c.resource.mimeType ?? "")) return c.resource.blob;
  const uri = c.type === "resource_link" ? c.uri : c.type === "resource" ? c.resource.uri : "";
  const head = DATA_PICTURE.exec(uri.slice(0, 512))?.[0];
  return head ? uri.slice(head.length) : null;
}

// A picture's type by its first bytes; null: none that's shown
const PICTURE_ENDS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" };
const SVG_START = /^(?:\xef\xbb\xbf)?\s*(?:<\?xml[^>]{0,200}\?>\s*)?(?:<!--(?:[^-]|-(?!->)){0,600}-->\s*)*(?:<!DOCTYPE\s+svg[^>[]{0,300}>\s*)?<svg[\s>]/i;
function pictureType(data: string): string | null {
  const head = atob(data.slice(0, 1368)); // (1 KB, a character a byte)
  const at = (text: string, from = 0) => head.startsWith(text, from);
  if (at("\x89PNG\r\n\x1a\n")) return "image/png";
  if (at("\xff\xd8\xff")) return "image/jpeg";
  if (at("GIF87a") || at("GIF89a")) return "image/gif";
  if (at("RIFF") && at("WEBP", 8)) return "image/webp";
  return SVG_START.test(head) ? "image/svg+xml" : null;
}

// A picture the agent sent kept with what has it (of: a reply's or a step's list; had: what the step had there before,
// kept where it's the same: a step's content comes again with each update). "" once it is, else the words for one that isn't
function keepPicture(s: AcpChatState, of: { pictures?: string[] }, given: string, had?: string): string {
  const was = had === undefined ? undefined : s.pictures.get(had);
  if (was && was.data === given) {
    (of.pictures ??= []).push(had!);
    return "";
  }
  if ((of.pictures?.length ?? 0) >= PICTURES_EACH) return NO_PICTURE;
  if (given.length > PICTURE_MAX * 1.4) return BIG_PICTURE; // (a line break every 76 characters too)
  const data = /\s/.test(given) ? given.replace(/\s+/g, "") : given;
  if (!data || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return NO_PICTURE;
  const mime = pictureType(data);
  if (!mime) return NO_PICTURE;
  const size = (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (size > (mime === "image/svg+xml" ? SVG_MAX : PICTURE_MAX)) return BIG_PICTURE;
  const id = nextId();
  s.pictures.set(id, { name: `picture-${++s.picturesSent}.${PICTURE_ENDS[mime]}`, mime, data, size });
  (of.pictures ??= []).push(id);
  roomForPictures(s);
  return "";
}

// The oldest pictures past PICTURES_MAX let go of their bytes (their lines say they aren't there anymore), past
// PICTURES_COUNT gone; never the newest
function roomForPictures(s: AcpChatState): void {
  let bytes = 0;
  for (const p of s.pictures.values()) if (p.data !== null) bytes += p.size;
  for (const [id, p] of s.pictures) {
    if (bytes <= PICTURES_MAX && s.pictures.size <= PICTURES_COUNT) return;
    if (p.data !== null) bytes -= p.size;
    if (s.pictures.size > PICTURES_COUNT) s.pictures.delete(id);
    else p.data = null;
  }
}

/** The file on the chat's machine a resource_link names, its whole path; null: another scheme, another machine's, or an
 * address that isn't plainly a path (decoded once: one whose escapes make another folder of it, "..", a control
 * character) */
export function fileOf(uri: string): string | null {
  if (uri.length > 4 * LINE_CHARS || !/^file:\/\//i.test(uri) || uri.includes("\\")) return null;
  try {
    const u = new URL(uri);
    if ((u.hostname && u.hostname !== "localhost") || u.port || u.username || u.password) return null;
    const file = decodeURIComponent(u.pathname);
    return file.startsWith("/") && file.length <= LINE_CHARS && !/\/(?:\.{0,2})(?:\/|$)/.test(file) && file.search(UNSEEN_CHARS) < 0 ? file : null;
  } catch {
    return null; // (not an address, or not UTF-8)
  }
}

// A file a link hands over (fileOf's), added to files: its path in words, as Markdown's code where that's drawn (md)
function handedOver(of: { files?: string[] }, c: acp.ContentBlock, md: boolean): string | null {
  const file = c.type === "resource_link" ? fileOf(c.uri) : null;
  if (!file || (md && file.includes("`"))) return null;
  if ((of.files?.length ?? 0) < PICTURES_EACH && !of.files?.includes(file)) (of.files ??= []).push(file);
  return md ? `\`${file}\`` : file;
}

function said(s: AcpChatState, as: "you" | "reply" | "thinking", u: acp.ContentChunk, now: number): void {
  const picture = as === "reply" ? pictureData(u.content) : null;
  const own = u.content.type !== "text" && !!unshown(u.content); // (in a reply: a paragraph of its own; your own picture, repeated by the agent: none)
  let text = own && as === "you" ? "" : chunkText(u.content);
  if (!text && picture === null) return;
  const messageId = u.messageId ?? null;
  const last = s.entries[s.entries.length - 1];
  if (as === "you") {
    // (without the links your words name, given back as the agent has them: linksBack.ts)
    const words = last?.kind === "you" && (last.messageId === undefined || last.messageId === messageId) ? last.text : "";
    if (u.content.type !== "text") {
      if (isNamed(text, words, s.cwd)) return;
    } else {
      const typed = withoutLinks(text, words, s.cwd);
      if (!typed) return;
      if (typed !== text) text = owned(typed);
    }
    if (last?.kind === "you" && last.messageId === undefined && s.state === "working") {
      const echo = (last.echo ?? "") + text; // (your message, repeated by the agent as it takes it)
      if (last.text.startsWith(echo)) {
        last.echo = echo;
        return;
      }
    }
    if (last?.kind === "you" && last.messageId === messageId) grown(s, last, () => (last.text = append(last.text, text)));
    else push(s, { kind: "you", id: nextId(), text: cut(text), at: now, messageId });
    return;
  }
  let r = !s.apart && last?.kind === "reply" && last.messageId === messageId && (as === "reply" || messageId !== null || !last.text) ? last : null;
  if (!r) {
    r = { kind: "reply", id: nextId(), text: "", thinking: "", at: now, messageId };
    push(s, r);
  }
  const reply = r;
  const words = picture !== null ? keepPicture(s, reply, picture) : as === "reply" ? handedOver(reply, u.content, true) ?? text : text;
  grown(s, reply, () => {
    if (as === "thinking") reply.thinking = append(reply.thinking, words);
    else if (own || picture !== null) reply.text = append(reply.text, `${reply.text && !reply.text.endsWith("\n\n") ? "\n\n" : ""}${words && `${words}\n\n`}`);
    else reply.text = append(reply.text, words);
  });
}

// An entry that takes more words, counted in the chat's
function grown(s: AcpChatState, e: AcpEntry, grow: () => void): void {
  const was = entryChars(s, e);
  grow();
  s.chars += entryChars(s, e) - was;
  makeRoom(s);
}

function step(s: AcpChatState, u: acp.ToolCall | acp.ToolCallUpdate, now: number): void {
  if (!isId(u.toolCallId)) return; // (its id is its item's key and its asks' toolUse: one longer than an id isn't kept)
  let t = s.tools.get(u.toolCallId);
  if (!t) {
    if (s.droppedTools.has(u.toolCallId)) return; // (its entry was dropped: it doesn't come back nameless at the end)
    t = { id: u.toolCallId, title: "", kind: "other", status: "pending", output: "", diffs: [], locations: [], chars: 0 };
    s.tools.set(t.id, t);
    push(s, { kind: "tool", id: t.id, at: now });
  }
  const before = t.status, had = t.diffs;
  if (u.title != null) t.title = cut(u.title);
  if (u.kind != null) t.kind = cut(u.kind, KIND_CHARS);
  if (u.status != null) t.status = u.status;
  if (u.rawInput !== undefined) t.input = keptInput(u.rawInput);
  if (u.locations != null)
    t.locations = u.locations.slice(0, MAX_LIST).map((l) => {
      const path = cut(l.path, LINE_CHARS);
      return l.line != null ? { path, line: l.line } : { path };
    });
  if (t.exitSaid) { // (what comes after its end is told as before it)
    t.output = t.output.slice(exitLine(t).length);
    delete t.exitSaid;
  }
  if (u.content != null) {
    const texts: string[] = [];
    const diffs: AcpDiff[] = [];
    let more = 0;
    let left = STEP_DIFF_CHARS;
    const hadPictures = t.pictures ?? [], sent: Pick<AcpToolCall, "pictures" | "files"> = {};
    for (const c of u.content) {
      if (c.type === "content") {
        const picture = pictureData(c.content);
        const text = picture !== null ? keepPicture(s, sent, picture, hadPictures[sent.pictures?.length ?? 0]) : handedOver(sent, c.content, false) ?? chunkText(c.content);
        if (text) texts.push(text);
      } else if (c.type === "diff" && c.oldText !== c.newText) { // (one that changes nothing isn't kept)
        if (diffs.length === MAX_LIST) {
          more++;
          continue;
        }
        const d = keptDiff(cut(c.path, LINE_CHARS), c.oldText ?? null, c.newText, left);
        left -= (d.oldText?.length ?? 0) + d.newText.length;
        diffs.push(d);
      }
    }
    for (const id of hadPictures) if (!sent.pictures?.includes(id)) s.pictures.delete(id);
    delete t.pictures;
    delete t.files;
    Object.assign(t, sent);
    if (texts.length || !t.printed) t.output = cut(texts.join("\n"));
    if (diffs.length) {
      t.diffs = diffs;
      if (more) t.moreDiffs = more;
      else delete t.moreDiffs;
    }
  }
  if (t.status === "completed" || before === "completed") {
    s.finished++;
    if (t.diffs.length && (t.status !== before || t.diffs !== had)) s.edits++;
  }
  printed(s, t, u);
  const was = t.chars;
  t.chars = stepChars(t);
  s.chars += t.chars - was;
  makeRoom(s);
}

// What a command printed, where its update's content doesn't say it. Beside it, as terminals have it (a convention, not
// the schema's): _meta.terminal_output_delta.data or _meta.terminal_output.data, a piece more to add, and
// _meta.terminal_exit.exit_code. As the step ends: rawOutput's words when it has none of its own (nor a change: an
// edit's "done"), and a command's when they're more of the same (one that sent only its newest piece each time). A code
// that isn't 0 (terminal_exit's, or rawOutput's) is said then, first, as Claude's results have it: what's shown of a long
// output is its start
function printed(s: AcpChatState, t: AcpToolCall, u: acp.ToolCall | acp.ToolCallUpdate): void {
  const meta = objectOf(u._meta);
  const piece = meta && (objectOf(meta.terminal_output_delta) ?? objectOf(meta.terminal_output))?.data;
  if (typeof piece === "string" && piece) {
    t.output = append(t.printed || !t.output ? t.output : `${t.output}\n`, piece);
    t.printed = true;
  }
  const code = objectOf(meta?.terminal_exit)?.exit_code ?? objectOf(u.rawOutput)?.exit_code;
  if (Number.isSafeInteger(code)) t.exit = code as number;
  if (t.status !== "completed" && t.status !== "failed") return;
  if (t.printed && TERMINAL_MARKS.test(t.output)) t.output = plainPrinted(t.output);
  const had = t.pictures; // (its content's: its raw answer has the same)
  const raw = u.rawOutput === undefined ? "" : rawText(u.rawOutput, (c) => {
    const picture: unknown = pictureData(c);
    return typeof picture !== "string" ? chunkText(c) : had ? "" : keepPicture(s, t, picture);
  });
  if (raw && !/\S/.test(t.output)) t.output = !t.diffs.length || t.status === "failed" ? cut(raw) : t.output;
  else if (raw.length > t.output.length && t.kind === "execute" && !t.printed && raw.includes(lastLineOf(t.output))) t.output = cut(raw);
  if (!t.exit || `${t.output}\n`.startsWith(exitLine(t))) return;
  t.output = t.output ? exitLine(t) + t.output : exitLine(t).trimEnd();
  t.exitSaid = true;
}

function exitLine(t: AcpToolCall): string {
  return `Exit code ${t.exit}\n`;
}

// A step's rawOutput as its words: a text; an object's text by the names agents give it, what it wrote to both its
// outputs, or its content's, its result's or its error's; a list's texts; block: of a picture, a sound, a file or a
// link, as a step's content has them. "" for anything else
const RAW_TEXTS = ["formatted_output", "aggregated_output", "output", "text", "message"];
function rawText(raw: unknown, block: (c: acp.ContentBlock) => string, deep = 4): string {
  if (typeof raw === "string") return raw;
  if (!deep) return "";
  if (Array.isArray(raw)) return raw.slice(0, MAX_LIST).map((x) => rawText(x, block, deep - 1)).filter((x) => x).join("\n");
  const o = objectOf(raw);
  if (!o) return "";
  const words = (v: unknown): v is string => typeof v === "string" && /\S/.test(v);
  const named = RAW_TEXTS.find((k) => words(o[k]));
  if (named) return o[named];
  const uri = o.type === "resource" ? objectOf(o.resource)?.uri : o.uri;
  if (o.type === "image" || o.type === "audio" || (o.type === "resource" || o.type === "resource_link") && typeof uri === "string") return block(o as unknown as acp.ContentBlock);
  return [o.stdout, o.stderr].filter(words).join("\n") || rawText(o.content, block, deep - 1) || rawText(o.result, block, deep - 1) || rawText(o.error, block, deep - 1);
}

// The last line of text with words, as it is
function lastLineOf(text: string): string {
  const t = text.trimEnd();
  return t.slice(t.lastIndexOf("\n") + 1);
}

// What a terminal was sent, as it reads there: its escapes (colors, titles, links) left out, a line written over again
// (a progress bar's, after a \r) as it was left. TERMINAL_MARKS: whether it has any of either
export const TERMINAL_MARKS = /[\r\x1b]/;
export function plainPrinted(text: string): string {
  return text.replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\|(?=\x1b)|$)|\[[0-?]*[ -/]*[@-~])/g, "").split("\n").map((l) => {
    let end = l.length;
    while (end && l[end - 1] === "\r") end--;
    return l.slice(l.lastIndexOf("\r", end - 1) + 1, end);
  }).join("\n");
}

// A change as kept: whole while both its sides fit in MAX_TEXT and in what's left of the step's budget (left); else
// the lines that differ with CONTEXT lines around them (from), cut at whole lines if they still don't fit (cut). Those
// over what's left too: only its path (cut). The budget is checked before anything is copied, and a budget used up
// skips the comparing too.
function keptDiff(path: string, oldText: string | null, newText: string, left: number): AcpDiff {
  const pathOnly: AcpDiff = { path, oldText: "", newText: "", cut: true };
  const whole = (oldText?.length ?? 0) <= MAX_TEXT && newText.length <= MAX_TEXT;
  if (whole && (oldText?.length ?? 0) + newText.length <= left) return { path, oldText, newText };
  if (left <= 0) return pathOnly;
  const part = differing(oldText ?? "", newText);
  const [a, b, wasCut] = cutSides(part.a, part.b, part.after);
  if (a.length + b.length > left) return pathOnly;
  const d: AcpDiff = { path, oldText: oldText === null ? null : owned(a), newText: owned(b), from: part.from };
  if (wasCut) d.cut = true;
  return d;
}

/** Two texts less the whole lines they start and end with alike, but CONTEXT lines each side (slices of them): from,
 * the count of lines left out before; before and after, the count of alike lines kept before and after what differs */
export function differing(a: string, b: string): { a: string; b: string; from: number; before: number; after: number } {
  const n = Math.min(a.length, b.length);
  let same = 0;
  while (same < n && a.charCodeAt(same) === b.charCodeAt(same)) same++;
  let start = lineStart(a, same);
  let before = 0;
  for (; before < CONTEXT && start > 0; before++) start = lineStart(a, start - 1);
  let alike = 0; // (alike at the end, not reaching into what's alike at the start)
  while (alike < n - same && a.charCodeAt(a.length - 1 - alike) === b.charCodeAt(b.length - 1 - alike)) alike++;
  let end = a.length - alike;
  // (where the alike end starts, a line must start on both sides: in b too, where text was added before it on its
  // line, or two lines were joined; at the start, the alike part is the same on both, so its line breaks are too)
  const bEnd = b.length - alike;
  if ((end > 0 && a.charCodeAt(end - 1) !== 10) || (bEnd > 0 && b.charCodeAt(bEnd - 1) !== 10)) end = nextLine(a, end);
  let after = 0;
  for (; after < CONTEXT && end < a.length; after++) end = nextLine(a, end);
  let from = 0;
  for (let i = a.indexOf("\n"); i !== -1 && i < start; i = a.indexOf("\n", i + 1)) from++;
  return { a: a.slice(start, end), b: b.slice(start, b.length - (a.length - end)), from, before, after };
}

// Where the line with text[i] starts
function lineStart(text: string, i: number): number {
  return i <= 0 ? 0 : text.lastIndexOf("\n", i - 1) + 1;
}

// Where the line after the one with text[i] starts (the text's end, after its last line)
function nextLine(text: string, i: number): number {
  const nl = text.indexOf("\n", i);
  return nl === -1 ? text.length : nl + 1;
}

// Sides still over MAX_TEXT, cut at whole lines: those over to the same count of lines (lines that match stay
// matched); a side not cut loses its last `after` lines, the alike ones after the change, whose match on the cut side
// is past its cut (else they'd read as taken out)
function cutSides(a: string, b: string, after: number): [string, string, boolean] {
  const overA = a.length > MAX_TEXT, overB = b.length > MAX_TEXT;
  if (!overA && !overB) return [a, b, false];
  const k = Math.min(overA ? fitting(a) : Infinity, overB ? fitting(b) : Infinity);
  return [overA ? firstLines(a, k) : withoutLast(a, after), overB ? firstLines(b, k) : withoutLast(b, after), true];
}

// text less its last k lines
function withoutLast(text: string, k: number): string {
  let end = text.length;
  for (let j = 0; j < k && end > 0; j++) end = lineStart(text, end - 1);
  return text.slice(0, end);
}

// How many whole lines of text fit in MAX_TEXT
function fitting(text: string): number {
  let k = 0;
  for (let i = text.indexOf("\n"); i !== -1 && i < MAX_TEXT; i = text.indexOf("\n", i + 1)) k++;
  return k;
}

// Its first k lines; none (its first line doesn't fit in MAX_TEXT with its line break): that line cut to leave room
// for its break, and the break (a text of one line with none: the text, cut)
function firstLines(text: string, k: number): string {
  if (k === 0) {
    const nl = text.indexOf("\n");
    return nl === -1 ? cut(text) : cut(text.slice(0, nl), MAX_TEXT - 1) + "\n";
  }
  let end = 0;
  for (let j = 0; j < k; j++) end = nextLine(text, end);
  return text.slice(0, end);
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
