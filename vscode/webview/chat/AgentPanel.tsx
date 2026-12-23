// Talpy Chat's agent panel: a subagent's own chat, in the side questions' place (beside the chat where the view is wide
// enough, SIDE_WIDE, over it under its tabs where it isn't), opened by Open Its Chat on an unfolded agent (its agents'
// list, a workflow's; the dashboard's and a card's open the chat's Talpy Chat on it). Made only while it's open, outside
// the chat's column (fixed), so opening it lays out none of the conversation again; the side questions, closed meanwhile,
// come back as they were once it closes.
//
// Its head: its name (its description), what it is (its type and model), running or how it ended and its time, and Open
// as Markdown (its whole run, the copy to keep). Its conversation as the extension reads it (pane.py --conversation CHAT
// --agent ID, live while it shows, nothing while it's closed or its view isn't seen), drawn by the chat's own rows
// (ItemRow): its task (the main chat's words), its steps, what the main chat sent it meanwhile, its report. Steps only:
// an agent's run is its steps, its own words between them.
//
// At its foot, while it runs, a box: Claude Code takes no message for a subagent from outside, so your words go to the
// main chat, which is asked to pass them on with SendMessage (agentRelayText): at once while it works, and while it asks
// you something for its turn's end, never the answer to what it asks nor in the place of a reply you queued. What you
// typed stays while the panel is closed (each agent's). Once it ended (or its chat did), no box: a message would start it
// again as a new run.

import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AGENT_CLOSE, AGENT_EARLIER, AGENT_FROM_MAIN, AGENT_MARKDOWN, AGENT_MARKDOWN_TIP, AGENT_PLACEHOLDER, AGENT_RELAY_NOTE, AGENT_RELAY_WAITS,
         AGENT_REPORT, AGENT_REPORT_TIP, AGENT_TASK, AGENT_TASK_TIP, agentEndedText, agentFoot, agentHead, agentRelayNote, type AgentConversation,
         boxAfterSend, type AgentRelayNote, type PaneChat, type PaneItem, type PaneMessage } from "../../../core/src/shared/pane";
import type { Agent } from "../../../core/src/shared/types";
import { IconButton } from "../components/IconButton";
import { I } from "../util/icons";
import { type Store, useStore } from "../util/store";
import { ItemRow, rowActsOf, rowView, type RowActs, type RowPage } from "./ItemRow";
import { ownEnter } from "./keys";
import { useResized, type ViewScope } from "./scope";

const NONE: ReadonlySet<string> = new Set();

