// New Chat…'s other coding agents: which of them can start a chat on which machine ("" this computer, else an SSH host
// or a container), looked for as New Chat… opens (never before) and told as each machine answers. What the last search
// found shows at once (find.ts foundKept: even an older answer, searched again meanwhile). Which agents: those
// talpyDen.agents offers (the featured ones unless set false, any other set true; none: nothing searched), each listed
// only on the machines where it can start. An agent can start where its own command is found, where your yes covers
// its npx or uvx launch and that runner is found, and on this computer with your own command (talpyDen.agentCommands).
// Till the offers are first read, they're in the agents' order, each on the machines in theirs (whichever answered
// first); from then on an offer keeps its place in the list (a page's answer names it by its place): those found later
// come after.
// Your model servers (talpyDen.modelServers) are offered too, each as an agent of its own ("<name> (OpenCode)",
// opencode.ts) on each machine where OpenCode is found: your own, else Talpy Den's copy (find.ts openCodeIn; OpenCode's
// command is looked for with the others). And Goose with a model of a local Ollama, "Goose · <model> (Ollama)", on this
// computer where Goose is found: Ollama is asked for its models once this computer's answer found Goose (ollama:
// never before, nor when Goose isn't offered). An offer's id names its choice: its agent's, or one of its own.

import { registryIdOf, type AcpAgentId } from "../../agents";
import { Emitter } from "../../events";
import { hostLabel, hostWhere } from "../../shared/model";
import { SIGN_IN_FIRST } from "../../shared/newChat";
import { agentInfo } from "../info";
import { findAgents, foundKept, launchOf, openCodeIn, ownRefused, runnersKept, type Found } from "./find";
import { machineOf, type Machine, type MachineDeps } from "./machine";
import { gooseOllamaEnv, ownRefusal, serverAgentId, serverAgentName, serverLaunch } from "./opencode";
import { chosenAgents, FEATURED, launch, ownCommand, packageLaunches, registryAgent, type Launch, type RegistryAgent } from "./registry";
import type { ModelServer } from "./servers";

// An agent on a machine as New Chat… offers it: ready to start there, or why not; signIn: it said it wants a sign-in
// there (why: SIGN_IN_FIRST, Sign In… offered); looking: that machine hasn't answered yet; found: its own command there;
// launch: how it starts there (where it can); command: that launch to show ("" none): the path of the command found,
// else the line it runs
export interface AgentOffer {
  id: string; // its choice: its agent's (agent), or its own (a model server's, Goose with a model)
  agent: AcpAgentId; name: string; icon: string | null; machine: string; ready: boolean; signIn: boolean; why: string; looking: boolean; found?: Found;
  launch?: Launch; command: string;
}

// Goose's models of a local Ollama offered at most (Goose · <model> (Ollama)), in Ollama's order
export const OLLAMA_MODELS_MAX = 20;

// talpyDen.agents set to offer none ("*": false, none set true that the registry has)
const NONE_SET = "New chat is set to offer no other coding agents (talpyDen.agents).";

// How an agent stands across the machines: ready on one; else asks for a sign-in on one; else still looked for; else
// found nowhere
export type AgentState = "ready" | "signIn" | "looking" | "missing";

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

/** The agents New Chat… offers: those talpyDen.agents' choices offer (registry.ts agentOffered), the featured ones
 * first; also: an agent's group's (its +), offered too */
export function offeredAgents(choices: Readonly<Record<string, boolean>>, also?: AcpAgentId): AcpAgentId[] {
  const agents = chosenAgents(choices);
  if (also && registryAgent(registryIdOf(also)) && !agents.includes(also)) agents.push(also);
  return agents;
}

// One search of New Chat…'s: each machine's last answer at once, then each one's own as it comes (onDidChange); stop():
// told nothing more (the searches run on, their answers kept for the next one)
export class AgentSearch {
  private readonly known: Known[];
  private readonly answers = new Map<string, Found[] | null>(); // (machine -> found there; null: it didn't answer)
  private readonly asking = new Set<string>(); // (machines searched now)
  private readonly order: { k: number; machine: string }[] = []; // (the offers listed: an agent of known, a machine)
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;
  private stopped = false;
  private read = false; // (the offers were read: each keeps its place from now on)
  private ollamaAsked = false;
  private ollamaAsking = false;

