// The Agents page (the app's Settings → Agents, VS Code's Agents… tab: DashboardPages), loaded as the page first asks: a core
// whose page never shows it loads none of this (nor the registry it reads).
// - The agents, on this computer or a host or container shown ("On:"): the registry's, the featured first. What the
//   last search there found shows at once; the machine is searched again as the section loads (find.ts keeps an
//   answer 10 minutes; Refresh forgets it), each row filled in when it answers. Never on a timer, never at startup.
// - Each agent's acts (revoke: its npx or uvx yes alone): Add or Remove it, on every machine (talpyDen.agents, true by
//   registry id: New Chat offers those alone, and each write changes that agent's entry alone); Sign In… (its ways, its
//   process started for them if it hasn't run there); allow (revoke) its npx or uvx launch, the line it runs as the
//   registry has it (consent.ts; the page never names the command: the core takes it from the registry); trust its
//   command found, which may be another program (the path the core found, never one the page names); its install
//   page (the registry's website, else its repository, https:// alone); your own command (this computer's,
//   talpyDen.agentCommands: an argv, no shell).
// - What new chats start with, for Claude, every agent added and every model server alike (choices.ts): the agent New
//   chat starts with, each one's model, effort and mode (what it last said it offers: acp/options.ts), its starred models.
// - Your model servers (talpyDen.modelServers) and the local ones found at their addresses (talpyDen.localModels),
//   with their models, asked for as the section loads and on Refresh. A server's key is kept in the desktop keyring
//   (keyring.ts) and never leaves the core: the page is told "stored", or what the keyring said (NO_KEY_FOUND, never
//   that none is stored). Remove asks first: its key can't be got back (its OpenCode settings file here goes too).
//   Entries of the setting that aren't servers (written by hand) are kept as they are.
// - Keys of servers no longer listed (one taken out of the settings file by hand, an old key an edit couldn't remove):
//   counted as the section loads and after an edit (the keyring's list: whose keys it holds, never a key), deleted only
//   after you say yes (sweep). Never on their own: the core can't tell a settings file it couldn't read (read as no
//   servers) from one with none, and VS Code's own settings may list a server whose key is here (counted as listed).
//   None is counted when whose keys they are can't be told (the keyring's list, entries that aren't servers, VS Code's
//   settings that can't be read).
// - OpenCode for your model servers on the machine shown: your own, else Talpy Den's copy (find.ts), and Install
//   OpenCode (install.ts), asked first, one at a time on a machine, the machine searched again once it's done.
// Every message from the page is checked first (agentsAsk, serversAsk): ids, hosts, sizes, argv; one that isn't one
// does nothing but say so (the page's buttons, off while it waits, come on again), as an act asked while another runs
// on that machine is answered with the one running (Add and Remove, a setting's alone, go through).

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { acpId, agentKeyOf, CLAUDE_CODE, type AcpAgentId, type AgentId } from "../agents";
import { stripJsonc } from "../app/importSettings";
import { problemWith, specOf } from "../app/schema";
import { settingsPath } from "../app/settingsFile";
import { DEMO_ONLY } from "../clientWords";
import type { HostServices } from "../host";
import { AGENT_KEY, settingsOf } from "../settings";
import { type AgentOptions, CLAUDE_OPTIONS, listOf, NOTHING_SET, OPTION_KINDS, type OptionKind } from "../shared/agentOptions";
import { DEMO_AGENTS, DEMO_HOST, DEMO_SERVER } from "../shared/demo";
import { agentUsageOf, containerOf, hasClaude, hostLabel, hostWhere, shortLine, showControls } from "../shared/model";
import type { AccountsOn, AgentAct, AgentRow, HostMessage, LocalAddresses, OpenCodeThere, ServerRow, ViewState, WebviewMessage } from "../shared/types";
import { Consent, CONSENT_FILE } from "./acp/consent";
import { adaptedId, adapterMissing, adapterText, askFirst, askWhy, COPY_ID, copyVersion, findAgents, forgetFound, forgetOwn, foundKept, launchOf, OPENCODE_BEFORE, OPENCODE_FLOOR, OPENCODE_VERSION, ownKept, runnersKept, type Found } from "./acp/find";
import type { AcpHost } from "./acp/host";
import { downloadWith, installOpenCode } from "./acp/install";
import { KEYRING_GONE, NO_KEY_FOUND, secretToolKeyring, type Keyring } from "./acp/keyring";
import { machineOf, type Machine } from "./acp/machine";
import { installCommandOf, installPageOf } from "./acp/installs";
import { earlierIds, noteMoved } from "./acp/movedServers";
import { removeConfig, serverAgentId, serverAgentName, versionOrder } from "./acp/opencode";
import { KeptOptions, withOllama } from "./acp/options";
import { vsCodeDataFolders } from "./acp/vscodeCopilot";
import { FEATURED, packageLaunches, REGISTRY_FETCHED, REGISTRY_VERSION, registryAgent, registryAgents, type Launch, type RegistryAgent } from "./acp/registry";
import { stateDirOf } from "./acp/recordsPath";
import { checkUrl, fetchJsonWith, findLocalServers, isLoopback, listModels, LOCAL_NAMES, serverId, serversOf, type FetchJson, type LocalKind, type ModelServer } from "./acp/servers";
import { modelsUsed, moveChoices, noteAdded, setAdded, setDefaultAgent, setStarred, setStartsWith } from "./choices";
import { helperEnv } from "./claudeCode/backend";
import { nameServerAgents } from "./info";

export type AgentsAsk = Extract<WebviewMessage, { type: "agentsPage" }>;
export type AgentsTold = Extract<HostMessage, { type: "agentsPage" }>;
export type ServersAsk = Extract<WebviewMessage, { type: "agentServers" }>;
export type ServersTold = Extract<HostMessage, { type: "agentServers" }>;

const ACTS: readonly AgentAct[] = ["add", "remove", "signIn", "signOut", "allow", "revoke", "trust", "installPage", "install"];
const HOST_MAX = 512; // (a host's or a container's id, at most)
const ARGS_MAX = 64; // (your own command's words, at most)
const ARG_MAX = 4096; // (each word's characters, at most)
const NAME_MAX = 120; // (a server's name)
const URL_MAX = 2048; // (an address)
const KEY_MAX = 8192; // (a key)
const SERVER_ID = /^[0-9a-f]{64}$/;
const SERVER_KEY = /^server-[0-9a-f]{64}$/; // (a model server's agent, by its settings' key)
const CHOICE_MAX = 1024; // (a model's, an effort's or a mode's value)
const ACCOUNT = /^\.claude[^/\0\r\n]{0,250}$/; // (a Claude account's folder in the home folder)
const LOCAL_KINDS = Object.keys(LOCAL_NAMES) as LocalKind[];
const REFUSED = "That request isn't valid.";
const GOOSE = "goose"; // (its chats here can run on the local Ollama's models)

// (a server's name as two are compared: "Work models" and "work  Models" read alike)
const plainName = (name: string) => name.replace(/\s+/g, "").toLowerCase();

const HERE = "This computer"; // (its name in the machines' list)

// What an edit that's done has to say all the same (a key left where it was)
interface Note { note: string }

