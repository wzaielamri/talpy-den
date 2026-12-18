// A first file for core/test/agentsSplit.test.ts (core/build/agentsSplit.mjs): Claude Code's info needs none of the
// other coding agents' code; an agent's name, its registry (loaded at that first use); a model server's agent as the
// agents' code names its row, from the names this file's info.ts was told (one instance of info.ts for both files)

import { acpId, CLAUDE_CODE } from "../../../src/agents";
import { agentInfo, nameServerAgents } from "../../../src/agents/info";

export const claudeName = (): string => agentInfo(CLAUDE_CODE.id).name;

export const agentName = (registryId: string): string => agentInfo(acpId(registryId)).name;

export function serverRowName(server: { id: string; name: string }): string {
  nameServerAgents([server]);
  const { newChatState } = require("../../../src/agents/acp/chat") as typeof import("../../../src/agents/acp/chat");
  const { HERE } = require("../../../src/agents/acp/machine") as typeof import("../../../src/agents/acp/machine");
  const { sessionOf } = require("../../../src/agents/acp/status") as typeof import("../../../src/agents/acp/status");
  const now = Date.now();
  return sessionOf({ key: "k", machine: HERE, agent: acpId(`server-${server.id}`), chatId: "k", state: newChatState("k", "/tmp", now), asks: [], queued: [],
                     handedBack: 0, process: "running", offers: null }, now).agentName ?? "";
}
