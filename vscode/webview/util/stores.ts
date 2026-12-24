// What the extension last sent, and whether anyone can see the view.

import type { DeleteTarget, HostMessage, LiveView, MoveAnswer, MoveTarget, ViewState } from "../../../core/src/shared/types";
import { createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { createStore, type Store } from "./store";

export const viewState = createStore<ViewState | null>(null);

// What this computer's running chats do now (live mode), by session id: with
// each state, and between states as each step comes (its own message, so a
// step doesn't send the whole state)
export const liveViews = createStore<Record<string, LiveView>>({});

// The live views a row reads (useLiveView): the dashboard's (liveViews, held as the dashboard's drawing is while nobody
// sees it), or a chat area card's, the newest ones (area/areaStore.ts newestLive: the area is never held)
export const LiveViewsContext = createContext<Store<Record<string, LiveView>>>(liveViews);

// The extension says when the view is hidden (another view in front, the
// sidebar closed); the page's own visibility covers a minimized window.
export const hostVisible = createStore(true);
export const pageVisible = createStore(document.visibilityState !== "hidden");

// Bumped when which chats have a pet of their own changes: the big Talpy speaks for the others
export const petsVersion = createStore(0);

// The Recap tab's last answer (the extension runs week.py when the tab asks)
export const weekAnswer = createStore<Extract<HostMessage, { type: "week" }> | null>(null);

// The Recap's Your plan's limits over time, as last read (week.py --limits):
// asked for once it's in sight, for an account and a round of reading
// (limitsRound: bumped by the Refresh and the tab's 10-minute read) at a
// time, the one asked last (limitsAsked: "account|round")
export const limitsAnswer = createStore<Extract<HostMessage, { type: "limits" }> | null>(null);
export const limitsRound = createStore(0);
export const limitsAsked = createStore("");

// What allowing (or taking back) a rule of the Recap tab's did
export const weekRuleAnswer = createStore<Extract<HostMessage, { type: "weekRule" }> | null>(null);
export const weekRevokeAnswer = createStore<Extract<HostMessage, { type: "weekRevoke" }> | null>(null);
export const permsAnswer = createStore<Extract<HostMessage, { type: "perms" }> | null>(null);
// (the rules that wait for GitHub Copilot's chats to be done, and how those that waited went)
export const ruleWaits = createStore<Extract<HostMessage, { type: "ruleWaits" }> | null>(null);
export const projectsAnswer = createStore<Extract<HostMessage, { type: "projects" }> | null>(null);

// Bumped at the view's Refresh (its title bar's, an editor tab's header's):
// the Recap, Permissions or Projects tab in sight reads again, as when it
// opens (they have no button of their own for it)
export const readAgain = createStore(0);
// ...and the Recap once more, when the plan usage that Refresh fetched came in
export const recapAgain = createStore(0);

// read() at each Refresh while visible (the latest read: the days shown now);
// recap: at recapAgain too
export function useReadAgain(visible: boolean, read: () => void, recap = false): void {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    if (!visible) return undefined;
    const stops = [readAgain, ...(recap ? [recapAgain] : [])].map((s) => s.subscribe(() => latest.current()));
    return () => stops.forEach((stop) => stop());
  }, [visible, recap]);
}

// One chat's live view: a row re-renders when its own view changes, not at
// every other chat's step
export function useLiveView(sessionId: string, on: boolean): LiveView | undefined {
  const views = useContext(LiveViewsContext);
  const pick = () => (on ? views.get()[sessionId] : undefined);
  const [, bump] = useState(0);
  const current = pick();
  useEffect(() => {
    if (!on) return undefined;
    let last = pick();
    const check = () => {
      const v = pick();
      if (v !== last) {
        last = v;
        bump((n) => n + 1);
      }
    };
    check(); // (it may have changed between this render and subscribing)
    return views.subscribe(check);
  }, [sessionId, on, views]);
  return current;
}

// The question under a line once its Delete… is clicked, one at a time (as
// Plasma's): busy while the extension looks at what it would delete, then the
// question, or why it can't be deleted (message)
export interface DeleteAsk {
  key: string; // the line's
  what: DeleteTarget;
  busy: boolean;
  question: string;
  message: string;
}
export const deleteAsk = createStore<DeleteAsk | null>(null);

// The question before a plan moves into a project (Move to Project…, or a
// plan dropped on another project's card), one at a time: busy while the
// extension looks where it would go, then its answer, or why it can't
// (message); keepThere: "Keep this project's new plans there too"
export interface MoveAsk {
  key: string; // the line's, or "drop|" + the card's folder
  target: MoveTarget;
  pick: boolean; // the projects to pick from show
  busy: boolean;
  answer: MoveAnswer | null;
  message: string;
  keepThere: boolean;
}
export const moveAsk = createStore<MoveAsk | null>(null);

// A plan dragged by its name in the Projects tab: {key, groupId, from (its card's folder)}
export const planDrag = createStore<{ id: string; groupId: string; host: string; from: string } | null>(null); // (host: its machine's, "" this computer)
