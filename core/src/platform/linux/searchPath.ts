// Where a program named without a folder is looked for: PATH's absolute folders, and no other. An empty entry (a
// trailing ":", a "::") or a relative one ("bin") would mean the working folder, wherever that is (VS Code's, started
// in a cloned repo; a chat's), so a program of that name there would run instead: they're left out, both when Talpy
// Den looks for a program (onPath) and in the PATH what it starts gets (absolutePath: Node looks a program up in it,
// and so do the Python helpers, Claude Code and the agents for theirs). An entry that begins with ~ (~ alone, or ~/…:
// a PATH set in quotes in ~/.profile) is the home folder's, as bash reads it as it looks a command up: kept so. A
// terminal VS Code opens for a chat isn't given this PATH: its command runs in your own shell, on your own PATH.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** PATH as the C library has it when PATH isn't set: what's left when no folder of a PATH is absolute (never "": an
 * empty PATH is one empty entry, the working folder) */
export const FALLBACK_PATH = "/usr/bin:/bin";

/** searchPath's absolute folders, in order, one that begins with ~ or ~/ in home (an absolute HOME, else the user's
 * home folder); FALLBACK_PATH when it has none */
export function absolutePath(searchPath: string | undefined, home?: string): string {
  const dirs: string[] = [];
  for (const dir of (searchPath ?? "").split(path.delimiter)) {
    if (path.isAbsolute(dir)) dirs.push(dir);
    else if (dir === "~" || dir.startsWith("~/")) dirs.push(path.join(home && path.isAbsolute(home) ? home : os.homedir(), dir.slice(1)));
  }
  return dirs.length ? dirs.join(path.delimiter) : FALLBACK_PATH;
}

/** An executable file named name in one of searchPath's absolute folders, or undefined */
export function onPath(name: string, searchPath: string): string | undefined {
  for (const dir of searchPath.split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      }
    } catch {
      // (not there, or not executable: the next)
    }
  }
  return undefined;
}
