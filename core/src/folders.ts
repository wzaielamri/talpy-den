// Folders as new chats name them: a machine's home folder as ~, a home folder from its chat command, one typed for a
// machine, and those this window has open (actions.ts, the agents' new chats, Talpy Chat's tabs)

import type { WindowFolder } from "./host";
import type { Group, Project } from "./shared/types";

// A folder as its machine's home folder names it: ~/repos/x
export function tildeFolder(folder: string, home: string | null): string {
  return home && (folder === home || folder.startsWith(home + "/")) ? "~" + folder.slice(home.length) : folder;
}

// "cd /home/someone 2>/dev/null; …" → "/home/someone"
export function folderOf(command: string): string | null {
  const m = /^cd ('(?:[^']|'"'"')*'|\S+) 2>\/dev\/null; /.exec(command);
  if (!m) return null;
  const word = m[1];
  return word.startsWith("'") ? word.slice(1, -1).replace(/'"'"'/g, "'") : word;
}

// Your home folder on an SSH host or in a container: as its status says it; an older answer, which doesn't, by the
// command that starts a Claude chat there. "": not known
export function homeThere(status: { home?: string } | null | undefined, groups: readonly Pick<Group, "homeChatCommand">[]): string {
  if (typeof status?.home === "string" && status.home.startsWith("/")) return status.home;
  return groups.map((g) => folderOf(g.homeChatCommand ?? "")).find((h) => !!h) ?? "";
}

const RECENT_FOLDERS = 12;

// The recent folders New Chat lists for every agent on a machine (used: its Claude accounts' and the other agents'
// there): each once, the newest first, not the home folder (New Chat's Home) nor one in an agent's worktrees or its own
// folder (.claude…, as talpy_den.py recent_projects leaves them out)
export function recentFolders(used: readonly Project[], home: string | null): Project[] {
  const newest = new Map<string, Project>();
  for (const f of used) {
    if (!f.path || f.path === home || f.short === "~" || f.path.split("/").some((part) => part.startsWith(".claude"))) continue;
    const kept = newest.get(f.path);
    if (!kept || (f.lastUsed ?? 0) > (kept.lastUsed ?? 0)) newest.set(f.path, f);
  }
  return [...newest.values()].sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0)).slice(0, RECENT_FOLDERS)
    .map((f) => ({ path: f.path, short: f.short.startsWith("~") ? f.short : tildeFolder(f.path, home), ...(f.lastUsed ? { lastUsed: f.lastUsed } : {}) }));
}

// A folder typed for an SSH host: its full path, or one in its home folder
// ("~/project", home: the host's); null for any other, which the chat's
// command (actions.ts inFolder, the backend's in_folder) would leave for the home folder
export function typedFolder(typed: string, home: string | null): string | null {
  const t = typed.trim();
  if (t.startsWith("/")) return t;
  if (home && (t === "~" || t.startsWith("~/"))) return home.replace(/\/+$/, "") + t.slice(1);
  return null;
}

// The folders this window has open on that machine, with each one's path there: this computer's (no host) in a
// window of its own, a host's or a container's in a Remote-SSH or Dev Containers window on it (currentHost);
// also the empty Talpy Chat view's "New Chat in <folder>" (chatPane.ts)
export function windowFolders(open: readonly WindowFolder[], host: string | undefined, currentHost: string | undefined): WindowFolder[] {
  if (!host) return open.filter((f) => !f.remote);
  return host === currentHost ? open.filter((f) => f.remote) : [];
}
