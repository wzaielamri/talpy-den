// The other agents in New Chat… and Add Agent…, beside Claude (actions.ts newChat, newChatInDialog). New Chat… has one
// list: each Claude account, then each agent you added (talpyDen.agents) and each of your model servers, on every machine
// ("" this computer, else an SSH host or a container: acp/offers.ts) where a chat with it can start now: it's installed
// there and signed in. Add Agent… is where one gets ready: installed (acp/setup.ts: a terminal there with its maker's
// command, run when you press Enter; its install page; or Run with npx or uvx, your yes) and signed in.
// The agents are looked for as New Chat… opens, never before: their code (acp/*) is loaded then, so a window whose New
// Chat… never opens loads none of it. This computer's answer is waited for, LOOK_HERE_MS at most, before New Chat…
// shows; each host's and container's is told as it comes, never waited for.

import * as os from "node:os";
import { agentKeyOf, CLAUDE_CODE, registryIdOf, type AcpAgentId } from "../agents";
import type { Dashboard } from "../dashboard";
import type { Disposable } from "../events";
import { folderOf, tildeFolder, typedFolder, windowFolders } from "../folders";
import type { HostServices, PickItem } from "../host";
import { noLinks } from "../notify";
import { settingsOf } from "../settings";
import { choiceText, goneOf, listOf, menuChoices, modelRows, NOT_OFFERED, type AgentOptions, type OptionKind, type StartsWith } from "../shared/agentOptions";
import { allGroups, chatRefOf, claudeGroups, hostLabel, hostWhere, shortLine, showControls, wordList } from "../shared/model";
import {
  AGENTS_GONE, commandQuestion, entryId, folderPath, opensOnOf, runNote, TALPY_CHAT_ONLY, taskWho, type NewChatAccount, type NewChatAnswer, type NewChatEntry, type NewChatFolder,
  type NewChatSetup, type NewChatSetupAct,
} from "../shared/newChat";
import type { ContinuedChat } from "../shared/continueWith";
import type { ChatRef, Group, Project } from "../shared/types";
import type { AuthAction } from "./acp/auth";
import type { AcpHost } from "./acp/host";
import type { Consent } from "./acp/consent";
import type { KeptOptions } from "./acp/options";
import type { AgentOffer, AgentSearch, SearchDeps } from "./acp/offers";
import type { Backend } from "./claudeCode/backend";
import { setAdded, setStarred, setStartsWith } from "./choices";

// (this computer's answer, at most this long before New Chat… shows: what it finds then decides it)
export const LOOK_HERE_MS = 150;

// LOOK_HERE_MS, unless the environment says (TALPY_DEN_AGENT_LOOK_MS: a test's own, for one that must never miss it)
export function lookHereMs(env: Readonly<NodeJS.ProcessEnv>): number {
  const ms = Number(env.TALPY_DEN_AGENT_LOOK_MS);
  return Number.isFinite(ms) && ms > 0 ? ms : LOOK_HERE_MS;
}
const SIGN_IN = "Sign In…";
export const ADD_AGENT = "Add Agent…";

// What New Chat… with an agent asks of the actions: the window, the dashboard, the backend; the agents' host (made at
// agents()' call: a start, a sign-in; agentsIfMade: once made, never making it); where an agent's command is looked
// for here (env), how a machine is searched (find: findAgents, unless a test's own) and how long this computer's
// answer is waited for (lookMs: lookHereMs); Talpy Den's state folder, where your yeses to commands are kept
// (stateDir); Talpy Chat (talpyChat: it's in this window; openChat: on a chat, draft: that text in its reply box,
// unsent); a failure said (failSaying: logged in other words); an agent's sign-in run; the task typed and not yet
// started (task)
export interface AgentChatPorts {
  host: HostServices;
  dash: Dashboard;
  backend: Backend;
  agents(): AcpHost | undefined;
  agentsIfMade(): AcpHost | undefined;
  env(): Readonly<NodeJS.ProcessEnv>;
  find(): SearchDeps["find"];
  lookMs(): number;
  ollama?(url: string): Promise<{ url: string; models: string[] } | null>; // (a test's own local Ollama)
  stateDir(): string;
  disposed(): boolean;
  talpyChat(): boolean;
  openChat(chat: ChatRef, draft?: string): void;
  fail(message: string): void;
  failSaying(message: string, logged: string): void;
  signIn(agent: AcpAgentId, methodId: string, host?: string): Promise<unknown>;
  // Install…: a terminal on the machine (host; none: this computer) with the agent's maker's install command (id: its
  // registry id), run when you press Enter there (acp/setup.ts openInstall); "": opened, else why not
  install(id: string, name: string, host?: string): Promise<string>;
  // Add Agent… itself, on a machine (the app's window for it; VS Code's quick pick), and what it adds that isn't an agent
  // of the registry: one more Claude account, a model server
  addAgent(host?: string): Promise<void>;
  addAccount(host?: string): Promise<void>;
  addServer(): Promise<void>;
  task: { get(): string; set(text: string): void };
}