export function AgentPanel({ agentId, answers, row, chat, wide, anchor, scope, drafts, sending, sent, note, style, onRelay, onClose, onCopyCode, onBig, post }: {
  agentId: string;
  answers: Store<AgentConversation | null>; // its conversation as read (null: its first read is on its way): the panel's alone

  row: Agent | null; // its line in the chat's agents (or a workflow's), live: its head's state and time
  chat: PaneChat | null; // the main chat: whether your words go now or wait (agentFoot)
  wide: boolean; // beside the chat, else over it under its tabs (anchor)
  anchor: { current: HTMLElement | null };
  scope: Pick<ViewScope, "point" | "onResize">;
  drafts: { current: Map<string, string> }; // the box's words, each agent's, kept while it's closed or on another
  sending: boolean; // your words on their way to the main chat
  sent: { n: number; text: string }; // your words that went, and how many did: they leave the box, what you typed since stays
  note: AgentRelayNote | null; // what became of them (one saying they wait: only while they're what waits, agentRelayNote)
  style: Record<string, string>;
  onRelay: (text: string) => void;
  onClose: () => void;
  onCopyCode: (code: string) => void;
  onBig: (picture: { path: string; src: string }) => void;
  post: (m: PaneMessage) => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const atEnd = useRef(true);
  const [text, setText] = useState(() => drafts.current.get(agentId) ?? "");
  const typed = (words: string) => {
    setText(words);
    if (words) drafts.current.set(agentId, words);
    else drafts.current.delete(agentId);
  };
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>({});
  const [folds, setFolds] = useState<Readonly<Record<string, boolean>>>({});
  const answer = useStore(answers);
  const facts = answer?.ok ? answer.agent : undefined;
  const head = agentHead(facts, row, Date.now(), chat?.where === "closed");   // (its chat ended: stopped, no box)
  const foot = agentFoot(head.status, chat);
  const items = useMemo(() => (answer?.ok ? (answer.items ?? []).filter((it) => it.kind !== "made") : []), [answer]);
  // (another agent: none of the last one's folds; its own words, if you left some in its box, before a key can add to
  // the last one's)
  useLayoutEffect(() => {
    setOpen({});
    setFolds({});
    setText(drafts.current.get(agentId) ?? "");
    atEnd.current = true;
  }, [agentId]);
  // (the words as they are now: a key pressed since this was drawn is in the drafts, not in `text`)
  useEffect(() => {
    if (sent.n) typed(boxAfterSend((drafts.current.get(agentId) ?? "").trimStart(), sent.text));
  }, [sent]);
  // (over the chat: from under its tabs, placed before it's drawn and again as the view changes size, as SidePanel)
  const place = () => {
    const c = card.current;
    if (!c) return;
    const under = anchor.current?.getBoundingClientRect().bottom;
    c.style.top = wide ? "" : `${Math.round(under === undefined ? 0 : scope.point(0, under).y)}px`;
  };
  useLayoutEffect(place);
  useResized(scope, !wide, place);
  useEffect(() => {
    if (foot !== "ended") box.current?.focus();
    else card.current?.focus();
  }, [agentId]);
  // At its newest: when it opens, and as its steps come while you're at the end
  useLayoutEffect(() => {
    const el = list.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [items]);
  // (one unfolded there: the list is longer under what you read, not at its end any more)
  const grew = () => {
    const el = list.current;
    if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  const unfolded = useRef(false);
  useLayoutEffect(() => {
    if (unfolded.current) grew();
    unfolded.current = false;
  }, [open, folds]);
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => {
      if (atEnd.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Its rows, the chat's own (ItemRow), each drawn again only when its item or its part of the view changed: a long
  // message folded (its report whole), a step's details on a click
  const rowDo = useRef<RowActs>(null!);
  rowDo.current = {
    fold: (key, whole) => { unfolded.current = true; setFolds((was) => ({ ...was, [key]: !whole })); },
    toggle: (key) => { unfolded.current = true; setOpen((was) => ({ ...was, [key]: !was[key] })); },
    toggleAsked: (key) => { unfolded.current = true; setOpen((was) => ({ ...was, [key]: !was[key] })); },
    grew,
    big: onBig,
    release: () => undefined,
    takeBack: () => undefined,
    copyCode: onCopyCode,
    sideBySide: () => undefined,
    post,
  };
  const acts = useMemo(() => rowActsOf(rowDo), []);
  const running = head.status === "running";
  const rows = useMemo(() => {
    const reports = new Set(items.filter((it) => it.report).map((it) => it.key));
    const page: RowPage = { open, allOpen: false, whole: (key) => folds[key] ?? reports.has(key), asking: false, going: running, split: false, host: chat?.host ?? "",
                            answering: NONE, now: 0 };
    return items.map((it, i) => {
      const drawn = <ItemRow key={it.key} item={it} view={rowView(it, items[i - 1], i === items.length - 1, page)} act={acts} />;
      const part = it.task ? { cls: "task", label: AGENT_TASK, tip: AGENT_TASK_TIP }
        : it.from === "main" ? { cls: "main", label: AGENT_FROM_MAIN, tip: "" }
        : it.report ? { cls: "report", label: AGENT_REPORT, tip: AGENT_REPORT_TIP } : null;
      if (!part) return drawn;
      return (
        <Fragment key={it.key}>
          <div class={`pane-agent-label ${part.cls}${i ? "" : " first"}`} title={part.tip || undefined}>{part.label}</div>
          {drawn}
        </Fragment>
      );
    });
  }, [items, open, folds, running, chat?.host, acts]);

  const relay = () => {
    const said = text.trim();
    if (!said || sending) return;
    onRelay(said);
  };
  const doing = running ? (row?.activity || facts?.activity || "") : "";
  const said = agentRelayNote(note, chat?.queued, agentId);
  return (
    <div ref={card} class={`pane-side pane-agent ${wide ? "beside" : "over"}`} style={style} role="complementary" aria-label={head.title} tabIndex={-1}>
      <div class="pane-side-head pane-agent-head">
        <span class={`pane-agent-state ag-${head.status}`} aria-hidden="true"><span class="agent-dot" /></span>
        <div class="grow pane-agent-what">
          <strong class="pane-agent-title" title={head.title}>{head.title}</strong>
          {/* (how it does first, so a narrow panel cuts what it is, never that; what it is in its parts, its type and its
              model, each going to the next line where the line has no room for it) */}
          <span class="pane-agent-kind">
            <span class={"pane-agent-when" + (head.status === "failed" ? " failed" : "")}>{head.state}</span>
            {head.kind ? head.kind.split(" · ").map((part) => <span key={part} class="pane-agent-type" title={head.kind}>{part}</span>) : null}
          </span>
        </div>
        <IconButton icon={I.openRun} label={AGENT_MARKDOWN} title={AGENT_MARKDOWN_TIP} onClick={() => post({ type: "openAgentRun", agentId })} />
        <IconButton icon={I.close} label={AGENT_CLOSE} title={`${AGENT_CLOSE} (Esc)`} onClick={onClose} />
      </div>
      <div class="pane-side-list pane-agent-list" ref={list}
        onScroll={grew}>
        {answer?.ok && answer.more ? (
          <div class="pane-agent-earlier">
            <span>{AGENT_EARLIER}</span>{" "}
            <button type="button" class="link" title={AGENT_MARKDOWN_TIP} onClick={() => post({ type: "openAgentRun", agentId })}>{AGENT_MARKDOWN}</button>
          </div>
        ) : null}
        {!answer ? <div class="pane-side-empty" role="status">Reading its conversation…</div>
          : !answer.ok ? <div class="pane-info bad" role="alert">{answer.message || "Can't read its conversation"}</div>
          : rows}
        {doing && answer?.ok ? <div class="pane-agent-doing" title={doing}>▸ {doing}</div> : null}
      </div>
      {said ? <div class={said.ok ? "pane-info" : "pane-info bad"} role={said.ok ? "status" : "alert"}>{said.text}</div> : null}
      {foot === "ended" ? (
        <div class="pane-agent-ended">{agentEndedText(head.status)}</div>
      ) : (
        <>
          <div class="pane-replybox pane-side-box">
            <span class="pane-prompt" aria-hidden="true">›</span>
            <div class="pane-reply-wrap">
              <textarea class="pane-reply" rows={2} ref={box} placeholder={AGENT_PLACEHOLDER} aria-label={AGENT_PLACEHOLDER} value={text}
                onInput={(e) => typed((e.target as HTMLTextAreaElement).value)}
                onKeyDown={(e) => {
                  // (Enter sends, as the reply box does, Ctrl+Enter too; Shift+Enter: a new line; Esc closes the panel: ChatView)
                  if (ownEnter(e)) relay();
                }} />
            </div>
          </div>
          <div class="pane-side-foot pane-agent-foot">
            <span class="grow" title={foot === "waits" ? AGENT_RELAY_NOTE : undefined}>{sending ? "Sending it to the main chat…" : foot === "waits" ? AGENT_RELAY_WAITS : AGENT_RELAY_NOTE}</span>
          </div>
        </>
      )}
    </div>
  );
}
