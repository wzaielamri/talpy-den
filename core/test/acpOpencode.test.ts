// Your model servers as coding agents through OpenCode (core/src/agents/acp/opencode.ts): the config Talpy Den writes
// for a server (no key in it), the launch that names it, and a server's chat here and on a host, the agent being the
// tests' fake one in OpenCode's place: here the key is in the agent's environment alone, never a command's argv; on a
// host it goes on the line's input first (remote.py's sh sets it as the agent's alone), the config written there from
// that input too. Goose with a local Ollama: its three variables, nothing else.

import * as assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Backend } from "../src/agents/claudeCode/backend";
import { agentInfo, nameServerAgents } from "../src/agents/info";
import { AcpHost } from "../src/agents/acp/host";
import type { Keyring } from "../src/agents/acp/keyring";
import { HERE, machineOf, runLine, type MachineDeps } from "../src/agents/acp/machine";
import {
  CONFIG_ENV, configName, configPathOn, consentIdOf, gooseOllamaEnv, KEY_ENV, removeConfig, serverAgentId, serverConfig, serverIdOf,
  serverLaunch, SERVER_AGENT_PREFIX,
} from "../src/agents/acp/opencode";
import { COPY_ID, type Found } from "../src/agents/acp/find";
import { AgentSearch, OLLAMA_MODELS_MAX } from "../src/agents/acp/offers";
import { commandLine, launch, type Launch } from "../src/agents/acp/registry";
import { serverId, type FetchJson, type ModelServer } from "../src/agents/acp/servers";
import type { FakeScenario } from "./support/fakeAcpAgent";
import { fakeSsh } from "./support/fakeSsh";
import { repoPath } from "./support/repo";

const FAKE = join(__dirname, "fake-acp-agent.js");
const CODE = repoPath("package", "contents", "code");
const root = mkdtempSync(join(tmpdir(), "talpy-den-acp-opencode-"));
const hosts: AcpHost[] = [];
after(() => {
  for (const h of hosts) h.dispose();
  rmSync(root, { recursive: true, force: true });
});

const URL_ = "https://models.example.org/v1";
const SERVER: ModelServer = { id: serverId(URL_), name: "Lab models", url: URL_ };
const KEY = "sk-fake-" + Math.random().toString(36).slice(2) + "-key";

test("a server's config: OpenCode's schema, one provider (the server, OpenAI-compatible) with its models, the model a chat starts on; its key only as OpenCode's {env:…}, never itself", () => {
  const text = serverConfig(SERVER, ["qwen3-coder", "llama-3.3"], "qwen3-coder");
  const provider = `talpy-${SERVER.id}`;
  assert.deepEqual(JSON.parse(text), {
    $schema: "https://opencode.ai/config.json",
    provider: {
      [provider]: {
        npm: "@ai-sdk/openai-compatible",
        name: "Lab models",
        options: { baseURL: URL_, apiKey: "{env:TALPY_DEN_MODEL_KEY}" },
        models: { "qwen3-coder": { name: "qwen3-coder" }, "llama-3.3": { name: "llama-3.3" } },
      },
    },
    model: `${provider}/qwen3-coder`,
  });
  assert.equal(KEY_ENV, "TALPY_DEN_MODEL_KEY");
  assert.ok(!text.includes("sk-"));
});

