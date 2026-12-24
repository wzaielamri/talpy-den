// The Projects tab for every coding agent. Claude's chats come by project from the machine they're on (week.py
// --projects); another agent's are the ones Talpy Den knows of it there (agents/acp/rows.ts chatsOn: no agent is asked for
// them), put into those projects by what that machine says of their folders (its git repositories: --also). And what
// the tab's filter keeps of a project.

import { isAcp, type AgentId } from "../agents";
import type { ChatColors } from "./chatColors";
import { agentChoices, type ChatFilter, type Choice, filterOn, lineShown, type MachineRow, otherShown, sessionShown } from "./machine";
import { chatIdKey, groupOfProfile, ofAgent } from "./model";
import type { Group, ProjectRow, RecentChat, Status } from "./types";

// A chat of a project's, with the name of the account or agent it's with
export type ProjectChat = RecentChat & { account: string };

// The project a folder is in, as its machine says (week.py project_folders)
export type ProjectFolder = Pick<ProjectRow, "path" | "name" | "short" | "gone">;

export const PROJECT_FOLDERS_MAX = 200; // (week.py's too)
const PATH_BYTES = 4096; // (a path's longest on Linux: a longer one is no folder)

/** The folders to ask a machine about for chats: the ones used last, each once */
export function foldersOf(chats: readonly ProjectChat[]): string[] {
  const out = new Set<string>();
  for (const { cwd } of [...chats].sort((a, b) => b.lastActive - a.lastActive)) {
    if (out.size >= PROJECT_FOLDERS_MAX) break;
    if (cwd.startsWith("/") && !cwd.includes("\0") && new TextEncoder().encode(cwd).length < PATH_BYTES) out.add(cwd);
  }
  return [...out];
}

// (a machine that didn't say, an older copy's answer, or a folder not asked about: the folder itself)
function ownFolder(c: ProjectChat): ProjectFolder {
  const path = c.cwd.replace(/(.)\/+$/, "$1");
  return { path, name: path.slice(path.lastIndexOf("/") + 1) || path, short: c.cwdShort || path, gone: false };
}

/** projects with other agents' chats put in, each once (by its agent and id): into its folder's project (folders: what the
 * machine says of each), made when no chat, plan or memory of Claude's is in it; none into a project you hid. A project's
 * chats newest first, and so the projects (the plans whose chat is gone last). The rows given stay as they are */
export function withAgentChats(projects: ProjectRow[], chats: ProjectChat[], folders: Record<string, ProjectFolder>, hiddenPaths: readonly string[]): ProjectRow[] {
  const hidden = new Set(hiddenPaths);
  const listed = new Set(projects.flatMap((p) => p.chats.map((c) => chatIdKey(c.profileDir, c.sessionId))));
  const joining = new Map<string, { at: ProjectFolder; chats: ProjectChat[] }>();
  for (const c of chats) {
    const key = chatIdKey(c.profileDir, c.sessionId);
    if (!c.cwd.startsWith("/") || listed.has(key)) continue;
    const said = Object.hasOwn(folders, c.cwd) ? folders[c.cwd] : null;
    const at = said?.path ? said : ownFolder(c);
    if (hidden.has(at.path)) continue;
    listed.add(key);
    (joining.get(at.path) ?? joining.set(at.path, { at, chats: [] }).get(at.path)!).chats.push(c);
  }
  if (!joining.size) return projects;
  const known = new Set(projects.map((p) => p.path));
  const made = [...joining.values()].filter(({ at }) => !known.has(at.path)).map(({ at }): ProjectRow => (
    { name: at.name, path: at.path, short: at.short, gone: !!at.gone, lastAt: 0, accounts: [], chatCount: 0, chats: [], plans: [], memories: [], recap: null }));
  return [...projects, ...made].map((p) => {
    const more = joining.get(p.path)?.chats;
    if (!more) return p;
    const all = [...p.chats, ...more].sort((a, b) => b.lastActive - a.lastActive);
    return { ...p, chats: all, chatCount: all.length, lastAt: all[0].lastActive, accounts: [...new Set([...p.accounts, ...more.map((c) => c.account)])] };
  }).sort((a, b) => Number(!a.path) - Number(!b.path) || b.lastAt - a.lastAt);
}

