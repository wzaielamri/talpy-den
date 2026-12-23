// What a new chat with an agent starts with, and what it can: its models, reasoning efforts and permission modes, as
// New Chat and Settings → Agents show them, for Claude and every other agent alike. Pure: the pages bundle it.
//
// Claude's are Talpy Den's own lists (pane.ts CHAT_MODELS…). Another agent tells its own once a chat with it runs (its
// session's config options and modes); Talpy Den keeps the last ones it told on each machine (acp/options.ts), so a
// menu has them before the next chat starts. A model server's are the models it lists.

import { CHAT_MODELS, NEW_CHAT_EFFORTS, ULTRACODE, ULTRACODE_DETAIL } from "./pane";

// A choice: its value (as the agent takes it; "": the agent's own default), its words, and what it means; gone: the
// agent's list doesn't have it any more
export interface Choice { value: string; label: string; detail?: string; gone?: true }

export type OptionKind = "model" | "effort" | "mode";
export const OPTION_KINDS: readonly OptionKind[] = ["model", "effort", "mode"];

// What a new chat starts with ("": the agent's own default)
export type StartsWith = Record<OptionKind, string>;
export const NOTHING_SET: Readonly<StartsWith> = Object.freeze({ model: "", effort: "", mode: "" });

// What an agent offers of each (empty: nothing, or not known yet)
export interface AgentOptions { models: Choice[]; efforts: Choice[]; modes: Choice[] }

// The words of an agent's own default, Claude's as every other's: the first entry of each list
const DEFAULTS: Record<OptionKind, string> = { model: "Default model", effort: "Default effort", mode: "Default mode" };
const claudes = (kind: OptionKind): Choice => ({ value: "", label: DEFAULTS[kind], detail: "Claude's own" });

// The models, reasoning efforts and permission modes a new Claude chat can start with (claude --model, --effort,
// --permission-mode; "": Claude's own default). The efforts are Talpy Chat's ⚙ line's: Ultracode after Max
export const CLAUDE_OPTIONS: Readonly<AgentOptions> = {
  models: [claudes("model"), ...CHAT_MODELS.filter(([value]) => value).map(([value, label]) => ({ value, label }))],
  efforts: [claudes("effort"), ...NEW_CHAT_EFFORTS.filter(([value]) => value).map(([value, label]) => ({ value, label, ...(value === ULTRACODE ? { detail: ULTRACODE_DETAIL } : {}) }))],
  modes: [
    claudes("mode"),
    { value: "default", label: "Manual", detail: "asks you before it edits files or runs commands" },
    { value: "acceptEdits", label: "Accept edits", detail: "edits files without asking; other actions still ask you" },
    { value: "plan", label: "Plan mode", detail: "looks around and writes a plan, changes nothing until you approve it" },
    { value: "auto", label: "Auto mode", detail: "goes ahead with what it judges safe, asks you about the rest" },
    { value: "dontAsk", label: "Don't ask", detail: "what isn't allowed already is refused, without asking you" },
    { value: "bypassPermissions", label: "Bypass permissions", detail: "runs everything without asking" },
  ],
};

export const listOf = (o: AgentOptions, kind: OptionKind): Choice[] => (kind === "model" ? o.models : kind === "effort" ? o.efforts : o.modes);

/** The words a choice shows on its button: an effort's with "effort" (High effort), as its list has it otherwise; one
 * its list doesn't have, as it's set */
export function choiceText(kind: OptionKind, o: AgentOptions, value: string): string {
  const label = listOf(o, kind).find((c) => c.value === value)?.label;
  if (label === undefined) return value || DEFAULTS[kind];
  return kind === "effort" && value && value !== "ultracode" && !/effort$/i.test(label) ? `${label} effort` : label;
}

/** An agent's list for a menu: its own default first, with which one that is where it's known (one the agent calls
 * "Default" says nothing there), then, last, the starred models (to take their star off) and what's set where its list
 * doesn't have them (any more) */
export function menuChoices(kind: OptionKind, o: AgentOptions, value: string, starred: readonly string[] = []): Choice[] {
  const own = listOf(o, kind).find((c) => !c.value)?.detail ?? "";
  const list = listOf(o, kind).filter((c) => c.value);
  const gone = goneOf([...(list.length ? starred : []), value], list); // (none listed: what it offers isn't known yet)
  return [{ value: "", label: DEFAULTS[kind], ...(own && !/^default( (model|effort|mode))?$/i.test(own) ? { detail: own } : {}) }, ...list,
    ...gone.map((v) => ({ value: v, label: v, detail: NOT_OFFERED, gone: true as const }))];
}

/** Those of values that an agent's list doesn't have, each once */
export const goneOf = (values: readonly string[], list: readonly Choice[]): string[] =>
  [...new Set(values)].filter((v) => !!v && !list.some((c) => c.value === v));
export const NOT_OFFERED = "Not offered anymore";

// Whether a mode goes ahead with everything without asking, by its id (Claude's bypassPermissions, Gemini CLI's yolo,
// Codex's full access, Copilot's autopilot, Mistral Vibe's auto-approve) or its words in modes, the agent's list (goose's
// "auto"; one that approves edits alone still asks): New Chat doesn't start the next chat in it because the last one was
const ASKS_NOTHING = /bypass|yolo|full.?access|auto.?pilot|danger|auto(?:matically)?.?approves?(?!.{0,12}edit)|(?:allow|approve).?(?:all|every)|\b(?:everything|all|any\w*)\b.{0,30}without (?:asking|approval|permission|confirm)|never asks?|skips? .{0,12}permission/i;
export function asksNothing(mode: string, modes: readonly Choice[] = []): boolean {
  const c = modes.find((m) => m.value === mode);
  return !!mode && [mode, c?.label, c?.detail].some((text) => !!text && ASKS_NOTHING.test(text));
}

// A model list longer than this has a search box, and the models used last on top
export const SEARCH_FROM = 8;
export const RECENT_MAX = 3;

export interface ModelRow extends Choice { starred: boolean; isDefault: boolean }

/** A model menu's rows for what's typed in its search box: the starred ones (in the list's order), the RECENT_MAX used
 * last of the rest (recent: newest first; a short list has none), then the others. defaultValue: the model new chats
 * start with (marked) */
export function modelRows(choices: readonly Choice[], starred: readonly string[], defaultValue: string, query = "",
                          recent: readonly string[] = []): { starred: ModelRow[]; recent: ModelRow[]; others: ModelRow[] } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = choices
    .filter((c) => words.every((w) => `${c.label} ${c.value} ${c.detail ?? ""}`.toLowerCase().includes(w)))
    .map((c) => ({ ...c, starred: !!c.value && starred.includes(c.value), isDefault: c.value === defaultValue }));
  const others = rows.filter((r) => !r.starred);
  const long = choices.filter((c) => c.value && !c.gone).length >= SEARCH_FROM;
  const used = long ? recent.flatMap((v) => others.find((r) => r.value === v && !r.gone) ?? []).slice(0, RECENT_MAX) : [];
  return { starred: rows.filter((r) => r.starred), recent: used, others: others.filter((r) => !used.includes(r)) };
}
