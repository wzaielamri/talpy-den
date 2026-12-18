// Your model servers as coding agents, through OpenCode (opencode.ai, MIT): one agent per server, "<name> (OpenCode)",
// its AgentId acp:server-<the server's id>. OpenCode is your own when it's installed (find.ts: the agent OpenCode
// found), else Talpy Den's copy (install.ts: Install OpenCode, after your yes).
// - OpenCode reads a config file Talpy Den writes for the server (serverConfig: its address, its models, the one to
//   start on), named by OPENCODE_CONFIG. OpenCode 2.5.1 loads that file above your global config and below a
//   project's own (opencode.json, .opencode/): a project that picks a model of its own would pick it here too, so a
//   chat's model is also set as its session's model option once the chat starts (host.ts).
// - The key is never in the file: its apiKey is {env:TALPY_DEN_MODEL_KEY}, which OpenCode fills in from its own
//   environment. Here the key is in the agent's environment alone (process.ts: never its command); on a host or in a
//   container it goes on the agent line's input, before anything else, and remote.py's sh sets it in the agent's
//   environment alone (machine.ts runLine).
// - Here the file is in Talpy Den's state folder (agents/opencode-<id>.json, 0600, its folder 0700), written anew at
//   each start of the agent's process; there remote.py's line writes it at ~/.cache/talpy-den/opencode-<id>.json
//   from the line's input, after the key's line.
// - Goose with a local Ollama (gooseOllamaEnv): Goose's own command, told the provider, the model and Ollama's address
//   by its environment (none of them a secret).

