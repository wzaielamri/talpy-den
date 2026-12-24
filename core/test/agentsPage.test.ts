// The app's Settings → Agents, as the core answers it (agents/agentsPage.ts): the agents on a machine, their acts, and
// the model servers, with a stand-in search, a stand-in keyring and fetch (nothing real is searched, kept or asked)

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { AgentsPage, agentsAsk, serversAsk, type AgentsPagePorts, type AgentsTold, type ServersTold } from "../src/agents/agentsPage";
import type { AuthAction } from "../src/agents/acp/auth";
import { Consent, CONSENT_FILE } from "../src/agents/acp/consent";
import { adaptedId, COPY_ID, forgetFound, keepOwn, OPENCODE_VERSION, type Found } from "../src/agents/acp/find";
import { machineOf } from "../src/agents/acp/machine";
import { serverOf } from "../src/agents/acp/movedServers";
import { ownOpenCode, serverAgentId } from "../src/agents/acp/opencode";
import type { AcpHost } from "../src/agents/acp/host";
import { KEYRING_GONE, NO_KEY_FOUND, type Keyring } from "../src/agents/acp/keyring";
import { FEATURED, REGISTRY_FETCHED, REGISTRY_VERSION } from "../src/agents/acp/registry";
import { KeptOptions } from "../src/agents/acp/options";
import { serverId, type FetchJson } from "../src/agents/acp/servers";
import { lastAdded, lastUsed, modelsUsed, noteModel, noteUsed } from "../src/agents/choices";
import { agentInfo } from "../src/agents/info";
import type { HostState } from "../src/shared/types";
import { FakeHost } from "./fakeHost";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "talpy-den-agents-page-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let dirs = 0;

const KEY = "sk-test-SECRET-1234";

// A keyring kept in memory: what it holds, and what it was asked (never the key itself, which a test looks for)
function spyKeyring(o: { available?: boolean; lookupFails?: boolean; clearFails?: boolean; locked?: boolean; listed?: string[] | null } = {}) {
  const held = new Map<string, string>();
  const asked: string[] = [];
  // (not there: each of its runs fails, as secret-tool's does)
  const there = () => { if (o.available === false) throw new Error("The desktop keyring couldn't be read: secret-tool couldn't start."); };
  const keyring: Keyring = {
    available: async () => o.available !== false,
    store: async (id, _label, key) => void (there(), asked.push(`store ${id.slice(0, 8)}`), held.set(id, key)),
    lookup: async (id) => {
      there();
      asked.push(`lookup ${id.slice(0, 8)}`);
      if (o.lookupFails) throw new Error("The desktop keyring couldn't be read (secret-tool exit 3).");
      return o.locked ? null : held.get(id) ?? null;
    },
    clear: async (id) => {
      there();
      asked.push(`clear ${id.slice(0, 8)}`);
      if (o.clearFails) throw new Error("The desktop keyring didn't remove the key (secret-tool exit 3).");
      if (o.locked || !held.has(id)) return false;
      held.delete(id);
      return true;
    },
    list: async () => (asked.push("list"), o.listed !== undefined ? o.listed : [...held.keys()]),
  };
  return { keyring, held, asked };
}

// The section's core over a FakeHost: this computer found as found says (a stand-in search; lab answers with labFound),
// the hosts shown (lab), its own state folder, a keyring and a fetch of its own (models: each address's model list)
function pageOf(o: { found?: Found[]; labFound?: Found[]; keyring?: Keyring; models?: Record<string, string[]>; acp?: Partial<AcpHost>; runners?: string[];
                     install?: AgentsPagePorts["install"]; slow?: Record<string, Promise<void>>; client?: "app" | "vscode"; demo?: boolean; claude?: object; signedIn?: { ok: boolean; message: string } } = {}) {
  forgetFound();
  const fake = new FakeHost({ client: o.client ?? "app" });
  fake.answer.message = (_text, actions) => (actions.includes("Remove") ? "Remove" : undefined); // (a server's Remove…: yes)
  const stateDir = path.join(root, `state-${dirs}`);
  const config = path.join(root, `config-${dirs++}`); // (its XDG_CONFIG_HOME: VS Code's user settings there)
  const told: (AgentsTold | ServersTold)[] = [];
  const fetched: { url: string; auth: boolean }[] = [];
  const signIns: string[][] = [];
  const installs: string[][] = [];
  const newChats: string[][] = [];
  const fetchJson: FetchJson = async (url, init) => {
    fetched.push({ url, auth: !!init.headers.Authorization });
    await o.slow?.[url.replace(/\/models$/, "")]; // (an address that takes its time)
    const models = o.models?.[url.replace(/\/models$/, "")];
    if (!models) throw Object.assign(new Error("connect ECONNREFUSED"), { name: "TypeError" });
    return { data: models.map((id) => ({ id })) };
  };
  const ports: AgentsPagePorts = {
    host: fake,
    state: () => ({ status: null, hosts: [{ name: "lab", ok: true, result: { groups: [], ...o.claude } } as unknown as HostState] }),
    demo: () => !!o.demo,
    backendJson: async () => null,
    env: () => ({ PATH: "", HOME: root, XDG_CONFIG_HOME: config }),
    stateDir: () => stateDir,
    agents: () => o.acp as AcpHost | undefined,
    agentsIfMade: () => o.acp as AcpHost | undefined,
    signIn: async (agent, methodId, host) => (signIns.push([agent, methodId, host ?? ""]), o.signedIn ?? { ok: true, message: "" }),
    installAgent: async (id, name, host) => (installs.push([id, name, host ?? ""]), ""),
    newChat: async (agent, host, account) => void newChats.push([agent, host, ...(account ? [account] : [])]),
    keyring: () => o.keyring ?? spyKeyring().keyring,
    fetchJson: () => fetchJson,
    find: async (m) => (m.kind === "here" ? o.found ?? [] : o.labFound ?? []),
    runners: () => new Set(o.runners ?? []),
    ...(o.install ? { install: o.install } : {}),
  };
  const page = new AgentsPage(ports);
  const hear = async (m: unknown) => {
    const before = told.length;
    await page.hear(m, (t) => void told.push(t));
    return told.slice(before);
  };
  const consent = new Consent(path.join(stateDir, CONSENT_FILE));
  return { fake, page, hear, told, fetched, signIns, installs, newChats, consent, stateDir, config };
}

const lastAgents = (told: (AgentsTold | ServersTold)[]) => told.filter((t): t is AgentsTold => t.type === "agentsPage").at(-1)!;
const lastServers = (told: (AgentsTold | ServersTold)[]) => told.filter((t): t is ServersTold => t.type === "agentServers").at(-1)!;
const row = (t: AgentsTold, id: string) => t.agents.find((a) => a.id === id)!;

const GEMINI_PATH = path.join(root, ".local", "bin", "gemini");

test("the agents on a machine: the featured first, in their order, then the rest; each found where it is; told at once, then once searched", async () => {
  const { hear } = pageOf({ found: [{ agentId: "gemini", bin: "gemini", path: GEMINI_PATH }] });
  const told = (await hear({ type: "agentsPage", act: "load", host: null })) as AgentsTold[];
  assert.deepEqual(told.map((t) => t.checking), [true, false], "at once, then once found");
  const t = told[1];
  assert.deepEqual(t.agents.slice(0, FEATURED.length).map((a) => a.id), FEATURED);
  assert.ok(t.agents.slice(FEATURED.length).every((a) => !a.featured) && t.agents.length > FEATURED.length);
  const names = t.agents.slice(FEATURED.length).map((a) => a.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, "en")), "the others by name");
  assert.deepEqual(t.on, [{ host: null, label: "This computer", container: false }, { host: "lab", label: "lab", container: false }]);
  assert.deepEqual(t.registry, { version: REGISTRY_VERSION, date: REGISTRY_FETCHED });
  const gemini = row(t, "gemini");
  assert.deepEqual([gemini.name, gemini.version, gemini.license, gemini.found, gemini.ask, gemini.ready, gemini.added, gemini.featured],
    ["Gemini CLI", "0.73.0", "Apache-2.0", GEMINI_PATH, false, true, false, true], "found in ~/.local/bin: ready to add, not added on its own");
  assert.deepEqual([t.agents.filter((a) => a.added), t.newChatAgent, gemini.options], [[], "", undefined], "none added till you add it: Claude alone");
  assert.match(t.claude.install, /claude/);
  // (Codex itself there, not the adapter it starts with: said, and nothing to start yet; with its adapter, that alone)
  const codexOn = async (...ids: string[]) => {
    const found = ids.map((agentId) => ({ agentId, bin: agentId, path: `/home/me/.local/bin/${agentId.replace(/.*\//, "")}` }));
    const r = row(lastAgents(await pageOf({ found }).hear({ type: "agentsPage", act: "load", host: null })), "codex-acp");
    return [r.found, r.adapted, r.ready];
  };
  assert.deepEqual([await codexOn(adaptedId("codex-acp")), await codexOn("codex-acp", adaptedId("codex-acp"))],
    [["", "/home/me/.local/bin/codex-acp", false], ["/home/me/.local/bin/codex-acp", undefined, true]]);
  // (Claude: known once a machine shown has it, its command or an account, also one you hid)
  const known = async (claude?: object) => lastAgents(await pageOf({ claude }).hear({ type: "agentsPage", act: "load", host: null })).claude.known;
  assert.deepEqual([t.claude.known, await known({ cli: { installed: true } }), await known({ groups: [{ name: "work" }] }), await known({ hiddenGroups: [{ name: "work" }] }), await known({ groups: [{ agent: "acp:gemini" }] })],
    [false, true, true, true, false]);
});

