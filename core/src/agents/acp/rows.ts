// Other coding agents' rows on the dashboard (dashboard.ts: its acpUpdate, withAcp, listAgentChats, agentChatOf,
// recentMore): each machine's agents' groups made from the agents' host's chats, Talpy Den's records of the chats it
// started and each agent's own list of its chats; the agents' groups put after Claude Code's. Made as the dashboard
// first has an agent's chat or record to show (its code is the agents', loaded then: a window that never shows one
// loads none of it)

import * as fs from "node:fs";
import { dirname, join } from "node:path";
import { registryIdOf, type AcpAgentId } from "../../agents";
import { helperEnv, type Backend } from "../claudeCode/backend";
import type { Settings } from "../../settings";
import { countStates, hostLabel, overallState, type RecentMore } from "../../shared/model";
import { storeOf } from "../../shared/oldChats";
import type { ProjectChat } from "../../shared/projects";
import type { FoundChat, Group, HostState, Overlap, RecentChat, Session, Status } from "../../shared/types";
import { Consent, CONSENT_FILE } from "./consent";
import type { AcpChatView, AcpHost, HostEvent } from "./host";
import { chatIdOf } from "./ids";
import { COPILOT, CopilotLimits } from "./copilotLimits";
import { changedFiles } from "./items";
import { machineKey, machineOf } from "./machine";
import { ChatRecords, type ChatRecord } from "./records";
import { listedAgent, serverIdOf } from "./opencode";
import { recordsPath, stateDirOf } from "./recordsPath";
import type { Launch } from "./registry";
import { launchThere } from "./find";
import type { ModelServer } from "./servers";
import { acpGroups, addedAgents, agentMarksOn, agentStarsOn, fileLabel, homeOf, lineOf, listedChats, nameServerGroups, newestListed, rowText, type ListedChat } from "./status";
import { nameServerAgents } from "../info";

const OVERLAP_FILES = 8; // the files a row names per other chat (talpy_den.py's)
export const ACP_LIST_MS = 60000; // an agent's own list of its chats, kept this long before it's asked again

// What the rows ask of the dashboard: its settings, backend and status; the agents' host as the session has it (none
// made here); how an agent starts on a machine (the dashboard's agentLaunch: a test's own); whether a host answers now;
// whether it's gone; its agents' rows made again (acpUpdate)
/** An agent's chat as Talpy Den knows it (AgentRows.chatOf) */
/** started: the folder Talpy Den started it in; not there for one it didn't start, whose folder only its agent says */
export interface KnownChat { sessionId: string; cwd: string; title: string | null; lastAt: number; started?: string }

export interface AgentRowsPorts {
  settings: Settings;
  backend: Backend;
  status(): Status | null;
  peek(): AcpHost | undefined;
  launch(machine: string, agent: AcpAgentId, sessionId?: string): Promise<Launch | null>;
  answers(host: string): boolean;
  disposed(): boolean;
  update(): void;
}

export class AgentRows {
  private records?: ChatRecords; // (the chats Talpy Den started: read once the file is there)
  private rows = new Map<string, string>(); // chat key -> its state and asks as last made (rowWord): a change of them, at once
  private hidden = new Map<string, number>(); // machine -> the agents' rows there you hid, as last made: counted with its hidden chats
  private changed = new Map<string, Map<string, Set<string>>>(); // machine -> the files each chat whose agent runs there changed (by key; none: left out)
  private theirs = new Map<string, Map<string, Overlap[]>>(); // machine -> Claude's rows there (by key) that changed the same files as an agent's chat
  private running = new Set<string>(); // the chats whose agent's process runs, as last made (by key)
  private serverNames = new Map<string, string>(); // (this window's model servers' names as it last drew them: id -> name)
  // "machine|agent" -> what the agent listed of its chats there (its newest, newestListed), as its recent chats
  private listed = new Map<string, { machine: string; agent: AcpAgentId; at: number; listed: ListedChat[]; chats: RecentChat[] }>();

  private readonly copilot: CopilotLimits; // (GitHub Copilot's plan usage on each machine)

