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
// command is looked for with the others). And goose with a model of a local Ollama, "goose · <model> (Ollama)", on this
// computer where Goose is found: Ollama is asked for its models once this computer's answer found Goose (ollama:
// never before, nor when Goose isn't offered). An offer's id names its choice: its agent's, or one of its own.
// An agent isn't installed on a machine that answered: it's listed there too, with its ways in (setup: Install…, Install
// Page, Run with npx or uvx where that runner is found there, Check Again). Check Again (and New chat's window getting
// the focus back) looks for that one agent on that machine again (find.ts lookAgain: never a whole search); Run with
// npx says the Agents page's yes (consent.ts: one yes for both), and the offer can start at once.

import { registryIdOf, type AcpAgentId } from "../../agents";
import { Emitter } from "../../events";
import { hostLabel, hostWhere } from "../../shared/model";
import { SIGN_IN_FIRST } from "../../shared/newChat";
import type { ClientKind } from "../../protocol/hello";
import { agentInfo } from "../info";
import { COPY_ID, findAgents, foundKept, launchOf, lookAgain, openCodeIn, openCodeShown, runnersKept, type Found } from "./find";
import { installCommandOf, installPageOf } from "./installs";
import { machineOf, type Machine, type MachineDeps } from "./machine";
import { lookedText } from "./setup";
import { forClient, gooseOllamaEnv, LOCAL_ADDRESS, serverAgentId, serverAgentName, serverLaunch } from "./opencode";
import { chosenAgents, FEATURED, launch, ownCommand, packageLaunches, registryAgent, type Launch, type RegistryAgent } from "./registry";
import { addressIsLocal, type ModelServer } from "./servers";

// An agent on a machine as New Chat… offers it: ready to start there, or why not; signIn: it said it wants a sign-in
// there (why: SIGN_IN_FIRST, Sign In… offered); looking: that machine hasn't answered yet; found: its own command there;
// launch: how it starts there (where it can); command: that launch to show ("" none): the path of the command found,
// else the line it runs; dimmed: listed there though it can't start there (a model server at an address on this
// computer, on a host or in a container where OpenCode is found), why says why
export interface AgentOffer {
  id: string; // its choice: its agent's (agent), or its own (a model server's, Goose with a model)
  agent: AcpAgentId; name: string; icon: string | null; machine: string; ready: boolean; signIn: boolean; why: string; looking: boolean; found?: Found;
  launch?: Launch; command: string;
  setup?: OfferSetup;
  dimmed?: true;
}

// An agent's ways in on a machine that answered without it: Install… (install "command": its maker's install command,
// installs.ts) or Install Page ("page": page), else neither (null); Run with npx or uvx (runner: its package launch,
// where that runner is found there and your yes doesn't cover it yet); checking: Check Again runs now; looked: where
// the last Check Again looked, having found nothing
export interface OfferSetup {
  install: "command" | "page" | null;
  page: string;
  runner?: Launch;
  checking: boolean;
  looked?: string;
}

