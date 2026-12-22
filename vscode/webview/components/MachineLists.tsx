import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { isAcp } from "../../../core/src/agents";
import { allGroups, checkAnswered, hostLabel, pagedTitle, pageSizeOf } from "../../../core/src/shared/model";
import { type ChatFilter, type Choice, instructionsTag, filterOn, lineShown, machineInstructions, machineKeyOf, machinePlans, machineRecent, machineStarred, otherShown, rowTag } from "../../../core/src/shared/machine";
import type { Group, RecentChat, ViewState } from "../../../core/src/shared/types";
import { lookOnce } from "../util/agentLook";
import { groupKeyOf } from "../util/chat";
import { I, Icon } from "../util/icons";
import { useStore } from "../util/store";
import { hostVisible, pageVisible, viewState } from "../util/stores";
import { askAgentChats, askRecentMore, pages, pagesShown, recentMore, showMore, toggleRecent, toggleStarred, uiState } from "../util/ui";
import { useView } from "./context";
import { InstructionsLine } from "./InstructionsLine";
import { MoreButton } from "./MoreButton";
import { PlanLine } from "./PlanLine";
import { RecentLine, type Reopen, reopenOf } from "./RecentLine";

// A machine's lists, each folded by default (its running chats come first), one for every agent's together, newest
// first, a page at a time (as many as the Recent chats setting; "Show N more" the next page, folded again the first one);
// an empty one isn't there. Recent chats: its latest other chats, to pick one up again; ★ Starred chats and plans: the ones
// you starred, however old; Instructions: each agent's file it reads in every chat. A click on a chat opens it as Click
// opens says (talpyDen.clickOpens); its menu's Open in has every other place. listed: the chats its rows above list, left
// out here. filter: what of them shows; under a state or a colour, of the ones the status lists (no more are asked for).
// Another coding agent's recent chats are also the ones the agent lists itself (some started in its own terminal),
// asked only as you open the list, or, open already as it first shows on this page, as if you just opened it, once the
// page is in sight, done starting and idle (util/agentLook.ts): what's known shows at once, theirs join as they come
export function MachineLists({ groups, host, agents, filter, listed }:
    { groups: Group[]; host?: string; agents: readonly Choice[]; filter: ChatFilter; listed: ReadonlySet<string> }) {
  const view = useView();
  const ui = useStore(uiState);
  const shownPages = useStore(pages);
  const more = useStore(recentMore);
  const key = machineKeyOf(host);
  const size = pageSizeOf(view.settings.recentChats);
  const open = !!ui.recent[key];
  const shows = (c: RecentChat, g: Group) => lineShown(view.status, c, g, filter);
  const sorted = filter.states.length + filter.colors.length > 0; // (by what the status says of each: only the ones here)
  const recent = machineRecent(groups.map((group) => ({ group, more: open && !sorted ? more[groupKeyOf(group)] : null })), listed,
    pagesShown(shownPages, key + "|recent"), size, sorted ? shows : undefined);
  // (the next page: asked for as the one before it shows)
  const ask = recent.ask.map((a) => `${groupKeyOf(a.group)}=${a.count}`).join(" ");
  useEffect(() => {
    if (open) for (const a of recent.ask) askRecentMore(a.group, a.count);
  }, [open, ask]);
  const others = groups.filter((g) => isAcp(g.agent));
  const otherKeys = others.map(groupKeyOf).join(" ");
  useEffect(() => {
    if (!uiState.get().recent[key]) return;
    for (const group of others)
      lookOnce(groupKeyOf(group), {
        ready: pageSettled,
        watch: (changed) => {
          const stops = [hostVisible, pageVisible, viewState].map((s) => s.subscribe(changed));
          return () => stops.forEach((stop) => stop());
        },
        idle: whenIdle,
        still: () => !!uiState.get().recent[key],
        ask: () => askAgentChats(group),
      });
  }, [key, otherKeys]);
  const toggle = () => {
    if (!open) others.forEach(askAgentChats);
    toggleRecent(key, groups);
  };
  const starred = machineStarred(groups, listed, shows);
  const rest = groups.filter((g) => otherShown(g, filter));
  const plans = machinePlans(rest);
  const files = machineInstructions(rest);
  const there = files.filter((f) => !f.item.missing).length;
  const hows = new Map<Group, Reopen>(); // (what reopening a chat of each does: reckoned once a drawing)
  const how = (g: Group): Reopen => hows.get(g) ?? hows.set(g, reopenOf(view, g)).get(g)!;
  const paneFirst = view.settings.clickOpensPane !== false;
  const where = host ? `on ${hostLabel(host)}` : "on this computer";
  const click = paneFirst ? "Click one to open it in Talpy Chat; its menu (⋯, or a right-click) has Open in, to reopen it somewhere else."
    : "Click one to reopen it, as Click opens says; its menu (⋯, or a right-click) has Open in, for every other place.";
  const paged = (name: "chats" | "plans", count: number) => {
    const list = `${key}|${name}`;
    return { list, shown: Math.min(count, size * pagesShown(shownPages, list)), open: !!ui.starred[list] };
  };
  const stars = paged("chats", starred.length), planned = paged("plans", plans.length);
  const filesKey = `${key}|instructions`;
  return (
    <>
      {recent.count ? (
        <Fold title={pagedTitle("Recent chats", recent.lines.length, recent.count)} open={open} onToggle={toggle}
          tip={`The latest chats ${where} that aren't listed above, newest first${others.length ? ", also those started in an agent's own terminal where the agent lists them" : ""}. ${click} Every chat of a project is in the Projects tab.`}>
          <ul class="recent-list">
            {recent.lines.map(({ item: c, group: g }) => <RecentLine key={c.key} chat={c} group={g} how={how(g)} accountTag={rowTag(g, agents)} />)}
          </ul>
          <MoreButton shown={recent.lines.length} count={recent.count} size={size} onClick={() => showMore(key + "|recent")} />
        </Fold>
      ) : null}
      {starred.length ? (
        <Fold title={pagedTitle("★ Starred chats", stars.shown, starred.length)} open={stars.open} onToggle={() => toggleStarred(stars.list)}
          tip={`The chats ${where} you starred (☆ next to a chat), newest first, however old they are; not the ones listed above. Click a chat's ★ to unstar it.`}>
          <ul class="recent-list">
            {starred.slice(0, stars.shown).map(({ item: c, group: g }) => <RecentLine key={c.key} chat={c} group={g} how={how(g)} accountTag={rowTag(g, agents)} />)}
          </ul>
          <MoreButton shown={stars.shown} count={starred.length} size={size} onClick={() => showMore(stars.list)} />
        </Fold>
      ) : null}
      {plans.length ? (
        <Fold title={pagedTitle("★ Starred plans", planned.shown, plans.length)} open={planned.open} onToggle={() => toggleStarred(planned.list)} plans
          tip={`The plans ${where} you starred (☆ next to a plan), newest first, however old they are. Click one to read it; carry it out in a new chat, go back to the chat that made it, or share it with your other accounts. Click a plan's ★ to unstar it. Every plan of a project is in the Projects tab.`}>
          <ul class="recent-list">
            {plans.slice(0, planned.shown).map(({ item: p, group: g }) => <PlanLine key={p.key} plan={p} group={g} accountTag={rowTag(g, agents)} />)}
          </ul>
          <MoreButton shown={planned.shown} count={plans.length} size={size} onClick={() => showMore(planned.list)} />
        </Fold>
      ) : null}
      {files.length ? (
        <Fold title={there ? `Instructions (${there})` : "Instructions"} open={!!ui.starred[filesKey]} onToggle={() => toggleStarred(filesKey)}
          tip={`What each agent ${where} reads at the start of every chat: your own rules for it. Click one to read it; one that isn't there yet can be created.`}>
          <ul class="recent-list">
            {files.map((f) => <InstructionsLine key={f.item.key} memory={f.item} group={f.group} groups={f.groups} tag={instructionsTag(f.groups, agents)} />)}
          </ul>
        </Fold>
      ) : null}
    </>
  );
}

// A list's heading, which folds it (kept: util/ui.ts), and the list under it while it's open
function Fold({ title, tip, open, plans = false, onToggle, children }: { title: string; tip: string; open: boolean; plans?: boolean; onToggle: () => void; children: ComponentChildren }) {
  return (
    <div class={"recent" + (plans ? " plans" : "")}>
      <button type="button" class="recent-toggle small" aria-expanded={open} title={tip} onClick={onToggle}>
        <Icon name={I.folded} class={open ? "open" : ""} />
        {title}
      </button>
      {open ? children : null}
    </div>
  );
}

// The page in sight (its host shows it, its window isn't minimized) and done starting: a check answered, or this
// computer's failed (said why)
function pageSettled(): boolean {
  const v: ViewState | null = viewState.get();
  return hostVisible.get() && pageVisible.get() && !!v && (checkAnswered(v.status, allGroups(v.status, v.hosts)) || !!v.errorText);
}

// run once the page is idle (within IDLE_MS at most); the cancel
const IDLE_MS = 5000;
function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(run, { timeout: IDLE_MS });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 0);
  return () => clearTimeout(id);
}
