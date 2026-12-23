// VS Code's Agents…, Default Agent… and Add Agent…'s Model Server… (agents/agentsMenu.ts): pick lists and input boxes
// over the Agents page's own acts, here with a stand-in page (nothing searched, kept or asked)

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentsPage, AgentsAsk, AgentsTold, ServersAsk, ServersTold } from "../src/agents/agentsPage";
import { AgentsMenu } from "../src/agents/agentsMenu";
import type { ClaudeRow } from "../src/agents/newChat";
import type { PickItem } from "../src/host";
import type { AgentRow, Group, ServerRow } from "../src/shared/types";
import { FakeHost } from "./fakeHost";

const ID = "a".repeat(64);
const MODELS = { models: [{ value: "", label: "Default model" }, { value: "m-large", label: "M Large" }], efforts: [], modes: [] };

function menuOf(o: { claude?: ClaudeRow[]; opencode?: { own: string; copy: string }; servers?: ServerRow[]; saidOn?: Record<string, string>;
                  auth?: Record<string, Partial<AgentRow>>; ollama?: AgentRow["options"] } = {}) {
  const fake = new FakeHost();
  fake.values.set("agents", { "codex-acp": true });
  fake.values.set("modelServers", [{ name: "Work models", url: "https://models.example.com/v1" }]);
  const asked: (AgentsAsk | ServersAsk)[] = [];
  const did: string[] = [];
  const agents = {
    on: [{ host: null, label: "This computer", container: false }, { host: "lab", label: "lab", container: false }], opencode: o.opencode ?? { own: "", copy: "" },
    agents: [{ id: "codex-acp", name: "Codex", added: true, options: MODELS }, { id: "goose", name: "goose", added: !!o.ollama }] as unknown as AgentRow[],
    servers: [{ key: `server-${ID}`, name: "Work models (OpenCode)" }],
  } as unknown as AgentsTold;
  const page = {
    // (auth: what's known of Codex's login, by machine)
    now: (host: string | null = null) => ({ agents: { ...agents, agents: agents.agents.map((r) => (r.id === "codex-acp" ? { ...r, ...o.auth?.[host ?? ""] } : r)) }, servers: { servers: o.servers ?? [] } as unknown as ServersTold }),
    optionsOf: () => ({ models: [], efforts: [], modes: [] }),
    askOllama: async () => void (o.ollama && Object.assign(agents.agents[1], { options: o.ollama })),
    hear: async (m: AgentsAsk | ServersAsk, tell: (t: unknown) => void) => (asked.push(m), tell({ said: o.saidOn?.[m.act] ?? "" })),
  } as unknown as AgentsPage;
  const menu = new AgentsMenu({
    host: fake, page,
    chats: { pickStartsWith: async (a, name, x) => void did.push(`starts ${a} ${name} ${x.models.length}`), pickStarred: async (a, name) => void did.push(`starred ${a} ${name}`) },
    claude: () => o.claude ?? [], makeDefaultAccount: async (g) => void did.push(`default account ${g.id}`), claudeStarts: async () => void did.push("claude starts"),
    accounts: async () => void did.push("accounts"), addAgent: async () => void did.push("add"),
  });
  // (each list answered by a label's words, one after the other; none left: Escape)
  const choose = (...words: string[]) => (fake.answer.pick = (items) => {
    const w = words.shift();
    return w === undefined ? undefined : items.find((i) => i.label.includes(w));
  });
  const labels = (n: number) => fake.recorded.picks.at(n)!.items.map((i: PickItem) => [i.label, i.description ?? ""]);
  return { fake, menu, asked, did, choose, labels };
}

test("Agents…: Claude, the agents you added, your model servers, the default said, then Add Agent…; each one's acts", async () => {
  const { fake, menu, asked, did, choose, labels } = menuOf({ saidOn: { signIn: "Codex isn't installed on lab." } });
  await menu.open();
  assert.deepEqual(labels(0), [["Claude", "Default · Opus · Extra high effort · Claude's default mode"], ["Codex", "Default model"], ["Work models (OpenCode)", ""], ["", ""], ["$(add) Add Agent…", ""]]);
  choose("Codex", "Make Default");
  await menu.open();
  assert.deepEqual(labels(-1).map(([l]) => l), ["$(star-full) Make Default", "$(settings-gear) New Chats Start With…", "$(star-empty) Starred Models…", "$(sign-in) Sign In…", "$(trash) Remove"]);
  assert.equal(fake.values.get("newChatAgent"), "codex-acp");
  choose("Codex", "Starred");
  await menu.open();
  assert.equal(labels(-1).some(([l]) => l.includes("Make Default")), false, "the default now");
  choose("Codex", "Start With");
  await menu.open();
  // (Sign In…: on the machine picked, looked at first; what it came to said)
  choose("Codex", "Sign In", "lab");
  await menu.open();
  assert.deepEqual(asked, [{ type: "agentsPage", act: "load", host: "lab" }, { type: "agentsPage", act: "signIn", host: "lab", agent: "codex-acp" }]);
  assert.deepEqual(fake.recorded.messages.map((m) => m.text), ["Codex isn't installed on lab."]);
  choose("Codex", "Remove");
  await menu.open();
  assert.deepEqual(asked.at(-1), { type: "agentsPage", act: "remove", host: null, agent: "codex-acp" });
  choose("Claude", "Start With");
  await menu.open();
  choose("Claude", "Claude Accounts");
  await menu.open();
  choose("Add Agent");
  await menu.open();
  assert.deepEqual(did, ["starred acp:codex-acp Codex", "starts acp:codex-acp Codex 2", "claude starts", "accounts", "add"]);
});

