// The dashboard by machine: what its page makes of the accounts' and agents' groups (this computer's, an SSH host's, a
// container's). Each machine has one list of chats, one of recent chats and so on, every agent's together; the plan
// usage stands once, on top; and the page's filter (ChatFilter) says which of them show. A group stays what acts: each
// row and line keeps its own, so sending, moving and sharing go to the account they always did.

import { isAcp } from "../agents";
import { agentTag, capabilitiesOf, chatIdKey, chatRows, duration, hostLabel, markIdOf, needsYou, openRows, recentPage, shownState, stopOf, withoutListed,
         type RecentMore } from "./model";
import { type ChatColors, colorName, colorOf, SHOWN_COLORS } from "./chatColors";
import type { Group, HostState, LimitWindow, Memory, OpenChat, PlanItem, RecentChat, Session, ShownColor, Status } from "./types";

// ---------------------------------------------------------------- whose chat it is

export interface Choice {
  id: string;
  label: string;
}

// An agent or a Claude account as the filter knows it, on whichever machine: another agent by its id, an account by its name
export function agentIdOf(g: Pick<Group, "agent" | "name">): string {
  return isAcp(g.agent) ? String(g.agent) : `claude|${g.name}`;
}

// The agents and accounts there are, each once, in the order they're listed: their tags' names (agentTag)
export function agentChoices(groups: readonly Group[]): Choice[] {
  const out = new Map<string, Choice>();
  for (const g of groups) if (!out.has(agentIdOf(g))) out.set(agentIdOf(g), { id: agentIdOf(g), label: agentTag(g, groups) });
  return [...out.values()];
}

// The tag a chat's row (a recent chat's line, a plan's…) says whose it is with; "" with only one agent or account in all
export function rowTag(g: Pick<Group, "agent" | "name">, agents: readonly Choice[]): string {
  return agents.length > 1 ? agents.find((a) => a.id === agentIdOf(g))?.label ?? "" : "";
}

// Its tooltip
export function rowTagTitle(g: Pick<Group, "agent" | "agentName" | "name" | "title">): string {
  return isAcp(g.agent) ? `A chat with ${g.agentName ?? g.name}` : `A Claude chat on ${g.title}`;
}

// ---------------------------------------------------------------- the filter

// Where a chat stands, as the filter's State part has it: a limit and what failed (or stopped it: an expired login, the
// network) apart from idle and done; and one that isn't running (a recent or starred chat, one only Talpy Chat has open)
export const CHAT_STATES = ["waiting", "working", "idle", "done", "limit", "failed", "notRunning"] as const;
export type ChatState = (typeof CHAT_STATES)[number];
export const STATE_NAMES: Record<ChatState, string> = {
  waiting: "Needs Input", working: "Working", idle: "Idle", done: "Done", limit: "At a Limit", failed: "Failed", notRunning: "Not Running",
};

export function chatStateOf(s: Session): ChatState {
  if (s.notRunning) return "notRunning";
  if (s.held) return shownState(s) as ChatState; // (put aside: as it shows)
  const stop = stopOf(s);
  if (stop === "limit") return "limit";
  if (stop || s.reason === "failed") return "failed";
  return (CHAT_STATES as readonly string[]).includes(s.state) ? (s.state as ChatState) : "idle";
}

// What the filter keeps: any of the ones ticked in a part, all parts together; a part with none ticked keeps all. machines:
// host names, "" this computer
export interface ChatFilter {
  agents: readonly string[];
  machines: readonly string[];
  states: readonly ChatState[];
  colors: readonly ShownColor[];
}
export const NO_FILTER: ChatFilter = { agents: [], machines: [], states: [], colors: [] };

export function filterOn(f: ChatFilter): boolean {
  return f.agents.length + f.machines.length + f.states.length + f.colors.length > 0;
}

export interface FilterChoices {
  agents: Choice[]; // (none with one agent or account in all: nothing to tell apart)
  machines: Choice[]; // (none with one machine)
}

export function machineChoices(hosts: readonly Pick<HostState, "name">[], here = true): Choice[] {
  const all = [...(here ? [{ id: "", label: "This Computer" }] : []), ...hosts.map((h) => ({ id: h.name, label: hostLabel(h.name) }))];
  return all.length > 1 ? all : [];
}