  constructor(private readonly p: AgentRowsPorts) {
    this.copilot = new CopilotLimits({
      ask: (m) => p.backend.agentLimits(registryIdOf(COPILOT), m || undefined), minutes: () => p.settings.usageRefreshMinutes(),
      reaches: (m) => !m || (p.settings.sshUsage() !== "none" && p.answers(m)), disposed: () => p.disposed(), update: () => p.update(),
    });
  }

  // Refresh: the plan usage the rows show is asked for again
  refreshLimits(): void {
    this.copilot.refresh();
  }

  // Whether a chat's change makes its row again at once: its state or asks changed (one that changes as it works, its
  // reply as it comes, is made again after a pause)
  atOnce(e: HostEvent, host: AcpHost | undefined): boolean {
    return e.type !== "changed" || rowWord(host?.chat(e.chatKey)) !== (this.rows.get(e.chatKey) ?? "");
  }

  // A host taken off the list: its agents' own lists of their chats go too
  forgetHosts(shown: readonly string[]): void {
    for (const [key, l] of [...this.listed]) if (l.machine && !shown.includes(l.machine)) this.listed.delete(key);
    this.copilot.forgetHosts(shown);
  }

  // Each machine's agents' groups (one with none left out): an agent's while it has a chat or a record there, and on
  // this computer each one you added (set true in talpyDen.agents; a featured one New Chat offers unasked never shows
  // for that)
  made(host: AcpHost | undefined, machines: string[], now: number): Map<string, Group[]> {
    const out = new Map<string, Group[]>();
    const settings = this.p.settings;
    const records = this.recordsOf();
    const chats = host?.chats() ?? [];
    // (a model server's agent's groups named as this window's settings name its server now, from the start, before
    // any New Chat: on its own groups alone, so a window sharing the core that names it otherwise keeps its own; the
    // core's names (a chat's window, a notification) filled from it where they have none yet, and set from it for a
    // server this window has renamed since it last drew)
    const server = (agent: string) => agent.startsWith("acp:server-");
    const servers = records.all().some((r) => server(r.agent)) || chats.some((c) => server(c.agent)) ? settings.modelServers() : null;
    if (servers) {
      nameServerAgents(servers, true);
      const renamed = servers.filter((s) => this.serverNames.has(s.id) && this.serverNames.get(s.id) !== s.name);
      if (renamed.length) nameServerAgents(renamed);
      this.serverNames = new Map(servers.map((s) => [s.id, s.name]));
    }
    const enabled = addedAgents(settings.agents());
    const recentMax = 2 * settings.recentChats(); // (a page more, as Claude's: the status's --recent)
    const status = this.p.status();
    const hidden = new Map<string, number>();
    for (const m of machines) {
      const groups = this.groupsOn(m, chats, records.all(), now, { enabled: m ? [] : enabled, recentMax });
      if (servers) nameServerGroups(groups, servers);
      // (your Hide, by each chat's profile and id: this computer's status lists them, a host's chats' too; the agents' host
      // is told which: a chat only its agent's process has isn't kept for one you hid)
      const rows = groups.flatMap((g) => g.sessions.map((s) => s.key));
      const gone = agentMarksOn(groups, m, status);
      if (gone) hidden.set(m, gone);
      if (gone || this.hidden.has(m)) {
        const shown = new Set(groups.flatMap((g) => g.sessions.map((s) => s.key)));
        host?.hide(m, rows.filter((k) => !shown.has(k)));
      }
      for (const g of groups) if (g.agent === COPILOT) this.copilot.put(g, m, now);
      if (groups.length) out.set(m, groups);
    }
    this.hidden = hidden;
    this.rows = new Map(chats.map((c) => [c.key, rowWord(c)]));
    this.running = new Set(chats.filter((c) => c.process === "running").map((c) => c.key));
    this.changed.clear();
    for (const c of chats) {
      if (!this.running.has(c.key)) continue;
      const files = changedFiles(c.state);
      if (!files.size) continue;
      const m = machineKey(c.machine);
      this.changed.set(m, (this.changed.get(m) ?? new Map<string, Set<string>>()).set(c.key, files));
    }
    return out;
  }