// What the section needs of the window's session: its settings and dialogs (host), the hosts and containers shown
// (state), remote.py (backendJson: a search there), the agents' environment and state folder, the agents' host
// (agents: made for a sign-in; agentsIfMade: read, never made), an agent's sign-in run as New Chat's runs it
// (signIn), the desktop keyring and the model servers' fetch, how a machine is searched (find: a test's own), how
// OpenCode is installed on one (install: install.ts's, unless a test's own), and the log (an install's line)
export interface AgentsPagePorts {
  host: HostServices;
  state(): Pick<ViewState, "hosts" | "status">;
  demo?(): boolean; // (the demo data shows: its hosts are made up, and your own agents and servers stay out of a picture)
  backendJson(argv: string[], timeoutMs: number): Promise<unknown>;
  env(): Readonly<NodeJS.ProcessEnv>;
  stateDir(): string;
  agents(): AcpHost | undefined;
  agentsIfMade(): AcpHost | undefined;
  signIn(agent: AcpAgentId, methodId: string, host?: string): Promise<{ ok: boolean; message: string }>;
  keyring(): Keyring;
  fetchJson(): FetchJson;
  find?: typeof findAgents;
  runners?(m: Machine): ReadonlySet<string> | undefined; // (the package runners found there: find.ts runnersKept, unless a test's own)
  install?(m: Machine): Promise<{ ok: true; path: string } | { ok: false; message: string }>;
  // Install…: a terminal on the machine (host; none: this computer) with the agent's maker's install command (id: its
  // registry id), run when you press Enter there (actions.ts agentInstall); "": opened, else why not
  installAgent?(id: string, name: string, host?: string): Promise<string>;
  // New Chat… on that agent there: Add Agent…'s, once it's ready (account: the Claude account added, its folder's name)
  newChat?(agent: AgentId, host: string, account?: string): Promise<void>;
  log?(m: string): void;
}

/** A page's agentsPage, as one the core takes (a machine: null, or a host's id; a registry agent's id; your own command
 * as an argv of text: its program not an option; one per line, so no line break in a word), else null */
export function agentsAsk(m: unknown): AgentsAsk | null {
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (r.type !== "agentsPage") return null;
  const host = r.host === null ? null : typeof r.host === "string" && r.host && r.host.length <= HOST_MAX ? r.host : undefined;
  if (host === undefined) return null;
  if (r.act === "load" || r.act === "refresh" || r.act === "installOpenCode") return { type: "agentsPage", act: r.act, host };
  const key = typeof r.key === "string" && (r.key === CLAUDE_CODE.id || SERVER_KEY.test(r.key) || (AGENT_KEY.test(r.key) && registryAgent(r.key))) ? r.key : null;
  const choice = (v: unknown): v is string => typeof v === "string" && v.length <= CHOICE_MAX && !/[\0\r\n]/.test(v);
  if (r.act === "newChat" && r.account !== undefined)
    return key === CLAUDE_CODE.id && typeof r.account === "string" && ACCOUNT.test(r.account) ? { type: "agentsPage", act: r.act, host, key, account: r.account } : null;
  if (r.act === "default" && r.key === "") return { type: "agentsPage", act: r.act, host, key: "" };
  if (r.act === "newChat" || r.act === "default") return key ? { type: "agentsPage", act: r.act, host, key } : null;
  const { value, model } = r;
  if (r.act === "startsWith") return key && OPTION_KINDS.includes(r.kind as OptionKind) && choice(value) ? { type: "agentsPage", act: r.act, host, key, kind: r.kind as OptionKind, value } : null;
  if (r.act === "star") return key && choice(model) && !!model && typeof r.on === "boolean" ? { type: "agentsPage", act: r.act, host, key, model, on: r.on } : null;
  if (r.act === "install" && r.agent === CLAUDE_CODE.id) return { type: "agentsPage", act: r.act, host, agent: CLAUDE_CODE.id };
  const agent = typeof r.agent === "string" && AGENT_KEY.test(r.agent) && registryAgent(r.agent) ? r.agent : null;
  if (!agent) return null;
  if (r.act === "command") {
    const argv = argvOf(r.argv);
    return host === null && argv ? { type: "agentsPage", act: "command", host: null, agent, argv } : null;
  }
  return ACTS.includes(r.act as AgentAct) ? { type: "agentsPage", act: r.act as AgentAct, host, agent } : null;
}

/** A page's agentServers, as one the core takes (text no longer than a name, an address or a key is; a server's id;
 * the three local addresses), else null */
export function serversAsk(m: unknown): ServersAsk | null {
  if (!m || typeof m !== "object") return null;
  const r = m as Record<string, unknown>;
  if (r.type !== "agentServers") return null;
  const text = (v: unknown, max: number) => typeof v === "string" && v.length <= max;
  const id = typeof r.id === "string" && SERVER_ID.test(r.id) ? r.id : null;
  switch (r.act) {
    case "load":
    case "refresh":
      return { type: "agentServers", act: r.act };
    case "sweep":
      return { type: "agentServers", act: "sweep" };
    case "add":
      return text(r.name, NAME_MAX) && text(r.url, URL_MAX) && text(r.key, KEY_MAX)
        ? { type: "agentServers", act: "add", name: r.name as string, url: r.url as string, key: r.key as string } : null;
    case "edit":
      return id && text(r.name, NAME_MAX) && text(r.url, URL_MAX) && (r.key === null || text(r.key, KEY_MAX))
        ? { type: "agentServers", act: "edit", id, name: r.name as string, url: r.url as string, key: r.key as string | null } : null;
    case "remove":
      return id ? { type: "agentServers", act: "remove", id } : null;
    case "local": {
      const l = r.local && typeof r.local === "object" && !Array.isArray(r.local) ? (r.local as Record<string, unknown>) : null;
      if (!l || Object.keys(l).some((k) => !(LOCAL_KINDS as string[]).includes(k)) || !LOCAL_KINDS.every((k) => text(l[k], URL_MAX))) return null;
      return { type: "agentServers", act: "local", local: { ollama: l.ollama as string, lmstudio: l.lmstudio as string, llamacpp: l.llamacpp as string } };
    }
  }
  return null;
}

// Your own command as the page sends it: words of text, the program first (not blank, not an option), or none
function argvOf(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > ARGS_MAX) return null;
  if (!v.every((w) => typeof w === "string" && w.length <= ARG_MAX && !/[\0\r\n]/.test(w))) return null;
  if (v.length && (!v[0].trim() || v[0].startsWith("-"))) return null;
  return [...(v as string[])];
}

// The section as a window's session makes it (session.ts, as the page first asks): the agents' environment and
// state folder, the desktop keyring and the model servers' fetch this process's
export function agentsPageOf(o: Pick<AgentsPagePorts, "host" | "state" | "demo" | "backendJson" | "agents" | "agentsIfMade" | "signIn" | "installAgent" | "newChat" | "log">): AgentsPage {
  const env = helperEnv(process.env);
  return new AgentsPage({ ...o, env: () => env, stateDir: () => stateDirOf(env), keyring: () => secretToolKeyring({ env }), fetchJson: () => fetchJsonWith() });
}

export class AgentsPage {
  private readonly searching = new Map<string, Promise<void>>(); // (machine -> its search running)
  private readonly found = new Map<string, Found[]>(); // (machine -> what its last search found)
  private readonly problems = new Map<string, string>(); // (machine -> why its last search failed)
  private readonly acting = new Map<string, string>(); // (machine -> the agent an act runs on)
  private readonly installing = new Set<string>(); // (machines Install Talpy Den's Copy runs on, or asks about)
  private readonly installed = new Map<string, string>(); // (machine -> what Install Talpy Den's Copy last came to there)
  private servers: ServerRow[] = [];
  private local: ServerRow[] = [];
  private kept = 0;
  private orphans = 0;
  private keyringThere = true;
  private reading?: Promise<void>;
  private again = false; // (your servers changed while they're read: read once more)
  private editing = false;
  private asking = false; // (the running edit's question waits for your answer)
  private editTold?: (told: ServersTold) => void; // (the page the running edit tells)
  private keptOptions?: KeptOptions;

