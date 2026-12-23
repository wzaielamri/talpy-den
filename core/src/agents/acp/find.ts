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
// VS Code puts a `copilot` of its own on PATH that only offers to install the Copilot CLI (isShim): it's looked past for
// the real one, here and there (remote.py AGENT_SHIMS).
// Talpy Den's own copy of OpenCode (install.ts: Install Talpy Den's Copy, after your yes) is looked for with OpenCode's command,
// at ~/.local/share/talpy-den/agents/opencode/<version>/opencode (a runnable file, not a link), here and there
// (--agent-which --copy): the newest of the versions there that may run your model servers' chats (newestCopy), so a
// Talpy Den whose registry names another version goes on with the copy that's there till you update it. It's found as
// a Found of its own (COPY_ID), for your model servers' agents alone (openCodeIn): never the agent OpenCode's, which is
// your own OpenCode or none.

import { constants } from "node:fs";
import { access, lstat, readdir, realpath, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { registryIdOf, type AcpAgentId } from "../../agents";
import { launch, ownCommand, packageLaunches, registryAgent } from "./registry";
import type { Launch, RegistryAgent } from "./registry";
import { AGENT_DIRS, agentDirs, answerError, homeOf, machineKey } from "./machine";
import type { Machine, MachineDeps } from "./machine";
import type { LeftThere } from "./left";
import type { RecordedLaunch } from "./records";
import type { OwnOpenCode } from "../../shared/types";
import { ownOpenCode, serverIdOf, serverLaunch, versionIn, versionOrder } from "./opencode";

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
// The command VS Code has a stand-in for on PATH (VS Code's own, /usr/bin/copilot as its package links it; its Copilot
// extension's), and where those are, as sh's patterns of their real paths (remote.py AGENT_SHIMS, the same: a test
// keeps the two equal)
export const SHIMMED = "copilot";
export const SHIM_GLOBS: readonly string[] = Object.freeze(["*/copilot-shim/*", "*/github.copilot-chat/copilotCli/*"]);
// The package runners an agent's launch may need (registry.ts packageLaunches: npx's, uvx's)
const RUNNERS: readonly string[] = ["npx", "uvx"];

// Talpy Den's copy of OpenCode: its Found's agentId; its key among a search's commands (no command's name); where it
// is under a home folder (COPY_DIR/<version>/opencode); the version an install puts there (the registry's)
export const COPY_ID = "talpy-den/opencode";
const COPY_BIN = "talpy-den:opencode";
export const COPY_DIR: readonly string[] = Object.freeze([".local", "share", "talpy-den", "agents", "opencode"]);
export const OPENCODE_VERSION: string = registryAgent("opencode")?.version ?? "";
// (your own OpenCode runs your model servers' chats at these versions alone: ownOpenCode.ts)
export { OPENCODE_BEFORE, OPENCODE_FLOOR } from "../../shared/types";
const COPY_PATH = /\/\.local\/share\/talpy-den\/agents\/opencode\/[0-9][0-9A-Za-z.+-]*\/opencode$/;
const COPY_TAIL = /^[0-9][0-9A-Za-z.+-]*\/opencode$/; // (under COPY_DIR: <version>/opencode)
const COPY_VERSION_TAIL = /\/[^/]+\/opencode$/; // (that end of a copy's path, with the "/" before it)

/** Talpy Den's copy of OpenCode under home: COPY_DIR/<version>/opencode */
export function copyPath(home: string, version = OPENCODE_VERSION): string {
  return join(home, ...COPY_DIR, version, "opencode");
}

/** The version of the copy at path (…/<version>/opencode) */
export const copyVersion = (path: string): string => path.split("/").at(-2) ?? "";

/** Of Talpy Den's copies of OpenCode at paths, the newest whose version may run your model servers' chats
 * (ownOpenCode's, as your own's), or "" */
export function newestCopy(paths: readonly string[]): string {
  return paths.filter((p) => ownOpenCode(versionIn(copyVersion(p))).usable)
    .reduce((best, p) => (!best || versionOrder(copyVersion(best), copyVersion(p)) < 0 ? p : best), "");
}

/** Talpy Den's copy of OpenCode here to use (newestCopy, of those that can run, none of them a link), or "" */
export async function copyHere(env: Readonly<NodeJS.ProcessEnv>): Promise<string> {
  const dir = join(homeOf(env), ...COPY_DIR);
  const all: string[] = [];
  for (const name of (await readdir(dir).catch(() => [] as string[])).filter((n) => COPY_TAIL.test(`${n}/opencode`))) {
    const path = join(dir, name, "opencode");
    const plain = (await lstat(join(dir, name)).then((s) => s.isDirectory(), () => false)) && (await lstat(path).then((s) => s.isFile(), () => false));
    if (plain && (await runnable(path))) all.push(path);
  }
  return newestCopy(all);
}

/** OpenCode for your model servers' agents, of what a search found: your own (the agent OpenCode's command), else
 * Talpy Den's copy; null: neither. Your own whatever its version a start found: a start checks it again (ownOpenCode.ts:
 * the file changed since, or a version it didn't say) and takes Talpy Den's copy in its place where it can't be used */
export function openCodeIn(found: readonly Found[]): { path: string; copy: boolean } | null {
  const own = found.find((f) => f.agentId === "opencode");
  if (own) return { path: own.path, copy: false };
  const copy = found.find((f) => f.agentId === COPY_ID);
  return copy ? { path: copy.path, copy: true } : null;
}

/** The OpenCode a model server's chat on m most likely runs, to show: Talpy Den's copy where the last start there found
 * your own can't run it (ownKept), else openCodeIn's */
export function openCodeShown(found: readonly Found[], m: Machine): string {
  const at = openCodeIn(found);
  const copy = found.find((f) => f.agentId === COPY_ID);
  return at && !at.copy && copy && ownKept(m, at.path)?.usable === false ? copy.path : at?.path ?? "";
}

// Your own OpenCode's version as its last check at a start said (ownOpenCode.ts), per machine and path: the file as it
// was then (its stamp: time, size, inode) and what that came to. Kept while the core runs; a file changed since is
// checked again
const owns = new Map<string, { stamp: string; checked: OwnOpenCode }>();

/** What the last check of your own OpenCode at path on m said (whatever the file is now); undefined: none yet */
export function ownKept(m: Machine, path: string): OwnOpenCode | undefined {
  return owns.get(`${machineKey(m)}\0${path}`)?.checked;
}

/** What the check of your own OpenCode at path on m said while the file was as stamp says; undefined: none of that file */
export function ownKeptAt(m: Machine, path: string, stamp: string): OwnOpenCode | undefined {
  const kept = owns.get(`${machineKey(m)}\0${path}`);
  return kept && stamp && kept.stamp === stamp ? kept.checked : undefined;
}

/** The stamp of the file your own OpenCode at path on m was when its version was last read ("": none read) */
export function ownStampKept(m: Machine, path: string): string {
  return owns.get(`${machineKey(m)}\0${path}`)?.stamp ?? "";
}

/** What a check of your own OpenCode at path on m said, the file being as stamp says */
export function keepOwn(m: Machine, path: string, stamp: string, checked: OwnOpenCode): void {
  owns.set(`${machineKey(m)}\0${path}`, { stamp, checked });
}

/** Forget what checks of your own OpenCode on m said (the Agents page's Refresh): the next start there asks again */
export function forgetOwn(m: Machine): void {
  const key = `${machineKey(m)}\0`;
  for (const k of [...owns.keys()]) if (k.startsWith(key)) owns.delete(k);
}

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
// per host or container: the folder Talpy Den's copies of OpenCode are in there (COPY_DIR under the home folder there,
// with its "/"), once a search there found one: a chat started with an older copy, updated since, still has its path
const copyDirs = new Map<string, string>();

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

/** Whether path is Talpy Den's copy of OpenCode on m, this one or one since updated: here under this computer's home
 * folder (env's HOME); there in the folder a search there found one in (remote.py's, under the home folder there) */
export function isCopyOn(m: Machine, path: string, env: Readonly<NodeJS.ProcessEnv>): boolean {
  const dir = m.kind === "here" ? join(homeOf(env), ...COPY_DIR) + "/" : copyDirs.get(machineKey(m));
  return !!dir && path.startsWith(dir) && COPY_TAIL.test(path.slice(dir.length));
}

/** Talpy Den's copy of OpenCode that's on m now, or "": here as the folder says; there as the last search there found
 * it (kept 10 minutes, and let go of when a copy there didn't start: staleFound), else looked for again */
export async function copyOn(m: Machine, deps: MachineDeps): Promise<string> {
  if (m.kind === "here") return copyHere(deps.env);
  const opencode = registryAgent("opencode");
  const found = opencode ? await findAgents(m, [opencode], deps).catch(() => []) : [];
  return found.find((f) => f.agentId === COPY_ID)?.path ?? "";
}

/** Whether a command found at path (an absolute path on m) is asked about before its first start: its name is one
 * other programs use too (GENERIC_NAMES), or it isn't in one of the agents' folders (AGENT_DIRS: found on PATH
 * elsewhere, such as /usr/bin, where any program of that name could be). Talpy Den's copy of OpenCode there isn't
 * (isCopyOn: installed after your yes, its checksum checked) */
export function askFirst(path: string, m: Machine, env: Readonly<NodeJS.ProcessEnv>): boolean {
  if (isCopyOn(m, path, env)) return false;
  const slash = path.lastIndexOf("/");
  return GENERIC_NAMES.includes(path.slice(slash + 1)) || !AGENT_DIR_END.test(path.slice(0, Math.max(0, slash)));
}

/** Why a command askFirst asks about may be another program, in a sentence (a name it gives is one of GENERIC_NAMES) */
export function askWhy(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return GENERIC_NAMES.includes(name) ? `Other programs are also called ${name}.` : "It isn't in a folder coding agents are installed in.";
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

// Each of agents' own command, where it has one remote.py takes; with OpenCode's, Talpy Den's copy of it
function commandsOf(agents: readonly RegistryAgent[]): { agentId: string; bin: string }[] {
  return agents.flatMap((a) => {
    const own = ownCommand(a);
    const copy = a.id === "opencode" && OPENCODE_VERSION ? [{ agentId: COPY_ID, bin: COPY_BIN }] : [];
    return own && COMMAND_NAME.test(own.bin) ? [{ agentId: a.id, bin: own.bin }, ...copy] : copy;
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

/** Let go of m's search (what it found still shows: foundKept, runnersKept): the next findAgents there looks again
 * (an install started there, or Talpy Den's copy of OpenCode found there didn't start) */
export function staleFound(m: Machine): void {
  kept.delete(machineKey(m));
}

/** One agent looked for again on m, and the runner of its package launch (npx, uvx), never a whole search: what's
 * found joins m's last answer (foundKept, runnersKept show it), what isn't is taken out of it. Its own command (with
 * OpenCode's, Talpy Den's copy too) as findAgents finds it; rejects as findAgents does where m can't be asked */
export async function lookAgain(m: Machine, a: RegistryAgent, deps: MachineDeps): Promise<Found[]> {
  const wanted = commandsOf([a]);
  const bins = [...new Set([...wanted.map((w) => w.bin), ...runnersOf([a]).slice(0, 1)])].sort();
  if (!bins.length) return [];
  const paths = m.kind === "here" ? await searchHere(bins, deps.env) : await searchThere(m.ident, bins, deps);
  const key = machineKey(m);
  const into = (older: ReadonlyMap<string, string> | undefined) => {
    const merged = new Map(older ?? []);
    for (const bin of bins) {
      const path = paths.get(bin);
      if (path) merged.set(bin, path);
      else merged.delete(bin);
    }
    return merged;
  };
  const last = answered.get(key);
  answered.set(key, { bins: new Set([...(last?.bins ?? []), ...bins]), paths: into(last?.paths) });
  const was = kept.get(key);
  if (was) {
    // (its answer, once it comes, with this one in it: a search still under way isn't dropped for the older answer)
    const mine = { ...was, bins: new Set([...was.bins, ...bins]), found: was.found.then(into) };
    kept.set(key, mine);
    mine.found.then((found) => {
      if (kept.get(key) === mine) answered.set(key, { bins: mine.bins, paths: found });
    }, () => {
      if (kept.get(key) === mine) kept.delete(key);
    });
  }
  return foundIn(wanted, paths);
}

/** Where one command is on m, looked for as an agent's command is (PATH, then the folders agents are installed in; a
 * host's or a container's in one call there), kept nowhere; null: not found. Rejects where m can't be asked */
export async function whichOn(m: Machine, bin: string, deps: MachineDeps): Promise<string | null> {
  const paths = m.kind === "here" ? await searchHere([bin], deps.env) : await searchThere(m.ident, [bin], deps);
  return paths.get(bin) ?? null;
}

// Each command's first runnable file in PATH's folders (absolute ones: an empty or relative entry would be this
// process's working folder), then in AGENT_DIRS under HOME
async function searchHere(bins: string[], env: Readonly<NodeJS.ProcessEnv>): Promise<Map<string, string>> {
  const onPath = (env.PATH ?? "").split(":").filter((d) => isAbsolute(d));
  const dirs = [...new Set([...onPath, ...(await agentDirs(homeOf(env)))])];
  const out = new Map<string, string>();
  await Promise.all(
    bins.map(async (bin) => {
      if (bin === COPY_BIN) {
        const copy = await copyHere(env);
        if (copy) out.set(bin, copy);
        return;
      }
      for (const dir of dirs) {
        const path = join(dir, bin);
        if ((await runnable(path)) && !(await isShim(path))) {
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

// Whether the command at path is VS Code's stand-in for the Copilot CLI (its real path: a link's target)
async function isShim(path: string): Promise<boolean> {
  if (!path.endsWith(`/${SHIMMED}`)) return false;
  const real = await realpath(path).catch(() => path);
  return SHIM_GLOBS.some((g) => real.includes(g.replaceAll("*", "")));
}

async function searchThere(ident: string, bins: string[], deps: MachineDeps, ends: readonly string[] = [], left?: Pick<LeftThere, "ended">): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const copy = bins.includes(COPY_BIN);
  const names = bins.filter((b) => b !== COPY_BIN);
  if (!names.length) return out;
  const r = (await deps.backendJson(["remote.py", "--agent-which", ident, ...names, ...(copy ? ["--copy", "opencode"] : []),
    ...(ends.length ? ["--end", ...ends] : [])], WHICH_MS)) as Record<string, unknown> | null;
  const found = r?.found;
  if (!found || typeof found !== "object" || Array.isArray(found)) throw new Error(answerError(r, ident));
  const gone = Array.isArray(r?.gone) ? ends.filter((t) => (r.gone as unknown[]).includes(t)) : [];
  if (gone.length) left?.ended(ident, gone);
  for (const bin of names) {
    const path = (found as Record<string, unknown>)[bin];
    if (typeof path === "string" && path.startsWith("/")) out.set(bin, path);
  }
  const there = copy ? copyThere(r?.copies) : "";
  if (there) {
    out.set(COPY_BIN, there);
    copyDirs.set(machineKey({ kind: "remote", ident }), there.replace(COPY_VERSION_TAIL, "/"));
  }
  return out;
}

/** Talpy Den's copy of OpenCode there to use (newestCopy), of the paths remote.py's "copies" says (anything else in it
 * left out), or "" */
export function copyThere(copies: unknown): string {
  return newestCopy((Array.isArray(copies) ? copies : []).filter((p): p is string => typeof p === "string" && p.startsWith("/") && COPY_PATH.test(p) && !/[\0-\x1f]/.test(p)));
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

// What opening an agent's chat, or listing its chats, knows besides the machine: how that chat started (its record's
// launch), your own command for the agent (talpyDen.agentCommands: this computer's alone), and whether your yes
// covers a package runner's launch (consent.ts)
export interface LaunchHow {
  recorded?: RecordedLaunch;
  custom?: readonly string[];
  allowed?(a: RegistryAgent, l: Launch): boolean;
}

/** How the agent starts on m to open one of its chats, or list them. As that chat started (recorded), while that's
 * there: your own command, its file found as a start finds it (here); the agent's own command at its path here, else
 * where a search finds it now, with the words and overrides it had; a package runner's (the registry's launch of that
 * kind now), once that runner is found there. Else as a new chat would start it (offers.ts launchOn's order): your own
 * command (here); its own command found there; its npx or uvx launch your yes covers, once that runner is found there;
 * else the chat's package launch your yes no longer covers (its start says what to allow). A model server's agent:
 * OpenCode there (openCodeIn, serverLaunch's). null when none can start there, or the machine can't be asked. Your
 * yes is checked again as the agent starts (host.ts refusal) */
export async function launchThere(m: Machine, agent: AcpAgentId, deps: MachineDeps, how: LaunchHow = {}): Promise<Launch | null> {
  const server = serverIdOf(agent);
  const opencode = registryAgent("opencode");
  if (server && opencode) {
    const at = openCodeIn(await findAgents(m, [opencode], deps).catch(() => [] as Found[]));
    return at && serverLaunch(launch("own", [at.path, ...(ownCommand(opencode)?.args ?? ["acp"])], {}));
  }
  const a = registryAgent(registryIdOf(agent));
  if (!a) return null;
  // (one search there, its runners too: kept as findAgents keeps it)
  let searched: Promise<Found | undefined> | undefined;
  const found = () => (searched ??= findAgents(m, [a], deps).then((all) => all.find((f) => f.agentId === a.id), () => undefined));
  const runner = async (kind: string) => (await found(), !!runnersKept(m)?.has(kind));
  const allowed = (l: Launch) => !how.allowed || how.allowed(a, l);
  const rec = how.recorded;
  let unallowed: Launch | undefined;
  if (rec?.kind === "custom" && m.kind === "here") {
    const bin = rec.argv[0];
    if (bin.includes("/") ? await runnable(bin) : !!(await searchHere([bin], deps.env)).get(bin)) return launch("custom", [...rec.argv], rec.env);
  } else if (rec?.kind === "own") {
    if (m.kind === "here" && isAbsolute(rec.argv[0]) && (await runnable(rec.argv[0])) && !(await isShim(rec.argv[0]))) return launch("own", [...rec.argv], rec.env);
    const own = await found();
    if (own) return launch("own", [own.path, ...rec.argv.slice(1)], rec.env);
  } else if (rec && (rec.kind === "npx" || rec.kind === "uvx")) {
    const pkg = packageLaunches(a).find((l) => l.kind === rec.kind);
    if (pkg && (await runner(pkg.kind))) {
      const l = launch(pkg.kind, pkg.argv, { ...rec.env, ...pkg.env });
      if (allowed(l)) return l;
      unallowed = l;
    }
  }
  if (m.kind === "here" && how.custom?.length) return launch("custom", [...how.custom], {});
  const own = await found();
  if (own) return launchOf(a, own, undefined);
  const runners = runnersKept(m);
  return packageLaunches(a).find((l) => runners?.has(l.kind) && !!how.allowed?.(a, l)) ?? unallowed ?? null;
}