// A Claude account New Chat… lists: its name there ("Claude (work)"), whether New chat starts with it on its machine, and
// whether it's the default account there (whichever agent New chat starts with)
export interface ClaudeRow { name: string; group: Group; isDefault: boolean; defaultAccount?: true }

// The other agents' code (acp/offers.ts), loaded as New Chat… first looks for them
let offers: typeof import("./acp/offers") | undefined;
const offersCode = () => (offers ??= require("./acp/offers") as typeof import("./acp/offers"));

const START = "Start";
const LOCAL = "#ollama:"; // (acp/offers.ts: goose with a model of a local Ollama)
// (a command's path or line as a list shows it: its hidden characters as escapes, cut to a line)
const commandShown = (command: string) => shortLine(showControls(command), 160);

export class AgentChats {
  constructor(private readonly p: AgentChatPorts) {}

  // A search for other coding agents, started now (its code loaded now), on this computer and each host or container
  // that answers: those you added, each listed where it can start; ready unless it said it wants a sign-in there. group:
  // an agent's own (that agent listed on its machine too, why not where it can't start; alone: that agent alone, on
  // that machine, or on every one: host undefined). An agent can start where its own command is found, where your yes
  // covers its npx or uvx launch and that runner is found, and here with your own command (talpyDen.agentCommands).
  // on: one machine alone
  search(group?: { agent: AcpAgentId; host?: string; alone?: boolean }, on?: string): AgentSearch {
    const code = offersCode();
    const agents = group?.alone ? [group.agent] : code.offeredAgents(settingsOf(this.p.host).agents(), group?.agent);
    // (an agent's group's machine too, whether or not it answered the dashboard: you asked for it there)
    const machines = on !== undefined ? [on] : group?.alone && group.host !== undefined ? [group.host]
      : [...new Set(["", ...this.p.dash.answeringHosts(), ...(group?.host ? [group.host] : [])])];
    const custom = settingsOf(this.p.host).agentCommands();
    const consent = this.consent();
    const pinned = group && { agent: group.agent, machine: group.host ?? "" };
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
    if (this.p.ollama) return this.p.ollama(url);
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

  // What each agent last said its chats can start with (acp/options.ts)
  private options(): KeptOptions {
    const { KeptOptions: Kept } = require("./acp/options") as typeof import("./acp/options");
    return new Kept(this.p.stateDir());
  }

  // Your yeses to agent commands (consent.ts), in Talpy Den's state folder
  private consent(): Consent {
    const { Consent: Yeses, CONSENT_FILE } = require("./acp/consent") as typeof import("./acp/consent");
    const { join } = require("node:path") as typeof import("node:path");
    return new Yeses(join(this.p.stateDir(), CONSENT_FILE));
  }

  // ---------------------------------------------------------------- VS Code's quick picks

  // VS Code's New Chat…: with whom, by machine: each Claude account, each agent ready there, then Add Agent…; filled in
  // as the machines answer, the cursor on the default one. One Claude account, nothing else ready and nothing still
  // looked for: that account at once (alone: its own list then ends with Add Agent…). Nothing to pick at all: Add
  // Agent… at once. null: done (another agent's chat, or cancelled). here: a project's folder on its machine: that
  // machine's alone, the one it opens on first; another agent's chat then starts in it, nothing more asked; draft: a text
  // for the new chat's reply box, unsent (title: the list's, then); not: the entry it opens on only with no other ready
  async who(claude: readonly ClaudeRow[], here?: { machine: string; folder: Project; draft?: string; title?: string; not?: string }): Promise<{ claude: ClaudeRow; alone: boolean } | null> {
    const search = this.search(undefined, here?.machine);
    try {
      await search.heard(here?.machine ?? "", this.p.lookMs());
      if (this.p.disposed()) return null;
      const ready = () => search.offers().filter((o) => o.ready && o.id === o.agent);
      if (claude.length === 1 && !ready().length && !search.busy) return { claude: claude[0], alone: true };
      if (!claude.length && !ready().length && !search.busy) {
        await this.p.addAgent(here?.machine || undefined);
        return null;
      }
      const settings = settingsOf(this.p.host);
      type Item = PickItem & { claude?: ClaudeRow; offer?: AgentOffer; add?: true };
      const entries = () => [
        ...claude.map((c) => ({ id: entryId(c.group.host ?? "", c.group.id), machine: c.group.host ?? "", isDefault: c.isDefault, defaultAccount: c.defaultAccount })),
        ...ready().map((o) => ({ id: entryId(o.machine, o.id), machine: o.machine, isDefault: settings.newChatAgent() === agentKeyOf(o.agent) })),
      ];
      const idOf = (i: Item) => (i.claude ? entryId(i.claude.group.host ?? "", i.claude.group.id) : i.offer ? entryId(i.offer.machine, i.offer.id) : "");
      let opens: string | undefined; // (the one it opens on, as the app's dialog does: opensOnOf)
      const items = (): Item[] => {
        opens = opensOnOf(entries(), here?.machine, here?.not)?.id;
        const list: Item[] = [];
        const machines = [...new Set([...search.machines, ...claude.map((c) => c.group.host ?? "")])];
        for (const m of machines) {
          const there: Item[] = [
            ...claude.filter((c) => (c.group.host ?? "") === m).map((c) => ({ label: c.name, description: [c.isDefault ? "Default" : "", c.group.plan ?? ""].filter(Boolean).join(" · "), claude: c })),
            ...ready().filter((o) => o.machine === m).map((o) => ({ label: o.name, ...(settings.newChatAgent() === agentKeyOf(o.agent) ? { description: "Default" } : {}), offer: o })),
          ];
          if (here) there.sort((a, b) => Number(idOf(b) === opens) - Number(idOf(a) === opens));
          const note = search.noteOn(m);
          if (!there.length && !note) continue;
          if (machines.length > 1) list.push({ label: m ? hostLabel(m) : "This computer", separator: true });
          list.push(...there);
          if (note) list.push({ label: note });
        }
        return [...list, { label: "", separator: true }, { label: `$(add) ${ADD_AGENT}`, add: true }];
      };
      const same = (a: Item, b: Item) => a.label === b.label && a.offer?.id === b.offer?.id && a.offer?.machine === b.offer?.machine && a.claude?.group === b.claude?.group;
      const picked = await this.livePick(search, { ...(here?.title ? { title: here.title } : {}), placeHolder: "New chat with…" }, items, same, () => false, (i) => !!(i.claude || i.offer || i.add), { start: (i) => !!opens && idOf(i) === opens });
      if (picked === "over" || !picked) return null;
      if (picked.claude) return { claude: picked.claude, alone: false };
      if (picked.offer && here) await this.start(search, picked.offer, here.folder.path, "", settings.startsWith(agentKeyOf(picked.offer.agent)), here.draft);
      else if (picked.offer) await this.onGroup(picked.offer.agent, picked.offer.machine);
      else await this.p.addAgent(here?.machine || undefined);
      return null;
    } finally {
      search.stop();
    }
  }

  // VS Code's New chat with an agent on one machine: where it starts there
  async onGroup(agent: AcpAgentId, host: string, task?: string): Promise<void> {
    const search = this.search({ agent, host, alone: true });
    try {
      await this.where(search, agent, task);
    } finally {
      search.stop();
    }
  }

  // VS Code's Add Agent…: the agents (the featured ones first), a model server, one more Claude account. An agent
  // picked is added, then listed on each machine with what's left to do there (its ways in, Sign In…) and, where it's
  // ready, the folders a chat with it can start in
  async addAgent(): Promise<void> {
    const { FEATURED, registryAgents } = require("./acp/registry") as typeof import("./acp/registry");
    const { acpId } = require("../agents") as typeof import("../agents");
    const added = settingsOf(this.p.host).agents();
    type Item = PickItem & { id?: string; server?: true; account?: true };
    const row = (a: { id: string; name: string; description: string }): Item =>
      ({ label: a.name, description: added[a.id] === true ? "Added" : shortLine(a.description, 100), id: a.id });
    const all = registryAgents();
    const picked = await this.p.host.pick<Item>([
      ...all.filter((a) => FEATURED.includes(a.id)).map(row),
      { label: "", separator: true },
      { label: "$(server) Model Server…", description: "Your own address and key", server: true },
      { label: "$(account) Claude Account…", description: "One more sign-in", account: true },
      { label: "More agents", separator: true },
      ...all.filter((a) => !FEATURED.includes(a.id)).map(row),
    ], { title: "Add Agent", placeHolder: "Search all agents", matchOnDescription: true });
    if (picked?.server) return this.p.addServer();
    if (picked?.account) return this.p.addAccount();
    if (!picked?.id) return;
    if (added[picked.id] !== true) await setAdded(this.p.host, picked.id, true);
    const agent = acpId(picked.id);
    const search = this.search({ agent, alone: true });
    try {
      await search.heard("", this.p.lookMs());
      if (!this.p.disposed()) await this.where(search, agent, undefined, `Add ${search.nameOf(agent)}`);
    } finally {
      search.stop();
    }
  }

  // VS Code's New Chat… with another coding agent: where it starts, under each machine it's offered on: its folders
  // where it's ready (folders: those this window has open, Claude's recent ones there) and a folder of your own, Sign
  // In… where it wants one, Checking… while that machine is checked; filled in as machines answer. A task to start
  // with first, if you like (asked, then this list again with it). Nothing to pick there, and nothing more to come:
  // said why instead (Sign In… where it wants one)
  private async where(search: AgentSearch, agent: AcpAgentId, task?: string, title?: string): Promise<void> {
    if (!search.knows(agent)) return this.p.fail("Talpy Den doesn't know that agent.");
    const name = search.nameOf(agent);
    // (its machines in their order, this computer first, whichever answered first: the list is made again each time)
    const mine = () => search.offers().filter((o) => o.id === agent).sort((a, b) => search.machines.indexOf(a.machine) - search.machines.indexOf(b.machine));
    const over = () => !mine().some((o) => o.ready || o.looking || !!o.setup);
    if (over()) return this.whyNot(search, agent);
    type Where = PickItem & { go?: "task" | "options" | "start" | "signIn" | "install" | "page" | "runner" | "check"; offer?: AgentOffer; folder?: string; choose?: "dialog" | "type" };
    const items = () => {
      const list: Where[] = [];
      if (task === undefined && mine().some((o) => o.ready))
        list.push({ label: "$(sparkle) Start with a Task…", description: "say what it should do: it starts right away", go: "task" });
      const first = mine().find((o) => o.ready);
      const known = first && this.optionsOf(search, first);
      if (first && known && (known.models.length || known.efforts.length || known.modes.length))
        list.push({ label: `$(settings-gear) ${this.startsText(agent, known)}`, description: "what it starts with: change…", go: "options", offer: first });
      for (const o of mine()) {
        if (!o.ready && !o.signIn && !o.looking && !o.setup) continue;
        list.push({ label: o.machine ? hostLabel(o.machine) : "This computer", separator: true });
        // (checked still: said on a line that can't be picked)
        if (o.looking) list.push({ label: o.why });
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
      title: task ? `“${task.length > 60 ? task.slice(0, 59) + "…" : task}” with ${name}` : title,
      placeHolder: task ? "Start it in…" : `New chat with ${name} in…`,
    }, items, same, over, (i) => !!i.go && !inPlace(i), { leave: (i) => !i.go && !!i.offer, aim: (i) => !!i.go });
    if (pick === "over") return this.whyNot(search, agent);
    const o = pick?.offer;
    if (pick?.go === "options" && o) {
      await this.pickStartsWith(agent, name, this.optionsOf(search, o));
      return this.where(search, agent, task, title);
    }
    if (pick?.go === "task") {
      const text = await this.p.host.input({
        title: `New chat with ${name}`,
        prompt: `What should ${taskWho(agent, name)} do? The chat starts with it.`,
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
    return this.start(search, o, folder, task ?? "", settingsOf(this.p.host).startsWith(agentKeyOf(agent)));
  }

  // The words of what an agent's new chats start with: "Qwen3 Coder · High effort · Default mode" (what it offers)
  private startsText(agent: AcpAgentId, o: AgentOptions): string {
    const set = settingsOf(this.p.host).startsWith(agentKeyOf(agent));
    return (["model", "effort", "mode"] as const).filter((k) => listOf(o, k).length || set[k]).map((k) => choiceText(k, o, set[k])).join(" · ");
  }

  // What an agent's new chats start with, one after the other (what it offers), kept for the next ones
  async pickStartsWith(agent: AcpAgentId, name: string, o: AgentOptions): Promise<void> {
    const key = agentKeyOf(agent);
    for (const kind of ["model", "effort", "mode"] as const) {
      if (!listOf(o, kind).length) continue;
      const value = await this.pickOption(key, name, kind, o);
      if (value === undefined) return;
      await setStartsWith(this.p.host, key, kind, value);
    }
  }

  // One of an agent's models (the starred ones first), efforts or modes picked; undefined: Escape
  private async pickOption(key: string, name: string, kind: OptionKind, o: AgentOptions): Promise<string | undefined> {
    const settings = settingsOf(this.p.host);
    const now = settings.startsWith(key)[kind];
    const words = { model: "the model", effort: "the reasoning effort", mode: "the permission mode" }[kind];
    const rows = modelRows(menuChoices(kind, o, now), kind === "model" ? settings.starredModels(key) : [], now);
    const item = (r: (typeof rows.others)[number]) => ({ label: r.label, description: [r.isDefault ? "now" : "", r.detail ?? ""].filter(Boolean).join(" · "), value: r.value });
    type Item = PickItem & { value?: string };
    const items: Item[] = rows.starred.length
      ? [{ label: "Starred", separator: true }, ...rows.starred.map(item), { label: "All models", separator: true }, ...rows.others.map(item)] : rows.others.map(item);
    return (await this.p.host.pick<Item>(items, { title: `New chats with ${name} start with ${words}…`, matchOnDescription: true }))?.value;
  }

  // An agent's models starred, or not any more: those ticked; last, those starred that it doesn't offer any more
  async pickStarred(agent: AcpAgentId | typeof CLAUDE_CODE.id, name: string, models: AgentOptions["models"]): Promise<void> {
    const key = agentKeyOf(agent);
    const starred = settingsOf(this.p.host).starredModels(key);
    const offered = models.filter((m) => m.value);
    const all = [...offered.map(({ value, label }) => ({ value, label })), ...goneOf(starred, offered).map((value) => ({ value, label: value, ...(offered.length ? { description: NOT_OFFERED } : {}) }))];
    const picked = await this.p.host.pickMany(all.map((m) => ({ ...m, picked: starred.includes(m.value) })),
      { title: `Starred models of ${name}`, placeHolder: "Starred models are listed first" });
    if (!picked) return;
    const now = new Set(picked.map((x) => x.value));
    for (const m of all) if (now.has(m.value) !== starred.includes(m.value)) await setStarred(this.p.host, key, m.value, now.has(m.value));
  }

  // What an agent offers where it's offered: what it last said there, and goose's own: the models of a local Ollama
  optionsOf(search: AgentSearch, o: AgentOffer, kept = this.options(), all = kept.all()): AgentOptions {
    const own = kept.of(o.machine, o.agent, all);
    const local = search.offers().filter((x) => x.agent === o.agent && x.machine === o.machine && x.id.startsWith(`${o.agent}${LOCAL}`) && x.ready)
      .map((x) => ({ value: x.id.slice(o.agent.length + 1), label: x.id.slice(`${o.agent}${LOCAL}`.length), detail: "Ollama" }));
    return local.length ? { ...own, models: [...own.models, ...local] } : own;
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
  async setUp(search: AgentSearch, o: AgentOffer, act: NewChatSetupAct, said = true): Promise<void> {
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

  // Why an agent can't start (on: on that machine): where it isn't installed and which machines didn't answer, with Add
  // Agent…; one that wants a sign-in, with its Sign In…
  async whyNot(search: AgentSearch, agent: AcpAgentId, on?: string): Promise<void> {
    const o = search.offers().find((x) => x.id === agent && x.signIn && (on === undefined || x.machine === on));
    if (o) return this.signInFirst(o);
    const said = await this.p.host.message("info", noLinks(on === undefined ? search.missingText(agent) : search.whyNotOn(agent, on)), {}, ADD_AGENT);
    if (said === ADD_AGENT) await this.p.addAgent(on || undefined);
  }

  // "Sign in to Gemini CLI on lab first.", with its Sign In… there
  private async signInFirst(o: AgentOffer): Promise<void> {
    const said = await this.p.host.message("info", noLinks(`Sign in to ${o.name}${o.machine ? ` ${hostWhere(o.machine)}` : ""} first.`), {}, SIGN_IN);
    if (said === SIGN_IN) await this.signInThere(o);
  }

  // A pick list kept up to date as the search's machines answer: its items again each time, the cursor kept on the
  // one it was on (same: the same item, a new object; cursor: where it's on none or on one it leaves, it goes to the
  // first it aims at, once there's one; start: on the first of these, also as it comes in, until you move it), busy till
  // every machine answered. The item accepted (one pickable: others leave the list open), undefined when it's hidden, or
  // "over" once over() (nothing left to pick: it hides, its caller says why)
  private livePick<T extends PickItem>(search: AgentSearch, options: { title?: string; placeHolder: string }, items: () => T[],
                                       same: (a: T, b: T) => boolean, over: () => boolean, pickable: (item: T) => boolean = () => true,
                                       cursor: { leave?: (item: T) => boolean; aim?: (item: T) => boolean; start?: (item: T) => boolean } = {}): Promise<T | "over" | undefined> {
    const qp = this.p.host.quickPick<T>(options);
    qp.keepScrollPosition = true;
    let heard: Disposable | undefined;
    return new Promise<T | "over" | undefined>((resolve) => {
      let ended = false;
      let put: T | undefined; // (where it's on by itself)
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
        const moved = !!was && !!put && !same(was, put);
        const to = (cursor.start && !moved ? list.find(cursor.start) : undefined) ?? (cursor.aim && (!on || cursor.leave?.(on)) ? list.find(cursor.aim) : undefined);
        if (to ?? on) qp.activeItems = [(to ?? on)!];
        if (!moved) put = to ?? on ?? list.find((i) => !i.separator);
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

  // The agents of the dialog's list, as the search has them now: each where it's ready, on its machine; asked: the one
  // New chat was asked for there, ready or not (why not yet, or why it can't). first: a folder a project named, first on
  // its machine
  entries(search: AgentSearch, first?: { host: string; folder: Project }, asked?: { agent: AcpAgentId; machine: string }): NewChatEntry[] {
    const settings = settingsOf(this.p.host);
    const kept = this.options();
    const all = kept.all();
    return search.offers().filter((o) => o.id === o.agent && (o.ready || (o.agent === asked?.agent && o.machine === asked.machine))).map((o) => {
      const key = agentKeyOf(o.agent);
      return {
        id: entryId(o.machine, o.id), agent: o.agent, name: o.name, machine: o.machine, isDefault: settings.newChatAgent() === key,
        ...(o.command ? { command: commandShown(o.command) } : {}), ...(o.ready ? {} : o.looking ? { problem: o.why, pending: true as const } : { problem: search.whyNotOn(o.id, o.machine) }),
        account: this.accountOf(o.machine, first?.host === o.machine ? first.folder : undefined),
        options: this.optionsOf(search, o, kept, all), starts: settings.startsWith(key), starred: settings.starredModels(key),
      };
    });
  }

  // A machine's folders as an entry offers them, in Talpy Chat alone, now alone
  private accountOf(machine: string, first?: Project): NewChatAccount {
    const { folders, open, homeDir: known, canBrowse } = this.folders(machine);
    const atHome = !!first?.path && (first.short === "~" || first.path === known);
    const homeDir = known || (atHome ? first.path : "");
    const shown = (path: string, short: string, note = ""): NewChatFolder => ({ path, short, talpy: "", background: false, ...(note ? { note } : {}) });
    const listed = first?.path && !atHome ? [first, ...folders.filter((f) => f.path !== first.path)] : folders;
    return {
      folders: listed.map((f) => shown(f.path, f.short, open.includes(f.path) ? "open here" : "")),
      home: homeDir ? shown(homeDir, "~") : null, ...(atHome ? { opensHome: true as const } : {}),
      other: canBrowse ? "choose" : "type",
      homeDir, otherTalpy: "", otherBackground: false,
      places: [{ place: "talpy", hint: "It starts now, Talpy Chat open on it", task: "It starts now with the task, Talpy Chat open on it" }],
      off: [], needsTask: "", limit: "", later: false,
    };
  }

  // The dialog's answer for an agent: its chat started there, in the folder picked, with the task and what was picked to
  // start with
  async answered(search: AgentSearch, entry: NewChatEntry, answer: NewChatAnswer, text: string): Promise<void> {
    const o = search.offers().find((x) => x.id === entry.agent && x.machine === entry.machine);
    if (!o?.ready) return this.whyNot(search, entry.agent as AcpAgentId, entry.machine);
    const cwd = folderPath(entry.account, answer.folder);
    return cwd ? this.start(search, o, cwd, text, answer) : this.p.fail("Choose the folder it starts in first.");
  }

  // An agent's open chat as Continue with… sums it up (shared/continueWith.ts), from what its agent said here; null: it
  // isn't open now
  chatSoFar(chat: ChatRef): (Omit<ContinuedChat, "who"> & { cwd: string }) | null {
    const id = chat.chatId || chat.sessionId;
    const { machineKey } = require("./acp/machine") as typeof import("./acp/machine");
    const c = this.p.agentsIfMade()?.chats().find((x) => x.agent === chat.profileDir && x.chatId === id && machineKey(x.machine) === (chat.host ?? "") && x.state.state !== "closed");
    if (!c) return null;
    const { changedFiles, toPaneItems } = require("./acp/items") as typeof import("./acp/items");
    const { EARLIER } = require("./acp/chat") as typeof import("./acp/chat");
    const { fileLabel } = require("./acp/status") as typeof import("./acp/status");
    const s = c.state;
    const items = toPaneItems(s, "");
    return {
      name: chat.name, items, more: items.some((it) => it.kind === "note" && it.text === EARLIER), cwd: s.cwd,
      tasks: s.plan.map((p) => ({ subject: p.content, status: p.status })), files: [...changedFiles(s)].map((f) => fileLabel(f, s.cwd, null)),
      state: s.state === "working" || s.state === "waiting" ? "working" : s.stoppedWhy || s.ended === "error" ? "stopped" : "",
    };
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
  // w: the model, effort and mode it starts with (goose's of a local Ollama: that model's own launch, or it doesn't start)
  // draft: a text for its reply box, not sent
  private async start(search: AgentSearch, o: AgentOffer, cwd: string, task: string, w: StartsWith, draft?: string): Promise<void> {
    if (!this.p.talpyChat()) return void this.p.host.message("info", TALPY_CHAT_ONLY);
    // (why nothing started, and that the message it was to start with is still there)
    const not = (why: string) => (task && task === this.p.task.get() ? `${why}${/[.!?…]$/.test(why) ? "" : "."} Your message is kept for the next New chat.` : why);
    const local = o.agent === "acp:goose" && w.model.startsWith(LOCAL.slice(1)) ? await search.ollamaOffer(o, w.model.slice(LOCAL.length - 1)) : undefined;
    if (typeof local === "string") return this.p.fail(not(`${o.name} wasn't started: ${local}`));
    const starts: StartsWith = { model: local ? "" : w.model, effort: w.effort, mode: w.mode };
    const launch = (local ?? o).launch;
    if (!launch) return this.p.fail(not(`${o.name} isn't installed ${o.machine ? hostWhere(o.machine) : "on this computer"}.`));
    if (launch.kind === "own" && !(await this.commandAllowed(o, launch.argv[0] ?? ""))) return;
    if (this.p.disposed()) return;
    const acp = this.p.agents();
    if (!acp) return this.p.fail(not(AGENTS_GONE));
    const { machineOf } = require("./acp/machine") as typeof import("./acp/machine");
    const { serverIdOf } = require("./acp/opencode") as typeof import("./acp/opencode");
    // (a model server's agent: this window's servers, as its settings list them now, which its offer came from)
    const servers = serverIdOf(o.agent) ? settingsOf(this.p.host).modelServers() : undefined;
    const r = await this.p.host.progress({ where: "window", title: `Starting ${o.name}…` },
      () => acp.start({ machine: machineOf(o.machine), agent: o.agent, cwd, launch, with: starts, ...(task ? { text: task } : {}), ...(servers ? { servers } : {}),
                        client: this.p.host.environment.client }));
    if (this.p.disposed()) return;
    if (!r.ok) {
      if (!r.signIn?.length) return this.p.failSaying(not(r.message), `Couldn't start a chat with ${o.name}.`);
      if ((await this.p.host.message("warning", noLinks(not(r.message)), {}, SIGN_IN)) === SIGN_IN) await this.signInWith(o, r.signIn);
      return;
    }
    const chat = this.p.talpyChat() ? acp.chat(r.key) : undefined;
    // (it started with it; a first message that wasn't sent is in the chat's reply box, or, with no chat to show, kept for
    // the next New chat, and said)
    const where = chat ? "It's in the reply box." : "It's kept for the next New chat.";
    if (r.unsent) this.p.fail(`Your message wasn't sent. ${r.unsent} ${where}`);
    if (task && task === this.p.task.get() && (chat || !(r.held || r.unsent))) this.p.task.set("");
    if (r.held) {
      const why = this.missedText(this.optionsOf(search, o), starts, r.missed ?? [], r.refused ?? []);
      void this.p.host.message("info", noLinks(`${o.name} ${why}, so your message wasn't sent. ${where}`));
    } else if (r.missed?.length) {
      const what = wordList(r.missed.map((k) => ({ model: "model", effort: "reasoning effort", mode: "permission mode" })[k]));
      void this.p.host.message("info", noLinks(`${o.name} didn't take the ${what} picked. The chat started with its own default.`));
    }
    if (!chat) return;
    const { sessionOf } = require("./acp/status") as typeof import("./acp/status");
    this.p.openChat(chatRefOf(sessionOf(chat, Date.now()), o.machine || undefined), r.held || r.unsent ? task : draft);
  }

  // Why a first message was held back: "has no plan mode here", "didn't take the flash model" (an effort it didn't start
  // with is said along)
  private missedText(o: AgentOptions, starts: StartsWith, missed: readonly OptionKind[], refused: readonly OptionKind[]): string {
    const words = (kind: OptionKind) => {
      const label = shortLine(choiceText(kind, o, starts[kind]), 80);
      const low = label[0].toLowerCase() + label.slice(1);
      return kind === "model" ? `${label} model` : kind === "effort" ? `${low} effort` : low + (/\bmode$/i.test(label) ? "" : " mode");
    };
    const none = missed.filter((k) => !refused.includes(k)).map((k) => `no ${words(k)}`);
    const not = missed.filter((k) => refused.includes(k)).map((k) => (k === "mode" ? words(k) : `the ${words(k)}`));
    return [none.length ? `has ${wordList(none)} here` : "", not.length ? `didn't take ${wordList(not)}` : ""].filter(Boolean).join(" and ");
  }

  // Whether the agent's command found at path may start: yes unless it may be another program (askFirst: a name other
  // programs use too, or a folder agents aren't installed in) and you haven't said yes to it there; else asked now,
  // your yes kept (consent.ts)
  private async commandAllowed(o: AgentOffer, path: string): Promise<boolean> {
    const { askFirst, askWhy } = require("./acp/find") as typeof import("./acp/find");
    const { consentIdOf, serverIdOf } = require("./acp/opencode") as typeof import("./acp/opencode");
    const { machineOf } = require("./acp/machine") as typeof import("./acp/machine");
    const id = consentIdOf(o.agent);
    const consent = this.consent();
    if (!askFirst(path, machineOf(o.machine), this.p.env()) || consent.commandAllowed(id, path)) return true;
    // (a model server's agent runs OpenCode: that's the program the command must be)
    const program = serverIdOf(o.agent) ? "OpenCode" : o.name;
    const q = commandQuestion(o.name, program, commandShown(path), o.machine ? hostWhere(o.machine) : "", askWhy(path));
    const said = await this.p.host.message("warning", noLinks(q.text), { modal: true, detail: noLinks(q.detail) }, START);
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
