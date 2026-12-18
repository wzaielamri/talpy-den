// New Chat… with another coding agent, beside Claude's (actions.ts newChat, newChatInDialog): the agents offered on
// each machine ("" this computer, else an SSH host or a container: acp/offers.ts), VS Code's Agent step and where the
// chat starts, the app dialog's agents (each machine in Claude's account list's place), and the start or Sign In…
// picked. The agents are looked for as New Chat… opens, never before: their code (acp/*) is loaded then, so a window
// whose New Chat… never opens loads none of it. This computer's answer is waited for, LOOK_HERE_MS at most, before
// New Chat… shows (it decides whether VS Code asks the agent first); each host's and container's is told as it comes,
// never waited for. With no Claude account and no agent that can start anywhere, the outcome is the same whenever
// the machines answer: no list or dialog (one open goes), and why (nothing).
// An agent offered that isn't installed on a machine that answered is listed there with its ways in (acp/offers.ts
// setup): Install… (acp/setup.ts: a terminal there with its maker's command, run when you press Enter), Install Page,
// Run with npx or uvx (your yes, as the Agents page keeps it), Check Again (that agent on that machine alone).

import * as os from "node:os";
import type { AcpAgentId } from "../agents";
import type { Dashboard } from "../dashboard";
import { Emitter, type Disposable } from "../events";
import { folderOf, tildeFolder, typedFolder, windowFolders } from "../folders";
import type { HostServices, NewChatForms, PickItem } from "../host";
import { noLinks } from "../notify";
import { settingsOf } from "../settings";
import { allGroups, chatRefOf, claudeGroups, hostLabel, hostWhere, shortLine, showControls } from "../shared/model";
import {
  AGENTS_GONE, answerOf, claudeAgent, folderPath, NO_ACCOUNT, NO_CLAUDE, notReadyNow, runNote, setupAskOf, startable, TALPY_CHAT_ONLY, type NewChatAccount,
  type NewChatAgent, type NewChatAnswer, type NewChatFolder, type NewChatForm, type NewChatSetup, type NewChatSetupAsk,
} from "../shared/newChat";
import type { ChatRef, Project } from "../shared/types";
import { registryIdOf } from "../agents";
import type { AuthAction } from "./acp/auth";
import type { AcpHost } from "./acp/host";
import type { Consent } from "./acp/consent";
import type { AgentOffer, AgentSearch, AgentState, SearchDeps } from "./acp/offers";
import type { Backend } from "./claudeCode/backend";

// (this computer's answer, at most this long before New Chat… shows: what it finds then decides it)
export const LOOK_HERE_MS = 150;

// LOOK_HERE_MS, unless the environment says (TALPY_DEN_AGENT_LOOK_MS: a test's own, for one that must never miss it)
export function lookHereMs(env: Readonly<NodeJS.ProcessEnv>): number {
  const ms = Number(env.TALPY_DEN_AGENT_LOOK_MS);
  return Number.isFinite(ms) && ms > 0 ? ms : LOOK_HERE_MS;
}
const SIGN_IN = "Sign In…";

// What New Chat… with an agent asks of the actions: the window, the dashboard, the backend; the agents' host (made at
// agents()' call: a start, a sign-in; agentsIfMade: once made, never making it); where an agent's command is looked
// for here (env), how a machine is searched (find: findAgents, unless a test's own) and how long this computer's
// answer is waited for (lookMs: lookHereMs); Talpy Den's state folder, where your yeses to commands are kept
// (stateDir); Talpy Chat (talpyChat: it's
// in this window; openChat: on a chat); a failure said (failSaying: logged in other words); an agent's sign-in run;
// the task typed and not yet started (task)
export interface AgentChatPorts {
  host: HostServices;
  dash: Dashboard;
  backend: Backend;
  agents(): AcpHost | undefined;
  agentsIfMade(): AcpHost | undefined;
  env(): Readonly<NodeJS.ProcessEnv>;
  find(): SearchDeps["find"];
  lookMs(): number;
  stateDir(): string;
  disposed(): boolean;
  talpyChat(): boolean;
  openChat(chat: ChatRef): void;
  fail(message: string): void;
  failSaying(message: string, logged: string): void;
  signIn(agent: AcpAgentId, methodId: string, host?: string): Promise<unknown>;
  // Install…: a terminal on the machine (host; none: this computer) with the agent's maker's install command (id: its
  // registry id), run when you press Enter there (acp/setup.ts openInstall); "": opened, else why not
  install(id: string, name: string, host?: string): Promise<string>;
  task: { get(): string; set(text: string): void };
}

// Claude Code's ways in, in the dialog (actions.ts): where claude isn't installed on this computer and it has no
// account (setup: Claude's own entry's), and what an ask of one comes to (an account's too)
export interface ClaudeWays {
  setup?: NewChatSetup;
  act(ask: NewChatSetupAsk): void;
}

// The other agents' code (acp/offers.ts), loaded as New Chat… first looks for them
let offers: typeof import("./acp/offers") | undefined;
// VS Code's New Chat… where an agent is offered and none can start: one last item in Claude's first pick (its label in
// that list's own case: Set up another agent…, or Set Up Another Agent… among Title Case actions), which lists those
// agents with their ways in (run); description: a few of them by name
export interface SetUpOther { description: string; run(): Promise<void> }
// Claude with no account, where claude isn't installed on this computer: its row's words, and its ways in (pick)
export interface ClaudeMissing { text: string; pick(): Promise<void> }