test("a server's launch: OpenCode's argv as it is, OPENCODE_CONFIG naming its config; its agent acp:server-<id>, named after the server, OpenCode's yeses", () => {
  const opencode = launch("own", ["/home/u/.opencode/bin/opencode", "acp"], {});
  const l = serverLaunch(SERVER, opencode, "/state/agents/opencode-x.json");
  assert.deepEqual([l.kind, l.argv, l.env], ["own", ["/home/u/.opencode/bin/opencode", "acp"], { OPENCODE_CONFIG: "/state/agents/opencode-x.json" }]);
  assert.equal(CONFIG_ENV, "OPENCODE_CONFIG");
  const agent = serverAgentId(SERVER.id);
  assert.equal(agent, `${SERVER_AGENT_PREFIX}${SERVER.id}`);
  assert.equal(serverIdOf(agent), SERVER.id);
  assert.equal(serverIdOf("acp:server-nothex"), null);
  assert.equal(serverIdOf("acp:opencode"), null);
  assert.equal(consentIdOf(agent), "opencode");
  assert.equal(consentIdOf("acp:gemini"), "gemini");
  nameServerAgents([SERVER]);
  assert.equal(agentInfo(agent).name, "Lab models (OpenCode)");
  assert.equal(agentInfo(agent).icon, agentInfo("acp:opencode").icon);
  assert.equal(agentInfo(serverAgentId("f".repeat(64))).name, "Model server (OpenCode)");
  // (here in the state folder; there under ~/.cache/talpy-den, the home folder there as the line runs it)
  assert.equal(configPathOn(HERE, "/state", SERVER.id), `/state/agents/opencode-${SERVER.id}.json`);
  assert.equal(configPathOn(machineOf("lab"), "/state", SERVER.id), `~/.cache/talpy-den/opencode-${SERVER.id}.json`);
  assert.equal(commandLine(["opencode", "acp"], { OPENCODE_CONFIG: `~/.cache/talpy-den/${configName(SERVER.id)}` }),
    `env OPENCODE_CONFIG="$HOME"/.cache/talpy-den/opencode-${SERVER.id}.json opencode acp`);
  assert.equal(commandLine(["x"], { K: "~/elsewhere" }), "env 'K=~/elsewhere' x");
});

test("Goose on a local Ollama: its provider, the model and Ollama's root address, nothing else", () => {
  assert.deepEqual(gooseOllamaEnv("qwen2.5-coder:7b", "http://127.0.0.1:11434/v1"),
    { GOOSE_PROVIDER: "ollama", GOOSE_MODEL: "qwen2.5-coder:7b", OLLAMA_HOST: "http://127.0.0.1:11434" });
});

test("a key on a host goes on the line's input, first, its variable named (--stdin-env), the config after it in base64 (--config-file); never in remote.py's argv", async () => {
  const calls: string[][] = [];
  const d: MachineDeps = { env: { PATH: "/usr/bin" }, backendJson: async (argv) => (calls.push(argv), { argv: ["ssh", "lab", "x"] }) };
  const config = { name: configName(SERVER.id), text: "{\n  \"a\": 1\n}\n" };
  const line = await runLine(machineOf("lab"), ["opencode", "acp"], { OPENCODE_CONFIG: `~/.cache/talpy-den/${config.name}` }, d, { secretEnv: { [KEY_ENV]: KEY }, config });
  assert.deepEqual(calls[0].slice(-4), ["--stdin-env", "TALPY_DEN_MODEL_KEY", "--config-file", `~/.cache/talpy-den/${config.name}`]);
  assert.ok(!JSON.stringify(calls).includes(KEY));
  assert.equal(line.input, `${KEY}\n${Buffer.from(config.text).toString("base64")}\n`);
  assert.ok(!JSON.stringify(line).includes(KEY), "not enumerable: never in a line logged whole");
  // (one key at most, by a name remote.py takes; one line of text; a config by a name it takes)
  for (const secretEnv of [{ A_KEY: "x", B_KEY: "y" }, { lower: "x" }, { SSH_AUTH_SOCK: "x" }, { [KEY_ENV]: "two\nlines" }] as Record<string, string>[])
    await assert.rejects(runLine(machineOf("lab"), ["opencode"], {}, d, { secretEnv }), /^Error: Talpy Den can't pass a key to an agent on lab\.$/);
  await assert.rejects(runLine(machineOf("lab"), ["opencode"], {}, d, { config: { name: "../x", text: "" } }), /can't pass the agent its settings on lab/);
  assert.equal(calls.length, 1);
  // (here: the key in its environment, no input)
  const here = await runLine(HERE, ["opencode", "acp"], {}, d, { secretEnv: { [KEY_ENV]: KEY } });
  assert.equal(here.env[KEY_ENV], KEY);
  assert.equal(here.input, undefined);
  assert.deepEqual(here.args, ["acp"]);
});

// ------------------------------------------------------------------ chats

let made = 0;
function scenario(s: Omit<FakeScenario, "record">): { file: string; record: string } {
  const n = ++made;
  const file = join(root, `scenario-${n}.json`);
  const record = join(root, `record-${n}.jsonl`);
  writeFileSync(file, JSON.stringify({ ...s, record }));
  return { file, record };
}

function recordOf(file: string): { pids: number[]; envs: Record<string, string | null>[]; got: any[] } {
  if (!existsSync(file)) return { pids: [], envs: [], got: [] };
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const of = (key: string) => lines.filter((l) => key in l).map((l) => l[key]);
  return { pids: of("pid"), envs: of("env"), got: of("got") };
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
async function until(what: () => boolean, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) assert.fail(`not within ${ms} ms`);
    await sleep(10);
  }
}

// Your servers, a fake keyring that has the server's key (and counts its look-ups), and a server that lists models
function serversDeps(asked: string[] = []) {
  const keyring: Keyring = {
    available: async () => true,
    store: async () => assert.fail("never stored"),
    lookup: async (id) => (asked.push(id), id === SERVER.id ? KEY : null),
    clear: async () => assert.fail("never cleared"),
    list: async () => assert.fail("never listed"),
  };
  const fetchJson: FetchJson = async (url, init) => {
    assert.equal(url, `${URL_}/models`);
    assert.equal(init.headers.Authorization, `Bearer ${KEY}`);
    return { data: [{ id: "qwen3-coder" }, { id: "llama-3.3" }] };
  };
  return { servers: () => [SERVER], keyring: () => keyring, fetchJson: () => fetchJson };
}

const fakeLaunch = (w: { file: string }): Launch => launch("custom", [process.execPath, FAKE], { FAKE_ACP_SCENARIO: w.file });
const MODEL_OPTION = [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "opencode/big-pickle",
  options: [{ value: "opencode/big-pickle", name: "Big Pickle" }, { value: `talpy-${SERVER.id}/qwen3-coder`, name: "qwen3-coder" }] }];

