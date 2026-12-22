// Where the chat records file is (records.ts), and the state folder it's in, where your yeses to agent commands are
// kept too (consent.ts): apart from their code, so the dashboard can look for the files without loading the agent
// registry.

import * as path from "node:path";
import { xdgDir } from "../../settings";

export const RECORDS_FILE = "agent-chats.json";
export const CONSENT_FILE = "agent-consent.json";

/** $XDG_STATE_HOME/talpy-den/agent-chats.json (else under ~/.local/state) */
export function recordsPath(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.join(xdgDir(env, "XDG_STATE_HOME", path.join(".local", "state")), "talpy-den", RECORDS_FILE);
}

/** Talpy Den's state folder, $XDG_STATE_HOME/talpy-den (else ~/.local/state/talpy-den): recordsPath's folder */
export function stateDirOf(env: Readonly<NodeJS.ProcessEnv>): string {
  return path.dirname(recordsPath(env));
}