const offersCode = () => (offers ??= require("./acp/offers") as typeof import("./acp/offers"));

// The Agent step's words for how an agent stands
const STATE_WORDS: Record<AgentState, string> = { ready: "", signIn: "sign in first", looking: "checking…", missing: "not installed" };
const START = "Start";
// (a command's path or line as a list shows it: its hidden characters as escapes, cut to a line)
const commandShown = (command: string) => shortLine(showControls(command), 160);

export class AgentChats {
  constructor(private readonly p: AgentChatPorts) {}

  // A search for other coding agents, started now (its code loaded now), on this computer and each host or container
  // that answers: those talpyDen.agents offers (the featured ones unless set false, any other set true), each listed
  // where it can start; ready unless it said it wants a sign-in there. group: an agent's group's + (that agent listed on
  // its machine too, why not where it can't start; alone: that agent on that machine alone). An agent can start where
  // its own command is found, where your yes covers its npx or uvx launch and that runner is found, and here with your
  // own command (talpyDen.agentCommands)
  search(group?: { agent: AcpAgentId; host: string; alone?: boolean }): AgentSearch {
    const code = offersCode();
    const agents = group?.alone ? [group.agent] : code.offeredAgents(settingsOf(this.p.host).agents(), group?.agent);
    const machines = group?.alone ? [group.host] : ["", ...this.p.dash.answeringHosts()];
    const custom = settingsOf(this.p.host).agentCommands();
    const consent = this.consent();
    const pinned = group && { agent: group.agent, machine: group.host };
    // (your model servers, each an agent through OpenCode; Goose with a local Ollama's models, once Goose is found here)
    const servers = settingsOf(this.p.host).modelServers();
    const { nameServerAgents } = require("./info") as typeof import("./info");
    nameServerAgents(servers);
    const ollamaAt = settingsOf(this.p.host).localModels().ollama;
    return new code.AgentSearch(agents, pinned, machines, {
      env: this.p.env(),
      backendJson: (argv, ms) => this.p.backend.helperJson(argv, ms),
      signedOut: (m, agent) => this.p.agentsIfMade()?.authState(m, agent).signedIn === false,
      find: this.p.find(),
      custom: (id) => (Object.hasOwn(custom, id) ? custom[id] : undefined),
      allowed: (a, launch) => consent.allowed(a.id, a.version, launch.kind, Object.keys(launch.env)),
      allow: (a, launch) => consent.allow(a.id, a.version, launch.kind, Object.keys(launch.env)),
      left: this.left(),
      servers,
      stateDir: this.p.stateDir(),
      ollama: () => this.localOllama(ollamaAt),
      client: this.p.host.environment.client,
    });
  }

  // A local Ollama at its address (talpyDen.localModels), its models: asked now (1500 ms at most); null: none answers
  private async localOllama(url: string): Promise<{ url: string; models: string[] } | null> {
    const { fetchJsonWith, findLocalServers } = require("./acp/servers") as typeof import("./acp/servers");
    const found = await findLocalServers({ ollama: url, lmstudio: "", llamacpp: "" }, fetchJsonWith());
    const ollama = found.find((s) => s.local === "ollama");
    return ollama ? { url: ollama.url, models: ollama.models } : null;
  }

  // The agents a connection left on hosts and in containers (left.ts), in Talpy Den's state folder: a search there
  // asks them to end
  private left(): import("./acp/left").LeftThere {
    const { LeftThere, LEFT_DIR } = require("./acp/left") as typeof import("./acp/left");
    const { join } = require("node:path") as typeof import("node:path");
    return new LeftThere(join(this.p.stateDir(), LEFT_DIR));
  }

  // Your yeses to agent commands (consent.ts), in Talpy Den's state folder
  private consent(): Consent {
    const { Consent: Yeses, CONSENT_FILE } = require("./acp/consent") as typeof import("./acp/consent");
    const { join } = require("node:path") as typeof import("node:path");
    return new Yeses(join(this.p.stateDir(), CONSENT_FILE));
  }

  // ---------------------------------------------------------------- VS Code's quick pick

  // VS Code's New Chat…, before Claude's steps: once this computer answered (LOOK_HERE_MS at most), which agent, where
  // one is offered (Claude first, greyed with why where it has no account), filled in as the hosts answer; none
  // offered, with Claude: Claude's steps as they are (the hosts' answers kept for the next New Chat…). Nothing to
  // pick at all: said why. "claude": Claude's steps; null: done (another agent's chat, or cancelled)
  async first(claude: boolean, noClaude?: ClaudeMissing): Promise<"claude" | SetUpOther | null> {
    const search = this.search();
    try {
      await search.heard("", this.p.lookMs());
      if (this.p.disposed()) return null;
      // (none can start: Claude's steps, as they were; with an agent offered, Set up another agent… after them)
      if (claude && !search.offers().some((o) => !!o.launch)) return this.setUpOther(search) ?? "claude";
      if (!claude && !noClaude && search.nothingToPick) return this.nothing(search);
      const picked = await this.pickAgent(search, claude, noClaude);
      if (picked === "over") return this.nothing(search);
      if (picked === "claude" && !claude) {
        if (noClaude) await noClaude.pick();
        else this.p.fail(NO_ACCOUNT);
        return null;
      }
      if (!picked) return null;
      if (picked === "claude") return "claude";
      await this.where(search, picked);
      return null;
    } finally {
      search.stop();
    }
  }