// Processes of yours whose environment or argv holds text
function holding(text: string): { environ: number[]; argv: number[] } {
  const out = { environ: [] as number[], argv: [] as number[] };
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      if (readFileSync(`/proc/${d}/environ`).includes(text)) out.environ.push(Number(d));
      if (readFileSync(`/proc/${d}/cmdline`).includes(text)) out.argv.push(Number(d));
    } catch {
      // (gone, or not yours)
    }
  }
  return out;
}

test("a server's chat here: its config written in the state folder (0600, its folder 0700, no key), OPENCODE_CONFIG naming it; the key in the agent's environment alone, never an argv; the chat on the server's first model", async () => {
  const state = join(root, "state-here");
  const asked: string[] = [];
  const h = new AcpHost({ env: { ...process.env, HOME: root }, backendJson: async () => null, stateDir: state, log: () => undefined, servers: serversDeps(asked) });
  hosts.push(h);
  const w = scenario({ recordEnv: [KEY_ENV, CONFIG_ENV], configOptions: MODEL_OPTION, turns: [[{ say: "Hi from the server." }]] });
  const agent = serverAgentId(SERVER.id);
  const config = configPathOn(HERE, state, SERVER.id);
  const r = await h.start({ machine: HERE, agent, cwd: root, launch: serverLaunch(SERVER, fakeLaunch(w), config) });
  assert.ok(r.ok, r.ok ? "" : r.message);
  assert.deepEqual(asked, [SERVER.id]);
  const rec = recordOf(w.record);
  assert.deepEqual(rec.envs[0], { [KEY_ENV]: KEY, [CONFIG_ENV]: config });
  assert.deepEqual(holding(KEY), { environ: [rec.pids[0]], argv: [] });
  assert.equal(readFileSync(config, "utf8"), serverConfig(SERVER, ["qwen3-coder", "llama-3.3"], "qwen3-coder"));
  assert.equal(statSync(config).mode & 0o777, 0o600);
  assert.equal(statSync(join(state, "agents")).mode & 0o777, 0o700);
  // (the model option set to the server's first model: a project's own model would win over the config's)
  await until(() => rec.got.length > 0 && recordOf(w.record).got.some((m) => m.method === "session/set_config_option"));
  const set = recordOf(w.record).got.find((m) => m.method === "session/set_config_option");
  assert.deepEqual([set.params.configId, set.params.value], ["model", `talpy-${SERVER.id}/qwen3-coder`]);
  assert.equal(h.chat(r.key)!.state.config?.find((c) => c.id === "model")?.value, `talpy-${SERVER.id}/qwen3-coder`);
  // (the server gone from your settings: its chat can't start, saying why)
  const gone = new AcpHost({ env: { ...process.env, HOME: root }, backendJson: async () => null, stateDir: state, log: () => undefined,
    servers: { ...serversDeps(), servers: () => [] } });
  hosts.push(gone);
  const g = await gone.start({ machine: HERE, agent, cwd: root, launch: serverLaunch(SERVER, fakeLaunch(w), config) });
  assert.equal(g.ok, false);
  assert.match(g.ok ? "" : g.message, /^Lab models \(OpenCode\) didn't start\. This model server isn't in your settings any more\./);
  // (removed with its server)
  await removeConfig(state, SERVER.id);
  assert.equal(existsSync(config), false);
  h.dispose();
  await until(() => !holding(KEY).environ.length);
});

