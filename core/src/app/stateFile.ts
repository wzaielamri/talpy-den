// The app's state ($XDG_STATE_HOME/talpy-den/app-state.json): what VS Code keeps in globalState, here in one file
// (HostServices.state's shape). Each write is a temp file renamed over it, so a crash leaves the old one or the new.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export function statePath(env: Readonly<NodeJS.ProcessEnv>): string {
  const base = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : path.join(os.homedir(), ".local", "state");
  return path.join(base, "talpy-den", "app-state.json");
}

// Writes a file whole: a temp file in the folder (0700, made if need be) renamed over it, 0600; none is left on a failure
export function writeFileWhole(file: string, text: string): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    fs.writeFileSync(temp, text, { mode: 0o600 });
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch { /* (nothing more to do) */ }
    throw error;
  }
}

export class StateFile {
  private values: Record<string, unknown> = {};

  constructor(private readonly file: string, private readonly log: (m: string) => void) {
    let text: string | undefined;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log(`state: ${file} can't be read: ${(error as Error).message}`);
    }
    if (text === undefined) return;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) this.values = parsed as Record<string, unknown>;
      else log(`state: ${file} isn't a JSON object; starting with none`);
    } catch {
      log(`state: ${file} isn't JSON; starting with none`);
    }
  }

  get<T>(key: string, fallback: T): T {
    return Object.prototype.hasOwnProperty.call(this.values, key) ? (this.values[key] as T) : fallback;
  }

  // undefined removes the key; a failed write leaves the state as it was
  async update(key: string, value: unknown): Promise<void> {
    const next = { ...this.values };
    if (value === undefined) delete next[key];
    else next[key] = value;
    writeFileWhole(this.file, JSON.stringify(next, null, 2) + "\n");
    this.values = next;
  }

  keys(): readonly string[] {
    return Object.keys(this.values);
  }
}
