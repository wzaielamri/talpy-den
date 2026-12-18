// A coding agent that isn't installed on a machine, set up where you meet it (New chat, the Agents page): Install…
// opens a terminal on that machine (this computer, an SSH host or a container) with its maker's install command
// (installs.ts), shown first and run only when you press Enter there (closing the window cancels it); the words its
// ways in show. Talpy Den itself downloads nothing here: the command is the maker's, run by your Enter. The terminal's
// line is made of fixed strings alone (the table's command, words of Talpy Den's own): nothing a page, a setting or an
// agent says goes into it. A host's runs over ssh with no agent or X forwarding, a container's through its engine's
// exec, as a sign-in's terminal does (signIn.ts).

import type { TerminalPort } from "../../ports";
import { hostWhere, shellQuote } from "../../shared/model";
import type { Place } from "../../terminal";
import { staleFound } from "./find";
import { installCommandOf, type InstallCommand } from "./installs";
import { AGENT_DIRS, AGENT_PATH, LOGIN_PATH, machineOf } from "./machine";

// What an install's terminal asks of the window's actions: where a machine's terminal runs (place) and the line for an
// SSH host's or a container's (sshLine: terminal.ts terminalLine's, without forwarding); this window's terminals
export interface InstallPorts {
  place(host?: string): Place;
  sshLine(place: Place, command: string): string;
  terminals: Pick<TerminalPort, "run">;
}

// (a machine's words in the terminal's line only where they're plain: else none)
const PLAIN = /^[A-Za-z0-9 ._@:+-]{1,120}$/;

/** The sh that shows an install command, then runs it only once Enter is pressed (no answer, as when the window
 * closes: it doesn't run). where: "on this computer", "on lab" (left out unless plain) */
export function installScript(name: string, entry: InstallCommand, where: string): string {
  const said = PLAIN.test(where) ? ` ${where}` : "";
  const shown = ["printf '%s\\n'", shellQuote(`${PLAIN.test(name) ? `${name}'s` : "Its"} install command, from ${entry.source}:`), "''",
                 shellQuote(`  ${entry.command}`), "''"].join(" ");
  return `${shown}; printf '%s' ${shellQuote(`Press Enter to run it${said}, or close this window to cancel. `)}; read -r td_go && { ${entry.command}; }`;
}

/** Where its terminal runs, and its line: this computer's in a subshell, on the PATH an agent's start looks on (your
 * own variables kept); a host's or a container's there, as a sign-in's (AGENT_PATH: no SSH agent's socket, no X
 * display), the window's own host's in a subshell there */
export function installLine(place: Place, script: string, sshLine: (place: Place, command: string) => string): { line: string; at: Place } {
  if (place.kind === "ssh") return { line: sshLine(place, AGENT_PATH + script), at: { kind: "local" } };
  return { line: place.kind === "windowHost" ? `(${AGENT_PATH}${script})` : `(${LOGIN_PATH}${script})`, at: place };
}

/** Install… for an agent (its registry id, or Claude Code's) on a machine (host: an SSH host or a container; none:
 * this computer): its terminal, opened now. The machine's last search is let go of (find.ts staleFound): the next one
 * looks again. "": opened; else why not, in a sentence */
export async function openInstall(p: InstallPorts, id: string, name: string, host?: string): Promise<string> {
  const entry = installCommandOf(id);
  if (!entry) return `Talpy Den has no install command for ${name}.`;
  const where = host ? hostWhere(host) : "on this computer";
  const { line, at } = installLine(p.place(host), installScript(name, entry, where), (pl, c) => p.sshLine(pl, c));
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

/** What Run with npx (or uvx) starts: "Starts Gemini CLI 0.73.0 from the npm registry when the chat starts. Nothing is
 * installed." */
export function runNote(name: string, version: string, kind: string): string {
  return `Starts ${name}${version ? ` ${version}` : ""} from ${kind === "uvx" ? "PyPI" : "the npm registry"} when the chat starts. Nothing is installed.`;
}

/** Where a check looked for bin and didn't find it, in a sentence (find.ts: PATH, then AGENT_DIRS) */
export function lookedText(bin: string, machine: string): string {
  const plain = AGENT_DIRS.filter((d) => !d.includes("fnm") && !d.includes("nvm")).map((d) => `~/${d}`);
  const dirs = `${plain.join(", ")} and the Node folders of fnm and nvm`;
  return machine
    ? `Not found ${hostWhere(machine)}: Talpy Den looked for ${bin} on the PATH ~/.profile sets there, in ${dirs}.`
    : `Not found: Talpy Den looked for ${bin} on its PATH, in ${dirs}.`;
}