  constructor(private readonly p: AgentsPagePorts) {}

  /** A page's message for the section, answered to that page (tell); one of the section's the core doesn't take is
   * answered with REFUSED (for a machine shown); any other does nothing */
  async hear(m: unknown, tell: (told: AgentsTold | ServersTold) => void): Promise<void> {
    const a = agentsAsk(m);
    const s = a ? null : serversAsk(m);
    if ((a || s) && this.p.demo?.()) return tell(a ? this.demoAgents(a) : this.demoServers(s!));
    if (a) return this.agentsPage(a, tell);
    if (s) return this.serversPage(s, tell);
    const r = m && typeof m === "object" ? (m as Record<string, unknown>) : {};
    if (r.type === "agentServers") return tell(this.serversTold(REFUSED));
    const host = r.host === null ? null : typeof r.host === "string" ? r.host : undefined;
    if (r.type === "agentsPage" && host !== undefined && (host === null || this.on().some((o) => o.host === host))) tell(this.agentsTold(host, REFUSED));
  }

  // With the demo data on: the demo's agents and model server, on its machines; nothing is looked for or done, here or on a
  // host, and an act says so. A host the demo hasn't: none
  private demoAgents(ask: AgentsAsk): AgentsTold {
    const { host } = ask, there = host === null || host === DEMO_HOST;
    const hosts = [DEMO_HOST, ...(there ? [] : [host])];
    return {
      type: "agentsPage", host, on: [{ host: null, label: HERE, container: false }, ...hosts.map((h) => ({ host: h, label: hostLabel(h), container: !!containerOf(h) }))],
      agents: there ? DEMO_AGENTS.map((a): AgentRow => {
        const known = registryAgent(a.id);
        return { version: known?.version ?? "", license: known?.license ?? "", description: known?.description ?? "", featured: true, added: true, ask: false, command: "", own: [], runner: null,
                 install: null, ready: true, starts: NOTHING_SET, starred: [], ...a };
      }) : [],
      newChatAgent: "", claude: { starts: NOTHING_SET, starred: [], install: installCommandOf(CLAUDE_CODE.id)!.command },
      servers: there ? [{ key: DEMO_SERVER.agent!, name: serverAgentName(DEMO_SERVER) }] : [], checking: false, busy: null, registry: { version: REGISTRY_VERSION, date: REGISTRY_FETCHED },
      opencode: { own: there ? "/usr/local/bin/opencode" : "", copy: "", installing: false },
      ...(!there ? { problem: DEMO_ONLY } : ask.act === "load" || ask.act === "refresh" ? {} : { said: DEMO_ONLY }),
    };
  }

  private demoServers(ask: ServersAsk): ServersTold {
    return {
      type: "agentServers", servers: [DEMO_SERVER], local: [], addresses: specOf("localModels")!.default as LocalAddresses, keyring: true, checking: false, busy: false, kept: 0, orphans: 0,
      ...(ask.act === "load" || ask.act === "refresh" ? {} : { said: DEMO_ONLY }),
    };
  }

  // ---------------------------------------------------------------- the agents

  /** The agents and the model servers as last known, nothing searched or asked for (Default Agent…: defaultAgent.ts) */
  now(host: string | null = null): { agents: AgentsTold; servers: ServersTold } {
    return { agents: this.agentsTold(host), servers: this.serversTold() };
  }

  // The section's agents on host as it tells them, with what an act came to (said) and the agent it was on (saidOn)
  private agentsTold(host: string | null, said?: string, saidOn?: string): AgentsTold {
    const machine = host ?? "";
    const away = this.away(host);
    const problem = away || this.problems.get(machine);
    const settings = settingsOf(this.p.host);
    return {
      type: "agentsPage", host, on: this.on(host), agents: host === null || this.hostShown(host) ? this.rowsOn(machine, !!away) : [], newChatAgent: settings.newChatAgent(),
      claude: { starts: settings.startsWith(CLAUDE_CODE.id), starred: settings.starredModels(CLAUDE_CODE.id), recent: modelsUsed(this.p.host, CLAUDE_CODE.id),
                install: installCommandOf(CLAUDE_CODE.id)!.command, known: this.claudeKnown() },
      servers: settings.modelServers().map((s) => ({ key: agentKeyOf(serverAgentId(s.id)), name: serverAgentName(s) })),
      checking: !away && this.searching.has(machine),
      busy: this.acting.get(machine) ?? null, registry: { version: REGISTRY_VERSION, date: REGISTRY_FETCHED },
      ...(said ? { said, ...(saidOn ? { saidOn } : {}) } : {}), ...(problem ? { problem } : {}), opencode: this.openCodeOn(machine),
    };
  }

  // Whether any machine shown has Claude, as their last checks said (else its card and New Chat's choice are left out)
  private claudeKnown(): boolean {
    const { status, hosts } = this.p.state();
    return [status, ...hosts.map((h) => h.result)].some((s) => !!s && !s.agentsOnly && hasClaude(s));
  }

  private async agentsPage(ask: AgentsAsk, tell: (told: AgentsTold | ServersTold) => void): Promise<void> {
    const machine = ask.host ?? "";
    const answer = (said?: string) => this.agentsTold(ask.host, said);
    // (what's set for every machine is set whichever one is picked; the rest needs the machine: the answer says why not)
    if (!["default", "startsWith", "star", "add", "remove"].includes(ask.act) && this.away(ask.host)) return tell(answer());
    if (ask.act === "load" || ask.act === "refresh") {
      if (ask.act === "refresh" && !this.searching.has(machine)) {
        // (what a start read of your own OpenCode's version there too: the next start reads it again)
        forgetFound(machineOf(machine));
        forgetOwn(machineOf(machine));
        this.found.delete(machine);
      }
      const search = this.search(machine);
      tell(answer());
      await search;
      return tell(answer());
    }
    if (ask.act === "installOpenCode") return this.install(ask.host, tell);
    if (ask.act === "newChat") return this.p.newChat?.(agentOf(ask.key), machine, ask.account);
    if (ask.act === "default" || ask.act === "startsWith" || ask.act === "star") {
      const said = await this.choose(ask, machine).then(() => "", (e: unknown) => (e instanceof Error ? e.message : String(e)));
      tell(answer(said));
      return SERVER_KEY.test(ask.key) ? tell(this.serversTold()) : undefined;
    }
    const act = ask as Extract<AgentsAsk, { agent: string }>;
    if (act.act === "add" || act.act === "remove") {
      const said = await this.act(act, machine, () => undefined).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      return tell(this.agentsTold(ask.host, said, act.agent));
    }
    if (this.acting.has(machine)) return tell(answer()); // (one act at a time on a machine: told the one running)
    this.acting.set(machine, act.agent);
    let said = "";
    try {
      tell(answer());
      said = await this.act(act, machine, (doing) => tell({ ...answer(), doing }));
    } catch (e) {
      said = e instanceof Error ? e.message : String(e);
    } finally {
      this.acting.delete(machine);
    }
    tell(this.agentsTold(ask.host, said, act.agent));
  }

  private hostShown(host: string) {
    return this.p.state().hosts.find((h) => h.name === host);
  }

