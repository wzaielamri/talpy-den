// Where the chat records file is (records.ts): apart from the records' code, so the dashboard can look for the file
// without loading the agent registry.

import * as path from "node:path";
import { xdgDir } from "../../settings";

export const RECORDS_FILE = "agent-chats.json";

/** $XDG_STATE_HOME/talpy-den/agent-chats.json (else under ~/.local/state) */
export function recordsPath(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(xdgDir(env, "XDG_STATE_HOME", path.join(".local", "state")), "talpy-den", RECORDS_FILE);
}