// The filter as it counts now: without an agent or a machine that isn't there any more (one kept from another day would
// hide everything), and without the parts a tab doesn't have
export function filterNow(f: ChatFilter, choices: FilterChoices, parts: readonly (keyof ChatFilter)[] = ["agents", "machines", "states", "colors"]): ChatFilter {
  const known = (ids: readonly string[], of: readonly Choice[]) => ids.filter((id) => of.some((c) => c.id === id));
  return {
    agents: parts.includes("agents") ? known(f.agents, choices.agents) : [],
    machines: parts.includes("machines") ? known(f.machines, choices.machines) : [],
    states: parts.includes("states") ? f.states : [],
    colors: parts.includes("colors") ? f.colors : [],
  };
}

// "Claude (Work) or GitHub Copilot · Working · Red": each part's ticked ones in their menu's order
export function filterText(f: ChatFilter, choices: FilterChoices): string {
  const or = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names[0] ?? "");
  return [
    or(choices.agents.filter((c) => f.agents.includes(c.id)).map((c) => c.label)),
    or(choices.machines.filter((c) => f.machines.includes(c.id)).map((c) => c.label)),
    or(CHAT_STATES.filter((s) => f.states.includes(s)).map((s) => STATE_NAMES[s])),
    or(SHOWN_COLORS.filter((c) => f.colors.includes(c)).map((c) => colorName(c))),
  ].filter(Boolean).join(" · ");
}

export function groupShown(g: Pick<Group, "agent" | "name" | "host">, f: ChatFilter): boolean {
  return (!f.agents.length || f.agents.includes(agentIdOf(g))) && (!f.machines.length || f.machines.includes(g.host ?? ""));
}

type Marks = Pick<Status, "marks"> | null | undefined;

// (colors: the ones the running chats have, chatColors.ts giveColors: the filter goes by the colour you see)
export function sessionShown(status: Marks, s: Session, g: Pick<Group, "agent" | "name" | "host">, f: ChatFilter, colors?: ChatColors): boolean {
  return groupShown(g, f) && (!f.states.length || f.states.includes(chatStateOf(s))) && colorShown(f, status, s, g.host, colors);
}

// (a recent or starred chat: it isn't running)
export function lineShown(status: Marks, c: Pick<RecentChat, "profileDir" | "sessionId">, g: Pick<Group, "agent" | "name" | "host">, f: ChatFilter): boolean {
  return groupShown(g, f) && (!f.states.length || f.states.includes("notRunning")) && colorShown(f, status, c, g.host);
}

function colorShown(f: ChatFilter, status: Marks, c: Pick<Session, "sessionId" | "profileDir"> & { chatId?: string }, host: string | undefined, colors?: ChatColors): boolean {
  if (!f.colors.length) return true;
  const color = colorOf(colors, status, c, host);
  return color !== null && f.colors.includes(color);
}

// How many chats that need you the filter hides (each once: one that waits on two accounts shows with either)
export function hiddenNeeding(status: Marks, groups: readonly Group[], f: ChatFilter, colors?: ChatColors): number {
  const needing = (gs: readonly Group[]) => {
    const id = (s: Session, host?: string) => `${host ?? ""}|${markIdOf(s)}`;
    return chatRows(gs, id).filter((r) => needsYou(r.session)).map((r) => ({ ...r, id: id(r.session, r.group.host) }));
  };
  const shown = new Set(needing(groups.filter((g) => groupShown(g, f))).filter((r) => sessionShown(status, r.session, r.group, f, colors)).map((r) => r.id));
  return needing(groups).filter((r) => !shown.has(r.id)).length;
}

// A plan, an account's instructions, a queued task: they have no state and no colour, so those parts hide them
export function otherShown(g: Pick<Group, "agent" | "name" | "host">, f: ChatFilter): boolean {
  return groupShown(g, f) && !f.states.length && !f.colors.length;
}

// ---------------------------------------------------------------- a machine's lists

// A machine's key in what the page keeps (its lists unfolded): no account's key looks like it
export function machineKeyOf(host: string | undefined): string {
  return `machine|${host ?? ""}`;
}

export interface MachineRow {
  session: Session;
  group: Group;
}

