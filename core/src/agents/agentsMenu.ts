// Agents… and Default Agent…, and Add Agent…'s Model Server…, as pick lists and input boxes: VS Code's (its settings
// editor has no page for them; the app's Agents… is its Settings → Agents). Claude first, then the agents you added and
// your model servers, each with the same few acts: Make Default, what its new chats start with, its starred models, its
// sign-in, Remove. Each act is the Agents page's own (agentsPage.ts), so both ask, check and say the same.

import { type AcpAgentId, acpId, CLAUDE_CODE, isAcp, type AgentId } from "../agents";
import type { HostServices, PickItem } from "../host";
import { noLinks } from "../notify";
import { settingsOf } from "../settings";
import { type AgentOptions, choiceText, CLAUDE_OPTIONS, listOf, OPTION_KINDS, type StartsWith } from "../shared/agentOptions";
import { hostLabel, hostWhere } from "../shared/model";
import type { AccountsOn, AgentRow, Group, ServerRow } from "../shared/types";
import type { AgentsAsk, AgentsPage, AgentsTold, ServersAsk, ServersTold } from "./agentsPage";
import { checkUrl } from "./acp/servers";
import { setDefaultAgent } from "./choices";
import { ADD_AGENT, type AgentChats, type ClaudeRow } from "./newChat";

// claude: its accounts, each as New Chat… names it; makeDefaultAccount: one of them made this computer's default;
// accounts: Claude Accounts…; claudeStarts: what Claude's new chats start with, picked
export interface AgentsMenuPorts {
  host: HostServices;
  page: AgentsPage;
  chats: Pick<AgentChats, "pickStartsWith" | "pickStarred">;
  claude(): ClaudeRow[];
  makeDefaultAccount(group: Group): Promise<void>;
  claudeStarts(): Promise<void>;
  accounts(): Promise<void>;
  addAgent(): Promise<void>;
}

interface Listed { agent: AgentId; name: string; options: AgentOptions; row?: AgentRow; server?: ServerRow }
type Item = PickItem & { go?: () => Promise<void> };

export class AgentsMenu {
  constructor(private readonly p: AgentsMenuPorts) {}

  // Claude, the agents you added, your model servers (their models as last listed)
  private listed(): Listed[] {
    const { agents, servers } = this.p.page.now();
    const none: AgentOptions = { models: [], efforts: [], modes: [] };
    return [
      { agent: CLAUDE_CODE.id, name: CLAUDE_CODE.name, options: CLAUDE_OPTIONS },
      ...agents.agents.filter((r) => r.added).map((row) => ({ agent: acpId(row.id), name: row.name, options: row.options ?? none, row })),
      ...agents.servers.map(({ key, name }) => {
        const server = servers.servers.find((s) => s.agent === key);
        return { agent: acpId(key), name, options: server?.options ?? this.p.page.optionsOf(key), ...(server ? { server } : {}) };
      }),
    ];
  }

  /** Agents…: one picked, then what to do with it */
  async open(): Promise<void> {
    const settings = settingsOf(this.p.host);
    const chosen = settings.newChatAgent();
    const list = this.listed();
    const isDefault = (l: Listed) => keyOf(l.agent) === (chosen || CLAUDE_CODE.id);
    const pick = await this.p.host.pick<Item>([
      ...list.map((l) => ({
        label: l.name, description: [isDefault(l) ? "Default" : "", startsText(l.options, settings.startsWith(keyOf(l.agent)))].filter(Boolean).join(" · "),
        go: () => this.one(l, isDefault(l)),
      })),
      { label: "", separator: true },
      { label: `$(add) ${ADD_AGENT}`, go: () => this.p.addAgent() },
    ], { title: "Agents", placeHolder: "Pick an agent to change what it starts with, sign in or out, or remove it" });
    await pick?.go?.();
  }

