import { ago, bundledClaudeNote, changesTag, changesTitle, claudeCodeHere, claudeCodeReopenHint, claudeCommandHint, cliInstalled, folderIn, goOnAt, hostLabel, keptChat, keptTitle, machineStatus, onAccount, openChatsIn, queuedChat, startText, stopText, talpyChatHere, talpyChatHint, talpyChatTitle, talpyPlace, terminalReopenHint } from "../../../core/src/shared/model";
import { isAcp, type AgentId } from "../../../core/src/agents";
import { chatMenuFacts, type ChatAct } from "../../../core/src/shared/chatMenu";
import { reviewSeen } from "../../../core/src/shared/pane";
import type { Group, RecentChat, ViewState } from "../../../core/src/shared/types";
import { post } from "../env";
import { dragSource } from "../area/drag";
import { apartTitle, recentRef } from "../util/chat";
import { colorOfChat } from "../util/chatColors";
import { openAttr, openCurrent, openTip, useOpenMark } from "../util/openChats";
import { useWoken } from "../util/lazy";
import { rowClick } from "../util/rowClick";
import { ChatMenuButton, chatMenuOn } from "./ChatMenu";
import { chatTint, ColorBar } from "./ColorBar";
import { useView } from "./context";
import { askDelete, DeleteAsk } from "./DeleteAsk";
import { Elided } from "./Elided";
import { Tag } from "./Tag";
import { I, Icon, T } from "../util/icons";
import { shell } from "../util/shell";

// Where an account's chats that no Claude has open reopen: in Talpy Chat, in
// a terminal, or in a Claude Code panel (Click opens: talpyDen.clickOpens),
// and whether they can at all (Talpy Chat on an SSH
// host, no claude command on the chat's machine, Claude Code not here or on
// another account); what reopening one says (its menu's item, its name's tooltip)
export interface Reopen {
  talpyHere: boolean;
  cliHere: boolean;
  codeHere: boolean;
  inTalpy: boolean;
  inCode: boolean;
  canOpen: boolean;
  talpyTitle: string;
  talpyHint: string;
  terminalHint: string;
  codeHint: string;
  reopen: string;
  // no claude command on the chat's machine: what it brings and how to get it (claudeCommandHint), for what's greyed
  // out for it (Open In ▸ Terminal, a line that can't reopen); "" when it's there
  cliHint: string;
  // the claude found is the Claude Code extension's (bundledClaudeNote), for the tooltips; "" otherwise
  cliNote: string;
}

export function reopenOf(view: ViewState, group: Group): Reopen {
  const status = machineStatus(view, group.host);
  const cliHere = cliInstalled(status);
  const codeHere = claudeCodeHere(group, view.claudeCode);
  const place = talpyPlace(view, group.host);
  const where = openChatsIn(view.settings.reopenIn, place, group.host, codeHere, true);
  const inCode = where === "claudeCode";
  const inTalpy = where === "talpyChat";
  const talpyHint = talpyChatHint(place, group.host, true);
  const terminalHint = terminalReopenHint(group.host, cliHere);
  const codeHint = claudeCodeReopenHint(group, view.claudeCode, view.status?.groups ?? [], shell);
  const canOpen = inCode || cliHere;
  const cliHint = cliHere ? "" : claudeCommandHint(group.host);
  const reopen = !canOpen ? `${terminalHint}\n${codeHint}\n${cliHint}` : inCode ? codeHint : inTalpy ? talpyHint : terminalHint;
  return { talpyHere: talpyChatHere(place, group.host, true), cliHere, codeHere, inTalpy, inCode, canOpen,
           talpyTitle: talpyChatTitle(place, group.host, true), talpyHint, terminalHint, codeHint, reopen,
           cliHint, cliNote: bundledClaudeNote(status, group.host) };
}