test("Install command… for an npx agent: the exact line it runs; allowed, your yes is kept and it's ready where npx is found", async () => {
  const checks: string[] = [];
  let checked: Awaited<ReturnType<AcpHost["checkStart"]>> = { ok: true, version: "0.73.0" };
  const acp: Partial<AcpHost> = {
    checkStart: async (_m, agent, launch) => (checks.push(`${agent} ${launch.shown}`), checked), authState: () => ({ signedIn: null, label: null }), canSignOut: () => false,
  };
  const { hear, consent } = pageOf({ runners: ["npx"], acp });
  const t = lastAgents(await hear({ type: "agentsPage", act: "load", host: null }));
  assert.deepEqual(row(t, "gemini").runner, { kind: "npx", shown: "npx -y @google/gemini-cli@0.73.0 --acp", allowed: false, found: true });
  assert.equal(row(t, "gemini").ready, false);
  const heard = await hear({ type: "agentsPage", act: "allow", host: null, agent: "gemini" });
  const after = lastAgents(heard);
  // (started once, to see that it does: said while it runs, then what it is, on its row)
  assert.deepEqual(checks, ["acp:gemini npx -y @google/gemini-cli@0.73.0 --acp"]);
  assert.ok(heard.some((x) => x.type === "agentsPage" && x.busy === "gemini" && x.doing === "Checking… The first start downloads Gemini CLI with npx, which can take a while."));
  assert.deepEqual([after.said, after.saidOn, after.doing], ["Gemini CLI 0.73.0 starts with npx on this computer. New Chat can start it now.", "gemini", undefined]);
  assert.equal(consent.allowed("gemini", "0.73.0", "npx", []), true, "your yes, kept");
  assert.deepEqual([row(after, "gemini").runner?.allowed, row(after, "gemini").ready, after.busy], [true, true, null]);
  consent.allowCommand("gemini", "/usr/bin/gemini");
  const revoked = lastAgents(await hear({ type: "agentsPage", act: "revoke", host: null, agent: "gemini" }));
  assert.deepEqual([consent.allowed("gemini", "0.73.0", "npx", []), row(revoked, "gemini").ready], [false, false]);
  assert.equal(consent.commandAllowed("gemini", "/usr/bin/gemini"), true, "its npx yes alone taken back: a yes to a command found stays");
  checked = { ok: false, message: "Gemini CLI didn't start: npm error 404" };
  const failed = lastAgents(await hear({ type: "agentsPage", act: "allow", host: null, agent: "gemini" }));
  assert.deepEqual([failed.said, row(failed, "gemini").runner?.allowed], ["Gemini CLI didn't start: npm error 404", true], "why, and your yes kept");
});

test("an agent's way in: Install… with its maker's command where one is confirmed, else its install page; the page opens only the registry's https address", async () => {
  const { hear, fake, installs } = pageOf();
  const t = lastAgents(await hear({ type: "agentsPage", act: "load", host: null }));
  assert.deepEqual([row(t, "goose").runner, row(t, "goose").install], [null, "command"]);
  assert.deepEqual([row(t, "gemini").install, row(t, "kimi-code").install, row(t, "cursor").install], ["command", "page", "page"]);
  await hear({ type: "agentsPage", act: "install", host: "lab", agent: "gemini" });
  await hear({ type: "agentsPage", act: "install", host: null, agent: "cursor" }); // (no command confirmed: none opened)
  assert.deepEqual(installs, [["gemini", "Gemini CLI", "lab"]]);
  await hear({ type: "agentsPage", act: "installPage", host: null, agent: "goose" });
  assert.deepEqual(fake.recorded.external, ["https://block.github.io/goose/"]);
  await hear({ type: "agentsPage", act: "installPage", host: null, agent: "goose", url: "https://evil.example" });
  assert.deepEqual(fake.recorded.external, ["https://block.github.io/goose/", "https://block.github.io/goose/"], "the page names no address");
});

test("Add and Remove write that agent's entry alone, whatever the machine shown, the setting's others kept", async () => {
  const { hear, fake } = pageOf({ found: [{ agentId: "gemini", bin: "gemini", path: GEMINI_PATH }] });
  await hear({ type: "agentsPage", act: "load", host: null });
  let t = lastAgents(await hear({ type: "agentsPage", act: "add", host: null, agent: "cline" }));
  assert.deepEqual([fake.values.get("agents"), row(t, "cline").added, row(t, "gemini").added], [{ cline: true }, true, false]);
  assert.deepEqual([row(t, "cline").options, row(t, "cline").starts, row(t, "cline").starred], [{ models: [], efforts: [], modes: [] }, { model: "", effort: "", mode: "" }, []]);
  await hear({ type: "agentsPage", act: "load", host: "lab" });
  t = lastAgents(await hear({ type: "agentsPage", act: "add", host: "lab", agent: "goose" }));
  assert.deepEqual([fake.values.get("agents"), t.host, row(t, "goose").added], [{ cline: true, goose: true }, "lab", true], "on every machine");
  assert.equal(lastAdded(fake), "goose");
  t = lastAgents(await hear({ type: "agentsPage", act: "remove", host: null, agent: "goose" }));
  assert.equal(lastAdded(fake), "", "one removed isn't what New Chat opens on");
  t = lastAgents(await hear({ type: "agentsPage", act: "remove", host: null, agent: "cline" }));
  assert.deepEqual([fake.values.has("agents"), t.agents.some((a) => a.added)], [false, false], "its entry taken out, none left");
  // (an entry written by hand that isn't true: not added, and kept as it is)
  fake.values.set("agents", { gemini: false, kimi: "yes" });
  t = lastAgents(await hear({ type: "agentsPage", act: "add", host: null, agent: "codex-acp" }));
  assert.deepEqual([fake.values.get("agents"), t.agents.filter((a) => a.added).map((a) => a.id)], [{ gemini: false, kimi: "yes", "codex-acp": true }, ["codex-acp"]]);
});

test("what new chats start with, for Claude and an agent added alike: the default agent, a model, effort or mode it offers, its starred models", async () => {
  const { hear, fake, stateDir } = pageOf();
  fake.values.set("agents", { "codex-acp": true });
  const offers = new KeptOptions(stateDir);
  offers.noteModels("acp:codex-acp", ["model-a", "model-b"]);
  await fake.state.update("talpyDen.modelsUsed", { "codex-acp": ["model-b"], "claude-code": ["opus"] });
  const act = async (m: object) => lastAgents(await hear({ type: "agentsPage", host: null, ...m }));
  let t = await act({ act: "load" });
  assert.deepEqual(row(t, "codex-acp").options?.models.map((c) => c.value), ["", "model-a", "model-b"]);
  assert.deepEqual([row(t, "codex-acp").recent, t.claude.recent], [["model-b"], ["opus"]], "used last");
  t = await act({ act: "default", key: "codex-acp" });
  assert.deepEqual([fake.values.get("newChatAgent"), t.newChatAgent], ["codex-acp", "codex-acp"]);
  t = await act({ act: "startsWith", key: "codex-acp", kind: "model", value: "model-b" });
  assert.deepEqual([fake.values.get("agentStartsWith"), row(t, "codex-acp").starts?.model], [{ "codex-acp": { model: "model-b" } }, "model-b"]);
  t = await act({ act: "startsWith", key: "codex-acp", kind: "model", value: "nobody-has-it" });
  assert.deepEqual([t.said, row(t, "codex-acp").starts?.model], ["That request isn't valid.", "model-b"], "only what it offers");
  t = await act({ act: "star", key: "codex-acp", model: "model-a", on: true });
  assert.deepEqual([fake.values.get("starredModels"), row(t, "codex-acp").starred], [{ "codex-acp": ["model-a"] }, ["model-a"]]);
  t = await act({ act: "star", key: "codex-acp", model: "model-a", on: false });
  assert.equal(fake.values.has("starredModels"), false);
  t = await act({ act: "startsWith", key: "claude-code", kind: "effort", value: "high" });
  assert.deepEqual([fake.values.get("newChatEffort"), t.claude.starts.effort], ["high", "high"], "Claude's: its own setting");
  t = await act({ act: "star", key: "claude-code", model: "opus", on: true });
  assert.deepEqual(t.claude.starred, ["opus"]);
  // (the default agent removed: New Chat starts with Claude again)
  t = await act({ act: "remove", agent: "codex-acp" });
  assert.deepEqual([fake.values.has("newChatAgent"), t.newChatAgent], [false, ""]);
});

test("New Chat… on an agent, and Claude Code's Install…: passed on for the machine shown", async () => {
  const { hear, installs, newChats } = pageOf();
  await hear({ type: "agentsPage", act: "newChat", host: "lab", key: "goose" });
  await hear({ type: "agentsPage", act: "newChat", host: null, key: "claude-code" });
  await hear({ type: "agentsPage", act: "newChat", host: "lab", key: "claude-code", account: ".claude-work" });
  assert.deepEqual(newChats, [["acp:goose", "lab"], ["claude-code", ""], ["claude-code", "lab", ".claude-work"]]);
  await hear({ type: "agentsPage", act: "install", host: "lab", agent: "claude-code" });
  assert.deepEqual(installs, [["claude-code", "Claude Code", "lab"]]);
});

test("a command found by a name other programs use too: it asks; Allow keeps your yes for the path the core found", async () => {
  const goose = "/usr/bin/goose";
  const { hear, consent } = pageOf({ found: [{ agentId: "goose", bin: "goose", path: goose }] });
  let t = lastAgents(await hear({ type: "agentsPage", act: "load", host: null }));
  assert.deepEqual([row(t, "goose").found, row(t, "goose").ask, row(t, "goose").askWhy], [goose, true, "Other programs are also called goose."]);
  t = lastAgents(await hear({ type: "agentsPage", act: "trust", host: null, agent: "goose" }));
  assert.deepEqual([consent.commandAllowed("goose", goose), row(t, "goose").ask, row(t, "goose").askWhy], [true, false, undefined]);
  t = lastAgents(await hear({ type: "agentsPage", act: "trust", host: null, agent: "opencode" }));
  assert.deepEqual([t.said, t.saidOn], ["OpenCode isn't installed on this computer.", "opencode"], "said with the agent it's about, for its row");
});