  // Whether a chat whose agent runs on the machine has changed files: its checks then say which each of Claude's
  // chats there changed (--changed-files), for sameFiles
  changing(machine: string): boolean {
    return this.changed.has(machine);
  }

  // The chats changing the same files on a machine, an agent's with another agent's or with one of Claude's (rows: its
  // groups there, as its check told them; files: what each changed, by its row's key): each agent's row's overlaps
  // (groups: as made; talpy_den.py note_overlaps does so among Claude's own), Claude's rows' kept for withAcp
  sameFiles(machine: string, groups: readonly Group[], rows: readonly Group[], files: Readonly<Record<string, string[]>>): void {
    this.theirs.delete(machine);
    const mine = this.changed.get(machine);
    if (!mine) return;
    const home = homeOf(machine);
    const claude = new Map<string, Overlap[]>();
    const agents = groups.flatMap((g) => g.sessions).filter((s) => mine.has(s.key));
    const others = rows.flatMap((g) => g.sessions).filter((s) => files[s.key]?.length);
    const idOf = (s: Session) => s.chatId || s.sessionId;
    const add = (to: Overlap[], row: Session, other: Session, both: string[]): void => {
      if (to.some((o) => o.chatId === idOf(other))) return; // (one listed twice, open on two accounts: once)
      to.push({ key: other.key, name: other.name, sessionId: other.sessionId, chatId: idOf(other), profileDir: other.profileDir, count: both.length,
                files: both.map((f) => fileLabel(f, row.cwd, home)).sort().slice(0, OVERLAP_FILES) });
    };
    agents.forEach((a, i) => {
      for (const b of [...agents.slice(i + 1), ...others]) {
        if (idOf(a) === idOf(b)) continue; // (a Claude chat run as an agent: one chat)
        const ofB = mine.get(b.key);
        const both = [...mine.get(a.key)!].filter((f) => (ofB ? ofB.has(f) : files[b.key].includes(f)));
        if (!both.length) continue;
        add((a.overlaps ??= []), a, b, both);
        if (ofB) add((b.overlaps ??= []), b, a, both);
        else {
          const list = claude.get(b.key) ?? [];
          add(list, b, a, both);
          claude.set(b.key, list);
        }
      }
    });
    if (claude.size) this.theirs.set(machine, claude);
  }

  // Claude's groups on a machine with what sameFiles found of their chats, on copies (as they are, with nothing)
  private withSameFiles(machine: string, groups: Group[]): Group[] {
    const found = this.theirs.get(machine);
    if (!found) return groups;
    return groups.map((g) => (!g.sessions.some((s) => found.has(s.key)) ? g : {
      ...g, sessions: g.sessions.map((s) => (found.has(s.key) ? { ...s, overlaps: [...(s.overlaps ?? []), ...found.get(s.key)!] } : s)),
    }));
  }

  // The chats' record (read once the file is there)
  private recordsOf(): ChatRecords {
    return (this.records ??= new ChatRecords(recordsPath(process.env)));
  }

  // (records, unless there are none yet: their file read only once it's there)
  private recordsIfThere(): ChatRecords | undefined {
    return this.records ?? (fs.existsSync(recordsPath(process.env)) ? this.recordsOf() : undefined);
  }

  // A machine's agents' groups (status.ts acpGroups): what each agent listed there as its recent chats, your stars there
  // (this computer's status lists them, a host's chats' too)
  private groupsOn(m: string, chats: readonly AcpChatView[], records: readonly ChatRecord[], now: number,
                   o: { enabled: readonly AcpAgentId[]; recentMax: number }): Group[] {
    const recents = new Map<AcpAgentId, RecentChat[]>();
    for (const l of this.listed.values()) if (l.machine === m) recents.set(l.agent, l.chats);
    let servers: ModelServer[] | undefined;
    const of = (a: AcpAgentId) => (serverIdOf(a) ? listedAgent(a, stateDirOf(process.env), (servers ??= this.p.settings.modelServers())) : a);
    const host = this.p.peek(), there = machineOf(m);
    const noHistory = (a: AcpAgentId) => host?.givesHistory(there, a) === false;
    return acpGroups(chats, records, recents, m, now, { ...o, of, stars: agentStarsOn(this.p.status(), m), noHistory });
  }