  // VS Code's New chat on an agent's group (its +): that agent on that machine, where it starts
  async onGroup(agent: AcpAgentId, host: string, task?: string): Promise<void> {
    const search = this.search({ agent, host, alone: true });
    try {
      await this.where(search, agent, task);
    } finally {
      search.stop();
    }
  }

  // Set up another agent…: the agents offered that aren't installed (a few named), listed with their ways in when it's
  // picked (a search of its own: what this one found is kept); none: undefined
  private setUpOther(search: AgentSearch): SetUpOther | undefined {
    const names = [...new Set(search.offers().filter((o) => !!o.setup).map((o) => o.name))];
    if (!names.length) return undefined;
    const few = names.length <= 3 ? names : [...names.slice(0, 2), `${names.length - 2} more`];
    const description = few.length > 1 ? `${few.slice(0, -1).join(", ")} and ${few.at(-1)}` : few[0];
    return { description, run: () => this.others() };
  }

  private async others(): Promise<void> {
    const search = this.search();
    try {
      await search.heard("", this.p.lookMs());
      if (this.p.disposed()) return;
      const picked = await this.pickAgent(search, true, undefined, true);
      if (picked && picked !== "claude" && picked !== "over") await this.where(search, picked);
    } finally {
      search.stop();
    }
  }

  // No Claude account, and no agent can start anywhere: why. NO_ACCOUNT, then each agent offered, why not
  // (missingText), or that none was found (noneFoundText); from an agent's group (its +): that agent's why not on its
  // machine alone, as VS Code's + says it
  nothing(search: AgentSearch, group?: { agent: AcpAgentId; host: string }): null {
    if (group) {
      void this.p.host.message("info", noLinks(search.missingText(group.agent, group.host)));
      return null;
    }
    const agents = [...new Set(search.offers().map((o) => o.id))];
    this.p.fail([NO_ACCOUNT, ...(agents.length ? agents.map((a) => search.missingText(a)) : [search.noneFoundText()])].join(" "));
    return null;
  }

  // The Agent step: Claude, then each agent offered, why where it can't start (not installed, sign in first, still
  // checked); "claude", the agent picked, or "over": nothing left to pick (no Claude account, and every agent offered
  // found nowhere)
  private async pickAgent(search: AgentSearch, claude: boolean, noClaude?: ClaudeMissing, others = false): Promise<string | "claude" | "over" | undefined> {
    type Item = PickItem & { agent?: string /* an offer's id, or "claude" */ };
    const claudeWhy = claude ? "" : noClaude ? noClaude.text : NO_CLAUDE[0].toLowerCase() + NO_CLAUDE.slice(1);
    const items = () => {
      const list: Item[] = others ? [] : [{ label: "Claude", ...(claudeWhy ? { description: claudeWhy } : {}), agent: "claude" }];
      const missing: Item[] = []; // (installed nowhere: after the others, under their own heading, which says why)
      for (const o of search.offers()) {
        if (list.some((i) => i.agent === o.id) || missing.some((i) => i.agent === o.id)) continue;
        const state = search.stateOf(o.id);
        const why = state === "missing" ? "" : STATE_WORDS[state];
        (state === "missing" ? missing : list).push({ label: o.name, ...(why ? { description: why } : {}), agent: o.id });
      }
      if (missing.length) list.push(...(list.length ? [{ label: "Not installed", separator: true }] : []), ...missing);
      // (Claude's row alone while machines are checked: which, on a line of its own that can't be picked)
      const checking = list.length <= (others ? 0 : 1) ? search.checkingText() : "";
      if (checking) list.push({ label: checking });
      return list;
    };
    // (no Claude account: the cursor off Claude's row, on the first agent that can start, once there's one)
    const cursor = claude ? undefined : {
      leave: (i: Item) => i.agent === "claude",
      aim: (i: Item) => !!i.agent && i.agent !== "claude" && ["ready", "signIn"].includes(search.stateOf(i.agent)),
    };
    const picked = await this.livePick(search, { placeHolder: others ? "Set up which agent?" : "New chat with which agent?" }, items,
      (a, b) => a.agent === b.agent && a.label === b.label, () => !claude && !noClaude && search.nothingToPick, (i) => !!i.agent, cursor);
    return picked === "over" ? "over" : picked?.agent;
  }

