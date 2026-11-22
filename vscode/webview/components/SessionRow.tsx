import {
  canEndChat,
  canMoveToClaudeCode,
  changesTag,
  changesTitle,
  claudeCodeHere,
  cliInstalled,
  goOnAt,
  handoverTarget,
  hasPeek,
  hasTurn,
  hostLabel,
  keptChat,
  keptTitle,
  machineStatus,
  modeHint,
  modeText,
  overlapText,
  liveMatch,
  peekLine,
  movedText,
  petKeyOf,
  queuedChat,
  opensInTalpyChat,
  talpyPlace,
  reopensInClaudeCode,
  resetAtText,
  shareAccounts,
  startText,
  stateText,
  tasksTitle,
  usageLevel,
} from "../../../core/src/shared/model";
import { attachedTag, chatWhere, remoteControlPage, remoteSwitchCan, remoteSwitchTitle, REMOTE_CONTROL_TAG, REMOTE_CONTROL_TIP, reviewPending, shownAsk, testsText, whereTag } from "../../../core/src/shared/pane";
import type { Group, Session } from "../../../core/src/shared/types";
import { post } from "../env";
import { pets } from "../pets";
import { canHide, canRemove, canShare, canStop, chatRefOf, deleteHint, hideHint, isBackground, openHint, rowKeyOf, sharedTagTitle, shareTitle } from "../util/chat";
import { useStore } from "../util/store";
import { useLiveView } from "../util/stores";
import { toggleAgentDetail, toggleAgents, togglePeek, uiState } from "../util/ui";
import { askDelete, DeleteAsk } from "./DeleteAsk";
import { AgentTree } from "./AgentTree";
import { AskBox } from "./AskBox";
import { useView } from "./context";
import { I, Icon, T } from "../util/icons";
import { shell } from "../util/shell";
import { words } from "../util/words";
import { Elided } from "./Elided";
import { IconButton } from "./IconButton";
import { PeekPanel } from "./PeekPanel";
import { Tag, TestsTag } from "./Tag";

// The color class of a chat's state; a failed chat stands out from done ones
export function stateClass(state: string, reason: string): string {
  return reason === "failed" ? "st-failed" : `st-${state}`;
}

/** A chat's dot's colour class, as its row's: red when it failed or a usage limit (or an expired
 *  login) stopped it and the limit hasn't reset, else its state's. */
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

