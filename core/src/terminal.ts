// What a chat's terminal needs that asks nothing of VS Code: where it runs, the
// command line it runs there, the text pasted into it, and the processes here
// that are its ancestors or show a background job.

import * as fs from "node:fs";
import * as path from "node:path";
import { attachCommandLine } from "./agents/claudeCode/backend";
import { controlOptions } from "./agents/claudeCode/sshControl";
import type { TerminalHandle } from "./ports";
import { containerOf, shellQuote } from "./shared/model";

export type Place = { kind: "local" } | { kind: "windowHost" } | { kind: "ssh"; host: string };

// The same connection sharing as remote.py, without batch mode: ssh may ask
// for a password or a host key in the terminal. Like remote.py, it leaves out
// the host's own RemoteCommand and port forwards, and has sh run the command
// (it's POSIX shell; the login shell there may be csh or fish). env: the
// window's environment (where the shared connections are: controlDir);
// forwarding false (an agent's sign-in): no SSH agent and no X11 forwarded,
// whatever ~/.ssh/config says (remote.py's ssh_options)
export function sshCommand(host: string, command: string, env: Readonly<NodeJS.ProcessEnv>, forwarding = true): string {
  const opts = [...controlOptions(env), "-o", "ServerAliveInterval=10", "-o", "RemoteCommand=none", "-o", "ClearAllForwardings=yes"];
  if (!forwarding) opts.push("-o", "ForwardX11=no", "-o", "ForwardAgent=no");
  return ["ssh", ...opts, "-t", host, posixCommand(command)].map(shellQuote).join(" ");
}

// What every login shell (sh, bash, zsh, fish, csh, tcsh) leaves as it is in
// a single-quoted word, and sh in a double-quoted one (not {: a Mac's sh,
// bash 3.2, makes two commands of the {a,b} in posixCommand's)
const POSIX_PLAIN = /^[A-Za-z0-9 +,\-./:;=?@_^~#&|<>()[\]}*]$/;

// command for the host's login shell, run by sh (remote.py's posix): fish
// and csh read a single-quoted word their own way (fish: a backslash before
// another or a '; csh: no newline, !history), so it goes as one word with
// none of that in it: sh's printf makes the other characters from octal escapes
export function posixCommand(command: string): string {
  const bytes = [...Buffer.from(command, "utf8")];
  const plain = (b: number, i: number) => POSIX_PLAIN.test(String.fromCharCode(b)) && (i > 0 || b !== 0x2d);
  if (bytes.every(plain)) return "sh -c " + shellQuote(command);
  const escaped = bytes.map((b, i) => (plain(b, i) ? String.fromCharCode(b) : "\\" + b.toString(8).padStart(3, "0"))).join("");
  return "sh -c " + shellQuote(`eval "$(printf "${escaped}")"`);
}

// What a terminal runs for a command at place: the command itself (this
// computer, or the window's host: its terminal starts there), remote.py
// --attach for a container (run by python with the backend in codeDir: the
// engine's exec, over ssh -t for one on an SSH host), ssh -t for an SSH host
// (sshCommand; env: the window's environment). forwarding false (an agent's
// sign-in): an ssh there forwards no SSH agent and no X11 (--attach-agent)
export function terminalLine(place: Place, command: string, python: string, codeDir: string, env: Readonly<NodeJS.ProcessEnv>, forwarding = true): string {
  if (place.kind !== "ssh") return command;
  return containerOf(place.host) ? attachCommandLine(python, codeDir, place.host, command, forwarding) : sshCommand(place.host, command, env, forwarding);
}

// Text typed into a chat's terminal as one paste (Claude takes it in as
// one): nothing in it can end the paste early and press keys (an ESC[201~
// in a plan's line, then Ctrl+C and a !command), so its control characters
// are left out, but tabs and new lines (a CR is one); as pane.py's as_typed
export function asPaste(text: string): string {
  return `\x1b[200~${text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")}\x1b[201~`;
}

// Your words typed into the terminal a chat's Claude (process pid) runs in: one paste, then Enter. Its session file is
// read again right before each, since the last check may not know yet that it asks something: the Enter would pick the
// Yes of a dialog that came up meanwhile. "asks": it asks something now, nothing typed; "pasted": it came to ask right
// after the paste, so the words wait in its prompt, as pane.py tmux_type leaves them. dirs: the sessions folders
// (sessionDirs)
export async function typeInto(terminal: Pick<TerminalHandle, "sendText">, pid: number, text: string, dirs: string[]): Promise<"sent" | "asks" | "pasted"> {
  if (asksNow(pid, dirs)) return "asks";
  terminal.sendText(asPaste(text), false);
  await new Promise((r) => setTimeout(r, 300));
  if (asksNow(pid, dirs)) return "pasted";
  terminal.sendText("\r", false);
  return "sent";
}

// Whether the chat of Claude process pid asks something now, by its session file as it is (sessions/<pid>.json in
// one of dirs): a few small reads
function asksNow(pid: number, dirs: string[]): boolean {
  for (const dir of dirs) {
    let entry: unknown;
    try {
      entry = JSON.parse(fs.readFileSync(path.join(dir, `${pid}.json`), "utf8"));
    } catch {
      continue;
    }
    return !!entry && typeof entry === "object" && (entry as { status?: unknown }).status === "waiting";
  }
  return false;
}

// Parent of a process here, from /proc (Linux); null when unknown
export function parentPid(pid: number): number | null {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    // pid (comm) state ppid …; comm may hold spaces and parentheses
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ppid = Number(fields[1]);
    return Number.isInteger(ppid) && ppid > 0 ? ppid : null;
  } catch {
    return null;
  }
}

export function localAncestors(pid: number): Set<number> {
  const out = new Set<number>();
  for (let p: number | null = pid; p && p > 1 && !out.has(p) && out.size < 64; p = parentPid(p)) out.add(p);
  return out;
}

// The `claude attach <jobId>` processes here: terminals showing that
// background job (jump.py's attach_clients)
export function attachClients(jobId: string, procDir = "/proc"): number[] {
  const out: number[] = [];
  let entries: string[];
  try {
    entries = fs.readdirSync(procDir);
  } catch {
    return out; // not Linux
  }
  for (const p of entries) {
    if (!/^\d+$/.test(p)) continue;
    try {
      if (fs.readFileSync(`${procDir}/${p}/comm`, "utf8").trim() !== "claude") continue;
      const argv = fs.readFileSync(`${procDir}/${p}/cmdline`, "utf8").split("\0");
      if (argv[1] === "attach" && argv[2] === jobId) out.push(Number(p));
    } catch {
      // gone, or not ours to read
    }
  }
  return out;
}
