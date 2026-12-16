import { useEffect } from "preact/hooks";
import { isAcp } from "../../../core/src/agents";
import { allGroups, chatIdKey, checkAnswered, colorShown, pagedTitle, pageSizeOf, recentPage, withoutListed } from "../../../core/src/shared/model";
import type { Group, RecentChat, ViewState } from "../../../core/src/shared/types";
import { lookOnce } from "../util/agentLook";
import { groupKeyOf } from "../util/chat";
import { I, Icon } from "../util/icons";
import { useStore } from "../util/store";
import { hostVisible, pageVisible, viewState } from "../util/stores";
import { askAgentChats, askRecentMore, pages, pagesShown, recentMore, showMore, toggleRecent, toggleStarred, uiState } from "../util/ui";
import { useView } from "./context";
import { MoreButton } from "./MoreButton";
import { RecentLine, reopenOf } from "./RecentLine";

// The account's latest other chats, to pick one up again (Recent chats),
// and the ones you starred, however old (★ Starred chats): each folded by
// default (the running chats come first), flat, newest first, a page at a
// time (as many as the Recent chats setting; "Show N more" the next page,
// folded again the first one). The status lists a page more recent chats
// than show, and how many there are; past those the extension runs a check
// that lists more, once. A click opens one as Click opens says (talpyDen.clickOpens:
// Talpy Chat, by default); its menu's Open in has every other place. Under the colour filter (Filter by Color: ui.colors), each lists only its
// chats of those colours, a page at a time, of those the status lists (no more are asked for): the chats core's
// colorLeft counts, so an account that says it has none left has none here either.
// listed: the chats Talpy Chat has open that a row above lists (Not running: model.ts openRows), left out here.
// Another coding agent's group: its recent chats are also the ones the agent lists itself (some started in its own
// terminal), asked as the group shows and as you open them; open already as the group first shows on this page, as if
// you just opened them, once the page is in sight, done starting and idle (util/agentLook.ts)
export function RecentChats({ group, listed = NONE }: { group: Group; listed?: ReadonlySet<string> }) {
  const view = useView();
  const ui = useStore(uiState);
  const shownPages = useStore(pages);
  const more = useStore(recentMore);
  const key = groupKeyOf(group);
  const size = pageSizeOf(view.settings.recentChats);
  const open = !!ui.recent[key];
  const colors = ui.colors;
  const shown = (c: RecentChat) => colorShown(view.status, chatIdKey(c.profileDir, c.sessionId), group.host, colors);
  const less = withoutListed(group, colors.length || !open ? null : more[key], listed);
  const recent = recentPage(colors.length ? { recent: (less.group.recent ?? []).filter(shown) } : less.group, less.more,
    pagesShown(shownPages, key + "|recent"), size);
  // (the next page: asked for as the one before it shows; as many more as this account's list leaves out, listed above)
  const gone = colors.length ? withoutListed(group, more[key], listed).gone : less.gone;
  useEffect(() => {
    if (open && recent.fetch) askRecentMore(group, recent.fetch + gone);
  }, [open, recent.fetch, key, gone]);
  const agent = isAcp(group.agent);
  useEffect(() => {
    if (agent) askAgentChats(group);
    if (agent && uiState.get().recent[key]) {
      lookOnce(key, {
        ready: pageSettled,
        watch: (changed) => {
          const stops = [hostVisible, pageVisible, viewState].map((s) => s.subscribe(changed));
          return () => stops.forEach((stop) => stop());
        },
        idle: whenIdle,
        still: () => !!uiState.get().recent[key],
        ask: () => askAgentChats(group, true),
      });
    }
  }, [key, agent]);
  const toggle = () => {
    if (agent && !open) askAgentChats(group, true);
    toggleRecent(key);
  };
  const starred = colors.length ? (less.group.starred ?? []).filter(shown) : less.group.starred ?? [];
  const starredOpen = !!ui.starred[`${key}|chats`];
  const starredShown = Math.min(starred.length, size * pagesShown(shownPages, key + "|chats"));
  if (!recent.count && !starred.length) return null;
  const how = open || starredOpen ? reopenOf(view, group) : null;
  const paneFirst = view.settings.clickOpensPane !== false;

  return (
    <>
      {recent.count ? (
        <div class="recent">
          <button
            type="button"
            class="recent-toggle small"
            aria-expanded={open}
            title={(agent
              ? `${group.name}'s latest chats that aren't listed above, newest first, including chats started in its own terminal when ${group.name} lists them. Click one to reopen it in Talpy Chat.`
              : paneFirst
              ? "This account's latest chats that aren't listed above, newest first. Click one to open it in Talpy Chat; its menu (⋯, or a right-click) has Open in, to reopen it in a terminal or a Claude Code panel."
              : "This account's latest chats that aren't listed above, newest first. Click one to reopen it, as Click opens says; its menu (⋯, or a right-click) has Open in, for every other place.") +
              " Show more lists more of them; folded again, it lists the first ones again." + (agent ? "" : " Every chat of a project is in the Projects tab.")}
            onClick={toggle}
          >
            <Icon name={I.folded} class={open ? "open" : ""} />
            {pagedTitle("Recent chats", recent.shown, recent.count)}
          </button>
          {open && how ? (
            <>
              <ul class="recent-list">
                {recent.all.slice(0, recent.shown).map((c) => <RecentLine key={c.key} chat={c} group={group} how={how} />)}
              </ul>
              <MoreButton shown={recent.shown} count={recent.count} size={size} onClick={() => showMore(key + "|recent")} />
            </>
          ) : null}
        </div>
      ) : null}
      {starred.length ? (
        <div class="recent">
          <button
            type="button"
            class="recent-toggle small"
            aria-expanded={starredOpen}
            title={`The chats of this ${agent ? "agent" : "account"} you starred (☆ next to a chat), newest first, however old they are; not the ones listed above. Click a chat's ★ to unstar it.`}
            onClick={() => toggleStarred(`${key}|chats`)}
          >
            <Icon name={I.folded} class={starredOpen ? "open" : ""} />
            {pagedTitle("★ Starred chats", starredShown, starred.length)}
          </button>
          {starredOpen && how ? (
            <>
              <ul class="recent-list">
                {starred.slice(0, starredShown).map((c) => <RecentLine key={c.key} chat={c} group={group} how={how} />)}
              </ul>
              <MoreButton shown={starredShown} count={starred.length} size={size} onClick={() => showMore(`${key}|chats`)} />
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

const NONE: ReadonlySet<string> = new Set();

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