// One chat: state, name (click to open), tags, folder, model, context fill,
// what it's doing or needs or said last (click it for more), and its
// subagents. With `host`, the chat is on that SSH host.
export function SessionRow({ session: s, group, host, showProfile }: { session: Session; group: Group; host?: string; showProfile: boolean }) {
  const view = useView();
  const ui = useStore(uiState);
  const now = view.now;
  const rowKey = rowKeyOf(s, host);
  const chat = chatRefOf(s, host);
  const petColor = pets.petColor(petKeyOf(s, host));
  const agents = s.agents;
  const showAgents = !!agents && !!ui.agents[rowKey];
  // where it runs, in the chat tab's words (whereTag)
  const where = whereTag(chatWhere(s, false), s.terminalApp ?? "");
  const line = peekLine(s, liveMatch(s, useLiveView(s.sessionId, !host && !!s.pid)));
  const canPeek = hasPeek(s);
  const showPeek = canPeek && !!ui.peek[rowKey];
  const tasks = s.tasks;
  const changes = s.changes;

  const share = canShare(s, machineStatus(view, host));
  const remove = canRemove(s);
  const stop = canStop(s, host);
  const codeHere = claudeCodeHere({ ...group, host }, view.claudeCode);
  const move = canMoveToClaudeCode(s, codeHere);
  const reopenInCode = s.kind === "chat" && reopensInClaudeCode(view.settings.reopenIn, cliInstalled(machineStatus(view, host)), codeHere);
  // (Talpy Chat picked in Open in: a chat that isn't running, or a background one no terminal shows, opens there)
  const inTalpy = opensInTalpyChat(s, view.settings.reopenIn, talpyPlace(view, host), host, codeHere);
  const mode = modeText(s.peek?.mode);
  const ultracode = s.peek?.ultracode === true;
  const ctxFill = s.contextLeft != null ? 100 - s.contextLeft : s.context ?? null;   // (its context bar: up to where Claude compacts it)
  // A usage limit stopped it: it can go on on another account with room left
  const handover = handoverTarget(s, shareAccounts(machineStatus(view, host)));
  // or by itself once the limit resets (queued; again: cancelled)
  const goOn = goOnAt(s);
  const goingOn = goOn || s.stopped ? queuedChat(view.status, s.chatId || s.sessionId, host) : null;
  // it keeps going (after every usage limit, on by itself, until you switch it off); one at work can
  // (an SSH host's and a container's too: kept here, they go on from here over ssh)
  const kept = keptChat(view.status, s.chatId || s.sessionId, host);
  const canKeep = !kept && s.state === "working" && s.entrypoint !== "claude-vscode";
  // (the row's actions show it keeps going too, as a switch that's on: a click switches it off)
  const keepSwitch = canKeep || !!kept;
  const ending =
    (s.pid === null ? "" : s.kind === "bg" ? " This background chat is stopped first (claude stop)." : " Claude here quits first (its terminal stays open).") +
    " It goes on in the permission mode it had.";
  const resetsAt = s.stopped?.kind === "limit" && !s.stopped.over && s.stopped.resetsAt ? s.stopped.resetsAt : 0;
  // a click on its name opens its tab (else the chat itself)
  const paneFirst = view.settings.clickOpensPane !== false;
  // it changed files and is done: to review until you mark it reviewed
  const toReview = reviewPending(s, view.status, host);
  const tests = testsText(s.review);
  const stopped = s.stopped && !s.stopped.over ? " stopped" : s.stopped ? " freed" : "";

  return (
    <div class={`session ${stateClass(s.state, s.reason)}${stopped}`} data-flip={rowKey}>
      {/* A bar in the color of the chat's pet, to spot which pet is which */}
      <span class="pet-bar" style={{ background: petColor || "transparent" }} aria-hidden="true" />
      <span class="state-dot" aria-hidden="true" />
      <div class="session-main">
        <div class="session-line">
          <button
            type="button"
            class="link session-name"
            title={paneFirst ? "Open this chat in Talpy Chat: its conversation as it goes, a box to reply, and what it changed" : openHint(s, host, reopenInCode, inTalpy)}
            onClick={() => post({ type: "open", chat })}
          >
            {s.name}
          </button>
          {s.starred ? (
            <button
              type="button"
              class="star-mark"
              title="Starred: once it isn't listed here any more, it stays under ★ Starred chats. Click to unstar it."
              onClick={() => post({ type: "star", chat, on: false })}
            >
              <Icon name={I.starred} tone={T.starred} />
            </button>
          ) : null}
          {showProfile && s.profile ? <Tag text={s.profile} title="The Claude profile (config folder) this chat runs in" /> : null}
          <Tag text={where.tag} title={movedText(s) + where.title} />
          {isBackground(s) && attachedTag(s.attached) ? (
            <Tag text={attachedTag(s.attached)!.tag} title={attachedTag(s.attached)!.title} />
          ) : null}
          {/* Remote Control on: claude.ai/code and the Claude app show it (a click opens its page there) */}
          {remoteControlPage(s.remoteControl) ? (
            <Tag icon={I.remoteControl} text={REMOTE_CONTROL_TAG} active title={REMOTE_CONTROL_TIP}
              onClick={() => post({ type: "openRemoteControl", chat })} />
          ) : null}
          {s.shared ? <Tag icon={I.share} text={s.shared.forkOf ? "Shared copy" : "Shared"} title={sharedTagTitle(s)} /> : null}
          {agents ? (
            <Tag
              text={`Agents ${agents.done}/${agents.total}`}
              active={agents.running > 0}
              pressed={showAgents}
              title={`Subagents: ${agents.done} done, ${agents.running} running, ${agents.stopped} stopped${agents.failed ? `, ${agents.failed} failed` : ""}. Click to ${showAgents ? "hide" : "show"} what each one is doing.`}
              onClick={() => toggleAgents(rowKey)}
            />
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
          {mode ? (
            <Tag text={mode} warning={s.peek?.mode === "bypassPermissions"} title={`Permission mode: ${mode}\n${modeHint(s.peek?.mode)}`} />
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
              title={`Edit the plan: its Markdown file ${words(shell).editHere}. What you change there is the plan.`}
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
          {changes ? (
            <Tag
              text={changesTag(changes)}
              title={changesTitle(changes, host)}
              onClick={host ? undefined : () => post({ type: "compareChanges", chat, turn: false })}
            />
          ) : null}
          {toReview ? (
            <Tag
              text="To review"
              active
              title="It changed files and its turn is over. Click to see what it changed, against how the files were before the chat: undo it, commit only its files, or mark it reviewed."
              onClick={() => post({ type: "openPane", chat, tab: "review" })}
            />
          ) : null}
          {toReview && tests ? <TestsTag tests={tests} /> : null}
          <span class="state-text" title={stateText(s, now) + (resetsAt ? `\n${resetAtText(resetsAt, now)}` : "")}>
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
                  : "How full the chat's context window is"}>
                {s.contextLeft != null ? `${100 - s.contextLeft}% used` : `ctx ${Math.round(s.context!)}%`}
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
              title={`${line ? lineTitle(line.kind) + line.text + "\n\n" : ""}${tasks ? tasksTitle(tasks) + "\n\n" : ""}Click to ${showPeek ? "hide" : "show"} your last prompt and Claude's reply${tasks ? ", the tasks" : ""}${changes ? " and the changed files" : ""}.`}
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

        {handover || goOn || goingOn || kept ? (
          <div class="handover small">
            {handover ? (
            <IconButton
              icon={I.continueOn}
              class="text-btn"
              label={`Continue on ${handover.title}`}
              title={
                (handover.pct !== null
                  ? `${handover.title} has used ${Math.round(handover.pct)}% of its ${handover.label} limit.`
                  : `${handover.title}'s plan usage isn't known here.`) +
                (s.pid !== null
                  ? s.kind === "bg"
                    ? ` This background chat is stopped first (claude stop); then the chat is shared with ${handover.title} and reopens there in a terminal.`
                    : ` Claude here quits first (its terminal stays open); then the chat is shared with ${handover.title} and reopens there in a terminal.`
                  : ` The chat is shared with ${handover.title} and reopens there in a terminal.`)
              }
              onClick={() => post({ type: "handOver", chat, profile: handover.shareProfile })}
            >
              <span class="btn-words">Continue on {handover.title}</span>
            </IconButton>
            ) : null}
            {goingOn ? (
              <IconButton
                icon={I.goOnAt}
                class="text-btn"
                pressed
                label={goingOn.waits && !goingOn.error ? "Waits to go on" : `Goes on at ${startText(goingOn.startAt, now)}`}
                title={goingOn.waits && !goingOn.error
                  // (one that waits for its background commands: until when, then it ends them)
                  ? `Waits to go on\n${goingOn.waits}.\n\nClick to cancel it${kept ? ": then it doesn't keep going either" : ""}.`
                  : `Goes on by itself at ${startText(goingOn.startAt, now)}, in the background, telling Claude that the limit has reset.${ending} If it went on before then, nothing happens.\n\nClick to cancel it${kept ? ": then it doesn't keep going either" : ""}.`}
                onClick={() => post({ type: "unqueue", id: goingOn.id })}
              >
                <span class="btn-words">{goingOn.waits && !goingOn.error ? "Waits to go on" : `Goes on at ${startText(goingOn.startAt, now)}`}</span>
              </IconButton>
            ) : goOn ? (
              <IconButton
                icon={I.goOnAt}
                class="text-btn"
                label={`Go on at ${startText(goOn, now)}`}
                title={`Go on once, when the limit resets\nAt ${startText(goOn, now)}, a minute after the limit resets, the chat goes on in the background, telling Claude that the limit has reset.${ending} If it went on before then, nothing happens.\n\nThis happens once: to have it go on after every later limit too, choose Keep going.`}
                onClick={() => post({ type: "queueContinue", chat })}
              >
                <span class="btn-words">Go on at {startText(goOn, now)}</span>
              </IconButton>
            ) : null}
            {goOn && !goingOn && !kept ? (
              <IconButton
                icon={I.keepGoing}
                class="text-btn"
                label="Keep going"
                title={`Keep going after every usage limit: at ${startText(goOn, now)}, a minute after the limit resets, the chat goes on in the background, and again after every later limit that stops it, until you switch Keep going off.${ending}`}
                onClick={() => post({ type: "queueContinue", chat, keep: true })}
              >
                <span class="btn-words">Keep going</span>
              </IconButton>
            ) : null}
            {kept ? (
              <Tag
                icon={I.keepGoing}
                text={"Keeps going" + (kept.error ? " (gave up)" : kept.note ? " (can't go on now)" : "")}
                active={!kept.error}
                warning={!!kept.error || !!kept.note}
                title={keptTitle(kept)}
                onClick={() => post({ type: "keepGoing", chat, on: false })}
              />
            ) : null}
          </div>
        ) : null}

        {s.state === "waiting" && s.permission ? (
          <AskBox ask={s.permission} max={6} compact
            onAnswer={(decision, note, answers) => post({ type: "answerPermission", chat, decision, note, answers, shown: shownAsk(s.permission) })}
            onWholePlan={() => post({ type: "openPane", chat, tab: "chat" })} />
        ) : null}

        {showPeek ? <PeekPanel session={s} host={host} chat={chat} /> : null}

        {showAgents && agents ? (
          <AgentTree tree={agents.tree} now={now} rowKey={rowKey} host={host} opened={ui.agentDetail} onToggle={toggleAgentDetail}
            onOpenRun={(agentId) => post({ type: "openAgentRun", chat, agentId })} />
        ) : null}

        {remove ? <DeleteAsk itemKey={`chat|${rowKey}`} /> : null}
      </div>

      {
        <div class="row-actions">
          {/* the other way to open it than a click on its name: its window, or its tab */}
          <IconButton
            icon={paneFirst ? I.openWindow : I.openPane}
            label={paneFirst ? "Open its window" : "Open in Talpy Chat"}
            title={paneFirst ? openHint(s, host, reopenInCode, inTalpy) : "Open in Talpy Chat\nIts conversation as it goes, a box to reply, and what it changed."}
            onClick={() => post(paneFirst ? { type: "openWindow", chat } : { type: "openPane", chat })}
          />
          {move ? (
            <IconButton
              icon={I.moveTo}
              label="Move to a Claude Code panel…"
              title={"Move to a Claude Code panel…\nGo on with this chat in a Claude Code panel: Claude quits in its terminal (the terminal stays open) and the chat reopens in a Claude Code panel. Asks first; a chat that's working or waiting for you is stopped only once you say so."}
              onClick={() => post({ type: "moveToClaudeCode", chat })}
            />
          ) : null}
          {s.starred ? null : (
            <IconButton
              icon={I.star}
              label="Star this chat"
              title={"Star this chat\nOnce it isn't listed here any more, a starred chat stays under ★ Starred chats, however old it is."}
              onClick={() => post({ type: "star", chat, on: true })}
            />
          )}
          {keepSwitch ? (
            <IconButton
              icon={I.keepGoing}
              pressed={!!kept}
              label={kept ? "Keeps going after every usage limit: switch it off" : "Keep going after every usage limit"}
              title={kept ? keptTitle(kept)
                : "Keep going after every usage limit\nWhen a usage limit stops this chat, it goes on by itself in the background a minute after the limit resets, in the permission mode it had, and again after every later one, until you switch Keep going off. Claude here quits first then (its terminal stays open)."}
              onClick={() => post({ type: "keepGoing", chat, on: !kept })}
            />
          ) : null}
          {share ? (
            <IconButton
              icon={I.share}
              label="Continue on another account…"
              title={shareTitle(host)}
              onClick={() => post({ type: "share", chat })}
            />
          ) : null}
          {remove ? (
            <IconButton icon={I.delete} tone={T.delete} label="Delete this chat…" title={`Delete this chat…\n${deleteHint("chat")}`}
              onClick={() => askDelete(`chat|${rowKey}`, { kind: "chat", chat })} />
          ) : null}
          {canHide(s) ? (
            <IconButton icon={I.hide} label="Hide this chat" title={`Hide this chat\n${hideHint("chats", host)}`}
              onClick={() => post({ type: "dismiss", chat })} />
          ) : null}
          {s.remoteSwitch && s.pid != null ? (
            // Remote Control on or off in a background chat (pressed while it's on)
            <IconButton
              icon={I.remoteControl}
              label={s.remoteControl ? "Turn off Remote Control" : "Turn on Remote Control"}
              title={remoteSwitchTitle(!!s.remoteControl, remoteSwitchCan(s))}
              pressed={!!s.remoteControl}
              disabled={!remoteSwitchCan(s)}
              onClick={() => post({ type: "remoteControl", chat, on: !s.remoteControl })}
            />
          ) : null}
          {stop ? (
            canEndChat(s) ? (
              <IconButton
                icon={I.stop}
                label={hasTurn(s) ? "Interrupt or stop this chat…" : "Stop this chat…"}
                title={
                  s.entrypoint === "claude-vscode"
                    ? "Stop this chat…\nAsks first; its Claude Code panel shows it as interrupted and goes on with your next message."
                    : hasTurn(s)
                      ? `Interrupt or stop this chat…\nAsks first. Interrupting is like Ctrl+C or the stop button of a Claude Code panel (${words(shell).interruptWhere}): its subagents stop too and the chat stays open. Stopping cuts off the current step, Claude quits and its terminal stays open.`
                      : "Stop this chat…\nAsks first; Claude quits and its terminal stays open. The chat is kept and shows under Recent chats."
                }
                onClick={() => post({ type: "stop", chat })}
              />
            ) : (
              <IconButton
                icon={I.stop}
                label={hasTurn(s) && s.bgStop ? "Interrupt or stop this background chat…" : "Stop this background chat…"}
                title={hasTurn(s) && s.bgStop
                  ? "Interrupt or stop this background chat…\nAsks first. Interrupting is like Esc in its terminal: the current step and its subagents stop, and the chat stays and takes your next message. Stopping ends its process; the conversation is kept and claude attach resumes it."
                  : "Stop this background chat…\nAsks first; the conversation is kept and claude attach resumes it."}
                onClick={() => post({ type: "stop", chat })}
              />
            )
          ) : null}
        </div>
      }
    </div>
  );
}