// A machine's chats in one list, each once (one open on two accounts by its most urgent row, chatRows: its other account
// is in its tag, Also open on …): those that need you first, the longest wait on top; the others in the order they
// started, the newest last, so a row stays where it is while others come and go (as talpy_den.py and acp/status.ts
// order each group's); then the ones only Talpy Chat has open (openRows). filter: only the accounts and agents it keeps
// count, so a chat open on two accounts is the row of the one asked for
export function machineRows(groups: readonly Group[], open: readonly OpenChat[] | undefined, host: string | undefined, filter: ChatFilter = NO_FILTER): MachineRow[] {
  const kept = filterOn(filter) ? groups.filter((g) => groupShown(g, filter)) : groups;
  const at = (r: MachineRow): number => (needsYou(r.session) ? r.session.since : r.session.startedAt ?? r.session.since) ?? 0;
  const rows = chatRows(kept, (s) => markIdOf(s)).sort((a, b) => {
    const wa = needsYou(a.session), wb = needsYou(b.session);
    if (wa !== wb) return wa ? -1 : 1;
    return at(a) - at(b) || (a.session.key < b.session.key ? -1 : a.session.key > b.session.key ? 1 : 0);
  });
  return [...rows, ...kept.flatMap((group) => openRows(open, groups, group, host).map((session) => ({ session, group })))];
}

export interface MachineLine<T> {
  item: T;
  group: Group;
}

// An account's or agent's part of a machine's Recent chats
export interface RecentPart {
  group: Group;
  more?: RecentMore | null; // what a bigger check listed of them
}

export interface MachineRecent {
  lines: MachineLine<RecentChat>[]; // the ones that show
  count: number; // how many there are in all
  ask: { group: Group; count: number }[]; // the groups a bigger check should list more of, and how many each
}

// A machine's Recent chats, every agent's in one list, newest first, pages of size shown; without the ones a row above has
// (listed: chatIdKey), and a chat two accounts list once, its newest. An account's list may not be here whole (the status
// lists a page more than shows): its older ones could belong among those that show, so a check is asked for enough of
// them to fill the next page too, of the accounts whose known ones end before that page does. What's known shows at once,
// the rest joins as it comes. shown: which of them the filter keeps (then only the ones here count: no more are asked for)
export function machineRecent(parts: readonly RecentPart[], listed: ReadonlySet<string>, pages: number, size: number,
                              shown?: (c: RecentChat, g: Group) => boolean): MachineRecent {
  const all: MachineLine<RecentChat>[] = [];
  const known: { group: Group; have: number; count: number; gone: number; last: RecentChat | undefined }[] = [];
  let count = 0;
  for (const { group, more } of parts) {
    const less = withoutListed(group, more, listed);
    const page = recentPage(less.group, less.more, 1, size);
    all.push(...page.all.map((item) => ({ item, group })));
    count += page.count;
    known.push({ group, have: page.all.length, count: page.count, gone: less.gone, last: page.all[page.all.length - 1] });
  }
  all.sort((a, b) => b.item.lastActive - a.item.lastActive);
  const seen = new Set<string>();
  // (the filter first: a chat two accounts list shows with either)
  const once = (shown ? all.filter((l) => shown(l.item, l.group)) : all).filter(({ item: c }) => {
    const key = chatIdKey(c.profileDir, c.sessionId);
    return !seen.has(key) && !!seen.add(key);
  });
  if (shown) return { lines: once.slice(0, size * pages), count: once.length, ask: [] };
  count -= all.length - once.length;
  const wanted = Math.min(count, size * (pages + 1));
  const ask = known.flatMap(({ group, have, count: of, gone, last }) => {
    if (have >= of) return [];
    const end = last ? once.filter((l) => l.item.lastActive >= last.lastActive).length : 0;
    return end < wanted ? [{ group, count: Math.min(of, have + wanted - end) + gone }] : [];
  });
  return { lines: once.slice(0, size * pages), count, ask };
}

// A machine's ★ Starred chats: every agent's, newest first, each once, without the ones a row above has
export function machineStarred(groups: readonly Group[], listed: ReadonlySet<string>, shown: (c: RecentChat, g: Group) => boolean): MachineLine<RecentChat>[] {
  const seen = new Set<string>(listed);
  return groups.flatMap((group) => (group.starred ?? []).map((item) => ({ item, group })))
    .sort((a, b) => b.item.lastActive - a.item.lastActive)
    .filter(({ item: c, group }) => {
      const key = chatIdKey(c.profileDir, c.sessionId);
      return !seen.has(key) && shown(c, group) && !!seen.add(key);
    });
}