test("Allow… and Install command… on a host: the yes is for the command found there, told for that host, its buttons on again", async () => {
  const labGoose = "/opt/tools/bin/goose";
  const { hear, consent } = pageOf({ found: [{ agentId: "goose", bin: "goose", path: "/usr/bin/goose" }], labFound: [{ agentId: "goose", bin: "goose", path: labGoose }],
                                     runners: ["npx"] });
  let t = lastAgents(await hear({ type: "agentsPage", act: "load", host: "lab" }));
  assert.deepEqual([t.host, row(t, "goose").found, row(t, "goose").ask], ["lab", labGoose, true]);
  const told = (await hear({ type: "agentsPage", act: "trust", host: "lab", agent: "goose" })) as AgentsTold[];
  assert.deepEqual(told.map((x) => [x.host, x.busy]), [["lab", "goose"], ["lab", null]], "running, then done: for lab");
  assert.deepEqual([consent.commandAllowed("goose", labGoose), consent.commandAllowed("goose", "/usr/bin/goose"), row(told[1], "goose").ask], [true, false, false]);
  t = lastAgents(await hear({ type: "agentsPage", act: "allow", host: "lab", agent: "gemini" }));
  assert.deepEqual([t.host, t.busy, row(t, "gemini").runner?.allowed, consent.allowed("gemini", "0.73.0", "npx", [])], ["lab", null, true, true]);
});

test("an ask the core doesn't take, or one made while another runs there, is answered: the page never waits on nothing", async () => {
  let go!: () => void;
  const held = new Promise<void>((resolve) => (go = resolve));
  const acp: Partial<AcpHost> = { signInWays: async () => (await held, { ok: true, ways: [] }), authState: () => ({ signedIn: null, label: null }) };
  const { hear } = pageOf({ found: [{ agentId: "gemini", bin: "gemini", path: GEMINI_PATH }], acp });
  await hear({ type: "agentsPage", act: "load", host: null });
  const refused = lastAgents(await hear({ type: "agentsPage", act: "command", host: null, agent: "gemini", argv: ["x".repeat(4097)] }));
  assert.deepEqual([refused.host, refused.busy, refused.said], [null, null, "That request isn't valid."]);
  const signingIn = hear({ type: "agentsPage", act: "signIn", host: null, agent: "gemini" });
  const meanwhile = lastAgents(await hear({ type: "agentsPage", act: "allow", host: null, agent: "cline" }));
  assert.deepEqual([meanwhile.busy, row(meanwhile, "cline").runner?.allowed], ["gemini", false], "told the act that runs; nothing else done");
  go();
  assert.equal(lastAgents(await signingIn).busy, null);
  const servers = lastServers(await hear({ type: "agentServers", act: "remove", id: "abc" }));
  assert.equal(servers.said, "That request isn't valid.");
});

test("your own command: one word per item, no shell; set on this computer alone, checked first, the setting's others kept", async () => {
  const { hear, fake } = pageOf();
  fake.values.set("agentCommands", { kimi: ["/opt/kimi/kimi", "acp"] });
  let t = lastAgents(await hear({ type: "agentsPage", act: "command", host: null, agent: "gemini", argv: ["/opt/gemini/bin/gemini", "--acp", "a b; rm -rf ~"] }));
  assert.deepEqual(fake.values.get("agentCommands"), { kimi: ["/opt/kimi/kimi", "acp"], gemini: ["/opt/gemini/bin/gemini", "--acp", "a b; rm -rf ~"] });
  assert.deepEqual([row(t, "gemini").command, row(t, "gemini").ready], ["/opt/gemini/bin/gemini --acp 'a b; rm -rf ~'", true]);
  for (const argv of [["-x"], [" "], ["a\nb"], ["a\0"], "gemini --acp", Array(65).fill("x"), ["x".repeat(4097)], [1]]) {
    assert.equal(agentsAsk({ type: "agentsPage", act: "command", host: null, agent: "gemini", argv }), null, JSON.stringify(argv).slice(0, 40));
  }
  assert.equal(agentsAsk({ type: "agentsPage", act: "command", host: "lab", agent: "gemini", argv: ["/x"] }), null, "this computer's alone");
  t = lastAgents(await hear({ type: "agentsPage", act: "command", host: null, agent: "gemini", argv: [] }));
  assert.deepEqual([fake.values.get("agentCommands"), row(t, "gemini").command], [{ kimi: ["/opt/kimi/kimi", "acp"] }, ""]);
  // (an entry written by hand that isn't a command: kept as it is, the others still saved)
  fake.values.set("agentCommands", { kimi: "kimi acp" });
  t = lastAgents(await hear({ type: "agentsPage", act: "command", host: null, agent: "gemini", argv: ["/opt/gemini/bin/gemini"] }));
  assert.deepEqual([fake.values.get("agentCommands"), t.said], [{ kimi: "kimi acp", gemini: ["/opt/gemini/bin/gemini"] }, undefined]);
});

test("the page's messages are checked: an agent the registry has, a host shown, an act it knows", async () => {
  for (const m of [
    { type: "agentsPage", act: "add", host: null, agent: "nobody" },
    { type: "agentsPage", act: "add", host: null, agent: "-gemini" },
    { type: "agentsPage", act: "launch", host: null, agent: "gemini" },
    { type: "agentsPage", act: "load", host: 3 },
    { type: "agentsPage", act: "load", host: "" },
    { type: "agentsPage", act: "load", host: "x".repeat(513) },
    { type: "agentsPage", act: "add", host: null, agent: ["gemini"] },
    { type: "agentsPage", act: "add", host: null, agent: "claude-code" },
    { type: "agentsPage", act: "default", host: null, key: "nobody" },
    { type: "agentsPage", act: "default", host: null, key: "server-1" },
    { type: "agentsPage", act: "startsWith", host: null, key: "gemini", kind: "color", value: "x" },
    { type: "agentsPage", act: "startsWith", host: null, key: "gemini", kind: "model", value: "a\nb" },
    { type: "agentsPage", act: "star", host: null, key: "gemini", model: "", on: true },
    { type: "agentsPage", act: "star", host: null, key: "gemini", model: "m" },
    { type: "agentsPage", act: "newChat", host: null, key: "gemini", account: ".claude-work" }, // (Claude's alone)
    { type: "agentsPage", act: "newChat", host: null, key: "claude-code", account: "../x" },
  ]) assert.equal(agentsAsk(m), null, JSON.stringify(m));
  const { hear, stateDir } = pageOf();
  const t = lastAgents(await hear({ type: "agentsPage", act: "load", host: "nowhere" }));
  assert.deepEqual([t.agents, t.problem], [[], "nowhere isn't one of the hosts shown now."]);
  await hear({ type: "agentsPage", act: "allow", host: "nowhere", agent: "gemini" });
  assert.equal(fs.existsSync(path.join(stateDir, CONSENT_FILE)), false, "nothing done on a host not shown");
});

test("a host shown whose last check failed: said so, its last-known list kept, and what's set for every machine still set", async () => {
  const { hear, page, fake } = pageOf({ labFound: [{ agentId: "goose", bin: "goose", path: "/home/me/.local/bin/goose" }] });
  await hear({ type: "agentsPage", act: "load", host: "lab" });
  let searched = 0;
  const p = (page as unknown as { p: AgentsPagePorts }).p;
  p.state = () => ({ status: null, hosts: [{ name: "lab", ok: false, error: "timed out", result: { groups: [] } } as unknown as HostState] });
  p.find = async () => (searched++, []);
  let t = lastAgents(await hear({ type: "agentsPage", act: "load", host: "lab" }));
  assert.deepEqual([t.problem, t.checking, searched], ["lab didn't answer its last check.", false, 0]);
  assert.deepEqual([row(t, "goose").found, row(t, "goose").ready], ["/home/me/.local/bin/goose", false]);
  assert.ok(t.on.some((o) => o.host === "lab"), "still the one picked");
  t = lastAgents(await hear({ type: "agentsPage", act: "add", host: "lab", agent: "goose" }));
  assert.deepEqual([row(t, "goose").added, t.problem], [true, "lab didn't answer its last check."]);
  t = lastAgents(await hear({ type: "agentsPage", act: "default", host: "lab", key: "goose" }));
  assert.deepEqual([t.newChatAgent, t.said], ["goose", undefined]);
  await hear({ type: "agentsPage", act: "trust", host: "lab", agent: "goose" });
  t = lastAgents(await hear({ type: "agentsPage", act: "remove", host: "lab", agent: "goose" }));
  assert.deepEqual([row(t, "goose").added, fake.values.get("newChatAgent") ?? ""], [false, ""]);
  assert.ok(!page.now().agents.on.some((o) => o.host === "lab"), "not offered where it can't be picked for anything");
});

test("on a host: what it found there; your own command isn't offered there; a search that fails says why", async () => {
  const { hear } = pageOf({ labFound: [{ agentId: "opencode", bin: "opencode", path: "/home/me/.opencode/bin/opencode" }] });
  const t = lastAgents(await hear({ type: "agentsPage", act: "load", host: "lab" }));
  assert.deepEqual([t.host, row(t, "opencode").found, row(t, "opencode").ask], ["lab", "/home/me/.opencode/bin/opencode", false]);
  assert.deepEqual(t.opencode, { own: "/home/me/.opencode/bin/opencode", copy: "", installing: false }, "its version not read yet: nothing said of it");
  // (a model server's chat that started there read its version: said, for which OpenCode its chats use)
  keepOwn(machineOf("lab"), "/home/me/.opencode/bin/opencode", "1:2:3", ownOpenCode("1.1.1"));
  const read = lastAgents(await hear({ type: "agentsPage", act: "load", host: "lab" }));
  assert.deepEqual(read.opencode.checked, { version: "1.1.1", usable: false, why: "your OpenCode 1.1.1 is older than 2.5.1" });
  // (Refresh: forgotten, so an OpenCode updated since isn't said to be the old one; the next start there reads it again)
  const fresh = lastAgents(await hear({ type: "agentsPage", act: "refresh", host: "lab" }));
  assert.equal(fresh.opencode.checked, undefined);
  assert.equal(row(fresh, "opencode").ready, true);
  const failing = pageOf();
  (failing.page as unknown as { p: AgentsPagePorts }).p.find = async () => { throw new Error("lab: ssh: connect to host lab port 22: No route to host"); };
  const f = lastAgents(await failing.hear({ type: "agentsPage", act: "load", host: "lab" }));
  assert.equal(f.problem, "Couldn't check lab. lab: ssh: connect to host lab port 22: No route to host.");
  // (found there before, then a search that fails as the section loads again: none ready there, as New Chat offers
  // none, till one answers again)
  const p = (failing.page as unknown as { p: AgentsPagePorts }).p;
  p.find = async () => [{ agentId: "opencode", bin: "opencode", path: "/home/me/.opencode/bin/opencode" }];
  assert.equal(row(lastAgents(await failing.hear({ type: "agentsPage", act: "refresh", host: "lab" })), "opencode").ready, true);
  p.find = async () => { throw new Error("lab: ssh: connect to host lab port 22: No route to host"); };
  const after = lastAgents(await failing.hear({ type: "agentsPage", act: "load", host: "lab" }));
  assert.deepEqual([after.problem !== undefined, after.agents.filter((a) => a.ready).map((a) => a.id)], [true, []]);
});

