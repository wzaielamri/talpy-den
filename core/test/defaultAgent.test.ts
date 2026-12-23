// Default Agent… (agents/defaultAgent.ts): a pick list over what the Agents page lists, here with a stand-in page

import assert from "node:assert/strict";
import { test } from "node:test";
import { serverId } from "../src/agents/acp/servers";
import type { AgentsPage } from "../src/agents/agentsPage";
import { pickDefaultAgent } from "../src/agents/defaultAgent";
import type { ClaudeRow } from "../src/agents/newChat";
import type { Group } from "../src/shared/types";
import { FakeHost } from "./fakeHost";

const ID = serverId("https://models.example.com/v1"); // (the setting's server, by its address)

function pickOf(claude: ClaudeRow[] = [], known = true) {
  const fake = new FakeHost();
  fake.values.set("agents", { "codex-acp": true });
  fake.values.set("modelServers", [{ name: "Work models", url: "https://models.example.com/v1" }]);
  const did: string[] = [];
  const page = { now: () => ({ agents: {
    claude: { known }, agents: [{ id: "codex-acp", name: "Codex", added: true }, { id: "goose", name: "goose", added: false }], servers: [{ key: `server-${ID}`, name: "Work models (OpenCode)" }],
  } }) } as unknown as AgentsPage;
  const pick = (word: string) => {
    fake.answer.pick = (items) => items.find((i) => i.label.includes(word));
    return pickDefaultAgent({ host: fake, page, claude: () => claude, makeDefaultAccount: async (g) => void did.push(`default account ${g.id}`) });
  };
  return { fake, did, pick, listed: () => fake.recorded.picks[0].items.map((i) => [i.label, i.description ?? ""]) };
}

test("Default Agent…: the one used last, each Claude account, each agent added, each model server; an account picked is made this computer's default too", async () => {
  const claude = (id: string, more: Partial<Group>): ClaudeRow => ({ name: `Claude (${id})`, group: { id, ...more } as Group, isDefault: false });
  const { fake, did, pick, listed } = pickOf([claude("work", { defaultHere: true }), claude("personal", { plan: "Max" }), claude("lab", { host: "lab" })]);
  fake.values.set("newChatAgent", "codex-acp");
  await pick("personal");
  assert.deepEqual(listed(), [["Last used", ""], ["Claude (work)", ""], ["Claude (personal)", "Max"], ["Codex", "Default"], ["Work models (OpenCode)", ""]]);
  assert.deepEqual([fake.values.get("newChatAgent"), did], ["claude-code", ["default account personal"]]);
  await pick("Claude (work)");
  assert.equal(did.length, 1, "it's this computer's default already");
  await pick("Work models");
  assert.equal(fake.values.get("newChatAgent"), `server-${ID}`);
  await pick("Last used");
  assert.equal(fake.values.has("newChatAgent"), false);
  const none = pickOf();
  await none.pick("Codex");
  assert.deepEqual([none.listed().slice(0, 2), none.fake.values.get("newChatAgent")], [[["Last used", "Default"], ["Claude", ""]], "codex-acp"]);
  // no machine shown has Claude: not offered, unless it's the one chosen
  const without = pickOf([], false);
  await without.pick("Codex");
  without.fake.values.set("newChatAgent", "claude-code");
  await without.pick("Codex");
  assert.deepEqual(without.fake.recorded.picks.map((p) => p.items.map((i) => i.label)), [["Last used", "Codex", "Work models (OpenCode)"], ["Last used", "Claude", "Codex", "Work models (OpenCode)"]]);
});