test("Agents…: goose's model list has the local Ollama's models, asked for as the list opens", async () => {
  const { menu, did, choose } = menuOf({ ollama: { models: [{ value: "ollama:llama3", label: "llama3", detail: "Ollama" }], efforts: [], modes: [] } });
  choose("goose", "Start With");
  await menu.open();
  assert.deepEqual(did, ["starts acp:goose goose 1"]);
});

test("Agents…: Sign In… only where it isn't signed in, Sign Out… only where it is and can", async () => {
  const signs = async (auth: Record<string, Partial<AgentRow>>, ...words: string[]) => {
    const m = menuOf({ auth });
    m.choose("Codex", ...words);
    await m.menu.open();
    return { asked: m.asked.at(-1), labels: m.fake.recorded.picks[1].items.map((i: PickItem) => i.label).filter((l) => l.includes("Sign ")), picks: m.fake.recorded.picks.length };
  };
  const IN = { ready: true, signedIn: true, signOut: true } as const, OUT = { ready: true, signedIn: false } as const;
  assert.deepEqual((await signs({ "": IN, lab: IN })).labels, ["$(sign-out) Sign Out…"]);
  assert.deepEqual((await signs({ "": OUT, lab: OUT })).labels, ["$(sign-in) Sign In…"]);
  assert.deepEqual((await signs({ "": { ready: true, signedIn: true }, lab: { ready: true, signedIn: true } })).labels, [], "signed in, and it can't sign out");
  // (in on one machine, out on the other: both, each on the machine it's for, not asked which)
  const both = { "": IN, lab: OUT };
  assert.deepEqual((await signs(both)).labels, ["$(sign-in) Sign In…", "$(sign-out) Sign Out…"]);
  const [into, out] = [await signs(both, "Sign In"), await signs(both, "Sign Out")];
  assert.deepEqual([into.asked, into.picks], [{ type: "agentsPage", act: "signIn", host: "lab", agent: "codex-acp" }, 2]);
  assert.deepEqual([out.asked, out.picks], [{ type: "agentsPage", act: "signOut", host: null, agent: "codex-acp" }, 2]);
});

test("Default Agent…: each Claude account, each agent added, each model server; an account picked is made this computer's default too", async () => {
  const claude = (id: string, more: Partial<Group>): ClaudeRow => ({ name: `Claude (${id})`, group: { id, ...more } as Group, isDefault: false });
  const { fake, menu, did, choose, labels } = menuOf({ claude: [claude("work", { defaultHere: true }), claude("personal", { plan: "Max" }), claude("lab", { host: "lab" })] });
  fake.values.set("newChatAgent", "codex-acp");
  choose("personal");
  await menu.pickDefault();
  assert.deepEqual(labels(0), [["Claude (work)", ""], ["Claude (personal)", "Max"], ["Codex", "Default"], ["Work models (OpenCode)", ""]]);
  assert.deepEqual([fake.values.has("newChatAgent"), did], [false, ["default account personal"]]);
  choose("Claude (work)");
  await menu.pickDefault();
  assert.equal(did.length, 1, "it's this computer's default already");
  choose("Work models");
  await menu.pickDefault();
  assert.equal(fake.values.get("newChatAgent"), `server-${ID}`);
  const none = menuOf();
  none.choose("Codex");
  await none.menu.pickDefault();
  assert.deepEqual([none.labels(0)[0], none.fake.values.get("newChatAgent")], [["Claude", "Default"], "codex-acp"]);
});

test("a model server added in three boxes, OpenCode offered where there's none; why it wasn't, said; one edited keeps its key when that's left empty", async () => {
  const answers = (fake: FakeHost, ...texts: (string | undefined)[]) => (fake.answer.input = () => texts.shift());
  const { fake, menu, asked } = menuOf();
  fake.answer.message = (_, actions) => actions[0];
  answers(fake, "https://b.example/v1", "Mine", "key-1");
  await menu.server();
  assert.deepEqual(fake.recorded.inputs.map((i) => [i.title, i.password === true]), [["Add a Model Server (1/3)", false], ["Add a Model Server (2/3)", false], ["Add a Model Server (3/3)", true]]);
  assert.deepEqual(asked, [{ type: "agentServers", act: "add", name: "Mine", url: "https://b.example/v1", key: "key-1" }, { type: "agentsPage", act: "load", host: null },
    { type: "agentsPage", act: "installOpenCode", host: null }]);
  assert.deepEqual(fake.recorded.messages.map((m) => m.text), ["Mine is added. Its chats run through OpenCode, which isn't installed on this computer."]);
  answers(fake, "https://b.example/v1", "Mine", undefined);
  await menu.server();
  assert.equal(asked.length, 3, "Escape: nothing added");
  answers(fake, "https://b.example/v1", "Theirs", "");
  await menu.server({ id: ID, name: "Mine", url: "https://b.example/v1" });
  assert.deepEqual(asked.at(-1), { type: "agentServers", act: "edit", id: ID, name: "Theirs", url: "https://b.example/v1", key: null });

  const there = menuOf({ opencode: { own: "/usr/bin/opencode", copy: "" } });
  answers(there.fake, "https://b.example/v1", "", "");
  await there.menu.server();
  assert.deepEqual(there.fake.recorded.messages.map((m) => m.text), ["b.example is added. New chat lists it."]);
  const refused = menuOf({ saidOn: { add: "Use https:// for a server that isn't on this computer." } });
  answers(refused.fake, "http://far.example/v1", "Far", "");
  await refused.menu.server();
  assert.deepEqual(refused.fake.recorded.messages.map((m) => [m.level, m.text]), [["warning", "Use https:// for a server that isn't on this computer."]]);
});
