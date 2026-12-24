import { drawCard } from "../util/card";
import { Fragment, type JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { clockText, hostLabel, hostWhere, plural } from "../../../core/src/shared/model";
import { type ChatFilter, type Choice, type FilterChoices, filterOn } from "../../../core/src/shared/machine";
import { isAcp, type AgentId } from "../../../core/src/agents";
import type { Group, LimitAccount, LimitHistory, WeekChat, WeekDay, WeekPlanWindow, WeekRecap, WeekSpan, WeekTip, WeekTipChat } from "../../../core/src/shared/types";
import {
  agentChips,
  amountOf,
  CLAUDES,
  claudesNamed,
  lineFigures,
  limitsTitle,
  othersNote,
  planTitle,
  recapFilter,
  tipsTitle,
  weekTag,
  whoShort,
  whoWorked,
  currencyOf,
  dayTip,
  fillPaths,
  footText,
  hoursText,
  hoverText,
  periodText,
  periodWaiting,
  stepText,
  weekRows,
  planText,
  planUseText,
  planUseTip,
  weekShareShort,
  weekShareTip,
  RECAP_SECTIONS,
  type RecapSection,
  rowDay,
  tipMeaning,
  tipSource,
  tipShareShown,
  tipShareText,
  tipShareTip,
  TIPS_TOO_LITTLE,
  dayLanes,
  laneNumbers,
  daysBack,
  laneHoverText,
  laneTicks,
  LANES_HINT,
  mixLabel,
  mixTip,
  mixValue,
  modelRowText,
  modelTip,
  tipChatAct,
  tipChatFigure,
  chatOpenTitle,
  tipsShown,
  tipWas,
  weekTiles,
  workText,
  workBeforeText,
  doneText,
  doneTip,
  commitsShown,
  type Currency,
  dayMoment,
  dayPlace,
  LIMIT_EMPTY,
  LIMIT_FILL_TIP,
  LIMIT_FIT_TIP,
  LIMIT_NO_CHANGE_TIP,
  limitChartText,
  limitChartTip,
  limitDay,
  limitDots,
  limitEventText,
  limitEventTip,
  limitFillText,
  limitFit,
  limitFitText,
  limitFootText,
  limitKeys,
  limitLabel,
  limitMix,
  limitMoney,
  limitNoChangeText,
  limitShareText,
  limitShareTip,
  limitShown,
  limitSizeTip,
  limitStart,
  limitTokensText,
  limitTokensTip,
  limitValueText,
  limitWeekLabel,
  limitWeekNote,
  limitWeekPct,
  limitWeekTip,
  withPicked,
} from "../../../core/src/shared/week";
import { post } from "../env";
import { I, Icon } from "../util/icons";
import { useView } from "./context";
import { useViewVisible } from "../util/petStage";
import { useStore } from "../util/store";
import { limitsAnswer, limitsAsked, limitsRound, useReadAgain, weekAnswer } from "../util/stores";
import { pickRecapAgent, setTab, showProject, uiState } from "../util/ui";
import { FilterBar } from "./FilterMenu";
import { Reading } from "./Reading";
import { Tag } from "./Tag";

const REFRESH_MS = 10 * 60000; // while the tab is in sight

// Whose a chat of the Recap's is, as its tag ("" with one agent or account in all)
type TagOf = (c: { agent?: string; profileDir?: string; host: string }) => string;

// The Recap tab: your last 7 days with your agents, as a story. The big
// picture (how long you were at it, how long they worked, your prompts), when
// (a day per row on a timeline, chat by chat) and what got done (by project,
// its chats) are every agent's. What only Claude tells shows with Claude
// picked, or where it alone worked, not among other agents' work: its tokens
// and API prices, its chats' commits and recaps and what it did in all, what
// it meant for its plan, where the usage went (by model at API prices, then as
// its plan's limits count it) and what would use less of its plan (the rules
// of Claude Code's own /usage, each with what acts on it); in Overall, last,
// its plan's limits over time. The extension runs the widget's week.py for it
// (only while this tab is open): read from Claude's transcripts and the log of
// the other agents' turns, no tokens used. The row of agents (agentChips: All,
// each with its time) picks one here alone; the header's filter picks whose
// chats and which machines' (recapFilter), and with agents in it there's no row.
// hosts: the SSH hosts and containers shown whose last check answered. hereHidden: this computer hidden (Hide This
// Computer): with no machine picked, the Recap is the hosts'
export function WeekView({ hosts, currency, hereHidden = false, filter: filtered, choices, agents }:
  { hosts: string[]; currency: string; hereHidden?: boolean; filter: ChatFilter; choices: FilterChoices; agents: Choice[] }) {
  const view = useView();
  const visible = useViewVisible();
  const answer = useStore(weekAnswer);
  const [span, setSpan] = useState<WeekSpan>(answer?.span ?? "week");
  const [back, setBack] = useState(answer?.back ?? 0);
  const [busy, setBusy] = useState(true); // asked, and its answer hasn't come
  const [sharing, setSharing] = useState(false);
  const [copied, setCopied] = useState("");
  const hostsKey = hosts.join(",");

  const groups: Group[] = [...(view.status?.groups ?? []), ...view.hosts.flatMap((h) => (h.result?.groups ?? []).map((g) => ({ ...g, host: h.name })))];
  // (the agent picked in the row of them; not while the filter keeps agents of its own)
  const pick = useStore(uiState).recapAgent;
  const picked = filtered.agents.length || (pick === CLAUDES && !groups.some((g) => !isAcp(g.agent))) ? "" : pick;
  const filter = withPicked(filtered, picked, groups);
  const { accounts, machines, claude, others } = recapFilter(filter, groups);
  const daysKey = (x: { span: WeekSpan; back: number; accounts: string[]; machines: string[] }) => JSON.stringify([x.span, x.back, x.accounts, x.machines]);
  const asked = daysKey({ span, back, accounts, machines });
  // (every machine picked is out of reach: nothing to ask for)
  const unread = machines.length > 0 && !machines.some((m) => (m === "" ? !hereHidden : hosts.includes(m)));

  function ask() {
    if (unread) return setBusy(false);
    setBusy(true);
    post({ type: "week", back, accounts, span, machines });
  }

  // Ask for these days when the tab is in sight, again every 10 minutes and
  // at the view's Refresh; those two read your plan's limits over time
  // again too, once it's in sight (limitsRound), as does opening the tab
  // when they were read over 10 minutes ago
  const again = () => {
    ask();
    limitsRound.set(limitsRound.get() + 1);
  };
  useEffect(() => {
    if (!visible) return;
    ask();
    const timer = setInterval(again, REFRESH_MS);
    return () => clearInterval(timer);
  }, [visible, asked, hostsKey, currency, hereHidden]);
  useEffect(() => {
    const at = limitsAnswer.get()?.data?.generatedAt;
    if (visible && at && Date.now() - at > REFRESH_MS) limitsRound.set(limitsRound.get() + 1);
  }, [visible]);
  useReadAgain(visible, again, true);

  const mine = answer && !unread && daysKey(answer) === asked ? answer : null;
  useEffect(() => {
    if (mine) setBusy(false);
  }, [mine]);
  // (the days read before: dimmed while these come, under the error when a read fails)
  const kept = useRef<WeekRecap | null>(null);
  if (answer?.recap) kept.current = answer.recap;
  const read: WeekRecap | null = unread ? null : mine?.recap ?? kept.current;
  // (agents picked: those alone, so one picked is called by its name)
  const recap = useMemo(() => read && accounts.length ? { ...read, accounts: read.accounts.filter((a) => !a.agent || accounts.includes(a.id)) } : read, [read, asked]);
  const error = mine?.error ?? "";
  const s = recap?.sum;
  const hasData = !!s && (s.workedMs > 0 || s.prompts > 0 || (s.cost ?? 0) > 0);
  const whichText = picked ? `None of ${agentChips(recap, picked, agents).find((c) => c.on)?.label ?? "this agent"}'s chats` : filterOn(filter) ? "None of the chats the filter keeps"
    : `None of your chats ${hereHidden ? "on the SSH hosts and containers shown" : "here (or on the SSH hosts shown)"}`;
  const onBoard = agents.some((a) => isAcp(a.id as AgentId));
  const named = !!recap && claudesNamed(recap, onBoard);
  const counting = others && (onBoard || !!recap?.othersFrom); // (other agents' turns count here, or will)
  const claudeOn = groups.some((g) => !isAcp(g.agent));
  const note = recap ? othersNote(recap, counting, claudeOn) : "";
  const tagOf: TagOf = (c) => (recap ? weekTag(c, agents, groups, recap) : "");
  const chips = filtered.agents.length ? [] : agentChips(recap, picked, agents);
  // (every agent's: what only Claude tells isn't in it, where others worked too; Claude picked shows it)
  const only = claude && !recap?.othersIn;
  const claudesIds = groups.filter((g) => !isAcp(g.agent) && accounts.includes(g.id)).map((g) => g.id);

  // (in the order of RECAP_SECTIONS: when, what got done, your plan, then
  // the money; in Overall, your plan's limits over time last)
  const sections: Record<RecapSection, () => JSX.Element | null> = {
    days: () => (dayLanes(recap!) ? null : <Timeline recap={recap!} onDay={(day) => {
      setSpan("day");
      setBack(Math.max(0, daysBack(day, Date.now())));
    }} tagOf={tagOf} />),
    lanes: () => <Lanes recap={recap!} tagOf={tagOf} />,
    projects: () => <Done recap={recap!} tagOf={tagOf} />,
    // (Claude's: not there with a filter that keeps none of its accounts, nor among other agents')
    plan: () => (only ? <Plan recap={recap!} named={named} /> : null),
    usage: () => (only ? <Usage recap={recap!} /> : null),
    tips: () => (only ? <Tips recap={recap!} named={named} copied={copied} onCopy={copy} /> : null),
    // (this computer hidden: the accounts the Recap lists alone, not those only this computer has)
    limits: () => (only && recap!.span === "all" && recap!.accounts.some((a) => !a.agent)
      ? <Limits recap={recap!} named={named} account={claudesIds.length === 1 ? claudesIds[0] : ""}
        only={hereHidden || claudesIds.length ? recap!.accounts.map((a) => a.id).filter((id) => !claudesIds.length || claudesIds.includes(id)) : undefined} /> : null),
  };

  function copy(text: string) {
    post({ type: "copy", text });
    setCopied(text);
    setTimeout(() => setCopied((c) => (c === text ? "" : c)), 2000);
  }

  return (
    <div class={"week" + (busy && recap ? " busy" : "")}>
      <FilterBar filter={filtered} choices={choices} />
      {/* A day, 7 days, 30 days or everything kept */}
      <div class="week-spans" role="radiogroup" aria-label="What to show">
        {([["day", "Day"], ["week", "Week"], ["month", "Month"], ["all", "Overall"]] as const).map(([sp, text]) => (
          <button key={sp} type="button" role="radio" aria-checked={span === sp} class={"chip" + (span === sp ? " on" : "")}
            onClick={() => {
              setSpan(sp);
              setBack(0);
            }}>
            {text}
          </button>
        ))}
      </div>
      <div class="week-period">
        {span !== "all" ? (
          <button type="button" class="icon-btn flip" title={stepText(span, false)} aria-label={stepText(span, false)}
            disabled={!mine || back >= (recap?.backMax ?? 0)} onClick={() => setBack(back + 1)}>
            <Icon name={I.previous} />
          </button>
        ) : null}
        <span class="week-span">{mine && recap ? periodText({ ...recap, back }) : periodWaiting(span, back)}</span>
        {span !== "all" ? (
          <button type="button" class="icon-btn" title={stepText(span, true)} aria-label={stepText(span, true)} disabled={back <= 0}
            onClick={() => setBack(back - 1)}>
            <Icon name={I.next} />
          </button>
        ) : null}
        {/* (none to read these days again: the view's Refresh does) */}
        <button type="button" class="icon-btn" title={"Share as a Picture\nThese days as a card with Talpy, to save or copy."}
          aria-label="Share as a Picture" disabled={!(recap && hasData)} onClick={() => setSharing(true)}>
          <Icon name={I.share} />
        </button>
      </div>
      {/* All, or one agent: each with its time in these days */}
      {chips.length ? (
        <div class="week-agents" role="radiogroup" aria-label="Whose work to show">
          {chips.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={c.on} class={"chip" + (c.on ? " on" : "")} title={c.tip} onClick={() => pickRecapAgent(c.id)}>
              {c.label} <span class="week-agent-time">{c.time}</span>
            </button>
          ))}
        </div>
      ) : null}
      {sharing && recap ? <ShareCard recap={recap} onClose={() => setSharing(false)} /> : null}

      {busy && !recap && !error && !unread ? (
        <Reading text="Reading your chats of these days. The first time takes a few seconds; after that only what's new is read." />
      ) : null}
      {error ? <div class="msg error" role="alert">Couldn't read your week: {error}</div> : null}
      {recap && !hasData ? (
        <div class="empty">
          <div class="empty-title">{recap.span === "day" ? "No chats on this day" : recap.span === "all" ? "No chats yet" : "No chats in these days"}</div>
          <div class="muted">
            {recap.span === "day" ? `${whichText} has a prompt or a reply on this day.`
              : recap.span === "all" ? `${whichText} has a prompt or a reply yet.`
                : `${whichText} has a prompt or a reply in these ${recap.span === "month" ? "30" : "7"} days.`}
          </div>
          {note ? <div class="muted">{note}</div> : null}
        </div>
      ) : null}

      {unread ? (
        <div class="empty">
          <div class="empty-title">{machines.length === 1 && machines[0] ? `${hostLabel(machines[0])} can't be read now` : "These machines can't be read now"}</div>
          <div class="muted">The Recap reads a machine whose last check answered.</div>
        </div>
      ) : null}

      {recap && s && hasData ? (
        <>
          <div class="week-tiles">
            {weekTiles(recap).map((t) => (
              <div key={t.label} class="week-tile" title={`${t.label}\n${t.tip}`}>
                <span class="week-tile-label muted">{t.label}</span>
                <span class="week-tile-value">{t.value}</span>
                {t.delta ? <span class="week-tile-delta muted">{t.delta}</span> : null}
                <Trend values={t.trend} />
              </div>
            ))}
          </div>
          {note ? <div class="week-others small muted">{note}</div> : null}
          {RECAP_SECTIONS.map((k) => <Fragment key={k}>{sections[k]()}</Fragment>)}
          {claude && recap.othersIn && recap.accounts.some((a) => !a.agent) ? (
            <div class="week-others small muted">
              Only Claude says its tokens, what they'd cost, its plan and its limits. <button type="button" class="link" onClick={() => pickRecapAgent(CLAUDES)}>Show Claude</button>
            </div>
          ) : null}
          <div class="week-foot small muted">{footText(recap, counting, claudeOn)}</div>
        </>
      ) : null}
    </div>
  );
}