  // Why nothing can be done on host now: it isn't shown, or didn't answer its last check ("": it did, or this computer)
  private away(host: string | null): string {
    if (host === null) return "";
    const h = this.hostShown(host);
    return !h ? `${hostLabel(host)} isn't one of the hosts shown now.` : h.error ? `${hostLabel(host)} didn't answer its last check.`
      : h.result ? "" : `${hostLabel(host)} hasn't answered yet.`;
  }

  // The machines "On:" offers: this computer, then each host and container shown that answered; picked: the one the page
  // is on, which stays in the list while it doesn't answer
  private on(picked: string | null = null): AccountsOn[] {
    return [
      { host: null, label: HERE, container: false },
      ...this.p.state().hosts.filter((h) => (h.result && !h.error) || h.name === picked).map((h) => ({ host: h.name, label: hostLabel(h.name), container: !!containerOf(h.name) })),
    ];
  }

  // A machine searched for every agent of the registry (one search; one running is shared)
  private search(machine: string): Promise<void> {
    const running = this.searching.get(machine);
    if (running) return running;
    const find = this.p.find ?? findAgents;
    const done = find(machineOf(machine), registryAgents(), { env: this.p.env(), backendJson: (argv, ms) => this.p.backendJson(argv, ms) })
      .then((found) => {
        this.found.set(machine, found);
        this.problems.delete(machine);
      }, (e: unknown) => {
        // ("Couldn't check lab.", then the reason as it was said, a sentence of its own)
        const why = shortLine(e instanceof Error ? e.message : String(e), 300);
        this.problems.set(machine, `Couldn't check ${machine ? hostLabel(machine) : "this computer"}.${why ? ` ${why}${/[.!?]$/.test(why) ? "" : "."}` : ""}`);
      })
      .finally(() => this.searching.delete(machine));
    this.searching.set(machine, done);
    return done;
  }

  // Each agent of the registry as the section lists it on the machine, from what was last found there; none ready while
  // its last search failed or it doesn't answer (away), as New Chat then offers none there
  private rowsOn(machine: string, away: boolean): AgentRow[] {
    const m = machineOf(machine);
    const all = registryAgents();
    const found = this.foundOn(machine);
    const failed = away || this.problems.has(machine);
    const settings = settingsOf(this.p.host);
    const choices = settings.agents();
    const custom = machine ? {} : settings.agentCommands();
    const consent = this.consent();
    const runners = (this.p.runners ?? runnersKept)(m);
    const acp = this.p.agentsIfMade();
    const kept = this.options().all();
    const state = this.p.state();
    const groups = (machine ? state.hosts.find((h) => h.name === machine)?.result : state.status)?.groups ?? [];
    return all.map((a) => {
      const f = found.find((x) => x.agentId === a.id);
      const adapted = f ? undefined : found.find((x) => x.agentId === adaptedId(a.id));
      const own = Object.hasOwn(custom, a.id) ? launchOf(a, undefined, custom[a.id]) : null;
      const pkg = packageLaunches(a)[0] ?? null;
      const allowed = !!pkg && consent.allowed(a.id, a.version, pkg.kind, Object.keys(pkg.env));
      const runnerFound = !!pkg && !!runners?.has(pkg.kind);
      const added = choices[a.id] === true;
      const usage = added ? agentUsageOf(groups.find((g) => g.agent === acpId(a.id))) : undefined;
      const ready = !failed && (!!own || !!f || (allowed && runnerFound));
      return {
        id: a.id, name: shortLine(a.name, 80) || a.id, version: shortLine(a.version, 40), license: shortLine(a.license, 60),
        description: shortLine(a.description, 300), featured: FEATURED.includes(a.id), added,
        found: f ? showControls(f.path) : "",
        ...(adapted ? { adapted: showControls(adapted.path) } : {}),
        ...(f && askFirst(f.path, m, this.p.env()) && !consent.commandAllowed(a.id, f.path) ? { ask: true, askWhy: askWhy(f.path) } : { ask: false }),
        command: own ? showControls(own.shown) : "",
        own: own && !own.argv.some((w) => /[\r\n]/.test(w)) ? [...own.argv] : [],
        // (its line as found and command are: a line break or tab written as an escape, so a wrap never passes for one)
        runner: pkg ? { kind: pkg.kind as "npx" | "uvx", shown: showControls(pkg.shown), allowed, found: runnerFound } : null,
        install: installCommandOf(a.id) ? "command" : installPageOf(a) ? "page" : null,
        ...(installCommandOf(a.id) ? { installShown: installCommandOf(a.id)!.command } : {}),
        signedIn: acp?.authState(m, acpId(a.id)).signedIn ?? null,
        ...(acp?.canSignOut?.(m, acpId(a.id)) ? { signOut: true as const } : {}),
        ready,
        ...(added ? { options: this.offered(a.id, machine, kept), starts: settings.startsWith(a.id), starred: settings.starredModels(a.id), recent: modelsUsed(this.p.host, a.id) } : {}),
        ...(usage ? { usage } : {}),
      };
    });
  }

  /** What an agent (by its settings' key) last said its chats can start with, on this computer */
  optionsOf(key: string): AgentOptions {
    return this.offered(key, "");
  }

  // The same on a machine: goose's on this computer with the models of its Ollama, as last found at its address
  private offered(key: string, machine: string, kept?: ReturnType<KeptOptions["all"]>): AgentOptions {
    const own = this.options().of(machine, agentOf(key) as AcpAgentId, kept);
    if (key !== GOOSE || machine) return own;
    const settings = settingsOf(this.p.host);
    return withOllama(own, this.ollama(), [settings.startsWith(key).model, ...settings.starredModels(key)]);
  }

  private ollama(): string[] | null {
    return this.local.find((s) => s.local === "ollama")?.models ?? null;
  }

  private options(): KeptOptions {
    return (this.keptOptions ??= new KeptOptions(this.p.stateDir(), (m) => this.p.log?.(m)));
  }

  // The agent New Chat starts with, what an agent's new chats start with (one of its choices there, its own default, or
  // the one it's set to), a model of its starred
  private async choose(ask: Extract<AgentsAsk, { act: "default" | "startsWith" | "star" }>, machine: string): Promise<void> {
    const settings = settingsOf(this.p.host);
    const offers = (): AgentOptions => (ask.key === CLAUDE_CODE.id ? CLAUDE_OPTIONS : this.offered(ask.key, machine));
    if (ask.act === "default") return setDefaultAgent(this.p.host, ask.key);
    if (ask.act === "star") {
      const known = offers().models.some((c) => c.value === ask.model) || settings.starredModels(ask.key).includes(ask.model);
      if (!known) throw new Error(REFUSED);
      return setStarred(this.p.host, ask.key, ask.model, ask.on);
    }
    if (ask.value && ask.value !== settings.startsWith(ask.key)[ask.kind] && !listOf(offers(), ask.kind).some((c) => c.value === ask.value)) throw new Error(REFUSED);
    return setStartsWith(this.p.host, ask.key, ask.kind, ask.value);
  }

