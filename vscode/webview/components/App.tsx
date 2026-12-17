import {
  agentsRunning,
  allGroups,
  checkAnswered,
  countStates,
  headlineText,
  hereChecked,
  heroMood,
  heroWaiting,
  highUsageText,
  hostAnswered,
  maxFiveHour,
  overallState,
  setClock,
  stateText,
  thisWindowFirst,
} from "../../../core/src/shared/model";
import { Component, type ComponentChildren } from "preact";
import type { HostState, ViewState } from "../../../core/src/shared/types";
import { useEffect, useRef, useState } from "preact/hooks";
import { editorTab } from "../env";
import { pets } from "../pets";
import { FocusView } from "./FocusView";
import { ProjectsView } from "./ProjectsView";
import type { HeroInput } from "../pets/api";
import { chatRefOf, contextFullText, groupKeyOf } from "../util/chat";
import { onPageScroll, pageScrollTop } from "../util/pageScroll";
import { useStore } from "../util/store";
import { petColorsVersion, viewState } from "../util/stores";
import { TAB_ORDER, uiState } from "../util/ui";
import { ViewContext } from "./context";
import { GroupSection } from "./GroupSection";
import { UnseenLines } from "./UnseenLines";
import { Header } from "./Header";
import { HeroStage } from "./HeroStage";
import { HostSection } from "./HostSection";
import { Messages } from "./Messages";
import { PermsView } from "./PermsView";
import { Reading } from "./Reading";
import { HereRunning, ThisComputerHead } from "./ThisComputer";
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

// One account's (or host's) section: if drawing it fails, the others still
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

// The Talpy Den tab's big Talpy and chats while another tab shows: kept,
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
// list scrolls), then this computer's accounts, then each SSH host's.
export function App() {
  const state = useStore(viewState);
  setClock(state?.settings.clock); // (before anything below reads a time)
  // pets changed color: repaint the bars next to their rows
  useStore(petColorsVersion);
  const scrolled = useScrolled();
  // How lively Talpy is: playful (his tricks, props, jokes, cookies and games), quiet or still
  const level = state?.settings.talpyLevel ?? "playful";
  useEffect(() => pets.setLevel(level), [level]);
  const { tab, focus } = useStore(uiState);
  const week = tab === "week";
  const perms = tab === "perms";
  const projectsTab = tab === "projects";
  const chatsTab = !week && !perms && !projectsTab;
  // A tab slides in from the side it's on (Talpy Den | Projects | Permissions | Recap)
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
    highUsageText: highUsageText(groups),
    contextFullText: contextFullText(groups, (key) => pets.petColor(key)),
    maxFiveHour: maxFiveHour(groups),
    agentsRunning: agentsRunning(groups),
    waiting: waiting ? chatRefOf(waiting.session, waiting.group.host) : null,
    waitingState: waiting ? stateText(waiting.session, Date.now()) : "",
  };
  const local = state.status ? state.status.groups : [];
  const hostsInOrder = thisWindowFirst(state.hosts);
  const hostSection = (h: HostState) => (
    <Guarded key={h.name} what={h.name}>
      {/* its last answer, also when the last check failed (dimmed): allGroups leaves that one out */}
      <HostSection host={h} groups={(h.result?.groups ?? []).map((g) => ({ ...g, host: h.name }))} />
    </Guarded>
  );
  // the plan usage bars' label column: one width in every account (the widest
  // window label shown), so their bars line up
  const labelChars = Math.max(2, ...groups.flatMap((g) => (g.limits?.windows ?? []).map((w) => w.label.length)));

  return (
    <ViewContext.Provider value={state}>
      <div class={appClass} style={{ "--usage-label-w": `${labelChars + 0.5}ch` }}>
        <div class={"top" + (scrolled ? " scrolled" : "")}>
          <Header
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
        </div>
        {week ? (
          <main key="week" {...tabIn}>
            <Guarded what="the week">
              <WeekView hosts={state.hosts.filter((h) => h.ok && !!h.result).map((h) => h.name)}
                currency={state.settings.recapCurrency ?? "EUR"} hereHidden={hereHidden} />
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
              <PermsView rules={state.settings.recapRules !== false} />
            </Guarded>
          </main>
        ) : null}
        <Kept shown={chatsTab} state={state}>
          <main key="chats" hidden={!chatsTab} {...tabIn}>
            <Messages state={state} />
            {!hereChecked(state.status) && !state.errorText ? <Reading text="Looking for your chats…" /> : null}
            {focus && state.status ? (
              <Guarded what="the focus view">
                <FocusView groups={groups} />
              </Guarded>
            ) : null}
            {/* a Remote-SSH window's host first ("this window"), then this computer's accounts, then the other hosts */}
            {(focus ? [] : hostsInOrder.first).map(hostSection)}
            {/* (with SSH hosts or containers shown, this computer's accounts get a head of their own, so they don't read
                as a host's, with the eye that hides this computer or shows it again) */}
            {!focus && state.hosts.length > 0 ? (
              <ThisComputerHead machine={state.status?.host?.split(".")[0] ?? ""} hidden={hereHidden} lead={hostsInOrder.first.length === 0}
                demo={!!state.demo} />
            ) : null}
            {/* (hidden: its chats that run or wait for you alone, rows with nothing else of it, once its status is in) */}
            {!focus && hereHidden && state.status ? (
              <Guarded what="this computer's running chats">
                <HereRunning groups={local} />
              </Guarded>
            ) : null}
            {(focus || hereHidden ? [] : local).map((g) => (
              <Guarded key={groupKeyOf(g)} what={g.name}>
                <GroupSection group={g} accounts={local.length} />
              </Guarded>
            ))}
            {/* chats that keep going and tasks queued on hosts that aren't shown: they go on all the same */}
            {!focus && state.status ? <UnseenLines shown={state.hosts.map((h) => h.name)} /> : null}
            {/* No account here, but SSH hosts shown: one quiet line where this computer's accounts go (none while it's hidden) */}
            {!focus && state.status && !hereHidden && local.length === 0 && state.hosts.length > 0 ? (
              <div class="no-sessions muted">No Claude Code config on this computer</div>
            ) : null}
            {(focus ? [] : hostsInOrder.rest).map(hostSection)}
            {state.status && groups.length === 0 && state.hosts.length === 0 ? (
              <div class="empty">
                <p class="empty-title">No Claude Code chats yet</p>
                <p>
                  Your Claude Code chats show up here once you start <code>claude</code> in a terminal or open
                  Claude in VS Code. Talpy Den looks in ~/.claude and ~/.claude-*; other folders go in its settings
                  (Extra Config Dirs).
                </p>
                <p class="muted">
                  {editorTab
                    ? "Chats on other machines: add SSH hosts with the SSH hosts button above."
                    : "Chats on other machines: add SSH hosts from the view's title bar."}
                </p>
              </div>
            ) : null}
          </main>
        </Kept>
      </div>
    </ViewContext.Provider>
  );
}