  // VS Code's New Chat… with another coding agent: where it starts, under each machine it's offered on: its folders
  // where it's ready (folders: those this window has open, Claude's recent ones there) and a folder of your own, Sign
  // In… where it wants one, Checking… while that machine is checked; filled in as machines answer. A task to start
  // with first, if you like (asked, then this list again with it). Nothing to pick there, and nothing more to come:
  // said why instead (Sign In… where it wants one)
  private async where(search: AgentSearch, agent: string /* an offer's id */, task?: string): Promise<void> {
    if (!search.knows(agent)) return this.p.fail("Talpy Den doesn't know that agent.");
    const name = search.nameOf(agent);
    // (its machines in their order, this computer first, whichever answered first: the list is made again each time)
    const mine = () => search.offers().filter((o) => o.id === agent).sort((a, b) => search.machines.indexOf(a.machine) - search.machines.indexOf(b.machine));
    const over = () => !mine().some((o) => o.ready || o.looking || !!o.setup);
    if (over()) return this.whyNot(search, agent);
    type Where = PickItem & { go?: "task" | "start" | "signIn" | "install" | "page" | "runner" | "check"; offer?: AgentOffer; folder?: string; choose?: "dialog" | "type" };
    const items = () => {
      const list: Where[] = [];
      if (task === undefined && mine().some((o) => o.ready))
        list.push({ label: "$(sparkle) Start with a Task…", description: "say what it should do: it starts right away", go: "task" });
      for (const o of mine()) {
        if (!o.ready && !o.signIn && !o.looking && !o.setup && !o.dimmed) continue;
        list.push({ label: o.machine ? hostLabel(o.machine) : "This computer", separator: true });
        // (checked still, or listed there though it can't start there: why, on a line that can't be picked)
        if (o.looking || o.dimmed) list.push({ label: o.why });
        else if (o.signIn) list.push({ label: `$(sign-in) Sign In to ${name}…`, go: "signIn", offer: o });
        else if (o.setup) list.push(...this.setupItems(o));
        else list.push(...this.folderItems(o));
        // (the command it starts with there, on a line that can't be picked)
        if (o.command && !o.looking) list.push({ label: `$(terminal) ${commandShown(o.command)}`, description: "starts with this command" });
      }
      return list;
    };
    const same = (a: Where, b: Where) => a.label === b.label && a.go === b.go && a.offer?.machine === b.offer?.machine;
    // (Run with npx and Check Again run with the list open: what they come to shows in it, Checking… meanwhile)
    const inPlace = (i: Where) => {
      if ((i.go !== "runner" && i.go !== "check") || !i.offer) return false;
      void this.setUp(search, i.offer, i.go);
      return true;
    };
    // (the cursor moved, as machines answer, off a not-installed machine's why and its Checking…, onto a row that does
    // something; on a line you arrowed to, such as the command one, it stays)
    const pick = await this.livePick(search, {
      title: task ? `“${task.length > 60 ? task.slice(0, 59) + "…" : task}” with ${name}` : undefined,
      placeHolder: task ? "Start it in…" : `New chat with ${name} in…`,
    }, items, same, over, (i) => !!i.go && !inPlace(i), { leave: (i) => !i.go && !!i.offer, aim: (i) => !!i.go });
    if (pick === "over") return this.whyNot(search, agent);
    const o = pick?.offer;
    if (pick?.go === "task") {
      const text = await this.p.host.input({
        title: `New chat with ${name}`,
        prompt: `What should ${name} do? The chat starts with it.`,
        placeHolder: "e.g. Fix the flaky test in tests/test_parser.py",
        value: this.p.task.get(),
        ignoreFocusOut: true,
      });
      if (!text?.trim()) return;
      this.p.task.set(text.trim());
      return this.where(search, agent, text.trim());
    }
    if (!o || !pick?.go) return;
    if (pick.go === "signIn") return this.signInThere(o);
    if (pick.go === "install" || pick.go === "page" || pick.go === "runner" || pick.go === "check") return this.setUp(search, o, pick.go);
    let folder = pick.folder ?? "";
    const homeDir = this.folders(o.machine).homeDir;
    if (pick.choose === "dialog") {
      const picked = await this.p.host.choose({ kind: "folder", onRemote: !!o.machine, ...(homeDir ? { defaultPath: homeDir } : {}), openLabel: "Start Chat Here" });
      if (!picked?.length) return;
      folder = picked[0];
    } else if (pick.choose === "type") {
      const typed = await this.p.host.input({
        prompt: `Folder ${hostWhere(o.machine)}`,
        placeHolder: "/home/you/project",
        validateInput: (v) => (!v.trim() || typedFolder(v, homeDir) ? null : "The folder's full path, e.g. /home/you/project or ~/project"),
      });
      folder = typedFolder(typed ?? "", homeDir) ?? "";
      if (!folder) return;
    }
    return this.start(o, folder, task ?? "");
  }

  // A machine's lines in the where list, where the agent is ready there: its folders, its home (a host's), a folder of
  // your own
  private folderItems(o: AgentOffer): (PickItem & { go: "start"; offer: AgentOffer; folder?: string; choose?: "dialog" | "type" })[] {
    const { folders, open, homeDir, canBrowse } = this.folders(o.machine);
    return [
      ...folders.map((f) => ({ label: `$(folder) ${f.short}${open.includes(f.path) ? "  (open here)" : ""}`, go: "start" as const, offer: o, folder: f.path })),
      ...(o.machine && homeDir ? [{ label: "$(home) Home (~)", go: "start" as const, offer: o, folder: homeDir }] : []),
      canBrowse ? { label: "$(folder-opened) Choose a Folder…", go: "start" as const, offer: o, choose: "dialog" as const }
                : { label: "$(edit) Type a Folder…", go: "start" as const, offer: o, choose: "type" as const },
    ];
  }