  // An act on an agent there: what it came to, in a sentence ("" for nothing to say)
  // (doing: said while it runs, in place of Working…)
  private async act(ask: Extract<AgentsAsk, { agent: string }>, machine: string, tell: (doing: string) => void): Promise<string> {
    if (ask.agent === CLAUDE_CODE.id) return (await this.p.installAgent?.(ask.agent, "Claude Code", machine || undefined)) ?? "";
    const a = registryAgent(ask.agent)!;
    const name = shortLine(a.name, 80) || a.id;
    const where = machine ? hostWhere(machine) : "on this computer";
    switch (ask.act) {
      case "add":
      case "remove":
        await setAdded(this.p.host, a.id, ask.act === "add");
        if (ask.act === "add") await noteAdded(this.p.host, a.id);
        else {
          await moveChoices(this.p.host, a.id);
          this.options().forget([acpId(a.id)]);
        }
        return "";
      case "allow": {
        const pkg = packageLaunches(a)[0];
        if (!pkg) return `${name} has no npx or uvx command.`;
        this.consent().allow(a.id, a.version, pkg.kind, Object.keys(pkg.env));
        return this.checkRunner(a, name, pkg, machine, where, tell);
      }
      case "revoke": {
        const pkg = packageLaunches(a)[0];
        if (pkg) this.consent().revokeLaunch(a.id, pkg.kind as "npx" | "uvx");
        return "";
      }
      case "trust": {
        const f = this.foundOf(a, machine);
        if (!f) return `${name} isn't installed ${where}.`;
        this.consent().allowCommand(a.id, f.path);
        return "";
      }
      case "installPage": {
        const url = installPageOf(a);
        if (!url) return `${name} has no install page.`;
        return (await this.p.host.openExternal(url)) ? "" : "Couldn't open the install page.";
      }
      case "install":
        if (!installCommandOf(a.id) || !this.p.installAgent) return `Talpy Den has no install command for ${name}.`;
        return this.p.installAgent(a.id, name, machine || undefined);
      case "signIn":
        return this.signIn(a, name, machine, where);
      case "signOut":
        return this.signOut(a, name, machine, where);
      case "command":
        return this.command(a.id, ask.argv);
    }
  }

  private async signIn(a: RegistryAgent, name: string, machine: string, where: string): Promise<string> {
    const launch = this.launchOn(a, machine);
    if (!launch) return adapterMissing(this.foundOn(machine), a.id) ? adapterText([name], where) : `${name} isn't installed ${where}.`;
    if (launch.kind === "own" && askFirst(launch.argv[0] ?? "", machineOf(machine), this.p.env()) && !this.consent().commandAllowed(a.id, launch.argv[0] ?? "")) {
      return `Allow ${name}'s command first.`;
    }
    const acp = this.p.agents();
    if (!acp) return "The agents aren't available in this window.";
    const r = await acp.signInWays(machineOf(machine), acpId(a.id), launch);
    if (!r.ok) return shortLine(r.message, 400); // (it may hold the agent's own words: one line, its hidden characters left out)
    if (!r.ways.length) return `${name} offers no way to sign in ${where}.`;
    const way = r.ways.length === 1 ? r.ways[0] : (await this.p.host.pick(r.ways.map((w) => ({ label: w.label, way: w })), {
      title: `Sign in to ${name}${machine ? ` ${where}` : ""}`, placeHolder: "How to sign in",
    }))?.way;
    return way ? shortLine((await this.p.signIn(acpId(a.id), way.methodId, machine || undefined)).message, 400) : "";
  }

  // Run with npx (or uvx), just allowed: the agent started there once, to see that it does (the runner downloads it
  // then), as New Chat would start it; what it is, or why it didn't start
  private async checkRunner(a: RegistryAgent, name: string, pkg: Launch, machine: string, where: string, tell: (doing: string) => void): Promise<string> {
    if (!(this.p.runners ?? runnersKept)(machineOf(machine))?.has(pkg.kind)) return "";
    const acp = this.p.agents();
    if (!acp) return "";
    tell(`Checking… The first start downloads ${name} with ${pkg.kind}, which can take a while.`);
    const r = await acp.checkStart(machineOf(machine), acpId(a.id), pkg);
    if (!r.ok) return shortLine(r.message, 400);
    return `${name}${r.version ? ` ${shortLine(r.version, 40)}` : ""} starts with ${pkg.kind} ${where}. New Chat can start it now.`;
  }

  // Sign Out…, asked first: the agent's own login on that machine
  private async signOut(a: RegistryAgent, name: string, machine: string, where: string): Promise<string> {
    const acp = this.p.agents();
    if (!acp) return "The agents aren't available in this window.";
    const sure = await this.p.host.message("warning", `Sign out of ${name} ${where}?`, {
      modal: true, detail: `${name} deletes its own login ${where}, which it uses in a terminal too. Its chats need you to sign in again.`,
    }, "Sign Out");
    if (sure !== "Sign Out") return "";
    const r = await acp.signOut(machineOf(machine), acpId(a.id));
    return r.ok ? `Signed out of ${name} ${where}.` : shortLine(r.message, 400);
  }

  // How the agent starts there now: your own command (this computer's), its own command found, else its npx or uvx
  // launch once allowed and that runner is found
  private launchOn(a: RegistryAgent, machine: string): Launch | null {
    const custom = machine ? undefined : settingsOf(this.p.host).agentCommands()[a.id];
    const f = this.foundOf(a, machine);
    if (custom || f) return launchOf(a, f, custom);
    const pkg = packageLaunches(a)[0];
    const ok = pkg && this.consent().allowed(a.id, a.version, pkg.kind, Object.keys(pkg.env)) && (this.p.runners ?? runnersKept)(machineOf(machine))?.has(pkg.kind);
    return ok ? pkg : null;
  }

  // What the last search on the machine found (this section's, else one New Chat ran: find.ts foundKept)
  private foundOn(machine: string): Found[] {
    return this.found.get(machine) ?? foundKept(machineOf(machine), registryAgents()) ?? [];
  }

  private foundOf(a: RegistryAgent, machine: string): Found | undefined {
    return this.foundOn(machine).find((f) => f.agentId === a.id);
  }

  // talpyDen.agentCommands with the agent's command set ([]: taken out), checked first, the setting's other entries as
  // they are (one that isn't a command, written by hand, too: never dropped)
  private async command(id: string, argv: string[]): Promise<string> {
    const raw = this.p.host.settings.inspect("agentCommands")?.global;
    const next: Record<string, unknown> = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {};
    if (argv.length) {
      const problem = problemWith(specOf("agentCommands")!, { [id]: argv });
      if (problem) throw new Error(`Couldn't save: ${problem}.`);
      next[id] = argv;
    } else delete next[id];
    await this.p.host.settings.update("agentCommands", Object.keys(next).length ? next : undefined);
    return "";
  }

  // OpenCode for your model servers there, as last found: your own (the agent OpenCode's command), and its version as
  // a chat's start there last checked it (none before: it's never run for the page); Talpy Den's copy, and whether
  // it's older than the one an install puts there now
  private openCodeOn(machine: string): OpenCodeThere {
    const found = this.foundOn(machine);
    const pathOf = (id: string) => showControls(found.find((f) => f.agentId === id)?.path ?? "");
    const own = found.find((f) => f.agentId === "opencode");
    const checked = own && ownKept(machineOf(machine), own.path);
    const said = this.installed.get(machine);
    return { own: pathOf("opencode"), copy: pathOf(COPY_ID), installing: this.installing.has(machine), ...(said ? { said } : {}),
             ...(checked ? { checked: { ...checked } } : {}), ...(this.olderCopy(machine) ? { update: true as const } : {}) };
  }

  // The version of Talpy Den's copy there when it's older than the one an install puts there now, else ""
  private olderCopy(machine: string): string {
    const version = copyVersion(this.foundOn(machine).find((f) => f.agentId === COPY_ID)?.path ?? "");
    return versionOrder(version, OPENCODE_VERSION) < 0 ? version : "";
  }

