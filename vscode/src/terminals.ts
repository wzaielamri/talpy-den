// VS Code terminals for chats: on this computer, on the host this window is
// connected to (Remote-SSH) or in its container (Dev Containers), on another
// host through ssh -t, or in another container (remote.py --attach: the
// engine's exec, over ssh -t for one on an SSH host). The extension
// runs on this computer even in a Remote-SSH window ("extensionKind": ["ui"]):
// a terminal created with a file: cwd runs here, one without a cwd runs on
// the window's host.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { attachCommandLine } from "../../core/src/agents/claudeCode/backend";
import { controlOptions } from "../../core/src/agents/claudeCode/sshControl";
import type { Event } from "../../core/src/events";
import type { HostServices } from "../../core/src/host";
import type { TerminalHandle, TerminalPort } from "../../core/src/ports";
import { settingsOf } from "../../core/src/settings";
import { containerOf, shellQuote } from "../../core/src/shared/model";
import type { Place } from "../../core/src/terminal";

// The same connection sharing as remote.py, without batch mode: ssh may ask
// for a password or a host key in the terminal. Like remote.py, it leaves out
// the host's own RemoteCommand and port forwards, and has sh run the command
// (it's POSIX shell; the login shell there may be csh or fish). env: the
// window's environment (where the shared connections are: controlDir)
export function sshCommand(host: string, command: string, env: Readonly<NodeJS.ProcessEnv>): string {
  const opts = [...controlOptions(env), "-o", "ServerAliveInterval=10", "-o", "RemoteCommand=none", "-o", "ClearAllForwardings=yes"];
  return ["ssh", ...opts, "-t", host, posixCommand(command)].map(shellQuote).join(" ");
}

