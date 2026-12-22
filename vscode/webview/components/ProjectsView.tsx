// The Projects tab: each project (a chat's git repository, else its folder),
// newest first, folded: its name, when an agent last worked there, a dot for
// each of its open chats, a button for a new chat there and one to hide it. Opened (its
// lines are made then): its open chats now, Claude's last recap of it, its
// chats (every agent's), plans and memories, each a page at a time (as Recent
// chats), each line as under its machine in the Chats tab, with the account or
// agent it's of when the project has several. Claude's come from week.py
// --projects (asked when the tab is in sight, again every 10 minutes, at the
// view's Refresh, and after a star, a hide or a delete), the other agents'
// from what Talpy Den knows of them (projects.ts: no agent is started for it);
// what goes on now from the status (the view's state). No time or money here:
// the Recap has them, by project. The machines are in the Chats tab's order,
// each under its name: a Remote-SSH window's host, this computer (its heading
// only while others show), then the other SSH hosts and containers, as read
// there (week.py --projects --on HOST), their open chats from their status:
// their lines open and change them there, as in their section of the Chats
// tab, and a plan drags only onto a project of its own machine. The header's
// Filter keeps what's of an agent, on a machine, or in a colour.

import { useEffect, useRef, useState } from "preact/hooks";
import type { Group, HostProjects, ProjectRow } from "../../../core/src/shared/types";
import { isAcp, type AgentId } from "../../../core/src/agents";
import { type ChatFilter, type Choice, filterOn, type MachineRow, rowTag } from "../../../core/src/shared/machine";
import { containerOf, duration, folderIn, hiddenCount, hostLabel, listedChats, openChatsByProject, pagedTitle, pageSizeOf, projectLists, stateText, thisWindowFirst } from "../../../core/src/shared/model";
import { groupOfLine, projectAgents, projectKept, starredNow } from "../../../core/src/shared/projects";
import { post } from "../env";
import { hideHint } from "../util/chat";
import { I, Icon } from "../util/icons";
import { useAfterFrame } from "../util/lazy";
import { useViewVisible } from "../util/petStage";
import { useStore } from "../util/store";
import { planDrag, projectsAnswer, useReadAgain } from "../util/stores";
import { pages, pagesShown, projectKey, projectListKey, projectToShow, showMore, toggleProject, uiState } from "../util/ui";
import { useView } from "./context";
import { FilterBar, useFilter } from "./FilterMenu";
import { FocusLine } from "./FocusView";
import { IconButton } from "./IconButton";
import { tagOf } from "./MachineBody";
import { MemoryLine } from "./MemoryLine";
import { MoreButton } from "./MoreButton";
import { askMove, MoveAsk } from "./MoveAsk";
import { PlanLine } from "./PlanLine";
import { Reading } from "./Reading";
import { RecentLine, reopenOf, type Reopen } from "./RecentLine";
import { pageScrollBy } from "../util/pageScroll";
import { dotClass } from "./SessionRow";
import { Spinner } from "./Spinner";
import { ThisComputerHead } from "./ThisComputer";

const NO_MATCH = "No projects match the filter";