// The card to share (util/card.ts): a preview, the projects named or not, Save or Copy
function ShareCard({ recap, onClose }: { recap: WeekRecap; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [names, setNames] = useState(false);
  useEffect(() => {
    if (canvas.current) drawCard(canvas.current, recap, names);
  }, [recap, names]);
  const send = (how: "save" | "copy") => {
    const url = canvas.current?.toDataURL("image/png") ?? "";
    post({ type: "shareCard", how, name: `talpy-den-${recap.span ?? "week"}-${recap.to}.png`, png: url.slice(url.indexOf(",") + 1) });
  };
  return (
    <div class="week-share" role="dialog" aria-label="Share as a Picture">
      <canvas ref={canvas} class="week-share-card" />
      <label class="check-line small"><input type="checkbox" checked={names} onChange={(e) => setNames((e.target as HTMLInputElement).checked)} />Name the projects on it</label>
      <div class="ask-buttons">
        <button type="button" class="btn" onClick={() => send("save")}>Save</button>
        <button type="button" class="btn secondary" onClick={() => send("copy")}>Copy</button>
        <button type="button" class="btn secondary" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

// The same number over the 5 weeks up to these days, these last (a week
// the widget no longer has: a dot)
function Trend({ values }: { values: (number | null)[] }) {
  if (values.length < 2) return null;
  const top = Math.max(1e-9, ...values.filter((v): v is number => v !== null));
  return (
    <span class="week-trend" aria-hidden="true">
      {values.map((v, i) => (
        <span key={i} class={(v === null ? "gone" : "") + (i === values.length - 1 ? " now" : "")}
          style={v === null ? undefined : { height: `max(1px, ${(100 * v) / top}%)` }} />
      ))}
    </span>
  );
}

// A day or a folder that unfolds its chats: a click, or Enter / Space when
// Tab got to it
function opens(shown: boolean, toggle: () => void) {
  return {
    role: "button" as const,
    tabIndex: 0,
    "aria-expanded": shown,
    onClick: toggle,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      toggle();
    },
  };
}

// A chat in the tab's lists: click one of this computer's to bring it up
// (tag: whose it is; mixed: among other agents' work; bare: its button alone, in a line of What got done's; tip: more
// for its tooltip)
function ChatLine({ c, cur, tag, mixed, where, sub, bare, tip }: { c: WeekChat; cur: Currency; tag: string; mixed?: boolean; where?: string; sub?: boolean; bare?: boolean; tip?: string }) {
  const line = (
    <button type="button" class={"week-chat" + (sub ? " sub" : "") + (tag ? " tagged" : "")} disabled={!!c.host || !c.chatId}
      title={chatOpenTitle(c) + (tip ? `\n${tip}` : "")}
      onClick={() => post({ type: "openWeekChat", chatId: c.chatId, profileDir: c.profileDir, name: c.name, cwd: c.cwd })}>
      <Named name={c.name} tag={tag} />
      <span class="week-chat-folder small muted">{where ?? (c.host ? hostLabel(c.host) + ": " : "") + c.folder}</span>
      <span class="week-chat-value small muted">{lineFigures(c, cur, mixed)}</span>
    </button>
  );
  return bare ? line : <li>{line}</li>;
}

// A chat's name in the tab's lists, with whose it is after it, as its row in the Chats tab has it
function Named({ name, tag }: { name: string; tag: string }) {
  return tag ? <span class="week-chat-named"><span class="week-chat-name">{name}</span><Tag text={tag} /></span> : <span class="week-chat-name">{name}</span>;
}

// A day per row: when you were at it, when agents worked (darker where
// several chats worked at once), when they waited for your answer, where a
// usage limit stopped a chat. Click a day for its chats.
function Timeline({ recap, onDay, tagOf }: { recap: WeekRecap; onDay: (day: string) => void; tagOf: TagOf }) {
  const [hover, setHover] = useState<{ row: number; x: number; ms: number; px: number } | null>(null);
  const [open, setOpen] = useState("");
  const cur = currencyOf(recap);
  const who = whoWorked(recap);
  const weeks = weekRows(recap.span); // (a row per 7 days, with their numbers)
  const last = weeks ? 0 : recap.days.length - 1;
  const most = Math.max(1, ...recap.days.map((d) => Math.max(d.youMs, d.workedMs)));
  // (by the day's own wall clock: dayPlace)
  const pct = (d: WeekDay, ms: number) => `${100 * dayPlace(d, ms)}%`;
  const width = (d: WeekDay, a: number, b: number) => `max(1px, ${Math.max(0, 100 * (dayPlace(d, b) - dayPlace(d, a)))}%)`;
  const limits = recap.days.some((d) => d.limits?.length);
  const opensDay = (recap.span ?? "week") === "week"; // (a day's name: that day alone, a Day; its row unfolds its chats; no span: a week)
  return (
    <section class={"week-section" + (weeks ? " week-weeks" : "")}>
      <div class="week-heading">
        <h2>{weeks ? "Week by week" : recap.span === "day" ? "Through the day" : "Day by day"}</h2>
        <span class="week-legend small muted">
          <span><span class="swatch you" /> You</span>
          <span><span class="swatch work" /> {weeks ? `${who} worked` : `${who} working`}</span>
          {weeks ? null : <span><span class="swatch wait" /> Waiting for you</span>}
          {limits && !weeks ? <span><span class="swatch limit" /> A usage limit stopped a chat</span> : null}
        </span>
      </div>
      <div class="week-row week-axis small muted" aria-hidden="true">
        <span class="week-day" />
        <span class="week-hours">
          {(weeks ? [] : [0, 6, 12, 18, 24]).map((h) => (
            <span key={h} style={{ left: `${(100 * h) / 24}%` }}>{h}</span>
          ))}
        </span>
        <span class="week-num">You</span>
        <span class="week-num">{whoShort(recap)}</span>
      </div>
      {recap.days.map((d, i) => {
        const shown = open === d.day && !!d.chats?.length;
        return (
          <div key={d.day}>
            <div class={"week-row" + (i === last && recap.back === 0 ? " today" : "") + (d.chats?.length ? " opens" : "") + (shown ? " open" : "")}
              title={dayTip(d, cur, recap)} {...(d.chats?.length ? opens(shown, () => setOpen(shown ? "" : d.day)) : { onClick: () => setOpen("") })}>
              {opensDay ? (
                <button type="button" class="week-day small week-day-open" title={`${rowDay(d.day)}\nThis day alone`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDay(d.day);
                  }}
                  onKeyDown={(e) => e.stopPropagation()}>
                  {rowDay(d.day, weeks, d.to)}
                </button>
              ) : <span class="week-day small">{rowDay(d.day, weeks, d.to)}</span>}
              {weeks ? (
                <span class="week-track">
                  {d.youMs > 0 ? <span class="week-you" style={{ left: 0, width: `max(1px, ${(100 * d.youMs) / most}%)` }} /> : null}
                  {d.workedMs > 0 ? <span class="week-work many" style={{ left: 0, width: `max(1px, ${(100 * d.workedMs) / most}%)` }} /> : null}
                </span>
              ) : (
              <span
                class="week-track"
                onMouseMove={(e) => {
                  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const x = Math.max(0, Math.min(box.width, e.clientX - box.left));
                  const span = d.end - d.start;
                  setHover({ row: i, x, ms: dayMoment(d, x / Math.max(1, box.width)), px: span / Math.max(1, box.width) });
                }}
                onMouseLeave={() => setHover((h) => (h && h.row === i ? null : h))}
              >
                {d.you.map(([a, b]) => <span key={"y" + a} class="week-you" style={{ left: pct(d, a), width: width(d, a, b) }} />)}
                {d.wait.map(([a, b]) => <span key={"w" + a} class="week-wait" style={{ left: pct(d, a), width: width(d, a, b) }} />)}
                {d.work.map(([a, b, n]) => (
                  <span key={"c" + a} class={"week-work" + (n >= 3 ? " many" : n === 2 ? " two" : "")} style={{ left: pct(d, a), width: width(d, a, b) }} />
                ))}
                {(d.limits ?? []).map((t) => <span key={"l" + t} class="week-limit" style={{ left: pct(d, t) }} />)}
                {i === last && recap.back === 0 ? <span class="week-now" style={{ left: pct(d, recap.generatedAt) }} /> : null}
                {hover && hover.row === i ? <span class="week-cross" style={{ left: `${hover.x}px` }} /> : null}
              </span>
              )}
              <span class="week-num small muted">{d.youMs >= 60000 ? hoursText(d.youMs) : "–"}</span>
              <span class="week-num small">{d.workedMs >= 60000 ? hoursText(d.workedMs) : "–"}</span>
            </div>
            {shown ? (
              <ul class="week-chats week-day-chats">
                {d.chats.map((c) => <ChatLine key={c.host + c.chatId} c={c} cur={cur} tag={tagOf(c)} mixed={recap.othersIn} sub />)}
              </ul>
            ) : null}
          </div>
        );
      })}
      <div class={"week-readout small" + (hover ? "" : " muted")}>
        {weeks ? "Click a week for its chats."
          : hover ? hoverText(recap.days[hover.row], hover.ms, recap.generatedAt, hover.px, recap)
            : opensDay ? "Point at a day to see what went on then; click it for its chats, or its name for that day alone."
              : "Point at a day to see what went on then; click it for its chats."}
      </div>
    </section>
  );
}

// Your plan, Claude's: what these days meant for each account's plan (week.py
// plan_use: how much of its week they used, its full 5-hour windows, how
// often it ran out and how long that held chats), its line's tooltip how
// each is worked out; on today's Day its windows now under it, how they
// filled up (this computer's accounts, from the widget's usage history)
function Plan({ recap, named }: { recap: WeekRecap; named: boolean }) {
  const uses = recap.planUse ?? [];
  const now = recap.plan ?? [];
  const ids = [...uses.map((u) => u.account), ...now.map((p) => p.account).filter((id) => !uses.some((u) => u.account === id))];
  if (!ids.length) return null;
  return (
    <section class="week-section">
      <h2>{planTitle(named)}</h2>
      {ids.map((id) => {
        const u = uses.find((x) => x.account === id);
        const p = now.find((x) => x.account === id);
        const plan = u?.plan ?? recap.accounts.find((a) => a.id === id)?.plan;
        return (
          <div key={id} class="week-plan-account">
            {ids.length > 1 ? <div class="week-plan-name">{(u?.name ?? p?.name ?? "") + (plan ? ` · ${plan}` : "")}</div> : null}
            {u ? <div class="week-plan-line" title={planUseTip(u, recap)}>{planUseText(u, recap)}</div> : null}
            {p?.windows.length ? (
              <ul class="week-bars week-plan">
                {p.windows.map((w) => (
                  <li key={w.key} title={`${w.label}: ${Math.round(w.pct)}% used\nHow this window of your plan filled up, from its start (on the left) to when it resets (on the right), as Talpy Den saw it.`}>
                    <span class="week-bar-name">{w.label}</span>
                    <FillChart w={w} now={recap.generatedAt} />
                    <span class={"week-bar-value small" + (w.pct >= 90 ? " over" : " muted")}>
                      {planText(w, recap.generatedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

// Your plan's limits over time (week.py --limits), Overall's last section:
// each account in three parts: how full its weeks got (does the plan fit
// you?), the changes of its limits, and what a window holds (one estimate:
// the sizes, the share of the week, the tokens and the chart agree). Asked
// for only once it scrolls into view, not when the tab opens nor again on a
// change of span; again on a change of account, at the view's Refresh and
// the tab's 10-minute read (limitsRound). While its numbers come, a dim
// line in its place (what was read before stays, dimmed).
function Limits({ recap, named, account, only }: { recap: WeekRecap; named: boolean; account: string; only?: readonly string[] }) {
  const answer = useStore(limitsAnswer);
  const round = useStore(limitsRound);
  const box = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const seen = new IntersectionObserver((entries) => setInView(entries.some((e) => e.isIntersecting)));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const want = `${account}|${round}`;
  useEffect(() => {
    if (!inView || limitsAsked.get() === want) return;
    limitsAsked.set(want);
    post({ type: "limits", account });
  }, [inView, want]);
  const mine = answer && answer.account === account ? answer : null;
  const data: LimitHistory | null = answer?.data ?? null;
  const cur = currencyOf(data ?? recap);
  const shown = limitShown(data, only);
  const plans = new Set(shown.map((a) => a.plan));
  const hosts = recap.sources.filter((s) => s.host).map((s) => hostLabel(s.host));
  return (
    <section ref={box} class={"week-section week-limits" + (data && !mine ? " busy" : "")}>
      <h2>{limitsTitle(named)}</h2>
      {mine?.error ? (
        <div class="msg error" role="alert">Couldn't work it out: {mine.error}</div>
      ) : !data ? (
        <div class="limits-waiting"><Reading text="Working out how full your plan's weeks got and how much its windows hold, from your chats and the limit readings kept." /></div>
      ) : !shown.length ? (
        <div class="muted">{LIMIT_EMPTY}</div>
      ) : (
        <>
          {shown.length > 1 && plans.size > 1 ? (
            <table class="limits-compare">
              <thead><tr><th>Plan</th><th>5-hour window</th><th>Week</th><th>5-hour share</th></tr></thead>
              <tbody>
                {shown.map((a) => (
                  <tr key={a.id}>
                    <td>{a.name} · {a.plan ?? "?"}</td>
                    <td>{a.now.fiveHour ? limitValueText("", a.now.fiveHour, cur).text : "–"}</td>
                    <td>{a.now.weeks.seven_day ? limitValueText("", a.now.weeks.seven_day, cur).text : "–"}</td>
                    <td>{a.now.share ? `${a.now.share.how === "readings" ? "" : "≈ "}${Math.round(a.now.share.pct)}%` : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {shown.map((a) => <LimitsOf key={a.id} a={a} many={shown.length > 1} cur={cur} now={data.generatedAt}
            start={limitStart(shown, data.generatedAt)} />)}
          <div class="small muted">{limitFootText(data, hosts)}</div>
        </>
      )}
    </section>
  );
}

function LimitsOf({ a, many, cur, now, start }: { a: LimitAccount; many: boolean; cur: Currency; now: number; start: number }) {
  // (every account's chart on one time line: a day is at the same place in each)
  const fit = limitFit(a);
  const dots = limitDots(a, now, start);
  const mix = limitMix(a.now.costs);
  const keys = limitKeys(a);
  const tokens = limitTokensText(a);
  return (
    <div class="limits-account">
      {many || a.plan ? <div class="limits-plan">{many ? <b>{a.name} · </b> : null}{a.plan ?? ""}</div> : null}
      {fit.weeks.length ? (
        <>
          <h3>How full your weeks got</h3>
          <div class="limits-line" title={LIMIT_FIT_TIP}>{limitFitText(a)}</div>
          <ul class="week-bars limits-weeks">
            {fit.weeks.map((w) => {
              const note = limitWeekNote(w);
              return (
                <li key={w.from} title={`${limitWeekLabel(w)}\n${limitWeekTip(w)}`} class={w.now ? "now" : ""}>
                  <span class="week-bar-name">{limitWeekLabel(w)}</span>
                  <span class={"week-bar-meter" + (w.pct >= 90 ? " high" : w.pct >= 70 ? " mid" : "") + (w.countedFrom ? " dim" : "")}>
                    <span style={{ width: `${Math.min(100, w.pct)}%` }} />
                    {w.ranOutAt ? <i class="ran-out" /> : null}
                  </span>
                  <span class={"week-bar-value small" + (w.pct >= 90 ? " over" : " muted")}>{limitWeekPct(w)}</span>
                  {note ? <span class="limits-week-note small muted">{note}</span> : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      <h3>Changes of your limits</h3>
      {(a.events ?? []).map((e) => (
        <div key={e.at} class="limits-event small" title={limitEventTip(e)}>{limitEventText(e)}</div>
      ))}
      <div class="small muted" title={LIMIT_NO_CHANGE_TIP}>{limitNoChangeText(a, now)}</div>
      {keys.length ? (
        <>
          <h3>What a window holds <span class="limits-estimate muted">· estimates</span></h3>
          <ul class="week-bars limits-sizes">
            {keys.map((k) => {
              const value = limitValueText(k, k === "five_hour" ? a.now.fiveHour : a.now.weeks[k], cur);
              return (
                <li key={k} title={`${limitLabel(k)}\n${limitSizeTip(k, a)}`}>
                  <span class="week-bar-name">{limitLabel(k)}</span>
                  <span class={"limits-value" + (value.rough ? " rough" : "")}>{value.text}</span>
                </li>
              );
            })}
          </ul>
          {a.now.share ? <div class="limits-line" title={limitShareTip(a.now.share)}>{limitShareText(a.now.share)}</div> : null}
          {a.now.fill ? <div class="limits-line" title={LIMIT_FILL_TIP}>{limitFillText(a.now.fill)}</div> : null}
          {tokens ? <div class="limits-line" title={limitTokensTip(a)}>{tokens}</div> : null}
          {mix.parts.length ? (
            <div class="limits-mix-box">
              <span class="limits-mix" aria-hidden="true">
                {mix.parts.map((p) => <span key={p.kind} class={p.kind} style={{ flexGrow: p.share }} />)}
              </span>
              <div class="limits-legend small muted">
                {mix.parts.map((p) => <span key={p.kind}><i class={"key " + p.kind} />{p.label}</span>)}
                <span>by API price</span>
              </div>
            </div>
          ) : null}
          {dots.dots.length ? (
            <figure class="limits-chart" title={limitChartTip(dots, cur)}>
              <figcaption class="small muted">{limitChartText(a, dots, cur)}</figcaption>
              <div class="limits-dots" role="img" aria-label="What each 5-hour window held, a dot each, with the estimate as a line">
                {dots.marks.map((x, i) => <span key={"c" + i} class="mark" style={{ left: `${x * 100}%` }} />)}
                {dots.lines.map((l, i) => (
                  <span key={"m" + i} class={"med" + (l.dim ? " dim" : "")} style={{ left: `${l.x1 * 100}%`, width: `${(l.x2 - l.x1) * 100}%`, bottom: `${l.y * 100}%` }} />
                ))}
                {dots.dots.map((d, i) => (
                  <span key={i} class={"dot" + (d.dim ? " dim" : "")} style={{ left: `${d.x * 100}%`, bottom: `${d.y * 100}%` }}
                    title={`${limitMoney(d.full, cur)} · ${d.tip}`} />
                ))}
              </div>
              <div class="limits-axis small muted"><span>{limitDay(start)}</span><span>today</span></div>
            </figure>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function FillChart({ w, now }: { w: WeekPlanWindow; now: number }) {
  const { line, area } = fillPaths(w, now, 100, 20);
  const level = w.pct >= 90 ? " high" : w.pct >= 70 ? " mid" : "";
  return (
    <svg class={"week-fill" + level} viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">
      {area ? <path class="area" d={area} /> : null}
      {line ? <path class="line" d={line} vector-effect="non-scaling-stroke" /> : null}
    </svg>
  );
}

// What got done, by project (a chat started in a subfolder of a repository
// counts for the repository): its commits and the files Claude's edits
// changed, its time and amount. A click unfolds its chats in place (here and
// on an SSH host alike), each with Claude's recap of it and its commits; the
// button at the row's end opens one of this computer's in the Projects tab.
// Under the list, what Claude did in all, dim (no other agent's turns say it).
function Done({ recap, tagOf }: { recap: WeekRecap; tagOf: TagOf }) {
  const [open, setOpen] = useState("");
  const work = recap.othersIn ? "" : workText(recap.work);   // (Claude's alone: not among other agents')
  if (!recap.projects.length && !work) return null;
  const cur = currencyOf(recap);
  const most = Math.max(1, ...recap.projects.map((p) => p.workedMs));
  return (
    <section class="week-section">
      <h2>What got done</h2>
      <ul class={"week-bars week-projects week-done" + (recap.othersIn ? " mixed" : "")}>
        {recap.projects.map((p) => {
          const key = p.host + "|" + p.path;
          const shown = open === key;
          const chats = Array.isArray(p.chats) ? p.chats : [];
          const done = doneText(p);
          const tip = doneTip(p);
          const share = recap.othersIn ? "" : weekShareShort(p);
          const shareTip = weekShareTip(p, recap);
          return [
            <li key={key} class={"opens" + (shown ? " open" : "")} {...opens(shown, () => setOpen(shown ? "" : key))}
              title={`${p.host ? hostLabel(p.host) + ": " : ""}${p.path}\n${whoWorked(recap, p)} worked ${hoursText(p.workedMs)}${p.cost === null ? "" : ` · ${amountOf(p, cur)} at API prices`}\n` +
                `${plural(p.prompts, "%1 prompt", "%1 prompts")} · ${plural(p.chatCount ?? chats.length, "%1 chat", "%1 chats")}` +
                (tip ? `\n${tip}` : "") + (shareTip ? `\n${shareTip}` : "") +
                `\n\n${shown ? "Click to fold its chats." : "Click for its chats: what each got done."}`}>
              <span class="week-bar-name">
                <Icon name={I.folded} class={shown ? "turn" : ""} />
                {(p.host ? hostLabel(p.host) + ": " : "") + p.name}
              </span>
              <span class="week-done-text small muted">{done}</span>
              <span class="week-bar-meter work"><span style={{ width: `${(100 * p.workedMs) / most}%` }} /></span>
              <span class="week-bar-value small muted">{lineFigures(p, cur, recap.othersIn)}{share ? ` · ${share}` : ""}</span>
              {/* (this computer's: to the Projects tab; an SSH host's keeps its room, so the numbers line up) */}
              {p.host ? <span class="week-done-go" aria-hidden="true" /> : (
                <button type="button" class="icon-btn week-done-go" title={"Open in the Projects Tab\nAll its chats, plans and memories."}
                  aria-label="Open in the Projects Tab"
                  onClick={(e) => {
                    e.stopPropagation();
                    showProject(p.folder || p.path);
                  }}
                  onKeyDown={(e) => e.stopPropagation()}>
                  <Icon name={I.project} />
                </button>
              )}
            </li>,
            shown ? (
              <li key={key + "/chats"} class="week-sub">
                <ul class="week-chats week-done-chats">
                  {chats.map((c) => <DoneChat key={c.host + c.chatId} c={c} cur={cur} recap={recap} tag={tagOf(c)} />)}
                </ul>
                {(p.chatCount ?? 0) > chats.length ? (
                  <span class="small muted week-more">and {(p.chatCount ?? 0) - chats.length} more {(p.chatCount ?? 0) - chats.length === 1 ? "chat" : "chats"}</span>
                ) : null}
              </li>
            ) : null,
          ];
        })}
      </ul>
      {work ? <div class="week-done-work small muted" title={["What Claude did", workBeforeText(recap)].filter(Boolean).join("\n")}>{work}</div> : null}
    </section>
  );
}

// A chat in What got done, under its project: its line (its name, what it
// got done, its time and amount; a click brings it up), a chat whose changes
// you haven't reviewed says so with its tests (as its row in the chat
// list), then Claude's recap of what it did then (one line, the whole in
// its tooltip) and its commits' subjects, the newest three and how many more
// (with its share of your week in its tooltip)
function DoneChat({ c, cur, recap, tag }: { c: WeekChat; cur: Currency; recap: WeekRecap; tag: string }) {
  const { shown, more } = commitsShown(c);
  return (
    <li class="week-done-chat">
      <div class="week-done-line">
        <ChatLine c={c} cur={cur} tag={tag} mixed={recap.othersIn} where={doneText(c)} sub bare tip={weekShareTip(c, recap)} />
      </div>
      {c.recap?.text ? <div class="week-done-recap small muted" title={`Claude's recap\n${c.recap.text}`}>{c.recap.text}</div> : null}
      {shown.map(([hash, subject], i) => (
        <div key={hash + i} class="week-done-commit small" title={hash ? `${subject}\nCommit ${hash}` : subject}>
          <Icon name={I.commit} />
          <span class="week-done-subject">{subject}</span>
          {i === shown.length - 1 && more ? <span class="muted nowrap">and {more} more</span> : null}
        </div>
      ))}
    </li>
  );
}

// The Day view, chat by chat: when each chat worked, waited for you (a
// permission, a question) or was paused (asleep, a usage limit); between
// those it was your turn. A name brings the chat up. On top, the day's own
// row (when you were at it, when agents worked, waited, a usage limit), on
// the same hours; at each lane's end its chat's time and cost.
function Lanes({ recap, tagOf }: { recap: WeekRecap; tagOf: TagOf }) {
  const [hover, setHover] = useState<{ x: number; ms: number; px: number } | null>(null);
  const lanes = recap.lanes ?? [];
  if (!lanes.length) return null;
  const cur = currencyOf(recap);
  const day = recap.span === "day" ? recap.days[0] : undefined;
  const dayParts: [number, number][] = day ? [...day.you, ...day.work, ...day.wait].map(([a, b]) => [a, b]) : [];
  const t0 = Math.min(...lanes.map((l) => l.parts[0][0]), ...dayParts.map((p) => p[0]));
  const t1 = Math.max(...lanes.map((l) => l.parts[l.parts.length - 1][1]), ...dayParts.map((p) => p[1]));
  const span = Math.max(60000, t1 - t0);
  const at = (ms: number) => `${((ms - t0) / span) * 100}%`;
  const ticks = laneTicks(t0, t1);
  // (the mouse over a lane, the day's row too: its moment, a line across them all)
  const point = {
    onMouseMove: (e: MouseEvent) => {
      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const x = Math.max(0, Math.min(box.width, e.clientX - box.left));
      setHover({ x: x / Math.max(1, box.width), ms: t0 + (x / Math.max(1, box.width)) * span, px: span / Math.max(1, box.width) });
    },
    onMouseLeave: () => setHover(null),
  };
  const marks = (
    <>
      {ticks.map((t) => <i key={"h" + t} class="lane-hour" style={{ left: at(t) }} />)}
      {hover ? <i class="lane-cross" style={{ left: `${hover.x * 100}%` }} /> : null}
    </>
  );
  const along = (a: number, b: number) => `max(1.5px, ${((b - a) / span) * 100}%)`;
  const time = clockText;
  const paused = lanes.some((l) => l.parts.some((p) => p[2] === "p"));
  const limits = day?.limits ?? [];
  // (only what's drawn: you and the limits on the day's row, a pause on a chat's)
  const kinds: [string, string][] = [
    ...(dayParts.length ? [["u", "You"] as [string, string]] : []),
    ["w", `${whoWorked(recap)} worked`], ["y", "Waited for you"],
    ...(paused ? [["p", "Paused (asleep, a limit)"] as [string, string]] : []),
    ...(limits.length ? [["l", "A usage limit stopped a chat"] as [string, string]] : []),
  ];
  return (
    <section class="week-section">
      <h2>Chat by chat</h2>
      <div class="week-lanes-legend small muted">
        {kinds.map(([k, text]) => <span key={k}><i class={`lane-${k}`} aria-hidden="true" />{text}</span>)}
      </div>
      <ul class={"week-lanes" + (lanes.some(tagOf) ? " tagged" : "")}>
        {day && dayParts.length ? (
          <li key="day">
            <span class="week-lane-name small strong">All chats</span>
            <span class="week-lane week-lane-day" title={`All chats\n${dayTip(day, cur, recap)}`} {...point}>
              {marks}
              {day.wait.map(([a, b]) => <i key={"y" + a} class="lane-y" style={{ left: at(a), width: along(a, b) }} />)}
              {day.work.map(([a, b, n]) => <i key={"w" + a} class={"lane-w" + (n >= 3 ? " many" : n === 2 ? " two" : "")} style={{ left: at(a), width: along(a, b) }} />)}
              {day.you.map(([a, b]) => <i key={"u" + a} class="lane-u" style={{ left: at(a), width: along(a, b) }} />)}
              {limits.map((t) => <i key={"l" + t} class="lane-l" style={{ left: at(t) }} />)}
            </span>
            <span />
          </li>
        ) : null}
        {lanes.map((l) => (
          <li key={l.key}>
            <button type="button" class="week-lane-name small" disabled={!!l.host || !l.id}
              title={l.host ? `${l.name} ${hostWhere(l.host)}` : `Open “${l.name}”`}
              onClick={() => post({ type: "openWeekChat", chatId: l.id, profileDir: l.profileDir ?? "", name: l.name, cwd: "" })}>
              <Named name={(l.host ? hostLabel(l.host) + ": " : "") + l.name} tag={tagOf(l)} />
            </button>
            <span class="week-lane" title={`${l.name}\n${l.agent ? tagOf(l) || "Agent" : "Claude"} worked ${hoursText(l.workedMs)}, waited for you ${hoursText(l.waitedMs)}${l.project ? `\n${l.project}` : ""}`} {...point}>
              {marks}
              {l.parts.map(([a, b, k], i) => <i key={i} class={`lane-${k}`} style={{ left: at(a), width: along(a, b) }} />)}
            </span>
            <span class="week-lane-num small muted">{laneNumbers(l, cur)}</span>
          </li>
        ))}
        <li class="week-lanes-times small muted" aria-hidden="true">
          <span />
          {/* (its whole hours; none in between: its first and last times) */}
          {ticks.length ? (
            <span class="week-lanes-hours">{ticks.map((t) => <span key={t} style={{ left: at(t) }}>{time(t)}</span>)}</span>
          ) : <span><span>{time(t0)}</span><span>{time(t1)}</span></span>}
          <span />
        </li>
      </ul>
      <div class={"week-readout small" + (hover ? "" : " muted")}>{hover ? laneHoverText(lanes, day, hover.ms, hover.px, recap.accounts) : LANES_HINT}</div>
    </section>
  );
}

// Where the usage went: by model (its amount at API prices), then weighed as
// Claude Code's /usage weighs it toward your plan's limits (subagents, over
// 150k of context, effort levels: week.py usage_mix), each with its share
// the period before
function Usage({ recap }: { recap: WeekRecap }) {
  const mix = recap.usageMix ?? [];
  if (!recap.models.length && !mix.length) return null;
  const cur = currencyOf(recap);
  return (
    <section class="week-section">
      <h2>Where the usage went</h2>
      <ul class="week-bars week-usage">
        {recap.models.map((m) => (
          <li key={m.model} title={`${m.model}\n${modelTip(m, recap)}`}>
            <span class="week-bar-name">{m.model}</span>
            <span class="week-bar-meter"><span style={{ width: `${100 * m.share}%` }} /></span>
            <span class="week-bar-value small muted">{modelRowText(m, cur)}</span>
          </li>
        ))}
      </ul>
      {mix.length ? (
        <>
          <div class="small muted week-usage-how">As your plan's limits count it (Claude Code's /usage):</div>
          <ul class="week-bars week-usage">
            {mix.map((p) => (
              <li key={p.key} title={`${mixLabel(p.key)}\n${mixTip(p, recap)}`}>
                <span class="week-bar-name">{mixLabel(p.key)}</span>
                <span class="week-bar-meter"><span style={{ width: `${Math.min(100, p.pct)}%` }} /></span>
                <span class="week-bar-value small muted">{mixValue(p)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

// What would use less of your plan (Claude Code's /usage rules, coming back
// to chats after their cache expired, waits, limits); too little in the
// period: a dim line instead
function Tips({ recap, named, copied, onCopy }: { recap: WeekRecap; named: boolean; copied: string; onCopy: (text: string) => void }) {
  const view = useView();
  const tips = tipsShown(recap.tips, view.status);
  // (what each chat named is offered now; the column of commands and buttons
  // is there only when a row of the section has one)
  const acts = tips.map((t) => (t.chats ?? []).map((c) => tipChatAct(t.key, c, view.status, view.hosts)));
  const acting = tips.some((t, i) => !!t.command || acts[i].some(({ act, ref }) => act === "kept" || (!!act && !!ref)));
  return (
    <section class="week-section">
      <h2>{tipsTitle(named)}</h2>
      {recap.tooLittle ? <div class="muted">{TIPS_TOO_LITTLE}</div>
        : !tips.length ? <div class="muted">Nothing stands out: no habit takes a tenth of the usage shown.</div> : null}
      <ul class={"week-tips" + (acting ? " acting" : "")}>
        {tips.map((t, i) => (
          <li key={t.key} class="week-tip">
            <span class="week-tip-icon" title={tipSource(t.key)}><Icon name={I[tipMeaning(t.key)]} /></span>
            {/* (no share: its words take the shares' column too, as Plasma's) */}
            <span class={"week-tip-text" + (tipShareShown(t, recap.usageMix) ? "" : " wide")}>
              <span class="week-tip-title">{t.title}</span>
              {t.detail ? <span class="small muted">{t.detail}</span> : null}
            </span>
            {tipShareShown(t, recap.usageMix) ? (
              <span class="week-tip-pct small" title={tipShareTip(t, recap)}>
                {tipShareText(t)}
                {tipWas(t) ? <span class="muted">{tipWas(t)}</span> : null}
              </span>
            ) : null}
            {t.key === "waits" ? (
              // (Claude waited for your answers: the Permissions tab)
              <button type="button" class="btn secondary small" title={"Open the Permissions Tab\nThe permission prompts you answered, and the rules that would let the same go without asking."}
                onClick={() => setTab("perms")}>
                <Icon name={I.permissions} />Permissions
              </button>
            ) : t.command ? (
              <button type="button" class="chip code" title={`Copy ${t.command}, to type it in a chat of yours`} onClick={() => onCopy(t.command)}>
                {copied === t.command ? "Copied" : t.command}
              </button>
            ) : null}
            {(t.chats ?? []).map((c, k) => <TipChat key={c.host + c.chatId} tip={t} c={c} offer={acts[i][k]} />)}
            {t.more ? <span class="week-tip-more small muted">and {t.more} more {t.more === 1 ? "chat" : "chats"}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

// A chat a tip names, under it on the section's grid: its name brings it up
// (this computer's), what the tip says of it in the shares' column, and Stop
// or Keep Going where the chat list offers it now in the commands' (the
// extension asks before it stops one, and finds the chat itself)
function TipChat({ tip, c, offer }: { tip: WeekTip; c: WeekTipChat; offer: ReturnType<typeof tipChatAct> }) {
  const { act, ref } = offer; // (not a prop of its own: preact keeps ref)
  return (
    <div class="week-tip-chat">
      <button type="button" class="week-chat" disabled={!!c.host || !c.chatId} title={chatOpenTitle(c)}
        onClick={() => post({ type: "openWeekChat", chatId: c.chatId, profileDir: c.profileDir, name: c.name, cwd: c.cwd })}>
        <span class="week-chat-name">{c.name}</span>
        <span class="week-chat-value small muted">{tipChatFigure(tip.key, c)}</span>
      </button>
      {act === "stop" && ref ? (
        <button type="button" class="btn secondary small" title={"Stop This Chat\nAsks first. It's idle: Claude quits, and the chat is kept."}
          onClick={() => post({ type: "stop", chat: ref })}>
          <Icon name={I.stop} />Stop
        </button>
      ) : (act === "keep" || act === "keepAtReset") && ref ? (
        <button type="button" class="btn secondary small"
          title={act === "keepAtReset"
            ? "Keep Going After Limits\nContinues the chat in the background a minute after the limit resets, and after every later limit, until you turn this off."
            : "Keep Going After Limits\nWhen a usage limit stops this chat, it continues in the background a minute after the limit resets, until you turn this off."}
          onClick={() => post(act === "keepAtReset" ? { type: "queueContinue", chat: ref, keep: true } : { type: "keepGoing", chat: ref, on: true })}>
          <Icon name={I.keepGoing} />Keep Going
        </button>
      ) : act === "kept" ? <span class="small muted">Keeps going</span> : null}
    </div>
  );
}
