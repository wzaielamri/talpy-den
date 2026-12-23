// Your model servers as coding agents, through OpenCode (opencode.ai, MIT): one agent per server, "<name> (OpenCode)",
// its AgentId acp:server-<the server's id>. OpenCode is your own when it's installed (find.ts: the agent OpenCode
// found), else Talpy Den's copy (install.ts: Install Talpy Den's Copy, after your yes).
// - OpenCode reads a config file Talpy Den writes for the server at each start of its process (serverConfig: its
//   address, its models, the one to start on, no other provider), named by OPENCODE_CONFIG. OpenCode 2.5.1 loads that
//   file above your global config. A project's own config (opencode.json, .opencode/ and its plugins) would rank
//   above it: a server's agent runs with it turned off (NO_PROJECT_CONFIG), and a chat's model is also set as its
//   session's model option once the chat starts (host.ts).
// - OpenCode fills in {env:…} and {file:…} anywhere in that file's text before it reads it as JSON, and has no escape of
//   its own: each { and } in a string Talpy Den writes there is JSON's \u007b and \u007d (configText), which it reads
//   back as { and } and never fills in. The one it fills in is the key's {env:…}. A model id with { or } isn't offered
//   at all (servers.ts).
// - The key is never in the file: its apiKey is {env:<a variable named anew at each start>}, which OpenCode fills in
//   from its own environment. Here the key is in the agent's environment alone (process.ts: never its command); on a
//   host or in a container it goes on the agent line's input, before anything else, and remote.py's sh sets it in the
//   agent's environment alone (machine.ts runLine).
// - The file is named anew at each start too: here in Talpy Den's state folder (agents/opencode-<id>-<tag>.json, 0600,
//   its folder 0700), removed as its process ends (host.ts); there remote.py's line writes it at
//   ~/.local/state/talpy-den/agents/opencode-<id>-<tag>.json from the line's input, after the key's line, and removes
//   it as the agent ends. Never in ~/.cache, which other programs are sometimes given (a container): one could change
//   the address in it, and be sent the key.
// - Goose with a local Ollama (gooseOllamaEnv): Goose's own command, told the provider, the model and Ollama's address
//   by its environment (none of them a secret).

import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { acpId, type AcpAgentId } from "../../agents";
import { OPENCODE_BEFORE, OPENCODE_FLOOR, type OwnOpenCode } from "../../shared/types";
import type { ClientKind } from "../../protocol/hello";
import { tempOf } from "../../app/stateFile";
import { KEYRING_GONE, type Keyring } from "./keyring";
import { HERE, type Machine } from "./machine";
import { serverOf } from "./movedServers";
import { launch, type Launch } from "./registry";
import { addressIsLocal, listModels, type FetchJson, type ModelServer } from "./servers";

export const SERVER_AGENT_PREFIX = "acp:server-";
// (the key's variable: this, then the start's tag in capitals)
export const KEY_ENV_PREFIX = "TALPY_DEN_KEY_";
// (a model server at an address on this computer, offered or started on an SSH host or in a container)
export const LOCAL_ADDRESS = "Its address is on this computer.";
export const CONFIG_ENV = "OPENCODE_CONFIG";
export const OPENCODE_SCHEMA = "https://opencode.ai/config.json";
// A project's own OpenCode config turned off: OpenCode 2.5.1 (packages/cli/src/server-process.ts) reads
// OPENCODE_CONFIG_PROJECT_DISABLE ?? OPENCODE_DISABLE_PROJECT_CONFIG, so both are set (one of yours can't turn it on)
export const NO_PROJECT_CONFIG: Readonly<Record<string, string>> = Object.freeze({ OPENCODE_CONFIG_PROJECT_DISABLE: "1", OPENCODE_DISABLE_PROJECT_CONFIG: "1" });
// And what OpenCode asks of its own servers as it starts, and as it runs, off: a chat with a server of yours goes to that
// server alone. Its list of every provider's models (models.opencode.ai: with it off, the copy built into the program;
// your server's models are in its config), and whether there's a newer OpenCode (opencode.ai/update). As OpenCode 2.5.1
// reads them: packages/cli/src/server-process.ts and packages/cli/src/services/updater.ts
export const NOTHING_FETCHED: Readonly<Record<string, string>> = Object.freeze({ OPENCODE_DISABLE_MODELS_FETCH: "1", OPENCODE_DISABLE_AUTOUPDATE: "1" });
// (on a host or in a container: the folder remote.py writes the file in, from the home folder there)
export const CONFIG_DIR_THERE = "~/.local/state/talpy-den/agents/";
const SERVER_ID = /^[0-9a-f]{64}$/; // (servers.ts serverId)
const TAG = /^[0-9a-f]{24}$/;

