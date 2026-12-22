// Your instructions for every chat with an agent, each agent's in its own file (talpy_den.py AGENT_INSTRUCTIONS: Claude's
// CLAUDE.md, GitHub Copilot's copilot-instructions.md, OpenCode's AGENTS.md…): put in the groups they're for, as Claude's
// are, so the page lists them all one way. An agent whose docs name no such file has none

import { isAcp } from "../agents";
import type { AgentFile, Group, Memory, Status } from "../shared/types";

// (a model server's chats run on OpenCode, which reads its own global file for them too)
const fileAgentOf = (agent: string): string => (agent.startsWith("acp:server-") ? "opencode" : agent.slice("acp:".length));

function memoryOf(f: AgentFile, group: Group): Memory {
  const name = group.agentName ?? "Claude";
  return {
    key: `${group.agent ?? "claude-code"}|${f.profileDir ?? ""}/instructions`, name: f.name, type: "account",
    description: f.updatedAt === null ? "" : `Your instructions for every chat with ${name}`, path: f.path,
    folder: "", folderShort: "", folderGone: false, profileDir: f.profileDir ?? group.agent ?? "", profile: group.name,
    updatedAt: f.updatedAt ?? 0, file: f.file ?? f.path, ...(f.updatedAt === null ? { missing: true } : {}), ...(f.instead ? { instead: f.instead } : {}),
  };
}

/** A machine's status with each agent's instructions in its group (and, where an account has no CLAUDE.md, where a new
 * one goes); as it was where its backend doesn't list them */
export function withInstructions<S extends Pick<Status, "groups" | "agentFiles"> | null>(status: S): S {
  const files = status?.agentFiles;
  if (!status || !files) return status;
  const groups = status.groups.map((g) => {
    if (g.instructions?.length) return g;
    const mine = files.find((f) => (isAcp(g.agent) ? f.agent === fileAgentOf(String(g.agent)) : f.agent === "claude-code" && (g.profileKeys ?? []).includes(f.profileDir ?? "")));
    return mine ? { ...g, instructions: [memoryOf(mine, g)] } : g;
  });
  return { ...status, groups, agentFiles: undefined };
}