// Goose's models of a local Ollama offered at most (goose · <model> (Ollama), its name as the registry writes it), in
// Ollama's order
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
  // your yes to the agent's npx or uvx launch, kept (consent.ts, as the Agents page keeps it: Run with npx)
  allow?(a: RegistryAgent, launch: Launch): void;
  // how one agent is looked for again on a machine: find.ts lookAgain (a test's own)
  lookAgain?: typeof lookAgain;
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
  yes: Launch[]; // (asked again as you say yes, and as Check Again looks)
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
  private readonly checks = new Set<string>(); // (Check Again running: "<offer id>\0<machine>")
  private readonly looked = new Map<string, string>(); // (where the last Check Again looked, having found nothing)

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

  // Whether nothing can be picked, now or later: no offer ready, asking for a sign-in or with a way in, and every
  // machine answered
  get nothingToPick(): boolean {
    return !this.busy && !this.offers().some((o) => o.ready || o.signIn || !!o.setup);
  }

  // Check Again: that agent looked for again on that machine (one that answered without it), and the runner of its
  // package launch; your yes to that launch asked again too. said: you asked (where it looked is said when it's still
  // not found); else the window got the focus back (nothing said). Told as it starts and as it ends
  async checkAgain(id: string, machine: string, said: boolean): Promise<void> {
    const k = this.known.find((x) => x.id === id);
    const key = `${id}\0${machine}`;
    if (!k || k.server || k.ollama || !Array.isArray(this.answers.get(machine)) || this.checks.has(key)) return;
    this.checks.add(key);
    this.tell();
    let found: Found[] | null = null;
    try {
      found = await (this.deps.lookAgain ?? lookAgain)(machineOf(machine), k.a, this.deps);
    } catch {
      // (it didn't answer: said below)
    }
    this.checks.delete(key);
    const ids = [k.a.id, ...(k.a.id === "opencode" ? [COPY_ID] : [])];
    if (found) this.answers.set(machine, [...(this.answers.get(machine) ?? []).filter((f) => !ids.includes(f.agentId)), ...found]);
    this.ask(k);
    const label = machine ? hostLabel(machine) : "This computer";
    if (!said || this.launchOn(k, machine).launch) this.looked.delete(key);
    else this.looked.set(key, found ? lookedText(ownCommand(k.a)?.bin ?? k.a.id, machine) : `${label} didn't answer.`);
    this.list();
    this.tell();
  }

  // Run with npx (or uvx): your yes to the agent's package launch, kept as the Agents page keeps it; whether it was
  async allowRunner(id: string): Promise<boolean> {
    const k = this.known.find((x) => x.id === id);
    const pkg = k && !k.server && !k.ollama ? packageLaunches(k.a)[0] : undefined;
    if (!k || !pkg || !this.deps.allow) return false;
    this.deps.allow(k.a, pkg);
    this.ask(k);
    this.list();
    this.tell();
    return true;
  }

  // (your yeses to the agent's launches, asked again)
  private ask(k: Known): void {
    if (!k.server && !k.ollama) k.yes = packageLaunches(k.a).filter((l) => !!this.deps.allowed?.(k.a, l));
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
    if (k.server) return this.notFound(on === undefined ? this.machines : [on], (found) => !openCodeIn(found), "OpenCode isn't installed", name);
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
      : o.dimmed ? `${name} can't start ${where}: its address is on this computer.`
      : o.signIn ? `Sign in to ${name} ${where} first.`
      : answer === undefined ? `${name} can't start ${where} yet: ${label} hasn't answered.`
      : answer === null ? `${name} can't start ${where}: ${label} didn't answer.`
      : k.server ? forClient(`OpenCode isn't installed ${where}. Install it in the app's Settings → Agents.`, this.deps.client)
      : `${name} isn't installed ${where}.`;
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
    this.tell();
  }

  // Goose found on this computer, and offered: a local Ollama's models, each offered with it (once a search)
  private askOllama(): void {
    const goose = this.known.find((k) => k.id === "acp:goose");
    if (!goose || this.ollamaAsked || !this.deps.ollama) return;
    this.ollamaAsked = this.ollamaAsking = true;
    this.deps.ollama().catch(() => null).then((local) => {
      this.ollamaAsking = false;
      for (const model of (local?.models ?? []).slice(0, OLLAMA_MODELS_MAX)) {
        this.known.push({ ...goose, id: `${goose.agent}#ollama:${model}`, name: `${goose.name} · ${model} (Ollama)`, custom: null, yes: [],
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
        if ((pinned?.agent === k.agent && pinned.machine === machine) || this.launchOn(k, machine).launch || this.settable(k, machine) || this.away(k, machine)) {
          this.order.push({ k: i, machine });
        }
      }
    });
    if (!this.read) this.order.sort((a, b) => a.k - b.k || this.machines.indexOf(a.machine) - this.machines.indexOf(b.machine));
  }

  // (a model server at an address on this computer, where OpenCode is found on a host or in a container: listed
  // there, dimmed, saying why it can't start there)
  private away(k: Known, machine: string): boolean {
    return !!k.server && !!machine && addressIsLocal(k.server.url) && !!openCodeIn(this.answers.get(machine) ?? []);
  }

  // (an agent of the registry's own, that machine answered: listed there with its ways in, where it isn't installed)
  private settable(k: Known, machine: string): boolean {
    return !k.server && !k.ollama && Array.isArray(this.answers.get(machine));
  }

  // Its ways in on that machine, where it can't start there (setup)
  private waysIn(k: Known, machine: string): OfferSetup {
    const page = installPageOf(k.a) ?? "";
    const pkg = packageLaunches(k.a)[0];
    const runners = pkg && (this.deps.runners ?? runnersKept)(machineOf(machine));
    const key = `${k.id}\0${machine}`;
    const looked = this.looked.get(key);
    return { install: installCommandOf(k.a.id) ? "command" : page ? "page" : null, page, ...(pkg && runners?.has(pkg.kind) ? { runner: pkg } : {}),
             checking: this.checks.has(key), ...(looked ? { looked } : {}) };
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
    const why = launch ? (signIn ? SIGN_IN_FIRST : "")
      : away ? LOCAL_ADDRESS
      : answer === undefined ? `Checking ${label}…`
      : answer === null ? `${machine ? label : "This computer"} didn't answer`
      : k.server ? `OpenCode isn't installed ${machine ? hostWhere(machine) : "on this computer"}`
      : `Not installed ${machine ? hostWhere(machine) : "on this computer"}`;
    // (a model server's: the OpenCode it most likely runs, Talpy Den's copy where your own can't be used)
    const command = !launch ? "" : k.server ? openCodeShown(answer ?? [], machineOf(machine)) : launch.kind === "own" ? launch.argv[0] : launch.shown;
    const setup = !launch && this.settable(k, machine) ? this.waysIn(k, machine) : undefined;
    return { id: k.id, agent: k.agent, name: k.name, icon: k.icon, machine, ready: !why, signIn, why, looking: !launch && answer === undefined,
             ...(found ? { found } : {}), ...(launch ? { launch } : {}), command, ...(setup ? { setup } : {}), ...(away ? { dimmed: true as const } : {}) };
  }
}

// a, b or c
function listed(words: readonly string[], last: "and" | "or"): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
}