/** A server's agent: acp:server-<id> */
export function serverAgentId(serverId: string): AcpAgentId {
  return acpId(`server-${serverId}`);
}

/** The server's id of a server's agent, or null: not one */
export function serverIdOf(agent: string): string | null {
  const id = agent.startsWith(SERVER_AGENT_PREFIX) ? agent.slice(SERVER_AGENT_PREFIX.length) : "";
  return SERVER_ID.test(id) ? id : null;
}

/** A server's agent as servers list it now: the agent's own, or, where its server's address was changed since
 * (movedServers.ts), that server's. Any other agent, and a server they don't list: as it is */
export function listedAgent(agent: AcpAgentId, stateDir: string, servers: readonly ModelServer[]): AcpAgentId {
  const id = serverIdOf(agent);
  const s = id && serverOf(stateDir, id, servers);
  return s ? serverAgentId(s.id) : agent;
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

/** A start's config file's name (in the state folder's agents/, here and there): its server's id, then the start's tag */
export function configName(serverId: string, tag: string): string {
  return `opencode-${serverId}-${tag}.json`;
}

/** Where the agent reads a config file of that name on m: here in Talpy Den's state folder, there under
 * ~/.local/state/talpy-den */
export function configPathOn(m: Machine, stateDir: string, name: string): string {
  return m.kind === "here" ? join(stateDir, "agents", name) : CONFIG_DIR_THERE + name;
}

/** OpenCode's config for the server (JSON text, configText's): one provider, the server (OpenAI-compatible:
 * @ai-sdk/openai-compatible, its address, its key from the variable keyVar), the only one enabled; its models; model
 * the one a chat starts on, and the one OpenCode titles chats with; no chat of it shared on OpenCode's site, nor
 * OpenCode updated by itself, whatever your global config says. No key in it */
export function serverConfig(s: ModelServer, models: string[], model: string, keyVar: string): string {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(keyVar)) throw new Error("not a variable's name");
  const provider = providerOf(s);
  const all = [...new Set([...models, ...(model ? [model] : [])])];
  return configText({
    $schema: OPENCODE_SCHEMA,
    share: "disabled",
    update: "disable",
    enabled_providers: [provider],
    provider: {
      [provider]: {
        npm: "@ai-sdk/openai-compatible",
        name: s.name,
        options: { baseURL: s.url, apiKey: new KeyRef(keyVar) },
        models: Object.fromEntries(all.map((m) => [m, { name: m }])),
      },
    },
    ...(model ? { model: `${provider}/${model}`, small_model: `${provider}/${model}` } : {}),
  });
}

// The key's place in a config: {env:<its variable>}, the one thing in it OpenCode fills in
class KeyRef {
  constructor(readonly name: string) {}
}

/** JSON text (two spaces' indent, as JSON.stringify's) with each { and } in a string (a name or a value) written as
 * \u007b and \u007d: OpenCode 2.5.1 (packages/core/src/config/variable.ts) fills in /\{env:([^}]+)\}/ and
 * /\{file:[^}]+\}/ in a config file's text before its JSON parser reads it, which reads those escapes back as { and }.
 * A KeyRef is written as "{env:<its name>}", as it is */
export function configText(value: unknown): string {
  return jsonOf(value, "") + "\n";
}

