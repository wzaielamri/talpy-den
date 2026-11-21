// Where Talpy Den's core listens, and whether that place is private: $XDG_RUNTIME_DIR/talpy-den/core.sock, the
// systemd user socket unit's (ListenStream=%t/talpy-den/core.sock), in a folder only this user can use. systemd
// makes the folder (DirectoryMode=0700) and the socket; the core (service/main.ts) refuses to start in a folder
// that isn't private, and VS Code (Task 11) never connects through one. Neither ever makes it or changes its mode,
// and there's no other place: no XDG_RUNTIME_DIR means no socket, never one in /tmp.

import * as fs from "node:fs";
import * as path from "node:path";

// A folder of this user's (not a link to one) with no group or other bits; false when it isn't there
export function privateDir(p: string): boolean {
  try {
    const st = fs.lstatSync(p);
    return st.isDirectory() && st.uid === process.getuid?.() && (st.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

// $XDG_RUNTIME_DIR/talpy-den/core.sock; null when XDG_RUNTIME_DIR is unset or not an absolute path
export function coreSocketPath(env: NodeJS.ProcessEnv): string | null {
  const runtime = env.XDG_RUNTIME_DIR;
  if (!runtime || !path.isAbsolute(runtime)) return null;
  return path.join(runtime, "talpy-den", "core.sock");
}

// $XDG_RUNTIME_DIR and its talpy-den folder are both private (privateDir)
export function coreFolderPrivate(env: NodeJS.ProcessEnv): boolean {
  const socket = coreSocketPath(env);
  return socket !== null && privateDir(path.dirname(path.dirname(socket))) && privateDir(path.dirname(socket));
}
