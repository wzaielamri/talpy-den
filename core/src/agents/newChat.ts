// The other agents in New Chat…, beside Claude (actions.ts newChatInDialog). It has one list: each Claude account, then
// each agent you added (talpyDen.agents) and each of your model servers, on every machine ("" this computer, else an SSH
// host or a container: acp/offers.ts) where a chat with it can start now: it's installed there and signed in. Add Agent…
// is where one gets ready (agentsPage.ts).
// The agents are looked for as New Chat… opens, never before (added() gives their names alone, for Talpy Chat's empty view
// in VS Code): their code (acp/*) is loaded then, so a window that needs neither loads none of it. This computer's answer
// is waited for, LOOK_HERE_MS at most, before New Chat… shows; each host's and container's is told as it comes, never
// waited for.

import * as os from "node:os";
import { agentKeyOf, type AcpAgentId } from "../agents";
import type { Dashboard } from "../dashboard";
import { homeThere, recentFolders, tildeFolder, windowFolders } from "../folders";
import type { HostServices } from "../host";
import { noLinks } from "../notify";
import { settingsOf } from "../settings";
import { choiceText, type AgentOptions, type OptionKind, type StartsWith } from "../shared/agentOptions";
import { allGroups, chatRefOf, claudeGroups, hostWhere, shortLine, showControls, wordList } from "../shared/model";
import {
  AGENTS_GONE, commandQuestion, entryId, folderPath, TALPY_CHAT_ONLY, type NewChatAccount, type NewChatAnswer, type NewChatEntry, type NewChatFolder,
} from "../shared/newChat";
import type { ContinuedChat } from "../shared/continueWith";
import type { ChatRef, Group, Project } from "../shared/types";
import { modelsUsed } from "./choices";
import type { AuthAction } from "./acp/auth";
import type { AcpHost } from "./acp/host";
import type { Consent } from "./acp/consent";
import type { KeptOptions } from "./acp/options";
import type { AgentOffer, AgentSearch, SearchDeps } from "./acp/offers";
import type { Backend } from "./claudeCode/backend";

// (this computer's answer, at most this long before New Chat… shows: what it finds then decides it)
export const LOOK_HERE_MS = 150;
// (a chat to start at once, with an agent not known to be there: its machine's answer, at most this long, then New Chat…)
export const LOOK_AT_ONCE_MS = 5000;

// LOOK_HERE_MS, unless the environment says (TALPY_DEN_AGENT_LOOK_MS: a test's own, for one that must never miss it)
export function lookHereMs(env: Readonly<NodeJS.ProcessEnv>): number {
  const ms = Number(env.TALPY_DEN_AGENT_LOOK_MS);
  return Number.isFinite(ms) && ms > 0 ? ms : LOOK_HERE_MS;
}
const SIGN_IN = "Sign In…";
const ADD_AGENT = "Add Agent…";

// What New Chat… with an agent asks of the actions: the window, the dashboard, the backend; the agents' host (made at
// agents()' call: a start, a sign-in; agentsIfMade: once made, never making it); where an agent's command is looked
// for here (env) and how a machine is searched (find: findAgents, unless a test's own); Talpy Den's state folder, where your yeses to commands are kept
// (stateDir); Talpy Chat (talpyChat: it's in this window; openChat: on a chat, draft: that text in its reply box,
// unsent); a failure said (failSaying: logged in other words); an agent's sign-in run; Add Agent…, on a machine; the
// task typed and not yet started (task)
export interface AgentChatPorts {
  host: HostServices;
  dash: Dashboard;
  backend: Backend;
  agents(): AcpHost | undefined;
  agentsIfMade(): AcpHost | undefined;
  env(): Readonly<NodeJS.ProcessEnv>;
  find(): SearchDeps["find"];
  ollama?(url: string): Promise<{ url: string; models: string[] } | null>; // (a test's own local Ollama)
  stateDir(): string;
  disposed(): boolean;
  talpyChat(): boolean;
  openChat(chat: ChatRef, draft?: string): void;
  fail(message: string): void;
  failSaying(message: string, logged: string): void;
  signIn(agent: AcpAgentId, methodId: string, host?: string): Promise<unknown>;
  addAgent(host?: string): Promise<void>;
  task: { get(): string; set(text: string): void };
}

