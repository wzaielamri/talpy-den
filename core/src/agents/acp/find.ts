// Which coding agents are installed on a machine, and how one starts there. An agent installed is its own command
// (registry.ts ownCommand) found: here on PATH, looked up without a shell, then in the folders agents and Node get
// installed in (machine.ts AGENT_DIRS: installers', nvm's, …); on a host or in a container by remote.py
// --agent-which (one sh there, on the same). The package runners the agents can start with (npx, uvx) are looked for
// in the same search (runnersKept). An answer is kept 10 minutes per machine; the Agents page's Refresh forgets it. A
// host or a container where agents a connection left may run (left.ts: tokens whose end there wasn't seen) is searched
// again for any of them the answer kept didn't ask about, its search asking their watchers there to end them
// (--agent-which's --end: no wait; the next start there names them again). Those its answer says are gone (no record
// of theirs in a folder there that's yours alone: their agent ended, or never started) are forgotten.
// A command found by a name other programs use too (GENERIC_NAMES), or outside the agents' folders, may be another
// program: its first start is asked about (askFirst; consent.ts keeps the yes per agent and path).

import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { registryIdOf, type AcpAgentId } from "../../agents";
import { launch, ownCommand, packageLaunches, registryAgent } from "./registry";
import type { Launch, RegistryAgent } from "./registry";
import { AGENT_DIRS, agentDirs, answerError, homeOf, machineKey } from "./machine";
import type { Machine, MachineDeps } from "./machine";
import type { LeftThere } from "./left";

export interface Found {
  agentId: string;
  bin: string;
  path: string;
}

const KEPT_MS = 10 * 60_000;
// remote.py's worst: a container's user asked first (CONTAINER_STATE_TIMEOUT, 15 s), the run there (RUN_TIMEOUT, 60 s),
// and 10 s to spare for Python and the engine to start
const WHICH_MS = 85000;
// A command name remote.py --agent-which takes (its AGENT_COMMAND; it refuses the whole call for one that isn't)
const COMMAND_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/;
// The package runners an agent's launch may need (registry.ts packageLaunches: npx's, uvx's)
const RUNNERS: readonly string[] = ["npx", "uvx"];

// The agents' own command names that other programs use too (seen in the registry: pressly's goose is a database
// migration tool, kilo a text editor): a command found by one of them may not be the agent
export const GENERIC_NAMES: readonly string[] = Object.freeze(["goose", "kilo", "muse", "cortex", "devin", "junie", "harn"]);
// AGENT_DIRS as a folder's end ("*": one version's folder), the folders agents' installers and Node's version managers
// put them in under a home (a host's home isn't known here)
const AGENT_DIR_END = new RegExp(`/(?:${AGENT_DIRS.map((d) => d.split("/").map((part) => (part === "*" ? "[^/]+" : part.replace(/[.+]/g, "\\$&"))).join("/")).join("|")})$`);

// per machine (machineKey): when it was searched, for which commands, and what it found (command -> path)
// (asked: the left tokens it asked to end)
const kept = new Map<string, { at: number; bins: ReadonlySet<string>; asked: ReadonlySet<string>; found: Promise<Map<string, string>> }>();
// per machine: its last answer (foundKept), kept while a newer search runs and after one that failed
const answered = new Map<string, { bins: ReadonlySet<string>; paths: ReadonlyMap<string, string> }>();

/** The agents of `agents` installed on m (kept 10 minutes per machine, and used for any of the commands searched
 * then: the Agents page's list, then a start of one, is one search; two asking at once share it). A host or a
 * container that can't be asked rejects, with remote.py's message, and isn't kept. */
export async function findAgents(m: Machine, agents: readonly RegistryAgent[], deps: MachineDeps & { left?: Pick<LeftThere, "of" | "ended"> }): Promise<Found[]> {
  const wanted = commandsOf(agents);
  const bins = [...new Set([...wanted.map((w) => w.bin), ...runnersOf(agents)])].sort();
  const key = machineKey(m);
  const was = kept.get(key);
  const ends = m.kind === "remote" ? deps.left?.of(m.ident) ?? [] : [];
  let entry = was && Date.now() - was.at < KEPT_MS && bins.every((b) => was.bins.has(b)) && ends.every((t) => was.asked.has(t)) ? was : undefined;
  if (!entry) {
    const found = m.kind === "here" ? searchHere(bins, deps.env) : searchThere(m.ident, bins, deps, ends, deps.left);
    const mine = { at: Date.now(), bins: new Set(bins), asked: new Set(ends), found };
    kept.set(key, mine);
    found.then((paths) => {
      if (kept.get(key) === mine) answered.set(key, { bins: mine.bins, paths });
    }, () => {
      if (kept.get(key) === mine) kept.delete(key);
    });
    entry = mine;
  }
  return foundIn(wanted, await entry.found);
}

/** Whether a command found at path (an absolute path on its machine) is asked about before its first start: its name
 * is one other programs use too (GENERIC_NAMES), or it isn't in one of the agents' folders (AGENT_DIRS: found on PATH
 * elsewhere, such as /usr/bin, where any program of that name could be) */