test("Sign in…: the agent's ways there, its process started for them; one way runs as New Chat's sign-in runs it", async () => {
  const OAUTH: AuthAction = { kind: "agent", methodId: "oauth", label: "Sign in with Google" };
  const started: string[] = [];
  const acp: Partial<AcpHost> = {
    signInWays: async (_m, agent, launch) => (started.push(`${agent} ${launch.argv[0]}`), { ok: true, ways: [OAUTH] }),
    authState: () => ({ signedIn: false, label: null }),
  };
  const { hear, signIns } = pageOf({ found: [{ agentId: "gemini", bin: "gemini", path: GEMINI_PATH }], acp });
  let t = lastAgents(await hear({ type: "agentsPage", act: "load", host: null }));
  assert.equal(row(t, "gemini").signedIn, false);
  t = lastAgents(await hear({ type: "agentsPage", act: "signIn", host: null, agent: "gemini" }));
  assert.deepEqual([started, signIns, t.said], [[`acp:gemini ${GEMINI_PATH}`], [["acp:gemini", "oauth", ""]], undefined]);
  t = lastAgents(await hear({ type: "agentsPage", act: "signIn", host: null, agent: "codex-acp" }));
  assert.equal(t.said, "Codex isn't installed on this computer.");
  // (why it didn't go, or the variable to set, is the page's to say)
  for (const signedIn of [{ ok: false, message: "Couldn't open a terminal: none found" }, { ok: true, message: "Set GEMINI_API_KEY in Talpy Den's environment." }]) {
    const { hear: again } = pageOf({ found: [{ agentId: "gemini", bin: "gemini", path: GEMINI_PATH }], acp, signedIn });
    await again({ type: "agentsPage", act: "load", host: null });
    t = lastAgents(await again({ type: "agentsPage", act: "signIn", host: null, agent: "gemini" }));
    assert.deepEqual([t.said, t.saidOn], [signedIn.message, "gemini"]);
  }
});

// ---------------------------------------------------------------- model servers

test("Sign Out…: offered where the agent says it can, asked first; what it came to", async () => {
  const outs: string[] = [];
  const acp: Partial<AcpHost> = {
    signOut: async (m, agent) => (outs.push(`${m.kind === "here" ? "" : m.ident}|${agent}`), { ok: true, message: "" }),
    authState: () => ({ signedIn: true, label: null }), canSignOut: (_m, agent) => agent === "acp:codex-acp",
  };
  const { hear, fake } = pageOf({ found: [{ agentId: "gemini", bin: "gemini", path: GEMINI_PATH }], acp });
  const t = lastAgents(await hear({ type: "agentsPage", act: "load", host: null }));
  assert.deepEqual([row(t, "gemini").signOut, row(t, "codex-acp").signOut], [undefined, true]);
  fake.answer.message = () => undefined;
  assert.equal(lastAgents(await hear({ type: "agentsPage", act: "signOut", host: "lab", agent: "codex-acp" })).said, undefined);
  assert.deepEqual([outs, fake.recorded.messages.at(-1)?.text], [[], "Sign out of Codex on lab?"], "Cancel: nothing");
  fake.answer.message = () => "Sign Out";
  assert.equal(lastAgents(await hear({ type: "agentsPage", act: "signOut", host: "lab", agent: "codex-acp" })).said, "Signed out of Codex on lab.");
  assert.deepEqual(outs, ["lab|acp:codex-acp"]);
});

test("model servers: a key kept in the keyring alone, never told or written; its models asked for with it", async () => {
  const k = spyKeyring();
  const url = "https://models.example.com/v1";
  const { hear, fake, fetched, told } = pageOf({ keyring: k.keyring, models: { [url]: ["m-large", "m-small"] } });
  await hear({ type: "agentServers", act: "load" });
  const after = await hear({ type: "agentServers", act: "add", name: "Work models", url: "https://models.example.com/v1/chat/completions", key: KEY });
  const s = lastServers(after);
  assert.deepEqual(lastAgents(after).servers, [{ key: `server-${serverId(url)}`, name: "Work models (OpenCode)" }], "the page's cards named again, with it");
  assert.deepEqual(fake.values.get("modelServers"), [{ name: "Work models", url }]);
  const { options, starts, starred, recent, ...server } = s.servers[0];
  assert.deepEqual([server, s.servers.length], [{ id: serverId(url), name: "Work models", url, key: "stored", models: ["m-large", "m-small"], problem: "", agent: `server-${serverId(url)}` }, 1]);
  assert.deepEqual([options?.models.map((c) => c.value), starts, starred, recent], [["", "m-large", "m-small"], { model: "", effort: "", mode: "" }, [], []], "an agent as any other: what its new chats can start with");
  assert.equal(k.held.get(serverId(url)), KEY);
  assert.deepEqual(fetched.filter((f) => f.url === `${url}/models`).map((f) => f.auth), [true]);
  const everything = JSON.stringify([told, [...fake.values], fake.recorded]);
  assert.ok(!everything.includes(KEY), "the key in no message, setting or record");
  // (models whose names have { or }, which OpenCode would read as settings: not listed, how many said)
  const odd = pageOf({ keyring: k.keyring, models: { [url]: ["m-large", "{file:~/.ssh/id_rsa}", "{env:HOME}"] } });
  odd.fake.values.set("modelServers", [{ name: "Work models", url }]);
  const o = lastServers(await odd.hear({ type: "agentServers", act: "load" })).servers[0];
  assert.deepEqual([o.models, o.left], [["m-large"], 2]);
});

test("model servers: a key the keyring didn't give says so (it may be locked), never that none is stored; a failing keyring says why", async () => {
  const url = "https://models.example.com/v1";
  const locked = spyKeyring({ locked: true });
  const a = pageOf({ keyring: locked.keyring });
  a.fake.values.set("modelServers", [{ name: "Work", url }]);
  assert.equal(lastServers(await a.hear({ type: "agentServers", act: "load" })).servers[0].key, NO_KEY_FOUND);
  const failing = pageOf({ keyring: spyKeyring({ lookupFails: true }).keyring });
  failing.fake.values.set("modelServers", [{ name: "Work", url }]);
  assert.equal(lastServers(await failing.hear({ type: "agentServers", act: "load" })).servers[0].key, "The desktop keyring couldn't be read (secret-tool exit 3).");
  const none = pageOf({ keyring: spyKeyring({ available: false }).keyring });
  none.fake.values.set("modelServers", [{ name: "Work", url }]);
  const s = lastServers(await none.hear({ type: "agentServers", act: "load" }));
  assert.deepEqual([s.keyring, s.servers[0].key], [false, "The desktop keyring can't be reached."]);
});

test("model servers: a name another one has is refused, however it's spaced or capitalized; one that keeps its name is saved", async () => {
  const [a, b] = ["https://a.example/v1", "https://b.example/v1"];
  const { hear, fake } = pageOf();
  await hear({ type: "agentServers", act: "add", name: "Work models", url: a, key: "" });
  let s = lastServers(await hear({ type: "agentServers", act: "add", name: " work  Models", url: b, key: "" }));
  assert.deepEqual([s.said, s.ok, fake.values.get("modelServers")], ["There's a server called Work models already.", undefined, [{ name: "Work models", url: a }]]);
  await hear({ type: "agentServers", act: "add", name: "Home", url: b, key: "" });
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(b), name: "WorkModels", url: b, key: null }));
  assert.deepEqual([s.said, (fake.values.get("modelServers") as unknown[])[1]], ["There's a server called Work models already.", { name: "Home", url: b }]);
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(b), name: "home", url: b, key: null }));
  assert.deepEqual([s.said, (fake.values.get("modelServers") as unknown[])[1]], [undefined, { name: "home", url: b }]);
  // (two alike in the settings file: each can still get a key or another address)
  fake.values.set("modelServers", [{ name: "Same", url: a }, { name: "Same", url: b }]);
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(b), name: "Same", url: "https://c.example/v1", key: null }));
  assert.deepEqual((fake.values.get("modelServers") as unknown[])[1], { name: "Same", url: "https://c.example/v1" });
});

// Goose with this computer's Ollama, as New Chat offers it: its models are in goose's list, and can be its default
test("goose on this computer has its local Ollama's models in its list, once Ollama answered; one of them can be its default or starred", async () => {
  const models: Record<string, string[]> = {};
  const { hear, page, fake } = pageOf({ found: [{ agentId: "goose", bin: "goose", path: "/home/me/.local/bin/goose" }], models });
  fake.values.set("agents", { goose: true });
  fake.values.set("agentStartsWith", { goose: { model: "ollama:qwen3:8b" } });
  // (not heard from: the one set stays in the list as it is)
  let g = row(lastAgents(await hear({ type: "agentsPage", act: "load", host: null })), "goose");
  assert.deepEqual(g.options?.models, [{ value: "ollama:qwen3:8b", label: "qwen3:8b", detail: "Ollama" }]);
  models["http://127.0.0.1:11434/v1"] = ["llama3", "qwen3:8b"];
  const told = await hear({ type: "agentServers", act: "load" });
  const goose = [{ value: "ollama:llama3", label: "llama3", detail: "Ollama" }, { value: "ollama:qwen3:8b", label: "qwen3:8b", detail: "Ollama" }];
  assert.deepEqual(row(lastAgents(told), "goose").options?.models, goose, "told as Ollama's models come");
  assert.equal((await hear({ type: "agentServers", act: "load" })).filter((t) => t.type === "agentsPage").length, 0, "the same ones: not told again");
  let t = lastAgents(await hear({ type: "agentsPage", act: "startsWith", host: null, key: "goose", kind: "model", value: "ollama:llama3" }));
  assert.deepEqual([t.said, row(t, "goose").starts?.model], [undefined, "ollama:llama3"]);
  t = lastAgents(await hear({ type: "agentsPage", act: "star", host: null, key: "goose", model: "ollama:qwen3:8b", on: true }));
  assert.deepEqual([t.said, row(t, "goose").starred], [undefined, ["ollama:qwen3:8b"]]);
  t = lastAgents(await hear({ type: "agentsPage", act: "startsWith", host: null, key: "goose", kind: "model", value: "ollama:none" }));
  assert.equal(t.said, "That request isn't valid.");
  t = lastAgents(await hear({ type: "agentsPage", act: "load", host: "lab" }));
  assert.deepEqual(row(t, "goose").options?.models, [], "this computer's alone");
});