  // A machine's lines in the where list, where the agent isn't installed there: why, then its ways in (Install… or
  // Install Page, Run with npx or uvx, Check Again)
  private setupItems(o: AgentOffer): (PickItem & { go?: "install" | "page" | "runner" | "check"; offer: AgentOffer })[] {
    const s = this.setupWords(o);
    const ways = o.setup!;
    const page = ways.page ? new URL(ways.page).host : "";
    return [
      { label: s.text, offer: o },
      ...(s.install === "command" ? [{ label: "$(terminal) Install…", description: "Opens a terminal with its maker's install command, which runs when you press Enter.", go: "install" as const, offer: o }]
        : s.install === "page" ? [{ label: "$(link-external) Install Page", description: page, go: "page" as const, offer: o }] : []),
      ...(s.runner ? [{ label: `$(play) Run with ${s.runner}`, description: s.runNote ?? "", go: "runner" as const, offer: o }] : []),
      s.checking ? { label: "$(sync~spin) Checking…", offer: o }
        : { label: "$(refresh) Check Again", ...(s.looked ? { description: s.looked } : {}), go: "check" as const, offer: o },
    ];
  }

  // An agent's ways in, as the dialog and the where list show them: the offer's (acp/offers.ts waysIn), in words
  setupWords(o: AgentOffer): NewChatSetup {
    const { notInstalledText } = require("./acp/setup") as typeof import("./acp/setup");
    const { registryAgent } = require("./acp/registry") as typeof import("./acp/registry");
    const s = o.setup!;
    const version = registryAgent(registryIdOf(o.agent))?.version ?? "";
    return {
      text: notInstalledText(o.name, o.machine), install: s.install,
      ...(s.runner ? { runner: s.runner.kind as "npx" | "uvx", runNote: runNote(o.name, version, s.runner.kind) } : {}),
      ...(s.checking ? { checking: true } : {}), ...(s.looked ? { looked: s.looked } : {}),
    };
  }

  // One of an agent's ways in on its machine: Install… (its terminal there), Install Page (opened in the browser), Run
  // with npx or uvx (your yes kept: it can start at once), Check Again (said: you asked; else the window got the focus
  // back). What it comes to shows in the offers (the search tells it)
  async setUp(search: AgentSearch, o: AgentOffer, act: NewChatSetupAsk["act"], said = true): Promise<void> {
    const ways = o.setup;
    if (!ways) return;
    switch (act) {
      case "install": {
        const why = ways.install === "command" ? await this.p.install(registryIdOf(o.agent), o.name, o.machine || undefined) : "";
        if (why) this.p.fail(why);
        return;
      }
      case "page":
        if (ways.page && !(await this.p.host.openExternal(ways.page))) this.p.fail("Couldn't open the install page.");
        return;
      case "runner":
        try {
          await search.allowRunner(o.id);
        } catch (error) {
          this.p.failSaying(`Couldn't keep your answer: ${error instanceof Error ? error.message : String(error)}`, "Couldn't keep the answer to an agent's command.");
        }
        return;
      case "check":
        return search.checkAgain(o.id, o.machine, said);
    }
  }

  // Why an agent can't start anywhere: where it isn't installed and which machines didn't answer; one that wants a
  // sign-in, with its Sign In…
  private async whyNot(search: AgentSearch, agent: string /* an offer's id */): Promise<void> {
    const o = search.offers().find((x) => x.id === agent && x.signIn);
    return o ? this.signInFirst(o) : void this.p.host.message("info", noLinks(search.missingText(agent)));
  }

  // "Sign in to Gemini CLI on lab first.", with its Sign In… there
  private async signInFirst(o: AgentOffer): Promise<void> {
    const said = await this.p.host.message("info", noLinks(`Sign in to ${o.name}${o.machine ? ` ${hostWhere(o.machine)}` : ""} first.`), {}, SIGN_IN);
    if (said === SIGN_IN) await this.signInThere(o);
  }

  // A pick list kept up to date as the search's machines answer: its items again each time, the cursor kept on the
  // one it was on (same: the same item, a new object; cursor: where it's on none or on one it leaves, it goes to the
  // first it aims at, once there's one), busy till every machine answered. The item accepted (one pickable: others
  // leave the list open), undefined when it's hidden, or "over" once over() (nothing left to pick: it hides, its
  // caller says why)
  private livePick<T extends PickItem>(search: AgentSearch, options: { title?: string; placeHolder: string }, items: () => T[],
                                       same: (a: T, b: T) => boolean, over: () => boolean, pickable: (item: T) => boolean = () => true,
                                       cursor?: { leave: (item: T) => boolean; aim: (item: T) => boolean }): Promise<T | "over" | undefined> {
    const qp = this.p.host.quickPick<T>(options);
    qp.keepScrollPosition = true;
    let heard: Disposable | undefined;
    return new Promise<T | "over" | undefined>((resolve) => {
      let ended = false;
      const build = () => {
        if (over()) {
          ended = true;
          resolve("over");
          return qp.hide();
        }
        const was = qp.activeItems[0];
        const list = items();
        qp.items = list;
        const on = was ? list.find((i) => same(i, was)) : undefined;
        const to = cursor && (!on || cursor.leave(on)) ? list.find(cursor.aim) : undefined;
        if (to ?? on) qp.activeItems = [(to ?? on)!];
        qp.busy = search.busy;
      };
      build();
      if (ended) return;
      heard = search.onDidChange(build);
      qp.onDidAccept(() => {
        const item = qp.selectedItems[0] ?? qp.activeItems[0];
        if (!item || pickable(item)) resolve(item);
      });
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    }).finally(() => {
      heard?.dispose();
      qp.dispose();
    });
  }