  // (pinned: the one offer listed whatever its state, why not where it can't start: an agent's group's +, on its
  // machine; every other offer is listed only where the agent can start)
  constructor(agents: readonly AcpAgentId[], private readonly pinned: { agent: AcpAgentId; machine: string } | undefined,
              readonly machines: readonly string[], private readonly deps: SearchDeps) {
    // (a model server's agent: through OpenCode, looked for as OpenCode is; each of your servers, unless one agent alone
    // is searched for)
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
    const alone = !!pinned && agents.length === 1 && machines.length === 1; // (an agent's group's +: that agent there alone)
    if (!alone) for (const server of deps.servers ?? []) if (!this.knows(serverAgentId(server.id))) this.known.push(...serverOf(server));
    const all = [...new Set(this.known.map((k) => k.a))];
    for (const m of machines) {
      const kept = all.length ? foundKept(machineOf(m), all) : undefined;
      if (kept) this.answers.set(m, kept);
    }
    this.list();
    if (!all.length) return;
    for (const m of machines) {
      this.asking.add(m);
      (deps.find ?? findAgents)(machineOf(m), all, deps).then((found) => this.answered(m, found), () => this.answered(m, null));
    }
  }

  // Some machine's answer still to come (or a local Ollama's)
  get busy(): boolean {
    return this.asking.size > 0 || this.ollamaAsking;
  }

  // Whether nothing can be picked, now or later: no offer ready or asking for a sign-in, and every machine answered
  get nothingToPick(): boolean {
    return !this.busy && !this.offers().some((o) => o.ready || o.signIn);
  }

  // The offers, in the order they were listed
  offers(): AgentOffer[] {
    this.read = true;
    return this.order.map(({ k, machine }) => this.offerOf(this.known[k], machine));
  }

  // (an offer's choice, by its id: an agent's, or one of its own)
  knows(id: string): boolean {
    return this.known.some((k) => k.id === id);
  }

  nameOf(id: string): string {
    return this.known.find((k) => k.id === id)?.name ?? agentInfo(id as AcpAgentId).name;
  }

  stateOf(id: string): AgentState {
    const k = this.known.find((x) => x.id === id);
    if (!k) return "missing";
    const offers = this.machines.map((m) => this.offerOf(k, m));
    if (offers.some((o) => o.ready)) return "ready";
    if (offers.some((o) => o.signIn)) return "signIn";
    return offers.some((o) => o.looking) ? "looking" : "missing";
  }

  // Why the agent can start nowhere (on: on that machine), in a sentence: where it isn't installed, which machines
  // didn't answer
  missingText(id: string, on?: string): string {
    const k = this.known.find((x) => x.id === id);
    const name = this.nameOf(id);
    if (!k) return `Talpy Den doesn't know ${name}.`;
    if (k.server) {
      // (your own OpenCode there, of a version a start there found can't run it, and no copy of Talpy Den's)
      const refused = (on === undefined ? this.machines : [on]).find((m) => this.refusedOn(m));
      if (refused !== undefined) return this.refusedOn(refused);
      return this.notFound(on === undefined ? this.machines : [on], (found) => !openCodeIn(found), "OpenCode isn't installed", name);
    }
    return this.notFound(on === undefined ? this.machines : [on], (found) => found.every((f) => f.agentId !== k.a.id), `${name} isn't installed`, name);
  }

  // No agent offered at all (none of those offered can start anywhere, or talpyDen.agents offers none): where none was
  // found, in a sentence; one agent offered: its own (missingText)
  noneFoundText(): string {
    if (!this.known.length) return NONE_SET;
    if (this.known.length === 1) return this.missingText(this.known[0].id);
    const featured = this.known.every((k) => FEATURED.includes(k.a.id));
    const missing = featured ? "None of the featured coding agents is installed" : "None of the coding agents New chat offers is installed";
    return this.notFound(this.machines, () => true, missing, "other coding agents");
  }

  // "<missing> on this computer or on lab." (each machine that answered without it), then which didn't answer (a
  // host's name as it's written); none answered: "Talpy Den couldn't check for <what>: lab didn't answer."
  private notFound(machines: readonly string[], without: (found: Found[]) => boolean, missing: string, what: string): string {
    const answered = machines.filter((m) => {
      const found = this.answers.get(m);
      return !!found && without(found);
    });
    const places = answered.map((m) => (m ? hostWhere(m) : "on this computer"));
    const quiet = machines.filter((m) => this.answers.get(m) === null).map((m) => (m ? hostLabel(m) : "this computer"));
    const didnt = `${listed(quiet, "and")} didn't answer.`;
    if (places.length) return `${missing} ${listed(places, "or")}.${quiet.length ? ` ${didnt.replace(/^this computer/, "This computer")}` : ""}`;
    return `Talpy Den couldn't check for ${what}${quiet.length ? `: ${didnt}` : "."}`;
  }