/** chats with other agents' stars as this computer's status has them now (it keeps them for every machine): a star given
 * since the read shows at once. Claude's came with the read, which a star of one runs again; no check's answer yet: all
 * as they were read */
export function starredNow<C extends RecentChat>(chats: readonly C[], status: Pick<Status, "agentStars" | "agentsOnly"> | null, host = ""): C[] {
  if (!status || status.agentsOnly) return [...chats];
  const stars = new Set((status.agentStars ?? []).filter((m) => (m.host || "") === host).map((m) => m.chat));
  return chats.map((c) => {
    const starred = stars.has(chatIdKey(c.profileDir, c.sessionId));
    return isAcp(c.profileDir as AgentId) && starred !== !!c.starred ? { ...c, starred } : c;
  });
}

/** The account or agent a project's line is of, among its machine's groups: Claude's by its folder (else the first there),
 * another agent's by its id. One its machine's status doesn't list (none yet, or its last check failed): by its name
 * alone, so its chats show and open all the same */
export function groupOfLine(groups: Group[], x: { profileDir: string; account: string }, host = ""): Group | undefined {
  if (!isAcp(x.profileDir as AgentId)) return groupOfProfile({ groups }, x.profileDir) ?? groups.find((g) => !isAcp(g.agent));
  return groups.find((g) => ofAgent(g, x.profileDir)) ?? {
    id: x.profileDir, agent: x.profileDir as AgentId, agentName: x.account, name: x.account, title: x.account, plan: null, profiles: [], profileKeys: [],
    sessions: [], limits: null, chatProfile: "", shareProfile: null, projects: [], sharedHere: [], recent: [], ...(host ? { host } : {}),
  };
}

/** The accounts and agents there are on every machine, for the lines' tags: the groups', and the agents only a project's
 * chats name */
export function projectAgents(groups: Group[], projects: readonly ProjectRow[]): Choice[] {
  const unseen = new Map<string, Group>();
  for (const p of projects)
    for (const c of p.chats)
      if (isAcp(c.profileDir as AgentId) && !unseen.has(c.profileDir)) unseen.set(c.profileDir, groupOfLine(groups, c)!);
  return agentChoices([...groups, ...unseen.values()]);
}

/** What the tab's filter keeps of a project of host's (none: this computer's) and of its open chats: null when nothing.
 * Its plans and memories have no colour, and Claude's last recap is Claude's: it stays while something of Claude's does */
export function projectKept(status: Pick<Status, "marks"> | null | undefined, p: ProjectRow, here: readonly MachineRow[], host: string | undefined, f: ChatFilter, colors?: ChatColors):
    { p: ProjectRow; here: readonly MachineRow[] } | null {
  if (!filterOn(f)) return { p, here };
  const whose = (x: { profileDir: string; account: string }): Pick<Group, "agent" | "name" | "host"> =>
    ({ ...(isAcp(x.profileDir as AgentId) ? { agent: x.profileDir as AgentId } : {}), name: x.account, ...(host ? { host } : {}) });
  const chats = p.chats.filter((c) => lineShown(status, c, whose(c), f));
  const plans = p.plans.filter((x) => otherShown(whose(x), f));
  const memories = p.memories.filter((m) => otherShown(whose(m), f));
  const open = here.filter((r) => sessionShown(status, r.session, r.group, f, colors));
  if (!chats.length && !plans.length && !memories.length && !open.length) return null;
  const claudes = plans.length + memories.length > 0 || chats.some((c) => !isAcp(c.profileDir as AgentId));
  return { p: { ...p, chats, plans, memories, recap: claudes && !f.colors.length ? p.recap : null }, here: open };
}
