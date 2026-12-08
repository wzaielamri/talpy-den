import { useEffect } from "preact/hooks";
import { colorShown, pagedTitle, pageSizeOf, recentPage, withoutListed } from "../../../core/src/shared/model";
import type { Group, RecentChat, ReopenIn } from "../../../core/src/shared/types";
import { post } from "../env";
import { groupKeyOf } from "../util/chat";
import { I, Icon, type IconName, TalpyChatLogo } from "../util/icons";
import { useStore } from "../util/store";
import { askRecentMore, pages, pagesShown, recentMore, showMore, toggleRecent, toggleStarred, uiState } from "../util/ui";
import { useView } from "./context";
import { MoreButton } from "./MoreButton";
import { RecentLine, reopenOf, type Reopen } from "./RecentLine";

// The account's latest other chats, to pick one up again (Recent chats),
// and the ones you starred, however old (★ Starred chats): each folded by
// default (the running chats come first), flat, newest first, a page at a
// time (as many as the Recent chats setting; "Show N more" the next page,
// folded again the first one). The status lists a page more recent chats
// than show, and how many there are; past those the extension runs a check
// that lists more, once. A switch at the top says where they reopen: in Talpy
// Chat, in a terminal, or in a Claude Code panel (kept in talpyDen.reopenIn);
// a half is greyed out where it can't work. Under the colour filter (Filter by Color: ui.colors), each lists only its
// chats of those colours, a page at a time, of those the status lists (no more are asked for): the chats core's
// colorLeft counts, so an account that says it has none left has none here either.
// listed: the chats Talpy Chat has open that a row above lists (Not running: model.ts openRows), left out here
export function RecentChats({ group, listed = NONE }: { group: Group; listed?: ReadonlySet<string> }) {
  const view = useView();
  const ui = useStore(uiState);
  const shownPages = useStore(pages);
  const more = useStore(recentMore);
  const key = groupKeyOf(group);
  const size = pageSizeOf(view.settings.recentChats);
  const open = !!ui.recent[key];
  const colors = ui.colors;
  const shown = (c: RecentChat) => colorShown(view.status, c.sessionId, group.host, colors);
  const less = withoutListed(group, colors.length || !open ? null : more[key], listed);
  const recent = recentPage(colors.length ? { recent: (less.group.recent ?? []).filter(shown) } : less.group, less.more,
    pagesShown(shownPages, key + "|recent"), size);
  // (the next page: asked for as the one before it shows; as many more as it leaves out, listed above)
  useEffect(() => {
    if (open && recent.fetch) askRecentMore(group, recent.fetch + listed.size);
  }, [open, recent.fetch, key, listed.size]);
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
            title={(paneFirst
              ? "This account's latest chats that aren't listed above, newest first. Click one to open it in Talpy Chat; its reopen button (on hover) reopens it where the switch at the top of the list says."
              : "This account's latest chats that aren't listed above, newest first. Click one to reopen it, in Talpy Chat, a terminal or a Claude Code panel (the switch at the top of the list).") +
              " Show more lists more of them; folded again, it lists the first ones again. Every chat of a project is in the Projects tab."}
            onClick={() => toggleRecent(key)}
          >
            <Icon name={I.folded} class={open ? "open" : ""} />
            {pagedTitle("Recent chats", recent.shown, recent.count)}
          </button>
          {open && how ? (
            <>
              <OpenIn how={how} />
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
            title="The chats of this account you starred (☆ next to a chat), newest first, however old they are; not the ones listed above. Click a chat's ★ to unstar it."
            onClick={() => toggleStarred(`${key}|chats`)}
          >
            <Icon name={I.folded} class={starredOpen ? "open" : ""} />
            {pagedTitle("★ Starred chats", starredShown, starred.length)}
          </button>
          {starredOpen && how ? (
            <>
              {/* (the switch here too while Recent chats is folded) */}
              {open ? null : <OpenIn how={how} />}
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

// Where an account's chats reopen: Talpy Chat | Terminal | Claude Code panel
function OpenIn({ how }: { how: Reopen }) {
  const half = (where: ReopenIn, icon: IconName | "logo", text: string, available: boolean, checked: boolean, title: string) => (
    <button
      type="button"
      class={"tag with-icon open-in-half" + (available ? " clickable" : " unavailable")}
      aria-pressed={checked}
      aria-disabled={!available}
      title={title}
      onClick={() => available && post({ type: "setReopenIn", where })}
    >
      {icon === "logo" ? <TalpyChatLogo /> : <Icon name={icon} />}
      {text}
    </button>
  );
  const { talpyHere, cliHere, codeHere, inTalpy, inCode, talpyTitle, talpyHint, terminalHint, codeHint, cliHint, cliNote } = how;
  const note = cliNote ? `\n${cliNote}` : ""; // (the claude found is the Claude Code extension's)
  return (
    <>
      <div class="open-in small" role="group" aria-label="Where recent chats reopen">
        <span class="muted">Open in:</span>
        {half("talpyChat", "logo", "Talpy Chat", talpyHere, inTalpy, `${talpyTitle}\n${talpyHint}${talpyHere ? note : ""}`)}
        {half("terminal", I.terminal, "Terminal", cliHere, cliHere && !inCode && !inTalpy,
              (cliHere ? `Reopen chats in a terminal\n${terminalHint}${note}` : `No claude command\n${terminalHint}\n${cliHint}`))}
        {half("claudeCode", I.openWindow, "Claude Code panel", codeHere, inCode, (codeHere ? "Reopen chats in a Claude Code panel\n" : "Not here\n") + codeHint)}
      </div>
      {!cliHere && !codeHere ? <div class="open-in-why small muted">{`${terminalHint} ${codeHint}`}</div> : null}
    </>
  );
}