import { chmod, lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { acpId, type AcpAgentId } from "../../agents";
import { tempOf } from "../../app/stateFile";
import type { Keyring } from "./keyring";
import { HERE, type Machine } from "./machine";
import { launch, type Launch } from "./registry";
import { listModels, type FetchJson, type ModelServer } from "./servers";

export const SERVER_AGENT_PREFIX = "acp:server-";
export const KEY_ENV = "TALPY_DEN_MODEL_KEY";
export const CONFIG_ENV = "OPENCODE_CONFIG";
export const OPENCODE_SCHEMA = "https://opencode.ai/config.json";
// (on a host or in a container: the folder remote.py writes the file in, from the home folder there)
export const CONFIG_DIR_THERE = "~/.cache/talpy-den/";
const SERVER_ID = /^[0-9a-f]{64}$/; // (servers.ts serverId)

/** A server's agent: acp:server-<id> */
export function serverAgentId(serverId: string): AcpAgentId {
  return acpId(`server-${serverId}`);
}

/** The server's id of a server's agent, or null: not one */
export function serverIdOf(agent: string): string | null {
  const id = agent.startsWith(SERVER_AGENT_PREFIX) ? agent.slice(SERVER_AGENT_PREFIX.length) : "";
  return SERVER_ID.test(id) ? id : null;
}

/** The agent whose yeses (consent.ts) a server's agent's start counts: OpenCode's, as it runs OpenCode; any other
 * agent's own */
export function consentIdOf(agent: AcpAgentId): string {
  return serverIdOf(agent) ? "opencode" : agent.slice("acp:".length);
}

/** A server's agent's name: "<server name> (OpenCode)" */
export function serverAgentName(s: Pick<ModelServer, "name">): string {
  return `${s.name} (OpenCode)`;
}

/** OpenCode's provider for the server: talpy-<id> */
export function providerOf(s: Pick<ModelServer, "id">): string {
  return `talpy-${s.id}`;
}

/** The config file's name (here in the state folder's agents/, there in ~/.cache/talpy-den) */
export function configName(serverId: string): string {
  return `opencode-${serverId}.json`;
}

/** Where the agent reads its config on m: here in Talpy Den's state folder, there under ~/.cache/talpy-den */
export function configPathOn(m: Machine, stateDir: string, serverId: string): string {
  return m.kind === "here" ? join(stateDir, "agents", configName(serverId)) : CONFIG_DIR_THERE + configName(serverId);
}

/** OpenCode's config for the server (JSON text): one provider, the server (OpenAI-compatible: @ai-sdk/openai-compatible,
 * its address, its key from KEY_ENV), its models, and model the one a chat starts on. No key in it */
export function serverConfig(s: ModelServer, models: string[], model: string): string {
  const provider = providerOf(s);
  const all = [...new Set([...models, ...(model ? [model] : [])])];
  return JSON.stringify({
    $schema: OPENCODE_SCHEMA,
    provider: {
      [provider]: {
        npm: "@ai-sdk/openai-compatible",
        name: s.name,
        options: { baseURL: s.url, apiKey: `{env:${KEY_ENV}}` },
        models: Object.fromEntries(all.map((m) => [m, { name: m }])),
      },
    },
    ...(model ? { model: `${provider}/${model}` } : {}),
  }, null, 2) + "\n";
}

/** The server's agent's launch: OpenCode's (its argv as it is), its config named by OPENCODE_CONFIG */
export function serverLaunch(_s: ModelServer, opencode: Launch, configPath: string): Launch {
  return launch(opencode.kind, [...opencode.argv], { ...opencode.env, [CONFIG_ENV]: configPath });
}

/** How a server's agent's process starts on m, besides its launch: its key (secretEnv: here its environment's, there
 * the line's input), its config (there: the line writes it; here written now), and the model its chats start on
 * (the session's model option, as OpenCode names it: provider/model) */
export interface ServerRun {
  secretEnv: Record<string, string>;
  config?: { name: string; text: string };
  model: string;
}

/** Why a server's agent can't start, in Talpy Den's own words (the server's name, an HTTP status: never a key) */
export class ServerRunError extends Error {
  override name = "ServerRunError";
}

export interface ServerRunDeps {
  servers(): readonly ModelServer[];
  keyring(): Keyring;
  fetchJson(): FetchJson;
}

/** Ready to start the server's agent on m: the server (your settings'), its key from the keyring (none: it starts
 * without one), its models (asked of the server now: OpenCode lists only those its config names), its config (here
 * written in stateDir). A server that isn't in your settings, a keyring that can't be read, a model list that didn't
 * come: rejects, saying so */
export async function serverRun(m: Machine, serverId: string, stateDir: string, deps: ServerRunDeps): Promise<ServerRun> {
  const s = deps.servers().find((x) => x.id === serverId);
  if (!s) throw new ServerRunError("This model server isn't in your settings any more. Add it again in Settings → Agents.");
  let key: string | null;
  try {
    key = await deps.keyring().lookup(s.id);
  } catch (error) {
    throw new ServerRunError(error instanceof Error ? error.message : "The desktop keyring couldn't be read.");
  }
  if (key !== null && /[\0\r\n]/.test(key)) throw new ServerRunError(`The key kept for ${s.name} isn't one line of text. Enter it again in Settings → Agents.`);
  const list = await listModels(s, key, deps.fetchJson());
  if (!list.ok) throw new ServerRunError(list.message);
  if (!list.models.length) throw new ServerRunError(`${s.name} lists no models.`);
  const model = list.models[0];
  const text = serverConfig(s, list.models, model);
  const secretEnv: Record<string, string> = key ? { [KEY_ENV]: key } : {};
  const run: ServerRun = { secretEnv, model: `${providerOf(s)}/${model}` };
  if (m.kind === "here") {
    await writeConfig(configPathOn(HERE, stateDir, s.id), text).catch((error: unknown) => {
      throw new ServerRunError(`Talpy Den couldn't write OpenCode's settings for ${s.name}: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
  else run.config = { name: configName(s.id), text };
  // (the key: not enumerable, so a run logged or inspected whole never shows it)
  Object.defineProperty(run, "secretEnv", { value: secretEnv, enumerable: false });
  return run;
}

// The config written anew: a temp file beside it (0600, made new), renamed over it, in a folder of yours that isn't
// a link (0700)
async function writeConfig(file: string, text: string): Promise<void> {
  const dir = join(file, "..");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const d = await lstat(dir);
  if (!d.isDirectory() || (process.getuid && d.uid !== process.getuid())) throw new Error("Talpy Den's state folder for agents isn't a folder only you can change.");
  if ((d.mode & 0o777) !== 0o700) await chmod(dir, 0o700);
  const temp = tempOf(file);
  try {
    await writeFile(temp, text, { mode: 0o600, flag: "wx" });
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** The server's config here removed (the server is gone) */
export async function removeConfig(stateDir: string, serverId: string): Promise<void> {
  if (SERVER_ID.test(serverId)) await rm(configPathOn(HERE, stateDir, serverId), { force: true });
}

/** Goose on a local Ollama: its provider, the model, and Ollama's address (its root: no /v1), nothing else */
export function gooseOllamaEnv(model: string, ollamaUrl: string): Record<string, string> {
  return { GOOSE_PROVIDER: "ollama", GOOSE_MODEL: model, OLLAMA_HOST: ollamaUrl.replace(/\/v1$/, "") };
}