// What every login shell (sh, bash, zsh, fish, csh, tcsh) leaves as it is in
// a single-quoted word, and sh in a double-quoted one
const POSIX_PLAIN = /^[A-Za-z0-9 +,\-./:;=?@_^~#&|<>()[\]{}*]$/;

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

const JUST_STARTED_MS = 10000; // a second click this soon shows the terminal the first one opened
const UNLISTED_MS = 120000; // ... a chat's on the window's host at most this long while its checks fail

function hasChildren(pid: number): boolean {
  try {
    for (const task of fs.readdirSync(`/proc/${pid}/task`)) {
      if (fs.readFileSync(`/proc/${pid}/task/${task}/children`, "utf8").trim()) return true;
    }
  } catch {
    // not Linux, or gone
  }
  return false;
}

// The widgets' link to a chat's terminal (jump.py's TERMINAL_LINK):
// vscode://wzaielamri.talpy-den/terminal?pid=<the process the terminal
// started>[&host=<the SSH host it runs on, for a Remote-SSH window>]. VS Code
// itself can't show one of its terminals from outside, nor bring the panel
// back once you closed it.
export interface TerminalLink {
  pid: number;
  host?: string;
}

export function terminalLinkOf(uri: { path: string; query: string }): TerminalLink | null {
  if (uri.path.replace(/\/+$/, "") !== "/terminal") return null;
  const q = new URLSearchParams(uri.query);
  const pid = Number(q.get("pid"));
  if (!/^\d+$/.test(q.get("pid") ?? "") || !Number.isSafeInteger(pid) || pid <= 1) return null;
  const host = q.get("host");
  return host ? { pid, host } : { pid };
}

export class Terminals implements vscode.Disposable, TerminalPort {
  private local = new WeakSet<vscode.Terminal>(); // the ones made here on this computer
  private byKey = new Map<string, vscode.Terminal>();
  private startedAt = new WeakMap<vscode.Terminal, number>();
  private chatHost = new WeakMap<vscode.Terminal, string>(); // a chat's on the window's host: that host
  private subscription: vscode.Disposable;

  // host: the window's (its environment; its settings' Python, which runs the backend's remote.py --attach for
  // a container's terminal); codeDir: the backend's folder (<extension>/vendor/code)
  constructor(
    private readonly host: HostServices,
    private readonly codeDir: string,
  ) {
    this.subscription = vscode.window.onDidCloseTerminal((t) => {
      for (const [k, v] of this.byKey) if (v === t) this.byKey.delete(k);
    });
  }

  dispose(): void {
    this.subscription.dispose();
  }

  // A terminal of the window closed, by you or as its shell ended: any, not only those made here (a window across
  // the connection forgets the handle it gave then)
  readonly onDidClose: Event<TerminalHandle> = (listener) => vscode.window.onDidCloseTerminal((t) => listener(t));

  private isLocal(t: vscode.Terminal): boolean {
    return !vscode.env.remoteName || this.local.has(t);
  }

  // The terminal of this window that the process runs in (one of its ancestors
  // is the terminal's shell); ancestors are this computer's or the window host's.
  async find(ancestors: Set<number>, onWindowHost: boolean): Promise<TerminalHandle | undefined> {
    if (!ancestors.size) return undefined;
    for (const t of vscode.window.terminals) {
      if (t.exitStatus) continue;
      if (this.isLocal(t) === onWindowHost) continue;
      const pid = await t.processId;
      if (pid && ancestors.has(pid)) return t;
    }
    return undefined;
  }

  // Show the terminal a widget's link names (windowHost: the host this window
  // is connected to, if known); false when this window has none such
  async showLinked(link: TerminalLink, windowHost: string | undefined): Promise<boolean> {
    if (link.host && windowHost && link.host !== windowHost) return false;
    const t = await this.find(new Set([link.pid]), !!link.host);
    t?.show();
    return !!t;
  }

  // Run command in a new terminal, or show the one still running it for key
  // (a local terminal whose command hasn't finished: its shell has a child).
  // private: VS Code doesn't keep it (a login: its screen isn't saved for
  // restoring the terminal after a reload, nor the terminal restored).
  // chatOn: the window's host, for a chat that runs there: the terminal
  // counts as running it until that host's next check has answered (until
  // then the chat's row doesn't say it runs, nor finds this terminal: a
  // second click would start it again next to the first); chatOnCheckedAt:
  // when that host's last check that answered started, as the click came (a
  // key names the chat's host: a second click's is the first's)
  async run(key: string, name: string, command: string, place: Place,
            opts: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number } = {}): Promise<TerminalHandle> {
    const existing = this.byKey.get(key);
    if (existing && !existing.exitStatus) {
      // just opened (its command may not have started yet, and a host's can't
      // be looked at), a chat on the window's host no check has listed yet
      // (one that started once the chat had its time to start), or here and
      // still running its command
      const started = this.startedAt.get(existing) ?? 0;
      const host = this.chatHost.get(existing);
      const unlisted = !!host && Date.now() - started < UNLISTED_MS && !((opts.chatOnCheckedAt ?? -1) >= started + JUST_STARTED_MS);
      const fresh = Date.now() - started < JUST_STARTED_MS || unlisted;
      const pid = fresh || !this.local.has(existing) ? undefined : await existing.processId;
      if (fresh || (pid && hasChildren(pid))) {
        existing.show();
        return existing;
      }
    }
    const line = place.kind !== "ssh" ? command
      : containerOf(place.host) ? attachCommandLine(settingsOf(this.host).python(), this.codeDir, place.host, command)
      : sshCommand(place.host, command, this.host.environment.variables);
    // Ctrl+C belongs to Claude, not to the wrapper; the shell stays afterwards.
    const script = `trap : INT; ${line}; exec "\${SHELL:-/bin/sh}"`;
    const options: vscode.TerminalOptions = {
      name: `Claude: ${name}`.slice(0, 48),
      iconPath: new vscode.ThemeIcon("sparkle"),
      shellPath: "/bin/sh",
      shellArgs: ["-c", script],
      ...(opts.private ? { isTransient: true } : {}),
    };
    if (place.kind !== "windowHost") options.cwd = vscode.Uri.file(os.homedir());
    const t = vscode.window.createTerminal(options);
    if (place.kind !== "windowHost") this.local.add(t);
    else if (opts.chatOn) this.chatHost.set(t, opts.chatOn);
    this.byKey.set(key, t);
    this.startedAt.set(t, Date.now());
    t.show();
    return t;
  }
}