function jsonOf(v: unknown, indent: string): string {
  if (v instanceof KeyRef) return JSON.stringify(`{env:${v.name}}`);
  if (typeof v === "string") return JSON.stringify(v).replace(/[{}]/g, (c) => (c === "{" ? "\\u007b" : "\\u007d"));
  if (typeof v === "number" || typeof v === "boolean" || v === null) return JSON.stringify(v);
  const inner = indent + "  ";
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => inner + jsonOf(x, inner)).join(",\n")}\n${indent}]` : "[]";
  if (typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    return entries.length ? `{\n${entries.map(([k, x]) => `${inner}${jsonOf(k, inner)}: ${jsonOf(x, inner)}`).join(",\n")}\n${indent}}` : "{}";
  }
  throw new Error("not a JSON value");
}

/** The server's agent's launch: OpenCode's (its argv as it is), a project's own OpenCode config turned off
 * (NO_PROJECT_CONFIG), and what it would fetch by itself (NOTHING_FETCHED). Its config file (OPENCODE_CONFIG) is named at each start (serverRun) */
export function serverLaunch(opencode: Launch): Launch {
  return launch(opencode.kind, [...opencode.argv], { ...opencode.env, ...NO_PROJECT_CONFIG, ...NOTHING_FETCHED });
}

/** How a server's agent's process starts on m, besides its launch: its key (secretEnv: here its environment's, there
 * the line's input; not enumerable), its config file (env: OPENCODE_CONFIG naming it; there config, which the line
 * writes; here configPath, written now, to remove as the process ends), and the model its chats start on (the
 * session's model option, as OpenCode names it: provider/model) */
export interface ServerRun {
  secretEnv: Record<string, string>;
  env: Record<string, string>;
  config?: { name: string; text: string };
  configPath?: string;
  model: string;
  program?: string; // (OpenCode to start in place of the launch's: Talpy Den's copy, host.ts)
}

/** Why a server's agent can't start, in Talpy Den's own words (the server's name, an HTTP status: never a key) */
const APP_PAGE_TOO = / or in the app's Settings → Agents/g;
const APP_PAGE = /in the app's Settings → Agents/g;

/** A message of the agents' (a server's run, a start's yes to give: host.ts) as a window of this client says it: the
 * app's name its Settings → Agents, which VS Code doesn't have. There New Chat alone, where it does the same; else (your
 * model servers, their keys, Talpy Den's copy of OpenCode) VS Code's own Agents… (agentsMenu.ts) */
export function forClient(text: string, client: ClientKind | undefined): string {
  if (client !== "vscode") return text;
  return text.replace(APP_PAGE_TOO, "").replace(APP_PAGE, "with Agents… in Talpy Den's ⋯ menu");
}

export class ServerRunError extends Error {
  override name = "ServerRunError";
}

export interface ServerRunDeps {
  servers(): readonly ModelServer[];
  keyring(): Keyring;
  fetchJson(): FetchJson;
}

/** Ready to start the server's agent on m: the server (in servers: the window's that starts it, as its settings list
 * them now; else deps.servers(); at a new address since: there, OpenCode's provider still named by serverId, as the
 * agent's chats' sessions name it), its key from the keyring (none: it starts without one), its models (asked of the
 * server now: OpenCode lists only those its config names), its config (here written in stateDir), under a name and
 * with a key variable of this start's own. A server that isn't in those settings, a keyring that's there but can't be
 * read, a model list that didn't come: rejects, saying so */
export async function serverRun(m: Machine, serverId: string, stateDir: string, deps: ServerRunDeps, servers?: readonly ModelServer[]): Promise<ServerRun> {
  const s = serverOf(stateDir, serverId, servers ?? deps.servers());
  if (!s) throw new ServerRunError("This model server isn't in your settings anymore. Add it again in the app's Settings → Agents.");
  // (its address there would be that machine's own: its key and the chat would go to whatever answers there)
  if (m.kind !== "here" && addressIsLocal(s.url)) throw new ServerRunError(LOCAL_ADDRESS);
  // (no secret-tool or session bus at all: no key, which many servers don't need; a keyring that's there and fails may
  // have one)
  let key: string | null = null;
  const reached = await deps.keyring().available().catch(() => true);
  try {
    if (reached) key = await deps.keyring().lookup(s.id);
  } catch (error) {
    throw new ServerRunError(error instanceof Error ? error.message : "The desktop keyring couldn't be read.");
  }
  if (key !== null && /[\0\r\n]/.test(key)) throw new ServerRunError(`The key kept for ${s.name} isn't one line of text. Enter it again in the app's Settings → Agents.`);
  const list = await listModels(s, key, deps.fetchJson());
  if (!list.ok) throw new ServerRunError(list.needsKey && !reached ? `${list.message} ${KEYRING_GONE}` : list.message);
  if (!list.models.length) {
    throw new ServerRunError(list.left ? `${s.name} lists only models with { or } in their names, which Talpy Den doesn't offer.` : `${s.name} lists no models.`);
  }
  const model = list.models[0];
  const tag = randomBytes(12).toString("hex");
  const keyVar = KEY_ENV_PREFIX + tag.toUpperCase();
  const name = configName(s.id, tag);
  const text = serverConfig({ ...s, id: serverId }, list.models, model, keyVar);
  const secretEnv: Record<string, string> = key ? { [keyVar]: key } : {};
  const path = configPathOn(m, stateDir, name);
  const run: ServerRun = { secretEnv, env: { [CONFIG_ENV]: path }, model: `${providerOf({ id: serverId })}/${model}` };
  if (m.kind === "here") {
    await writeConfig(path, text).catch((error: unknown) => {
      throw new ServerRunError(`Talpy Den couldn't write OpenCode's settings for ${s.name}: ${error instanceof Error ? error.message : String(error)}`);
    });
    run.configPath = path;
  }
  else run.config = { name, text };
  // (the key: not enumerable, so a run logged or inspected whole never shows it)
  Object.defineProperty(run, "secretEnv", { value: secretEnv, enumerable: false });
  return run;
}

// The config written: a temp file beside it (0600, made new), renamed to its name, in a folder of yours that isn't a
// link (0700)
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

/** A start's config here removed (its process ended): only a file of that name in the state folder's agents/ */
export async function removeRunConfig(stateDir: string, path: string): Promise<void> {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const m = /^opencode-([0-9a-f]{64})-([0-9a-f]{24})\.json$/.exec(name);
  if (m && path === configPathOn(HERE, stateDir, name)) await rm(path, { force: true });
}

