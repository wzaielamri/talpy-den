// Default Agent…: the agent New Chat starts with, picked in a list: the one used last, each of this computer's Claude
// accounts (that one made its default too), each agent you added, each of your model servers.

import { CLAUDE_CODE } from "../agents";
import type { HostServices, PickItem } from "../host";
import { settingsOf } from "../settings";
import { LAST_USED_AGENT } from "../shared/newChat";
import type { Group } from "../shared/types";
import type { AgentsPage } from "./agentsPage";
import { setDefaultAgent } from "./choices";
import type { ClaudeRow } from "./newChat";

// page: the agents and servers as the Agents page lists them; claude: Claude's accounts, each as New Chat… names it;
// makeDefaultAccount: one of them made this computer's default
export interface DefaultAgentPorts {
  host: HostServices;
  page: Pick<AgentsPage, "now">;
  claude(): ClaudeRow[];
  makeDefaultAccount(group: Group): Promise<void>;
}

export async function pickDefaultAgent({ host, page, claude, makeDefaultAccount }: DefaultAgentPorts): Promise<void> {
  const chosen = settingsOf(host).newChatAgent();
  const accounts = claude().filter((c) => !c.group.host);
  const { agents, servers } = page.now().agents;
  const others = [...agents.filter((a) => a.added).map((a) => ({ key: a.id, name: a.name })), ...servers.map(({ key, name }) => ({ key, name }))];
  const pick = await host.pick<PickItem & { go(): Promise<void> }>([
    { label: LAST_USED_AGENT, description: chosen ? "" : "Default", go: () => setDefaultAgent(host, "") },
    ...(accounts.length ? accounts.map((c) => ({ label: c.name, description: c.isDefault ? "Default" : c.group.plan ?? "", go: async () => {
      await setDefaultAgent(host, CLAUDE_CODE.id);
      if (!c.group.defaultHere) await makeDefaultAccount(c.group);
    } })) : [{ label: CLAUDE_CODE.name, description: chosen === CLAUDE_CODE.id ? "Default" : "", go: () => setDefaultAgent(host, CLAUDE_CODE.id) }]),
    ...others.map(({ key, name }) => ({ label: name, description: key === chosen ? "Default" : "", go: () => setDefaultAgent(host, key) })),
  ], { title: "Default Agent", placeHolder: "New Chat starts with…" });
  await pick?.go();
}
