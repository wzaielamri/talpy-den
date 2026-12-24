// New Chat…'s other coding agents: which of them can start a chat on which machine ("" this computer, else an SSH host
// or a container), looked for as New Chat… opens (never before) and told as each machine answers. What the last search
// found shows at once (find.ts foundKept: even an older answer, searched again meanwhile). Which agents: those you
// added (talpyDen.agents; none: nothing searched). An agent can start where its own command is found, where your yes covers
// its npx or uvx launch and that runner is found, and on this computer with your own command (talpyDen.agentCommands).
// Till the offers are first read, they're in the agents' order, each on the machines in theirs (whichever answered
// first); from then on an offer keeps its place in the list (a page's answer names it by its place): those found later
// come after.
// Your model servers (talpyDen.modelServers) are offered too, each as an agent of its own ("<name> (OpenCode)",
// opencode.ts) on each machine where OpenCode is found: your own, else Talpy Den's copy (find.ts openCodeIn; OpenCode's
// command is looked for with the others). And goose with a model of a local Ollama, "goose · <model> (Ollama)", on this
// computer where Goose is found: Ollama is asked for its models once this computer's answer found Goose (ollama:
// never before, nor when Goose isn't offered). An offer's id names its choice: its agent's, or one of its own.
// One that waits (New Chat in Talpy Chat's empty view, there without being asked for) looks at this computer alone, its
// files: hosts, containers and Ollama once it's used (lookThere).
// An agent that isn't installed on a machine that answered isn't offered there (the one asked for is, with why: pinned):
// the Agents page (agentsPage.ts) is where it's set up.

import { registryIdOf, type AcpAgentId } from "../../agents";
import { Emitter } from "../../events";
import { hostLabel, hostWhere } from "../../shared/model";
import type { ClientKind } from "../../protocol/hello";
import { agentInfo } from "../info";
import { adapterMissing, adapterText, findAgents, foundKept, launchOf, openCodeIn, openCodeShown, runnersKept, type Found } from "./find";
import { machineOf, type Machine, type MachineDeps } from "./machine";
import { forClient, gooseOllamaEnv, LOCAL_ADDRESS, serverAgentId, serverAgentName, serverLaunch } from "./opencode";
import { addedAgents, launch, ownCommand, packageLaunches, registryAgent, type Launch, type RegistryAgent } from "./registry";
import { addressIsLocal, type ModelServer } from "./servers";

// An agent on a machine as New Chat… offers it: ready to start there, or why not; signIn: it said it wants a sign-in
// there (why: "Sign in first", Sign In… offered); looking: that machine hasn't answered yet; found: its own command there;
// launch: how it starts there (where it can); command: that launch to show ("" none): the path of the command found,
// else the line it runs; dimmed: listed there though it can't start there (a model server at an address on this
// computer, on a host or in a container where OpenCode is found), why says why
export interface AgentOffer {
  id: string; // its choice: its agent's (agent), or its own (a model server's, Goose with a model)
  agent: AcpAgentId; name: string; icon: string | null; machine: string; ready: boolean; signIn: boolean; why: string; looking: boolean; found?: Found;
  launch?: Launch; command: string;
  dimmed?: true;
}

// Goose's models of a local Ollama (goose · <model> (Ollama), its name as the registry writes it), in Ollama's order:
// as many as an agent's own model list has at most, so the one a chat was to start with is among them however many were
// pulled since (the menus draw the first ones, and say there are more)
const OLLAMA_MODELS_MAX = 1000;

export interface SearchDeps extends MachineDeps {
  // whether the agent said it isn't signed in there (the agents' host, if it's made: never made for this)
  signedOut(m: Machine, agent: AcpAgentId): boolean;
  // how a machine is searched: findAgents (a test's own, to take its time)
  find?: typeof findAgents;
  // your own command for the agent (talpyDen.agentCommands, by its registry id): this computer's alone
  custom?(agentId: string): string[] | undefined;
  // whether your yes covers the agent's npx or uvx launch (consent.ts), asked once per search
  allowed?(a: RegistryAgent, launch: Launch): boolean;
  // the package runners found on m (find.ts runnersKept, unless a test's own)
  runners?(m: Machine): ReadonlySet<string> | undefined;
  // the agents a connection left on a host or in a container (left.ts): its search asks them to end, and forgets
  // those it says are gone
  left?: Pick<import("./left").LeftThere, "of" | "ended">;
  // your model servers (each an agent through OpenCode), and Talpy Den's state folder (where their configs are here)
  servers?: readonly ModelServer[];
  stateDir?: string;
  // a local Ollama's address and its models (asked once this computer's answer found Goose), or null: none answers
  ollama?(): Promise<{ url: string; models: string[] } | null>;
  // the window's client, which why an agent can't start is worded for (opencode.ts forClient)
  client?: ClientKind;
}