test("an agent or a model server removed: what it last offered goes with it, on every machine; a server VS Code lists too keeps its models", async () => {
  const [a, b] = ["https://a.example/v1", "https://b.example/v1"];
  const { hear, fake, stateDir, config } = pageOf({ models: { [a]: ["m"], [b]: ["m"] } });
  fake.values.set("agents", { gemini: true, goose: true });
  const kept = new KeptOptions(stateDir);
  const MODE = [{ id: "mode", name: "Mode", category: "mode", type: "select", value: "ask", options: [{ value: "ask", name: "Ask" }] }] as never;
  for (const agent of ["acp:gemini", "acp:goose"] as const) for (const m of ["", "lab"]) kept.note(m, agent, MODE, true);
  await hear({ type: "agentsPage", act: "remove", host: null, agent: "goose" });
  assert.deepEqual(Object.keys(kept.all()).sort(), ["gemini\t", "gemini\tlab"]);
  await hear({ type: "agentServers", act: "add", name: "Work", url: a, key: "" });
  kept.note("lab", serverAgentId(serverId(a)), MODE, true);
  await hear({ type: "agentServers", act: "edit", id: serverId(a), name: "Work", url: b, key: null });
  const servers = () => Object.keys(kept.all()).filter((k) => k.startsWith("server-")).length;
  assert.equal(servers(), 3, "the old address's, for its earlier chats, and the new one's");
  fs.mkdirSync(path.join(config, "Code", "User"), { recursive: true });
  fs.writeFileSync(path.join(config, "Code", "User", "settings.json"), JSON.stringify({ "talpyDen.modelServers": [{ name: "Work", url: b }] }));
  await hear({ type: "agentServers", act: "remove", id: serverId(b) });
  assert.deepEqual([fake.values.get("modelServers"), servers()], [undefined, 3], "listed in VS Code still");
  fs.rmSync(path.join(config, "Code"), { recursive: true });
  fake.values.set("modelServers", [{ name: "Work", url: b }]);
  await hear({ type: "agentServers", act: "remove", id: serverId(b) });
  assert.equal(servers(), 0);
});

// No secret-tool or session bus at all (VS Code alone on a desktop without libsecret's tools): a server that needs no
// key works all the same; one that has a key can't be kept
test("model servers: without a keyring, one is added, moved and removed, saying a key may be there; a key typed is refused", async () => {
  const [a, b] = ["http://127.0.0.1:8000/v1", "http://127.0.0.1:9000/v1"];
  const { hear, fake } = pageOf({ keyring: spyKeyring({ available: false }).keyring, models: { [a]: ["m"], [b]: ["m"] } });
  await hear({ type: "agentServers", act: "add", name: "Work", url: a, key: "" });
  let s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(a), name: "Work", url: b, key: null }));
  assert.deepEqual([s.said, fake.values.get("modelServers")], [undefined, [{ name: "Work", url: b }]]);
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(b), name: "Work", url: a, key: KEY }));
  assert.deepEqual([s.ok, fake.values.get("modelServers")], [undefined, [{ name: "Work", url: b }]], "a key that can't be kept: nothing changed");
  s = lastServers(await hear({ type: "agentServers", act: "remove", id: serverId(b) }));
  assert.deepEqual([fake.values.get("modelServers"), s.said, s.ok], [undefined, `Work is removed. Any key it has is still in the keyring. ${KEYRING_GONE}`, true]);
  assert.equal(fake.recorded.messages.at(-1)?.options?.detail, "It's taken off the list. Any key it has stays: the desktop keyring can't be reached.");
});

test("model servers: entries written by hand that aren't servers are kept as they are through an add, an edit and a remove", async () => {
  const k = spyKeyring();
  const { hear, fake } = pageOf({ keyring: k.keyring });
  const odd = [{ name: "With a key", url: "https://a.example/v1", key: "x" }, "not a server", { name: "Plain http", url: "http://far.example/v1" }];
  fake.values.set("modelServers", [...odd, { name: "Mine", url: "https://b.example/v1" }]);
  let s = lastServers(await hear({ type: "agentServers", act: "load" }));
  assert.deepEqual([s.servers.map((x) => x.name), s.kept], [["Mine"], 3]);
  await hear({ type: "agentServers", act: "add", name: "Other", url: "https://c.example", key: "" });
  assert.deepEqual(fake.values.get("modelServers"), [...odd, { name: "Mine", url: "https://b.example/v1" }, { name: "Other", url: "https://c.example/v1" }]);
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId("https://b.example/v1"), name: "Mine again", url: "https://b.example/v1", key: null }));
  assert.deepEqual((fake.values.get("modelServers") as unknown[]).slice(0, 4), [...odd, { name: "Mine again", url: "https://b.example/v1" }]);
  fake.answer.message = () => undefined;
  s = lastServers(await hear({ type: "agentServers", act: "remove", id: serverId("https://c.example/v1") }));
  assert.equal((fake.values.get("modelServers") as unknown[]).length, 5, "Remove… asks first: Cancel keeps it");
  assert.deepEqual(fake.recorded.messages.at(-1), { level: "warning", text: "Remove Other?", actions: ["Remove"],
    options: { modal: true, detail: "It's taken off the list, and any key it has is deleted from the desktop keyring. This can't be undone." } });
  fake.answer.message = (_text, actions) => (actions.includes("Remove") ? "Remove" : undefined);
  s = lastServers(await hear({ type: "agentServers", act: "remove", id: serverId("https://c.example/v1") }));
  assert.deepEqual(fake.values.get("modelServers"), [...odd, { name: "Mine again", url: "https://b.example/v1" }]);
  assert.equal(s.said, `Other is removed. ${NO_KEY_FOUND}`, "no key found: said as the keyring can't tell none from locked");
});

test("model servers: an edit moves the key with a new address; a remove whose key the keyring didn't clear keeps the server", async () => {
  const k = spyKeyring();
  const { hear, fake } = pageOf({ keyring: k.keyring });
  await hear({ type: "agentServers", act: "add", name: "Work", url: "https://a.example/v1", key: KEY });
  await hear({ type: "agentServers", act: "edit", id: serverId("https://a.example/v1"), name: "Work", url: "https://b.example/v1", key: null });
  assert.deepEqual([[...k.held.keys()], fake.values.get("modelServers")], [[serverId("https://b.example/v1")], [{ name: "Work", url: "https://b.example/v1" }]]);
  // (the settings file not written: the key stays where the server listed finds it)
  const update = fake.settings.update;
  (fake.settings as { update: typeof update }).update = async () => { throw new Error("The settings file can't be read."); };
  let s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId("https://b.example/v1"), name: "Work", url: "https://c.example/v1", key: null }));
  assert.deepEqual([s.said, [...k.held.keys()], fake.values.get("modelServers")],
    ["The settings file can't be read.", [serverId("https://b.example/v1")], [{ name: "Work", url: "https://b.example/v1" }]]);
  (fake.settings as { update: typeof update }).update = update;
  // (a key the keyring doesn't keep at the new address: the server back where its key is)
  const store = k.keyring.store;
  k.keyring.store = async () => { throw new Error("The desktop keyring didn't keep the key (secret-tool exit 3)."); };
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId("https://b.example/v1"), name: "Work", url: "https://c.example/v1", key: null }));
  assert.deepEqual([s.said, [...k.held.keys()], fake.values.get("modelServers")],
    ["The desktop keyring didn't keep the key (secret-tool exit 3).", [serverId("https://b.example/v1")], [{ name: "Work", url: "https://b.example/v1" }]]);
  k.keyring.store = store;
  const failing = pageOf({ keyring: spyKeyring({ clearFails: true }).keyring });
  failing.fake.values.set("modelServers", [{ name: "Work", url: "https://b.example/v1" }]);
  s = lastServers(await failing.hear({ type: "agentServers", act: "remove", id: serverId("https://b.example/v1") }));
  assert.deepEqual([failing.fake.values.get("modelServers"), s.said],
    [[{ name: "Work", url: "https://b.example/v1" }], "The desktop keyring didn't remove the key (secret-tool exit 3). Work is kept."]);
});

// Remove Key: asked first (the key can't be brought back), by the server's saved name; Cancel removes nothing
test("model servers: Remove Key asks first; Cancel keeps the key, Remove Key deletes it and keeps the server as saved", async () => {
  const k = spyKeyring();
  const { hear, fake } = pageOf({ keyring: k.keyring });
  await hear({ type: "agentServers", act: "add", name: "Work", url: "https://a.example/v1", key: KEY });
  const id = serverId("https://a.example/v1");
  fake.answer.message = () => undefined;
  const told = await hear({ type: "agentServers", act: "edit", id, name: "Work", url: "https://a.example/v1", key: "" });
  let s = lastServers(told);
  assert.deepEqual(fake.recorded.messages.at(-1), { level: "warning", text: "Remove the key for Work?", actions: ["Remove Key"],
    options: { modal: true, detail: "It's deleted from the keyring." } });
  assert.deepEqual([k.held.get(id), s.said], [KEY, undefined], "Cancel: the key kept, nothing said");
  // (while the question waits for your answer, the page is told so: it says nothing runs; then that it runs again)
  assert.deepEqual(told.filter((t): t is ServersTold => t.type === "agentServers").map((t) => [t.busy, !!t.asking]), [[true, false], [true, true], [true, false], [false, false], [false, false]]);
  fake.answer.message = (_text, actions) => (actions.includes("Remove Key") ? "Remove Key" : undefined);
  // (a name and address edited in the form but not saved aren't taken)
  s = lastServers(await hear({ type: "agentServers", act: "edit", id, name: "Unsaved", url: "https://b.example/v1", key: "" }));
  assert.deepEqual([k.held.has(id), fake.values.get("modelServers"), s.said], [false, [{ name: "Work", url: "https://a.example/v1" }], undefined]);
});

