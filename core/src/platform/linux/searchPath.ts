// Where a program named without a folder is looked for: PATH's absolute folders, and no other. An empty entry (a
// trailing ":", a "::") or a relative one ("bin") would mean the working folder, wherever that is (VS Code's, started
// in a cloned repo; a chat's), so a program of that name there would run instead: they're left out, both when Talpy
// Den looks for a program (onPath) and in the PATH what it starts gets (absolutePath: Node looks a program up in it,
// and so do the Python helpers, Claude Code and the agents for theirs). An entry that begins with ~ (~ alone, or ~/…:
// a PATH set in quotes in ~/.profile) is the home folder's, as bash reads it as it looks a command up: kept so, where
// there's an absolute home folder to read it in (HOME's, else the user database's: never a relative one put back). A
// terminal VS Code opens for a chat isn't given this PATH: its command runs in your own shell, on your own PATH.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** PATH as the C library has it when PATH isn't set: what's left when no folder of a PATH is absolute (never "": an
 * empty PATH is one empty entry, the working folder) */
export const FALLBACK_PATH = "/usr/bin:/bin";

/** searchPath's absolute folders, in order, one that begins with ~ or ~/ in home (an absolute HOME, else the user's
 * home folder as the user database has it: userHome; left out when neither is absolute); FALLBACK_PATH when it has
 * none */
export function absolutePath(searchPath: string | undefined, home?: string, userHome: () => string = () => os.userInfo().homedir): string {
  const dirs: string[] = [];
  let theirs: string | null | undefined; // (asked once, at the first ~ entry: null, none absolute)
  for (const dir of (searchPath ?? "").split(path.delimiter)) {
    if (path.isAbsolute(dir)) dirs.push(dir);
    else if (dir === "~" || dir.startsWith("~/")) {
      if (theirs === undefined) theirs = home && path.isAbsolute(home) ? home : userFolder(userHome);
      if (theirs) dirs.push(path.join(theirs, dir.slice(1)));
    }
  }
  return dirs.length ? dirs.join(path.delimiter) : FALLBACK_PATH;
}

// The user's home folder as userHome has it, if it's absolute; null otherwise, or when it can't say (no entry for the
// user: os.userInfo throws)
function userFolder(userHome: () => string): string | null {
  try {
    const dir = userHome();
    return typeof dir === "string" && path.isAbsolute(dir) ? dir : null;
  } catch {
    return null;
  }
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
