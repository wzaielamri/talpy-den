// The Agents page asked for: what HostServices.openSettings is given in a search's place. AT_AGENTS: the page (Agents…);
// ADD_AGENT_ON and a machine ("": this computer): the page with Add Agent… open on it. Pure: the pages bundle it.

export const AT_AGENTS = "agents:";
export const ADD_AGENT_ON = "addAgent:";

/** What a query of openSettings asks of the Agents page (add: Add Agent… on that machine), or null: a search */
export function agentsAt(query: string | undefined): { add?: string } | null {
  if (query === AT_AGENTS) return {};
  return query?.startsWith(ADD_AGENT_ON) ? { add: query.slice(ADD_AGENT_ON.length) } : null;
}

// The Old Chats page asked for (VS Code's, in a tab; the app shows it under its setting)
export const AT_OLD_CHATS = "oldChats:";

export type AgentsAt = NonNullable<ReturnType<typeof agentsAt>>;