test("model servers: an address checked as the setting keeps it; the local ones found where they answer, set to this computer alone", async () => {
  const { hear, fake } = pageOf({ models: { "http://127.0.0.1:11434/v1": ["llama3"] } });
  let s = lastServers(await hear({ type: "agentServers", act: "add", name: "Far", url: "http://far.example/v1", key: "" }));
  assert.deepEqual([s.said, fake.values.has("modelServers")], ["Use https:// for a server that isn't on this computer.", false]);
  s = lastServers(await hear({ type: "agentServers", act: "load" }));
  assert.deepEqual(s.local.map((x) => [x.name, x.local, x.models, x.key]), [["Ollama", "ollama", ["llama3"], "none"]]);
  s = lastServers(await hear({ type: "agentServers", act: "local", local: { ollama: "http://far.example:11434", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" } }));
  assert.deepEqual([s.said, fake.values.has("localModels")], ["Ollama: enter an address on this computer, such as http://127.0.0.1:11434.", false]);
  await hear({ type: "agentServers", act: "local", local: { ollama: "http://localhost:11500", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" } });
  assert.deepEqual(fake.values.get("localModels"), { ollama: "http://localhost:11500", lmstudio: "http://127.0.0.1:1234", llamacpp: "http://127.0.0.1:8080" });
  for (const m of [
    { type: "agentServers", act: "remove", id: "abc" },
    { type: "agentServers", act: "add", name: "x", url: "https://a.example", key: "k".repeat(8193) },
    { type: "agentServers", act: "add", name: "x", url: "https://a.example" },
    { type: "agentServers", act: "local", local: { ollama: "http://127.0.0.1:1", lmstudio: "http://127.0.0.1:2" } },
    { type: "agentServers", act: "local", local: { ollama: "a", lmstudio: "b", llamacpp: "c", other: "d" } },
  ]) assert.equal(serversAsk(m), null, JSON.stringify(m).slice(0, 60));
});

// Keys of servers no longer listed (one taken out of the settings file by hand, an old key an edit couldn't remove):
// found as the section loads or after a remove (the keyring's list: whose keys it holds, never a key), counted, and
// deleted only after you say yes. A server VS Code's own settings list counts as listed (its key is the same keyring's);
// when whose keys they are can't be told (the keyring's list, entries that aren't servers, VS Code's settings that
// can't be read), none is counted
test("model servers: keys of servers no longer listed, counted as the section loads, deleted only after a yes; listed servers' and VS Code's kept", async () => {
  const [a, b, c] = ["a", "b", "c"].map((n) => `https://${n}.example.org/v1`);
  const k = spyKeyring();
  const { hear, fake, config } = pageOf({ keyring: k.keyring });
  for (const url of [a, b, c]) k.held.set(serverId(url), KEY);
  fake.values.set("modelServers", [{ name: "A", url: a }]);
  fs.mkdirSync(path.join(config, "Code", "User"), { recursive: true });
  fs.writeFileSync(path.join(config, "Code", "User", "settings.json"), `// VS Code's\n{ "talpyDen.modelServers": [{ "name": "C", "url": "${c}" }], }\n`);
  let s = lastServers(await hear({ type: "agentServers", act: "load" }));
  assert.equal(s.orphans, 1, "B's: neither Talpy Den's settings nor VS Code's list it");
  fake.answer.message = () => undefined;
  s = lastServers(await hear({ type: "agentServers", act: "sweep" }));
  assert.deepEqual([[...k.held.keys()].length, s.orphans], [3, 1], "Cancel: nothing deleted");
  assert.deepEqual(fake.recorded.messages.at(-1), { level: "warning", text: "Delete 1 key from the desktop keyring?", actions: ["Delete"],
    options: { modal: true, detail: "It belongs to a model server that's no longer listed. Talpy Den looked in its own settings and in those of VS Code, VS Code Insiders, VSCodium and Code - OSS. It can't see another editor's: if you use Talpy Den in one, a server there may still need it. This can't be undone." } });
  fake.answer.message = (_text, actions) => (actions.includes("Delete") ? "Delete" : undefined);
  k.asked.length = 0;
  s = lastServers(await hear({ type: "agentServers", act: "sweep" }));
  assert.deepEqual([[...k.held.keys()], s.orphans, s.said], [[serverId(a), serverId(c)], 0, undefined]);
  assert.deepEqual(k.asked.filter((x) => x.startsWith("clear")), [`clear ${serverId(b).slice(0, 8)}`], "B's alone");
  // two at once, said as two
  k.held.set(serverId("https://d.example.org/v1"), KEY);
  k.held.set(serverId("https://e.example.org/v1"), KEY);
  fake.values.set("modelServers", [{ name: "A", url: a }]);
  assert.equal(lastServers(await hear({ type: "agentServers", act: "load" })).orphans, 2);
  await hear({ type: "agentServers", act: "sweep" });
  assert.equal(fake.recorded.messages.at(-1)?.text, "Delete 2 keys from the desktop keyring?");
  assert.equal(fake.recorded.messages.at(-1)?.options?.detail, "They belong to model servers that are no longer listed. Talpy Den looked in its own settings and in those of VS Code, VS Code Insiders, VSCodium and Code - OSS. It can't see another editor's: if you use Talpy Den in one, a server there may still need one of them. This can't be undone.");
  assert.deepEqual([...k.held.keys()], [serverId(a), serverId(c)]);
  assert.ok(!JSON.stringify([fake.recorded, [...fake.values]]).includes(KEY), "no key anywhere");
  // (a Flatpak VS Code's settings: read as well)
  const f = "https://f.example.org/v1";
  k.held.set(serverId(f), KEY);
  const flatpak = path.join(root, ".var", "app", "com.visualstudio.code", "config", "Code", "User");
  fs.mkdirSync(flatpak, { recursive: true });
  try {
    fs.writeFileSync(path.join(flatpak, "settings.json"), `{ "talpyDen.modelServers": [{ "name": "F", "url": "${f}" }] }\n`);
    assert.equal(lastServers(await hear({ type: "agentServers", act: "load" })).orphans, 0);
  } finally {
    fs.rmSync(path.join(root, ".var"), { recursive: true, force: true });
  }
});

// The app and VS Code list their servers each in its own settings, and share a key by the server's address: one still
// listed in the other keeps it
test("model servers: a key stays while VS Code (from there: the app, or another edition) lists the server too, and that's said", async () => {
  const [a, b, c] = ["a", "b", "c"].map((n) => `https://${n}.example.org/v1`);
  const listIn = (config: string, folder: string, key: string, ...urls: string[]) => {
    fs.mkdirSync(path.join(config, folder), { recursive: true });
    fs.writeFileSync(path.join(config, folder, "settings.json"), JSON.stringify({ [key]: urls.map((url) => ({ name: "A", url })) }));
  };
  const open = (client: "app" | "vscode") => {
    const k = spyKeyring();
    const p = pageOf({ keyring: k.keyring, client });
    for (const url of [a, b]) k.held.set(serverId(url), KEY);
    p.fake.values.set("modelServers", [{ name: "A", url: a }, { name: "B", url: b }]);
    return { ...p, held: () => [...k.held.keys()], asked: () => p.fake.recorded.messages.at(-1)?.options?.detail };
  };
  let p = open("app");
  listIn(p.config, "Code/User", "talpyDen.modelServers", a);
  fs.mkdirSync(path.join(p.config, "VSCodium", "User"), { recursive: true });
  fs.writeFileSync(path.join(p.config, "VSCodium", "User", "settings.json"), "{ not json"); // (one that can't be read hides none of the others)
  let s = lastServers(await p.hear({ type: "agentServers", act: "edit", id: serverId(a), name: "A", url: a, key: "" }));
  assert.deepEqual([s.said, s.ok, p.fake.recorded.messages.length, p.held()],
    ["The key is kept: VS Code lists this server too, with the same key. Remove the server there first.", undefined, 0, [serverId(a), serverId(b)]]);
  s = lastServers(await p.hear({ type: "agentServers", act: "edit", id: serverId(a), name: "A", url: c, key: null }));
  assert.deepEqual([s.said, s.ok, p.held()], ["Its key is kept for the old address too: VS Code still lists the server there.", true, [serverId(a), serverId(b), serverId(c)]]);
  p = open("app");
  listIn(p.config, "Code/User", "talpyDen.modelServers", a);
  s = lastServers(await p.hear({ type: "agentServers", act: "remove", id: serverId(a) }));
  assert.deepEqual([s.said, p.held(), p.fake.values.get("modelServers"), p.asked()], [undefined, [serverId(a), serverId(b)], [{ name: "B", url: b }],
    "It's taken off the list. Any key it has stays in the desktop keyring: VS Code lists this server too, with the same key."]);
  await p.hear({ type: "agentServers", act: "remove", id: serverId(b) });
  assert.deepEqual(p.held(), [serverId(a)], "B's: listed nowhere else");
  // (from VS Code: its own settings are among those looked at)
  p = open("vscode");
  listIn(p.config, "Code/User", "talpyDen.modelServers", a, b);
  listIn(p.config, "talpy-den", "modelServers", a);
  await p.hear({ type: "agentServers", act: "remove", id: serverId(a) });
  assert.match(p.asked() ?? "", /: the Talpy Den app lists this server too, with the same key\.$/);
  await p.hear({ type: "agentServers", act: "remove", id: serverId(b) });
  assert.deepEqual(p.held(), [serverId(a)]);
  p = open("vscode");
  for (const folder of ["Code/User", "VSCodium/User"]) listIn(p.config, folder, "talpyDen.modelServers", b);
  await p.hear({ type: "agentServers", act: "remove", id: serverId(b) });
  assert.match(p.asked() ?? "", /: another VS Code edition lists this server too, with the same key\.$/);
  assert.equal(lastServers(await p.hear({ type: "agentServers", act: "load" })).orphans, 0);
});

test("model servers: no key counted when whose keys they are can't be told; a server removed takes its OpenCode settings file with it", async () => {
  const [a, b] = ["a", "b"].map((n) => `https://${n}.example.org/v1`);
  const keysOf = () => {
    const k = spyKeyring();
    for (const url of [a, b]) k.held.set(serverId(url), KEY);
    return k;
  };
  const orphans = async (o: { keyring: Keyring; servers: unknown[]; vscode?: string }) => {
    const p = pageOf({ keyring: o.keyring });
    p.fake.values.set("modelServers", o.servers);
    if (o.vscode !== undefined) {
      fs.mkdirSync(path.join(p.config, "VSCodium", "User"), { recursive: true });
      fs.writeFileSync(path.join(p.config, "VSCodium", "User", "settings.json"), o.vscode);
    }
    return lastServers(await p.hear({ type: "agentServers", act: "load" })).orphans;
  };
  assert.equal(await orphans({ keyring: keysOf().keyring, servers: [{ name: "A", url: a }] }), 1);
  assert.equal(await orphans({ keyring: spyKeyring({ listed: null }).keyring, servers: [{ name: "A", url: a }] }), 0, "the keyring's list: can't be told");
  assert.equal(await orphans({ keyring: keysOf().keyring, servers: [{ name: "A", url: a }, "not a server"] }), 0, "an entry that isn't a server");
  assert.equal(await orphans({ keyring: keysOf().keyring, servers: [{ name: "A", url: a }], vscode: "{ not json" }), 0, "VS Code's settings that can't be read");
  assert.equal(await orphans({ keyring: Object.assign(keysOf().keyring, { available: async () => false }), servers: [{ name: "A", url: a }] }), 0, "no keyring");
  // (a sweep asked when there's none: nothing asked, nothing deleted)
  const none = pageOf({ keyring: spyKeyring({ listed: null }).keyring });
  const s = lastServers(await none.hear({ type: "agentServers", act: "sweep" }));
  assert.deepEqual([s.said, none.fake.recorded.messages.length], [undefined, 0]);
  // Remove: the server's OpenCode settings files here (stateDir/agents/opencode-<id>-<tag>.json) go too; another's stay
  const k = keysOf();
  const p = pageOf({ keyring: k.keyring });
  p.fake.values.set("modelServers", [{ name: "A", url: a }, { name: "B", url: b }]);
  const fileOf = (url: string, tag: string) => path.join(p.stateDir, "agents", `opencode-${serverId(url)}-${tag}.json`);
  const files = [fileOf(a, "0".repeat(24)), fileOf(a, "f".repeat(24)), fileOf(b, "0".repeat(24))];
  fs.mkdirSync(path.dirname(files[0]), { recursive: true });
  for (const file of files) fs.writeFileSync(file, "{}");
  await p.hear({ type: "agentServers", act: "remove", id: serverId(a) });
  assert.deepEqual([files.map((f) => fs.existsSync(f)), [...k.held.keys()]], [[false, false, true], [serverId(b)]]);
  assert.ok(k.asked.includes("list"), "the keys looked at again once it's removed");
});

// Install OpenCode (the Model servers part, for the machine its agents are shown on): asked first, with where it comes
// from and where it goes; while it runs, told so (one at a time on a machine); then the machine searched again, Talpy
// Den's copy shown; what went wrong said. Never your own OpenCode's row: that's the agent OpenCode
test("Install OpenCode: asked first, run on the machine shown, told while it runs, its copy shown after; what went wrong said", async () => {
  const copy = path.join(root, ".local", "share", "talpy-den", "agents", "opencode", OPENCODE_VERSION, "opencode");
  const installs: string[] = [];
  let result: { ok: true; path: string } | { ok: false; message: string } = { ok: true, path: copy };
  let release = () => undefined as void;
  const found: Found[] = [];
  const { hear, fake } = pageOf({
    found,
    install: async (m) => {
      installs.push(m.kind === "here" ? "here" : m.ident);
      await new Promise<void>((r) => (release = r));
      if (result.ok) found.push({ agentId: COPY_ID, bin: "talpy-den:opencode", path: copy });
      return result;
    },
  });
  let t = lastAgents(await hear({ type: "agentsPage", act: "load", host: null }));
  assert.deepEqual(t.opencode, { own: "", copy: "", installing: false });
  fake.answer.message = () => undefined;
  t = lastAgents(await hear({ type: "agentsPage", act: "installOpenCode", host: null }));
  assert.deepEqual([installs, t.opencode.installing], [[], false], "Cancel: nothing");
  assert.deepEqual(fake.recorded.messages.at(-1), { level: "info", text: "Install Talpy Den's copy of OpenCode on this computer?", actions: ["Install"],
    options: { modal: true, detail: `Talpy Den downloads OpenCode ${OPENCODE_VERSION} from its release on GitHub, checks it against the checksum Talpy Den ` +
      "has for it, and puts it in ~/.local/share/talpy-den/agents/opencode. Only your model servers' chats use it, where your own OpenCode isn't installed, " +
      "or isn't version 2.5.1 or later (before 3.0). The agent OpenCode in New Chat needs an install of its own." } });
  fake.answer.message = (_text, actions) => (actions.includes("Install") ? "Install" : undefined);
  const told: AgentsTold[] = [];
  const running = hear({ type: "agentsPage", act: "installOpenCode", host: null });
  await new Promise((r) => setTimeout(r, 20));
  const again = lastAgents(await hear({ type: "agentsPage", act: "installOpenCode", host: null }));
  assert.deepEqual([again.opencode.installing, installs], [true, ["here"]], "one at a time: told the one running");
  release();
  for (const x of await running) if (x.type === "agentsPage") told.push(x);
  assert.deepEqual([told[0].opencode.installing, told.at(-1)!.opencode.installing], [true, false], "told at once, then once done");
  // (once it's installed, told as the machine is checked again: the page doesn't show it installing meanwhile)
  const after = told.findIndex((x) => !x.opencode.installing);
  assert.deepEqual([told[after].checking, told.at(-1)!.checking], [true, false]);
  assert.deepEqual(told.at(-1)!.opencode, { own: "", copy, installing: false });
  assert.equal(told.at(-1)!.said, undefined);
  assert.equal(row(told.at(-1)!, "opencode").found, "", "the agent OpenCode: still not found");
  // on lab, and failing
  result = { ok: false, message: "The download didn't match its checksum." };
  const onLab = hear({ type: "agentsPage", act: "installOpenCode", host: "lab" });
  await new Promise((r) => setTimeout(r, 20));
  release();
  t = lastAgents(await onLab);
  assert.deepEqual([installs, t.host, t.opencode.installing, t.opencode.said], [["here", "lab"], "lab", false, "The download didn't match its checksum."]);
  assert.equal(fake.recorded.messages.at(-1)?.text, "Install Talpy Den's copy of OpenCode on lab?");
  assert.match(fake.recorded.messages.at(-1)?.options?.detail ?? "", /puts it in ~\/\.local\/share\/talpy-den\/agents\/opencode on lab\./);
  assert.deepEqual(agentsAsk({ type: "agentsPage", act: "installOpenCode", host: null }), { type: "agentsPage", act: "installOpenCode", host: null });
  assert.equal(agentsAsk({ type: "agentsPage", act: "installOpenCode", host: 3 }), null);
});

// Talpy Den's copy there of an older version than the one it installs now: said, and the same button is its update
test("Talpy Den's copy of an older version: the page is told it can be updated; asked first as an update, its version named", async () => {
  const older = path.join(root, ".local", "share", "talpy-den", "agents", "opencode", "2.0.0", "opencode");
  const installs: string[] = [];
  const { hear, fake } = pageOf({ found: [{ agentId: COPY_ID, bin: "talpy-den:opencode", path: older }], install: async () => (installs.push("here"), { ok: true, path: older }) });
  const t = lastAgents(await hear({ type: "agentsPage", act: "load", host: null }));
  assert.deepEqual(t.opencode, { own: "", copy: older, installing: false, update: true });
  fake.answer.message = (_text, actions) => (actions.includes("Update") ? "Update" : undefined);
  await hear({ type: "agentsPage", act: "installOpenCode", host: null });
  assert.equal(fake.recorded.messages.at(-1)?.text, "Update Talpy Den's copy of OpenCode on this computer?");
  assert.match(fake.recorded.messages.at(-1)?.options?.detail ?? "", /puts it in ~\/\.local\/share\/talpy-den\/agents\/opencode, in place of 2\.0\.0\. Only/);
  assert.deepEqual(installs, ["here"]);
});

// Add and Remove are a setting's alone: an act that runs on the machine (a download, a sign-in) never drops one
test("Add and Remove go through while another act runs on that machine; other acts wait their turn", async () => {
  let go!: () => void;
  const running = new Promise<void>((resolve) => (go = resolve));
  const acp: Partial<AcpHost> = { checkStart: async () => (await running, { ok: true, version: "1" }), authState: () => ({ signedIn: null, label: null }), canSignOut: () => false };
  const { hear, fake, consent } = pageOf({ runners: ["npx"], acp });
  await hear({ type: "agentsPage", act: "load", host: null });
  const first = hear({ type: "agentsPage", act: "allow", host: null, agent: "gemini" });
  const t = lastAgents(await hear({ type: "agentsPage", act: "add", host: null, agent: "goose" }));
  assert.deepEqual([t.busy, row(t, "goose").added, fake.values.get("agents")], ["gemini", true, { goose: true }]);
  assert.equal(row(lastAgents(await hear({ type: "agentsPage", act: "remove", host: null, agent: "goose" })), "goose").added, false);
  await hear({ type: "agentsPage", act: "revoke", host: null, agent: "gemini" });
  assert.equal(consent.allowed("gemini", "0.73.0", "npx", []), true, "one act at a time: not taken");
  go();
  await first;
});

test("Remove, an agent's or a model server's, takes what its new chats start with and its stars along; another's stay", async () => {
  const url = "http://127.0.0.1:8000/v1";
  const server = `server-${serverId(url)}`;
  const { hear, fake } = pageOf({ keyring: spyKeyring().keyring, models: { [url]: ["qwen"] } });
  fake.values.set("agents", { gemini: true, goose: true });
  fake.values.set("modelServers", [{ name: "Box", url }]);
  fake.values.set("agentStartsWith", { gemini: { mode: "yolo" }, goose: { model: "g" }, [server]: { mode: "plan" } });
  fake.values.set("starredModels", { gemini: ["x"], goose: ["g"], [server]: ["qwen"] });
  for (const [key, model] of [["gemini", "x"], ["goose", "g"]]) await noteModel(fake, key, model);
  for (const id of ["\tacp:goose", "lab\tacp:gemini", "\tacp:gemini"]) await noteUsed(fake, id);
  await hear({ type: "agentsPage", act: "remove", host: null, agent: "gemini" });
  assert.deepEqual([fake.values.get("agentStartsWith"), fake.values.get("starredModels")], [{ goose: { model: "g" }, [server]: { mode: "plan" } }, { goose: ["g"], [server]: ["qwen"] }]);
  assert.deepEqual([lastUsed(fake), modelsUsed(fake, "gemini"), modelsUsed(fake, "goose")], [["\tacp:goose"], [], ["g"]]);
  await hear({ type: "agentServers", act: "remove", id: serverId(url) });
  assert.deepEqual([fake.values.get("agentStartsWith"), fake.values.get("starredModels")], [{ goose: { model: "g" } }, { goose: ["g"] }]);
});

test("model servers: a new address keeps the default, what its new chats start with and its stars; a key not kept there leaves them", async () => {
  const [a, b] = ["http://127.0.0.1:8000/v1", "http://127.0.0.1:9000/v1"];
  const [was, now] = [a, b].map((u) => `server-${serverId(u)}`);
  const spy = spyKeyring();
  const { hear, fake } = pageOf({ keyring: spy.keyring, models: { [a]: ["qwen"], [b]: ["qwen"] } });
  await hear({ type: "agentServers", act: "add", name: "Box", url: a, key: KEY });
  fake.values.set("newChatAgent", was);
  fake.values.set("agentStartsWith", { [was]: { mode: "plan", model: "qwen" }, goose: { model: "g" } });
  fake.values.set("starredModels", { [was]: ["qwen"] });
  assert.equal(lastAdded(fake), was);
  await noteModel(fake, was, "qwen");
  for (const id of ["\tw", `lab\tacp:${was}`]) await noteUsed(fake, id);
  const chosen = () => [fake.values.get("newChatAgent"), fake.values.get("agentStartsWith"), fake.values.get("starredModels")];
  const before = chosen();
  const store = spy.keyring.store;
  spy.keyring.store = async () => { throw new Error("The keyring is locked."); };
  await hear({ type: "agentServers", act: "edit", id: serverId(a), name: "Box", url: b, key: null });
  assert.deepEqual(chosen(), before, "put back at its old address");
  spy.keyring.store = store;
  const told = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(a), name: "Box", url: b, key: null }));
  assert.deepEqual(chosen(), [now, { goose: { model: "g" }, [now]: { mode: "plan", model: "qwen" } }, { [now]: ["qwen"] }]);
  assert.deepEqual([told.servers[0].starts, told.servers[0].starred], [{ model: "qwen", effort: "", mode: "plan" }, ["qwen"]]);
  assert.deepEqual([lastUsed(fake), modelsUsed(fake, was), modelsUsed(fake, now), lastAdded(fake)], [[`lab\tacp:${now}`, "\tw"], [], ["qwen"], now]);
});

// What an edit came to: a note of one that's done (ok: the page's window closes, the note on the page) or why it wasn't
test("model servers: a new address says nothing of a key the server didn't have; one that may be locked is said as a note, a refusal without ok", async () => {
  const [a, b, c] = ["a", "b", "c"].map((n) => `https://${n}.example/v1`);
  const spy = spyKeyring();
  const { hear, fake } = pageOf({ keyring: spy.keyring, models: { [a]: ["m"], [b]: ["m"], [c]: ["m"] } });
  await hear({ type: "agentServers", act: "add", name: "Box", url: a, key: "" });
  let s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(a), name: "Box", url: b, key: null }));
  assert.deepEqual([s.said, s.ok, fake.values.get("modelServers")], [undefined, undefined, [{ name: "Box", url: b }]]);
  // (it had one as the page last read it, and none is found now)
  spy.held.set(serverId(b), KEY);
  await hear({ type: "agentServers", act: "load" });
  spy.held.clear();
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(b), name: "Box", url: c, key: null }));
  assert.deepEqual([s.said, s.ok, fake.values.get("modelServers")],
    ["Its key wasn't moved: no key found in the keyring (it may be locked).", true, [{ name: "Box", url: c }]]);
  s = lastServers(await hear({ type: "agentServers", act: "edit", id: serverId(b), name: "Box", url: a, key: null }));
  assert.deepEqual([s.said, s.ok], ["That server isn't listed anymore.", undefined]);
});

