// A coding agent that isn't installed on a machine, set up where you meet it (New Chat, the Agents page): Install…
// opens a terminal on that machine (this computer, an SSH host or a container) with its maker's install command
// (installs.ts), shown first and run only when you press Enter there (closing the window cancels it); the words its
// ways in show. Talpy Den itself downloads nothing here: the command is the maker's, run by your Enter. The terminal's
// line is made of fixed strings alone (the table's command, words of Talpy Den's own; this computer's, Talpy Den's own
// PATH too, quoted): nothing a page, a setting or an agent says goes into it. A host's runs over ssh with no agent or X
// forwarding, a container's through its engine's exec, as a sign-in's terminal does (signIn.ts).

import type { TerminalPort } from "../../ports";
import { hostWhere, shellQuote } from "../../shared/model";
import type { Place } from "../../terminal";
import { SHIM_GLOBS, SHIMMED, staleFound } from "./find";
import { installCommandOf, ownFolderCommand, type InstallCommand } from "./installs";
import { AGENT_DIRS, AGENT_PATH, lineInWindow, LOGIN_PATH, machineOf, ownPath } from "./machine";

// What an install's terminal asks of the window's actions: where a machine's terminal runs (place) and the line for an
// SSH host's or a container's (sshLine: terminal.ts terminalLine's, without forwarding); this window's terminals; the
// PATH Talpy Den looks for an agent on on this computer (path)
export interface InstallPorts {
  place(host?: string): Place;
  sshLine(place: Place, command: string): string;
  terminals: Pick<TerminalPort, "run">;
  path?(): string;
}

// (a machine's words in the terminal's line only where they're plain: else none)
const PLAIN = /^[A-Za-z0-9 ._@:+-]{1,120}$/;

const say = (...lines: string[]) => ["printf '%s\\n'", ...lines.map(shellQuote)].join(" ");

// Sets td_own where npm's global folder isn't this account's to write to (an `npm install -g` there fails: EACCES, as
// with a distribution's npm, whose folder is root's), td_none where there's no npm
const NPM_LOOK =
  'td_can() { td_d=$1; while [ -n "$td_d" ] && [ ! -e "$td_d" ]; do td_d=${td_d%/*}; done; [ -w "${td_d:-/}" ]; }; td_own=; td_none=; ' +
  "if command -v npm >/dev/null 2>&1; then td_p=$(npm config get prefix 2>/dev/null </dev/null); " +
  'case $td_p in /*) td_can "$td_p/lib/node_modules" && td_can "$td_p/bin" || td_own=1;; esac; else td_none=1; fi; ';

// Sets td_at to where bin is now, on the PATH an agent's start looks on ("": nowhere; never VS Code's copilot, which
// isn't the agent: find.ts isShim)
const whereIs = (bin: string) =>
  `td_at=; td_ifs=$IFS; IFS=:; set -f; for td_d in $PATH; do [ -f "$td_d/${bin}" ] && [ -x "$td_d/${bin}" ] || continue; ` +
  (bin === SHIMMED ? `case $(readlink -f "$td_d/${bin}" 2>/dev/null) in ${SHIM_GLOBS.join("|")}) continue;; esac; ` : "") +
  `td_at=$td_d/${bin}; break; done; set +f; IFS=$td_ifs; `;

/** The sh that shows an install command, then runs it only once Enter alone is pressed (anything typed first, or no
 * answer, as when the window closes: it doesn't run), and says how it ended: installed, and where, or not. An npm
 * command goes to ~/.local where npm's global folder isn't yours to write to, said first; no npm there: said, nothing
 * run. where: "on this computer", "on lab" (left out unless plain). there: an SSH host's or a container's own
 * terminal, which stays at a shell there once it ran, as this computer's does here; cancelled, it closes. failed: said
 * too where it didn't install (what works instead). path: this computer's, the PATH Talpy Den looks on there, which
 * ~/.profile's isn't part of: an install into a folder ~/.profile alone puts on the PATH isn't found by Talpy Den, and
 * that's said, with what to do */