  // The agents' groups after Claude Code's (made: each machine's, as last made), on copies: the checks' answers stay as
  // they came. A host's (or a container's) whose check hasn't answered yet, or doesn't: its agents' chats alone
  // (agentsOnly); one nothing gets to now (a container stopped or gone; a host its check couldn't connect to, unless
  // an agent's own connection there works: one of its chats runs): each group says so, and each row whose agent
  // doesn't run there now (its next message starts it there) unless it says why it stopped. A check that failed
  // otherwise (python3 missing there, say) says nothing of the agents
  withAcp(st: { status: Status | null; hosts: HostState[] }, made: ReadonlyMap<string, Group[]>): { status: Status | null; hosts: HostState[] } {
    const here = made.get("");
    // (the agents' rows you hid count with their machine's hidden chats: its Show Hidden Chats Again shows them)
    const withHidden = (m: string, s: Status): Status => (this.hidden.has(m) ? { ...s, dismissed: (s.dismissed ?? 0) + this.hidden.get(m)! } : s);
    return {
      status: st.status && here ? withHidden("", { ...st.status, groups: [...this.withSameFiles("", st.status.groups), ...here] })
        : here?.some((g) => g.sessions.length) ? withHidden("", agentsOnly(here)) : st.status,
      hosts: st.hosts.map((h) => {
        const groups = made.get(h.name);
        if (!groups) return h;
        const live = groups.some((g) => g.sessions.some((s) => this.running.has(s.key)));
        const said = h.stopped && !h.loading ? `${hostLabel(h.name)} is stopped.`
          : h.gone ? `There's no container ${hostLabel(h.name)} anymore.`
          : h.unreachable && h.error && !live ? `${hostLabel(h.name)} isn't answering.` : "";
        const shown = said ? groups.map((g) => quietGroup(g, said, this.running)) : groups;
        return { ...h, result: withHidden(h.name, h.result ? { ...h.result, groups: [...this.withSameFiles(h.name, h.result.groups), ...shown] } : agentsOnly(shown)) };
      }),
    };
  }

  // An agent's own list of its chats on a machine (AcpHost.listSessions: its process there started for it, if none
  // runs), as its group's recent chats (dashboard.ts listAgentChats): asked again only after ACP_LIST_MS. Only of an
  // agent you started there before (a record of a chat with it there) or whose process there runs; one asked without
  // make only where its process runs, so that never starts it. peeked: the agents' host now, if made
  async list(machine: string, agent: AcpAgentId, peeked: AcpHost | undefined, o: { launch?: Launch; make?: () => AcpHost | undefined }): Promise<void> {
    const key = `${machine}|${agent}`;
    const kept = this.listed.get(key);
    if (kept && Date.now() - kept.at < ACP_LIST_MS) return;
    const there = machineOf(machine);
    if (!peeked?.runs(there, agent) && !(o.make && this.startedThere(machine, agent))) return;
    const host = peeked ?? o.make?.();
    if (!host) return;
    const asking = { machine, agent, at: Date.now(), listed: kept?.listed ?? [], chats: kept?.chats ?? [] };
    this.listed.set(key, asking); // (asked once at a time)
    const forget = () => {
      if (this.listed.get(key) !== asking) return;
      if (kept) this.listed.set(key, kept);
      else this.listed.delete(key);
    };
    let listed: ListedChat[];
    try {
      const how = o.launch ?? host.lastLaunch(there, agent) ?? (await this.p.launch(machine, agent));
      if (!how) return forget(); // (not installed there: nothing to ask)
      listed = await host.listSessions(there, agent, how);
    } catch {
      // (it couldn't be asked: what it listed before stays, asked again next time; nothing to tell, the agent's own
      // list is only a help)
      return forget();
    }
    if (this.p.disposed() || this.listed.get(key) !== asking) return; // (its machine taken off the list meanwhile)
    this.listed.set(key, { machine, agent, at: Date.now(), listed: newestListed(listed), chats: listedChats(machine, agent, listed) });
    this.p.update();
  }