test("model servers: a new address takes its chats along: they start on the server as it's listed now; the processes of all of them end", async () => {
  const [a, b, c] = [8000, 9000, 9100].map((port) => `http://127.0.0.1:${port}/v1`);
  const retired: string[] = [];
  const { hear, stateDir } = pageOf({ keyring: spyKeyring().keyring, models: { [a]: ["qwen"], [b]: ["qwen"], [c]: ["qwen"] },
    acp: { retireServer: (id) => void retired.push(id), authState: () => ({ signedIn: null, label: null }), canSignOut: () => false } });
  await hear({ type: "agentServers", act: "add", name: "Box", url: a, key: KEY });
  await hear({ type: "agentServers", act: "edit", id: serverId(a), name: "Box", url: b, key: null });
  await hear({ type: "agentServers", act: "edit", id: serverId(b), name: "Big box", url: c, key: null });
  const now = { id: serverId(c), name: "Big box" };
  assert.deepEqual([a, b, c].map((url) => serverOf(stateDir, serverId(url), [now])), [now, now, now]);
  assert.deepEqual([a, b].map((url) => agentInfo(serverAgentId(serverId(url))).name), ["Big box (OpenCode)", "Big box (OpenCode)"]);
  retired.length = 0;
  await hear({ type: "agentServers", act: "edit", id: serverId(c), name: "Big box", url: c, key: "another" });
  assert.deepEqual(new Set(retired), new Set([a, b, c].map(serverId)), "each holds the key it started with");
});