  // ---------------------------------------------------------------- the app's dialog

  // The dialog's other agents (newChatInDialog), from a search started as it opened: once this computer answered
  // (LOOK_HERE_MS at most), Claude first (greyed with why, with no account), then each agent offered on each machine;
  // it opens on the group's agent there (its +), else, with no Claude account, the first that can start. Nothing to
  // pick at all (no Claude account, every agent found nowhere, every machine answered): said why, undefined
  async dialog(search: AgentSearch, claude: boolean, form: Omit<NewChatForm, "agents" | "agent">, group?: { agent: AcpAgentId; host: string },
               ways?: ClaudeWays): Promise<DialogAgents | undefined> {
    await search.heard("", this.p.lookMs());
    if (this.p.disposed()) return undefined;
    if (!claude && !ways?.setup && search.nothingToPick) return void this.nothing(search, group);
    return new DialogAgents(this, search, claude, form, group, ways);
  }

  // An agent on a machine as the dialog's account list offers it in Claude's place: the machine (its label), its folders
  // (folders), Talpy Chat alone, now alone; why it isn't ready, as an account says why no chat can start there
  entryOf(o: AgentOffer): NewChatAgent {
    // (one not installed there can't start: its machine's folders aren't sent)
    const { folders, open, homeDir, canBrowse } = o.setup ? { folders: [], open: [], homeDir: "", canBrowse: false } : this.folders(o.machine);
    const label = o.machine ? hostLabel(o.machine) : "This computer";
    const shown = (path: string, short: string, note = ""): NewChatFolder => ({ path, short, talpy: "", background: false, ...(note ? { note } : {}) });
    const account: NewChatAccount = {
      label, where: o.machine ? hostWhere(o.machine) : "", machine: label,
      folders: folders.map((f) => shown(f.path, f.short, open.includes(f.path) ? "open here" : "")),
      home: homeDir ? shown(homeDir, "~") : null,
      other: canBrowse ? "choose" : "type",
      homeDir, otherTalpy: "", otherBackground: false,
      places: [{ place: "talpy", hint: "It starts now, Talpy Chat open on it", task: "It starts now with the task, Talpy Chat open on it" }],
      off: [], blocked: o.why, needsTask: "", limit: "", later: false,
    };
    if (o.setup) {
      account.setup = this.setupWords(o);
      account.blocked = account.setup.text;
    }
    return { agent: o.agent, ...(o.id !== o.agent ? { choice: o.id } : {}), name: o.name, icon: o.icon, machine: o.machine, ready: o.ready, signIn: o.signIn, why: o.why,
             ...(o.command ? { command: commandShown(o.command) } : {}), account };
  }

  // The dialog's answer for an agent: its chat started there, in the folder picked, with the task; or its Sign In…
  async answered(o: AgentOffer, entry: NewChatAgent, answer: NewChatAnswer, text: string): Promise<void> {
    if (answer.signIn) return this.signInThere(o);
    if (!answer.go) return;
    const cwd = folderPath(entry.account!, answer.folder);
    return cwd ? this.start(o, cwd, text) : this.p.fail("Choose the folder it starts in first.");
  }

  // An answer for an entry that can't start now (it could when it was picked: a newer form says why not), said as
  // VS Code's where list says it
  async cantStartNow(search: AgentSearch, o: AgentOffer): Promise<void> {
    if (o.signIn) return this.signInFirst(o);
    void this.p.host.message("info", noLinks(search.whyNotOn(o.id, o.machine)));
  }

  // ---------------------------------------------------------------- both

  // A machine's folders for another agent's new chat: those this window has open there, then Claude's recent ones
  // there (its accounts', each once), the home folder apart (homeDir: "" where it isn't known); canBrowse: a folder
  // there can be chosen in the folder dialog (else typed)
  private folders(machine: string): { folders: Project[]; open: string[]; homeDir: string; canBrowse: boolean } {
    const state = this.p.dash.state();
    const host = machine || undefined;
    const groups = claudeGroups(allGroups(state.status, state.hosts)).filter((g) => (g.host ?? "") === machine);
    const homeDir = host ? (groups.map((g) => folderOf(g.homeChatCommand ?? "")).find((h) => !!h) ?? "") : os.homedir();
    const open = windowFolders(this.p.host.workspaceFolders(), host, this.p.dash.currentHost).map((f) => f.path);
    const seen = new Set<string>();
    const folders = [...open.map((path) => ({ path, short: tildeFolder(path, homeDir) })), ...groups.flatMap((g) => g.projects)]
      .filter((f) => !!f.path && f.short !== "~" && !seen.has(f.path) && (seen.add(f.path), true));
    return { folders, open, homeDir, canBrowse: !host || host === this.p.dash.currentHost };
  }