export function askFirst(path: string): boolean {
  const slash = path.lastIndexOf("/");
  return GENERIC_NAMES.includes(path.slice(slash + 1)) || !AGENT_DIR_END.test(path.slice(0, Math.max(0, slash)));
}

/** The package runners (npx, uvx) the last search on m found, of those it looked for (an agent's that can start with
 * one); undefined when none answered */
export function runnersKept(m: Machine): Set<string> | undefined {
  const last = answered.get(machineKey(m));
  return last && new Set(RUNNERS.filter((r) => last.paths.has(r)));
}

/** What the last search on m found of agents, without searching (the answer may be older than 10 minutes), or
 * undefined when none searched for all their commands has answered yet */
export function foundKept(m: Machine, agents: readonly RegistryAgent[]): Found[] | undefined {
  const wanted = commandsOf(agents);
  const last = answered.get(machineKey(m));
  return last && wanted.every((w) => last.bins.has(w.bin)) ? foundIn(wanted, last.paths) : undefined;
}

// The package runners agents can start with (their npx and uvx launches')
function runnersOf(agents: readonly RegistryAgent[]): string[] {
  return RUNNERS.filter((r) => agents.some((a) => !!a.distribution[r as "npx" | "uvx"]));
}

// Each of agents' own command, where it has one remote.py takes
function commandsOf(agents: readonly RegistryAgent[]): { agentId: string; bin: string }[] {
  return agents.flatMap((a) => {
    const own = ownCommand(a);
    return own && COMMAND_NAME.test(own.bin) ? [{ agentId: a.id, bin: own.bin }] : [];
  });
}

function foundIn(wanted: readonly { agentId: string; bin: string }[], paths: ReadonlyMap<string, string>): Found[] {
  return wanted.flatMap((w) => {
    const path = paths.get(w.bin);
    return path ? [{ ...w, path }] : [];
  });
}

/** Forget what was found on m (every machine without one): the next findAgents searches again */
export function forgetFound(m?: Machine): void {
  if (m) {
    kept.delete(machineKey(m));
    answered.delete(machineKey(m));
  } else {
    kept.clear();
    answered.clear();
  }
}

// Each command's first runnable file in PATH's folders (absolute ones: an empty or relative entry would be this
// process's working folder), then in AGENT_DIRS under HOME
async function searchHere(bins: string[], env: Readonly<NodeJS.ProcessEnv>): Promise<Map<string, string>> {
  const onPath = (env.PATH ?? "").split(":").filter((d) => isAbsolute(d));
  const dirs = [...new Set([...onPath, ...(await agentDirs(homeOf(env)))])];
  const out = new Map<string, string>();
  await Promise.all(
    bins.map(async (bin) => {
      for (const dir of dirs) {
        const path = join(dir, bin);
        if (await runnable(path)) {
          out.set(bin, path);
          return;
        }
      }
    }),
  );
  return out;
}

async function runnable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function searchThere(ident: string, bins: string[], deps: MachineDeps, ends: readonly string[] = [], left?: Pick<LeftThere, "ended">): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!bins.length) return out;
  const r = (await deps.backendJson(["remote.py", "--agent-which", ident, ...bins, ...(ends.length ? ["--end", ...ends] : [])], WHICH_MS)) as Record<string, unknown> | null;
  const found = r?.found;
  if (!found || typeof found !== "object" || Array.isArray(found)) throw new Error(answerError(r, ident));
  const gone = Array.isArray(r?.gone) ? ends.filter((t) => (r.gone as unknown[]).includes(t)) : [];
  if (gone.length) left?.ended(ident, gone);
  for (const bin of bins) {
    const path = (found as Record<string, unknown>)[bin];
    if (typeof path === "string" && path.startsWith("/")) out.set(bin, path);
  }
  return out;
}

/** How agent a starts on a machine, in this order: your own command (talpyDen.agentCommands, an argv), as it is;
 * its own command found installed there; the registry's npx, then uvx launch (after your yes); else null (an agent
 * whose only distribution is a binary, not installed there) */
export function launchOf(a: RegistryAgent, found: Found | undefined, custom: string[] | undefined): Launch | null {
  if (custom?.length) return launch("custom", [...custom], {});
  const own = found ? ownCommand(a) : null;
  if (found && own) return launch("own", [found.path, ...own.args], {});
  return packageLaunches(a)[0] ?? null;
}

/** How the agent starts on m as a new chat with it would start it now (launchOf): its own command found there (a
 * search kept as findAgents keeps it); null when it isn't installed there, or the machine can't be asked */
export async function launchThere(m: Machine, agent: AcpAgentId, deps: MachineDeps): Promise<Launch | null> {
  const a = registryAgent(registryIdOf(agent));
  if (!a) return null;
  const found = await findAgents(m, [a], deps).catch(() => [] as Found[]);
  return found[0] ? launchOf(a, found[0], undefined) : null;
}
