// The app's state ($XDG_STATE_HOME/talpy-den/app-state.json): what VS Code keeps in globalState, here in one file
// (HostServices.state's shape). Each write is a temp file renamed over it, so a crash leaves the old one or the new.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export function statePath(env: Readonly<NodeJS.ProcessEnv>): string {
  const base = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : path.join(os.homedir(), ".local", "state");
  return path.join(base, "talpy-den", "app-state.json");
}

// A JSON file as an object: its text (undefined when there is none), and why it isn't one (not JSON, not an object)
export function readObjectFile(file: string): { text: string | undefined; values: Record<string, unknown>; problem: string | null } {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    return { text: undefined, values: {}, problem: missing ? null : `${file} can't be read: ${(error as Error).message}` };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { text, values: parsed as Record<string, unknown>, problem: null };
    return { text, values: {}, problem: `${file} isn't a JSON object` };
  } catch (error) {
    return { text, values: {}, problem: `${file} isn't JSON: ${(error as Error).message}` };
  }
}

// Changes a JSON file whole, as another program may be changing it too: `apply` is given what the file holds now and
// returns what it holds after; the result is written to a temp file in the folder (made 0700 if it isn't there: the
// mode of a folder that exists is left alone; the file is 0600) and renamed over the file. The file is read again
// just before the rename, and when it changed meanwhile `apply` runs again on that, so the window in which another
// writer's change can be lost is the few instructions between that read and the rename. A file that isn't an object
// goes to `whenBroken`, which throws to refuse the write, or returns to have it written over (as an empty one). No
// temp file is left on a failure.
export function updateObjectFile(
  file: string,
  apply: (current: Record<string, unknown>) => Record<string, unknown>,
  whenBroken: (text: string | undefined, problem: string) => void,
): Record<string, unknown> {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    let base = readObjectFile(file);
    for (let tries = 0; ; tries++) {
      if (base.problem !== null) whenBroken(base.text, base.problem);
      const next = apply(base.values);
      fs.writeFileSync(temp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
      const now = readObjectFile(file);
      if (now.text === base.text || tries >= 5) {
        fs.renameSync(temp, file);
        return next;
      }
      base = now;
    }
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch { /* (nothing more to do) */ }
    throw error;
  }
}

// The core is the state file's intended single writer (the app's window processes ask it); an update still reads the
// file and merges its key into what is there, so a second writer's other keys are kept.
export class StateFile {
  private values: Record<string, unknown> = {};
  private reported = false;

  constructor(private readonly file: string, private readonly log: (m: string) => void) {
    const read = readObjectFile(file);
    if (read.problem !== null) log(`state: ${read.problem}; starting with none (a write keeps a copy of it)`);
    else this.values = read.values;
  }

  get<T>(key: string, fallback: T): T {
    return Object.prototype.hasOwnProperty.call(this.values, key) ? (this.values[key] as T) : fallback;
  }

  // undefined removes the key; a failed write leaves the state as it was. A file that isn't JSON is copied to
  // app-state.json.bad-<time> before it's written over, and the copy is logged (once)
  async update(key: string, value: unknown): Promise<void> {
    this.values = updateObjectFile(this.file, (current) => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    }, (text, problem) => {
      if (text === undefined || this.reported) return;
      const copy = `${this.file}.bad-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      fs.writeFileSync(copy, text, { mode: 0o600 });
      this.reported = true;
      this.log(`state: ${problem}; kept a copy as ${copy} and wrote a new file`);
    });
  }

  keys(): readonly string[] {
    return Object.keys(this.values);
  }
}
