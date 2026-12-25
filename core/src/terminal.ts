// What a chat's terminal needs that asks nothing of VS Code: where it runs, the
// command line it runs there, the text pasted into it, and the processes here
// that are its ancestors or show a background job.

import * as fs from "node:fs";
import * as path from "node:path";
import { attachCommandLine, runProcess } from "./agents/claudeCode/backend";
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

// command for sh, with none but those characters in it: sh's printf makes the
// others from octal escapes
export function spelled(command: string): string {
  const bytes = [...Buffer.from(command, "utf8")];
  const plain = (b: number, i: number) => POSIX_PLAIN.test(String.fromCharCode(b)) && (i > 0 || b !== 0x2d);
  if (bytes.every(plain)) return command;
  return `eval "$(printf "${bytes.map((b, i) => (plain(b, i) ? String.fromCharCode(b) : "\\" + b.toString(8).padStart(3, "0"))).join("")}")"`;
}

// command for the host's login shell, run by sh (remote.py's posix): fish
// and csh read a single-quoted word their own way (fish: a backslash before
// another or a '; csh: no newline, !history), so it goes as one word with
// none of that in it (spelled)
export function posixCommand(command: string): string {
  return "sh -c " + shellQuote(spelled(command));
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

// Text typed into the terminal a chat's Claude runs in, as one paste (Claude takes it in as one): nothing in it can
// end the paste early and press keys (an ESC[201~ in a plan's line, then Ctrl+C and a !command), so its control
// characters are left out, but tabs and new lines (a CR is one); as pane.py's as_typed. A command's name alone gets a
// blank and a new line behind it, as pane.py's COMMAND_ALONE: they close Claude's list of commands, where an Enter
// runs what's marked, another command where Claude doesn't know that very name. (The new line is a key behind the paste:
// in a window of 10 rows or less Claude takes a paste of two lines for a text to read. Alt+Enter, as VS Code makes an
// Enter of a "\n"; twice, as pane.py's NEW_LINE.) So does a backslash at the end get a blank: Claude takes the Enter
// behind one for a new line
export function asPaste(text: string): string {
  const typed = text.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\\$/, "\\ ");
  const alone = /^\/\S*\s*$/.test(typed);
  return `\x1b[200~${alone ? typed.trimEnd() + " " : typed}\x1b[201~${alone ? "\x1b\r\x1b\r" : ""}`;
}

// (pane.py's words: ASKING, ASKS_FIRST, SHELL_ALONE, UNSENT, SUSPENDED, IN_EDITOR)
export const ASKING = "It's asking you something: answer that first";
const ASKS_FIRST = "It's asking you something now, and your message waits in its prompt, unsent: send or clear it at your computer, then answer";
const SHELL_ALONE = "Write the command behind the !";
const SUSPENDED = "Claude is suspended in its terminal: bring it back with fg at your computer first";
const IN_EDITOR = "Its prompt is open in an editor: close that at your computer first";

// Your words typed into the terminal a chat's Claude (process pid) runs in: one paste, then Enter. Its session file is
// read again right before each, since the last check may not know yet that it asks something: the Enter would pick the
// Yes of a dialog that came up meanwhile; and whether Claude has its terminal's keys (keysElsewhere). why: what kept
// them ("": they're sent); where that came up right after the paste (pasted), they wait in its prompt, as pane.py
// tmux_type leaves them. dirs: the sessions folders (sessionDirs)
export async function typeInto(terminal: Pick<TerminalHandle, "sendText">, pid: number, text: string, dirs: string[]): Promise<{ pasted: boolean; why: string }> {
  const kept = async () => {
    const away = await keysElsewhere(pid);
    return asksNow(pid, dirs) ? ASKING : away;
  };
  let why = text.trim() === "!" ? SHELL_ALONE : await kept();
  if (why) return { pasted: false, why };
  terminal.sendText(asPaste(text), false);
  await new Promise((r) => setTimeout(r, 300));
  why = await kept();
  if (!why) terminal.sendText("\r", false);
  return { pasted: true, why: why === ASKING ? ASKS_FIRST : why ? `${why}. Your message waits in its prompt, unsent` : "" };
}

// Why what's typed into the terminal of a chat's Claude (process pid) doesn't reach Claude now, or null: it's suspended
// (Ctrl+Z: the shell gets it, and runs a message line by line), or its prompt is open in an editor (Ctrl+G: a child of
// Claude's with its terminal), as pane.py's keys_elsewhere. From /proc (Linux); where there's none, by ps, the first alone
export async function keysElsewhere(pid: number, procDir = "/proc"): Promise<string | null> {
  if (!read(`${procDir}/self/stat`)) {
    const { stdout } = await runProcess("ps", ["-o", "stat=", "-p", `${pid}`], { timeoutMs: 2000 });
    return stdout.trim() && !stdout.includes("+") ? SUSPENDED : null; // (+: its terminal's keys are its)
  }
  const file = (name: string) => read(`${procDir}/${name}`);
  const terminalOf = (p: number | string) => /^\/dev\/(?!null$).*/.exec(tried(() => fs.readlinkSync(`${procDir}/${p}/fd/0`)))?.[0];
  const [state, , group, , , front] = statOf(pid, procDir);
  if (state === "T" && front && front !== "-1" && front !== group) return SUSPENDED;
  const terminal = terminalOf(pid);
  const threads = tried(() => fs.readdirSync(`${procDir}/${pid}/task`).join(" ")).split(" ");
  const children = threads.flatMap((t) => file(`${pid}/task/${t}/children`).split(" "));
  return terminal && children.some((child) => terminalOf(child) === terminal) ? IN_EDITOR : null;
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
    return (entry as { status?: unknown } | null)?.status === "waiting";
  }
  return false;
}

// What a read gives, "" where it can't be read
function tried(from: () => string): string {
  try {
    return from();
  } catch {
    return "";
  }
}

const read = (file: string) => tried(() => fs.readFileSync(file, "utf8"));

// What /proc (Linux) says of a process here: its state, its parent, its group, … (nothing where it's gone)
function statOf(pid: number, procDir: string): string[] {
  const stat = read(`${procDir}/${pid}/stat`);
  return stat.slice(stat.lastIndexOf(")") + 2).split(" "); // pid (comm) state ppid …; comm may hold spaces and parentheses
}

export function localAncestors(pid: number): Set<number> {
  const out = new Set<number>();
  for (let p = pid; p > 1 && !out.has(p) && out.size < 64; p = Number(statOf(p, "/proc")[1])) out.add(p);
  return out;
}

// The `claude attach <jobId>` processes here: terminals showing that
// background job (jump.py's attach_clients)
export function attachClients(jobId: string, procDir = "/proc"): number[] {
  return tried(() => fs.readdirSync(procDir).join(" ")).split(" ").filter((p) => {
    if (!/^\d+$/.test(p) || read(`${procDir}/${p}/comm`).trim() !== "claude") return false;
    const argv = read(`${procDir}/${p}/cmdline`).split("\0");
    return argv[1] === "attach" && argv[2] === jobId;
  }).map(Number);
}
