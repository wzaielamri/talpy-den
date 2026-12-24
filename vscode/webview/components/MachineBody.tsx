import { useMemo, useRef } from "preact/hooks";
import { isAcp } from "../../../core/src/agents";
import { chatIdKey, hostWhere, machineStatus, markIdOf, onItsRow, queuedFor } from "../../../core/src/shared/model";
import { type ChatFilter, type Choice, filterOn, groupShown, lineShown, machineRows, type MachineRow, NO_FILTER, otherShown, rowTag, rowTagTitle, sessionShown } from "../../../core/src/shared/machine";
import type { Group, ViewState } from "../../../core/src/shared/types";
import { post } from "../env";
import { groupKeyOf, listKeys, stageChats } from "../util/chat";
import { chatColors, hexOfChat } from "../util/chatColors";
import { I, Icon } from "../util/icons";
import { useFlip } from "../util/motion";
import { AccountStage } from "./AccountStage";
import { useView } from "./context";
import { MachineLists } from "./MachineLists";
import { QueuedTasks } from "./QueuedTasks";
import { SessionRow } from "./SessionRow";

// What a machine's section shows, under its heading: what's wrong with an account or an agent on it, one row of Talpys,
// its chats in one list, every agent's (core's machineRows), its queued tasks, then its lists, folded: Recent chats,
// ★ Starred chats, ★ Starred plans, Instructions (MachineLists.tsx). Each row and line says whose it is where there's more
// than one agent or account in all (agents). groups: the machine's accounts and agents, with host on an SSH host's or a
// container's. filter: what of it shows (the header's Filter). bare: This Computer hidden, only its chats that run or
// wait for you and its queued tasks, those that didn't start first (model.ts dashboardState)
export function MachineBody({ groups, host, agents, filter = NO_FILTER, bare = false }:
    { groups: Group[]; host?: string; agents: readonly Choice[]; filter?: ChatFilter; bare?: boolean }) {
  const view = useView();
  const rowsRef = useRef<HTMLDivElement>(null);
  useFlip(rowsRef); // (a chat that moves slides there)
  const all = useMachineRows(view, groups, host);
  const filtered = filterOn(filter);
  const rows = filtered ? shownRows(view, groups, host, filter) : all;
  const mine = filtered ? groups.filter((g) => groupShown(g, filter)) : groups;
  const keys = listKeys(rows.map((r) => r.session), host);
  const listed = useMemo(() => new Set(all.flatMap(({ session: s }) => [markIdOf(s), chatIdKey(s.profileDir, s.sessionId)])), [all]);
  const queued = groups.filter((g) => otherShown(g, filter) && queuedFor(view.status, g).some((t) => !onItsRow(t, g, view.status)));
  const none = filtered
    ? !rows.length && !groups.some((g) => [...(g.recent ?? []), ...(g.starred ?? [])].some((c) => lineShown(view.status, c, g, filter)))
    : !rows.length && !(bare && queued.length);
  return (
    <div class={"machine-body" + (bare ? " bare" : "")}>
      {bare ? null : mine.map((g) => <Trouble key={groupKeyOf(g)} group={g} agents={agents} />)}
      {view.settings.showPet && !bare ? (
        <AccountStage input={{ chats: stageChats(rows, (s, on) => hexOfChat(view.status, s, on)), maxPets: view.settings.chatPets, fiveHour: 0 }} />
      ) : null}
      <div class="sessions" ref={rowsRef}>
        {rows.map(({ session: s, group: g }, i) => (
          <SessionRow key={keys[i].key} flip={keys[i].flip} session={s} group={g} host={host} showProfile={g.profiles.length > 1} tag={tagOf(g, agents)} />
        ))}
        {none ? <div class="no-sessions muted">{filtered ? "No chats match the filter" : "No running chats"}</div> : null}
      </div>
      {queued.map((g) => <QueuedTasks key={groupKeyOf(g)} group={g} failedFirst={bare} tag={rowTag(g, agents)} />)}
      {bare ? null : <MachineLists groups={mine} host={host} agents={agents} filter={filter} listed={listed} />}
    </div>
  );
}

// A machine's rows as they're listed, unfiltered (also counted in its heading while a filter is on)
export function useMachineRows(view: ViewState, groups: readonly Group[], host: string | undefined): MachineRow[] {
  return useMemo(() => machineRows(groups, view.open, host), [groups, view.open, host]);
}

// The ones the filter keeps
function shownRows(view: ViewState, groups: readonly Group[], host: string | undefined, filter: ChatFilter): MachineRow[] {
  return machineRows(groups, view.open, host, filter).filter((r) => sessionShown(view.status, r.session, r.group, filter, chatColors()));
}

export function tagOf(g: Group, agents: readonly Choice[]): { text: string; title: string } | undefined {
  const text = rowTag(g, agents);
  return text ? { text, title: rowTagTitle(g) } : undefined;
}

// "1 of 4 chats": how many of a machine's chats the filter keeps, in its heading; nothing without one
export function MachineCount({ groups, host, filter }: { groups: Group[]; host?: string; filter: ChatFilter }) {
  const view = useView();
  const all = useMachineRows(view, groups, host);
  if (!filterOn(filter) || !all.length) return null;
  const n = shownRows(view, groups, host, filter).length;
  return <span class="host-machine small muted">{n} of {all.length} {all.length === 1 ? "chat" : "chats"}</span>;
}

// What's wrong with an account or an agent on this machine: not signed in here (Claude's own login, in a terminal), or
// an agent that isn't answering (a host's)
function Trouble({ group: g, agents }: { group: Group; agents: readonly Choice[] }) {
  const host = g.host;
  const who = rowTag(g, agents) || (isAcp(g.agent) ? g.agentName ?? g.name : "Claude");
  if (g.loggedOut)
    return (
      <div class="logged-out small">
        <Icon name={I.accountOut} />
        <span class="muted">{who} isn't signed in here.</span>
        {g.loginCommand ? (
          <button
            type="button"
            class="link"
            title={
              host
                ? `Opens a terminal with Claude's own login ${hostWhere(host)} (over ssh): open the address it shows in your browser, sign in, and paste the code you get back.`
                : "Opens a terminal with Claude's own login (claude auth login): sign in in your browser with the account for this folder. Talpy Den never sees the login."
            }
            onClick={() => post(host ? { type: "login", groupId: g.id, host } : { type: "login", groupId: g.id })}
          >
            Sign In…
          </button>
        ) : null}
      </div>
    );
  return g.note ? <div class="group-note small muted">{who}: {g.note}</div> : null;
}

