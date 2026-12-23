// Default Agent…: the agent New Chat starts with, picked in a list: the one used last, the agents by name (each you
// added; Claude, where a machine shown has it or it's the one chosen, as this computer's accounts, the one picked made its
// default too), each of your model servers.

import { CLAUDE_CODE } from "../agents";
import type { HostServices, PickItem } from "../host";
import { settingsOf } from "../settings";
import { byName, LAST_USED_AGENT } from "../shared/newChat";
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
  const { agents, servers, claude: { known } } = page.now().agents;
  type Item = PickItem & { go(): Promise<void> };
  const item = (key: string, name: string): Item => ({ label: name, description: key === chosen ? "Default" : "", go: () => setDefaultAgent(host, key) });
  const claudes: Item[] = accounts.length ? accounts.map((c) => ({ label: c.name, description: c.isDefault ? "Default" : c.group.plan ?? "", go: async () => {
    await setDefaultAgent(host, CLAUDE_CODE.id);
    if (!c.group.defaultHere) await makeDefaultAccount(c.group);
  } })) : known || chosen === CLAUDE_CODE.id ? [item(CLAUDE_CODE.id, CLAUDE_CODE.name)] : [];
  const pick = await host.pick<Item>([
    { label: LAST_USED_AGENT, description: chosen ? "" : "Default", go: () => setDefaultAgent(host, "") },
    // (the accounts side by side, in their order)
    ...byName([{ name: CLAUDE_CODE.name, items: claudes }, ...agents.filter((a) => a.added).map((a) => ({ name: a.name, items: [item(a.id, a.name)] }))]).flatMap((a) => a.items),
    ...servers.map(({ key, name }) => item(key, name)),
  ], { title: "Default Agent", placeHolder: "New Chat starts with…" });
  await pick?.go();
}