  // Why the agent can't start on that machine, in a sentence ("" where it can): not installed there (missingText's
  // words), it didn't answer, it hadn't answered yet, or a sign-in first
  whyNotOn(id: string, machine: string): string {
    const k = this.known.find((x) => x.id === id);
    const name = this.nameOf(id);
    if (!k) return `Talpy Den doesn't know ${name}.`;
    const o = this.offerOf(k, machine);
    const where = machine ? hostWhere(machine) : "on this computer";
    const label = machine ? hostLabel(machine) : "this computer";
    const answer = this.answers.get(machine);
    return o.ready ? ""
      : o.signIn ? `Sign in to ${name} ${where} first.`
      : answer === undefined ? `${name} can't start ${where} yet: ${label} hasn't answered.`
      : answer === null ? `${name} can't start ${where}: ${label} didn't answer.`
      : k.server ? this.refusedOn(machine) || `OpenCode isn't installed ${where}. Install it in the app's Settings → Agents.`
      : `${name} isn't installed ${where}.`;
  }

  // Why your model servers' agents can't start on that machine though OpenCode is there: your own, of a version a start
  // there found can't run them, and no copy of Talpy Den's there (opencode.ts ownRefusal); "" for none
  private refusedOn(machine: string): string {
    const refused = ownRefused(this.answers.get(machine) ?? [], machineOf(machine));
    return refused ? ownRefusal(machine ? hostWhere(machine) : "on this computer", refused) : "";
  }

  // The machines still searched, in a line ("Checking lab and box for other coding agents…"); "": none
  checkingText(): string {
    const labels = this.machines.filter((m) => this.asking.has(m)).map((m) => (m ? hostLabel(m) : "this computer"));
    return labels.length ? `Checking ${listed(labels, "and")} for other coding agents…` : "";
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
    if (!m && found?.some((f) => f.agentId === "goose")) this.askOllama();
    if (this.stopped) return;
    this.list();
    this.changed.fire(undefined);
  }

  // Goose found on this computer, and offered: a local Ollama's models, each offered with it (once a search)
  private askOllama(): void {
    const goose = this.known.find((k) => k.id === "acp:goose");
    if (!goose || this.ollamaAsked || !this.deps.ollama) return;
    this.ollamaAsked = this.ollamaAsking = true;
    this.deps.ollama().catch(() => null).then((local) => {
      this.ollamaAsking = false;
      for (const model of (local?.models ?? []).slice(0, OLLAMA_MODELS_MAX)) {
        this.known.push({ ...goose, id: `${goose.agent}#ollama:${model}`, name: `Goose · ${model} (Ollama)`, custom: null, yes: [],
                          ollama: gooseOllamaEnv(model, local!.url) });
      }
      if (this.stopped) return;
      this.list();
      this.changed.fire(undefined);
    });
  }

  // (an agent listed where it can start, the one pinned too: each once, after those listed before)
  private list(): void {
    const pinned = this.pinned;
    this.known.forEach((k, i) => {
      for (const machine of this.machines) {
        if (this.order.some((o) => o.k === i && o.machine === machine)) continue;
        if ((pinned?.agent === k.agent && pinned.machine === machine) || this.launchOn(k, machine).launch) this.order.push({ k: i, machine });
      }
    });
    if (!this.read) this.order.sort((a, b) => a.k - b.k || this.machines.indexOf(a.machine) - this.machines.indexOf(b.machine));
  }

  // How the agent starts on that machine now (launchOf's order): your own command (this computer's), its own command
  // found there, else its npx or uvx launch your yes covers, once that runner is found there; none: it can't (yet)
  private launchOn(k: Known, machine: string): { launch: Launch | null; found?: Found } {
    if (k.server) {
      // (OpenCode there: your own, unless a start there found its version can't run it, else Talpy Den's copy)
      const at = openCodeIn(this.answers.get(machine) ?? [], machineOf(machine));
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
    const why = launch ? (signIn ? SIGN_IN_FIRST : "")
      : answer === undefined ? `Checking ${label}…`
      : answer === null ? `${machine ? label : "This computer"} didn't answer`
      : k.server ? `OpenCode isn't installed ${machine ? hostWhere(machine) : "on this computer"}`
      : `Not installed ${machine ? hostWhere(machine) : "on this computer"}`;
    const command = !launch ? "" : launch.kind === "own" ? launch.argv[0] : launch.shown;
    return { id: k.id, agent: k.agent, name: k.name, icon: k.icon, machine, ready: !why, signIn, why, looking: !launch && answer === undefined,
             ...(found ? { found } : {}), ...(launch ? { launch } : {}), command };
  }
}

// a, b or c
function listed(words: readonly string[], last: "and" | "or"): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
}
