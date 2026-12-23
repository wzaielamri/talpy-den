// The model servers whose address you changed (Settings → Agents, Edit…). A server's id is its address's (servers.ts
// serverId) and its chats go by it: the agent each is kept under, its stars, marks and bookmarks, and the provider
// OpenCode wrote in its session (opencode.ts providerOf). So none of that is moved: this keeps which id goes on as
// which, and a chat of the earlier one starts on the server as it's listed now, with the key kept for that address.
// One file in Talpy Den's state folder, agent-servers.json (0600): {earlier id: the id now}; no address, no key.
// An id still listed (you added the old address again, or VS Code lists it) is that server's own.

import { statSync } from "node:fs";
import { join } from "node:path";
import { readObjectFile, updateObjectFile } from "../../app/stateFile";

const MOVED_FILE = "agent-servers.json";
const MOVED_MAX = 200; // (the oldest go)
const ID = /^[0-9a-f]{64}$/;

// (read again only once the file changed: a window's groups ask at each drawing)
const read = new Map<string, { stamp: string; ids: ReadonlyMap<string, string> }>();

function movedIn(stateDir: string): ReadonlyMap<string, string> {
  const file = join(stateDir, MOVED_FILE);
  let stamp = "";
  try {
    const s = statSync(file, { bigint: true });
    stamp = `${s.ino}:${s.size}:${s.mtimeNs}`;
  } catch {
    // (none yet)
  }
  const kept = read.get(file);
  if (kept?.stamp === stamp) return kept.ids;
  const ids = new Map(stamp ? Object.entries(readObjectFile(file).values).filter((e): e is [string, string] => ID.test(e[0]) && typeof e[1] === "string" && ID.test(e[1])) : []);
  read.set(file, { stamp, ids });
  return ids;
}

/** The server of servers an id is: the one listed under it, else the one its server's address was changed to */
export function serverOf<S extends { id: string }>(stateDir: string, id: string, servers: readonly S[]): S | undefined {
  const own = servers.find((s) => s.id === id);
  if (own || !servers.length) return own;
  const now = movedIn(stateDir).get(id);
  return now === undefined ? undefined : servers.find((s) => s.id === now);
}

/** The ids a server had before its address was changed */
export function earlierIds(stateDir: string, id: string): string[] {
  return [...movedIn(stateDir)].filter(([, now]) => now === id).map(([was]) => was);
}

/** A server's address changed: its id was from, and is to now (those that went on as from, too) */
export function noteMoved(stateDir: string, from: string, to: string): void {
  updateObjectFile(join(stateDir, MOVED_FILE), (current) => {
    const ids = Object.entries(current).filter(([was]) => was !== to && was !== from).map(([was, now]) => [was, now === from ? to : now]);
    return Object.fromEntries([...ids, [from, to]].slice(-MOVED_MAX));
  }, () => undefined);
}