// A Claude account New Chat… lists: its name there ("Claude (work)"), whether New Chat starts with it on its machine, and
// whether it's the default account there (whichever agent New Chat starts with)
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

  // The agents you added and your model servers, by the names the search has them: nothing looked for
  added(): { agent: AcpAgentId; name: string }[] {
    const settings = settingsOf(this.p.host);
    const servers = settings.modelServers();
    const { agentInfo } = require("./info") as typeof import("./info");
    const { serverAgentId, serverAgentName } = require("./acp/opencode") as typeof import("./acp/opencode");
    return [...offersCode().offeredAgents(settings.agents()).map((agent) => ({ agent, name: agentInfo(agent).name })),
      ...servers.map((s) => ({ agent: serverAgentId(s.id), name: serverAgentName(s) }))];
  }

  // A search for other coding agents, started now (its code loaded now), on this computer and each host or container
  // that answers (on: that machine alone): those you added, each listed where it can start; ready unless it said it
  // wants a sign-in there. asked: the agent New Chat was asked for on a machine (that agent listed there too, why not
  // where it can't start). An agent can start where its own command is found, where your yes covers its npx or uvx
  // launch and that runner is found, and here with your own command (talpyDen.agentCommands)
  search(asked?: { agent: AcpAgentId; machine: string }, on?: string): AgentSearch {
    const code = offersCode();
    const agents = code.offeredAgents(settingsOf(this.p.host).agents(), asked?.agent);
    // (the machine asked for too, whether or not it answered the dashboard)
    const machines = on !== undefined ? [on] : [...new Set(["", ...this.p.dash.answeringHosts(), ...(asked ? [asked.machine] : [])])];
    const custom = settingsOf(this.p.host).agentCommands();
    const consent = this.consent();
    // (your model servers, each an agent through OpenCode; Goose with a local Ollama's models, once Goose is found here)
    const servers = settingsOf(this.p.host).modelServers();
    const { nameServerAgents } = require("./info") as typeof import("./info");
    nameServerAgents(servers);
    const ollamaAt = settingsOf(this.p.host).localModels().ollama;
    return new code.AgentSearch(agents, asked, machines, {
      env: this.p.env(),
      backendJson: (argv, ms) => this.p.backend.helperJson(argv, ms),
      signedOut: (m, agent) => this.p.agentsIfMade()?.authState(m, agent).signedIn === false,
      find: this.p.find(),
      custom: (id) => (Object.hasOwn(custom, id) ? custom[id] : undefined),
      allowed: (a, launch) => consent.allowed(a.id, a.version, launch.kind, Object.keys(launch.env)),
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

  // What an agent offers where it's offered: what it last said there, and goose's own: the models of a local Ollama
  optionsOf(search: AgentSearch, o: AgentOffer, kept = this.options(), all = kept.all()): AgentOptions {
    const own = kept.of(o.machine, o.agent, all);
    const local = search.offers().filter((x) => x.agent === o.agent && x.machine === o.machine && x.id.startsWith(`${o.agent}${LOCAL}`) && x.ready)
      .map((x) => ({ value: x.id.slice(o.agent.length + 1), label: x.id.slice(`${o.agent}${LOCAL}`.length), detail: "Ollama" }));
    return local.length ? { ...own, models: [...own.models, ...local] } : own;
  }

  // Why an agent can't start on a machine, with Add Agent…; one that wants a sign-in, with its Sign In…
  async whyNot(search: AgentSearch, agent: AcpAgentId, machine: string): Promise<void> {
    const o = search.offers().find((x) => x.id === agent && x.signIn && x.machine === machine);
    if (o) return this.signInFirst(o);
    const said = await this.p.host.message("info", noLinks(search.whyNotOn(agent, machine)), {}, ADD_AGENT);
    if (said === ADD_AGENT) await this.p.addAgent(machine || undefined);
  }

  // "Sign in to Gemini CLI on lab first.", with its Sign In… there
  private async signInFirst(o: AgentOffer): Promise<void> {
    const said = await this.p.host.message("info", noLinks(`Sign in to ${o.name}${o.machine ? ` ${hostWhere(o.machine)}` : ""} first.`), {}, SIGN_IN);
    if (said === SIGN_IN) await this.signInThere(o);
  }

  // ---------------------------------------------------------------- New Chat's dialog

  // The agents of the dialog's list, as the search has them now: each where it's ready, on its machine; asked: the one
  // New Chat was asked for there, ready or not (why not yet, or why it can't). first: a folder a project named, first on
  // its machine
  entries(search: AgentSearch, first?: { host: string; folder: Project }, asked?: { agent: AcpAgentId; machine: string }): NewChatEntry[] {
    const settings = settingsOf(this.p.host);
    const kept = this.options();
    const all = kept.all();
    const folders = new Map<string, NewChatAccount>(); // (the same for every agent on a machine: read once)
    const accountOn = (machine: string): NewChatAccount => folders.get(machine)
      ?? folders.set(machine, this.accountOf(machine, first?.host === machine ? first.folder : undefined)).get(machine)!;
    return search.offers().filter((o) => o.id === o.agent && (o.ready || (o.agent === asked?.agent && o.machine === asked.machine))).map((o) => {
      const key = agentKeyOf(o.agent);
      const options = this.optionsOf(search, o, kept, all);
      return {
        id: entryId(o.machine, o.id), agent: o.agent, name: o.name, machine: o.machine, isDefault: settings.newChatAgent() === key,
        ...(o.command ? { command: commandShown(o.command) } : {}), ...(o.ready ? {} : o.looking ? { problem: o.why, pending: true as const } : { problem: search.whyNotOn(o.id, o.machine) }),
        account: accountOn(o.machine),
        options, starts: kept.startsOn(o.machine, o.agent, settings.startsWith(key), options, all), starred: settings.starredModels(key), recent: modelsUsed(this.p.host, key),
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

  // An agent's open chat as Continue With… sums it up (shared/continueWith.ts), from what its agent said here; null: it
  // isn't open now, or still opening (its history may be coming)
  chatSoFar(chat: ChatRef): (ContinuedChat & { cwd: string }) | null {
    const id = chat.chatId || chat.sessionId;
    const { machineKey } = require("./acp/machine") as typeof import("./acp/machine");
    const c = this.p.agentsIfMade()?.chats().find((x) => x.agent === chat.profileDir && x.chatId === id && machineKey(x.machine) === (chat.host ?? "") && x.state.state !== "closed" && x.state.state !== "starting");
    if (!c) return null;
    const { changedFiles, toPaneItems } = require("./acp/items") as typeof import("./acp/items");
    const { EARLIER } = require("./acp/chat") as typeof import("./acp/chat");
    const { fileLabel } = require("./acp/status") as typeof import("./acp/status");
    const { agentInfo } = require("./info") as typeof import("./info");
    const s = c.state;
    const items = toPaneItems(s, "");
    return {
      name: chat.name, who: agentInfo(c.agent).name, items, more: items.some((it) => it.kind === "note" && it.text === EARLIER), cwd: s.cwd,
      tasks: s.plan.map((p) => ({ subject: p.content, status: p.status })), files: [...changedFiles(s)].map((f) => fileLabel(f, s.cwd, null)),
      state: s.state === "working" || s.state === "waiting" ? "working" : s.stoppedWhy || s.ended === "error" ? "stopped" : "",
    };
  }

  // Whether a chat's agent said it can't give an earlier chat's messages: opened again, only what's said since is here
  givesNoHistory(chat: ChatRef): boolean {
    const { machineOf } = require("./acp/machine") as typeof import("./acp/machine");
    return this.p.agentsIfMade()?.givesHistory(machineOf(chat.host ?? ""), chat.profileDir as AcpAgentId) === false;
  }

  // A machine's folders for another agent's new chat: those this window has open there, then the recent ones of every
  // agent there, Claude too, the home folder apart (homeDir: "" where it isn't known); canBrowse: a folder there can be
  // chosen in the folder dialog (else typed)
  private folders(machine: string): { folders: Project[]; open: string[]; homeDir: string; canBrowse: boolean } {
    const state = this.p.dash.state();
    const host = machine || undefined;
    const groups = claudeGroups(allGroups(state.status, state.hosts)).filter((g) => (g.host ?? "") === machine);
    const homeDir = host ? homeThere(state.hosts.find((h) => h.name === host)?.result, groups) : os.homedir();
    const open = windowFolders(this.p.host.workspaceFolders(), host, this.p.dash.currentHost).map((f) => f.path);
    const recent = recentFolders([...groups.flatMap((g) => g.projects ?? []), ...this.p.dash.agentFolders(machine)], homeDir);
    const folders = [...open.map((path) => ({ path, short: tildeFolder(path, homeDir) })).filter((f) => f.short !== "~"), ...recent.filter((f) => !open.includes(f.path))];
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
    const not = (why: string) => (task && task === this.p.task.get() ? `${why}${/[.!?…]$/.test(why) ? "" : "."} Your message is kept for the next New Chat.` : why);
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
    const { fileLinks } = require("./acp/links") as typeof import("./acp/links");
    const files = await fileLinks(task, cwd, o.machine);
    const r = await this.p.host.progress({ where: "window", title: `Starting ${o.name}…` },
      () => acp.start({ machine: machineOf(o.machine), agent: o.agent, cwd, launch, with: starts, ...(task ? { text: task, files } : {}), ...(servers ? { servers } : {}),
                        client: this.p.host.environment.client }));
    if (this.p.disposed()) return;
    if (!r.ok) {
      if (!r.signIn?.length) return this.p.failSaying(not(r.message), `Couldn't start a chat with ${o.name}.`);
      if ((await this.p.host.message("warning", noLinks(not(r.message)), {}, SIGN_IN)) === SIGN_IN) await this.signInWith(o, r.signIn);
      return;
    }
    const chat = this.p.talpyChat() ? acp.chat(r.key) : undefined;
    // (it started with it; a first message that wasn't sent is in the chat's reply box, or, with no chat to show, kept for
    // the next New Chat, and said)
    const where = chat ? "It's in the reply box." : "It's kept for the next New Chat.";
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
