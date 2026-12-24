import { type ChatFilter, type Choice, filterOn, sessionShown, usageLines } from "../../../core/src/shared/machine";
import { chatRefOf, doingText, duration, focusLists, focusNeedsText, hostLabel, liveMatch, stateText } from "../../../core/src/shared/model";
import type { Group } from "../../../core/src/shared/types";
import { post } from "../env";
import { rowKeyOf } from "../util/chat";
import { chatColors, colorOfChat } from "../util/chatColors";
import { openAttr, openCurrent, openTip, useOpenMark } from "../util/openChats";
import { useLiveView } from "../util/stores";
import { setFocus } from "../util/ui";
import { I, Icon } from "../util/icons";
import { chatTint, ColorBar } from "./ColorBar";
import { useView } from "./context";
import { tagOf } from "./MachineBody";
import { dotClass, SessionRow } from "./SessionRow";
import { Tag } from "./Tag";
import { UsageRow } from "./UsagePart";
import type { FocusItem } from "../../../core/src/shared/model";

// The focus view (the header's filter button): only what needs you, as full
// rows (their questions, Allow / Deny), the chats that finished a turn you
// haven't opened yet, one line for each chat at work with what it does now,
// and how the rest stands, with each plan's fullest limit; Show Everything goes back to the whole dashboard. Under a
// filter only the chats it keeps, and how the rest of those stands (the bar above says how many others need you).
export function FocusView({ groups, agents, filter }: { groups: Group[]; agents: readonly Choice[]; filter: ChatFilter }) {
  const view = useView();
  const filtered = filterOn(filter);
  const shown = filtered ? groups.map((g) => ({ ...g, sessions: g.sessions.filter((s) => sessionShown(view.status, s, g, filter, chatColors())) })) : groups;
  const lists = focusLists(shown, view.finished);
  const usage = usageLines(groups).filter((l) => l.pct !== null);
  const rest = [
    lists.rest.idle ? `${lists.rest.idle} idle` : "",
    lists.rest.limit ? `${lists.rest.limit} at the usage limit` : "",
    lists.rest.done ? `${lists.rest.done} done` : "",
  ].filter(Boolean);
  return (
    <section class="focus">
      <h2 class={"focus-title" + (lists.needs.length ? " needs" : " calm")}>
        {focusNeedsText(lists.needs.length, filtered)}
      </h2>
      <div class="sessions">
        {lists.needs.map((i) => (
          <SessionRow key={i.session.key} session={i.session} group={i.group} host={i.group.host}
            showProfile={(i.group.profiles ?? []).length > 1} tag={tagOf(i.group, agents)} />
        ))}
      </div>
      {lists.finished.map((i) => <FocusLine key={i.key} item={i} finished />)}
      {lists.working.length ? <h2 class="focus-title">{lists.working.length === 1 ? "Working" : `${lists.working.length} working`}</h2> : null}
      {lists.working.map((i) => <FocusLine key={i.key} item={i} />)}
      <div class="focus-rest muted">
        {rest.length ? <div>Also: {rest.join(" · ")}</div> : null}
        {usage.length ? <div class="focus-usage small">Usage: <UsageRow lines={usage} /></div> : null}
        <button type="button" class="btn secondary focus-all" onClick={() => setFocus(false)}>
          <Icon name={I.showAll} />
          Show Everything
        </button>
      </div>
    </section>
  );
}

// One chat: its color (the line tinted in one you gave it), a dot, its name, what it does now (or that it finished), how
// long; a click opens it (as a click on its name does)
// (also an opened project's open chats: ProjectsView, as Plasma's FocusLine; tag: whose it is, where the project has several;
// inPlace: under its machine's name already, which it doesn't say again)
export function FocusLine({ item, finished = false, tag, inPlace = false }:
    { item: FocusItem; finished?: boolean; tag?: { text: string; title: string }; inPlace?: boolean }) {
  const view = useView();
  const s = item.session,
    host = item.group.host;
  const live = useLiveView(s.sessionId, !finished && !host && !!s.pid);
  const doing = finished ? "" : doingText(s, liveMatch(s, live));
  const what = finished
    ? s.reason === "failed" ? "Failed: look at what happened" : "Finished: results to look at"
    : doing || stateText(s, view.now);
  const { color, picked } = colorOfChat(view.status, s, host);
  const open = useOpenMark(s, host);
  return (
    <button type="button" class={"focus-line" + (finished ? " finished" : "")} data-row={rowKeyOf(s, host)} {...chatTint(picked ? color : null)}
      {...openAttr(open)} aria-current={openCurrent(open)} title={`${s.name}\n${what}\nClick to ${open ? "show" : "open"} this chat${openTip(open)}`} onClick={() => post({ type: "open", chat: chatRefOf(s, host) })}>
      <ColorBar color={color} picked={picked} />
      <span class={"focus-dot" + (finished ? "" : " " + dotClass(s))} aria-hidden="true" />
      <span class="focus-who">
        <span class="focus-name">{(host && !inPlace ? hostLabel(host) + ": " : "") + s.name}</span>
        {tag ? <Tag text={tag.text} title={tag.title} /> : null}
      </span>
      <span class="focus-what">{what}</span>
      {/* (with no step known, the state's text says how long itself) */}
      {doing && s.since ? <span class="focus-time small muted">{duration(view.now - s.since)}</span> : null}
    </button>
  );
}