  private async one(l: Listed, isDefault: boolean): Promise<void> {
    const { host, chats } = this.p;
    const key = keyOf(l.agent);
    const settings = settingsOf(host);
    const other = isAcp(l.agent) ? l.agent : null;
    const known = OPTION_KINDS.some((k) => listOf(l.options, k).length > 0);
    const starred = settings.starredModels(key).length;
    const items: Item[] = [
      ...(isDefault ? [] : [{ label: "$(star-full) Make Default", description: "New chat starts with it", go: () => setDefaultAgent(host, key) }]),
      ...(known || l.server || !other ? [{ label: "$(settings-gear) New Chats Start With…", description: startsText(l.options, settings.startsWith(key)),
        go: async () => (other ? chats.pickStartsWith(other, l.name, await this.optionsNow(l)) : this.p.claudeStarts()) }] : []),
      ...(l.options.models.length || l.server ? [{ label: "$(star-empty) Starred Models…", ...(starred ? { description: `${starred} starred` } : {}),
        go: async () => chats.pickStarred(other ?? CLAUDE_CODE.id, l.name, (await this.optionsNow(l)).models) }] : []),
    ];
    if (!other) items.push({ label: "$(account) Claude Accounts…", description: "sign in or out, add or remove one", go: () => this.p.accounts() });
    else if (l.row) {
      const id = l.row.id;
      const [signIn, signOut] = [this.signsOn("signIn", id), this.signsOn("signOut", id)];
      items.push(...(signIn.length ? [{ label: "$(sign-in) Sign In…", go: () => this.signs("signIn", id, signIn) }] : []),
        ...(signOut.length ? [{ label: "$(sign-out) Sign Out…", go: () => this.signs("signOut", id, signOut) }] : []),
        { label: "$(trash) Remove", description: "New chat stops offering it; the agent itself stays installed", go: () => this.ask({ type: "agentsPage", act: "remove", host: null, agent: id }) });
    } else {
      const server = settings.modelServers().find((s) => key.endsWith(s.id));
      if (server) items.push({ label: "$(edit) Edit…", description: server.url, go: () => this.server({ ...server }) },
        { label: "$(trash) Remove…", go: () => this.askServer({ type: "agentServers", act: "remove", id: server.id }).then((said) => this.say(said)) });
    }
    const pick = await host.pick<Item>(items, { title: l.name });
    await pick?.go?.();
  }

  // (a model server's: its models listed now, where they weren't yet)
  private async optionsNow(l: Listed): Promise<AgentOptions> {
    if (!isAcp(l.agent) || l.options.models.length || l.row) return l.options;
    const key = keyOf(l.agent);
    await this.p.host.progress({ where: "window", title: `Asking ${l.name} for its models…` }, () => this.askServer({ type: "agentServers", act: "load" }));
    const s = this.p.page.now().servers.servers.find((x) => x.agent === key);
    if (s?.problem) void this.p.host.message("warning", noLinks(`${s.name}: ${s.problem}`));
    return s?.options ?? l.options;
  }

  // The machines where Sign In… or Sign Out… fits, as last known there, as the app's Agents page offers them: Sign Out…
  // where it's signed in and can sign out, Sign In… where it isn't signed in or that isn't known
  private signsOn(act: "signIn" | "signOut", agent: string): AccountsOn[] {
    return this.p.page.now().agents.on.filter((o) => {
      const r = this.p.page.now(o.host).agents.agents.find((x) => x.id === agent);
      return act === "signIn" ? r?.signedIn !== true : r?.signedIn === true && r.signOut === true;
    });
  }

  // Sign In… or Sign Out… on the one machine it fits, or on the one picked of them
  private async signs(act: "signIn" | "signOut", agent: string, on: AccountsOn[]): Promise<void> {
    const where = on.length < 2 ? on[0] : await this.p.host.pick(on.map((o) => ({ ...o, description: o.container ? "container" : o.host ? "over ssh" : "" })), { placeHolder: act === "signIn" ? "Sign in on…" : "Sign out on…" });
    if (where) await this.ask({ type: "agentsPage", act, host: where.host, agent }, true);
  }

  // An act of the page's, what it came to said. looked: the machine searched first (whether the agent is there)
  private async ask(ask: AgentsAsk, looked = false): Promise<void> {
    const title = ask.host ? `Checking ${hostLabel(ask.host)}…` : "Checking this computer…";
    if (looked) await this.p.host.progress({ where: "window", title }, () => this.p.page.hear({ type: "agentsPage", act: "load", host: ask.host }, () => undefined));
    let said = "";
    await this.p.page.hear(ask, (told) => void (said = (told as AgentsTold | ServersTold).said ?? ""));
    this.say(said);
  }

  private async askServer(ask: ServersAsk): Promise<string> {
    let said = "";
    await this.p.page.hear(ask, (told) => void (said = (told as ServersTold).said ?? ""));
    return said;
  }

  private say(said: string): void {
    if (said) void this.p.host.message("info", noLinks(said));
  }

