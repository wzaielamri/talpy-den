import {
  agentsRunning,
  allGroups,
  checkAnswered,
  countStates,
  headlineText,
  hereChecked,
  heroMood,
  heroWaiting,
  highUsage,
  hostAnswered,
  maxFiveHour,
  overallState,
  setClock,
  stateText,
  thisWindowFirst,
} from "../../../core/src/shared/model";
import { Component, type ComponentChildren } from "preact";
import { agentChoices, filterOn, hiddenNeeding } from "../../../core/src/shared/machine";
import type { Group, HostState, ViewState } from "../../../core/src/shared/types";
import { useEffect, useRef, useState } from "preact/hooks";
import { editorTab, post } from "../env";
import { pets } from "../pets";
import { FocusView } from "./FocusView";
import { ProjectsView } from "./ProjectsView";
import type { HeroInput } from "../pets/api";
import { chatRefOf, contextFullText } from "../util/chat";
import { chatColors } from "../util/chatColors";
import { onPageScroll, pageScrollTop } from "../util/pageScroll";
import { useStore } from "../util/store";
import { petsVersion, viewState } from "../util/stores";
import { shell } from "../util/shell";
import { TAB_ORDER, uiState } from "../util/ui";
import { ViewContext } from "./context";
import { FilterBar, useFilter } from "./FilterMenu";
import { UnseenLines } from "./UnseenLines";
import { Header } from "./Header";
import { HeroStage } from "./HeroStage";
import { HostSection } from "./HostSection";
import { MachineBody } from "./MachineBody";
import { ActionLines, Messages } from "./Messages";
import { PermsView } from "./PermsView";
import { Reading } from "./Reading";
import { ThisComputerHead } from "./ThisComputer";
import { UsagePart } from "./UsagePart";
import { WeekView } from "./WeekView";

const appClass = "app" + (editorTab ? " tab" : "");

// A shadow under the sticky top once the list scrolls under it (the page's scroll: the document's, or beside the chat
// area its body's, util/pageScroll.ts)
function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(pageScrollTop() > 0);
    onScroll();
    return onPageScroll(onScroll);
  }, []);
  return scrolled;
}

// One machine's section: if drawing it fails, the others still
// show, and it says so instead of the view going blank
class Guarded extends Component<{ what: string; children: ComponentChildren }, { failed: string }> {
  state = { failed: "" };
  componentDidCatch(error: unknown): void {
    this.setState({ failed: error instanceof Error ? error.message : String(error) });
  }
  componentDidUpdate(previous: { children: ComponentChildren }): void {
    if (this.state.failed && previous.children !== this.props.children) this.setState({ failed: "" }); // new data: try again
  }
  render() {
    return this.state.failed ? (
      <div class="msg error" role="alert">
        Couldn't show {this.props.what}: {this.state.failed}
      </div>
    ) : (
      this.props.children
    );
  }
}

// The Chats tab's big Talpy and chats while another tab shows: kept,
// hidden, as Plasma only hides them, so the pets stay where they stand (paused
// while hidden, as in a hidden view: what happens meanwhile they act out once
// they show again). Not drawn again until the tab shows, with the newest state
// then; children read that state from here (ViewContext), not from each poll
class Kept extends Component<{ shown: boolean; state: ViewState; children: ComponentChildren }> {
  shouldComponentUpdate(next: { shown: boolean }): boolean {
    return next.shown || this.props.shown; // (once more as it hides)
  }
  render() {
    return <ViewContext.Provider value={this.props.state}>{this.props.children}</ViewContext.Provider>;
  }
}