// An agent the search offers: its choice (id), the registry's agent it's looked for as (a: a server's, OpenCode), its
// name and icon; your own command for it, its launches your yes covers; a model server's (server), or Goose with a
// model of a local Ollama (ollama: its environment)
interface Known {
  id: string;
  agent: AcpAgentId;
  a: RegistryAgent;
  name: string;
  icon: string | null;
  custom: Launch | null;
  yes: Launch[];
  server?: ModelServer;
  ollama?: Record<string, string>;
}

/** The agents New Chat… offers: those you added (talpyDen.agents), the featured ones first; also: one asked for by
 * name, offered too */
export function offeredAgents(choices: Readonly<Record<string, boolean>>, also?: AcpAgentId): AcpAgentId[] {
  const agents = addedAgents(choices);
  if (also && registryAgent(registryIdOf(also)) && !agents.includes(also)) agents.push(also);
  return agents;
}

// One search of New Chat…'s: each machine's last answer at once, then each one's own as it comes (onDidChange); stop():
// told nothing more (the searches run on, their answers kept for the next one)
export class AgentSearch {
  private readonly known: Known[];
  private readonly answers = new Map<string, Found[] | null>(); // (machine -> found there; null: it didn't answer)
  private readonly asking = new Set<string>(); // (machines searched now)
  readonly machines: string[] = []; // (those it looks at, in the order asked)
  private readonly all: RegistryAgent[]; // (the agents looked for)
  private readonly order: { k: number; machine: string }[] = []; // (the offers listed: an agent of known, a machine)
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;
  private stopped = false;
  private read = false; // (the offers were read: each keeps its place from now on)
  private ollamaAsked?: Promise<void>;
  private ollamaAsking = false;
  private ollamaThere = false; // (a local Ollama answered)

  // (pinned: the one offer listed whatever its state, why not where it can't start: the agent New Chat was asked for,
  // on its machine; every other offer is listed only where the agent can start; waits: this computer's files alone, till
  // lookThere)
  constructor(agents: readonly AcpAgentId[], private readonly pinned: { agent: AcpAgentId; machine: string } | undefined,
              machines: readonly string[], private readonly deps: SearchDeps, private waits = false) {
    // (a model server's agent: through OpenCode, looked for as OpenCode is)
    const opencode = registryAgent("opencode");
    const serverOf = (server: ModelServer): Known[] => {
      const agent = serverAgentId(server.id);
      return opencode ? [{ id: agent, agent, a: opencode, name: serverAgentName(server), icon: opencode.icon ?? null, custom: null, yes: [], server }] : [];
    };
    this.known = agents.flatMap((agent) => {
      const server = deps.servers?.find((x) => serverAgentId(x.id) === agent);
      if (server) return serverOf(server);
      const a = registryAgent(registryIdOf(agent));
      if (!a) return [];
      const { name, icon } = agentInfo(agent);
      const custom = deps.custom?.(a.id);
      return [{ id: agent, agent, a, name, icon, custom: custom?.length ? launchOf(a, undefined, custom) : null,
                yes: packageLaunches(a).filter((l) => !!deps.allowed?.(a, l)) }];
    });
    for (const server of deps.servers ?? []) if (!this.knows(serverAgentId(server.id))) this.known.push(...serverOf(server));
    this.all = [...new Set(this.known.map((k) => k.a))];
    for (const m of machines) this.add(m);
    this.list();
    for (const m of machines) if (!m || !waits) this.look(m);
  }

  // A machine listed, with what the last search found there
  private add(m: string): void {
    this.machines.push(m);
    const kept = this.all.length ? foundKept(machineOf(m), this.all) : undefined;
    if (kept) this.answers.set(m, kept);
  }

  // One that waits: the machines it hasn't looked at yet, now, and those that answer from now on
  lookThere(): void {
    if (!this.waits || this.stopped) return;
    this.waits = false;
    for (const m of this.machines) if (m) this.look(m);
    if (this.answers.get("")?.some((f) => f.agentId === "goose")) this.askOllama();
    this.tell();
  }

  private look(m: string): void {
    if (!this.all.length) return;
    this.asking.add(m);
    (this.deps.find ?? findAgents)(machineOf(m), this.all, this.deps).then((found) => this.answered(m, found), () => this.answered(m, null));
  }

  // A machine that answers the dashboard (again): looked at as the others are, or once more where it didn't answer
  answersNow(machine: string): void {
    if (this.stopped || this.asking.has(machine) || (this.machines.includes(machine) && this.answers.get(machine) !== null)) return;
    if (!this.machines.includes(machine)) this.add(machine);
    if (this.waits) this.list();
    else this.look(machine);
    this.tell();
  }

