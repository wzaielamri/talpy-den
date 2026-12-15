// An agent's name, icon and capabilities, for the core to put on its groups and chats. Core only: it reads the
// registry, which the pages must never bundle (core/src/shared/* and agents.ts don't import this file).

import { ACP_CAPABILITIES, CLAUDE_CODE, isAcp, registryIdOf, type AgentId, type AgentInfo } from "../agents";
import { registryAgent } from "./acp/registry";

/** Claude Code: CLAUDE_CODE (icon null: the UI draws Talpy's). An ACP agent: the registry's name and icon, or its
 * registry id and no icon when the snapshot doesn't have it */
export function agentInfo(id: AgentId): AgentInfo {
  if (!isAcp(id)) return CLAUDE_CODE;
  const registryId = registryIdOf(id);
  const a = registryAgent(registryId);
  return { id, name: a?.name ?? registryId, capabilities: ACP_CAPABILITIES, icon: a?.icon ?? null };
}