// The popup's layout: header and the big Talpy on top (they stay while the
// list scrolls), then on the Chats tab the plan usage and a section per machine:
// this computer's, then each SSH host's and container's.
export function App() {
  const state = useStore(viewState);
  setClock(state?.settings.clock); // (before anything below reads a time)
  useStore(petsVersion); // (contextFullText: the chats with no pet of their own)
  const scrolled = useScrolled();
  // How lively Talpy is: playful (his tricks, props, jokes, cookies and games), quiet or still
  const level = state?.settings.talpyLevel ?? "playful";
  useEffect(() => pets.setLevel(level), [level]);
  const { tab, focus } = useStore(uiState);
  const { filter, choices } = useFilter(state, tab);
  const week = tab === "week";
  const perms = tab === "perms";
  const projectsTab = tab === "projects";
  const chatsTab = !week && !perms && !projectsTab;
  // A tab slides in from the side it's on (Chats | Projects | Permissions | Recap)
  const lastTab = useRef(tab);
  const tabFrom = useRef(0);
  if (lastTab.current !== tab) {
    tabFrom.current = TAB_ORDER.indexOf(tab) > TAB_ORDER.indexOf(lastTab.current) ? 1 : -1;
    lastTab.current = tab;
  }
  const tabIn = tabFrom.current ? { class: "content tab-in", style: { "--tab-from": `${tabFrom.current * 24}px` } } : { class: "content" };

  if (!state)
    return (
      <div class={appClass}>
        <div class="content">
          <Reading text="Looking for your chats…" />
        </div>
      </div>
    );

  // (Hide This Computer: the core sent each of its accounts with only its chats that run or wait for you, and none of its
  // lists, model.ts dashboardState; one with no such chat counts for nothing above, Talpy's usage line and the Focus
  // view included)
  const hereHidden = !!state.thisComputerHidden;
  const shownStatus = hereHidden && state.status ? { ...state.status, groups: state.status.groups.filter((g) => g.sessions.length) } : state.status;
  const groups = allGroups(shownStatus, state.hosts);
  const counts = countStates(groups);
  const overall = overallState(groups, counts);
  const waiting = heroWaiting(state.status, groups); // (a button once a check answered: the headline says so then)
  const hero: HeroInput = {
    mood: heroMood(state, overall, groups),
    headline: headlineText(state, counts, hostAnswered(groups)),
    counts,
    highUsage: highUsage(groups, state.now),
    contextFullText: contextFullText(groups, pets.hasPet),
    maxFiveHour: maxFiveHour(groups),
    agentsRunning: agentsRunning(groups),
    waiting: waiting ? chatRefOf(waiting.session, waiting.group.host) : null,
    waitingState: waiting ? stateText(waiting.session, Date.now()) : "",
  };
  const local = state.status ? state.status.groups : [];
  const hostsInOrder = thisWindowFirst(state.hosts);
  // whose chats there are, on every machine (its last answer's too): with more than one, each row says whose it is
  const agents = agentChoices([...local, ...state.hosts.flatMap((h) => h.result?.groups ?? [])]);
  const machineOn = (host: string) => !filter.machines.length || filter.machines.includes(host);
  const hiddenNeeds = filterOn(filter) ? hiddenNeeding(state.status, groups, filter, chatColors()) : 0;
  const hostSection = (h: HostState) => (
    <Guarded key={h.name} what={h.name}>
      {/* its last answer, also when the last check failed (dimmed): allGroups leaves that one out */}
      <HostSection host={h} groups={(h.result?.groups ?? []).map((g) => ({ ...g, host: h.name }))} agents={agents} filter={filter} />
    </Guarded>
  );

  return (
    <ViewContext.Provider value={state}>
      <div class={appClass}>
        <div class={"top" + (scrolled ? " scrolled" : "")}>
          <Header
            state={state}
            overall={overall}
            counts={counts}
            groups={groups}
            hosts={state.hosts}
            answered={checkAnswered(state.status, groups)}
            unavailable={!hereChecked(state.status) && !!state.errorText}
            heroShown={state.settings.showPet}
            containers={state.settings.showContainers !== false}
            still={level === "still"}
          />
          {state.settings.showPet ? (
            <Kept shown={chatsTab} state={state}>
              <HeroStage input={hero} groups={groups} shown={chatsTab} />
            </Kept>
          ) : null}
          <ActionLines state={state} />
        </div>
        {week ? (
          <main key="week" {...tabIn}>
            <Guarded what="the week">
              <WeekView hosts={state.hosts.filter((h) => h.ok && !!h.result).map((h) => h.name)}
                currency={state.settings.recapCurrency ?? "EUR"} hereHidden={hereHidden} filter={filter} choices={choices} agents={agents} />
            </Guarded>
          </main>
        ) : projectsTab ? (
          <main key="projects" {...tabIn}>
            <Guarded what="the projects">
              <ProjectsView />
            </Guarded>
          </main>
        ) : perms ? (
          <main key="perms" {...tabIn}>
            <Guarded what="the permissions">
              <PermsView state={state} />
            </Guarded>
          </main>
        ) : null}
        <Kept shown={chatsTab} state={state}>
          <main key="chats" hidden={!chatsTab} {...tabIn}>
            <Messages state={state} />
            <FilterBar filter={filter} choices={choices} hidden={hiddenNeeds} />
            {!hereChecked(state.status) && !state.errorText && !state.onWindows ? <Reading text="Looking for your chats…" /> : null}
            {focus && state.status ? (
              <Guarded what="the focus view">
                <FocusView groups={groups} agents={agents} filter={filter} />
              </Guarded>
            ) : null}
            {/* the plan usage, each account's and agent's once, a host's last answer's too */}
            {!focus && state.status ? (
              <Guarded what="the plan usage">
                <UsagePart groups={[...(shownStatus?.groups ?? []), ...state.hosts.flatMap((h) => (h.result?.groups ?? []).map((g) => ({ ...g, host: h.name })))]} />
              </Guarded>
            ) : null}
            {/* a Remote-SSH window's host first ("this window"), then this computer, then the other hosts */}
            {(focus ? [] : hostsInOrder.first).filter((h) => machineOn(h.name)).map(hostSection)}
            {/* (with SSH hosts or containers shown, this computer has a heading as they do, with the eye that hides it or
                shows it again) */}
            {!focus && state.hosts.length > 0 && machineOn("") ? (
              <ThisComputerHead machine={state.status?.host?.split(".")[0] ?? ""} hidden={hereHidden} lead={hostsInOrder.first.length === 0}
                demo={!!state.demo} groups={local} filter={filter} />
            ) : null}
            {/* (hidden: its chats that run or wait for you alone, rows with nothing else of it, once its status is in) */}
            {!focus && state.status && (local.length || hereHidden) && machineOn("") ? (
              <Guarded what="this computer's chats">
                <MachineBody groups={local} agents={agents} filter={filter} bare={hereHidden} />
              </Guarded>
            ) : null}
            {/* chats that keep going and tasks queued on hosts that aren't shown: they go on all the same */}
            {!focus && state.status ? <UnseenLines shown={state.hosts.map((h) => h.name)} /> : null}
            {/* Nothing here, but SSH hosts shown: one quiet line where this computer's chats go (none while it's hidden) */}
            {!focus && state.status && !hereHidden && local.length === 0 && state.hosts.length > 0 && machineOn("") ? (
              <div class="no-sessions muted">No chats on this computer yet</div>
            ) : null}
            {(focus ? [] : hostsInOrder.rest).filter((h) => machineOn(h.name)).map(hostSection)}
            {state.status && groups.length === 0 && state.hosts.length === 0 ? <NoChats /> : null}
          </main>
        </Kept>
      </div>
    </ViewContext.Provider>
  );
}

// Nothing yet: no chats, no accounts, no agents and no other machine
function NoChats() {
  return (
    <div class="empty">
      <p class="empty-title">No chats yet</p>
      <p>
        Your chats with coding agents show up here: Claude Code, Codex, Gemini CLI, GitHub Copilot, a model server of your own and more. Start one with New
        Chat…, or add the agent you use first.
      </p>
      <p class="empty-actions">
        <button type="button" class="btn" onClick={() => post({ type: "newChat" })}>New Chat…</button>
        <button type="button" class="btn secondary" onClick={() => post({ type: "addAgent" })}>Add Agent…</button>
      </p>
      <p class="muted">
        Claude Code's chats are found on their own, also the ones you start outside Talpy Den. Any other agent's show up once you've added the agent
        and started a chat with it here.
        {shell === "app" ? " Chats on other machines: Show SSH Hosts and Containers…, in the toolbar."
          : editorTab ? " Chats on other machines: Show SSH Hosts…, above." : " Chats on other machines: Show SSH Hosts and Containers…, in the view's title bar."}
      </p>
    </div>
  );
}