test("a server's chat on a host: the key on the line's input, set in the agent's environment alone there (no other process's, no argv, not ssh's command); its config written there from the input", async () => {
  const s = fakeSsh(join(root, "place-1"));
  const helpers = new Backend(CODE, () => "python3", s.env);
  const h = new AcpHost({ env: s.env, backendJson: (argv, ms) => helpers.helperJson(argv, ms), stateDir: join(root, "state-lab"), log: () => undefined, servers: serversDeps() });
  hosts.push(h);
  const w = scenario({ recordEnv: [KEY_ENV, CONFIG_ENV], turns: [[{ say: "Hi from lab." }]] });
  const lab = machineOf("lab");
  const agent = serverAgentId(SERVER.id);
  const r = await h.start({ machine: lab, agent, cwd: "/srv/app", launch: serverLaunch(SERVER, fakeLaunch(w), configPathOn(lab, "", SERVER.id)) });
  assert.ok(r.ok, r.ok ? "" : r.message);
  const rec = recordOf(w.record);
  const there = join(s.home, ".cache", "talpy-den", configName(SERVER.id));
  assert.deepEqual(rec.envs[0], { [KEY_ENV]: KEY, [CONFIG_ENV]: there });
  assert.equal(readFileSync(there, "utf8"), serverConfig(SERVER, ["qwen3-coder", "llama-3.3"], "qwen3-coder"));
  assert.equal(statSync(there).mode & 0o777, 0o600);
  assert.deepEqual(holding(KEY), { environ: [rec.pids[0]], argv: [] });
  assert.ok(s.calls().every(([, command]) => !command.includes(KEY)));
  assert.match(s.calls()[0][1], /--stdin-env|TALPY_DEN_MODEL_KEY/);
  assert.ok(!existsSync(join(root, "state-lab", "agents", configName(SERVER.id))), "none written here");
});

// ------------------------------------------------------------------ New chat

// A search's find of its own: what each machine has (none: it doesn't answer)
function searchOf(agents: `acp:${string}`[], machines: string[], has: Record<string, Found[] | null>, more: Partial<ConstructorParameters<typeof AgentSearch>[3]> = {}) {
  return new AgentSearch(agents, undefined, machines, {
    env: { PATH: "/usr/bin", HOME: root }, backendJson: async () => null, signedOut: () => false, stateDir: "/state",
    find: (async (m: { kind: string; ident?: string }) => {
      const found = has[m.kind === "here" ? "" : m.ident!];
      if (!found) throw new Error("no answer");
      return found;
    }) as any,
    ...more,
  });
}

