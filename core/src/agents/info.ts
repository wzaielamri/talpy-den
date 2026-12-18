// An agent's name, icon and capabilities, for the core to put on its groups and chats. Core only: it reads the
// registry, which the pages must never bundle (core/src/shared/* and agents.ts don't import this file), and loads it
// only for an agent other than Claude Code (with the rest of their code: core/build/agentsSplit.mjs).

import { ACP_CAPABILITIES, CLAUDE_CODE, isAcp, registryIdOf, type AgentId, type AgentInfo } from "../agents";

const registryAgent = (id: string) => (require("./acp/registry") as typeof import("./acp/registry")).registryAgent(id);

// A model server's agent (acp:server-<the server's id>, acp/opencode.ts: not loaded here): its server's name, as the
// servers were last read (nameServerAgents)
const SERVER = "server-";
const serverNames = new Map<string, string>();

/** The model servers' names, for their agents' (each "<name> (OpenCode)"); unknown: only those not named yet (a
 * window's list as it draws: another window's names stay) */
export function nameServerAgents(servers: readonly { id: string; name: string }[], unknown = false): void {
  for (const s of servers) if (!unknown || !serverNames.has(s.id)) serverNames.set(s.id, s.name);
}

/** A model server's agent's name as servers (one window's list) name its server: "<name> (OpenCode)"; null for another
 * agent, or a server they don't list */
export function serverAgentNameIn(id: AgentId, servers: readonly { id: string; name: string }[]): string | null {
  if (!isAcp(id)) return null;
  const registryId = registryIdOf(id);
  if (!registryId.startsWith(SERVER)) return null;
  const s = servers.find((x) => x.id === registryId.slice(SERVER.length));
  return s ? `${s.name} (OpenCode)` : null;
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