  /** Default Agent…: each Claude account (that one made this computer's default too), each agent added, each server */
  async pickDefault(): Promise<void> {
    const chosen = settingsOf(this.p.host).newChatAgent();
    const claude = this.p.claude().filter((c) => !c.group.host);
    const others = this.listed().filter((l) => isAcp(l.agent));
    const pick = await this.p.host.pick<Item>([
      ...(claude.length ? claude.map((c) => ({ label: c.name, description: c.isDefault ? "Default" : c.group.plan ?? "", go: async () => {
        await setDefaultAgent(this.p.host, "");
        if (!c.group.defaultHere) await this.p.makeDefaultAccount(c.group);
      } })) : [{ label: CLAUDE_CODE.name, description: chosen ? "" : "Default", go: () => setDefaultAgent(this.p.host, "") }]),
      ...others.map((l) => ({ label: l.name, description: keyOf(l.agent) === chosen ? "Default" : "", go: () => setDefaultAgent(this.p.host, keyOf(l.agent)) })),
    ], { title: "Default Agent", placeHolder: "New chat starts with…" });
    await pick?.go?.();
  }

  /** A model server added, or one changed (was): its address, its name, its key; then OpenCode, which its chats run
   * through, where this computer has none */
  async server(was?: { id: string; name: string; url: string }): Promise<void> {
    const title = was ? `Edit ${was.name}` : "Add a Model Server";
    const { host } = this.p;
    const url = await host.input({ title: `${title} (1/3)`, prompt: "Its address, as an OpenAI-compatible server gives it", placeHolder: "https://models.example.com/v1", value: was?.url ?? "", ignoreFocusOut: true,
      validateInput: (v) => {
        const checked = v.trim() ? checkUrl(v) : null;
        return checked && !checked.ok ? checked.message : null;
      } });
    if (!url?.trim()) return;
    const name = await host.input({ title: `${title} (2/3)`, prompt: "Its name in New chat", value: was?.name ?? hostOf(url), ignoreFocusOut: true });
    if (name === undefined) return;
    const key = await host.input({ title: `${title} (3/3)`, prompt: was ? "Its API key. Leave it empty to keep the one it has." : "Its API key, kept in your desktop keyring. Leave it empty if it needs none.", password: true, ignoreFocusOut: true });
    if (key === undefined) return;
    const said = await host.progress({ where: "window", title: `${title}…` }, () => this.askServer(was
      ? { type: "agentServers", act: "edit", id: was.id, name, url, key: key || null } : { type: "agentServers", act: "add", name, url, key }));
    if (said) return void host.message("warning", noLinks(said));
    if (was) return;
    const label = name.trim() || hostOf(url);
    await host.progress({ where: "window", title: "Looking for OpenCode…" }, () => this.p.page.hear({ type: "agentsPage", act: "load", host: null }, () => undefined));
    const there = this.p.page.now().agents.opencode;
    if (there.copy || there.own) return void host.message("info", noLinks(`${label} is added. New chat lists it.`));
    const install = "Install Talpy Den's Copy…";
    if ((await host.message("info", noLinks(`${label} is added. Its chats run through OpenCode, which isn't installed on this computer.`), {}, install)) === install)
      await this.install(null);
  }

  // Install Talpy Den's Copy… on a machine: the page's question, then, from your yes on, that it's being installed (a
  // download of some minutes), and what it came to
  private async install(host: string | null): Promise<void> {
    const where = host ? hostWhere(host) : "on this computer";
    if (this.p.page.now(host).agents.opencode.installing) return this.say(`Talpy Den's copy of OpenCode is being installed ${where} already.`);
    let last: AgentsTold | undefined;
    let begun = false;
    let begin = (): void => undefined;
    const started = new Promise<void>((resolve) => (begin = resolve));
    const done = this.p.page.hear({ type: "agentsPage", act: "installOpenCode", host }, (told) => {
      last = told as AgentsTold;
      if (!last.opencode.installing) return;
      begun = true;
      begin();
    });
    await Promise.race([started, done]);
    if (!begun) return;
    await this.p.host.progress({ where: "notification", title: "Installing OpenCode…" }, () => done);
    const wrong = last?.opencode.said || last?.problem;
    if (wrong) return void this.p.host.message("warning", noLinks(wrong));
    this.say(`Talpy Den's copy of OpenCode is installed ${where}. New chat lists your model servers.`);
  }
}

const keyOf = (agent: AgentId): string => (isAcp(agent) ? (agent as AcpAgentId).slice("acp:".length) : agent);

const hostOf = (url: string): string => {
  const checked = checkUrl(url);
  return checked.ok ? new URL(checked.url).host : "";
};

// "Opus · High effort · Default mode", of what it offers or is set to
function startsText(o: AgentOptions, starts: StartsWith): string {
  return OPTION_KINDS.filter((k) => listOf(o, k).length || starts[k]).map((k) => choiceText(k, o, starts[k])).join(" · ");
}