  // Install Talpy Den's Copy on the machine shown (or Update, over an older one): asked first (where it comes from, where it goes), then installed (one at a
  // time there: an ask while it runs, or while it's asked about, is told the one running), then the machine searched
  // again, its copy found
  private async install(host: string | null, tell: (told: AgentsTold) => void): Promise<void> {
    const machine = host ?? "";
    if (this.installing.has(machine)) return tell(this.agentsTold(host));
    this.installing.add(machine);
    let asked = false;
    try {
      const where = machine ? hostWhere(machine) : "on this computer";
      const older = this.olderCopy(machine);
      const act = older ? "Update" : "Install";
      const sure = await this.p.host.message("info", `${act} Talpy Den's copy of OpenCode ${where}?`, {
        modal: true,
        detail: `Talpy Den downloads OpenCode ${OPENCODE_VERSION} ${machine ? "to this computer " : ""}from its release on GitHub, checks it against the checksum Talpy Den has for it, and ` +
          `puts it in ~/.local/share/talpy-den/agents/opencode${machine ? ` ${where}` : ""}${older ? `, in place of ${older}` : ""}. Only your model servers' chats use it, where your own OpenCode isn't installed, ` +
          `or isn't version ${OPENCODE_FLOOR} or later (before ${OPENCODE_BEFORE.replace(/\.0$/, "")}). The agent OpenCode in New Chat needs an install of its own.`,
      }, act);
      if (sure !== act) return;
      asked = true;
      this.installed.delete(machine);
      tell(this.agentsTold(host));
      const m = machineOf(machine);
      const r = await (this.p.install ? this.p.install(m) : installOpenCode(m, {
        env: this.p.env(), backendJson: (argv, ms) => this.p.backendJson(argv, ms), stateDir: this.p.stateDir(), download: downloadWith(),
        log: (line) => this.p.log?.(line),
      })).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
      if (!r.ok) this.installed.set(machine, shortLine(r.message, 400));
    } finally {
      this.installing.delete(machine);
      if (!asked) tell(this.agentsTold(host));
    }
    // (searched again once a search running is done, its copy found: told as it's checked, and once it's done)
    const running = this.searching.get(machine);
    if (running) {
      tell(this.agentsTold(host));
      await running;
    }
    forgetFound(machineOf(machine));
    this.found.delete(machine);
    const search = this.search(machine);
    tell(this.agentsTold(host));
    await search;
    tell(this.agentsTold(host));
  }

  private consent(): Consent {
    return new Consent(join(this.p.stateDir(), CONSENT_FILE));
  }

  // A setting written as the app's Settings writes one: checked first (schema.ts problemWith), set back to its default
  // unset
  private async write(key: string, value: unknown): Promise<void> {
    const spec = specOf(key)!;
    const problem = problemWith(spec, value);
    if (problem) throw new Error(`Couldn't save: ${problem}.`);
    await this.p.host.settings.update(key, JSON.stringify(value) === JSON.stringify(spec.default) ? undefined : value);
  }

  // ---------------------------------------------------------------- the model servers

  // The model servers as the section tells them, with what an edit came to (said; a Note: done all the same)
  private serversTold(came: string | Note = ""): ServersTold {
    const said = typeof came === "string" ? came : came.note;
    const settings = settingsOf(this.p.host);
    const kept = this.options().all();
    const servers = this.servers.map((s) => (s.agent
      ? { ...s, options: this.options().of("", agentOf(s.agent) as AcpAgentId, kept), starts: settings.startsWith(s.agent), starred: settings.starredModels(s.agent),
          recent: modelsUsed(this.p.host, s.agent) } : s));
    return {
      type: "agentServers", servers, local: this.local, addresses: settingsOf(this.p.host).localModels(), keyring: this.keyringThere,
      checking: !!this.reading, busy: this.editing, ...(this.asking ? { asking: true } : {}), kept: this.kept, orphans: this.orphans, ...(said ? { said } : {}),
      ...(typeof came === "string" ? {} : { ok: true as const }),
    };
  }

  private async serversPage(ask: ServersAsk, tell: (told: AgentsTold | ServersTold) => void): Promise<void> {
    const answer = (said?: string | Note) => this.serversTold(said);
    // (goose's list here has the local Ollama's models: told again once they're others)
    const was = this.ollama()?.join("\n");
    const goose = () => {
      if (this.found.has("") && this.ollama()?.join("\n") !== was && settingsOf(this.p.host).agents()[GOOSE]) tell(this.agentsTold(null));
    };
    if (ask.act === "load" || ask.act === "refresh") {
      const reading = this.read();
      tell(answer());
      await reading;
      goose();
      return tell(answer());
    }
    if (this.editing) return tell(answer()); // (one edit at a time: told the one running)
    this.editing = true;
    this.editTold = tell;
    let said: string | Note = "";
    try {
      tell(answer());
      said = await this.edit(ask as Exclude<ServersAsk, { act: "load" | "refresh" }>);
    } catch (e) {
      said = e instanceof Error ? e.message : String(e);
    } finally {
      this.editing = false;
      this.asking = false;
      this.editTold = undefined;
    }
    // (each machine's page names your servers, and the agent New Chat starts with: one added, renamed or taken off)
    for (const o of this.on()) if (o.host === null || this.found.has(o.host)) tell(this.agentsTold(o.host));
    const reading = this.read(true);
    tell(answer(said));
    await reading;
    goose();
    tell(answer(said));
  }

  // Your servers as the setting lists them now, each as it was last asked
  private listServers(): ModelServer[] {
    const mine = settingsOf(this.p.host).modelServers();
    const raw = this.p.host.settings.inspect("modelServers")?.global;
    this.kept = Array.isArray(raw) ? Math.max(0, raw.length - mine.length) : 0;
    const was = new Map(this.servers.map((x) => [x.id, x]));
    this.servers = mine.map((s) => this.shown(s, was.get(s.id)?.key ?? "", was.get(s.id)?.models ?? null, was.get(s.id)?.problem ?? "", was.get(s.id)?.left));
    return mine;
  }

  // Your servers (their keys looked up, their models asked for) and the local ones found, all at once. One read running
  // is shared; changed: your servers were edited: they're listed at once, and read once more after it (never two at
  // once: a locked keyring would ask twice)
  private read(changed = false): Promise<void> {
    if (this.reading) {
      if (changed) {
        this.again = true;
        this.listServers();
      }
      return this.reading;
    }
    const reading = (async () => {
      const settings = settingsOf(this.p.host);
      const mine = this.listServers();
      const keyring = this.p.keyring();
      const fetchJson = this.p.fetchJson();
      this.keyringThere = await keyring.available().catch(() => false);
      const locals = findLocalServers(settings.localModels(), fetchJson).catch(() => []);
      // (the keys one after the other: a locked keyring asks to be unlocked once, not once for each)
      const keys: { key: string | null; said: string }[] = [];
      for (const s of mine) {
        if (!this.keyringThere) {
          keys.push({ key: null, said: "The desktop keyring can't be reached." });
          continue;
        }
        try {
          const key = await keyring.lookup(s.id);
          keys.push({ key, said: key ? "stored" : NO_KEY_FOUND });
        } catch (e) {
          keys.push({ key: null, said: e instanceof Error ? e.message : String(e) });
        }
      }
      const servers = await Promise.all(mine.map(async (s, i) => {
        const list = await listModels(s, keys[i].key, fetchJson);
        return this.shown(s, keys[i].said, list.ok ? list.models : null, list.ok ? "" : list.message, list.ok ? list.left : undefined);
      }));
      // (the keyring's list after the lookups: a locked keyring is unlocked by then, or can't be told)
      this.orphans = this.keyringThere ? (await this.orphanIds(keyring).catch(() => [])).length : 0;
      const local = await locals;
      // (listed anew meanwhile: what was asked of those listed still)
      const got = new Map(servers.map((s) => [s.id, s]));
      this.servers = this.servers.map((s) => ({ ...s, ...got.get(s.id), name: s.name }));
      const listed = settingsOf(this.p.host).modelServers(); // (one removed meanwhile: nothing of it kept)
      for (const s of servers) if (s.agent && s.models?.length && listed.some((x) => x.id === s.id)) this.options().noteModels(agentOf(s.agent) as AcpAgentId, s.models);
      this.local = local.map((s) => this.shown(s, "none", s.models, "", s.left));
    })().then(() => {
      this.reading = undefined;
      if (!this.again) return undefined;
      this.again = false;
      return this.read();
    }, (e: unknown) => {
      this.reading = undefined;
      this.again = false;
      throw e;
    });
    this.reading = reading;
    return reading;
  }