// One of an account's chats that no Claude has open (Recent chats, ★ Starred
// chats, a project's chats): a click on the line opens its tab (else the chat itself: util/rowClick.ts);
// its ⋯ (on hover), a right-click on it or Shift+F10 open its menu (ChatMenu.tsx: reopen it, star it, share it or
// continue it on another account, delete it…); at a limit, Keep Going stays on the line.
// In a project (project: its folder) the folder says only the part below the
// project's, and accountTag whose it is when the project has several accounts or agents. where: a dashboard line, or a card's.
// In the app a dashboard line drags its chat into the chat area (area/drag.ts)
export function RecentLine({ chat: c, group, how, project, accountTag, where = "row" }:
    { chat: RecentChat; group: Group; how: Reopen; project?: string; accountTag?: string; where?: "row" | "card" }) {
  const view = useView();
  const [woken, wake] = useWoken(); // (its buttons: made the first time they show)
  const chat = recentRef(c, group.host);
  const { canOpen, inCode, inTalpy, reopen } = how;
  const goOn = goOnAt(c);
  const goingOn = queuedChat(view.status, c.sessionId, group.host);
  const kept = keptChat(view.status, c.sessionId, group.host);
  const canKeep = !kept && !goingOn && goOn > 0;
  // a click opens its tab (else the chat itself, as Click opens says); another agent's chat reopens in Talpy Chat alone
  const agent = isAcp(c.profileDir as AgentId);
  const paneFirst = agent || view.settings.clickOpensPane !== false;
  const reopenIt = () => post(inCode ? { type: "openInClaudeCode", chat } : inTalpy ? { type: "openPane", chat } : { type: "openWindow", chat });
  const openIt = paneFirst ? () => post({ type: "openPane", chat }) : canOpen ? reopenIt : null;
  const toReview = !reviewSeen({ ...c, chatId: c.sessionId }, view.status, group.host); // (its ±N highlighted till marked reviewed)
  // (in a project: only the part of its folder below the project's)
  const folder = project !== undefined ? folderIn(c.cwd, project, c.cwdShort || "~") : c.cwdShort || "~";
  const askKey = `chat|${group.host ?? ""}|${c.profileDir}/${c.sessionId}`; // (Delete?'s line: the same chat in two lists asks once)
  // its menu: what can be done to it (shared/chatMenu.ts), for the chat by its id; made with its buttons, the first
  // time they're wanted (the pointer on the line, the keyboard on its name: a right-click or Shift+F10 come after)
  const menu = woken ? { facts: chatMenuFacts({ recent: c }, group, group.host, view), where, onDelete: () => askDelete(askKey, { kind: "chat", chat }),
                         post: (act: ChatAct, id: number) => post({ type: "chatAct", chat, act, id }) } : null;
  // the colour you gave it: a bar at the line's start, in the lists' indent (no line's text moves for it), the line tinted
  const { color, picked } = colorOfChat(view.status, c, group.host);
  // (open in Talpy Chat: only a line of the Projects tab, the Chats tab lists such a chat with the running ones)
  const open = useOpenMark(where === "row" ? c : null, group.host);
  return (
    <>
    <li class={"recent-item chat-line" + (agent ? " agent-chat" : "") + (accountTag ? " tagged" : "") + (canOpen || paneFirst ? "" : " unavailable")} {...wake} {...(menu ? chatMenuOn(menu) : {})} {...chatTint(picked ? color : null)} {...openAttr(open)} {...rowClick(where === "row" ? openIt : null)}
      ref={where === "row" ? (el) => dragSource(el, chat) : undefined}>
      {picked ? <ColorBar color={color} picked /> : null}
      <button
        type="button"
        class="link recent-name"
        aria-disabled={!canOpen && !paneFirst}
        title={
          `${c.name}\n` +
          (paneFirst
            ? "Click to open it in Talpy Chat: its conversation, a box to reply, and what it changed." + (canOpen && !inTalpy && !agent ? `\nIts menu (⋯, or a right-click) reopens it: ${reopen}` : "")
            : reopen) +
          (c.cwd ? `\nFolder: ${group.host ? `${hostLabel(group.host)}:` : ""}${c.cwd}` : "") +
          (c.shared ? `\nShared between accounts; ${c.movedAt ? "moved to" : "last used on"} ${c.profile}.` : "") +
          (c.apart?.length ? `\n${apartTitle(c.apart)}` : "") +
          (c.stopped ? `\n\n${stopText(c.stopped)}` : "") +
          (c.recap?.text ? `\n\nRecap: ${c.recap.text}` : "") +
          (open ? `\n${openTip(open)}` : "")
        }
        aria-current={openCurrent(open)}
        onClick={() => openIt?.()}
      >
        {c.name}
      </button>
      {c.shared ? (
        <span class="shared-mark" title="Shared between accounts">
          <Icon name={I.share} />
        </span>
      ) : null}
      {/* (whose it is, first of its tags) */}
      {accountTag ? <Tag text={accountTag} title={accountTag} /> : null}
      {goingOn ? (
        <Tag
          icon={I.goOnAt}
          text={startText(goingOn.startAt, view.now)}
          active
          title={`Goes on by itself at ${startText(goingOn.startAt, view.now)}${onAccount(goingOn.account, machineStatus(view, group.host))}, in the background, in the permission mode it had, telling Claude that the limit has reset (if it didn't go on before then).\n\nClick to cancel it.${kept ? " It stops keeping going after usage limits too." : ""}`}
          onClick={() => post({ type: "unqueue", id: goingOn.id })}
        />
      ) : c.stopped?.kind === "limit" && !c.stopped.over ? (
        <Tag
          text="Limit"
          warning
          title={`A usage limit stopped it\n${c.stopped.text}` + (goOn ? `\n\nIts menu's Go on at ${startText(goOn, view.now)} has it go on by itself in the background then, a minute after the limit resets, once.` : "")}
        />
      ) : null}
      {kept ? (
        <Tag
          icon={I.keepGoing}
          text=""
          active={!kept.error}
          warning={!!kept.error || !!kept.note}
          title={keptTitle(kept)}
          onClick={() => post({ type: "keepGoing", chat, on: false })}
        />
      ) : canKeep ? (
        <Tag
          icon={I.keepGoing}
          text=""
          title={`Keep Going After Limits\nContinues the chat in the background at ${startText(goOn, view.now)}, a minute after the limit resets, and after every later limit, until you turn this off. It continues in the same permission mode.`}
          onClick={() => post({ type: "queueContinue", chat, keep: true })}
        />
      ) : null}
      {/* (the files it changed, as a running chat's row has them: a click opens its Review tab in Talpy Chat) */}
      {c.changes?.count ? (
        <Tag
          text={changesTag(c.changes)}
          active={toReview}
          title={changesTitle(c.changes, group.host, toReview)}
          onClick={() => post({ type: "openPane", chat, tab: "review" })}
        />
      ) : null}
      {folder ? <Elided text={folder} class="recent-folder small muted" title={c.cwd} /> : <span class="recent-folder" title={c.cwd} />}
      {/* starred: its ★ right before the time (every line keeps its room, so the times line up); hidden while its buttons show */}
      {c.starred ? (
        <button type="button" class="star-mark" tabIndex={-1} title="Starred: kept under ★ Starred chats, however old it gets. Click to unstar it." onClick={() => post({ type: "star", chat, on: false })}>
          <Icon name={I.starred} tone={T.starred} />
        </button>
      ) : <span class="star-mark" aria-hidden="true" />}
      <span class="recent-ago small muted nowrap">{ago(view.now - c.lastActive)}</span>
      {/* its ⋯: everything that can be done to it (its state's one button, Keep Going, is on the line) */}
      {menu ? (
        <div class="row-actions">
          <ChatMenuButton {...menu} />
        </div>
      ) : null}
    </li>
    {woken ? <DeleteAsk itemKey={askKey} li /> : null}
    </>
  );
}