  // A chat with another coding agent on its machine, in a folder there, with the task (or none): the agents' host
  // (made now) starts the agent as the offer starts it (its own command found there, your own command, or its npx or
  // uvx launch you allowed), then the chat, and Talpy Chat opens on it. A command found that may be another program
  // (find.ts askFirst) is asked about first, once per path. A start the agent refuses for a sign-in offers its ways
  // (Sign In…); any other failure is said, never logged (it may hold the agent's words)
  private async start(o: AgentOffer, cwd: string, task: string): Promise<void> {
    if (!this.p.talpyChat()) return void this.p.host.message("info", TALPY_CHAT_ONLY);
    const launch = o.launch;
    if (!launch) return this.p.fail(`${o.name} isn't installed ${o.machine ? hostWhere(o.machine) : "on this computer"}.`);
    if (launch.kind === "own" && !(await this.commandAllowed(o, launch.argv[0] ?? ""))) return;
    if (this.p.disposed()) return;
    const acp = this.p.agents();
    if (!acp) return this.p.fail(AGENTS_GONE);
    const { machineOf } = require("./acp/machine") as typeof import("./acp/machine");
    const { serverIdOf } = require("./acp/opencode") as typeof import("./acp/opencode");
    // (a model server's agent: this window's servers, as its settings list them now, which its offer came from)
    const servers = serverIdOf(o.agent) ? settingsOf(this.p.host).modelServers() : undefined;
    const r = await this.p.host.progress({ where: "window", title: `Starting ${o.name}…` },
      () => acp.start({ machine: machineOf(o.machine), agent: o.agent, cwd, launch, ...(task ? { text: task } : {}), ...(servers ? { servers } : {}),
                        client: this.p.host.environment.client }));
    if (this.p.disposed()) return;
    if (!r.ok) {
      if (!r.signIn?.length) return this.p.failSaying(r.message, `Couldn't start a chat with ${o.name}.`);
      if ((await this.p.host.message("warning", noLinks(r.message), {}, SIGN_IN)) === SIGN_IN) await this.signInWith(o, r.signIn);
      return;
    }
    // (it started with it; a first message that wasn't sent is kept for the next New chat, and said)
    if (r.unsent) this.p.fail(`Your message wasn't sent. ${r.unsent} It's kept for the next New chat.`);
    else if (task && task === this.p.task.get()) this.p.task.set("");
    const chat = acp.chat(r.key);
    if (!chat || !this.p.talpyChat()) return;
    const { sessionOf } = require("./acp/status") as typeof import("./acp/status");
    this.p.openChat(chatRefOf(sessionOf(chat, Date.now()), o.machine || undefined));
  }

  // Whether the agent's command found at path may start: yes unless it may be another program (askFirst: a name other
  // programs use too, or a folder agents aren't installed in) and you haven't said yes to it there; else asked now,
  // your yes kept (consent.ts)
  private async commandAllowed(o: AgentOffer, path: string): Promise<boolean> {
    const { askFirst, GENERIC_NAMES } = require("./acp/find") as typeof import("./acp/find");
    const { consentIdOf, serverIdOf } = require("./acp/opencode") as typeof import("./acp/opencode");
    const { machineOf } = require("./acp/machine") as typeof import("./acp/machine");
    const id = consentIdOf(o.agent);
    const consent = this.consent();
    if (!askFirst(path, machineOf(o.machine), this.p.env()) || consent.commandAllowed(id, path)) return true;
    const bin = path.slice(path.lastIndexOf("/") + 1);
    const why = GENERIC_NAMES.includes(bin) ? `Other programs are also called ${commandShown(bin)}.` : "It isn't in a folder coding agents are installed in.";
    // (a model server's agent runs OpenCode: that's the program the command must be)
    const program = serverIdOf(o.agent) ? "OpenCode" : o.name;
    const said = await this.p.host.message("warning", noLinks(`Start ${o.name} with ${commandShown(path)}${o.machine ? ` ${hostWhere(o.machine)}` : ""}?`), {
      modal: true, detail: noLinks(`${why} Start it only if it's ${program}. Talpy Den doesn't ask again for this command.`),
    }, START);
    if (said !== START) return false;
    try {
      consent.allowCommand(id, path);
      return true;
    } catch (error) {
      this.p.failSaying(`Couldn't keep your answer: ${error instanceof Error ? error.message : String(error)}`, "Couldn't keep the answer to an agent's command.");
      return false;
    }
  }

  // New Chat…'s Sign In… for an agent on a machine where it said it wants one: its ways there, as its process offered
  // them
  private async signInThere(o: AgentOffer): Promise<void> {
    const acp = this.p.agents();
    if (!acp) return this.p.fail(AGENTS_GONE);
    const { machineOf } = require("./acp/machine") as typeof import("./acp/machine");
    return this.signInWith(o, acp.signInActions(machineOf(o.machine), o.agent));
  }

