// Plan usage bars come from Claude Code's status line: the snippet
// (statusline-snippet.sh, at the repository's root) keeps a copy of what
// Claude passes it. This adds the snippet to each profile's status line, like
// the widget's install.sh (same marker block, so the two never add it twice):
// - a status-line script (*.sh) that reads its input with input=$(cat) gets
//   the snippet right after that line;
// - a profile without a status line, or with another kind of command, gets a
//   small wrapper script as its status line, which saves the copy and then
//   runs the previous command, so the status line looks as it did.
// Every change is shown first, asked for (usageBars.ts), and backed up.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { profileDirs } from "./agents/claudeCode/profiles";
import { expandHome, homeOf, type Settings, xdgDir } from "./settings";
import { shellQuote } from "./shared/model";

export const MARK_START = "# >>> talpy-den >>>";
// (an older copy of it is named claude-widget, after the first name)
const BLOCK = /^# >>> (talpy-den|claude-widget) >>>\n[\s\S]*?^# <<< \1 <<<\n/m;
// input=$(cat), input="$(cat)", input=$(cat -): a line of its own (not one
// that goes on with a \ or a trailing && or |)
const INPUT_LINE = /^[ \t]*input=("?)\$\(cat(?:[ \t]+-)?\)\1[ \t]*(?:;[ \t]*)?(?:#[^\n]*)?(?:\n|$)/m;

export interface Change {
  file: string;
  before: string; // "" for a new file
  after: string;
  why: string;
  mode?: number;
}

// (env: the window's environment, HostServices.environment.variables: its XDG_DATA_HOME, else its HOME's)
function wrapperIn(folder: string, env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(xdgDir(env, "XDG_DATA_HOME", path.join(".local", "share")), folder, "statusline.sh");
}

export function wrapperPath(env: Readonly<NodeJS.ProcessEnv> = process.env): string {
  return wrapperIn("talpy-den", env);
}

// Where a wrapper may have been put: here, or where it goes without
// XDG_DATA_HOME (set up from a VS Code started another way), or in the folder
// of the first name (claude-status): a status line that names that one is
// pointed at this one when the usage bars are set up again
function wrapperPaths(env: Readonly<NodeJS.ProcessEnv>): string[] {
  const home = { HOME: homeOf(env) };
  return [...new Set([wrapperPath(env), wrapperPath(home), wrapperIn("claude-status", env), wrapperIn("claude-status", home)])];
}

// The wrapper's first comment ("# Talpy Den: keeps a copy…", which VS Code wrote as "# Talpy Den (VS Code): keeps a
// copy…" before the app could write it too, up to the command that removes it, by its title then). Two wrappers that
// differ only there are the same: one written before is up to date
const LABEL = /^# Talpy Den\b[^\n]*\n(?:# [^\n]*\n)*/m;

function sameWrapper(a: string, b: string): boolean {
  return a.replace(LABEL, "") === b.replace(LABEL, "");
}

export function wrapperScript(snippet: string): string {
  return `#!/usr/bin/env bash
# Talpy Den: keeps a copy of the status-line input for the plan
# usage bars, then shows the status line this profile had before, if any (its
# command is the first argument). Remove it with "Talpy Den: Remove Claude's
# Plan Usage Status-Line Snippet".
input=$(cat)
${snippet.trimEnd()}
if [ -n "\${1:-}" ]; then
  printf '%s' "$input" | bash -c "$1"
fi
`;
}

// The snippet added after the input=$(cat) line, or null if there's none. An
// older copy of it is replaced (the first ones only ran in bash scripts).
export function patchScript(text: string, snippet: string): string | null {
  if (BLOCK.test(text)) return text.replace(BLOCK, () => snippet.trimEnd() + "\n");
  const m = INPUT_LINE.exec(text);
  if (!m) return null;
  const at = m.index + m[0].length;
  const line = m[0].endsWith("\n") ? "" : "\n"; // the script's last line, without its newline
  return text.slice(0, at) + line + snippet.trimEnd() + "\n" + text.slice(at);
}

export function unpatchScript(text: string): string {
  return text.replace(BLOCK, "");
}

// "WRAPPER 'previous command'" -> "previous command"; "WRAPPER" -> ""; else null (home: the window's, which ~
// stands for)
export function unwrapCommand(command: string, wrapper: string | string[], home = os.homedir()): string | null {
  const forms = (Array.isArray(wrapper) ? wrapper : [wrapper]).flatMap((w) => [w, shellQuote(w), w.replace(home, "~")]);
  for (const w of forms) {
    if (command === w) return "";
    if (command.startsWith(w + " ")) {
      const rest = command.slice(w.length + 1).trim();
      if (rest.startsWith("'") && rest.endsWith("'")) return rest.slice(1, -1).replace(/'"'"'/g, "'");
      return rest;
    }
  }
  return null;
}

// The status line's own script, if its command runs one (home: the window's, which ~ and $HOME stand for)
export function scriptOf(command: string, home = os.homedir()): string | null {
  for (const word of command.split(/\s+/)) {
    const w = expandHome(word.replace(/^["']|["']$/g, "").replace(/^\$\{?HOME\}?(?=\/)/, home), home);
    if (w.endsWith(".sh") && fs.existsSync(w)) return fs.realpathSync(w);
  }
  return null;
}

// The file a link leads to (also a dangling one), so that a settings.json that
// is a link stays one, and profiles that link one file share one change
function throughLinks(file: string): string {
  let f = file;
  for (let i = 0; i < 20; i++) {
    try {
      return fs.realpathSync(f);
    } catch {
      try {
        if (!fs.lstatSync(f).isSymbolicLink()) return f;
        f = path.resolve(path.dirname(f), fs.readlinkSync(f));
      } catch {
        return f;
      }
    }
  }
  return f;
}

function readJson(file: string): Record<string, any> | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : null;
  }
}

function indentOf(text: string): number {
  const m = /\n( +)"/.exec(text);
  return m ? m[1].length : 2;
}

function withStatusLine(file: string, before: string, command: string | null): string {
  const data = before ? JSON.parse(before) : {};
  if (command === null) delete data.statusLine;
  else data.statusLine = { ...(data.statusLine ?? {}), type: "command", command };
  return JSON.stringify(data, null, indentOf(before)) + "\n";
}

// What adding (or removing) the snippet would change, profile by profile; env: the window's environment
// (HostServices.environment.variables), whose HOME, XDG_DATA_HOME and CLAUDE_CONFIG_DIR say where its profiles and
// the wrapper are, also in a core that serves windows of another environment than its own
export function plan(snippet: string, remove: boolean, settings: Settings, env: Readonly<NodeJS.ProcessEnv>): { changes: Change[]; notes: string[] } {
  const changes = new Map<string, Change>();
  const notes: string[] = [];
  const home = homeOf(env);
  const wrapper = wrapperPath(env);
  const wrappers = wrapperPaths(env);
  const wantWrapper = (): void => {
    // the wrapper that runs: written (or brought up to date) before any
    // status line points at it
    if (changes.has(wrapper)) return;
    const existing = fs.existsSync(wrapper) ? fs.readFileSync(wrapper, "utf8") : "";
    const after = wrapperScript(snippet);
    if (!sameWrapper(existing, after)) changes.set(wrapper, { file: wrapper, before: existing, after, why: "the wrapper script", mode: 0o755 });
  };
  for (const dir of profileDirs(settings, home)) {
    const label = dir.replace(home, "~");
    const settingsFile = throughLinks(path.join(dir, "settings.json"));
    if (changes.has(settingsFile)) continue; // shared with a profile planned already
    const settings = readJson(settingsFile);
    if (settings === null) {
      notes.push(`${label}: settings.json isn't valid JSON; left alone.`);
      continue;
    }
    const before = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, "utf8") : "";
    const command: string = typeof settings.statusLine?.command === "string" ? settings.statusLine.command.trim() : "";
    const previous = command ? unwrapCommand(command, wrappers, home) : null;
    if (remove) {
      if (previous !== null) {
        changes.set(settingsFile, {
          file: settingsFile,
          before,
          after: withStatusLine(settingsFile, before, previous || null),
          why: `${label}: ${previous ? "back to the previous status line" : "no status line again"}`,
        });
        continue;
      }
      const script = command ? scriptOf(command, home) : null;
      if (script && !changes.has(script)) {
        const text = fs.readFileSync(script, "utf8");
        if (BLOCK.test(text))
          changes.set(script, { file: script, before: text, after: unpatchScript(text), why: `${label}: snippet removed from its status line` });
      }
      continue;
    }
    if (previous !== null) {
      if (unwrapCommand(command, wrapper, home) === null) {
        // set up with the wrapper somewhere else: point it at this one
        changes.set(settingsFile, {
          file: settingsFile,
          before,
          after: withStatusLine(settingsFile, before, previous ? `${shellQuote(wrapper)} ${shellQuote(previous)}` : shellQuote(wrapper)),
          why: `${label}: its status line's wrapper moved`,
        });
      } else notes.push(`${label}: already set up.`);
      wantWrapper(); // gone, or from an older snippet: written again
      continue;
    }
    const script = command ? scriptOf(command, home) : null;
    if (script) {
      if (changes.has(script)) continue; // a script shared by several profiles is patched once
      const text = fs.readFileSync(script, "utf8");
      const patched = patchScript(text, snippet);
      if (patched === text) {
        notes.push(`${label}: already set up.`);
        continue;
      }
      if (patched !== null) {
        const why = BLOCK.test(text) ? "snippet in its status-line script updated" : "snippet added to its status-line script";
        changes.set(script, { file: script, before: text, after: patched, why: `${label}: ${why}` });
        continue;
      }
    }
    const newCommand = command ? `${shellQuote(wrapper)} ${shellQuote(command)}` : shellQuote(wrapper);
    changes.set(settingsFile, {
      file: settingsFile,
      before,
      after: withStatusLine(settingsFile, before, newCommand),
      why: command ? `${label}: status line wrapped (it keeps showing the same)` : `${label}: a status line that only saves the usage (shows nothing)`,
    });
    wantWrapper();
  }
  // the wrapper first: a status line must never point at a script not written yet
  const ordered = [...changes.values()].sort((a, b) => Number(b.file === wrapper) - Number(a.file === wrapper));
  return { changes: ordered, notes };
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// Each file is written next to itself, then moved over it in one step: Claude
// may run a status-line script (or read settings.json) at any moment
export function apply(changes: Change[]): void {
  for (const c of changes) {
    fs.mkdirSync(path.dirname(c.file), { recursive: true });
    let mode = c.mode;
    if (c.before) {
      fs.copyFileSync(c.file, `${c.file}.bak.${stamp()}`);
      mode ??= fs.statSync(c.file).mode & 0o7777;
    }
    const tmp = path.join(path.dirname(c.file), `.${path.basename(c.file)}.${process.pid}.tmp`);
    try {
      fs.writeFileSync(tmp, c.after, { mode: mode ?? 0o644 });
      if (mode !== undefined) fs.chmodSync(tmp, mode);
      fs.renameSync(tmp, c.file);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }
}