  // Whether Talpy Den has a record of a chat with the agent on the machine (its file read once it's there)
  private startedThere(machine: string, agent: AcpAgentId): boolean {
    return !!this.recordsIfThere()?.all().some((r) => r.machine === machine && r.agent === agent);
  }

  // How an agent starts on a machine to open its chat (sessionId) or list its chats: as that chat started (its
  // record's launch; with no chat, the agent's newest chat's there), while that's there; for a chat with no launch
  // recorded, as the agents' host last started the agent there; else as a new chat with it would start (find.ts
  // launchThere: your own command, its own command found, an npx or uvx launch your yes covers)
  async launchOf(machine: string, agent: AcpAgentId, sessionId?: string): Promise<Launch | null> {
    const m = machineOf(machine);
    const recorded = this.recordsIfThere()?.launchOf(machine, agent, sessionId);
    const last = recorded ? undefined : this.p.peek()?.lastLaunch(m, agent);
    if (last) return last;
    const env = helperEnv(process.env);
    const custom = machine ? undefined : this.p.settings.agentCommands()[registryIdOf(agent)];
    const consent = new Consent(join(dirname(recordsPath(process.env)), CONSENT_FILE));
    return launchThere(m, agent, { env, backendJson: (argv, ms) => this.p.backend.helperJson(argv, ms) }, {
      ...(recorded ? { recorded } : {}), ...(custom?.length ? { custom } : {}),
      allowed: (a, l) => consent.allowed(a.id, a.version, l.kind, Object.keys(l.env)),
    });
  }

  // An agent's chat on a machine by Talpy Den's id of it (ids.ts chatIdOf), as Talpy Den knows it: its record, else the
  // agent's own list there; its session id, folder, name (yours: the one you gave it, else its title) and when it was
  // last used (in the agent's own terminal since, say: the later of both). None: not one Talpy Den knows
  chatOf(machine: string, agent: AcpAgentId, chatId: string): KnownChat | null {
    const record = this.recordsIfThere()?.byChatId(machine, agent, chatId);
    const listed = this.listed.get(`${machine}|${agent}`)?.listed;
    const l = listed?.find((x) => chatIdOf(x.sessionId) === chatId);
    if (record) return { sessionId: record.sessionId, cwd: record.cwd, title: record.yours ?? record.title, lastAt: Math.max(record.lastAt, l?.updatedAt ?? 0),
                         ...(record.startedAt ? { started: record.cwd } : {}) };
    return l ? { sessionId: l.sessionId, cwd: l.cwd, title: l.title, lastAt: l.updatedAt ?? 0 } : null;
  }

  // Chats that were deleted (deleteChats.ts; store: the agent that had them): what Talpy Den recorded and the agent
  // listed of them. A model server's chats are OpenCode's
  forget(machine: string, store: string, chatIds: readonly string[]): void {
    const gone = new Set(chatIds);
    const its = (agent: AcpAgentId) => storeOf(registryIdOf(agent)) === store;
    const records = this.recordsIfThere();
    for (const r of gone.size && records ? records.all() : []) if (r.machine === machine && gone.has(r.chatId) && its(r.agent)) records!.remove(machine, r.agent, r.sessionId);
    for (const l of this.listed.values()) {
      if (l.machine !== machine || !its(l.agent)) continue;
      l.listed = l.listed.filter((c) => !gone.has(chatIdOf(c.sessionId)));
      l.chats = l.chats.filter((c) => !gone.has(c.sessionId));
    }
    if (gone.size) this.p.update();
  }

  // An agent's group's recent chats past what the dashboard lists ("Show N More"): its first count, from what Talpy Den
  // has of them (its records, the agent's own list), never a check
  recentMore(groupId: string, machine: string, count: number): RecentMore | null {
    const agents = this.p.peek();
    const records = this.recordsIfThere()?.all() ?? [];
    if (!records.length && !agents && !this.listed.size) return null;
    const groups = this.groupsOn(machine, agents?.chats() ?? [], records, Date.now(), { enabled: [], recentMax: count });
    agentMarksOn(groups, machine, this.p.status());
    const g = groups.find((x) => x.id === groupId);
    return g ? { recent: (g.recent ?? []).slice(0, count), asked: count } : null;
  }