export function installScript(name: string, entry: InstallCommand, where: string, o: { there?: boolean; failed?: string; path?: string } = {}): string {
  const plain = PLAIN.test(name);
  const said = PLAIN.test(where) ? ` ${where}` : "";
  const shown = (command: string) => say(`${plain ? `${name}'s` : "Its"} install command, from ${entry.source}:`, "", `  ${command}`, "");
  const own = ownFolderCommand(entry.command);
  const shell = o.there ? `${say("", `This is a shell${said || " there"} now. Type exit to close it.`)}; "\${SHELL:-/bin/sh}"; exit 0; ` : "";
  const ended = "td_s=$?; " + LOGIN_PATH + whereIs(entry.bin) + (o.path === undefined ? "" : `td_put=$td_at; ${ownPath(o.path)}${whereIs(entry.bin)}`) +
    `if [ "$td_s" = 0 ] && [ -n "$td_at" ]; then printf '\\n%s%s\\n' ${shellQuote(plain ? `${name} is installed: ` : "It's installed: ")} "$td_at"; else ` +
    (o.path === undefined ? "" : `if [ "$td_s" = 0 ] && [ -n "$td_put" ]; then printf '\\n%s%s\\n%s\\n' 'The install command finished: ' "$td_put" ` +
      `${shellQuote("Talpy Den doesn't look in that folder. Add it to the PATH your desktop session starts with, then sign out and in again.")}; el`) +
    `if [ "$td_s" = 0 ]; then ${say("", `The install command finished, but Talpy Den doesn't find ${entry.bin}${said}.`)}; ` +
    `else printf '\\n%s\\n' "The install command ended with an error (exit status $td_s)."; fi; ${o.failed ? `${say(o.failed)}; ` : ""}fi; `;
  const run = own ? `if [ -n "$td_own" ]; then ${own}; else ${entry.command}; fi` : entry.command;
  const ask = `printf '%s' ${shellQuote(`Press Enter to run it${said}. Type anything else, or close this window, to cancel. `)}; ` +
    `if IFS= read -r td_go && [ -z "$td_go" ]; then { ${run}; }; ${ended}${shell}fi`;
  if (!own) return `${shown(entry.command)}; ${ask}`;
  return `${NPM_LOOK}if [ -n "$td_none" ]; then ` +
    `${say(`${plain ? `${name}'s` : "Its"} install command needs npm, which comes with Node.js, and npm isn't found${said}. Install Node.js there first.`)}; ${shell}` +
    `else if [ -n "$td_own" ]; then ${shown(own)}; ${say(`Your account can't write to npm's global folder${said}, so this installs it in ~/.local instead.`, "")}; ` +
    `else ${shown(entry.command)}; fi; ${ask}; fi`;
}

/** Where its terminal runs, and its line: this computer's in a subshell, on the PATH an agent's start looks on (your
 * own variables kept); a host's or a container's there, as a sign-in's (AGENT_PATH: no SSH agent's socket, no X
 * display), closed once its shell there is; the window's own host's in the home folder there (lineInWindow) */
export function installLine(place: Place, script: string, sshLine: (place: Place, command: string) => string): { line: string; at: Place } {
  if (place.kind === "ssh") return { line: `${sshLine(place, AGENT_PATH + script)} && exit`, at: { kind: "local" } };
  return { line: place.kind === "windowHost" ? lineInWindow(script) : `(${LOGIN_PATH}${script})`, at: place };
}

// Where an agent's own install fails on a host, what works from here instead: OpenCode's alone (Talpy Den's copy, sent
// from this computer, for your model servers' chats)
const FAILED_THERE: Readonly<Record<string, string>> = {
  opencode: "For your model servers' chats, the Talpy Den app can send a copy of OpenCode from this computer, with no internet needed there: " +
    "Settings > Agents > Model servers > OpenCode.",
};

/** Install… for an agent (its registry id, or Claude Code's) on a machine (host: an SSH host or a container; none:
 * this computer): its terminal, opened now. The machine's last search is let go of (find.ts staleFound): the next one
 * looks again. "": opened; else why not, in a sentence */
export async function openInstall(p: InstallPorts, id: string, name: string, host?: string): Promise<string> {
  const entry = installCommandOf(id);
  if (!entry) return `Talpy Den has no install command for ${name}.`;
  const where = host ? hostWhere(host) : "on this computer";
  const place = p.place(host);
  const failed = host && Object.hasOwn(FAILED_THERE, id) ? FAILED_THERE[id] : undefined;
  const { line, at } = installLine(place, installScript(name, entry, where, {
    there: place.kind === "ssh", failed, ...(place.kind === "local" && p.path ? { path: p.path() } : {}),
  }), (pl, c) => p.sshLine(pl, c));
  try {
    await p.terminals.run(`agent-install|${host ?? ""}|${id}`, "install", line, at, { private: true, agent: name });
  } catch (e) {
    return `Couldn't open a terminal: ${e instanceof Error ? e.message : String(e)}`;
  }
  staleFound(machineOf(host ?? ""));
  return "";
}

/** "Gemini CLI isn't installed on this computer." */
export function notInstalledText(name: string, machine: string): string {
  return `${name} isn't installed ${machine ? hostWhere(machine) : "on this computer"}.`;
}

/** Where a check looked for bin and didn't find it, in a sentence (find.ts: PATH, then AGENT_DIRS) */
export function lookedText(bin: string, machine: string): string {
  const plain = AGENT_DIRS.filter((d) => !d.includes("fnm") && !d.includes("nvm")).map((d) => `~/${d}`);
  const dirs = `${plain.join(", ")} and the Node folders of fnm and nvm`;
  return machine
    ? `Not found ${hostWhere(machine)}: Talpy Den looked for ${bin} on the PATH ~/.profile sets there, in ${dirs}.`
    : `Not found: Talpy Den looked for ${bin} on its PATH, in ${dirs}.`;
}