  // Some machine's answer still to come (or a local Ollama's)
  get busy(): boolean {
    return this.asking.size > 0 || this.ollamaAsking;
  }

  // Why a machine may have more to list, or nothing: it's still checked, or it didn't answer ("": it answered, or nothing
  // is looked for)
  noteOn(machine: string): string {
    return this.asking.has(machine) ? `Checking ${machine ? hostLabel(machine) : "this computer"}…`
      : this.answers.get(machine) === null ? `${machine ? hostLabel(machine) : "This computer"} didn't answer.` : "";
  }

  // The agents installed on that machine that can't start there for want of their adapters, in a sentence ("": none)
  adaptersOn(machine: string): string {
    const names = this.known.filter((k) => this.needsAdapter(k, machine)).map((k) => k.name);
    return names.length ? adapterText(names, machine ? hostWhere(machine) : "on this computer") : "";
  }

  private needsAdapter(k: Known, machine: string): boolean {
    return !k.server && !k.ollama && adapterMissing(this.answers.get(machine) ?? [], k.a.id) && !this.launchOn(k, machine).launch;
  }

  private tell(): void {
    if (!this.stopped) this.changed.fire(undefined);
  }

  // The offers, in the order they were listed
  offers(): AgentOffer[] {
    this.read = true;
    return this.order.map(({ k, machine }) => this.offerOf(this.known[k], machine));
  }

  // (an offer's choice, by its id: an agent's, or one of its own)
  private knows(id: string): boolean {
    return this.known.some((k) => k.id === id);
  }

  private nameOf(id: string): string {
    return this.known.find((k) => k.id === id)?.name ?? agentInfo(id as AcpAgentId).name;
  }

  // Why the agent can't start on that machine, in a sentence ("" where it can): not installed there, there without
  // its adapter, it didn't answer, it hadn't answered yet, or a sign-in first
  whyNotOn(id: string, machine: string): string {
    const k = this.known.find((x) => x.id === id);
    const name = this.nameOf(id);
    if (!k) return `Talpy Den doesn't know ${name}.`;
    const o = this.offerOf(k, machine);
    const where = machine ? hostWhere(machine) : "on this computer";
    const label = machine ? hostLabel(machine) : "this computer";
    const answer = this.answers.get(machine);
    return o.ready ? ""
      : o.dimmed ? `${name} can't start ${where}: its address is on this computer.`
      : o.signIn ? `Sign in to ${name} ${where} first.`
      : answer === undefined ? `${name} can't start ${where} yet: ${label} hasn't answered.`
      : answer === null ? `${name} can't start ${where}: ${label} didn't answer.`
      : k.server ? forClient(`OpenCode isn't installed ${where}. Install it in the app's Settings → Agents.`, this.deps.client)
      : this.needsAdapter(k, machine) ? adapterText([name], where)
      : `${name} isn't installed ${where}.`;
  }