// Its ★ Starred plans, newest first, each once: files of one name are one plan (one two accounts share, or its newer
// copy), as talpy_den.py's plans are and its star is
export function machinePlans(groups: readonly Group[]): MachineLine<PlanItem>[] {
  const seen = new Set<string>();
  return groups.flatMap((group) => (group.starredPlans ?? []).map((item) => ({ item, group }))).sort((a, b) => b.item.updatedAt - a.item.updatedAt)
    .filter(({ item: p }) => !seen.has(p.slug) && !!seen.add(p.slug));
}

// Its instructions: a line per file, one that accounts or agents share once (file: which file it is on its machine's
// disk), with everyone it's for; one that isn't there yet too, to create it
export function machineInstructions(groups: readonly Group[]): { item: Memory; group: Group; groups: Group[] }[] {
  const out: { item: Memory; group: Group; groups: Group[] }[] = [];
  for (const group of groups)
    for (const item of group.instructions ?? []) {
      const same = item.file ? out.find((o) => o.item.file === item.file) : undefined;
      if (!same) out.push({ item, group, groups: [group] });
      else if (!same.groups.includes(group)) same.groups.push(group);
    }
  return out;
}

// Whose instructions they are, when the agents are told apart: the account's or agent's tag; of a file several share,
// "Claude (2 accounts)", "OpenCode · Lab models (OpenCode)", "3 agents"
export function instructionsTag(groups: readonly Group[], agents: readonly Choice[]): string {
  const accounts = groups.filter((g) => !isAcp(g.agent)), others = groups.filter((g) => isAcp(g.agent));
  const tags = [...(accounts.length > 1 ? [`Claude (${accounts.length} accounts)`] : accounts.map((g) => rowTag(g, agents))), ...others.map((g) => rowTag(g, agents))];
  return tags.length > 2 ? `${tags.length} agents` : tags.filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------- the plan usage on top

export interface UsageLine {
  key: string;
  group: Group;
  name: string; // "Claude (Work)", "GitHub Copilot"; its machine after it where two accounts have one name
  short: string; // folded: "Work", "GitHub Copilot"
  pct: number | null; // its fullest limit's; null: no numbers yet
}

// The accounts and agents that have plan limits, each once: an account used on several machines has its numbers where it's
// listed first (shareUsage), the newest of them all; another agent's login on several, its newest. Not one that isn't
// signed in: its machine's section says so
export function usageLines(groups: readonly Group[]): UsageLine[] {
  const all = groups.filter((g) => !g.limitsHidden && !g.loggedOut && (capabilitiesOf(g).planUsage || g.limits?.windows.length));
  const same = (a: Group, b: Group) => a.agent === b.agent && (a.id === b.id || (!!a.limitsLogin && a.limitsLogin === b.limitsLogin));
  const mine = all.filter((g, i) => all.findIndex((o) => same(o, g)) === i)
    .map((g) => (g.limitsLogin ? all.reduce((a, o) => (same(o, a) && o.limits!.updatedAt > a.limits!.updatedAt ? o : a), g) : g));
  const names = mine.map((g) => agentTag(g, groups));
  return mine.map((g, i) => {
    const twice = names.some((n, k) => n === names[i] && k !== i) ? ` · ${g.host ? hostLabel(g.host) : "this computer"}` : "";
    const windows = g.limits?.windows ?? [];
    return {
      key: `${g.host ?? ""}|${g.id}`, group: g, name: names[i] + twice, short: (names[i].startsWith("Claude (") ? g.name : names[i]) + twice,
      pct: windows.length ? Math.max(...windows.map((w) => w.pct)) : null,
    };
  });
}

// The folded row, in the order the lines are in where all fit (fits: how many do), else the fullest first and how many
// more there are
export function usageFolded(lines: readonly UsageLine[], fits: number): { shown: UsageLine[]; more: number } {
  const known = lines.filter((l) => l.pct !== null);
  if (known.length <= fits) return { shown: known, more: 0 };
  const n = Math.max(1, fits);
  return { shown: [...known].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)).slice(0, n), more: known.length - n };
}

// "2h 14m": the time to a limit's reset, as its line has room for (its tooltip says when)
export function resetShort(w: LimitWindow, now: number): string {
  return w.reset ? "reset" : !w.resetsAt ? "" : w.resetsAt - now < 60000 ? "<1m" : duration(w.resetsAt - now);
}
