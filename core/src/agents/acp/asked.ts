// What an agent's permission asks with, made once as the ask comes (host.ts), so its row, its chat and its notification
// show all you allow, as Claude's prompts do: the command it runs, else any other tool's arguments (an MCP tool's, a page
// fetch's), a "key: value" line each (talpy_den.py's tool_args). An agent may say its command, or what it asks for, only
// in its step's title: a row's one line can't show every title (a long one's end, a second line), so it's here too then.

import { shellQuote, showControls } from "../../shared/model";
import { cut } from "./chat";
import { ROW_CHARS, rowText } from "./status";

const ARG_CHARS = 1200, ARG_KEYS = 24; // (talpy_den.py's)
const SHELL = /^(?:\/(?:usr\/(?:local\/)?)?bin\/)?(?:ba|da|fi|k|z)?sh$/; // (your system's; a repository's ./tools/bash is a program like any other: shown)

/** title, kind and input: its step's; change: it shows a change (its lines), which any arguments would only repeat */
export function askedWith(title: string, kind: string, input: unknown, change: boolean): { command: string; args: string[] } {
  const command = commandOf(input);
  // (a command that's run is all there is to it; another tool's "command" can be one word of what it does: an editor's
  // "create", its file and its text beside it)
  const args = change || (command && kind === "execute") ? [] : argsOf(input, command ? "command" : "");
  if (command) return { command, args };
  const fits = title.length <= ROW_CHARS && rowText(title) === title.replace(/ +/g, " ").trim();
  if (!change && !args.length && (kind === "execute" || !fits)) return { command: title, args };
  return { command, args: fits ? args : [`title: ${showControls(title)}`, ...args] };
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