/** The server's configs here removed (the server is gone): each start's */
export async function removeConfig(stateDir: string, serverId: string): Promise<void> {
  if (!SERVER_ID.test(serverId)) return;
  const dir = join(stateDir, "agents");
  const names = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(names.filter((n) => n.startsWith(`opencode-${serverId}-`) && n.endsWith(".json") && TAG.test(n.slice(74, -5)))
    .map((n) => rm(join(dir, n), { force: true })));
}

// ------------------------------------------------------------------ your own OpenCode's version

// What `opencode --version` prints: its version (2.5.1 prints "opencode v2.5.1"; "2.5.1", "v2.5.1", "opencode 2.5.1" and
// a pre-release's or build's suffix read too); a colour's codes (SGR: OpenCode colours it where FORCE_COLOR asks, though
// it's run with colour off) taken out first
const VERSION_LINE = /^(?:opencode\s+)?v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})((?:-[0-9A-Za-z.-]{1,64})?(?:\+[0-9A-Za-z.-]{1,64})?)$/i;
const VERSION_CHARS = 200;
const COLOUR = /\x1b\[[0-9;]*m/g;

/** The version in what `opencode --version` printed: its first line with text, as a version; null for anything else
 * (nothing, another program's words, a line over VERSION_CHARS) */
export function versionIn(out: string): string | null {
  const line = out.replace(COLOUR, "").split(/\r?\n/).map((l) => l.trim()).find((l) => l) ?? "";
  const m = line.length <= VERSION_CHARS ? VERSION_LINE.exec(line) : null;
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}${m[4]}` : null;
}

// (a version's numbers; a pre-release (a "-" suffix) of a version comes before it)
function numbers(v: string): number[] {
  return v.split(/[-+]/)[0].split(".").map(Number);
}
function compared(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
/** Two versions in order (below 0: a before b), a pre-release before its version; one that isn't a version: 0 */
export function versionOrder(a: string, b: string): number {
  const [x, y] = [versionIn(a), versionIn(b)];
  if (!x || !y) return 0;
  const pre = (v: string) => (v.split("+")[0].includes("-") ? 0 : 1);
  return compared(numbers(x), numbers(y)) || pre(x) - pre(y);
}
const BEFORE_SHORT = OPENCODE_BEFORE.replace(/\.0$/, ""); // ("3.0")

/** Whether your own OpenCode, of the version its --version said (null: none it could read), may run your model servers'
 * chats: at OPENCODE_FLOOR or later, before OPENCODE_BEFORE (a pre-release of the floor is before it; any of the
 * ceiling's is past it); and why not, in words */
export function ownOpenCode(version: string | null): OwnOpenCode {
  if (!version) return { version: "", usable: false, why: "your OpenCode didn't report a version" };
  const v = numbers(version);
  const floor = compared(v, numbers(OPENCODE_FLOOR));
  if (floor < 0 || (floor === 0 && version.split("+")[0].includes("-"))) {
    return { version, usable: false, why: `your OpenCode ${version} is older than ${OPENCODE_FLOOR}` };
  }
  if (compared(v, numbers(OPENCODE_BEFORE)) >= 0) {
    return { version, usable: false, why: `your OpenCode ${version} is newer than the versions Talpy Den supports (before ${BEFORE_SHORT})` };
  }
  return { version, usable: true, why: "" };
}

/** Why a model server's chat can't start where (on lab, on this computer): your own OpenCode there can't run it (o) and
 * Talpy Den's copy isn't installed there; what to do: your own updated (or, past the range, one before it), which the
 * next start checks again, or Talpy Den's copy installed (in the app's words: forClient has VS Code's) */
export function ownRefusal(where: string, o: OwnOpenCode): string {
  const newer = !!o.version && compared(numbers(o.version), numbers(OPENCODE_BEFORE)) >= 0;
  return `${o.version ? `Your OpenCode ${where} is ${o.version}.` : `Your OpenCode ${where} didn't report a version.`} Your model ` +
    `servers' chats need OpenCode ${OPENCODE_FLOOR} or later, before ${BEFORE_SHORT}. ` +
    `${newer ? `Use a version before ${BEFORE_SHORT}` : "Update it"}, or install Talpy Den's copy in the app's Settings → Agents.`;
}

/** Goose on a local Ollama: its provider, the model, and Ollama's address (its root: no /v1), nothing else */
export function gooseOllamaEnv(model: string, ollamaUrl: string): Record<string, string> {
  return { GOOSE_PROVIDER: "ollama", GOOSE_MODEL: model, OLLAMA_HOST: ollamaUrl.replace(/\/v1$/, "") };
}
