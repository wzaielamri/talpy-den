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
// a double click starts a chat once)
const JUST_STARTED_MS = 10000;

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

export class DesktopTerminals implements TerminalPort, Disposable {
  // the runs of the last moments, by key: their terminal, or the run on its way
  private recent = new Map<string, { at: number; terminal: Promise<TerminalHandle> }>();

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

  // command in a new terminal window of the desktop's, in your home (as VS Code's starts there), for place; a run
  // of the same key just before gives that one's terminal. Rejects with jump.py's message when none opened (no
  // terminal app). (private, chatOn: VS Code's terminal list and a host's checks; the desktop keeps neither)
  run(key: string, name: string, command: string, place: Place,
      _opts?: { private?: boolean; chatOn?: string; chatOnCheckedAt?: number }): Promise<TerminalHandle> {
    const now = Date.now();
    for (const [k, r] of this.recent) if (now - r.at >= JUST_STARTED_MS) this.recent.delete(k);
    const just = this.recent.get(key);
    if (just) return just.terminal;
    const line = terminalLine(place, command, settingsOf(this.host).python(), this.codeDir, this.host.environment.variables);
    const terminal = this.backend.action("jump.py", ["--run-in-terminal", line]).then((answer) => {
      if (!answer.ok) throw new Error(answer.message || "No terminal found to run it in");
      return new DesktopTerminal(this.host, name) as TerminalHandle;
    });
    const run = { at: now, terminal };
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