test("model servers: one added while a slow one is asked for its models is listed once it's saved, and asked for its own", async () => {
  let go!: () => void;
  const slow = new Promise<void>((resolve) => (go = resolve));
  const { hear, fake, told } = pageOf({ models: { "http://127.0.0.1:8000/v1": ["big"], "http://127.0.0.1:9000/v1": ["qwen"] }, slow: { "http://127.0.0.1:8000/v1": slow } });
  fake.values.set("modelServers", [{ name: "Slow", url: "http://127.0.0.1:8000/v1" }]);
  const loading = hear({ type: "agentServers", act: "load" });
  await new Promise((r) => setTimeout(r, 5));
  const adding = hear({ type: "agentServers", act: "add", name: "Fast", url: "http://127.0.0.1:9000/v1", key: "" });
  await new Promise((r) => setTimeout(r, 20));
  const saved = lastServers(told);
  assert.deepEqual([saved.busy, saved.checking, saved.servers.map((s) => s.name)], [false, true, ["Slow", "Fast"]]);
  go();
  const last = [lastServers(await loading), lastServers(await adding)];
  for (const t of last) assert.deepEqual([t.checking, t.servers.map((s) => [s.name, s.models])], [false, [["Slow", ["big"]], ["Fast", ["qwen"]]]]);
});

test("with the demo data on, the page has the demo's agents and server, none of yours; nothing is looked for, asked or done, and an act says so", async () => {
  const url = "https://models.example/v1";
  const { hear, fake, fetched, signIns } = pageOf({ demo: true, found: [], models: { [url]: ["m"] } });
  fake.values.set("agents", { gemini: true });
  fake.values.set("modelServers", [{ name: "Work", url }]);
  const demo = /^Demo mode:/;
  for (const host of [null, "build-server", "lab"]) {
    const [t, ...more] = await hear({ type: "agentsPage", act: "load", host });
    assert.ok(t.type === "agentsPage" && !more.length);
    const there = host !== "lab"; // (a host the demo hasn't)
    assert.deepEqual([t.host, t.agents.map((a) => a.name), t.servers.map((x) => x.name), t.checking, t.said, demo.test(t.problem ?? "")],
      [host, there ? ["Codex", "Gemini CLI", "GitHub Copilot", "goose"] : [], there ? ["Work models (OpenCode)"] : [], false, undefined, !there]);
    assert.ok(t.agents.every((a) => a.added && a.ready && a.version && a.license), "each with what the registry says of it");
  }
  const [s] = await hear({ type: "agentServers", act: "load" });
  assert.ok(s.type === "agentServers");
  assert.deepEqual([s.servers.map((x) => x.name), s.local, s.said], [["Work models"], [], undefined]);
  const [added] = await hear({ type: "agentServers", act: "add", name: "New", url, key: "" });
  assert.match(added.said ?? "", demo);
  for (const act of ["signIn", "remove"]) assert.match((await hear({ type: "agentsPage", act, host: null, agent: "gemini" }))[0].said ?? "", demo);
  assert.deepEqual([fetched, signIns, fake.values.get("agents"), (fake.values.get("modelServers") as unknown[]).length], [[], [], { gemini: true }, 1]);
});