  private shown(s: ModelServer, key: string, models: string[] | null, problem: string, left?: number): ServerRow {
    return {
      id: s.local ? "" : s.id, ...(s.local ? {} : { agent: agentKeyOf(serverAgentId(s.id)) }), name: shortLine(s.name, NAME_MAX) || s.url, url: showControls(s.url), ...(s.local ? { local: s.local } : {}),
      key, models: models?.map((m) => shortLine(m, 256)) ?? null, problem: shortLine(problem, 300), ...(models && left ? { left } : {}),
    };
  }

  // An edit's question (a modal message): while it waits for your answer, the page is told so (asking), and says
  // nothing runs meanwhile; then that it runs again
  private async question(level: "warning", text: string, detail: string, action: string): Promise<string | undefined> {
    this.asking = true;
    this.editTold?.(this.serversTold());
    try {
      return await this.p.host.message(level, text, { modal: true, detail }, action);
    } finally {
      this.asking = false;
      this.editTold?.(this.serversTold());
    }
  }

  // An edit of your servers (or of where the local ones answer): why it wasn't done, in a sentence; "" done; a Note:
  // done, with something to say of it
  private async edit(ask: Exclude<ServersAsk, { act: "load" | "refresh" }>): Promise<string | Note> {
    const keyring = this.p.keyring();
    if (ask.act === "local") return this.localAddresses(ask.local);
    if (ask.act === "sweep") return this.sweep(keyring);
    const mine = settingsOf(this.p.host).modelServers();
    if (ask.act === "remove") {
      const s = mine.find((x) => x.id === ask.id);
      if (!s) return "That server isn't listed anymore.";
      const name = shortLine(s.name, NAME_MAX) || s.url;
      const other = await this.listedElsewhere(s.id);
      const reached = await keyring.available().catch(() => true);
      const sure = await this.question("warning", `Remove ${name}?`,
        !reached ? "It's taken off the list. Any key it has stays: the desktop keyring can't be reached."
          : other ? `It's taken off the list. Any key it has stays in the desktop keyring: ${other} lists this server too, with the same key.`
          : "It's taken off the list, and any key it has is deleted from the desktop keyring. This can't be undone.", "Remove");
      if (sure !== "Remove") return "";
      let removed = !!other;
      try {
        if (!other && reached) removed = await keyring.clear(s.id);
      } catch (e) {
        return `${e instanceof Error ? e.message : String(e)} ${name} is kept.`;
      }
      await this.writeServers((items) => items.filter((item) => itemId(item) !== s.id));
      await moveChoices(this.p.host, agentKeyOf(serverAgentId(s.id)));
      // (its agent's processes hold its key: they end once nothing at work uses them)
      this.retire(s.id);
      await removeConfig(this.p.stateDir(), s.id).catch(() => undefined);
      if (!other) this.options().forget([s.id, ...earlierIds(this.p.stateDir(), s.id)].map(serverAgentId));
      return removed ? "" : { note: `${name} is removed. ${reached ? NO_KEY_FOUND : `Any key it has is still in the keyring. ${KEYRING_GONE}`}` };
    }
    if (ask.act === "edit" && ask.key === "") return this.removeKey(keyring, mine, ask.id);
    const name = ask.name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
    const checked = checkUrl(ask.url);
    if (!checked.ok) return checked.message;
    const id = serverId(checked.url);
    const label = name || new URL(checked.url).host;
    // (every list names a server by its name alone)
    const alike = mine.find((x) => x.id !== (ask.act === "edit" ? ask.id : "") && plainName(x.name) === plainName(label));
    const taken = alike ? `There's a server called ${shortLine(alike.name, NAME_MAX)} already.` : "";
    if (ask.act === "add") {
      if (mine.some((x) => x.id === id)) return "That server is listed already.";
      if (taken) return taken;
      if (ask.key) await keyring.store(id, label, ask.key);
      try {
        await this.writeServers((items) => [...items, { name: label, url: checked.url }]);
      } catch (e) {
        if (ask.key) await keyring.clear(id).catch(() => false);
        throw e;
      }
      await noteAdded(this.p.host, agentKeyOf(serverAgentId(id)));
      return "";
    }
    const was = mine.find((x) => x.id === ask.id);
    if (!was) return "That server isn't listed anymore.";
    const moved = id !== was.id;
    if (moved && mine.some((x) => x.id === id)) return "That address is listed already.";
    if (taken && plainName(label) !== plainName(was.name)) return taken; // (two alike in the settings file: each can still be edited)
    // (the key it has, read before anything changes: it moves with a new address; shownKey: as the page last read it)
    const shownKey = this.servers.find((x) => x.id === was.id)?.key;
    const reached = await keyring.available().catch(() => true); // (not there at all: a server without a key moves all the same)
    const had = moved && ask.key === null && reached ? await keyring.lookup(was.id) : null;
    // The setting first, then the key: a write that fails leaves the key where the server listed finds it; a key that
    // isn't kept at the new address puts the server back where its key is
    await this.writeServers((items) => items.map((item) => (itemId(item) === was.id ? { name: label, url: checked.url } : item)));
    const key = ask.key || had;
    try {
      if (key) await keyring.store(id, label, key);
    } catch (e) {
      if (moved) await this.writeServers((items) => items.map((item) => (itemId(item) === id ? { name: was.name, url: was.url } : item))).catch(() => undefined);
      throw e;
    }
    let left = "";
    if (moved) {
      await moveChoices(this.p.host, agentKeyOf(serverAgentId(was.id)), agentKeyOf(serverAgentId(id)));
      // (its chats go by its old address: they go on at the new one, movedServers.ts)
      try {
        noteMoved(this.p.stateDir(), was.id, id);
      } catch (e) {
        this.p.log?.(`agents: a model server's new address wasn't noted for its chats (${(e as NodeJS.ErrnoException)?.code ?? "it can't be written"})`);
        left = "Its earlier chats can't go on at the new address: Talpy Den couldn't write to its state folder.";
      }
    }
    nameServerAgents([id, ...earlierIds(this.p.stateDir(), id)].map((x) => ({ id: x, name: label })));
    // (a key stored or cleared, or the address changed: its agent's processes, which hold the key and address they
    // started with, end once nothing at work uses them, and a new chat starts one with them as they are now)
    if (ask.key !== null || moved) this.retire(was.id);
    if (moved) this.retire(id);
    if (moved && key) {
      const other = await this.listedElsewhere(was.id);
      if (other) return { note: `${left && `${left} `}Its key is kept for the old address too: ${other} still lists the server there.` };
      // (its old key: taken out once it's kept at the new address)
      try {
        await keyring.clear(was.id);
      } catch (e) {
        return { note: `Its old key is still in the keyring. ${e instanceof Error ? e.message : String(e)}` };
      }
    }
    if (left) return { note: left };
    // (none found, though it had one as last read, or that isn't known: it may be locked, and stay behind)
    return moved && ask.key === null && !had && reached && shownKey !== NO_KEY_FOUND
      ? { note: `Its key wasn't moved: ${NO_KEY_FOUND[0].toLowerCase()}${NO_KEY_FOUND.slice(1)}` } : "";
  }

