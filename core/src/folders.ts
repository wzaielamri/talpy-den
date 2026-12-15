// Folders as new chats name them: a machine's home folder as ~, a home folder from its chat command, one typed for a
// machine, and those this window has open (actions.ts, the agents' new chats, Talpy Chat's tabs)

import type { WindowFolder } from "./host";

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
// also the empty Talpy Chat view's "New chat in <folder>" (chatPane.ts)
export function windowFolders(open: readonly WindowFolder[], host: string | undefined, currentHost: string | undefined): WindowFolder[] {
  if (!host) return open.filter((f) => !f.remote);
  return host === currentHost ? open.filter((f) => f.remote) : [];
}
