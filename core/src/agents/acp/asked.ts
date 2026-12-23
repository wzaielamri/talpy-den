// What an agent's permission asks with, made once as the ask comes (host.ts), so its row, its chat and its notification
// show all you allow, as Claude's prompts do: the command it runs, else any other tool's arguments (an MCP tool's, a page
// fetch's), a "key: value" line each (talpy_den.py's tool_args). An agent may say its command, or what it asks for, only
// in its step's title: a row's one line can't show every title (a long one's end, a second line), so it's here too then.

import { resolve } from "node:path";
import { shellQuote, showControls } from "../../shared/model";
import { cut } from "./chat";
import { ROW_CHARS, rowText } from "./status";

const ARG_CHARS = 1200, ARG_KEYS = 24; // (talpy_den.py's)
const SHELL = /^(?:\/(?:usr\/(?:local\/)?)?bin\/)?(?:ba|da|fi|k|z)?sh$/; // (your system's; a repository's ./tools/bash is a program like any other: shown)

// What a run command's input says beside it that changes what you allow: another folder than the chat's, its environment,
// what it reads, words of it, and that it runs outside the sandbox. The rest (a description, a time limit) isn't shown
const FOLDER = /^(?:cwd|work(?:ing)?_?dir(?:ectory)?|dir(?:ectory|_?path)?)$/i;
const CHANGES_IT = /^(?:env(?:ironment)?(?:_?var(?:iable)?s)?|stdin|input|args|arguments|argv)$|sandbox|escalat|privileg|elevat/i;
const AS_USUAL = /^(?:false|no|none|(?:use_?)?default)$/i;

/** title, kind and input: its step's; change: it shows a change (its lines), which any arguments would only repeat; cwd:
 * the chat's folder */
export function askedWith(title: string, kind: string, input: unknown, change: boolean, cwd: string): { command: string; args: string[] } {
  const command = commandOf(input);
  // (another tool's "command" can be one word of what it does: an editor's "create", its file and its text beside it)
  const args = change ? [] : argsOf(command && kind === "execute" ? besideCommand(input, cwd) : input, command ? "command" : "");
  if (command) return { command, args };
  const fits = title.length <= ROW_CHARS && rowText(title) === title.replace(/ +/g, " ").trim();
  if (!change && !args.length && (kind === "execute" || !fits)) return { command: title, args };
  return { command, args: fits ? args : [`title: ${showControls(title)}`, ...args] };
}

// What says an ask is about a plan: the word in its step's title ("Implement this plan?", "ExitPlanMode")
const PLAN = /\bplan(?:ning)?\b|plan[ _-]?mode/i;

/** The plan an ask wants a yes to, as Claude's: its Markdown, whole (plan), and what else its input has (args). One that
 * leaves a mode (kind switch_mode) with the plan in its input, or in its words where its title says plan; or a tool of
 * the agent's own whose title says so, asked about this once only (no always choice), with words. null: an ask like any
 * other (askedWith) */
export function planAsked(title: string, kind: string, input: unknown, words: string, choices: readonly { kind: string }[]): { plan: string; args: string[] } | null {
  const given = isObject(input) && typeof input.plan === "string" && /\S/.test(input.plan) ? cut(input.plan) : "";
  const says = PLAN.test(title);
  const plan = given || (/\S/.test(words) ? words : "");
  const asks = kind === "switch_mode" ? !!given || says : says && (kind === "other" || kind === "think") && !choices.some((c) => c.kind === "allow_always");
  return asks && plan ? { plan, args: argsOf(input, given ? "plan" : "") } : null;
}

function besideCommand(input: unknown, cwd: string): Record<string, unknown> {
  const empty = (v: unknown) => typeof v === "object" && v !== null && !Object.keys(v).length;
  return Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k, v]) =>
    FOLDER.test(k) ? typeof v !== "string" || resolve(cwd, v) !== resolve(cwd) : CHANGES_IT.test(k) && !empty(v) && !AS_USUAL.test(String(v))));
}

// The command of a step's raw input: text, or a list of its words (a shell's script as it is: bash -lc "…"); "": none
function commandOf(input: unknown): string {
  const c: unknown = isObject(input) ? input.command : null;
  if (typeof c === "string") return cut(c);
  if (!Array.isArray(c) || !c.every((w): w is string => typeof w === "string")) return "";
  return cut(c.length === 3 && SHELL.test(c[0]) && /^-[a-z]*c$/.test(c[1]) ? c[2] : c.map(shellQuote).join(" "));
}

function argsOf(input: unknown, but: string): string[] {
  const said = (v: unknown) => v !== undefined && v !== null && v !== "";
  if (!said(input)) return [];
  const all: [string, unknown][] = isObject(input) ? Object.entries(input).filter(([k, v]) => k !== but && said(v)) : [["input", input]];
  const args = all.slice(0, ARG_KEYS).map(([k, v]) => `${cut(k, ARG_CHARS)}: ${cut(typeof v === "string" ? v : JSON.stringify(v), ARG_CHARS)}`);
  return all.length > ARG_KEYS ? [...args, `… ${all.length - ARG_KEYS} more`] : args;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