  // Every chat of the agents' on a machine that Talpy Den knows of, for the Projects tab: the open ones, and what Recent
  // chats lists of each agent, all of it (its records, what the agent listed when Recent chats asked it). No agent is
  // started or asked for it
  chatsOn(machine: string): ProjectChat[] {
    const open = this.p.peek()?.chats() ?? [];
    const groups = this.groupsOn(machine, open, this.recordsIfThere()?.all() ?? [], Date.now(), { enabled: [], recentMax: Infinity });
    nameServerGroups(groups, this.p.settings.modelServers());
    agentMarksOn(groups, machine, this.p.status());
    const lastAt = new Map(open.map((c) => [c.key, c.state.lastAt]));
    return groups.flatMap((g) => [...g.sessions.map((s) => lineOf(s, lastAt.get(s.key) || undefined)), ...(g.recent ?? [])].map((c) => ({ ...c, account: g.name })));
  }

  // The agents' chats on a machine with every word of query (Find a Chat): in their names or folders, or, of one open
  // now, in your messages and the agent's replies (what an agent keeps of its other chats isn't read); the newest first
  find(machine: string, query: string): FoundChat[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const open = new Map((this.p.peek()?.chats() ?? []).map((c) => [c.key, c]));
    const groups = this.groupsOn(machine, [...open.values()], this.recordsIfThere()?.all() ?? [], Date.now(), { enabled: [], recentMax: Infinity });
    nameServerGroups(groups, this.p.settings.modelServers());
    const has = (text: string) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
    const found: FoundChat[] = [];
    for (const g of groups) {
      const chats = [...g.sessions.map((s) => ({ ...s, sessionId: s.chatId, lastActive: open.get(s.key)?.state.lastAt || s.since || 0 })), ...(g.recent ?? [])];
      for (const c of chats) {
        // (what was said in it, the newest first)
        const said = (open.get(c.key)?.state.entries ?? []).flatMap((e) => (e.kind === "you" || e.kind === "reply" ? [e.text] : [])).reverse();
        if (!has([c.name, c.cwd, ...said].join("\n"))) continue;
        const at = said.find(has) ?? said.find((t) => words.some((w) => t.toLowerCase().includes(w)));
        found.push({ key: c.key, sessionId: c.sessionId, name: c.name, cwd: c.cwd, cwdShort: c.cwdShort, lastActive: c.lastActive, profile: g.name, profileDir: c.profileDir,
                     groupId: g.id, account: g.name, shared: false, match: at && at.trim() !== c.name.trim() ? around(at, words) : "" });
      }
    }
    return found.sort((a, b) => b.lastActive - a.lastActive);
  }
}

// The part of text around the first of words it has, one line (talpy_den.py snippet's)
function around(text: string, words: readonly string[]): string {
  const line = text.replace(/\s+/g, " ").trim();
  const low = line.toLowerCase();
  const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), line.length);
  const from = Math.max(0, at - 40);
  return rowText(`${from ? "…" : ""}${line.slice(from, from + 110)}${from + 110 < line.length ? "…" : ""}`);
}

// A machine's agents' group while the machine isn't answering (said: why): the group says so, and each row whose agent
// doesn't run there now, unless it says why it stopped (a turn it broke off: failed)
function quietGroup(g: Group, said: string, running: ReadonlySet<string>): Group {
  return { ...g, note: said, sessions: g.sessions.map((s) => (running.has(s.key) || s.reason === "failed" ? s : { ...s, detail: said })) };
}

// A machine's status while its check hasn't answered (or doesn't), its agents' chats there: their rows show, and what
// needs you, as the notifications say
function agentsOnly(groups: Group[]): Status {
  const counts = countStates(groups);
  return { ok: true, generatedAt: Date.now(), overall: overallState(groups, counts), counts, groups, dismissed: 0, canShare: false, errors: [], agentsOnly: true };
}

// An agent's chat's state and asks, as a word (none: ""): a change of it is made again at once
function rowWord(c: AcpChatView | undefined): string {
  return c ? `${c.state.state}|${c.asks.map((a) => a.id).join(" ")}|${c.state.yourName ?? ""}` : "";
}