export function ProjectsView() {
  const answer = useStore(projectsAnswer);
  const view = useView();
  const { filter, choices } = useFilter(view, "projects");
  // Asked when the tab is in sight, again every 10 minutes and at the view's
  // Refresh; gone, not read again after a star, a hide or a delete
  const visible = useViewVisible();
  // (and as this computer is hidden or shown again: its projects left out, or read)
  const hereHidden = !!view.thisComputerHidden;
  useEffect(() => {
    if (!visible) return undefined;
    post({ type: "projects" });
    const t = setInterval(() => post({ type: "projects" }), 600000);
    return () => clearInterval(t);
  }, [visible, hereHidden]);
  useReadAgain(visible, () => post({ type: "projects" }));
  useEffect(() => () => post({ type: "projects", shown: false }), []);
  // A plan dragged near the view's top or bottom edge: the view scrolls
  const dragging = !!useStore(planDrag);
  useEffect(() => {
    if (!dragging) return undefined;
    const edge = 40;
    const over = (e: DragEvent) => {
      const step = e.clientY < edge ? -12 : e.clientY > window.innerHeight - edge ? 12 : 0;
      if (step) pageScrollBy(step); // (the page's scroll: the document's, or beside the chat area its body's)
    };
    document.addEventListener("dragover", over);
    return () => document.removeEventListener("dragover", over);
  }, [dragging]);
  // Shown again (Show Hidden Projects, Plans or Memories Again, here or on a
  // host): read again, as a hide from here is (Plasma reads again after either)
  const hidden = [view.status, ...view.hosts.map((h) => h.result)]
    .reduce((n, s) => n + (s?.hiddenProjects ?? 0) + (s?.hiddenPlans ?? 0) + (s?.hiddenMemories ?? 0), 0);
  const hiddenBefore = useRef(hidden);
  useEffect(() => {
    if (visible && hidden < hiddenBefore.current) post({ type: "projects" });
    hiddenBefore.current = hidden;
  }, [hidden]);
  const bar = <FilterBar filter={filter} choices={choices} />;
  if (!answer) return <>{bar}<Reading text="Reading your chats by project…" /></>;
  // (this computer hidden: none of its own, also before the core's answer without them comes)
  const projects = hereHidden ? [] : answer.data?.projects ?? [];
  const hosts = answer.hosts ?? [];
  // (a read that failed says why, above the projects read before it, as Plasma's)
  const error = answer.error ? <div class="msg error" role="alert">Couldn't read your projects: {answer.error}</div> : null;
  // (hidden: said, with the way back, in place of its projects; never "No projects yet" for it)
  const hiddenLine = hereHidden ? (
    <div class="here-hidden-line">
      <span class="muted">This computer is hidden, so its projects aren't listed.</span>
      <IconButton icon={I.showHidden} class="text-btn" label="Show This Computer"
        title={"Show This Computer\nShows its accounts, chats, plans and memories again, here and in the Projects and Recap tabs."}
        onClick={() => post({ type: "showThisComputer" })}>
        <span class="btn-words">Show This Computer</span>
      </IconButton>
    </div>
  ) : null;
  if (!projects.length && !hosts.length && !view.hosts.length && !hereHidden) {
    return error ?? (
      <div class="empty">
        <p class="empty-title">No projects yet</p>
        <p class="muted">A project is a folder (or the git repository it's in) where you chatted with an agent.</p>
      </div>
    );
  }
  const groups = view.status?.groups ?? [];
  const now = Date.now();
  // whose lines there are, on every machine: with more than one, a project that has several says whose each is
  const agents = projectAgents([...groups, ...view.hosts.flatMap((h) => h.result?.groups ?? [])], [...projects, ...hosts.flatMap((h) => h.projects)]);
  const machineOn = (host: string) => !filter.machines.length || filter.machines.includes(host);
  // (in the Chats tab's order; one read whose section there is gone stays last)
  const inOrder = thisWindowFirst(view.hosts);
  const first = new Set(inOrder.first.map((h) => h.name));
  const rest = [...inOrder.rest.flatMap((h) => hosts.filter((r) => r.host === h.name)), ...hosts.filter((r) => !view.hosts.some((h) => h.name === r.host))];
  const here = machineOn("");
  const above = hosts.filter((h) => first.has(h.host) && machineOn(h.host));
  const below = rest.filter((h) => machineOn(h.host));
  // (lead: the first thing in the tab, no line above it)
  const section = (h: HostProjects) => <HostProjectsSection key={h.host} read={h} lead={h === above[0] || (!here && !above.length && h === below[0])} now={now} agents={agents} filter={filter} />;
  return (
    <div class="projects">
      {bar}
      {above.map(section)}
      {here ? (
        <>
          {view.hosts.length ? (
            <ThisComputerHead machine={view.status?.host?.split(".")[0] ?? ""} hidden={hereHidden} lead={!above.length} demo={!!view.demo} tab="projects" />
          ) : null}
          {error}
          {hiddenLine}
          {projects.length ? <ProjectList projects={projects} hiddenPaths={answer.data?.hiddenPaths} groups={groups} now={now} agents={agents} filter={filter} />
            : hereHidden || error ? null : <div class="muted host-empty">No projects on this computer yet</div>}
        </>
      ) : null}
      {below.map(section)}
      {/* (the filter's machines alone, and none of them read: a host that hasn't answered) */}
      {!here && !above.length && !below.length ? <div class="muted host-empty">{NO_MATCH}</div> : null}
    </div>
  );
}

// An SSH host's projects (or a container's), under its name as its section
// in the Chats tab: what was read there (still reading, why it couldn't, or
// that it has none), each project with its open chats from the host's status
function HostProjectsSection({ read, lead, now, agents, filter }: { read: HostProjects; lead: boolean; now: number; agents: readonly Choice[]; filter: ChatFilter }) {
  const view = useView();
  const result = view.hosts.find((h) => h.name === read.host)?.result ?? null;
  const groups = (result?.groups ?? []).map((g) => ({ ...g, host: read.host }));
  const name = hostLabel(read.host);
  const container = containerOf(read.host);
  const hidden = (["chats", "plans", "memories", "projects"] as const).reduce((n, kind) => n + hiddenCount(result, kind), 0);
  return (
    <section class={"host project-host" + (lead ? " lead" : "")} aria-label={container ? `Container ${name}` : `SSH host ${read.host}`}>
      <div class="host-head">
        <Icon name={container ? I.container : I.host} class="host-icon" />
        <h2 class="host-name" title={name}>{container ? container.name : read.host}</h2>
        <span class="spacer" />
        {read.busy ? <Spinner label={`Reading the projects on ${name}…`} /> : null}
        {hidden > 0 ? (
          <IconButton
            icon={I.showHidden}
            label="Show hidden ones again…"
            title={`Show hidden ones again…\nThe chats, plans, memories or projects of ${name} you hid (${hidden})`}
            onClick={() => post({ type: "showHidden", host: read.host })}
          />
        ) : null}
      </div>
      {!read.ok ? <div class="msg error" role="alert">Couldn't read the projects on {name}: {read.error}</div> : null}
      {read.projects.length ? <ProjectList projects={read.projects} hiddenPaths={read.hiddenPaths} host={read.host} groups={groups} now={now} agents={agents} filter={filter} />
        : read.busy ? <Reading text={`Reading the chats on ${name} by project…`} />
        : read.ok ? <div class="muted host-empty">{`No projects on ${name} yet`}</div> : null}
    </section>
  );
}

// A machine's projects that the filter keeps something of, that alone in each; one quiet line when it keeps none
function ProjectList({ projects, hiddenPaths, host = "", groups, now, agents, filter }:
    { projects: ProjectRow[]; hiddenPaths?: string[]; host?: string; groups: Group[]; now: number; agents: readonly Choice[]; filter: ChatFilter }) {
  const view = useView();
  const ui = useStore(uiState);
  // (each open chat in its closest project only; one you hid counts, so its chats show in no other)
  const open = openChatsByProject([...projects, ...(hiddenPaths ?? []).map((path) => ({ path }))], groups.flatMap((g) => g.sessions));
  const shown = projects.flatMap((p) => {
    const here = ((p.path && open.get(p.path)) || []).flatMap((session): MachineRow[] => {
      const group = groups.find((g) => g.sessions.includes(session));
      return group ? [{ session, group }] : [];
    });
    return projectKept(view.status, p, here, host || undefined, filter) ?? [];
  });
  if (!shown.length && filterOn(filter)) return <div class="muted host-empty">{NO_MATCH}</div>;
  return (
    <>
      {shown.map(({ p, here }) => {
        const key = projectKey(p.path, host);
        return <Project key={key} p={p} host={host} groups={groups} open={!!ui.projects[key]} now={now} here={here} agents={agents} />;
      })}
    </>
  );
}

// One project: its line, and opened, what's in it (host: an SSH host's, its
// accounts in groups as that host's status has them; "" this computer's)
function Project({ p, host = "", groups, open, here, now, agents }:
  { p: ProjectRow; host?: string; groups: Group[]; open: boolean; here: readonly MachineRow[]; now: number; agents: readonly Choice[] }) {
  const card = useRef<HTMLElement>(null);
  const key = projectKey(p.path, host);
  // (opened from the Recap: brought into view)
  const toShow = useStore(projectToShow);
  useEffect(() => {
    if (toShow && toShow === key && card.current) {
      card.current.scrollIntoView({ block: "start" });
      projectToShow.set("");
    }
  }, [toShow]);
  // (a plan whose chat is gone: its folder isn't known)
  const unfiled = !p.path;
  // (a new chat's account: the one Claude last worked here on)
  const profileDir = p.chats.find((c) => !isAcp(c.profileDir as AgentId))?.profileDir ?? p.plans[0]?.profileDir ?? p.memories[0]?.profileDir ?? "";
  // A plan dragged here from another project of the same machine (or the
  // plans whose chat is gone): this card lights up, and a drop asks to move it
  // here (MoveAsk at its top); its own project, a folder that's gone and the
  // plans whose chat is gone take none
  const drag = useStore(planDrag);
  const [over, setOver] = useState(false);
  const takes = !!drag && !!p.path && !p.gone && drag.host === host && drag.from !== p.path;
  useEffect(() => {
    if (!drag) setOver(false);
  }, [drag]);
  return (
    <section
      class={"project" + (over && takes ? " drop-target" : "")}
      ref={card}
      onDragOver={takes ? (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        setOver(true);
      } : undefined}
      onDragLeave={(e) => {
        if (!card.current?.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={takes ? (e) => {
        e.preventDefault();
        setOver(false);
        const d = planDrag.get();
        planDrag.set(null);
        if (d) askMove("drop|" + key, { groupId: d.groupId, ...(host ? { host } : {}), id: d.id, folder: p.path }, false);
      } : undefined}
    >
      <div class="project-head">
        <button type="button" class="project-name" aria-expanded={open} onClick={() => toggleProject(key)}>
          <span class={"chevron" + (open ? " open" : "")} aria-hidden="true"><Icon name={I.folded} /></span>
          <span class="project-title">
            <strong>{unfiled ? "Plans whose chat is gone" : p.name}</strong>
            <span class="small muted project-meta" title={p.path || undefined}>
              {unfiled ? "Their folder isn't known any more"
                : `${p.gone ? `${p.short} (not there any more)` : p.short} · last at work ${duration(Math.max(60000, now - p.lastAt))} ago`}
            </span>
          </span>
        </button>
        {/* a dot for each of its open chats, in its state's color, at the top right */}
        {here.length ? (
          <span class="project-dots" title={`${here.length} open ${here.length === 1 ? "chat" : "chats"}\n` + here.map(({ session: s }) => `${s.name}: ${stateText(s, now)}`).join("\n")}>
            {here.map(({ session: s }) => <span key={s.key} class={`focus-dot ${dotClass(s)}`} aria-hidden="true" />)}
          </span>
        ) : null}
        {/* on hover (or Tab), over the end of its folder's line: the dots stay in sight, and nothing moves */}
        {unfiled ? null : (
          <span class="project-actions">
            <button type="button" class="icon-btn" title={`New chat here\n${host ? hostLabel(host) + ":" : ""}${p.short}`} aria-label="New chat here"
              onClick={() => post({ type: "newChatIn", path: p.path, short: p.short, profileDir, ...(host ? { host } : {}) })}>
              <Icon name={I.newChat} />
            </button>
            <button type="button" class="icon-btn" title={`Hide this project\n${hideHint("projects", host || undefined)}`} aria-label="Hide this project"
              onClick={() => post({ type: "hide", kind: "projects", id: p.path, ...(host ? { host } : {}) })}>
              <Icon name={I.hide} />
            </button>
          </span>
        )}
      </div>
      {unfiled ? null : <MoveAsk itemKey={"drop|" + key} />}
      {open ? <ProjectDetails p={p} projectKey={key} host={host} groups={groups} here={here} agents={agents} /> : null}
    </section>
  );
}

// An opened project: its open chats now, Claude's last recap of it, then its
// chats (not the ones listed as running chats), plans and memories
function ProjectDetails({ p, projectKey: pk, host, groups, here, agents }:
    { p: ProjectRow; projectKey: string; host: string; groups: Group[]; here: readonly MachineRow[]; agents: readonly Choice[] }) {
  const view = useView();
  const shownPages = useStore(pages);
  const size = pageSizeOf(view.settings.recentChats);
  const lists = projectLists({ ...p, chats: starredNow(p.chats, view.status, host) }, listedChats(groups), {
    chats: pagesShown(shownPages, projectListKey(pk, "chats")),
    plans: pagesShown(shownPages, projectListKey(pk, "plans")),
    memories: pagesShown(shownPages, projectListKey(pk, "memories")),
  }, size);
  // (each line on its account there: how its chats reopen, once for each)
  const hows = new Map<string, Reopen>();
  const howOf = (g: Group): Reopen => hows.get(g.id) ?? hows.set(g.id, reopenOf(view, g)).get(g.id)!;
  // (an open chat of one nothing else here is of, since the last read, counts too)
  const tagged = lists.tagged || new Set([...p.accounts, ...here.map((r) => r.group.name)]).size > 1;
  const tag = (g: Group, account: string) => (tagged ? rowTag(g, agents) || account : undefined);
  // (its plans and memories a frame after its chats: the project opens at once)
  const rest = useAfterFrame();
  // (the folder column takes room only while a line shown is in a folder
  // below the project's, one for the three lists so their times line up, as Plasma's)
  const belowProject = [
    ...lists.chats.slice(0, lists.chatsShown).map((c) => folderIn(c.cwd, p.path, c.cwdShort || "~")),
    ...(rest ? lists.plans.slice(0, lists.plansShown).map((x) => folderIn(x.cwd, p.path, x.cwdShort)) : []),
    ...(rest ? lists.memories.slice(0, lists.memoriesShown).map((m) => (m.type === "account" ? "every folder" : folderIn(m.folder, p.path, m.folderShort))) : []),
  ].some((f) => !!f);
  const listClass = "recent-list" + (belowProject ? "" : " no-folders");
  // what goes on there now: the focus view's lines (as Plasma's)
  const active = here.map(({ session: s, group: g }) => (
    <FocusLine key={s.key} item={{ key: s.key, session: s, group: g }} tag={tagged ? tagOf(g, agents) : undefined} inPlace />
  ));
  return (
    <div class="project-details">
      {active.length ? (
        <>
          <div class="project-list">{`Active chats (${active.length})`}</div>
          {active}
        </>
      ) : null}
      {p.recap?.text ? <p class="project-recap">“{p.recap.text}”</p> : null}
      {lists.chats.length ? (
        <>
          <div class="project-list">{pagedTitle("Chats", lists.chatsShown, lists.chats.length)}</div>
          <ul class={listClass}>
            {lists.chats.slice(0, lists.chatsShown).map((c) => {
              const g = groupOfLine(groups, c, host);
              return g ? <RecentLine key={c.key} chat={c} group={g} how={howOf(g)} project={p.path} accountTag={tag(g, c.account)} /> : null;
            })}
          </ul>
          <MoreButton shown={lists.chatsShown} count={lists.chats.length} size={size} onClick={() => showMore(projectListKey(pk, "chats"))} />
        </>
      ) : null}
      {rest && lists.plans.length ? (
        <>
          <div class="project-list">{pagedTitle("Plans", lists.plansShown, lists.plans.length)}</div>
          <ul class={listClass}>
            {lists.plans.slice(0, lists.plansShown).map((x) => {
              const g = groupOfLine(groups, x, host);
              return g ? <PlanLine key={x.key} plan={x} group={g} project={p.path} accountTag={tag(g, x.account)} chatGoneCard={!p.path} /> : null;
            })}
          </ul>
          <MoreButton shown={lists.plansShown} count={lists.plans.length} size={size} onClick={() => showMore(projectListKey(pk, "plans"))} />
        </>
      ) : null}
      {rest && lists.memories.length ? (
        <>
          <div class="project-list">{pagedTitle("Memories", lists.memoriesShown, lists.memories.length)}</div>
          <ul class={listClass}>
            {lists.memories.slice(0, lists.memoriesShown).map((m) => {
              const g = groupOfLine(groups, m, host);
              return g ? <MemoryLine key={m.key} memory={m} group={g} project={p.path} accountTag={tag(g, m.account)} /> : null;
            })}
          </ul>
          <MoreButton shown={lists.memoriesShown} count={lists.memories.length} size={size} onClick={() => showMore(projectListKey(pk, "memories"))} />
        </>
      ) : null}
    </div>
  );
}