  // A server's agent's processes retired, those of its chats from before an address change too: each holds its key
  private retire(id: string): void {
    const agents = this.p.agentsIfMade();
    if (agents) for (const x of [id, ...earlierIds(this.p.stateDir(), id)]) agents.retireServer(x);
  }

  // Remove Key: the server's key alone deleted from the keyring, after your yes (it can't be brought back), its name and
  // address kept as saved (an edit of the form not saved isn't taken); its agent's processes, which hold the key, end
  // once nothing at work uses them
  private async removeKey(keyring: Keyring, mine: ModelServer[], id: string): Promise<string> {
    const was = mine.find((x) => x.id === id);
    if (!was) return "That server isn't listed anymore.";
    const other = await this.listedElsewhere(id);
    if (other) return `The key is kept: ${other} lists this server too, with the same key. Remove the server there first.`;
    const sure = await this.question("warning", `Remove the key for ${shortLine(was.name, NAME_MAX) || was.url}?`, "It's deleted from the keyring.", "Remove Key");
    if (sure !== "Remove Key") return "";
    this.retire(was.id);
    try {
      return (await keyring.clear(was.id)) ? "" : NO_KEY_FOUND;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  // Who else lists a server, by its address, so uses the same key: from the app, VS Code; from VS Code, the app, or
  // another edition (this one's own settings are among those read). "": nobody whose settings can be read
  private async listedElsewhere(id: string): Promise<string> {
    const vscode = (await vscodeServers(this.p.env())).filter((ids) => ids?.includes(id)).length;
    if (this.p.host.environment.client !== "vscode") return vscode ? "VS Code" : "";
    if ((await serversIn(settingsPath(this.p.env()), "modelServers"))?.includes(id)) return "the Talpy Den app";
    return vscode > 1 ? "another VS Code edition" : "";
  }

  // Keys the keyring holds for servers listed neither in Talpy Den's settings nor in VS Code's; none when whose they are
  // can't be told: an entry of the setting that isn't a server (written by hand: it may be one whose key is there),
  // VS Code's settings that can't be read, the keyring's list
  private async orphanIds(keyring: Keyring): Promise<string[]> {
    const mine = settingsOf(this.p.host).modelServers();
    const raw = this.p.host.settings.inspect("modelServers")?.global;
    if (raw !== undefined && (!Array.isArray(raw) || raw.length !== mine.length)) return [];
    const others = await vscodeServers(this.p.env());
    if (this.p.host.environment.client === "vscode") others.push(await serversIn(settingsPath(this.p.env()), "modelServers"));
    const held = others.includes(null) ? null : await keyring.list();
    if (!held) return [];
    const listed = new Set([...mine.map((s) => s.id), ...others.flatMap((ids) => ids ?? [])]);
    return held.filter((id) => SERVER_ID.test(id) && !listed.has(id));
  }

  // The keys of servers no longer listed deleted, after your yes; counted again then (a server listed since keeps its key)
  private async sweep(keyring: Keyring): Promise<string> {
    if (!(await keyring.available().catch(() => false))) return "";
    const ids = await this.orphanIds(keyring);
    if (!ids.length) return "";
    const one = ids.length === 1;
    const sure = await this.question("warning", `Delete ${one ? "1 key" : `${ids.length} keys`} from the desktop keyring?`,
      `${one ? "It belongs to a model server that's" : "They belong to model servers that are"} no longer listed. ` +
        "Talpy Den looked in its own settings and in those of VS Code, VS Code Insiders, VSCodium and Code - OSS. It can't see another editor's: " +
        `if you use Talpy Den in one, a server there may still need ${one ? "it" : "one of them"}. This can't be undone.`, "Delete");
    if (sure !== "Delete") return "";
    const now = new Set(await this.orphanIds(keyring));
    for (const id of ids.filter((x) => now.has(x))) {
      try {
        await keyring.clear(id);
      } catch (e) {
        return `${e instanceof Error ? e.message : String(e)} Keys of servers no longer listed are still in the keyring.`;
      }
      this.retire(id);
    }
    return "";
  }

  // talpyDen.modelServers changed (change): its entries as the settings file has them, those that aren't servers kept
  // as they are (written by hand: the settings file gives the servers alone, so they're never shown, never dropped);
  // the servers checked (schema.ts problemWith) before it's written
  private async writeServers(change: (items: unknown[]) => unknown[]): Promise<void> {
    const raw = this.p.host.settings.inspect("modelServers")?.global;
    const next = change(Array.isArray(raw) ? raw : []);
    const problem = problemWith(specOf("modelServers")!, next.filter((item) => itemId(item) !== ""));
    if (problem) throw new Error(`Couldn't save: ${problem}.`);
    await this.p.host.settings.update("modelServers", next.length ? next : undefined);
  }

  // talpyDen.localModels: each an address on this computer
  private async localAddresses(local: LocalAddresses): Promise<string> {
    const next = {} as LocalAddresses;
    for (const k of LOCAL_KINDS) {
      const url = local[k].trim();
      const checked = checkUrl(url);
      if (!checked.ok || !isLoopback(new URL(checked.url).hostname)) return `${LOCAL_NAMES[k]}: enter an address on this computer, such as http://127.0.0.1:11434.`;
      next[k] = url;
    }
    await this.write("localModels", next);
    return "";
  }
}

// The servers' ids VS Code's user settings list, edition by edition (each one's settings.json, its Flatpak's too:
// vscodeCopilot.ts vsCodeDataFolders), as serversIn reads each
function vscodeServers(env: Readonly<NodeJS.ProcessEnv>): Promise<(string[] | null)[]> {
  return Promise.all(vsCodeDataFolders(env).map((d) => serversIn(join(d, "User", "settings.json"), "talpyDen.modelServers")));
}

// The servers' ids a settings file lists under key (none: there's no such file), or null when it can't be read
async function serversIn(file: string, key: string): Promise<string[] | null> {
  const text = await readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? "" : null));
  if (!text) return text === null ? null : [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonc(text.replace(/^\uFEFF/, "")));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const list = (parsed as Record<string, unknown>)[key];
  return serversOf(Array.isArray(list) ? list : []).map((s) => s.id);
}

// A setting's entry's server id (its address as checkUrl keeps it), or "" for one that isn't a server
function itemId(item: unknown): string {
  return serversOf([item])[0]?.id ?? "";
}

// The agent a settings' key names (agents.ts agentKeyOf)
const agentOf = (key: string): AgentId => (key === CLAUDE_CODE.id ? CLAUDE_CODE.id : acpId(key));
