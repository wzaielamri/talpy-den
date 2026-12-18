// An agent's name, icon and capabilities, for the core to put on its groups and chats. Core only: it reads the
// registry, which the pages must never bundle (core/src/shared/* and agents.ts don't import this file).

import { ACP_CAPABILITIES, CLAUDE_CODE, isAcp, registryIdOf, type AgentId, type AgentInfo } from "../agents";
import { registryAgent } from "./acp/registry";

// A model server's agent (acp:server-<the server's id>, acp/opencode.ts: not loaded here): its server's name, as the
// servers were last read (nameServerAgents)
const SERVER = "server-";
const serverNames = new Map<string, string>();

/** The model servers' names, for their agents' (each "<name> (OpenCode)") */
export function nameServerAgents(servers: readonly { id: string; name: string }[]): void {
  for (const s of servers) serverNames.set(s.id, s.name);
}

/** Claude Code: CLAUDE_CODE (icon null: the UI draws Talpy's). An ACP agent: the registry's name and icon, or its
 * registry id and no icon when the snapshot doesn't have it; a model server's: "<server name> (OpenCode)" (a server
 * no longer known: "Model server"), OpenCode's icon */
export function agentInfo(id: AgentId): AgentInfo {
  if (!isAcp(id)) return CLAUDE_CODE;
  const registryId = registryIdOf(id);
  if (registryId.startsWith(SERVER)) {
    const name = serverNames.get(registryId.slice(SERVER.length)) ?? "Model server";
    return { id, name: `${name} (OpenCode)`, capabilities: ACP_CAPABILITIES, icon: registryAgent("opencode")?.icon ?? null };
  }
  const a = registryAgent(registryId);
  return { id, name: a?.name ?? registryId, capabilities: ACP_CAPABILITIES, icon: a?.icon ?? null };
}
