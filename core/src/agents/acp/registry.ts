// The coding agents of the public ACP registry (agentclientprotocol.com), as the snapshot beside this file has
// them: tools/acp-registry.mjs writes registry.json, and each release ships the one it was built with; nothing
// fetches the registry at run time. Here too: the agents featured, the command each is known by once installed,
// and its launches through a package runner (npx, uvx), which run only after the user's yes.
//
// Registry strings (names, descriptions, icons) are the agents' own: icons are only ever drawn as an <img> of their
// data URL, text only as text.

import { acpId, type AcpAgentId } from "../../agents";
import { shellQuote } from "../../shared/model";
import snapshot from "./registry.json";

export interface RegistryAgent {
  id: string;
  name: string;
  version: string;
  description: string;
  license: string;
  repository?: string;
  website?: string;
  icon: string | null; // data:image/svg+xml;base64,… or null
  distribution: Distribution;
}

export interface Distribution {
  npx?: { package: string; args?: string[]; env?: Record<string, string> };
  uvx?: { package: string; args?: string[]; env?: Record<string, string> };
  // platform ("linux-x86_64", "darwin-aarch64", …) -> its archive and the command in it
  binary?: Record<string, { archive: string; cmd: string; args?: string[]; env?: Record<string, string>; sha256?: string }>;
}

// How an agent starts: its own command found installed, a package runner's (pinned to the snapshot's version, after
// the user's yes), or the user's own command (talpyDen.agentCommands). shown: the line it runs, to show (its env
// first, through `env`, so a yes to it covers that too).
export interface Launch {
  kind: "own" | "npx" | "uvx" | "custom";
  argv: string[];
  env: Record<string, string>;
  needsYes: boolean;
  shown: string;
}

// (frozen through and through, as the lists below: what registryAgents and registryAgent hand out is everyone's)
const SNAPSHOT = deepFreeze(snapshot as unknown as { version: string; fetchedAt: string; agents: RegistryAgent[] });

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

export const REGISTRY_VERSION: string = SNAPSHOT.version;
export const REGISTRY_FETCHED: string = SNAPSHOT.fetchedAt; // YYYY-MM-DD

// Listed first, in this order (tools/acp-registry.mjs has the same list; a test keeps the two equal)
export const FEATURED: readonly string[] = deepFreeze([
  "gemini",
  "codex-acp",
  "opencode",
  "goose",
  "github-copilot-cli",
  "qwen-code",
  "mistral-vibe",
  "kimi-code",
  "pi-acp",
]);

// The commands the npx agents (and cursor) are known by once installed, as their packages name them; an agent with
// a binary but not here is known by its command's name (ownCommand)
export const OWN_COMMANDS: Readonly<Record<string, { bin: string; args: string[] }>> = deepFreeze({
  gemini: { bin: "gemini", args: ["--acp"] },
  "codex-acp": { bin: "codex-acp", args: [] },
  "github-copilot-cli": { bin: "copilot", args: ["--acp"] },
  "qwen-code": { bin: "qwen", args: ["--acp", "--experimental-skills"] },
  "kimi-code": { bin: "kimi", args: ["acp"] },
  "pi-acp": { bin: "pi-acp", args: [] },
  cursor: { bin: "cursor-agent", args: ["acp"] },
});

// Agents whose command name other programs also use, so a match on PATH isn't the agent (seen 2026-12-15: with the
// Antigravity editor installed, /usr/bin/antigravity is its launcher, while the ACP agent's archive also runs
// `antigravity acp`), or another agent of the registry does: the legacy kimi's `kimi acp` is kimi-code's own
// command, so one kimi would show as two agents. They start only from a custom command (talpyDen.agentCommands).
export const SHARED_NAMES: readonly string[] = deepFreeze(["antigravity-acp", "kimi"]);

// (made once, on the first call: featured first, then the rest by name)
let ordered: RegistryAgent[] | null = null;
let byId: Map<string, RegistryAgent> | null = null;

/** The snapshot's agents: the featured ones first (FEATURED's order), then the rest by name */
export function registryAgents(): RegistryAgent[] {
  if (!ordered) {
    const rank = (a: RegistryAgent) => {
      const i = FEATURED.indexOf(a.id);
      return i < 0 ? FEATURED.length : i;
    };
    ordered = [...SNAPSHOT.agents].sort(
      (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id, "en"),
    );
  }
  return [...ordered];
}

export function registryAgent(id: string): RegistryAgent | undefined {
  byId ??= new Map(SNAPSHOT.agents.map((a) => [a.id, a]));
  return byId.get(id);
}

/** Whether New chat offers an agent, as talpyDen.agents chooses (true or false by registry id): its own choice when
 * it has one; else, unless "*" is false, only a featured one. So an agent featured in a later snapshot is offered
 * with nothing written, and a featured one you removed stays removed */
