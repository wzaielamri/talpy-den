// Chats in your desktop's terminal app, as the Plasma widget opens them (jump.py --run-in-terminal: Konsole, or the
// terminal you picked; GNOME's on GNOME), for a window with no terminals of its own: the app's. Each run is a
// terminal window of its own, its line what VS Code's terminal would run for the place (terminal.ts terminalLine):
// the command here, ssh -t for an SSH host, remote.py --attach for a container. Once open, the window is the
// desktop's: Talpy Den can't find it again, bring it up or type in it. A chat it runs is found as any chat in a
// terminal outside a VS Code window is: jump.py raises the window it's in (actions' openSystem).

import type { Backend } from "../../agents/claudeCode/backend";
import type { Disposable, Event } from "../../events";
import type { HostServices } from "../../host";
import type { TerminalHandle, TerminalPort } from "../../ports";
import { settingsOf } from "../../settings";
import { type Place, terminalLine } from "../../terminal";

// A second run of one key this soon gives the first one's terminal, not a second one (VS Code's JUST_STARTED_MS:
// a double click starts a chat once); a chat's on a host (chatOn), until a check of that host has listed it, at most
// this long (VS Code's UNLISTED_MS: until then the chat's row doesn't say it runs, and a second click would start it
// again next to the first)
const JUST_STARTED_MS = 10000;
const UNLISTED_MS = 120000;

const NEVER: Event<TerminalHandle> = () => ({ dispose: () => undefined });

// A terminal window the desktop opened: nothing of it reaches Talpy Den's hands again (said once in the log, the
// first time it's asked to come up or take text)
class DesktopTerminal implements TerminalHandle {
  private said = false;

  constructor(private readonly host: HostServices, private readonly name: string) {}

  show(): void {
    this.say();
  }

  sendText(_text: string, _addNewLine: boolean): void {
    this.say();
  }

  private say(): void {
    if (this.said) return;
    this.said = true;
    this.host.log.info(`The terminal of “${this.name}” is the desktop's, which takes no text from Talpy Den and isn't brought up from here`);
  }
}

// A run of the last moments: when it started, the host of the chat it runs (chatOn), its terminal or the run on its way
interface Recent { at: number; chatOn?: string; terminal: Promise<TerminalHandle> }

export class DesktopTerminals implements TerminalPort, Disposable {
  private recent = new Map<string, Recent>(); // (by key)

  // host: the app's window (its environment; its settings' Python, which runs the backend's remote.py --attach for
  // a container's terminal); backend: its jump.py opens the terminal; codeDir: the backend's folder
  constructor(
    private readonly host: HostServices,
    private readonly backend: Backend,
    private readonly codeDir: string,
  ) {}

  // The app has no terminals of its own: a chat's is never one of its windows (the core then raises the chat's own
  // window, as with openIn "system")
  async find(_ancestors: Set<number>, _onWindowHost: boolean): Promise<TerminalHandle | undefined> {
    return undefined;
  }

  // command in a new terminal window of the desktop's, in your home (as VS Code's starts there), for place. A run of
  // the same key gives that one's terminal, as VS Code's run does: one just started (its command may not have
  // started yet), or one of a chat on a host (chatOn) that no check of that host has listed yet, a check that started
  // once the chat had its time to start (chatOnCheckedAt: when the host's last check that answered started, as this
  // click came). Rejects with jump.py's message when none opened (no terminal app). (private: VS Code's terminal
  // list, which the desktop doesn't keep)
  run(key: string, name: string, command: string, place: Place,
      opts: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number; agent?: string } = {}): Promise<TerminalHandle> {
    const now = Date.now();
    for (const [k, r] of this.recent) if (now - r.at >= (r.chatOn ? UNLISTED_MS : JUST_STARTED_MS)) this.recent.delete(k);
    const just = this.recent.get(key);
    if (just) {
      const unlisted = !!just.chatOn && !((opts.chatOnCheckedAt ?? -1) >= just.at + JUST_STARTED_MS);
      if (now - just.at < JUST_STARTED_MS || unlisted) return just.terminal;
    }
    const line = terminalLine(place, command, settingsOf(this.host).python(), this.codeDir, this.host.environment.variables);
    const terminal = this.backend.action("jump.py", [], undefined, { "--run-in-terminal": line }).then((answer) => {
      if (!answer.ok) throw new Error(answer.message || "No terminal found to run it in");
      return new DesktopTerminal(this.host, name) as TerminalHandle;
    });
    const run: Recent = { at: now, chatOn: opts.chatOn, terminal };
    this.recent.set(key, run);
    // (one that didn't open isn't one: a click again tries again)
    terminal.catch(() => {
      if (this.recent.get(key) === run) this.recent.delete(key);
    });
    return terminal;
  }

  // Never: a window of the desktop's isn't watched
  readonly onDidClose: Event<TerminalHandle> = NEVER;

  dispose(): void {
    this.recent.clear();
  }
}
