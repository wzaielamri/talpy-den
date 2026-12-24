import type { ComponentChildren } from "preact";
import { chatMenuFacts, type ChatAct } from "../../../core/src/shared/chatMenu";
import {
  agentNameOf,
  changesTag,
  changesTitle,
  claudeCodeHere,
  cliInstalled,
  costLine,
  goOnAt,
  hasPeek,
  hostLabel,
  keptChat,
  machineStatus,
  modeSwitch,
  modeTagTitle,
  modeText,
  onAccount,
  overlapText,
  liveMatch,
  peekLine,
  peekTitle,
  movedText,
  notRunningTip,
  notRunningWhere,
  queuedChat,
  opensInTalpyChat,
  talpyPlace,
  reopensInClaudeCode,
  resetAtText,
  shownState,
  startText,
  stateText,
  tasksTitle,
  usageLevel,
  workflowTag,
} from "../../../core/src/shared/model";
import { agentTag, attachedTag, chatWhere, remoteControlPage, REMOTE_CONTROL_TAG, REMOTE_CONTROL_TIP, reviewSeen, shownAsk, whereTag } from "../../../core/src/shared/pane";
import { isAcp } from "../../../core/src/agents";
import { shownColor } from "../../../core/src/shared/chatColors";
import type { Group, Session, ShownColor } from "../../../core/src/shared/types";
import { post } from "../env";
import { alsoOnTag, alsoOnTitle, APART_TAG, apartTitle, chatRefOf, isBackground, openHint, rowKeyOf, sharedTagTitle, stopTitle } from "../util/chat";
import { colorOfChat } from "../util/chatColors";
import { type OpenMark, openAttr, openCurrent, openTip, useOpenMark } from "../util/openChats";
import { dragSource } from "../area/drag";
import { rowClick } from "../util/rowClick";
import { useStore } from "../util/store";
import { useLiveView } from "../util/stores";
import { toggleAgentDetail, toggleAgents, togglePeek, toggleWorkflows, uiState, workflowRunKey } from "../util/ui";
import { ChatMenuButton, chatMenuOn } from "./ChatMenu";
import { chatTint, ColorBar } from "./ColorBar";
import { askDelete, DeleteAsk } from "./DeleteAsk";
import { AgentChatOpen, AgentTree } from "./AgentTree";
import { WorkflowLine, WorkflowTree } from "./WorkflowTree";
import { AskBox } from "./AskBox";
import { useView } from "./context";
import { I, Icon, T } from "../util/icons";
import { shell } from "../util/shell";
import { words } from "../util/words";
import { Elided } from "./Elided";
import { IconButton } from "./IconButton";
import { PeekPanel } from "./PeekPanel";
import { KeptTag, SharedTag, Tag } from "./Tag";

// The color class of a chat's state; a failed chat stands out from done ones
export function stateClass(state: string, reason: string): string {
  return reason === "failed" ? "st-failed" : `st-${state}`;
}

/** A chat's dot's colour class, as its row's: red when it failed or a usage limit (or an expired
 *  login, the network, a too old Claude Code) stopped it and the limit hasn't reset, else its state's. */
export function dotClass(s: Pick<Session, "state" | "reason" | "stopped">): string {
  return s.stopped && !s.stopped.over ? "st-failed" : stateClass(s.state, s.reason);
}

function lineTitle(kind: string): string {
  return kind === "needs"
    ? "What it needs: "
    : kind === "result"
      ? "Result: "
      : kind === "activity"
        ? "Doing: "
        : kind === "stopped"
          ? "What stopped it: "
          : kind === "recap"
            ? "Claude's recap of the chat, written when you came back to it:\n"
            : "";
}

// A chat's task progress, at the start of its step line: a small green bar and done/total
function TaskProgress({ done, total }: { done: number; total: number }) {
  return (
    <span class="task-progress">
      <span class="meter task-meter" aria-hidden="true">
        <span style={{ width: `${total ? Math.round((100 * Math.min(done, total)) / total) : 0}%` }} />
      </span>
      <span class="muted">{done}/{total}</span>
    </span>
  );
}