export function agentOffered(choices: Readonly<Record<string, boolean>>, id: string): boolean {
  if (Object.hasOwn(choices, id)) return choices[id] === true;
  return choices["*"] !== false && FEATURED.includes(id);
}

/** The agents New chat offers (the featured ones first, then by name) */
export function chosenAgents(choices: Readonly<Record<string, boolean>>): AcpAgentId[] {
  return registryAgents().filter((a) => agentOffered(choices, a.id)).map((a) => acpId(a.id));
}

/** The agents you added (set true) that the registry has: the dashboard shows each one's group before its first chat */
export function addedAgents(choices: Readonly<Record<string, boolean>>): AcpAgentId[] {
  return Object.keys(choices).filter((id) => id !== "*" && choices[id] === true && !!registryAgent(id)).map(acpId);
}

// The binary a Linux machine runs: linux-x86_64's, else another Linux one's
function linuxBinary(a: RegistryAgent) {
  const binary = a.distribution.binary;
  if (!binary) return undefined;
  return binary["linux-x86_64"] ?? Object.entries(binary).find(([platform]) => platform.startsWith("linux-"))?.[1];
}

/** The command an agent is known by once installed (looked for on PATH): OWN_COMMANDS', else its Linux binary's
 * command name and arguments; null for SHARED_NAMES and for an agent with neither */
export function ownCommand(a: RegistryAgent): { bin: string; args: string[] } | null {
  if (SHARED_NAMES.includes(a.id)) return null;
  if (Object.hasOwn(OWN_COMMANDS, a.id)) {
    const own = OWN_COMMANDS[a.id];
    return { bin: own.bin, args: [...own.args] };
  }
  const b = linuxBinary(a);
  const bin = b?.cmd.split(/[\\/]/).pop();
  return b && bin ? { bin, args: [...(b.args ?? [])] } : null;
}

/** An agent's launches through a package runner, npx's first: the package as the snapshot pins it, after a yes */
export function packageLaunches(a: RegistryAgent): Launch[] {
  const out: Launch[] = [];
  const { npx, uvx } = a.distribution;
  if (npx) out.push(launch("npx", ["npx", "-y", npx.package, ...(npx.args ?? [])], npx.env));
  if (uvx) out.push(launch("uvx", ["uvx", uvx.package, ...(uvx.args ?? [])], uvx.env));
  return out;
}

/** A launch of argv with env: a package runner's needs the user's yes, an installed or your own command doesn't */
export function launch(kind: Launch["kind"], argv: string[], env: Record<string, string> | undefined): Launch {
  return { kind, argv, env: { ...env }, needsYes: kind === "npx" || kind === "uvx", shown: commandLine(argv, env) };
}

/** The POSIX shell line that runs argv with env (first, through `env K=V …`), each word quoted as it needs: what a
 * launch shows, and the command a host or a container runs (machine.ts runLine). A command in a Node version
 * manager's folder (nodeDir) runs with that folder first on the machine's PATH (`env PATH=DIR:"$PATH" …`; runLine
 * does the same here), so a found agent's `#!/usr/bin/env node` gets the node beside it (its nvm version's), not
 * another one on PATH; any other command runs with PATH as it is. A value that's a file of Talpy Den's there
 * (~/.cache/talpy-den/…: a model server's config, opencode.ts) is under the home folder there ("$HOME"). */
export function commandLine(argv: string[], env?: Record<string, string>): string {
  const vars = Object.entries(env ?? {}).map(([k, v]) =>
    THERE_FILE.test(v) ? `${shellQuote(`${k}=`)}"$HOME"${shellQuote(v.slice(1))}` : shellQuote(`${k}=${v}`));
  const dir = nodeDir(argv);
  if (dir) vars.unshift(`${shellQuote(`PATH=${dir}`)}:"$PATH"`);
  const words = argv.map(shellQuote);
  return (vars.length ? ["env", ...vars, ...words] : words).join(" ");
}

// A file of Talpy Den's in the home folder there (remote.py's AGENT_CONFIG_PATH's folder)
const THERE_FILE = /^~\/\.cache\/talpy-den\/[A-Za-z0-9][A-Za-z0-9._-]*$/;

// The folders Node's version managers keep a Node in, with what was installed with it: an nvm version's, Volta's,
// fnm's default (~/.local/share/fnm, or the older ~/.fnm), by their shape (a host's home isn't known here)
const NODE_DIR = /\/(?:\.nvm\/versions\/node\/[^/]+\/bin|\.volta\/bin|\.?fnm\/aliases\/default\/bin)$/;

/** The folder of a command named by its absolute path (argv[0]) when it's a Node version manager's (NODE_DIR), else
 * "": a command in /usr/bin doesn't move /usr/bin before your own folders on PATH */
export function nodeDir(argv: readonly string[]): string {
  const bin = argv[0] ?? "";
  const dir = bin.startsWith("/") ? bin.slice(0, bin.lastIndexOf("/")) : "";
  return NODE_DIR.test(dir) ? dir : "";
}