  // One of an agent's ways to sign in on its machine (a list when it offers several), run as its sign-in runs them
  private async signInWith(o: AgentOffer, ways: readonly AuthAction[]): Promise<void> {
    if (!ways.length) return this.p.fail(`${o.name} offers no way to sign in ${o.machine ? hostWhere(o.machine) : "on this computer"}.`);
    const way = ways.length === 1 ? ways[0] : (await this.p.host.pick(ways.map((w) => ({ label: w.label, way: w })), {
      title: `Sign in to ${o.name}${o.machine ? ` ${hostWhere(o.machine)}` : ""}`, placeHolder: "How to sign in",
    }))?.way;
    if (way) await this.p.signIn(o.agent, way.methodId, o.machine || undefined);
  }
}

// The New chat dialog's agents while it's open: its form (last: Claude's choices as given, the agents as found now),
// told again as each machine answers (onDidChange: the page keeps what's picked; with no Claude account, it moves to
// the first that can start once there is one), and its answer checked against the last form told. With no Claude
// account, the form names the machines still checked while none can start (checking: under Start, Claude's own row
// keeps its short why); once every one answered with none (over), the form says so and the page closes as Cancel
// does: why is said then (sayNothing), as it would have been had they answered before it opened
export class DialogAgents implements NewChatForms {
  last: NewChatForm;
  private offers: AgentOffer[];
  private readonly later = new Emitter<NewChatForm>();
  readonly onDidChange = this.later.event;
  private readonly heard: Disposable;

  constructor(private readonly chats: AgentChats, private readonly search: AgentSearch, private claude: boolean,
              form: Omit<NewChatForm, "agents" | "agent">, private readonly group?: { agent: AcpAgentId; host: string }, private ways?: ClaudeWays) {
    this.offers = search.offers();
    this.last = this.formOf(form);
    this.heard = search.onDidChange(() => this.retell());
  }

  // The page's answer, checked against the last form told (null: one it didn't offer; one for an agent that can't
  // start now, said why)
  async answerOf(raw: unknown): Promise<NewChatAnswer | null> {
    const answer = answerOf(raw, this.last);
    const e = answer ? null : notReadyNow(raw, this.last);
    if (e) await this.chats.cantStartNow(this.search, this.offers[this.last.agents.indexOf(e) - 1]);
    return answer;
  }

  // The page's ask of a way in (checked against the last form told): an agent's on its machine, else Claude's
  setup(raw: unknown): void {
    const ask = setupAskOf(raw, this.last);
    if (!ask) return;
    if (ask.agent === 0) return this.ways?.act(ask);
    const o = this.offers[ask.agent - 1];
    if (o) void this.chats.setUp(this.search, o, ask.act, !ask.auto);
  }

  // Claude's accounts as they are now (checked again: claude found, or not), told as a newer form where that changed
  rebase(form: Omit<NewChatForm, "agents" | "agent">, claude: boolean, ways?: ClaudeWays): void {
    this.claude = claude;
    this.ways = ways;
    this.retell(form, true);
  }

  // Nothing could start, every machine answered (the page closed for it)
  get over(): boolean {
    return !!this.last.over;
  }

  // Why nothing could start (as New Chat… says it when that's known as it opens)
  sayNothing(): void {
    this.chats.nothing(this.search, this.group);
  }

  // An agent's answer (answerOf's): its chat, or its Sign In…
  answered(answer: NewChatAnswer, text: string): Promise<void> {
    return this.chats.answered(this.offers[answer.account - 1], this.last.agents[answer.account], answer, text);
  }

  stop(): void {
    this.heard.dispose();
    this.search.stop();
    this.later.dispose();
  }

  // (Claude first: agents' entries are offers' places + 1)
  private formOf(base: Omit<NewChatForm, "agents" | "agent" | "over" | "checking">): NewChatForm {
    const entries = this.offers.map((o) => this.chats.entryOf(o));
    const claudeSetup = this.claude ? undefined : this.ways?.setup;
    const over = !this.claude && !claudeSetup && this.search.nothingToPick;
    const checking = !this.claude && !entries.some(startable) ? this.search.checkingText() : "";
    const agents = [claudeAgent(this.claude ? "" : claudeSetup?.text ?? NO_CLAUDE, claudeSetup), ...entries];
    const g = this.group;
    const at = g ? Math.max(this.offers.findIndex((o) => o.agent === g.agent && o.machine === g.host), this.offers.findIndex((o) => o.agent === g.agent))
      : this.claude ? -1 : entries.findIndex(startable);
    const { agent: _, over: __, checking: ___, ...rest } = base as NewChatForm;
    return { ...rest, agents, ...(at >= 0 ? { agent: at + 1 } : {}), ...(over ? { over } : {}), ...(checking ? { checking } : {}) };
  }

  private retell(base: Omit<NewChatForm, "agents" | "agent"> = this.last, accounts = false): void {
    this.offers = this.search.offers();
    const form = this.formOf(base);
    const told = (f: NewChatForm) => JSON.stringify([f.agents, f.agent, f.over, f.checking, ...(accounts ? [f.accounts, f.account] : [])]);
    if (told(form) === told(this.last)) return; // (nothing new to show)
    this.last = form;
    this.later.fire(form);
  }
}