// One chat: state, name (a click on it or on the row opens the chat: util/rowClick.ts), tags, folder, model, context fill,
// what it's doing or needs or said last (click it for more), and its
// subagents. With `host`, the chat is on that SSH host. Its buttons are its menu's (its ⋯, a right-click on it,
// Shift+F10: ChatMenu.tsx), but the one its state calls for: Stop while it works, and in its handover line Keep Going
// at a limit. where: a dashboard row, or a card's (the chat area's: its menu the same). In the app a dashboard row
// drags its chat into the chat area (area/drag.ts). flip: the key its slide goes by in its list (util/chat.ts listKeys);
// tag: whose chat it is, the first of its tags, where there's more than one agent or account in all (core's rowTag)
export function SessionRow({ session: s, group, host, showProfile, where: place = "row", flip, tag }:
    { session: Session; group: Group; host?: string; showProfile: boolean; where?: "row" | "card"; flip?: string; tag?: { text: string; title: string } }) {
  const view = useView();
  const ui = useStore(uiState);
  const now = view.now;
  const rowKey = rowKeyOf(s, host);
  const chat = chatRefOf(s, host);
  const color = colorOfChat(view.status, s, host).color;
  const open = useOpenMark(place === "row" ? s : null, host);
  const agents = s.agents;
  const showAgents = !!agents && !!ui.agents[rowKey];
  // its running workflows: a tag ("Workflow 2/3") that shows their lines under it, each unfolding its phases and agents
  const workflows = workflowTag(s.workflows);
  const showWorkflows = !!workflows && !!ui.workflows[rowKey];
  // where it runs, in the chat tab's words (whereTag)
  // (Talpy Chat, for one listed because it has it open: Claude doesn't run it, model.ts openRows)
  // (another coding agent's chat runs nowhere else: a row's tag says whose it is; a card's says it here, as Talpy
  // Chat's header does)
  const agent = isAcp(s.agent) ? agentNameOf(s) : "";
  const where = agent ? (place === "row" ? null : agentTag(agent))
    : s.notRunning ? notRunningWhere(s) : whereTag(chatWhere(s, false), s.terminalApp ?? "");
  const line = peekLine(s, liveMatch(s, useLiveView(s.sessionId, !host && !!s.pid)));
  const canPeek = hasPeek(s);
  const showPeek = canPeek && !!ui.peek[rowKey];
  const tasks = s.tasks;
  const changes = s.changes;

  // its menu: what can be done to it (shared/chatMenu.ts), for the chat by its id
  const menu = { facts: chatMenuFacts({ session: s }, group, host, view), where: place, post: (act: ChatAct, id: number) => post({ type: "chatAct", chat, act, id }),
                 onDelete: () => askDelete(`chat|${rowKey}`, { kind: "chat", chat }) };
  const { stop, remove } = menu.facts;
  const codeHere = claudeCodeHere({ ...group, host }, view.claudeCode);
  const reopenInCode = s.kind === "chat" && reopensInClaudeCode(view.settings.reopenIn, cliInstalled(machineStatus(view, host)), codeHere);
  // (Talpy Chat picked in Open in: a chat that isn't running, or a background one no terminal shows, opens there)
  const inTalpy = opensInTalpyChat(s, view.settings.reopenIn, talpyPlace(view, host), host, codeHere);
  const mode = modeText(s.peek?.mode);
  const ultracode = s.peek?.ultracode === true;
  const ctxFill = s.contextLeft != null ? 100 - s.contextLeft : s.context ?? null;   // (its context bar: up to where Claude compacts it)
  // A usage limit stopped it: it can go on by itself once the limit resets (its menu's Go on at …, Move to another
  // account…; queued: Goes on at …, a click cancels it)
  const goOn = goOnAt(s);
  const goingOn = goOn || s.stopped ? queuedChat(view.status, s.chatId || s.sessionId, host) : null;
  // it keeps going (after every usage limit, on by itself, until you switch it off); one at work can
  // (an SSH host's and a container's too: kept here, they go on from here over ssh)
  const kept = keptChat(view.status, s.chatId || s.sessionId, host);
  const ending =
    (s.pid === null ? "" : s.kind === "bg" ? " The background chat is stopped first." : " Claude quits in its terminal first; the terminal stays open.") +
    " It continues in the same permission mode.";
  // (where the machine has more than one account, which one it goes on with; on its button too, when that isn't the one it's listed under)
  const goesOnOn = goingOn ? onAccount(goingOn.account, machineStatus(view, host)) : "";
  const goesOnWords = goingOn ? `Goes on at ${startText(goingOn.startAt, now)}${goingOn.account !== group.title ? goesOnOn : ""}` : "";
  const resetsAt = s.stopped?.kind === "limit" && !s.stopped.over && s.stopped.resetsAt ? s.stopped.resetsAt : 0;
  // a click on its row, its name's too, opens its tab (else the chat itself)
  const paneFirst = view.settings.clickOpensPane !== false;
  const openIt = () => post({ type: "open", chat });
  // it changed files: its ±N highlighted until you mark them reviewed (its Review tab's Mark Reviewed), also while it
  // works
  const toReview = !reviewSeen(s, view.status, host);
  const stopped = s.stopped && !s.stopped.over ? " stopped" : s.stopped ? " freed" : "";
  // you put it aside while it needed you (its menu's Mark as Done, Snooze): it says so in words, Marked done or
  // Snoozed till … (muted), till it changes or its time comes (the core's: held)
  const held = s.held ? ` held-${s.held.kind}` : "";
  const heldTitle = !s.held ? ""
    : s.held.kind === "done" ? "\nYou marked it done while it needed you. It needs you again once it changes: it goes on, or asks something new."
    : `\nYou snoozed it while it needed you. It needs you again ${s.held.until !== null ? `at ${startText(s.held.until, now)}, or sooner ` : ""}once it changes: it goes on, or asks something new.`;

  // (an unfolded agent's Open Its Chat, its own or a workflow's: the chat's Talpy Chat opens with that agent's panel)
  return (
    <AgentChatOpen.Provider value={(agentId) => post({ type: "openAgentChat", chat, agentId })}>
    <RowShell tone={`${agent ? "agent-chat " : ""}${s.notRunning ? "st-not-running" : stateClass(shownState(s), s.reason)}${stopped}${held}`} flip={flip ?? rowKey} menu={menu} color={color} open={open}
      rowRef={place === "row" ? (el) => dragSource(el, chat) : undefined} onOpen={place === "row" ? openIt : null}
      stop={stop && s.state === "working" ? { label: stop, title: menu.facts.stopTitle ?? stopTitle(chat),
                                                // (another agent's: its turn stops through its own interrupt, as its menu's Stop)
                                                onClick: () => post(agent ? { type: "chatAct", chat, act: { act: "stop" } } : { type: "stop", chat }) } : null}>
        <div class="session-line">
          <button
            type="button"
            class="link session-name"
            title={(paneFirst || agent ? (s.notRunning || open ? "Show this chat in Talpy Chat, where it's open" : "Open this chat in Talpy Chat: its conversation as it goes, a box to reply, and what it changed")
              : openHint(s, host, reopenInCode, inTalpy)) + (open === "in" || !(paneFirst || agent) ? openTip(open) : "")}
            aria-current={openCurrent(open)}
            onClick={openIt}
          >
            {s.name}
          </button>
          {s.starred ? (
            <button
              type="button"
              class="star-mark"
              title="Starred: once it isn't listed here anymore, it stays under ★ Starred chats. Click to unstar it."
              onClick={() => post({ type: "star", chat, on: false })}
            >
              <Icon name={I.starred} tone={T.starred} />
            </button>
          ) : null}
          {tag ? <Tag text={tag.text} title={tag.title} /> : null}
          {showProfile && s.profile ? <Tag text={s.profile} title="The Claude profile (config folder) this chat runs in" /> : null}
          {where ? <Tag text={where.tag} title={movedText(s) + where.title} /> : null}
          {isBackground(s) && attachedTag(s.attached) ? (
            <Tag text={attachedTag(s.attached)!.tag} title={attachedTag(s.attached)!.title} />
          ) : null}
          {/* what it is first (where, its mode), then what a click does (shared, Remote Control, Keeps going, its agents,
              its plan…), in Talpy Chat's header's order (ChatView.tsx) */}
          {mode ? (
            <Tag text={mode} warning={s.peek?.mode === "bypassPermissions"} title={modeTagTitle(s.peek?.mode, modeSwitch(s))}
              onClick={modeSwitch(s) ? () => post({ type: "chatAct", chat, act: { act: "pickMode" } }) : undefined} />
          ) : null}
          {/* shared: a click opens its menu's Share or Move to Another Account…, where the menu has it */}
          {s.shared ? (
            <SharedTag shared={s.shared} title={sharedTagTitle(s)} share={menu.facts.share} why={menu.facts.moveWhy}
              onClick={menu.facts.moveAccount || menu.facts.share ? () => post({ type: "chatAct", chat, act: { act: "moveAccount" } }) : undefined} />
          ) : null}
          {s.alsoOn?.length ? <Tag icon={I.share} caution text={alsoOnTag(s.alsoOn)} title={alsoOnTitle(s.alsoOn)} /> : null}
          {s.apart?.length ? (
            <Tag icon={I.share} caution text={APART_TAG} title={apartTitle(s.apart)}
              onClick={menu.facts.moveAccount || menu.facts.share ? () => post({ type: "chatAct", chat, act: { act: "moveAccount" } }) : undefined} />
          ) : null}
          {/* Remote Control on: claude.ai/code and the Claude app show it (a click opens its page there) */}
          {remoteControlPage(s.remoteControl) ? (
            <Tag icon={I.remoteControl} text={REMOTE_CONTROL_TAG} active title={REMOTE_CONTROL_TIP}
              onClick={() => post({ type: "openRemoteControl", chat })} />
          ) : null}
          {/* it keeps going after every usage limit (a click switches that off) */}
          {kept ? <KeptTag kept={kept} onOff={() => post({ type: "keepGoing", chat, on: false })} /> : null}
          {agents ? (
            <Tag
              text={`Subagents ${agents.done}/${agents.total}`}
              active={agents.running > 0}
              pressed={showAgents}
              title={`Subagents: ${agents.done} done, ${agents.running} running, ${agents.stopped} stopped${agents.failed ? `, ${agents.failed} failed` : ""}. Click to ${showAgents ? "hide" : "show"} what each one is doing.`}
              onClick={() => toggleAgents(rowKey)}
            />
          ) : null}
          {workflows ? (
            <Tag text={workflows.text} active pressed={showWorkflows} title={workflows.title} onClick={() => toggleWorkflows(rowKey)} />
          ) : null}
          {s.overlaps?.length ? (
            <Tag
              icon={I.warning}
              text="Same files"
              warning
              title={`${overlapText(s.overlaps)}\n\nTwo chats changing the same files can overwrite each other's work. Click to go to the other chat.`}
              onClick={() => post({ type: "openOverlap", chat })}
            />
          ) : null}
          {s.plan ? (
            <Tag
              icon={I.plan}
              text="Plan"
              title={`${s.plan.title}\nThe plan this chat made. Click to read it in the Markdown preview${host && host !== view.hosts.find((h) => h.current)?.name ? ` (a copy, fetched from ${hostLabel(host)})` : " (its Open Source button edits it)"}.`}
              onClick={() => post({ type: "openPlan", chat })}
            />
          ) : null}
          {s.plan && (!host || host === view.hosts.find((h) => h.current)?.name) ? (
            <Tag
              icon={I.edit}
              text=""
              title={`Edit the Plan: its Markdown file ${words(shell).editHere}. What you change there is the plan.`}
              onClick={() => post({ type: "openPlan", chat, edit: true })}
            />
          ) : null}
          {s.plan?.edited && !host ? (
            <Tag
              icon={I.send}
              text="Send to Claude"
              active
              title={
                "You changed this plan since Claude wrote it. Click to send what you changed (and your comments on it) to this chat: Claude revises the plan, in plan mode.\n\n" +
                `${words(shell).typedIn} Else it goes to the clipboard and the chat comes up, to paste it there (if Claude asks whether to go ahead with the plan, choose to keep planning first). A chat that isn't open reopens in plan mode with it.`
              }
              onClick={() => post({ type: "sendPlanFeedback", chat })}
            />
          ) : null}
          {/* (the files it changed: a click opens its Review tab in Talpy Chat, whose Open All in VS Code compares them
              side by side; To review and the tests' tag were dropped) */}
          {changes ? (
            <Tag
              text={changesTag(changes)}
              active={toReview}
              title={changesTitle(changes, host, toReview, !!agent)}
              onClick={() => post({ type: "openPane", chat, tab: "review" })}
            />
          ) : null}
          <span class="state-text" title={stateText(s, now) + (resetsAt ? `\n${resetAtText(resetsAt, now)}` : "") + heldTitle + (s.notRunning ? `\n${notRunningTip(s)}` : "")}>
            {stateText(s, now)}
          </span>
        </div>

        <div class="session-line small">
          <Elided text={s.cwdShort || s.cwd || "~"} class="folder muted" title={s.cwd || s.cwdShort} />
          {s.model || ultracode ? (
            // the model, how hard it thinks (Claude's /effort) and whether ultracode is on
            <span class="muted nowrap" title={[s.model ?? "", s.effort ? `Effort: ${s.effort} (how hard it thinks; /effort changes it)` : "",
              ultracode ? "Ultracode: Claude runs workflows of agents for every substantial task (/ultracode off turns it off)" : ""]
              .filter((t) => t).join("\n")}>
              {[s.model ?? "", s.effort ?? "", ultracode ? "ultracode" : ""].filter((t) => t).join(" · ")}
            </span>
          ) : null}
          {ctxFill != null ? (
            <>
              {/* Context: how much is used toward where Claude compacts it on its own, as Talpy Chat's header
                  says it (the bar fills up to there), else how full its window is */}
              <span
                class={`meter ctx-meter lvl-${usageLevel(ctxFill)}`}
                role="meter"
                aria-label={s.contextLeft != null ? "Context used before Claude compacts it" : "Context window"}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(ctxFill)}
              >
                <span style={{ width: `${Math.min(100, Math.max(0, ctxFill))}%` }} />
              </span>
              <span class="muted nowrap ctx-pct"
                title={s.contextLeft != null ? "How much of the chat's context is used, up to where Claude compacts it on its own (/compact: you choose what it keeps)"
                  : `How full the chat's context window is${agent && s.cost ? `\n${costLine(s.cost, agent)}` : ""}`}>
                {`${Math.round(ctxFill)}% used`}
              </span>
            </>
          ) : null}
        </div>

        {/* what it does, needs or said last, after its task progress (a small bar and done/total, as Plasma's) */}
        {line || tasks ? (
          canPeek ? (
            <button
              type="button"
              class={`session-detail small peek-line pk-${line ? line.kind : "tasks"}`}
              aria-expanded={showPeek}
              title={`${line ? lineTitle(line.kind) + line.text + "\n\n" : ""}${tasks ? tasksTitle(tasks) + "\n\n" : ""}${peekTitle(s, agentNameOf(s), showPeek)}`}
              onClick={() => togglePeek(rowKey)}
            >
              {tasks ? <TaskProgress done={tasks.done} total={tasks.total} /> : null}
              {line ? line.text : null}
            </button>
          ) : (
            <div class={`session-detail small pk-${line ? line.kind : "tasks"}`} title={(line ? lineTitle(line.kind) + line.text : "") + (tasks ? (line ? "\n\n" : "") + tasksTitle(tasks) : "")}>
              {tasks ? <TaskProgress done={tasks.done} total={tasks.total} /> : null}
              {line ? line.text : null}
            </div>
          )
        ) : null}

        {/* (what can be done at a limit: Goes on at …, or the Keep Going it offers; Keeps going is a tag above) */}
        {goingOn || (goOn && !kept) ? (
          <div class="handover small">
            {goingOn ? (
              <IconButton
                icon={I.goOnAt}
                class="text-btn"
                pressed
                label={goingOn.waits && !goingOn.error ? "Waits to go on" : goesOnWords}
                title={goingOn.waits && !goingOn.error
                  // (one that waits for its background commands: until when, then it ends them)
                  ? `Waits to go on\n${goingOn.waits}.\n\nClick to cancel it${kept ? ": then it doesn't keep going either" : ""}.`
                  : `Goes on by itself at ${startText(goingOn.startAt, now)}${goesOnOn}, in the background, telling Claude that the limit has reset.${ending} If it went on before then, nothing happens.\n\nClick to cancel it${kept ? ": then it doesn't keep going either" : ""}.`}
                onClick={() => post({ type: "unqueue", id: goingOn.id })}
              >
                <span class="btn-words">{goingOn.waits && !goingOn.error ? "Waits to go on" : goesOnWords}</span>
              </IconButton>
            ) : null}
            {goOn && !goingOn && !kept ? (
              <IconButton
                icon={I.keepGoing}
                class="text-btn"
                label="Keep Going"
                title={`Keep Going After Limits\nContinues the chat in the background at ${startText(goOn, now)}, a minute after the limit resets, and after every later limit, until you turn this off.${ending}`}
                onClick={() => post({ type: "queueContinue", chat, keep: true })}
              >
                <span class="btn-words">Keep Going</span>
              </IconButton>
            ) : null}
          </div>
        ) : null}

        {s.state === "waiting" && s.permission && !s.held ? (
          <AskBox chat={rowKey} ask={s.permission} max={6} compact who={agentNameOf(s)}
            onAnswer={(decision, note, answers) => post({ type: "answerPermission", chat, decision, note, answers, shown: shownAsk(s.permission) })}
            onWholePlan={() => post({ type: "openPane", chat, tab: "chat" })} />
        ) : null}

        {showPeek ? <PeekPanel session={s} host={host} chat={chat} /> : null}

        {/* (its workflows, then its subagents, as Talpy Chat's strip has them) */}
        {showWorkflows && s.workflows ? (
          <div class="row-workflows">
            {s.workflows.runs.filter((r) => r.state === "running").map((r) => {
              const open = !!ui.workflows[workflowRunKey(rowKey, r.id)];
              return (
                <div key={r.id} class="wf-run">
                  <WorkflowLine run={r} now={now} open={open} onToggle={() => toggleWorkflows(workflowRunKey(rowKey, r.id))} />
                  {open ? (
                    <WorkflowTree run={r} now={now} rowKey={rowKey} host={host} opened={ui.agentDetail} onToggle={toggleAgentDetail}
                      onOpenRun={(agentId) => post({ type: "openAgentRun", chat, agentId })} />
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {showAgents && agents ? (
          <AgentTree tree={agents.tree} earlier now={now} rowKey={rowKey} host={host} opened={ui.agentDetail} onToggle={toggleAgentDetail}
            onOpenRun={(agentId) => post({ type: "openAgentRun", chat, agentId })} />
        ) : null}

        {remove ? <DeleteAsk itemKey={`chat|${rowKey}`} /> : null}
    </RowShell>
    </AgentChatOpen.Provider>
  );
}

type RowMenu = Parameters<typeof ChatMenuButton>[0];

// A chat's row, around what it says (children: its lines): the bar in its colour (color; the whole row tinted in one you
// gave it, its menu's), its state's dot (tone: its state's class, the row's colour), then the one button its state calls for
// (Stop while it works) and its ⋯: everything else, also on a right-click on it and Shift+F10. SessionRow's, and a chat
// area card's line for a chat no list shows (area/CardRow.tsx). open: a dashboard row's, its
// chat open in Talpy Chat, or the one you're in; rowRef: its drag source; onOpen: what a click on the row does (none: a
// card's); flip: its key
export function RowShell({ tone, flip, menu, color, open = null, rowRef, onOpen = null, stop, children }: {
  tone: string; flip?: string; menu: RowMenu | null; color: ShownColor | null; open?: OpenMark; rowRef?: (el: HTMLDivElement | null) => void; onOpen?: (() => void) | null;
  stop: { label: string; title?: string; onClick(): void } | null; children: ComponentChildren;
}) {
  const picked = shownColor(menu?.facts.color ?? null);
  return (
    <div class={`session ${tone}`} data-flip={flip} {...(menu ? chatMenuOn(menu) : {})} {...chatTint(picked)} {...openAttr(open)} {...rowClick(onOpen)} ref={rowRef}>
      <ColorBar color={color} picked={picked !== null} />
      <span class="state-dot" aria-hidden="true" />
      <div class="session-main">
        {children}
      </div>

      {/* the one button its state calls for (Stop while it works), then its ⋯: everything else */}
      <div class="row-actions">
        {stop ? <IconButton icon={I.stop} label={stop.label} title={stop.title} onClick={stop.onClick} /> : null}
        {menu ? <ChatMenuButton {...menu} /> : null}
      </div>
    </div>
  );
}