  // Till that machine's own answer is in, ms at most (never longer: the rest are told as they come)
  heard(machine: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (!this.asking.has(machine) || this.stopped) return resolve();
      const done = () => {
        clearTimeout(timer);
        heard.dispose();
        resolve();
      };
      const timer = setTimeout(done, ms);
      const heard = this.onDidChange(() => !this.asking.has(machine) && done());
    });
  }

  stop(): void {
    this.stopped = true;
    this.changed.dispose();
  }

  private answered(m: string, found: Found[] | null): void {
    this.asking.delete(m);
    this.answers.set(m, found);
    if (!m && !this.waits && found?.some((f) => f.agentId === "goose")) this.askOllama();
    if (this.stopped) return;
    this.list();
    this.tell();
  }

  // Goose found on this computer, and offered: a local Ollama's models, each offered with it (once a search)
  private askOllama(): void {
    const goose = this.known.find((k) => k.id === "acp:goose");
    if (!goose || this.ollamaAsked || !this.deps.ollama) return;
    this.ollamaAsking = true;
    this.ollamaAsked = this.deps.ollama().catch(() => null).then((local) => {
      this.ollamaAsking = false;
      this.ollamaThere = !!local;
      for (const model of (local?.models ?? []).slice(0, OLLAMA_MODELS_MAX)) {
        this.known.push({ ...goose, id: `${goose.agent}#ollama:${model}`, name: `${goose.name} · ${model} (Ollama)`, custom: null, yes: [],
                          ollama: gooseOllamaEnv(model, local!.url) });
      }
      this.list();
      this.tell();
    });
  }

  // Goose's offer with a model of this computer's Ollama, once it answered (also after stop); else why there's none
  async ollamaOffer(o: AgentOffer, model: string): Promise<AgentOffer | string> {
    if (o.machine) return `its model ${model} runs in Ollama on this computer. Pick another model for ${o.name} ${hostWhere(o.machine)}.`;
    this.askOllama();
    await this.ollamaAsked;
    const id = `${o.agent}#ollama:${model}`;
    const offer = this.offers().find((x) => x.id === id && !x.machine);
    return offer?.launch ? offer
      : this.knows(id) ? `its Ollama models need ${o.name}'s own command, which isn't found on this computer.`
      : this.ollamaThere ? `Ollama on this computer has no model ${model} anymore. Pick another model.`
      : `Ollama isn't answering on this computer, and its model ${model} runs there.`;
  }

  // (an agent listed where it can start, the one pinned too: each once, after those listed before)
  private list(): void {
    const pinned = this.pinned;
    this.known.forEach((k, i) => {
      for (const machine of this.machines) {
        if (this.order.some((o) => o.k === i && o.machine === machine)) continue;
        if ((pinned?.agent === k.agent && pinned.machine === machine) || this.launchOn(k, machine).launch || this.away(k, machine)) this.order.push({ k: i, machine });
      }
    });
    if (!this.read) this.order.sort((a, b) => a.k - b.k || this.machines.indexOf(a.machine) - this.machines.indexOf(b.machine));
  }

  // (a model server at an address on this computer, where OpenCode is found on a host or in a container: listed
  // there, dimmed, saying why it can't start there)
  private away(k: Known, machine: string): boolean {
    return !!k.server && !!machine && addressIsLocal(k.server.url) && !!openCodeIn(this.answers.get(machine) ?? []);
  }

  // How the agent starts on that machine now (launchOf's order): your own command (this computer's), its own command
  // found there, else its npx or uvx launch your yes covers, once that runner is found there; none: it can't (yet)
  private launchOn(k: Known, machine: string): { launch: Launch | null; found?: Found } {
    if (k.server) {
      // (OpenCode there: your own, else Talpy Den's copy; which one runs, by your own's version, a start decides:
      // ownOpenCode.ts, which checks it again when its file changed or it didn't say a version. Never on a host or in a
      // container for a server at an address on this computer: that address there is the machine's own)
      if (machine && addressIsLocal(k.server.url)) return { launch: null };
      const at = openCodeIn(this.answers.get(machine) ?? []);
      if (!at) return { launch: null };
      const opencode = launch("own", [at.path, ...(ownCommand(k.a)?.args ?? ["acp"])], {});
      return { launch: serverLaunch(opencode) };
    }
    if (k.ollama) {
      // (this computer's alone: its Ollama)
      const found = machine ? undefined : this.answers.get(machine)?.find((f) => f.agentId === k.a.id);
      const own = found && launchOf(k.a, found, undefined);
      return own ? { launch: launch("own", own.argv, { ...k.ollama }), found } : { launch: null };
    }
    if (!machine && k.custom) return { launch: k.custom };
    const found = this.answers.get(machine)?.find((f) => f.agentId === k.a.id);
    if (found) return { launch: launchOf(k.a, found, undefined), found };
    if (!k.yes.length || !this.answers.get(machine)) return { launch: null };
    const runners = (this.deps.runners ?? runnersKept)(machineOf(machine));
    return { launch: k.yes.find((l) => runners?.has(l.kind)) ?? null };
  }

  private offerOf(k: Known, machine: string): AgentOffer {
    const answer = this.answers.get(machine);
    const { launch, found } = this.launchOn(k, machine);
    const signIn = !!launch && this.deps.signedOut(machineOf(machine), k.agent);
    const label = machine ? hostLabel(machine) : "this computer";
    const away = this.away(k, machine);
    const why = launch ? (signIn ? "Sign in first" : "")
      : away ? LOCAL_ADDRESS
      : answer === undefined ? `Checking ${label}…`
      : answer === null ? `${machine ? label : "This computer"} didn't answer`
      : k.server ? `OpenCode isn't installed ${machine ? hostWhere(machine) : "on this computer"}`
      : `${this.needsAdapter(k, machine) ? "Needs its adapter" : "Not installed"} ${machine ? hostWhere(machine) : "on this computer"}`;
    // (a model server's: the OpenCode it most likely runs, Talpy Den's copy where your own can't be used)
    const command = !launch ? "" : k.server ? openCodeShown(answer ?? [], machineOf(machine)) : launch.kind === "own" ? launch.argv[0] : launch.shown;
    return { id: k.id, agent: k.agent, name: k.name, icon: k.icon, machine, ready: !why, signIn, why, looking: !launch && answer === undefined,
             ...(found ? { found } : {}), ...(launch ? { launch } : {}), command, ...(away ? { dimmed: true as const } : {}) };
  }
}