test("New chat: each model server an agent of its own, \"<name> (OpenCode)\", where OpenCode is found (your own, else Talpy Den's copy), never where it isn't; the agent OpenCode only where yours is", async () => {
  const other: ModelServer = { id: serverId("https://other.example.org/v1"), name: "Other", url: "https://other.example.org/v1" };
  const copy = `/home/u/.local/share/talpy-den/agents/opencode/2.5.1/opencode`;
  const search = searchOf(["acp:opencode"], ["", "lab", "box"], {
    "": [{ agentId: COPY_ID, bin: "talpy-den:opencode", path: copy }],
    lab: [{ agentId: "opencode", bin: "opencode", path: "/home/u/.opencode/bin/opencode" }],
    box: [],
  }, { servers: [SERVER, other] });
  await until(() => !search.busy);
  const offers = search.offers();
  const of = (id: string) => offers.filter((o) => o.id === id).map((o) => [o.machine, o.name, o.ready, o.launch?.argv, o.launch?.env]);
  assert.deepEqual(of("acp:opencode"), [["lab", "OpenCode", true, ["/home/u/.opencode/bin/opencode", "acp"], {}]], "the agent OpenCode: yours alone");
  assert.deepEqual(of(serverAgentId(SERVER.id)), [
    ["", "Lab models (OpenCode)", true, [copy, "acp"], { OPENCODE_CONFIG: `/state/agents/opencode-${SERVER.id}.json` }],
    ["lab", "Lab models (OpenCode)", true, ["/home/u/.opencode/bin/opencode", "acp"], { OPENCODE_CONFIG: `~/.cache/talpy-den/opencode-${SERVER.id}.json` }],
  ]);
  assert.deepEqual(of(serverAgentId(other.id)).map(([m]) => m), ["", "lab"]);
  assert.equal(search.whyNotOn(serverAgentId(SERVER.id), "box"), "OpenCode isn't installed on box. Install it in Settings → Agents.");
  assert.equal(search.stateOf(serverAgentId(SERVER.id)), "ready");
  // (no servers: none offered, OpenCode's command looked for only as the agent OpenCode is)
  const none = searchOf(["acp:gemini"], [""], { "": [] });
  await until(() => !none.busy);
  assert.deepEqual(none.offers(), []);
});

test("New chat: Goose with each model of a local Ollama, \"Goose · <model> (Ollama)\", on this computer where Goose is found: its command, and GOOSE_PROVIDER, GOOSE_MODEL and OLLAMA_HOST alone; Ollama asked only once Goose is found", async () => {
  const goose: Found = { agentId: "goose", bin: "goose", path: "/home/u/.local/bin/goose" };
  let asked = 0;
  const models = Array.from({ length: OLLAMA_MODELS_MAX + 5 }, (_, i) => `model-${i}`);
  models[0] = "qwen2.5-coder:7b";
  const ollama = async () => (asked++, { url: "http://127.0.0.1:11434/v1", models });
  const search = searchOf(["acp:goose"], ["", "lab"], { "": [goose], lab: [{ ...goose, path: "/home/u/.local/bin/goose" }] }, { ollama });
  await until(() => !search.busy && search.offers().length > 2);
  assert.equal(asked, 1);
  const variants = search.offers().filter((o) => o.id !== "acp:goose");
  assert.equal(variants.length, OLLAMA_MODELS_MAX);
  const first = variants[0];
  assert.deepEqual([first.id, first.agent, first.name, first.machine, first.ready], ["acp:goose#ollama:qwen2.5-coder:7b", "acp:goose", "Goose · qwen2.5-coder:7b (Ollama)", "", true]);
  assert.deepEqual(first.launch?.argv, ["/home/u/.local/bin/goose", "acp"]);
  assert.deepEqual(first.launch?.env, { GOOSE_PROVIDER: "ollama", GOOSE_MODEL: "qwen2.5-coder:7b", OLLAMA_HOST: "http://127.0.0.1:11434" });
  assert.ok(variants.every((o) => o.machine === ""), "this computer's alone");
  assert.deepEqual(search.offers().filter((o) => o.id === "acp:goose").map((o) => [o.machine, o.launch?.env]), [["", {}], ["lab", {}]]);
  // (no Goose here: Ollama never asked; no Ollama: none offered)
  asked = 0;
  const without = searchOf(["acp:goose"], [""], { "": [] }, { ollama });
  await until(() => !without.busy);
  assert.equal(asked, 0);
  const quiet = searchOf(["acp:goose"], [""], { "": [goose] }, { ollama: async () => null });
  await until(() => !quiet.busy);
  assert.deepEqual(quiet.offers().map((o) => o.id), ["acp:goose"]);
});
